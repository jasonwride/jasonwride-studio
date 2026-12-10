<script>
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   photos: { id: string, src: string, alt: string }[],
     *   portrait: string,
     *   projects: { id: string, name: string, blurb: string, stack: string[], href?: string, status: string }[],
     *   bio: { short: string, where: string, camera: string, lens: string },
     *   skills: string[],
     *   email: string
     * }}
     */
    let { photos = [], portrait, projects = [], bio, skills = [], email } = $props();

    // ------------------------------------------------------------------ course
    // Logical course space is 1000 × 600; the canvas scales it to fit.
    const W = 1000;
    const H = 600;
    const R = 7; // ball radius
    const CUP = 12;

    const rect = (x, y, w, h) => [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h]
    ];

    /**
     * A hole: a boundary polygon (the rails), solid obstacles, special surfaces and a reward.
     * bumpers: framed photos that kick the ball back harder than a rail.
     */
    const HOLES = [
        {
            name: 'Say Hi',
            par: 2,
            tee: [150, 300],
            cup: [860, 300],
            bounds: rect(80, 150, 840, 300),
            solids: [
                rect(400, 215, 22, 170), // H
                rect(478, 215, 22, 170),
                rect(400, 290, 100, 20),
                rect(570, 215, 22, 170) // I
            ],
            paint: 'HI',
            reward: 'hello'
        },
        {
            name: 'The Windmill',
            par: 3,
            tee: [150, 300],
            cup: [860, 300],
            bounds: rect(80, 110, 840, 380),
            solids: [rect(470, 110, 60, 155), rect(470, 335, 60, 155)],
            windmill: { c: [500, 300], len: 125, speed: 1.4 },
            reward: 'tree'
        },
        {
            name: 'Darkroom',
            par: 3,
            tee: [140, 480],
            cup: [870, 130],
            bounds: rect(80, 80, 840, 460),
            bumpers: [
                { x: 300, y: 150, w: 120, h: 150, photo: 0, tilt: -4 },
                { x: 520, y: 300, w: 150, h: 110, photo: 1, tilt: 3 },
                { x: 700, y: 170, w: 110, h: 140, photo: 2, tilt: -2 },
                { x: 360, y: 400, w: 130, h: 95, photo: 3, tilt: 5 }
            ],
            reward: 'photos'
        },
        {
            name: 'Water Hazard',
            par: 3,
            tee: [140, 300],
            cup: [860, 175],
            bounds: [
                [80, 140],
                [920, 140],
                [920, 460],
                [80, 460]
            ],
            water: [rect(360, 140, 200, 120), rect(360, 340, 200, 120)],
            bridge: rect(360, 260, 200, 80),
            sand: [rect(640, 200, 140, 200)],
            reward: 'rag'
        },
        {
            name: 'Bank Shot',
            par: 3,
            tee: [150, 470],
            cup: [850, 140],
            bounds: [
                [80, 400],
                [560, 400],
                [560, 80],
                [920, 80],
                [920, 220],
                [680, 220],
                [680, 540],
                [80, 540]
            ],
            solids: [rect(300, 400, 20, 50)],
            reward: 'studio'
        },
        {
            name: 'The Clubhouse',
            par: 4,
            tee: [150, 300],
            cup: [760, 300],
            bounds: [
                [80, 140],
                [600, 140],
                [640, 60],
                [940, 60],
                [940, 540],
                [640, 540],
                [600, 460],
                [80, 460]
            ],
            ring: { c: [760, 300], r: 78, gap: 0.9, speed: 0.7 },
            solids: [rect(330, 140, 24, 120), rect(330, 340, 24, 120)],
            reward: 'contact'
        }
    ];

    // ------------------------------------------------------------------ state
    let holeIdx = $state(0);
    let strokes = $state(HOLES.map(() => 0));
    let done = $state(HOLES.map(() => false));
    let phase = $state('aim'); // aim | rolling | sinking | sunk
    let reward = $state(null); // reward key being shown
    let banner = $state('');
    let soundOn = $state(true);

    const hole = $derived(HOLES[holeIdx]);
    const total = $derived(strokes.reduce((a, b, i) => a + (done[i] ? b : 0), 0));
    const parTotal = HOLES.reduce((a, h) => a + h.par, 0);
    const played = $derived(done.filter(Boolean).length);
    const playedPar = $derived(HOLES.reduce((a, h, i) => a + (done[i] ? h.par : 0), 0));

    let ball = { x: 0, y: 0, vx: 0, vy: 0, s: 1 };
    let lastRest = [0, 0];
    let aim = null; // { x, y } pointer position in course space while dragging
    let t = 0;
    let splashes = [];
    let confetti = [];
    let trail = [];

    let canvas;
    let wrap;
    let ctx;
    let scale = 1;
    let rotated = false;
    let ox = 0;
    let oy = 0;
    const imgs = [];

    function resetBall(toTee = true) {
        const [x, y] = toTee ? hole.tee : lastRest;
        ball = { x, y, vx: 0, vy: 0, s: 1 };
        trail = [];
        phase = 'aim';
    }

    function goHole(i) {
        holeIdx = i;
        reward = null;
        banner = '';
        resetBall(true);
        lastRest = [...HOLES[i].tee];
    }

    // ------------------------------------------------------------------ geometry
    const segsOf = (poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
    const inPoly = (x, y, poly) => {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const [xi, yi] = poly[i];
            const [xj, yj] = poly[j];
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    };

    function staticSegs(h) {
        const segs = segsOf(h.bounds).map((s) => ({ s, e: 0.72 }));
        for (const p of h.solids ?? []) for (const s of segsOf(p)) segs.push({ s, e: 0.72 });
        for (const b of h.bumpers ?? []) for (const s of segsOf(rect(b.x, b.y, b.w, b.h))) segs.push({ s, e: 1.15 });
        return segs;
    }

    function movingSegs(h) {
        const out = [];
        if (h.windmill) {
            const { c, len, speed } = h.windmill;
            for (let k = 0; k < 4; k++) {
                const a = t * speed + (k * Math.PI) / 2;
                out.push({ s: [c, [c[0] + Math.cos(a) * len, c[1] + Math.sin(a) * len]], e: 0.6, spin: { c, w: speed } });
            }
        }
        if (h.ring) {
            const { c, r, gap, speed } = h.ring;
            const n = 22;
            const start = t * speed;
            const arc = Math.PI * 2 - gap;
            for (let k = 0; k < n; k++) {
                const a0 = start + (k / n) * arc;
                const a1 = start + ((k + 1) / n) * arc;
                out.push({
                    s: [
                        [c[0] + Math.cos(a0) * r, c[1] + Math.sin(a0) * r],
                        [c[0] + Math.cos(a1) * r, c[1] + Math.sin(a1) * r]
                    ],
                    e: 0.7,
                    spin: { c, w: speed }
                });
            }
        }
        return out;
    }

    function collide(seg) {
        const [[ax, ay], [bx, by]] = seg.s;
        const dx = bx - ax;
        const dy = by - ay;
        const L = dx * dx + dy * dy;
        let u = L ? ((ball.x - ax) * dx + (ball.y - ay) * dy) / L : 0;
        u = Math.max(0, Math.min(1, u));
        const px = ax + dx * u;
        const py = ay + dy * u;
        let nx = ball.x - px;
        let ny = ball.y - py;
        const d = Math.hypot(nx, ny);
        const reach = R + (seg.spin ? 4 : 5); // rails are drawn ~10px thick
        if (d >= reach || d === 0) return false;
        nx /= d;
        ny /= d;
        ball.x = px + nx * reach;
        ball.y = py + ny * reach;
        // surface velocity of a spinning part at the contact point
        let sx = 0;
        let sy = 0;
        if (seg.spin) {
            sx = -seg.spin.w * (py - seg.spin.c[1]);
            sy = seg.spin.w * (px - seg.spin.c[0]);
        }
        const rvx = ball.vx - sx;
        const rvy = ball.vy - sy;
        const vn = rvx * nx + rvy * ny;
        if (vn < 0) {
            ball.vx -= (1 + seg.e) * vn * nx;
            ball.vy -= (1 + seg.e) * vn * ny;
            if (Math.abs(vn) > 60) knock(Math.min(1, Math.abs(vn) / 900), seg.e > 1 ? 'bump' : 'rail');
        }
        return true;
    }

    // ------------------------------------------------------------------ simulation
    let segCache = null;
    function step(dt) {
        t += dt;
        const h = hole;
        if (phase !== 'rolling') return;
        segCache ??= staticSegs(h);
        const sub = 6;
        const sdt = dt / sub;
        for (let i = 0; i < sub; i++) {
            ball.x += ball.vx * sdt;
            ball.y += ball.vy * sdt;
            for (const seg of segCache) collide(seg);
            for (const seg of movingSegs(h)) collide(seg);

            // surfaces
            const inSand = (h.sand ?? []).some((p) => inPoly(ball.x, ball.y, p));
            const onBridge = h.bridge && inPoly(ball.x, ball.y, h.bridge);
            const inWater = !onBridge && (h.water ?? []).some((p) => inPoly(ball.x, ball.y, p));
            if (inWater) {
                splashes.push({ x: ball.x, y: ball.y, age: 0 });
                plop();
                strokes[holeIdx] += 1;
                banner = 'Splash. +1 stroke';
                setTimeout(() => banner === 'Splash. +1 stroke' && (banner = ''), 1600);
                resetBall(false);
                return;
            }
            const speed = Math.hypot(ball.vx, ball.vy);
            const drag = inSand ? 4.2 : 0.55;
            const decel = inSand ? 260 : 46;
            const ns = Math.max(0, speed * Math.exp(-drag * sdt) - decel * sdt);
            if (speed > 0) {
                ball.vx *= ns / speed;
                ball.vy *= ns / speed;
            }

            // cup
            const cx = h.cup[0] - ball.x;
            const cy = h.cup[1] - ball.y;
            const cd = Math.hypot(cx, cy);
            if (cd < CUP) {
                if (ns < 430) {
                    sink();
                    return;
                }
                // lip: tug toward the center so near-misses wobble
                ball.vx += (cx / cd) * 900 * sdt;
                ball.vy += (cy / cd) * 900 * sdt;
            }
            if (ns < 6) {
                ball.vx = ball.vy = 0;
                phase = 'aim';
                lastRest = [ball.x, ball.y];
                break;
            }
        }
        trail.push([ball.x, ball.y]);
        if (trail.length > 24) trail.shift();
    }

    function sink() {
        phase = 'sinking';
        clunk();
        const n = strokes[holeIdx];
        const p = hole.par;
        banner =
            n === 1
                ? 'HOLE IN ONE!'
                : n <= p - 2
                  ? 'Eagle!'
                  : n === p - 1
                    ? 'Birdie!'
                    : n === p
                      ? 'Par.'
                      : n === p + 1
                        ? 'Bogey.'
                        : `${n} strokes. It happens.`;
        if (n <= p - 1) burst(hole.cup[0], hole.cup[1], n === 1 ? 160 : 70);
        const sinkStart = performance.now();
        const shrink = () => {
            const k = Math.min(1, (performance.now() - sinkStart) / 380);
            ball.x += (hole.cup[0] - ball.x) * 0.3;
            ball.y += (hole.cup[1] - ball.y) * 0.3;
            ball.s = 1 - k * 0.65;
            if (k < 1) requestAnimationFrame(shrink);
            else {
                phase = 'sunk';
                done[holeIdx] = true;
                reward = hole.reward;
            }
        };
        shrink();
    }

    function shoot(px, py) {
        const dx = ball.x - px;
        const dy = ball.y - py;
        const d = Math.hypot(dx, dy);
        if (d < 10) return;
        const power = Math.min(d, 220) / 220;
        const v = 120 + power * 1050;
        ball.vx = (dx / d) * v;
        ball.vy = (dy / d) * v;
        lastRest = [ball.x, ball.y];
        strokes[holeIdx] += 1;
        phase = 'rolling';
        banner = '';
        tock(power);
    }

    // ------------------------------------------------------------------ input
    const toCourse = (e) => {
        const r = canvas.getBoundingClientRect();
        const sx = e.clientX - r.left;
        const sy = e.clientY - r.top;
        if (rotated) return { x: (sy - oy) / scale, y: (ox + H * scale - sx) / scale };
        return { x: (sx - ox) / scale, y: (sy - oy) / scale };
    };
    function down(e) {
        if (phase !== 'aim' || reward) return;
        canvas.setPointerCapture(e.pointerId);
        aim = toCourse(e);
    }
    function move(e) {
        if (aim) aim = toCourse(e);
    }
    function up() {
        if (!aim) return;
        shoot(aim.x, aim.y);
        aim = null;
    }

    // Keyboard putting: arrows rotate the aim, up/down power, space to putt.
    let kbAngle = 0;
    let kbPower = 0.45;
    let kbActive = $state(false);
    function key(e) {
        if (reward || phase !== 'aim') return;
        if (e.key === 'ArrowLeft') kbAngle -= 0.08;
        else if (e.key === 'ArrowRight') kbAngle += 0.08;
        else if (e.key === 'ArrowUp') kbPower = Math.min(1, kbPower + 0.05);
        else if (e.key === 'ArrowDown') kbPower = Math.max(0.05, kbPower - 0.05);
        else if (e.key === ' ' || e.key === 'Enter') {
            const d = kbPower * 220;
            shoot(ball.x - Math.cos(kbAngle) * d, ball.y - Math.sin(kbAngle) * d);
            e.preventDefault();
            return;
        } else return;
        kbActive = true;
        e.preventDefault();
    }

    // ------------------------------------------------------------------ sound
    let audio;
    const ac = () => (audio ??= new (window.AudioContext || window.webkitAudioContext)());
    function blip(freq, dur, vol, type = 'sine', slide = 0) {
        if (!soundOn) return;
        const a = ac();
        const o = a.createOscillator();
        const g = a.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, a.currentTime);
        if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, a.currentTime + dur);
        g.gain.setValueAtTime(vol, a.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
        o.connect(g).connect(a.destination);
        o.start();
        o.stop(a.currentTime + dur + 0.02);
    }
    let lastKnock = 0;
    const tock = (p) => blip(900 + p * 400, 0.07, 0.25, 'triangle', 0.5);
    const knock = (k, kind) => {
        const now = performance.now();
        if (now - lastKnock < 50) return;
        lastKnock = now;
        blip(kind === 'bump' ? 520 : 240, 0.09, 0.08 + k * 0.2, kind === 'bump' ? 'square' : 'triangle', 0.6);
    };
    const clunk = () => {
        blip(180, 0.18, 0.35, 'sine', 0.5);
        setTimeout(() => blip(120, 0.25, 0.25, 'sine', 0.6), 90);
    };
    const plop = () => blip(600, 0.35, 0.2, 'sine', 0.2);

    // ------------------------------------------------------------------ fx
    function burst(x, y, n) {
        const colors = ['#f6c445', '#e9573f', '#f2efe6', '#3b7dd8', '#2f9e5b'];
        for (let i = 0; i < n; i++) {
            const a = Math.random() * Math.PI * 2;
            const v = 120 + Math.random() * 420;
            confetti.push({
                x,
                y,
                vx: Math.cos(a) * v,
                vy: Math.sin(a) * v - 120,
                r: Math.random() * 6,
                vr: (Math.random() - 0.5) * 14,
                c: colors[i % colors.length],
                age: 0
            });
        }
    }

    // ------------------------------------------------------------------ drawing
    let feltPattern;
    function makeFelt() {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        g.fillStyle = '#3d8a46';
        g.fillRect(0, 0, 64, 64);
        for (let i = 0; i < 700; i++) {
            g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)';
            g.fillRect(Math.random() * 64, Math.random() * 64, 1, 1.5);
        }
        feltPattern = ctx.createPattern(c, 'repeat');
    }

    function path(poly) {
        ctx.beginPath();
        poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
    }

    function rail(poly) {
        path(poly);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#5a3417';
        ctx.lineWidth = 12;
        ctx.stroke();
        ctx.strokeStyle = '#a8662f';
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,220,170,0.35)';
        ctx.lineWidth = 2;
        ctx.stroke();
    }

    function draw() {
        const h = hole;
        const dpr = devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const cw = canvas.width / dpr;
        const chh = canvas.height / dpr;
        ctx.clearRect(0, 0, cw, chh);
        // on portrait screens the course is turned 90° so it fills a phone
        if (rotated) ctx.setTransform(0, dpr * scale, -dpr * scale, 0, dpr * (ox + H * scale), dpr * oy);
        else ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);

        // drop shadow of the course
        ctx.save();
        ctx.translate(8, 12);
        path(h.bounds);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fill();
        ctx.restore();

        // felt, with mowing stripes
        path(h.bounds);
        ctx.fillStyle = feltPattern;
        ctx.fill();
        ctx.save();
        path(h.bounds);
        ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.035)';
        for (let x = -600; x < W + 600; x += 80) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x + 40, 0);
            ctx.lineTo(x + 40 + 600, H);
            ctx.lineTo(x + 600, H);
            ctx.fill();
        }
        // painted letters on hole 1
        if (h.paint) {
            ctx.font = '900 260px "Bowlby One SC", Impact, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = 'rgba(255,255,255,0.05)';
            ctx.fillText('JASON', 500, 310);
        }
        // water + bridge
        for (const p of h.water ?? []) {
            path(p);
            const g = ctx.createLinearGradient(0, p[0][1], 0, p[2][1]);
            g.addColorStop(0, '#2c6fb4');
            g.addColorStop(1, '#1f4f8a');
            ctx.fillStyle = g;
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.25)';
            ctx.lineWidth = 1.5;
            for (let k = 0; k < 6; k++) {
                const y = p[0][1] + 18 + k * 18;
                ctx.beginPath();
                for (let x = p[0][0] + 10; x < p[1][0] - 10; x += 4)
                    ctx.lineTo(x, y + Math.sin(x / 14 + t * 2 + k) * 2.5);
                ctx.stroke();
            }
        }
        if (h.bridge) {
            path(h.bridge);
            ctx.fillStyle = '#b07a46';
            ctx.fill();
            ctx.strokeStyle = 'rgba(60,30,10,0.45)';
            ctx.lineWidth = 2;
            const [[bx, by], [bx2], , [, by2]] = h.bridge;
            for (let x = bx + 14; x < bx2; x += 14) {
                ctx.beginPath();
                ctx.moveTo(x, by);
                ctx.lineTo(x, by2);
                ctx.stroke();
            }
        }
        for (const p of h.sand ?? []) {
            ctx.save();
            ctx.beginPath();
            const [[x0, y0], [x1], , [, y1]] = p;
            ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, Math.PI * 2);
            ctx.fillStyle = '#e7d29a';
            ctx.fill();
            ctx.fillStyle = 'rgba(120,90,40,0.18)';
            for (let k = 0; k < 120; k++) {
                const a = (k * 2.4) % (Math.PI * 2);
                const rr = ((k * 37) % 100) / 100;
                ctx.fillRect(
                    (x0 + x1) / 2 + Math.cos(a) * rr * (x1 - x0) * 0.45,
                    (y0 + y1) / 2 + Math.sin(a) * rr * (y1 - y0) * 0.45,
                    2,
                    2
                );
            }
            ctx.restore();
        }
        ctx.restore();

        // tee box
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(h.tee[0] - 22, h.tee[1] - 22, 44, 44);

        // cup + flag
        ctx.beginPath();
        ctx.arc(h.cup[0], h.cup[1], CUP, 0, Math.PI * 2);
        ctx.fillStyle = '#141414';
        ctx.fill();
        ctx.strokeStyle = '#f2efe6';
        ctx.lineWidth = 2;
        ctx.stroke();

        // solids + rails
        rail(h.bounds);
        for (const p of h.solids ?? []) {
            path(p);
            ctx.fillStyle = '#7d4a22';
            ctx.fill();
            rail(p);
        }

        // photo bumpers
        for (const b of h.bumpers ?? []) {
            ctx.save();
            ctx.fillStyle = '#f5f2ea';
            ctx.shadowColor = 'rgba(0,0,0,0.35)';
            ctx.shadowBlur = 10;
            ctx.shadowOffsetY = 5;
            ctx.fillRect(b.x, b.y, b.w, b.h);
            ctx.restore();
            const img = imgs[b.photo % Math.max(1, imgs.length)];
            if (img?.complete && img.naturalWidth) {
                const iw = b.w - 12;
                const ih = b.h - 12;
                const s = Math.max(iw / img.naturalWidth, ih / img.naturalHeight);
                const sw = iw / s;
                const sh = ih / s;
                ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, b.x + 6, b.y + 6, iw, ih);
            } else {
                ctx.fillStyle = '#333';
                ctx.fillRect(b.x + 6, b.y + 6, b.w - 12, b.h - 12);
            }
            ctx.strokeStyle = '#e9573f';
            ctx.lineWidth = 3;
            ctx.strokeRect(b.x + 1.5, b.y + 1.5, b.w - 3, b.h - 3);
        }

        // windmill
        if (h.windmill) {
            const { c, len, speed } = h.windmill;
            ctx.save();
            ctx.translate(c[0], c[1]);
            ctx.rotate(t * speed);
            for (let k = 0; k < 4; k++) {
                ctx.rotate(Math.PI / 2);
                ctx.fillStyle = k % 2 ? '#f2efe6' : '#e9573f';
                ctx.beginPath();
                ctx.moveTo(0, -4);
                ctx.lineTo(len, -14);
                ctx.lineTo(len, 14);
                ctx.lineTo(0, 4);
                ctx.fill();
                ctx.strokeStyle = 'rgba(0,0,0,0.3)';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(0, 0, 12, 0, Math.PI * 2);
            ctx.fillStyle = '#2b2b2b';
            ctx.fill();
            ctx.restore();
        }

        // rotating ring
        if (h.ring) {
            const { c, r, gap, speed } = h.ring;
            const a0 = t * speed;
            ctx.beginPath();
            ctx.arc(c[0], c[1], r, a0, a0 + Math.PI * 2 - gap);
            ctx.lineCap = 'round';
            ctx.strokeStyle = '#5a3417';
            ctx.lineWidth = 12;
            ctx.stroke();
            ctx.strokeStyle = '#f6c445';
            ctx.lineWidth = 7;
            ctx.stroke();
            ctx.lineCap = 'butt';
        }

        // flag (drawn after obstacles so it stands up)
        ctx.strokeStyle = '#ddd';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(h.cup[0], h.cup[1]);
        ctx.lineTo(h.cup[0], h.cup[1] - 60);
        ctx.stroke();
        ctx.fillStyle = '#e9573f';
        ctx.beginPath();
        ctx.moveTo(h.cup[0], h.cup[1] - 60);
        const wave = Math.sin(t * 4) * 3;
        ctx.quadraticCurveTo(h.cup[0] + 18, h.cup[1] - 58 + wave, h.cup[0] + 34, h.cup[1] - 52);
        ctx.lineTo(h.cup[0], h.cup[1] - 42);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '700 10px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(String(holeIdx + 1), h.cup[0] + 6, h.cup[1] - 48);

        // splashes
        for (const s of splashes) {
            s.age += 1 / 60;
            ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 0.8 - s.age)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(s.x, s.y, 6 + s.age * 50, 0, Math.PI * 2);
            ctx.stroke();
        }
        splashes = splashes.filter((s) => s.age < 0.8);

        // trail
        if (trail.length > 2 && phase === 'rolling') {
            ctx.beginPath();
            trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.strokeStyle = 'rgba(255,255,255,0.18)';
            ctx.lineWidth = R * 1.2;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.lineCap = 'butt';
        }

        // aim guide
        const showKb = kbActive && phase === 'aim' && !aim;
        if ((aim || showKb) && phase === 'aim') {
            let dx;
            let dy;
            let power;
            if (aim) {
                dx = ball.x - aim.x;
                dy = ball.y - aim.y;
                const d = Math.hypot(dx, dy) || 1;
                power = Math.min(d, 220) / 220;
                dx /= d;
                dy /= d;
            } else {
                dx = Math.cos(kbAngle);
                dy = Math.sin(kbAngle);
                power = kbPower;
            }
            ctx.setLineDash([2, 9]);
            ctx.lineCap = 'round';
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(ball.x, ball.y);
            ctx.lineTo(ball.x + dx * (40 + power * 220), ball.y + dy * (40 + power * 220));
            ctx.stroke();
            ctx.setLineDash([]);
            // the "club" pulled back
            ctx.strokeStyle = `hsl(${120 - power * 120} 80% 55%)`;
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.moveTo(ball.x - dx * 14, ball.y - dy * 14);
            ctx.lineTo(ball.x - dx * (14 + power * 70), ball.y - dy * (14 + power * 70));
            ctx.stroke();
            ctx.lineCap = 'butt';
        }

        // ball
        ctx.save();
        ctx.translate(ball.x, ball.y);
        ctx.scale(ball.s, ball.s);
        ctx.beginPath();
        ctx.ellipse(2, 3, R, R * 0.8, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, R, 0, Math.PI * 2);
        const bg = ctx.createRadialGradient(-2, -2, 1, 0, 0, R);
        bg.addColorStop(0, '#fff');
        bg.addColorStop(1, '#d9d6cc');
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.restore();

        // confetti (course space)
        for (const c of confetti) {
            c.age += 1 / 60;
            c.vy += 600 / 60;
            c.vx *= 0.985;
            c.x += c.vx / 60;
            c.y += c.vy / 60;
            c.r += c.vr / 60;
            ctx.save();
            ctx.translate(c.x, c.y);
            ctx.rotate(c.r);
            ctx.fillStyle = c.c;
            ctx.fillRect(-4, -2, 8, 4);
            ctx.restore();
        }
        confetti = confetti.filter((c) => c.age < 3);
    }

    function fit() {
        const dpr = devicePixelRatio || 1;
        const r = wrap.getBoundingClientRect();
        canvas.width = r.width * dpr;
        canvas.height = r.height * dpr;
        rotated = r.height > r.width * 1.1;
        const cw = rotated ? H : W;
        const chh = rotated ? W : H;
        const top = rotated ? 62 : 0; // keep the hole plate off a phone-sized course
        scale = Math.min(r.width / cw, (r.height - top) / chh);
        ox = (r.width - cw * scale) / 2;
        oy = top + (r.height - top - chh * scale) / 2;
    }

    $effect(() => {
        holeIdx;
        segCache = null;
    });

    onMount(() => {
        ctx = canvas.getContext('2d');
        makeFelt();
        for (const p of photos) {
            const im = new Image();
            im.src = p.src;
            imgs.push(im);
        }
        goHole(0);
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(wrap);
        let last = performance.now();
        let raf;
        const loop = (now) => {
            const dt = Math.min(1 / 30, (now - last) / 1000);
            last = now;
            step(dt);
            draw();
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
        };
    });

    function next() {
        const n = done.findIndex((d, i) => !d && i > holeIdx);
        const any = done.findIndex((d) => !d);
        if (n >= 0) goHole(n);
        else if (any >= 0) goHole(any);
        else reward = 'card';
    }

    function pickUp() {
        strokes[holeIdx] = hole.par + 3;
        done[holeIdx] = true;
        phase = 'sunk';
        reward = hole.reward;
        banner = 'Picked up. Par + 3.';
    }

    const vsPar = (n, p) => (n - p === 0 ? 'E' : n - p > 0 ? `+${n - p}` : `${n - p}`);
