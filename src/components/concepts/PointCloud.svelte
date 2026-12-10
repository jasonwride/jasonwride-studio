<script>
    // Point Cloud: the whole site as one swarm of points on the GPU.
    // The same particles rebuild themselves into a depth-scanned portrait, a name, a tree, an embedding space...
    import { onMount } from 'svelte';

    /**
     * @type {{
     *   portrait: { src: string, depthSrc: string, width: number, height: number },
     *   landscape: { src: string, alt: string, place: string },
     *   bio: { name: string, short: string, where: string },
     *   projects: { id: string, name: string, blurb: string, href?: string, status: string, stack: string[] }[],
     *   email: string,
     *   stats: { photos: number, sessions: number },
     * }}
     */
    let { portrait, landscape, bio, projects, email, stats } = $props();

    const [tree, rag, studio] = projects;
    const SCANS = [
        { id: 'subject', name: 'Subject', title: bio.name, body: `${bio.short} This is my face, rebuilt from a depth map.`, key: 'Depth scan' },
        { id: 'name', name: 'Name', title: 'Hello.', body: `I'm ${bio.name.split(' ')[0]}. Based in ${bio.where}. Move your cursor through the letters.`, key: 'Type' },
        { id: 'tree', name: tree.name, title: tree.name, body: tree.blurb, href: tree.href, link: 'Open the tree', key: 'Project 01' },
        { id: 'rag', name: rag.name, title: rag.name, body: `${rag.blurb} Each cluster here is a topic; each point, a message.`, key: 'Project 02' },
        { id: 'land', name: 'Photographs', title: landscape.place, body: `${stats.photos} frames across ${stats.sessions} portrait sessions so far, and a lot of weather. This one is ${landscape.alt.toLowerCase()}.`, key: 'Field scan' },
        { id: 'contact', name: 'Contact', title: 'Say hi', body: `Email is the fastest way to reach me. ${studio.name} is open source if you want to see how this works.`, href: `mailto:${email}`, link: email, href2: studio.href, link2: 'Source', key: 'Signal' },
    ];

    let canvas = $state();
    let failed = $state(false);
    let index = $state(0);
    let pointCount = $state(0);
    let fps = $state(0);
    let progress = $state(0);
    let held = $state(false);

    const scan = $derived(SCANS[index]);

    /** @type {(i: number) => void} */
    let go = () => {};
    /** @type {() => void} */
    let scatter = () => {};

    // Small deterministic RNG so formations are the same every visit
    /** @param {number} seed */
    const rng = (seed) => () => {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const VERT = `#version 300 es
    precision highp float;
    in vec3 aPosA;
    in vec3 aColA;
    in vec3 aPosB;
    in vec3 aColB;
    in float aSeed;
    uniform mat4 uProj, uView;
    uniform float uProgress, uTime, uSize, uScan, uChaos;
    uniform vec2 uMouse;
    uniform float uAspect, uPush;
    out vec3 vCol;
    out float vScan;
    void main() {
        float t = clamp((uProgress - aSeed * 0.4) / 0.6, 0.0, 1.0);
        float e = t * t * (3.0 - 2.0 * t);
        vec3 p = mix(aPosA, aPosB, e);
        // the in-between: every point takes its own looping path, then lands
        float fly = sin(3.14159 * e) + uChaos;
        float s = aSeed * 6283.0;
        p += vec3(sin(s * 1.7 + uTime * 0.9), cos(s * 1.3 + uTime * 0.7), sin(s * 0.9 - uTime * 0.8)) * 0.55 * fly;
        // idle shimmer
        p += vec3(sin(s + uTime * 2.1), cos(s * 1.1 + uTime * 1.7), 0.0) * 0.0035;
        vec4 view = uView * vec4(p, 1.0);
        vec4 clip = uProj * view;
        // push points away from the cursor in screen space
        vec2 ndc = clip.xy / clip.w;
        vec2 d = (ndc - uMouse) * vec2(uAspect, 1.0);
        float len = length(d);
        float r = 0.32;
        if (len < r && uPush > 0.0) {
            float k = (1.0 - len / r);
            vec2 dir = d / max(len, 1e-4);
            clip.xy += dir / vec2(uAspect, 1.0) * k * k * 0.22 * uPush * clip.w;
        }
        gl_Position = clip;
        gl_PointSize = max(1.0, uSize / clip.w);
        vCol = mix(aColA, aColB, e);
        // a scan plane sweeps up through each new formation
        vScan = 1.0 - smoothstep(0.0, 0.05, abs(p.y - uScan));
    }`;

    const FRAG = `#version 300 es
    precision highp float;
    in vec3 vCol;
    in float vScan;
    out vec4 o;
    void main() {
        vec2 c = gl_PointCoord - 0.5;
        if (dot(c, c) > 0.25) discard;
        vec3 col = mix(vCol, vec3(1.0, 0.62, 0.2), vScan * 0.85);
        o = vec4(col, 1.0);
    }`;

    onMount(() => {
        /** @type {WebGL2RenderingContext | null} */
        const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
        if (!gl) {
            failed = true;
            return;
        }
        /** @param {number} type @param {string} src */
        const sh = (type, src) => {
            const s = /** @type {WebGLShader} */ (gl.createShader(type));
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
            return s;
        };
        const prog = /** @type {WebGLProgram} */ (gl.createProgram());
        try {
            gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
            gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
        } catch (e) {
            console.error(e);
            failed = true;
            return;
        }
        gl.useProgram(prog);
        /** @param {string} n */
        const U = (n) => gl.getUniformLocation(prog, n);

        const small = window.innerWidth < 700 || (navigator.hardwareConcurrency ?? 8) <= 4;
        const N = small ? 70000 : 160000;
        pointCount = N;

        // ---------- Buffers ----------
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        /** @param {string} name @param {number} size @param {Float32Array} data */
        const attr = (name, size, data) => {
            const b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
            const loc = gl.getAttribLocation(prog, name);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
            return b;
        };
        const seeds = new Float32Array(N);
        const r0 = rng(7);
        for (let i = 0; i < N; i++) seeds[i] = r0();

        /** @returns {{ pos: Float32Array, col: Float32Array }} */
        const sphere = () => {
            const pos = new Float32Array(N * 3);
            const col = new Float32Array(N * 3);
            const r = rng(3);
            for (let i = 0; i < N; i++) {
                const u = r() * 2 - 1;
                const a = r() * Math.PI * 2;
                const rad = 1.6 + r() * 1.2;
                const s = Math.sqrt(1 - u * u);
                pos.set([Math.cos(a) * s * rad, u * rad, Math.sin(a) * s * rad], i * 3);
                const g = 0.25 + r() * 0.3;
                col.set([g, g, g], i * 3);
            }
            return { pos, col };
        };
        const start = sphere();
        const bPosA = attr('aPosA', 3, start.pos);
        const bColA = attr('aColA', 3, start.col);
        const bPosB = attr('aPosB', 3, start.pos);
        const bColB = attr('aColB', 3, start.col);
        attr('aSeed', 1, seeds);
        /** @type {{ pos: Float32Array, col: Float32Array }} */
        let shown = start;

        // ---------- Formations ----------
        /** @param {string} src */
        const loadImg = (src) =>
            new Promise((res, rej) => {
                const i = new Image();
                i.onload = () => res(i);
                i.onerror = rej;
                i.src = src;
            });

        /** Sample points from pixels whose weight is above zero. @param {Float32Array} weight @param {number} w @param {number} h @param {(i: number, x: number, y: number, r: () => number) => [number, number, number, number, number, number]} make @param {number} seed */
        const fromPixels = (weight, w, h, make, seed) => {
            /** @type {number[]} */
            const cand = [];
            for (let i = 0; i < weight.length; i++) if (weight[i] > 0.5) cand.push(i);
            const pos = new Float32Array(N * 3);
            const col = new Float32Array(N * 3);
            const r = rng(seed);
            for (let i = 0; i < N; i++) {
                const k = cand[Math.floor(r() * cand.length)] ?? 0;
                const x = (k % w) + r();
                const y = Math.floor(k / w) + r();
                const v = make(k, x / w, y / h, r);
                pos.set([v[0], v[1], v[2]], i * 3);
                col.set([v[3], v[4], v[5]], i * 3);
            }
            return { pos, col };
        };

        const subject = async () => {
            const [img, dep] = /** @type {HTMLImageElement[]} */ (await Promise.all([loadImg(portrait.src), loadImg(portrait.depthSrc)]));
            const ar = portrait.width / portrait.height;
            const h = 420;
            const w = Math.round(h * ar);
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
            g.drawImage(img, 0, 0, w, h);
            const px = g.getImageData(0, 0, w, h).data;
            g.clearRect(0, 0, w, h);
            g.drawImage(dep, 0, 0, w, h);
            const dp = g.getImageData(0, 0, w, h).data;
            const weight = new Float32Array(w * h);
            for (let i = 0; i < weight.length; i++) weight[i] = px[i * 4 + 3] / 255;
            return fromPixels(weight, w, h, (k, u, v, r) => {
                const d = dp[k * 4] / 255;
                return [(u - 0.5) * 2.2 * ar, (0.5 - v) * 2.2, (d - 0.5) * 1.1 + (r() - 0.5) * 0.01, px[k * 4] / 255, px[k * 4 + 1] / 255, px[k * 4 + 2] / 255];
            }, 11);
        };

        /** @param {string[]} lines @param {string} font @param {number} width @param {[number, number, number]} c1 @param {[number, number, number]} c2 @param {number} depth @param {number} seed */
        const typeCloud = async (lines, font, width, c1, c2, depth, seed) => {
            await document.fonts.ready;
            const w = 1200;
            const lh = 190;
            const h = lh * lines.length + 40;
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
            g.fillStyle = '#fff';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            lines.forEach((l, i) => {
                let size = 190;
                g.font = `${font.replace('$', String(size))}`;
                while (g.measureText(l).width > w * 0.94 && size > 20) {
                    size -= 4;
                    g.font = `${font.replace('$', String(size))}`;
                }
                g.fillText(l, w / 2, 20 + lh * i + lh / 2);
            });
            const d = g.getImageData(0, 0, w, h).data;
            const weight = new Float32Array(w * h);
            for (let i = 0; i < weight.length; i++) weight[i] = d[i * 4 + 3] / 255;
            const scale = width / w;
            return fromPixels(weight, w, h, (k, u, v, r) => {
                const t = u;
                return [
                    (u - 0.5) * width,
                    (0.5 - v) * h * scale,
                    (r() - 0.5) * depth,
                    c1[0] + (c2[0] - c1[0]) * t,
                    c1[1] + (c2[1] - c1[1]) * t,
                    c1[2] + (c2[2] - c1[2]) * t,
                ];
            }, seed);
        };

        // A radial tree of life in 3D: lineages branch outward from a common ancestor
        const treeCloud = () => {
            const r = rng(21);
            /** @type {{ a: number[], b: number[], hue: number, w: number }[]} */
            const segs = [];
            /** @param {number[]} p @param {number[]} dir @param {number} len @param {number} depth @param {number} hue */
            const grow = (p, dir, len, depth, hue) => {
                const end = [p[0] + dir[0] * len, p[1] + dir[1] * len, p[2] + dir[2] * len];
                segs.push({ a: p, b: end, hue, w: Math.max(0.15, 1 - depth / 7) });
                if (depth >= 7) return;
                const kids = depth === 0 ? 5 : depth < 3 ? 3 : 2;
                for (let k = 0; k < kids; k++) {
                    // the first split fans evenly around the trunk; after that, random but upward
                    const az = (k / kids) * Math.PI * 2 + r() * 0.4;
                    const j = depth === 0
                        ? [Math.cos(az) * 0.85, 0.75, Math.sin(az) * 0.85]
                        : [dir[0] + (r() - 0.5) * 1.2, dir[1] + (r() - 0.5) * 1.0 + 0.2, dir[2] + (r() - 0.5) * 1.2];
                    const l = Math.hypot(j[0], j[1], j[2]);
                    grow(end, [j[0] / l, j[1] / l, j[2] / l], len * (depth === 0 ? 1.05 : 0.7 + r() * 0.12), depth + 1, depth === 0 ? k / kids : hue + (r() - 0.5) * 0.06);
                }
            };
            grow([0, -1.2, 0], [0, 1, 0], 0.45, 0, 0.1);
            const total = segs.reduce((s, x) => s + Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1], x.b[2] - x.a[2]) * x.w, 0);
            const pos = new Float32Array(N * 3);
            const col = new Float32Array(N * 3);
            let i = 0;
            // Leaf tips get a bright bloom (the convergent traits, lighting up)
            const palette = [[0.55, 0.85, 0.45], [1.0, 0.62, 0.2], [0.45, 0.7, 1.0]];
            for (const s of segs) {
                const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]);
                const n = Math.round((len * s.w / total) * N * 0.82);
                const base = palette[Math.floor(((s.hue % 1) + 1) % 1 * 3) % 3];
                for (let k = 0; k < n && i < N; k++, i++) {
                    const t = r();
                    const th = 0.012 * s.w;
                    pos.set([s.a[0] + (s.b[0] - s.a[0]) * t + (r() - 0.5) * th, s.a[1] + (s.b[1] - s.a[1]) * t + (r() - 0.5) * th, s.a[2] + (s.b[2] - s.a[2]) * t + (r() - 0.5) * th], i * 3);
                    const dim = 0.35 + 0.65 * (1 - s.w);
                    col.set([base[0] * dim + 0.12, base[1] * dim + 0.1, base[2] * dim + 0.08], i * 3);
                }
            }
            const tips = segs.filter((s) => s.w <= 0.15);
            for (; i < N; i++) {
                const s = tips[Math.floor(r() * tips.length)];
                const rad = Math.cbrt(r()) * 0.05;
                const u = r() * 2 - 1;
                const a = r() * Math.PI * 2;
                const q = Math.sqrt(1 - u * u);
                pos.set([s.b[0] + Math.cos(a) * q * rad, s.b[1] + u * rad, s.b[2] + Math.sin(a) * q * rad], i * 3);
                const base = palette[Math.floor(((s.hue % 1) + 1) % 1 * 3) % 3];
                col.set(base, i * 3);
            }
            return { pos, col };
        };

        // Embedding space: messages clustered by topic, with a query probe in the middle
        const ragCloud = () => {
            const r = rng(33);
            const K = 14;
            const centers = [];
            for (let k = 0; k < K; k++) {
                const u = r() * 2 - 1;
                const a = r() * Math.PI * 2;
                const q = Math.sqrt(1 - u * u);
                const d = 0.6 + r() * 0.75;
                const hue = k / K;
                centers.push({ c: [Math.cos(a) * q * d, u * d * 0.8, Math.sin(a) * q * d], s: 0.06 + r() * 0.12, hue });
            }
            /** @param {number} h */
            const hsl = (h) => {
                const f = (/** @type {number} */ n) => {
                    const k = (n + h * 12) % 12;
                    return 0.62 - 0.3 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
                };
                return [f(0), f(8), f(4)];
            };
            const pos = new Float32Array(N * 3);
            const col = new Float32Array(N * 3);
            const gauss = () => (r() + r() + r() + r() - 2) * 0.9;
            for (let i = 0; i < N; i++) {
                const roll = r();
                if (roll < 0.04) {
                    // retrieval lines: from the query at the centre out to the three nearest clusters
                    const c = centers[Math.floor(r() * 3)].c;
                    const t = r();
                    pos.set([c[0] * t, c[1] * t, c[2] * t], i * 3);
                    col.set([1, 0.62, 0.2], i * 3);
                } else if (roll < 0.06) {
                    const rad = Math.cbrt(r()) * 0.05;
                    pos.set([gauss() * rad, gauss() * rad, gauss() * rad], i * 3);
                    col.set([1, 0.95, 0.85], i * 3);
                } else if (roll < 0.12) {
                    pos.set([(r() - 0.5) * 3, (r() - 0.5) * 2.2, (r() - 0.5) * 3], i * 3);
                    col.set([0.25, 0.25, 0.27], i * 3);
                } else {
                    const c = centers[Math.floor(r() * K)];
                    pos.set([c.c[0] + gauss() * c.s, c.c[1] + gauss() * c.s, c.c[2] + gauss() * c.s], i * 3);
                    const h = hsl(c.hue);
                    col.set(h, i * 3);
                }
            }
            return { pos, col };
        };

        const landCloud = async () => {
            const img = /** @type {HTMLImageElement} */ (await loadImg(landscape.src));
            const ar = img.naturalWidth / img.naturalHeight;
            const w = 360;
            const h = Math.round(w / ar);
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
            g.drawImage(img, 0, 0, w, h);
            const d = g.getImageData(0, 0, w, h).data;
            const weight = new Float32Array(w * h).fill(1);
            const width = 3.2;
            return fromPixels(weight, w, h, (k, u, v) => {
                const R = d[k * 4] / 255;
                const G = d[k * 4 + 1] / 255;
                const B = d[k * 4 + 2] / 255;
                const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
                // the photo leans back like a tilted print; brightness lifts points toward you
                const hgt = (width / ar) * 0.9;
                return [(u - 0.5) * width, (0.5 - v) * hgt * 0.8, (v - 0.5) * hgt * 0.6 + lum * 0.16, R, G, B];
            }, 44);
        };

        /** @type {Record<string, () => Promise<{ pos: Float32Array, col: Float32Array }> | { pos: Float32Array, col: Float32Array }>} */
        const makers = {
            subject,
            name: () => typeCloud(['JASON', 'WRIDE'], '700 $px "Space Grotesk", sans-serif', 3.4, [1, 0.93, 0.85], [1, 0.62, 0.2], 0.22, 5),
            tree: treeCloud,
            rag: ragCloud,
            land: landCloud,
            contact: () => typeCloud(['SAY HI', email], '700 $px "Space Grotesk", sans-serif', 3.6, [0.75, 0.85, 1], [1, 0.62, 0.2], 0.08, 9),
        };
        /** @type {Map<string, { pos: Float32Array, col: Float32Array }>} */
        const cache = new Map();
        /** @param {string} id */
        const formation = async (id) => {
            const hit = cache.get(id);
            if (hit) return hit;
            const f = await makers[id]();
            cache.set(id, f);
            return f;
        };

        // ---------- Morph control ----------
        let prog01 = 1;
        let morphStart = 0;
        let morphing = false;
        let scanY = -9;
        let scanStart = 0;
        let chaos = 0;
        let target = shown;

        /** @param {{ pos: Float32Array, col: Float32Array }} next */
        const morphTo = (next) => {
            // Freeze wherever points are right now as the new start (approximately: the last target)
            gl.bindBuffer(gl.ARRAY_BUFFER, bPosA);
            gl.bufferData(gl.ARRAY_BUFFER, target.pos, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, bColA);
            gl.bufferData(gl.ARRAY_BUFFER, target.col, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, bPosB);
            gl.bufferData(gl.ARRAY_BUFFER, next.pos, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, bColB);
            gl.bufferData(gl.ARRAY_BUFFER, next.col, gl.DYNAMIC_DRAW);
            shown = target;
            target = next;
            prog01 = 0;
            morphStart = performance.now();
            morphing = true;
        };

        let token = 0;
        go = async (i) => {
            const k = ++token;
            index = (i + SCANS.length) % SCANS.length;
            const f = await formation(SCANS[index].id);
            if (k !== token) return;
            morphTo(f);
            // build the next one in the background
            const n = SCANS[(index + 1) % SCANS.length].id;
            setTimeout(() => formation(n).catch(() => {}), 1600);
        };
        scatter = () => {
            chaos = 1.4;
        };

        // ---------- Camera + pointer ----------
        let yaw = 0;
        let pitch = 0.08;
        let yawV = 0;
        let dist = 4.6;
        let dragging = false;
        let lastX = 0;
        let lastY = 0;
        let lastInput = performance.now();
        const mouse = { x: 9, y: 9, on: 0 };

        /** @param {PointerEvent} e */
        const down = (e) => {
            dragging = true;
            held = true;
            lastX = e.clientX;
            lastY = e.clientY;
            canvas.setPointerCapture(e.pointerId);
        };
        /** @param {PointerEvent} e */
        const move = (e) => {
            const r = canvas.getBoundingClientRect();
            mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
            mouse.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
            mouse.on = 1;
            if (dragging) {
                yawV = (e.clientX - lastX) * 0.006;
                yaw += yawV;
                pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - lastY) * 0.005));
                lastX = e.clientX;
                lastY = e.clientY;
            }
            lastInput = performance.now();
        };
        /** @param {PointerEvent} e */
        const up = (e) => {
            dragging = false;
            held = false;
            if (e.pointerType !== 'mouse') mouse.on = 0;
        };
        const leave = () => (mouse.on = 0);
        /** @param {WheelEvent} e */
        const wheel = (e) => {
            e.preventDefault();
            dist = Math.min(9, Math.max(2.2, dist * Math.exp(e.deltaY * 0.001)));
        };
        canvas.addEventListener('pointerdown', down);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', up);
        canvas.addEventListener('pointercancel', up);
        canvas.addEventListener('pointerleave', leave);
        canvas.addEventListener('wheel', wheel, { passive: false });

        // ---------- Matrices ----------
        /** @param {number} fov @param {number} aspect @param {number} near @param {number} far */
        const perspective = (fov, aspect, near, far) => {
            const f = 1 / Math.tan(fov / 2);
            const nf = 1 / (near - far);
            return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
        };
        /** @param {number[]} eye */
        const lookAt = (eye) => {
            const z = norm(eye);
            const x = norm([z[2], 0, -z[0]]);
            const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
            return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
        };
        /** @param {number[]} v */
        const norm = (v) => {
            const l = Math.hypot(v[0], v[1], v[2]) || 1;
            return [v[0] / l, v[1] / l, v[2] / l];
        };
        /** @param {number[]} a @param {number[]} b */
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

        // ---------- Loop ----------
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        let raf = 0;
        let prev = performance.now();
        let frames = 0;
        let fpsT = prev;
        const t0 = prev;
        gl.enable(gl.DEPTH_TEST);
        gl.clearColor(0.035, 0.035, 0.04, 1);

        const loop = () => {
            raf = requestAnimationFrame(loop);
            const now = performance.now();
            const dt = Math.min(0.05, (now - prev) / 1000);
            prev = now;
            frames++;
            if (now - fpsT > 500) {
                fps = Math.round((frames * 1000) / (now - fpsT));
                frames = 0;
                fpsT = now;
            }
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = Math.round(canvas.clientWidth * dpr);
            const h = Math.round(canvas.clientHeight * dpr);
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            gl.viewport(0, 0, w, h);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

            if (morphing) {
                prog01 = Math.min(1, (now - morphStart) / 2400);
                progress = prog01;
                if (prog01 >= 1) {
                    morphing = false;
                    scanStart = now;
                }
            }
            // after landing, one scan pass sweeps bottom to top
            const st = (now - scanStart) / 1400;
            scanY = st < 1 ? -1.4 + st * 2.9 : -9;
            chaos = Math.max(0, chaos - dt * 1.1);

            // gentle sway when idle; inertia after a drag
            if (!dragging) {
                yawV *= 0.94;
                yaw += yawV;
                if (now - lastInput > 3000 && !reduce) yaw += (Math.sin((now - t0) / 5200) * 0.45 - yaw) * 0.01;
            }
            const aspect = w / h;
            // fit wide formations on narrow screens
            const fit = aspect < 1 ? dist / Math.max(0.55, aspect) : dist;
            const eye = [Math.sin(yaw) * Math.cos(pitch) * fit, Math.sin(pitch) * fit, Math.cos(yaw) * Math.cos(pitch) * fit];
            gl.uniformMatrix4fv(U('uProj'), false, perspective(0.75, aspect, 0.1, 50));
            gl.uniformMatrix4fv(U('uView'), false, lookAt(eye));
            gl.uniform1f(U('uProgress'), prog01);
            gl.uniform1f(U('uTime'), (now - t0) / 1000);
            gl.uniform1f(U('uSize'), (small ? 7.5 : 6.2) * dpr);
            gl.uniform1f(U('uScan'), scanY);
            gl.uniform1f(U('uChaos'), chaos * chaos);
            gl.uniform2f(U('uMouse'), mouse.x, mouse.y);
            gl.uniform1f(U('uAspect'), aspect);
            gl.uniform1f(U('uPush'), dragging ? 0 : mouse.on);
            gl.drawArrays(gl.POINTS, 0, N);
        };
        raf = requestAnimationFrame(loop);
        go(0);

        return () => {
            cancelAnimationFrame(raf);
            canvas.removeEventListener('wheel', wheel);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        };
    });

    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
        if (e.target instanceof Element && e.target.closest('input, textarea')) return;
        if (e.key === 'ArrowRight') go(index + 1);
        else if (e.key === 'ArrowLeft') go(index - 1);
        else if (/^[1-6]$/.test(e.key)) go(Number(e.key) - 1);
        else if (e.key === ' ') {
            e.preventDefault();
            scatter();
        }
    };
