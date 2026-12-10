<script>
    // Relief: each photo is carved into a physical terrain model sitting on a table.
    // A full-screen fragment shader ray-marches the heightfield, with shadows, water and contours.
    import { onMount } from 'svelte';

    /**
     * @typedef {{ id: string, name: string, place: string, note: string, src: string, heightSrc?: string, alt: string, relief: number, sea: number, invert: boolean }} Model
     * @type {{ models: Model[], bio: { name: string, short: string, where: string }, projects: { id: string, name: string, blurb: string, href?: string, status: string }[], email: string }}
     */
    let { models, bio, projects, email } = $props();

    let canvas = $state();
    let failed = $state(false);
    let loading = $state(true);
    let index = $state(0);
    let relief = $state(models[0].relief);
    let sea = $state(models[0].sea);
    let invert = $state(models[0].invert);
    let hour = $state(16.5);
    let mode = $state(0); // 0 photo, 1 survey, 2 plaster
    let contours = $state(false);
    let readout = $state('');
    let legendOpen = $state(false);
    let spin = $state(true);

    const model = $derived(models[index]);
    const MODES = ['Photo', 'Survey', 'Plaster'];

    /** @type {(i: number) => Promise<void>} */
    let choose = async () => {};
    let dirty = () => {};

    // Keep the renderer in step with the controls
    $effect(() => {
        relief; sea; invert; hour; mode; contours; spin;
        dirty();
    });

    const time = $derived.by(() => {
        const h = Math.floor(hour);
        const m = Math.round((hour - h) * 60);
        const hh = ((h + 11) % 12) + 1;
        return `${hh}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
    });

    const VERT = `#version 300 es
    in vec2 aPos;
    void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

    const FRAG = `#version 300 es
    precision highp float;
    uniform sampler2D uColA, uHA, uColB, uHB;
    uniform float uMix, uH, uSea, uTime, uMode, uContours, uInvA, uInvB;
    uniform vec2 uHalf, uRes;
    uniform vec3 uRo, uSun, uSunCol, uSkyTop, uSkyBot;
    uniform mat3 uCam;
    out vec4 o;

    const float BASE = 0.045;
    vec3 bmin, bmax;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
    float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }

    vec2 toUv(vec2 xz) { return (xz + uHalf) / (2.0 * uHalf); }
    float h01(vec2 uv) {
        float a = textureLod(uHA, uv, 1.0).r;
        float b = textureLod(uHB, uv, 1.0).r;
        a = mix(a, 1.0 - a, uInvA);
        b = mix(b, 1.0 - b, uInvB);
        return mix(a, b, uMix);
    }
    float ground(vec2 xz) { return BASE + h01(toUv(xz)) * uH; }
    float seaY() { return BASE + uSea * uH; }
    float surf(vec2 xz) {
        float g = ground(xz);
        return uSea > 0.002 ? max(g, seaY()) : g;
    }

    vec2 box(vec3 ro, vec3 rd, out vec3 nEnter) {
        vec3 inv = 1.0 / rd;
        vec3 t0 = (bmin - ro) * inv, t1 = (bmax - ro) * inv;
        vec3 tmin = min(t0, t1), tmax = max(t0, t1);
        float tn = max(max(tmin.x, tmin.y), tmin.z);
        float tf = min(min(tmax.x, tmax.y), tmax.z);
        nEnter = tn == tmin.x ? vec3(-sign(rd.x), 0, 0) : tn == tmin.y ? vec3(0, -sign(rd.y), 0) : vec3(0, 0, -sign(rd.z));
        return vec2(tn, tf);
    }

    // kind: 0 miss, 1 top surface, 2 side wall
    float trace(vec3 ro, vec3 rd, int steps, out int kind, out vec3 wn) {
        kind = 0;
        wn = vec3(0);
        vec3 ne;
        vec2 b = box(ro, rd, ne);
        if (b.x > b.y || b.y < 0.0) return -1.0;
        float t0 = max(b.x, 0.0);
        vec3 p = ro + rd * t0;
        if (b.x > 0.0 && abs(ne.y) < 0.5 && p.y <= surf(p.xz)) {
            kind = 2;
            wn = ne;
            return t0;
        }
        float dt = (b.y - t0) / float(steps);
        float jitter = hash(gl_FragCoord.xy) * dt;
        float tPrev = t0;
        for (int i = 1; i <= steps; i++) {
            float t = t0 + dt * float(i) - jitter;
            vec3 q = ro + rd * t;
            if (q.y < surf(q.xz)) {
                float a = tPrev, c = t;
                for (int k = 0; k < 7; k++) {
                    float m = 0.5 * (a + c);
                    vec3 r = ro + rd * m;
                    if (r.y < surf(r.xz)) c = m; else a = m;
                }
                kind = 1;
                return c;
            }
            tPrev = t;
        }
        return -1.0;
    }

    float shadow(vec3 p) {
        vec3 ne;
        vec2 b = box(p, uSun, ne);
        if (b.y < 0.0 || b.x > b.y) return 1.0;
        float t0 = max(b.x, 0.0);
        float dt = (b.y - t0) / 36.0;
        float res = 1.0;
        for (int i = 1; i <= 36; i++) {
            float t = t0 + dt * float(i);
            vec3 q = p + uSun * t;
            float d = q.y - surf(q.xz);
            if (d < 0.0) return 0.0;
            res = min(res, 14.0 * d / t);
        }
        return clamp(res, 0.0, 1.0);
    }

    vec3 sky(vec3 rd) {
        float k = smoothstep(-0.3, 0.8, rd.y);
        vec3 c = mix(uSkyBot, uSkyTop, k);
        float s = max(dot(rd, uSun), 0.0);
        return c + uSunCol * (pow(s, 600.0) * 2.0 + pow(s, 12.0) * 0.12);
    }

    vec3 albedo(vec2 uv, float h) {
        vec4 a = textureLod(uColA, uv, 0.0);
        vec4 b = textureLod(uColB, uv, 0.0);
        vec4 c = mix(a, b, uMix);
        vec3 plaster = vec3(0.9, 0.88, 0.84);
        vec3 photo = mix(plaster, c.rgb, c.a);
        // Hypsometric tint like a survey sheet: green lowlands, tan hills, pale tops
        vec3 survey = h < 0.33 ? mix(vec3(0.62, 0.74, 0.55), vec3(0.83, 0.82, 0.6), h / 0.33)
                    : h < 0.66 ? mix(vec3(0.83, 0.82, 0.6), vec3(0.78, 0.62, 0.45), (h - 0.33) / 0.33)
                    : mix(vec3(0.78, 0.62, 0.45), vec3(0.96, 0.94, 0.9), (h - 0.66) / 0.34);
        return uMode < 0.5 ? photo : uMode < 1.5 ? survey : plaster;
    }

    vec3 normalAt(vec2 xz) {
        float e = 0.0035;
        float l = ground(xz - vec2(e, 0)), r = ground(xz + vec2(e, 0));
        float d = ground(xz - vec2(0, e)), u = ground(xz + vec2(0, e));
        return normalize(vec3(l - r, 2.0 * e, d - u));
    }

    vec3 shadeTop(vec3 p, vec3 rd) {
        vec2 uv = toUv(p.xz);
        float g = ground(p.xz);
        float h = (g - BASE) / max(uH, 1e-4);
        vec3 n = normalAt(p.xz);
        float sh = shadow(p + vec3(0, 0.002, 0));
        float sunUp = smoothstep(-0.05, 0.12, uSun.y);
        bool water = uSea > 0.002 && g < seaY() - 0.0005;
        vec3 amb = mix(uSkyBot, uSkyTop, 0.5) * 0.55;
        vec3 col;
        if (water) {
            float depth = seaY() - g;
            vec2 w = p.xz * 60.0 + uTime * vec2(0.7, 0.4);
            vec3 wn = normalize(vec3((noise(w) - 0.5) * 0.18, 1.0, (noise(w + 17.0) - 0.5) * 0.18));
            vec3 bed = albedo(uv, h) * (0.4 + 0.6 * max(dot(n, uSun), 0.0) * sh);
            vec3 deep = mix(vec3(0.2, 0.5, 0.55), vec3(0.03, 0.13, 0.22), smoothstep(0.0, 0.06, depth));
            vec3 body = mix(bed * vec3(0.6, 0.85, 0.9), deep, smoothstep(0.0, 0.025, depth));
            float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, wn), 0.0), 5.0);
            vec3 refl = sky(reflect(rd, wn));
            float spec = pow(max(dot(reflect(rd, wn), uSun), 0.0), 140.0) * sh * sunUp;
            col = mix(body * (amb + uSunCol * 0.6 * sunUp), refl, fres) + uSunCol * spec * 1.5;
            // a pale shoreline where it's shallow
            col = mix(col, vec3(0.92, 0.95, 0.95), (1.0 - smoothstep(0.0, 0.0025, depth)) * 0.6);
        } else {
            vec3 a = albedo(uv, h);
            float diff = max(dot(n, uSun), 0.0) * sh * sunUp;
            col = a * (amb * (0.55 + 0.45 * n.y) + uSunCol * diff * 1.15);
        }
        // Contour lines every 1/20 of the relief; every fifth is an index contour
        if (uContours > 0.5 || uMode > 0.5 && uMode < 1.5) {
            float lv = h * 20.0;
            float fw = max(fwidth(lv), 1e-4);
            float d = abs(fract(lv - 0.5) - 0.5) / fw;
            float idx = abs(fract(lv / 5.0 - 0.5) - 0.5) * 5.0 / fw;
            float line = 1.0 - smoothstep(0.4, 1.3, d);
            float bold = 1.0 - smoothstep(0.9, 2.0, idx);
            col = mix(col, vec3(0.3, 0.17, 0.08), max(line * 0.7, bold * 0.95) * (water ? 0.25 : 1.0));
        }
        return col;
    }

    vec3 shadeWall(vec3 p, vec3 n) {
        float top = surf(p.xz);
        float below = top - p.y;
        // layered strata, darker deeper down, with the photo showing as a thin skin on top
        float band = noise(vec2(p.y * 140.0, (p.x + p.z) * 6.0));
        vec3 earth = mix(vec3(0.55, 0.43, 0.32), vec3(0.42, 0.31, 0.22), band);
        earth = mix(earth, vec3(0.25, 0.19, 0.14), smoothstep(0.0, 0.3, below));
        if (p.y < BASE) earth = vec3(0.16, 0.14, 0.12); // the plinth
        vec2 uv = clamp(toUv(p.xz), 0.0, 1.0);
        vec3 skin = albedo(uv, (top - BASE) / max(uH, 1e-4));
        earth = mix(skin, earth, smoothstep(0.0, 0.004, below));
        float diff = max(dot(n, uSun), 0.0) * smoothstep(-0.05, 0.12, uSun.y);
        vec3 amb = mix(uSkyBot, uSkyTop, 0.5) * 0.5;
        return earth * (amb + uSunCol * diff);
    }

    float sdBox(vec2 p, vec2 b) {
        vec2 d = abs(p) - b;
        return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
    }

    vec3 table(vec3 ro, vec3 rd, out bool hit) {
        hit = false;
        if (rd.y >= -1e-4) return sky(rd);
        float t = -ro.y / rd.y;
        vec3 q = ro + rd * t;
        hit = true;
        // a big sheet of drafting paper with a faint grid
        vec2 g = abs(fract(q.xz * 10.0) - 0.5) / fwidth(q.xz * 10.0);
        float grid = 1.0 - smoothstep(0.0, 1.2, min(g.x, g.y));
        vec3 paper = mix(vec3(0.9, 0.87, 0.81), vec3(0.62, 0.7, 0.72), grid * 0.35);
        int k; vec3 wn;
        float s = trace(q + vec3(0, 0.0005, 0), uSun, 40, k, wn) > 0.0 ? 0.0 : 1.0;
        float d = sdBox(q.xz, uHalf);
        float ao = 0.55 + 0.45 * smoothstep(0.0, 0.12, d);
        float sunUp = smoothstep(-0.05, 0.12, uSun.y);
        vec3 amb = mix(uSkyBot, uSkyTop, 0.5) * 0.6;
        vec3 col = paper * (amb * ao + uSunCol * max(uSun.y, 0.0) * s * sunUp * 0.9);
        float fade = smoothstep(2.0, 6.0, length(q.xz));
        return mix(col, sky(rd), fade);
    }

    void main() {
        bmin = vec3(-uHalf.x, 0.0, -uHalf.y);
        bmax = vec3(uHalf.x, BASE + uH + 0.002, uHalf.y);
        vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
        vec3 rd = normalize(uCam * vec3(uv, 1.6));
        int kind; vec3 wn;
        float t = trace(uRo, rd, 150, kind, wn);
        vec3 col;
        if (kind == 1) col = shadeTop(uRo + rd * t, rd);
        else if (kind == 2) col = shadeWall(uRo + rd * t, wn);
        else {
            bool hit;
            col = table(uRo, rd, hit);
        }
        // filmic-ish curve, vignette
        col = col / (1.0 + col * 0.35);
        col = pow(col, vec3(0.95));
        vec2 q = gl_FragCoord.xy / uRes - 0.5;
        col *= 1.0 - dot(q, q) * 0.5;
        o = vec4(col, 1.0);
    }`;

    onMount(() => {
        /** @type {WebGL2RenderingContext | null} */
        const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
        if (!gl) {
            failed = true;
            loading = false;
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
            gl.bindAttribLocation(prog, 0, 'aPos');
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
        } catch (e) {
            console.error(e);
            failed = true;
            loading = false;
            return;
        }
        gl.useProgram(prog);
        /** @param {string} n */
        const U = (n) => gl.getUniformLocation(prog, n);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        // ---------- Turn each photo into a colour texture + a smoothed height texture ----------
        /** @param {string} src */
        const loadImg = (src) =>
            new Promise((res, rej) => {
                const i = new Image();
                i.crossOrigin = 'anonymous';
                i.onload = () => res(i);
                i.onerror = rej;
                i.src = src;
            });

        /** @param {TexImageSource} src @param {boolean} single */
        const texture = (src, single) => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            if (single && src instanceof ImageData) {
                const d = new Uint8Array(src.width * src.height);
                for (let i = 0; i < d.length; i++) d[i] = src.data[i * 4];
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, src.width, src.height, 0, gl.RED, gl.UNSIGNED_BYTE, d);
            } else {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
            }
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return t;
        };

        /** @param {Float32Array} a @param {number} w @param {number} h @param {number} r */
        const boxBlur = (a, w, h, r) => {
            const tmp = new Float32Array(a.length);
            for (let y = 0; y < h; y++) {
                let s = 0;
                for (let x = -r; x <= r; x++) s += a[y * w + Math.min(w - 1, Math.max(0, x))];
                for (let x = 0; x < w; x++) {
                    tmp[y * w + x] = s / (2 * r + 1);
                    s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
                }
            }
            for (let x = 0; x < w; x++) {
                let s = 0;
                for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
                for (let y = 0; y < h; y++) {
                    a[y * w + x] = s / (2 * r + 1);
                    s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
                }
            }
        };

        /** @type {Map<number, { col: WebGLTexture | null, hgt: WebGLTexture | null, w: number, h: number, field: Float32Array, fw: number, fh: number }>} */
        const built = new Map();
        /** @param {number} i */
        const build = async (i) => {
            const hit = built.get(i);
            if (hit) return hit;
            const m = models[i];
            const img = /** @type {HTMLImageElement} */ (await loadImg(m.src));
            const himg = m.heightSrc ? /** @type {HTMLImageElement} */ (await loadImg(m.heightSrc)) : img;
            const ar = img.naturalWidth / img.naturalHeight;
            const fw = ar >= 1 ? 512 : Math.round(512 * ar);
            const fh = ar >= 1 ? Math.round(512 / ar) : 512;
            const c = document.createElement('canvas');
            c.width = fw;
            c.height = fh;
            const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
            g.drawImage(himg, 0, 0, fw, fh);
            const hd = g.getImageData(0, 0, fw, fh).data;
            let alpha = null;
            if (m.heightSrc) {
                g.clearRect(0, 0, fw, fh);
                g.drawImage(img, 0, 0, fw, fh);
                alpha = g.getImageData(0, 0, fw, fh).data;
            }
            const field = new Float32Array(fw * fh);
            for (let k = 0; k < field.length; k++) {
                const l = (0.2126 * hd[k * 4] + 0.7152 * hd[k * 4 + 1] + 0.0722 * hd[k * 4 + 2]) / 255;
                field[k] = alpha ? l * (alpha[k * 4 + 3] / 255) : l;
            }
            for (let p = 0; p < 3; p++) boxBlur(field, fw, fh, m.heightSrc ? 1 : 3);
            // Stretch between the 2nd and 98th percentile so every model uses its full relief
            const sorted = Float32Array.from(field).sort();
            const lo = alpha ? 0 : sorted[Math.floor(sorted.length * 0.02)];
            const hi = sorted[Math.floor(sorted.length * 0.98)];
            const out = new ImageData(fw, fh);
            for (let k = 0; k < field.length; k++) {
                const v = Math.min(1, Math.max(0, (field[k] - lo) / Math.max(1e-3, hi - lo)));
                // a gentle S-curve gives landforms flatter valleys and rounder peaks
                const s = v * v * (3 - 2 * v) * 0.6 + v * 0.4;
                field[k] = s;
                out.data[k * 4] = Math.round(s * 255);
            }
            const entry = { col: texture(img, false), hgt: texture(out, true), w: img.naturalWidth, h: img.naturalHeight, field, fw, fh };
            built.set(i, entry);
            return entry;
        };

        // ---------- Camera ----------
        let yaw = 0.55;
        let pitch = 0.62;
        let dist = 2.9;
        let half = [0.5, 0.5];
        const halfFrom = [0.5, 0.5];
        let A = /** @type {any} */ (null);
        let B = /** @type {any} */ (null);
        let invA = 0;
        let invB = 0;
        let mix = 0;
        let morphing = false;
        let morphStart = 0;
        let scale = Math.min(window.devicePixelRatio || 1, 1.5);
        let needs = true;
        dirty = () => (needs = true);

        const camera = () => {
            const ro = [Math.sin(yaw) * Math.cos(pitch) * dist, 0.12 + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist];
            const target = [0, 0.1, 0];
            const f = norm([target[0] - ro[0], target[1] - ro[1], target[2] - ro[2]]);
            const r = norm(cross(f, [0, 1, 0]));
            const u = cross(r, f);
            return { ro, r, u, f };
        };
        /** @param {number[]} v */
        const norm = (v) => {
            const l = Math.hypot(v[0], v[1], v[2]) || 1;
            return [v[0] / l, v[1] / l, v[2] / l];
        };
        /** @param {number[]} a @param {number[]} b */
        const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

        /** @param {number} ar */
        const halfFor = (ar) => (ar >= 1 ? [0.62, 0.62 / ar] : [0.62 * ar, 0.62]);

        const sunState = () => {
            // 6am sunrise to 8pm sunset, arcing across the south
            const t = (hour - 6) / 14;
            const el = Math.sin(t * Math.PI) * 1.05 - 0.08;
            const az = -1.9 + t * 3.8;
            const dir = norm([Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el) * 0.7]);
            const low = 1 - Math.min(1, Math.max(0, el) / 0.6);
            const sunCol = [1.0, 0.93 - low * 0.32, 0.82 - low * 0.55];
            const night = Math.min(1, Math.max(0, -el * 6));
            const top = [0.46 - low * 0.12, 0.6 - low * 0.18, 0.78 - low * 0.12].map((v) => v * (1 - night * 0.8));
            const bot = [0.93, 0.86 - low * 0.12, 0.78 - low * 0.2].map((v) => v * (1 - night * 0.75));
            return { dir, sunCol, top, bot };
        };

        let tStart = performance.now();
        const draw = () => {
            const cssW = canvas.clientWidth;
            const cssH = canvas.clientHeight;
            const w = Math.max(2, Math.round(cssW * scale));
            const h = Math.max(2, Math.round(cssH * scale));
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            gl.viewport(0, 0, w, h);
            const c = camera();
            const s = sunState();
            gl.uniform2f(U('uRes'), w, h);
            gl.uniform3fv(U('uRo'), c.ro);
            gl.uniformMatrix3fv(U('uCam'), false, [...c.r, ...c.u, ...c.f]);
            gl.uniform3fv(U('uSun'), s.dir);
            gl.uniform3fv(U('uSunCol'), s.sunCol);
            gl.uniform3fv(U('uSkyTop'), s.top);
            gl.uniform3fv(U('uSkyBot'), s.bot);
            gl.uniform1f(U('uH'), relief);
            gl.uniform1f(U('uSea'), sea);
            gl.uniform1f(U('uMix'), mix);
            gl.uniform1f(U('uInvA'), invA);
            gl.uniform1f(U('uInvB'), invB);
            gl.uniform1f(U('uMode'), mode);
            gl.uniform1f(U('uContours'), contours ? 1 : 0);
            gl.uniform1f(U('uTime'), (performance.now() - tStart) / 1000);
            gl.uniform2f(U('uHalf'), half[0], half[1]);
            const bind = (/** @type {number} */ unit, /** @type {string} */ name, /** @type {WebGLTexture | null} */ t) => {
                gl.activeTexture(gl.TEXTURE0 + unit);
                gl.bindTexture(gl.TEXTURE_2D, t);
                gl.uniform1i(U(name), unit);
            };
            bind(0, 'uColA', A.col);
            bind(1, 'uHA', A.hgt);
            bind(2, 'uColB', (B ?? A).col);
            bind(3, 'uHB', (B ?? A).hgt);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        };

        // ---------- Interaction ----------
        let dragging = false;
        let lastX = 0;
        let lastY = 0;
        let idleSince = performance.now();
        /** @type {Map<number, { x: number, y: number }>} */
        const touches = new Map();
        let pinch = 0;

        /** @param {PointerEvent} e */
        const down = (e) => {
            touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
            canvas.setPointerCapture(e.pointerId);
            dragging = true;
            lastX = e.clientX;
            lastY = e.clientY;
            if (touches.size === 2) {
                const [a, b] = [...touches.values()];
                pinch = Math.hypot(a.x - b.x, a.y - b.y);
            }
        };
        /** @param {PointerEvent} e */
        const move = (e) => {
            if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (touches.size === 2) {
                const [a, b] = [...touches.values()];
                const d = Math.hypot(a.x - b.x, a.y - b.y);
                if (pinch) dist = Math.min(4, Math.max(0.9, dist * (pinch / d)));
                pinch = d;
                needs = true;
                return;
            }
            if (dragging) {
                yaw -= (e.clientX - lastX) * 0.006;
                pitch = Math.min(1.45, Math.max(0.12, pitch + (e.clientY - lastY) * 0.005));
                lastX = e.clientX;
                lastY = e.clientY;
                idleSince = performance.now();
                needs = true;
            }
            pick(e);
        };
        /** @param {PointerEvent} e */
        const up = (e) => {
            touches.delete(e.pointerId);
            if (touches.size === 0) dragging = false;
            pinch = 0;
        };
        /** @param {WheelEvent} e */
        const wheel = (e) => {
            e.preventDefault();
            dist = Math.min(4, Math.max(0.9, dist * Math.exp(e.deltaY * 0.0012)));
            idleSince = performance.now();
            needs = true;
        };
        canvas.addEventListener('pointerdown', down);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', up);
        canvas.addEventListener('pointercancel', up);
        canvas.addEventListener('pointerleave', () => (readout = ''));
        canvas.addEventListener('wheel', wheel, { passive: false });

        // CPU twin of the shader's ray march, for the elevation readout under the cursor
        /** @param {PointerEvent} e */
        const pick = (e) => {
            if (!A || e.pointerType !== 'mouse') return;
            const r = canvas.getBoundingClientRect();
            const x = (e.clientX - r.left - r.width / 2) / r.height;
            const y = -(e.clientY - r.top - r.height / 2) / r.height;
            const c = camera();
            const rd = norm([c.r[0] * x + c.u[0] * y + c.f[0] * 1.6, c.r[1] * x + c.u[1] * y + c.f[1] * 1.6, c.r[2] * x + c.u[2] * y + c.f[2] * 1.6]);
            const M = morphing ? B : A;
            const inv = morphing ? invB : invA;
            /** @param {number} px @param {number} pz */
            const hAt = (px, pz) => {
                const u = (px + half[0]) / (2 * half[0]);
                const v = (pz + half[1]) / (2 * half[1]);
                if (u < 0 || u > 1 || v < 0 || v > 1) return -1;
                const k = Math.min(M.fh - 1, Math.floor(v * M.fh)) * M.fw + Math.min(M.fw - 1, Math.floor(u * M.fw));
                const h = M.field[k];
                return inv ? 1 - h : h;
            };
            for (let t = 0.3; t < 6; t += 0.004) {
                const px = c.ro[0] + rd[0] * t;
                const py = c.ro[1] + rd[1] * t;
                const pz = c.ro[2] + rd[2] * t;
                const h = hAt(px, pz);
                if (h < 0) continue;
                const top = 0.045 + Math.max(h, sea) * relief;
                if (py < top) {
                    // the model is 300mm on its long side
                    const mm = (Math.max(h, sea) * relief * 300) / (2 * Math.max(half[0], half[1]));
                    const col = String.fromCharCode(65 + Math.floor(((px + half[0]) / (2 * half[0])) * 8));
                    const row = 1 + Math.floor(((pz + half[1]) / (2 * half[1])) * 8);
                    readout = h < sea ? `Grid ${col}${row} · under water` : `Grid ${col}${row} · ${mm.toFixed(1)} mm above the plinth`;
                    return;
                }
            }
            readout = '';
        };

        let token = 0;
        choose = async (i) => {
            if (i === index && A) return;
            const k = ++token;
            index = i;
            const m = models[i];
            loading = true;
            const next = await build(i);
            if (k !== token) return;
            loading = false;
            relief = m.relief;
            sea = m.sea;
            invert = m.invert;
            if (!A) {
                A = next;
                invA = m.invert ? 1 : 0;
                half = halfFor(next.w / next.h);
                needs = true;
                return;
            }
            if (morphing && B) {
                // a new pick mid-morph: settle on the half-finished one first
                A = B;
                invA = invB;
            }
            B = next;
            invB = m.invert ? 1 : 0;
            halfFrom[0] = half[0];
            halfFrom[1] = half[1];
            mix = 0;
            morphing = true;
            morphStart = performance.now();
            // warm the neighbour
            build((i + 1) % models.length).catch(() => {});
        };

        /** @type {number[]} */
        const ft = [];
        let raf = 0;
        let prev = performance.now();
        const loop = () => {
            raf = requestAnimationFrame(loop);
            const now = performance.now();
            const dt = now - prev;
            prev = now;
            if (!A) return;
            if (!morphing) invA = invert ? 1 : 0;
            if (spin && !dragging && now - idleSince > 2500) {
                yaw += 0.0016 * Math.min(dt, 50) / 16;
                needs = true;
            }
            if (morphing && B) {
                const t = Math.min(1, (now - morphStart) / 1800);
                mix = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
                const target = halfFor(B.w / B.h);
                half = [halfFrom[0] + (target[0] - halfFrom[0]) * mix, halfFrom[1] + (target[1] - halfFrom[1]) * mix];
                invB = invert ? 1 : 0;
                if (t >= 1) {
                    A = B;
                    B = null;
                    invA = invB;
                    mix = 0;
                    half = target;
                    morphing = false;
                }
                needs = true;
            }
            if (sea > 0.002) needs = true; // water moves
            if (!needs) return;
            needs = false;
            draw();
            // Adaptive resolution: keep it smooth on slower GPUs
            ft.push(dt);
            if (ft.length > 20) {
                ft.shift();
                const avg = ft.reduce((a, b) => a + b, 0) / ft.length;
                if (avg > 26 && scale > 0.55) {
                    scale *= 0.85;
                    ft.length = 0;
                } else if (avg < 14 && scale < Math.min(window.devicePixelRatio || 1, 1.5)) {
                    scale = Math.min(scale * 1.08, Math.min(window.devicePixelRatio || 1, 1.5));
                    ft.length = 0;
                }
            }
        };
        raf = requestAnimationFrame(loop);
        choose(0).catch(() => {
            failed = true;
            loading = false;
        });

        const ro = new ResizeObserver(() => (needs = true));
        ro.observe(canvas);

        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            canvas.removeEventListener('wheel', wheel);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        };
    });

    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
        if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
        if (e.key === 'ArrowRight' || e.key === ']') choose((index + 1) % models.length);
        else if (e.key === 'ArrowLeft' || e.key === '[') choose((index - 1 + models.length) % models.length);
    };
