// A canyon made of stacked sheets of coloured paper, as a pure function of a seed.
// z runs downstream. Every sheet is flat and H thick, so the ground is always a staircase.
export const H = 3;
export const SLOPE = 0.06;
export const CHUNK = 80;
const CELL = 2;
const HALF = 112;

export type Vent = { x: number; z: number; r: number; seed: number };
export type Arch = { z: number; x: number; y: number; rx: number; ry: number; top: number; passed?: boolean };

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const hash = (a: number, b = 0, c = 0) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647 ^ 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** The Grand Staircase, top step to bottom. Real cliffs, real order. */
export const STEPS = [
  { name: 'Pink Cliffs', sheets: [0xf3a48b, 0xf7c0a3, 0xe98a73, 0xfad9bf, 0xee9a80, 0xf5b293] },
  { name: 'Grey Cliffs', sheets: [0x9fa79c, 0xc4c3ae, 0x7f8f8b, 0xd9d2b8, 0xaeb2a2, 0x8c9a92] },
  { name: 'White Cliffs', sheets: [0xf6ecd2, 0xeed9ae, 0xfbf5e4, 0xe6c78f, 0xf3e4c3, 0xf0d5a2] },
  { name: 'Vermilion Cliffs', sheets: [0xd9502f, 0xea7340, 0xbd3f2b, 0xf09a57, 0xcf5a34, 0xe2643a] },
  { name: 'Chocolate Cliffs', sheets: [0x7a4032, 0x9a5540, 0x5e3230, 0xb7745a, 0x86493a, 0x6c3a35] },
];
const STEP_LEVELS = 18;
const TOP_LEVEL = 25;
export const stepAt = (y: number) => {
  const n = Math.floor((TOP_LEVEL - Math.floor(y / H)) / STEP_LEVELS);
  return ((n % STEPS.length) + STEPS.length) % STEPS.length;
};
const sheet = (level: number) => {
  const s = STEPS[stepAt(level * H + 0.1)].sheets;
  return s[((level % s.length) + s.length) % s.length];
};

export class Canyon {
  private p: number[];
  constructor(readonly seed: number) {
    this.p = Array.from({ length: 8 }, (_, i) => hash(seed, i, 7) * Math.PI * 2);
  }
  private noise(x: number, y: number, k: number) {
    const i = Math.floor(x), j = Math.floor(y);
    const u = x - i, v = y - j;
    const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
    const s = this.seed + k * 1013;
    return mix(mix(hash(i, j, s), hash(i + 1, j, s), a), mix(hash(i, j + 1, s), hash(i + 1, j + 1, s), a), b);
  }
  base(z: number) { return -SLOPE * z; }
  /** middle of the canyon */
  mid(z: number) {
    const k = smooth(-20, 260, z);
    return k * (34 * Math.sin(z / 215 + this.p[0]) + 17 * Math.sin(z / 96 + this.p[1])) ;
  }
  /** half-width of the floor; it closes in the further you get */
  width(z: number) {
    const far = smooth(300, 4200, z);
    return mix(31, 19, far) + (this.noise(z / 130, 0.5, 3) - 0.4) * mix(16, 9, far);
  }
  river(z: number) { return this.mid(z) + this.width(z) * 0.36 * Math.sin(z / 47 + this.p[2]); }
  riverHalf(z: number) { return 3.6 + 1.2 * Math.sin(z / 29 + this.p[3]); }

  private buttes = new Map<number, { x: number; z: number; r: number; h: number } | null>();
  butte(i: number) {
    let b = this.buttes.get(i);
    if (b !== undefined) return b;
    b = null;
    if (i > 1 && hash(this.seed, i, 21) < 0.62) {
      const z = i * 105 + hash(this.seed, i, 22) * 40;
      const w = this.width(z);
      const clear = this.arches(z - 45, z + 45).length + this.vents(z - 22, z + 22).length === 0;
      if (w > 21 && clear) {
        const side = Math.sign(this.mid(z) - this.river(z)) || 1;
        b = { x: this.mid(z) + side * w * (0.12 + 0.3 * hash(this.seed, i, 23)), z, r: 5 + 3.5 * hash(this.seed, i, 24), h: 20 + 30 * hash(this.seed, i, 25) };
      }
    }
    this.buttes.set(i, b);
    return b;
  }

