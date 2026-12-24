// Everything on the mountain. A vertex "colour" here is how much of each ink it gets: [spot A, spot B, key].
import { Mesh } from '../../concepts/twelve/geometry';

type V = [number, number, number];
export const MAT = { lit: 0, snow: 1, flat: 2, puff: 3 };
const PAPER: V = [0, 0, 0];
const A: V = [1, 0, 0];
const B: V = [0, 1, 0];
const KEY: V = [0, 0, 1];
const AB: V = [0.9, 0.75, 0];
const F = MAT.flat;

export function tree() {
  const m = new Mesh();
  m.tube([0, -0.6, 0], [0, 1.4, 0], 0.2, 0.17, 5, [0.6, 0.9, 0.3]);
  const tiers: [number, number, number][] = [[1.0, 3.4, 1.75], [2.5, 5.0, 1.38], [4.1, 7.0, 0.98]];
  for (const [y0, y1, r] of tiers) {
    const h = y1 - y0;
    m.lathe([[0.1, y0 + 0.25], [r, y0], [r * 0.62, y0 + h * 0.4], [0, y1]], 7, (_, j) => (j === 2 ? PAPER : j === 0 ? [0, 1, 0.5] : [0, 0.86, 0]));
  }
  return m.d;
}
export function rock() {
  const m = new Mesh();
  const p = (a: number, r: number, y: number): V => [Math.cos(a) * r * (1 + 0.2 * Math.sin(a * 3 + 1)), y, Math.sin(a) * r];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * 6.2832;
    const b = ((i + 1) / 6) * 6.2832;
    m.quad(p(b, 1.05, -0.5), p(a, 1.05, -0.5), p(a + 0.2, 0.75, 0.65), p(b + 0.2, 0.75, 0.65), [0.1, 0.5, 0]);
    m.tri(p(b + 0.2, 0.75, 0.65), p(a + 0.2, 0.75, 0.65), [0.1, 1.0, 0.05], PAPER);
  }
  return m.d;
}
export function log() {
  const m = new Mesh();
  m.tube([-4.6, 0.36, 0], [4.6, 0.36, 0], 0.42, 0.38, 9, [0.75, 0.25, 0]);
  for (const x of [-4.6, 4.6]) m.tube([x, 0.36, 0], [x * 1.004, 0.36, 0], 0.42, 0.0, 9, PAPER);
  m.tube([-2, 0.5, 0], [-2.3, 1.3, 0.2], 0.1, 0.06, 5, [0.75, 0.25, 0]);
  m.tube([1.4, 0.5, 0], [1.9, 1.15, -0.2], 0.1, 0.05, 5, [0.75, 0.25, 0]);
  m.blob([0.2, 0.74, 0], [1.5, 0.12, 0.3], PAPER, 0, 8);
  return m.d;
}
export function snowman() {
  const m = new Mesh();
  m.blob([0, 0.5, 0], [0.66, 0.6, 0.66], PAPER, 0, 12);
  m.blob([0, 1.3, 0], [0.47, 0.44, 0.47], PAPER, 0, 12);
  m.blob([0, 1.92, 0], [0.34, 0.32, 0.34], PAPER, 0, 12);
  m.tube([0, 1.92, 0.3], [0, 1.88, 0.75], 0.07, 0.0, 6, A);
  for (const x of [-0.12, 0.12]) m.blob([x, 2.02, 0.29], [0.045, 0.05, 0.04], KEY, F, 6);
  for (const y of [1.2, 1.42]) m.blob([0, y, 0.45], [0.05, 0.05, 0.04], KEY, F, 6);
  m.tube([0.4, 1.4, 0], [1.05, 1.75, 0.1], 0.035, 0.025, 4, KEY);
  m.tube([-0.4, 1.4, 0], [-1.05, 1.7, 0.1], 0.035, 0.025, 4, KEY);
  m.tube([0, 2.18, 0], [0, 2.22, 0], 0.42, 0.42, 10, B);
  m.tube([0, 2.2, 0], [0, 2.62, 0], 0.27, 0.27, 10, B);
  m.tube([0, 2.62, 0], [0, 2.63, 0], 0.27, 0, 10, B);
  m.tube([0, 1.6, 0], [0, 1.72, 0], 0.4, 0.36, 10, A);
  return m.d;
}
export function skier() {
  const m = new Mesh();
  for (const x of [-0.17, 0.17]) {
    m.box(x, 0.05, -0.1, 0.11, 0.04, 1.75, B);
    m.tube([x, 0.1, 0.05], [x * 0.9, 0.55, -0.16], 0.1, 0.1, 6, KEY);
    m.tube([x * 0.9, 0.55, -0.16], [x * 0.8, 0.95, 0.12], 0.11, 0.13, 6, KEY);
    m.tube([x * 1.7, 1.38, 0.0], [x * 2.6, 1.08, -0.3], 0.08, 0.07, 6, A);
    m.tube([x * 2.6, 1.1, -0.32], [x * 3.2, 0.12, 0.35], 0.02, 0.02, 4, KEY);
  }
  m.tube([0, 0.9, 0.12], [0, 1.5, -0.03], 0.22, 0.25, 8, A);
  m.blob([0, 1.5, -0.03], [0.26, 0.12, 0.2], A, 0, 8);
  m.blob([0, 1.76, -0.08], [0.17, 0.19, 0.18], B, 0, 10);
  m.blob([0, 1.76, -0.2], [0.13, 0.07, 0.09], KEY, F, 8);
  return m.d;
}
export function can() {
  const m = new Mesh();
  m.tube([0, -0.4, 0], [0, -0.17, 0], 0.27, 0.27, 12, PAPER);
  m.tube([0, -0.17, 0], [0, 0.2, 0], 0.275, 0.275, 12, A);
  m.tube([0, 0.2, 0], [0, 0.4, 0], 0.27, 0.27, 12, PAPER);
  m.tube([0, 0.4, 0], [0, 0.41, 0], 0.27, 0, 12, [0, 0.3, 0]);
  m.tube([0, -0.41, 0], [0, -0.4, 0], 0, 0.27, 12, [0, 0.3, 0]);
  // the lid, bent open
  m.quad([-0.2, 0.42, -0.2], [0.2, 0.42, -0.2], [0.2, 0.78, -0.36], [-0.2, 0.78, -0.36], [0, 0.15, 0]);
  return m.d;
}
/** All spot ink, with a star of rays standing behind it */
export function goldCan() {
  const m = new Mesh();
  m.tube([0, -0.42, 0], [0, 0.42, 0], 0.3, 0.3, 14, A);
  for (const y of [-0.42, 0.42]) m.tube([0, y - 0.05, 0], [0, y + 0.05, 0], 0.34, 0.34, 14, KEY);
  m.tube([0, 0.47, 0], [0, 0.48, 0], 0.34, 0, 14, A);
  return m.d;
}
export function rays() {
  const m = new Mesh();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const p = (r: number, o: number): [number, number, number] => [Math.cos(a + o) * r, Math.sin(a + o) * r, 0];
    const far = i % 2 ? 1.25 : 1.7;
    m.quad(p(0.75, -0.13), p(0.75, 0.13), p(far, 0.09), p(far, -0.09), A, F);
  }
  return m.d;
}
export function flag() {
  const m = new Mesh();
  m.tube([0, -1, 0], [0, 3.6, 0], 0.06, 0.05, 5, KEY);
  m.quad([0, 3.5, 0], [1.6, 3.05, 0], [0, 2.6, 0], [0, 2.6, 0], A, F);
  return m.d;
}
export function pole(i: 0 | 1) {
  const m = new Mesh();
  m.tube([0, -1, 0], [0, 1.7, 0], 0.07, 0.07, 6, i ? A : B);
  m.tube([0, 1.7, 0], [0, 2.0, 0], 0.075, 0.075, 6, KEY);
  return m.d;
}
/** Unit blade lying along +z, sheared into place by its matrix */
export function shadeTree() {
  const m = new Mesh();
  const c: V = [0, 0.62, 0];
  m.tri([-0.5, 0, 0.12], [0.5, 0, 0.12], [0, 0, 1], c, F);
  m.quad([-0.1, 0, 0], [0.1, 0, 0], [0.1, 0, 0.12], [-0.1, 0, 0.12], c, F);
  return m.d;
}
export function shadeDisc() {
  const m = new Mesh();
  for (let i = 0; i < 16; i++) {
    const p = (j: number): V => [Math.cos((j / 16) * 6.2832), 0, Math.sin((j / 16) * 6.2832)];
    m.tri([0, 0, 0], p(i), p(i + 1), [0, 0.7, 0], F);
  }
  return m.d;
}
export function puff() {
  const m = new Mesh();
  m.blob([0, 0, 0], [1, 1, 1], PAPER, MAT.puff, 16);
  return m.d;
}
export function chip() {
  const m = new Mesh();
  m.box(0, 0, 0, 1, 1, 1, A, F);
  return m.d;
}

