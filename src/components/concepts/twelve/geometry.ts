// Everything built or grown from triangles, made in code so there are no models to download.
import { rng } from './terrain';

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** sRGB hex to linear */
export const hex = (h: string): V => {
  const f = (i: number) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2);
  return [f(1), f(3), f(5)];
};

/** What a face does after dark. Matches uEmis in the mesh shader. */
export const GLOW = { none: 0, window: 1, headlight: 2, envelope: 3, leaf: 4, tail: 5, lamp: 6, flame: 7 };

/** position 3, normal 3, colour 3, glow kind 1 */
export class Mesh {
  d: number[] = [];
  private m: { x: number; y: number; z: number; c: number; s: number }[] = [];
  at(x: number, y: number, z: number, ry: number, fn: () => void) {
    this.m.push({ x, y, z, c: Math.cos(ry), s: Math.sin(ry) });
    fn();
    this.m.pop();
  }
  private pt(p: V, dir = false): V {
    let [x, y, z] = p;
    for (let i = this.m.length - 1; i >= 0; i--) {
      const m = this.m[i];
      const nx = x * m.c + z * m.s;
      const nz = -x * m.s + z * m.c;
      x = nx + (dir ? 0 : m.x);
      y += dir ? 0 : m.y;
      z = nz + (dir ? 0 : m.z);
    }
    return [x, y, z];
  }
  tri(a: V, b: V, c: V, col: V, k = 0, n?: [V, V, V]) {
    const f = n ?? (Array(3).fill(norm(cross(sub(b, a), sub(c, a)))) as [V, V, V]);
    [a, b, c].forEach((p, i) => this.d.push(...this.pt(p), ...this.pt(f[i], true), ...col, k));
  }
  quad(a: V, b: V, c: V, d: V, col: V, k = 0) {
    this.tri(a, b, c, col, k);
    this.tri(a, c, d, col, k);
  }
  box(cx: number, cy: number, cz: number, w: number, h: number, l: number, col: V, k = 0) {
    const x = w / 2;
    const y = h / 2;
    const z = l / 2;
    const p = (a: number, b: number, c: number): V => [cx + a * x, cy + b * y, cz + c * z];
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), col, k);
    this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), col, k);
    this.quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), col, k);
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), col, k);
    this.quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), col, k);
    this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), col, k);
  }
  tube(a: V, b: V, ra: number, rb: number, sides: number, col: V, k = 0) {
    const d = norm(sub(b, a));
    const u = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const v = cross(d, u);
    const ring = (t: number): V => add([u[0] * Math.cos(t), u[1] * Math.cos(t), u[2] * Math.cos(t)], v, Math.sin(t));
    for (let i = 0; i < sides; i++) {
      const n0 = ring((i / sides) * Math.PI * 2);
      const n1 = ring(((i + 1) / sides) * Math.PI * 2);
      const p = [add(a, n0, ra), add(a, n1, ra), add(b, n1, rb), add(b, n0, rb)] as V[];
      this.tri(p[0], p[1], p[2], col, k, [n0, n1, n1]);
      this.tri(p[0], p[2], p[3], col, k, [n0, n1, n0]);
    }
  }
  /** Ellipsoid, optionally tilted forward by `pitch` */
  blob(c: V, r: V, col: V, k = 0, seg = 10, pitch = 0) {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const pt = (i: number, j: number, n: boolean): V => {
      const a = (i / seg) * Math.PI * 2;
      const b = (j / (seg / 2)) * Math.PI;
      const d: V = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)];
      const q: V = n ? norm([d[0] / r[0], d[1] / r[1], d[2] / r[2]]) : [d[0] * r[0], d[1] * r[1], d[2] * r[2]];
      const w: V = [q[0], q[1] * cp - q[2] * sp, q[1] * sp + q[2] * cp];
      return n ? w : add(w, c);
    };
    for (let j = 0; j < seg / 2; j++)
      for (let i = 0; i < seg; i++) {
        const v = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => ({ p: pt(a, b, false), n: pt(a, b, true) }));
        this.tri(v[0].p, v[1].p, v[2].p, col, k, [v[0].n, v[1].n, v[2].n]);
        this.tri(v[0].p, v[2].p, v[3].p, col, k, [v[0].n, v[2].n, v[3].n]);
      }
  }
  /** Surface of revolution from [radius, height] pairs, coloured per gore */
  lathe(profile: [number, number][], sides: number, col: (i: number, j: number) => V, k = 0) {
    for (let j = 0; j < profile.length - 1; j++)
      for (let i = 0; i < sides; i++) {
        const p = (ii: number, jj: number): V => {
          const a = (ii / sides) * Math.PI * 2;
          return [Math.cos(a) * profile[jj][0], profile[jj][1], Math.sin(a) * profile[jj][0]];
        };
        const nrm = (ii: number, jj: number): V => {
          const a = profile[Math.max(0, jj - 1)];
          const b = profile[Math.min(profile.length - 1, jj + 1)];
          const t = (ii / sides) * Math.PI * 2;
          return norm([Math.cos(t) * (a[1] - b[1]), b[0] - a[0], Math.sin(t) * (a[1] - b[1])].map((x) => x * Math.sign(a[1] - b[1] || 1)) as V);
        };
        const c = col(i, j);
        this.tri(p(i, j), p(i + 1, j), p(i + 1, j + 1), c, k, [nrm(i, j), nrm(i + 1, j), nrm(i + 1, j + 1)]);
        this.tri(p(i, j), p(i + 1, j + 1), p(i, j + 1), c, k, [nrm(i, j), nrm(i + 1, j + 1), nrm(i, j + 1)]);
      }
  }
}