  /** smooth height; the paper is this rounded down to a whole sheet */
  height(x: number, z: number) {
    const b = this.base(z);
    const u = Math.abs(x - this.mid(z));
    const n = this.noise(x / 31, z / 31, 1) * 0.68 + this.noise(x / 12, z / 12, 2) * 0.32;
    const d = u - this.width(z) - (n - 0.42) * 24;
    let h = 3.4 + 4.6 * this.noise(x / 22, z / 22, 4) * smooth(5, 14, Math.abs(x - this.river(z)));
    if (d > 0) h += 34 * smooth(0, 13, d) + 27 * smooth(20, 36, d) + 9 * smooth(38, 70, d) * n * 2;
    const i = Math.floor(z / 105);
    for (let k = i - 1; k <= i + 1; k++) {
      const t = this.butte(k);
      if (!t) continue;
      const e = Math.hypot(x - t.x, z - t.z) + (n - 0.5) * 5;
      if (e < t.r + 8) h = Math.max(h, t.h * smooth(t.r + 7, t.r - 1, e) * smooth(4, 9, Math.abs(x - this.river(z))));
    }
    return b + h;
  }
  inRiver(x: number, z: number) { return Math.abs(x - this.river(z)) < this.riverHalf(z); }
  /** what you'd actually hit */
  ground(x: number, z: number) {
    return this.inRiver(x, z) ? this.base(z) + 0.4 : Math.floor(this.height(x, z) / H) * H;
  }

  /** rising air, marked by circling birds */
  vents(a: number, b: number): Vent[] {
    const out: Vent[] = [];
    for (let i = Math.max(1, Math.floor(a / 215)); i <= Math.floor(b / 215); i++) {
      const z = i * 215 + (hash(this.seed, i, 31) - 0.5) * 70;
      if (z < a || z > b) continue;
      const w = this.width(z);
      out.push({ x: this.mid(z) + (hash(this.seed, i, 32) - 0.5) * w * 1.15, z, r: 12, seed: i });
    }
    return out;
  }
  private archCache = new Map<number, Arch>();
  arches(a: number, b: number): Arch[] {
    const out: Arch[] = [];
    for (let i = Math.max(2, Math.floor(a / 330)); i <= Math.floor(b / 330) + 1; i++) {
      let t = this.archCache.get(i);
      if (!t) {
        const z = i * 330 - 60 + (hash(this.seed, i, 41) - 0.5) * 60;
        const far = smooth(300, 4000, z);
        t = { z, x: this.mid(z) + (hash(this.seed, i, 42) - 0.5) * 10, y: this.base(z) + 17 + hash(this.seed, i, 43) * 12, rx: mix(i < 4 ? 18 : 15, 9.5, far), ry: mix(i < 4 ? 15 : 13, 9, far), top: this.base(z) + 48 };
        this.archCache.set(i, t);
      }
      if (t.z >= a && t.z <= b) out.push(t);
    }
    return out;
  }
  archTop(t: Arch, x: number) { return t.top + 5 * (this.noise(x / 9, t.z, 9) - 0.5) - 0.0035 * (x - t.x) ** 2; }

