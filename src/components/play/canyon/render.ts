import { CHUNK, hash } from './canyon';
import type { Flight } from './flight';
import type { Baked, Crease } from './paper';
import { SCENE_F, SCENE_V, SHADE_F, SHADE_V, SHEET_F, SHEET_V, SKY_F, SKY_V } from './shaders';

type V3 = [number, number, number];
type M4 = Float32Array;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mul = (a: M4, b: M4): M4 => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
};
/** columns: right, forward, up, position. That's the sheet's x, y, z */
const pose = (r: V3, f: V3, u: V3, p: V3, s = 1): M4 => new Float32Array([...r.map((v) => v * s), 0, ...f.map((v) => v * s), 0, ...u.map((v) => v * s), 0, ...p, 1]);
const look = (r: V3, u: V3, f: V3, e: V3): M4 => new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, e), -dot(u, e), dot(f, e), 1]);
const persp = (tan: number, asp: number, n: number, f: number): M4 => new Float32Array([1 / (tan * asp), 0, 0, 0, 0, 1 / tan, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
const ortho = (w: number, n: number, f: number): M4 => new Float32Array([1 / w, 0, 0, 0, 0, 1 / w, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
const hex = (c: number): V3 => [(c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255].map((v) => v * v) as V3;

type Mood = { top: V3; low: V3; haze: V3; sun: V3; sky: V3; ground: V3; disc: V3; glow: V3; night: number };
const mood = (top: number, low: number, haze: number, sun: V3, sky: V3, ground: V3, disc: number, glow: V3, night = 0): Mood => ({ top: hex(top), low: hex(low), haze: hex(haze), sun, sky, ground, disc: hex(disc), glow, night });
/** one every 750 m, then round again */
const MOODS = [
  mood(0x3f8f9c, 0xf7dcb0, 0xf3cfa4, [1.12, 0.93, 0.68], [0.27, 0.36, 0.42], [0.2, 0.13, 0.09], 0xfff0c4, [0.14, 0.08, 0.02]),
  mood(0x2b7fa8, 0xd9e8d8, 0xd4dfd2, [1.15, 1.05, 0.9], [0.3, 0.38, 0.44], [0.18, 0.14, 0.1], 0xfffbe4, [0.06, 0.06, 0.04]),
  mood(0x47679a, 0xffb977, 0xf6a873, [1.25, 0.76, 0.42], [0.25, 0.27, 0.38], [0.22, 0.11, 0.07], 0xffe39a, [0.24, 0.1, 0.02]),
  mood(0x352f66, 0xf2716a, 0xc4607a, [1.0, 0.44, 0.38], [0.24, 0.2, 0.36], [0.16, 0.07, 0.1], 0xff9a5c, [0.2, 0.04, 0.03], 0.35),
  mood(0x0f1738, 0x35507c, 0x2b426c, [0.42, 0.54, 0.82], [0.09, 0.13, 0.24], [0.04, 0.05, 0.08], 0xf4efd8, [0.02, 0.03, 0.05], 1),
];
export const moodAt = (z: number): Mood => {
  const k = Math.max(0, z) / 750;
  const i = Math.floor(k) % MOODS.length;
  let t = k - Math.floor(k);
  t = Math.max(0, (t - 0.45) / 0.55); t = t * t * (3 - 2 * t);
  const a = MOODS[i], b = MOODS[(i + 1) % MOODS.length];
  const o = {} as Record<string, V3 | number>;
  for (const q of Object.keys(a) as (keyof Mood)[]) o[q] = q === 'night' ? lerp(a.night, b.night, t) : mix3(a[q] as V3, b[q] as V3, t);
  return o as Mood;
};

export type Shot = {
  baked: Baked;
  creases: Crease[];
  /** how strongly the creases show, and how battered the sheet is */
  guide: number; worn: number;
  /** 0: on the cutting mat. 1: in the canyon. */
  away: number;
  /** pulled back, ready to throw */
  pull: number;
  tilt: number;
  /** off the mat, so it can turn over */
  lift: number;
  flying: boolean;
};

export function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('no webgl2');
  const prog = (v: string, f: string) => {
    const p = gl.createProgram()!;
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const h = gl.createShader(t)!;
      gl.shaderSource(h, s); gl.compileShader(h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h) ?? 'shader');
      gl.attachShader(p, h);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    const at = new Map<string, WebGLUniformLocation | null>();
    const u = (n: string) => { if (!at.has(n)) at.set(n, gl.getUniformLocation(p, n)); return at.get(n)!; };
    return {
      use: () => gl.useProgram(p),
      f: (n: string, v: number) => gl.uniform1f(u(n), v),
      i: (n: string, v: number) => gl.uniform1i(u(n), v),
      v: (n: string, v: V3) => gl.uniform3f(u(n), ...v),
      m: (n: string, v: M4) => gl.uniformMatrix4fv(u(n), false, v),
      u,
    };
  };
  const scene = prog(SCENE_V, SCENE_F), sheet = prog(SHEET_V, SHEET_F), shade = prog(SHADE_V, SHADE_F), sky = prog(SKY_V, SKY_F);

  const buffer = (stride: number, attrs: number[]) => {
    const vao = gl.createVertexArray(), vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    let o = 0;
    attrs.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, o * 4); o += n; });
    let n = 0;
    return {
      set(d: Float32Array, use: number = gl.DYNAMIC_DRAW) { gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, d, use); n = d.length / stride; },
      draw(mode: number = gl.TRIANGLES) { if (n) { gl.bindVertexArray(vao); gl.drawArrays(mode, 0, n); } },
      free() { gl.deleteVertexArray(vao); gl.deleteBuffer(vbo); },
    };
  };
  const paper = buffer(5, [3, 2]), lines = buffer(5, [3, 2]), desk = buffer(5, [3, 2]), extras = buffer(8, [3, 1, 3, 1]);
  const blank = gl.createVertexArray();
  desk.set(new Float32Array([-30, -30, 0, 0, 0, 30, -30, 0, 0, 0, 30, 30, 0, 0, 0, -30, -30, 0, 0, 0, 30, 30, 0, 0, 0, -30, 30, 0, 0, 0]));

  // ---- shadows
  const SIZE = 2048;
  const depth = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, depth);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SIZE, SIZE);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers([gl.NONE]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // ---- paper grain: fibres in red, soft noise in green and blue
  const grain = gl.createTexture();
  {
    const N = 256, d = new Uint8Array(N * N * 4);
    const layer = (cells: number, k: number) => (x: number, y: number) => {
      const u = (x / N) * cells, v = (y / N) * cells, i = Math.floor(u), j = Math.floor(v);
      const a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b);
      const h = (p: number, q: number) => hash(p % cells, q % cells, k);
      return lerp(lerp(h(i, j), h(i + 1, j), s), lerp(h(i, j + 1), h(i + 1, j + 1), s), t);
    };
    const oct = (c: number, k: number) => { const l = [0, 1, 2, 3].map((o) => layer(c << o, k + o)); return (x: number, y: number) => l.reduce((m, f, o) => m + f(x, y) * [0.52, 0.26, 0.14, 0.08][o], 0); };
    const g = oct(16, 1), b = oct(4, 9);
    const fib = new Float32Array(N * N).fill(0.5);
    for (let i = 0; i < 2600; i++) {
      let x = hash(i, 1) * N, y = hash(i, 2) * N, a = hash(i, 3) * 6.28;
      const tone = (hash(i, 4) - 0.5) * 0.5;
      for (let s = 0; s < 14; s++) { const q = (((y | 0) + N) % N) * N + (((x | 0) + N) % N); fib[q] += tone * 0.6; x += Math.cos(a); y += Math.sin(a); a += (hash(i, s, 5) - 0.5) * 0.5; }
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      d[i * 4] = Math.max(0, Math.min(255, (fib[i] + (hash(x, y, 6) - 0.5) * 0.3) * 255));
      d[i * 4 + 1] = g(x, y) * 255; d[i * 4 + 2] = b(x, y) * 255; d[i * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, grain);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
  const photo = gl.createTexture();
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  function setPhoto(img: CanvasImageSource & { width: number; height: number }) {
    const c = document.createElement('canvas');
    c.width = 1448; c.height = 1024;
    const k = Math.max(c.width / img.width, c.height / img.height);
    c.getContext('2d')!.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
    gl!.bindTexture(gl!.TEXTURE_2D, photo);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, c);
    gl!.generateMipmap(gl!.TEXTURE_2D);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR_MIPMAP_LINEAR);
    for (const w of [gl!.TEXTURE_WRAP_S, gl!.TEXTURE_WRAP_T]) gl!.texParameteri(gl!.TEXTURE_2D, w, gl!.CLAMP_TO_EDGE);
    if (aniso) gl!.texParameterf(gl!.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }

  // ---- canyon chunks, a few rows a frame
  let chunks = new Map<number, ReturnType<typeof buffer>>();
  let job: { k: number; g: Generator<void, Float32Array> } | null = null;
  let owner: Flight['c'] | null = null;
  const AHEAD = 7;
  function stream(f: Flight, budget: number) {
    if (owner?.seed !== f.c.seed) { chunks.forEach((c) => c.free()); chunks = new Map(); job = null; }
    owner = f.c;
    const at = Math.floor((f.z - 12) / CHUNK);
    for (const [k, c] of chunks) if (k < at - 1 || k > at + AHEAD + 1) { c.free(); chunks.delete(k); }
    const t = performance.now();
    while (performance.now() - t < budget) {
      if (!job) {
        let k = at - 1;
        while (k <= at + AHEAD && chunks.has(k)) k++;
        if (k > at + AHEAD) return true;
        job = { k, g: f.c.mesh(k) };
      }
      const r = job.g.next();
      if (r.done) { const b = buffer(8, [3, 1, 3, 1]); b.set(r.value, gl!.STATIC_DRAW); chunks.set(job.k, b); job = null; }
    }
    return false;
  }

  // ---- camera
  let W = 1, Ht = 1, dpr = 1;
  const cam = { eye: [0, 0, 0] as V3, at: [0, 0, 1] as V3, yaw: 0, tan: 0.6, roll: 0, shake: 0 };
  let trail: V3[] = [];
  let trailT = 0, trail0 = 0;
  function resize(scale = 1) {
    dpr = Math.min(devicePixelRatio || 1, 1.7) * scale;
    W = Math.max(1, Math.round(canvas.clientWidth * dpr)); Ht = Math.max(1, Math.round(canvas.clientHeight * dpr));
    canvas.width = W; canvas.height = Ht;
  }
  const wide = () => W / Ht > 1;
  /** the sheet lies nose right on a wide screen, nose up on a tall one */
  const stage = () => {
    const asp = W / Ht, tan = 0.5;
    const D = wide() ? Math.max(1.72, 1.9 / asp) / tan : Math.max(2.35, 1.22 / asp) / tan;
    return { tan, D, dy: wide() ? 0.1 : 0.12 };
  };
  /** a point on the screen (−1..1, y up) to a point on the sheet as it lies */
  function toSheet(nx: number, ny: number): [number, number] {
    const { tan, D, dy } = stage();
    const x = nx * (W / Ht) * tan * D, y = ny * tan * D - dy;
    return wide() ? [-y, x] : [x, y];
  }
  function fromSheet(x: number, y: number): [number, number] {
    const { tan, D, dy } = stage();
    const [sx, sy] = wide() ? [y, -x] : [x, y];
    return [sx / ((W / Ht) * tan * D), (sy + dy) / (tan * D)];
  }

  const body = (f: Flight, back = 0): M4 => {
    const cp = Math.cos(f.pitch), F: V3 = [Math.sin(f.yaw) * cp, Math.sin(f.pitch), Math.cos(f.yaw) * cp];
    const r0 = unit(cross(F, [0, 1, 0])), u0 = cross(r0, F);
    const c = Math.cos(f.bank), s = Math.sin(f.bank);
    const r = add([r0[0] * c, r0[1] * c, r0[2] * c], u0, s), u = add([u0[0] * c, u0[1] * c, u0[2] * c], r0, -s);
    return pose(r, F, u, add([f.x, f.y, f.z], F, -back));
  };

  const bits: number[] = [];
  const tri = (a: V3, b: V3, c: V3, col: V3, m = 3) => { for (const p of [a, b, c]) bits.push(...p, 0.5, ...col, m); };
  function dress(f: Flight, t: number, flying: boolean) {
    bits.length = 0;
    for (const v of f.c.vents(f.z - 40, f.z + 430)) {
      const b = f.c.base(v.z);
      // paper cranes, going round
      for (let i = 0; i < 6; i++) {
        const h = (k: number) => hash(v.seed, i, k);
        const w = 0.55 + h(1) * 0.25, a = t * w + i * 1.047 + h(2);
        const r = 5 + h(3) * 7, y = b + 20 + ((h(4) * 48 + t * 1.6) % 48);
        const p: V3 = [v.x + Math.cos(a) * r, y, v.z + Math.sin(a) * r];
        const F: V3 = [-Math.sin(a), 0.08, Math.cos(a)], R: V3 = [Math.cos(a), 0.45, Math.sin(a)];
        const at = (x: number, u: number, z: number): V3 => [p[0] + (R[0] * x + F[0] * z) * 1.25, p[1] + (R[1] * x + u) * 1.25, p[2] + (R[2] * x + F[2] * z) * 1.25];
        const fl = Math.sin(t * 5 + i * 2) * 0.55 * (Math.sin(t * 0.7 + i) > -0.2 ? 1 : 0.15) + 0.25;
        const c1: V3 = i % 3 === 0 ? [0.93, 0.36, 0.24] : [0.98, 0.95, 0.87], c2: V3 = [c1[0] * 0.86, c1[1] * 0.84, c1[2] * 0.84];
        tri(at(0, 0, 0.7), at(0, 0, -0.6), at(1.7, fl * 1.7, -0.25), c1);
        tri(at(0, 0, 0.7), at(-1.7, fl * 1.7, -0.25), at(0, 0, -0.6), c2);
        tri(at(0.09, 0, 0.5), at(-0.09, 0, 0.5), at(0, 0.75, 1.35), c1);
        tri(at(0, 0.75, 1.35), at(0, 0.5, 1.7), at(0, 0.6, 1.25), c2);
        tri(at(0.09, 0, -0.4), at(-0.09, 0, -0.4), at(0, 0.7, -1.4), c2);
      }
      // scraps on the way up, so you can see the air
      for (let i = 0; i < 34; i++) {
        const h = (k: number) => hash(v.seed, i + 50, k);
        const q = (h(1) + t * (0.05 + h(2) * 0.05)) % 1, a = h(3) * 6.28 + t * 0.9, r = 2 + h(4) * 9 + q * 2;
        const p: V3 = [v.x + Math.cos(a) * r, b + 3 + q * 66, v.z + Math.sin(a) * r];
        const s = 0.32 * Math.min(1, (1 - q) * 5), e = t * 3 + i, X: V3 = [Math.cos(e) * s, Math.sin(e * 1.3) * s, 0], Y: V3 = [0, Math.cos(e) * s, Math.sin(e) * s];
        const c: V3 = [[0.98, 0.93, 0.8], [0.96, 0.72, 0.35], [0.4, 0.72, 0.74]][i % 3] as V3;
        tri(add(add(p, X), Y), add(add(p, X, -1), Y), add(add(p, X, -1), Y, -1), c); tri(add(add(p, X), Y), add(add(p, X, -1), Y, -1), add(add(p, X), Y, -1), c);
      }
    }
    // the dashed line a paper plane always leaves
    if (flying) for (let i = 1; i < trail.length; i++) {
      if (Math.floor(trail0 + i) % 3) continue;
      const a = trail[i - 1], b = trail[i];
      if (Math.hypot(...sub(b, cam.eye)) < 4) continue;
      const d = unit(sub(b, a)), s = unit(cross(d, [0, 1, 0]));
      const w = 0.032 * Math.min(1, i / 8), c: V3 = [1, 0.98, 0.92], m = b;
      tri(add(a, s, w), add(a, s, -w), add(m, s, w), c); tri(add(a, s, -w), add(m, s, -w), add(m, s, w), c);
    }
    extras.set(new Float32Array(bits));
  }

  const sunAt = (z: number): V3 => { const a = 0.95 + Math.sin(z / 900) * 0.4, e = 0.72 + 0.16 * Math.sin(z / 520); return unit([Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]); };
  function light(c: V3, sun: V3, w: number, back: number): M4 {
    const f: V3 = [-sun[0], -sun[1], -sun[2]], r = unit(cross(f, [0.01, 0, 1])), u = cross(r, f);
    // whole texels, or the shadows crawl
    const px = (2 * w) / SIZE, a = Math.round(dot(c, r) / px) * px, b = Math.round(dot(c, u) / px) * px, d = dot(c, f);
    const e: V3 = add(add([r[0] * a, r[1] * a, r[2] * a], u, b), f, d - back);
    return mul(ortho(w, 0, back * 2), look(r, u, f, e));
  }
  const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  function shadows(L: M4, model: M4 | null, world: boolean) {
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
    gl!.viewport(0, 0, SIZE, SIZE);
    gl!.clear(gl!.DEPTH_BUFFER_BIT);
    shade.use(); shade.m('uLight', L); shade.m('uModel', I);
    gl!.enable(gl!.POLYGON_OFFSET_FILL); gl!.polygonOffset(1.5, 2);
    if (world) { const at = Math.floor(owner ? (camZ - 12) / CHUNK : 0); for (const [k, c] of chunks) if (k <= at + 3) c.draw(); extras.draw(); }
    if (model) { shade.m('uModel', model); paper.draw(); }
    gl!.disable(gl!.POLYGON_OFFSET_FILL);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, W, Ht);
  }
  let camZ = 0;
  function bind() {
    gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, grain);
    gl!.activeTexture(gl!.TEXTURE2); gl!.bindTexture(gl!.TEXTURE_2D, photo);
    gl!.activeTexture(gl!.TEXTURE0); gl!.bindTexture(gl!.TEXTURE_2D, depth);
  }
  function drawSheet(s: Shot, model: M4, VP: M4, L: M4, eye: V3, lit: { sun: V3; sunC: V3; sky: V3; ground: V3; soft: number }, withDesk: number) {
    sheet.use();
    sheet.i('uShade', 0); sheet.i('uGrain', 1); sheet.i('uPhoto', 2);
    sheet.m('uVP', VP); sheet.m('uLight', L); sheet.v('uEye', eye);
    sheet.v('uSun', lit.sun); sheet.v('uSunC', lit.sunC); sheet.v('uSky', lit.sky); sheet.v('uGround', lit.ground); sheet.f('uSoft', lit.soft);
    if (withDesk < 1) {
      sheet.i('uMode', 1);
      sheet.m('uModel', pose([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -0.16]));
      gl!.enable(gl!.SCISSOR_TEST);
      // the mat drops out of the bottom of the frame
      gl!.scissor(0, 0, W, Math.max(0, Math.round(Ht * (1 - withDesk))));
      desk.draw();
      gl!.disable(gl!.SCISSOR_TEST);
    }
    sheet.m('uModel', model);
    sheet.i('uMode', 0);
    const c = new Float32Array(48);
    s.creases.forEach((q, i) => c.set(q, i * 4));
    gl!.uniform4fv(sheet.u('uCrease[0]'), c);
    sheet.i('uCreases', s.creases.length); sheet.f('uGuide', s.guide); sheet.f('uWorn', s.worn);
    gl!.enable(gl!.POLYGON_OFFSET_FILL); gl!.polygonOffset(1, 1);
    paper.draw();
    gl!.disable(gl!.POLYGON_OFFSET_FILL);
    gl!.enable(gl!.BLEND); gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE_MINUS_SRC_ALPHA);
    sheet.i('uMode', 2);
    lines.draw(gl!.LINES);
    gl!.disable(gl!.BLEND);
  }

  function reset(f: Flight) { cam.yaw = f.yaw; cam.shake = 0; cam.eye = [f.x, f.y + 2.4, f.z - 7]; cam.at = [f.x, f.y, f.z + 14]; cam.roll = 0; trail = []; }
  function follow(f: Flight, dt: number, calm: boolean) {
    const k = 1 - Math.exp(-dt * 5);
    const slow = f.mode !== 'fly';
    if (!slow) cam.yaw += (f.yaw - cam.yaw) * (1 - Math.exp(-dt * 3.2));
    const p: V3 = [f.x, f.y, f.z], d: V3 = [Math.sin(cam.yaw), 0, Math.cos(cam.yaw)];
    let want: V3 = [0, 0, 0];
    const back = slow ? 7.5 : 6.2 + f.v * 0.05;
    for (const s of [1, 0.75, 0.5, 0.3]) {
      want = add([p[0], p[1] + (slow ? 4 : 2.1) - f.pitch * 1.6, p[2]], d, -back * s);
      if (f.c.ground(want[0], want[2]) < want[1] - 0.6) break;
    }
    cam.eye = mix3(cam.eye, want, slow ? k * 0.5 : 1 - Math.exp(-dt * 9));
    const ahead = slow ? 0 : 12;
    const aim: V3 = [p[0] + Math.sin(f.yaw) * ahead, p[1] + (slow ? 0 : Math.sin(f.pitch) * ahead * 0.7 + 0.3), p[2] + Math.cos(f.yaw) * ahead];
    cam.at = mix3(cam.at, aim, 1 - Math.exp(-dt * 8));
    cam.roll += ((calm ? 0 : f.bank * 0.22) - cam.roll) * k;
    cam.shake *= Math.exp(-dt * 5);
    trailT += dt;
    if (!slow && trailT > 0.045) { trailT = 0; trail.push([f.x, f.y - 0.05, f.z]); if (trail.length > 90) { trail.shift(); trail0++; } }
  }

  function draw(f: Flight, s: Shot, t: number, dt: number, calm: boolean) {
    paper.set(s.baked.tris); lines.set(s.baked.lines);
    const asp = W / Ht;
    gl!.enable(gl!.DEPTH_TEST); gl!.disable(gl!.CULL_FACE);
    gl!.viewport(0, 0, W, Ht);
    gl!.clearColor(0.17, 0.39, 0.37, 1); gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    const ready = stream(f, s.flying ? 3 : 8);
    const S = stage();
    const stageView = wide() ? look([0, 1, 0], [-1, 0, 0], [0, 0, -1], [S.dy, 0, S.D]) : look([1, 0, 0], [0, 1, 0], [0, 0, -1], [0, -S.dy, S.D]);
    const ct = Math.cos(s.tilt), st = Math.sin(s.tilt);
    const stageModel = pose([1, 0, 0], [0, ct, -st], [0, st, ct], [0, 0, s.tilt * 0.3 + s.lift]);

    if (s.away > 0) {
      camZ = f.z;
      if (s.flying) follow(f, dt, calm);
      const m = moodAt(f.z), sun = sunAt(f.z);
      const F = unit(sub(cam.at, cam.eye));
      let R = unit(cross(F, [0, 1, 0])), U = cross(R, F);
      const c = Math.cos(cam.roll), n = Math.sin(cam.roll);
      [R, U] = [add([R[0] * c, R[1] * c, R[2] * c], U, n), add([U[0] * c, U[1] * c, U[2] * c], R, -n)];
      const j = calm ? 0 : cam.shake;
      const eye = add(add(cam.eye, R, Math.sin(t * 71) * j * 0.25), U, Math.cos(t * 83) * j * 0.25);
      const tan = (asp < 1 ? 0.8 : 0.58) + Math.max(0, f.v - 16) * 0.007 * (s.flying && !calm ? 1 : 0);
      cam.tan += (tan - cam.tan) * Math.min(1, dt * 4 + (s.flying ? 0 : 1));
      const V = look(R, U, F, eye), VP = mul(persp(cam.tan, asp, 0.25, 760), V);
      let model = body(f, s.pull * 2.1);
      if (!s.flying && s.away < 1.999) {
        // from lying on the mat to hanging in the air, blended as the camera sees it
        const q = Math.max(0, Math.min(1, s.away - 1)), e = q * q * (3 - 2 * q);
        const a = mul(stageView, stageModel), b = mul(V, model);
        const col = (M: M4, i: number): V3 => [M[i * 4], M[i * 4 + 1], M[i * 4 + 2]];
        // the mat has its own lens
        const k = cam.tan / S.tan, pa = col(a, 3);
        const P = mix3([pa[0], pa[1], pa[2] / k], col(b, 3), e);
        P[1] += Math.sin(e * Math.PI) * 0.35;
        const y = unit(mix3(col(a, 1), col(b, 1), e)), z0 = mix3(col(a, 2), col(b, 2), e), x = unit(cross(y, z0)), z = cross(x, y);
        const vm = pose(x, y, z, P);
        const inv = new Float32Array([R[0], R[1], R[2], 0, U[0], U[1], U[2], 0, -F[0], -F[1], -F[2], 0, ...eye, 1]);
        model = mul(inv, vm);
      }
      dress(f, t, s.flying);
      const ahead: V3 = [f.x + Math.sin(cam.yaw) * 72, f.c.base(f.z) + 32, f.z + Math.cos(cam.yaw) * 72];
      const L = light(ahead, sun, 104, 190);
      shadows(L, s.away > 1 || s.flying ? model : null, true);
      bind();
      const far = unit([Math.sin(0.3), 0.25 + 0.04 * Math.sin(f.z / 300), Math.cos(0.3)]);
      sky.use(); sky.i('uGrain', 1);
      sky.v('uR', [R[0] * cam.tan * asp, R[1] * cam.tan * asp, R[2] * cam.tan * asp]); sky.v('uU', [U[0] * cam.tan, U[1] * cam.tan, U[2] * cam.tan]); sky.v('uF', F);
      sky.v('uTop', m.top); sky.v('uLow', m.low); sky.v('uHaze', m.haze); sky.v('uDisc', m.disc); sky.v('uGlow', m.glow); sky.v('uFar', far); sky.f('uNight', m.night);
      gl!.depthMask(false); gl!.bindVertexArray(blank); gl!.drawArrays(gl!.TRIANGLES, 0, 3); gl!.depthMask(true);
      scene.use(); scene.i('uShade', 0); scene.i('uGrain', 1);
      scene.m('uVP', VP); scene.m('uLight', L); scene.v('uEye', eye);
      scene.v('uSun', sun); scene.v('uSunC', m.sun); scene.v('uSky', m.sky); scene.v('uGround', m.ground); scene.v('uHaze', m.haze); scene.v('uGlow', m.glow); scene.v('uFar', far);
      scene.f('uTime', t); scene.f('uSoft', 0.0016);
      for (const c of chunks.values()) c.draw();
      extras.draw();
      if (s.away >= 1) drawSheet(s, model, VP, L, eye, { sun, sunC: [m.sun[0] * 1.25, m.sun[1] * 1.25, m.sun[2] * 1.25], sky: [m.sky[0] * 1.5 + 0.1, m.sky[1] * 1.5 + 0.1, m.sky[2] * 1.5 + 0.1], ground: m.ground, soft: 0.0016 }, 1);
    }
    if (s.away < 1) {
      gl!.clear(gl!.DEPTH_BUFFER_BIT);
      const sun = unit([-0.5, 0.35, 0.95]);
      const L = light([0, 0, 0], sun, 2.6, 6);
      shadows(L, stageModel, false);
      bind();
      drawSheet(s, stageModel, mul(persp(S.tan, asp, 0.1, 60), stageView), L, wide() ? [S.dy, 0, S.D] : [0, -S.dy, S.D],
        { sun, sunC: [1.02, 0.96, 0.86], sky: [0.27, 0.29, 0.3], ground: [0.1, 0.1, 0.1], soft: 0.012 }, s.away);
    }
    return ready;
  }

  return {
    draw, resize, reset, setPhoto, toSheet, fromSheet, wide,
    shake: (k: number) => { cam.shake = Math.max(cam.shake, k); },
    destroy: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}
export type Renderer = ReturnType<typeof createRenderer>;
