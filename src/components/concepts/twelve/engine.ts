// The renderer, the walker and the camera. Plain WebGL 2, no libraries.
import { SHADERS } from './shaders';
import { N, SIZE, SITES, lakeR, roadDist, roadR, sampleHeight, rng, type SiteId, type World } from './terrain';
import * as G from './geometry';

type V3 = [number, number, number];
type M4 = Float32Array;

// ---------------------------------------------------------------- the kit
export const LENSES = [
  { mm: 15, name: 'EF-M 15-45mm at 15', min: 3.5 },
  { mm: 22, name: 'EF-M 22mm f/2', min: 2 },
  { mm: 56, name: 'Viltrox 56mm f/1.4', min: 1.4 },
];
export const STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16];
export const SHUTTERS: { s: number; label: string }[] = [
  { s: 0, label: 'Auto' },
  { s: 1 / 1000, label: '1/1000' },
  { s: 1 / 250, label: '1/250' },
  { s: 1 / 60, label: '1/60' },
  { s: 1 / 8, label: '1/8' },
  { s: 1, label: '1s' },
  { s: 8, label: '8s' },
  { s: 30, label: '30s' },
  { s: 1200, label: '20 min' },
  { s: 5400, label: '90 min' },
];
export const STOCKS = ['Colour negative', 'Slide', 'Silver gelatin', 'Cyanotype'];
const SENSOR_H = 14.9; // mm, Canon EOS M50

export type SubjectId = 'mailbox' | 'tree' | 'drivein' | 'cabin' | 'letter' | 'balloon' | 'goat' | 'trails' | 'lights';

export interface Settings {
  lens: number;
  stop: number;
  shutter: number;
  stock: number;
}
export interface Shot {
  url: string;
  subjects: SubjectId[];
  lens: string;
  f: number;
  shutter: string;
  iso: number;
  focus: number;
  hour: number;
  stock: number;
  samples: number;
  under: number;
  nd: number;
}
export interface Hud {
  frame: { x: number; y: number; w: number; h: number };
  focus: number;
  iso: number;
  shutter: string;
  under: number;
  nd: number;
  hour: number;
  sun: number;
  trait: number;
  inFrame: SubjectId[];
  fps: number;
}
export interface Options {
  photos: string[];
  tree: G.Species;
  traits: string[];
  winter: boolean;
  onError: (e: string) => void;
}

// ---------------------------------------------------------------- maths
const mul = (a: M4, b: M4): M4 => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
};
function invert(m: M4): M4 {
  const a = Array.from({ length: 4 }, (_, r) => [m[r], m[4 + r], m[8 + r], m[12 + r], ...[0, 1, 2, 3].map((k) => (k === r ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) {
      const f = a[r][c];
      for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k];
    }
  }
  const o = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = a[r][4 + c];
  return o;
}
const model = (x: number, y: number, z: number, ry: number, rx = 0, s = 1): M4 => {
  const c = Math.cos(ry), n = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx);
  return new Float32Array([c * s, 0, -n * s, 0, n * sx * s, cx * s, c * sx * s, 0, n * cx * s, -sx * s, c * cx * s, 0, x, y, z, 1]);
};
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- the sun over Santaquin
const LAT = (39.97 * Math.PI) / 180;
export const dayOfYear = (winter: boolean) => {
  if (!winter) return 287; // mid-October, peak aspens
  const n = new Date();
  const d = Math.floor((n.getTime() - new Date(n.getFullYear(), 0, 0).getTime()) / 864e5);
  return d > 330 || d < 80 ? d : 358;
};
function bodyDir(hourAngle: number, dec: number): V3 {
  const up = Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(hourAngle);
  const east = -Math.cos(dec) * Math.sin(hourAngle);
  const north = Math.cos(LAT) * Math.sin(dec) - Math.sin(LAT) * Math.cos(dec) * Math.cos(hourAngle);
  return [east, up, -north];
}
const sunDec = (day: number) => ((-23.44 * Math.PI) / 180) * Math.cos((2 * Math.PI * (day + 10)) / 365.25);
export const sunset = (day: number) => 12 + (Math.acos(-Math.tan(LAT) * Math.tan(sunDec(day))) * 12) / Math.PI;

/** Sunlight left after the trip through the air, for an observer at height h */
function sunLight(el: number, h: number): V3 {
  const deg = (el * 180) / Math.PI + (h > 1000 ? 2.4 : 0.35);
  if (deg < -1.2) return [0, 0, 0];
  const e = Math.max(deg, 0);
  const air = 1 / (Math.sin((e * Math.PI) / 180) + 0.50572 * Math.pow(e + 6.07995, -1.6364));
  const k = Math.exp(-h / 8000);
  const fade = sstep(-1.2, 0.8, deg);
  return [0, 1, 2].map((i) => Math.exp(-air * k * ([5.8, 13.5, 33.1][i] * 0.0072 + [0.65, 1.88, 0.085][i] * 0.013 + 0.012)) * fade) as V3;
}