  // ------------------------------------------------------------------ meshing
  /** Slices the smooth surface at every sheet: flat caps, upright cut edges. Eight floats a vertex:
   *  position, how far into this sheet (0 = its cut edge, 1 = foot of the next), colour, material. */
  *mesh(chunk: number): Generator<void, Float32Array> {
    let buf = new Float32Array(1 << 18);
    let n = 0;
    const room = (k: number) => { if (n + k > buf.length) { const b = new Float32Array(buf.length * 2); b.set(buf); buf = b; } };
    const v = (x: number, y: number, z: number, f: number, c: number, m: number) => {
      buf[n++] = x; buf[n++] = y; buf[n++] = z; buf[n++] = f;
      buf[n++] = (c >> 16) / 255; buf[n++] = ((c >> 8) & 255) / 255; buf[n++] = (c & 255) / 255; buf[n++] = m;
    };
    const quad = (ax: number, az: number, bx: number, bz: number, y0a: number, y0b: number, y1: number, c: number, m = 1) => {
      room(48);
      v(ax, y0a, az, 0, c, m); v(bx, y0b, bz, 0, c, m); v(bx, y1, bz, 1, c, m);
      v(ax, y0a, az, 0, c, m); v(bx, y1, bz, 1, c, m); v(ax, y1, az, 1, c, m);
    };
    type P = [number, number, number, number]; // x, z, height, river distance
    const cut = (poly: P[], i: 2 | 3, at: number): [P[], P[], P[]] => {
      const lo: P[] = [], hi: P[] = [], edge: P[] = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        (a[i] < at ? lo : hi).push(a);
        if (a[i] < at !== b[i] < at) {
          // always walk the edge the same way, so neighbours agree on the point
          const [s, e] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
          const t = (at - s[i]) / (e[i] - s[i]);
          const p: P = [mix(s[0], e[0], t), mix(s[1], e[1], t), mix(s[2], e[2], t), mix(s[3], e[3], t)];
          p[i] = at;
          lo.push(p); hi.push(p); edge.push(p);
        }
      }
      return [lo, hi, edge];
    };
    const land = (poly: P[]) => {
      let lo = Infinity, hi = -Infinity;
      for (const p of poly) { lo = Math.min(lo, p[2]); hi = Math.max(hi, p[2]); }
      let rest = poly;
      for (let k = Math.floor(lo / H); k * H <= hi && rest.length > 2; k++) {
        const [cap, up, edge] = cut(rest, 2, (k + 1) * H);
        const c = sheet(k);
        room(cap.length * 24);
        for (let i = 1; i + 1 < cap.length; i++)
          for (const p of [cap[0], cap[i], cap[i + 1]]) v(p[0], k * H, p[1], p[2] / H - k, c, 0);
        if (edge.length === 2 && up.length > 2) quad(edge[0][0], edge[0][1], edge[1][0], edge[1][1], k * H, k * H, (k + 1) * H, sheet(k + 1));
        rest = up;
      }
    };
    const z0 = chunk * CHUNK;
    const rows = CHUNK / CELL;
    const cols = (HALF * 2) / CELL;
    let shift = Math.round(this.mid(z0 + CHUNK / 2) / CELL) * CELL;
    // chunks meet on shared grid lines whatever their offsets
    shift -= HALF;
    const row = (j: number) => {
      const z = z0 + j * CELL;
      const r = this.river(z), w = this.riverHalf(z);
      return Array.from({ length: cols + 1 }, (_, i): P => { const x = shift + i * CELL; return [x, z, this.height(x, z), Math.abs(x - r) - w]; });
    };
    let a = row(0);
    for (let j = 0; j < rows; j++) {
      const b = row(j + 1);
      for (let i = 0; i < cols; i++)
        for (const tri of [[a[i], b[i], b[i + 1]], [a[i], b[i + 1], a[i + 1]]]) {
          const wet = tri[0][3] < 0 || tri[1][3] < 0 || tri[2][3] < 0;
          if (!wet) { land(tri); continue; }
          const [water, dry, edge] = cut(tri, 3, 0);
          room(water.length * 24);
          for (let k = 1; k + 1 < water.length; k++)
            for (const p of [water[0], water[k], water[k + 1]]) v(p[0], this.base(p[1]) + 0.4, p[1], clamp(-p[3] / 4), 0x2f8f9d, 2);
          if (edge.length === 2) {
            const l = Math.floor(Math.min(edge[0][2], edge[1][2]) / H);
            quad(edge[0][0], edge[0][1], edge[1][0], edge[1][1], this.base(edge[0][1]), this.base(edge[1][1]), l * H, sheet(l));
          }
          if (dry.length > 2) land(dry);
        }
      a = b;
      if (j % 4 === 3) yield;
    }
    this.trees(chunk, (x, y, z, c, shape, size, turn) => {
      // two cards slotted together
      for (let k = 0; k < 2; k++) {
        const ca = Math.cos(turn + (k * Math.PI) / 2), sa = Math.sin(turn + (k * Math.PI) / 2);
        const tone = k ? c : ((((c >> 16) * 0.88) | 0) << 16) | ((((c >> 8) & 255) * 0.88) | 0) << 8 | (((c & 255) * 0.88) | 0);
        room(shape.length * 24);
        for (let i = 1; i + 1 < shape.length; i++)
          for (const p of [shape[0], shape[i], shape[i + 1]]) v(x + p[0] * size * ca, y + p[1] * size, z + p[0] * size * sa, 0.5, tone, 3);
      }
    });
    room(3 * 700 * 8);
    this.clouds(chunk, (x, y, z, c) => v(x, y, z, 0.5, c, 5));
    yield;
    for (const t of this.arches(z0, z0 + CHUNK - 0.001)) {
      // bright against whatever cliffs it stands in
      const s = STEPS[(stepAt(t.y) + 2) % STEPS.length].sheets;
      const c = [s[0], s[3], s[1]];
      for (let k = 0; k < 3; k++) {
        const z = t.z + (k - 1) * 1.6;
        const rx = t.rx + (2 - k) * 1.1, ry = t.ry + (2 - k) * 1.1;
        const span = this.width(t.z) + 34;
        const hole = (x: number) => { const q = 1 - ((x - t.x) / rx) ** 2; return q > 0 ? ry * Math.sqrt(q) * (1 + 0.16 * (this.noise(x / 4, k, 11) - 0.5)) : 0; };
        // columns bunch up at the sides of the hole, where its edge is steepest
        const xs: number[] = [];
        for (let i = 0; i <= 24; i++) xs.push(t.x - span + (i / 24) * (span - rx));
        for (let i = 1; i <= 48; i++) xs.push(t.x - rx * Math.cos((i / 48) * Math.PI));
        for (let i = 1; i <= 24; i++) xs.push(t.x + rx + (i / 24) * (span - rx));
        for (let i = 0; i + 1 < xs.length; i++) {
          const xa = xs[i], xb = xs[i + 1];
          const ta = this.archTop(t, xa) - k * 2.2, tb = this.archTop(t, xb) - k * 2.2;
          const ha = hole(xa), hb = hole(xb);
          const bot = this.base(t.z) - 3;
          const face = (y0a: number, y0b: number, y1a: number, y1b: number) => {
            room(48);
            v(xa, y0a, z, 0.5, c[k], 4); v(xb, y0b, z, 0.5, c[k], 4); v(xb, y1b, z, 0.5, c[k], 4);
            v(xa, y0a, z, 0.5, c[k], 4); v(xb, y1b, z, 0.5, c[k], 4); v(xa, y1a, z, 0.5, c[k], 4);
          };
          if (ha || hb) { face(bot, bot, t.y - ha, t.y - hb); face(t.y + ha, t.y + hb, ta, tb); }
          else face(bot, bot, ta, tb);
        }
      }
    }
    return buf.slice(0, n);
  }

  /** clouds on strings, hung from wherever the sky is */
  private clouds(chunk: number, put: (x: number, y: number, z: number, c: number) => void) {
    for (let i = 0; i < 3; i++) {
      const r = (k: number) => hash(this.seed ^ 0x77, chunk * 10 + i, k);
      const z = Math.round((chunk + (i + r(1)) / 3) * CHUNK);
      const cx = this.mid(z) + (r(2) - 0.5) * 170, cy = this.base(z) + 96 + r(3) * 26, w = 9 + r(4) * 11;
      const under = (x: number) => -0.1 * w * Math.sqrt(Math.max(0, 1 - (x / w) ** 2));
      for (let l = 0; l < 2; l++) {
        const zz = z + l * 1.3, tone = l ? 0xffffff : 0xf4eee0, k = l ? 0.72 : 1, ox = l ? w * 0.12 : 0, oy = l ? 1.6 : 0;
        const over = (x: number) => {
          let y = 0;
          for (let b = 0; b < 5; b++) {
            const bx = (b / 4 - 0.5) * 1.5 * w, br = w * (0.25 + 0.24 * hash(this.seed, chunk * 31 + i, b + 60) * (1 - Math.abs(b - 2) / 3.2) + (b === 2 ? 0.12 : 0));
            y = Math.max(y, Math.sqrt(Math.max(0, br * br - (x - bx) ** 2)));
          }
          return y;
        };
        const N = 44;
        for (let q = 0; q < N; q++) {
          const a = (q / N * 2 - 1) * w, b = ((q + 1) / N * 2 - 1) * w;
          for (const [x, y] of [[a, under(a)], [b, under(b)], [b, over(b)], [a, under(a)], [b, over(b)], [a, over(a)]]) put(cx + ox + x * k, cy + oy + y * k, zz, tone);
        }
      }
      for (const sx of [-0.45, 0.45]) for (const [x, y] of [[-0.05, 2], [0.05, 2], [0.05, 90], [-0.05, 2], [0.05, 90], [-0.05, 90]]) put(cx + sx * w + x, cy + y, z + 0.6, 0xf7f0de);
    }
  }

  private trees(chunk: number, put: (x: number, y: number, z: number, c: number, shape: number[][], size: number, turn: number) => void) {
    const juniper = [[0, 0], [0.5, 0.12], [0.72, 0.5], [0.45, 0.95], [0.12, 1.35], [-0.3, 1.2], [-0.62, 0.75], [-0.6, 0.25]];
    const cotton = [[0, 0], [0.12, 0.5], [0.75, 0.75], [0.95, 1.25], [0.6, 1.85], [0, 2.1], [-0.65, 1.8], [-0.9, 1.2], [-0.7, 0.75], [-0.12, 0.5]];
    const greens = [0x5f7d4f, 0x789055, 0x48684c, 0x8b9a5b];
    const golds = [0xe0a63a, 0xeabb4f, 0xc98a2f];
    for (let i = 0; i < 90; i++) {
      const r = (k: number) => hash(this.seed ^ 0x51f1, chunk * 100 + i, k);
      const z = (chunk + r(1)) * CHUNK;
      const bank = i < 26;
      const x = bank ? this.river(z) + (r(2) < 0.5 ? -1 : 1) * (this.riverHalf(z) + 1.5 + r(3) * 4) : this.mid(z) + (r(2) - 0.5) * 190;
      const g = this.ground(x, z);
      const flat = [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]].every(([a, b]) => this.ground(x + a, z + b) === g);
      if (!flat || this.inRiver(x, z) || g - this.base(z) > 70) continue;
      if (bank) put(x, g, z, golds[Math.floor(r(4) * 3)], cotton, 1.5 + r(5) * 1.1, r(6) * 3);
      else put(x, g, z, greens[Math.floor(r(4) * 4)], juniper, 1.5 + r(5) * 1.4, r(6) * 3);
    }
  }
}
