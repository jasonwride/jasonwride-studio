// The rules. No graphics in here, so it can be run thousands of times headless to tune it.
import { Course, SEG, hash, type Thing } from './course';

export interface Input {
  steer: number; // -1 left, 1 right
  flip: number; // -1 front, 1 back (in the air). On snow 1 means tuck.
  jump: boolean;
}
export type Ev =
  | { e: 'trick'; name: string; pts: number; mult: number; big: number }
  | { e: 'note'; name: string; pts: number }
  | { e: 'snack'; run: number }
  | { e: 'gold'; t: Thing }
  | { e: 'jump'; power: number }
  | { e: 'air' }
  | { e: 'land'; hard: number }
  | { e: 'sketchy' }
  | { e: 'crash'; what: string }
  | { e: 'smash'; t: Thing }
  | { e: 'topple'; t: Thing }
  | { e: 'scream' }
  | { e: 'mount' }
  | { e: 'kick' }
  | { e: 'yeti' }
  | { e: 'toss' }
  | { e: 'spook' }
  | { e: 'dead' };

const G = 16; // falling: heavier than life so jumps feel snappy
const TAU = Math.PI * 2;
const SPIN = 6.6;
const FLIP = 6.0;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const wrap = (a: number, m: number) => a - Math.round(a / m) * m;

/** How fast the snow behind you moves, by how far you've gone */
export const slideSpeed = (d: number) => 15.5 + 13.5 * (1 - Math.exp(-d / 1900)) + d * 0.0008;

const SPINS = ['', '180', '360', '540', '720', '900', '1080', '1260', '1440'];
const COUNT = ['', '', 'Double ', 'Triple ', 'Quad '];
export function trickName(half: number, flips: number, stand: boolean, kicks = 0) {
  const n = Math.abs(flips);
  const parts: string[] = [];
  if (stand) parts.push('Stand-up');
  // enough of both at once has its own name
  if (n && half > 1) return [...parts, `${COUNT[Math.min(4, n)]}Cork ${SPINS[Math.min(8, half)]}`, ...(kicks ? ['Kickflip'] : [])].join(' ');
  if (half) parts.push(SPINS[Math.min(8, half)]);
  if (kicks) parts.push(COUNT[Math.min(4, kicks)] + 'Kickflip');
  if (n) parts.push((COUNT[Math.min(4, n)] ?? 'Quad ') + (flips > 0 ? 'Backflip' : 'Frontflip'));
  return parts.join(' ');
}

export interface Yeti {
  x: number;
  s: number;
  mode: 'wait' | 'run' | 'throw' | 'scared' | 'missed';
  t: number;
  side: number;
}
const KICK_T = 0.5;
export const GOLD = 2500;

export class Sim {
  c: Course;
  x: number;
  s = 6;
  y: number;
  vx = 0;
  vs = 5;
  vy = 0;
  yaw = 0;
  spin = 0; // extra turn on top of yaw; rests on a multiple of half a turn
  flip = 0;
  private wSpin = 0;
  private wFlip = 0;
  private spun0 = 0;
  air = false;
  airT = 0;
  charge = 0;
  private held = false;
  private lateHop = 0;
  stand = 0;
  private stood = 0;
  crashT = 0;
  safeT = 0;
  boost = 0;
  slide = -64; // front of the avalanche
  time = 0;
  bonus = 0;
  mult = 1;
  private multT = 0;
  snacks = 0;
  gold = 0;
  private run = 0;
  private runT = 0;
  screamT = 0;
  screamWait = 0;
  dead = false;
  rail: Thing | null = null;
  private railT = 0;
  private slideT = 0;
  private fromRail = false;
  /** seconds left in a kickflip */
  kickT = 0;
  private kicks = 0;
  yeti: Yeti | null = null;
  private yetiAt = 620;
  private yetiN = 0;
  private tossT = 0;
  private tossed = false;
  best = { name: '', pts: 0 };
  topSpeed = 0;
  crashes = 0;
  events: Ev[] = [];
  constructor(public seed: number) {
    this.c = new Course(seed);
    this.x = this.c.line(this.s);
    this.y = this.c.ground(this.x, this.s);
  }
  get speed() { return Math.hypot(this.vx, this.vs); }
  get gap() { return this.s - this.slide; }
  get score() { return Math.floor(this.s - 6) + this.bonus; }