// ================================================================ engine
export function createEngine(canvas: HTMLCanvasElement, world: World, opt: Options) {
  const ctx = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!ctx) throw new Error('WebGL 2 is not available');
  const gl: WebGL2RenderingContext = ctx;
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Float render targets are not available');
  if (!gl.getExtension('OES_texture_float_linear')) throw new Error('Float filtering is not available');
  const float32Blend = !!gl.getExtension('EXT_float_blend');

  // ---------------------------------------------------------- programs
  interface Prog { p: WebGLProgram; u: Record<string, { l: WebGLUniformLocation; t: number }> }
  const UNIT: Record<string, number> = {
    uSkyLut: 0, uHeight: 1, uSurface: 2, uNoise: 3, uFar: 4, uShadow: 5, uRefl: 6, uTexA: 7, uTexB: 8, uTex: 9, uBloom: 10, uScene: 11,
  };
  const pending = Object.entries(SHADERS).map(([name, [vs, fs]]) => {
    const p = gl.createProgram()!;
    const s = [vs, fs].map((src, i) => {
      const sh = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(p, sh);
      return sh;
    });
    gl.linkProgram(p);
    return { name, p, s };
  });
  const P: Record<string, Prog> = {};
  for (const { name, p, s } of pending) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(`${name}: ${s.map((x) => gl.getShaderInfoLog(x)).join('\n')}\n${gl.getProgramInfoLog(p)}`);
    const u: Prog['u'] = {};
    gl.useProgram(p);
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const a = gl.getActiveUniform(p, i)!;
      const n = a.name.replace('[0]', '');
      u[n] = { l: gl.getUniformLocation(p, a.name)!, t: a.type };
      if (n in UNIT) gl.uniform1i(u[n].l, UNIT[n]);
    }
    P[name] = { p, u };
  }
  type Val = number | ArrayLike<number>;
  function set(pr: Prog, vals: Record<string, Val>) {
    for (const k in vals) {
      const u = pr.u[k];
      if (!u) continue;
      const v = vals[k] as never;
      switch (u.t) {
        case gl.FLOAT: typeof vals[k] === 'number' ? gl.uniform1f(u.l, v) : gl.uniform1fv(u.l, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.l, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.l, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.l, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.l, false, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.l, false, v); break;
      }
    }
  }
  function use(name: string, ...vals: Record<string, Val>[]) {
    gl.useProgram(P[name].p);
    for (const v of vals) set(P[name], v);
  }

  // ---------------------------------------------------------- textures and targets
  function tex(unit: number, w: number, h: number, ifmt: number, fmt: number, type: number, data: ArrayBufferView | null, filter: number = gl.LINEAR, wrap: number = gl.CLAMP_TO_EDGE) {
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }
  const bind = (unit: number, t: WebGLTexture) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
  };
  interface Target { fb: WebGLFramebuffer; t: WebGLTexture; w: number; h: number; ms?: WebGLFramebuffer; rb: WebGLRenderbuffer[] }
  const SCRATCH = 15;
  function target(w: number, h: number, o: { depth?: boolean; samples?: number; f32?: boolean } = {}): Target {
    const t = tex(SCRATCH, w, h, o.f32 ? gl.RGBA32F : gl.RGBA16F, gl.RGBA, o.f32 ? gl.FLOAT : gl.HALF_FLOAT, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const rb: WebGLRenderbuffer[] = [];
    const buf = (fmt: number, at: number, s: number) => {
      const r = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, fmt, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
      rb.push(r);
    };
    let ms: WebGLFramebuffer | undefined;
    if (o.samples) {
      ms = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
      buf(gl.RGBA16F, gl.COLOR_ATTACHMENT0, o.samples);
      buf(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT, o.samples);
    } else if (o.depth) buf(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT, 0);
    return { fb, t, w, h, ms, rb };
  }
  function free(t?: Target) {
    if (!t) return;
    gl.deleteFramebuffer(t.fb);
    if (t.ms) gl.deleteFramebuffer(t.ms);
    t.rb.forEach((r) => gl.deleteRenderbuffer(r));
    gl.deleteTexture(t.t);
  }

  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  tex(UNIT.uHeight, N, N, gl.R32F, gl.RED, gl.FLOAT, world.height);
  tex(UNIT.uSurface, N, N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, world.surface, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  {
    // Tileable value noise, four different octave stacks in four channels
    const S = 512;
    const d = new Uint8Array(S * S * 4);
    const r = rng(3);
    for (let ch = 0; ch < 4; ch++) {
      const acc = new Float32Array(S * S);
      let amp = 1;
      for (let f = 8; f <= 256; f *= 2) {
        const g = Float32Array.from({ length: f * f }, () => r());
        for (let y = 0; y < S; y++) {
          const fy = (y / S) * f;
          const y0 = Math.floor(fy);
          const v = fy - y0;
          const vv = v * v * (3 - 2 * v);
          for (let x = 0; x < S; x++) {
            const fx = (x / S) * f;
            const x0 = Math.floor(fx);
            const u = fx - x0;
            const uu = u * u * (3 - 2 * u);
            const x1 = (x0 + 1) % f;
            const y1 = ((y0 + 1) % f) * f;
            const a = g[y0 * f + x0], b = g[y0 * f + x1], c = g[y1 + x0], e = g[y1 + x1];
            acc[y * S + x] += amp * (a + (b - a) * uu + (c - a) * vv + (a - b - c + e) * uu * vv);
          }
        }
        amp *= 0.55;
      }
      let lo = 1e9, hi = -1e9;
      for (const v of acc) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      for (let i = 0; i < S * S; i++) d[i * 4 + ch] = ((acc[i] - lo) / (hi - lo)) * 255;
    }
    tex(UNIT.uNoise, S, S, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, d, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  const lut = target(256, 128);
  bind(UNIT.uSkyLut, lut.t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  const far = target(512, 512);
  bind(UNIT.uFar, far.t);
  const SH = 2048;
  const shadowTex = tex(UNIT.uShadow, SH, SH, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const shadowFb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  const meter = target(1, 1, { f32: true });
  const black = tex(SCRATCH, 1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([4, 4, 5, 255]));

  // ---------------------------------------------------------- geometry
  const buffer = (d: Float32Array | Uint16Array, kind: number = gl.ARRAY_BUFFER, hint: number = gl.STATIC_DRAW) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(kind, b);
    gl.bufferData(kind, d, hint);
    return b;
  };
  function vao(parts: { b: WebGLBuffer; sizes: number[]; start?: number; div?: number }[], index?: WebGLBuffer) {
    const v = gl.createVertexArray()!;
    gl.bindVertexArray(v);
    let loc = 0;
    for (const { b, sizes, start, div } of parts) {
      loc = start ?? loc;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      const stride = sizes.reduce((a, c) => a + c, 0) * 4;
      let off = 0;
      for (const s of sizes) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, s, gl.FLOAT, false, stride, off);
        if (div) gl.vertexAttribDivisor(loc, div);
        off += s * 4;
        loc++;
      }
    }
    if (index) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    gl.bindVertexArray(null);
    return v;
  }
  const triV = vao([{ b: buffer(new Float32Array([-1, -1, 3, -1, -1, 3])), sizes: [2] }]);
  const quadV = vao([{ b: buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1])), sizes: [2] }]);

  const HALF = 64;
  const gridV: Float32Array = new Float32Array((HALF * 2 + 1) ** 2 * 2);
  const gridI = new Uint16Array((HALF * 2) ** 2 * 6);
  {
    const w = HALF * 2 + 1;
    for (let j = 0, k = 0; j < w; j++) for (let i = 0; i < w; i++) { gridV[k++] = i - HALF; gridV[k++] = j - HALF; }
    let k = 0;
    for (let j = 0; j < w - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i;
      gridI.set([a, a + w, a + 1, a + 1, a + w, a + w + 1], k);
      k += 6;
    }
  }
  const gridVao = vao([{ b: buffer(gridV), sizes: [2] }], buffer(gridI, gl.ELEMENT_ARRAY_BUFFER));

  const grass = G.grassBlade();
  const grassV = vao([{ b: buffer(grass), sizes: [2] }]);
  const GRASS_N = 110000;

  interface Plant { all: Float32Array; near: Float32Array; far: Float32Array; nn: number; nf: number; bn: WebGLBuffer; bf: WebGLBuffer; vn: WebGLVertexArrayObject; vf: WebGLVertexArrayObject; vnLow: WebGLVertexArrayObject; cn: number; cf: number; reach: number; max: number }
  const plant = (all: Float32Array, nearG: Float32Array, farG: Float32Array, reach: number, max: number): Plant => {
    const near = new Float32Array(all.length);
    const farA = new Float32Array(all.length);
    const bn = buffer(near, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    const bf = buffer(farA, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    const gn = buffer(nearG);
    const gf = buffer(farG);
    const mk = (g: WebGLBuffer, i: WebGLBuffer) => vao([{ b: g, sizes: [3, 3, 4] }, { b: i, sizes: [4, 2], start: 3, div: 1 }]);
    return { all, near, far: farA, nn: 0, nf: 0, bn, bf, vn: mk(gn, bn), vf: mk(gf, bf), vnLow: mk(gf, bn), cn: nearG.length / 10, cf: farG.length / 10, reach, max };
  };
  const rockG = G.rock();
  const plants = [
    plant(world.conifers, G.coniferNear(), G.coniferFar(), 85, 1500),
    plant(world.aspens, G.aspenNear(), G.aspenFar(), 85, 700),
    plant(world.rocks, rockG, rockG, 60, 400),
  ];

  // Collision grid: which trees are near a point
  const cells = new Map<number, number[]>();
  const key = (x: number, z: number) => Math.floor(x / 8 + 500) * 1000 + Math.floor(z / 8 + 500);
  for (const [k, p] of plants.entries())
    for (let i = 0; i < p.all.length; i += 6) {
      if (Math.hypot(p.all[i], p.all[i + 2]) > 640 || (k === 2 && p.all[i + 3] < 0.6)) continue;
      const c = key(p.all[i], p.all[i + 2]);
      const e = [p.all[i], p.all[i + 2], k === 2 ? p.all[i + 3] : 0.35 + p.all[i + 3] * 0.012];
      cells.has(c) ? cells.get(c)!.push(...e) : cells.set(c, e);
    }

  // ---------------------------------------------------------- placing the subjects
  const S = SITES;
  const Y = world.siteY;
  const toLake = (id: SiteId) => Math.atan2(-S[id].x, -S[id].z);
  const local = (id: SiteId, x: number, y: number, z: number, ry = toLake(id)): V3 => [
    S[id].x + x * Math.cos(ry) + z * Math.sin(ry), Y[id] + y, S[id].z - x * Math.sin(ry) + z * Math.cos(ry),
  ];
  interface Thing { v: WebGLVertexArrayObject; n: number; m: M4; snowy: number }
  const thing = (m: G.Mesh, mat: M4, snowy = 1): Thing => ({ v: vao([{ b: buffer(new Float32Array(m.d)), sizes: [3, 3, 4] }]), n: m.d.length / 10, m: mat, snowy });

  const mailYaw = 0.5;
  const mailAt: V3 = [S.start.x + 1.2, 0, S.start.z - 6.4];
  mailAt[1] = sampleHeight(world.height, mailAt[0], mailAt[2]);
  const cabinDist = Math.hypot(S.cabin.x, S.cabin.z);
  const cabinShore = cabinDist - lakeR(Math.atan2(S.cabin.z, S.cabin.x));
  const dock = { y: 0.55 - Y.cabin, from: cabinShore - 9, len: 27 };
  const tol = G.treeOfLife(opt.tree, opt.traits);
  const TREE_SCALE = 1.4;
  const treeTop = tol.tips.reduce((a, t) => Math.max(a, t.p[1]), 0) * TREE_SCALE;
  const lamp = (p: V3, dx: number, dy: number, dz: number, ry: number): V3 => [p[0] + dx * Math.cos(ry) + dz * Math.sin(ry), p[1] + dy, p[2] - dx * Math.sin(ry) + dz * Math.cos(ry)];

  const things = {
    mailbox: thing(G.mailbox(), model(...mailAt, mailYaw)),
    cabin: thing(G.cabin(dock.y, dock.from, dock.len), model(S.cabin.x, Y.cabin, S.cabin.z, toLake('cabin'))),
    drivein: thing(G.driveIn(), model(S.drivein.x, Y.drivein, S.drivein.z, toLake('drivein'))),
    goat: thing(G.goatBody(), model(S.goat.x, Y.goat, S.goat.z, toLake('goat') + 0.7)),
    goatHead: thing(G.goatHead(), model(0, 0, 0, 0)),
    balloon: thing(G.balloon(), model(0, 0, 0, 0), 0),
    car: thing(G.car(), model(0, 0, 0, 0), 0.4),
    tree: thing(tol.mesh, model(S.island.x, Y.island - 0.2, S.island.z, 0.6, 0, TREE_SCALE), 0.5),
  };
  const goatNeck = lamp([S.goat.x, Y.goat, S.goat.z], 0, 2.42, 0.58, toLake('goat') + 0.7);
  const lanternAt = lamp(mailAt, -0.72, 1.6, -0.3, mailYaw);

  // The letter: bulbs strung along the J
  const letterAt = (u: number, v: number): V3 => {
    // walk along the line of sight until the hill reaches the right height
    const { x, y, z, nx, nz } = world.letter;
    const bx = x + nz * u;
    const bz = z - nx * u;
    let best: V3 = [bx, y + v, bz];
    let err = 1e9;
    for (let s = -110; s < 110; s += 1.5) {
      const px = bx - nx * s;
      const pz = bz - nz * s;
      const h = sampleHeight(world.height, px, pz);
      if (Math.abs(h - y - v) < err) { err = Math.abs(h - y - v); best = [px, h + 1, pz]; }
    }
    return best;
  };
  const glowData: number[] = [];
  const bulb = (p: V3, c: V3, size: number, kind = 0, phase = 0, bits = 0) => glowData.push(...p, ...c, size, kind, phase, bits);
  const WARM: V3 = [1, 0.62, 0.28];
  for (let i = 0; i <= 8; i++) bulb(letterAt(6, 19 - i * 3.6), [1, 0.9, 0.72], 5);
  for (const u of [-6, -2, 2, 10, 14]) bulb(letterAt(u, 17.5), [1, 0.9, 0.72], 5);
  for (let i = 1; i <= 6; i++) { const a = (-i / 7) * Math.PI; bulb(letterAt(-1.6 + Math.cos(a) * 7.6, -9 + Math.sin(a) * 7.6), [1, 0.9, 0.72], 5); }
  bulb(letterAt(-9.2, -8), [1, 0.9, 0.72], 5);
  // porch and dock string lights
  for (let i = 0; i <= 16; i++) bulb(local('cabin', -4.2 + (i / 16) * 8.4, 3.05 - 0.28 * Math.sin(((i / 16) * 3 % 1) * Math.PI), 5.6), WARM, 0.32);
  bulb(local('cabin', 0.95, dock.y + 0.75, dock.from + dock.len), WARM, 0.9);
  bulb(lanternAt, WARM, 0.8);
  for (let i = 0; i < 30; i++) bulb(local('drivein', 17 - 0.7 + ((i % 15) / 14) * 9.4, i < 15 ? 7.9 : 3.3, 42.3), i % 2 ? [1, 0.75, 0.35] : [1, 0.3, 0.12], 0.4);
  const flies = rng(88);
  for (let i = 0; i < 260; i++) {
    const a = flies() * 6.2832;
    const rr = lakeR(a) + 2 + flies() * 34;
    bulb([Math.cos(a) * rr, flies() * 1.2, Math.sin(a) * rr], [0.7, 1, 0.22], 0.22, 1, flies());
  }
  for (let i = 0; i < 90; i++) bulb([S.start.x + (flies() - 0.5) * 50, flies(), S.start.z + (flies() - 0.5) * 34], [0.7, 1, 0.22], 0.2, 1, flies());
  for (let i = 0; i < 2600; i++) bulb([flies(), flies(), flies()], [1, 1, 1], 0.024 + flies() * 0.03, 2, flies());
  for (let i = 0; i < 26; i++) bulb(local('cabin', -2.7, 6.8, -1.2), [1, 1, 1], 1.6, 3, i / 26);
  const treeM = things.tree.m;
  for (let i = 0; i < tol.glow.length; i += 10) {
    const g = tol.glow.slice(i, i + 10);
    const p: V3 = [0, 1, 2].map((k) => treeM[k] * g[0] + treeM[4 + k] * g[1] + treeM[8 + k] * g[2] + treeM[12 + k]) as V3;
    glowData.push(...p, ...g.slice(3));
  }
  const glowV = vao([{ b: buffer(new Float32Array(glowData)), sizes: [3, 4, 3] }]);
  const glowN = glowData.length / 10;
  // lights that move: headlights, tail lights, burner
  const carGlow = vao([{ b: buffer(new Float32Array([
    0.62, 0.8, 2.3, 1, 0.92, 0.75, 0.6, 0, 0, 0, -0.62, 0.8, 2.3, 1, 0.92, 0.75, 0.6, 0, 0, 0,
    0.68, 0.82, -2.3, 1, 0.05, 0.02, 0.8, 0, 0, 0, -0.68, 0.82, -2.3, 1, 0.05, 0.02, 0.8, 0, 0, 0])), sizes: [3, 4, 3] }]);

  const stars = G.starField();
  const starV = vao([{ b: buffer(stars), sizes: [4, 3] }]);

  // projector beam: a pyramid from the booth to the screen
  const beamV = (() => {
    const o: number[] = [];
    const src = local('drivein', 0, 2.1, 32);
    const { w, h, z, y } = G.SCREEN;
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => local('drivein', (a * w) / 2, y + (b * h) / 2, z));
    for (let i = 0; i < 4; i++) for (let k = 0; k < 7; k++) {
      const m = (t: number, s: number) => src.map((q, j) => q + (c[t][j] - q) * s) as V3;
      const a = k / 7, b = (k + 1) / 7, j = (i + 1) % 4;
      o.push(...m(i, a), a, ...m(j, a), a, ...m(j, b), b, ...m(i, a), a, ...m(j, b), b, ...m(i, b), b);
    }
    return { v: vao([{ b: buffer(new Float32Array(o)), sizes: [4] }]), n: o.length / 4 };
  })();

  // ---------------------------------------------------------- pictures: the drive-in reel and the signs
  const reel: { t: WebGLTexture; asp: number; avg: V3 }[] = [];
  let sign = black;
  function fromImage(img: TexImageSource, w: number, h: number) {
    const t = gl.createTexture()!;
    bind(SCRATCH, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const c = new OffscreenCanvas(1, 1).getContext('2d')!;
    c.drawImage(img as CanvasImageSource, 0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return { t, asp: w / h, avg: [0, 1, 2].map((i) => Math.pow(d[i] / 255, 2.2)) as V3 };
  }
  opt.photos.forEach(async (src) => {
    const i = new Image();
    i.src = src;
    try { await i.decode(); } catch { return; }
    if (!dead) reel.push(fromImage(i, i.naturalWidth, i.naturalHeight));
  });
  {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 470;
    const x = c.getContext('2d')!;
    x.fillStyle = '#f2eee5';
    x.fillRect(0, 0, 1024, 470);
    x.fillStyle = '#171513';
    x.textAlign = 'center';
    x.font = '900 104px "Archivo", "Arial Narrow", sans-serif';
    x.fillText('SANTAQUIN', 512, 122);
    x.fillStyle = '#c23a17';
    x.fillRect(60, 158, 904, 8);
    x.fillStyle = '#171513';
    x.font = '700 74px "Archivo", "Arial Narrow", sans-serif';
    x.fillText('TONIGHT: PHOTOS', 512, 262);
    x.fillText('BY JASON WRIDE', 512, 350);
    x.font = '500 44px "IBM Plex Mono", monospace';
    x.fillText('free admission, bring a coat', 512, 428);
    sign = fromImage(c, 1024, 470).t;
  }

  // ---------------------------------------------------------- state
  const day = dayOfYear(opt.winter);
  const dec = sunDec(day);
  const st = {
    pos: [S.start.x + 1.5, 0, S.start.z + 2.5] as V3,
    yaw: -0.05, pitch: 0.03, vx: 0, vz: 0, bob: 0,
    hour: sunset(day) - 0.55,
    speed: 1, // game minutes per real second, x 1/…
    snow: opt.winter ? 1 : 0,
    raised: false, title: true,
    fov: 1.05,
    exposure: 1, avg: Math.log(0.2), focus: 30, focusHeld: false, focusShown: 30,
    keys: new Set<string>(), stick: [0, 0] as [number, number],
    settings: { lens: 1, stop: 3, shutter: 0, stock: 0 } as Settings,
    exposing: false, t: 40,
  };
  let dead = false;
  let quality = 1;
  let W = 0, H = 0;
  let live: Target | undefined, refl: Target | undefined, dofT: Target | undefined;
  let bloom: Target[] = [];
  const blooms = (w: number, h: number) => Array.from({ length: 6 }, (_, i) => target(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));

  // ---------------------------------------------------------- light at a given hour
  let sky = {} as {
    sun: V3; moon: V3; key: V3; night: number; mist: number; stars: Float32Array;
    u: Record<string, Val>; skyU: Record<string, Val>;
  };
  let bakedKey: V3 = [0, 0, 0];
  let bakedSun: V3 = [9, 9, 9];
  function starMatrix(hour: number) {
    const L = ((hour + 12 + ((day - 80) / 365.25) * 24) / 12) * Math.PI;
    const c = Math.cos(L), s = Math.sin(L), sf = Math.sin(LAT), cf = Math.cos(LAT);
    return new Float32Array([-s, cf * c, sf * c, c, cf * s, sf * s, 0, sf, -cf]);
  }
  function relight(force = false) {
    const h = st.hour;
    const sun = bodyDir(((h - 12) / 12) * Math.PI, dec);
    const moon = bodyDir(((h - 12 - 9.4) / 12) * Math.PI, 0.32);
    const el = Math.asin(sun[1]);
    const deg = (el * 180) / Math.PI;
    const night = 1 - sstep(-11, -3.5, deg);
    const direct = sunLight(el, 0);
    const high = sunLight(el, 6000);
    const useSun = deg > -1.6;
    const moonUp = sstep(0.02, 0.2, moon[1]) * sstep(-3, -9, deg);
    const key: V3 = useSun ? [sun[0], Math.max(sun[1], 0.004), sun[2]] : moon;
    const keyCol = useSun ? (direct.map((x, i) => x * 5.4 * [1, 0.96, 0.9][i]) as V3) : ([0.0105, 0.0125, 0.0175].map((x) => x * moonUp) as V3);
    // sky light by hand: brightness follows the sun, colour goes blue at dusk
    const d = sstep(-9, 14, deg);
    const lum = 0.0016 + 0.62 * Math.pow(d, 2.6) + 0.035 * sstep(-11, 0, deg);
    const blue = sstep(-1, -7, deg);
    const low = sstep(14, 0, deg) * (1 - blue);
    const amb: V3 = [0.62 + 0.18 * low - 0.18 * blue, 0.8 - 0.05 * low - 0.06 * blue, 1.2 - 0.05 * low + 0.3 * blue];
    const up = amb.map((x) => x * lum + 0.0012 * night * moonUp) as V3;
    const bounce = 0.32 + 0.4 * st.snow;
    const dn = up.map((x, i) => x * bounce * [1.15, 1, 0.75][i] + keyCol[i] * Math.max(key[1], 0) * 0.08) as V3;
    const mist = Math.max(sstep(5, -2, deg) * (h > 12 ? 0.55 : 1.25), 0.1) * (deg < -14 ? 0.6 : 1);
    sky = {
      sun, moon, key, night, mist, stars: starMatrix(h),
      u: { uKey: key, uKeyCol: keyCol, uAmbUp: up, uAmbDn: dn, uNight: night, uMist: mist, uSnow: st.snow },
      skyU: {
        uSun: sun, uMoon: moon, uSunCol: direct,
        uCloudCol: high.map((x, i) => x * 1.35 * [1.05, 0.95, 0.95][i] + 0.004 * moonUp), uCloudAmb: up.map((x) => x * 0.75),
        uCloud: 0.42 + 0.1 * st.snow,
      },
    };
    if (force || Math.hypot(...sun.map((x, i) => x - bakedSun[i])) > 0.0012) {
      bakedSun = sun;
      pass(lut, 'skylut', { uSun: sun });
    }
    if (force || Math.hypot(...key.map((x, i) => x - bakedKey[i])) > 0.0035) {
      bakedKey = key;
      pass(far, 'far', { uKey: key });
    }
  }
  function pass(to: Target | null, prog: string, ...u: Record<string, Val>[]) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, to ? to.w : canvas.width, to ? to.h : canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(triV);
    use(prog, ...u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------- the world at time t
  const carAt = (t: number) => {
    const a = 1.1 + (t * 13) / 272;
    const p = (q: number): V3 => {
      const r = roadR(q) - 1.1;
      const x = Math.cos(q) * r, z = Math.sin(q) * r;
      return [x, sampleHeight(world.height, x, z), z];
    };
    const c = p(a), n = p(a + 0.012), b = p(a - 0.012);
    const d: V3 = [n[0] - b[0], n[1] - b[1], n[2] - b[2]];
    const l = Math.hypot(...d);
    const dir = d.map((x) => x / l) as V3;
    return { p: c, dir, m: model(c[0], c[1] + 0.02, c[2], Math.atan2(dir[0], dir[2]), -Math.asin(dir[1])) };
  };
  // The balloon is tethered for long exposures, or it smears into a jellyfish
  const balloonAt = (time: number, t = Math.min(time, st.t + 12)): V3 => [95 + 75 * Math.cos(t * 0.011 + 2.2), 92 + 9 * Math.sin(t * 0.043), -95 + 60 * Math.sin(t * 0.011 + 2.2)];
  const TREE_COL: V3 = [0.55, 0.62, 0.42];

  interface Cam { pos: V3; view: M4; proj: M4; vp: M4 }
  /** lens = offset across the aperture, in metres; focus keeps the focal plane still while the lens moves */
  function camera(pos: V3, yaw: number, pitch: number, tanY: number, asp: number, o: { lens?: [number, number]; focus?: number; jitter?: [number, number]; shift?: [number, number] } = {}): Cam {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const f: V3 = [sy * cp, sp, -cy * cp];
    const r: V3 = [cy, 0, sy];
    const u: V3 = [-sy * sp, cp, cy * sp];
    const [lx, ly] = o.lens ?? [0, 0];
    const p: V3 = [pos[0] + r[0] * lx + u[0] * ly, pos[1] + u[1] * ly, pos[2] + r[2] * lx + u[2] * ly];
    const view = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, p), -dot(u, p), dot(f, p), 1]);
    const n = 0.12, fr = 6000, px = 1 / (tanY * asp), py = 1 / tanY, F = o.focus ?? 10;
    const j = o.jitter ?? [0, 0], s = o.shift ?? [0, 0];
    const proj = new Float32Array([px, 0, 0, 0, 0, py, 0, 0, (-px * lx) / F + j[0] - s[0], (-py * ly) / F + j[1] - s[1], (fr + n) / (n - fr), -1, 0, 0, (2 * fr * n) / (n - fr), 0]);
    return { pos: p, view, proj, vp: mul(proj, view) };
  }
  const flip: M4 = new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // Sort trees into detailed and simple, and drop what's behind a long lens
  let sorted = { x: 1e9, z: 0, yaw: 0, zoom: 0 };
  function sortTrees(zoom: number, force = false) {
    const [x, , z] = st.pos;
    if (!force && Math.hypot(x - sorted.x, z - sorted.z) < 4 && zoom === sorted.zoom && (zoom < 1.3 || Math.abs(st.yaw - sorted.yaw) < 0.06)) return;
    sorted = { x, z, yaw: st.yaw, zoom };
    const fx = Math.sin(st.yaw), fz = -Math.cos(st.yaw);
    for (const p of plants) {
      p.nn = p.nf = 0;
      const R = p.reach * Math.max(1, zoom * 1.15);
      for (let i = 0; i < p.all.length; i += 6) {
        const dx = p.all[i] - x, dz = p.all[i + 2] - z;
        const d = Math.hypot(dx, dz);
        const near = p.nn < p.max * 6 && (d < 45 || (d < R && (zoom < 1.3 || (dx * fx + dz * fz) / d > 1 - 0.42 / zoom)));
        const out = near ? p.near : p.far;
        const at = near ? p.nn : p.nf;
        for (let k = 0; k < 6; k++) out[at + k] = p.all[i + k];
        near ? (p.nn += 6) : (p.nf += 6);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, p.bn);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.near, 0, Math.max(6, p.nn));
      gl.bindBuffer(gl.ARRAY_BUFFER, p.bf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, p.far, 0, Math.max(6, p.nf));
    }
  }

  let shadowVP: M4 = new Float32Array(16);
  function movingParts(t: number) {
    const c = carAt(t);
    things.car.m = c.m;
    const b = balloonAt(t);
    things.balloon.m = model(...b, t * 0.02);
    const dx = st.pos[0] - goatNeck[0], dz = st.pos[2] - goatNeck[2], dy = st.pos[1] + 1.6 - goatNeck[1];
    // The goat is always looking at you
    things.goatHead.m = model(...goatNeck, Math.atan2(dx, dz) + Math.sin(t * 0.7) * 0.05, -Math.atan2(dy, Math.hypot(dx, dz)) * 0.7 + Math.sin(t * 5) * 0.02 * Math.max(0, Math.sin(t * 0.4)), 1.12);
    return { c, b };
  }

  function drawShadows(t: number) {
    // Light-space box around the viewer, nudged towards where they're looking
    const half = 105;
    const k = sky.key;
    const fx = Math.sin(st.yaw), fz = -Math.cos(st.yaw);
    const c: V3 = [st.pos[0] + fx * 60, st.pos[1], st.pos[2] + fz * 60];
    const z = k, x0 = Math.hypot(z[2], z[0]) || 1;
    const x: V3 = [z[2] / x0, 0, -z[0] / x0];
    const y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const tx = (half * 2) / SH;
    const ox = Math.round(dot(x, c) / tx) * tx, oy = Math.round(dot(y, c) / tx) * tx, oz = dot(z, c), D = 420;
    shadowVP = new Float32Array([x[0] / half, y[0] / half, -z[0] / D, 0, x[1] / half, y[1] / half, -z[1] / D, 0, x[2] / half, y[2] / half, -z[2] / D, 0, -ox / half, -oy / half, oz / D, 1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
    gl.viewport(0, 0, SH, SH);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
    // unbind the map from its sampler while it's being drawn
    bind(UNIT.uShadow, black);
    use('treeShadow', { uVP: shadowVP, uTime: t, uWind: 1, uSnow: st.snow });
    for (const p of plants) {
      if (p.nn) { gl.bindVertexArray(p.vn); gl.drawArraysInstanced(gl.TRIANGLES, 0, p.cn, p.nn / 6); }
      if (p.nf) { gl.bindVertexArray(p.vf); gl.drawArraysInstanced(gl.TRIANGLES, 0, p.cf, p.nf / 6); }
    }
    use('meshShadow', { uVP: shadowVP });
    for (const o of Object.values(things)) {
      if (o === things.balloon) continue;
      set(P.meshShadow, { uModel: o.m });
      gl.bindVertexArray(o.v);
      gl.drawArrays(gl.TRIANGLES, 0, o.n);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    bind(UNIT.uShadow, shadowTex);
  }

  let trait = 5;
  function scene(cam: Cam, t: number, to: Target, hPx: number, mirrored: boolean, gain: number) {
    const { c, b } = movingParts(t);
    const night = sky.night;
    const ambG = (sky.u.uAmbUp as V3)[1];
    const lamps = sstep(0.0, 0.5, night + (sky.sun[1] < 0.03 ? 0.25 : 0));
    const flick = 0.92 + 0.08 * Math.sin(t * 11) * Math.sin(t * 7.3);
    const burn = Math.pow(Math.max(0, Math.sin(t * 0.55) * 0.7 + Math.sin(t * 0.23) * 0.5), 1.5) * (0.85 + 0.15 * Math.sin(t * 31));
    const rl = reel.length;
    const slide = t / 7;
    const ia = rl ? Math.floor(slide) % rl : 0, ib = rl ? (ia + 1) % rl : 0;
    const mixT = sstep(0.86, 1, slide % 1);
    const avg: V3 = rl ? ([0, 1, 2].map((i) => reel[ia].avg[i] * (1 - mixT) + reel[ib].avg[i] * mixT) as V3) : [0.1, 0.1, 0.1];
    const L = (col: V3, k: number) => col.map((x) => x * k * lamps);
    const scr = local('drivein', 0, G.SCREEN.y - 3, G.SCREEN.z + 12);
    const lights: [V3, number, number[]][] = [
      [local('cabin', 0, 2.4, 6.8), 26, L(WARM, 0.55 * flick)],
      [local('cabin', 0.95, dock.y + 1.1, dock.from + dock.len), 20, L(WARM, 0.4 * flick)],
      [[S.island.x, Y.island + 22, S.island.z], 95, TREE_COL.map((x) => x * 1.5 * night)],
      [scr, 95, avg.map((x) => x * 1.7 * lamps)],
      [[lanternAt[0], lanternAt[1] + 0.1, lanternAt[2] + 0.3], 17, L(WARM, 0.42 * flick)],
      [[b[0], b[1] - 9, b[2]], 70, [2.6, 1.3, 0.4].map((x) => x * burn * lamps)],
    ];
    const common = {
      uVP: cam.vp, uCam: cam.pos, uTime: t, uWind: 1, uClipY: mirrored ? -0.02 : -100, uShadowVP: shadowVP, uShadowOn: 1, uAutumn: 1 - st.snow,
      uLightPos: lights.flatMap(([p, r]) => [...p, r]), uLightCol: lights.flatMap((l) => l[2]),
      uBeamPos: [c.p[0] + c.dir[0] * 2.4, c.p[1] + 0.85, c.p[2] + c.dir[2] * 2.4, 75], uBeamDir: [c.dir[0], c.dir[1] - 0.04, c.dir[2]], uBeamCol: [1.1, 0.95, 0.7].map((x) => x * lamps),
      ...sky.u,
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.ms ?? to.fb);
    gl.viewport(0, 0, to.w, to.h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // built things first: they hide the most for the least work
    use('mesh', common, { uEmis: [0, 2.2 * lamps * flick, 12 * lamps, 0.12 * lamps + 1.4 * burn * lamps, 0.05 * night, 5 * lamps, 0.25 + 4 * lamps * flick, 2 + 22 * burn] });
    for (const o of Object.values(things)) {
      set(P.mesh, { uModel: o.m, uSnowy: o.snowy });
      gl.bindVertexArray(o.v);
      gl.drawArrays(gl.TRIANGLES, 0, o.n);
    }
    // drive-in screen and marquee
    use('tex', common);
    gl.bindVertexArray(quadV);
    const ry = toLake('drivein');
    const X = (w: number): V3 => [Math.cos(ry) * w, 0, -Math.sin(ry) * w];
    bind(UNIT.uTexA, rl ? reel[ia].t : black);
    bind(UNIT.uTexB, rl ? reel[ib].t : black);
    set(P.tex, { uO: local('drivein', 0, G.SCREEN.y, G.SCREEN.z), uX: X(G.SCREEN.w / 2), uY: [0, G.SCREEN.h / 2, 0], uMix: mixT, uFit: [rl ? reel[ia].asp : 1.5, rl ? reel[ib].asp : 1.5, 0.5, 0], uGlow: 0.3 - 0.21 * night });
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    bind(UNIT.uTexA, sign);
    set(P.tex, { uO: local('drivein', 21, 5.6, 42.25), uX: X(4.4), uY: [0, 2, 0], uMix: 0, uFit: [1024 / 470, 1, 0, 0], uGlow: 0.28 * lamps });
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    use('tree', common);
    for (const p of plants) {
      if (p.nn) { gl.bindVertexArray(mirrored ? p.vnLow : p.vn); gl.drawArraysInstanced(gl.TRIANGLES, 0, mirrored ? p.cf : p.cn, p.nn / 6); }
      if (p.nf) { gl.bindVertexArray(p.vf); gl.drawArraysInstanced(gl.TRIANGLES, 0, p.cf, p.nf / 6); }
    }
    // ground: nested grids that double in size
    use('terrain', common, { uLetter: [world.letter.x, world.letter.y, world.letter.z], uLetterN: [world.letter.nx, world.letter.nz] });
    gl.bindVertexArray(gridVao);
    let hole = [0, 0, -1, 0];
    for (let l = mirrored ? 2 : 0; l < 7; l++) {
      const s = 0.55 * 2 ** l;
      const ox = Math.floor(st.pos[0] / (2 * s)) * 2 * s, oz = Math.floor(st.pos[2] / (2 * s)) * 2 * s;
      set(P.terrain, { uGrid: [ox, oz, s, HALF], uHole: hole });
      gl.drawElements(gl.TRIANGLES, gridI.length, gl.UNSIGNED_SHORT, 0);
      hole = [ox, oz, s * (HALF - 1), 0]; // overlap by a cell so no pixel falls between levels
    }
    if (!mirrored) {
      use('grass', common, { uTile: 60, uSites: [
        S.start.x, S.start.z, 0, 0, S.cabin.x, S.cabin.z, 9, 0, S.goat.x, S.goat.z, 1.6, 0, S.island.x, S.island.z, 3, 0, S.drivein.x, S.drivein.z, 40, 0] });
      gl.bindVertexArray(grassV);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, grass.length / 2, GRASS_N);
      use('water', common, { uRes: [to.w, to.h] });
      gl.bindVertexArray(quadV);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    // sky behind everything
    const rot = cam.view.slice();
    rot[12] = rot[13] = rot[14] = 0;
    const starM = starMatrix(st.hour + (t - st.t) / 3600);
    use('sky', { uInvVP: invert(mul(cam.proj, rot)), uTime: t, uNight: night, uSnow: st.snow, uStars: starM, uGain: gain }, sky.skyU);
    gl.bindVertexArray(triV);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // added light. Alpha (distance) is left alone.
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    if (night > 0.02) {
      use('star', { uVP: cam.vp, uStars: starM, uCam: cam.pos, uTime: t, uNight: night, uPx: hPx / 900, uGain: gain, uCloud: sky.skyU.uCloud });
      gl.bindVertexArray(starV);
      gl.drawArrays(gl.POINTS, 0, stars.length / 7);
    }
    if (lamps > 0.02 && rl) {
      use('beam', { uVP: cam.vp, uTime: t, uCol: avg.map((x) => (x + 0.05) * 0.006 * lamps) });
      gl.bindVertexArray(beamV.v);
      gl.drawArrays(gl.TRIANGLES, 0, beamV.n);
    }
    const glow = { uVP: cam.vp, uCam: cam.pos, uTime: t, uNight: lamps, uScale: (cam.proj[5] * hPx) / 2, uSnowing: st.snow * (0.55 * ambG + 0.006), uTrait: trait, uSmoke: 0.1 * ambG + 0.0012, uClipY: common.uClipY, uGain: 1, uFlies: 1 - st.snow };
    use('glow', glow, { uModel: model(0, 0, 0, 0) });
    gl.bindVertexArray(glowV);
    gl.drawArrays(gl.POINTS, 0, glowN);
    if (lamps > 0.02) {
      set(P.glow, { uModel: c.m, uGain: gain > 1 ? 2.5 : 1 });
      gl.bindVertexArray(carGlow);
      gl.drawArrays(gl.POINTS, 0, 4);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    if (to.ms) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, to.ms);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fb);
      gl.blitFramebuffer(0, 0, to.w, to.h, 0, 0, to.w, to.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
  }
  function render(cam: Cam, t: number, to: Target, rf: Target, gain = 1) {
    // the lake's reflection is the world drawn again from under the water
    if (cam.pos[1] < 160) {
      bind(UNIT.uRefl, black);
      const mv = mul(cam.view, flip);
      scene({ pos: [cam.pos[0], -cam.pos[1], cam.pos[2]], view: mv, proj: cam.proj, vp: mul(cam.proj, mv) }, t, rf, rf.h, true, gain);
    }
    bind(UNIT.uRefl, rf.t);
    scene(cam, t, to, to.h, false, gain);
  }
  function makeBloom(src: WebGLTexture, w: number, h: number, chain: Target[], clampAt = 1) {
    let s = src, sw = w, sh = h;
    for (const [i, b] of chain.entries()) {
      bind(UNIT.uTex, s);
      pass(b, 'down', { uTexel: [1 / sw, 1 / sh], uFirst: i === 0 ? clampAt : 0 });
      s = b.t; sw = b.w; sh = b.h;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = chain.length - 1; i > 0; i--) {
      bind(UNIT.uTex, chain[i].t);
      pass(chain[i - 1], 'up', { uTexel: [1 / chain[i].w, 1 / chain[i].h], uMul: 0.85 });
    }
    gl.disable(gl.BLEND);
    bind(UNIT.uBloom, chain[0].t);
  }

  // ---------------------------------------------------------- exposure
  const lensMin = () => LENSES[st.settings.lens].min;
  const fstop = () => Math.max(STOPS[st.settings.stop], lensMin());
  /** What the meter would do with the current light */
  function metering() {
    const L = Math.exp(st.avg);
    const ev = 12.5 + Math.log2(Math.max(L, 1e-5) / 0.25);
    const f = fstop();
    const isoFor = (s: number) => 100 * 2 ** (Math.log2((f * f) / s) - ev);
    let i = st.settings.shutter;
    if (i === 0) {
      i = 1;
      while (i < 4 && isoFor(SHUTTERS[i].s) > 1600) i++;
    }
    let iso = isoFor(SHUTTERS[i].s);
    let under = 0, nd = 0;
    if (iso > 25600) { under = Math.log2(iso / 25600); iso = 25600; }
    if (iso < 100) { nd = Math.ceil(Math.log2(100 / iso) - 0.3); iso = 100; }
    return { shutter: SHUTTERS[i], iso, under: under < 0.4 ? 0 : under, nd: Math.max(0, nd), f };
  }
  const nice = (iso: number) => {
    const s = [100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600];
    return s.reduce((a, b) => (Math.abs(Math.log(b / iso)) < Math.abs(Math.log(a / iso)) ? b : a));
  };
  const autoExposure = () => {
    const L = Math.exp(st.avg);
    return (0.36 * Math.pow(clamp(L / 0.25, 0.0001, 3), 0.29)) / Math.max(L, 1e-5);
  };
  const grainFor = (iso: number) => 0.022 * Math.pow(iso / 100, 0.3);

  // ---------------------------------------------------------- subjects
  const subjects: { id: SubjectId; at: (t: number) => V3; r: number; min: number }[] = [
    { id: 'mailbox', at: () => [mailAt[0], mailAt[1] + 1.2, mailAt[2]], r: 0.35, min: 0.05 },
    { id: 'tree', at: () => [S.island.x, Y.island + treeTop * 0.55, S.island.z], r: treeTop * 0.5, min: 0.1 },
    { id: 'drivein', at: () => local('drivein', 0, G.SCREEN.y, G.SCREEN.z), r: 9, min: 0.05 },
    { id: 'cabin', at: () => local('cabin', 0, 2.6, 3.4), r: 4.6, min: 0.05 },
    { id: 'letter', at: () => [world.letter.x, world.letter.y, world.letter.z], r: 22, min: 0.055 },
    { id: 'balloon', at: (t) => { const b = balloonAt(t); return [b[0], b[1] + 1, b[2]]; }, r: 9, min: 0.05 },
    { id: 'goat', at: () => [S.goat.x, Y.goat + 2.1, S.goat.z], r: 0.65, min: 0.05 },
    { id: 'lights', at: (t) => { const c = carAt(t).p; return [c[0], c[1] + 1, c[2]]; }, r: 2, min: 0.02 },
  ];
  /** Which subjects are inside the frame and big enough. `read` checks nothing is in the way. */
  function framed(cam: Cam, t: number, read?: (u: number, v: number) => number): SubjectId[] {
    const out: SubjectId[] = [];
    for (const s of subjects) {
      const p = s.at(t);
      const m = cam.vp;
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      if (w < 0.3) continue;
      const u = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
      const v = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
      const size = (cam.proj[5] * s.r) / w;
      if (Math.abs(u) > 0.97 || Math.abs(v) > 0.97 || size < s.min) continue;
      if (read) {
        const d = Math.hypot(p[0] - cam.pos[0], p[1] - cam.pos[1], p[2] - cam.pos[2]);
        let seen = 0;
        const k = size * 0.55, a = cam.proj[5] / cam.proj[0];
        for (const [x, y] of [[0, 0], [k, 0], [-k, 0], [0, k], [0, -k], [k * 0.6, k * 0.6], [-k * 0.6, k * 0.6]]) {
          const z = read((u + x / a) * 0.5 + 0.5, (v + y) * 0.5 + 0.5);
          if (z > d - s.r * 2.2 - 1.5 && z < d + s.r * 3 + 60) seen++;
        }
        if (seen < 2) continue;
      }
      out.push(s.id);
    }
    return out;
  }

  // ---------------------------------------------------------- walking
  const inDock = (x: number, z: number) => {
    const ry = toLake('cabin');
    const dx = x - S.cabin.x, dz = z - S.cabin.z;
    const lx = dx * Math.cos(ry) - dz * Math.sin(ry), lz = dx * Math.sin(ry) + dz * Math.cos(ry);
    return Math.abs(lx) < 0.95 && lz > dock.from - 0.6 && lz < dock.from + dock.len + 0.1;
  };
  const ground = (x: number, z: number) => {
    const h = sampleHeight(world.height, x, z);
    return inDock(x, z) ? Math.max(h, 0.55) : h;
  };
  const SOLID: [number, number, number][] = [
    [S.cabin.x, S.cabin.z, 5.2], [S.goat.x, S.goat.z, 1.9], [mailAt[0], mailAt[2], 0.45], [S.island.x, S.island.z, 4.5],
    ...[-10, -5, 0, 5, 10].map((x) => { const p = local('drivein', x, 0, G.SCREEN.z - 1); return [p[0], p[2], 2.6] as [number, number, number]; }),
    (() => { const p = local('drivein', 0, 0, 34); return [p[0], p[2], 3] as [number, number, number]; })(),
  ];
  let steps = 0;
  let onStep: () => void = () => {};
  function walk(dt: number) {
    const k = st.keys;
    let mx = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0) + st.stick[0];
    let mz = (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0) + st.stick[1];
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    const sp = (k.has('shift') ? 15 : 5) * (st.raised ? 0.35 : 1);
    const c = Math.cos(st.yaw), s = Math.sin(st.yaw);
    const tx = (c * mx + s * mz) * sp, tz = (s * mx - c * mz) * sp;
    const e = 1 - Math.exp(-dt * 9);
    st.vx += (tx - st.vx) * e;
    st.vz += (tz - st.vz) * e;
    let nx = st.pos[0] + st.vx * dt, nz = st.pos[2] + st.vz * dt;
    // bump into things
    const push = (ox: number, oz: number, r: number) => {
      const dx = nx - ox, dz = nz - oz, d = Math.hypot(dx, dz);
      if (d < r && d > 1e-4) { nx = ox + (dx / d) * r; nz = oz + (dz / d) * r; }
    };
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const e2 = cells.get(key(nx + i * 8, nz + j * 8));
      if (e2) for (let q = 0; q < e2.length; q += 3) push(e2[q], e2[q + 1], e2[q + 2]);
    }
    for (const o of SOLID) push(...o);
    const ok = (x: number, z: number) => {
      const h = ground(x, z);
      return h > -0.35 && Math.hypot(x, z) < 610 && (h - ground(st.pos[0], st.pos[2]) < Math.hypot(x - st.pos[0], z - st.pos[2]) * 1.25 + 0.02);
    };
    if (ok(nx, nz)) { st.pos[0] = nx; st.pos[2] = nz; }
    else if (ok(nx, st.pos[2])) st.pos[0] = nx;
    else if (ok(st.pos[0], nz)) st.pos[2] = nz;
    const y = ground(st.pos[0], st.pos[2]);
    st.pos[1] += (y - st.pos[1]) * (1 - Math.exp(-dt * 14));
    const v = Math.hypot(st.vx, st.vz);
    st.bob += v * dt;
    if (Math.floor(st.bob / 1.6) !== steps) { steps = Math.floor(st.bob / 1.6); if (v > 1) onStep(); }
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const eye = (): V3 => [st.pos[0], st.pos[1] + 1.66 + (calm || st.raised ? 0 : Math.sin((st.bob / 1.6) * Math.PI * 2) * 0.028 * Math.min(1, Math.hypot(st.vx, st.vz) / 3)), st.pos[2]];

  // ---------------------------------------------------------- frame loop
  let frame = { x: 0, y: 0, w: 1, h: 1 };
  function layout() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const top = ch * 0.05, room = ch - top - (cw < 760 ? 210 : 132);
    let w = cw * 0.94, h = (w * 2) / 3;
    if (h > room) { h = room; w = h * 1.5; }
    frame = { x: (cw - w) / 2, y: top + (room - h) / 2, w, h };
  }
  const tanFor = (mm: number) => SENSOR_H / 2 / mm;
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(canvas.clientWidth * dpr * quality)), h = Math.max(2, Math.round(canvas.clientHeight * dpr * quality));
    layout();
    if (w === W && h === H) return;
    W = w; H = h;
    canvas.width = w; canvas.height = h;
    [live, refl, dofT, ...bloom].forEach(free);
    live = target(w, h, { samples: 4 });
    refl = target(w >> 1, h >> 1, { depth: true });
    dofT = target(w, h);
    bloom = blooms(w, h);
  }

  const pbo = gl.createBuffer()!;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STREAM_READ);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  let fence: WebGLSync | null = null;
  function readMeter(af: [number, number]) {
    if (fence) {
      const s = gl.clientWaitSync(fence, 0, 0);
      if (s === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(fence);
      fence = null;
      const d = new Float32Array(4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, d);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      if (Number.isFinite(d[0])) {
        st.avg += (d[0] - st.avg) * 0.12;
        if (!st.focusHeld) st.focus = clamp(d[1], 0.4, 5000);
      }
    }
    bind(UNIT.uTex, bloom[2].t);
    bind(UNIT.uScene, live!.t);
    pass(meter, 'meter', { uAf: af });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }

  let last = performance.now();
  let ema = 16;
  let slow = 0;
  let hud: (h: Hud) => void = () => {};
  let hudAt = 0;
  let raf = 0;
  let paused = false;

  function liveCam(): Cam {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const goal = st.raised ? (tanFor(LENSES[st.settings.lens].mm) * ch) / frame.h : cw < ch ? 0.72 : 0.56;
    st.fov += (goal - st.fov) * (st.fov === 1.05 ? 1 : 0.22);
    // put the optical axis in the middle of the frame, not the middle of the window
    const shift: [number, number] = st.raised ? [((frame.x + frame.w / 2) / cw) * 2 - 1, 1 - ((frame.y + frame.h / 2) / ch) * 2] : [0, 0];
    let pos = eye(), yaw = st.yaw, pitch = st.pitch;
    if (st.title && !calm) { yaw += Math.sin(st.t * 0.07) * 0.09; pitch += Math.sin(st.t * 0.05) * 0.015; pos = [pos[0] + Math.sin(st.t * 0.06) * 0.8, pos[1], pos[2]]; }
    return camera(pos, yaw, pitch, st.fov, cw / ch, { shift });
  }

  function tick(now: number) {
    if (dead) return;
    raf = requestAnimationFrame(tick);
    const ms = now - last;
    last = now;
    if (paused || document.hidden || st.exposing) return;
    const dt = Math.min(ms / 1000, 0.05);
    ema += (Math.min(ms, 100) - ema) * 0.05;
    // drop resolution if the machine can't keep up
    slow = ema > 24 ? slow + 1 : 0;
    if (slow > 50 && quality > 0.45) { quality *= 0.82; slow = 0; ema = 16; }
    resize();
    st.t += dt;
    st.hour = (st.hour + (dt * st.speed * 1.3) / 60) % 24;
    if (!st.title) walk(dt);
    else st.pos[1] = ground(st.pos[0], st.pos[2]);
    trait = Math.floor(st.t / 6) % opt.traits.length;
    relight();
    const cam = liveCam();
    sortTrees(st.raised ? 0.56 / st.fov : 1);
    drawShadows(st.t);
    render(cam, st.t, live!, refl!);
    let src = live!.t;
    st.focusShown += (st.focus - st.focusShown) * 0.16;
    if (st.raised) {
      const mm = LENSES[st.settings.lens].mm;
      // circle of confusion, from the thin lens equation, as pixels on this canvas
      const A = mm / fstop() / 1000, F = Math.max(st.focusShown, 0.4), fl = mm / 1000;
      const px = ((A * fl) / (F - fl) / (SENSOR_H / 1000)) * (frame.h / canvas.clientHeight) * H * 0.5;
      bind(UNIT.uTex, src);
      pass(dofT!, 'dof', { uRes: [W, H], uFocus: F, uAper: px });
      src = dofT!.t;
    }
    makeBloom(src, W, H, bloom);
    readMeter(st.raised ? [(frame.x + frame.w / 2) / canvas.clientWidth, 1 - (frame.y + frame.h / 2) / canvas.clientHeight] : [0.5, 0.5]);
    st.exposure += (autoExposure() - st.exposure) * 0.09;
    const m = metering();
    bind(UNIT.uTex, src);
    pass(null, 'final', { uExp: st.exposure * (st.raised ? 2 ** -Math.min(m.under, 5) : 1), uGrain: st.raised ? grainFor(m.iso) * 0.8 : 0.018, uSeed: (now % 1000) / 1000, uVig: 0.34, uStock: st.raised ? st.settings.stock : 0, uRes: [W, H] });
    if (now - hudAt > 90) {
      hudAt = now;
      let inFrame: SubjectId[] = [];
      if (st.raised) inFrame = framed(shotCam(st.t), st.t).filter((s) => s !== 'lights');
      hud({ frame, focus: st.focus, iso: nice(m.iso), shutter: m.shutter.label, under: m.under, nd: m.nd, hour: st.hour, sun: (Math.asin(sky.sun[1]) * 180) / Math.PI, trait, inFrame, fps: 1000 / ema });
    }
  }

  // ---------------------------------------------------------- taking the picture
  const PW = 1800, PH = 1200;
  function shotCam(_t: number, o: Parameters<typeof camera>[5] = {}) {
    return camera(eye(), st.yaw, st.pitch, tanFor(LENSES[st.settings.lens].mm), 1.5, o);
  }
  /**
   * A photograph is an average. Each sample renders the whole world from a different point on the
   * lens and a different moment while the shutter is open; the blur is whatever those disagree about.
   */
  async function shoot(onProgress: (p: number, n: number) => void): Promise<Shot> {
    st.exposing = true;
    st.keys.clear();
    st.vx = st.vz = 0;
    const m = metering();
    const lens = LENSES[st.settings.lens];
    const R = lens.mm / m.f / 2000;
    const long = m.shutter.s >= 600;
    const F = Math.max(st.focus, 0.4);
    const t0 = st.t;
    const photo = target(PW, PH, { depth: true });
    const rf = target(PW >> 1, PH >> 1, { depth: true });
    const acc = target(PW, PH, { f32: float32Blend });
    const chain = blooms(PW, PH);
    const strength = ((2 * R * (lens.mm / 1000)) / (F - lens.mm / 1000) / 0.0149) * PH; // blur at infinity, px
    const total = long ? 420 : m.shutter.s >= 1 ? 260 : strength > 25 ? 256 : strength > 6 ? 160 : 80;
    const keepHour = st.hour;
    const dark = sky.night > 0.75;
    gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const under = Math.min(m.under, 5);
    // A long exposure at night gathers far more starlight than the eye does
    const gain = dark ? (long ? 13 : m.shutter.s >= 8 ? 3.2 : 1.5) : 1;
    const exp = autoExposure() * 2 ** -under * (dark && m.shutter.s >= 8 ? 0.85 : 1);
    let ids: SubjectId[] = [];
    let skyShare = 0;
    sortTrees(0.56 / tanFor(lens.mm), true);
    let i = 0;
    let batch = 3;
    let stamp = performance.now();
    const seen = new Set<SubjectId>();
    const px = new Float32Array(4);
    const read = (u: number, v: number) => {
      gl.readPixels(clamp(Math.round(u * PW), 0, PW - 1), clamp(Math.round(v * PH), 0, PH - 1), 1, 1, gl.RGBA, gl.FLOAT, px);
      return px[3];
    };
    try {
      while (i < total) {
        for (let k = 0; k < batch && i < total; k++, i++) {
          // golden-angle disc across the aperture, shuffled so time and position don't line up
          const j = (i * 97 + 13) % total;
          const r = Math.sqrt((j + 0.5) / total) * R, a = j * 2.39996323;
          const jx = ((i * 0.754877666) % 1) - 0.5, jy = ((i * 0.569840296) % 1) - 0.5;
          const t = t0 + ((i + ((i * 0.618034) % 1)) / total) * m.shutter.s;
          if (i % (m.shutter.s >= 1 ? 8 : 40) === 0) { movingParts(t); drawShadows(t); }
          const cam = shotCam(t, { lens: [Math.cos(a) * r, Math.sin(a) * r], focus: F, jitter: [(jx * 2) / PW, (jy * 2) / PH] });
          render(cam, t, photo, rf, gain);
          if (i === 0) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, photo.fb);
            framed(shotCam(t), t, read).forEach((s) => s !== 'lights' && seen.add(s));
            for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) skyShare += read((x + 0.5) / 6, (y + 0.5) / 5) > 9000 ? 1 / 30 : 0;
          }
          if (dark && m.shutter.s >= 1 && i % 6 === 0 && !seen.has('lights') && framed(cam, t).includes('lights')) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, photo.fb);
            if (framed(cam, t, read).includes('lights')) seen.add('lights');
          }
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          bind(UNIT.uTex, photo.t);
          pass(acc, 'copy', { uMul: 1 });
          gl.disable(gl.BLEND);
        }
        // let the picture build up on screen
        develop(acc, chain, i, exp, m.iso, false);
        onProgress(i, total);
        await new Promise((r) => requestAnimationFrame(r));
        if (dead) throw new Error('closed');
        const now = performance.now();
        batch = clamp(Math.round(batch * clamp(48 / (now - stamp), 0.6, 1.5)), 1, 16);
        stamp = now;
      }
      if (dark && long && skyShare > 0.2) seen.add('trails');
      ids = [...seen];
      const out = gl.createFramebuffer()!;
      const ot = tex(SCRATCH, PW, PH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ot, 0);
      develop(acc, chain, total, exp, m.iso, true, { fb: out, t: ot, w: PW, h: PH, rb: [] });
      const d = new Uint8Array(PW * PH * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out);
      gl.readPixels(0, 0, PW, PH, gl.RGBA, gl.UNSIGNED_BYTE, d);
      gl.deleteFramebuffer(out);
      gl.deleteTexture(ot);
      const c = document.createElement('canvas');
      c.width = PW;
      c.height = PH;
      const img = new ImageData(PW, PH);
      for (let y = 0; y < PH; y++) img.data.set(d.subarray((PH - 1 - y) * PW * 4, (PH - y) * PW * 4), y * PW * 4);
      c.getContext('2d')!.putImageData(img, 0, 0);
      const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('encode'))), 'image/jpeg', 0.93));
      if (m.shutter.s >= 8) st.hour = (keepHour + m.shutter.s / 3600) % 24;
      return { url: URL.createObjectURL(blob), subjects: ids, lens: lens.name, f: m.f, shutter: m.shutter.label, iso: nice(m.iso), focus: F, hour: keepHour, stock: st.settings.stock, samples: total, under: m.under, nd: m.nd };
    } finally {
      [photo, rf, acc, ...chain].forEach(free);
      st.exposing = false;
      last = performance.now();
      ema = 16;
      sorted.x = 1e9;
    }
  }
  function develop(acc: Target, chain: Target[], n: number, exp: number, iso: number, final: boolean, to?: Target) {
    // acc holds a sum of n samples, so everything downstream divides by n
    makeBloom(acc.t, PW, PH, chain, 1 / n);
    bind(UNIT.uTex, acc.t);
    const u = { uExp: exp / n, uGrain: grainFor(iso), uSeed: 0.37, uVig: 0.3, uStock: st.settings.stock, uRes: [PW, PH] };
    if (final) { pass(to!, 'final', u); return; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0.03, 0.028, 0.026, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const k = W / canvas.clientWidth;
    gl.disable(gl.DEPTH_TEST);
    gl.viewport(Math.round(frame.x * k), Math.round((canvas.clientHeight - frame.y - frame.h) * k), Math.round(frame.w * k), Math.round(frame.h * k));
    gl.bindVertexArray(triV);
    use('final', u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------- places to stand
  const face = (from: V3, to: V3) => {
    const dx = to[0] - from[0], dy = to[1] - from[1] - 1.66, dz = to[2] - from[2];
    return { yaw: Math.atan2(dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  };
  const onShore = (deg: number, back: number): V3 => {
    const a = (deg * Math.PI) / 180;
    const r = lakeR(a) + back;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    return [x, ground(x, z), z];
  };
  const vantage: Record<SubjectId, { pos: () => V3; lens: number }> = {
    mailbox: { pos: () => { const x = mailAt[0] + 1.7, z = mailAt[2] + 2.9; return [x, ground(x, z), z]; }, lens: 1 },
    tree: { pos: () => onShore(112, 4), lens: 1 },
    drivein: { pos: () => { const p = local('drivein', 7, 0, 31); return [p[0], ground(p[0], p[2]), p[2]]; }, lens: 1 },
    cabin: { pos: () => { const p = local('cabin', -0.3, 0, dock.from + dock.len - 0.8); return [p[0], ground(p[0], p[2]), p[2]]; }, lens: 1 },
    letter: { pos: () => onShore(88, 3), lens: 2 },
    balloon: { pos: () => onShore(75, 4), lens: 2 },
    goat: { pos: () => { const p = local('goat', 1.6, 0, 6.5); return [p[0], ground(p[0], p[2]), p[2]]; }, lens: 2 },
    trails: { pos: () => onShore(100, 4), lens: 0 },
    lights: { pos: () => { const a = 1.8, r = roadR(a) - 5.5; const x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, ground(x, z), z]; }, lens: 1 },
  };
  function goTo(id: SubjectId) {
    const v = vantage[id];
    st.pos = v.pos();
    const s = subjects.find((q) => q.id === id);
    const at: V3 = id === 'trails' ? [S.island.x, 85, S.island.z - 40] : id === 'lights' ? (() => { const a = 1.6, r = roadR(a); const x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, ground(x, z) + 1.5, z] as V3; })() : s!.at(st.t);
    const f = face(st.pos, at);
    st.yaw = f.yaw;
    st.pitch = f.pitch;
    st.vx = st.vz = 0;
    st.settings.lens = v.lens;
    // The two night shots need the dark and a slow shutter, so set those up as well
    if (id === 'trails' || id === 'lights') {
      if (sky.night < 0.95) st.hour = 20;
      st.settings.shutter = SHUTTERS.findIndex((q) => q.s === (id === 'trails' ? 5400 : 8));
    } else st.settings.shutter = 0;
    if (id === 'lights') {
      // the car is about twelve seconds away
      const now = (1.1 + (st.t * 13) / 272) % (Math.PI * 2);
      st.t += (((1.02 - now + Math.PI * 4) % (Math.PI * 2)) * 272) / 13;
    }
    st.focusHeld = false;
    sorted.x = 1e9;
  }

  st.pos[1] = ground(st.pos[0], st.pos[2]);
  relight(true);
  const lost = (e: Event) => { e.preventDefault(); opt.onError('The graphics context was lost. Reload to keep shooting.'); dead = true; };
  canvas.addEventListener('webglcontextlost', lost);
  raf = requestAnimationFrame(tick);

  return {
    st,
    tips: tol.tips.length,
    sunset: sunset(day),
    set onHud(f: (h: Hud) => void) { hud = f; },
    set onStep(f: () => void) { onStep = f; },
    look(dx: number, dy: number) {
      const k = (st.raised ? st.fov * 1.7 : 1) * 0.0024;
      st.yaw += dx * k;
      st.pitch = clamp(st.pitch - dy * k, -1.35, 1.45);
    },
    raise(on: boolean) { st.raised = on; layout(); sorted.x = 1e9; },
    setHour(h: number) { st.hour = ((h % 24) + 24) % 24; },
    setSnow(on: boolean) { st.snow = on ? 1 : 0; relight(true); },
    pause(p: boolean) { paused = p; },
    goTo,
    shoot,
    destroy() {
      dead = true;
      cancelAnimationFrame(raf);
      canvas.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
    get waterNear() { return clamp(1 - (Math.hypot(st.pos[0], st.pos[2]) - lakeR(Math.atan2(st.pos[2], st.pos[0]))) / 60, 0, 1); },
    get onRoad() { return roadDist(st.pos[0], st.pos[2]) < 3.2; },
    get night() { return sky.night; },
  };
}
export type Engine = ReturnType<typeof createEngine>;
export { SIZE };
