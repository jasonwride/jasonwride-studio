<script lang="ts">
    // Twelve Frames: a walkable world you photograph. The engine is in ./twelve; this is the interface.
    import { onMount, tick } from 'svelte';
    import { fade } from 'svelte/transition';
    import { createEngine, LENSES, STOPS, SHUTTERS, STOCKS, type Engine, type Hud, type Shot, type SubjectId } from './twelve/engine';
    import { createAudio, type Audio } from './twelve/audio';
    import type { World } from './twelve/terrain';
    import type { Species } from './twelve/geometry';
    import type { Project } from '../../data/about';
    import type { Lake } from '../../lib/lake';
    import { isWinter } from '../../lib/season';

    interface Props {
        reel: string[];
        tree: Species;
        traits: { id: string; title: string }[];
        projects: Project[];
        bio: { name: string; short: string; where: string; camera: string; lens: string };
        email: string;
        /** show a way back to the homepage */
        leave?: boolean;
        /** a still of the opening view, to look at while the real one is built */
        lake?: Lake;
    }
    let { reel, tree, traits, projects, bio, email, leave = false, lake }: Props = $props();
    const still = lake?.[isWinter() ? 'winter' : 'autumn'].full;

    const proj = (id: string) => projects.find((p) => p.id === id)!;
    const ROLL = 12;
    interface Item { id: SubjectId; name: string; hint: string; title: string; text: string; href?: string; link?: string }
    const LIST: Item[] = [
        { id: 'mailbox', name: 'The mailbox', hint: 'right in front of you', title: 'Say hi', text: `The flag is up. Write to me at ${email}.`, href: `mailto:${email}`, link: 'Email me' },
        { id: 'tree', name: 'The Tree of Life', hint: 'on the island', title: proj('tree').name, text: `${proj('tree').blurb} This one is grown from the same data: every limb is a lineage and every spray of leaves is a species.`, href: proj('tree').href, link: 'Open the real one' },
        { id: 'drivein', name: 'The drive-in', hint: 'west shore, across the road', title: 'Now showing: my photos', text: `Portraits, friends and weather, shot on a ${bio.camera}. The reel changes every seven seconds.`, href: '/photos', link: 'See all the photos' },
        { id: 'cabin', name: 'The cabin', hint: 'east shore, end of the dock', title: proj('rag').name, text: `${proj('rag').blurb} The lights are on and nobody's data leaves the house.`, href: proj('rag').href, link: 'See the code' },
        { id: 'letter', name: 'The J on the hill', hint: 'try the 56mm', title: bio.name, text: `${bio.short} I'm from ${bio.where}, and in Utah we put giant letters on our mountains.` },
        { id: 'balloon', name: 'The balloon', hint: 'look up', title: proj('studio').name, text: `${proj('studio').blurb} Kept in the air by the usual method.`, href: proj('studio').href, link: 'See the code' },
        { id: 'goat', name: 'The goat', hint: 'somewhere north-west', title: 'You found the goat', text: 'It was already looking at you. There is a real one in my photos too.', href: '/photos', link: 'Find the real goat' },
        { id: 'lights', name: 'Light trails', hint: 'the car, after dark, 1s or longer', title: 'Light trails', text: 'The car kept driving while the shutter was open, so its lights drew the road for you.' },
        { id: 'trails', name: 'Star trails', hint: 'clear night, 20 minutes or longer', title: 'Star trails', text: 'Those arcs are the Earth turning. The star that stayed put is Polaris, and the bright ones are plotted where they really sit over Santaquin.' }
    ];

    let canvas = $state<HTMLCanvasElement>();
    let phase = $state<'loading' | 'title' | 'walk' | 'failed'>('loading');
    let loading = $state({ label: 'Loading film', p: 0 });
    let raised = $state(false);
    let exposing = $state<{ p: number; n: number } | null>(null);
    let hud = $state<Hud | null>(null);
    let set = $state({ lens: 1, stop: 3, shutter: 0, stock: 0 });
    let shots = $state<Shot[]>([]);
    let viewing = $state<number | null>(null);
    let sheet = $state(false);
    let plain = $state(false);
    let listOpen = $state(true);
    let winter = $state(false);
    let muted = $state(false);
    let held = $state(false);
    let touch = $state(false);
    let error = $state('');
    let stick = $state({ x: 0, y: 0 });

    let engine: Engine | undefined;
    let audio: Audio | undefined;

    const found = $derived(new Set(shots.flatMap((s) => s.subjects)));
    const left = $derived(ROLL - shots.length);
    const overlay = $derived(viewing !== null || sheet || plain);

    const clock = (h: number) => {
        const m = Math.floor((h % 1) * 60);
        const x = Math.floor(h);
        return `${((x + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${x < 12 ? 'am' : 'pm'}`;
    };
    const metres = (d: number) => (d > 900 ? '∞' : d < 10 ? `${d.toFixed(1)} m` : `${Math.round(d)} m`);
    const nameOf = (id: SubjectId) => LIST.find((l) => l.id === id)!.name;

    $effect(() => {
        // read the dials before checking for the engine, or Svelte never tracks them
        const dials = { ...set };
        if (engine) Object.assign(engine.st.settings, dials);
    });
    $effect(() => {
        const stop = overlay;
        engine?.pause(stop);
    });

    onMount(() => {
        touch = matchMedia('(pointer: coarse)').matches;
        listOpen = innerWidth > 760;
        winter = isWinter();
        const worker = new Worker(new URL('./twelve/world.worker.ts', import.meta.url), { type: 'module' });
        let gone = false;
        const fail = (e: unknown) => {
            console.error(e);
            error = e instanceof Error ? e.message.split('\n')[0] : String(e);
            phase = 'failed';
        };
        worker.onerror = (e) => fail(e.message || 'The landscape generator stopped');
        worker.onmessage = async (e: MessageEvent<{ label?: string; p?: number; world?: World }>) => {
            if (gone) return;
            if (!e.data.world) {
                loading = { label: e.data.label!, p: e.data.p! };
                return;
            }
            worker.terminate();
            loading = { label: 'Planting grass', p: 1 };
            await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
            await new Promise((r) => setTimeout(r, 30));
            if (gone) return;
            try {
                engine = createEngine(canvas!, e.data.world, { photos: reel, tree, traits: traits.map((t) => t.id), winter, onError: fail });
                engine.onHud = (h) => (hud = h);
                engine.onStep = () => audio?.step(engine!.onRoad);
                phase = 'title';
                if (import.meta.env.DEV) (window as unknown as { __twelve: Engine }).__twelve = engine;
            } catch (err) {
                fail(err);
            }
        };
        const amb = setInterval(() => engine && audio?.ambience(engine.night, engine.waterNear, winter), 400);
        return () => {
            gone = true;
            worker.terminate();
            clearInterval(amb);
            engine?.destroy();
            audio?.destroy();
            shots.forEach((s) => URL.revokeObjectURL(s.url));
        };
    });

    function begin() {
        phase = 'walk';
        engine!.st.title = false;
        try {
            audio ??= createAudio();
            audio.resume();
        } catch {
            /* no sound, no problem */
        }
        canvas?.focus();
    }
    function raise(on = !raised) {
        if (phase !== 'walk' || exposing || (on && left <= 0)) return;
        raised = on;
        engine!.raise(on);
        audio?.tick();
    }
    function step(k: keyof typeof set, d: number) {
        const n = { lens: LENSES.length, stop: STOPS.length, shutter: SHUTTERS.length, stock: STOCKS.length }[k];
        let v = set[k] + d;
        if (k === 'lens' || k === 'stock') v = (v + n) % n;
        v = Math.min(n - 1, Math.max(0, v));
        if (k === 'stop' && STOPS[v] < LENSES[set.lens].min) return;
        if (v === set[k]) return;
        set[k] = v;
        if (k === 'lens') while (STOPS[set.stop] < LENSES[v].min) set.stop++;
        audio?.tick();
    }
    function hold() {
        held = !held;
        engine!.st.focusHeld = held;
        audio?.tick();
    }
    async function fire() {
        if (!raised || exposing || left <= 0 || !engine) return;
        exposing = { p: 0, n: 1 };
        audio?.open();
        try {
            const s = await engine.shoot((p, n) => (exposing = { p, n }));
            audio?.close();
            shots.push(s);
            viewing = shots.length - 1;
            raised = false;
            engine.raise(false);
            held = engine.st.focusHeld = false;
            if (left <= 0) sheetAfter = true;
        } catch (e) {
            console.error(e);
        } finally {
            exposing = null;
        }
    }
    let sheetAfter = false;
    function closeShot() {
        viewing = null;
        if (sheetAfter) {
            sheetAfter = false;
            sheet = true;
        }
        canvas?.focus();
    }
    function walkTo(id: SubjectId) {
        engine!.goTo(id);
        set = { ...engine!.st.settings };
        while (STOPS[set.stop] < LENSES[set.lens].min) set.stop++;
        held = false;
        if (innerWidth < 760) listOpen = false;
        canvas?.focus();
    }
    function newRoll() {
        shots.forEach((s) => URL.revokeObjectURL(s.url));
        shots = [];
        sheet = false;
    }
    function season() {
        winter = !winter;
        engine!.setSnow(winter);
    }

    // ------------------------------------------------------------ input
    let drag: { id: number; x: number; y: number; moved: number } | null = null;
    function down(e: PointerEvent) {
        if (phase !== 'walk' || exposing) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
        canvas!.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
        if (!drag || drag.id !== e.pointerId) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.x = e.clientX;
        drag.y = e.clientY;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        // dragging pulls the view, like grabbing the scene
        engine!.look(-dx * (touch ? 1.7 : 1.25), -dy * (touch ? 1.7 : 1.25));
    }
    function up(e: PointerEvent) {
        if (!drag || drag.id !== e.pointerId) return;
        const tap = drag.moved < 5;
        drag = null;
        if (tap && raised && !touch) fire();
    }
    let wheel = 0;
    function onWheel(e: WheelEvent) {
        if (!raised || exposing) return;
        e.preventDefault();
        wheel += e.deltaY;
        if (Math.abs(wheel) > 50) {
            step('stop', wheel > 0 ? 1 : -1);
            wheel = 0;
        }
    }
    const MOVE: Record<string, string> = { arrowup: 'w', arrowdown: 's', w: 'w', a: 'a', s: 's', d: 'd', shift: 'shift' };
    function key(e: KeyboardEvent, on: boolean) {
        const t = e.target as HTMLElement;
        const k = e.key.toLowerCase();
        if (!on) {
            if (MOVE[k]) engine?.st.keys.delete(MOVE[k]);
            if (k === 'arrowleft' || k === 'arrowright') turning = 0;
            return;
        }
        if (k === 'escape') {
            if (viewing !== null) closeShot();
            else if (sheet) sheet = false;
            else if (plain) plain = false;
            else if (raised) raise(false);
            return;
        }
        if (phase !== 'walk' || overlay || exposing || e.metaKey || e.ctrlKey || e.altKey || t.tagName === 'INPUT') return;
        // let focused buttons keep Space and Enter
        if ((k === ' ' || k === 'enter') && t.tagName === 'BUTTON') return;
        if (MOVE[k]) engine!.st.keys.add(MOVE[k]);
        else if (k === 'arrowleft' || k === 'arrowright') turn(k === 'arrowleft' ? -1 : 1);
        else if (k === ' ') raise();
        else if (k === 'enter') fire();
        else if (k === 'f' && raised) hold();
        else if (k === 'c') sheet = true;
        else if (k === 'l') listOpen = !listOpen;
        else if (k === '[') step('shutter', -1);
        else if (k === ']') step('shutter', 1);
        else if (k === 'r') step('stock', 1);
        else if ('123'.includes(k)) step('lens', Number(k) - 1 - set.lens);
        else return;
        e.preventDefault();
    }
    let turning = 0;
    function turn(d: number) {
        const go = turning === 0;
        turning = d;
        const f = () => {
            if (!turning || !engine) return;
            engine.look(turning * 9, 0);
            requestAnimationFrame(f);
        };
        if (go) f();
    }
    function stickMove(e: PointerEvent) {
        const el = e.currentTarget as HTMLElement;
        if (e.type === 'pointerdown') el.setPointerCapture(e.pointerId);
        else if (!el.hasPointerCapture(e.pointerId)) return;
        const r = el.getBoundingClientRect();
        let x = ((e.clientX - r.left) / r.width) * 2 - 1, y = ((e.clientY - r.top) / r.height) * 2 - 1;
        const l = Math.max(1, Math.hypot(x, y));
        stick = { x: x / l, y: y / l };
        engine!.st.stick = [stick.x * 1.6, -stick.y * 1.6];
    }
    function stickEnd() {
        stick = { x: 0, y: 0 };
        if (engine) engine.st.stick = [0, 0];
    }

    async function saveSheet() {
        const c = document.createElement('canvas');
        const w = 560, h = 373, gx = 34, gy = 96;
        c.width = 4 * (w + gx) + gx;
        c.height = 3 * (h + gy) + 60;
        const x = c.getContext('2d')!;
        x.fillStyle = '#12100e';
        x.fillRect(0, 0, c.width, c.height);
        x.font = '500 20px "IBM Plex Mono", monospace';
        for (let i = 0; i < ROLL; i++) {
            const px = gx + (i % 4) * (w + gx), py = 60 + Math.floor(i / 4) * (h + gy);
            x.fillStyle = '#2a2521';
            for (let k = 0; k < 15; k++) for (const y of [py - 34, py + h + 14]) x.fillRect(px + 6 + k * 37.5, y, 22, 15);
            x.fillStyle = '#0a0908';
            x.fillRect(px, py, w, h);
            if (shots[i]) {
                const im = new Image();
                im.src = shots[i].url;
                await im.decode();
                x.drawImage(im, px, py, w, h);
            }
            x.fillStyle = '#e8a33d';
            x.fillText(`${i + 1}   JASONWRIDE.STUDIO`, px + 4, py + h + 48);
        }
        const a = document.createElement('a');
        a.href = c.toDataURL('image/jpeg', 0.9);
        a.download = 'twelve-frames-contact-sheet.jpg';
        a.click();
    }
    function modal(el: HTMLElement) {
        const before = document.activeElement as HTMLElement | null;
        tick().then(() => (el.querySelector('[data-first]') as HTMLElement | null)?.focus({ preventScroll: true }));
        const trap = (e: KeyboardEvent) => {
            if (e.key !== 'Tab') return;
            const f = [...el.querySelectorAll<HTMLElement>('a[href],button:not([disabled])')];
            if (!f.length) return;
            const edge = e.shiftKey ? f[0] : f[f.length - 1];
            if (document.activeElement === edge) {
                e.preventDefault();
                (e.shiftKey ? f[f.length - 1] : f[0]).focus();
            }
        };
        el.addEventListener('keydown', trap);
        return { destroy: () => { el.removeEventListener('keydown', trap); before?.isConnected && before.focus(); } };
    }
    function advice(s: Shot) {
        if (s.under > 1) return `About ${Math.round(s.under)} stops too dark. A slower shutter would have helped.`;
        if (s.nd > 6) return `The camera added a ${s.nd}-stop ND filter so ${s.shutter} wouldn't blow out.`;
        if (s.iso >= 6400) return `ISO ${s.iso}, so there's grain. A slower shutter or wider aperture would clean it up.`;
        return `Focused at ${metres(s.focus)}, averaged from ${s.samples} separate renders.`;
    }
    const sunNote = $derived.by(() => {
        if (!hud || !engine) return '';
        const d = engine.sunset - hud.hour;
        if (hud.sun < -11) return 'full dark';
        if (hud.sun < -0.8) return hud.hour > 12 ? 'dusk' : 'first light';
        if (d > 0 && d < 1.5) return `sunset in ${Math.max(1, Math.round(d * 60))} min`;
        return hud.hour < 12 ? 'morning' : 'afternoon';
    });