</script>

<svelte:window onkeydown={key} />

<div class="club">
    <header class="sign">
        <div class="sign-board">
            <span class="sign-small">Jason's</span>
            <span class="sign-big">Putt Club</span>
            <span class="sign-small">Est. Santaquin · Six holes · Open late</span>
        </div>
    </header>

    <div class="course" bind:this={wrap}>
        <canvas
            bind:this={canvas}
            onpointerdown={down}
            onpointermove={move}
            onpointerup={up}
            onpointercancel={() => (aim = null)}
            tabindex="0"
            aria-label="Mini golf course. Drag back from the ball and let go to putt, or use arrow keys to aim and space to putt."
        ></canvas>

        <div class="hole-plate">
            <span class="hole-no">{holeIdx + 1}</span>
            <span class="hole-name">{hole.name}</span>
            <span class="hole-par">Par {hole.par} · Stroke {strokes[holeIdx]}</span>
        </div>

        {#if banner}
            <p class="banner" class:big={banner === 'HOLE IN ONE!'}>{banner}</p>
        {/if}

        {#if strokes[holeIdx] === 0 && holeIdx === 0 && !reward}
            <p class="hint">Drag back from the ball, let go to putt →</p>
        {/if}

        {#if reward}
            <div class="reward" role="dialog" aria-label="Hole reward">
                <div class="card">
                    {#if reward === 'hello'}
                        <p class="kicker">Hole 1 · Say Hi</p>
                        <div class="hello">
                            <img src={portrait} alt="Jason Wride" />
                            <div>
                                <h2>Hi, I'm Jason.</h2>
                                <p>{bio.short}</p>
                                <p class="muted">Based in {bio.where}. Shoots on a {bio.camera} with a {bio.lens}.</p>
                                <ul class="chips">
                                    {#each skills as s}<li>{s}</li>{/each}
                                </ul>
                            </div>
                        </div>
                    {:else if reward === 'photos'}
                        <p class="kicker">Hole 3 · Darkroom</p>
                        <h2>You just bounced off these.</h2>
                        <div class="grid">
                            {#each photos as p}
                                <img src={p.src} alt={p.alt} loading="lazy" />
                            {/each}
                        </div>
                    {:else if reward === 'card'}
                        <p class="kicker">Final scorecard</p>
                        <h2>{total} strokes · {vsPar(total, parTotal)}</h2>
                        <p>
                            {total <= parTotal - 3
                                ? 'Honestly suspicious. Did you play this before?'
                                : total <= parTotal
                                  ? 'Under the clubhouse average. Respect.'
                                  : 'The windmill wins again. Free replay on the house.'}
                        </p>
                        <p><a class="big-link" href={`mailto:${email}?subject=Scored ${total} at the Putt Club`}>Brag to Jason →</a></p>
                    {:else if reward === 'contact'}
                        <p class="kicker">Hole 6 · The Clubhouse</p>
                        <h2>Come inside, say hi.</h2>
                        <p>The fastest way to reach me is email. I read everything, even the ones about mini golf.</p>
                        <p><a class="big-link" href={`mailto:${email}`}>{email}</a></p>
                    {:else}
                        {@const proj = projects.find((p) => p.id === reward)}
                        {#if proj}
                            <p class="kicker">Hole {holeIdx + 1} · {hole.name}</p>
                            <h2>{proj.name}</h2>
                            <p>{proj.blurb}</p>
                            <p class="muted">{proj.status} · {proj.stack.join(' · ')}</p>
                            {#if proj.href}<p><a class="big-link" href={proj.href}>Go look →</a></p>{/if}
                        {/if}
                    {/if}
                    <div class="card-actions">
                        {#if reward !== 'card'}
                            <button class="btn primary" onclick={next}>
                                {played === HOLES.length ? 'See scorecard' : 'Next hole →'}
                            </button>
                            <button class="btn" onclick={() => goHole(holeIdx)}>Replay this hole</button>
                        {:else}
                            <button
                                class="btn primary"
                                onclick={() => {
                                    strokes = HOLES.map(() => 0);
                                    done = HOLES.map(() => false);
                                    goHole(0);
                                }}>Play again</button
                            >
                        {/if}
                    </div>
                </div>
            </div>
        {/if}
    </div>

    <footer class="scorecard" aria-label="Scorecard">
        <table>
            <thead>
                <tr>
                    <th>Hole</th>
                    {#each HOLES as h, i}
                        <th>
                            <button class="hole-btn" class:on={i === holeIdx} onclick={() => goHole(i)} title={h.name}>{i + 1}</button>
                        </th>
                    {/each}
                    <th>Tot</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <th>Par</th>
                    {#each HOLES as h}<td>{h.par}</td>{/each}
                    <td>{parTotal}</td>
                </tr>
                <tr class="pencil">
                    <th>You</th>
                    {#each HOLES as h, i}
                        <td class:circled={done[i] && strokes[i] < h.par} class:boxed={done[i] && strokes[i] > h.par}>
                            {done[i] ? strokes[i] : strokes[i] || ''}
                        </td>
                    {/each}
                    <td>{played ? `${total} (${vsPar(total, playedPar)})` : ''}</td>
                </tr>
            </tbody>
        </table>
        <div class="card-side">
            <button class="link" onclick={() => resetBall(false)} disabled={phase !== 'aim'}>Mulligan</button>
            <button class="link" onclick={pickUp} disabled={!!reward}>Pick up</button>
            <button class="link" onclick={() => (soundOn = !soundOn)}>Sound {soundOn ? 'on' : 'off'}</button>
        </div>
    </footer>

    <details class="skip">
        <summary>Don't golf? Just show me the site.</summary>
        <p>{bio.short}</p>
        <ul>
            {#each projects as p}
                <li><strong>{p.name}</strong> — {p.blurb} {#if p.href}<a href={p.href}>Open</a>{/if}</li>
            {/each}
        </ul>
        <p>Email: <a href={`mailto:${email}`}>{email}</a></p>
    </details>
</div>

<style>
    .club {
        min-height: 100dvh;
        display: grid;
        grid-template-rows: auto 1fr auto auto;
        gap: 0.8rem;
        padding: 3.6rem 1rem 1rem;
        max-width: 1280px;
        margin: 0 auto;
    }
    .sign {
        display: flex;
        justify-content: center;
    }
    .sign-board {
        display: grid;
        justify-items: center;
        padding: 0.5rem 2.2rem 0.6rem;
        background: #f2efe6;
        color: #1d1b18;
        border: 4px solid #1d1b18;
        box-shadow: 6px 6px 0 #e9573f;
        transform: rotate(-1.2deg);
    }
    .sign-big {
        font: 400 clamp(2rem, 6vw, 3.6rem) / 0.9 'Bowlby One SC', Impact, sans-serif;
        letter-spacing: 0.02em;
    }
    .sign-small {
        font: 700 0.72rem/1.6 'Kalam', cursive;
        letter-spacing: 0.08em;
        text-transform: uppercase;
    }
    .course {
        position: relative;
        min-height: 360px;
        height: min(64vh, 720px);
    }
    @media (max-aspect-ratio: 4/5) {
        .course {
            height: min(70vh, 760px);
        }
    }
    canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        touch-action: none;
        cursor: crosshair;
        outline: none;
    }
    canvas:focus-visible {
        outline: 3px dashed #f6c445;
        outline-offset: 4px;
    }
    .hole-plate {
        position: absolute;
        top: 0.4rem;
        left: 0.4rem;
        display: grid;
        grid-template-columns: auto auto;
        column-gap: 0.6rem;
        align-items: center;
        padding: 0.4rem 0.9rem 0.4rem 0.5rem;
        background: #1d1b18;
        color: #f2efe6;
        pointer-events: none;
    }
    .hole-no {
        grid-row: span 2;
        font: 400 2.4rem/1 'Bowlby One SC', Impact, sans-serif;
        color: #f6c445;
    }
    .hole-name {
        font: 700 1.05rem/1.1 'Kalam', cursive;
    }
    .hole-par {
        font: 500 0.72rem/1.2 ui-monospace, Menlo, monospace;
        opacity: 0.7;
    }
    .banner {
        position: absolute;
        top: 42%;
        left: 50%;
        transform: translate(-50%, -50%) rotate(-3deg);
        font: 400 clamp(1.6rem, 5vw, 3rem) / 1 'Bowlby One SC', Impact, sans-serif;
        color: #f2efe6;
        -webkit-text-stroke: 2px #1d1b18;
        text-shadow: 4px 4px 0 #e9573f;
        pointer-events: none;
        animation: pop 0.5s cubic-bezier(0.2, 1.6, 0.4, 1);
        white-space: nowrap;
    }
    .banner.big {
        font-size: clamp(2.4rem, 9vw, 6rem);
        color: #f6c445;
    }
    @keyframes pop {
        from {
            transform: translate(-50%, -50%) rotate(-3deg) scale(0.3);
        }
    }
    .hint {
        position: absolute;
        bottom: 0.6rem;
        left: 50%;
        transform: translateX(-50%);
        font: 700 1.2rem 'Kalam', cursive;
        color: #f2efe6;
        pointer-events: none;
        animation: nudge 1.4s ease-in-out infinite;
    }
    @keyframes nudge {
        50% {
            transform: translateX(-46%);
        }
    }
    .reward {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        background: rgba(20, 30, 20, 0.45);
        animation: fade 0.25s;
        padding: 1rem;
    }
    @keyframes fade {
        from {
            opacity: 0;
        }
    }
    .card {
        width: min(620px, 100%);
        max-height: 100%;
        overflow: auto;
        background: #f2efe6;
        color: #1d1b18;
        border: 3px solid #1d1b18;
        box-shadow: 10px 10px 0 #1d1b18;
        padding: 1.4rem 1.6rem;
        animation: slide 0.45s cubic-bezier(0.2, 1.3, 0.4, 1);
        font-family: 'Kalam', cursive;
    }
    @keyframes slide {
        from {
            transform: translateY(40px) rotate(4deg);
            opacity: 0;
        }
    }
    .kicker {
        font: 600 0.72rem/1 ui-monospace, Menlo, monospace;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: #e9573f;
        margin-bottom: 0.5rem;
    }
    .card h2 {
        font: 400 1.9rem/1.05 'Bowlby One SC', Impact, sans-serif;
        margin-bottom: 0.6rem;
    }
    .card p {
        font-size: 1.1rem;
        line-height: 1.35;
        margin-bottom: 0.5rem;
    }
    .muted {
        opacity: 0.65;
        font-size: 0.95rem !important;
    }
    .hello {
        display: grid;
        grid-template-columns: 120px 1fr;
        gap: 1rem;
        align-items: start;
    }
    .hello img {
        width: 120px;
        aspect-ratio: 3/4;
        object-fit: cover;
        border: 3px solid #1d1b18;
        transform: rotate(-3deg);
    }
    .chips {
        list-style: none;
        display: flex;
        flex-wrap: wrap;
        gap: 0.3rem 0.8rem;
        font: 600 0.8rem ui-monospace, Menlo, monospace;
    }
    .chips li::before {
        content: '▸ ';
        color: #e9573f;
    }
    .grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
        gap: 6px;
    }
    .grid img {
        width: 100%;
        aspect-ratio: 1;
        object-fit: cover;
        border: 2px solid #1d1b18;
    }
    .big-link {
        font: 400 1.25rem 'Bowlby One SC', Impact, sans-serif;
        color: #e9573f;
        text-decoration-thickness: 3px;
        word-break: break-all;
    }
    .card-actions {
        display: flex;
        gap: 0.6rem;
        margin-top: 1rem;
        flex-wrap: wrap;
    }
    .btn {
        font: 400 0.95rem 'Bowlby One SC', Impact, sans-serif;
        padding: 0.55rem 1rem;
        border: 3px solid #1d1b18;
        background: #f2efe6;
        color: #1d1b18;
        cursor: pointer;
        box-shadow: 3px 3px 0 #1d1b18;
    }
    .btn.primary {
        background: #f6c445;
    }
    .btn:active {
        transform: translate(3px, 3px);
        box-shadow: none;
    }
    .scorecard {
        display: flex;
        flex-wrap: wrap;
        gap: 0.8rem 1.6rem;
        align-items: center;
        justify-content: center;
        background: #fbf9f3;
        color: #1d1b18;
        padding: 0.6rem 1rem;
        border: 2px solid #1d1b18;
        width: fit-content;
        margin: 0 auto;
        background-image: repeating-linear-gradient(transparent 0 23px, rgba(59, 125, 216, 0.18) 23px 24px);
    }
    table {
        border-collapse: collapse;
        font: 600 0.85rem ui-monospace, Menlo, monospace;
    }
    th,
    td {
        border: 1px solid rgba(29, 27, 24, 0.4);
        min-width: 2.2rem;
        height: 1.8rem;
        text-align: center;
        padding: 0 0.3rem;
    }
    tbody th,
    thead th:first-child {
        text-align: left;
        font-size: 0.7rem;
        letter-spacing: 0.08em;
        text-transform: uppercase;
    }
    .pencil td {
        font: 700 1.15rem 'Kalam', cursive;
        color: #2a3d8f;
    }
    td.circled {
        background: radial-gradient(circle, transparent 52%, #2a3d8f 54%, #2a3d8f 58%, transparent 60%);
    }
    td.boxed {
        outline: 2px solid #2a3d8f;
        outline-offset: -5px;
    }
    .hole-btn {
        all: unset;
        cursor: pointer;
        display: block;
        width: 100%;
    }
    .hole-btn.on {
        background: #1d1b18;
        color: #f6c445;
    }
    .hole-btn:focus-visible {
        outline: 2px solid #e9573f;
    }
    .card-side {
        display: flex;
        gap: 1rem;
    }
    .link {
        all: unset;
        cursor: pointer;
        font: 700 1rem 'Kalam', cursive;
        text-decoration: underline wavy #e9573f;
        text-underline-offset: 4px;
    }
    .link:disabled {
        opacity: 0.35;
        cursor: default;
    }
    .link:focus-visible {
        outline: 2px solid #e9573f;
    }
    .skip {
        color: #f2efe6;
        font-family: 'Kalam', cursive;
        max-width: 70ch;
        margin: 0 auto;
    }
    .skip summary {
        cursor: pointer;
        opacity: 0.75;
    }
    .skip a {
        color: #f6c445;
    }
    .skip ul {
        margin: 0.5rem 0 0.5rem 1.2rem;
    }
    @media (max-width: 640px) {
        .hello {
            grid-template-columns: 1fr;
        }
        .card-side {
            width: 100%;
            justify-content: center;
        }
    }
</style>
