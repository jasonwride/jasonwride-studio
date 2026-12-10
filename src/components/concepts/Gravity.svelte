<script>
    import { onMount, tick } from 'svelte';

    /**
     * @type {{
     *   photos: { id: string, src: string, alt: string }[],
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string },
     *   email: string
     * }}
     */
    let { photos = [], projects = [], bio, email } = $props();

    // ------------------------------------------------------------------ physics
    // Each element becomes a Verlet box: 4 corner particles held by 6 sticks.
    // Boxes collide corner-vs-polygon, which is plenty for a pile of web page.
    let state = $state('calm'); // calm | falling | restoring
    let gx = 0;
    let gy = 1;
    let gravityName = $state('down');
    let knocked = $state(0);
    let page;
    let bodies = [];
    let raf;
    let W = 0;
    let H = 0;

    function makeBody(el) {
        const r = el.getBoundingClientRect();
        const pts = [
            [r.left, r.top],
            [r.right, r.top],
            [r.right, r.bottom],
            [r.left, r.bottom]
        ].map(([x, y]) => ({ x, y, px: x, py: y }));
        const b = {
            el,
            pts,
            w: r.width,
            h: r.height,
            cx0: r.left + r.width / 2,
            cy0: r.top + r.height / 2,
            m: Math.max(1, (r.width * r.height) / 1600),
            sticks: []
        };
        b.probes = probesFor(b);
        for (let i = 0; i < 4; i++)
            for (let j = i + 1; j < 4; j++) {
                const a = pts[i];
                const c = pts[j];
                b.sticks.push([i, j, Math.hypot(a.x - c.x, a.y - c.y)]);
            }
        // things below the fold rain in from above instead of exploding out of the floor
        if (r.top > H - 10) {
            const lift = r.top + r.height + 80 + Math.random() * 600;
            for (const p of pts) {
                p.y -= lift;
                p.py = p.y;
            }
        }
        // a little nudge so the pile isn't perfectly symmetric
        const spin = (Math.random() - 0.5) * 0.6;
        pts[0].px -= spin;
        pts[2].px += spin;
        return b;
    }

    function step() {
        const G = 0.55;
        const damp = 0.992;
        for (const b of bodies) {
            for (const p of b.pts) {
                if (p === grabbed?.p) continue;
                const vx = (p.x - p.px) * damp;
                const vy = (p.y - p.py) * damp;
                p.px = p.x;
                p.py = p.y;
                p.x += vx + gx * G;
                p.y += vy + gy * G;
            }
        }
        for (let it = 0; it < 8; it++) {
            for (const b of bodies) {
                for (const [i, j, L] of b.sticks) {
                    const a = b.pts[i];
                    const c = b.pts[j];
                    const dx = c.x - a.x;
                    const dy = c.y - a.y;
                    const d = Math.hypot(dx, dy) || 0.0001;
                    const k = ((d - L) / d) * 0.5;
                    const ga = a === grabbed?.p ? 0 : 1;
                    const gc = c === grabbed?.p ? 0 : 1;
                    const s = ga + gc || 1;
                    a.x += dx * k * (2 * ga) / s;
                    a.y += dy * k * (2 * ga) / s;
                    c.x -= dx * k * (2 * gc) / s;
                    c.y -= dy * k * (2 * gc) / s;
                }
                for (const p of b.pts) bounds(p);
            }
            collide();
        }
        if (grabbed) {
            grabbed.p.px = grabbed.p.x;
            grabbed.p.py = grabbed.p.y;
            grabbed.p.x = pointer.x;
            grabbed.p.y = pointer.y;
        }
    }

    function bounds(p) {
        const f = 0.82; // ground friction
        if (p.y > H) {
            p.y = H;
            p.px = p.x - (p.x - p.px) * f;
        } else if (p.y < -2000) p.y = -2000;
        if (gy < 0 && p.y < 0) {
            p.y = 0;
            p.px = p.x - (p.x - p.px) * f;
        }
        if (p.x < 0) {
            p.x = 0;
            p.py = p.y - (p.y - p.py) * f;
        } else if (p.x > W) {
            p.x = W;
            p.py = p.y - (p.y - p.py) * f;
        }
    }

    function aabb(b) {
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const p of b.pts) {
            x0 = Math.min(x0, p.x);
            y0 = Math.min(y0, p.y);
            x1 = Math.max(x1, p.x);
            y1 = Math.max(y1, p.y);
        }
        return [x0, y0, x1, y1];
    }

    /** Collision probes along each edge (every ~28px), so long thin blocks can't slice through letters. */
    function probesFor(b) {
        const out = [];
        const lens = [b.w, b.h, b.w, b.h];
        for (let e = 0; e < 4; e++) {
            const n = Math.max(1, Math.ceil(lens[e] / 28));
            for (let k = 0; k < n; k++) out.push([e, (e + 1) % 4, k / n]);
        }
        return out;
    }

    function collide() {
        const boxes = bodies.map(aabb);
        for (let i = 0; i < bodies.length; i++) {
            for (let j = i + 1; j < bodies.length; j++) {
                const A = boxes[i];
                const B = boxes[j];
                if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
                for (const pr of bodies[i].probes) pushOut(pr, bodies[i], bodies[j]);
                for (const pr of bodies[j].probes) pushOut(pr, bodies[j], bodies[i]);
            }
        }
    }

    /**
     * If a probe on body A (a point between corners i and j) is inside body B,
     * push both apart along B's nearest edge, splitting each side's share between
     * the two particles that define the point.
     */
    function pushOut([ia, ja, ta], A, B) {
        const a1 = A.pts[ia];
        const a2 = A.pts[ja];
        const px = a1.x + (a2.x - a1.x) * ta;
        const py = a1.y + (a2.y - a1.y) * ta;
        const q = B.pts;
        let best = -Infinity;
        let bi = -1;
        let bn = null;
        for (let k = 0; k < 4; k++) {
            const a = q[k];
            const c = q[(k + 1) % 4];
            const dx = c.x - a.x;
            const dy = c.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = dy / len;
            const ny = -dx / len;
            const d = (px - a.x) * nx + (py - a.y) * ny;
            if (d > 0) return; // outside this edge → outside the box
            if (d > best) {
                best = d;
                bi = k;
                bn = [nx, ny, len, dx, dy];
            }
        }
        const pen = -best;
        const [nx, ny, len, dx, dy] = bn;
        const e1 = q[bi];
        const e2 = q[(bi + 1) % 4];
        const t = Math.max(0, Math.min(1, ((px - e1.x) * dx + (py - e1.y) * dy) / (len * len)));
        const held = grabbed?.p;
        const mA = A.pts.includes(held) ? 1e6 : A.m;
        const mB = B.pts.includes(held) ? 1e6 : B.m;
        const wp = mB / (mA + mB);
        const we = mA / (mA + mB);
        const split = (u, P1, P2, amt, sx, sy, friction) => {
            const lam = 1 / (u * u + (1 - u) * (1 - u));
            for (const [P, w] of [
                [P1, (1 - u) * lam],
                [P2, u * lam]
            ]) {
                if (P === held || w === 0) continue;
                P.x += sx * amt * w;
                P.y += sy * amt * w;
                if (friction) {
                    // bleed off sliding along the contact
                    const vx = P.x - P.px;
                    const vy = P.y - P.py;
                    const vn = vx * nx + vy * ny;
                    P.px += (vx - vn * nx) * 0.3 * w;
                    P.py += (vy - vn * ny) * 0.3 * w;
                }
            }
        };
        split(ta, a1, a2, pen * wp, nx, ny, true);
        split(t, e1, e2, pen * we, -nx, -ny, false);
    }

    function render() {
        for (const b of bodies) {
            const [p0, p1, p2, p3] = b.pts;
            const cx = (p0.x + p1.x + p2.x + p3.x) / 4;
            const cy = (p0.y + p1.y + p2.y + p3.y) / 4;
            const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
            b.el.style.transform = `translate(${cx - b.cx0}px, ${cy - b.cy0}px) rotate(${ang}rad)`;
        }
    }

    // ------------------------------------------------------------------ switch
    async function drop() {
        if (state !== 'calm') return;
        window.scrollTo({ top: 0, behavior: 'instant' });
        await tick();
        W = innerWidth;
        H = innerHeight;
        document.documentElement.classList.add('gravity-on');
        const els = [...page.querySelectorAll('[data-body]')];
        bodies = els.map(makeBody);
        knocked += 1;
        state = 'falling';
        thud(0.6);
        loop();
        askForMotion();
    }

    function loop() {
        cancelAnimationFrame(raf);
        const tickFn = () => {
            if (state !== 'falling') return;
            step();
            render();
            raf = requestAnimationFrame(tickFn);
        };
        raf = requestAnimationFrame(tickFn);
    }

    async function restore() {
        if (state !== 'falling') return;
        state = 'restoring';
        cancelAnimationFrame(raf);
        const from = bodies.map((b) => {
            const [p0, p1, p2, p3] = b.pts;
            return {
                b,
                dx: (p0.x + p1.x + p2.x + p3.x) / 4 - b.cx0,
                dy: (p0.y + p1.y + p2.y + p3.y) / 4 - b.cy0,
                a: Math.atan2(p1.y - p0.y, p1.x - p0.x),
                delay: Math.random() * 250
            };
        });
        const t0 = performance.now();
        const dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 900;
        const back = (k) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2; // ease-out-back
        await new Promise((resolve) => {
            const anim = (now) => {
                let done = true;
                for (const f of from) {
                    const k = Math.max(0, Math.min(1, (now - t0 - f.delay) / dur));
                    if (k < 1) done = false;
                    const e = 1 - back(k);
                    // unwind the angle the short way round
                    const a = Math.atan2(Math.sin(f.a), Math.cos(f.a)) * e;
                    f.b.el.style.transform = `translate(${f.dx * e}px, ${f.dy * e}px) rotate(${a}rad)`;
                }
                if (done) resolve();
                else requestAnimationFrame(anim);
            };
            requestAnimationFrame(anim);
        });
        for (const b of bodies) b.el.style.transform = '';
        bodies = [];
        document.documentElement.classList.remove('gravity-on');
        state = 'calm';
        setGravity(0, 1, 'down');
    }

    function setGravity(x, y, name) {
        gx = x;
        gy = y;
        gravityName = name;
    }
    function shake() {
        for (const b of bodies)
            for (const p of b.pts) {
                p.px -= (Math.random() - 0.5) * 30;
                p.py -= Math.random() * 40;
            }
        thud(1);
    }
    function blast(x, y) {
        for (const b of bodies)
            for (const p of b.pts) {
                const dx = p.x - x;
                const dy = p.y - y;
                const d = Math.hypot(dx, dy) + 30;
                const f = Math.min(40, 9000 / (d * d) * 30);
                p.px -= (dx / d) * f;
                p.py -= (dy / d) * f;
            }
        thud(1);
    }

    // phones: tilt to pour the page around
    let motionAsked = false;
    async function askForMotion() {
        if (motionAsked || typeof DeviceOrientationEvent === 'undefined') return;
        motionAsked = true;
        try {
            if (typeof DeviceOrientationEvent.requestPermission === 'function') {
                const r = await DeviceOrientationEvent.requestPermission();
                if (r !== 'granted') return;
            }
            addEventListener('deviceorientation', (e) => {
                if (state !== 'falling' || e.gamma == null) return;
                const gxx = Math.sin(((e.gamma ?? 0) * Math.PI) / 180);
                const gyy = Math.sin(((e.beta ?? 90) * Math.PI) / 180);
                const n = Math.hypot(gxx, gyy) || 1;
                gx = gxx / n;
                gy = gyy / n;
                gravityName = 'tilt';
            });
        } catch {
            /* no motion sensors: the arrow buttons still work */
        }
    }

    // ------------------------------------------------------------------ grabbing
    let grabbed = null;
    let pointer = { x: 0, y: 0 };
    let dragDist = 0;
    let downAt = null;

    function pdown(e) {
        if (state !== 'falling') return;
        const el = e.target.closest('[data-body]');
        pointer = { x: e.clientX, y: e.clientY };
        downAt = { x: e.clientX, y: e.clientY };
        dragDist = 0;
        if (!el) return;
        const b = bodies.find((x) => x.el === el);
        if (!b) return;
        // hold the corner nearest the pointer
        let best = null;
        let bd = Infinity;
        for (const p of b.pts) {
            const d = Math.hypot(p.x - e.clientX, p.y - e.clientY);
            if (d < bd) {
                bd = d;
                best = p;
            }
        }
        grabbed = { b, p: best };
        e.preventDefault();
    }
    function pmove(e) {
        pointer = { x: e.clientX, y: e.clientY };
        if (downAt) dragDist = Math.max(dragDist, Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y));
    }
    function pup() {
        grabbed = null;
        downAt = null;
    }
    function clickCapture(e) {
        // a drag shouldn't count as clicking whatever link you were holding
        if (state === 'falling' && dragDist > 6) {
            e.preventDefault();
            e.stopPropagation();
        }
    }
    function dbl(e) {
        if (state === 'falling' && !e.target.closest('[data-body]')) blast(e.clientX, e.clientY);
    }

    function key(e) {
        if (e.target instanceof Element && e.target.closest('input, textarea')) return;
        if (e.key === 'g' || e.key === 'G') {
            state === 'calm' ? drop() : restore();
            return;
        }
        if (state !== 'falling') return;
        const map = { ArrowDown: [0, 1, 'down'], ArrowUp: [0, -1, 'up'], ArrowLeft: [-1, 0, 'left'], ArrowRight: [1, 0, 'right'], '0': [0, 0, 'zero'] };
        if (map[e.key]) {
            setGravity(...map[e.key]);
            e.preventDefault();
        } else if (e.key === 's') shake();
    }

    // ------------------------------------------------------------------ sound
    let audio;
    function thud(v) {
        try {
            audio ??= new (window.AudioContext || window.webkitAudioContext)();
            const a = audio;
            const o = a.createOscillator();
            const g = a.createGain();
            o.frequency.setValueAtTime(120, a.currentTime);
            o.frequency.exponentialRampToValueAtTime(40, a.currentTime + 0.3);
            g.gain.setValueAtTime(0.3 * v, a.currentTime);
            g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.35);
            o.connect(g).connect(a.destination);
            o.start();
            o.stop(a.currentTime + 0.4);
        } catch {
            /* no audio, no problem */
        }
    }

    onMount(() => {
        const onResize = () => {
            W = innerWidth;
            H = innerHeight;
        };
        addEventListener('resize', onResize);
        return () => {
            cancelAnimationFrame(raf);
            removeEventListener('resize', onResize);
            document.documentElement.classList.remove('gravity-on');
        };
    });

    const NAME = 'Jason Wride';
    const year = new Date().getFullYear();
