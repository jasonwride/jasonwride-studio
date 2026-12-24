// One sheet of paper, really folded: polygons get split along a crease and turned over it.
// The sheet is 2 wide and 2·TALL long, nose at +y. It starts face down, so +z is the blank back.
import type { Folds } from './flight';

export const TALL = Math.SQRT2;
export type Side = 0 | 1; // 0 is the plane's left wing, seen from above
export type Op = { side: Side; k: 'a' | 'b'; angle: number };
export type Crease = [number, number, number, number];
type V2 = [number, number];
type Face = { s: V2[]; p: V2[]; z: number };
type Live = { s: V2[]; p: [number, number, number][] };

/** the left wing is +x while the sheet is face down */
export const sgn = (side: Side) => (side === 0 ? 1 : -1);
const EPS = 0.007;

function split(f: Face, d: (x: number, y: number) => number): [Face | null, Face | null] {
  const A: Face = { s: [], p: [], z: f.z }, B: Face = { s: [], p: [], z: f.z };
  const n = f.p.length;
  const e = f.p.map(([x, y]) => { const v = d(x, y); return Math.abs(v) < 1e-6 ? 0 : v; });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (e[i] <= 0) { A.s.push(f.s[i]); A.p.push(f.p[i]); }
    if (e[i] >= 0) { B.s.push(f.s[i]); B.p.push(f.p[i]); }
    if (e[i] * e[j] < 0) {
      const t = e[i] / (e[i] - e[j]);
      const m = (a: V2, b: V2): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const s = m(f.s[i], f.s[j]), p = m(f.p[i], f.p[j]);
      A.s.push(s); A.p.push(p); B.s.push(s); B.p.push(p);
    }
  }
  const real = (q: Face) => {
    let a = 0;
    q.p.forEach(([x, y], i) => { const [u, v] = q.p[(i + 1) % q.p.length]; a += x * v - u * y; });
    return Math.abs(a) > 1e-5 ? q : null;
  };
  return [real(A), real(B)];
}

/** Folds the sheet. The last op can be part-way over (theta < π). */
export function fold(ops: Op[], theta = Math.PI): { faces: Live[]; layers: number } {
  let faces: Face[] = [{ s: [[-1, -TALL], [1, -TALL], [1, TALL], [-1, TALL]], p: [[-1, -TALL], [1, -TALL], [1, TALL], [-1, TALL]], z: 0 }];
  let top = 0;
  let out: Live[] | null = null;
  ops.forEach((op, i) => {
    const g = sgn(op.side);
    const nx = g * Math.cos(op.angle), ny = Math.sin(op.angle); // outward across it
    const dist = (x: number, y: number) => x * nx + (y - TALL) * ny;
    const stay: Face[] = [], move: Face[] = [];
    for (const f of faces) {
      const [a, b] = split(f, dist);
      if (a) stay.push(a);
      if (b) move.push(b);
    }
    const last = i === ops.length - 1 && theta < Math.PI - 1e-3;
    const axis = top + 0.5;
    const highest = move.reduce((m, f) => Math.max(m, f.z), 0);
    if (last) {
      const c = Math.cos(theta), s = Math.sin(theta);
      out = [
        ...stay.map((f): Live => ({ s: f.s, p: f.p.map(([x, y]) => [x, y, f.z * EPS]) })),
        ...move.map((f): Live => ({
          s: f.s,
          p: f.p.map(([x, y]) => {
            const d = dist(x, y), h = (f.z - axis) * EPS;
            const u = d * c - h * s, v = d * s + h * c;
            return [x + nx * (u - d), y + ny * (u - d), axis * EPS + v];
          }),
        })),
      ];
    } else {
      for (const f of move) {
        f.p = f.p.map(([x, y]) => { const d = dist(x, y); return [x - 2 * d * nx, y - 2 * d * ny]; });
        f.z = top + 1 + (highest - f.z);
        stay.push(f);
      }
      top = stay.reduce((m, f) => Math.max(m, f.z), 0);
    }
    faces = stay;
  });
  return { faces: out ?? faces.map((f): Live => ({ s: f.s, p: f.p.map(([x, y]) => [x, y, f.z * EPS]) })), layers: top };
}

export type Shape = { ops: Op[]; theta: number; flip: number; body: number; form: number; flex: number; flap: number };
export type Baked = { tris: Float32Array; lines: Float32Array };

