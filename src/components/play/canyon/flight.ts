// Flying a folded sheet of paper. No drawing in here.
import { Canyon, H, stepAt, type Arch, type Vent } from './canyon';

/** What the folds came out as. Angles in radians. */
export type Folds = {
  /** first corner folds, left and right, from the centre line. π/4 is edge to centre */
  a: [number, number];
  /** second folds: half the angle of the nose */
  b: [number, number];
  /** depth of the body, in sheet half-widths */
  body: number;
};
export const CLASSIC: Folds = { a: [Math.PI / 4, Math.PI / 4], b: [Math.PI / 8, Math.PI / 8], body: 0.24 };

export type Trim = { cruise: number; glide: number; turn: number; pull: number; name: string };
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

export function trim(f: Folds): Trim {
  const nose = (f.b[0] + f.b[1]) / 2;
  const wide = clamp((nose - Math.PI / 8) / (0.72 - Math.PI / 8)); // 0 a needle, 1 a barn door
  const fat = clamp((f.body - 0.14) / 0.3);
  // left minus right: the bigger wing lifts, so it turns away from it
  const pull = clamp((f.b[1] - f.b[0]) * 1.5 + (f.a[1] - f.a[0]) * 0.6, -0.3, 0.3);
  const cruise = 16.5 - wide * 5 + fat * 2.2;
  return {
    cruise,
    glide: 7.6 - fat * 1.2 - Math.abs(pull) * 5 + (wide < 0.15 ? 0.3 : 0),
    turn: 0.85 + wide * 0.3 + fat * 0.12,
    pull,
    name: Math.abs(pull) > 0.07 ? 'Wonky' : wide < 0.2 ? (fat > 0.55 ? 'Heavy dart' : 'Dart') : wide > 0.6 ? 'Floater' : 'Glider',
  };
}

/** x > 0 turns toward +x, which is the left of the screen when you look downstream */
export type Input = { x: number; y: number };
export type Ev =
  | { e: 'arch'; n: number }
  | { e: 'lift' }
  | { e: 'wall' }
  | { e: 'scrape' }
  | { e: 'step'; i: number }
  | { e: 'hit'; hard: number }
  | { e: 'splash' }
  | { e: 'rest' };

export class Flight {
  c: Canyon;
  x = 0; y = 60; z = 0;
  v = 14;
  yaw = 0; pitch = 0; bank = 0;
  /** tumble after a hit */
  spin = 0;
  vx = 0; vy = 0; vz = 0;
  t = 0;
  mode: 'fly' | 'fall' | 'float' | 'rest' = 'fly';
  events: Ev[] = [];
  lift = 0;
  /** which side the wall you're riding is on */
  wall = 0;
  scrapes = 0;
  arches = 0;
  top = 0;
  high = 0;
  step = 0;
  private liftT = 0; private wallT = 0; private scrapeT = 0; private still = 0;
  private seen = new Set<Arch>();
  constructor(seed: number, readonly trim: Trim, power = 0.8) {
    this.c = new Canyon(seed);
    this.x = this.c.mid(0);
    this.y = this.c.base(0) + 56;
    this.v = 10 + power * 13;
    this.pitch = 0.1;
    this.step = stepAt(this.y);
  }
  get dist() { return Math.max(0, this.z); }
  /** height above the river */
  get up() { return this.y - this.c.base(this.z); }
  vents(): Vent[] { return this.c.vents(this.z - 60, this.z + 460); }

  tick(dt: number, i: Input) {
    this.t += dt;
    if (this.mode === 'fly') this.fly(dt, i);
    else if (this.mode === 'fall') this.fall(dt);
    else if (this.mode === 'float') {
      const w = 5 * Math.max(0, 1 - this.still / 4.5);
      this.still += dt;
      this.z += w * dt;
      this.x += (this.c.river(this.z) - this.x) * Math.min(1, dt * 1.5);
      this.y = this.c.base(this.z) + 0.75 + Math.sin(this.t * 3) * 0.07;
      this.pitch *= 1 - dt * 3; this.bank = Math.sin(this.t * 2) * 0.09;
      this.yaw += (Math.atan2(this.c.river(this.z + 4) - this.x, 4) - this.yaw) * dt * 2;
      if (this.still > 4.5) this.rest();
    }
  }
  private rest() { this.mode = 'rest'; this.events.push({ e: 'rest' }); }