// ================================================================ vegetation
// position 3, normal 3, material 4 (uv, part, ao)

function leafTri(o: number[], a: V, b: V, c: V, n: V, part: number, ao: [number, number, number]) {
  [a, b, c].forEach((p, i) => o.push(...p, ...n, 0, 0, part, ao[i]));
}

export function coniferNear() {
  const o: number[] = [];
  const r = rng(5);
  const trunk = (y0: number, y1: number, r0: number, r1: number) => {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 6.2832;
      const b = ((i + 1) / 5) * 6.2832;
      const p = (t: number, y: number, R: number): V => [Math.cos(t) * R, y, Math.sin(t) * R];
      const n: V = [Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)];
      for (const t of [[p(a, y0, r0), p(b, y0, r0), p(b, y1, r1)], [p(a, y0, r0), p(b, y1, r1), p(a, y1, r1)]] as V[][])
        for (const q of t) o.push(...q, ...n, 2, 0, 0, 0.7);
    }
  };
  trunk(0, 0.9, 0.017, 0.003);
  const layers = 17;
  for (let j = 0; j < layers; j++) {
    const t = j / (layers - 1);
    const y = 0.1 + 0.87 * Math.pow(t, 0.92);
    const R = 0.2 * Math.pow(1 - t, 0.8) + 0.012;
    const n = Math.round(9 - 4 * t);
    const spin = r() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = spin + ((i + (r() - 0.5) * 0.5) / n) * 6.2832;
      const L = R * (0.75 + r() * 0.42);
      const c = Math.cos(a);
      const s = Math.sin(a);
      const at = (d: number, side: number, h: number): V => [c * d - s * side, y + h, s * d + c * side];
      const w = L * 0.36;
      const root = at(0.004, 0, 0.028 + 0.02 * (1 - t));
      const tip = at(L, 0, -0.035 * (1 - t) - 0.012 + r() * 0.012);
      const mid = at(L * 0.55, 0, 0.012);
      const l = at(L * 0.58, w, -0.022);
      const q = at(L * 0.58, -w, -0.022);
      const l2 = at(L * 0.84, w * 0.55, -0.034);
      const q2 = at(L * 0.84, -w * 0.55, -0.034);
      const nl = norm([c * 0.45 - s * 0.45, 0.75, s * 0.45 + c * 0.45]);
      const nq = norm([c * 0.45 + s * 0.45, 0.75, s * 0.45 - c * 0.45]);
      leafTri(o, root, l, mid, nl, 1, [0.25, 0.75, 0.6]);
      leafTri(o, mid, l, tip, nl, 1, [0.6, 0.75, 1]);
      leafTri(o, mid, l2, tip, nl, 1, [0.6, 0.95, 1]);
      leafTri(o, root, mid, q, nq, 1, [0.25, 0.6, 0.75]);
      leafTri(o, mid, tip, q, nq, 1, [0.6, 1, 0.75]);
      leafTri(o, mid, tip, q2, nq, 1, [0.6, 1, 0.95]);
    }
  }
  return new Float32Array(o);
}

export function coniferFar() {
  const o: number[] = [];
  const tiers: [number, number, number][] = [[0.07, 0.45, 0.185], [0.27, 0.68, 0.145], [0.5, 0.87, 0.1], [0.7, 1, 0.062]];
  for (const [y0, y1, R] of tiers)
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.2832 + y0 * 9;
      const b = a + 6.2832 / 7;
      const j = i % 2 ? 1.15 : 0.82;
      const k = i % 2 ? 0.82 : 1.15;
      leafTri(o, [0, y1, 0], [Math.cos(a) * R * j, y0, Math.sin(a) * R * j], [Math.cos(b) * R * k, y0 + 0.02, Math.sin(b) * R * k],
        norm([Math.cos((a + b) / 2) * 0.8, 0.55, Math.sin((a + b) / 2) * 0.8]), 1, [0.9, 0.62, 0.62]);
    }
  return new Float32Array(o);
}

