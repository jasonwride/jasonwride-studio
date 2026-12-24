// A Schwarzschild black hole in ingoing Kerr-Schild coordinates, which stay well behaved
// through the horizon. Units: the horizon is at r = 1 and light covers 1 per unit of time.
// The metric is flat space plus f·l·l, with f = 1/r and l = (1, x/r).
export type V3 = [number, number, number];
/** time part first */
export type V4 = [number, number, number, number];

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.sqrt(dot(a, a));

export const metric = (x: V3, a: V4, b: V4) => {
  const r = len(x);
  const la = a[0] + (x[0] * a[1] + x[1] * a[2] + x[2] * a[3]) / r, lb = b[0] + (x[0] * b[1] + x[1] * b[2] + x[2] * b[3]) / r;
  return -a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] + (la * lb) / r;
};
/** index down: velocity to momentum */
export const lower = (x: V3, u: V4): V4 => {
  const r = len(x), k = (u[0] + (x[0] * u[1] + x[1] * u[2] + x[2] * u[3]) / r) / r;
  return [-u[0] + k, u[1] + (k * x[0]) / r, u[2] + (k * x[1]) / r, u[3] + (k * x[2]) / r];
};
/** Hamilton's equations. Works for light and for matter; p[0] never changes. */
export function flow(x: V3, p: V4): { u: V4; dp: V3 } {
  const r = len(x), f = 1 / r, n: V3 = [x[0] / r, x[1] / r, x[2] / r];
  const np = n[0] * p[1] + n[1] * p[2] + n[2] * p[3], s = np - p[0];
  const a = (-0.5 * s * s * f) / r, b = (f * s) / r;
  const k = (i: 0 | 1 | 2) => a * n[i] + b * (p[i + 1] - n[i] * np);
  return { u: [-p[0] + f * s, p[1] - f * s * n[0], p[2] - f * s * n[1], p[3] - f * s * n[2]], dp: [k(0), k(1), k(2)] };
}
export type Body = { x: V3; p: V4; t: number };
/** One fourth-order step. `byTime` steps by coordinate time instead of the body's own. */
export function step(b: Body, h: number, byTime = false): Body {
  const at = (c: Body, k: { u: V4; dp: V3 } | null, q: number): Body => (k ? { x: [c.x[0] + k.u[1] * q, c.x[1] + k.u[2] * q, c.x[2] + k.u[3] * q], p: [c.p[0], c.p[1] + k.dp[0] * q, c.p[2] + k.dp[1] * q, c.p[3] + k.dp[2] * q], t: c.t + k.u[0] * q } : c);
  const f = (c: Body) => {
    const k = flow(c.x, c.p);
    if (byTime) { const w = 1 / k.u[0]; k.u = [1, k.u[1] * w, k.u[2] * w, k.u[3] * w]; k.dp = [k.dp[0] * w, k.dp[1] * w, k.dp[2] * w]; }
    return k;
  };
  const a = f(b), c = f(at(b, a, h / 2)), d = f(at(b, c, h / 2)), e = f(at(b, d, h));
  const m = (p: number, q: number, r: number, s: number) => (p + 2 * q + 2 * r + s) / 6;
  return at(b, {
    u: [0, 1, 2, 3].map((i) => m(a.u[i], c.u[i], d.u[i], e.u[i])) as V4,
    dp: [0, 1, 2].map((i) => m(a.dp[i], c.dp[i], d.dp[i], e.dp[i])) as V3,
  }, h);
}
/** a proper four-velocity from an ordinary one, dx/dt */
export function moving(x: V3, v: V3): V4 {
  const w: V4 = [1, ...v], g = -metric(x, w, w);
  const k = 1 / Math.sqrt(Math.max(1e-6, g));
  return [k, v[0] * k, v[1] * k, v[2] * k];
}
/** The three directions somebody with velocity u would call right, up and ahead */
export function frame(x: V3, u: V4, axes: [V3, V3, V3]): [V4, V4, V4] {
  const out: V4[] = [];
  // ahead first, so it stays true
  for (const i of [2, 1, 0]) {
    let e: V4 = [0, ...axes[i]];
    const k = metric(x, e, u);
    e = e.map((v, j) => v + k * u[j]) as V4;
    for (const o of out) { const q = metric(x, e, o); e = e.map((v, j) => v - q * o[j]) as V4; }
    const l = Math.sqrt(metric(x, e, e));
    out.push(e.map((v) => v / l) as V4);
  }
  return [out[2], out[1], out[0]];
}
/** the ray that arrives from direction d, followed backwards */
export function ray(x: V3, u: V4, e: [V4, V4, V4], d: V3, t: number): Body {
  const k = [0, 1, 2, 3].map((i) => -u[i] + d[0] * e[0][i] + d[1] * e[1][i] + d[2] * e[2][i]) as V4;
  return { x: [...x], p: lower(x, k), t };
}

// ------------------------------------------------------------------ the film
export type Ring = { mid: number; half: number; n: number; spin: number };
const ring = (a: number, b: number): Ring => {
  const mid = (a + b) / 2, half = (b - a) / 2;
  // frames are 3:2 and take 68% of the film's width
  return { mid, half, n: Math.round((2 * Math.PI * mid) / (half * 2 * 0.68 * 1.5 * 1.07)), spin: Math.sqrt(0.5 / mid ** 3) };
};
/** nothing can circle closer than r = 3 for long */
export const RINGS: Ring[] = [ring(3.05, 4.55), ring(4.85, 6.6), ring(6.95, 9.05), ring(9.5, 12.1)];
export const PRINT_DT = 0.1;
export const PRINT_N = 2048;

