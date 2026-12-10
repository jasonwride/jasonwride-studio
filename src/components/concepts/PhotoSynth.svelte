<script>
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   photos: { id: string, src: string, alt: string, exif: string }[],
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string, camera: string, lens: string },
     *   email: string
     * }}
     */
    let { photos = [], projects = [], bio, email } = $props();

    // ------------------------------------------------------------------ keys
    const KEYS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];
    // D major pentatonic over two octaves: friendly to mash
    const SCALE = [50, 52, 54, 57, 59, 62, 64, 66, 69, 71, 74, 76];
    const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
    const pads = photos.slice(0, KEYS.length).map((p, i) => ({ ...p, key: KEYS[i], note: SCALE[i] }));

    // per-photo analysis: average colour, warmth, saturation, brightness and a 5-colour palette
    let info = $state(pads.map(() => null));
    let grids = []; // 32×12 luminance grids for "play the photo"

    function analyse(src, i) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            const W = 48;
            const H = 36;
            const c = document.createElement('canvas');
            c.width = W;
            c.height = H;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0, W, H);
            const d = g.getImageData(0, 0, W, H).data;
            const px = [];
            let r = 0;
            let gg = 0;
            let b = 0;
            for (let k = 0; k < d.length; k += 4) {
                px.push([d[k], d[k + 1], d[k + 2]]);
                r += d[k];
                gg += d[k + 1];
                b += d[k + 2];
            }
            const n = px.length;
            r /= n;
            gg /= n;
            b /= n;
            const max = Math.max(r, gg, b);
            const min = Math.min(r, gg, b);
            const lum = (0.299 * r + 0.587 * gg + 0.114 * b) / 255;
            const sat = max ? (max - min) / max : 0;
            const warmth = (r - b) / 255; // -1 cool … +1 warm

            // tiny k-means for the palette
            let cents = [0, 0.25, 0.5, 0.75, 0.99].map((q) => px[Math.floor(q * (n - 1))]);
            for (let it = 0; it < 6; it++) {
                const acc = cents.map(() => [0, 0, 0, 0]);
                for (const p of px) {
                    let bi = 0;
                    let bd = Infinity;
                    cents.forEach((cc, ci) => {
                        const dd = (p[0] - cc[0]) ** 2 + (p[1] - cc[1]) ** 2 + (p[2] - cc[2]) ** 2;
                        if (dd < bd) {
                            bd = dd;
                            bi = ci;
                        }
                    });
                    acc[bi][0] += p[0];
                    acc[bi][1] += p[1];
                    acc[bi][2] += p[2];
                    acc[bi][3] += 1;
                }
                cents = acc.map((a, ci) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : cents[ci]));
            }
            const palette = cents
                .map((cc) => ({ cc, l: 0.299 * cc[0] + 0.587 * cc[1] + 0.114 * cc[2] }))
                .sort((a, b2) => a.l - b2.l)
                .map(({ cc }) => `rgb(${cc.map((v) => Math.round(v)).join(',')})`);

            // luminance grid for sonification (32 columns × 12 rows)
            const GW = 32;
            const GH = 12;
            const c2 = document.createElement('canvas');
            c2.width = GW;
            c2.height = GH;
            const g2 = c2.getContext('2d', { willReadFrequently: true });
            g2.drawImage(img, 0, 0, GW, GH);
            const d2 = g2.getImageData(0, 0, GW, GH).data;
            const grid = [];
            for (let x = 0; x < GW; x++) {
                const col = [];
                for (let y = 0; y < GH; y++) {
                    const k = (y * GW + x) * 4;
                    col.push((0.299 * d2[k] + 0.587 * d2[k + 1] + 0.114 * d2[k + 2]) / 255);
                }
                grid.push(col);
            }
            grids[i] = grid;
            info[i] = { lum, sat, warmth, palette, avg: `rgb(${Math.round(r)},${Math.round(gg)},${Math.round(b)})` };
        };
        img.src = src;
    }

    // ------------------------------------------------------------------ sound
    const PRESETS = [
        { id: 'photo', name: 'Photo', note: 'Each key sounds like its photo: warm shots buzz, cool shots ring, bright shots open the filter.' },
        { id: 'tree', name: 'Tree of Life', project: 0, wave: ['triangle', 'sine'], attack: 0.03, release: 1.4, cutoff: 3200, detune: 6, echo: 0.35 },
        { id: 'rag', name: 'Local RAG', project: 1, wave: ['square', 'triangle'], attack: 0.005, release: 0.35, cutoff: 900, detune: 2, echo: 0.15, crush: true },
        { id: 'studio', name: 'Studio', project: 2, wave: ['sawtooth', 'sawtooth'], attack: 0.002, release: 0.5, cutoff: 5200, detune: 14, echo: 0.45 }
    ];
    let preset = $state(PRESETS[0]);
    let tone = $state(0.6); // filter
    let echo = $state(0.35);
    let space = $state(0.4);
    let vol = $state(0.7);

    let A;
    let bus;
    let delay;
    let fb;
    let wetDelay;
    let wetVerb;
    let master;
    let crusher;
    function audio() {
        if (A) return A;
        A = new (window.AudioContext || window.webkitAudioContext)();
        master = A.createGain();
        const comp = A.createDynamicsCompressor();
        master.connect(comp).connect(A.destination);
        bus = A.createGain();
        bus.connect(master);
        // echo
        delay = A.createDelay(1);
        delay.delayTime.value = 60 / BPM * 0.75;
        fb = A.createGain();
        wetDelay = A.createGain();
        const dlp = A.createBiquadFilter();
        dlp.type = 'lowpass';
        dlp.frequency.value = 2400;
        bus.connect(delay);
        delay.connect(dlp).connect(fb).connect(delay);
        dlp.connect(wetDelay).connect(master);
        // space: generated impulse response
        const len = A.sampleRate * 2.6;
        const ir = A.createBuffer(2, len, A.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const dd = ir.getChannelData(ch);
            for (let i = 0; i < len; i++) dd[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6;
        }
        const conv = A.createConvolver();
        conv.buffer = ir;
        wetVerb = A.createGain();
        bus.connect(conv).connect(wetVerb).connect(master);
        // lo-fi crusher for the RAG preset
        crusher = A.createWaveShaper();
        const curve = new Float32Array(256);
        for (let i = 0; i < 256; i++) curve[i] = Math.round(((i / 255) * 2 - 1) * 6) / 6;
        crusher.curve = curve;
        crusher.connect(bus);
        applyFx();
        return A;
    }
    function applyFx() {
        if (!A) return;
        const t = A.currentTime;
        master.gain.setTargetAtTime(vol, t, 0.05);
        fb.gain.setTargetAtTime(echo * 0.6, t, 0.05);
        wetDelay.gain.setTargetAtTime(echo * 0.7, t, 0.05);
        wetVerb.gain.setTargetAtTime(space * 0.9, t, 0.05);
    }
    $effect(() => {
        vol;
        echo;
        space;
        applyFx();
    });

    let lit = $state(new Set());
    let current = $state(0); // pad on the display
    function voice(i, at = 0, dur = null, vel = 1) {
        const a = audio();
        const pad = pads[i];
        const inf = info[i] ?? { lum: 0.5, sat: 0.3, warmth: 0 };
        const P = preset;
        const t0 = a.currentTime + at;
        const w = P.wave ?? (inf.warmth > 0.08 ? ['sawtooth', 'triangle'] : inf.warmth < -0.02 ? ['sine', 'square'] : ['triangle', 'square']);
        const attack = P.attack ?? 0.004 + (1 - inf.sat) * 0.05;
        const release = P.release ?? 0.4 + inf.lum * 1.4;
        const cutoff = (P.cutoff ?? 600 + inf.lum * 4200 + inf.sat * 2000) * (0.25 + tone * 1.5);
        const f = mtof(pad.note);
        const g = a.createGain();
        const lp = a.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 4 + inf.sat * 6;
        lp.frequency.setValueAtTime(cutoff * 2, t0);
        lp.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.6), t0 + release);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.18 * vel, t0 + attack);
        const end = t0 + (dur ?? 0) + release;
        g.gain.setTargetAtTime(0.11 * vel, t0 + attack, 0.1);
        g.gain.setTargetAtTime(0.0001, t0 + (dur ?? 0.05), release / 4);
        w.forEach((type, k) => {
            const o = a.createOscillator();
            o.type = type;
            o.frequency.value = f * (k ? 2 : 1);
            o.detune.value = (k ? 1 : -1) * (P.detune ?? 4 + inf.sat * 10);
            const og = a.createGain();
            og.gain.value = k ? 0.35 : 1;
            o.connect(og).connect(lp);
            o.start(t0);
            o.stop(end + 0.1);
        });
        lp.connect(g).connect(P.crush ? crusher : bus);
        // light the key for as long as it sounds
        setTimeout(() => {
            lit = new Set([...lit, i]);
            current = i;
        }, at * 1000);
        setTimeout(() => {
            lit.delete(i);
            lit = new Set(lit);
        }, (at + Math.max(0.12, dur ?? 0.15)) * 1000);
    }
    function drum(kind, at = 0) {
        const a = audio();
        const t0 = a.currentTime + at;
        if (kind === 'kick') {
            const o = a.createOscillator();
            const g = a.createGain();
            o.frequency.setValueAtTime(150, t0);
            o.frequency.exponentialRampToValueAtTime(42, t0 + 0.25);
            g.gain.setValueAtTime(0.9, t0);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
            o.connect(g).connect(master);
            o.start(t0);
            o.stop(t0 + 0.4);
        } else {
            const b = a.createBuffer(1, a.sampleRate * 0.08, a.sampleRate);
            const d = b.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
            const s = a.createBufferSource();
            s.buffer = b;
            const hp = a.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 7000;
            const g = a.createGain();
            g.gain.value = 0.35;
            s.connect(hp).connect(g).connect(master);
            s.start(t0);
        }
    }

    // ------------------------------------------------------------------ sequencer
    const STEPS = 16;
    let BPM = $state(104);
    const ROWS = pads.length + 2; // pads + kick + hat
    // a pre-loaded pattern so Play sounds good immediately
    const seed = () => {
        const g = Array.from({ length: ROWS }, () => Array(STEPS).fill(false));
        const mel = [5, -1, 7, -1, 8, 7, -1, 5, 4, -1, 5, -1, 2, -1, 4, -1];
        mel.forEach((r, s) => r >= 0 && r < pads.length && (g[r][s] = true));
        [0, 8].forEach((s) => g[0][s] = pads.length > 0);
        [0, 6, 10].forEach((s) => g[ROWS - 2][s] = true);
        for (let s = 2; s < STEPS; s += 4) g[ROWS - 1][s] = true;
        return g;
    };
    let grid = $state(seed());
    let playing = $state(false);
    let step = $state(-1);
    let nextTime = 0;
    let curStep = 0;
    let timer;

    function togglePlay() {
        audio();
        A.resume?.();
        if (scanning) stopScan();
        playing = !playing;
        if (playing) {
            curStep = 0;
            nextTime = A.currentTime + 0.06;
            timer = setInterval(tickSeq, 25);
        } else {
            clearInterval(timer);
            step = -1;
        }
    }
    function tickSeq() {
        const sixteenth = 60 / BPM / 4;
        while (nextTime < A.currentTime + 0.12) {
            const s = curStep;
            const at = nextTime - A.currentTime;
            for (let r = 0; r < pads.length; r++) if (grid[r][s]) voice(r, at, sixteenth * 1.5, s % 4 === 0 ? 1 : 0.8);
            if (grid[ROWS - 2][s]) drum('kick', at);
            if (grid[ROWS - 1][s]) drum('hat', at);
            setTimeout(() => (step = s), at * 1000);
            const swing = s % 2 === 0 ? 1.08 : 0.92;
            nextTime += sixteenth * swing;
            curStep = (curStep + 1) % STEPS;
        }
    }
    const toggleCell = (r, s) => {
        grid[r][s] = !grid[r][s];
        if (grid[r][s] && !playing) r < pads.length ? voice(r, 0, 0.12) : drum(r === ROWS - 2 ? 'kick' : 'hat');
    };
    const clearGrid = () => (grid = Array.from({ length: ROWS }, () => Array(STEPS).fill(false)));
    const randomGrid = () => {
        const g = Array.from({ length: ROWS }, () => Array(STEPS).fill(false));
        let r = (Math.random() * pads.length) | 0;
        for (let s = 0; s < STEPS; s++) {
            if (Math.random() < 0.62) g[r][s] = true;
            r = Math.max(0, Math.min(pads.length - 1, r + (((Math.random() * 5) | 0) - 2)));
        }
        for (let s = 0; s < STEPS; s += 4) g[ROWS - 2][s] = Math.random() < 0.8;
        for (let s = 2; s < STEPS; s += 4) g[ROWS - 1][s] = true;
        grid = g;
    };

    // ------------------------------------------------------------------ play the photo
    let scanning = $state(false);
    let scanX = $state(-1);
    let scanTimer;
    function scan() {
        audio();
        A.resume?.();
        if (playing) togglePlay();
        if (scanning) return stopScan();
        const g = grids[current];
        if (!g) return;
        scanning = true;
        let x = 0;
        const dur = 60 / BPM / 2;
        const notes = SCALE.slice().reverse(); // top of the photo = high notes
        const go = () => {
            if (!scanning) return;
            if (x >= g.length) return stopScan();
            const col = g[x];
            const mean = col.reduce((a, b) => a + b, 0) / col.length;
            // the brightest rows that stand out from the column's average become notes
            const picks = col
                .map((v, y) => ({ v, y }))
                .filter((o) => o.v > mean + 0.08)
                .sort((a, b) => b.v - a.v)
                .slice(0, 2);
            for (const { y, v } of picks) scanVoice(notes[y], dur * 1.4, 0.5 + v * 0.6);
            if (x % 4 === 0) drum('hat');
            scanX = x;
            x += 1;
            scanTimer = setTimeout(go, dur * 1000);
        };
        go();
    }
    function scanVoice(note, dur, vel) {
        // borrow the current pad's timbre at an arbitrary pitch
        const idx = current;
        const saved = pads[idx].note;
        pads[idx].note = note;
        voice(idx, 0, dur, vel);
        pads[idx].note = saved;
    }
    function stopScan() {
        scanning = false;
        clearTimeout(scanTimer);
        scanX = -1;
    }

    // ------------------------------------------------------------------ input
    const held = new Set();
    function keydown(e) {
        if (e.target instanceof Element && e.target.closest('input')) return;
        if (e.repeat) return;
        const k = e.key.toLowerCase();
        const i = KEYS.indexOf(k);
        if (i >= 0 && i < pads.length) {
            held.add(k);
            voice(i, 0, 0.2);
            e.preventDefault();
        } else if (e.key === ' ') {
            togglePlay();
            e.preventDefault();
        }
    }
    function keyup(e) {
        held.delete(e.key.toLowerCase());
    }

    // knobs: drag up/down
    let knob = null;
    function knobDown(e, set, get) {
        knob = { y: e.clientY, v: get(), set };
        e.currentTarget.setPointerCapture(e.pointerId);
    }
    function knobMove(e) {
        if (!knob) return;
        knob.set(Math.max(0, Math.min(1, knob.v + (knob.y - e.clientY) / 150)));
    }
    function knobKey(e, set, get) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(Math.min(1, get() + 0.05));
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(Math.max(0, get() - 0.05));
        else return;
        e.preventDefault();
    }
    const KNOBS = [
        { label: 'Tone', get: () => tone, set: (v) => (tone = v) },
        { label: 'Echo', get: () => echo, set: (v) => (echo = v) },
        { label: 'Space', get: () => space, set: (v) => (space = v) },
        { label: 'Volume', get: () => vol, set: (v) => (vol = v) }
    ];

    // touch/mouse glissando across the photo keys
    let gliss = false;
    let lastPad = -1;
    function padDown(e, i) {
        gliss = true;
        lastPad = i;
        voice(i, 0, 0.2);
        e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    function padEnter(i) {
        if (gliss && i !== lastPad) {
            lastPad = i;
            voice(i, 0, 0.2);
        }
    }

    onMount(() => {
        pads.forEach((p, i) => analyse(p.src, i));
        const up = () => (gliss = false);
        addEventListener('pointerup', up);
        return () => {
            removeEventListener('pointerup', up);
            clearInterval(timer);
            stopScan();
            A?.close();
        };
    });

    const lcdLine = $derived.by(() => {
        if (scanning) return `PLAYING THE PHOTO · COLUMN ${scanX + 1}/32`;
        if (preset.project != null) {
            const p = projects[preset.project];
            return `PRESET ${preset.name.toUpperCase()} · ${p?.status.toUpperCase()}`;
        }
        const inf = info[current];
        const pad = pads[current];
        if (!pad) return '';
        return `${pad.key.toUpperCase()} · ${pad.id} · ${inf ? (inf.warmth > 0.08 ? 'WARM' : inf.warmth < -0.02 ? 'COOL' : 'NEUTRAL') : '...'} · ${inf ? Math.round(inf.lum * 100) + '% BRIGHT' : ''}`;
    });
</script>

<svelte:window onkeydown={keydown} onkeyup={keyup} />

<div class="synth-room">
    <div class="synth">
        <!-- top panel -->
        <div class="top">
            <div class="badge">
                <span class="model">JW–10</span>
                <span class="kind">Photo Synthesizer</span>
            </div>
            <div class="lcd" role="status" aria-live="polite">
                <span class="lcd-a">{lcdLine}</span>
                <span class="lcd-b">BPM {BPM} · {playing ? 'SEQ ▶' : scanning ? 'SCAN ▶' : 'READY'}</span>
            </div>
            <div class="knobs">
                {#each KNOBS as k}
                    <div class="knob-wrap">
                        <div
                            class="knob"
                            style:--v={k.get()}
                            onpointerdown={(e) => knobDown(e, k.set, k.get)}
                            onpointermove={knobMove}
                            onpointerup={() => (knob = null)}
                            onkeydown={(e) => knobKey(e, k.set, k.get)}
                            role="slider"
                            tabindex="0"
                            aria-label={k.label}
                            aria-valuemin="0"
                            aria-valuemax="100"
                            aria-valuenow={Math.round(k.get() * 100)}
                        ></div>
                        <span>{k.label}</span>
                    </div>
                {/each}
            </div>
        </div>

        <!-- middle: display + sequencer -->
        <div class="middle">
            <div class="display">
                <div class="screen" style:--avg={info[current]?.avg ?? '#222'}>
                    {#each pads as p, i (p.id)}
                        <img src={p.src} alt={i === current ? p.alt : ''} class:on={i === current} />
                    {/each}
                    {#if scanning}
                        <div class="playhead" style:left="{((scanX + 0.5) / 32) * 100}%"></div>
                    {/if}
                    <div class="flash" class:go={lit.has(current)}></div>
                </div>
                <div class="palette" aria-label="Colour palette of the current photo">
                    {#each info[current]?.palette ?? [] as c}<span style:background={c}></span>{/each}
                </div>
                <div class="display-row">
                    <button class="btn big" onclick={scan} aria-pressed={scanning}>{scanning ? 'Stop' : 'Play this photo'}</button>
                    <p class="cap">{pads[current]?.exif}</p>
                </div>
            </div>

            <div class="seq">
                <div class="seq-head">
                    <button class="btn" onclick={togglePlay} aria-pressed={playing}>{playing ? 'Stop' : 'Play'} <kbd>space</kbd></button>
                    <label class="bpm">
                        BPM
                        <input type="range" min="70" max="150" bind:value={BPM} aria-label="Tempo" />
                    </label>
                    <button class="btn ghost" onclick={randomGrid}>Dice</button>
                    <button class="btn ghost" onclick={clearGrid}>Clear</button>
                </div>
                <div class="grid" style:--steps={STEPS} role="grid" aria-label="Step sequencer">
                    {#each grid as row, r}
                        <div class="row" role="row">
                            <span class="row-label" style:background-image={r < pads.length ? `url(${pads[r].src})` : 'none'}>
                                {r < pads.length ? pads[r].key.toUpperCase() : r === ROWS - 2 ? 'KICK' : 'HAT'}
                            </span>
                            {#each row as on, s}
                                <button
                                    class="cell"
                                    class:on
                                    class:beat={s % 4 === 0}
                                    class:now={s === step}
                                    style:--c={r < pads.length ? info[r]?.palette?.[4] ?? '#ff8a3d' : '#e9e4d8'}
                                    onclick={() => toggleCell(r, s)}
                                    aria-label={`${r < pads.length ? pads[r].key : r === ROWS - 2 ? 'kick' : 'hat'} step ${s + 1}`}
                                    aria-pressed={on}
                                ></button>
                            {/each}
                        </div>
                    {/each}
                </div>
            </div>
        </div>

        <!-- presets -->
        <div class="presets">
            <span class="plabel">Presets</span>
            {#each PRESETS as p}
                <button class="preset" class:on={preset.id === p.id} onclick={() => ((preset = p), audio(), voice(current, 0, 0.3))}>{p.name}</button>
            {/each}
        </div>

        <!-- the photo keyboard -->
        <div class="keys" role="group" aria-label="Photo keyboard">
            {#each pads as p, i (p.id)}
                <button
                    class="key"
                    class:down={lit.has(i)}
                    onpointerdown={(e) => padDown(e, i)}
                    onpointerenter={() => padEnter(i)}
                    onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.stopPropagation(), voice(i, 0, 0.2))}
                    aria-label={`Play ${p.alt}`}
                    style:--glow={info[i]?.palette?.[4] ?? '#fff'}
                >
                    <img src={p.src} alt="" draggable="false" />
                    <span class="keycap">{p.key.toUpperCase()}</span>
                </button>
            {/each}
        </div>
    </div>

    <!-- the manual -->
    <section class="manual">
        <h2>Owner's manual</h2>
        <div class="cols">
            <div>
                <h3>1 · About the builder</h3>
                <p>{bio.short} Every key on this thing is a photo I took on a {bio.camera} with a {bio.lens}.</p>
                <p>Its sound is computed from its colors: warm photos buzz (sawtooth), cool ones ring (sine), bright ones open the filter, saturated ones resonate.</p>
            </div>
            <div>
                <h3>2 · Presets (projects)</h3>
                {#if preset.project != null}
                    {@const p = projects[preset.project]}
                    <p><b>{p.name}.</b> {p.blurb}</p>
                    <p class="small">{p.stack.join(' · ')}{#if p.href} · <a href={p.href}>open it</a>{/if}</p>
                {:else}
                    <p>Each preset is one of my projects. Pick one above to hear it and read about it here.</p>
                {/if}
            </div>
            <div>
                <h3>3 · Service &amp; support</h3>
                <p>Play the keys with <kbd>A</kbd>–<kbd>;</kbd>, or drag across them. <kbd>Space</kbd> runs the sequencer. "Play this photo" reads the picture left to right and turns its highlights into notes.</p>
                <p>Send fan mail to <a href={`mailto:${email}`}>{email}</a>.</p>
            </div>
        </div>
    </section>
</div>

<style>
    .synth-room {
        min-height: 100dvh;
        padding: 3.8rem clamp(0.6rem, 2vw, 2rem) 2rem;
        display: grid;
        gap: 2rem;
        justify-items: center;
    }
    .synth {
        width: min(1180px, 100%);
        background:
            linear-gradient(180deg, rgba(255, 255, 255, 0.5), transparent 4%),
            #ece6d6;
        border-radius: 14px;
        padding: 18px 20px 22px;
        box-shadow:
            0 0 0 2px #2a2621,
            0 3px 0 6px #2a2621,
            0 40px 60px -30px rgba(0, 0, 0, 0.8);
        display: grid;
        gap: 16px;
        color: #2a2621;
        font-family: 'Michroma', sans-serif;
    }

    /* top */
    .top {
        display: grid;
        grid-template-columns: auto 1fr auto;
        gap: 20px;
        align-items: center;
    }
    .badge {
        display: grid;
    }
    .model {
        font: 400 1.9rem/1 'Michroma', sans-serif;
        letter-spacing: -0.02em;
        color: #ff5b1f;
    }
    .kind {
        font-size: 0.6rem;
        letter-spacing: 0.25em;
        text-transform: uppercase;
        margin-top: 4px;
    }
    .lcd {
        background: #9fb38a;
        border: 4px solid #2a2621;
        border-radius: 4px;
        padding: 6px 10px;
        display: grid;
        gap: 2px;
        box-shadow: inset 0 0 14px rgba(0, 0, 0, 0.35);
        min-width: 0;
        font: 400 0.9rem/1.2 'Silkscreen', ui-monospace, monospace;
        color: #1f2a16;
    }
    .lcd span {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .lcd-b {
        opacity: 0.6;
        font-size: 0.75rem;
    }
    .knobs {
        display: flex;
        gap: 14px;
    }
    .knob-wrap {
        display: grid;
        justify-items: center;
        gap: 5px;
        font-size: 0.5rem;
        letter-spacing: 0.15em;
        text-transform: uppercase;
    }
    .knob {
        width: 50px;
        height: 50px;
        border-radius: 50%;
        background:
            radial-gradient(circle, #2a2621 0 15px, transparent 16px),
            conic-gradient(from 225deg, #ff5b1f calc(var(--v) * 270deg), #cfc6b2 0 270deg, transparent 0);
        position: relative;
        cursor: ns-resize;
        touch-action: none;
    }
    .knob::after {
        content: '';
        position: absolute;
        left: 50%;
        top: 50%;
        width: 3px;
        height: 14px;
        margin-left: -1.5px;
        background: #ece6d6;
        transform-origin: 50% 0;
        transform: rotate(calc(225deg + var(--v) * 270deg));
    }
    .knob:focus-visible {
        outline: 2px solid #ff5b1f;
        outline-offset: 3px;
    }

    /* middle */
    .middle {
        display: grid;
        grid-template-columns: minmax(260px, 0.9fr) 1.4fr;
        gap: 18px;
    }
    .display {
        display: grid;
        gap: 8px;
        align-content: start;
    }
    .screen {
        position: relative;
        aspect-ratio: 4 / 3;
        background: var(--avg);
        border: 4px solid #2a2621;
        border-radius: 4px;
        overflow: hidden;
        transition: background 0.4s;
    }
    .screen img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        opacity: 0;
        transition: opacity 0.18s;
    }
    .screen img.on {
        opacity: 1;
    }
    .playhead {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 3px;
        margin-left: -1.5px;
        background: #ff5b1f;
        box-shadow: 0 0 12px #ff5b1f;
    }
    .flash {
        position: absolute;
        inset: 0;
        background: #fff;
        opacity: 0;
        mix-blend-mode: soft-light;
        transition: opacity 0.4s;
        pointer-events: none;
    }
    .flash.go {
        opacity: 0.55;
        transition: none;
    }
    .palette {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        height: 18px;
        border: 2px solid #2a2621;
    }
    .display-row {
        display: flex;
        align-items: center;
        gap: 10px;
    }
    .cap {
        font: 400 0.65rem 'Silkscreen', monospace;
        opacity: 0.7;
    }
    .btn {
        font: 400 0.62rem 'Michroma', sans-serif;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        padding: 0.6rem 0.8rem;
        border: 2px solid #2a2621;
        background: #2a2621;
        color: #ece6d6;
        cursor: pointer;
        border-radius: 3px;
        white-space: nowrap;
    }
    .btn.big {
        background: #ff5b1f;
        border-color: #2a2621;
        color: #fff;
    }
    .btn.ghost {
        background: transparent;
        color: #2a2621;
    }
    .btn[aria-pressed='true'] {
        background: #ff5b1f;
        color: #fff;
    }
    .btn:focus-visible,
    .cell:focus-visible,
    .preset:focus-visible,
    .key:focus-visible {
        outline: 2px solid #ff5b1f;
        outline-offset: 2px;
    }
    kbd {
        font: 400 0.6rem 'Silkscreen', monospace;
        opacity: 0.75;
        margin-left: 4px;
    }
    .seq {
        display: grid;
        gap: 8px;
        align-content: start;
        min-width: 0;
    }
    .seq-head {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
    }
    .bpm {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 0.55rem;
        letter-spacing: 0.15em;
    }
    .bpm input {
        accent-color: #ff5b1f;
        width: 110px;
    }
    .grid {
        display: grid;
        gap: 3px;
        background: #2a2621;
        padding: 6px;
        border-radius: 4px;
    }
    .row {
        display: grid;
        grid-template-columns: 44px repeat(var(--steps), 1fr);
        gap: 3px;
    }
    .row-label {
        font: 400 0.55rem/1 'Silkscreen', monospace;
        color: #fff;
        display: grid;
        place-items: center;
        background-size: cover;
        background-position: center;
        background-color: #555;
        text-shadow: 0 0 4px #000, 0 0 2px #000;
        border-radius: 2px;
    }
    .cell {
        height: 19px;
        border: 0;
        border-radius: 2px;
        background: #4a443c;
        cursor: pointer;
        padding: 0;
    }
    .cell.beat {
        background: #5b544a;
    }
    .cell.on {
        background: var(--c);
        box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.25);
    }
    .cell.now {
        outline: 2px solid #fff;
        outline-offset: -2px;
    }
    .cell.now.on {
        filter: brightness(1.4);
    }

    /* presets */
    .presets {
        display: flex;
        gap: 6px;
        align-items: center;
        flex-wrap: wrap;
    }
    .plabel {
        font-size: 0.55rem;
        letter-spacing: 0.2em;
        text-transform: uppercase;
        margin-right: 6px;
    }
    .preset {
        font: 400 0.6rem 'Michroma', sans-serif;
        letter-spacing: 0.08em;
        padding: 0.55rem 0.9rem;
        background: #d9d0bc;
        border: 0;
        border-bottom: 4px solid #a99f88;
        color: #2a2621;
        cursor: pointer;
        border-radius: 3px;
    }
    .preset.on {
        background: #ff5b1f;
        border-bottom-color: #b33a0d;
        color: #fff;
        transform: translateY(2px);
        border-bottom-width: 2px;
    }

    /* photo keys */
    .keys {
        display: grid;
        grid-template-columns: repeat(10, 1fr);
        gap: 4px;
        background: #2a2621;
        padding: 6px 6px 0;
        border-radius: 4px 4px 0 0;
        touch-action: none;
    }
    .key {
        position: relative;
        height: clamp(130px, 22vh, 210px);
        border: 0;
        padding: 0;
        border-radius: 0 0 6px 6px;
        overflow: hidden;
        cursor: pointer;
        transform-origin: top;
        transition:
            transform 0.06s,
            filter 0.2s;
        filter: brightness(0.82) saturate(0.85);
        box-shadow: 0 6px 0 #14120f;
    }
    .key img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        pointer-events: none;
    }
    .key.down {
        transform: perspective(500px) rotateX(-4deg) translateY(3px);
        filter: brightness(1.15) saturate(1.2);
        box-shadow:
            0 2px 0 #14120f,
            0 0 24px var(--glow);
    }
    .keycap {
        position: absolute;
        bottom: 8px;
        left: 50%;
        transform: translateX(-50%);
        font: 400 0.7rem 'Silkscreen', monospace;
        color: #fff;
        background: rgba(0, 0, 0, 0.55);
        padding: 2px 6px;
        border-radius: 2px;
    }

    /* manual */
    .manual {
        width: min(1180px, 100%);
        color: #ece6d6;
        font-family: 'IBM Plex Sans', system-ui, sans-serif;
    }
    .manual h2 {
        font: 400 1.1rem 'Michroma', sans-serif;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        border-bottom: 1px solid rgba(236, 230, 214, 0.3);
        padding-bottom: 0.5rem;
    }
    .cols {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 2rem;
        margin-top: 1rem;
    }
    .manual h3 {
        font: 400 0.7rem 'Michroma', sans-serif;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: #ff8a5b;
        margin-bottom: 0.5rem;
    }
    .manual p {
        line-height: 1.55;
        font-size: 0.92rem;
        margin-bottom: 0.6rem;
        opacity: 0.88;
    }
    .manual a {
        color: #ff8a5b;
    }
    .manual kbd {
        font-size: 0.7rem;
        border: 1px solid currentColor;
        padding: 0 3px;
        margin: 0;
    }
    .small {
        font-size: 0.8rem !important;
        opacity: 0.6 !important;
    }
    @media (max-width: 900px) {
        .top {
            grid-template-columns: 1fr;
        }
        .middle {
            grid-template-columns: 1fr;
        }
        .cols {
            grid-template-columns: 1fr;
        }
        .keys {
            grid-template-columns: repeat(5, 1fr);
        }
        .key {
            height: 110px;
        }
        .row {
            grid-template-columns: 34px repeat(var(--steps), 1fr);
            gap: 2px;
        }
        .cell {
            height: 16px;
        }
    }
</style>
