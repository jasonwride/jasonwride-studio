<script>
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   portraits: { id: string, src: string, alt: string, exif: string }[],
     *   landscapes: { id: string, src: string, alt: string, place: string, exif: string }[],
     *   portrait: string,
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string, camera: string, lens: string },
     *   skills: string[],
     *   email: string,
     *   facts: string[]
     * }}
     */
    let { portraits = [], landscapes = [], portrait, projects = [], bio, skills = [], email, facts = [] } = $props();

    // ------------------------------------------------------------------ stock
    const BAG_COLORS = ['#2f9e5b', '#6b4bd8', '#ff7a1a', '#9a6a3a'];
    const projectBags = projects.slice(0, 3).map((p, i) => ({
        kind: 'project',
        pack: 'bag',
        name: ['Tree of Life', 'Local RAG', 'Studio'][i] ?? p.name,
        flavor: ['Convergent Crunch', 'Offline Original', 'Extra Concepts'][i] ?? 'Original',
        color: BAG_COLORS[i],
        data: p
    }));
    const ROWS = [
        portraits.slice(0, 4).map((p, i) => ({ kind: 'photo', pack: 'sleeve', name: `Portrait No. ${i + 1}`, data: p })),
        landscapes.slice(0, 4).map((l) => ({ kind: 'photo', pack: 'sleeve', name: l.place.split(',')[0], data: l, wide: true })),
        [
            ...projectBags,
            { kind: 'skills', pack: 'bag', name: 'Skills Mix', flavor: 'Trail Mix', color: BAG_COLORS[3], data: skills }
        ],
        [
            { kind: 'about', pack: 'bar', name: 'Jason Bar', color: '#d8231b' },
            { kind: 'contact', pack: 'can', name: 'Say Hi', flavor: 'Soda', color: '#1d7bd8' },
            { kind: 'fact', pack: 'box', name: 'Fact Gum', color: '#ffd23f' },
            { kind: 'mystery', pack: 'bag', name: '???', flavor: 'Mystery', color: '#1b1b1b' }
        ]
    ];
    const LETTERS = ['A', 'B', 'C', 'D'];
    const slots = ROWS.flatMap((row, r) => row.map((item, c) => ({ ...item, code: `${LETTERS[r]}${c + 1}`, r, c })));
    let stock = $state(Object.fromEntries(slots.map((s) => [s.code, 3])));

    // ------------------------------------------------------------------ machine state
    let entry = $state('');
    let display = $state('');
    let busy = $state(false);
    let spinning = $state(''); // code whose coil is turning
    let falling = $state(null); // { slot, x, y } item in flight
    let stuck = $state(null); // slot code hanging off its coil
    let tray = $state([]); // items waiting in the pickup flap
    let opened = $state(null); // item being looked at
    let shake = $state(0);
    let tilt = $state(false);
    let vended = $state(0);
    let soundOn = $state(true);
    const IDLE = ['SELECT ITEM', 'ALL ITEMS FREE', 'EXACT CHANGE: NONE', 'TRY D4'];
    let idleIdx = 0;

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

    function press(k) {
        beep(k);
        if (busy && k !== 'CLR') return;
        if (k === 'CLR') {
            entry = '';
            display = 'CLEARED';
            return;
        }
        if (/[A-D]/.test(k)) entry = k;
        else if (/[1-4]/.test(k) && entry.length === 1) entry += k;
        else {
            display = 'LETTER FIRST';
            return;
        }
        display = entry.length === 1 ? `${entry}_` : entry;
        if (entry.length === 2) {
            const code = entry;
            entry = '';
            vend(code);
        }
    }

    async function vend(code) {
        const slot = slots.find((s) => s.code === code);
        if (!slot) return;
        if (stuck) {
            display = 'JAMMED. SHAKE IT';
            jamSound();
            return;
        }
        if (stock[code] <= 0) {
            display = `${code} SOLD OUT`;
            buzz();
            return;
        }
        busy = true;
        display = `${code} · FREE`;
        await wait(450);
        display = 'VENDING...';
        spinning = code;
        motor(reduce() ? 0.1 : 1.1);
        await wait(reduce() ? 80 : 1150);
        spinning = '';
        stock[code] -= 1;
        // roughly one in five vends hangs on the coil, as is tradition
        const willStick = vended > 0 && Math.random() < 0.22;
        vended += 1;
        if (willStick) {
            stuck = code;
            display = 'HMM.';
            busy = false;
            await wait(900);
            if (stuck) display = 'TRY SHAKING IT';
            return;
        }
        await drop(slot);
    }

    async function drop(slot) {
        falling = { ...slot };
        await wait(reduce() ? 50 : 620);
        thunk();
        falling = null;
        tray = [...tray, { ...slot, uid: Math.random() }];
        display = 'PUSH FLAP';
        busy = false;
        setTimeout(() => !busy && display === 'PUSH FLAP' && (display = ''), 3000);
    }

    let shakes = 0;
    let machineEl;
    async function shakeIt() {
        shake += 1;
        if (!reduce())
            machineEl?.animate(
                [
                    { transform: 'none' },
                    { transform: 'rotate(-1.6deg) translateX(-6px)' },
                    { transform: 'rotate(1.3deg) translateX(5px)' },
                    { transform: 'rotate(-0.6deg)' },
                    { transform: 'none' }
                ],
                { duration: 450, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' }
            );
        rattle();
        if (!stuck) {
            if (shake % 3 === 0) {
                tilt = true;
                display = 'PLEASE DO NOT TILT';
                setTimeout(() => (tilt = false), 1400);
            }
            return;
        }
        shakes += 1;
        if (shakes >= 2 + ((Math.random() * 2) | 0)) {
            const slot = slots.find((s) => s.code === stuck);
            stuck = null;
            shakes = 0;
            busy = true;
            display = 'THERE IT GOES';
            await drop(slot);
        } else display = shakes === 1 ? 'IT WOBBLED...' : 'ALMOST...';
    }

    function take() {
        if (!tray.length) {
            display = 'FLAP IS EMPTY';
            return;
        }
        const item = tray[tray.length - 1];
        tray = tray.slice(0, -1);
        flap();
        opened = item.kind === 'mystery' ? reveal() : item.kind === 'fact' ? { ...item, fact: pickFact() } : item;
    }
    function reveal() {
        const pool = slots.filter((s) => s.kind !== 'mystery');
        const pick = pool[(Math.random() * pool.length) | 0];
        return { ...pick, mystery: true, fact: pick.kind === 'fact' ? pickFact() : undefined };
    }
    let factIdx = 0;
    const pickFact = () => facts[factIdx++ % facts.length];

    function restock() {
        beep('S');
        stock = Object.fromEntries(slots.map((s) => [s.code, 3]));
        display = 'RESTOCKED';
    }

    // ------------------------------------------------------------------ sound
    let audio;
    const ac = () => (audio ??= new (window.AudioContext || window.webkitAudioContext)());
    function tone(f, dur, vol = 0.1, type = 'square', at = 0) {
        if (!soundOn) return;
        const a = ac();
        const o = a.createOscillator();
        const g = a.createGain();
        o.type = type;
        o.frequency.value = f;
        const t0 = a.currentTime + at;
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g).connect(a.destination);
        o.start(t0);
        o.stop(t0 + dur + 0.02);
    }
    function noise(dur, freq, vol, at = 0, type = 'lowpass') {
        if (!soundOn) return;
        const a = ac();
        const b = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
        const d = b.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
        const s = a.createBufferSource();
        s.buffer = b;
        const f = a.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        const g = a.createGain();
        g.gain.value = vol;
        s.connect(f).connect(g).connect(a.destination);
        s.start(a.currentTime + at);
    }
    const beep = () => tone(1320, 0.06, 0.05);
    const buzz = () => tone(110, 0.35, 0.08, 'sawtooth');
    const jamSound = () => (tone(140, 0.2, 0.08, 'sawtooth'), tone(120, 0.25, 0.08, 'sawtooth', 0.2));
    function motor(d) {
        if (!soundOn) return;
        const a = ac();
        const o = a.createOscillator();
        const g = a.createGain();
        const lp = a.createBiquadFilter();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(70, a.currentTime);
        o.frequency.linearRampToValueAtTime(95, a.currentTime + 0.2);
        lp.type = 'lowpass';
        lp.frequency.value = 500;
        g.gain.setValueAtTime(0.0001, a.currentTime);
        g.gain.linearRampToValueAtTime(0.12, a.currentTime + 0.1);
        g.gain.setValueAtTime(0.12, a.currentTime + d - 0.1);
        g.gain.linearRampToValueAtTime(0.0001, a.currentTime + d);
        o.connect(lp).connect(g).connect(a.destination);
        o.start();
        o.stop(a.currentTime + d + 0.05);
    }
    const thunk = () => (noise(0.25, 220, 0.9), tone(70, 0.2, 0.2, 'sine'));
    const rattle = () => {
        for (let i = 0; i < 5; i++) noise(0.05, 1800, 0.25, i * 0.04, 'bandpass');
        tone(55, 0.3, 0.15, 'sine');
    };
    const flap = () => noise(0.12, 900, 0.4);

    // ------------------------------------------------------------------ keyboard
    function key(e) {
        if (opened) {
            if (e.key === 'Escape') opened = null;
            return;
        }
        const k = e.key.toUpperCase();
        if (/^[A-D1-4]$/.test(k)) press(k);
        else if (k === 'BACKSPACE' || k === 'ESCAPE') press('CLR');
        else if (k === 'ENTER' || k === ' ') {
            if (tray.length) take();
            else return;
        } else return;
        e.preventDefault();
    }

    onMount(() => {
        const id = setInterval(() => {
            if (!busy && !entry && !stuck && (display === '' || IDLE.includes(display))) display = IDLE[idleIdx++ % IDLE.length];
        }, 2600);
        display = IDLE[0];
        return () => clearInterval(id);
    });

    const nutrition = (p) => {
        // honest-ish proportions, purely for the joke
        const n = p.stack.length;
        return p.stack.map((s, i) => ({ s, pct: Math.round(((n - i) / ((n * (n + 1)) / 2)) * 100) }));
    };