</script>

<svelte:window onkeydown={(e) => key(e, true)} onkeyup={(e) => key(e, false)} onblur={() => { engine?.st.keys.clear(); turning = 0; }} />

<div class="world" class:raised>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <canvas
        bind:this={canvas}
        tabindex="0"
        aria-label="A mountain lake you can walk around. Every subject is also on the shot list, and as plain text."
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={() => (drag = null)}
        onwheel={onWheel}
    ></canvas>

    {#if leave && !raised && !exposing}<a class="leave" href="/">Leave</a>{/if}

    {#if still && phase === 'loading'}<div class="still" style:background-image={`url("${still}")`} out:fade={{ duration: 900 }}></div>{/if}
    {#if phase === 'loading'}
        <div class="loading" class:lit={!!still} role="status">
            <p>{loading.label}</p>
            <div class="bar"><i style:transform={`scaleX(${loading.p})`}></i></div>
        </div>
    {/if}

    {#if phase === 'title'}
        <section class="title">
            <h1>Twelve<br />Frames</h1>
            <div class="slip">
                <p>
                    My portfolio is somewhere around this lake. You have a {bio.camera}, three lenses, one roll of film and
                    whatever light is left.
                </p>
                <div class="go">
                    <button class="ink" onclick={begin}>Load the film</button>
                    <button class="link" onclick={() => (plain = true)}>Just read it instead</button>
                </div>
            </div>
        </section>
    {/if}

    {#if phase === 'walk' && hud}
        {#if raised || exposing}
            <div class="finder" style={`left:${hud.frame.x}px;top:${hud.frame.y}px;width:${hud.frame.w}px;height:${hud.frame.h}px`}>
                {#if !exposing}
                    <i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i>
                    <span class="af" class:held><b>{metres(hud.focus)}{held ? ' held' : ''}</b></span>
                    {#if hud.inFrame.length}
                        <p class="tags">{hud.inFrame.map(nameOf).join(', ')}</p>
                    {/if}
                {/if}
            </div>
            <div class="controls" style={`top:${hud.frame.y + hud.frame.h}px`} inert={!!exposing}>
                {#if exposing}
                    <p class="readout wide" role="status">
                        Shutter open. {exposing.p} of {exposing.n} exposures
                        <span class="bar"><i style:transform={`scaleX(${exposing.p / exposing.n})`}></i></span>
                    </p>
                {:else}
                    <p class="readout">
                        <span>{hud.shutter}</span><span>f/{Math.max(STOPS[set.stop], LENSES[set.lens].min)}</span><span>ISO {hud.iso}</span>
                        {#if hud.nd}<span>ND {hud.nd}</span>{/if}
                        {#if hud.under}<span class="warn">{hud.under.toFixed(0)} stops under. Slow the shutter down</span>{/if}
                    </p>
                    <div class="dials">
                        {#each [['lens', 'Lens', `${LENSES[set.lens].mm}mm`], ['stop', 'Aperture', `f/${Math.max(STOPS[set.stop], LENSES[set.lens].min)}`], ['shutter', 'Shutter', SHUTTERS[set.shutter].label], ['stock', 'Film', STOCKS[set.stock]]] as [k, label, v] (k)}
                            <div class="dial {k}">
                                <button aria-label={`${label}: previous`} onclick={() => step(k as keyof typeof set, -1)}>‹</button>
                                <span><small>{label}</small>{v}</span>
                                <button aria-label={`${label}: next`} onclick={() => step(k as keyof typeof set, 1)}>›</button>
                            </div>
                        {/each}
                        <button class="hold" aria-pressed={held} onclick={hold}>Hold focus</button>
                        <button class="release" onclick={fire}>Take it</button>
                        <button class="lower" onclick={() => raise(false)}>Lower camera</button>
                    </div>
                {/if}
            </div>
        {:else}
            <aside class="card" class:shut={!listOpen}>
                <button class="tab" aria-expanded={listOpen} onclick={() => (listOpen = !listOpen)}>
                    <span>Shot list</span><span>{found.size}/{LIST.length}</span>
                </button>
                {#if listOpen}
                    <ol>
                        {#each LIST as l (l.id)}
                            <li class:got={found.has(l.id)}>
                                <button onclick={() => walkTo(l.id)} title={`Take me to a good spot for ${l.name.toLowerCase()}`}>
                                    <b>{l.name}</b><small>{found.has(l.id) ? 'got it' : l.hint}</small>
                                </button>
                            </li>
                        {/each}
                    </ol>
                    <p>Click one to skip the walk.</p>
                {/if}
            </aside>

            <div class="deck">
                <div class="time">
                    <label for="hour"><b>{clock(hud.hour)}</b> {sunNote}</label>
                    <input id="hour" type="range" min="0" max="24" step="0.02" value={hud.hour} oninput={(e) => engine!.setHour(Number(e.currentTarget.value) % 24)} />
                </div>
                <button onclick={season}>{winter ? 'Winter' : 'Autumn'}</button>
                <button aria-pressed={muted} onclick={() => { muted = !muted; audio?.mute(muted); }}>{muted ? 'Sound off' : 'Sound on'}</button>
                <button onclick={() => (sheet = true)}>Contact sheet</button>
                {#if left > 0}
                    <button class="ink up" onclick={() => raise(true)}><span class="count">{left}</span> Raise the camera</button>
                {:else}
                    <button class="ink up" onclick={newRoll}>Load another roll</button>
                {/if}
            </div>
            {#if !touch}
                <p class="keys"><kbd>W A S D</kbd> walk <kbd>shift</kbd> run <kbd>drag</kbd> look <kbd>space</kbd> camera</p>
            {:else}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="stick" onpointerdown={stickMove} onpointermove={stickMove} onpointerup={stickEnd} onpointercancel={stickEnd}>
                    <i style:transform={`translate(${stick.x * 34}px, ${stick.y * 34}px)`}></i>
                </div>
            {/if}
        {/if}
    {/if}

    {#if viewing !== null && shots[viewing]}
        {@const s = shots[viewing]}
        {@const items = LIST.filter((l) => s.subjects.includes(l.id))}
        <div class="table" role="dialog" aria-modal="true" aria-label={`Frame ${viewing + 1}`} use:modal>
            <figure class="print" style:--tilt={`${((viewing * 37) % 5) * 0.5 - 1}deg`}>
                <img src={s.url} alt={items.length ? `Your photo of ${items.map((i) => i.name.toLowerCase()).join(' and ')}` : 'Your photo of the valley'} />
                <figcaption>
                    <span>No. {viewing + 1}</span>
                    <span>{s.lens}, f/{s.f}, {s.shutter}, ISO {s.iso}</span>
                    <span>{clock(s.hour)}</span>
                </figcaption>
            </figure>
            <div class="notes">
                {#each items as i (i.id)}
                    <article>
                        <h2>{i.title}</h2>
                        <p>{i.text}</p>
                        {#if i.href}<a href={i.href} target={i.href.startsWith('mailto') ? undefined : '_blank'} rel="noopener">{i.link}</a>{/if}
                    </article>
                {:else}
                    <article>
                        <h2>Just a nice picture</h2>
                        <p>Nothing from the shot list in this one. Those are allowed.</p>
                    </article>
                {/each}
                <p class="tech">{advice(s)}</p>
                <div class="go">
                    <button class="ink" data-first onclick={closeShot}>{sheet ? 'Back to the sheet' : left > 0 ? `Keep walking, ${left} left` : 'See the roll'}</button>
                    <a class="link" href={s.url} download={`twelve-frames-${viewing + 1}.jpg`}>Save it</a>
                </div>
            </div>
        </div>
    {:else if sheet}
        <div class="table dark" role="dialog" aria-modal="true" aria-label="Contact sheet" use:modal>
            <div class="sheet">
                <header>
                    <h2>{left > 0 ? `${shots.length} of ${ROLL} frames` : 'That was the roll'}</h2>
                    <p>{found.size === LIST.length ? 'You got every shot on the list.' : `${found.size} of ${LIST.length} on the shot list.`}</p>
                </header>
                <ol class="film">
                    {#each Array(ROLL) as _, i (i)}
                        <li>
                            {#if shots[i]}
                                <button onclick={() => (viewing = i)} aria-label={`Look at frame ${i + 1}`} class:circled={shots[i].subjects.length > 0}><img src={shots[i].url} alt="" /></button>
                            {:else}<span class="blank"></span>{/if}
                            <small>{i + 1}<i>{shots[i] ? shots[i].subjects.map(nameOf).join(', ') : ''}</i></small>
                        </li>
                    {/each}
                </ol>
                <div class="go">
                    <button class="ink" data-first onclick={() => (sheet = false)}>Back to the lake</button>
                    {#if shots.length}
                        <button class="link" onclick={saveSheet}>Save the sheet</button>
                        <button class="link" onclick={newRoll}>Load a new roll</button>
                    {/if}
                </div>
            </div>
        </div>
    {/if}

    {#if plain || phase === 'failed'}
        <div class="table paper" role="dialog" aria-modal="true" aria-label="The portfolio as text" use:modal>
            <div class="plain">
                <h2>{bio.name}</h2>
                {#if phase === 'failed'}
                    <p class="tech">This browser couldn't draw the lake ({error}). Here is everything that was hidden around it.</p>
                {/if}
                <p>{bio.short}</p>
                {#each projects as p (p.id)}
                    <article>
                        <h3>{p.name}</h3>
                        <p>{p.blurb}</p>
                        {#if p.href}<a href={p.href}>{p.href.replace('https://', '')}</a>{/if}
                    </article>
                {/each}
                <article>
                    <h3>Photos</h3>
                    <p>Shot on a {bio.camera} with a {bio.lens}.</p>
                    <a href="/photos">All the photos</a>
                </article>
                <article>
                    <h3>Say hi</h3>
                    <a href={`mailto:${email}`}>{email}</a>
                </article>
                {#if phase !== 'failed'}<button class="ink" data-first onclick={() => (plain = false)}>Back to the lake</button>{/if}
            </div>
        </div>
    {/if}
</div>

<style>
    .world {
        --paper: #f2eee5;
        --ink: #171513;
        --soft: #59544b;
        --red: #c23a17;
        --amber: #e8a33d;
        position: fixed;
        inset: 0;
        background: #0c0b0a;
        color: var(--paper);
        font: 500 15px/1.45 'Archivo', system-ui, sans-serif;
        overflow: hidden;
        user-select: none;
        -webkit-user-select: none;
    }
    canvas { width: 100%; height: 100%; display: block; touch-action: none; cursor: grab; outline: none; }
    canvas:active { cursor: grabbing; }
    .raised canvas { cursor: crosshair; }
    button, a { font: inherit; color: inherit; }
    button { background: none; border: 0; cursor: pointer; }
    :focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }
    small, .readout, kbd, figcaption, .tech, .keys { font-family: 'IBM Plex Mono', ui-monospace, monospace; }

    .ink { background: var(--red); color: #fff; padding: 0.75rem 1.15rem; font-weight: 700; }
    .ink:hover { background: #a22f11; }
    .link { text-decoration: underline; text-underline-offset: 3px; padding: 0.6rem 0; }
    .link:hover { text-decoration-thickness: 2px; }
    .go { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1.4rem; }
    .bar { display: block; height: 3px; background: rgba(242, 238, 229, 0.2); overflow: hidden; }
    .bar i { display: block; height: 100%; background: var(--amber); transform-origin: left; }

    .leave { position: absolute; left: 0.75rem; top: 0.75rem; z-index: 1; padding: 0.6rem 0.95rem; background: rgba(23, 21, 19, 0.82); text-decoration: none; }
    .leave:hover { background: #171513; color: var(--amber); }

    .loading { position: absolute; left: 6vw; bottom: 9vh; width: min(22rem, 80vw); }
    .still { position: absolute; inset: 0; background: center / cover; pointer-events: none; }
    .loading.lit { text-shadow: 0 1px 8px rgba(0, 0, 0, 0.7); }
    .loading p { font-size: 1.25rem; margin-bottom: 0.7rem; }

    /* ------------------------------------------------ title */
    .title { position: absolute; inset: auto 0 0 0; padding: 0 5vw 7vh; display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 2rem; pointer-events: none; }
    .title h1 {
        font-size: clamp(4.4rem, 15.5vw, 14rem);
        font-weight: 900;
        font-stretch: 62%;
        line-height: 0.78;
        letter-spacing: -0.015em;
        text-transform: uppercase;
        color: var(--paper);
        animation: rise 1.4s cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    .slip { pointer-events: auto; background: var(--paper); color: var(--ink); width: min(23rem, 100%); padding: 1.3rem 1.4rem 1.1rem; animation: rise 1.4s 0.15s cubic-bezier(0.16, 1, 0.3, 1) both; }
    .slip p { font-size: 1.08rem; margin-bottom: 1rem; }
    @keyframes rise { from { transform: translateY(40px); opacity: 0; } }

    /* ------------------------------------------------ walking */
    .card { position: absolute; top: 0.75rem; right: 0.75rem; width: 15.5rem; background: var(--paper); color: var(--ink); }
    .card.shut { width: auto; }
    .tab { display: flex; justify-content: space-between; gap: 1.2rem; width: 100%; padding: 0.55rem 0.8rem; font-weight: 800; border-bottom: 2px solid var(--ink); }
    .card.shut .tab { border: 0; }
    .card ol { list-style: none; }
    .card li { border-bottom: 1px solid rgba(23, 21, 19, 0.2); }
    .card li button { display: block; width: 100%; text-align: left; padding: 0.38rem 0.8rem; }
    .card li button:hover { background: var(--ink); color: var(--paper); }
    .card li b { font-weight: 650; display: inline-block; position: relative; }
    .card li small { display: block; font-size: 0.72rem; line-height: 1.3; opacity: 0.72; }
    .got b::after { content: ''; position: absolute; inset: -0.1em -0.5em -0.15em -0.45em; border: 2px solid var(--red); border-radius: 52% 48% 55% 45% / 60% 45% 55% 40%; transform: rotate(-2deg); }
    .got small { color: var(--red); opacity: 1 !important; }
    .card > p { font-size: 0.8rem; color: var(--soft); padding: 0.45rem 0.8rem; }

    .deck { position: absolute; right: 0.75rem; bottom: 0.75rem; left: 0.75rem; display: flex; align-items: stretch; justify-content: flex-end; gap: 1px; }
    .deck > button:not(.ink), .time { background: rgba(23, 21, 19, 0.82); padding: 0.6rem 0.95rem; }
    .deck > button:not(.ink):hover { background: #171513; color: var(--amber); }
    .time { display: flex; align-items: center; gap: 0.9rem; }
    .time label { white-space: nowrap; font-variant-numeric: tabular-nums; min-width: 12.2rem; }
    input[type='range'] { appearance: none; -webkit-appearance: none; width: 11rem; height: 22px; background: linear-gradient(90deg, #0d1424 0 22%, #c56a3a 28%, #8fb4d0 38% 62%, #e08b3e 71%, #3a2c55 77%, #0d1424 84%) center / 100% 5px no-repeat; cursor: pointer; }
    input::-webkit-slider-thumb { -webkit-appearance: none; width: 8px; height: 22px; background: var(--paper); }
    input::-moz-range-thumb { width: 8px; height: 22px; background: var(--paper); border: 0; border-radius: 0; }
    .up { display: flex; align-items: center; gap: 0.7rem; }
    .count { font-family: 'IBM Plex Mono', monospace; background: #171513; padding: 0.05rem 0.45rem; min-width: 2.1rem; text-align: center; }
    .keys { position: absolute; left: 0.75rem; bottom: 4.4rem; right: 0.75rem; text-align: right; font-size: 0.78rem; text-shadow: 0 1px 5px rgba(0, 0, 0, 0.8); pointer-events: none; }
    kbd { font-size: inherit; color: var(--amber); margin-left: 0.8rem; }
    .stick { position: absolute; left: 1rem; bottom: 9.5rem; width: 108px; height: 108px; border: 2px solid rgba(242, 238, 229, 0.6); border-radius: 50%; touch-action: none; display: grid; place-items: center; }
    .stick i { width: 40px; height: 40px; border-radius: 50%; background: var(--paper); pointer-events: none; }

    /* ------------------------------------------------ viewfinder */
    .finder { position: absolute; box-shadow: 0 0 0 200vmax #0b0a09; pointer-events: none; }
    .c { position: absolute; width: 26px; height: 26px; border: 0 solid rgba(242, 238, 229, 0.75); }
    .tl { left: 4%; top: 5%; border-width: 1.5px 0 0 1.5px; }
    .tr { right: 4%; top: 5%; border-width: 1.5px 1.5px 0 0; }
    .bl { left: 4%; bottom: 5%; border-width: 0 0 1.5px 1.5px; }
    .br { right: 4%; bottom: 5%; border-width: 0 1.5px 1.5px 0; }
    .af { position: absolute; left: 50%; top: 50%; width: 46px; height: 32px; margin: -16px 0 0 -23px; border: 1.5px solid #fff; mix-blend-mode: normal; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25); }
    .af.held { border-color: var(--amber); }
    .af b { position: absolute; top: 100%; left: 50%; transform: translate(-50%, 5px); font: 500 12px 'IBM Plex Mono', monospace; white-space: nowrap; text-shadow: 0 0 4px #000; }
    .tags { position: absolute; left: 5.4%; bottom: 7%; font-weight: 700; font-size: 1.05rem; text-shadow: 0 1px 6px rgba(0, 0, 0, 0.75); }
    .controls { position: absolute; left: 0; right: 0; padding: 0.5rem 0.75rem; display: grid; justify-items: center; gap: 0.5rem; }
    .readout { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 1.6rem; color: #9fe0b0; font-size: 0.95rem; }
    .readout.wide { display: grid; gap: 0.6rem; width: min(26rem, 90vw); text-align: center; font-variant-numeric: tabular-nums; }
    .warn { color: #ff8f6b; }
    .dials { display: flex; flex-wrap: wrap; justify-content: center; align-items: stretch; gap: 1px; }
    .dial { display: flex; align-items: center; background: #1f1c19; }
    .dial span { width: 6.2rem; text-align: center; font-weight: 700; line-height: 1.2; }
    .dial.stock span { width: 9rem; }
    .dial small { display: block; font-size: 0.68rem; font-weight: 500; color: #a69e90; }
    .dial button { padding: 0.6rem 0.75rem; font-size: 1.2rem; }
    .dials button:hover { color: var(--amber); }
    .hold, .lower { background: #1f1c19; padding: 0 0.95rem; min-height: 44px; }
    .hold[aria-pressed='true'] { color: var(--amber); }
    .release { background: var(--red); color: #fff; font-weight: 800; padding: 0 1.5rem; min-height: 44px; }
    .dials .release:hover { background: #a22f11; color: #fff; }

    /* ------------------------------------------------ prints */
    .table { position: absolute; inset: 0; z-index: 9100; background: #2b2723; overflow: auto; display: flex; flex-wrap: wrap; align-items: center; align-content: safe center; justify-content: center; gap: 2.2rem 3rem; padding: 3.8rem 1.5rem 2.2rem; user-select: text; -webkit-user-select: text; }
    .print { background: #fbf9f4; color: var(--ink); padding: clamp(10px, 1.3vw, 20px); padding-bottom: 0; width: min(64vw, 118vh, 1100px); min-width: min(100%, 34rem); transform: rotate(var(--tilt)); box-shadow: 0 1px 0 #fff inset, 0 18px 34px rgba(0, 0, 0, 0.45); animation: drop 0.55s cubic-bezier(0.2, 0.9, 0.25, 1) both; }
    .print img { width: 100%; aspect-ratio: 3 / 2; animation: develop 2.1s ease-out both; }
    @keyframes drop { from { transform: translateY(70px) rotate(5deg); opacity: 0; } }
    @keyframes develop { from { filter: brightness(2.6) contrast(0.25) sepia(0.4); } }
    figcaption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 1.2rem; font-size: 0.78rem; padding: 0.7rem 0; }
    .notes { width: 20rem; max-width: 100%; }
    .notes article + article { margin-top: 1.2rem; padding-top: 1.2rem; border-top: 1px solid rgba(242, 238, 229, 0.25); }
    .notes h2 { font-size: 2.1rem; font-weight: 850; font-stretch: 75%; line-height: 1; margin-bottom: 0.5rem; }
    .notes a:not(.link) { display: inline-block; margin-top: 0.5rem; font-weight: 700; color: var(--amber); }
    .tech { font-size: 0.82rem; color: #b9b0a1; margin: 1.3rem 0; }

    .dark { background: #12100e; }
    .sheet { width: min(1180px, 100%); }
    .sheet header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0.3rem 2rem; margin-bottom: 1.2rem; }
    .sheet h2 { font-size: clamp(2rem, 5vw, 3.6rem); font-weight: 900; font-stretch: 65%; line-height: 1; }
    .film { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(15.5rem, 45%), 1fr)); gap: 1.1rem 0; margin-bottom: 1.4rem; }
    .film li { padding: 21px 5px 0; background: repeating-linear-gradient(90deg, #35302a 0 11px, transparent 11px 19px) 4px 6px / 100% 8px no-repeat, #1b1714; }
    .film button, .blank { display: block; width: 100%; aspect-ratio: 3 / 2; background: #0b0a09; position: relative; }
    .film img { width: 100%; height: 100%; object-fit: cover; }
    .film button:hover img { filter: brightness(1.15); }
    .circled::after { content: ''; position: absolute; inset: 4% 3%; border: 3px solid var(--red); border-radius: 48% 52% 46% 54% / 55% 48% 52% 45%; transform: rotate(-1.5deg); pointer-events: none; }
    .film small { display: flex; gap: 0.8rem; color: var(--amber); font-size: 0.74rem; padding: 0.3rem 0.2rem 0.45rem; }
    .film small i { font-style: normal; color: #b9b0a1; }

    .paper { background: var(--paper); color: var(--ink); }
    .plain { width: min(40rem, 100%); }
    .plain h2 { font-size: 3rem; font-weight: 900; font-stretch: 70%; line-height: 1; margin-bottom: 0.8rem; }
    .plain article { border-top: 1px solid var(--ink); margin-top: 1.2rem; padding-top: 0.8rem; }
    .plain a { color: var(--red); font-weight: 600; }
    .plain .ink { margin-top: 1.8rem; }
    .plain .tech { color: var(--soft); }

    @media (max-width: 760px) {
        .title { padding-bottom: 5vh; }
        .keys { display: none; }
        .deck { flex-wrap: wrap; justify-content: stretch; }
        .deck > * { flex: 1 1 auto; justify-content: center; }
        .time { flex-basis: 100%; }
        .time input { flex: 1; min-width: 0; }
        .time label { min-width: 0; }
        .card { top: 3.6rem; max-height: calc(100dvh - 15rem); overflow: auto; }
        .time input { width: 0; }
        .tags { font-size: 0.8rem; right: 5.4%; }
        .dials { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
        .dial { justify-content: space-between; }
        .dial span, .dial.stock span { width: auto; font-size: 0.85rem; }
        .release { grid-column: 1 / -1; order: 1; min-height: 56px; }
        .dial button { min-width: 44px; min-height: 44px; }
        .print { width: 100%; min-width: 0; }
        .film { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-height: 560px) {
        .card { max-height: calc(100dvh - 6rem); overflow: auto; }
    }
</style>