function aspenTrunk(o: number[], sides: number, twigs: boolean) {
  const tube = (a: V, b: V, ra: number, rb: number, s: number) => {
    const m = new Mesh();
    m.tube(a, b, ra, rb, s, [0, 0, 0]);
    for (let i = 0; i < m.d.length; i += 10) o.push(...m.d.slice(i, i + 6), 0, 0, 0, 0.9);
  };
  const p: V[] = [[0, 0, 0], [0.012, 0.3, 0.006], [0.004, 0.62, -0.01], [0.016, 0.95, 0.004]];
  for (let i = 0; i < 3; i++) tube(p[i], p[i + 1], 0.0165 - i * 0.0042, 0.0165 - (i + 1) * 0.0042, sides);
  if (!twigs) return;
  const r = rng(31);
  for (let i = 0; i < 17; i++) {
    const y = 0.4 + 0.52 * (i / 17);
    const a = r() * 6.28;
    const L = 0.07 + 0.13 * (1 - (y - 0.4)) * r();
    tube([0.008, y, 0], [0.008 + Math.cos(a) * L, y + L * 0.85, Math.sin(a) * L], 0.0042, 0.001, 3);
  }
}
export function aspenNear() {
  const o: number[] = [];
  aspenTrunk(o, 8, true);
  const r = rng(12);
  for (let i = 0; i < 150; i++) {
    const t = Math.pow(r(), 0.8);
    const y = 0.4 + 0.6 * t;
    const R = 0.17 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.86 * t)) * Math.sqrt(r()) + 0.012;
    const a = r() * 6.2832;
    const c: V = [0.01 + Math.cos(a) * R, y, Math.sin(a) * R];
    const s = 0.036 + r() * 0.026;
    const u = norm([r() - 0.5, r() - 0.5, r() - 0.5]);
    const w = norm(cross(u, norm([r() - 0.5, r() - 0.5, r() - 0.5])));
    const n = norm([Math.cos(a) * 0.9, 0.35 + (t - 0.4) * 1.2, Math.sin(a) * 0.9]);
    const ao = 0.55 + 0.45 * Math.min(1, R / 0.13);
    const q = (x: number, z: number): number[] => [...add(add(c, u, x * s), w, z * s), ...n, x * 0.5 + 0.5 + i * 0.37, z * 0.5 + 0.5, 2, ao];
    o.push(...q(-1, -1), ...q(1, -1), ...q(1, 1), ...q(-1, -1), ...q(1, 1), ...q(-1, 1));
  }
  return new Float32Array(o);
}
export function aspenFar() {
  const o: number[] = [];
  aspenTrunk(o, 3, false);
  const r = rng(12);
  for (let i = 0; i < 20; i++) {
    const t = i / 19;
    const y = 0.45 + 0.5 * t;
    const R = 0.1 * Math.sin(Math.PI * (0.16 + 0.8 * t));
    const a = i * 2.4;
    const c: V = [Math.cos(a) * R, y, Math.sin(a) * R];
    const s = 0.085;
    const u = norm([r() - 0.5, r() - 0.5, r() - 0.5]);
    const w = norm(cross(u, norm([r() - 0.5, r() - 0.5, r() - 0.5])));
    const n = norm([Math.cos(a) * 0.9, 0.5, Math.sin(a) * 0.9]);
    const q = (x: number, z: number): number[] => [...add(add(c, u, x * s), w, z * s), ...n, x + 1 + i * 0.37, z + 1, 2, 0.85];
    o.push(...q(-1, -1), ...q(1, -1), ...q(1, 1), ...q(-1, -1), ...q(1, 1), ...q(-1, 1));
  }
  return new Float32Array(o);
}

export function rock() {
  const m = new Mesh();
  m.blob([0, 0, 0], [1, 0.72, 0.9], [0, 0, 0], 0, 12);
  const o: number[] = [];
  const push = (p: V): V => {
    const n = Math.sin(p[0] * 3.1 + 1) * Math.cos(p[2] * 2.7) * 0.16 + Math.sin(p[1] * 5 + p[0] * 2.2) * 0.1;
    return [p[0] * (1 + n), p[1] * (1 + n * 0.6), p[2] * (1 + n)];
  };
  for (let i = 0; i < m.d.length; i += 30) {
    const t = [0, 10, 20].map((k) => push(m.d.slice(i + k, i + k + 3) as V));
    const f = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
    if (!Number.isFinite(f[0]) || Math.hypot(...f) < 0.5) continue;
    t.forEach((p, k) => {
      const s = m.d.slice(i + k * 10 + 3, i + k * 10 + 6) as V;
      const out = f[0] * s[0] + f[1] * s[1] + f[2] * s[2] < 0 ? -1 : 1;
      o.push(...p, ...norm(add(s, f, out * 0.9)), 0, 0, 3, 0.55 + 0.45 * Math.min(1, Math.max(0, p[1] + 0.6)));
    });
  }
  return new Float32Array(o);
}

export function grassBlade() {
  const o: number[] = [];
  const hs = [0, 0.35, 0.7, 1];
  for (let i = 0; i < 3; i++) {
    if (i < 2) o.push(-1, hs[i], 1, hs[i], 1, hs[i + 1], -1, hs[i], 1, hs[i + 1], -1, hs[i + 1]);
    else o.push(-1, hs[i], 1, hs[i], 0, 1);
  }
  return new Float32Array(o);
}

