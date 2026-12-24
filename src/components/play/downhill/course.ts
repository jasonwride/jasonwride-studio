// The mountain. Everything is a pure function of the seed, so a given day is the same hill for everyone.
// x is across the slope, s is distance downhill. World z is -s.

export type Kind = 'tree' | 'rock' | 'log' | 'snowman' | 'skier' | 'snack' | 'kicker' | 'flag' | 'rail' | 'gold';
export interface Thing {
  k: Kind;
  x: number;
  s: number;
  /** ground height at the base */
  y: number;
  r: number;
  h: number;
  size: number;
  yaw: number;
  gx: number;
  gs: number;
  /** taken, smashed or toppled */
  gone: boolean;
  /** already judged for a close shave */
  passed: boolean;
  /** seconds since it was knocked over, or -1 */
  t: number;
  phase: number;
  /** rails only: length downhill, and sideways drift per metre */
  len: number;
  dx: number;
}

export const SEG = 40;
export const KICK = { len: 8, w: 3.2, h: 1.9 };
const CLIFF_EVERY = 520;
const CLIFF_DROP = 8;
const CLIFF_RUN = 5;

export const hash = (a: number, b: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (t: number) => t * t * (3 - 2 * t);

export class Course {
  private segs = new Map<number, Thing[]>();
  private p: number[];
  constructor(public seed: number) {
    this.p = Array.from({ length: 10 }, (_, i) => hash(seed, i + 900) * Math.PI * 2);
  }
  center(s: number) {
    const e = clamp(s / 200, 0, 1);
    return e * (40 * Math.sin(s / 190 + this.p[0]) + 14 * Math.sin(s / 83 + this.p[1]));
  }
  half(s: number) {
    return 25 + 6 * Math.sin(s / 140 + this.p[2]);
  }
  /** A line down the hill that is always clear. The tin cans mark it. */
  line(s: number) {
    return this.center(s) + (this.half(s) - 8) * 0.8 * Math.sin(s / 61 + this.p[3]) * Math.sin(s / 137 + this.p[4]);
  }
  cliff(k: number) {
    return k < 1 ? -1e9 : k * CLIFF_EVERY + (hash(this.seed, k + 5000) - 0.5) * 200;
  }
  private noise(x: number, s: number) {
    const i = Math.floor(x);
    const j = Math.floor(s);
    const u = smooth(x - i);
    const v = smooth(s - j);
    const g = (a: number, b: number) => hash(this.seed + a * 7919, b);
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v - 0.5;
  }
  /** Snow height without the kickers */
  terrain(x: number, s: number) {
    let y = -0.31 * s;
    y += 4.6 * Math.sin(s / 38 + this.p[5]) + 1.9 * Math.sin(s / 16.5 + this.p[6]);
    const k = Math.floor(s / CLIFF_EVERY + 0.5);
    for (const q of [k, k + 1]) {
      const c = this.cliff(q);
      if (c < 0) continue;
      const lip = (s - c + 4) / 9;
      if (s < c) y += 1.3 * Math.exp(-lip * lip);
      else y += 1.3 * Math.exp(-(16 / 81)) * (1 - smooth(clamp((s - c) / CLIFF_RUN, 0, 1)));
      y -= CLIFF_DROP * smooth(clamp((s - c) / CLIFF_RUN, 0, 1));
    }
    y -= CLIFF_DROP * Math.max(0, k - 1);
    const off = x - this.center(s);
    const o = Math.max(0, Math.abs(off) - this.half(s));
    y += o < 24 ? 0.021 * o * o : 0.021 * 576 + (o - 24) * 1.0;
    y += this.noise(x / 11, s / 11) * 1.5 + this.noise(x / 40 + 50, s / 40) * 4;
    return y;
  }
  /** Snow height including kickers, which is what the tray rides on */
  ground(x: number, s: number) {
    let y = this.terrain(x, s);
    const i = Math.floor(s / SEG);
    for (const q of [i, i + 1])
      for (const t of this.seg(q))
        if (t.k === 'kicker' && s <= t.s && s > t.s - KICK.len && Math.abs(x - t.x) < KICK.w) {
          const u = 1 - (t.s - s) / KICK.len;
          y = Math.max(y, y + KICK.h * u * u);
        }
    return y;
  }
  /** Where the bar is at s. It starts at snow level so you can ride straight on. */
  rail(t: Thing, s: number) {
    const u = s - t.s;
    const x = t.x + t.dx * u;
    return { x, y: this.terrain(x, s) + 1.05 * smooth(clamp(u / 3.2, 0, 1)) };
  }
  private nearCliff(i: number) {
    const s0 = i * SEG;
    return [0, 1].some((q) => {
      const c = this.cliff(Math.floor(s0 / CLIFF_EVERY) + q);
      return c > s0 - 90 && c < s0 + SEG + 10;
    });
  }
  private kicks(i: number) {
    return i > 1 && !this.nearCliff(i) && hash(this.seed + 77, i) < 0.36;
  }
  private golden = new Map<number, number>();
  /** One golden can per 1,400 m or so, over the first kicker past a random point */
  private isGold(i: number) {
    const lap = Math.floor(i / 35);
    let at = this.golden.get(lap);
    if (at === undefined) {
      at = lap * 35 + 11 + Math.floor(hash(this.seed + 909, lap) * 12);
      const end = lap * 35 + 34;
      while (at <= end && !this.kicks(at)) at++;
      this.golden.set(lap, at > end ? -1 : at);
    }
    return this.golden.get(lap) === i;
  }
  seg(i: number): Thing[] {
    if (i < -4) return [];
    const have = this.segs.get(i);
    if (have) return have;
    const out: Thing[] = [];
    this.segs.set(i, out);
    let n = 0;
    const r = () => hash(this.seed + i * 131, n++);
    const s0 = i * SEG;
    const put = (k: Kind, x: number, s: number, rad: number, h: number, size = 1) => {
      const y = this.terrain(x, s);
      const t: Thing = {
        k, x, s, y, r: rad, h, size, yaw: r() * 6.283, phase: r() * 6.283,
        gx: (this.terrain(x + 0.6, s) - this.terrain(x - 0.6, s)) / 1.2,
        gs: (this.terrain(x, s + 0.6) - this.terrain(x, s - 0.6)) / 1.2,
        gone: false, passed: false, t: -1, len: 0, dx: 0,
      };
      out.push(t);
      return t;
    };
    const hard = clamp((s0 - 120) / 3200, 0, 1);

    // cliffs keep a clear lip and a clear landing
    const nearCliff = this.nearCliff(i);
    for (const q of [Math.floor(s0 / CLIFF_EVERY), Math.floor(s0 / CLIFF_EVERY) + 1]) {
      const c = this.cliff(q);
      if (c >= s0 && c < s0 + SEG)
        for (const a of [-1, -0.33, 0.33, 1]) put('flag', this.center(c) + a * this.half(c), c - 2, 0, 0);
    }

    // kickers sit on the clear line
    let kick: Thing | undefined;
    if (this.kicks(i)) {
      const s = s0 + 14 + r() * 20;
      kick = put('kicker', this.line(s), s, 0, 0);
      kick.yaw = 0;
    }
    let rail: Thing | undefined;
    if (i > 3 && !nearCliff && !kick && hash(this.seed + 55, i) < 0.34) {
      const len = 20 + r() * 11;
      const s = s0 + 4 + r() * 4;
      rail = put('rail', this.line(s), s, 0, 0);
      rail.len = len;
      rail.dx = (this.line(s + len) - rail.x) / len;
    }
    const prev = this.segs.get(i - 1)?.find((t) => t.k === 'kicker');
    const clear = (x: number, s: number, gap: number) => {
      if (Math.abs(x - this.line(s)) < gap) return false;
      for (const kk of [kick, prev]) if (kk && s > kk.s - 14 && s < kk.s + 62 && Math.abs(x - kk.x) < 6.5) return false;
      if (rail && s > rail.s - 6 && Math.abs(x - rail.x - rail.dx * (s - rail.s)) < 4.5) return false;
      return !out.some((t) => (t.x - x) ** 2 + (t.s - s) ** 2 < (t.r + 2.2) ** 2 && t.k !== 'snack');
    };

    // forest on the banks, thinning toward the middle
    for (let q = 0; q < 26; q++) {
      const side = r() < 0.5 ? -1 : 1;
      const s = s0 + r() * SEG;
      const d = this.half(s) + 3 + Math.pow(r(), 0.8) * 46;
      const size = 0.75 + r() * 0.8;
      if (clear(this.center(s) + side * d, s, 6)) put('tree', this.center(s) + side * d, s, 0.55 * size, 7 * size, size);
    }
    if (i > 1 && !nearCliff) {
      const lane = (k: Kind, count: number, rad: number, h: number, gap: number) => {
        for (let q = 0; q < count; q++) {
          const s = s0 + r() * SEG;
          const x = this.center(s) + (r() * 2 - 1) * this.half(s);
          const size = 0.8 + r() * 0.6;
          if (clear(x, s, gap)) put(k, x, s, rad * size, h * size, size);
        }
      };
      const g = 5.2 - hard * 1.4;
      lane('tree', 1 + Math.floor(r() * 2 + hard * 5), 0.55, 7, g);
      lane('rock', Math.floor(r() * 1.7 + hard * 2.2), 1.0, 1.0, g);
      if (r() < 0.4) lane('snowman', 1 + Math.floor(r() * 3), 0.8, 2, 0);
      if (i > 4 && r() < 0.22 + hard * 0.3) lane('skier', 1 + Math.floor(r() * 2), 0.6, 1.8, 1);
      if (i > 6 && !kick && !rail && r() < 0.1 + hard * 0.2) {
        const s = s0 + 20;
        const x = this.line(s);
        for (let q = out.length - 1; q >= 0; q--) if (Math.abs(out[q].s - s) < 5 && Math.abs(out[q].x - x) < 8) out.splice(q, 1);
        put('log', x, s, 4.5, 0.75).yaw = 0;
      }
    }
    // a run of tin cans along the clear line
    if (i > 0 && hash(this.seed + 31, i) < 0.62)
      for (let q = 0; q < 6; q++) {
        const s = s0 + 4 + q * 5.2;
        const c = put('snack', this.line(s), s, 1.1, 2.4);
        // over a kicker they hang in the air where you'll be
        const d = kick ? s - kick.s : -1;
        if (d > 0) c.y = this.terrain(kick!.x, kick!.s) + KICK.h + d * 0.16 - d * d * 0.0095 - 0.2;
        if (d > 0) c.y = Math.max(c.y, this.terrain(c.x, s));
        if (rail && s > rail.s && s < rail.s + rail.len) Object.assign(c, this.rail(rail, s));
        if (d > 0) c.x = kick!.x + (c.x - kick!.x) * 0.3;
      }
    // where a good jump off this ramp goes, which is above where you'd go by just riding over it.
    // Placed last so nothing else on the mountain moves.
    if (kick && this.isGold(i)) {
      const c = put('gold', kick.x, kick.s + 11, 1.5, 2.6);
      c.y = this.terrain(kick.x, kick.s) + KICK.h + 11 * (kick.gs + (2 * KICK.h) / KICK.len) + 2.6;
    }
    return out;
  }
  /** Drop segments that are far behind */
  prune(s: number) {
    for (const i of this.segs.keys()) if (i * SEG < s - 260) this.segs.delete(i);
  }
}