  private pay(pts: number) {
    const p = Math.round(pts * this.mult);
    this.bonus += p;
    return p;
  }
  private bump(n = 1) {
    this.mult = Math.min(10, this.mult + n);
    this.multT = 5;
  }
  private crash(what: string) {
    if (this.safeT > 0 || this.crashT > 0) return;
    this.crashT = 0.95;
    this.safeT = 2.3;
    this.vx *= 0.3;
    this.vs *= 0.3;
    this.mult = 1;
    this.boost = 0;
    this.tossT = 0;
    this.rail = null;
    this.stand = this.stood = 0;
    this.crashes++;
    this.events.push({ e: 'crash', what });
  }
  scream() {
    if (this.dead || this.screamWait > 0) return;
    this.screamT = 0.7;
    this.screamWait = 1.1;
    this.events.push({ e: 'scream' });
    const y = this.yeti;
    if (y && (y.mode === 'run' || y.mode === 'wait') && y.s - this.s < 38 && y.s > this.s - 2) {
      y.mode = 'scared';
      y.t = 0;
      y.side = Math.sign(this.x - y.x) || 1;
      this.events.push({ e: 'spook' }, { e: 'note', name: 'Scared the yeti', pts: this.pay(250) });
      this.bump();
    }
    for (let i = Math.floor(this.s / SEG); i <= Math.floor((this.s + 38) / SEG); i++)
      for (const t of this.c.seg(i))
        if (t.k === 'skier' && !t.gone && t.s > this.s - 4 && t.s < this.s + 38 && Math.abs(t.x - this.x) < 15) {
          t.gone = true;
          t.t = 0;
          this.events.push({ e: 'topple', t }, { e: 'note', name: 'Scared a skier', pts: this.pay(150) });
          this.bump();
        }
  }

  kickflip() {
    if (this.dead || !this.air || this.kickT > 0 || this.crashT > 0 || this.stand > 0.2) return;
    this.kickT = KICK_T;
    this.events.push({ e: 'kick' });
  }