  private fly(dt: number, i: Input) {
    const { trim: tr, c } = this;
    // ---- turning
    const want = clamp(i.x + tr.pull, -1, 1) * 1.02;
    this.bank += (want - this.bank) * Math.min(1, dt * 4.2);
    const pace = Math.max(8, this.v);
    this.yaw += ((9.8 * Math.tan(this.bank)) / pace) * tr.turn * dt * 1.15;
    const down = Math.atan2(c.mid(this.z + 20) - c.mid(this.z), 20);
    const off = this.yaw - down;
    if (Math.abs(off) > 1.25) this.yaw -= (off - Math.sign(off) * 1.25) * Math.min(1, dt * 6);

    // ---- pitch: left alone it finds its own glide, and it won't hold its nose up without speed
    const level = -1 / tr.glide;
    const stall = tr.cruise * 0.52;
    let aim = i.y > 0 ? level + i.y * 0.62 : level + i.y * 0.78;
    aim += clamp((this.v - tr.cruise) * 0.03, -0.12, 0.2) * (1 - Math.abs(i.y));
    const slow = clamp((stall + 2.5 - this.v) / 3.5);
    aim = aim * (1 - slow) - 0.55 * slow;
    this.pitch += (aim - this.pitch) * Math.min(1, dt * (3.4 + slow * 1.5));

    // ---- speed: a balance that settles at cruise speed on the natural glide
    const q = this.v / tr.cruise;
    const load = 1 / Math.cos(this.bank);
    const drag = (9.8 / tr.glide) * (0.5 * q * q + (0.5 * load * load) / Math.max(0.3, q * q));
    this.v = Math.max(4, this.v + (-9.8 * Math.sin(this.pitch) - drag) * dt);

    // ---- rising air
    let lift = 0;
    for (const v of c.vents(this.z - 30, this.z + 30)) {
      const d = Math.hypot(this.x - v.x, this.z - v.z);
      lift = Math.max(lift, 9.5 * clamp(1.25 - d / v.r));
    }
    const fromVent = lift > 1;
    let side = 0;
    for (const s of [-1, 1]) for (const d of [2.5, 4.5, 6.5, 8.5]) {
      const nx = Math.cos(this.yaw) * s, nz = -Math.sin(this.yaw) * s;
      if (c.ground(this.x + nx * d, this.z + nz * d) > this.y + 1) {
        const l = 5.6 * (1 - d / 10.5);
        if (l > lift) { lift = l; side = s; }
        break;
      }
    }
    this.wall = fromVent ? 0 : side;
    // the air stops rising at the rim
    lift *= clamp((74 - this.up) / 14);
    this.lift += (lift - this.lift) * Math.min(1, dt * 5);
    this.liftT -= dt; this.wallT -= dt; this.scrapeT -= dt;
    if (fromVent && this.liftT < 0) { this.events.push({ e: 'lift' }); this.liftT = 6; }
    if (side && !fromVent && this.wallT < 0) this.events.push({ e: 'wall' });
    if (side) this.wallT = 1.6;

    const cp = Math.cos(this.pitch);
    this.vx = Math.sin(this.yaw) * cp * this.v;
    this.vz = Math.cos(this.yaw) * cp * this.v;
    this.vy = Math.sin(this.pitch) * this.v + this.lift;
    const pz = this.z;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.top = Math.max(this.top, this.v);
    this.high = Math.max(this.high, this.up);
    if (this.up > 82) this.y = c.base(this.z) + 82;

    const st = stepAt(this.y - 14);
    if (st === (this.step + 1) % 5) { this.step = st; this.events.push({ e: 'step', i: st }); }

    // ---- arches
    for (const a of c.arches(this.z - 4, this.z + 4)) {
      if (this.seen.has(a) || !(pz < a.z && this.z >= a.z)) continue;
      this.seen.add(a);
      const dx = (this.x - a.x) / a.rx, dy = (this.y - a.y) / a.ry;
      if (dx * dx + dy * dy < 1) {
        this.arches++;
        this.v = Math.min(34, this.v + 6);
        this.events.push({ e: 'arch', n: this.arches });
      } else if (this.y < c.archTop(a, this.x)) { this.z = a.z - 1.6; return this.hit(1); }
    }

    // ---- the ground, and the wingtips
    const g = c.ground(this.x, this.z);
    if (this.y < g + 0.35) {
      const wet = c.inRiver(this.x, this.z);
      const flat = this.y > g - 1.2;
      if (wet && flat) { this.mode = 'float'; this.events.push({ e: 'splash' }); return; }
      return this.hit(flat ? clamp((-this.vy - 2) / 10, 0.1, 0.6) : 1, !flat);
    }
    for (const s of [-1, 1]) {
      const r = 0.95 * s;
      const wx = this.x + Math.cos(this.yaw) * r, wz = this.z - Math.sin(this.yaw) * r;
      if (this.y - Math.sin(this.bank) * r < c.ground(wx, wz)) {
        this.yaw -= s * dt * 4; this.x -= Math.cos(this.yaw) * s * dt * 7;
        this.v = Math.max(6, this.v - 9 * dt);
        if (this.scrapeT < 0) { this.scrapes++; this.events.push({ e: 'scrape' }); this.scrapeT = 0.35; }
      }
    }
  }
  private hit(hard: number, wall = true) {
    this.mode = 'fall';
    this.events.push({ e: 'hit', hard });
    if (wall) { this.vx *= -0.22; this.vz *= -0.22; this.vy = 1.5; this.spin = 5; }
    else { this.y = this.c.ground(this.x, this.z) + 0.4; this.vx *= 0.6; this.vz *= 0.6; this.vy = 0; this.spin = 0.4; }
  }
  /** flutters down, or skids to a stop */
  private fall(dt: number) {
    this.vy = Math.max(-5.5, this.vy - 9 * dt);
    let nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    if (this.c.ground(nx, nz) > this.y + 0.6) { this.vx *= -0.3; this.vz *= -0.3; nx = this.x; nz = this.z; }
    this.x = nx + Math.sin(this.t * 5) * this.spin * 0.25 * dt; this.z = nz;
    this.y += this.vy * dt;
    const g = this.c.ground(this.x, this.z) + 0.4;
    this.yaw += this.spin * 0.5 * dt;
    if (this.y <= g) {
      this.y = g; this.vy = 0;
      const k = Math.exp(-dt * 2.6);
      this.vx *= k; this.vz *= k; this.spin *= Math.exp(-dt * 6);
      this.pitch *= 1 - Math.min(1, dt * 7); this.bank += (0.28 - this.bank) * Math.min(1, dt * 5);
      this.still += dt;
      if (this.c.inRiver(this.x, this.z)) { this.mode = 'float'; this.still = 0; this.events.push({ e: 'splash' }); }
      else if (this.still > 1.1) this.rest();
    } else {
      this.bank = Math.sin(this.t * 6) * 0.8; this.pitch = Math.sin(this.t * 4.3) * 0.6 - 0.2;
    }
  }
}
export { H };
