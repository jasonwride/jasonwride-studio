<script>
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   images: { src: string, alt: string, w: number, h: number }[],
     *   chapters: { kicker: string, text: string, href?: string, link?: string }[]
     * }}
     */
    let { images = [], chapters = [] } = $props();

    // ------------------------------------------------------------------ complex helpers
    // Every layer sits inside its parent as a similarity transform x ↦ A·x + c
    // (A complex: scale + rotation). Interpolating A^f about the transform's fixed
    // point gives a log-spiral zoom that lands exactly on the next photo.
    const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
    const cdiv = (a, b) => {
        const d = b[0] * b[0] + b[1] * b[1];
        return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
    };
    const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
    const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
    const cpow = (mag, ang, f) => {
        const m = mag ** f;
        return [m * Math.cos(ang * f), m * Math.sin(ang * f)];
    };

    // deterministic per-layer randomness
    const rand = (n, k) => {
        const x = Math.sin(n * 127.1 + k * 311.7) * 43758.5453;
        return x - Math.floor(x);
    };

    const aspect = (k) => {
        const im = images[k % images.length];
        return im.w / im.h;
    };

    /** Where layer n+1 sits inside layer n. Layer coords: height 1, width = aspect, origin at center. */
    const placements = new Map();
    function place(n) {
        if (placements.has(n)) return placements.get(n);
        const pw = aspect(n);
        const cw = aspect(n + 1);
        const a = n === 0 ? 0.16 : 0.15 + rand(n, 1) * 0.07; // child height relative to parent
        const ang = (rand(n, 2) - 0.5) * 0.32; // about ±9°
        // keep the whole polaroid (with its border) inside the parent
        const halfW = (a * cw) / 2 + a * 0.1;
        const halfH = a / 2 + a * 0.16;
        const mx = Math.max(0.01, pw / 2 - halfW - 0.04);
        const my = Math.max(0.01, 0.5 - halfH - 0.05);
        // layer 0 is Jason's face: tuck the first polaroid down by his shoulder instead
        const cx = n === 0 ? mx * 0.8 : (rand(n, 3) * 2 - 1) * mx * 0.85;
        const cy = n === 0 ? my * 0.75 : (rand(n, 4) * 2 - 1) * my * 0.85;
        const A = [a * Math.cos(ang), a * Math.sin(ang)];
        const c = [cx, cy];
        const p = cdiv(c, csub([1, 0], A)); // fixed point
        const P = { a, ang, A, c, p };
        placements.set(n, P);
        return P;
    }

    // ------------------------------------------------------------------ state
    let z = $state(0); // depth: integer part = layer filling the screen
    let target = 0;
    let auto = $state(false);
    let speed = 0;
    let soundOn = $state(false);
    const depth = $derived(Math.floor(z));
    const frac = $derived(z - Math.floor(z));
    const chapter = $derived(chapters[depth % chapters.length]);
    const nextChapter = $derived(chapters[(depth + 1) % chapters.length]);
    const magnification = $derived.by(() => {
        let m = 1;
        for (let k = 0; k < depth; k++) m /= place(k).a;
        return m / place(depth).a ** frac;
    });

    let canvas;
    let ctx;
    let W = 0;
    let H = 0;
    let dpr = 1;
    const imgs = [];

    const cover = (k) => Math.max(W / aspect(k), H) * 1.02;

    function draw() {
        const n = Math.floor(z);
        const f = z - n;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#07060a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const P = place(n);
        const B = cover(n) ** (1 - f) * cover(n + 1) ** f;
        const Af = cpow(P.a, P.ang, -f); // (T^f)^-1 linear part
        // S(x) = center + B·(p + A^-f·(x − p))
        const L = [B * Af[0], B * Af[1]];
        const off = cadd([W / 2, H / 2], cmul([B, 0], cmul(P.p, csub([1, 0], Af))));

        // parent (only matters near f≈0 with rotation) then the chain downwards
        if (n > 0) {
            const Pp = place(n - 1);
            const Lp = cdiv(L, Pp.A);
            const op = csub(off, cmul(Lp, Pp.c));
            layer(n - 1, Lp, op, false);
        }
        let Lk = L;
        let ok = off;
        for (let k = n; k < n + 5; k++) {
            if (Math.hypot(...Lk) < 2) break; // smaller than 2px tall: stop
            layer(k, Lk, ok, k !== n);
            const Pk = place(k);
            ok = cadd(ok, cmul(Lk, Pk.c));
            Lk = cmul(Lk, Pk.A);
        }
    }

    /** Draw layer k with complex-affine (L, o): x ↦ L·x + o, optionally inside a polaroid frame. */
    function layer(k, L, o, framed) {
        const im = imgs[k % imgs.length];
        const w = aspect(k);
        ctx.setTransform(dpr * L[0], dpr * L[1], -dpr * L[1], dpr * L[0], dpr * o[0], dpr * o[1]);
        if (framed) {
            const px = Math.hypot(...L); // pixels per unit
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.45)';
            ctx.shadowBlur = Math.min(40, px * 0.06) * dpr;
            ctx.shadowOffsetY = Math.min(20, px * 0.03) * dpr;
            ctx.fillStyle = '#f7f5ee';
            ctx.fillRect(-w / 2 - 0.06, -0.5 - 0.06, w + 0.12, 1.26);
            ctx.restore();
            // a scrawl on the polaroid chin
            if (px > 60) {
                // canvas text at sub-pixel font sizes is unreliable, so draw at 1000× and scale down
                ctx.save();
                ctx.scale(0.001, 0.001);
                ctx.fillStyle = 'rgba(30,30,60,0.75)';
                ctx.font = `600 90px Caveat, cursive`;
                ctx.textAlign = 'left';
                ctx.fillText(chapters[k % chapters.length]?.kicker ?? '', (-w / 2 + 0.02) * 1000, 620);
                ctx.restore();
            }
        }
        if (im?.complete && im.naturalWidth) ctx.drawImage(im, -w / 2, -0.5, w, 1);
        else {
            ctx.fillStyle = '#222';
            ctx.fillRect(-w / 2, -0.5, w, 1);
        }
    }

    // ------------------------------------------------------------------ input
    function wheel(e) {
        e.preventDefault();
        const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        target = Math.max(0, target + d * 0.0012);
        auto = false;
    }
    let touchY = null;
    function tstart(e) {
        touchY = e.touches[0].clientY;
    }
    function tmove(e) {
        if (touchY == null) return;
        e.preventDefault();
        const y = e.touches[0].clientY;
        target = Math.max(0, target + (touchY - y) * 0.004);
        touchY = y;
        auto = false;
    }
    function key(e) {
        if (e.key === 'ArrowDown' || e.key === 'PageDown') target += 0.25;
        else if (e.key === 'ArrowUp' || e.key === 'PageUp') target = Math.max(0, target - 0.25);
        else if (e.key === ' ') auto = !auto;
        else if (e.key === 'Home') climb();
        else return;
        e.preventDefault();
        wake();
    }
    function dive() {
        wake();
        target = Math.floor(target + 0.001) + 1;
    }
    function climb() {
        auto = false;
        target = 0;
    }

    // ------------------------------------------------------------------ wind
    let A;
    let windGain;
    let windFilter;
    function wake() {
        if (!soundOn || A) return;
        A = new (window.AudioContext || window.webkitAudioContext)();
        const buf = A.createBuffer(1, A.sampleRate * 2, A.sampleRate);
        const d = buf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < d.length; i++) {
            last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; // brown-ish noise
            d[i] = last * 3.5;
        }
        const s = A.createBufferSource();
        s.buffer = buf;
        s.loop = true;
        windFilter = A.createBiquadFilter();
        windFilter.type = 'lowpass';
        windFilter.frequency.value = 400;
        windGain = A.createGain();
        windGain.gain.value = 0;
        s.connect(windFilter).connect(windGain).connect(A.destination);
        s.start();
    }
    function toggleSound() {
        soundOn = !soundOn;
        if (soundOn) wake();
        else windGain?.gain.setTargetAtTime(0, A.currentTime, 0.1);
    }

    onMount(() => {
        ctx = canvas.getContext('2d');
        for (const im of images) {
            const el = new Image();
            el.decoding = 'async';
            el.src = im.src;
            imgs.push(el);
        }
        const fit = () => {
            dpr = Math.min(2, devicePixelRatio || 1);
            W = innerWidth;
            H = innerHeight;
            canvas.width = W * dpr;
            canvas.height = H * dpr;
        };
        fit();
        addEventListener('resize', fit);
        let raf;
        let last = performance.now();
        const loop = (now) => {
            const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
            last = now;
            if (auto) target += dt * 0.22;
            const prev = z;
            z += (target - z) * Math.min(1, dt * 6);
            if (Math.abs(target - z) < 0.0005) z = target;
            z = Math.max(0, z);
            speed = speed * 0.9 + (Math.abs(z - prev) / Math.max(dt, 0.001)) * 0.1;
            if (windGain && soundOn) {
                windGain.gain.setTargetAtTime(Math.min(0.5, speed * 0.6), A.currentTime, 0.1);
                windFilter.frequency.setTargetAtTime(250 + speed * 1600, A.currentTime, 0.1);
            }
            draw();
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => {
            cancelAnimationFrame(raf);
            removeEventListener('resize', fit);
            A?.close();
        };
    });

    const fmtMag = (m) => (m < 10 ? m.toFixed(1) : Math.round(m).toLocaleString('en-US'));
</script>

<svelte:window onkeydown={key} />

<div class="hole">
    <canvas
        bind:this={canvas}
        onwheel={wheel}
        ontouchstart={tstart}
        ontouchmove={tmove}
        ontouchend={() => (touchY = null)}
        onclick={dive}
        aria-label={`Endless zoom through Jason's photos. Currently: ${images[depth % images.length]?.alt}. Scroll or click to fall deeper.`}
        role="img"
    ></canvas>

    <div class="hud top">
        <span class="depth">Depth {depth}</span>
        <span class="mag">{fmtMag(magnification)}× zoom</span>
    </div>

    {#key depth}
        <div class="chapter" style:opacity={Math.max(0, 1 - frac * 2.2)} style:transform="translateY({-frac * 40}px)">
            <p class="kicker">{chapter.kicker}</p>
            <p class="text">{chapter.text}</p>
            {#if chapter.href}<a href={chapter.href} class="go">{chapter.link ?? 'Go there'} →</a>{/if}
        </div>
    {/key}
    {#if frac > 0.55}
        <div class="chapter incoming" style:opacity={(frac - 0.55) * 2.2}>
            <p class="kicker">{nextChapter.kicker}</p>
        </div>
    {/if}

    <div class="hud bottom">
        {#if z < 0.05}
            <span class="hint">Scroll down to fall in. Click to jump a layer.</span>
        {/if}
        <div class="buttons">
            <button onclick={() => (auto = !auto, wake())} aria-pressed={auto}>{auto ? 'Stop falling' : 'Just fall'}</button>
            <button onclick={climb} disabled={z < 0.01}>Climb out</button>
            <button onclick={toggleSound} aria-pressed={soundOn}>Wind {soundOn ? 'on' : 'off'}</button>
        </div>
    </div>
</div>

<style>
    .hole {
        position: fixed;
        inset: 0;
        overflow: hidden;
        color: #fff;
    }
    .hole::after {
        content: '';
        position: absolute;
        inset: 45% 0 0;
        background: linear-gradient(transparent, rgba(0, 0, 0, 0.55));
        pointer-events: none;
    }
    canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        cursor: zoom-in;
        touch-action: none;
    }
    .hud {
        position: absolute;
        z-index: 1;
        left: 0;
        right: 0;
        display: flex;
        justify-content: space-between;
        align-items: end;
        gap: 1rem;
        padding: 1rem 1.2rem;
        pointer-events: none;
        font: 500 0.8rem 'Martian Mono', ui-monospace, monospace;
        text-shadow: 0 1px 10px rgba(0, 0, 0, 0.8);
    }
    .hud.top {
        top: 0;
        justify-content: flex-end;
        gap: 1.4rem;
    }
    .depth {
        letter-spacing: 0.1em;
        text-transform: uppercase;
    }
    .mag {
        font-variant-numeric: tabular-nums;
        opacity: 0.8;
    }
    .hud.bottom {
        bottom: 0;
        flex-wrap: wrap;
    }
    .hint {
        animation: bob 1.6s ease-in-out infinite;
    }
    @keyframes bob {
        50% {
            transform: translateY(5px);
        }
    }
    .buttons {
        display: flex;
        gap: 0.4rem;
        margin-left: auto;
        pointer-events: auto;
    }
    .buttons button {
        font: 500 0.75rem 'Martian Mono', ui-monospace, monospace;
        color: #fff;
        background: rgba(0, 0, 0, 0.55);
        border: 1px solid rgba(255, 255, 255, 0.5);
        padding: 0.5rem 0.8rem;
        cursor: pointer;
    }
    .buttons button[aria-pressed='true'] {
        background: #fff;
        color: #000;
    }
    .buttons button:disabled {
        opacity: 0.35;
        cursor: default;
    }
    .buttons button:focus-visible {
        outline: 2px solid #ffd84d;
        outline-offset: 2px;
    }
    .chapter {
        position: absolute;
        z-index: 1;
        left: clamp(1rem, 5vw, 4rem);
        bottom: clamp(4.5rem, 14vh, 9rem);
        max-width: min(720px, 86vw);
        pointer-events: none;
    }
    .chapter.incoming {
        bottom: auto;
        top: 4.5rem;
        left: auto;
        right: 1.2rem;
        text-align: right;
    }
    .kicker {
        font: 500 0.78rem 'Martian Mono', ui-monospace, monospace;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9);
        color: #ffd84d;
    }
    .text {
        font: 400 clamp(2rem, 6vw, 4.6rem) / 0.98 'Instrument Serif', Georgia, serif;
        letter-spacing: -0.01em;
        margin-top: 0.5rem;
        text-shadow:
            0 2px 30px rgba(0, 0, 0, 0.7),
            0 1px 2px rgba(0, 0, 0, 0.6);
    }
    .go {
        display: inline-block;
        margin-top: 0.8rem;
        font: 500 0.85rem 'Martian Mono', ui-monospace, monospace;
        color: #000;
        background: #ffd84d;
        padding: 0.45rem 0.8rem;
        text-decoration: none;
        pointer-events: auto;
    }
</style>