// ------------------------------------------------------------------ the goat
export function tray() {
  const m = new Mesh();
  m.box(0, 0.06, 0, 0.98, 0.05, 1.42, A);
  for (const s of [-1, 1]) {
    m.quad([s * 0.49, 0.05, -0.71], [s * 0.6, 0.19, -0.82], [s * 0.6, 0.19, 0.82], [s * 0.49, 0.05, 0.71], A);
    m.quad([-0.49, 0.05, s * 0.71], [-0.6, 0.19, s * 0.82], [0.6, 0.19, s * 0.82], [0.49, 0.05, s * 0.71], A);
  }
  // lunch
  m.box(0.33, 0.13, 0.5, 0.2, 0.1, 0.2, B);
  m.blob([-0.32, 0.15, 0.52], [0.1, 0.09, 0.1], AB, 0, 8);
  return m.d;
}
export function body() {
  const m = new Mesh();
  m.blob([0, 0.84, 0.06], [0.29, 0.3, 0.5], PAPER, 0, 14);
  m.blob([0, 0.82, 0.36], [0.27, 0.29, 0.25], PAPER, 0, 12);
  m.blob([0, 0.9, -0.3], [0.23, 0.27, 0.22], PAPER, 0, 12);
  m.tube([0, 0.95, -0.34], [0, 1.24, -0.52], 0.17, 0.13, 9, PAPER);
  m.tube([0, 1.04, -0.38], [0, 1.15, -0.45], 0.21, 0.19, 10, A);
  for (const x of [-1, 1]) {
    for (const [z, d] of [[-0.32, -0.14], [0.36, 0.14]] as const) {
      m.tube([x * 0.16, 0.72, z], [x * 0.24, 0.4, z + d * 0.5], 0.095, 0.06, 7, PAPER);
      m.tube([x * 0.24, 0.4, z + d * 0.5], [x * 0.29, 0.17, z + d], 0.055, 0.05, 7, PAPER);
      m.tube([x * 0.29, 0.19, z + d], [x * 0.3, 0.08, z + d], 0.062, 0.075, 7, KEY);
    }
  }
  m.tube([0, 1.0, 0.54], [0, 1.24, 0.68], 0.08, 0.015, 6, PAPER);
  m.blob([0.12, 0.98, 0.2], [0.18, 0.17, 0.2], [0, 0, 0.88], 0, 10);
  return m.d;
}
/** Origin at the top of the neck */
export function head() {
  const m = new Mesh();
  m.blob([0, 0.08, -0.06], [0.17, 0.18, 0.21], PAPER, 0, 12, -0.3);
  m.blob([0, 0.03, -0.27], [0.115, 0.1, 0.17], PAPER, 0, 12, -0.25);
  m.blob([0, 0.045, -0.42], [0.075, 0.05, 0.04], A, 0, 8);
  for (const x of [-1, 1]) {
    m.blob([x * 0.135, 0.15, -0.16], [0.075, 0.085, 0.085], PAPER, F, 10);
    m.blob([x * 0.155, 0.15, -0.222], [0.052, 0.024, 0.045], KEY, F, 8);
    m.tri([x * 0.14, 0.2, 0.0], [x * 0.43, 0.13, 0.02], [x * 0.15, 0.08, 0.04], [0.5, 0, 0]);
    let p: V = [x * 0.075, 0.23, -0.02];
    let r = 0.05;
    for (let i = 1; i <= 6; i++) {
      const a = i * 0.36;
      const q: V = [x * (0.075 + i * 0.026), 0.23 + Math.sin(a) * 0.3, -0.02 + (1 - Math.cos(a)) * 0.27];
      m.tube(p, q, r, r - 0.008, 6, i % 2 ? KEY : [0, 0, 0.75]);
      p = q;
      r -= 0.008;
    }
  }
  return m.d;
}
/** Hinges at the back of the muzzle */
export function jaw() {
  const m = new Mesh();
  m.blob([0, -0.03, -0.12], [0.09, 0.05, 0.15], PAPER, 0, 10);
  m.blob([0, 0.005, -0.12], [0.065, 0.03, 0.12], A, F, 8);
  m.tube([0, -0.06, -0.2], [0, -0.27, -0.2], 0.05, 0.0, 6, PAPER);
  return m.d;
}

