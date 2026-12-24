import { KICK, SEG, type Course, type Thing } from './course';
import type { Sim } from './sim';
import * as model from './models';
import { SCENE_V, SCENE_F, POST_V, POST_F } from './shaders';

type V = [number, number, number];
type M4 = Float32Array;

/** Ink sets. The press gets a new pair of drums every so often down the hill. */
export const SHEETS = [
  { name: 'First light', paper: '#f4ecd8', a: '#ff5a3c', b: '#3f74d8', k: '#1b2350', dark: 0 },
  { name: 'Bluebird', paper: '#f5efdf', a: '#ff9a00', b: '#00909a', k: '#0d2f3a', dark: 0 },
  { name: 'Alpenglow', paper: '#f7ebdc', a: '#ff4c9b', b: '#7461d6', k: '#2c1650', dark: 0 },
  { name: 'Night skiing', paper: '#182046', a: '#ffd23e', b: '#5b8fe0', k: '#f6efdc', dark: 1 },
  { name: 'Green wax', paper: '#f3eeda', a: '#ff6a2b', b: '#169a62', k: '#12342b', dark: 0 },
  { name: 'Whiteout', paper: '#f2efe8', a: '#e5352b', b: '#8a959e', k: '#17181b', dark: 0 },
];
export const SHEET_LEN = 700;

const rgb = (h: string): V => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as V;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

// ---- matrices, column major
const I = (): M4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const mul = (a: M4, b: M4): M4 => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
};
const T = (x: number, y: number, z: number) => { const m = I(); m[12] = x; m[13] = y; m[14] = z; return m; };
const S = (x: number, y = x, z = x) => { const m = I(); m[0] = x; m[5] = y; m[10] = z; return m; };
const RX = (a: number) => { const m = I(); m[5] = m[10] = Math.cos(a); m[6] = Math.sin(a); m[9] = -m[6]; return m; };
const RY = (a: number) => { const m = I(); m[0] = m[10] = Math.cos(a); m[8] = Math.sin(a); m[2] = -m[8]; return m; };
const RZ = (a: number) => { const m = I(); m[0] = m[5] = Math.cos(a); m[1] = Math.sin(a); m[4] = -m[1]; return m; };
const chain = (...m: M4[]) => m.reduce(mul);
const norm = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

const VIEW = 9;
const NX = 82;
const SUN = norm([-0.42, 0.62, -0.62]); // light comes from ahead and left
const SUN_SKY = norm([-0.2, 0.02, -1]);

interface Geo { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; n: number }
interface Bit { x: number; y: number; z: number; vx: number; vy: number; vz: number; r: number; t: number; life: number; kind: 0 | 1; grow: number }

export type Mode = 'title' | 'play' | 'bury';

