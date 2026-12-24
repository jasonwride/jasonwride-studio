<script lang="ts">
  import { onMount } from 'svelte';
  import { Sim, GOLD, type Input } from './sim';
  import { GoalRun, goalAt } from './goals';
  import { createRenderer, type Renderer, type Mode } from './render';
  import { createSound, type Sound } from './sound';

  type Phase = 'load' | 'title' | 'play' | 'bury' | 'end' | 'broken';
  const day = new Date();
  const today = day.getFullYear() * 10000 + (day.getMonth() + 1) * 100 + day.getDate();
  const mountainNo = Math.round((Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - Date.UTC(day.getFullYear(), 0, 0)) / 864e5);
  const KEY = 'jw-downhill';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const touch = matchMedia('(pointer: coarse)').matches;

  let canvas: HTMLCanvasElement;
  let phase = $state<Phase>('load');
  let paused = $state(false);
  let muted = $state(false);
  let daily = $state(true);
  let hud = $state({ air: false, score: 0, mult: 1, gap: 60, speed: 0, d: 0 });
  let call = $state({ id: 0, name: '', pts: 0, big: 0, bad: false });
  let notes = $state<{ id: number; text: string }[]>([]);
  let tip = $state('');
  let ink = $state({ name: '', paper: '#f4ecd8', a: '#ff5a3c', b: '#3f74d8', k: '#1b2350', dark: 0 });
  let sheetNote = $state('');
  let result = $state({ score: 0, d: 0, top: 0, snacks: 0, crashes: 0, trick: '', pts: 0, record: false, best: 0, shot: '', gold: 0 });
  let saved: { best: number; daily: Record<string, number>; taught: boolean; seen: string[]; goals: number; gold: number } = { best: 0, daily: {}, taught: false, seen: [], goals: 0, gold: 0 };
  let goal = $state({ text: '', now: 0, need: 1, done: false, count: 0, next: '' });
  let goldShown = $state(0);
  let bestShown = $state(0);
  let endBtn = $state<HTMLButtonElement>();

  let sim: Sim;
  let quest: GoalRun;
  let view: Renderer | undefined;
  let sound: Sound | undefined;
  let seed = today;
  let hold = 0; // hit-stop, seconds
  let buryT = 0;
  let uid = 0;
  let shotAir = 0;
  let shot: HTMLCanvasElement | undefined;
  let tips = new Set<string>();
  let lastSheet = '';

  // ---------------------------------------------------------------- input
  const down = new Set<string>();
  /** keys already held at takeoff don't start a flip until pressed again */
  let stale = new Set<string>();
  const stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
  let jumpId = -1;
  /** a press shorter than a frame still has to count */
  let tapped = false;
  const has = (...k: string[]) => k.some((q) => down.has(q));
  const fresh = (...k: string[]) => k.some((q) => down.has(q) && !stale.has(q));
  let wasAir = false;
  let staleStick = false;
  const read = (): Input => {
    if (sim.air && !wasAir) {
      stale = new Set(down);
      staleStick = Math.abs(stick.y) > 0.4;
    }
    wasAir = sim.air;
    if (Math.abs(stick.y) < 0.3) staleStick = false;
    let steer = (has('ArrowRight', 'KeyD') ? 1 : 0) - (has('ArrowLeft', 'KeyA') ? 1 : 0);
    if (!steer && Math.abs(stick.x) > 0.18) steer = stick.x;
    let flip: number;
    if (sim.air) {
      if (sim.airT < 0.22 && !fresh('ArrowRight', 'KeyD', 'ArrowLeft', 'KeyA')) steer = 0;
      flip = (fresh('ArrowDown', 'KeyS') ? 1 : 0) - (fresh('ArrowUp', 'KeyW') ? 1 : 0);
      if (!flip && !staleStick && Math.abs(stick.y) > 0.5) flip = Math.sign(stick.y);
    } else flip = (has('ArrowUp', 'KeyW') ? 1 : 0) - (has('ArrowDown', 'KeyS') ? 1 : 0);
    const jump = has('Space') || jumpId >= 0 || tapped;
    tapped = false;
    return { steer, flip, jump };
  };

  function key(e: KeyboardEvent, on: boolean) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(Arrow|Space)/.test(e.code) && phase !== 'end') e.preventDefault();
    if (!on) { down.delete(e.code); stale.delete(e.code); return; }
    if (e.repeat) return;
    if (e.code === 'KeyM') return toggleMute();
    if (e.code === 'KeyP' || e.code === 'Escape') { if (phase === 'play') setPause(!paused); return; }
    if (phase === 'title' && (e.code === 'Space' || e.code === 'Enter') && !(e.target instanceof HTMLButtonElement)) return start();
    if (phase === 'end' && e.code === 'KeyR') return again();
    if (phase === 'play' && paused && e.code === 'Space') { setPause(false); return; }
    if (phase === 'play' && e.code === 'KeyR') return again();
    if (e.code === 'KeyB' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') return scream();
    if (e.code === 'KeyX') { if (phase === 'play' && !paused) sim.kickflip(); return; }
    down.add(e.code);
    if (e.code === 'Space') tapped = true;
  }
  function act() {
    if (phase === 'play' && !paused && sim.air) sim.kickflip();
    else scream();
  }
  function scream() {
    if (phase === 'title') sound?.bleat();
    else if (phase === 'play' && !paused) sim.scream();
  }
  function pointer(e: PointerEvent) {
    if (phase !== 'play' || e.pointerType === 'mouse') return;
    if (e.type === 'pointerdown') {
      if (e.clientX < innerWidth / 2 && stick.id < 0) Object.assign(stick, { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0 });
      else if (jumpId < 0) { jumpId = e.pointerId; tapped = true; }
    } else if (e.type === 'pointermove') {
      if (e.pointerId !== stick.id) return;
      stick.x = Math.max(-1, Math.min(1, (e.clientX - stick.x0) / 44));
      stick.y = Math.max(-1, Math.min(1, (e.clientY - stick.y0) / 44));
    } else {
      if (e.pointerId === stick.id) Object.assign(stick, { id: -1, x: 0, y: 0 });
      if (e.pointerId === jumpId) jumpId = -1;
    }
  }

  // ---------------------------------------------------------------- flow
  function toggleMute() { muted = !muted; sound?.mute(muted); }
  function setPause(p: boolean) {
    paused = p;
    down.clear();
    sound?.band(!p && phase === 'play');
    if (p) sound?.quiet();
  }
  function fresh_run() {
    seed = daily ? today : (Math.random() * 2 ** 31) | 0;
    sim = new Sim(seed);
    quest = new GoalRun(saved.goals);
    goal = { text: quest.goal.text, now: 0, need: quest.goal.need, done: false, count: saved.goals, next: '' };
    view!.reset(sim);
    shotAir = 0;
    shot = undefined;
    call = { ...call, name: '' };
    notes = [];
    tip = '';
    tips = new Set();
    lastSheet = '';
    down.clear();
    tapped = false;
    wasAir = false;
  }
  function start() {
    sound ??= createSound();
    void sound.resume();
    sound.mute(muted);
    phase = 'play';
    paused = false;
    sound.band(true);
    sound.bleat(0.8);
    sound.thud();
    (document.activeElement as HTMLElement | null)?.blur();
  }
  function again() { fresh_run(); start(); }
  function pick(d: boolean) { daily = d; fresh_run(); showBest(); }
  function showBest() { goldShown = saved.gold; bestShown = daily ? (saved.daily[today] ?? 0) : saved.best; }

  function store() {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private window */ }
  }
  function snap() {
    // a square of the sheet around the middle, at full resolution
    const n = Math.min(canvas.width, canvas.height, 1500);
    shot ??= document.createElement('canvas');
    shot.width = shot.height = n;
    shot.getContext('2d')!.drawImage(canvas, (canvas.width - n) / 2, (canvas.height - n) / 2, n, n, 0, 0, n, n);
  }
  function finish() {
    const score = sim.score;
    const old = daily ? (saved.daily[today] ?? 0) : saved.best;
    saved.best = Math.max(saved.best, score);
    if (daily) saved.daily = { [today]: Math.max(old, score) };
    if (sim.s > 400) saved.taught = true;
    store();
    result = {
      score, d: Math.floor(sim.s - 6), top: Math.round(sim.topSpeed * 2.237), snacks: sim.snacks, crashes: sim.crashes,
      trick: sim.best.name, pts: sim.best.pts, record: score > old && old > 0, best: Math.max(old, score), shot: shot ? shot.toDataURL('image/png') : '', gold: sim.gold,
    };
    showBest();
    phase = 'end';
    sound?.quiet();
    requestAnimationFrame(() => endBtn?.focus());
  }
  async function savePrint() {
    if (!shot) return;
    await document.fonts.ready;
    const n = shot.width;
    const pad = Math.round(n * 0.06);
    const o = document.createElement('canvas');
    o.width = n + pad * 2;
    o.height = n + pad * 2 + Math.round(n * 0.26);
    const g = o.getContext('2d')!;
    g.fillStyle = ink.paper;
    g.fillRect(0, 0, o.width, o.height);
    g.drawImage(shot, pad, pad);
    const y = pad + n;
    g.textBaseline = 'alphabetic';
    g.font = `900 ${n * 0.15}px Archivo, sans-serif`;
    g.fillStyle = ink.a;
    g.fillText(result.score.toLocaleString(), pad + n * 0.006, y + n * 0.17 + n * 0.006);
    g.fillStyle = ink.k;
    g.fillText(result.score.toLocaleString(), pad, y + n * 0.17);
    g.font = `500 ${n * 0.024}px "IBM Plex Mono", monospace`;
    g.fillText(`All Downhill From Here. ${daily ? `Mountain no. ${mountainNo}` : 'A random mountain'}, ${result.d.toLocaleString()} m${result.trick ? `. Best trick: ${result.trick}` : ''}`, pad, y + n * 0.235);
    const a = document.createElement('a');
    a.download = `downhill-${result.score}.png`;
    a.href = o.toDataURL('image/png');
    a.click();
  }

  function note(text: string) {
    const id = ++uid;
    notes = [...notes.slice(-3), { id, text }];
    setTimeout(() => (notes = notes.filter((n) => n.id !== id)), 1300);
  }
  /** Newer things are remembered one at a time, so an old hand still hears about them once */
  function teach(id: string, text: string, secs = 3.2, once = false) {
    if ((once ? saved.seen.includes(id) : saved.taught) || tips.has(id) || (once && tip)) return;
    tips.add(id);
    if (once) saved.seen.push(id);
    tip = text;
    setTimeout(() => { if (tip === text) tip = ''; }, secs * 1000);
  }

  function goals() {
    const met = quest.see(sim.events, sim);
    if (quest.now !== goal.now) goal.now = quest.now;
    if (!met) return;
    // kept straight away, so restarting mid-run doesn't lose it
    saved.goals = quest.index + 1;
    store();
    goal = { ...goal, done: true, count: saved.goals, next: goalAt(saved.goals).text };
    sound?.stamp();
    view!.misprint(0.5);
  }
  function events() {
    for (const e of sim.events) {
      if (e.e === 'trick') {
        call = { id: ++uid, name: e.name, pts: e.pts, big: e.big, bad: false };
        sound?.trick(e.big);
        view!.misprint(0.25 + e.big * 0.4);
        if (e.big > 0.5) sound?.bleat(0.5, 1.25);
      } else if (e.e === 'note') note(`${e.name} +${e.pts}`);
      else if (e.e === 'snack') sound?.crunch(e.run);
      else if (e.e === 'gold') {
        call = { id: ++uid, name: 'Golden can', pts: GOLD, big: 0.7, bad: false };
        saved.gold++;
        if (tip.startsWith('Golden')) tip = '';
        store();
        sound?.gold();
        view!.misprint(0.8);
        view!.burst(e.t.x, e.t.y + 0.8, e.t.s, 22, 7, 0.2, sim.vs * 0.8, 1);
        hold = calm ? 0 : 0.07;
      }
      else if (e.e === 'jump') { sound?.jump(e.power); view!.squash(-0.35); view!.burst(sim.x, sim.y, sim.s, 6, 3, 0.2, sim.vs * 0.6); }
      else if (e.e === 'land') {
        sound?.land(e.hard);
        view!.squash(0.35 + e.hard * 0.6);
        view!.kick(e.hard * 0.7);
        view!.burst(sim.x, sim.y, sim.s, 6 + Math.round(e.hard * 24), 3.5 + e.hard * 7, 0.17 + e.hard * 0.1, sim.vs * 0.55);
      } else if (e.e === 'sketchy') { call = { id: ++uid, name: 'Sketchy', pts: 0, big: 0, bad: true }; view!.misprint(0.3); }
      else if (e.e === 'crash') {
        const what = { tree: 'Tree', rock: 'Rock', log: 'Log', skier: 'Skier', landing: 'Wipeout' }[e.what] ?? 'Ouch';
        call = { id: ++uid, name: what, pts: 0, big: 0.6, bad: true };
        sound?.crash();
        sound?.bleat(0.9, 0.85);
        view!.misprint(1.6);
        view!.kick(1.4);
        view!.burst(sim.x, sim.y, sim.s, 34, 9, 0.4, 4);
        hold = calm ? 0 : 0.09;
      } else if (e.e === 'smash') {
        sound?.thud();
        view!.kick(0.5);
        view!.burst(e.t.x, e.t.y + 0.8, e.t.s, 26, 8, 0.42, sim.vs * 0.7);
        view!.burst(e.t.x, e.t.y + 1.6, e.t.s, 5, 8, 0.2, sim.vs * 0.8, 1);
      } else if (e.e === 'topple') { sound?.thud(); view!.burst(e.t.x, e.t.y, e.t.s, 12, 5, 0.3, 5); }
      else if (e.e === 'scream') { sound?.bleat(0.65, 1.1); view!.misprint(0.35); }
      else if (e.e === 'mount') { sound?.clank(); view!.squash(0.3); }
      else if (e.e === 'kick') sound?.kick();
      else if (e.e === 'yeti') sound?.roar2();
      else if (e.e === 'spook') { sound?.roar2(true); view!.burst(sim.yeti!.x, sim.y, sim.yeti!.s, 14, 6, 0.3, 4); }
      else if (e.e === 'toss') {
        call = { id: ++uid, name: 'Yeti!', pts: 0, big: 0.8, bad: true };
        sound?.toss();
        sound?.bleat(0.8, 1.3);
        view!.misprint(0.9);
        view!.kick(1);
      } else if (e.e === 'dead') { phase = 'bury'; buryT = 0; sound?.band(false); sound?.roar(); sound?.bleat(1.1, 0.9); }
    }
    sim.events.length = 0;
  }
  function coach() {
    if (sim.yeti?.mode === 'run') teach('yeti', touch ? 'Yeti! Tap BAA, or let it throw you and land it.' : 'Yeti! Press B, or let it throw you and land it.', 3.4, true);
    for (const t of sim.c.seg(Math.floor(sim.s / 40) + 1))
      if (t.k === 'gold' && !t.gone) teach('gold', touch ? 'Golden can! Hold the right side, let go at the top of the ramp.' : 'Golden can! Hold space, let go at the top of the ramp.', 3.4, true);
      else if (t.k === 'rail') teach('rail', touch ? 'Ride onto the rail. Drag sideways to tray slide.' : 'Ride onto the rail. Hold ← or → to tray slide.', 3.6, true);
    if (sim.s > 420 && sim.air && sim.airT < 0.3) teach('kick', touch ? 'New: tap KICK in the air to kickflip.' : 'New: press X in the air to kickflip.', 3, true);
    if (saved.taught) return;
    if (sim.s > 12) teach('steer', touch ? 'Drag on the left side to steer. Follow the cans.' : '← → to steer. Follow the cans.', 4);
    if (sim.s > 95) teach('jump', touch ? 'Hold the right side, let go to jump.' : 'Hold space, let go to jump.', 4);
    if (sim.air && sim.airT > 0.12 && sim.s > 60) teach('air', touch ? 'In the air: drag to spin and flip.' : 'In the air: ← → spins, ↑ ↓ flips.', 4);
    if (sim.s > 300) teach('stand', touch ? 'Hold the right side mid-air to stand up. Let go before you land.' : 'Hold space mid-air to stand up. Let go before you land.', 4);
    if (!tips.has('scream') && sim.s > 60)
      for (const t of [...sim.c.seg(Math.floor(sim.s / 40)), ...sim.c.seg(Math.floor(sim.s / 40) + 1)])
        if (t.k === 'skier' && !t.gone && t.s > sim.s + 8) teach('scream', touch ? 'Skier! Tap BAA.' : 'Skier! Press B to scream.');
  }

  const STEP = 1 / 120;
  let acc = 0;
  let last = 0;
  function frame(dt: number) {
    if (!view) return;
    const live = phase === 'play' && !paused;
    if (paused) dt = 0;
    if (live) {
      if (hold > 0) { hold -= dt; dt *= 0.08; }
      acc = Math.min(acc + dt, 0.1);
      while (acc >= STEP) { sim.step(STEP, read()); acc -= STEP; }
      coach();
      hud = { air: sim.air, score: sim.score, mult: sim.mult, gap: sim.gap, speed: sim.speed * 2.237, d: sim.s - 6 };
      sound?.ride(sim.speed, sim.air, Math.abs(sim.yaw - Math.atan2(sim.vx, sim.vs)), sim.gap, sim.mult, !!sim.rail);
      sim.c.prune(sim.s);
      goals();
      events();
    }
    const mode: Mode = phase === 'play' ? 'play' : phase === 'bury' || phase === 'end' ? 'bury' : 'title';
    // once the snow has filled the frame there's nothing left to redraw
    if (phase !== 'end') view.draw(sim, dt, live && !sim.dead ? acc : 0, mode);
    if (live && sim.air && sim.airT > 0.6 && sim.airT > shotAir + 0.25 && sim.crashT <= 0) { shotAir = sim.airT; snap(); }
    if (phase === 'bury') {
      buryT += dt;
      if (!shot) snap();
      if (buryT > 2.3) finish();
    }
    if (view.sheet.name !== lastSheet) {
      const first = lastSheet === '';
      lastSheet = view.sheet.name;
      ink = view.sheet;
      if (!first && phase === 'play') { sheetNote = ink.name; const n = ink.name; setTimeout(() => { if (sheetNote === n) sheetNote = ''; }, 2400); }
    }
  }

  onMount(() => {
    try { saved = { ...saved, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* start fresh */ }
    try { view = createRenderer(canvas, calm); } catch (err) { console.error(err); phase = 'broken'; return; }
    fresh_run();
    showBest();
    phase = 'title';
    let raf = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (t - (last || t)) / 1000);
      last = t;
      frame(dt);
    };
    raf = requestAnimationFrame(tick);
    const kd = (e: KeyboardEvent) => key(e, true);
    const ku = (e: KeyboardEvent) => key(e, false);
    const away = () => { if (phase === 'play' && !paused) setPause(true); down.clear(); };
    const vis = () => { if (document.hidden) away(); };
    addEventListener('keydown', kd);
    addEventListener('keyup', ku);
    addEventListener('blur', away);
    document.addEventListener('visibilitychange', vis);
    if (import.meta.env.DEV) (window as any).__hill = { get sim() { return sim; }, get view() { return view; }, frame, down, get phase() { return phase; }, stop: () => cancelAnimationFrame(raf) };
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('keydown', kd);
      removeEventListener('keyup', ku);
      removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', vis);
      sound?.destroy();
      view?.destroy();
    };
  });

  const snowEdge = $derived(Math.max(0, Math.min(1, 1 - hud.gap / 105)));