</script>

<svelte:window onkeydown={onKey} />

<div class="cloud">
    <canvas bind:this={canvas} aria-label={`A cloud of points forming: ${scan.name}. Drag to rotate, scroll to zoom.`}></canvas>

    {#if failed}
        <div class="fail">
            <h1>{bio.name}</h1>
            <p>{bio.short}</p>
            {#each SCANS as s}
                <h2>{s.title}</h2>
                <p>{s.body}</p>
            {/each}
            <a href={`mailto:${email}`}>{email}</a>
        </div>
    {/if}

    <header class="hud top">
        <span class="brand">POINT CLOUD <b>/</b> JASONWRIDE.STUDIO</span>
        <span class="stat"><i>PTS</i> {pointCount.toLocaleString()}</span>
        <span class="stat"><i>FPS</i> {fps}</span>
        <span class="stat"><i>ASM</i> {Math.round(progress * 100)}%</span>
    </header>

    <nav class="scans" aria-label="Formations">
        {#each SCANS as s, i}
            <button class:on={i === index} onclick={() => go(i)} aria-current={i === index ? 'true' : undefined}>
                <span class="n">{String(i + 1).padStart(2, '0')}</span>
                <span class="t">{s.name}</span>
            </button>
        {/each}
        <button class="burst" onclick={() => scatter()}>Scatter <kbd>space</kbd></button>
    </nav>

    <section class="readout" aria-live="polite">
        {#key index}
            <div class="in">
                <p class="k">{scan.key}</p>
                <h1>{scan.title}</h1>
                <p class="b">{scan.body}</p>
                <p class="links">
                    {#if scan.href}<a href={scan.href}>{scan.link} ↗</a>{/if}
                    {#if scan.href2}<a href={scan.href2}>{scan.link2} ↗</a>{/if}
                </p>
            </div>
        {/key}
    </section>

    <p class="help" class:gone={held}>Drag to orbit · cursor pushes points · 1–6 or arrows · space scatters</p>
</div>

<style>
    .cloud {
        position: fixed;
        inset: 0;
        background: #09090a;
        color: #ece8e1;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        overflow: hidden;
    }
    canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        touch-action: none;
        cursor: crosshair;
    }

    .hud.top {
        position: absolute;
        top: 1rem;
        right: 1.25rem;
        display: flex;
        gap: 1.4rem;
        font-size: 0.7rem;
        letter-spacing: 0.08em;
        pointer-events: none;
    }
    .brand b {
        color: #ff9e33;
        font-weight: 400;
    }
    .stat i {
        font-style: normal;
        color: #7a756c;
        margin-right: 0.3rem;
    }
    .stat {
        font-variant-numeric: tabular-nums;
        min-width: 5.5rem;
    }

    .scans {
        position: absolute;
        left: 1.25rem;
        top: 50%;
        translate: 0 -50%;
        display: grid;
        gap: 0.15rem;
    }
    .scans button {
        all: unset;
        cursor: pointer;
        display: flex;
        gap: 0.7rem;
        align-items: baseline;
        padding: 0.35rem 0.5rem 0.35rem 0;
        font-size: 0.78rem;
        color: #7a756c;
        border-left: 2px solid transparent;
        padding-left: 0.6rem;
    }
    .scans button:hover {
        color: #ece8e1;
    }
    .scans button.on {
        color: #ece8e1;
        border-left-color: #ff9e33;
    }
    .scans button:focus-visible {
        outline: 1px solid #ff9e33;
    }
    .n {
        font-size: 0.65rem;
        color: #ff9e33;
    }
    .burst {
        margin-top: 0.8rem;
        color: #ece8e1 !important;
    }
    kbd {
        font: inherit;
        font-size: 0.62rem;
        border: 1px solid #3a3833;
        padding: 0.05rem 0.3rem;
        color: #7a756c;
    }

    .readout {
        position: absolute;
        right: 1.25rem;
        bottom: 1.25rem;
        width: min(25rem, calc(100% - 2.5rem));
        border-top: 1px solid #ff9e33;
        padding-top: 0.7rem;
    }
    .in {
        animation: type 0.6s steps(8);
    }
    @keyframes type {
        from { clip-path: inset(0 100% 0 0); }
        to { clip-path: inset(0 0 0 0); }
    }
    .k {
        font-size: 0.66rem;
        letter-spacing: 0.16em;
        text-transform: uppercase;
        color: #ff9e33;
    }
    h1 {
        font: 600 1.6rem/1.1 'Space Grotesk', sans-serif;
        margin-top: 0.3rem;
        overflow-wrap: anywhere;
    }
    .b {
        font-size: 0.78rem;
        line-height: 1.55;
        color: #b9b3a8;
        margin-top: 0.45rem;
    }
    .links {
        display: flex;
        gap: 1rem;
        margin-top: 0.55rem;
        font-size: 0.8rem;
    }
    .links a {
        color: #ece8e1;
        text-decoration-color: #ff9e33;
        text-underline-offset: 3px;
    }

    .help {
        position: absolute;
        left: 1.25rem;
        bottom: 1.25rem;
        font-size: 0.66rem;
        color: #7a756c;
        transition: opacity 0.6s;
        pointer-events: none;
    }
    .help.gone {
        opacity: 0;
    }

    .fail {
        position: absolute;
        inset: 5rem 1.25rem;
        overflow: auto;
        display: grid;
        gap: 0.6rem;
        max-width: 40rem;
    }
    .fail a {
        color: inherit;
    }

    @media (max-width: 760px) {
        .hud.top {
            top: 3.6rem;
            left: 1rem;
            right: 1rem;
            gap: 0.8rem;
            font-size: 0.62rem;
        }
        .brand {
            display: none;
        }
        .stat {
            min-width: 0;
        }
        .scans {
            top: auto;
            translate: none;
            bottom: 1rem;
            left: 1rem;
            right: 1rem;
            display: flex;
            overflow-x: auto;
            gap: 0.2rem;
            scrollbar-width: none;
        }
        .scans button {
            flex: none;
            padding: 0.45rem 0.55rem;
            border-left: 0;
            border-bottom: 2px solid #26241f;
        }
        .scans button.on {
            border-bottom-color: #ff9e33;
        }
        .scans .t {
            white-space: nowrap;
        }
        .burst {
            margin-top: 0;
        }
        kbd {
            display: none;
        }
        .readout {
            left: 1rem;
            right: 1rem;
            width: auto;
            bottom: 4.2rem;
        }
        h1 {
            font-size: 1.2rem;
        }
        .b {
            font-size: 0.72rem;
        }
        .help {
            display: none;
        }
    }
</style>