// ================================================================ the subjects
const WOOD = hex('#7a5636');
const DARK = hex('#3b2a1e');
const PAPER = hex('#f2eee5');
const RED = hex('#c23a17');
const AMBER = hex('#e8a33d');
const BLUE = hex('#173a5e');

export function mailbox() {
  const m = new Mesh();
  m.box(0, 0.55, 0, 0.1, 1.1, 0.1, DARK);
  m.box(0, 1.1, 0.02, 0.13, 0.05, 0.5, WOOD);
  const red = RED;
  m.box(0, 1.23, 0, 0.24, 0.2, 0.52, red, 0);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI;
    const b = ((i + 1) / 10) * Math.PI;
    const p = (t: number, z: number): V => [Math.cos(t) * 0.12, 1.33 + Math.sin(t) * 0.12, z];
    m.quad(p(a, 0.26), p(a, -0.26), p(b, -0.26), p(b, 0.26), red);
    m.tri([0, 1.33, 0.26], p(a, 0.26), p(b, 0.26), red);
    m.tri([0, 1.33, -0.26], p(b, -0.26), p(a, -0.26), red);
  }
  m.box(0.135, 1.38, -0.02, 0.015, 0.2, 0.03, PAPER);
  m.box(0.135, 1.45, 0.03, 0.015, 0.07, 0.12, PAPER);
  // letters sticking out: somebody wrote back
  m.box(0.02, 1.27, 0.28, 0.16, 0.012, 0.12, PAPER);
  // lantern post
  m.box(-1.1, 0.95, -0.3, 0.09, 1.9, 0.09, DARK);
  m.box(-0.9, 1.85, -0.3, 0.45, 0.06, 0.06, DARK);
  m.box(-0.72, 1.6, -0.3, 0.16, 0.24, 0.16, AMBER, GLOW.lamp);
  m.box(-0.72, 1.74, -0.3, 0.2, 0.04, 0.2, DARK);
  m.box(-0.72, 1.47, -0.3, 0.2, 0.03, 0.2, DARK);
  return m;
}