export type Hit = { ring: number; frame: number; t: number };
/** Which frame is under a direction, bent light and all */
export function pick(b: Body, gone: (h: Hit) => boolean): Hit | null {
  for (let i = 0; i < 900; i++) {
    const r = len(b.x), v = flow(b.x, b.p).u;
    if (r < 1.004 || r > 70) return null;
    const q = step(b, (0.04 * r) / Math.hypot(v[1], v[2], v[3]));
    if (b.x[1] * q.x[1] < 0) {
      const k = b.x[1] / (b.x[1] - q.x[1]);
      const x = b.x[0] + (q.x[0] - b.x[0]) * k, z = b.x[2] + (q.x[2] - b.x[2]) * k, t = b.t + (q.t - b.t) * k;
      const rr = Math.hypot(x, z), j = RINGS.findIndex((o) => Math.abs(rr - o.mid) < o.half);
      if (j >= 0) {
        const o = RINGS[j], turn = (Math.atan2(z, x) - o.spin * t) / (2 * Math.PI);
        const h = { ring: j, frame: Math.floor((turn - Math.floor(turn)) * o.n) % o.n, t };
        if (!gone(h)) return h;
      }
    }
    b = q;
  }
  return null;
}
/** `crossed` is when it went over the edge, if it did; `turns` is how often it went round */
export type Track = { data: Float32Array; t0: number; end: number; crossed: number | null; turns: number; far: number };
/** Follow a print by its middle and two edges */
function follow(bodies: Body[], t0: number, tumble = 0): Track {
  const data = new Float32Array(PRINT_N * 3 * 4);
  let end = PRINT_N - 1, crossed: number | null = null, turned = 0, spin = 0;
  for (let i = 0; i < PRINT_N; i++) {
    const m = bodies[0].x, r = len(m);
    data.set(m, i * 4);
    const c = Math.cos(spin), s = Math.sin(spin);
    const arms = [1, 2].map((k) => bodies[k].x.map((v, j) => v - m[j]) as V3);
    // it turns end over end about its long side, until the tide takes hold
    const l = len(arms[0]) || 1, a = arms[0].map((v) => v / l) as V3, v = arms[1], av = dot(a, v);
    const x: V3 = [a[1] * v[2] - a[2] * v[1], a[2] * v[0] - a[0] * v[2], a[0] * v[1] - a[1] * v[0]];
    data.set(arms[0], (PRINT_N + i) * 4);
    data.set(v.map((q, j) => q * c + x[j] * s + a[j] * av * (1 - c)), (2 * PRINT_N + i) * 4);
    spin += tumble * PRINT_DT * Math.min(1, Math.max(0, (r - 2.5) / 2.5));
    if (r < 1 && crossed === null) crossed = i * PRINT_DT;
    if (r < 0.12) { end = i; break; }
    for (let q = 0; q < 4; q++) bodies = bodies.map((b) => (len(b.x) > 0.12 ? step(b, PRINT_DT / 4, true) : b));
    const n = bodies[0].x;
    if (r > 1) turned += Math.acos(Math.min(1, dot(m, n) / (r * len(n))));
  }
  return { data, t0, end, crossed, turns: turned / (2 * Math.PI), far: len(bodies[0].x) };
}
/** Let go of a print at x with velocity v, facing back the way it came */
export function toss(x: V3, v: V3, right: V3, up: V3, t0: number): Track {
  let w = v;
  // nothing outruns light, and near the edge that's not much of a limit
  for (let i = 0; i < 40 && -metric(x, [1, ...w], [1, ...w]) < 0.35 * (1 - 1 / len(x)); i++) w = w.map((q) => q * 0.8) as V3;
  const at = (d: V3, k: number): Body => { const y = x.map((q, i) => q + d[i] * k) as V3; return { x: y, p: lower(y, moving(y, w)), t: t0 }; };
  const k = Math.min(1, (len(x) - 1) * 0.6);
  return follow([at(up, 0), at(right, 0.42 * k), at(up, 0.28 * k)], t0, 0.22);
}
/** Knock a frame off its reel. Its corners are let go separately, so the tide really stretches it.
 *  Rows of the result: middle, half its length, half its width. */
export function loosen(h: Hit): Track {
  const o = RINGS[h.ring], a = ((h.frame + 0.5) / o.n) * 2 * Math.PI + o.spin * h.t;
  const c = Math.cos(a), s = Math.sin(a), hw = o.half * 0.72, hl = hw * 1.45;
  const mid: V3 = [c * o.mid, 0.02, s * o.mid], along: V3 = [-s, 0, c], out: V3 = [c, 0, s];
  const push = o.spin * o.mid * 0.6;
  const launch = (l: number, w: number): Body => {
    const x: V3 = [0, 1, 2].map((i) => mid[i] + along[i] * l + out[i] * w) as V3;
    // a shove up and a slow tumble
    const v: V3 = [along[0] * push, 0.05 + w * 0.05 + l * 0.035, along[2] * push];
    return { x, p: lower(x, moving(x, v)), t: h.t };
  };
  return follow([launch(0, 0), launch(hl, 0), launch(0, hw)], h.t);
}
