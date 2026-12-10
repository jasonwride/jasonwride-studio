<script>
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   portraits: { id: string, src: string, alt: string }[],
     *   landscapes: { id: string, src: string, alt: string, place: string }[],
     *   portrait: string,
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string, camera: string, lens: string },
     *   email: string,
     *   numbers: { label: string, value: string, spoken: string }[]
     * }}
     */
    let { portraits = [], landscapes = [], portrait, projects = [], bio, email, numbers = [] } = $props();

    // ------------------------------------------------------------------ stations
    const STATIONS = [
        { f: 88.5, call: 'KJWR', name: 'The Morning Show', tag: 'Talk · Who is this guy', key: 'morning' },
        { f: 92.3, call: 'KGLD', name: 'Golden Hour FM', tag: 'Ambient · Landscapes', key: 'golden' },
        { f: 96.9, call: 'KPIX', name: 'Portrait Hits', tag: 'Top 7 · People', key: 'hits' },
        { f: 101.1, call: 'KBLD', name: 'The Build', tag: 'Lo-fi · Projects', key: 'build' },
        { f: 104.7, call: 'KHEY', name: 'Request Line', tag: 'Call in · Contact', key: 'call' },
        { f: 107.3, call: '????', name: '', tag: '', key: 'numbers', hidden: true }
    ];
    const MIN = 87.5;
    const MAX = 108.5;
    const BW = 0.38; // how far off-frequency a station is still audible

    let power = $state(false);
    let freq = $state(90.4);
    let target = 90.4; // needle eases toward this
    let volume = $state(0.7);
    let voiceOn = $state(true);
    let t = 0;
    let beat = $state(0);

    const strengthOf = (s, f) => Math.max(0, 1 - Math.abs(f - s.f) / BW) ** 1.6;
    const strengths = $derived(STATIONS.map((s) => strengthOf(s, freq)));
    const best = $derived(strengths.reduce((bi, v, i, a) => (v > a[bi] ? i : bi), 0));
    const signal = $derived(strengths[best]);
    const station = $derived(signal > 0.02 ? STATIONS[best] : null);
    const locked = $derived(signal > 0.85);

    // ------------------------------------------------------------------ audio
    let A;
    let bus;
    let master;
    let analyser;
    let noiseGain;
    let noiseBuf;
    const gains = {};
    const ctl = {}; // per-station state for the scheduler
    let schedTimer;

    const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

    function softClip(k = 2.2) {
        const n = 1024;
        const c = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const x = (i / (n - 1)) * 2 - 1;
            c[i] = Math.tanh(k * x) / Math.tanh(k);
        }
        return c;
    }

    function initAudio() {
        A = new (window.AudioContext || window.webkitAudioContext)();
        bus = A.createGain();
        const hp = A.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 160;
        const lp = A.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 5200;
        const shaper = A.createWaveShaper();
        shaper.curve = softClip();
        master = A.createGain();
        master.gain.value = volume;
        analyser = A.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.7;
        bus.connect(hp).connect(lp).connect(shaper).connect(master).connect(analyser).connect(A.destination);

        noiseBuf = A.createBuffer(1, A.sampleRate * 2, A.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        const ns = A.createBufferSource();
        ns.buffer = noiseBuf;
        ns.loop = true;
        const nf = A.createBiquadFilter();
        nf.type = 'bandpass';
        nf.frequency.value = 2400;
        nf.Q.value = 0.5;
        noiseGain = A.createGain();
        noiseGain.gain.value = 0;
        ns.connect(nf).connect(noiseGain).connect(bus);
        ns.start();

        for (const s of STATIONS) {
            const g = A.createGain();
            g.gain.value = 0;
            g.connect(bus);
            gains[s.key] = g;
            ctl[s.key] = { next: A.currentTime + 0.1, step: 0 };
        }
        startPads();
        schedTimer = setInterval(schedule, 25);
    }

    // continuous pad voices for Golden Hour
    let pad = [];
    function startPads() {
        const lp = A.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1100;
        lp.connect(gains.golden);
        const lfo = A.createOscillator();
        const lfoG = A.createGain();
        lfo.frequency.value = 0.08;
        lfoG.gain.value = 500;
        lfo.connect(lfoG).connect(lp.frequency);
        lfo.start();
        for (let v = 0; v < 4; v++) {
            const g = A.createGain();
            g.gain.value = 0.05;
            g.connect(lp);
            const oscs = [-7, 7].map((det) => {
                const o = A.createOscillator();
                o.type = 'sawtooth';
                o.detune.value = det;
                o.connect(g);
                o.start();
                return o;
            });
            pad.push(oscs);
        }
    }

    function env(dest, { type = 'sine', f, at, dur, vol, attack = 0.005, slideTo, q }) {
        const o = A.createOscillator();
        const g = A.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f, at);
        if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(vol, at + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        o.connect(g).connect(dest);
        o.start(at);
        o.stop(at + dur + 0.05);
    }
    function hit(dest, { at, dur, vol, freq: f = 6000, type = 'highpass', q = 0.8 }) {
        const s = A.createBufferSource();
        s.buffer = noiseBuf;
        const fl = A.createBiquadFilter();
        fl.type = type;
        fl.frequency.value = f;
        fl.Q.value = q;
        const g = A.createGain();
        g.gain.setValueAtTime(vol, at);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        s.connect(fl).connect(g).connect(dest);
        s.start(at, Math.random());
        s.stop(at + dur + 0.02);
    }

    const GOLD_CHORDS = [
        [62, 66, 69, 73],
        [59, 62, 66, 69],
        [55, 59, 62, 66],
        [57, 61, 64, 66]
    ];
    const HIT_ROOTS = [45, 41, 48, 43];
    const PENTA = [57, 60, 62, 64, 67, 69, 72, 74, 76];
    const BUILD_CHORDS = [
        [53, 57, 60, 64, 67],
        [52, 55, 59, 62],
        [50, 53, 57, 60, 64],
        [48, 52, 55, 59]
    ];

    function schedule() {
        if (!A) return;
        const ahead = A.currentTime + 0.15;
        for (let i = 0; i < STATIONS.length; i++) {
            const s = STATIONS[i];
            const c = ctl[s.key];
            const audible = strengths[i] > 0.01;
            if (!audible) {
                c.next = Math.max(c.next, A.currentTime);
                continue;
            }
            const out = gains[s.key];
            while (c.next < ahead) {
                const at = Math.max(c.next, A.currentTime);
                if (s.key === 'golden') {
                    const ch = GOLD_CHORDS[c.step % 4];
                    pad.forEach((oscs, v) => oscs.forEach((o) => o.frequency.setTargetAtTime(mtof(ch[v] - 12), at, 0.6)));
                    if (Math.random() < 0.8)
                        env(out, { f: mtof(ch[(Math.random() * 4) | 0] + 12), at: at + 1.3, dur: 3, vol: 0.06, attack: 0.02 });
                    c.next += 4;
                } else if (s.key === 'hits') {
                    const st = c.step % 16;
                    const bar = Math.floor(c.step / 16) % 4;
                    if (st === 0 || st === 8 || (st === 10 && bar % 2)) {
                        env(out, { f: 140, slideTo: 40, at, dur: 0.28, vol: 0.7 });
                        if (st === 0 || st === 8) setTimeout(() => (beat += 1), (at - A.currentTime) * 1000);
                    }
                    if (st === 4 || st === 12) {
                        hit(out, { at, dur: 0.16, vol: 0.35, freq: 1800, type: 'bandpass' });
                        env(out, { f: 210, at, dur: 0.08, vol: 0.15, type: 'triangle' });
                    }
                    if (st % 2 === 0) hit(out, { at, dur: st % 4 === 2 ? 0.09 : 0.03, vol: 0.12 });
                    if ([0, 3, 6, 10, 14].includes(st))
                        env(out, { type: 'triangle', f: mtof(HIT_ROOTS[bar] + (st === 10 ? 12 : 0)), at, dur: 0.22, vol: 0.32 });
                    if (Math.random() < (st % 4 === 0 ? 0.45 : 0.18))
                        env(out, { type: 'square', f: mtof(PENTA[(Math.random() * PENTA.length) | 0]), at, dur: 0.14, vol: 0.05 });
                    c.next += 60 / 112 / 4;
                } else if (s.key === 'build') {
                    const st = c.step % 8; // 8th notes, swung
                    const bar = Math.floor(c.step / 8) % 4;
                    if (st === 0)
                        BUILD_CHORDS[bar].forEach((m, k) =>
                            env(out, { type: k % 2 ? 'triangle' : 'sine', f: mtof(m), at: at + k * 0.018, dur: 2.2, vol: 0.06, attack: 0.01 })
                        );
                    if (st === 0 || st === 5) env(out, { f: 90, slideTo: 45, at, dur: 0.3, vol: 0.45 });
                    if (st === 2 || st === 6) hit(out, { at, dur: 0.07, vol: 0.18, freq: 3000, type: 'bandpass', q: 2 });
                    if (Math.random() < 0.5) hit(out, { at: at + Math.random() * 0.3, dur: 0.008, vol: 0.25, freq: 4000 });
                    if (st === 3 && Math.random() < 0.6)
                        env(out, { f: mtof(BUILD_CHORDS[bar][(Math.random() * 3) | 0] + 12), at, dur: 0.9, vol: 0.05 });
                    const e8 = 60 / 78 / 2;
                    c.next += st % 2 === 0 ? e8 * 1.3 : e8 * 0.7;
                } else if (s.key === 'morning') {
                    [72, 76, 79, 84].forEach((m, k) => env(out, { f: mtof(m), at: at + k * 0.22, dur: 1.4, vol: 0.12 }));
                    env(out, { f: mtof(48), at, dur: 6, vol: 0.05, attack: 0.8, type: 'triangle' });
                    c.next += 7;
                } else if (s.key === 'call') {
                    // US ringback: 440 + 480 Hz, 2 s on, 4 s off
                    env(out, { f: 440, at, dur: 2, vol: 0.12, attack: 0.02 });
                    env(out, { f: 480, at, dur: 2, vol: 0.12, attack: 0.02 });
                    c.next += 6;
                } else if (s.key === 'numbers') {
                    env(out, { f: 1000, at, dur: 0.25, vol: 0.12 });
                    env(out, { f: 1000, at: at + 0.4, dur: 0.25, vol: 0.12 });
                    env(out, { f: mtof(33), at, dur: 5, vol: 0.12, attack: 1, type: 'sawtooth' });
                    c.next += 5;
                }
                c.step++;
            }
        }
    }

    function mix() {
        if (!A) return;
        const now = A.currentTime;
        STATIONS.forEach((s, i) => gains[s.key].gain.setTargetAtTime(strengths[i] * 0.9, now, 0.05));
        // static fills in wherever no station is strong, plus a hiss under weak ones
        const wobble = 0.85 + Math.sin(t * 7) * 0.1 + Math.random() * 0.05;
        noiseGain.gain.setTargetAtTime(Math.max(0.02, (1 - signal) * 0.35 * wobble), now, 0.03);
        master.gain.setTargetAtTime(power ? volume : 0, now, 0.05);
    }

    // ------------------------------------------------------------------ speech
    const synth = () => (typeof speechSynthesis !== 'undefined' ? speechSynthesis : null);
    let speaking = $state(null); // station key currently talking
    let spokenText = $state('');
    let wordAt = $state(-1);
    let scriptIdx = 0;
    let speakTimer;

    const MORNING = () => [
        `Good morning, you're listening to K J W R, the morning show on Jason F M. I'm your host, Jason Wride.`,
        `${bio.short} I'm based out of ${bio.where}.`,
        `Most of my photos come off a ${bio.camera} with a ${bio.lens}, usually wide open, usually at golden hour.`,
        `Stick around. Turn the dial for photos, projects, and the request line. And if you hear numbers, don't ask.`
    ];

    function speak(key) {
        const s = synth();
        if (!s || !voiceOn || !power) return;
        s.cancel();
        let text;
        if (key === 'morning') {
            const lines = MORNING();
            text = lines[scriptIdx++ % lines.length];
        } else {
            const n = numbers[scriptIdx++ % numbers.length];
            text = n.spoken;
        }
        const u = new SpeechSynthesisUtterance(text);
        u.rate = key === 'numbers' ? 0.8 : 1.04;
        u.pitch = key === 'numbers' ? 0.4 : 0.95;
        u.volume = Math.min(1, volume * 1.2);
        u.onboundary = (e) => (wordAt = e.charIndex);
        u.onend = () => {
            if (speaking !== key) return;
            wordAt = -1;
            speakTimer = setTimeout(() => speaking === key && speak(key), key === 'numbers' ? 1800 : 900);
        };
        speaking = key;
        spokenText = text;
        wordAt = 0;
        s.speak(u);
    }
    function hush() {
        clearTimeout(speakTimer);
        speaking = null;
        wordAt = -1;
        synth()?.cancel();
    }

    $effect(() => {
        const talky = station && (station.key === 'morning' || station.key === 'numbers') && signal > 0.6 && power && voiceOn;
        if (talky && speaking !== station.key) {
            scriptIdx = 0;
            speak(station.key);
        } else if (!talky && speaking && (signal < 0.45 || station?.key !== speaking || !power || !voiceOn)) {
            hush();
        }
    });

    // captions without speech: cycle through the script on a timer
    let captionIdx = $state(0);
    const captions = $derived(MORNING());
    const numberIdx = $derived(captionIdx % Math.max(1, numbers.length));

    // ------------------------------------------------------------------ visuals
    let staticCanvas;
    let grille = $state(Array(80).fill(0));
    let jitter = $state(0);
    let slide = $state(0);

    function drawStatic() {
        if (!staticCanvas) return;
        const g = staticCanvas.getContext('2d');
        const w = staticCanvas.width;
        const h = staticCanvas.height;
        const img = g.createImageData(w, h);
        const d = img.data;
        for (let y = 0; y < h; y++) {
            const band = Math.random() < 0.04 ? 60 : 0;
            for (let x = 0; x < w; x++) {
                const v = (Math.random() * 200 + band) | 0;
                const i = (y * w + x) * 4;
                d[i] = v;
                d[i + 1] = v;
                d[i + 2] = v;
                d[i + 3] = 255;
            }
        }
        g.putImageData(img, 0, 0);
    }

    function frame() {
        t += 1 / 60;
        // needle easing
        freq += (target - freq) * 0.18;
        if (Math.abs(target - freq) < 0.001) freq = target;
        mix();
        if (power) {
            if (signal < 0.98) drawStatic();
            jitter = (1 - signal) * (Math.random() - 0.5) * 18;
            if (analyser) {
                const bins = new Uint8Array(analyser.frequencyBinCount);
                analyser.getByteFrequencyData(bins);
                grille = grille.map((_, i) => bins[2 + ((i * 1.7) | 0)] / 255);
            }
        } else {
            grille = grille.map((v) => v * 0.9);
        }
    }

    // ------------------------------------------------------------------ controls
    const clamp = (f) => Math.max(MIN, Math.min(MAX, f));
    const pctOf = (f) => ((f - MIN) / (MAX - MIN)) * 100;

    function togglePower() {
        if (!A) initAudio();
        A.resume?.();
        power = !power;
        click();
        if (!power) hush();
    }
    function click() {
        if (!A) return;
        hit(A.destination, { at: A.currentTime, dur: 0.04, vol: 0.4, freq: 2500, type: 'bandpass' });
    }

    let dialEl;
    let dragging = false;
    function dialDown(e) {
        dragging = true;
        dialEl.setPointerCapture(e.pointerId);
        dialMove(e);
    }
    function dialMove(e) {
        if (!dragging) return;
        const r = dialEl.getBoundingClientRect();
        target = clamp(MIN + ((e.clientX - r.left) / r.width) * (MAX - MIN));
    }

    let knobDrag = null;
    function knobDown(e) {
        knobDrag = { y: e.clientY, x: e.clientX, f: target };
        e.currentTarget.setPointerCapture(e.pointerId);
    }
    function knobMove(e) {
        if (!knobDrag) return;
        const d = (e.clientX - knobDrag.x - (e.clientY - knobDrag.y)) / 60;
        target = clamp(knobDrag.f + d);
    }

    function wheel(e) {
        e.preventDefault();
        target = clamp(target + (e.deltaY + e.deltaX) * 0.004);
    }

    function keys(e) {
        if (e.target instanceof Element && e.target.closest('input, textarea')) return;
        if (e.key === 'ArrowRight') target = clamp(target + 0.1);
        else if (e.key === 'ArrowLeft') target = clamp(target - 0.1);
        else if (e.key === ']' || e.key === 'PageUp') seek(1);
        else if (e.key === '[' || e.key === 'PageDown') seek(-1);
        else return;
        e.preventDefault();
    }

    let seeking = false;
    function seek(dir) {
        if (seeking) return;
        const list = STATIONS.filter((s) => !s.hidden || foundSecret);
        const nextSt = dir > 0 ? list.find((s) => s.f > target + 0.05) : [...list].reverse().find((s) => s.f < target - 0.05);
        const dest = nextSt ? nextSt.f : dir > 0 ? list[0].f : list[list.length - 1].f;
        seeking = true;
        // sweep slowly so you hear the static pass by
        const startF = target;
        const t0 = performance.now();
        const dur = Math.min(1400, 180 * Math.abs(dest - startF));
        const go = (now) => {
            const k = Math.min(1, (now - t0) / dur);
            target = startF + (dest - startF) * (1 - (1 - k) ** 3);
            if (k < 1) requestAnimationFrame(go);
            else seeking = false;
        };
        requestAnimationFrame(go);
    }
    const preset = (s) => {
        click();
        target = s.f;
    };

    // the secret station shows up on the presets once you find it
    let foundSecret = $state(false);
    $effect(() => {
        if (station?.key === 'numbers' && locked && !foundSecret) {
            foundSecret = true;
        }
    });

    onMount(() => {
        let raf;
        const loop = () => {
            frame();
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        const slides = setInterval(() => (slide += 1), 5200);
        const caps = setInterval(() => (captionIdx += 1), 5600);
        return () => {
            cancelAnimationFrame(raf);
            clearInterval(slides);
            clearInterval(caps);
            clearInterval(schedTimer);
            hush();
            A?.close();
        };
    });

    const mhz = (f) => f.toFixed(1);
    const scaleNums = [88, 90, 92, 94, 96, 98, 100, 102, 104, 106, 108];
    const ticks = Array.from({ length: (108 - 88) * 5 + 1 }, (_, i) => 88 + i * 0.2);

    // word highlighting for spoken captions
    function splitSpoken(text, at) {
        if (at < 0) return [text, '', ''];
        const end = text.indexOf(' ', at);
        return [text.slice(0, at), text.slice(at, end < 0 ? undefined : end), end < 0 ? '' : text.slice(end)];
    }
</script>

<svelte:window onkeydown={keys} />

<div class="room">
    <!-- the "broadcast": whatever station you're on paints this screen -->
    <section class="screen" class:on={power} aria-live="polite">
        <div
            class="broadcast"
            style:opacity={power ? Math.min(1, signal * 1.25) : 0}
            style:filter="blur({(1 - signal) * 6}px) saturate({0.4 + signal * 0.6})"
            style:transform="translateX({jitter}px)"
        >
            {#if station?.key === 'morning'}
                <div class="morning">
                    <div class="host">
                        <img src={portrait} alt="Jason Wride, your host" />
                        <span class="onair" class:lit={speaking === 'morning' || !voiceOn}>On Air</span>
                    </div>
                    <div class="mic">
                        <p class="kick">KJWR 88.5 · The Morning Show</p>
                        {#if speaking === 'morning'}
                            {@const [a, w, b] = splitSpoken(spokenText, wordAt)}
                            <p class="talk">{a}<mark>{w}</mark>{b}</p>
                        {:else}
                            <p class="talk">{captions[captionIdx % captions.length]}</p>
                        {/if}
                    </div>
                </div>
            {:else if station?.key === 'golden'}
                <div class="golden">
                    {#each landscapes as l, i (l.id)}
                        <img src={l.src} alt={l.alt} class:show={slide % landscapes.length === i} />
                    {/each}
                    <p class="place">
                        <span>KGLD 92.3 · Golden Hour FM</span>
                        <span>Now showing: {landscapes[slide % landscapes.length]?.place}</span>
                    </p>
                </div>
            {:else if station?.key === 'hits'}
                <div class="hits">
                    <p class="kick">KPIX 96.9 · The Portrait Hits Top {portraits.length}</p>
                    <ol>
                        {#each portraits as p, i (p.id)}
                            <li class:bump={beat % portraits.length === i}>
                                <span class="rank">{i + 1}</span>
                                <img src={p.src} alt={p.alt} />
                            </li>
                        {/each}
                    </ol>
                </div>
            {:else if station?.key === 'build'}
                <div class="build">
                    <p class="kick">KBLD 101.1 · The Build — lo-fi beats to ship side projects to</p>
                    <div class="segments">
                        {#each projects as p, i}
                            <article>
                                <span class="seg">Segment {i + 1}</span>
                                <h3>{p.name}</h3>
                                <p>{p.blurb}</p>
                                <p class="stack">{p.stack.join(' · ')}</p>
                                {#if p.href}<a href={p.href}>Tune in →</a>{:else}<span class="muted">{p.status}</span>{/if}
                            </article>
                        {/each}
                    </div>
                </div>
            {:else if station?.key === 'call'}
                <div class="call">
                    <p class="kick">KHEY 104.7 · The Request Line is open</p>
                    <p class="lines">Lines are open. Caller, you're on the air.</p>
                    <a class="number" href={`mailto:${email}?subject=Request for Jason FM`}>{email}</a>
                    <p class="muted">Requests, photo sessions, internships, or just a hello. No hold music, promise. (OK, a little.)</p>
                </div>
            {:else if station?.key === 'numbers'}
                <div class="numbers">
                    <p class="nlabel">{numbers[numberIdx]?.label}</p>
                    <p class="nvalue">{numbers[numberIdx]?.value}</p>
                    <p class="nfoot">107.3 · you weren't supposed to find this</p>
                </div>
            {/if}
        </div>
        <canvas
            bind:this={staticCanvas}
            width="160"
            height="90"
            class="static"
            style:opacity={power ? Math.max(0.05, (1 - signal) * 0.95) : 0}
            aria-hidden="true"
        ></canvas>
        {#if !power}
            <div class="off">
                <p>Jason FM is off.</p>
                <button class="power-big" onclick={togglePower}>Turn it on</button>
                <p class="small">(It makes sound. That's the point.)</p>
            </div>
        {:else if !station}
            <p class="lost">~ {mhz(freq)} MHz · nothing but static ~</p>
        {/if}
    </section>

    <!-- the radio -->
    <section class="radio" aria-label="Radio controls">
        <div class="grille" aria-hidden="true">
            {#each grille as g}<span style:--g={g}></span>{/each}
        </div>

        <div class="middle">
            <div class="logo">
                <span class="brand">Jason FM</span>
                <span class="sub">{power ? (station && locked ? `${station.call} · ${station.name || 'UNKNOWN'}` : 'tuning…') : 'standby'}</span>
            </div>
            <div
                class="dial"
                class:lit={power}
                bind:this={dialEl}
                onpointerdown={dialDown}
                onpointermove={dialMove}
                onpointerup={() => (dragging = false)}
                onwheel={wheel}
                role="slider"
                tabindex="0"
                aria-label="Tuning dial"
                aria-valuemin={MIN}
                aria-valuemax={MAX}
                aria-valuenow={+mhz(freq)}
                aria-valuetext={`${mhz(freq)} megahertz${station && locked ? `, ${station.name || 'unknown station'}` : ''}`}
            >
                <div class="ticks" aria-hidden="true">
                    {#each ticks as tk}
                        <span style:left="{pctOf(tk)}%" class:major={Math.abs(tk % 2) < 0.01 || Math.abs((tk % 2) - 2) < 0.01}></span>
                    {/each}
                </div>
                <div class="nums" aria-hidden="true">
                    {#each scaleNums as n}<span style:left="{pctOf(n)}%">{n}</span>{/each}
                </div>
                <div class="marks" aria-hidden="true">
                    {#each STATIONS as s}
                        {#if !s.hidden || foundSecret}
                            <span style:left="{pctOf(s.f)}%">{s.call}</span>
                        {/if}
                    {/each}
                </div>
                <div class="needle" style:left="{pctOf(freq)}%" aria-hidden="true"></div>
                <span class="mhz" aria-hidden="true">{mhz(freq)} MHz</span>
            </div>
            <div class="presets">
                {#each STATIONS as s}
                    {#if !s.hidden || foundSecret}
                        <button class="preset" class:down={station === s && locked} onclick={() => preset(s)} title={`${s.f} ${s.name}`}>
                            <span>{s.f}</span>
                            <small>{s.name || '????'}</small>
                        </button>
                    {/if}
                {/each}
            </div>
        </div>

        <div class="right">
            <div class="eye" style:--close={power ? signal : 0} style:--on={power ? 1 : 0} title="Tuning eye: closes when you're locked on" aria-hidden="true">
                <span></span>
            </div>
            <div class="knobs">
                <div class="knob-wrap">
                    <div
                        class="knob"
                        style:transform="rotate({(freq - MIN) * 34}deg)"
                        onpointerdown={knobDown}
                        onpointermove={knobMove}
                        onpointerup={() => (knobDrag = null)}
                        onwheel={wheel}
                        role="presentation"
                    ></div>
                    <span>Tune</span>
                </div>
                <div class="knob-wrap">
                    <input
                        class="vol"
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        bind:value={volume}
                        aria-label="Volume"
                        style:--v={volume}
                    />
                    <span>Volume</span>
                </div>
            </div>
            <div class="switches">
                <button class="sw" class:on={power} onclick={togglePower} aria-pressed={power}>Power</button>
                <button class="sw" class:on={voiceOn} onclick={() => (voiceOn = !voiceOn)} aria-pressed={voiceOn}>Voice</button>
                <button class="sw" onclick={() => seek(-1)}>‹‹ Seek</button>
                <button class="sw" onclick={() => seek(1)}>Seek ››</button>
            </div>
        </div>
    </section>
    <p class="help">Drag the dial, spin the knob, scroll, or use ← → and [ ]. There may be more out there than the presets admit.</p>
</div>

<style>
    .room {
        min-height: 100dvh;
        display: grid;
        grid-template-rows: 1fr auto auto;
        gap: 1.2rem;
        padding: 3.8rem clamp(0.8rem, 3vw, 2.5rem) 1.2rem;
        max-width: 1200px;
        margin: 0 auto;
    }

    /* ------------------------------------------------ broadcast screen */
    .screen {
        position: relative;
        min-height: 340px;
        background: #0c0b0a;
        border: 10px solid #2a1d14;
        border-radius: 10px;
        box-shadow:
            inset 0 0 60px rgba(0, 0, 0, 0.9),
            0 20px 40px -20px rgba(0, 0, 0, 0.7);
        overflow: hidden;
        color: #f6ead2;
    }
    .screen::after {
        content: '';
        position: absolute;
        inset: 0;
        pointer-events: none;
        background:
            repeating-linear-gradient(transparent 0 2px, rgba(0, 0, 0, 0.18) 2px 3px),
            radial-gradient(ellipse at 30% 20%, rgba(255, 255, 255, 0.07), transparent 50%);
    }
    .static {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        image-rendering: pixelated;
        mix-blend-mode: screen;
        pointer-events: none;
    }
    .broadcast {
        position: absolute;
        inset: 0;
        will-change: opacity, filter, transform;
    }
    .off,
    .lost {
        position: absolute;
        inset: 0;
        display: grid;
        place-content: center;
        justify-items: center;
        gap: 0.7rem;
        text-align: center;
        font: 400 1.1rem 'DM Mono', monospace;
        color: #bfae8f;
        z-index: 2;
    }
    .lost {
        inset: auto 0 1rem;
        width: fit-content;
        margin: 0 auto;
        padding: 0.4rem 0.8rem;
        background: #0c0b0a;
        font-size: 0.8rem;
        letter-spacing: 0.1em;
        pointer-events: none;
    }
    .off .small {
        font-size: 0.8rem;
        opacity: 0.6;
    }
    .power-big {
        font: 400 2.4rem/1 'Monoton', cursive;
        color: #ffb347;
        background: none;
        border: 0;
        cursor: pointer;
        text-shadow: 0 0 18px rgba(255, 140, 40, 0.7);
        padding: 0.4rem 1rem;
        animation: flicker 3s infinite;
    }
    @keyframes flicker {
        0%,
        92%,
        100% {
            opacity: 1;
        }
        93% {
            opacity: 0.4;
        }
        95% {
            opacity: 0.9;
        }
        96% {
            opacity: 0.3;
        }
    }
    .kick {
        font: 500 0.72rem 'DM Mono', monospace;
        letter-spacing: 0.16em;
        text-transform: uppercase;
        color: #ffb347;
    }

    /* morning */
    .morning {
        height: 100%;
        display: grid;
        grid-template-columns: minmax(140px, 32%) 1fr;
        gap: clamp(1rem, 3vw, 2.5rem);
        align-items: center;
        padding: clamp(1rem, 4vw, 3rem);
    }
    .host {
        position: relative;
    }
    .host img {
        width: 100%;
        aspect-ratio: 4/5;
        object-fit: cover;
        filter: sepia(0.3) contrast(1.1);
        border: 3px solid #f6ead2;
    }
    .onair {
        position: absolute;
        top: -12px;
        right: -12px;
        font: 700 0.8rem 'DM Mono', monospace;
        letter-spacing: 0.2em;
        text-transform: uppercase;
        padding: 0.35rem 0.6rem;
        background: #3a1010;
        color: #7a4444;
        border: 2px solid currentColor;
    }
    .onair.lit {
        background: #d8231b;
        color: #fff;
        box-shadow: 0 0 24px rgba(255, 40, 30, 0.8);
    }
    .talk {
        font: 400 clamp(1.4rem, 3.2vw, 2.4rem) / 1.2 'Fraunces', Georgia, serif;
        margin-top: 0.8rem;
        min-height: 4.8em;
    }
    .talk mark {
        background: #ffb347;
        color: #0c0b0a;
        padding: 0 0.1em;
    }

    /* golden */
    .golden {
        position: absolute;
        inset: 0;
    }
    .golden img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        opacity: 0;
        transform: scale(1.08);
        transition:
            opacity 2s,
            transform 8s linear;
    }
    .golden img.show {
        opacity: 1;
        transform: scale(1);
    }
    .place {
        position: absolute;
        left: 1rem;
        bottom: 1rem;
        display: grid;
        gap: 0.2rem;
        font: 500 0.8rem 'DM Mono', monospace;
        text-shadow: 0 1px 8px #000;
    }
    .place span:first-child {
        color: #ffb347;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        font-size: 0.7rem;
    }

    /* hits */
    .hits {
        height: 100%;
        padding: clamp(1rem, 3vw, 2rem);
        display: grid;
        grid-template-rows: auto 1fr;
        gap: 1rem;
    }
    .hits ol {
        list-style: none;
        display: grid;
        grid-template-columns: 2fr repeat(3, 1fr);
        grid-template-rows: 1fr 1fr;
        gap: 10px;
        min-height: 0;
    }
    .hits li {
        position: relative;
        min-height: 0;
        transition: transform 0.12s;
    }
    .hits li:first-child {
        grid-row: span 2;
    }
    .hits li.bump {
        transform: scale(1.04) rotate(-1deg);
    }
    .hits img {
        width: 100%;
        height: 100%;
        object-fit: cover;
    }
    .rank {
        position: absolute;
        top: 0;
        left: 0;
        font: 400 clamp(1.4rem, 4vw, 3.4rem) / 1 'Monoton', cursive;
        color: #ffb347;
        text-shadow: 0 0 10px rgba(0, 0, 0, 0.9);
        padding: 0.2rem 0.4rem;
    }

    /* build */
    .build {
        height: 100%;
        padding: clamp(1rem, 3vw, 2rem);
        overflow: auto;
    }
    .segments {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        gap: 1.4rem;
        margin-top: 1.2rem;
    }
    .segments article {
        border-top: 2px solid #ffb347;
        padding-top: 0.6rem;
    }
    .seg {
        font: 500 0.7rem 'DM Mono', monospace;
        letter-spacing: 0.15em;
        text-transform: uppercase;
        opacity: 0.6;
    }
    .segments h3 {
        font: 600 1.6rem/1.1 'Fraunces', Georgia, serif;
        margin: 0.3rem 0 0.5rem;
    }
    .segments p {
        line-height: 1.45;
        font-size: 0.95rem;
    }
    .stack {
        font: 500 0.75rem 'DM Mono', monospace;
        opacity: 0.6;
        margin: 0.5rem 0;
    }
    .segments a,
    .call a {
        color: #ffb347;
    }
    .muted {
        opacity: 0.6;
        font-size: 0.85rem;
    }

    /* call */
    .call {
        height: 100%;
        display: grid;
        place-content: center;
        justify-items: center;
        text-align: center;
        gap: 1rem;
        padding: 2rem;
    }
    .lines {
        font: italic 400 clamp(1.3rem, 3vw, 2rem) 'Fraunces', Georgia, serif;
    }
    .number {
        font: 400 clamp(1.1rem, 3.6vw, 2.6rem) 'Monoton', cursive;
        text-decoration: none;
        word-break: break-all;
        text-shadow: 0 0 20px rgba(255, 140, 40, 0.5);
    }
    .call .muted {
        max-width: 46ch;
    }

    /* numbers */
    .numbers {
        height: 100%;
        display: grid;
        place-content: center;
        justify-items: center;
        text-align: center;
        background: #000;
        color: #d9ffd9;
        font-family: 'DM Mono', monospace;
    }
    .nlabel {
        letter-spacing: 0.3em;
        text-transform: uppercase;
        font-size: 0.8rem;
        opacity: 0.6;
    }
    .nvalue {
        font-size: clamp(3rem, 12vw, 8rem);
        line-height: 1;
        margin: 0.6rem 0;
        text-shadow: 0 0 20px rgba(150, 255, 150, 0.5);
    }
    .nfoot {
        font-size: 0.7rem;
        opacity: 0.35;
    }

    /* ------------------------------------------------ radio body */
    .radio {
        display: grid;
        grid-template-columns: 170px 1fr 230px;
        gap: 1.4rem;
        padding: 1.3rem 1.5rem;
        border-radius: 22px 22px 10px 10px;
        background:
            repeating-linear-gradient(
                91deg,
                rgba(255, 255, 255, 0.025) 0 2px,
                transparent 2px 7px,
                rgba(0, 0, 0, 0.04) 7px 9px,
                transparent 9px 17px
            ),
            linear-gradient(#6b3f22, #4a2a16);
        box-shadow:
            inset 0 2px 0 rgba(255, 255, 255, 0.15),
            inset 0 -6px 0 rgba(0, 0, 0, 0.3),
            0 30px 40px -20px rgba(0, 0, 0, 0.8);
        color: #f3e3c3;
    }
    .grille {
        display: grid;
        grid-template-columns: repeat(10, 1fr);
        gap: 6px;
        padding: 12px;
        background: #e8d8b4;
        border-radius: 10px;
        box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.4);
        align-content: center;
    }
    .grille span {
        aspect-ratio: 1;
        border-radius: 50%;
        background: #2b1a0e;
        transform: scale(calc(0.55 + var(--g) * 0.6));
        transition: transform 0.05s;
    }
    .middle {
        display: grid;
        gap: 0.8rem;
        min-width: 0;
    }
    .logo {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 1rem;
    }
    .brand {
        font: 400 1.7rem 'Monoton', cursive;
        color: #ffcf8a;
    }
    .sub {
        font: 500 0.72rem 'DM Mono', monospace;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        opacity: 0.8;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .dial {
        position: relative;
        height: 96px;
        border-radius: 8px;
        background: linear-gradient(#3b3222, #2a2418);
        border: 3px solid #1d130b;
        cursor: ew-resize;
        touch-action: none;
        overflow: hidden;
        transition: background 0.6s;
        outline: none;
    }
    .dial:focus-visible {
        box-shadow: 0 0 0 3px #ffb347;
    }
    .dial.lit {
        background:
            radial-gradient(ellipse at 50% 120%, rgba(255, 190, 90, 0.55), transparent 70%),
            linear-gradient(#f7d99a, #e9b865);
    }
    .ticks span {
        position: absolute;
        top: 42px;
        width: 1px;
        height: 10px;
        background: rgba(40, 25, 10, 0.55);
    }
    .ticks span.major {
        height: 18px;
        top: 38px;
        width: 2px;
        background: #2a1a0c;
    }
    .nums span,
    .marks span {
        position: absolute;
        transform: translateX(-50%);
        font: 500 0.78rem 'DM Mono', monospace;
        color: #2a1a0c;
    }
    .nums span {
        top: 60px;
    }
    .marks span {
        top: 10px;
        font-size: 0.62rem;
        letter-spacing: 0.08em;
        color: #8a2a12;
        font-weight: 700;
    }
    .needle {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 3px;
        margin-left: -1.5px;
        background: #d1261b;
        box-shadow: 0 0 6px rgba(209, 38, 27, 0.7);
        pointer-events: none;
    }
    .mhz {
        position: absolute;
        right: 8px;
        bottom: 4px;
        font: 500 0.7rem 'DM Mono', monospace;
        color: rgba(42, 26, 12, 0.7);
    }
    .presets {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
    }
    .preset {
        flex: 1;
        min-width: 70px;
        display: grid;
        gap: 2px;
        padding: 0.45rem 0.3rem 0.4rem;
        font: 500 0.82rem 'DM Mono', monospace;
        color: #2a1a0c;
        background: linear-gradient(#f6ead2, #d9c7a2);
        border: 0;
        border-radius: 3px;
        box-shadow:
            0 5px 0 #8f7a54,
            0 7px 8px rgba(0, 0, 0, 0.4);
        cursor: pointer;
        transition:
            transform 0.06s,
            box-shadow 0.06s;
    }
    .preset small {
        font-size: 0.58rem;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        opacity: 0.7;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .preset.down {
        transform: translateY(4px);
        box-shadow:
            0 1px 0 #8f7a54,
            0 2px 3px rgba(0, 0, 0, 0.4);
        background: linear-gradient(#e9d9b6, #cdb88f);
    }
    .preset:focus-visible,
    .sw:focus-visible {
        outline: 2px solid #ffb347;
        outline-offset: 3px;
    }
    .right {
        display: grid;
        gap: 0.9rem;
        justify-items: center;
    }
    /* magic-eye tuning indicator */
    .eye {
        width: 58px;
        height: 58px;
        border-radius: 50%;
        background: #071108;
        border: 4px solid #2b1a0e;
        box-shadow: inset 0 0 10px #000;
        display: grid;
        place-items: center;
        --gap: calc((1 - var(--close)) * 100deg + 6deg);
    }
    .eye span {
        width: 46px;
        height: 46px;
        border-radius: 50%;
        background: conic-gradient(
            from calc(180deg - var(--gap) / 2),
            transparent 0 var(--gap),
            #5dff8a var(--gap) 360deg
        );
        mask: radial-gradient(circle, transparent 7px, #000 8px);
        filter: drop-shadow(0 0 6px #3dff6a);
        opacity: calc(0.15 + var(--close) * 0.3 + 0.4 * var(--on, 1));
    }
    .knobs {
        display: flex;
        gap: 1.2rem;
        align-items: end;
    }
    .knob-wrap {
        display: grid;
        justify-items: center;
        gap: 0.3rem;
        font: 500 0.62rem 'DM Mono', monospace;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        opacity: 0.85;
    }
    .knob {
        width: 72px;
        height: 72px;
        border-radius: 50%;
        background:
            linear-gradient(#f6ead2, #f6ead2) 50% 6px / 4px 16px no-repeat,
            repeating-conic-gradient(#2b1a0e 0 4deg, #3d2715 4deg 8deg);
        box-shadow:
            inset 0 0 0 8px #3d2715,
            inset 0 2px 2px 8px rgba(255, 255, 255, 0.1),
            0 6px 10px rgba(0, 0, 0, 0.5);
        cursor: grab;
        touch-action: none;
    }
    .vol {
        appearance: none;
        width: 72px;
        height: 72px;
        border-radius: 50%;
        background: conic-gradient(from 225deg, #ffb347 calc(var(--v) * 270deg), #2b1a0e 0 270deg, transparent 0);
        mask: radial-gradient(circle, transparent 26px, #000 27px);
        cursor: pointer;
    }
    .vol::-webkit-slider-thumb {
        appearance: none;
        width: 0;
        height: 0;
    }
    .vol::-moz-range-thumb {
        width: 0;
        height: 0;
        border: 0;
    }
    .vol:focus-visible {
        outline: 2px solid #ffb347;
    }
    .switches {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        width: 100%;
    }
    .sw {
        font: 500 0.66rem 'DM Mono', monospace;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        padding: 0.45rem 0.4rem;
        border: 2px solid #2b1a0e;
        background: #3d2715;
        color: #f3e3c3;
        cursor: pointer;
        position: relative;
        padding-left: 1.3rem;
        text-align: left;
    }
    .sw::before {
        content: '';
        position: absolute;
        left: 0.45rem;
        top: 50%;
        width: 6px;
        height: 6px;
        margin-top: -3px;
        border-radius: 50%;
        background: #5a3a20;
    }
    .sw.on::before {
        background: #ff5a3c;
        box-shadow: 0 0 6px #ff5a3c;
    }
    .help {
        text-align: center;
        font: 500 0.75rem 'DM Mono', monospace;
        color: #c9b48c;
        opacity: 0.8;
    }
    @media (max-width: 900px) {
        .radio {
            grid-template-columns: 1fr;
        }
        .grille {
            display: none;
        }
        .right {
            grid-template-columns: auto 1fr;
            align-items: center;
        }
        .switches {
            grid-column: 1 / -1;
            grid-template-columns: repeat(4, 1fr);
        }
        .morning {
            grid-template-columns: 1fr;
        }
        .host {
            max-width: 140px;
        }
        .hits ol {
            grid-template-columns: repeat(3, 1fr);
            grid-template-rows: none;
        }
        .hits li:first-child {
            grid-row: auto;
            grid-column: span 3;
        }
    }
</style>