/** Front faces +z, floor at y = 0. The dock runs out along +z. */
export function cabin(dockY: number, dockFrom: number, dockLen: number) {
  const m = new Mesh();
  const log = [hex('#6b4426'), hex('#5c3a20'), hex('#74492a')];
  const W = 8.4;
  const L = 6.4;
  const H = 2.9;
  m.box(0, -0.35, 0.8, W + 0.8, 0.9, L + 3.4, hex('#5d5850'));
  for (let i = 0; i < 10; i++) {
    const y = 0.1 + (i + 0.5) * (H / 10);
    const c = log[i % 3];
    m.tube([-W / 2 - 0.2, y, L / 2], [W / 2 + 0.2, y, L / 2], 0.16, 0.16, 7, c);
    m.tube([-W / 2 - 0.2, y, -L / 2], [W / 2 + 0.2, y, -L / 2], 0.16, 0.16, 7, c);
    m.tube([-W / 2, y + 0.07, -L / 2 - 0.2], [-W / 2, y + 0.07, L / 2 + 0.2], 0.16, 0.16, 7, c);
    m.tube([W / 2, y + 0.07, -L / 2 - 0.2], [W / 2, y + 0.07, L / 2 + 0.2], 0.16, 0.16, 7, c);
  }
  m.box(0, H / 2, 0, W - 0.1, H, L - 0.1, DARK);
  const roof = hex('#4a4640');
  const rh = 2.7;
  for (const s of [-1, 1]) {
    const a: V = [0, H + rh, -L / 2 - 0.7];
    const b: V = [0, H + rh, L / 2 + 2.6];
    const c: V = [s * (W / 2 + 0.9), H - 0.25, L / 2 + 2.6];
    const d: V = [s * (W / 2 + 0.9), H - 0.25, -L / 2 - 0.7];
    if (s > 0) m.quad(a, b, c, d, roof);
    else m.quad(b, a, d, c, roof);
    m.quad(add(a, [0, -0.14, 0]), add(b, [0, -0.14, 0]), add(c, [0, -0.14, 0]), add(d, [0, -0.14, 0]), WOOD);
    m.tube(b, c, 0.11, 0.11, 5, WOOD);
  }
  m.tri([-W / 2, H, L / 2], [W / 2, H, L / 2], [0, H + rh - 0.25, L / 2], log[0]);
  m.tri([W / 2, H, -L / 2], [-W / 2, H, -L / 2], [0, H + rh - 0.25, -L / 2], log[0]);
  // porch
  m.box(0, 0.1, L / 2 + 1.3, W + 0.6, 0.12, 2.6, WOOD);
  for (const x of [-W / 2, -1.5, 1.5, W / 2]) m.box(x, H / 2 + 0.35, L / 2 + 2.4, 0.15, H + 0.4, 0.15, DARK);
  for (const s of [-1, 1]) m.box(s * 2.9, 0.95, L / 2 + 2.4, 2.7, 0.08, 0.08, WOOD);
  // door and warm windows
  const warm = hex('#ffc274');
  m.box(0, 1.2, L / 2 + 0.17, 1.05, 2.1, 0.08, RED);
  for (const x of [-2.6, 2.6]) {
    m.box(x, 1.65, L / 2 + 0.17, 1.5, 1.2, 0.06, warm, GLOW.window);
    m.box(x, 1.65, L / 2 + 0.22, 0.07, 1.2, 0.05, PAPER);
    m.box(x, 1.65, L / 2 + 0.22, 1.5, 0.07, 0.05, PAPER);
    for (const e of [-0.6, 0.6]) m.box(x, 1.65 + e * 1.05, L / 2 + 0.22, 1.7, 0.1, 0.07, PAPER);
  }
  m.box(0, H + 1.1, L / 2 + 0.03, 0.9, 0.9, 0.06, warm, GLOW.window);
  for (const s of [-1, 1]) m.box(s * (W / 2 + 0.17), 1.65, -0.6, 0.06, 1.2, 1.6, warm, GLOW.window);
  // chimney
  const stone = hex('#77706a');
  for (let i = 0; i < 13; i++) m.box(-2.7 + (i % 2) * 0.05, i * 0.5 + 0.2, -1.2, 1.1 - (i % 3) * 0.05, 0.5, 1.1, i % 2 ? stone : hex('#615b55'));
  // dish on the roof, pointing at nothing: the data stays home
  m.box(2.6, H + 1.6, -1.8, 0.06, 1.3, 0.06, DARK);
  // firewood
  for (let i = 0; i < 14; i++) m.tube([-W / 2 - 0.4, 0.2 + Math.floor(i / 5) * 0.24, 1.6 - (i % 5) * 0.26], [-W / 2 - 1.1, 0.2 + Math.floor(i / 5) * 0.24, 1.6 - (i % 5) * 0.26], 0.12, 0.12, 6, log[i % 3]);
  // dock
  for (let i = 0; i < dockLen / 0.32; i++) m.box(((i * 7) % 5) * 0.012, dockY - 0.04, dockFrom + i * 0.32, 1.9, 0.07, 0.27, i % 3 ? hex('#8a7a66') : hex('#7a6b58'));
  for (let i = 0; i <= 5; i++)
    for (const s of [-1, 1]) m.box(s * 0.95, dockY - 1.2, dockFrom + (i / 5) * dockLen, 0.16, 3.2, 0.16, DARK);
  m.box(0.95, dockY + 0.75, dockFrom + dockLen, 0.16, 0.26, 0.16, AMBER, GLOW.lamp);
  // canoe
  const n = 14;
  for (let i = 0; i < n; i++) {
    const w = (t: number) => 0.44 * Math.pow(Math.sin(Math.PI * Math.min(0.99, Math.max(0.01, t))), 0.6);
    const lift = (t: number) => 0.22 * Math.pow(Math.abs(t - 0.5) * 2, 4);
    const z = (t: number) => dockFrom + dockLen - 5.6 + t * 4.9;
    const a = i / n;
    const b = (i + 1) / n;
    for (const s of [-1, 1]) {
      const P = (t: number, q: number, h: number): V => [1.75 + s * w(t) * q, -dockY + h + lift(t) + dockY * 2 - 0.42, z(t)];
      m.quad(P(a, 0.35, -0.14), P(b, 0.35, -0.14), P(b, 1, 0.24), P(a, 1, 0.24), RED);
      m.quad(P(a, 0, -0.16), P(b, 0, -0.16), P(b, 0.35, -0.14), P(a, 0.35, -0.14), WOOD);
    }
  }
  return m;
}

/** +z is the way it drives */
export function car(m = new Mesh(), body = hex('#2d6b78')) {
  const glass = hex('#1b242b');
  const chrome = hex('#c9c6bf');
  m.box(0, 0.72, 0, 1.78, 0.52, 4.3, body);
  m.box(0, 0.98, 1.35, 1.66, 0.12, 1.5, body);
  m.box(0, 1.26, -0.45, 1.5, 0.52, 2.1, glass);
  m.box(0, 1.55, -0.5, 1.52, 0.08, 1.95, body);
  for (const x of [-0.74, 0.74]) for (const z of [0.5, -0.5, -1.5]) m.box(x, 1.27, z, 0.05, 0.54, 0.09, body);
  m.box(0, 0.55, 2.2, 1.8, 0.16, 0.14, chrome);
  m.box(0, 0.55, -2.2, 1.8, 0.16, 0.14, chrome);
  for (const s of [-1, 1]) {
    m.box(s * 0.62, 0.8, 2.16, 0.32, 0.22, 0.05, hex('#fff1d0'), GLOW.headlight);
    m.box(s * 0.68, 0.82, -2.16, 0.26, 0.16, 0.05, hex('#d0180c'), GLOW.tail);
    for (const z of [1.35, -1.35]) {
      m.tube([s * 0.72, 0.34, z], [s * 0.94, 0.34, z], 0.34, 0.34, 12, hex('#17171a'));
      m.tube([s * 0.935, 0.34, z], [s * 0.945, 0.34, z], 0.18, 0.02, 10, chrome);
    }
  }
  return m;
}

