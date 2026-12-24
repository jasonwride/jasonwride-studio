<script lang="ts">
  import { onMount } from 'svelte';
  import { flow, loosen, lower, moving, pick, step, toss, type Body, type Hit, type V3 } from './physics';
  import { LOOSE, PH, PW, createRenderer, type Eye, type Loose, type Renderer } from './render';
  import { createSound, type Sound } from './sound';

  let { photos }: { photos: { src: string; alt: string }[] } = $props();
  type Phase = 'load' | 'orbit' | 'fall' | 'end' | 'broken';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const touch = matchMedia('(pointer: coarse)').matches;
  /** the hole in the middle of our galaxy is 12.7 million km from middle to edge; light covers that in this many seconds */
  const SECONDS = 42.4;

  let canvas: HTMLCanvasElement;
  let phase = $state<Phase>('load');
  let muted = $state(false);
  let touched = $state(false);
  let label = $state({ id: 0, text: '', small: '' });
  let hud = $state({ mine: 0, home: 0, r: 0, inside: false });
  let reach = $state(17);
  let pointing = $state(false);
  let lost = $state(0);
  let open = $state(false);
  /** the print in your hand */
  let shot = $state<{ url: string; mine: boolean } | null>(null);
  let pull = $state<[number, number]>([0, 0]);
  let picker: HTMLInputElement;

  let view: Renderer | undefined;
  let sound: Sound | undefined;
  let clock = 0, now = 0;
  const cam = { r: 34, to: 17, a: 0.9, b: 0.24, va: 0, vb: 0, look: [0, 0] as [number, number], turn: 0 };
  let me: Body = { x: [0, 0, 17], p: [0, 0, 0, 0], t: 0 };
  let mine = 0, home0 = 0, dark = 1, crossed = false, ringed = false;
  let gone = [0, 0, 0, 0];
  const loose: (Loose | null)[] = [null, null, null];
  let slot = 0;
  let film: HTMLCanvasElement | null = null;
  let exposed = 0, closing = false;
  let tale: { at: number; text: string; small: string } | null = null;
  let visit = { mine: 0, home: 0, low: 99 };
  let found = 0, goatSaid = false;
  let hover: Hit | null = null;
  let mouse: { clientX: number; clientY: number } | null = null;
  let eye: Eye;

  const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  /** x right, y up, z ahead, swung round by the look angles */
  function axes(x: V3, yaw: number, tip: number): [V3, V3, V3] {
    const F = unit([-x[0], -x[1], -x[2]]), R = unit(cross(F, [0, 1, 0])), U = cross(R, F);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tip), st = Math.sin(tip);
    const m = (a: number, b: number, c: number): V3 => [0, 1, 2].map((i) => R[i] * a + U[i] * b + F[i] * c) as V3;
    return [m(cy, 0, -sy), m(-sy * st, ct, -cy * st), m(sy * ct, st, cy * ct)];
  }
  // from here, the goat is exactly behind the hole
  const GA = 3.5, GB = 0.1;
  const GOAT = unit([-Math.cos(GB) * Math.sin(GA), -Math.sin(GB), -Math.cos(GB) * Math.cos(GA)]);
  const goatR = unit(cross(GOAT, [0, 1, 0]));
  const layerOf = (h: Hit) => (h.frame * 7 + h.ring * 5 + Math.floor(h.frame / 4)) % photos.length;
  const missing = (h: Hit) => ((gone[h.ring] >>> h.frame) & 1) === 1 || loose.some((q) => q?.hit && q.hit.ring === h.ring && q.hit.frame === h.frame && h.t > q.track.t0);
  const say = (text: string, small = '') => { label = { id: label.id + 1, text, small }; };

  function wake() { sound ??= createSound(); void sound.resume(); sound.mute(muted); }
  function release(l: Loose) {
    const old = loose[slot]?.hit;
    if (old) gone[old.ring] |= 1 << old.frame;
    loose[slot] = l;
    view!.setTrack(slot, l.track);
    slot = (slot + 1) % LOOSE;
  }

  // ------------------------------------------------------------ the camera
  function press() { if (phase !== 'orbit' || open || dark < 0.95) return; wake(); drop(); open = true; closing = false; exposed = 0; sound?.shutter(true); }
  const letGo = () => { if (open) closing = true; };
  /** called right after the last frame of the exposure is drawn, while it's still on the canvas */
  function develop() {
    open = closing = false;
    sound?.shutter(false);
    // prints are 3:2, whatever shape the window is
    const W = canvas.width, H = canvas.height, w = Math.min(W, H * 1.5), h = w / 1.5;
    film = document.createElement('canvas');
    film.width = Math.min(2400, Math.round(w)); film.height = Math.round(film.width / 1.5);
    film.getContext('2d')!.drawImage(canvas, (W - w) / 2, (H - h) / 2, w, h, 0, 0, film.width, film.height);
    hold(false);
  }
  function hold(mine: boolean) {
    const small = document.createElement('canvas');
    small.width = PW; small.height = PH;
    small.getContext('2d')!.drawImage(film!, 0, 0, PW, PH);
    pull = [0, 0];
    label = { ...label, text: '' };
    shot = { url: small.toDataURL('image/jpeg', 0.9), mine };
  }
  function drop() { shot = null; film = null; }
  function save() {
    film?.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b); a.download = 'the-darkest-room.jpg'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/jpeg', 0.93);
  }
  /** Somebody's own picture. It never leaves their device. */
  async function bring(file: File | null | undefined) {
    if (!file || phase !== 'orbit') return;
    try {
      const b = await createImageBitmap(file), k = Math.max(1080 / b.width, 720 / b.height), w = b.width * k, h = b.height * k;
      film = document.createElement('canvas');
      film.width = 1080; film.height = 720;
      film.getContext('2d')!.drawImage(b, (1080 - w) / 2, (720 - h) * (h > w ? 0.3 : 0.5), w, h);
      b.close();
      hold(true);
    } catch { say('That didn’t open as a picture', 'Try a JPEG or a PNG.'); }
  }
  /** `across` and `ahead` are fractions of the speed of light */
  function hurl(across: number, ahead: number) {
    if (!film || phase !== 'orbit') return;
    wake();
    const layer = photos.length + slot;
    view!.setPhoto(layer, film, film.width, film.height);
    const x = eye.x, r = Math.hypot(...x), F = unit([-x[0], -x[1], -x[2]]), R = unit(cross(F, [0, 1, 0])), U = cross(R, F);
    const d = Math.min(1.5, (r - 1) * 0.35);
    const mix = (a: number, b: number, c: number): V3 => [0, 1, 2].map((i) => R[i] * a + U[i] * b + F[i] * c) as V3;
    // it left a moment ago, so its light is only now getting back to you
    const track = toss(x.map((v, i) => v + F[i] * d - U[i] * d * 0.22 + R[i] * d * 0.15) as V3, mix(across, 0.02, ahead), R.map((v) => -v) as V3, U.map((v) => -v) as V3, now - d);
    release({ hit: null, track, layer });
    drop();
    sound?.whoosh();
    const laps = Math.floor(track.turns + 0.15), times = laps === 1 ? 'once' : laps === 2 ? 'twice' : `${laps} times`;
    if (track.crossed !== null) tale = { at: now + track.crossed + r * 0.7, text: laps ? `Round ${times}, then in` : 'Straight in', small: 'It crossed a while ago. You’re watching the last light it sent back.' };
    else tale = { at: now + Math.min(60, track.end * 0.1), text: track.far > r * 1.3 ? 'It got away' : 'Still going round', small: track.far > r * 1.3 ? 'Too fast for the hole to hold on to.' : 'You found an orbit.' };
  }
  let grab: { x: number; y: number; t: number; vx: number; vy: number } | null = null;
  function printDown(e: PointerEvent) { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); grab = { x: e.clientX, y: e.clientY, t: e.timeStamp, vx: 0, vy: 0 }; }
  function printMove(e: PointerEvent) {
    if (!grab) return;
    e.stopPropagation();
    const dt = Math.max(1, e.timeStamp - grab.t) / 1000, dx = e.clientX - grab.x, dy = e.clientY - grab.y, k = 1 - Math.exp(-dt / 0.04);
    grab.vx += (dx / dt - grab.vx) * k; grab.vy += (dy / dt - grab.vy) * k;
    grab.x = e.clientX; grab.y = e.clientY; grab.t = e.timeStamp;
    pull = [pull[0] + dx, pull[1] + dy];
  }
  function printUp(e: PointerEvent) {
    if (!grab) return;
    e.stopPropagation();
    const g = grab, h = innerHeight, still = e.timeStamp - g.t > 90;
    grab = null;
    const ahead = -g.vy / h, across = g.vx / h;
    if (e.type === 'pointerup' && !still && ahead > 0.35) { const k = Math.min(1, 0.5 / Math.hypot(ahead * 0.13, across * 0.13)) * 0.13; hurl(across * k, ahead * k); } else pull = [0, 0];
  }

  function knock(h: Hit) {
    wake();
    release({ hit: h, track: loosen(h), layer: layerOf(h) });
    lost++;
    sound?.pluck();
    if (lost === 1) say('Keep watching', 'It will stretch, slow down and fade to red. You never see it go in.');
  }
  function fall() {
    if (phase !== 'orbit') return;
    wake();
    drop(); open = closing = false; tale = null;
    visit = { mine: 0, home: 0, low: 99 };
    phase = 'fall';
    touched = true;
    hover = mouse = null; pointing = false;
    const x = place();
    me = { x, p: lower(x, moving(x, [0, 0, 0])), t: now };
    mine = 0; home0 = now; crossed = ringed = false;
    cam.look = [0, 0]; cam.turn = 0;
    hud = { mine: 0, home: 0, r: cam.r, inside: false };
    say('Letting go', touch ? 'Drag to look around.' : 'Drag to look around. Esc to chicken out.');
  }
  function back() {
    phase = 'orbit';
    cam.r = 30; cam.to = 17; cam.look = [0, 0]; dark = 0;
    label = { ...label, text: '' };
  }
  const place = (): V3 => [cam.r * Math.cos(cam.b) * Math.sin(cam.a), cam.r * Math.sin(cam.b), cam.r * Math.cos(cam.b) * Math.cos(cam.a)];

  // ------------------------------------------------------------ input
  const fingers = new Map<number, [number, number]>();
  let moved = 0, pinch = 0;
  const under = (e: { clientX: number; clientY: number }) => pick(view!.aim(eye, (e.clientX / canvas.clientWidth) * 2 - 1, 1 - (e.clientY / canvas.clientHeight) * 2), missing);
  function down(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button, a')) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size === 1) moved = 0;
    pinch = 0;
  }
  function move(e: PointerEvent) {
    const was = fingers.get(e.pointerId);
    if (!was) { if (e.pointerType === 'mouse' && phase === 'orbit' && view) mouse = { clientX: e.clientX, clientY: e.clientY }; else mouse = null; return; }
    const dx = e.clientX - was[0], dy = e.clientY - was[1];
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoom(pinch / d);
      pinch = d; moved = 99;
      return;
    }
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved < 6) return;
    touched = true;
    if (phase === 'orbit') { cam.va = -dx * 0.0042; cam.vb = dy * 0.0036; cam.a += cam.va; cam.b += cam.vb; }
    else if (phase === 'fall') { cam.look[0] -= dx * 0.004; cam.look[1] = Math.max(-1.3, Math.min(1.3, cam.look[1] + dy * 0.004)); }
  }
  function up(e: PointerEvent) {
    if (!fingers.delete(e.pointerId)) return;
    if (e.type === 'pointerup' && moved < 6 && phase === 'orbit') { const h = under(e); if (h) knock(h); }
  }
  function zoom(k: number) { cam.to = 1 + Math.max(0.03, Math.min(27, (cam.to - 1) * k)); }
  function wheel(e: WheelEvent) { e.preventDefault(); if (phase === 'orbit') { touched = true; zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0022)); } }
  function key(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'm') return toggle();
    if (k === 'Escape' && (phase === 'fall' || phase === 'end')) return back();
    if (e.target instanceof HTMLElement && e.target.closest('button, a') && (k === ' ' || k === 'Enter')) return;
    if (k === 'f') return fall();
    if (k === 'p') { if (!e.repeat) press(); return; }
    if (k === 'Escape') return drop();
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
    if (d) { e.preventDefault(); if (phase === 'orbit') { cam.va = d[0] * 0.02; cam.vb = d[1] * 0.012; } else { cam.look[0] += d[0] * 0.12; cam.look[1] += d[1] * 0.08; } }
    if (k === '+' || k === '=') zoom(0.88);
    if (k === '-') zoom(1.14);
  }
  function toggle() { muted = !muted; sound?.mute(muted); }

  // ------------------------------------------------------------ frames
  function frame(dt: number) {
    if (!view || phase === 'load') return;
    clock += dt;
    if (phase === 'orbit') {
      dark = Math.min(1, dark + dt * 0.8);
      // time runs quicker while something's on its way in
      const busy = loose.some((q) => q && now - q.track.t0 < q.track.end * 0.1 + 14);
      // your second is longer than everyone else's down here, so the rest of the world speeds up
      const slow = Math.sqrt(1 - 1 / cam.r), pass = (dt * (open ? 5 : calm ? 0.7 : busy ? 3.2 : 1.5)) / Math.max(0.1, slow);
      now += pass;
      cam.r = 1 + Math.exp(Math.log(cam.r - 1) + Math.log((cam.to - 1) / (cam.r - 1)) * (1 - Math.exp(-dt * 2.2)));
      if (cam.r < 3) { visit.home += pass; visit.mine += pass * slow; visit.low = Math.min(visit.low, cam.r); }
      else if (cam.r > 6 && visit.low < 99) {
        if (visit.low < 1.35) say('Welcome back', `You were down there for ${time(visit.mine * SECONDS)}. Everyone else waited ${time(visit.home * SECONDS)}.`);
        visit = { mine: 0, home: 0, low: 99 };
      }
      if (tale && now > tale.at) { say(tale.text, tale.small); tale = null; }
      if (!fingers.size) { cam.a += cam.va + (touched || calm || open ? 0 : dt * 0.03); cam.b += cam.vb; const k = Math.exp(-dt * 4); cam.va *= k; cam.vb *= k; }
      cam.b = Math.max(-1.45, Math.min(1.45, cam.b));
      // too flat and there's nothing to see but an edge
      const x = place(), wideness = canvas.clientWidth / canvas.clientHeight;
      // right down at the edge the whole sky shrinks to a disc behind you, so turn round to face it
      const near = Math.max(0, Math.min(1, (1.95 - cam.r) / 0.8)), round = near * near * (3 - 2 * near);
      const off = Math.acos(Math.min(1, -(x[0] * GOAT[0] + x[1] * GOAT[1] + x[2] * GOAT[2]) / cam.r));
      if (off < 0.05 && cam.r > 6 && !goatSaid) { goatSaid = true; sound?.found(); say('You found the goat', 'It’s exactly behind the black hole, so its light comes round every side at once.'); }
      found += ((goatSaid ? 1 : 0) - found) * (1 - Math.exp(-dt * 1.5));
      eye = { x, u: view.still(x), axes: axes(x, (wideness > 1.1 ? -0.09 * Math.min(1, cam.r / 17) : 0) + Math.PI * round, wideness < 0.8 ? -0.03 : 0), t: now, tan: wideness < 1 ? 0.52 / Math.max(0.5, wideness) : 0.52 };
      reach = cam.r;
      hover = mouse && !fingers.size && !open && !shot ? under(mouse) : null;
      if (pointing !== !!hover) pointing = !!hover;
    } else if (phase === 'fall') {
      let r = Math.hypot(...me.x);
      // slowed right down near the middle, or you'd miss it
      let left = dt * 0.2 * Math.max(r, 0.3) ** 1.45 * (r > 1.1 ? 1.25 : 1);
      while (left > 0 && r > 0.03) {
        const h = Math.min(left, 0.012 * r ** 1.5);
        me = step(me, h); left -= h; mine += h;
        r = Math.hypot(...me.x);
      }
      now = me.t;
      if (r < 1 && !crossed) { crossed = true; sound?.cross(); say('That was the edge', 'Nothing happened. But every way out now leads further in.'); }
      if (r < 0.42 && !ringed) { ringed = true; say('That ring is everything', 'Nearly all the light still reaching you gets squeezed into a band around you.'); }
      // the best view in here is sideways
      const want = r < 1.75 ? 1 : 0;
      cam.turn += (want - cam.turn) * (1 - Math.exp(-dt * 0.85));
      const s = cam.turn * cam.turn * (3 - 2 * cam.turn);
      eye = { x: me.x, u: flow(me.x, me.p).u, axes: axes(me.x, cam.look[0] + 1.42 * s, cam.look[1] - 0.14 * s), t: now, tan: 0.62 / Math.min(1, Math.max(0.55, canvas.clientWidth / canvas.clientHeight)) };
      dark = r < 0.16 ? Math.max(0, (r - 0.035) / 0.125) : 1;
      hud = { mine: mine * SECONDS, home: (now - home0) * SECONDS, r, inside: r < 1 };
      if (r < 0.04) { phase = 'end'; dark = 0; sound?.stop(); label = { ...label, text: '' }; }
    }
    if (phase === 'end') dark = 0; else sound?.tick(dt, phase === 'fall' ? hud.r : cam.r, phase === 'fall');
    view.draw(eye, { gone, loose, hover, light: phase === 'orbit' ? Math.max(0.07, Math.min(1, (1 - 1 / cam.r) * 1.35) ** 1.5) : 1, glow: 1, fade: dark, goat: [GOAT, goatR], found, open }, calm ? 0 : clock);
    if (open && (++exposed > 420 || closing)) develop();
  }
  const time = (s: number) => { const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min ${String(Math.floor(s % 60)).padStart(2, '0')} s`; };

  onMount(() => {
    try { view = createRenderer(canvas, photos.length); } catch (e) { console.error(e); phase = 'broken'; return; }
    let scale = 1, slow = 0, n = 0, warm = 0, stop = false;
    const fit = () => view!.resize(scale);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    void Promise.all(photos.map(async (p, i) => { const im = new Image(); im.src = p.src; await im.decode().catch(() => {}); if (!stop && im.naturalWidth) view!.setPhoto(i, im, im.naturalWidth, im.naturalHeight); })).then(() => { if (!stop) { dark = 0; phase = 'orbit'; } });
    let held = false;
    if (import.meta.env.DEV) (window as any).hole = { frame, cam, fall, knock, hurl, bring, press, letGo, get tale() { return tale; }, pickAt: (x: number, y: number) => under({ clientX: x, clientY: y }), get phase() { return phase; }, get hud() { return $state.snapshot(hud); }, get now() { return now; }, get scale() { return scale; }, loose, set hold(v: boolean) { held = v; } };
    let raf = 0, was = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = (t - was) / 1000;
      was = t;
      if (!held) frame(Math.min(0.05, dt));
      // fewer rays for a machine that can't keep up
      if (phase !== 'load' && !open && dt < 0.2 && ++warm > 30) { slow += dt; if (++n === 40) { const a = slow / n; if (a > 0.0195 && scale > 0.18) { scale *= 0.7; fit(); } n = 0; slow = 0; } }
    };
    raf = requestAnimationFrame(loop);
    const hush = () => { if (document.hidden) void sound?.mute(true); else sound?.mute(muted); };
    canvas.addEventListener('wheel', wheel, { passive: false });
    const keyUp = (e: KeyboardEvent) => { if (e.key === 'p') letGo(); };
    addEventListener('keydown', key); addEventListener('keyup', keyUp); document.addEventListener('visibilitychange', hush);
    return () => { stop = true; cancelAnimationFrame(raf); ro.disconnect(); removeEventListener('keydown', key); removeEventListener('keyup', keyUp); document.removeEventListener('visibilitychange', hush); sound?.destroy(); view?.destroy(); };
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="room" class:point={pointing} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={() => (mouse = null)} ondragover={(e) => e.preventDefault()} ondrop={(e) => { e.preventDefault(); void bring(e.dataTransfer?.files[0]); }}>
  <canvas bind:this={canvas} aria-label="A black hole ringed by reels of film, each frame a photo by Jason"></canvas>
  {#if phase === 'orbit' || phase === 'load' || phase === 'broken'}
    <header class:quiet={(touched && reach < 12) || reach < 4.5}>
      <h1 aria-label="The Darkest Room"><span aria-hidden="true">The</span><span aria-hidden="true">{#each 'Darkest' as c, i}<i style:--w={150 - i * 16}>{c}</i>{/each}</span><span aria-hidden="true">{#each 'Room' as c, i}<i style:--w={150 - i * 30}>{c}</i>{/each}</span></h1>
      {#if phase === 'broken'}<p>This needs WebGL 2, and your browser isn’t offering it.</p>
      {:else if phase === 'load'}<p>Loading the film.</p>
      {:else}<p>A black hole with my photos in orbit. The light bends the way it really would.</p>{/if}
    </header>
    {#if phase === 'orbit'}
      {#if reach < 4}
        <dl>
          <div><dt>One hour here</dt><dd>{time(3600 / Math.sqrt(1 - 1 / reach))} at home</dd></div>
          <div><dt>Distance to the edge</dt><dd>{((reach - 1) * 12.7).toFixed(1)} million km</dd></div>
        </dl>
      {/if}
      <footer class:busy={!!shot} class:near={reach < 4}>
        <button class="go" onclick={fall}>Fall in</button>
        <button class="shutter" onpointerdown={press} onpointerup={letGo} onpointercancel={letGo} onpointerleave={letGo} oncontextmenu={(e) => e.preventDefault()} onclick={(e) => { if (!e.detail) { press(); letGo(); } }}>{open ? 'Shutter’s open' : 'Take a photo'}</button>
        <button onclick={() => picker.click()}>Bring your own</button>
        <input bind:this={picker} type="file" accept="image/*" hidden onchange={() => { void bring(picker.files?.[0]); picker.value = ''; }} />
        <p>{touch ? 'Drag to go round, pinch to get closer, tap a photo to knock it loose.' : 'Drag to go round, scroll to get closer, click a photo to knock it loose.'} Hold the shutter for a long exposure.</p>
      </footer>
      {#if shot}
        <div class="shot" class:held={!!grab} style:--x="{pull[0]}px" style:--y="{pull[1]}px">
          <img src={shot.url} alt={shot.mine ? 'Your picture, as a print' : 'The photo you just took of the black hole'} draggable="false" onpointerdown={printDown} onpointermove={printMove} onpointerup={printUp} onpointercancel={printUp} />
          <p>Flick it at the hole.{shot.mine ? ' It stays on your device.' : ''}</p>
          <div><button onclick={() => hurl(0.075, 0.14)}>Throw it in</button>{#if !shot.mine}<button onclick={save}>Save it</button>{/if}<button onclick={drop}>Bin it</button></div>
        </div>
      {/if}
    {/if}
  {:else if phase === 'fall'}
    <dl>
      <div><dt>Your watch</dt><dd>{time(hud.mine)}</dd></div>
      <div><dt>Distance to the edge</dt><dd>{hud.inside ? 'Behind you' : `${((hud.r - 1) * 12.7).toFixed(1)} million km`}</dd></div>
    </dl>
  {:else if phase === 'end'}
    <section class="end">
      <h2>Nobody knows what’s here.</h2>
      <p>You fell for {time(hud.mine)} by your own watch. This is where the equations stop working.</p>
      <button class="go" onclick={back}>Climb back out</button>
      <p class="aside">You couldn’t, really.</p>
    </section>
  {/if}
  {#if label.text && (phase === 'orbit' || phase === 'fall')}{#key label.id}<div class="label" aria-live="polite"><b>{label.text}</b>{#if label.small}<span>{label.small}</span>{/if}</div>{/key}{/if}
  <nav><button onclick={toggle}>{muted ? 'Sound off' : 'Sound on'}</button><a href="/">Leave</a></nav>
</div>

<style>
  .room { position: fixed; inset: 0; overflow: hidden; background: #000; color: #f3e6d3; font-family: 'Anybody', sans-serif; font-size: 1.0625rem; line-height: 1.4; touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab; }
  .room:active { cursor: grabbing; }
  .room.point { cursor: pointer; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  h1, h2, p, dl, dd { margin: 0; }
  header { position: absolute; left: clamp(1rem, 3vw, 2.5rem); top: clamp(1rem, 3vh, 2rem); pointer-events: none; transition: opacity 0.6s; text-shadow: 0 1px 12px #000a; }
  header.quiet { opacity: 0; }
  /* letters get pulled thin as they near the hole */
  h1 { font-size: clamp(2.3rem, min(6.4vw, 9.5vh), 5.2rem); font-weight: 800; line-height: 0.86; text-transform: uppercase; }
  h1 span { display: block; font-stretch: 150%; white-space: nowrap; }
  h1 i { font-style: normal; font-stretch: calc(var(--w) * 1%); }
  header p { margin-top: 0.9rem; max-width: 27ch; text-wrap: pretty; }
  footer { position: absolute; left: clamp(1rem, 3vw, 2.5rem); right: clamp(1rem, 3vw, 2.5rem); bottom: max(1.2rem, env(safe-area-inset-bottom)); display: flex; flex-wrap: wrap; align-items: center; gap: 0.7rem 1.4rem; pointer-events: none; }
  footer p { background: #000; padding: 0.35rem 0.75rem; }
  button, a { font: inherit; color: inherit; background: none; border: 0; padding: 0.5rem 0; cursor: pointer; text-decoration: underline; text-underline-offset: 0.25em; text-decoration-thickness: 1.5px; pointer-events: auto; }
  button:hover, a:hover { color: #ff9b52; }
  .go { background: #ff7a2e; color: #1a0a02; font-weight: 800; font-stretch: 125%; font-size: 1.2rem; text-decoration: none; padding: 0.7rem 1.3rem; }
  .go:hover { background: #ffa15f; color: #1a0a02; }
  :is(button, a):focus-visible { outline: 2px solid #ffd9b0; outline-offset: 4px; }
  nav { position: absolute; right: clamp(1rem, 3vw, 2.5rem); top: clamp(0.6rem, 2vh, 1.5rem); display: flex; gap: 1.3rem; text-shadow: 0 1px 8px #000; }
  dl { position: absolute; left: clamp(1rem, 3vw, 2.5rem); top: clamp(1rem, 3vh, 2rem); display: grid; gap: 0.8rem; text-shadow: 0 1px 10px #000; pointer-events: none; }
  dd { font-size: 1.7rem; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .label { position: absolute; left: 50%; bottom: 17vh; translate: -50% 0; width: min(38rem, 88vw); text-align: center; display: grid; gap: 0.35rem; pointer-events: none; text-shadow: 0 0 14px #000, 0 1px 3px #000; animation: label 7s both; text-wrap: balance; }
  .label b { font-size: clamp(1.2rem, 2.4vw, 1.7rem); font-weight: 800; line-height: 1.15; }
  @keyframes label { 0% { opacity: 0; } 6%, 85% { opacity: 1; } 100% { opacity: 0; } }
  .end { position: absolute; left: clamp(1rem, 8vw, 8rem); top: 50%; translate: 0 -50%; max-width: min(34rem, 86vw); display: grid; justify-items: start; gap: 1.1rem; }
  .end h2 { font-size: clamp(2.2rem, 6vw, 4.4rem); font-weight: 800; font-stretch: 75%; line-height: 0.95; text-wrap: balance; }
  .aside { color: #a89a88; }
  footer p { flex-basis: 100%; max-width: max-content; box-sizing: border-box; order: -1; margin-bottom: 0.2rem; }
  .shutter { min-width: 7.6em; text-align: left; }
  footer:is(.busy, .near) p { display: none; }
  .shot { position: absolute; right: clamp(1rem, 4vw, 3.5rem); bottom: clamp(1.4rem, 5vh, 3rem); width: min(19rem, 62vw); display: grid; gap: 0.3rem; animation: rise 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.1); }
  .shot img { display: block; width: 100%; box-sizing: border-box; border: 0.7rem solid #f6efe2; border-bottom-width: 1.9rem; background: #f6efe2; box-shadow: 0 0.8rem 2rem #000c; rotate: -2.5deg; translate: var(--x) var(--y); transition: translate 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.2); cursor: grab; touch-action: none; }
  .shot.held img { transition: none; cursor: grabbing; }
  .shot p { margin-top: 0.5rem; text-shadow: 0 1px 6px #000; }
  .shot div { display: flex; flex-wrap: wrap; gap: 0 1.1rem; text-shadow: 0 1px 6px #000; }
  @keyframes rise { from { transform: translateY(120%); } }
  @media (prefers-reduced-motion: reduce) { .shot { animation: none; } .shot img { transition: none; } }
  @media (max-width: 640px) {
    footer { gap: 0.2rem 1.1rem; }
    footer.busy { display: none; }
    .shot { left: 0; right: 0; margin: 0 auto; } header { top: 3.6rem; } dl { top: 3.6rem; } footer p { font-size: 0.95rem; } }
</style>