export function createRenderer(canvas: HTMLCanvasElement, calm: boolean) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false })!;
  if (!gl) throw new Error('no webgl2');
  const prog = (v: string, f: string) => {
    const p = gl.createProgram()!;
    for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(t)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    const u: Record<string, WebGLUniformLocation> = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const nm = gl.getActiveUniform(p, i)!.name;
      u[nm] = gl.getUniformLocation(p, nm)!;
    }
    return { p, u };
  };
  const scene = prog(SCENE_V, SCENE_F);
  const post = prog(POST_V, POST_F);
  const empty = gl.createVertexArray()!;
  const inst = gl.createBuffer()!;

  const geo = (d: ArrayLike<number>, usage: number = gl.STATIC_DRAW): Geo => {
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), usage);
    [3, 3, 3, 1].reduce((off, size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 40, off);
      return off + size * 4;
    }, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    for (let i = 0; i < 5; i++) {
      gl.enableVertexAttribArray(4 + i);
      gl.vertexAttribPointer(4 + i, i < 4 ? 4 : 2, gl.FLOAT, false, 72, i * 16);
      gl.vertexAttribDivisor(4 + i, 1);
    }
    gl.bindVertexArray(null);
    return { vao, vbo, n: d.length / 10 };
  };
  const drop = (g: Geo) => { gl.deleteVertexArray(g.vao); gl.deleteBuffer(g.vbo); };
  const G = {
    tree: geo(model.tree()), rock: geo(model.rock()), log: geo(model.log()), snowman: geo(model.snowman()), skier: geo(model.skier()),
    snack: geo(model.can()), gold: geo(model.goldCan()), rays: geo(model.rays()), flag: geo(model.flag()), pole0: geo(model.pole(0)), pole1: geo(model.pole(1)),
    shadeTree: geo(model.shadeTree()), shadeDisc: geo(model.shadeDisc()), puff: geo(model.puff()), chip: geo(model.chip()),
    tray: geo(model.tray()), body: geo(model.body()), head: geo(model.head()), jaw: geo(model.jaw()), yeti: geo(model.yetiBody()), arm: geo(model.yetiArm()),
    trail: geo([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], gl.DYNAMIC_DRAW), scarf: geo([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], gl.DYNAMIC_DRAW),
  };

  // ---- targets
  let W = 0;
  let H = 0;
  let scale = Math.min(2, devicePixelRatio || 1);
  const fbo = gl.createFramebuffer()!;
  let tex: WebGLTexture[] = [];
  const size = () => {
    const w = Math.max(2, Math.round(canvas.clientWidth * scale));
    const h = Math.max(2, Math.round(canvas.clientHeight * scale));
    if (w === W && h === H) return;
    W = canvas.width = w;
    H = canvas.height = h;
    tex.forEach((t) => gl.deleteTexture(t));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    tex = [gl.RGBA8, gl.RGBA8, gl.DEPTH_COMPONENT24].map((f, i) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, f, W, H);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, i < 2 ? gl.COLOR_ATTACHMENT0 + i : gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
      return t;
    });
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  };

  // ---- snow, one strip per segment
  let course: Course | undefined;
  const ground = new Map<number, Geo>();
  const kickers = new Map<Thing, Geo>();
  const strip = (c: Course, i: number) => {
    const NS = 20;
    const ds = SEG / NS;
    const at: { x: number; y: number; z: number; e: number; off: number }[][] = [];
    for (let j = -1; j <= NS + 1; j++) {
      const s = i * SEG + j * ds;
      const mid = c.center(s);
      const half = c.half(s);
      const row = [];
      for (let a = -1; a <= NX + 1; a++) {
        const off = (a / NX - 0.5) * 190;
        row.push({ x: mid + off, y: c.terrain(mid + off, s), z: -s, e: Math.abs(off) / half, off });
      }
      at.push(row);
    }
    const nrm = (j: number, a: number): V => {
      const l = at[j][a - 1], r = at[j][a + 1], u = at[j - 1][a], d = at[j + 1][a];
      return norm(cross([d.x - u.x, d.y - u.y, d.z - u.z], [l.x - r.x, l.y - r.y, l.z - r.z]));
    };
    const N = at.map((row, j) => row.map((_, a) => (j && a && j <= NS + 1 && a <= NX + 1 ? nrm(j, a) : ([0, 1, 0] as V))));
    const o = new Float32Array(NS * NX * 60);
    let k = 0;
    for (let j = 1; j <= NS; j++)
      for (let a = 1; a <= NX; a++)
        for (const [dj, da] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) {
          const p = at[j + dj][a + da];
          const n = N[j + dj][a + da];
          const s = n[1] < 0 ? -1 : 1;
          o.set([p.x, p.y, p.z, n[0] * s, n[1] * s, n[2] * s, Math.min(p.e, 2), p.off, 0, model.MAT.snow], k);
          k += 10;
        }
    return geo(o);
  };
  const wedge = (c: Course, t: Thing) => {
    const o: number[] = [];
    const n = 8;
    const p = (u: number, x: number, base = false): V => {
      const s = t.s - KICK.len * (1 - u);
      return [t.x + x, c.terrain(t.x + x, s) + (base ? -0.3 : KICK.h * u * u + 0.04), -s];
    };
    const quad = (a: V, b: V, d: V, e: V, col: V) => {
      const m = norm(cross(sub(b, a), sub(e, a)));
      for (const q of [a, b, d, a, d, e]) o.push(...q, ...m, ...col, 0);
    };
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n, w = KICK.w;
      quad(p(a, -w), p(a, w), p(b, w), p(b, -w), i % 2 ? [1, 0, 0] : [0, 0, 0]);
      for (const x of [-w, w]) quad(p(a, x, true), p(b, x, true), p(b, x), p(a, x), [0, 0.8, 0]);
    }
    quad(p(1, -KICK.w, true), p(1, KICK.w, true), p(1, KICK.w), p(1, -KICK.w), [0, 1, 0]);
    return geo(o);
  };

  const bar = (c: Course, t: Thing) => {
    const o: number[] = [];
    const quad = (a: V, b: V, d: V, e: V, col: V) => {
      const m = norm(cross(sub(b, a), sub(e, a)));
      for (const q of [a, b, d, a, d, e]) o.push(...q, ...m, ...col, 0);
    };
    const n = Math.ceil(t.len / 1.5);
    const w = 0.17;
    const at = (i: number, x: number, dy: number): V => {
      const s = t.s + (t.len * i) / n;
      const p = c.rail(t, s);
      return [p.x + x, p.y + dy, -s];
    };
    for (let i = 0; i < n; i++) {
      const col: V = i % 4 === 3 ? [0, 0, 0] : [1, 0, 0];
      quad(at(i, -w, 0.03), at(i, w, 0.03), at(i + 1, w, 0.03), at(i + 1, -w, 0.03), col);
      for (const x of [-w, w]) quad(at(i, x, -0.2), at(i + 1, x, -0.2), at(i + 1, x, 0.03), at(i, x, 0.03), [0, 1, 0]);
      if (i % 4 === 2) quad(at(i, -0.07, -0.2), at(i, 0.07, -0.2), at(i, 0.07, -1.6), at(i, -0.07, -1.6), [0, 0, 1]);
    }
    quad(at(n, -w, 0.03), at(n, w, 0.03), at(n, w, -0.2), at(n, -w, -0.2), [0, 1, 0]);
    return geo(o);
  };

  // ---- instance batching
  const draws = new Map<Geo, number[]>();
  const push = (g: Geo, m: M4, id = 0, decal = 0) => {
    let l = draws.get(g);
    if (!l) draws.set(g, (l = []));
    for (let i = 0; i < 16; i++) l.push(m[i]);
    l.push(id, decal);
  };
  const flush = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    for (const [g, l] of draws) {
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(l), gl.STREAM_DRAW);
      gl.bindVertexArray(g.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, g.n, l.length / 18);
    }
    draws.clear();
  };
  const shade = (g: Geo, x: number, y: number, s: number, gx: number, gs: number, w: number, len: number) => {
    const m = I();
    m[0] = w; m[1] = gx * w;
    const dx = 0.62 * len;
    m[8] = dx; m[10] = 0.75 * len; m[9] = gx * dx - gs * 0.75 * len;
    m[12] = x; m[13] = y + 0.07; m[14] = -s;
    push(g, m, 0, 1);
  };

  // ---- loose snow and cans
  const bits: Bit[] = [];
  const emit = (b: Partial<Bit> & { x: number; y: number; z: number }) => {
    if (bits.length < 420) bits.push({ vx: 0, vy: 0, vz: 0, r: 0.3, t: 0, life: 0.7, kind: 0, grow: 0.7, ...b });
  };
  const burst = (x: number, y: number, s: number, n: number, v: number, r = 0.3, vs = 0, kind: 0 | 1 = 0) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283;
      const q = Math.random() * v;
      emit({ x: x + Math.cos(a) * 0.9, y: y + 0.1, z: -s + 0.4, vx: Math.cos(a) * (q + v * 0.4), vz: Math.sin(a) * q - vs, vy: Math.random() * v * 0.9 + 1, r: r * (0.5 + Math.random()), life: 0.5 + Math.random() * 0.6, kind });
    }
  };

  // ---- pose state
  const cam = { p: [0, 0, 0] as V, t: [0, 0, 0] as V, fov: 1.1, roll: 0 };
  let up: V = [0, 1, 0];
  let lean = 0;
  let look = 0;
  let squash = 0;
  let squashV = 0;
  let headY = 0;
  let shake = 0;
  let slip = 0; // how far out of register the plates are
  let trail: { x: number; y: number; z: number; brk: boolean; w: number }[] = [];
  let scarf: { p: V; v: V }[] = [];
  let snapCam = true;
  let spray = 0;
  let buried = 0;
  let frameMs = 12;
  let slowFrames = 0;
  let sheetI = 0;
  let sheetT = 1;
  let ink = SHEETS[0];
  let time = 0;

  const project = (fov: number, asp: number, n: number, f: number) => {
    const t = 1 / Math.tan(fov / 2);
    const m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = (2 * f * n) / (n - f);
    return m;
  };

  function reset(sim: Sim) {
    for (const g of ground.values()) drop(g);
    for (const g of kickers.values()) drop(g);
    ground.clear();
    kickers.clear();
    course = sim.c;
    bits.length = 0;
    trail = [];
    scarf = [];
    snapCam = true;
    buried = 0;
    up = [0, 1, 0];
    squash = squashV = lean = slip = 0;
    sheetI = 0;
    sheetT = 1;
    ink = SHEETS[0];
    for (let i = -3; i <= VIEW; i++) ground.set(i, strip(course, i));
  }

  function draw(sim: Sim, dt: number, ahead: number, mode: Mode) {
    if (course !== sim.c) reset(sim);
    const c = sim.c;
    time += dt;
    // drop resolution if the machine can't keep up
    if (dt > 0) frameMs = lerp(frameMs, dt * 1000, 0.05);
    if (frameMs > 24 && scale > 1 && ++slowFrames > 90) { scale = Math.max(1, scale - 0.5); slowFrames = 0; frameMs = 12; }
    size();

    const i0 = Math.floor(sim.s / SEG);
    for (const [i, g] of ground) if (i < i0 - 4) { drop(g); ground.delete(i); }
    for (const [t, g] of kickers) if (t.s < sim.s - 120) { drop(g); kickers.delete(t); }
    // one new strip a frame keeps the hitch out
    for (let i = i0 - 2; i <= i0 + VIEW; i++) if (!ground.has(i)) { ground.set(i, strip(c, i)); if (i > i0 + 3) break; }

    const k = (r: number) => 1 - Math.exp(-r * dt);
    // smooth the last sliver between physics steps
    const x = sim.x + sim.vx * ahead;
    const s = sim.s + sim.vs * ahead;
    const yG = c.terrain(x, s);
    const y = sim.air || sim.rail ? sim.y + sim.vy * ahead : Math.max(c.ground(x, s), yG);
    const z = -s;
    const down = sim.crashT > 0 ? sim.crashT / 0.95 : 0;

    // ---- the goat
    const e = 0.5;
    const gx = (c.ground(x + e, s) - c.ground(x - e, s)) / (2 * e);
    const gb = (c.ground(x, s) - c.ground(x, s - e)) / e;
    const want = sim.air ? norm([0, 1, 0.12]) : norm([-gx, 1, gb]);
    const q = k(sim.air ? 3 : 14);
    up = norm([lerp(up[0], want[0], q), lerp(up[1], want[1], q), lerp(up[2], want[2], q)]);
    const right = norm(cross(up, [0, 0, 1]));
    const back = cross(right, up);
    const tilt = I();
    tilt.set(right, 0); tilt.set(up, 4); tilt.set(back, 8);

    const a = Math.atan2(sim.vx, sim.vs);
    const carve = sim.air ? 0 : clamp(sim.yaw - a, -0.8, 0.8) + clamp(sim.yaw * 0.25, -0.3, 0.3);
    lean = lerp(lean, carve, k(9));
    squashV += (-squash * 260 - squashV * 15) * dt;
    squash += squashV * dt;
    const crouch = sim.charge * 0.26 + clamp(squash, -0.2, 0.42);
    const tumble = down ? (1 - down) * 6.283 * 1.0 : 0;
    const hop = down ? Math.sin((1 - down) * Math.PI) * 1.5 : 0;
    const root = chain(T(x, y, z), tilt, RY(-(sim.yaw + sim.spin)), S(1.3));
    const pose = chain(root, T(0, 0.75, 0), RX(sim.flip), T(0, -0.75, 0), RZ(-lean * 0.55));
    const stand = sim.stand;
    const flipK = sim.kickT > 0 ? 1 - sim.kickT / 0.5 : 0;
    push(G.tray, down ? chain(root, T(hop * 0.9, hop * 0.9, 0.4), RZ(tumble * 2), RX(tumble)) : flipK ? chain(pose, T(0, 0.1 - Math.sin(flipK * Math.PI) * 0.5, 0), RZ(flipK * 6.283), T(0, -0.1, 0)) : pose, 20);
    const bodyM = chain(down ? chain(root, T(0, hop + 0.6, 0), RX(-tumble * 1), T(0, -0.6, 0)) : pose,
      T(0, 0.08, 0.42), RX(stand * 1.05 + Math.sin(flipK * Math.PI) * -0.18 + (sim.air && !stand ? 0.1 : 0)), T(0, -0.08, -0.42), RZ(-lean * 0.35), S(1 + crouch * 0.35, 1 - crouch, 1 + crouch * 0.3));
    push(G.body, bodyM, 24);
    // It looks where it's going, unless there's an audience.
    const titleT = Math.sin(time * 0.22) * 0.35 + (W < H ? 0 : -0.42);
    const wantLook = mode === 'title' ? titleT * 1.25 : mode === 'bury' ? 0 : clamp((sim.yaw - a) * 1.2 + (sim.air ? 0 : sim.yaw * 0.4), -1, 1);
    look = lerp(look, wantLook, k(8));
    const screaming = sim.screamT > 0 ? Math.min(1, sim.screamT * 6, (0.7 - sim.screamT) * 14 + 0.1) : 0;
    const chew = mode === 'title' ? Math.max(0, Math.sin(time * 9)) * 0.25 * (Math.sin(time * 0.9) > -0.2 ? 1 : 0) : 0;
    headY = lerp(headY, screaming * 0.5 + stand * -0.7 + sim.charge * -0.25, k(16));
    const headM = chain(bodyM, T(0, 1.23, -0.5), RY(-look), RX(headY + Math.sin(time * 40) * 0.05 * screaming), RZ(mode === 'title' ? Math.sin(time * 0.45) * 0.16 : 0), S(1.12));
    push(G.head, headM, 28);
    push(G.jaw, chain(headM, T(0, -0.04, -0.14), RX(-(screaming * 0.75 + chew)), T(0, 0, -0.02)), 31);

    // scarf: a short chain dragging behind
    const neck: V = [bodyM[4] * 1.1 + bodyM[8] * -0.24 + bodyM[12], bodyM[5] * 1.1 + bodyM[9] * -0.24 + bodyM[13], bodyM[6] * 1.1 + bodyM[10] * -0.24 + bodyM[14]];
    const SC = 8;
    if (scarf.length !== SC || Math.hypot(...sub(scarf[0].p, neck)) > 6) scarf = Array.from({ length: SC }, (_, i) => ({ p: [neck[0], neck[1], neck[2] + i * 0.17] as V, v: [0, 0, 0] as V }));
    scarf[0].p = neck;
    const sdt = Math.min(dt, 1 / 40);
    for (let i = 1; i < SC; i++) {
      const n = scarf[i];
      const old = [...n.p] as V;
      const gust = Math.sin(time * 13 + i * 0.9) * (0.5 + sim.speed * 0.05);
      // it travels with the goat, and the wind pushes back
      n.p[0] += (sim.vx * 0.9 + gust * 1.4 + n.v[0] * 0.2) * sdt;
      n.p[1] += ((sim.air ? sim.vy : 0) * 0.85 - 1.6 + sim.speed * 0.07 + gust * 0.8) * sdt;
      n.p[2] += (-sim.vs * 0.82 + 0.6) * sdt;
      const d = sub(n.p, scarf[i - 1].p);
      const l = Math.hypot(...d) || 1;
      const L = 0.17;
      n.p = [scarf[i - 1].p[0] + (d[0] / l) * L, scarf[i - 1].p[1] + (d[1] / l) * L, scarf[i - 1].p[2] + (d[2] / l) * L];
      n.v = sub(n.p, old);
    }
    {
      const o: number[] = [];
      const w = 0.12;
      for (let i = 0; i < SC - 1; i++) {
        const p = scarf[i].p, r = scarf[i + 1].p;
        const v = (b: V, d: number): V => [b[0] + right[0] * d * 0.4, b[1] + d, b[2]];
        for (const m of [v(p, w), v(p, -w), v(r, -w), v(p, w), v(r, -w), v(r, w)]) o.push(...m, 0, 0, 1, i % 2 ? 0 : 1, 0, 0, model.MAT.flat);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, G.scarf.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(o), gl.DYNAMIC_DRAW);
      G.scarf.n = o.length / 10;
      push(G.scarf, I(), 34);
    }
    const gs = (c.terrain(x, s + e) - c.terrain(x, s - e)) / (2 * e);
    const hgt = Math.max(0, y - yG);
    shade(G.shadeDisc, x + hgt * 0.12, yG, s, gx, gs, 0.85 + hgt * 0.03, 1.15 + hgt * 0.03);

    // ---- track in the snow
    if (mode === 'play' && dt > 0) {
      const last = trail[trail.length - 1];
      if (!last || Math.hypot(last.x - x, last.z - z) > 0.55) {
        trail.push({ x, y: yG, z, brk: sim.air || !!sim.rail || c.ground(x, s) > yG + 0.05, w: 0.42 + Math.abs(lean) * 0.5 });
        if (trail.length > 150) trail.shift();
      }
      // spray off the edge you're leaning on
      if (sim.rail) {
        spray += dt * 85;
        while (spray > 1) {
          spray--;
          emit({ x: x + (Math.random() - 0.5) * 0.5, y: y + 0.05, z: z + 0.4, vx: sim.vx + (Math.random() - 0.5) * 7, vy: sim.vy + 1 + Math.random() * 4, vz: -sim.vs * 0.7, r: 0.05 + Math.random() * 0.08, life: 0.25 + Math.random() * 0.3, kind: 1 });
        }
      } else if (!sim.air && sim.speed > 7) {
        spray += dt * (10 + Math.abs(lean) * 190 + (sim.boost > 0 ? 25 : 0)) * Math.min(1, sim.speed / 22);
        while (spray > 1) {
          spray--;
          const side = Math.abs(lean) > 0.08 ? -Math.sign(lean) : Math.random() < 0.5 ? -1 : 1;
          emit({ x: x + side * 0.6, y: y + 0.1, z: z + 0.5, vx: sim.vx * 0.6 + side * (1 + Math.random() * 4 + Math.abs(lean) * 5), vz: -sim.vs * 0.62, vy: 1 + Math.random() * 2.4 + Math.abs(lean) * 4 + Math.min(0, sim.vy) * 0.5, r: 0.07 + Math.random() * 0.12 + Math.abs(lean) * 0.07, life: 0.3 + Math.random() * 0.4 });
        }
      }
    }
    if (trail.length > 2) {
      const o: number[] = [];
      for (let i = 1; i < trail.length; i++) {
        const p = trail[i - 1], r = trail[i];
        if (p.brk || r.brk) continue;
        const l = Math.hypot(r.x - p.x, r.z - p.z) || 1;
        const nx = -(r.z - p.z) / l, nz = (r.x - p.x) / l;
        for (const side of [-1, 1]) {
          const v = (b: typeof p, d: number): V => {
            const X = b.x + nx * d, Z = b.z + nz * d;
            return [X, c.terrain(X, -Z) + 0.1, Z];
          };
          const a0 = side * p.w * 1.25, a1 = side * (p.w * 1.25 - 0.17);
          const b0 = side * r.w * 1.25, b1 = side * (r.w * 1.25 - 0.17);
          const P = [v(p, a0), v(p, a1), v(r, b1), v(r, b0)];
          for (const j of [0, 1, 2, 0, 2, 3]) o.push(...P[j], 0, 1, 0, 0, 0.8, 0, model.MAT.flat);
        }
      }
      if (o.length) {
        gl.bindBuffer(gl.ARRAY_BUFFER, G.trail.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(o), gl.DYNAMIC_DRAW);
        G.trail.n = o.length / 10;
        push(G.trail, I(), 0, 1);
      }
    }

    // ---- scenery
    for (const g of ground.values()) push(g, I());
    const lo = mode === 'play' ? i0 - 1 : i0 - 4;
    for (let i = lo; i <= i0 + VIEW; i++) {
      for (const side of [-1, 1])
        for (const f of [0, 0.5]) {
          const S0 = (i + f) * SEG;
          const X = c.center(S0) + side * c.half(S0);
          push(f ? G.pole1 : G.pole0, T(X, c.terrain(X, S0), -S0), 40 + f * 4 + side);
        }
      for (const t of c.seg(i)) {
        const id = 50 + (Math.floor(t.phase * 1000) % 200);
        if (t.k === 'kicker' || t.k === 'rail') {
          let g = kickers.get(t);
          if (!g) kickers.set(t, (g = t.k === 'rail' ? bar(c, t) : wedge(c, t)));
          push(g, I(), id);
        } else if (t.k === 'snack') {
          if (!t.gone) push(G.snack, chain(T(t.x, t.y + 0.85 + Math.sin(time * 4 + t.phase) * 0.1, -t.s), RZ(0.3), RY(time * 3.5 + t.phase), S(1.15)), id);
        } else if (t.k === 'gold') {
          if (t.gone) continue;
          const at = T(t.x, t.y + 0.85 + Math.sin(time * 2.4) * 0.16, -t.s);
          push(G.gold, chain(at, RZ(0.25), RY(time * 2.6), S(1.9)), id);
          push(G.rays, chain(at, RZ(calm ? 0 : Math.floor(time * 6) * 0.157), S(1.35 + (calm ? 0 : Math.sin(time * 7) * 0.08))), id + 1);
        } else if (t.k === 'skier') {
          const f = t.t < 0 ? 0 : Math.min(1, t.t / 0.8);
          const lift = t.t < 0 ? 0 : Math.sin(f * Math.PI) * 2.2;
          if (t.t < 6) {
            push(G.skier, chain(T(t.x, c.terrain(t.x, t.s) + lift + f * 0.25, -t.s), RX(-Math.atan(0.3)), RY(-t.yaw - f * 5), RX(f * -1.5), RZ(t.t < 0 ? -t.yaw * 0.5 : 0), S(1.1)), id);
            shade(G.shadeDisc, t.x, c.terrain(t.x, t.s), t.s, t.gx, t.gs, 0.5, 0.8);
          }
        } else if (!t.gone) {
          const big = t.k === 'tree' || t.k === 'rock' || t.k === 'snowman' ? t.size : 1;
          const turn = t.k === 'log' ? Math.atan(t.gx) : t.k === 'snowman' ? (mode === 'play' ? Math.atan2(x - t.x, -s + t.s) : 0) : t.yaw;
          push(G[t.k], chain(T(t.x, t.y - 0.05, -t.s), t.k === 'log' ? RZ(turn) : RY(turn), S(big)), id);
          if (t.k === 'tree') shade(G.shadeTree, t.x, t.y, t.s, t.gx, t.gs, 3 * big, 5.5 * big);
          else if (t.k !== 'flag' && t.k !== 'log') shade(G.shadeDisc, t.x + 0.3, t.y, t.s, t.gx, t.gs, 0.8 * big, 1.3 * big);
        }
      }
    }

    const Y = sim.yeti;
    if (Y && mode === 'play') {
      const yy = c.terrain(Y.x, Y.s);
      const run = Y.mode === 'run' || Y.mode === 'scared';
      const stride = Math.sin(Y.t * 15);
      const face = Y.mode === 'scared' ? Math.atan2(-Y.side, -0.5) : Math.atan2(x - Y.x, Y.s - s);
      const m = chain(T(Y.x, yy + (run ? Math.abs(stride) * 0.35 : 0), -Y.s), RY(face), RZ(run ? stride * 0.13 : Math.sin(time * 3) * 0.05), RX(run ? 0.16 : 0), S(1.15));
      push(G.yeti, m, 230);
      const throwT = Y.mode === 'throw' ? Math.min(1, Y.t * 6) : 0;
      for (const side of [-1, 1]) {
        // arms overhead when it's coming for you, or has just let go
        const lift = Y.mode === 'throw' ? 2.9 * throwT : Y.mode === 'missed' ? 0.3 : 2.45 + Math.sin(time * 14 + side) * 0.3;
        push(G.arm, chain(m, T(side * 0.82, 2.25, 0.05), RZ(side * (Y.mode === 'missed' ? 0.2 : 0.35)), RX(-lift)), 233 + side);
      }
      shade(G.shadeDisc, Y.x + 0.4, yy, Y.s, (c.terrain(Y.x + 0.6, Y.s) - c.terrain(Y.x - 0.6, Y.s)) / 1.2, (c.terrain(Y.x, Y.s + 0.6) - c.terrain(Y.x, Y.s - 0.6)) / 1.2, 1.3, 2.1);
      if (run && Math.random() < dt * 22) emit({ x: Y.x + (Math.random() - 0.5), y: yy + 0.2, z: -Y.s, vx: (Math.random() - 0.5) * 5, vy: 2 + Math.random() * 3, vz: -5, r: 0.25, life: 0.6 });
    }

    // ---- what's behind you
    if (mode === 'bury') buried += dt;
    const front = sim.slide + (mode === 'bury' ? buried * buried * 4.5 - 3 * Math.max(0, 1 - buried) : 0);
    if (mode !== 'play' || sim.gap < 30) {
      const N = 150;
      for (let i = 0; i < N; i++) {
        const u = (i * 0.61803) % 1;
        const v = (i * 0.75488) % 1;
        const w = (i * 0.56984) % 1;
        const roll = (time * (0.5 + w * 0.5) + v) % 1;
        const depth = v * 26;
        const S0 = front - depth + Math.sin(roll * 6.283) * 1.6;
        const X = c.center(S0) + (u - 0.5) * 96;
        const R = (1.5 + w * 3.2) * (0.75 + 0.35 * Math.sin(roll * 6.283 + i));
        if (mode === 'play' && S0 + R > s - 12 && Math.abs(X - x) < 6.5 + R) continue;
        const Y = c.terrain(X, S0) + R * 0.25 + Math.min(1, depth / 14) * (2 + w * 11) + Math.sin(roll * 6.283) * 0.7;
        push(G.puff, chain(T(X, Y, -S0), S(R, R * 0.92, R)), 50 + ((i * 37) % 200));
      }
    }
    if (mode === 'play' && dt > 0 && sim.gap < 26 && Math.random() < (28 - sim.gap) * dt * 3.5) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const X = x + side * (2.5 + Math.random() * 9);
      emit({ x: X, y: c.terrain(X, s - 9) + 0.4, z: z + 9, vx: sim.vx - side * 2, vz: -sim.vs - 9 - Math.random() * 10, vy: sim.vy * 0.4 + 3 + Math.random() * 5, r: 0.3 + Math.random() * 0.8, life: 1.3, grow: 0.1 });
    }

    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      b.t += dt;
      if (b.t > b.life) { bits.splice(i, 1); continue; }
      b.vy -= 12 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const g = c.terrain(b.x, -b.z);
      if (b.y < g) { b.y = g; b.vy = Math.abs(b.vy) * 0.35; }
      const f = b.t / b.life;
      // nothing gets to fill the lens
      const near = Math.min(1, Math.hypot(b.x - cam.p[0], b.y - cam.p[1], b.z - cam.p[2]) / 9);
      const r = b.r * near * (1 + f * b.grow) * (f > 0.6 ? 1 - (f - 0.6) / 0.4 : 1);
      if (r > 0.01) push(b.kind ? G.chip : G.puff, chain(T(b.x, b.y, b.z), RY(b.t * 9), RX(b.t * 7), S(r)), 50 + (i % 200));
    }

    // ---- camera
    const sp = clamp((sim.speed - 12) / 28, 0, 1);
    const tall = W < H ? 1 : 0;
    let P: V, Q: V, fov: number, follow = 7;
    if (mode === 'title') {
      const t = titleT;
      const r = tall ? 7.6 : 4.7;
      P = [x + Math.sin(t) * r, yG + 0.5, z - Math.cos(t) * r];
      const shift = tall ? 0 : 1.75;
      Q = [x + Math.cos(t) * shift, yG + (tall ? -0.75 : 1.4), z + Math.sin(t) * shift];
      fov = tall ? 1.05 : 0.85;
      follow = 3;
    } else if (mode === 'bury') {
      P = [x + 2.5, c.terrain(x + 2.5, s + 8) + 2.4, z - 8];
      Q = [x, y + 1.6, z];
      fov = 1.0;
      follow = 6;
    } else {
      const dist = lerp(6.6, 8.6, sp) + (sim.air ? 1.2 : 0) + tall * 1.6;
      const dir = a * 0.72;
      P = [x - Math.sin(dir) * dist, 0, z + Math.cos(dir) * dist];
      P[1] = Math.max(y + 3.3 + tall * 0.6 + (sim.air ? 0.5 : 0), c.terrain(P[0], -P[2]) + 1.5);
      const fwd = 9;
      const yf = c.terrain(x + Math.sin(dir) * fwd, s + Math.cos(dir) * fwd);
      Q = [x + Math.sin(dir) * fwd, lerp(yf + 1.3, y - 1.5, sim.air ? 0.45 : 0.1), z - Math.cos(dir) * fwd];
      fov = lerp(1.05, 1.42, sp) + (sim.boost > 0 ? 0.08 : 0) + tall * 0.12;
      follow = 11;
    }
    if (snapCam) { cam.p = P; cam.t = Q; cam.fov = fov; snapCam = false; }
    // move with the goat first, then ease, so speed never drags the camera behind
    if (mode === 'play') for (const v of [cam.p, cam.t]) { v[0] += sim.vx * dt; v[2] -= sim.vs * dt; v[1] += (sim.air ? sim.vy : gs * sim.vs) * dt * 0.9; }
    const f = k(follow);
    cam.p = cam.p.map((v, i) => lerp(v, P[i], f)) as V;
    cam.t = cam.t.map((v, i) => lerp(v, Q[i], f)) as V;
    cam.fov = lerp(cam.fov, fov, k(4));
    cam.roll = lerp(cam.roll, mode === 'play' ? -sim.yaw * 0.07 : 0, k(5));
    cam.p[1] = Math.max(cam.p[1], c.terrain(cam.p[0], -cam.p[2]) + 0.45);
    const danger = mode === 'play' ? clamp(1 - sim.gap / 24, 0, 1) : mode === 'bury' ? 1 : 0;
    shake = Math.max(shake * Math.exp(-6 * dt), danger * 0.22);
    const jig = calm ? 0 : shake;
    const eye: V = [cam.p[0] + (Math.random() - 0.5) * jig, cam.p[1] + (Math.random() - 0.5) * jig, cam.p[2]];
    const fw = norm(sub(cam.t, eye));
    let rt = norm(cross(fw, [0, 1, 0]));
    let u3 = cross(rt, fw);
    const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
    [rt, u3] = [rt.map((v, i) => v * cr + u3[i] * sr) as V, u3.map((v, i) => v * cr - rt[i] * sr) as V];
    const dotp = (m: V) => -(m[0] * eye[0] + m[1] * eye[1] + m[2] * eye[2]);
    const view = new Float32Array([rt[0], u3[0], -fw[0], 0, rt[1], u3[1], -fw[1], 0, rt[2], u3[2], -fw[2], 0, dotp(rt), dotp(u3), -dotp(fw), 1]);
    const NEAR = 0.3, FAR = 700;
    const VP = mul(project(cam.fov, W / H, NEAR, FAR), view);

    // ---- plates
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, W, H);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [0.5, 0.5, 0.5, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    gl.useProgram(scene.p);
    gl.uniformMatrix4fv(scene.u.VP, false, VP);
    gl.uniform3fv(scene.u.eye, eye);
    gl.uniform3fv(scene.u.L, SUN);
    gl.uniform1f(scene.u.cut, mode === 'play' ? 3.2 : 1.2);
    flush();

    // ---- press
    const wantSheet = Math.floor(Math.max(0, sim.s) / SHEET_LEN) % SHEETS.length;
    if (wantSheet !== sheetI) { sheetI = wantSheet; sheetT = 0; }
    sheetT = Math.min(1, sheetT + dt / 0.35);
    if (sheetT > 0.5) ink = SHEETS[sheetI];
    if (sheetT < 1) slip = Math.max(slip, 1 - sheetT);
    slip *= Math.exp(-3.2 * dt);
    const off = 1.1 + (calm ? 0 : slip * 16 + (sim.boost > 0 && mode === 'play' ? 1.4 : 0));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(post.p);
    gl.bindVertexArray(empty);
    ['tInk', 'tNor', 'tDep'].forEach((nm, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex[i]);
      gl.uniform1i(post.u[nm], i);
    });
    const pu = post.u;
    const px = W / canvas.clientWidth;
    gl.uniform2f(pu.res, W, H);
    gl.uniform1f(pu.px, px);
    gl.uniform1f(pu.boil, calm ? 0 : Math.floor(time * 9) * 3.7 % 97);
    gl.uniform1f(pu.near, NEAR);
    gl.uniform1f(pu.far, FAR);
    gl.uniform2f(pu.offA, off, off * 0.55);
    gl.uniform2f(pu.offB, -off * 0.7, off * 0.8);
    gl.uniform3fv(pu.paper, rgb(ink.paper));
    gl.uniform3fv(pu.cA, rgb(ink.a));
    gl.uniform3fv(pu.cB, rgb(ink.b));
    gl.uniform3fv(pu.cK, rgb(ink.k));
    gl.uniform1f(pu.dark, ink.dark);
    gl.uniform3fv(pu.fw, fw);
    gl.uniform3fv(pu.rt, rt);
    gl.uniform3fv(pu.up, u3);
    const th = Math.tan(cam.fov / 2);
    gl.uniform2f(pu.tanf, (th * W) / H, th);
    gl.uniform3fv(pu.sunDir, SUN_SKY);
    gl.uniform1f(pu.whoosh, mode === 'play' && !calm ? clamp((sim.speed - 27) / 16, 0, 1) + (sim.boost > 0 ? 0.25 : 0) : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    draw,
    reset,
    burst,
    kick(n: number) { shake = Math.max(shake, n * 0.6); },
    misprint(n: number) { slip = Math.max(slip, n); },
    squash(n: number) { squashV += n * 9; },
    get sheet() { return ink; },
    get info() { return { W, H, scale, frameMs, err: gl.getError(), bits: bits.length }; },
    destroy() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
export type Renderer = ReturnType<typeof createRenderer>;