// ------------------------------------------------------------------ the yeti, facing +z
export function yetiBody() {
  const m = new Mesh();
  m.blob([0, 1.75, 0], [0.92, 1.15, 0.72], PAPER, 0, 14);
  m.blob([0, 2.75, 0.12], [0.62, 0.6, 0.56], PAPER, 0, 14);
  // shaggy hem and shoulders
  for (const [y, r, n, len] of [[1.0, 0.84, 13, 0.6], [1.75, 0.94, 13, 0.55], [2.4, 0.74, 11, 0.5]] as const)
    for (let i = 0; i < n; i++) {
      const a = ((i + y) / n) * 6.2832;
      const p = (t: number, q: number, h: number): V => [Math.cos(t) * q, h, Math.sin(t) * q * 0.8];
      m.tri(p(a - 0.27, r, y + 0.1), p(a + 0.27, r, y + 0.1), p(a, r + 0.17, y - len), PAPER);
    }
  m.blob([0, 2.72, 0.5], [0.4, 0.4, 0.24], B, 0, 12);
  for (const x of [-1, 1]) {
    m.blob([x * 0.16, 2.87, 0.71], [0.12, 0.13, 0.07], PAPER, F, 10);
    m.blob([x * 0.13, 2.86, 0.77], [0.04, 0.045, 0.03], KEY, F, 8);
    m.tube([x * 0.3, 3.08, 0.6], [x * 0.03, 2.98, 0.74], 0.05, 0.035, 5, KEY);
    m.tube([x * 0.42, 3.15, 0.1], [x * 0.72, 3.42, 0.1], 0.13, 0.08, 7, A);
    m.tube([x * 0.72, 3.42, 0.1], [x * 0.66, 3.75, 0.12], 0.08, 0.0, 7, A);
    m.tube([x * 0.4, 1.0, 0], [x * 0.45, 0.25, 0.05], 0.34, 0.3, 9, PAPER);
    m.blob([x * 0.45, 0.16, 0.2], [0.32, 0.18, 0.48], B, 0, 10);
  }
  m.blob([0, 2.55, 0.7], [0.23, 0.13, 0.07], KEY, F, 10);
  for (const x of [-0.13, 0.13]) m.tri([x - 0.05, 2.66, 0.78], [x + 0.05, 2.66, 0.78], [x, 2.53, 0.79], PAPER, F);
  return m.d;
}
/** Hangs from the shoulder */
export function yetiArm() {
  const m = new Mesh();
  m.tube([0, 0.05, 0], [0, -0.85, 0.05], 0.3, 0.25, 9, PAPER);
  m.tube([0, -0.8, 0.05], [0, -1.55, 0.18], 0.27, 0.22, 9, PAPER);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.2832;
    m.tri([Math.cos(a - 0.4) * 0.25, -1.1, 0.1 + Math.sin(a - 0.4) * 0.25], [Math.cos(a + 0.4) * 0.25, -1.1, 0.1 + Math.sin(a + 0.4) * 0.25], [Math.cos(a) * 0.36, -1.6, 0.15 + Math.sin(a) * 0.36], PAPER);
  }
  m.blob([0, -1.75, 0.22], [0.26, 0.26, 0.24], B, 0, 10);
  for (const x of [-0.15, 0, 0.15]) m.tube([x, -1.85, 0.32], [x * 1.2, -2.12, 0.42], 0.07, 0.0, 5, KEY);
  return m.d;
}
