<script>
    import { onMount, tick } from 'svelte';

    /**
     * @type {{
     *   photos: { id: string, src: string, alt: string, exif: string, date: string }[],
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string, camera: string, lens: string },
     *   skills: string[],
     *   email: string,
     *   stats: { photos: number, sessions: number, medianAperture: number }
     * }}
     */
    let { photos = [], projects = [], bio, skills = [], email, stats } = $props();

    // ------------------------------------------------------------------ Code 39 (scannable)
    const C39 = {
        0: '000110100', 1: '100100001', 2: '001100001', 3: '101100000', 4: '000110001',
        5: '100110000', 6: '001110000', 7: '000100101', 8: '100100100', 9: '001100100',
        A: '100001001', B: '001001001', C: '101001000', D: '000011001', E: '100011000',
        F: '001011000', G: '000001101', H: '100001100', I: '001001100', J: '000011100',
        K: '100000011', L: '001000011', M: '101000010', N: '000010011', O: '100010010',
        P: '001010010', Q: '000000111', R: '100000110', S: '001000110', T: '000010110',
        U: '110000001', V: '011000001', W: '111000000', X: '010010001', Y: '110010000',
        Z: '011010000', '-': '010000101', '.': '110000100', ' ': '011000100', '*': '010010100'
    };
    /** Bars as [x, width] pairs in module units (narrow = 1, wide = 3). */
    function code39(text) {
        const bars = [];
        let x = 0;
        for (const ch of `*${text.toUpperCase()}*`) {
            const p = C39[ch];
            if (!p) continue;
            for (let i = 0; i < 9; i++) {
                const w = p[i] === '1' ? 3 : 1;
                if (i % 2 === 0) bars.push([x, w]);
                x += w;
            }
            x += 1; // inter-character gap
        }
        return { bars, width: x - 1 };
    }

    // ------------------------------------------------------------------ dithering
    const ditherCache = new Map();
    /** Floyd–Steinberg to 1-bit at thermal-printer resolution; returns a data URL. */
    function dither(src, width = 288) {
        if (ditherCache.has(src)) return ditherCache.get(src);
        const job = new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const h = Math.round((img.naturalHeight / img.naturalWidth) * width);
                const c = document.createElement('canvas');
                c.width = width;
                c.height = h;
                const g = c.getContext('2d', { willReadFrequently: true });
                g.drawImage(img, 0, 0, width, h);
                const d = g.getImageData(0, 0, width, h);
                const px = d.data;
                const lum = new Float32Array(width * h);
                for (let i = 0; i < lum.length; i++) {
                    const l = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
                    // a little contrast + gamma, thermal heads love contrast
                    lum[i] = Math.max(0, Math.min(255, (Math.pow(l / 255, 0.85) * 255 - 128) * 1.25 + 140));
                }
                for (let y = 0; y < h; y++) {
                    for (let x = 0; x < width; x++) {
                        const i = y * width + x;
                        const old = lum[i];
                        const v = old < 128 ? 0 : 255;
                        const err = old - v;
                        lum[i] = v;
                        if (x + 1 < width) lum[i + 1] += (err * 7) / 16;
                        if (y + 1 < h) {
                            if (x > 0) lum[i + width - 1] += (err * 3) / 16;
                            lum[i + width] += (err * 5) / 16;
                            if (x + 1 < width) lum[i + width + 1] += err / 16;
                        }
                    }
                }
                for (let i = 0; i < lum.length; i++) {
                    const ink = lum[i] < 128;
                    px[i * 4] = ink ? 38 : 251;
                    px[i * 4 + 1] = ink ? 36 : 250;
                    px[i * 4 + 2] = ink ? 40 : 245;
                    px[i * 4 + 3] = 255;
                }
                g.putImageData(d, 0, 0);
                resolve({ url: c.toDataURL(), w: width, h });
            };
            img.onerror = () => resolve(null);
            img.src = src;
        });
        ditherCache.set(src, job);
        return job;
    }

    // ------------------------------------------------------------------ slips
    const pad = (n, w = 4) => String(n).padStart(w, '0');
    const now = () => new Date();
    const stamp = (d = now()) =>
        `${pad(d.getMonth() + 1, 2)}/${pad(d.getDate(), 2)}/${String(d.getFullYear()).slice(2)}  ${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}`;
    let orderNo = Math.floor(1000 + Math.random() * 8999);
    let photoCursor = 0;

    /** A slip is a list of printable lines. */
    function header(title) {
        orderNo += 1;
        return [
            { k: 'big', t: 'JASON WRIDE' },
            { k: 'center', t: 'S T U D I O' },
            { k: 'center', t: bio.where.toUpperCase() },
            { k: 'rule', c: '=' },
            { k: 'row', l: `${title} #${pad(orderNo)}`, r: stamp() },
            { k: 'row', l: 'TERMINAL 01', r: 'CASHIER: JASON' },
            { k: 'rule', c: '-' }
        ];
    }
    const footer = (msg) => [
        { k: 'rule', c: '-' },
        { k: 'center', t: msg },
        { k: 'barcode', code: `JW-${pad(orderNo)}` },
        { k: 'center', t: `JW-${pad(orderNo)}`, small: true },
        { k: 'feed' },
        { k: 'cut' }
    ];

    const SLIPS = {
        welcome: () => [
            ...header('ORDER'),
            { k: 'row', l: 'QTY ITEM', r: 'PRICE', b: true },
            { k: 'row', l: '1   IS STUDENT, U OF U', r: 'IN PROG' },
            { k: 'row', l: `1   PHOTOGRAPHER`, r: `${stats.photos} PICS` },
            { k: 'row', l: '1   BUILDER OF THINGS', r: 'FREE' },
            { k: 'row', l: `${skills.length}   SKILLS`, r: 'INCL.' },
            ...skills.map((s) => ({ k: 'indent', t: `- ${s}` })),
            { k: 'row', l: `${projects.length}   PROJECTS`, r: 'SEE WORK' },
            { k: 'rule', c: '-' },
            { k: 'row', l: 'SUBTOTAL', r: '$0.00' },
            { k: 'row', l: 'VIBES TAX (0%)', r: '$0.00' },
            { k: 'row', l: 'TOTAL', r: '$0.00', big: true },
            { k: 'row', l: 'PAID WITH', r: 'ATTENTION' },
            { k: 'rule', c: '=' },
            { k: 'wrap', t: bio.short.toUpperCase() },
            { k: 'blank' },
            { k: 'center', t: 'PRESS A BUTTON BELOW' },
            { k: 'center', t: 'FOR MORE RECEIPTS' },
            ...footer('** THANK YOU, COME AGAIN **')
        ],
        photos: () => {
            const pick = [];
            for (let i = 0; i < Math.min(2, photos.length); i++) pick.push(photos[(photoCursor + i) % photos.length]);
            photoCursor += pick.length;
            return [
                ...header('PHOTO LAB'),
                { k: 'row', l: 'CAMERA', r: bio.camera.toUpperCase() },
                { k: 'row', l: 'LENS', r: bio.lens.toUpperCase() },
                { k: 'rule', c: '-' },
                ...pick.flatMap((p) => [
                    { k: 'img', src: p.src, alt: p.alt },
                    { k: 'row', l: p.id, r: p.date, small: true },
                    { k: 'center', t: p.exif.toUpperCase(), small: true },
                    { k: 'blank' }
                ]),
                { k: 'row', l: `PRINTS ${photoCursor - pick.length + 1}-${photoCursor} OF`, r: String(photos.length) },
                { k: 'center', t: 'PRESS AGAIN FOR MORE', small: true },
                ...footer('DEVELOPED ON THERMAL PAPER')
            ];
        },
        work: () => [
            ...header('WORK ORDER'),
            ...projects.flatMap((p, i) => [
                { k: 'row', l: `${i + 1}. ${p.name.toUpperCase()}`, r: p.status.toUpperCase(), b: true },
                { k: 'wrap', t: p.blurb },
                { k: 'indent', t: p.stack.join(' / ').toUpperCase() },
                p.href ? { k: 'link', t: `>> OPEN ${p.name.toUpperCase()}`, href: p.href } : { k: 'indent', t: '>> NOT PUBLIC (YET)' },
                { k: 'rule', c: '.' }
            ]),
            ...footer('BUILT WITH LOVE + TYPESCRIPT')
        ],
        contact: () => [
            ...header('INVOICE'),
            { k: 'center', t: 'AMOUNT DUE: ONE (1) HELLO', b: true },
            { k: 'blank' },
            { k: 'center', t: 'REMIT TO:' },
            { k: 'link', t: email.toUpperCase(), href: `mailto:${email}`, center: true },
            { k: 'blank' },
            { k: 'rule', c: '-' },
            { k: 'big', t: 'COUPON' },
            { k: 'center', t: 'GOOD FOR ONE (1) REPLY' },
            { k: 'center', t: 'TO YOUR EMAIL.' },
            { k: 'center', t: 'NO EXPIRATION. NO CATCH.', small: true },
            ...footer('CUT ALONG DOTTED LINE')
        ]
    };

    // ------------------------------------------------------------------ printing
    let lines = $state([]); // printed lines on the current roll
    let printing = $state(false);
    let queue = [];
    let roll = $state(0); // lines printed on this roll of paper
    const ROLL_END = 150;
    const ROLL_WARN = 110;
    let paperOut = $state(false);
    let tearing = $state(false);
    let torn = $state(0);
    let soundOn = $state(true);
    let interacted = false;
    let led = $state('ready'); // ready | busy | out
    let id = 0;

    async function print(kind) {
        interacted = true;
        if (paperOut) {
            jam();
            return;
        }
        queue.push(...SLIPS[kind]());
        if (!printing) run();
    }

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

    async function run() {
        printing = true;
        led = 'busy';
        while (queue.length) {
            if (roll >= ROLL_END) {
                queue = [];
                paperOut = true;
                led = 'out';
                jam();
                break;
            }
            const line = queue.shift();
            const item = { ...line, id: id++, pink: roll >= ROLL_WARN };
            if (line.k === 'img') {
                const dith = await dither(line.src);
                if (!dith) continue;
                item.dith = dith;
            }
            if (line.k === 'barcode') item.bc = code39(line.code);
            lines.push(item);
            roll += line.k === 'img' ? 8 : 1;
            await tick();
            followHead();
            const ms = reduce() ? 4 : line.k === 'img' ? 900 : line.k === 'feed' ? 160 : line.k === 'cut' ? 260 : 55;
            buzz(line.k);
            await wait(ms);
        }
        printing = false;
        if (!paperOut) led = 'ready';
    }

    let stick = true;
    function followHead() {
        if (stick) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    }

    async function tear() {
        if (!lines.length || tearing) return;
        interacted = true;
        queue = [];
        tearing = true;
        rip();
        await wait(reduce() ? 20 : 850);
        lines = [];
        torn += 1;
        tearing = false;
        printing = false;
        if (!paperOut) led = 'ready';
    }

    async function reload() {
        interacted = true;
        loading = true;
        motor(0.8);
        await wait(reduce() ? 20 : 1100);
        loading = false;
        paperOut = false;
        roll = 0;
        lines = [];
        led = 'ready';
        print('welcome');
    }
    let loading = $state(false);

    // ------------------------------------------------------------------ sound
    let audio;
    let noiseBuf;
    const ac = () => {
        if (!audio) {
            audio = new (window.AudioContext || window.webkitAudioContext)();
            noiseBuf = audio.createBuffer(1, audio.sampleRate * 1.5, audio.sampleRate);
            const ch = noiseBuf.getChannelData(0);
            for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        }
        return audio;
    };
    function noise(dur, freq, q, vol, start = 0) {
        const a = ac();
        const s = a.createBufferSource();
        s.buffer = noiseBuf;
        const f = a.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = freq;
        f.Q.value = q;
        const g = a.createGain();
        const t0 = a.currentTime + start;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(vol, t0 + 0.005);
        g.gain.setValueAtTime(vol, t0 + dur - 0.01);
        g.gain.linearRampToValueAtTime(0, t0 + dur);
        s.connect(f).connect(g).connect(a.destination);
        s.start(t0, Math.random());
        s.stop(t0 + dur + 0.02);
    }
    function stepper(dur, vol = 0.05) {
        const a = ac();
        const o = a.createOscillator();
        const g = a.createGain();
        o.type = 'square';
        o.frequency.value = 180 + Math.random() * 30;
        g.gain.value = vol;
        o.connect(g).connect(a.destination);
        o.start();
        o.stop(a.currentTime + dur);
    }
    const ok = () => soundOn && interacted;
    function buzz(kind) {
        if (!ok()) return;
        if (kind === 'img') {
            for (let i = 0; i < 14; i++) noise(0.05, 2600, 2, 0.05, i * 0.06);
            stepper(0.85, 0.02);
        } else if (kind === 'cut') {
            noise(0.12, 1200, 1, 0.12);
        } else if (kind === 'feed') {
            stepper(0.15, 0.03);
        } else {
            noise(0.045, 2800 + Math.random() * 400, 2, 0.06);
            stepper(0.04, 0.02);
        }
    }
    const rip = () => ok() && (noise(0.35, 1800, 0.7, 0.25), noise(0.2, 3500, 1, 0.12, 0.1));
    const jam = () => ok() && (stepper(0.25, 0.06), noise(0.25, 400, 3, 0.15));
    const motor = (d) => ok() && (stepper(d, 0.03), noise(d, 900, 4, 0.05));

    onMount(() => {
        const onScroll = () => {
            const gap = document.documentElement.scrollHeight - (window.scrollY + innerHeight);
            stick = gap < 140;
        };
        addEventListener('scroll', onScroll, { passive: true });
        // pre-dither the first photos so the PHOTOS button prints without a pause
        photos.slice(0, 4).forEach((p) => dither(p.src));
        setTimeout(() => print('welcome'), 500);
        return () => removeEventListener('scroll', onScroll);
    });

    // Drag the paper downward against the cutter to tear it off.
    let dragY = 0;
    let tug = $state(0);
    function grab(e) {
        if (!lines.length || tearing) return;
        dragY = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
    }
    function pull(e) {
        if (!dragY) return;
        tug = Math.max(-40, Math.min(0, e.clientY - dragY)) * -1;
        if (tug >= 38) {
            dragY = 0;
            tug = 0;
            tear();
        }
    }
    function release() {
        dragY = 0;
        tug = 0;
    }