</script>

<svelte:window onkeydown={key} />

<div class="floor">
    <div class="machine" class:tilt bind:this={machineEl}>
        <div class="top-sign">
            <span class="sign-text">SNAX &amp; PIX</span>
            <span class="sign-sub">by Jason Wride · refrigerated (not really)</span>
        </div>

        <div class="body">
            <!-- glass + shelves -->
            <div class="glass" onclick={shakeIt} role="presentation" title="Click the glass to give it a shake">
                {#each ROWS as row, r}
                    <div class="shelf">
                        {#each row as _, c}
                            {@const s = slots.find((x) => x.code === `${LETTERS[r]}${c + 1}`)}
                            <div class="slot" class:empty={stock[s.code] === 0}>
                                <div class="items" aria-hidden="true">
                                    {#each Array(stock[s.code]) as _, k}
                                        <div
                                            class="item pack-{s.pack}"
                                            class:front={k === stock[s.code] - 1}
                                            class:go={spinning === s.code && k === stock[s.code] - 1}
                                            style:--k={stock[s.code] - 1 - k}
                                            style:--c={s.color}
                                        >
                                            {@render pack(s)}
                                        </div>
                                    {/each}
                                    {#if stuck === s.code}
                                        <div class="item pack-{s.pack} front hang dangling" style:--c={s.color}>{@render pack(s)}</div>
                                    {/if}
                                </div>
                                <div class="coil" class:turn={spinning === s.code}></div>
                                <div class="tag">
                                    <span>{s.code}</span><span>{stock[s.code] ? 'FREE' : 'SOLD OUT'}</span>
                                </div>
                            </div>
                        {/each}
                    </div>
                {/each}

                {#if falling}
                    <div class="faller" style:--col={falling.c} style:--row={falling.r}>
                        <div class="item pack-{falling.pack} front" style:--c={falling.color}>{@render pack(falling)}</div>
                    </div>
                {/if}
                <div class="sheen" aria-hidden="true"></div>
            </div>

            <!-- control panel -->
            <aside class="panel">
                <div class="lcd" role="status" aria-live="polite">
                    <span>{display}</span>
                </div>
                <div class="keypad" role="group" aria-label="Keypad">
                    {#each ['A', 'B', 'C', 'D'] as k}
                        <button class="k letter" onclick={() => press(k)}>{k}</button>
                    {/each}
                    {#each ['1', '2', '3', '4'] as k}
                        <button class="k" onclick={() => press(k)}>{k}</button>
                    {/each}
                    <button class="k wide clear" onclick={() => press('CLR')}>Clear</button>
                </div>
                <div class="coin">
                    <div class="coin-slot" aria-hidden="true"></div>
                    <p>No coins needed.<br />Pick something. Anything.</p>
                </div>
                <div class="service">
                    <button class="tiny" onclick={restock}>Service: restock</button>
                    <button class="tiny" onclick={() => (soundOn = !soundOn)}>Sound {soundOn ? 'on' : 'off'}</button>
                </div>
                <div class="menu">
                    <p class="menu-h">Menu</p>
                    <ul>
                        <li><b>A</b> Portrait prints</li>
                        <li><b>B</b> Landscape prints</li>
                        <li><b>C</b> Projects (chips)</li>
                        <li><b>D</b> Jason, soda, gum, ???</li>
                    </ul>
                </div>
            </aside>
        </div>

        <button class="flap" onclick={take} aria-label={tray.length ? `Push flap: take ${tray[tray.length - 1].name}` : 'Pickup flap (empty)'}>
            <span class="flap-label">PUSH</span>
            <span class="flap-window">
                {#each tray as t, i (t.uid)}
                    <span class="landed pack-{t.pack}" style:--c={t.color} style:--i={i}>{t.name}</span>
                {/each}
            </span>
        </button>
    </div>

    <p class="help">Type a code like <kbd>C1</kbd> on the keypad (or your keyboard). If it gets stuck, click the glass to shake it.</p>
</div>

{#snippet pack(s)}
    {#if s.pack === 'sleeve'}
        <span class="sleeve" class:wide={s.wide}>
            <span class="hole" aria-hidden="true"></span>
            <img src={s.data.src} alt="" loading="lazy" draggable="false" />
            <span class="sleeve-name">{s.name}</span>
        </span>
    {:else if s.pack === 'bag'}
        <span class="bag">
            <span class="bag-brand">{s.kind === 'mystery' ? '?' : s.name}</span>
            <span class="bag-flavor">{s.flavor}</span>
        </span>
    {:else if s.pack === 'can'}
        <span class="can"><span class="can-name">{s.name}</span></span>
    {:else if s.pack === 'bar'}
        <span class="bar"><span>{s.name}</span></span>
    {:else if s.pack === 'box'}
        <span class="box"><span>{s.name}</span></span>
    {/if}
{/snippet}

{#if opened}
    <div class="open-bg" onclick={() => (opened = null)} role="presentation">
        <div class="unwrapped" onclick={(e) => e.stopPropagation()} role="dialog" aria-label={opened.name} aria-modal="true">
            {#if opened.mystery}<p class="mystery-note">The mystery bag contained… {opened.code}!</p>{/if}
            {#if opened.kind === 'photo'}
                <img class="big-photo" src={opened.data.src} alt={opened.data.alt} />
                <div class="photo-label">
                    <p><b>{opened.name}</b> · {opened.data.alt}</p>
                    <p class="mono">{opened.data.exif}</p>
                    <p class="mono">Best before: never. Keep out of direct sunlight (ironic).</p>
                </div>
            {:else if opened.kind === 'project'}
                {@const p = opened.data}
                <div class="nf">
                    <h2>Nutrition Facts</h2>
                    <p class="serv">1 serving per side project</p>
                    <p class="serv"><b>Serving size</b> <b>{p.name}</b></p>
                    <div class="thick"></div>
                    <p class="cal"><span>Status</span><span>{p.status}</span></p>
                    <div class="mid"></div>
                    <p class="dv">% Daily Value*</p>
                    {#each nutrition(p) as n}
                        <p class="nrow"><b>{n.s}</b><span>{n.pct}%</span></p>
                    {/each}
                    <div class="thick"></div>
                    <p class="ingredients"><b>Ingredients:</b> {p.blurb}</p>
                    <p class="foot">*Percent of how much of the codebase is made of each thing. Estimated vibes-based.</p>
                    {#if p.href}<a class="cta" href={p.href}>Open the bag →</a>{/if}
                </div>
            {:else if opened.kind === 'skills'}
                <div class="nf">
                    <h2>Skills Mix</h2>
                    <p class="serv">A handful of things Jason knows</p>
                    <div class="thick"></div>
                    {#each skills as s}
                        <p class="nrow"><b>{s}</b><span>✓</span></p>
                    {/each}
                    <div class="thick"></div>
                    <p class="foot">May contain traces of Python. Processed in a facility that also handles cameras.</p>
                </div>
            {:else if opened.kind === 'about'}
                <div class="bar-open">
                    <img src={portrait} alt="Jason Wride" />
                    <div>
                        <h2>The Jason Bar</h2>
                        <p>{bio.short}</p>
                        <p class="mono">Ingredients: Information Systems, a {bio.camera}, a {bio.lens}, {bio.where}, late nights, more design concepts than strictly necessary.</p>
                    </div>
                </div>
            {:else if opened.kind === 'contact'}
                <div class="soda">
                    <p class="pss">*pssst*</p>
                    <h2>Say Hi Soda</h2>
                    <p>Crack it open by emailing me. Zero calories, one reply.</p>
                    <a class="cta" href={`mailto:${email}`}>{email}</a>
                </div>
            {:else if opened.kind === 'fact'}
                <div class="gum">
                    <p class="mono">Your fortune, er, fact:</p>
                    <h2>{opened.fact}</h2>
                    <p class="mono">Chew responsibly.</p>
                </div>
            {/if}
            <button class="close" onclick={() => (opened = null)}>Done</button>
        </div>
    </div>
{/if}

<style>
    .floor {
        min-height: 100dvh;
        display: grid;
        justify-items: center;
        align-content: center;
        gap: 1rem;
        padding: 3.8rem 1rem 1.5rem;
    }
    .machine {
        width: min(860px, 100%);
        background: linear-gradient(90deg, #b8141c, #e2252b 8%, #d81f26 92%, #9e1016);
        border-radius: 18px 18px 6px 6px;
        padding: 14px 16px 18px;
        box-shadow:
            inset 0 3px 0 rgba(255, 255, 255, 0.25),
            0 40px 50px -30px rgba(0, 0, 0, 0.8),
            0 0 0 3px #5a080b;
        position: relative;
        transform-origin: 50% 100%;
    }
    .machine.tilt {
        animation: tilt 1.2s ease;
    }
    @keyframes tilt {
        30% {
            transform: rotate(-4deg);
        }
        55% {
            transform: rotate(2deg);
        }
    }
    .top-sign {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 1rem;
        padding: 0.4rem 0.6rem 0.8rem;
        color: #fff6e0;
    }
    .sign-text {
        font: 400 clamp(1.8rem, 5vw, 3rem) / 1 'Rubik Mono One', 'Arial Black', sans-serif;
        letter-spacing: -0.02em;
        text-shadow: 3px 3px 0 #5a080b;
    }
    .sign-sub {
        font: 600 0.78rem 'Rubik', sans-serif;
        opacity: 0.85;
        text-align: right;
    }
    .body {
        display: grid;
        grid-template-columns: 1fr 190px;
        gap: 14px;
    }

    /* ------------------------------------------------ glass */
    .glass {
        position: relative;
        background:
            linear-gradient(180deg, rgba(255, 255, 255, 0.06), transparent 30%),
            linear-gradient(#20242b, #14171c);
        border: 10px solid #2a2d33;
        border-radius: 6px;
        padding: 10px 10px 4px;
        display: grid;
        gap: 6px;
        overflow: hidden;
        cursor: pointer;
        box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.7);
    }
    .sheen {
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: linear-gradient(115deg, transparent 30%, rgba(255, 255, 255, 0.09) 38%, transparent 46%, transparent 60%, rgba(255, 255, 255, 0.05) 64%, transparent 70%);
    }
    .shelf {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 8px;
        position: relative;
        padding-bottom: 2px;
        border-bottom: 5px solid #8b9099;
        box-shadow: 0 4px 0 #4a4e55;
    }
    .slot {
        position: relative;
        height: clamp(92px, 13vh, 124px);
        display: grid;
        grid-template-rows: 1fr auto auto;
    }
    .items {
        position: relative;
        display: grid;
        place-items: end center;
    }
    .item {
        grid-area: 1 / 1;
        transform: translateY(calc(var(--k, 0) * -3px)) scale(calc(1 - var(--k, 0) * 0.07));
        filter: brightness(calc(1 - var(--k, 0) * 0.22));
        transition: transform 0.3s;
        width: 86%;
        height: 92%;
        display: grid;
        place-items: end center;
        pointer-events: none;
    }
    .item.go {
        animation: creep 1.15s linear forwards;
    }
    @keyframes creep {
        to {
            transform: translateY(6px) scale(1.12);
        }
    }
    .item.hang {
        transform-origin: 50% 0;
        animation: dangle 1.2s ease-in-out infinite alternate;
    }
    .dangling {
        transform: translateY(18px) rotate(-14deg) scale(1.1);
    }
    @keyframes dangle {
        from {
            transform: translateY(14px) rotate(-16deg) scale(1.12);
        }
        to {
            transform: translateY(16px) rotate(-9deg) scale(1.12);
        }
    }
    .coil {
        height: 9px;
        margin: 0 8%;
        background: repeating-linear-gradient(110deg, #c9ccd2 0 2px, transparent 2px 9px);
        opacity: 0.85;
    }
    .coil.turn {
        animation: coil 0.25s linear infinite;
    }
    @keyframes coil {
        to {
            background-position: 9.6px 0;
        }
    }
    .tag {
        display: flex;
        justify-content: space-between;
        margin-top: 3px;
        padding: 1px 5px;
        background: #f6f1e4;
        color: #222;
        font: 700 0.62rem 'Rubik', sans-serif;
        letter-spacing: 0.04em;
    }
    .slot.empty .tag span:last-child {
        color: #d8231b;
    }

    /* falling item */
    .faller {
        position: absolute;
        left: calc(10px + (100% - 20px) * (var(--col) + 0.5) / 4);
        top: calc(10px + (100% - 14px) * (var(--row) + 0.3) / 4);
        width: calc((100% - 20px) / 4);
        height: clamp(80px, 11vh, 108px);
        transform: translateX(-50%);
        animation: fall 0.62s cubic-bezier(0.55, 0, 1, 0.45) forwards;
        z-index: 3;
        display: grid;
        place-items: center;
    }
    .faller .item {
        transform: none;
        filter: none;
        animation: tumble 0.62s linear forwards;
    }
    @keyframes fall {
        to {
            top: 110%;
        }
    }
    @keyframes tumble {
        to {
            transform: rotate(160deg);
        }
    }

    /* ------------------------------------------------ packaging */
    .sleeve {
        position: relative;
        overflow: hidden;
        width: 72%;
        height: 100%;
        background: #fbfaf6;
        padding: 12px 4px 14px;
        display: grid;
        box-shadow: 0 3px 6px rgba(0, 0, 0, 0.5);
    }
    .sleeve.wide {
        width: 96%;
        padding-top: 14px;
    }
    .sleeve::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(120deg, rgba(255, 255, 255, 0.5), transparent 35%, transparent 70%, rgba(255, 255, 255, 0.25));
    }
    .hole {
        position: absolute;
        top: 3px;
        left: 50%;
        width: 16px;
        height: 5px;
        margin-left: -8px;
        border-radius: 3px;
        background: #20242b;
    }
    .sleeve img {
        position: absolute;
        inset: 12px 4px 14px;
        width: calc(100% - 8px);
        height: calc(100% - 26px);
        object-fit: cover;
    }
    .sleeve.wide img {
        top: 14px;
        height: calc(100% - 28px);
    }
    .sleeve-name {
        position: absolute;
        bottom: 1px;
        left: 0;
        right: 0;
        text-align: center;
        font: 700 0.5rem 'Rubik', sans-serif;
        color: #333;
        text-transform: uppercase;
        white-space: nowrap;
        overflow: hidden;
    }
    .bag {
        width: 82%;
        height: 100%;
        background:
            radial-gradient(ellipse at 30% 30%, rgba(255, 255, 255, 0.35), transparent 50%),
            linear-gradient(90deg, rgba(0, 0, 0, 0.25), transparent 20%, transparent 80%, rgba(0, 0, 0, 0.25)),
            var(--c);
        clip-path: polygon(
            0 6%, 6% 0, 12% 6%, 18% 0, 24% 6%, 30% 0, 36% 6%, 42% 0, 48% 6%, 54% 0, 60% 6%, 66% 0, 72% 6%, 78% 0, 84% 6%, 90% 0, 96% 6%, 100% 2%,
            97% 50%, 100% 98%, 94% 94%, 88% 100%, 82% 94%, 76% 100%, 70% 94%, 64% 100%, 58% 94%, 52% 100%, 46% 94%, 40% 100%, 34% 94%, 28% 100%, 22% 94%, 16% 100%, 10% 94%, 4% 100%, 0 96%, 3% 50%
        );
        display: grid;
        place-content: center;
        text-align: center;
        color: #fff;
        padding: 6px;
    }
    .bag-brand {
        font: 400 clamp(0.5rem, 1.25vw, 0.74rem) / 1.05 'Rubik Mono One', sans-serif;
        overflow-wrap: anywhere;
        text-shadow: 1px 1px 0 rgba(0, 0, 0, 0.4);
    }
    .bag-flavor {
        font: 600 0.5rem 'Rubik', sans-serif;
        background: #fff;
        color: var(--c);
        margin-top: 4px;
        padding: 1px 4px;
        border-radius: 8px;
        justify-self: center;
    }
    .can {
        width: 46%;
        height: 96%;
        border-radius: 6px / 4px;
        background:
            linear-gradient(90deg, rgba(0, 0, 0, 0.4), rgba(255, 255, 255, 0.45) 25%, rgba(255, 255, 255, 0.1) 40%, transparent 60%, rgba(0, 0, 0, 0.45)),
            linear-gradient(#c9ccd2 0 6%, var(--c) 6% 94%, #a9acb2 94%);
        display: grid;
        place-items: center;
    }
    .can-name {
        writing-mode: vertical-rl;
        transform: rotate(180deg);
        font: 400 clamp(0.5rem, 1.2vw, 0.7rem) 'Rubik Mono One', sans-serif;
        color: #fff;
        white-space: nowrap;
    }
    .bar {
        width: 96%;
        height: 40%;
        background:
            linear-gradient(rgba(255, 255, 255, 0.3), transparent 40%, rgba(0, 0, 0, 0.25)),
            var(--c);
        clip-path: polygon(0 10%, 4% 0, 4% 100%, 0 90%, 0 10%, 4% 0, 96% 0, 100% 10%, 100% 90%, 96% 100%, 4% 100%);
        display: grid;
        place-items: center;
        transform: rotate(-4deg);
    }
    .bar span {
        font: 400 clamp(0.55rem, 1.4vw, 0.8rem) 'Rubik Mono One', sans-serif;
        color: #ffe9a8;
    }
    .box {
        width: 58%;
        height: 46%;
        background:
            linear-gradient(90deg, transparent 70%, rgba(0, 0, 0, 0.2)),
            var(--c);
        display: grid;
        place-items: center;
        border: 2px solid rgba(0, 0, 0, 0.2);
    }
    .box span {
        font: 400 0.55rem 'Rubik Mono One', sans-serif;
        color: #1d1d1d;
        text-align: center;
    }

    /* ------------------------------------------------ panel */
    .panel {
        background: linear-gradient(#2a2d33, #1d2025);
        border-radius: 6px;
        padding: 12px;
        display: grid;
        align-content: start;
        gap: 12px;
        color: #ddd;
    }
    .lcd {
        height: 46px;
        background: #0a1a0c;
        border: 3px solid #000;
        border-radius: 3px;
        display: flex;
        align-items: center;
        overflow: hidden;
        padding: 0 8px;
        box-shadow: inset 0 0 12px rgba(0, 0, 0, 0.8);
    }
    .lcd span {
        font: 400 1.3rem/1 'VT323', ui-monospace, monospace;
        color: #6dff7d;
        text-shadow: 0 0 8px rgba(109, 255, 125, 0.7);
        white-space: nowrap;
        letter-spacing: 0.06em;
    }
    .keypad {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 6px;
    }
    .k {
        aspect-ratio: 1;
        border: 0;
        border-radius: 4px;
        font: 400 1rem 'Rubik Mono One', sans-serif;
        background: linear-gradient(#e9eaee, #b9bcc4);
        color: #222;
        box-shadow:
            0 3px 0 #6c7079,
            0 4px 6px rgba(0, 0, 0, 0.5);
        cursor: pointer;
    }
    .k.letter {
        background: linear-gradient(#ffd23f, #e6b100);
        box-shadow:
            0 3px 0 #8a6a00,
            0 4px 6px rgba(0, 0, 0, 0.5);
    }
    .k.wide {
        grid-column: span 4;
        aspect-ratio: auto;
        padding: 0.45rem;
        font-size: 0.72rem;
    }
    .k.clear {
        background: linear-gradient(#ff6b5e, #d8231b);
        color: #fff;
        box-shadow:
            0 3px 0 #7a0f0a,
            0 4px 6px rgba(0, 0, 0, 0.5);
    }
    .k:active {
        transform: translateY(3px);
        box-shadow: 0 0 0 #000;
    }
    .k:focus-visible,
    .tiny:focus-visible,
    .flap:focus-visible {
        outline: 3px solid #6dff7d;
        outline-offset: 2px;
    }
    .coin {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 10px;
        align-items: center;
        font: 500 0.66rem/1.3 'Rubik', sans-serif;
        opacity: 0.8;
    }
    .coin-slot {
        width: 30px;
        height: 48px;
        border-radius: 4px;
        background: linear-gradient(#c9ccd2, #8b9099);
        position: relative;
    }
    .coin-slot::after {
        content: '';
        position: absolute;
        left: 50%;
        top: 8px;
        bottom: 8px;
        width: 4px;
        margin-left: -2px;
        background: #111;
        border-radius: 2px;
    }
    .service {
        display: flex;
        flex-direction: column;
        gap: 4px;
    }
    .tiny {
        all: unset;
        cursor: pointer;
        font: 500 0.62rem 'Rubik', sans-serif;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        opacity: 0.55;
    }
    .tiny:hover {
        opacity: 1;
    }
    .menu {
        background: #f6f1e4;
        color: #222;
        padding: 8px 10px;
        font: 500 0.72rem/1.5 'Rubik', sans-serif;
    }
    .menu-h {
        font: 400 0.7rem 'Rubik Mono One', sans-serif;
        margin-bottom: 2px;
    }
    .menu ul {
        list-style: none;
    }
    .menu b {
        display: inline-block;
        width: 1.2em;
        color: #d8231b;
    }

    /* ------------------------------------------------ flap */
    .flap {
        display: grid;
        grid-template-columns: auto 1fr;
        align-items: center;
        gap: 12px;
        width: calc(100% - 204px);
        margin-top: 14px;
        height: 76px;
        padding: 0 14px;
        border: 0;
        border-radius: 4px;
        background: linear-gradient(#111, #2a2d33);
        box-shadow:
            inset 0 6px 12px rgba(0, 0, 0, 0.8),
            0 0 0 4px #5a080b;
        cursor: pointer;
        color: #ccc;
    }
    .flap:active .flap-window {
        transform: perspective(300px) rotateX(-30deg);
    }
    .flap-label {
        font: 400 0.9rem 'Rubik Mono One', sans-serif;
        letter-spacing: 0.1em;
        color: #999;
    }
    .flap-window {
        position: relative;
        height: 56px;
        background: linear-gradient(rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02));
        border: 2px solid #444;
        transform-origin: top;
        transition: transform 0.15s;
        overflow: hidden;
    }
    .landed {
        position: absolute;
        bottom: 4px;
        left: calc(12px + var(--i) * 28px);
        padding: 6px 10px;
        font: 400 0.6rem 'Rubik Mono One', sans-serif;
        color: #fff;
        background: var(--c, #ddd);
        transform: rotate(calc(-8deg + var(--i) * 7deg));
        animation: land 0.35s cubic-bezier(0.3, 1.8, 0.5, 1);
        white-space: nowrap;
    }
    .landed.pack-sleeve {
        background: #fbfaf6;
        color: #333;
    }
    @keyframes land {
        from {
            transform: translateY(-60px) rotate(40deg);
        }
    }
    .help {
        color: #e8dcc6;
        font: 500 0.85rem 'Rubik', sans-serif;
        text-align: center;
        opacity: 0.8;
    }
    kbd {
        font: 400 0.8rem 'VT323', monospace;
        background: #0a1a0c;
        color: #6dff7d;
        padding: 0 0.3rem;
    }

    /* ------------------------------------------------ opened item */
    .open-bg {
        position: fixed;
        inset: 0;
        z-index: 50;
        background: rgba(10, 10, 12, 0.7);
        display: grid;
        place-items: center;
        padding: 1rem;
        animation: fade 0.2s;
    }
    @keyframes fade {
        from {
            opacity: 0;
        }
    }
    .unwrapped {
        width: min(560px, 100%);
        max-height: 92dvh;
        overflow: auto;
        background: #fff;
        color: #111;
        padding: 1.2rem;
        animation: pop 0.4s cubic-bezier(0.2, 1.5, 0.4, 1);
        font-family: 'Rubik', sans-serif;
    }
    @keyframes pop {
        from {
            transform: scale(0.6) rotate(-6deg);
            opacity: 0;
        }
    }
    .mystery-note {
        font: 400 0.8rem 'Rubik Mono One', sans-serif;
        margin-bottom: 0.8rem;
        color: #d8231b;
    }
    .big-photo {
        width: 100%;
        max-height: 60dvh;
        object-fit: contain;
        background: #111;
    }
    .photo-label {
        margin-top: 0.7rem;
        display: grid;
        gap: 0.3rem;
    }
    .mono {
        font: 400 0.8rem ui-monospace, Menlo, monospace;
        opacity: 0.7;
    }
    .nf {
        border: 2px solid #111;
        padding: 0.4rem 0.6rem;
        font-family: 'Archivo Narrow', 'Arial Narrow', sans-serif;
    }
    .nf h2 {
        font: 900 2.4rem/1 'Archivo Narrow', 'Arial Narrow', sans-serif;
        font-weight: 800;
        letter-spacing: -0.01em;
        border-bottom: 1px solid #111;
        padding-bottom: 0.2rem;
    }
    .serv {
        display: flex;
        justify-content: space-between;
        font-size: 1rem;
    }
    .thick {
        height: 10px;
        background: #111;
        margin: 0.3rem 0;
    }
    .mid {
        height: 5px;
        background: #111;
        margin: 0.2rem 0;
    }
    .cal {
        display: flex;
        justify-content: space-between;
        font-weight: 800;
        font-size: 1.4rem;
    }
    .dv {
        text-align: right;
        font-size: 0.8rem;
        font-weight: 700;
        border-bottom: 1px solid #111;
    }
    .nrow {
        display: flex;
        justify-content: space-between;
        border-bottom: 1px solid #111;
        padding: 0.15rem 0;
    }
    .ingredients {
        font-size: 0.92rem;
        line-height: 1.35;
    }
    .foot {
        font-size: 0.72rem;
        margin-top: 0.4rem;
        opacity: 0.8;
    }
    .cta {
        display: inline-block;
        margin-top: 0.8rem;
        font: 400 0.9rem 'Rubik Mono One', sans-serif;
        color: #d8231b;
        word-break: break-all;
    }
    .bar-open {
        display: grid;
        grid-template-columns: 130px 1fr;
        gap: 1rem;
        align-items: start;
    }
    .bar-open img {
        width: 100%;
        aspect-ratio: 3/4;
        object-fit: cover;
    }
    .bar-open h2,
    .soda h2 {
        font: 400 1.4rem 'Rubik Mono One', sans-serif;
        margin-bottom: 0.4rem;
    }
    .bar-open p {
        margin-bottom: 0.5rem;
        line-height: 1.4;
    }
    .soda {
        text-align: center;
        padding: 1rem;
        background: linear-gradient(#1d7bd8, #0f4f99);
        color: #fff;
        margin: -1.2rem -1.2rem 0;
        padding: 2rem 1.2rem;
    }
    .soda .cta {
        color: #ffe9a8;
    }
    .pss {
        font: italic 600 1rem 'Rubik', sans-serif;
        opacity: 0.7;
    }
    .gum {
        text-align: center;
        padding: 1.5rem 0.5rem;
        background: #ffd23f;
        margin: -1.2rem -1.2rem 0;
    }
    .gum h2 {
        font: 400 clamp(1.2rem, 4vw, 1.9rem) / 1.2 'Rubik Mono One', sans-serif;
        margin: 0.6rem 0;
    }
    .close {
        margin-top: 1rem;
        font: 400 0.8rem 'Rubik Mono One', sans-serif;
        padding: 0.6rem 1.2rem;
        border: 0;
        background: #111;
        color: #fff;
        cursor: pointer;
    }
    @media (max-width: 720px) {
        .body {
            grid-template-columns: 1fr;
        }
        .panel {
            grid-template-columns: 1fr 1fr;
        }
        .lcd {
            grid-column: 1 / -1;
        }
        .menu,
        .coin {
            display: none;
        }
        .flap {
            width: 100%;
        }
        .sign-sub {
            display: none;
        }
        .bar-open {
            grid-template-columns: 1fr;
        }
    }
</style>