/** Local frame: the screen stands at -z and faces +z */
export const SCREEN = { w: 27, h: 15.2, z: -24, y: 13.4 };
export function driveIn() {
  const m = new Mesh();
  const steel = hex('#4b4d50');
  const { w, h, z, y } = SCREEN;
  m.box(0, y, z - 0.35, w + 1.2, h + 1.2, 0.5, hex('#d8d3c6'));
  for (const x of [-11, -5.5, 0, 5.5, 11]) {
    m.tube([x, -1, z - 0.6], [x, y + h / 2, z - 0.6], 0.2, 0.16, 6, steel);
    m.tube([x, -1, z - 8], [x, y + 3, z - 0.8], 0.16, 0.12, 6, steel);
    m.tube([x, 4, z - 5.2], [x, 5, z - 0.8], 0.09, 0.09, 5, steel);
  }
  // rows of speaker posts
  for (let r = 0; r < 4; r++)
    for (let i = -4; i <= 4; i++) {
      const px = i * 5.6;
      const pz = -4 + r * 8.5 - Math.abs(i) * 0.7;
      m.box(px, 0.6, pz, 0.08, 1.3, 0.08, steel);
      m.box(px, 1.2, pz, 0.34, 0.2, 0.14, hex('#9a8f7d'));
    }
  // an audience
  const paint = [hex('#8f2a1c'), hex('#d7cdb4'), hex('#355a7a'), hex('#3f4a3a'), hex('#b98a2e'), hex('#5b5d63')];
  [[-3, 0], [1, 0], [-1, 1], [2, 1], [-3, 2], [0, 2]].forEach(([i, r], k) =>
    m.at(i * 5.6 + 2.8, 0, -3 + r * 8.5, Math.PI + i * 0.03, () => car(m, paint[k]))
  );
  // projection booth
  m.box(0, 1.5, 34, 4.2, 3, 3.4, PAPER);
  m.box(0, 3.1, 34, 4.8, 0.25, 4, RED);
  m.box(0, 2.1, 32.26, 0.7, 0.5, 0.08, hex('#dfeaff'), GLOW.window);
  m.box(-1.3, 1.2, 35.74, 0.9, 1.9, 0.06, DARK);
  // marquee frame by the entrance
  m.box(17, 2.4, 42, 0.25, 4.8, 0.25, steel);
  m.box(25, 2.4, 42, 0.25, 4.8, 0.25, steel);
  m.box(21, 5.6, 42, 9.4, 4.4, 0.4, RED);
  return m;
}

const FUR = hex('#e9e2d2');
/** Front is +z */
export function goatBody() {
  const m = new Mesh();
  // the boulder it's claimed
  m.blob([0, 0.15, 0], [1.7, 1.15, 1.5], hex('#6f6a64'), 0, 12);
  m.blob([0.9, -0.1, 0.8], [1, 0.7, 0.8], hex('#625d58'), 0, 10);
  const g = 1.2;
  m.blob([0, g + 0.78, -0.05], [0.25, 0.27, 0.5], FUR, 0, 22);
  m.blob([0, g + 0.84, 0.36], [0.19, 0.26, 0.2], FUR, 0, 22);
  m.blob([0, g + 0.7, -0.4], [0.23, 0.25, 0.22], FUR, 0, 22);
  m.tube([0, g + 0.92, 0.42], [0, g + 1.22, 0.58], 0.145, 0.1, 9, FUR);
  for (const s of [-1, 1])
    for (const z of [0.32, -0.42]) {
      m.tube([s * 0.13, g + 0.62, z], [s * 0.14, g + 0.3, z + 0.02], 0.075, 0.045, 7, FUR);
      m.tube([s * 0.14, g + 0.3, z + 0.02], [s * 0.14, g + 0.04, z], 0.04, 0.035, 7, FUR);
      m.box(s * 0.14, g + 0.0, z + 0.01, 0.085, 0.1, 0.1, DARK);
    }
  m.tube([0, g + 0.95, -0.54], [0, g + 1.12, -0.63], 0.05, 0.02, 6, FUR);
  return m;
}
/** Origin is the top of the neck, so it can turn to look at you */
export function goatHead() {
  const m = new Mesh();
  m.blob([0, 0.05, 0.05], [0.105, 0.12, 0.14], FUR, 0, 22);
  m.blob([0, 0.0, 0.2], [0.07, 0.075, 0.15], FUR, 0, 22, 0.3);
  m.blob([0, -0.035, 0.325], [0.045, 0.035, 0.035], hex('#caa79a'), 0, 8);
  for (const s of [-1, 1]) {
    m.blob([s * 0.085, 0.07, 0.135], [0.024, 0.026, 0.026], hex('#e0a63a'), 0, 8);
    m.box(s * 0.097, 0.07, 0.158, 0.026, 0.01, 0.012, hex('#0a0a0a'));
    m.blob([s * 0.175, 0.045, 0.02], [0.095, 0.022, 0.045], hex('#d9c9b5'), 0, 8);
    let p: V = [s * 0.05, 0.14, 0.02];
    for (let i = 0; i < 6; i++) {
      const q: V = [p[0] + s * 0.012, p[1] + 0.055 - i * 0.008, p[2] - 0.016 - i * 0.011];
      m.tube(p, q, 0.026 - i * 0.0035, 0.0225 - i * 0.0035, 7, hex('#5e5143'));
      p = q;
    }
  }
  m.tube([0, -0.06, 0.24], [0, -0.21, 0.2], 0.03, 0.005, 6, FUR);
  return m;
}