</script>

<div class="game" style="--paper:{ink.paper};--a:{ink.a};--b:{ink.b};--k:{ink.k};--on-a:{ink.dark ? ink.paper : ink.k}" data-phase={phase}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="pad" onpointerdown={pointer} onpointermove={pointer} onpointerup={pointer} onpointercancel={pointer}>
    <canvas bind:this={canvas}></canvas>
  </div>

  {#if phase === 'title'}
    <section class="title">
      <h1><span>All</span><span>Down</span><span>hill</span><small>From Here</small></h1>
      <p class="pitch">You are a goat on a lunch tray. There is an avalanche.</p>
      <p class="aim"><b>This run</b> {goal.text}</p>
      <button class="go" onclick={start}>Let go</button>
      <div class="which" role="group" aria-label="Which mountain">
        <button class:on={daily} aria-pressed={daily} onclick={() => pick(true)}>Today’s mountain, no. {mountainNo}</button>
        <button class:on={!daily} aria-pressed={!daily} onclick={() => pick(false)}>Random mountain</button>
      </div>
      {#if bestShown}<p class="best">Your best {daily ? 'today' : 'ever'}: {bestShown.toLocaleString()}</p>{/if}
      {#if goal.count || goldShown}<p class="best">Goals done: {goal.count}{#if goldShown}. Golden cans: {goldShown}{/if}</p>{/if}
    </section>
    {#if !touch}
      <dl class="keys">
        <div><dt>← →</dt><dd>steer, spin</dd></div>
        <div><dt>↑ ↓</dt><dd>tuck, flip</dd></div>
        <div><dt>Space</dt><dd>hold and let go to jump</dd></div>
        <div><dt>X</dt><dd>kickflip, in the air</dd></div>
        <div><dt>B</dt><dd>scream</dd></div>
      </dl>
    {/if}
  {/if}

  {#if phase === 'play'}
    <div class="score"><b>{hud.score.toLocaleString()}</b>{#key hud.mult}<i class:hot={hud.mult > 1}>×{hud.mult}</i>{/key}</div>
    <div class="snow" class:close={hud.gap < 22} aria-label="Avalanche {Math.round(hud.gap)} metres behind">
      <svg viewBox="0 0 240 40" aria-hidden="true">
        <line x1="0" y1="34" x2="240" y2="34" />
        <g transform="translate({snowEdge * 206 - 230} 0)"><path d="M0 34V8l14 5 12-9 16 7 18-8 15 9 17-7 14 6 16-9 18 8 14-6 17 9 15-7 14 8 11 4 8 7 5 9z" /></g>
        <path class="goat" d="M208 33h24l3-4h-30zM212 27v-7l-3-3 1-6 4 1 3 4h12l3 3v8h-3v-5h-9v5zM211 11l-2-5M214 11l1-5" />
      </svg>
      <span>{Math.max(0, Math.round(hud.gap))} m behind</span>
    </div>
    <div class="goal" class:done={goal.done}>
      <span>Goal: {goal.text}</span>
      {#if goal.done}<b>Done</b>{:else if goal.need > 1}<i>{goal.now.toLocaleString()}/{goal.need.toLocaleString()}</i>{/if}
    </div>
    <div class="speed">{Math.round(hud.speed)} mph<br />{Math.max(0, Math.floor(hud.d)).toLocaleString()} m</div>
    {#key call.id}
      {#if call.name}
        <div class="call" class:bad={call.bad} style="--big:{call.big}"><b>{call.name}</b>{#if call.pts}<i>+{call.pts.toLocaleString()}</i>{/if}</div>
      {/if}
    {/key}
    <ul class="notes">{#each notes as n (n.id)}<li>{n.text}</li>{/each}</ul>
    {#if tip}<p class="tip">{tip}</p>{:else if sheetNote}<p class="tip sheet">New ink: {sheetNote}</p>{/if}
    {#if touch}<button class="baa" onpointerdown={(e) => { e.stopPropagation(); act(); }}>{hud.air ? 'Kick' : 'Baa'}</button>{/if}
    {#if paused}
      <div class="paused"><h2>Paused</h2><button class="go" onclick={() => setPause(false)}>Keep going</button><button class="plain" onclick={() => { fresh_run(); phase = 'title'; paused = false; }}>Quit to title</button></div>
    {/if}
  {/if}

  {#if phase === 'end'}
    <section class="end">
      <figure>
        {#if result.shot}<img src={result.shot} alt="Your goat, mid-air, printed in two colours" />{/if}
      </figure>
      <div class="tally">
        <h2>{result.record ? 'New best' : 'Buried'}</h2>
        <p class="big">{result.score.toLocaleString()}</p>
        <dl>
          <div><dt>Distance</dt><dd>{result.d.toLocaleString()} m</dd></div>
          <div><dt>Top speed</dt><dd>{result.top} mph</dd></div>
          <div><dt>Best trick</dt><dd>{result.trick ? `${result.trick}, ${result.pts.toLocaleString()}` : 'None'}</dd></div>
          <div><dt>Cans eaten</dt><dd>{result.snacks}{#if result.gold}, {result.gold} golden{/if}</dd></div>
          <div><dt>Wipeouts</dt><dd>{result.crashes}</dd></div>
          <div><dt>{daily ? 'Best today' : 'Best ever'}</dt><dd>{result.best.toLocaleString()}</dd></div>
        </dl>
        <p class="aim" class:done={goal.done}>
          {#if goal.done}<b>Goal done</b> {goal.text}<br /><b>Next</b> {goal.next}
          {:else}<b>Still to do</b> {goal.text}{#if goal.need > 1}, {goal.now.toLocaleString()}/{goal.need.toLocaleString()}{/if}{/if}
        </p>
        <div class="row">
          <button class="go" bind:this={endBtn} onclick={again}>Again</button>
          {#if result.shot}<button class="plain" onclick={savePrint}>Save the print</button>{/if}
          <button class="plain" onclick={() => { fresh_run(); phase = 'title'; }}>Title</button>
        </div>
      </div>
    </section>
  {/if}

  {#if phase === 'broken'}
    <section class="title"><h1><small>No snow today</small></h1><p class="pitch">This game needs WebGL 2, and this browser doesn’t have it switched on.</p></section>
  {/if}

  {#if phase !== 'load' && phase !== 'broken'}
    <div class="corner">
      {#if phase === 'play' && touch}<button onclick={() => setPause(!paused)}>Pause</button>{/if}
      <button onclick={toggleMute} aria-pressed={muted}>{muted ? 'Sound off' : 'Sound on'}</button>
      {#if phase === 'title'}<a href="/">Leave</a>{/if}
    </div>
  {/if}
</div>

<style>
  .game {
    position: fixed;
    inset: 0;
    overflow: hidden;
    color: var(--k);
    background: var(--paper);
    font-family: Archivo, 'Arial Narrow', sans-serif;
    user-select: none;
    -webkit-user-select: none;
  }
  .pad, canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; touch-action: none; }
  button, a { font: inherit; color: inherit; cursor: pointer; }
  button:focus-visible, a:focus-visible { outline: 3px solid var(--k); outline-offset: 3px; }

  h1, h2, p, dl, dd, ul, figure { margin: 0; padding: 0; }
  .title { position: absolute; left: clamp(1.2rem, 5vw, 5rem); top: 50%; transform: translateY(-52%); max-width: 46vw; }
  h1 {
    font-weight: 900;
    font-stretch: 62%;
    font-size: min(16vw, 21vh);
    line-height: 0.76;
    letter-spacing: -0.035em;
    text-transform: uppercase;
    color: var(--a);
    text-shadow: 0.028em 0.024em 0 var(--k);
  }
  h1 span { display: block; }
  h1 span:nth-child(2) { margin-left: 0.22em; }
  h1 span:nth-child(3) { margin-left: 0.44em; }
  h1 small { display: block; margin: 0.42em 0 0 1.55em; font-size: 0.3em; font-stretch: 125%; letter-spacing: 0; text-shadow: none; color: var(--k); }
  .pitch { margin: 1.4rem 0 1.2rem; width: fit-content; padding: 0.3em 0.55em; background: var(--paper); font-size: clamp(1rem, 1.5vw, 1.3rem); font-weight: 600; }
  .go {
    border: 0;
    white-space: nowrap;
    padding: 0.42em 0.8em 0.46em;
    background: var(--k);
    color: var(--paper);
    font-size: clamp(1.3rem, 2.2vw, 2rem);
    font-weight: 800;
    font-stretch: 100%;
    box-shadow: 5px 5px 0 var(--a);
  }
  .go:hover { transform: translate(2px, 2px); box-shadow: 3px 3px 0 var(--a); }
  .go:active { transform: translate(5px, 5px); box-shadow: 0 0 0 var(--a); }
  .which { display: flex; flex-wrap: wrap; gap: 0 1.2rem; margin-top: 1.3rem; padding: 0.35em 0.55em; width: fit-content; background: var(--paper); }
  .which button, .plain, .corner button, .corner a {
    border: 0;
    padding: 0.35em 0;
    background: none;
    font-weight: 600;
    font-size: 0.98rem;
    text-decoration: none;
  }
  .which button.on { box-shadow: inset 0 -3px 0 var(--a); }
  .which button:hover, .plain:hover, .corner button:hover, .corner a:hover { box-shadow: inset 0 -3px 0 var(--k); }
  .best { margin-top: 0.5rem; width: fit-content; padding: 0.2em 0.55em; background: var(--paper); font-weight: 600; }
  .keys { position: absolute; right: 1.4rem; bottom: 1.2rem; padding: 0.6rem 0.8rem; background: var(--paper); font-size: 0.92rem; }
  .keys div { display: grid; grid-template-columns: 4rem auto; gap: 0.6rem; line-height: 1.55; }
  .keys dt { font-weight: 800; }

  .corner { position: absolute; right: 1.4rem; top: max(1rem, env(safe-area-inset-top)); display: flex; gap: 1.1rem; padding: 0.1rem 0.6rem; background: var(--paper); }
  [data-phase='play'] .corner { top: auto; right: 1.4rem; bottom: 1rem; }

  .score { position: absolute; left: 1.4rem; top: max(0.9rem, env(safe-area-inset-top)); display: flex; align-items: flex-start; gap: 0.5rem; line-height: 0.85; font-variant-numeric: tabular-nums; }
  .score b { font-size: clamp(2.8rem, 6.4vw, 5.6rem); font-weight: 900; font-stretch: 75%; letter-spacing: -0.03em; text-shadow: 0.035em 0.035em 0 var(--paper), 0.07em 0.06em 0 var(--a); }
  .score i { font-style: normal; font-weight: 900; font-size: clamp(1.3rem, 2.6vw, 2.2rem); padding: 0.12em 0.25em; background: var(--paper); }
  .score i.hot { background: var(--a); color: var(--on-a); animation: pop 0.22s steps(4); }
  @keyframes pop { from { transform: scale(1.7) rotate(-8deg); } }

  .snow { position: absolute; right: 1.4rem; top: max(1rem, env(safe-area-inset-top)); width: min(38vw, 270px); padding: 0.35rem 0.55rem; background: var(--paper); text-align: right; font-weight: 700; font-size: 0.92rem; font-variant-numeric: tabular-nums; }
  .snow svg { display: block; width: 100%; overflow: hidden; }
  .snow line { stroke: currentColor; stroke-width: 2; }
  .snow g path { fill: var(--b); stroke: currentColor; stroke-width: 2; }
  .goat { fill: currentColor; stroke: currentColor; stroke-width: 1.5; }
  .snow.close { background: var(--a); color: var(--on-a); animation: shudder 0.12s steps(2) infinite; }
  @keyframes shudder { 50% { transform: translate(-2px, 2px); } }

  .speed { position: absolute; left: 1.4rem; bottom: 1rem; padding: 0.25rem 0.55rem; background: var(--paper); font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums; }

  .goal { position: absolute; left: 1.4rem; bottom: 4.6rem; max-width: min(46vw, 22rem); padding: 0.25rem 0.55rem; background: var(--paper); font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums; pointer-events: none; }
  .goal i { font-style: normal; font-weight: 900; margin-left: 0.35em; }
  .goal.done { background: var(--k); color: var(--paper); }
  .goal b { display: inline-block; margin-left: 0.4em; padding: 0 0.35em; background: var(--a); color: var(--on-a); font-weight: 900; text-transform: uppercase; rotate: -5deg; animation: pop 0.25s steps(5); }
  .aim { font-weight: 600; line-height: 1.45; }
  .title .aim { width: fit-content; margin-bottom: 1.1rem; padding: 0.3em 0.55em; background: var(--paper); }
  .aim b { margin-right: 0.3em; font-weight: 900; }
  .end .aim { margin-bottom: 1.1rem; padding: 0.5rem 0.7rem; border: 2px solid var(--k); }
  .end .aim.done { background: var(--k); color: var(--paper); }

  .call { position: absolute; left: 50%; top: 17%; width: max-content; max-width: 92vw; transform: translateX(-50%) rotate(-4deg); text-align: center; animation: slam 1.5s both; pointer-events: none; }
  .call b { display: block; font-weight: 900; font-stretch: 75%; text-transform: uppercase; letter-spacing: -0.025em; line-height: 0.86; font-size: calc(clamp(2.4rem, 5vw, 4.4rem) * (1 + var(--big) * 0.55)); color: var(--a); text-shadow: 0.03em 0.03em 0 var(--k), 0.06em 0.06em 0 var(--k); }
  .call i { display: inline-block; margin-top: 0.3rem; padding: 0.05em 0.35em; font-style: normal; font-weight: 900; font-size: clamp(1.3rem, 2.4vw, 2rem); background: var(--k); color: var(--paper); }
  .call.bad b { color: var(--paper); }
  @keyframes slam {
    0% { transform: translateX(-50%) rotate(-11deg) scale(2.3); opacity: 0; }
    9% { transform: translateX(-50%) rotate(-3deg) scale(0.95); opacity: 1; }
    14%, 80% { transform: translateX(-50%) rotate(-4deg) scale(1); opacity: 1; }
    100% { transform: translateX(-50%) translateY(-40px) rotate(-4deg); opacity: 0; }
  }
  .notes { position: absolute; left: 1.4rem; top: clamp(5.4rem, 13vh, 8.4rem); list-style: none; font-weight: 700; font-size: 1.05rem; pointer-events: none; }
  .notes li { width: fit-content; margin-top: 3px; padding: 0.1em 0.45em; background: var(--k); color: var(--paper); }
  .tip { position: absolute; left: 50%; bottom: 13%; width: max-content; max-width: 88vw; transform: translateX(-50%); padding: 0.4em 0.7em; background: var(--paper); box-shadow: 4px 4px 0 var(--k); font-weight: 700; font-size: clamp(1.05rem, 1.9vw, 1.45rem); text-align: center; pointer-events: none; }
  .tip.sheet { background: var(--a); color: var(--on-a); }
  .baa { position: absolute; right: 1.2rem; bottom: 5rem; width: 5.4rem; height: 5.4rem; border: 3px solid var(--k); background: var(--a); color: var(--on-a); font-weight: 900; font-size: 1.5rem; touch-action: none; }
  .paused { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: grid; justify-items: start; gap: 1rem; padding: 1.6rem 2rem; background: var(--paper); box-shadow: 8px 8px 0 var(--k); }
  h2 { font-weight: 900; font-stretch: 75%; font-size: 2.6rem; line-height: 0.9; letter-spacing: -0.02em; }

  .end { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%) rotate(-0.8deg); display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 0.95fr); gap: clamp(1rem, 2.4vw, 2.2rem); width: min(94vw, 960px); padding: clamp(0.9rem, 2vw, 1.7rem); background: var(--paper); box-shadow: 10px 10px 0 var(--k); box-sizing: border-box; animation: feed 0.5s steps(9); }
  @keyframes feed { from { transform: translate(-50%, 60%) rotate(-5deg); } }
  .end img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; }
  .tally { display: flex; flex-direction: column; min-width: 0; }
  .big { font-weight: 900; font-stretch: 62%; font-size: clamp(3.6rem, 9.5vw, 7rem); line-height: 0.95; letter-spacing: -0.035em; color: var(--a); text-shadow: 0.03em 0.025em 0 var(--k); font-variant-numeric: tabular-nums; }
  .end dl { margin: 0.9rem 0 1.1rem; font-size: 1rem; }
  .end dl div { display: flex; justify-content: space-between; gap: 1rem; padding: 0.28rem 0; border-top: 1.5px solid var(--k); }
  .end dd { font-weight: 700; text-align: right; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.8rem 1.3rem; margin-top: auto; }

  @media (max-width: 700px), (orientation: portrait) {
    .title { left: 1.2rem; right: 1.2rem; top: auto; bottom: max(1.4rem, env(safe-area-inset-bottom)); transform: none; max-width: none; }
    h1 { font-size: min(25vw, 12.5vh); }
    .keys { display: none; }
    .end { grid-template-columns: 1fr; width: min(90vw, 420px); max-height: 94vh; overflow: auto; transform: translate(-50%, -50%); box-shadow: 6px 6px 0 var(--k); box-sizing: border-box; }
    .end figure { max-height: 34vh; overflow: hidden; }
    .end img { aspect-ratio: 16 / 10; }
    .snow { width: 40vw; }
    .call { top: 22%; }
    .tip { bottom: 24%; }
    .score { flex-direction: column; }
    .notes { top: 9.4rem; }
  }
  @media (max-height: 520px) and (orientation: landscape) {
    h1 { font-size: 27vh; }
    h1 small { display: none; }
    .pitch, .which { margin: 0.6rem 0; }
    .end figure { max-height: 80vh; }
    .big { font-size: 3.4rem; }
    .end dl { margin: 0.3rem 0 0.5rem; font-size: 0.85rem; }
  }
  @media (prefers-reduced-motion: reduce) {
    .call, .end, .snow.close, .score i.hot, .goal b { animation: none; }
  }
</style>