</script>

<div class="desk">
    <aside class="note">
        <p>The whole site is a receipt printer.</p>
        <p>Push the buttons. Tear off what you want. <kbd>⌘P</kbd> prints a real one.</p>
    </aside>

    <div class="column">
        <div
            class="paper"
            class:tearing
            style:--tug="{tug}px"
            aria-live="polite"
            aria-busy={printing}
            onpointerdown={grab}
            onpointermove={pull}
            onpointerup={release}
            onpointercancel={release}
            role="document"
        >
            {#if lines.length}<div class="edge top" aria-hidden="true"></div>{/if}
            {#each lines as l (l.id)}
                <div class="line {l.k}" class:pink={l.pink} class:b={l.b} class:small={l.small} class:bigrow={l.big}>
                    {#if l.k === 'big'}
                        {l.t}
                    {:else if l.k === 'center' || l.k === 'indent' || l.k === 'wrap'}
                        {l.t}
                    {:else if l.k === 'row'}
                        <span>{l.l}</span><span class="dots" aria-hidden="true"></span><span>{l.r}</span>
                    {:else if l.k === 'rule'}
                        <span aria-hidden="true">{l.c.repeat(64)}</span>
                    {:else if l.k === 'link'}
                        <a href={l.href} class:center={l.center}>{l.t}</a>
                    {:else if l.k === 'img'}
                        <img
                            src={l.dith.url}
                            width={l.dith.w}
                            height={l.dith.h}
                            alt={l.alt}
                            style:--h="{l.dith.h}px"
                            class="dith"
                        />
                    {:else if l.k === 'barcode'}
                        <a href={`mailto:${email}?subject=Receipt ${l.code}`} aria-label={`Barcode ${l.code}. Email Jason about this receipt`}>
                            <svg viewBox="0 0 {l.bc.width} 40" preserveAspectRatio="none" class="bars">
                                {#each l.bc.bars as [x, w]}<rect {x} y="0" width={w} height="40" />{/each}
                            </svg>
                        </a>
                    {:else if l.k === 'cut'}
                        <span class="scissors" aria-hidden="true">✂ - - - - - - - - - - - - - - - -</span>
                    {/if}
                </div>
            {/each}
            {#if roll >= ROLL_WARN && lines.length}
                <div class="line center small pink">~ ROLL ENDING SOON ~</div>
            {/if}
        </div>

        <div class="printer" class:loading>
            <div class="slot">
                <button
                    class="cutter"
                    onclick={tear}
                    disabled={!lines.length || tearing}
                    aria-label="Tear off the receipt"
                    title="Tear off (or drag the paper up)"
                ></button>
            </div>
            <div class="face">
                <div class="brand">
                    <span class="logo">JW-58</span>
                    <span class="model">THERMAL · 203 DPI</span>
                </div>
                <div class="status">
                    <span class="led {led}" aria-hidden="true"></span>
                    <span class="status-text" role="status">
                        {#if led === 'out'}PAPER OUT{:else if printing}PRINTING…{:else}READY{/if}
                    </span>
                </div>
                <div class="keys">
                    <button class="key" onclick={() => print('welcome')}>Receipt</button>
                    <button class="key" onclick={() => print('photos')}>Photos</button>
                    <button class="key" onclick={() => print('work')}>Work</button>
                    <button class="key" onclick={() => print('contact')}>Contact</button>
                </div>
                <div class="aux">
                    <button class="mini" onclick={tear} disabled={!lines.length}>Tear</button>
                    {#if paperOut}
                        <button class="mini warn" onclick={reload}>Load new roll</button>
                    {/if}
                    <button class="mini" onclick={() => (soundOn = !soundOn)}>{soundOn ? 'Mute' : 'Sound'}</button>
                    {#if torn}<span class="torn">{torn} torn off</span>{/if}
                </div>
            </div>
        </div>
    </div>
</div>

<style>
    .desk {
        min-height: 100dvh;
        display: grid;
        grid-template-columns: 1fr auto 1fr;
    }
    .note {
        grid-column: 1;
        align-self: end;
        justify-self: end;
        max-width: 220px;
        margin: 0 2.5rem 9rem 0;
        font: 400 1.05rem/1.35 'Caveat', cursive;
        font-size: 1.45rem;
        color: #1c2b4a;
        background: #fff6a8;
        padding: 0.9rem 1rem;
        transform: rotate(-4deg);
        box-shadow: 0 10px 18px -8px rgba(0, 0, 0, 0.35);
        position: sticky;
        bottom: 9rem;
    }
    .note p + p {
        margin-top: 0.4rem;
        font-size: 1.15rem;
    }
    kbd {
        font: 600 0.8rem ui-monospace, monospace;
        border: 1px solid currentColor;
        padding: 0 0.25rem;
    }
    .column {
        grid-column: 2;
        min-height: 100dvh;
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
        align-items: center;
        padding-top: 4rem;
    }

    /* ------------------------------------------------ paper */
    .paper {
        --ink: #29272d;
        width: min(360px, 92vw);
        background:
            linear-gradient(90deg, rgba(0, 0, 0, 0.05), transparent 6%, transparent 94%, rgba(0, 0, 0, 0.05)),
            #fbfaf5;
        color: var(--ink);
        font: 500 14px/1.35 'Space Mono', ui-monospace, monospace;
        padding: 0 18px;
        position: relative;
        z-index: 1;
        margin-bottom: -6px;
        transform: translateY(calc(var(--tug, 0px) * -1));
        transition: transform 0.15s;
        filter: drop-shadow(0 8px 14px rgba(0, 0, 0, 0.18));
        cursor: grab;
        touch-action: pan-y;
        user-select: text;
    }
    .paper:active {
        cursor: grabbing;
    }
    .paper.tearing {
        animation: rip 0.85s cubic-bezier(0.5, 0, 0.8, 0.4) forwards;
    }
    @keyframes rip {
        15% {
            transform: translateY(-12px) rotate(-1deg);
        }
        100% {
            transform: translate(40vw, -60vh) rotate(28deg);
            opacity: 0;
        }
    }
    .edge.top {
        height: 10px;
        margin: 0 -18px 10px;
        background: linear-gradient(-45deg, #fbfaf5 5px, transparent 0) 0 0 / 10px 10px,
            linear-gradient(45deg, #fbfaf5 5px, transparent 0) 0 0 / 10px 10px;
        transform: translateY(-10px) scaleY(-1);
        margin-bottom: 0;
    }
    .line {
        white-space: pre-wrap;
        overflow: hidden;
        animation: feed 0.08s steps(2);
        /* thermal heads print slightly unevenly */
        text-shadow: 0 0 0.4px var(--ink);
        overflow-wrap: anywhere;
    }
    @keyframes feed {
        from {
            clip-path: inset(0 0 100% 0);
        }
    }
    .line.pink {
        box-shadow: inset 6px 0 0 #f08fb0, inset -6px 0 0 #f08fb0;
        margin: 0 -18px;
        padding: 0 18px;
    }
    .big {
        font: 700 30px/1.1 'Space Mono', monospace;
        text-align: center;
        letter-spacing: 0.04em;
        padding-top: 0.6rem;
        transform: scaleY(1.35);
        transform-origin: bottom;
        margin-top: 0.4rem;
    }
    .center {
        text-align: center;
    }
    .indent {
        padding-left: 4ch;
    }
    .row {
        display: flex;
        align-items: baseline;
        gap: 0.4ch;
    }
    .row span:first-child,
    .row span:last-child {
        white-space: nowrap;
    }
    .row span:first-child {
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .dots {
        flex: 1;
        border-bottom: 1.5px dotted rgba(41, 39, 45, 0.45);
        transform: translateY(-4px);
        min-width: 1ch;
    }
    .b {
        font-weight: 700;
    }
    .bigrow {
        font-size: 19px;
        font-weight: 700;
        padding: 0.2rem 0;
    }
    .small {
        font-size: 11.5px;
    }
    .rule {
        overflow: hidden;
        white-space: nowrap;
        letter-spacing: 0.05em;
        opacity: 0.85;
    }
    .link a {
        color: inherit;
        font-weight: 700;
        text-decoration: underline;
        text-decoration-style: dashed;
        text-underline-offset: 3px;
        display: block;
    }
    .link a.center {
        text-align: center;
    }
    .link a:hover {
        background: var(--ink);
        color: #fbfaf5;
    }
    .img {
        padding: 0.5rem 0 0.3rem;
    }
    .dith {
        width: 100%;
        height: auto;
        image-rendering: pixelated;
        animation: printimg 0.9s steps(24) both;
    }
    @keyframes printimg {
        from {
            clip-path: inset(0 0 100% 0);
        }
        to {
            clip-path: inset(0 0 0 0);
        }
    }
    .barcode {
        padding: 0.6rem 0 0.1rem;
    }
    .bars {
        display: block;
        width: 86%;
        height: 54px;
        margin: 0 auto;
        fill: var(--ink);
        shape-rendering: crispEdges;
    }
    .feed {
        height: 2.5rem;
    }
    .blank {
        height: 1em;
    }
    .cut {
        text-align: center;
        opacity: 0.4;
        font-size: 11px;
        padding-bottom: 0.4rem;
    }

    /* ------------------------------------------------ printer */
    .printer {
        width: min(440px, 98vw);
        position: sticky;
        bottom: 0;
        z-index: 2;
    }
    .slot {
        height: 22px;
        margin: 0 22px;
        background: linear-gradient(#0d0d0f, #2b2b30 55%, #3a3a40);
        border-radius: 6px 6px 0 0;
        position: relative;
    }
    .cutter {
        all: unset;
        position: absolute;
        left: 30px;
        right: 30px;
        top: 3px;
        height: 7px;
        background: repeating-linear-gradient(90deg, #9a9aa3 0 4px, #6b6b73 4px 8px);
        clip-path: polygon(0 100%, 2% 0, 4% 100%, 6% 0, 8% 100%, 10% 0, 12% 100%, 14% 0, 16% 100%, 18% 0, 20% 100%, 22% 0, 24% 100%, 26% 0, 28% 100%, 30% 0, 32% 100%, 34% 0, 36% 100%, 38% 0, 40% 100%, 42% 0, 44% 100%, 46% 0, 48% 100%, 50% 0, 52% 100%, 54% 0, 56% 100%, 58% 0, 60% 100%, 62% 0, 64% 100%, 66% 0, 68% 100%, 70% 0, 72% 100%, 74% 0, 76% 100%, 78% 0, 80% 100%, 82% 0, 84% 100%, 86% 0, 88% 100%, 90% 0, 92% 100%, 94% 0, 96% 100%, 98% 0, 100% 100%);
        cursor: pointer;
    }
    .cutter:focus-visible {
        outline: 2px solid #ff5a36;
        outline-offset: 3px;
    }
    .face {
        background: linear-gradient(#3c3c43, #26262b 30%, #1d1d21);
        border-radius: 4px 4px 0 0;
        padding: 1rem 1.2rem 1.3rem;
        color: #d8d8de;
        box-shadow:
            inset 0 2px 0 rgba(255, 255, 255, 0.12),
            0 30px 40px -18px rgba(0, 0, 0, 0.6);
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 0.8rem;
        align-items: center;
    }
    .printer.loading .face {
        animation: shake 0.12s linear infinite;
    }
    @keyframes shake {
        50% {
            transform: translateX(1px);
        }
    }
    .brand {
        display: grid;
    }
    .logo {
        font: 700 1.25rem/1 'Space Mono', monospace;
        letter-spacing: 0.08em;
        color: #f4f4f6;
    }
    .model {
        font: 400 0.62rem/1.6 'Space Mono', monospace;
        letter-spacing: 0.15em;
        opacity: 0.55;
    }
    .status {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        font: 700 0.68rem 'Space Mono', monospace;
        letter-spacing: 0.1em;
    }
    .led {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #3be27a;
        box-shadow: 0 0 8px #3be27a;
    }
    .led.busy {
        background: #ffb22e;
        box-shadow: 0 0 8px #ffb22e;
        animation: blink 0.3s steps(2) infinite;
    }
    .led.out {
        background: #ff4040;
        box-shadow: 0 0 10px #ff4040;
        animation: blink 0.6s steps(2) infinite;
    }
    @keyframes blink {
        50% {
            opacity: 0.25;
        }
    }
    .keys {
        grid-column: 1 / -1;
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 0.5rem;
    }
    .key {
        font: 700 0.72rem 'Space Mono', monospace;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        padding: 0.7rem 0.2rem 0.6rem;
        border: 0;
        border-radius: 6px;
        color: #1d1d21;
        background: linear-gradient(#f2f2f4, #c9c9cf);
        box-shadow:
            0 4px 0 #7d7d86,
            0 6px 8px rgba(0, 0, 0, 0.4);
        cursor: pointer;
        transition: transform 0.05s, box-shadow 0.05s;
    }
    .key:nth-child(1) {
        background: linear-gradient(#ff7a52, #e2512b);
        color: #fff;
        box-shadow:
            0 4px 0 #9b2f13,
            0 6px 8px rgba(0, 0, 0, 0.4);
    }
    .key:active {
        transform: translateY(4px);
        box-shadow: 0 0 0 #7d7d86;
    }
    .key:focus-visible,
    .mini:focus-visible {
        outline: 2px solid #ffb22e;
        outline-offset: 2px;
    }
    .aux {
        grid-column: 1 / -1;
        display: flex;
        gap: 0.8rem;
        align-items: center;
        font: 400 0.68rem 'Space Mono', monospace;
    }
    .mini {
        all: unset;
        cursor: pointer;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        opacity: 0.75;
        border-bottom: 1px solid currentColor;
    }
    .mini:disabled {
        opacity: 0.25;
        cursor: default;
    }
    .mini.warn {
        color: #ff6a6a;
        opacity: 1;
        animation: blink 0.8s steps(2) infinite;
    }
    .torn {
        margin-left: auto;
        opacity: 0.45;
    }
    @media (max-width: 900px) {
        .note {
            display: none;
        }
        .desk {
            grid-template-columns: 1fr;
        }
        .column {
            grid-column: 1;
        }
    }

    /* ⌘P: print just the receipt, like a real one */
    @media print {
        :global(body) {
            background: #fff !important;
        }
        :global(.concept-switcher),
        .printer,
        .note {
            display: none !important;
        }
        .column {
            min-height: 0;
            padding: 0;
        }
        .paper {
            filter: none;
            width: 72mm;
            box-shadow: none;
        }
        .line {
            animation: none;
        }
    }
</style>