export function balloon() {
  const m = new Mesh();
  const prof: [number, number][] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const a = t * Math.PI * 0.84;
    prof.push([Math.sin(a) * 9.2 * (1 - 0.12 * t), 9.6 * Math.cos(a) + 2 - t * t * 2.2]);
  }
  const cols = [PAPER, RED, PAPER, AMBER, PAPER, BLUE];
  m.lathe(prof, 24, (i, j) => (j > 6 && j < 10 ? (Math.floor(i + j) % 2 ? RED : PAPER) : cols[Math.floor(i / 2) % 6]), GLOW.envelope);
  const bot = prof[18];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.2832;
    const c = Math.cos(a);
    const s = Math.sin(a);
    m.tube([c * bot[0], bot[1], s * bot[0]], [c * 0.75, -12.4, s * 0.75], 0.025, 0.025, 3, DARK);
  }
  m.box(0, -13, 0, 1.6, 1.2, 1.6, hex('#8d6234'));
  m.box(0, -12.36, 0, 1.75, 0.14, 1.75, DARK);
  m.blob([0, -10.2, 0], [0.32, 1.25, 0.32], hex('#ffb04a'), GLOW.flame, 8);
  // two people, waving
  for (const s of [-1, 1]) {
    m.blob([s * 0.35, -11.9, 0], [0.2, 0.5, 0.16], s > 0 ? RED : BLUE, 0, 8);
    m.blob([s * 0.35, -11.25, 0], [0.13, 0.15, 0.13], hex('#c99a78'), 0, 8);
    m.tube([s * 0.5, -11.65, 0], [s * 0.78, -11.1, 0.1], 0.05, 0.04, 5, s > 0 ? RED : BLUE);
  }
  return m;
}

