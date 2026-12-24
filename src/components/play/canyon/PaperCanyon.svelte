<script lang="ts">
  import { onMount } from 'svelte';
  import { STEPS, stepAt } from './canyon';
  import { CLASSIC, Flight, trim, type Trim } from './flight';
  import { TALL, bake, creaseFor, creases, folds, handle, ideal, sgn, type Crease, type Op, type Side } from './paper';
  import { createRenderer, moodAt, type Renderer } from './render';
  import { createSound, type Sound } from './sound';

  let { photos }: { photos: { id: string; alt: string; place: string; thumb: string; full: string }[] } = $props();

  type Phase = 'load' | 'pick' | 'fold' | 'wings' | 'busy' | 'aim' | 'fly' | 'end' | 'broken';
  const day = new Date();
  const today = day.getFullYear() * 10000 + (day.getMonth() + 1) * 100 + day.getDate();
  const KEY = 'jw-canyon';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const touch = matchMedia('(pointer: coarse)').matches;

  let canvas: HTMLCanvasElement;
  let phase = $state<Phase>('load');
  let picked = $state(0);
  let ops = $state<Op[]>([]);
  let bodyAt = $state(CLASSIC.body);
  let made = $state<Trim>();
  let daily = $state(true);
  let muted = $state(false);
  let paused = $state(false);
  let hud = $state({ d: 0, v: 0, up: 0, light: true });
  let sign = $state({ id: 0, text: '', small: '' });
  let tip = $state('');
  let result = $state({ d: 0, best: 0, record: false, arches: 0, steps: 0, how: '' });
  let best = $state(0);
  let size = $state({ w: 1, h: 1 });
  let grab = $state<Side | null>(null);
  let hover = $state(false);
  let saved: { best: number; daily: Record<string, number>; flown: number } = { best: 0, daily: {}, flown: 0 };

  let view: Renderer | undefined;
  let sound: Sound | undefined;
  let flight: Flight;
  let theta = Math.PI;
  let marks: Crease[] = [];
  /** what the sheet is doing right now */
  const pose = { flip: 1, form: 0, away: 0, pull: 0, tilt: 0, worn: 0, flex: 0, flap: 0, guide: 1 };
  let uid = 0;
  let wantPrint = false;

  // ------------------------------------------------------------ little timeline
  type Tween = { t: number; len: number; f: (k: number) => void; done: () => void };
  let tweens: Tween[] = [];
  let run = 0;
  const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (2 - 2 * k) ** 3 / 2);
  const tween = (len: number, f: (k: number) => void) => new Promise<void>((done) => tweens.push({ t: 0, len: calm ? Math.min(len, 0.2) : len, f, done }));
  const wait = (s: number) => tween(s, () => {});
  /** drops whatever was playing; steps of an old timeline see that and stop */
  const begin = () => { tweens = []; return ++run; };

  // ------------------------------------------------------------ photo
  let photoRun = 0;
  async function pick(i: number) {
    picked = i;
    const me = ++photoRun;
    const img = new Image();
    img.src = photos[i].full;
    await img.decode().catch(() => {});
    if (me === photoRun && img.naturalWidth) view?.setPhoto(img);
  }

  // ------------------------------------------------------------ folding
  const next = $derived(phase === 'fold' ? ([0, 1] as Side[]).map((s) => handle(ops, s)) : [null, null]);
  function wake() { sound ??= createSound(); void sound.resume(); sound.mute(muted); }
  async function startFold() {
    wake();
    const me = begin();
    phase = 'busy';
    sound?.flip();
    await tween(0.7, (k) => { pose.flip = 1 - ease(k); pose.tilt = Math.sin(k * Math.PI) * 0.25; });
    if (me === run) phase = 'fold';
  }
  async function press(op: Op, from: number) {
    // let go: the flap goes down flat and gets a thumb along it
    phase = 'busy';
    const me = run;
    const want = ideal(ops, op.side), a0 = op.angle;
    const near = Math.abs(a0 - want) < 0.045;
    ops = [...ops, op];
    await tween(0.16, (k) => { theta = from + (Math.PI - from) * k; ops[ops.length - 1].angle = near ? a0 + (want - a0) * k : a0; });
    if (me !== run) return;
    theta = Math.PI;
    sound?.crease();
    if (near) sound?.snap(ops.length);
    say(near ? 'Crisp' : 'That’ll do', near ? '' : 'A bit off. It’ll fly like it.');
    if (ops.length < 4) { phase = 'fold'; return; }
    await wait(0.35);
    if (me !== run) return;
    sound?.flip();
    await tween(0.7, (k) => { pose.flip = ease(k); pose.tilt = Math.sin(k * Math.PI) * 0.25; });
    if (me === run) phase = 'wings';
  }
  async function autoFold(one = false) {
    wake();
    if (phase === 'pick') { await startFold(); if (phase !== 'fold') return; }
    const me = run;
    while (phase === 'fold' && me === run) {
      const side = ([0, 1] as Side[]).find((s) => handle(ops, s)?.k === (ops.length < 2 ? 'a' : 'b')) ?? (handle(ops, 0) ? 0 : 1);
      const want = ideal(ops, side), from = ops.find((o) => o.side === side)?.angle ?? Math.PI / 2;
      const k0 = handle(ops, side)!.k;
      const base = $state.snapshot(ops) as Op[];
      phase = 'busy';
      await tween(0.42, (k) => { live = { side, k: k0, angle: from + (want - from) * ease(k) }; theta = Math.PI * 0.9; });
      if (me !== run) return;
      const op = live!; live = null; ops = base;
      await press(op, theta);
      if (one) return;
    }
    if (phase === 'wings' && me === run && !one) { await wait(0.3); if (me === run) void makePlane(); }
  }
  let live = $state<Op | null>(null);

  async function makePlane() {
    phase = 'busy';
    const me = begin();
    made = trim(folds($state.snapshot(ops) as Op[], bodyAt));
    marks = creases($state.snapshot(ops) as Op[], bodyAt);
    fresh();
    sound?.crease();
    await tween(0.95, (k) => { pose.form = ease(k); pose.tilt = ease(k) * 0.5; });
    if (me !== run) return;
    await toCanyon(me);
  }
  async function toCanyon(me: number) {
    sound?.flip();
    await tween(0.7, (k) => { pose.away = ease(k) * 0.999; });
    if (me !== run) return;
    await tween(1.1, (k) => { pose.away = 1 + k; pose.tilt = 0.5; });
    if (me !== run) return;
    pose.away = 2; pose.tilt = 0;
    phase = 'aim';
    say(made!.name, { Dart: 'Quick. Keep its nose down.', 'Heavy dart': 'Very quick. Not for long.', Glider: 'A bit of everything.', Floater: 'Slow, and in no hurry to land.', Wonky: `Pulls ${made!.pull > 0 ? 'left' : 'right'}. You folded it.` }[made!.name] ?? '');
  }
  function fresh() {
    const seed = daily ? today : (Math.random() * 2 ** 31) | 0;
    flight = new Flight(seed, made ?? trim(CLASSIC));
    view?.reset(flight);
    pose.pull = 0; pose.worn = 0; pose.flex = 0; pose.flap = 0;
  }
  function throwIt() {
    if (phase !== 'aim') return;
    const p = Math.max(0.25, pose.pull);
    flight.v = 9 + p * 13;
    phase = 'fly';
    paused = false;
    stick = { x: 0, y: 0 }; mouse = null;
    sound?.throw_(p); sound?.music(true);
    aimId = -1; charging = false;
    void begin();
    void tween(0.22, (k) => { pose.pull = p * (1 - k); });
    if (saved.flown < 2) {
      setTip(touch ? 'Drag to steer. Up climbs, down dives.' : 'Move the mouse, or use the arrow keys. Up climbs, down dives.', 5, 0.8);
      setTip('Circling birds mean rising air. So do walls, if you fly close.', 5, 6.5);
    }
  }
  function setTip(s: string, secs: number, after: number) {
    const me = flight;
    setTimeout(() => { if (me !== flight || phase !== 'fly') return; tip = s; setTimeout(() => { if (tip === s) tip = ''; }, secs * 1000); }, after * 1000);
  }
  function say(text: string, small = '') { sign = { id: ++uid, text, small }; }

  async function land() {
    const d = Math.floor(flight.dist);
    const old = daily ? (saved.daily[today] ?? 0) : saved.best;
    saved.best = Math.max(saved.best, d);
    if (daily) saved.daily = { [today]: Math.max(old, d) };
    saved.flown++;
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private window */ }
    best = Math.max(old, d);
    result = { d, best, record: d > old && old > 0, arches: flight.arches, steps: stepAt(flight.y + 1), how: flight.mode };
    phase = 'busy';
    tip = '';
    sign = { ...sign, text: '' };
    sound?.music(false); sound?.still();
    const me = begin();
    await wait(1);
    if (me !== run) return;
    sound?.flip();
    pose.tilt = 0.5; pose.away = 0.999;
    await tween(0.7, (k) => { pose.away = 0.999 * (1 - ease(k)); });
    if (me !== run) return;
    pose.away = 0;
    sound?.flip();
    await tween(0.7, (k) => { pose.form = 1 - ease(k); pose.tilt = 0.5 * (1 - ease(k)); });
    if (me !== run) return;
    pose.form = 0;
    kept = $state.snapshot(ops) as Op[];
    while (ops.length) {
      sound?.rub(0.8);
      await tween(0.24, (k) => { theta = Math.PI * (1 - ease(k)) + 0.002; });
      if (me !== run) return;
      ops = ops.slice(0, -1);
      theta = Math.PI;
    }
    phase = 'end';
  }
  let kept: Op[] = [];
  async function again() {
    const me = begin();
    wake();
    phase = 'busy';
    const all = kept;
    ops = [];
    for (const op of all) {
      const from = ops.find((o) => o.side === op.side)?.angle ?? Math.PI / 2;
      sound?.rub(1);
      const base = $state.snapshot(ops) as Op[];
      await tween(0.13, (k) => { live = { ...op, angle: from + (op.angle - from) * k }; });
      if (me !== run) return;
      live = null; ops = [...base, op];
    }
    fresh();
    await tween(0.45, (k) => { pose.form = ease(k); pose.tilt = ease(k) * 0.5; });
    if (me === run) await toCanyon(me);
  }
  function anew() {
    begin();
    ops = []; live = null; theta = Math.PI; marks = []; bodyAt = CLASSIC.body; made = undefined;
    Object.assign(pose, { flip: 1, form: 0, away: 0, pull: 0, tilt: 0, worn: 0 });
    sign = { ...sign, text: '' }; tip = '';
    sound?.music(false); sound?.still();
    paused = false;
    fresh();
    phase = 'pick';
  }
  function setDaily(v: boolean) { daily = v; fresh(); best = v ? (saved.daily[today] ?? 0) : saved.best; }

  // ------------------------------------------------------------ input
  const down = new Set<string>();
  let stick = { x: 0, y: 0 };
  let mouse: { x: number; y: number } | null = null;
  let keysAt = { x: 0, y: 0 };
  let origin = { x: 0, y: 0 };
  let dragId = -1, aimId = -1, charging = false, rubT = 0;
  const ndc = (e: PointerEvent): [number, number] => [(e.clientX / size.w) * 2 - 1, 1 - (e.clientY / size.h) * 2];
  const toPx = (x: number, y: number) => { void size; const [a, b] = view ? view.fromSheet(x, y) : [0, 0]; return [((a + 1) / 2) * size.w, ((1 - b) / 2) * size.h]; };

  function pdown(e: PointerEvent) {
    if (!view || (e.target as HTMLElement).closest('button, a')) return;
    const [x, y] = view.toSheet(...ndc(e));
    if (phase === 'fold') {
      let hit: Side | null = null, near = touch ? 0.75 : 0.6;
      next.forEach((h, s) => { if (h) { const d = Math.hypot(h.at[0] - x, h.at[1] - y); if (d < near) { near = d; hit = s as Side; } } });
      if (hit === null) return;
      grab = hit; dragId = e.pointerId; canvas.setPointerCapture(e.pointerId);
      pmove(e);
    } else if (phase === 'wings') { dragId = e.pointerId; canvas.setPointerCapture(e.pointerId); pmove(e); }
    else if (phase === 'aim') { aimId = e.pointerId; origin = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); }
    else if (phase === 'fly' && e.pointerType !== 'mouse') { dragId = e.pointerId; origin = { x: e.clientX, y: e.clientY }; }
  }
  function pmove(e: PointerEvent) {
    if (!view) return;
    const [x, y] = view.toSheet(...ndc(e));
    if (phase === 'fold') {
      hover = next.some((h) => h && Math.hypot(h.at[0] - x, h.at[1] - y) < 0.6);
      if (grab === null || e.pointerId !== dragId) return;
      const angle = creaseFor(ops, grab, x, y), h = handle(ops, grab)!;
      if (live && Math.abs(live.angle - angle) > 0.004 && performance.now() - rubT > 55) { rubT = performance.now(); sound?.rub(Math.min(1, Math.abs(live.angle - angle) * 12)); }
      live = { side: grab, k: h.k, angle };
      theta = Math.PI * 0.9;
    } else if (phase === 'wings') {
      if (e.pointerType === 'mouse' || e.pointerId === dragId) bodyAt = Math.max(0.14, Math.min(0.44, Math.abs(x)));
    } else if (phase === 'aim' && e.pointerId === aimId) pose.pull = Math.min(1, Math.hypot(e.clientX - origin.x, e.clientY - origin.y) / 170);
    else if (phase === 'fly') {
      if (e.pointerType === 'mouse') {
        if (Math.hypot(e.clientX - keysAt.x, e.clientY - keysAt.y) > 24) { const [a, b] = ndc(e); mouse = { x: a, y: b }; keysAt = { x: -999, y: -999 }; }
      } else if (e.pointerId === dragId) stick = { x: Math.max(-1, Math.min(1, (e.clientX - origin.x) / 70)), y: Math.max(-1, Math.min(1, (origin.y - e.clientY) / 70)) };
    }
    last = { x: e.clientX, y: e.clientY };
  }
  let last = { x: 0, y: 0 };
  function pup(e: PointerEvent) {
    if (phase === 'fold' && e.pointerId === dragId && live) {
      const op = live, start = ops.find((o) => o.side === op.side)?.angle ?? Math.PI / 2, want = start / 2;
      live = null; grab = null; dragId = -1;
      // past half-way counts; anything less springs back
      if (op.angle < want + (start - want) * 0.5 && op.angle < 0.72 + (op.k === 'a' ? 0.4 : 0)) void press(op, theta);
      else { theta = Math.PI; say('Not quite', 'Bring the corner to the middle line.'); }
    } else if (phase === 'wings' && e.pointerId === dragId) { dragId = -1; if (e.type === 'pointerup') void makePlane(); }
    else if (phase === 'aim' && e.pointerId === aimId) { aimId = -1; if (pose.pull > 0.12) throwIt(); else { pose.pull = 0; say('Pull back further', ''); } }
    else if (phase === 'fly' && e.pointerId === dragId) { dragId = -1; stick = { x: 0, y: 0 }; }
  }
  function key(e: KeyboardEvent, on: boolean) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const btn = e.target instanceof HTMLElement && e.target.closest('button, a');
    if (!on) { down.delete(e.code); if (e.code === 'Space' && phase === 'aim' && charging) throwIt(); return; }
    if (/^(Arrow|Space)/.test(e.code) && !btn) e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyM') return toggleMute();
    if ((e.code === 'KeyP' || e.code === 'Escape') && phase === 'fly') { paused = !paused; if (paused) { sound?.still(); } sound?.music(!paused); return; }
    if (e.code === 'KeyR' && phase === 'end') return void again();
    if (btn && (e.code === 'Space' || e.code === 'Enter')) return;
    if (e.code === 'Space' || e.code === 'Enter') {
      if (phase === 'pick') return void startFold();
      if (phase === 'fold') return void autoFold(true);
      if (phase === 'wings') return void makePlane();
      if (phase === 'end') return void again();
      if (phase === 'aim' && e.code === 'Space') { charging = true; return; }
      if (paused) { paused = false; sound?.music(true); return; }
    }
    if (phase === 'wings' && /ArrowUp|ArrowDown/.test(e.code)) bodyAt = Math.max(0.14, Math.min(0.44, bodyAt + (e.code === 'ArrowUp' ? 0.03 : -0.03)));
    down.add(e.code);
    if (phase === 'fly' && /^(Arrow|Key[WASD])/.test(e.code)) { mouse = null; keysAt = last; }
  }
  function toggleMute() { muted = !muted; sound?.mute(muted); }
  const held = (...k: string[]) => k.some((q) => down.has(q));
  let kx = 0, ky = 0;
  function read(dt: number) {
    const x = +held('ArrowRight', 'KeyD') - +held('ArrowLeft', 'KeyA'), y = +held('ArrowUp', 'KeyW') - +held('ArrowDown', 'KeyS');
    kx += (x - kx) * Math.min(1, dt * 9); ky += (y - ky) * Math.min(1, dt * 7);
    const dead = (v: number) => Math.sign(v) * Math.min(1, Math.max(0, Math.abs(v) - 0.06) * 1.55);
    const a = mouse ? { x: dead(mouse.x), y: dead(mouse.y) } : dragId >= 0 ? stick : { x: kx, y: ky };
    return { x: -a.x, y: a.y };
  }

  // ------------------------------------------------------------ frames
  function events() {
    for (const e of flight.events) {
      if (e.e === 'arch') { say(['Threaded it', 'And another', 'Three arches', 'Four arches'][e.n - 1] ?? `${e.n} arches`); sound?.arch(e.n); view!.shake(0.25); }
      else if (e.e === 'lift') sound?.lift();
      else if (e.e === 'scrape') { sound?.scrape(); pose.worn = Math.min(1, pose.worn + 0.12); view!.shake(0.35); }
      else if (e.e === 'step') say(STEPS[e.i].name, 'One step down the Grand Staircase');
      else if (e.e === 'hit') { sound?.hit(e.hard); pose.worn = Math.min(1, pose.worn + 0.2 + e.hard * 0.5); view!.shake(0.3 + e.hard); sound?.music(false); }
      else if (e.e === 'splash') { sound?.splash(); sound?.music(false); say('Now it’s a boat'); }
      else if (e.e === 'rest') void land();
    }
    flight.events.length = 0;
  }
  let held_ = false;
  const STEP = 1 / 120;
  let acc = 0, clock = 0, prevPitch = 0;
  function frame(dt: number) {
    if (!view) return;
    if (paused) dt = 0;
    clock += dt;
    // steps that finish may queue the next one, so walk a copy
    for (const t of [...tweens]) {
      t.t += dt;
      const k = Math.min(1, t.t / t.len);
      t.f(k);
      if (k >= 1) { tweens = tweens.filter((q) => q !== t); t.done(); }
    }
    if (phase === 'aim') {
      if (charging) pose.pull = Math.min(1, pose.pull + dt * 1.1);
      flight.pitch = 0.1 + Math.sin(clock * 1.6) * 0.02; flight.bank = Math.sin(clock * 1.1) * 0.04;
    }
    if (phase === 'fly') {
      acc = Math.min(acc + dt, 0.1);
      const i = read(dt);
      while (acc >= STEP && flight.mode !== 'rest') { flight.tick(STEP, i); acc -= STEP; }
      const g = dt > 0 ? (flight.pitch - prevPitch) / dt : 0;
      prevPitch = flight.pitch;
      const air = flight.mode === 'fly';
      pose.flex += ((air ? 0.16 + flight.lift * 0.035 + g * 0.12 : 0.05) - pose.flex) * Math.min(1, dt * 10);
      pose.flap += ((air ? -i.x * 0.35 : 0) - pose.flap) * Math.min(1, dt * 12);
      if (air) sound?.fly(flight.v, flight.up, flight.lift); else sound?.still();
      hud = { d: Math.floor(flight.dist), v: flight.v * 2.237, up: Math.max(0, flight.y - flight.c.ground(flight.x, flight.z)), light: moodAt(flight.z).night < 0.3 };
      events();
    } else { pose.flex += (0 - pose.flex) * Math.min(1, dt * 6); pose.flap *= 1 - Math.min(1, dt * 6); }
    const all = live ? [...ops, live] : ops;
    const guides = phase === 'end' || pose.away > 0 || pose.form > 0 ? marks : creases(all as Op[], 0);
    view.draw(flight, {
      baked: bake({ ops: all as Op[], theta, flip: pose.flip, body: bodyAt, form: pose.form, flex: pose.flex, flap: pose.flap }),
      creases: guides, guide: 1, worn: pose.worn, away: pose.away, pull: pose.pull, tilt: pose.tilt, lift: Math.sin(pose.flip * Math.PI) * 0.95, flying: phase === 'fly' || (phase === 'busy' && flight.mode === 'rest'),
    }, clock, dt, calm);
    if (wantPrint) { wantPrint = false; print(); }
  }
  function print() {
    const [x0, y0] = toPx(...((view!.wide() ? [1, -TALL] : [-1, TALL]) as [number, number])), [x1, y1] = toPx(...((view!.wide() ? [-1, TALL] : [1, -TALL]) as [number, number]));
    const k = canvas.width / size.w;
    const [l, t, w, h] = [Math.min(x0, x1) * k, Math.min(y0, y1) * k, Math.abs(x1 - x0) * k, Math.abs(y1 - y0) * k];
    const pad = Math.round(w * 0.05), foot = Math.round(w * 0.12);
    const o = document.createElement('canvas');
    o.width = w + pad * 2; o.height = h + pad + foot;
    const g = o.getContext('2d')!;
    g.fillStyle = '#f5eddb'; g.fillRect(0, 0, o.width, o.height);
    g.drawImage(canvas, l, t, w, h, pad, pad, w, h);
    g.fillStyle = '#2a2320'; g.textBaseline = 'middle';
    g.font = `800 ${foot * 0.42}px "Bricolage Grotesque", sans-serif`;
    const words = `Flew ${result.d.toLocaleString()} m`;
    g.fillText(words, pad, pad + h + foot * 0.52);
    const wd = g.measureText(words).width;
    g.font = `500 ${foot * 0.22}px "Bricolage Grotesque", sans-serif`;
    g.fillText(`Paper Canyon, ${day.toLocaleDateString()}. Photo by Jason Wride`, pad + wd + foot * 0.3, pad + h + foot * 0.55);
    const a = document.createElement('a');
    a.download = `paper-canyon-${result.d}m.png`;
    a.href = o.toDataURL('image/png');
    a.click();
  }

  // dashed guides over the sheet
  const guide = $derived.by(() => {
    void size;
    if (phase === 'fold') return next.map((h, s) => {
      if (!h || (grab !== null && grab !== s)) return null;
      const r = Math.hypot(h.at[0], h.at[1] - TALL);
      const a = toPx(...h.at), b = toPx(0, TALL - r), th = ideal(ops, s as Side), g = sgn(s as Side);
      const L = Math.min(1 / Math.sin(th), 2 * TALL / Math.cos(th));
      const c = toPx(0, TALL), d = toPx(g * Math.sin(th) * L, TALL - Math.cos(th) * L);
      const m = [(a[0] + b[0]) / 2 + (b[1] - a[1]) * 0.22 * g, (a[1] + b[1]) / 2 - (b[0] - a[0]) * 0.22 * g];
      return { a, b, c, d, m };
    });
    return [null, null];
  });
  const wingLines = $derived.by(() => { void size; return phase === 'wings' ? [bodyAt, -bodyAt].map((x) => [toPx(x, -TALL), toPx(x, TALL - x * Math.sign(x) / Math.tan(Math.min(...ops.map((o) => o.angle))))]) : []; });
  const step = $derived(ops.length < 2 ? 'Fold both top corners to the middle' : ops.length < 4 ? 'Now fold the new edges to the middle' : '');
  const wingWord = $derived(bodyAt < 0.2 ? 'Big wings, thin body. Floats, hard to hold.' : bodyAt < 0.32 ? 'A proper paper plane.' : 'Small wings, deep body. Fast and heavy.');

  onMount(() => {
    try { saved = { ...saved, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* first visit */ }
    best = saved.daily[today] ?? 0;
    try { view = createRenderer(canvas); } catch (e) { console.error(e); phase = 'broken'; return; }
    fresh();
    let scale = 1, slow = 0, n = 0;
    const fit = () => { view!.resize(scale); size = { w: canvas.clientWidth, h: canvas.clientHeight }; };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    void pick(Math.max(0, photos.findIndex((p) => p.id === 'IMG_2109'))).then(() => { if (phase === 'load') phase = 'pick'; });
    // lets a hidden tab be stepped by hand while testing; not in the build
    if (import.meta.env.DEV) (window as any).canyon = { frame, get flight() { return flight; }, get phase() { return phase; }, pose, down, auto: () => autoFold(), throwIt, set hold(v: boolean) { held_ = v; } };
    let raf = 0, was = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - was) / 1000);
      was = now;
      if (!held_) frame(Math.min(dt, 0.05));
      // a struggling machine gets fewer pixels
      if (phase === 'fly' && dt < 0.1) { slow += dt; if (++n === 50) { if (slow / n > 0.023 && scale > 0.5) { scale *= 0.8; fit(); } n = 0; slow = 0; } }
    };
    raf = requestAnimationFrame(loop);
    const kd = (e: KeyboardEvent) => key(e, true), ku = (e: KeyboardEvent) => key(e, false);
    const blur = () => { down.clear(); if (phase === 'fly' && document.hidden) { paused = true; sound?.music(false); sound?.still(); } };
    addEventListener('keydown', kd); addEventListener('keyup', ku); document.addEventListener('visibilitychange', blur); addEventListener('blur', blur);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); removeEventListener('keydown', kd); removeEventListener('keyup', ku); document.removeEventListener('visibilitychange', blur); removeEventListener('blur', blur); sound?.destroy(); view?.destroy(); };
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="stage" class:grab={hover || grab !== null || phase === 'aim'} class:none={phase === 'fly' && !paused} onpointerdown={pdown} onpointermove={pmove} onpointerup={pup} onpointercancel={pup}>
  <canvas bind:this={canvas} aria-label="A photo on a cutting mat, ready to be folded into a paper plane"></canvas>

  <svg class="guides" aria-hidden="true">
    {#each guide as g}
      {#if g}
        <line class="crease" x1={g.c[0]} y1={g.c[1]} x2={g.d[0]} y2={g.d[1]} />
        <path class="arc" d="M{g.a} Q{g.m} {g.b}" />
        <circle class="dot" cx={g.a[0]} cy={g.a[1]} r="13" />
        <circle class="aim" cx={g.b[0]} cy={g.b[1]} r="6" />
      {/if}
    {/each}
    {#each wingLines as [a, b]}<line class="crease wing" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />{/each}
  </svg>

  {#if phase === 'pick'}
    <header class="title">
      <h1>Paper Canyon</h1>
      <p>Fold a photo. Throw it. See how far it gets.</p>
    </header>
    <div class="tray">
      <div class="prints" role="group" aria-label="Pick a photo to fold">
        {#each photos as p, i (p.id)}
          <button class="print" class:on={i === picked} style:--r="{((i * 37) % 9) - 4}deg" aria-pressed={i === picked} aria-label={p.alt} onclick={() => pick(i)}><img src={p.thumb} alt="" draggable="false" /></button>
        {/each}
      </div>
      <div class="row">
        <button class="go" onclick={startFold}>Fold this one</button>
        <span class="which">
          <button class:on={daily} aria-pressed={daily} onclick={() => setDaily(true)}>Today’s canyon</button>
          <button class:on={!daily} aria-pressed={!daily} onclick={() => setDaily(false)}>A random one</button>
          {#if best}<span class="best">Best {best.toLocaleString()} m</span>{/if}
        </span>
      </div>
    </div>
  {:else if phase === 'fold' || phase === 'wings' || (phase === 'busy' && pose.away === 0 && !result.d && ops.length)}
    <div class="ask" aria-live="polite">
      {#if phase === 'wings'}<h2>{touch ? 'Drag to set the wing fold' : 'Set the wing fold, then click'}</h2><p>{wingWord}</p>
      {:else if step}<h2>{step}</h2><p>{touch ? 'Drag' : 'Grab'} a marked corner.</p>{/if}
    </div>
    {#if phase === 'fold' || phase === 'wings'}<div class="foot"><button class="plain" onclick={() => (phase === 'wings' ? makePlane() : autoFold())}>Fold it for me</button><button class="plain" onclick={anew}>Start over</button></div>{/if}
  {:else if phase === 'aim'}
    <div class="foot air"><p class="how">{touch ? 'Drag back, then let go' : 'Drag back and let go, or hold space'}</p></div>
  {:else if phase === 'fly'}
    <div class="count"><b>{hud.d.toLocaleString()}</b> m</div>
    <div class="gauge">{Math.round(hud.v)} mph<br />{Math.round(hud.up)} m up</div>
    {#if tip}<p class="tip">{tip}</p>{/if}
    {#if paused}<div class="pause"><h2>Paused</h2><button class="go" onclick={() => { paused = false; sound?.music(true); }}>Keep flying</button><button class="plain" onclick={anew}>Fold a new one</button></div>{/if}
  {:else if phase === 'end'}
    <header class="title end">
      <h1>{result.d.toLocaleString()} m</h1>
      <p>{result.record ? 'Your furthest yet.' : result.best > result.d ? `Your best is ${result.best.toLocaleString()} m.` : 'That’s the one to beat.'} {result.arches ? `${result.arches} ${result.arches === 1 ? 'arch' : 'arches'}. ` : ''}Came down in the {STEPS[result.steps].name}.</p>
    </header>
    <div class="tray"><div class="row">
      <button class="go" onclick={again}>Throw it again</button>
      <button class="plain" onclick={anew}>Fold a new one</button>
      <button class="plain" onclick={() => (wantPrint = true)}>Save the print</button>
    </div></div>
  {:else if phase === 'broken'}
    <header class="title"><h1>Paper Canyon</h1><p>This needs WebGL 2, and your browser isn’t offering it.</p></header>
  {/if}

  {#if sign.text && phase !== 'pick' && phase !== 'end'}{#key sign.id}<div class="sign" class:onmat={phase === 'fold' || phase === 'wings' || (phase === 'busy' && pose.away === 0)} aria-live="polite"><b>{sign.text}</b>{#if sign.small}<span>{sign.small}</span>{/if}</div>{/key}{/if}

  <nav class="corner" class:air={phase === 'aim' || phase === 'fly'}><button class="plain" onclick={toggleMute}>{muted ? 'Sound off' : 'Sound on'}</button><a class="plain" href="/">Leave</a></nav>
</div>

<style>
  .stage { position: fixed; inset: 0; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; color: #f7efdd; font-family: 'Bricolage Grotesque', sans-serif; font-size: 1.0625rem; line-height: 1.35; }
  .stage.grab { cursor: grab; }
  .stage.grab:active { cursor: grabbing; }
  .stage.none { cursor: none; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .guides { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .crease { stroke: #b8452b; stroke-width: 1.75; stroke-dasharray: 9 6; }
  .crease.wing { stroke: #fff; stroke-width: 2.5; filter: drop-shadow(0 0 1px #0009); }
  .arc { fill: none; stroke: #b8452b; stroke-width: 2.5; stroke-dasharray: 1 7; stroke-linecap: round; animation: march 0.5s linear infinite; }
  .dot { fill: #e4572e; stroke: #fff6e2; stroke-width: 3; }
  .aim { fill: none; stroke: #b8452b; stroke-width: 2.5; }
  @keyframes march { to { stroke-dashoffset: -8; } }

  h1, h2, p { margin: 0; }
  h1 { font-weight: 800; font-size: clamp(2.6rem, min(8vw, 11vh), 6rem); line-height: 0.88; letter-spacing: -0.015em; font-stretch: 75%; }
  h2 { font-weight: 700; font-size: clamp(1.35rem, 2.6vw, 2rem); line-height: 1.05; letter-spacing: -0.02em; text-wrap: balance; }
  .title { position: absolute; left: clamp(1rem, 3vw, 2.5rem); top: clamp(1rem, 3vh, 2.2rem); max-width: min(40rem, 70vw); pointer-events: none; }
  .title p { margin-top: 0.5rem; max-width: 34ch; }
  .title.end p { max-width: 64ch; }
  .ask { position: absolute; left: clamp(1rem, 3vw, 2.5rem); top: clamp(1rem, 3vh, 2.2rem); max-width: min(24rem, 62vw); pointer-events: none; }
  .ask p { margin-top: 0.4rem; }

  .tray { position: absolute; left: 0; right: 0; bottom: 0; padding: 0 clamp(1rem, 3vw, 2.5rem) max(1.1rem, env(safe-area-inset-bottom)); }
  .prints { display: flex; gap: 0.35rem; margin: 0 -1rem; padding: 0.9rem 1rem; overflow-x: auto; scrollbar-width: none; touch-action: pan-x; }
  .print { flex: 0 0 auto; padding: 0; border: 3px solid #f5eddb; background: #f5eddb; width: clamp(3.6rem, 7vw, 5.4rem); aspect-ratio: 1.414; transform: rotate(var(--r)); cursor: pointer; box-shadow: 0 1px 3px #0007; transition: transform 0.16s; }
  .print img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .print:hover { transform: rotate(0) translateY(-5px); }
  .print.on { transform: rotate(0) translateY(-7px); outline: 3px solid #f0793f; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem 1.4rem; }
  button, a { font: inherit; color: inherit; }
  .go { border: 0; background: #e4572e; color: #fff8ea; font-weight: 700; font-size: 1.15rem; padding: 0.7rem 1.25rem 0.75rem; cursor: pointer; clip-path: polygon(0 0, calc(100% - 0.9rem) 0, 100% 0.9rem, 100% 100%, 0 100%); }
  .go:hover { background: #f0693c; }
  .plain, .which button { background: none; border: 0; padding: 0.55rem 0; cursor: pointer; text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 0.25em; }
  .which { display: flex; flex-wrap: wrap; align-items: center; gap: 0 1.2rem; }
  .which button { text-decoration-color: transparent; }
  .which button.on { text-decoration-color: #f0793f; text-decoration-thickness: 3px; }
  .plain:hover, .which button:hover { color: #ffc59a; }
  :is(button, a):focus-visible { outline: 3px solid #ffc59a; outline-offset: 3px; }
  .corner { position: absolute; right: clamp(1rem, 3vw, 2.5rem); top: clamp(0.6rem, 2vh, 1.6rem); display: flex; gap: 1.2rem; text-shadow: 0 1px 2px #0006; }
  .corner.air { background: #f5eddb; color: #2a2320; text-shadow: none; padding: 0 0.8rem; }
  .corner.air :is(button, a):hover { color: #b8452b; }
  .foot { position: absolute; left: clamp(1rem, 3vw, 2.5rem); bottom: max(1rem, env(safe-area-inset-bottom)); display: flex; gap: 1.4rem; }

  /* labels in the air are strips of paper */
  .how, .tip, .count, .gauge, .sign b, .sign span { background: #f5eddb; color: #2a2320; }
  .foot.air { left: 0; right: 0; justify-content: center; bottom: 9vh; pointer-events: none; }
  .how, .tip { padding: 0.45rem 0.85rem 0.5rem; font-weight: 600; }
  .tip { position: absolute; left: 50%; bottom: 8vh; transform: translateX(-50%); width: max-content; max-width: min(34rem, 84vw); text-align: center; text-wrap: balance; pointer-events: none; }
  .count { position: absolute; left: clamp(1rem, 3vw, 2.5rem); top: clamp(1rem, 3vh, 2.2rem); padding: 0.35rem 0.8rem 0.45rem; font-weight: 600; font-variant-numeric: tabular-nums; pointer-events: none; transform: rotate(-1.2deg); }
  .count b { font-size: 2.3rem; line-height: 1; letter-spacing: -0.03em; font-weight: 800; }
  .gauge { position: absolute; left: clamp(1rem, 3vw, 2.5rem); bottom: max(1rem, env(safe-area-inset-bottom)); padding: 0.35rem 0.7rem; font-size: 0.95rem; font-variant-numeric: tabular-nums; pointer-events: none; transform: rotate(0.8deg); }
  .sign { position: absolute; left: 50%; top: 17vh; display: grid; justify-items: center; pointer-events: none; width: max-content; max-width: 90vw; translate: -50% 0; animation: sign 2.6s both; }
  .sign b { font-size: clamp(1.7rem, 4.4vw, 3rem); font-weight: 800; letter-spacing: -0.03em; line-height: 1; padding: 0.35rem 0.8rem 0.5rem; transform: rotate(-1.5deg); }
  .sign span { padding: 0.25rem 0.7rem 0.35rem; margin-top: -0.25rem; transform: rotate(0.8deg); font-weight: 500; text-align: center; }
  .sign.onmat { top: auto; bottom: 5vh; }
  @media (max-width: 640px) { .sign.onmat { bottom: 13vh; } }
  .sign.onmat b { font-size: 1.5rem; }
  @keyframes sign { 0% { opacity: 0; transform: translateY(-0.8rem) rotate(-3deg); } 8%, 82% { opacity: 1; transform: none; } 100% { opacity: 0; transform: translateY(0.5rem); } }
  .pause { position: absolute; left: 50%; top: 50%; translate: -50% -50%; background: #1f4f4a; padding: 1.6rem 2rem; display: grid; gap: 0.7rem; justify-items: start; cursor: auto; }
  @media (max-width: 640px) {
    .title { max-width: 78vw; }
    .title:not(.end) { top: 3.4rem; }
    .title.end, .ask { top: 3.4rem; max-width: 88vw; }
    .count b { font-size: 1.8rem; }
  }
  @media (prefers-reduced-motion: reduce) { .arc { animation: none; } .print { transition: none; } .sign { animation-timing-function: step-end; } }
</style>
