// The landscape: height function, hydraulic erosion, and where everything stands.
// Runs in a worker (world.worker.ts). The sampling helpers are shared with the main thread.
// Units are metres. x is east, z is south, y is up, and the lake surface is y = 0.

export const N = 1024; // heightmap texels per side
export const SIZE = 2800; // metres per side
export const WATER = 0;

// ---------------------------------------------------------------- shapes shared with the shaders
/** Lake shoreline radius at an angle. Mirrored in shaders.ts */
export const lakeR = (a: number) =>
  152 + 24 * Math.sin(2 * a + 0.6) + 13 * Math.sin(3 * a + 2) + 6 * Math.sin(5 * a);
/** Loop road radius at an angle. Mirrored in shaders.ts */
export const roadR = (a: number) => 272 + 22 * Math.sin(2 * a + 0.8) + 12 * Math.sin(3 * a + 1.5);

export interface Site {
  x: number;
  z: number;
  /** flattened radius, and the width of the blend back to natural ground */
  r: number;
  blend: number;
  y?: number;
  /** nothing grows within this radius */
  clear: number;
}

const polar = (deg: number, r: number): [number, number] => [
  Math.cos((deg * Math.PI) / 180) * r,
  Math.sin((deg * Math.PI) / 180) * r,
];
const site = (deg: number, r: number, flat: number, blend: number, clear: number, y?: number): Site => {
  const [x, z] = polar(deg, r);
  return { x, z, r: flat, blend, clear, y };
};

const cabinA = 8;
export const SITES = {
  start: site(98, lakeR((98 * Math.PI) / 180) + 16, 5, 14, 13),
  island: { x: -34, z: -28, r: 5, blend: 24, clear: 40, y: 3.2 } as Site,
  cabin: site(cabinA, lakeR((cabinA * Math.PI) / 180) + 26, 10, 16, 17, 3.4),
  drivein: site(158, 372, 46, 34, 60),
  goat: site(222, 335, 5, 14, 9),
};
export type SiteId = keyof typeof SITES;

// ---------------------------------------------------------------- noise
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PERM = new Uint8Array(512);
{
  const r = rng(1957);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}
const GX = Array.from({ length: 16 }, (_, i) => Math.cos((i / 16) * Math.PI * 2));
const GY = Array.from({ length: 16 }, (_, i) => Math.sin((i / 16) * Math.PI * 2));