// ================================================================ the Tree of Life
export interface Species {
  name: string;
  traits?: string[];
  children?: Species[];
}
/** Grows a real tree from tree.json: one limb per lineage, one spray of leaves per species. */
export function treeOfLife(root: Species, traitIds: string[]) {
  const m = new Mesh();
  const r = rng(24);
  const glow: number[] = []; // x y z, r g b size, kind phase traits
  const tips: { name: string; p: V }[] = [];
  const bark = hex('#4a3a2e');
  const tint: Record<string, V> = {
    Bacteria: hex('#58c8c0'), Plants: hex('#7ac74f'), Fungi: hex('#e8a33d'), Cnidarians: hex('#e0568a'),
    Arthropods: hex('#f0642f'), Molluscs: hex('#9c6be8'), Mollusks: hex('#9c6be8'), Vertebrates: hex('#4f9df0'), Chordates: hex('#4f9df0'),
  };
  const leaves = (n: Species): number => (n.children?.length ? n.children.reduce((s, c) => s + leaves(c), 0) : 1);
  const sway = (d: V, k: number): V => norm([d[0] + (r() - 0.5) * k, d[1] + (r() - 0.5) * k * 0.6, d[2] + (r() - 0.5) * k]);
  const limb = (a: V, d: V, L: number, r0: number, r1: number, sides: number): [V, V] => {
    let p = a;
    let dir = d;
    const n = 4;
    for (let i = 0; i < n; i++) {
      dir = norm(add(sway(dir, 0.28), [0, 1, 0], 0.07));
      const q = add(p, dir, L / n);
      m.tube(p, q, r0 + ((r1 - r0) * i) / n, r0 + ((r1 - r0) * (i + 1)) / n, sides, bark);
      p = q;
    }
    return [p, dir];
  };
  const spray = (p: V, d: V, L: number, rad: number, depth: number, col: V, mask: number) => {
    const [q, e] = limb(p, d, L, rad, rad * 0.5, 4);
    const n = depth === 0 ? 17 : 8;
    for (let i = 0; i < n; i++) {
      const c = add(depth === 0 ? q : p, norm([r() - 0.5, r() - 0.4, r() - 0.5]), 0.25 + r() * 1.5);
      const s = 0.15 + r() * 0.17;
      const u = norm([r() - 0.5, r() - 0.5, r() - 0.5]);
      const v = norm(cross(u, [r() - 0.5, r() - 0.5, r() - 0.5]));
      const k = 0.6 + r() * 0.6;
      const cc: V = [col[0] * k, col[1] * k, col[2] * k];
      m.quad(add(c, u, -s), add(c, v, -s * 0.6), add(c, u, s), add(c, v, s * 0.6), cc, GLOW.leaf);
      if (i % 9 === 0) glow.push(...c, ...col, 0.5 + r() * 0.6, 4, r(), mask);
    }
    if (depth > 0) for (let i = 0; i < 3; i++) spray(q, norm(add(sway(e, 1.7), [0, 1, 0], 0.12)), L * 0.72, rad * 0.5, depth - 1, col, mask);
  };
  const grow = (n: Species, p: V, d: V, L: number, rad: number, col: V, mask: number) => {
    for (const t of n.traits ?? []) mask |= 1 << traitIds.indexOf(t);
    col = tint[n.name] ?? col;
    const kids = n.children ?? [];
    const [q, e] = limb(p, d, L, rad, kids.length ? rad * 0.72 : rad * 0.5, rad > 0.4 ? 9 : 6);
    if (!kids.length) {
      tips.push({ name: n.name, p: q });
      for (let i = 0; i < 4; i++) spray(q, norm(add(sway(e, 1.6), [0, 1, 0], 0.15)), 1.7, rad * 0.45, 2, col, mask);
      return;
    }
    const total = leaves(n);
    const spin = r() * 6.28;
    const u = norm(cross(e, Math.abs(e[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
    const v = cross(e, u);
    kids.forEach((k, i) => {
      const w = leaves(k) / total;
      const a = spin + (i / kids.length) * 6.2832;
      const tilt = 0.28 + (1 - w) * 0.78;
      let dir: V = add(add([e[0] * Math.cos(tilt), e[1] * Math.cos(tilt), e[2] * Math.cos(tilt)], u, Math.sin(tilt) * Math.cos(a)), v, Math.sin(tilt) * Math.sin(a));
      if (dir[1] < 0.12) dir = [dir[0], 0.12 + r() * 0.15, dir[2]];
      grow(k, q, norm(dir), L * (0.68 + 0.22 * Math.sqrt(w)), rad * Math.max(0.42, Math.pow(w, 0.42)), col, mask);
    });
  };
  // roots
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 6.2832 + r() * 0.4;
    m.tube([0, 1.5, 0], [Math.cos(a) * 1.9, 0.35, Math.sin(a) * 1.9], 0.75, 0.38, 6, bark);
    m.tube([Math.cos(a) * 1.9, 0.35, Math.sin(a) * 1.9], [Math.cos(a) * 4.4, -0.8, Math.sin(a) * 4.4], 0.38, 0.12, 6, bark);
  }
  grow(root, [0, 0, 0], [0, 1, 0], 7.5, 1.25, hex('#e8a33d'), 0);
  return { mesh: m, glow, tips };
}

/** Stars with real positions for the ones people look for; the rest are random. */
export function starField() {
  const named: [number, number, number][] = [
    // Big Dipper
    [11.062, 61.75, 5], [11.031, 56.38, 4], [11.897, 53.69, 3.8], [12.257, 57.03, 2.8], [12.9, 55.96, 5], [13.399, 54.93, 4.3], [13.792, 49.31, 4.6],
    // Cassiopeia
    [0.675, 56.54, 4], [0.153, 59.15, 4], [0.945, 60.72, 4], [1.43, 60.24, 3.5], [1.907, 63.67, 2.6],
    // Orion
    [5.919, 7.41, 9], [5.242, -8.2, 11], [5.419, 6.35, 5], [5.533, -0.3, 4], [5.604, -1.2, 4.8], [5.679, -1.94, 4.8], [5.796, -9.67, 4],
    // Polaris, Sirius, Vega, Deneb, Altair, Capella, Arcturus, Aldebaran, Castor, Pollux, Procyon, Betelgeuse's friends
    [2.53, 89.26, 4.4], [6.752, -16.72, 20], [18.616, 38.78, 13], [20.69, 45.28, 7], [19.846, 8.87, 9], [5.278, 46, 12], [14.261, 19.18, 13],
    [4.599, 16.51, 9], [7.577, 31.89, 6], [7.755, 28.03, 8], [7.655, 5.22, 10],
    // Pleiades
    [3.791, 24.1, 3], [3.747, 24.11, 2.2], [3.763, 24.37, 2.2], [3.772, 23.95, 2], [3.755, 24.47, 1.8], [3.819, 24.05, 2.2],
  ];
  const o: number[] = [];
  const r = rng(9);
  const push = (ra: number, dec: number, m: number, t: number) => {
    const c = Math.cos(dec);
    const tint = t < 0.2 ? [1, 0.78, 0.58] : t < 0.6 ? [1, 0.97, 0.92] : [0.74, 0.85, 1];
    o.push(c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec), m, ...tint);
  };
  for (const [h, d, m] of named) push((h / 12) * Math.PI, (d * Math.PI) / 180, m, h === 5.919 || h === 4.599 || h === 14.261 ? 0.1 : 0.8);
  for (let i = 0; i < 6500; i++) push(r() * 6.2832, Math.asin(r() * 2 - 1), 0.22 + 0.3 * Math.pow(1 - r(), -0.62) * 0.6, r());
  return new Float32Array(o);
}