/** To triangles, as x, y, z, u, v. x is right, y the nose, z up, once the sheet is turned face up. */
export function bake(sh: Shape): Baked {
  const { faces } = fold(sh.ops, sh.theta);
  const tris: number[] = [], lines: number[] = [];
  const uv = (s: V2) => [(s[1] + TALL) / (2 * TALL), (1 - s[0]) / 2];
  const cf = Math.cos(sh.flip * Math.PI), sf = Math.sin(sh.flip * Math.PI);
  const up = sh.form * 1.42, out = up - sh.form * (1.42 - 0.13);
  const place = (x: number, y: number, z: number, side: number): number[] => {
    if (sh.form <= 0) return [x * cf + z * sf, y, -x * sf + z * cf];
    // face up from here: the flaps hang underneath
    const d = Math.max(0, -x * side), h = -z;
    const b = Math.min(d, sh.body), w = d - b;
    const lean = out + w * sh.flex + (side > 0 ? sh.flap : -sh.flap) * w * Math.max(0, -y / TALL);
    const c1 = Math.cos(up), s1 = Math.sin(up), c2 = Math.cos(lean), s2 = Math.sin(lean);
    const on = d > sh.body + 1e-6;
    return [side * (b * c1 + w * c2 - h * (on ? s2 : s1)), y, b * s1 + w * s2 + h * (on ? c2 : c1)];
  };
  for (const f of faces) {
    let parts: Live[] = [f];
    if (sh.form > 0) {
      const cuts = [0, sh.body, -sh.body, sh.body + (1 - sh.body) * 0.5, -sh.body - (1 - sh.body) * 0.5];
      for (const at of cuts)
        parts = parts.flatMap((q) => {
          const z = q.p[0][2];
          const [a, b] = split({ s: q.s, p: q.p.map(([x, y]) => [x, y]), z }, (x) => x - at);
          return [a, b].filter((v) => v !== null).map((v): Live => ({ s: v.s, p: v.p.map(([x, y]) => [x, y, z]) }));
        });
    }
    for (const q of parts) {
      const side = q.p.reduce((m, v) => m + v[0], 0) > 0 ? -1 : 1;
      // a wing panel's inner edge sits on the crease, so nudge it to the wing's side of it
      const P = q.p.map(([x, y, z]) => place(x, y, z, side));
      for (let i = 1; i + 1 < P.length; i++) for (const k of [0, i, i + 1]) tris.push(...P[k], ...uv(q.s[k]));
    }
    if (sh.form <= 0) f.p.forEach((p, i) => {
      const n = f.p[(i + 1) % f.p.length];
      lines.push(...place(...p, 1), 0, 0, ...place(...n, 1), 0, 0);
    });
  }
  return { tris: new Float32Array(tris), lines: new Float32Array(lines) };
}

/** where the creases fall on the flat sheet, in photo coordinates */
export function creases(ops: Op[], body: number): Crease[] {
  const out: Crease[] = [];
  const key = (a: number[], b: number[]) => [...a, ...b].map((v) => v.toFixed(3)).join();
  const seen = new Map<string, Crease>();
  const uv = (s: V2): V2 => [(s[1] + TALL) / (2 * TALL), (1 - s[0]) / 2];
  // an edge shared by two faces is a crease
  const edges = new Set<string>();
  for (const f of fold(ops).faces) f.s.forEach((a, i) => {
    const b = f.s[(i + 1) % f.s.length];
    if (edges.has(key(b, a))) seen.set(key(b, a), [...uv(b), ...uv(a)] as Crease);
    edges.add(key(a, b));
  });
  out.push(...seen.values());
  if (body > 0) for (const at of [0, body, -body]) out.push([...uv([at, -TALL]), ...uv([at, TALL])] as Crease);
  return out.slice(0, 12);
}

/** The corner you pull, and where it is now, face down */
export function handle(ops: Op[], side: Side): { k: 'a' | 'b'; at: V2 } | null {
  const mine = ops.filter((o) => o.side === side);
  const g = sgn(side);
  if (!mine.length) return { k: 'a', at: [g, TALL] };
  if (mine.length > 1) return null;
  return { k: 'b', at: [g, TALL - 1 / Math.tan(mine[0].angle)] };
}
/** The crease that puts that corner under the pointer */
export function creaseFor(ops: Op[], side: Side, x: number, y: number): number {
  const first = ops.find((o) => o.side === side);
  const from = first ? first.angle : Math.PI / 2;
  const to = Math.max(0, Math.min(from, Math.atan2(x * sgn(side), Math.max(0.001, TALL - y))));
  return (from + to) / 2;
}
export const ideal = (ops: Op[], side: Side) => (ops.find((o) => o.side === side)?.angle ?? Math.PI / 2) / 2;
export const folds = (ops: Op[], body: number): Folds => {
  const get = (k: 'a' | 'b', side: Side) => ops.find((o) => o.k === k && o.side === side)!.angle;
  return { a: [get('a', 0), get('a', 1)], b: [get('b', 0), get('b', 1)], body };
};