  step(dt: number, inp: Input) {
    if (this.dead) return;
    this.time += dt;
    const c = this.c;
    this.crashT = Math.max(0, this.crashT - dt);
    this.safeT = Math.max(0, this.safeT - dt);
    this.boost = Math.max(0, this.boost - dt);
    this.screamT = Math.max(0, this.screamT - dt);
    this.screamWait = Math.max(0, this.screamWait - dt);
    this.lateHop = Math.max(0, this.lateHop - dt);
    if (this.mult > 1 && (this.multT -= dt) <= 0) {
      this.mult--;
      this.multT = 1.5;
    }
    if ((this.runT -= dt) <= 0) this.run = 0;
    const down = this.crashT > 0;
    const steer = down ? 0 : inp.steer;

    if ((this.kickT -= dt) <= 0 && this.kickT > -dt) this.kicks++;
    this.kickT = Math.max(this.kickT, -1);
    const s0 = this.s;
    if (this.rail) this.grind(dt, inp);
    else this.move(dt, inp, down, steer);
    this.topSpeed = Math.max(this.topSpeed, this.speed);
    this.touch(s0, dt);
    this.meetYeti(dt);

    this.slide += slideSpeed(this.s) * dt;
    this.slide = Math.max(this.slide, this.s - 105);
    if (this.gap < 0.5) {
      this.dead = true;
      this.events.push({ e: 'dead' });
    }
  }
  private move(dt: number, inp: Input, down: boolean, steer: number) {
    const c = this.c;
    if (!this.air) {
      const e = 0.35;
      const gx = (c.ground(this.x + e, this.s) - c.ground(this.x - e, this.s)) / (2 * e);
      const gs = (c.terrain(this.x, this.s + e) - c.terrain(this.x, this.s - e)) / (2 * e);
      const k = 9.8 / (1 + gx * gx + gs * gs);
      this.vx -= gx * k * dt;
      this.vs -= gs * k * dt;
      let v = this.speed;
      const tuck = inp.flip > 0 && !down;
      this.yaw += steer * (tuck ? 1.7 : 2.7) * dt;
      if (!steer) this.yaw *= Math.exp(-1.3 * dt);
      this.yaw = clamp(this.yaw, -1.25, 1.25);
      // the tray slides, then bites
      let a = Math.atan2(this.vx, this.vs);
      const slip = wrap(this.yaw - a, TAU);
      a += slip * (1 - Math.exp(-4.2 * dt));
      v -= Math.abs(Math.sin(slip)) * v * 0.24 * dt;
      v -= ((tuck ? 0.0016 : 0.0022) * v * v + 0.2) * dt;
      if (this.boost > 0) v += 11 * dt;
      if (v < 9 && !down) v += 7 * dt;
      if (inp.flip < 0) v -= Math.min(v, 6 * dt);
      this.vx = Math.sin(a) * v;
      this.vs = Math.cos(a) * v;
      // settle any leftover rotation
      this.spin += (Math.round(this.spin / Math.PI) * Math.PI - this.spin) * (1 - Math.exp(-12 * dt));
      this.flip += (Math.round(this.flip / TAU) * TAU - this.flip) * (1 - Math.exp(-12 * dt));

      if (inp.jump && !down) this.charge = Math.min(1, this.charge + dt / 0.45);
      if ((!inp.jump && this.held && this.charge > 0 && !down)) {
        this.vy += 6 + 4.2 * this.charge;
        this.events.push({ e: 'jump', power: this.charge });
        this.charge = 0;
        this.takeoff();
      }
      if (down) this.charge = 0;
    } else {
      this.airT += dt;
      this.charge = 0;
      // letting go of the jump just after leaving a lip still counts
      if (!inp.jump && this.held && this.lateHop > 0) {
        this.vy += 6;
        this.lateHop = 0;
        this.events.push({ e: 'jump', power: 0.4 });
      }
      const ease = 1 - Math.exp(-9 * dt);
      const home = (a: number, m: number, w: number, reach = 0.36) => {
        // with no input, drift to the nearest safe landing if it's close
        const d = -wrap(a, m);
        return Math.abs(d) <= m * reach ? clamp(d * 7, -w, w) : 0;
      };
      this.wSpin += ((down ? 0 : inp.steer ? inp.steer * SPIN : home(this.spin, Math.PI, 4.5, this.fromRail ? 0.5 : 0.36)) - this.wSpin) * ease;
      this.wFlip += ((down ? 0 : inp.flip ? inp.flip * FLIP : home(this.flip, TAU, 3.5)) - this.wFlip) * ease;
      if (this.tossT > 0) {
        this.tossT -= dt;
        this.wFlip = TAU / 0.75;
      }
      this.spin += this.wSpin * dt;
      this.flip += this.wFlip * dt;
      // hold jump in the air to stand up on the tray
      const up = inp.jump && !down && this.airT > 0.25 && this.lateHop <= 0;
      this.stand = clamp(this.stand + (up ? 5 : -6) * dt, 0, 1);
      if (up) this.stood += dt;
    }
    if (inp.jump && !this.held && this.air) this.lateHop = 0;
    this.held = inp.jump;

    this.x += this.vx * dt;
    this.s += this.vs * dt;
    this.vy -= G * dt;
    this.y += this.vy * dt;
    const g = c.ground(this.x, this.s);
    // climb rate of the snow itself, looking back so a kicker's lip doesn't count as a wall
    const slopeV = () => (g - c.ground(this.x - this.vx * dt, this.s - this.vs * dt)) / dt;
    if (this.y <= g) {
      const into = slopeV() - this.vy;
      this.y = g;
      this.vy = clamp(slopeV(), -40, 26);
      if (this.air) this.land(into);
    } else if (!this.air) {
      // skimming a bump still counts as riding; real daylight under the tray doesn't
      if (this.y - g > 0.4) {
        this.takeoff();
        this.lateHop = inp.jump ? 0.22 : 0;
        this.events.push({ e: 'air' });
      }
    }
    if (!down) this.mount();
  }
  /** Catch a rail: drop onto it from the air, or ride on at the low end */
  private mount() {
    const i = Math.floor(this.s / SEG);
    for (const t of this.c.seg(i)) {
      if (t.k !== 'rail' || this.s < t.s || this.s > t.s + t.len - 1.5) continue;
      const p = this.c.rail(t, this.s);
      if (Math.abs(p.x - this.x) > 1.15) continue;
      if (this.air ? this.y > p.y + 0.12 || this.y < p.y - 0.7 || this.airT < 0.12 : this.s > t.s + 2.4) continue;
      if (this.air) this.land(4);
      if (this.crashT > 0) return;
      this.air = false;
      this.rail = t;
      this.railT = this.slideT = 0;
      this.charge = 0;
      this.events.push({ e: 'mount' });
      return;
    }
  }
  private grind(dt: number, inp: Input) {
    const t = this.rail!;
    const c = this.c;
    this.railT += dt;
    let v = Math.max(15, this.speed);
    const y0 = this.y;
    v += (4 - 0.0022 * v * v + (this.boost > 0 ? 9 : 0)) * dt;
    const dir = Math.atan(t.dx);
    this.vx = Math.sin(dir) * v;
    this.vs = Math.cos(dir) * v;
    this.yaw += (dir - this.yaw) * (1 - Math.exp(-10 * dt));
    // turn the tray across the bar for more points
    const rest = Math.round(this.spin / Math.PI) * Math.PI;
    const base = Math.abs(this.spin - this.spun0) < 1.7 ? this.spun0 : rest;
    if (!inp.steer) this.spun0 = rest;
    const want = base + inp.steer * 1.5;
    this.spin += (want - this.spin) * (1 - Math.exp(-11 * dt));
    if (Math.abs(inp.steer) > 0.5) this.slideT += dt;
    this.flip = 0;
    this.s += this.vs * dt;
    const over = this.s > t.s + t.len;
    const p = c.rail(t, Math.min(this.s, t.s + t.len));
    this.x = p.x + (over ? t.dx * (this.s - t.s - t.len) : 0);
    this.y = p.y;
    this.vy = clamp((this.y - y0) / dt, -30, 12);
    if (inp.jump) this.charge = Math.min(1, this.charge + dt / 0.35);
    const hop = !inp.jump && this.held && this.charge > 0;
    this.held = inp.jump;
    if (!over && !hop) return;
    if (hop) {
      this.vy += 6.5 + 4.2 * this.charge;
      this.events.push({ e: 'jump', power: this.charge });
    }
    const slid = this.slideT > 0.3;
    const pts = 60 + this.railT * 220 + this.slideT * 260;
    if (this.railT > 0.2) {
      const got = this.pay(pts);
      this.bump();
      const name = slid ? 'Tray slide' : 'Grind';
      if (got > this.best.pts) this.best = { name, pts: got };
      this.boost = Math.min(2.6, this.boost + 0.35);
      this.events.push({ e: 'trick', name, pts: got, mult: this.mult, big: 0.1 });
    }
    this.rail = null;
    this.takeoff();
    this.fromRail = true;
    this.lateHop = !hop && inp.jump ? 0.22 : 0;
    this.charge = 0;
  }
  private meetYeti(dt: number) {
    if (!this.yeti && this.s > this.yetiAt) {
      const s = this.s + 62;
      const side = this.c.line(s) > this.c.center(s) ? -1 : 1;
      this.yeti = { x: this.c.center(s) + side * (this.c.half(s) - 3), s, mode: 'wait', t: 0, side };
      this.yetiN++;
      this.yetiAt = this.s + 430 + hash(this.seed + 404, this.yetiN) * 380;
    }
    const y = this.yeti;
    if (!y) return;
    y.t += dt;
    const ds = y.s - this.s;
    if (ds < -45) { this.yeti = null; return; }
    if (y.mode === 'wait' && ds < 46) { y.mode = 'run'; y.t = 0; this.events.push({ e: 'yeti' }); }
    if (y.mode === 'run') {
      // it leads you a little, but it can't corner
      const eta = clamp(ds / Math.max(8, this.vs - 7), 0, 1.6);
      const to = this.x + this.vx * eta * 0.6 - y.x;
      y.side = Math.sign(to) || 1;
      y.x += clamp(to * 3, -10.5, 10.5) * dt;
      y.s += 7 * dt;
      const over = this.y - this.c.terrain(y.x, y.s);
      const dx = Math.abs(y.x - this.x);
      if (dx < 1.9 && Math.abs(ds) < 1.7 && over < 3.1 && this.crashT <= 0 && !this.rail) {
        y.mode = 'throw';
        y.t = 0;
        if (this.air) this.land(0);
        if (this.crashT > 0) return;
        this.takeoff();
        this.vy = 14;
        const v = Math.max(this.speed, 27);
        const a = Math.atan2(this.vx, this.vs);
        this.vx = Math.sin(a) * v;
        this.vs = Math.cos(a) * v;
        this.tossT = 0.75;
        this.tossed = true;
        this.events.push({ e: 'toss' });
      } else if (ds < -2) {
        y.mode = 'missed';
        y.t = 0;
        const high = over >= 3.1 && dx < 4;
        this.events.push({ e: 'note', name: high ? 'Over the yeti' : 'Dodged the yeti', pts: this.pay(high ? 300 : 120) });
        this.bump();
      }
    } else if (y.mode === 'scared') {
      y.x += y.side * -13 * dt;
      y.s += 4 * dt;
    }
  }
  private takeoff() {
    this.air = true;
    this.airT = 0;
    this.spun0 = Math.round(this.spin / Math.PI) * Math.PI;
    this.flip = wrap(this.flip, TAU);
    this.wSpin = this.wFlip = 0;
    this.stood = 0;
    this.kicks = 0;
    this.kickT = -1;
    this.fromRail = false;
    this.tossed = false;
  }
  private land(into: number) {
    this.air = false;
    const half = Math.round(Math.abs(this.spin - this.spun0) / Math.PI);
    const flips = Math.round(this.flip / TAU);
    const eSpin = Math.abs(wrap(this.spin, Math.PI));
    const eFlip = Math.abs(wrap(this.flip, TAU));
    const stood = this.stood;
    const tooLate = this.stand > 0.75;
    this.stand = 0;
    this.stood = 0;
    if (this.airT > 0.15) this.events.push({ e: 'land', hard: clamp(into / 20, 0, 1) });
    if (this.crashT > 0) return;
    if (eFlip > 1.0) return this.crash('landing');
    if (tooLate && stood > 0.3) return this.crash('landing');
    if (this.kickT > 0.1) return this.crash('landing');
    if (eSpin > 0.85) {
      this.vx *= 0.75;
      this.vs *= 0.75;
      this.mult = Math.max(1, this.mult - 2);
      this.events.push({ e: 'sketchy' });
      return;
    }
    const kicks = this.kicks + (this.kickT > 0 ? 1 : 0);
    let name = trickName(half, flips, stood > 0.35, kicks);
    const out = this.fromRail && !!name;
    if (out) name += ' out';
    if (this.tossed) name = `Yeti toss ${name}`.trim();
    const n = Math.abs(flips);
    let pts = kicks * 220 + (out ? 150 : 0) + (this.tossed ? 400 : 0) + half * 100 + n * 350 + n * half * 60 + (n > 1 ? (n - 1) * 300 : 0) + (stood > 0.35 ? Math.round(stood * 200) : 0);
    if (name) {
      this.bump(Math.min(3, 1 + Math.floor(pts / 700)));
      const got = this.pay(pts);
      if (got > this.best.pts) this.best = { name, pts: got };
      this.boost = Math.min(2.6, this.boost + 0.45 + pts / 900);
      this.events.push({ e: 'trick', name, pts: got, mult: this.mult, big: clamp(pts / 1200, 0, 1) });
    } else if (this.airT > 1.5) {
      pts = Math.round(this.airT * 60);
      this.events.push({ e: 'note', name: 'Big air', pts: this.pay(pts) });
      this.bump();
    }
  }
  private touch(s0: number, dt: number) {
    const i = Math.floor(this.s / SEG);
    // skiers amble downhill, so look a little further than where they started
    for (let q = i - 3; q <= i + 1; q++)
      for (const t of this.c.seg(q)) {
        if (t.t >= 0) t.t += dt;
        if (t.gone) continue;
        if (t.k === 'skier') {
          if (t.s - this.s > 70) continue;
          t.phase += dt * 1.5;
          t.s += 7 * dt;
          const lim = this.c.half(t.s);
          t.x = clamp(t.x + Math.sin(t.phase) * 5 * dt, this.c.center(t.s) - lim, this.c.center(t.s) + lim);
          t.y = this.c.terrain(t.x, t.s);
          t.yaw = Math.sin(t.phase) * 0.6;
        }
        const ds = t.s - this.s;
        if (Math.abs(ds) > 8) continue;
        const dx = Math.abs(t.x - this.x);
        const over = this.y - t.y;
        if (t.k === 'snack') {
          if (dx < t.r + 0.8 && Math.abs(ds) < 1.5 && Math.abs(over) < t.h) {
            t.gone = true;
            this.snacks++;
            this.run++;
            this.runT = 1.2;
            this.multT = Math.max(this.multT, 2.5);
            this.pay(10);
            this.boost = Math.min(2.6, this.boost + 0.07);
            this.events.push({ e: 'snack', run: this.run });
          }
          continue;
        }
        if (t.k === 'gold') {
          if (dx < t.r + 0.8 && Math.abs(ds) < 2 && Math.abs(over) < t.h) {
            t.gone = true;
            this.gold++;
            this.bonus += GOLD; // flat, so it's worth the same to everyone
            this.bump(2);
            this.boost = Math.min(2.6, this.boost + 1);
            this.events.push({ e: 'gold', t });
          }
          continue;
        }
        if (t.k === 'kicker' || t.k === 'flag' || t.k === 'rail') continue;
        if (t.k === 'log') {
          if (dx < t.r + 0.3 && s0 < t.s && this.s >= t.s) {
            if (over < t.h) this.crash('log');
            else if (over < 3.5) {
              this.events.push({ e: 'note', name: 'Cleared the log', pts: this.pay(60) });
              this.bump();
            }
          }
          continue;
        }
        const hit = dx * dx + ds * ds < (t.r + 0.55) ** 2 && over < t.h;
        if (hit && t.k === 'snowman') {
          t.gone = true;
          t.t = 0;
          this.vs *= 0.95;
          this.events.push({ e: 'smash', t }, { e: 'note', name: 'Snowman', pts: this.pay(80) });
          this.bump();
        } else if (hit) {
          t.passed = true;
          if (t.k === 'skier') {
            t.gone = true;
            t.t = 0;
            this.events.push({ e: 'topple', t });
          }
          this.crash(t.k);
        } else if (!t.passed && ds < 0 && ds > -2 && t.k !== 'snowman') {
          t.passed = true;
          if (dx < t.r + 1.75 && over < t.h && this.crashT <= 0 && this.speed > 14 && this.safeT <= 0) {
            this.events.push({ e: 'note', name: 'Close shave', pts: this.pay(50) });
            this.bump();
          }
        }
      }
  }
}
