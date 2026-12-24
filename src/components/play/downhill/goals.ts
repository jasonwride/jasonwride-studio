// One thing to aim for each run. A goal stays up until you do it, then the next one takes its place.
import type { Ev, Sim } from './sim';

interface Tally {
  cans: number;
  tricks: number;
  kickflips: number;
  spins: number; // 360 or more
  backflips: number;
  doubles: number;
  corks: number;
  rails: number;
  slides: number;
  skiers: number;
  snowmen: number;
  shaves: number;
  yetis: number;
  tosses: number;
  gold: number;
  trick: number; // biggest single trick
  clean: number; // furthest stretch without a wipeout
}
export interface Goal {
  text: string;
  need: number;
  from: (n: Tally, s: Sim) => number;
}

const g = (text: string, need: number, from: Goal['from']): Goal => ({ text, need, from });
const m = (n: number) => n.toLocaleString('en-US');

const LADDER: Goal[] = [
  g('Eat 15 cans', 15, (n) => n.cans),
  g('Land a trick', 1, (n) => n.tricks),
  g('Flatten 3 snowmen', 3, (n) => n.snowmen),
  g('Land a backflip', 1, (n) => n.backflips),
  g('Scare a skier', 1, (n) => n.skiers),
  g('Ride 2 rails', 2, (n) => n.rails),
  g('Go 400 m without a wipeout', 400, (n) => n.clean),
  g('Land 2 kickflips', 2, (n) => n.kickflips),
  g('Scare the yeti', 1, (n) => n.yetis),
  g('Reach ×6', 6, (_, s) => s.mult),
  g('Get thrown by the yeti and land it', 1, (n) => n.tosses),
  g('Eat the golden can', 1, (n) => n.gold),
  g('Tray slide 3 rails', 3, (n) => n.slides),
  g('Score 10,000', 10000, (_, s) => s.score),
  g('Land 3 spins of 360 or more', 3, (n) => n.spins),
  g('Have 5 close shaves', 5, (n) => n.shaves),
  g('Go 900 m without a wipeout', 900, (n) => n.clean),
  g('Land a cork', 1, (n) => n.corks),
  g('Land one trick worth 5,000', 5000, (n) => n.trick),
  g('Reach ×10', 10, (_, s) => s.mult),
  g('Land a double flip', 1, (n) => n.doubles),
  g('Travel 2,000 m', 2000, (_, s) => Math.floor(s.s - 6)),
];

/** The nth goal. After the ladder runs out they repeat, a bit harder each time. */
export function goalAt(i: number): Goal {
  if (i < LADDER.length) return LADDER[i];
  const lap = Math.floor((i - LADDER.length) / 6) + 1;
  switch ((i - LADDER.length) % 6) {
    case 0: return g(`Score ${m(15000 + lap * 5000)}`, 15000 + lap * 5000, (_, s) => s.score);
    case 1: return g(`Eat ${40 + lap * 10} cans`, 40 + lap * 10, (n) => n.cans);
    case 2: return g(`Land ${4 + lap * 2} backflips`, 4 + lap * 2, (n) => n.backflips);
    case 3: return g('Eat the golden can', 1, (n) => n.gold);
    case 4: return g(`Ride ${3 + lap} rails`, 3 + lap, (n) => n.rails);
    default: return g(`Go ${m(900 + lap * 150)} m without a wipeout`, 900 + lap * 150, (n) => n.clean);
  }
}

export class GoalRun {
  goal: Goal;
  done = false;
  now = 0;
  private since = 6;
  private n: Tally = {
    cans: 0, tricks: 0, kickflips: 0, spins: 0, backflips: 0, doubles: 0, corks: 0, rails: 0, slides: 0,
    skiers: 0, snowmen: 0, shaves: 0, yetis: 0, tosses: 0, gold: 0, trick: 0, clean: 0,
  };
  constructor(public index: number) {
    this.goal = goalAt(index);
  }
  /** Feed it each step's events. Returns true on the step the goal is met. */
  see(events: Ev[], sim: Sim) {
    const n = this.n;
    for (const e of events) {
      if (e.e === 'snack') n.cans++;
      else if (e.e === 'gold') n.gold++;
      else if (e.e === 'crash') this.since = sim.s;
      else if (e.e === 'trick') {
        n.trick = Math.max(n.trick, e.pts);
        if (e.name === 'Grind' || e.name === 'Tray slide') {
          n.rails++;
          if (e.name === 'Tray slide') n.slides++;
          continue;
        }
        n.tricks++;
        const many = /Quad/.test(e.name) ? 4 : /Triple/.test(e.name) ? 3 : /Double/.test(e.name) ? 2 : 1;
        if (/Kickflip/.test(e.name)) n.kickflips += /(Double|Triple|Quad) Kickflip/.test(e.name) ? many : 1;
        if (/Backflip/.test(e.name)) n.backflips += /(Double|Triple|Quad) Backflip/.test(e.name) ? many : 1;
        if (/(Double|Triple|Quad) (Back|Front|Cork)/.test(e.name)) n.doubles++;
        if (/Cork/.test(e.name)) n.corks++;
        if (Number(/\d{3,4}/.exec(e.name)?.[0] ?? 0) >= 360) n.spins++;
        if (e.name.startsWith('Yeti toss')) n.tosses++;
      } else if (e.e === 'note') {
        if (e.name === 'Scared a skier') n.skiers++;
        else if (e.name === 'Scared the yeti') n.yetis++;
        else if (e.name === 'Snowman') n.snowmen++;
        else if (e.name === 'Close shave') n.shaves++;
      }
    }
    n.clean = Math.max(n.clean, Math.floor(sim.s - this.since));
    if (this.done) return false;
    this.now = Math.min(this.goal.need, Math.max(this.now, this.goal.from(n, sim)));
    this.done = this.now >= this.goal.need;
    return this.done;
  }
}