</script>

<svelte:window onkeydown={key} onpointermove={pmove} onpointerup={pup} onpointercancel={pup} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="site" bind:this={page} onpointerdown={pdown} onclickcapture={clickCapture} ondblclick={dbl} class:loose={state === 'falling'}>
    <header class="bar">
        <a href="#top" class="mark" data-body>JW</a>
        <nav>
            <a href="#work" data-body>Work</a>
            <a href="#photos" data-body>Photos</a>
            <a href="#contact" data-body>Contact</a>
        </nav>
        <button class="switch" onclick={() => (state === 'calm' ? drop() : restore())} aria-pressed={state !== 'calm'}>
            <span class="track"><span class="thumb"></span></span>
            Gravity
        </button>
    </header>

    <main id="top">
        <h1 aria-label={NAME}>
            {#each NAME.split(' ') as word, w}
                <span class="word">
                    {#each word.split('') as ch}<span class="ch" data-body aria-hidden="true">{ch}</span>{/each}
                </span>
                {#if w === 0}{' '}{/if}
            {/each}
        </h1>
        <p class="lede" data-body>{bio.short}</p>
        <p class="sub" data-body>Based in {bio.where}. This is a perfectly normal homepage.</p>

        <section id="work">
            <h2 data-body>Selected work</h2>
            <ul class="work">
                {#each projects as p, i}
                    <li data-body>
                        <span class="n">0{i + 1}</span>
                        <span class="pname">{p.name}</span>
                        <span class="pdesc">{p.blurb}</span>
                        {#if p.href}<a href={p.href} class="plink">View →</a>{:else}<span class="plink muted">{p.status}</span>{/if}
                    </li>
                {/each}
            </ul>
        </section>

        <section id="photos">
            <h2 data-body>Recent photos</h2>
            <div class="strip">
                {#each photos as ph}
                    <img src={ph.src} alt={ph.alt} data-body draggable="false" loading="lazy" />
                {/each}
            </div>
        </section>

        <section id="contact" class="contact">
            <h2 data-body>Contact</h2>
            <a class="mail" href={`mailto:${email}`} data-body>{email}</a>
        </section>
    </main>

    <footer>
        <span data-body>© {year} Jason Wride</span>
        <button class="dont" data-body onclick={drop}>Don't press this</button>
    </footer>
</div>

{#if state !== 'calm'}
    <div class="controls" role="toolbar" aria-label="Gravity controls">
        <span class="label">Gravity: {gravityName}</span>
        <button onclick={() => setGravity(-1, 0, 'left')} aria-label="Gravity left">←</button>
        <button onclick={() => setGravity(0, -1, 'up')} aria-label="Gravity up">↑</button>
        <button onclick={() => setGravity(0, 1, 'down')} aria-label="Gravity down">↓</button>
        <button onclick={() => setGravity(1, 0, 'right')} aria-label="Gravity right">→</button>
        <button onclick={() => setGravity(0, 0, 'zero')}>Zero G</button>
        <button onclick={shake}>Shake</button>
        <button class="primary" onclick={restore}>Put it back</button>
    </div>
    <p class="tip">Drag anything. Double-click empty space for a little blast. Arrow keys change which way is down.</p>
{:else if knocked}
    <p class="tip calm">Knocked over {knocked} {knocked === 1 ? 'time' : 'times'}. Everything's back where it belongs. Probably.</p>
{/if}

<style>
    :global(html.gravity-on),
    :global(html.gravity-on body) {
        overflow: hidden;
        overscroll-behavior: none;
    }
    .site {
        max-width: 1040px;
        margin: 0 auto;
        padding: 1.4rem clamp(1rem, 4vw, 2.5rem) 4rem;
        color: #141414;
        font-family: 'Instrument Sans', system-ui, sans-serif;
    }
    .site.loose {
        user-select: none;
        touch-action: none;
    }
    .site.loose [data-body] {
        cursor: grab;
        will-change: transform;
    }
    .site.loose :global([data-body]:active) {
        cursor: grabbing;
    }
    [data-body] {
        display: inline-block;
        transform-origin: center;
    }
    .bar {
        display: flex;
        align-items: center;
        gap: 1.4rem;
        padding: 2.6rem 0 1rem;
        border-bottom: 1px solid #e4e1da;
    }
    .mark {
        font-weight: 700;
        letter-spacing: -0.02em;
        color: inherit;
        text-decoration: none;
        background: #141414;
        color: #fff;
        padding: 0.3rem 0.45rem;
    }
    nav {
        display: flex;
        gap: 1.2rem;
        margin-right: auto;
    }
    nav a {
        color: #141414;
        text-decoration: none;
        font-size: 0.95rem;
    }
    nav a:hover {
        text-decoration: underline;
        text-underline-offset: 4px;
    }
    .switch {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        border: 0;
        background: none;
        font: inherit;
        font-size: 0.9rem;
        cursor: pointer;
        color: inherit;
    }
    .track {
        width: 40px;
        height: 22px;
        border-radius: 11px;
        background: #d9d5cc;
        position: relative;
        transition: background 0.2s;
    }
    .thumb {
        position: absolute;
        top: 3px;
        left: 3px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
        transition: transform 0.2s;
    }
    .switch[aria-pressed='true'] .track {
        background: #ff4d2e;
    }
    .switch[aria-pressed='true'] .thumb {
        transform: translateX(18px);
    }
    .switch:focus-visible {
        outline: 2px solid #ff4d2e;
        outline-offset: 4px;
    }
    h1 {
        font: 600 clamp(3.4rem, 13vw, 10rem) / 0.9 'Instrument Sans', system-ui, sans-serif;
        letter-spacing: -0.055em;
        margin: 3.5rem 0 1.4rem;
    }
    .word {
        white-space: nowrap;
    }
    .ch {
        padding: 0 0.005em;
    }
    .lede {
        font-size: clamp(1.2rem, 2.4vw, 1.6rem);
        line-height: 1.3;
        max-width: 30ch;
        display: block;
        width: fit-content;
    }
    .sub {
        color: #6b675f;
        margin-top: 0.6rem;
        display: block;
        width: fit-content;
    }
    section {
        margin-top: 4.5rem;
    }
    h2 {
        font-size: 0.8rem;
        font-weight: 600;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: #6b675f;
        margin-bottom: 1rem;
    }
    .work {
        list-style: none;
    }
    .work li {
        display: grid;
        grid-template-columns: 2.5rem 14rem 1fr auto;
        gap: 1rem;
        align-items: baseline;
        padding: 1.1rem 0.2rem;
        border-top: 1px solid #e4e1da;
        width: 100%;
        background: #faf9f6;
    }
    .n {
        color: #9a958b;
        font-variant-numeric: tabular-nums;
    }
    .pname {
        font-weight: 600;
        font-size: 1.15rem;
    }
    .pdesc {
        color: #4d4a44;
        font-size: 0.95rem;
        line-height: 1.4;
    }
    .plink {
        color: #ff4d2e;
        text-decoration: none;
        font-weight: 600;
        white-space: nowrap;
    }
    .plink.muted {
        color: #9a958b;
        font-weight: 400;
    }
    .strip {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: 0.8rem;
    }
    .strip img {
        width: 100%;
        aspect-ratio: 4 / 5;
        object-fit: cover;
        background: #ddd;
    }
    .contact .mail {
        font-size: clamp(1.4rem, 4vw, 2.6rem);
        font-weight: 600;
        letter-spacing: -0.02em;
        color: #141414;
        text-decoration-thickness: 2px;
        text-underline-offset: 6px;
    }
    footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 5rem;
        padding-top: 1rem;
        border-top: 1px solid #e4e1da;
        color: #9a958b;
        font-size: 0.85rem;
    }
    .dont {
        font: inherit;
        font-size: 0.8rem;
        padding: 0.35rem 0.7rem;
        border: 1px solid #d9d5cc;
        background: #fff;
        color: #6b675f;
        cursor: pointer;
    }
    .dont:hover {
        border-color: #ff4d2e;
        color: #ff4d2e;
    }
    .controls {
        position: fixed;
        left: 50%;
        top: 4rem;
        transform: translateX(-50%);
        z-index: 1000;
        display: flex;
        align-items: center;
        gap: 0.3rem;
        background: #141414;
        color: #fff;
        padding: 0.35rem;
        font: 500 0.8rem 'Instrument Sans', sans-serif;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
        animation: drop-in 0.4s cubic-bezier(0.2, 1.4, 0.4, 1);
    }
    @keyframes drop-in {
        from {
            transform: translate(-50%, -40px);
            opacity: 0;
        }
    }
    .label {
        padding: 0 0.6rem;
        opacity: 0.7;
        min-width: 8.5rem;
    }
    .controls button {
        font: inherit;
        border: 0;
        background: #2b2b2b;
        color: #fff;
        padding: 0.45rem 0.65rem;
        cursor: pointer;
    }
    .controls button:hover {
        background: #3d3d3d;
    }
    .controls button.primary {
        background: #ff4d2e;
    }
    .controls button:focus-visible {
        outline: 2px solid #ff4d2e;
        outline-offset: 2px;
    }
    .tip {
        position: fixed;
        left: 50%;
        top: 6.8rem;
        transform: translateX(-50%);
        z-index: 1000;
        font: 400 0.85rem 'Instrument Sans', sans-serif;
        color: #6b675f;
        text-align: center;
        pointer-events: none;
        width: max-content;
        max-width: 90vw;
    }
    .tip.calm {
        position: static;
        transform: none;
        margin: 0 auto 2rem;
    }
    @media (max-width: 760px) {
        .work li {
            grid-template-columns: 2rem 1fr;
        }
        .pdesc,
        .plink {
            grid-column: 2;
        }
        .strip {
            grid-template-columns: repeat(3, 1fr);
        }
        .controls {
            flex-wrap: wrap;
            justify-content: center;
            width: 92vw;
        }
        .label {
            width: 100%;
            text-align: center;
        }
    }
</style>