/** Gradient noise, about -0.7..0.7 */
export function noise(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const X = xi & 255;
  const Y = yi & 255;
  const g = (ix: number, iy: number, dx: number, dy: number) => {
    const h = PERM[PERM[(X + ix) & 255] + ((Y + iy) & 255)] & 15;
    return GX[h] * dx + GY[h] * dy;
  };
  const a = g(0, 0, fx, fy);
  const b = g(1, 0, fx - 1, fy);
  const c = g(0, 1, fx, fy - 1);
  const d = g(1, 1, fx - 1, fy - 1);
  return a + u * (b - a) + v * (c - a) + u * v * (a - b - c + d);
}
export function fbm(x: number, y: number, oct: number) {
  let s = 0;
  let a = 1;
  for (let i = 0; i < oct; i++) {
    s += a * noise(x, y);
    const nx = 1.62 * x + 1.18 * y + 7.3;
    y = -1.18 * x + 1.62 * y + 3.1;
    x = nx;
    a *= 0.5;
  }
  return s;
}
function ridged(x: number, y: number, oct: number) {
  let s = 0;
  let a = 0.55;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(noise(x, y)) * 1.75;
    n = Math.max(n, 0);
    n *= n;
    s += a * n * w;
    w = Math.min(1, n * 1.7);
    const nx = 1.65 * x + 1.12 * y + 11.7;
    y = -1.12 * x + 1.65 * y + 5.9;
    x = nx;
    a *= 0.5;
  }
  return s;
}

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------------------------------------------------------------- sampling (cubic B-spline, same as the GPU)
export function sampleHeight(H: Float32Array, x: number, z: number) {
  const fx = Math.min(N - 3, Math.max(1, (x / SIZE + 0.5) * N - 0.5));
  const fz = Math.min(N - 3, Math.max(1, (z / SIZE + 0.5) * N - 0.5));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const w = (t: number) => {
    const t2 = t * t;
    const t3 = t2 * t;
    return [(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
  };
  const wx = w(u);
  const wz = w(v);
  let s = 0;
  for (let j = 0; j < 4; j++) {
    const row = (iz + j - 1) * N + ix - 1;
    s += wz[j] * (wx[0] * H[row] + wx[1] * H[row + 1] + wx[2] * H[row + 2] + wx[3] * H[row + 3]);
  }
  return s;
}

/** Distance to the loop road, roughly */
export function roadDist(x: number, z: number) {
  const a = Math.atan2(z, x);
  return Math.abs(Math.hypot(x, z) - roadR(a));
}

// ---------------------------------------------------------------- generation
function base(x: number, z: number) {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  const shore = lakeR(a);

  // Mountains crowd the north and east; the south-west stays open for the sunset
  const north = Math.cos(a - (-68 * Math.PI) / 180);
  const wall = 0.2 + 0.8 * smooth(-0.55, 0.75, north);
  const rise = smooth(300, 900, r) * wall;
  const wx = x + 90 * fbm(x / 420 + 3.3, z / 420, 3);
  const wz = z + 90 * fbm(x / 420, z / 420 + 8.1, 3);
  const mtn = ridged(wx / 610 + 2.45, wz / 610 + 0.7, 8);
  let h = 5 + rise * (70 + 470 * mtn * mtn + 120 * mtn);
  h += smooth(200, 420, r) * (16 * fbm(x / 170, z / 170 + 4, 4) + 5);
  h += 1.1 * fbm(x / 38, z / 38, 3) * smooth(shore + 6, shore + 60, r);
  h = Math.max(h, 2.2 + 1.3 * fbm(x / 90, z / 90, 2));

  // The lake bowl
  const d = r - shore;
  if (d < 46) {
    const bed = d < 0 ? -9 * (1 - Math.exp(d / 26)) - 0.15 : 0;
    h = d < 0 ? bed : mix(-0.15 + d * 0.085, h, smooth(4, 46, d));
  }
  return h;
}

/** Droplet erosion: rain runs downhill, picks up soil where it's fast, drops it where it's slow. */
function erode(H: Float32Array, flow: Float32Array, drops: number, progress: (p: number) => void) {
  const r = rng(77);
  const R = 3;
  const brush: [number, number, number][] = [];
  let total = 0;
  for (let y = -R; y <= R; y++)
    for (let x = -R; x <= R; x++) {
      const w = Math.max(0, R - Math.hypot(x, y));
      if (w > 0) {
        brush.push([x, y, w]);
        total += w;
      }
    }
  for (const b of brush) b[2] /= total;

  for (let k = 0; k < drops; k++) {
    if (k % 8000 === 0) progress(k / drops);
    let x = 8 + r() * (N - 17);
    let y = 8 + r() * (N - 17);
    let dx = 0;
    let dy = 0;
    let vel = 1;
    let water = 1;
    let sed = 0;
    for (let i = 0; i < 64; i++) {
      const ix = x | 0;
      const iy = y | 0;
      const u = x - ix;
      const v = y - iy;
      const o = iy * N + ix;
      const a = H[o];
      const b = H[o + 1];
      const c = H[o + N];
      const d = H[o + N + 1];
      const gx = (b - a) * (1 - v) + (d - c) * v;
      const gy = (c - a) * (1 - u) + (d - b) * u;
      const h0 = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
      if (h0 < 1) break; // reached the lake
      dx = dx * 0.08 - gx * 0.92;
      dy = dy * 0.08 - gy * 0.92;
      const l = Math.hypot(dx, dy);
      if (l < 1e-6) break;
      dx /= l;
      dy /= l;
      x += dx;
      y += dy;
      if (x < 5 || y < 5 || x > N - 6 || y > N - 6) break;
      const jx = x | 0;
      const jy = y | 0;
      const p = x - jx;
      const q = y - jy;
      const n = jy * N + jx;
      const h1 = H[n] * (1 - p) * (1 - q) + H[n + 1] * p * (1 - q) + H[n + N] * (1 - p) * q + H[n + N + 1] * p * q;
      const dh = h1 - h0;
      const cap = Math.max(-dh, 0.02) * vel * water * 2.6;
      flow[o] += water;
      if (sed > cap || dh > 0) {
        const drop = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.28;
        sed -= drop;
        H[o] += drop * (1 - u) * (1 - v);
        H[o + 1] += drop * u * (1 - v);
        H[o + N] += drop * (1 - u) * v;
        H[o + N + 1] += drop * u * v;
      } else {
        const take = Math.min((cap - sed) * 0.3, -dh);
        for (const [bx, by, w] of brush) H[o + by * N + bx] -= take * w;
        sed += take;
      }
      vel = Math.sqrt(Math.max(0, vel * vel - dh * 1.1));
      vel = Math.min(vel, 6);
      water *= 0.982;
    }
  }
}

export interface World {
  height: Float32Array;
  /** rgba8: normal x, normal z, ambient occlusion, water flow */
  surface: Uint8Array;
  /** x, y, z, scale, rotation, tint — six floats a piece */
  conifers: Float32Array;
  aspens: Float32Array;
  rocks: Float32Array;
  /** where the hillside letter goes: centre + direction it faces */
  letter: { x: number; y: number; z: number; nx: number; nz: number };
  siteY: Record<SiteId, number>;
}

export function generate(progress: (label: string, p: number) => void): World {
  const H = new Float32Array(N * N);
  const flow = new Float32Array(N * N);
  const cell = SIZE / N;
  const at = (i: number) => ((i + 0.5) / N - 0.5) * SIZE;

  for (let j = 0; j < N; j++) {
    if (j % 64 === 0) progress('Raising mountains', j / N);
    for (let i = 0; i < N; i++) H[j * N + i] = base(at(i), at(j));
  }
  erode(H, flow, 150000, (p) => progress('Raining for ten thousand years', p));

  // Grade a road around the lake: average the ground along it, then cut and fill
  progress('Grading the road', 0);
  const RS = 720;
  let road = new Float32Array(RS);
  for (let i = 0; i < RS; i++) {
    const a = (i / RS) * Math.PI * 2;
    road[i] = Math.max(3.2, sampleHeight(H, Math.cos(a) * roadR(a), Math.sin(a) * roadR(a)));
  }
  for (let k = 0; k < 40; k++) {
    const n = new Float32Array(RS);
    for (let i = 0; i < RS; i++) n[i] = (road[(i + RS - 4) % RS] + road[i] * 2 + road[(i + 4) % RS]) / 4;
    road = n;
  }

  const siteY = {} as Record<SiteId, number>;
  for (const id of Object.keys(SITES) as SiteId[]) {
    const s = SITES[id];
    siteY[id] = s.y ?? Math.max(1.6, sampleHeight(H, s.x, s.z));
  }

  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = at(i);
      const z = at(j);
      const o = j * N + i;
      const rr = Math.hypot(x, z);
      if (rr > 520) continue;
      const a = Math.atan2(z, x);
      const rd = Math.abs(rr - roadR(a));
      if (rd < 26) {
        const f = ((a / (Math.PI * 2) + 1) % 1) * RS;
        const f0 = Math.floor(f);
        const y = mix(road[f0 % RS], road[(f0 + 1) % RS], f - f0);
        H[o] = mix(y, H[o], smooth(5, 26, rd));
      }
      for (const id of Object.keys(SITES) as SiteId[]) {
        const s = SITES[id];
        const d = Math.hypot(x - s.x, z - s.z);
        if (d < s.r + s.blend) {
          const k = 1 - smooth(s.r, s.r + s.blend, d);
          H[o] = id === 'island' ? mix(H[o], siteY[id], Math.pow(k, 0.7)) : mix(H[o], siteY[id], k);
        }
      }
    }

  progress('Finding a hillside for the letter', 0);
  let best = { score: -1e9, x: 0, z: 0 };
  for (let deg = -100; deg <= -38; deg += 1.5)
    for (let r = 470; r <= 760; r += 12) {
      const [x, z] = polar(deg, r);
      const y = sampleHeight(H, x, z);
      if (y < 75 || y > 190) continue;
      // Fit: steep, facing the lake, and even
      let slope = 0;
      let rough = 0;
      let prev = 0;
      const ux = x / r;
      const uz = z / r;
      for (let k = -4; k <= 4; k++) {
        const s = k * 9;
        const h = sampleHeight(H, x + ux * s, z + uz * s);
        const side = sampleHeight(H, x - uz * s, z + ux * s);
        rough += Math.abs(side - y);
        if (k > -4) {
          slope += Math.min(0.9, (h - prev) / 9);
          rough += Math.max(0, prev - h) * 4;
        }
        prev = h;
      }
      const score = slope * 14 - rough * 0.55 - Math.abs(deg + 72) * 0.25 - r * 0.008;
      if (score > best.score) best = { score, x, z };
    }
  const lr = Math.hypot(best.x, best.z);
  const letter = { x: best.x, y: sampleHeight(H, best.x, best.z), z: best.z, nx: -best.x / lr, nz: -best.z / lr };

  progress('Reading the slopes', 0);
  const surface = new Uint8Array(N * N * 4);
  const S = new Float32Array(N * N); // B-spline smoothed copy, what the GPU actually draws
  for (let j = 1; j < N - 1; j++)
    for (let i = 1; i < N - 1; i++) {
      const o = j * N + i;
      S[o] =
        (16 * H[o] + 4 * (H[o - 1] + H[o + 1] + H[o - N] + H[o + N]) + H[o - N - 1] + H[o - N + 1] + H[o + N - 1] + H[o + N + 1]) / 36;
    }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const o = j * N + i;
      const x0 = Math.min(N - 2, Math.max(1, i));
      const y0 = Math.min(N - 2, Math.max(1, j));
      const q = y0 * N + x0;
      const nx = S[q - 1] - S[q + 1];
      const nz = S[q - N] - S[q + N];
      const ny = 2 * cell;
      const l = Math.hypot(nx, ny, nz);
      // How far below its neighbourhood a point sits: cheap occlusion
      let occ = 0;
      for (const R of [4, 10, 24]) {
        const xa = Math.max(1, i - R);
        const xb = Math.min(N - 2, i + R);
        const ya = Math.max(1, j - R);
        const yb = Math.min(N - 2, j + R);
        const m = (S[j * N + xa] + S[j * N + xb] + S[ya * N + i] + S[yb * N + i]) / 4;
        occ += Math.max(-0.4, Math.min(1, (m - S[q]) / (R * cell * 0.5)));
      }
      surface[o * 4] = (nx / l) * 127 + 128;
      surface[o * 4 + 1] = (nz / l) * 127 + 128;
      surface[o * 4 + 2] = Math.max(0, Math.min(255, 235 - occ * 95));
      surface[o * 4 + 3] = Math.min(255, Math.log1p(flow[o]) * 52);
    }

  // ------------------------------------------------------------ planting
  progress('Planting trees', 0);
  const r = rng(4242);
  const conifers: number[] = [];
  const aspens: number[] = [];
  const rocks: number[] = [];
  const start = SITES.start;
  const blocked = (x: number, z: number, pad = 0) => {
    for (const id of Object.keys(SITES) as SiteId[])
      if (Math.hypot(x - SITES[id].x, z - SITES[id].z) < SITES[id].clear + pad) return true;
    return false;
  };
  const slopeAt = (x: number, z: number) => {
    const i = Math.min(N - 1, Math.max(0, Math.floor((x / SIZE + 0.5) * N)));
    const j = Math.min(N - 1, Math.max(0, Math.floor((z / SIZE + 0.5) * N)));
    const a = surface[(j * N + i) * 4] / 127 - 1;
    const b = surface[(j * N + i) * 4 + 1] / 127 - 1;
    return Math.sqrt(Math.max(0, 1 - a * a - b * b));
  };
  const drive = SITES.drivein;
  for (let k = 0; k < 150000 && conifers.length < 15500 * 6; k++) {
    // Denser near the lake, thinning out into the mountains
    const rad = 150 + Math.pow(r(), 0.72) * 1000;
    const a = r() * Math.PI * 2;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const shore = lakeR(a);
    if (rad < shore + 7 || Math.abs(rad - roadR(a)) < 7.5 || blocked(x, z)) continue;
    const y = sampleHeight(H, x, z);
    const line = 215 + 45 * fbm(x / 120, z / 120, 2);
    if (y < 1.1 || y > line) continue;
    const up = slopeAt(x, z);
    if (up < 0.72) continue;
    // Keep the drive-in visible from the lake
    const toScreen = Math.atan2(drive.z, drive.x);
    if (Math.abs(a - toScreen) < 0.13 && rad < 380) continue;
    // ...and leave the letter bare
    if (Math.hypot(x - letter.x, z - letter.z) < 46) continue;
    const wood = fbm(x / 150 + 9, z / 150, 3) + 0.22;
    if (r() > smooth(-0.12, 0.35, wood) + 0.03) continue;
    const grove = fbm(x / 105 - 4, z / 105 + 12, 2) - y / 330;
    const near = Math.hypot(x - start.x, z - start.z) < 60;
    if (grove > (near ? -0.05 : 0.1) && r() < 0.86 && aspens.length < 3600 * 6) {
      aspens.push(x, y - 0.15, z, 8.5 + r() * 6.5, r() * 6.283, r());
    } else {
      const t = 1 - smooth(120, line, y) * 0.55;
      conifers.push(x, y - 0.3, z, (9 + r() * r() * 17) * t, r() * 6.283, r());
    }
  }
  // Hand-placed aspens framing the first view
  for (const [dx, dz, s] of [
    [-15, -4, 13], [-18, 1, 11], [-20, -7, 14.5], [-14, 6, 10], [17, 2, 12.5], [21, -4, 14], [24, 4, 11], [19, 9, 13],
  ]) {
    const x = start.x + dx;
    const z = start.z + dz;
    aspens.push(x, sampleHeight(H, x, z) - 0.15, z, s, r() * 6.283, r());
  }
  for (let k = 0; k < 1500; k++) {
    const a = r() * Math.PI * 2;
    const nearShore = r() < 0.6;
    const rad = nearShore ? lakeR(a) - 5 + r() * 14 : 200 + r() * 420;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (Math.abs(rad - roadR(a)) < 6 || blocked(x, z, -4)) continue;
    const s = 0.18 + Math.pow(r(), 5) * (nearShore ? 1.9 : 3.4);
    rocks.push(x, sampleHeight(H, x, z) - s * 0.2, z, s, r() * 6.283, r());
  }

  return {
    height: H,
    surface,
    conifers: new Float32Array(conifers),
    aspens: new Float32Array(aspens),
    rocks: new Float32Array(rocks),
    letter,
    siteY,
  };
}