</script>

<svelte:window onkeydown={onKey} />

<div class="relief">
    <canvas bind:this={canvas} aria-label={`A carved terrain model of ${model.alt}. Drag to walk around it, scroll to move closer.`}></canvas>

    {#if failed}
        <div class="fail">
            <p>This one needs WebGL 2. Here are the photos the models are carved from:</p>
            <div class="fail-grid">
                {#each models as m}<img src={m.src} alt={m.alt} loading="lazy" />{/each}
            </div>
        </div>
    {/if}

    <header class="plate">
        <p class="kicker">Relief models · carved from photographs</p>
        <h1>{bio.name}</h1>
        <p class="byline">{bio.short}</p>
    </header>

    <section class="label" aria-live="polite">
        <p class="no">Model {String(index + 1).padStart(2, '0')} of {String(models.length).padStart(2, '0')}</p>
        <h2>{model.name}</h2>
        <p class="place">{model.place}</p>
        <p class="note">{model.note}</p>
        <p class="read">{readout || (loading ? 'Carving…' : 'Hover the model for elevations')}</p>
    </section>

    <section class="desk" aria-label="Model controls">
        <ol class="drawer" aria-label="Models">
            {#each models as m, i}
                <li>
                    <button class:on={i === index} onclick={() => choose(i)} aria-current={i === index ? 'true' : undefined}>
                        <img src={m.src} alt="" loading="lazy" />
                        <span>{m.name}</span>
                    </button>
                </li>
            {/each}
        </ol>

        <div class="dials">
            <label>
                <span>Relief</span>
                <input type="range" min="0.04" max="0.5" step="0.005" bind:value={relief} />
            </label>
            <label>
                <span>Sea level</span>
                <input type="range" min="0" max="0.85" step="0.005" bind:value={sea} />
            </label>
            <label>
                <span>Sun <em>{time}</em></span>
                <input type="range" min="5.5" max="20.5" step="0.05" bind:value={hour} />
            </label>
            <div class="row">
                {#each MODES as m, i}
                    <button class="chip" aria-pressed={mode === i} onclick={() => (mode = i)}>{m}</button>
                {/each}
            </div>
            <div class="row">
                <button class="chip" aria-pressed={contours} onclick={() => (contours = !contours)}>Contours</button>
                <button class="chip" aria-pressed={invert} onclick={() => (invert = !invert)}>Invert</button>
                <button class="chip" aria-pressed={spin} onclick={() => (spin = !spin)}>Turntable</button>
            </div>
        </div>
    </section>

    <button class="legend-toggle" aria-expanded={legendOpen} onclick={() => (legendOpen = !legendOpen)}>{legendOpen ? 'Close key' : 'Key'}</button>
    {#if legendOpen}
        <aside class="legend">
            <h3>Key to the collection</h3>
            <p>{bio.short} Most of these were shot around {bio.where}. Brightness became height, so skies turn into mesas and sea foam into ridges. The first model uses a depth map of my face instead.</p>
            <h4>Other work</h4>
            <ul>
                {#each projects as p}
                    <li>
                        {#if p.href}<a href={p.href}>{p.name}</a>{:else}<strong>{p.name}</strong>{/if}
                        <span>{p.status}</span>
                        <p>{p.blurb}</p>
                    </li>
                {/each}
            </ul>
            <h4>Correspondence</h4>
            <a class="mail" href={`mailto:${email}`}>{email}</a>
        </aside>
    {/if}
</div>

<style>
    .relief {
        position: fixed;
        inset: 0;
        background: #e9e2d4;
        color: #1f1b16;
        font-family: 'IBM Plex Mono', ui-monospace, monospace;
        overflow: hidden;
    }
    canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        touch-action: none;
        cursor: grab;
    }
    canvas:active {
        cursor: grabbing;
    }

    .plate {
        position: absolute;
        top: 4rem;
        left: 1.5rem;
        max-width: 22rem;
        pointer-events: none;
    }
    .kicker {
        font-size: 0.68rem;
        letter-spacing: 0.16em;
        text-transform: uppercase;
    }
    h1 {
        font: 400 clamp(2.4rem, 5vw, 3.8rem) / 0.95 'Newsreader', serif;
        letter-spacing: -0.02em;
        margin-top: 0.3rem;
    }
    .byline {
        font: italic 400 1rem/1.35 'Newsreader', serif;
        margin-top: 0.4rem;
        max-width: 18rem;
    }

    /* A museum label, screwed to the table */
    .label {
        position: absolute;
        right: 1.5rem;
        top: 1.25rem;
        width: 17rem;
        background: #f6f1e6;
        border: 1px solid #1f1b16;
        padding: 0.8rem 0.9rem 0.7rem;
        box-shadow: 3px 3px 0 #1f1b16;
    }
    .no {
        font-size: 0.66rem;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: #8a3b1e;
    }
    h2 {
        font: 500 1.5rem/1.05 'Newsreader', serif;
        margin-top: 0.2rem;
    }
    .place {
        font-size: 0.72rem;
        margin-top: 0.15rem;
    }
    .note {
        font: 400 0.9rem/1.35 'Newsreader', serif;
        margin-top: 0.5rem;
        border-top: 1px solid #c9bfae;
        padding-top: 0.5rem;
    }
    .read {
        font-size: 0.68rem;
        margin-top: 0.55rem;
        padding: 0.3rem 0.4rem;
        background: #1f1b16;
        color: #e9e2d4;
        min-height: 1.6rem;
    }

    .desk {
        position: absolute;
        left: 1.5rem;
        right: 1.5rem;
        bottom: 1.25rem;
        display: flex;
        gap: 1rem;
        align-items: flex-end;
        pointer-events: none;
    }
    .desk > * {
        pointer-events: auto;
    }
    .drawer {
        list-style: none;
        display: flex;
        gap: 0.4rem;
        overflow-x: auto;
        padding: 0.4rem;
        background: #1f1b16;
        flex: 1;
        min-width: 0;
        scrollbar-width: thin;
    }
    .drawer button {
        all: unset;
        cursor: pointer;
        display: block;
        width: 6.2rem;
        color: #e9e2d4;
        font-size: 0.62rem;
        line-height: 1.2;
    }
    .drawer img {
        width: 100%;
        height: 3.6rem;
        object-fit: cover;
        filter: grayscale(1) contrast(1.1);
        opacity: 0.65;
        transition: filter 0.3s, opacity 0.3s;
    }
    .drawer span {
        display: block;
        padding: 0.3rem 0.1rem 0.1rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .drawer button:hover img,
    .drawer button.on img {
        filter: none;
        opacity: 1;
    }
    .drawer button.on span {
        color: #f0a868;
    }
    .drawer button:focus-visible {
        outline: 2px solid #f0a868;
    }

    .dials {
        width: 17rem;
        flex: none;
        background: #f6f1e6;
        border: 1px solid #1f1b16;
        box-shadow: 3px 3px 0 #1f1b16;
        padding: 0.6rem 0.75rem 0.7rem;
        display: grid;
        gap: 0.45rem;
    }
    .dials label {
        display: grid;
        gap: 0.15rem;
        font-size: 0.66rem;
        letter-spacing: 0.1em;
        text-transform: uppercase;
    }
    .dials label span {
        display: flex;
        justify-content: space-between;
    }
    .dials em {
        font-style: normal;
        text-transform: none;
        letter-spacing: 0;
        color: #8a3b1e;
    }
    input[type='range'] {
        width: 100%;
        accent-color: #8a3b1e;
    }
    .row {
        display: flex;
        gap: 0.3rem;
        flex-wrap: wrap;
    }
    .chip {
        font: 500 0.66rem/1 'IBM Plex Mono', monospace;
        padding: 0.4rem 0.5rem;
        background: transparent;
        border: 1px solid #1f1b16;
        color: inherit;
        cursor: pointer;
        flex: 1;
    }
    .chip[aria-pressed='true'] {
        background: #1f1b16;
        color: #f6f1e6;
    }
    .chip:focus-visible {
        outline: 2px solid #8a3b1e;
        outline-offset: 1px;
    }

    .legend-toggle {
        position: absolute;
        left: 1.5rem;
        top: 13.5rem;
        font: 500 0.7rem/1 'IBM Plex Mono', monospace;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        padding: 0.55rem 0.8rem;
        background: #1f1b16;
        color: #f6f1e6;
        border: 0;
        cursor: pointer;
    }
    .legend {
        position: absolute;
        left: 1.5rem;
        top: 16.2rem;
        width: min(22rem, calc(100% - 3rem));
        max-height: calc(100% - 28rem);
        min-height: 10rem;
        overflow: auto;
        background: #f6f1e6;
        border: 1px solid #1f1b16;
        box-shadow: 3px 3px 0 #1f1b16;
        padding: 0.9rem 1rem;
        font: 400 0.92rem/1.4 'Newsreader', serif;
    }
    .legend h3 {
        font: 500 1.2rem 'Newsreader', serif;
    }
    .legend h4 {
        font: 500 0.66rem 'IBM Plex Mono', monospace;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        margin-top: 0.8rem;
        color: #8a3b1e;
    }
    .legend ul {
        list-style: none;
        display: grid;
        gap: 0.5rem;
        margin-top: 0.35rem;
    }
    .legend li span {
        font: 0.62rem 'IBM Plex Mono', monospace;
        margin-left: 0.4rem;
        opacity: 0.7;
    }
    .legend li p {
        font-size: 0.85rem;
    }
    .legend a {
        color: inherit;
        text-decoration-color: #8a3b1e;
        text-underline-offset: 2px;
    }
    .mail {
        font-family: 'IBM Plex Mono', monospace;
        font-size: 0.85rem;
    }

    .fail {
        position: absolute;
        inset: 6rem 1.5rem 1.5rem;
        overflow: auto;
    }
    .fail-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
        gap: 0.5rem;
        margin-top: 1rem;
    }

    @media (max-width: 760px) {
        .plate {
            top: 3.6rem;
            left: 1rem;
        }
        h1 {
            font-size: 2rem;
        }
        .byline {
            display: none;
        }
        .label {
            top: auto;
            bottom: 14.6rem;
            right: 1rem;
            left: 1rem;
            width: auto;
            padding: 0.55rem 0.7rem;
        }
        .note,
        .read {
            display: none;
        }
        h2 {
            font-size: 1.15rem;
        }
        .desk {
            left: 1rem;
            right: 1rem;
            bottom: 1rem;
            flex-direction: column-reverse;
            align-items: stretch;
            gap: 0.5rem;
        }
        .dials {
            width: auto;
            grid-template-columns: 1fr 1fr 1fr;
            gap: 0.35rem 0.6rem;
            padding: 0.5rem 0.6rem;
        }
        .dials .row {
            grid-column: span 3;
        }
        .drawer button {
            width: 4.4rem;
        }
        .drawer img {
            height: 2.6rem;
        }
        .legend-toggle {
            top: 6.4rem;
            left: 1rem;
        }
        .legend {
            top: 9rem;
            left: 1rem;
            max-height: calc(100% - 25rem);
        }
    }
</style>
