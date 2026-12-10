<script>
    // Ink: every page of the site is dye in a real-time fluid (stable fluids on the GPU).
    // Stir it with the pointer; leave it alone and it heals back into a readable picture.
    import { onMount } from 'svelte';

    /** @type {{ slides: { id: string, kind: 'photo' | 'title' | 'project' | 'contact', label: string, src?: string, alt?: string, caption?: string, title?: string, body?: string, meta?: string, href?: string, link?: string }[] }} */
    let { slides } = $props();

    let canvas = $state();
    let index = $state(0);
    let failed = $state(false);
    let heal = $state(true);
    let auto = $state(false);
    let ready = $state(false);
    let stirred = $state(false);

    /** @type {(i: number) => void} */
    let goTo = () => {};
    /** @type {() => void} */
    let splash = () => {};

    const slide = $derived(slides[index]);

    const VERT = `#version 300 es
    precision highp float;
    in vec2 aPos;
    out vec2 vUv;
    void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
    }`;

    const head = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    in vec2 vUv;
    out vec4 o;
    `;

    const SPLAT = head + `
    uniform sampler2D uTarget;
    uniform float uAspect;
    uniform vec3 uColor;
    uniform vec2 uPoint;
    uniform float uRadius;
    void main() {
        vec2 p = vUv - uPoint;
        p.x *= uAspect;
        vec3 s = exp(-dot(p, p) / uRadius) * uColor;
        o = vec4(texture(uTarget, vUv).xyz + s, 1.0);
    }`;

    const ADVECT = head + `
    uniform sampler2D uVelocity;
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    uniform float uDt;
    uniform float uDissipation;
    void main() {
        vec2 coord = vUv - uDt * texture(uVelocity, vUv).xy * uTexel;
        o = uDissipation * texture(uSource, coord);
        o.a = 1.0;
    }`;

    const DIVERGENCE = head + `
    uniform sampler2D uVelocity;
    uniform vec2 uTexel;
    void main() {
        float L = texture(uVelocity, vUv - vec2(uTexel.x, 0)).x;
        float R = texture(uVelocity, vUv + vec2(uTexel.x, 0)).x;
        float B = texture(uVelocity, vUv - vec2(0, uTexel.y)).y;
        float T = texture(uVelocity, vUv + vec2(0, uTexel.y)).y;
        vec2 C = texture(uVelocity, vUv).xy;
        if (vUv.x - uTexel.x < 0.0) L = -C.x;
        if (vUv.x + uTexel.x > 1.0) R = -C.x;
        if (vUv.y - uTexel.y < 0.0) B = -C.y;
        if (vUv.y + uTexel.y > 1.0) T = -C.y;
        o = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
    }`;

    const CURL = head + `
    uniform sampler2D uVelocity;
    uniform vec2 uTexel;
    void main() {
        float L = texture(uVelocity, vUv - vec2(uTexel.x, 0)).y;
        float R = texture(uVelocity, vUv + vec2(uTexel.x, 0)).y;
        float B = texture(uVelocity, vUv - vec2(0, uTexel.y)).x;
        float T = texture(uVelocity, vUv + vec2(0, uTexel.y)).x;
        o = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
    }`;

    const VORTICITY = head + `
    uniform sampler2D uVelocity;
    uniform sampler2D uCurl;
    uniform vec2 uTexel;
    uniform float uCurlStrength;
    uniform float uDt;
    void main() {
        float L = texture(uCurl, vUv - vec2(uTexel.x, 0)).x;
        float R = texture(uCurl, vUv + vec2(uTexel.x, 0)).x;
        float B = texture(uCurl, vUv - vec2(0, uTexel.y)).x;
        float T = texture(uCurl, vUv + vec2(0, uTexel.y)).x;
        float C = texture(uCurl, vUv).x;
        vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
        force /= length(force) + 0.0001;
        force *= uCurlStrength * C;
        force.y *= -1.0;
        vec2 v = texture(uVelocity, vUv).xy + force * uDt;
        o = vec4(clamp(v, -1000.0, 1000.0), 0.0, 1.0);
    }`;

    const PRESSURE = head + `
    uniform sampler2D uPressure;
    uniform sampler2D uDivergence;
    uniform vec2 uTexel;
    void main() {
        float L = texture(uPressure, vUv - vec2(uTexel.x, 0)).x;
        float R = texture(uPressure, vUv + vec2(uTexel.x, 0)).x;
        float B = texture(uPressure, vUv - vec2(0, uTexel.y)).x;
        float T = texture(uPressure, vUv + vec2(0, uTexel.y)).x;
        float d = texture(uDivergence, vUv).x;
        o = vec4((L + R + B + T - d) * 0.25, 0.0, 0.0, 1.0);
    }`;

    const GRADIENT = head + `
    uniform sampler2D uPressure;
    uniform sampler2D uVelocity;
    uniform vec2 uTexel;
    void main() {
        float L = texture(uPressure, vUv - vec2(uTexel.x, 0)).x;
        float R = texture(uPressure, vUv + vec2(uTexel.x, 0)).x;
        float B = texture(uPressure, vUv - vec2(0, uTexel.y)).x;
        float T = texture(uPressure, vUv + vec2(0, uTexel.y)).x;
        vec2 v = texture(uVelocity, vUv).xy - vec2(R - L, T - B);
        o = vec4(v, 0.0, 1.0);
    }`;

    const SCALE = head + `
    uniform sampler2D uSource;
    uniform float uValue;
    void main() { o = vec4(texture(uSource, vUv).xyz * uValue, 1.0); }`;

    // Pull the dye back toward the picture it came from, so a still pool becomes readable again.
    const HEAL = head + `
    uniform sampler2D uDye;
    uniform sampler2D uImage;
    uniform vec2 uCover;
    uniform float uRate;
    void main() {
        vec2 uv = (vUv - 0.5) * uCover + 0.5;
        vec3 img = texture(uImage, vec2(uv.x, 1.0 - uv.y)).rgb;
        vec3 d = texture(uDye, vUv).rgb;
        o = vec4(mix(d, img, uRate), 1.0);
    }`;

    const DISPLAY = head + `
    uniform sampler2D uDye;
    uniform sampler2D uVelocity;
    uniform vec2 uTexel;
    uniform float uTime;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
        vec3 c = texture(uDye, vUv).rgb;
        // A little relief from the dye's own gradient, like a wet surface catching light
        vec3 l = texture(uDye, vUv - vec2(uTexel.x, 0)).rgb;
        vec3 r = texture(uDye, vUv + vec2(uTexel.x, 0)).rgb;
        vec3 b = texture(uDye, vUv - vec2(0, uTexel.y)).rgb;
        vec3 t = texture(uDye, vUv + vec2(0, uTexel.y)).rgb;
        float dx = dot(r - l, vec3(0.333));
        float dy = dot(t - b, vec3(0.333));
        vec3 n = normalize(vec3(dx, dy, 0.06));
        float spec = pow(max(dot(n, normalize(vec3(-0.4, 0.6, 0.7))), 0.0), 24.0);
        float speed = length(texture(uVelocity, vUv).xy);
        c += spec * 0.18 * smoothstep(4.0, 60.0, speed);
        // Paper grain and a soft edge burn
        c += (hash(vUv * 1024.0 + uTime) - 0.5) * 0.035;
        vec2 q = vUv - 0.5;
        c *= 1.0 - dot(q, q) * 0.55;
        o = vec4(c, 1.0);
    }`;

    onMount(() => {
        /** @type {WebGL2RenderingContext | null} */
        const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: false });
        if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
            failed = true;
            return;
        }
        gl.getExtension('OES_texture_float_linear');

        /** @param {number} type @param {string} src */
        const shader = (type, src) => {
            const s = /** @type {WebGLShader} */ (gl.createShader(type));
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
            return s;
        };
        const vs = shader(gl.VERTEX_SHADER, VERT);
        /** @param {string} frag */
        const program = (frag) => {
            const p = /** @type {WebGLProgram} */ (gl.createProgram());
            gl.attachShader(p, vs);
            gl.attachShader(p, shader(gl.FRAGMENT_SHADER, frag));
            gl.bindAttribLocation(p, 0, 'aPos');
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
            /** @type {Record<string, WebGLUniformLocation | null>} */
            const u = {};
            const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
            for (let i = 0; i < n; i++) {
                const name = /** @type {WebGLActiveInfo} */ (gl.getActiveUniform(p, i)).name;
                u[name] = gl.getUniformLocation(p, name);
            }
            return { p, u };
        };

        let P;
        try {
            P = {
                splat: program(SPLAT),
                advect: program(ADVECT),
                divergence: program(DIVERGENCE),
                curl: program(CURL),
                vorticity: program(VORTICITY),
                pressure: program(PRESSURE),
                gradient: program(GRADIENT),
                scale: program(SCALE),
                heal: program(HEAL),
                display: program(DISPLAY),
            };
        } catch (e) {
            console.error(e);
            failed = true;
            return;
        }

        const quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        /** @param {number} w @param {number} h @param {number} internal @param {number} format */
        const target = (w, h, internal, format) => {
            const tex = /** @type {WebGLTexture} */ (gl.createTexture());
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
            const fbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            gl.viewport(0, 0, w, h);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            return { tex, fbo, w, h };
        };
        /** @param {number} w @param {number} h @param {number} internal @param {number} format */
        const double = (w, h, internal, format) => {
            let a = target(w, h, internal, format);
            let b = target(w, h, internal, format);
            return {
                get read() { return a; },
                get write() { return b; },
                swap() { [a, b] = [b, a]; },
                w, h,
            };
        };

        // Sizes are fixed from the first layout; the sim is resolution independent in uv space.
        const SIM = 160;
        const DYE = 1024;
        let aspect = 1;
        /** @type {any} */ let velocity, dye, pressure, divergenceT, curlT;

        const size = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const r = canvas.getBoundingClientRect();
            canvas.width = Math.max(2, Math.round(r.width * dpr));
            canvas.height = Math.max(2, Math.round(r.height * dpr));
            aspect = canvas.width / canvas.height;
        };
        size();
        const res = (/** @type {number} */ n) => (aspect >= 1 ? [Math.round(n * aspect), n] : [n, Math.round(n / aspect)]);
        const [sw, sh] = res(SIM);
        const [dw, dh] = res(DYE);
        velocity = double(sw, sh, gl.RG16F, gl.RG);
        dye = double(dw, dh, gl.RGBA16F, gl.RGBA);
        pressure = double(sw, sh, gl.R16F, gl.RED);
        divergenceT = target(sw, sh, gl.R16F, gl.RED);
        curlT = target(sw, sh, gl.R16F, gl.RED);

        /** @param {{ fbo: WebGLFramebuffer | null, w: number, h: number } | null} t */
        const blit = (t) => {
            if (t) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
                gl.viewport(0, 0, t.w, t.h);
            } else {
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.viewport(0, 0, canvas.width, canvas.height);
            }
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        };
        let unit = 0;
        /** @param {any} prog @param {string} name @param {WebGLTexture} tex */
        const bindTex = (prog, name, tex) => {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.uniform1i(prog.u[name], unit);
            unit++;
        };
        /** @param {any} prog */
        const use = (prog) => {
            gl.useProgram(prog.p);
            unit = 0;
            return prog;
        };

        // ---------- Slide images: photos load as-is, words are typeset onto a canvas ----------
        /** @type {{ tex: WebGLTexture, w: number, h: number } | null} */
        let current = null;
        /** @type {Map<number, { tex: WebGLTexture, w: number, h: number }>} */
        const cache = new Map();

        /** @param {TexImageSource} src @param {number} w @param {number} h */
        const upload = (src, w, h) => {
            const tex = /** @type {WebGLTexture} */ (gl.createTexture());
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
            return { tex, w, h };
        };

        const PAPER = ['#efe6d4', '#14120f', '#c8361d', '#1d3a6b'];
        /** @param {typeof slides[number]} s */
        const typeset = (s) => {
            const W = Math.round(1400 * Math.max(1, aspect)) , H = Math.round(W / aspect);
            const c = document.createElement('canvas');
            c.width = W;
            c.height = H;
            const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
            const u = Math.min(W, H * 1.4) / 100;
            const accent = s.kind === 'project' ? PAPER[2] : s.kind === 'contact' ? PAPER[3] : PAPER[1];
            g.fillStyle = PAPER[0];
            g.fillRect(0, 0, W, H);
            // marbled stripes so stirring has something to tear apart
            for (let i = 0; i < 14; i++) {
                g.fillStyle = i % 2 ? 'rgba(20,18,15,0.05)' : 'rgba(200,54,29,0.05)';
                g.fillRect(0, (i / 14) * H, W, H / 28);
            }
            const left = W * 0.08;
            /** @param {string} text @param {number} max */
            const wrap = (text, max) => {
                const words = text.split(' ');
                /** @type {string[]} */
                const lines = [];
                let line = '';
                for (const w of words) {
                    const t = line ? line + ' ' + w : w;
                    if (g.measureText(t).width > max && line) {
                        lines.push(line);
                        line = w;
                    } else line = t;
                }
                if (line) lines.push(line);
                return lines;
            };
            g.textBaseline = 'alphabetic';
            g.fillStyle = accent;
            g.font = `600 ${u * 2.2}px "Space Grotesk", sans-serif`;
            g.fillText((s.meta ?? '').toUpperCase(), left, H * 0.22);
            g.fillStyle = PAPER[1];
            let size = u * (s.kind === 'title' ? 15 : 10);
            g.font = `400 ${size}px "DM Serif Display", serif`;
            let lines = wrap(s.title ?? '', W * 0.84);
            while (lines.length > 2 && size > u * 5) {
                size *= 0.9;
                g.font = `400 ${size}px "DM Serif Display", serif`;
                lines = wrap(s.title ?? '', W * 0.84);
            }
            let y = H * 0.22 + size * 1.05;
            for (const l of lines) {
                g.fillText(l, left - size * 0.04, y);
                y += size * 0.98;
            }
            g.fillStyle = accent;
            g.fillRect(left, y - size * 0.55, W * 0.12, u * 0.9);
            g.fillStyle = 'rgba(20,18,15,0.85)';
            g.font = `400 ${u * 3}px "Space Grotesk", sans-serif`;
            y += u * 3.5;
            for (const l of wrap(s.body ?? '', Math.min(W * 0.7, u * 95))) {
                g.fillText(l, left, y);
                y += u * 4.2;
            }
            return upload(c, W, H);
        };

        /** @param {number} i */
        const loadSlide = async (i) => {
            const hit = cache.get(i);
            if (hit) return hit;
            const s = slides[i];
            let t;
            if (s.src) {
                const img = new Image();
                img.decoding = 'async';
                img.src = s.src;
                await img.decode();
                t = upload(img, img.naturalWidth, img.naturalHeight);
            } else {
                await document.fonts.ready;
                t = typeset(s);
            }
            cache.set(i, t);
            return t;
        };

        // ---------- Pointer stirring ----------
        /** @type {Map<number, { x: number, y: number, dx: number, dy: number, moved: boolean }>} */
        const pointers = new Map();
        /** @param {PointerEvent} e */
        const pos = (e) => {
            const r = canvas.getBoundingClientRect();
            return { x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height };
        };
        /** @param {PointerEvent} e */
        const down = (e) => {
            const p = pos(e);
            pointers.set(e.pointerId, { ...p, dx: 0, dy: 0, moved: false });
            canvas.setPointerCapture?.(e.pointerId);
        };
        /** @param {PointerEvent} e */
        const move = (e) => {
            const p = pos(e);
            let ptr = pointers.get(e.pointerId);
            // Mouse stirs on hover; touch only while pressed
            if (!ptr) {
                if (e.pointerType !== 'mouse') return;
                ptr = { ...p, dx: 0, dy: 0, moved: false };
                pointers.set(e.pointerId, ptr);
                return;
            }
            ptr.dx += (p.x - ptr.x) * aspect;
            ptr.dy += p.y - ptr.y;
            ptr.x = p.x;
            ptr.y = p.y;
            ptr.moved = true;
        };
        /** @param {PointerEvent} e */
        const up = (e) => {
            if (e.pointerType !== 'mouse') pointers.delete(e.pointerId);
        };
        /** @param {PointerEvent} e */
        const leave = (e) => pointers.delete(e.pointerId);
        canvas.addEventListener('pointerdown', down);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', up);
        canvas.addEventListener('pointercancel', leave);
        canvas.addEventListener('pointerleave', leave);

        /** @param {number} x @param {number} y @param {number} dx @param {number} dy @param {number[] | null} color @param {number} radius */
        const splatAt = (x, y, dx, dy, color, radius) => {
            const s = use(P.splat);
            gl.uniform1f(s.u.uAspect, aspect);
            gl.uniform2f(s.u.uPoint, x, y);
            gl.uniform1f(s.u.uRadius, radius / 100);
            bindTex(s, 'uTarget', velocity.read.tex);
            gl.uniform3f(s.u.uColor, dx, dy, 0);
            blit(velocity.write);
            velocity.swap();
            if (color) {
                use(P.splat);
                bindTex(s, 'uTarget', dye.read.tex);
                gl.uniform3f(s.u.uColor, color[0], color[1], color[2]);
                blit(dye.write);
                dye.swap();
            }
        };

        // Bursts of velocity in a ring: the new page gets swirled in instead of cut to.
        splash = () => {
            const n = 7;
            const t = performance.now() / 1000;
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 2 + t;
                const x = 0.5 + Math.cos(a) * 0.22 / aspect;
                const y = 0.5 + Math.sin(a) * 0.22;
                const sp = 480 + Math.random() * 260;
                splatAt(x, y, -Math.sin(a) * sp, Math.cos(a) * sp, null, 0.6);
            }
            healBoost = 1;
            activity = 1;
            stirred = true;
        };

        let healBoost = 0;
        let token = 0;
        goTo = async (i) => {
            const k = ++token;
            index = (i + slides.length) % slides.length;
            const t = await loadSlide(index);
            if (k !== token) return;
            current = t;
            splash();
            // Warm the next one so arrows feel instant
            loadSlide((index + 1) % slides.length).catch(() => {});
        };

        // First paint: pour the first slide straight into the dye
        loadSlide(0).then((t) => {
            current = t;
            const h = use(P.heal);
            bindTex(h, 'uDye', dye.read.tex);
            bindTex(h, 'uImage', t.tex);
            setCover(h, t);
            gl.uniform1f(h.u.uRate, 1);
            blit(dye.write);
            dye.swap();
            ready = true;
            // an opening stir so it's obvious this is liquid
            for (let i = 0; i < 3; i++) splatAt(0.3 + i * 0.2, 0.25, 0, 700, null, 0.5);
            loadSlide(1).catch(() => {});
        }).catch(() => (failed = true));

        /** @param {any} prog @param {{ w: number, h: number }} t */
        const setCover = (prog, t) => {
            const ia = t.w / t.h;
            // uv scale so the image covers the canvas without stretching
            if (ia > aspect) gl.uniform2f(prog.u.uCover, aspect / ia, 1);
            else gl.uniform2f(prog.u.uCover, 1, ia / aspect);
        };

        // Curl only feeds swirls while someone is stirring; otherwise the pool calms down and heals.
        const tune = { curl: 24, decay: 1.6 };
        let activity = 0;
        let last = performance.now();
        let raf = 0;
        let time = 0;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        const frame = () => {
            raf = requestAnimationFrame(frame);
            const now = performance.now();
            const dt = Math.min((now - last) / 1000, 1 / 30);
            last = now;
            time += dt;

            // Pointer forces
            for (const p of pointers.values()) {
                if (!p.moved) continue;
                p.moved = false;
                const len = Math.hypot(p.dx, p.dy);
                if (len > 0) {
                    splatAt(p.x, p.y, p.dx * 6000, p.dy * 6000, null, 0.25);
                    stirred = true;
                    activity = 1;
                }
                p.dx = 0;
                p.dy = 0;
            }
            activity = Math.max(auto ? 0.6 : 0, activity - dt * 0.6);
            if (auto && !reduce) {
                const a = time * 0.9;
                const x = 0.5 + Math.cos(a) * 0.3;
                const y = 0.5 + Math.sin(a * 1.3) * 0.28;
                splatAt(x, y, -Math.sin(a) * 260, Math.cos(a * 1.3) * 260, null, 0.35);
            }

            const vt = [1 / velocity.w, 1 / velocity.h];

            let s = use(P.curl);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            bindTex(s, 'uVelocity', velocity.read.tex);
            blit(curlT);

            s = use(P.vorticity);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            bindTex(s, 'uVelocity', velocity.read.tex);
            bindTex(s, 'uCurl', curlT.tex);
            gl.uniform1f(s.u.uCurlStrength, tune.curl * activity);
            gl.uniform1f(s.u.uDt, dt);
            blit(velocity.write);
            velocity.swap();

            s = use(P.divergence);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            bindTex(s, 'uVelocity', velocity.read.tex);
            blit(divergenceT);

            s = use(P.scale);
            bindTex(s, 'uSource', pressure.read.tex);
            gl.uniform1f(s.u.uValue, 0.8);
            blit(pressure.write);
            pressure.swap();

            s = use(P.pressure);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            bindTex(s, 'uDivergence', divergenceT.tex);
            const pu = unit;
            for (let i = 0; i < 24; i++) {
                gl.activeTexture(gl.TEXTURE0 + pu);
                gl.bindTexture(gl.TEXTURE_2D, pressure.read.tex);
                gl.uniform1i(s.u.uPressure, pu);
                blit(pressure.write);
                pressure.swap();
            }

            s = use(P.gradient);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            bindTex(s, 'uPressure', pressure.read.tex);
            bindTex(s, 'uVelocity', velocity.read.tex);
            blit(velocity.write);
            velocity.swap();

            s = use(P.advect);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            gl.uniform1f(s.u.uDt, dt);
            bindTex(s, 'uVelocity', velocity.read.tex);
            bindTex(s, 'uSource', velocity.read.tex);
            gl.uniform1f(s.u.uDissipation, Math.exp(-tune.decay * dt));
            blit(velocity.write);
            velocity.swap();

            s = use(P.advect);
            gl.uniform2f(s.u.uTexel, vt[0], vt[1]);
            gl.uniform1f(s.u.uDt, dt);
            bindTex(s, 'uVelocity', velocity.read.tex);
            bindTex(s, 'uSource', dye.read.tex);
            gl.uniform1f(s.u.uDissipation, 1);
            blit(dye.write);
            dye.swap();

            // Heal toward the current page. After a page change it heals fast so the new one surfaces.
            if (current && (heal || healBoost > 0)) {
                healBoost = Math.max(0, healBoost - dt * 0.5);
                // per-second pull, made frame-rate independent
                const k = (heal ? 0.9 : 0) + healBoost * healBoost * 5;
                const rate = 1 - Math.exp(-k * dt);
                s = use(P.heal);
                bindTex(s, 'uDye', dye.read.tex);
                bindTex(s, 'uImage', current.tex);
                setCover(s, current);
                gl.uniform1f(s.u.uRate, rate);
                blit(dye.write);
                dye.swap();
            }

            s = use(P.display);
            gl.uniform2f(s.u.uTexel, 1 / dye.w, 1 / dye.h);
            gl.uniform1f(s.u.uTime, time % 100);
            bindTex(s, 'uDye', dye.read.tex);
            bindTex(s, 'uVelocity', velocity.read.tex);
            blit(null);
        };
        raf = requestAnimationFrame(frame);

        const ro = new ResizeObserver(() => size());
        ro.observe(canvas);

        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            canvas.removeEventListener('pointerdown', down);
            canvas.removeEventListener('pointermove', move);
            canvas.removeEventListener('pointerup', up);
            canvas.removeEventListener('pointercancel', leave);
            canvas.removeEventListener('pointerleave', leave);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        };
    });

    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
        if (e.target instanceof Element && e.target.closest('input, textarea')) return;
        if (e.key === 'ArrowRight') goTo(index + 1);
        else if (e.key === 'ArrowLeft') goTo(index - 1);
        else if (e.key === ' ') {
            e.preventDefault();
            splash();
        }
    };
</script>

<svelte:window onkeydown={onKey} />

<div class="ink">
    {#if failed}
        <div class="fallback">
            {#each slides as s}
                {#if s.src}
                    <img src={s.src} alt={s.alt ?? ''} loading="lazy" />
                {:else}
                    <section>
                        <p class="meta">{s.meta}</p>
                        <h2>{s.title}</h2>
                        <p>{s.body}</p>
                        {#if s.href}<a href={s.href}>{s.link}</a>{/if}
                    </section>
                {/if}
            {/each}
        </div>
    {:else}
        <canvas bind:this={canvas} class:ready aria-label="A pool of ink. Drag through it to stir. Use the arrow keys to change pages."></canvas>

        <header class="mast">
            <span class="mark">Ink</span>
            <span class="sub">jasonwride.studio, suspended in water</span>
        </header>

        <aside class="card" aria-live="polite">
            {#key index}
                <div class="card-in">
                    <p class="num">{String(index + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}</p>
                    {#if slide.kind === 'photo'}
                        <p class="title">{slide.title}</p>
                        <p class="body">{slide.caption}</p>
                    {:else}
                        <p class="title">{slide.label}</p>
                        {#if slide.href}<a class="go" href={slide.href}>{slide.link} →</a>{/if}
                    {/if}
                    <span class="sr">{slide.kind === 'photo' ? slide.alt : `${slide.title}. ${slide.body}`}</span>
                </div>
            {/key}
        </aside>

        {#if ready && !stirred}
            <p class="hint">Drag through it.</p>
        {/if}

        <nav class="pages" aria-label="Pages">
            <button class="arrow" onclick={() => goTo(index - 1)} aria-label="Previous page">←</button>
            <ol>
                {#each slides as s, i}
                    <li>
                        <button class:on={i === index} onclick={() => goTo(i)} aria-current={i === index ? 'page' : undefined} title={s.label}>
                            <span class="tick"></span><span class="lbl">{s.label}</span>
                        </button>
                    </li>
                {/each}
            </ol>
            <button class="arrow" onclick={() => goTo(index + 1)} aria-label="Next page">→</button>
        </nav>

        <div class="tools">
            <button onclick={() => splash()}>Swirl</button>
            <button aria-pressed={auto} onclick={() => (auto = !auto)}>Current {auto ? 'on' : 'off'}</button>
            <button aria-pressed={heal} onclick={() => (heal = !heal)}>{heal ? 'Settles' : 'Stays stirred'}</button>
        </div>
    {/if}
</div>

<style>
    .ink {
        position: fixed;
        inset: 0;
        background: #14120f;
        color: #efe6d4;
        font-family: 'Space Grotesk', sans-serif;
        overflow: hidden;
    }
    canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        touch-action: none;
        cursor: crosshair;
        opacity: 0;
        transition: opacity 0.8s;
    }
    canvas.ready {
        opacity: 1;
    }

    .mast {
        position: absolute;
        top: 1rem;
        right: 1.25rem;
        text-align: right;
        pointer-events: none;
        mix-blend-mode: difference;
        color: #fff;
    }
    .mark {
        display: block;
        font: 400 clamp(2.4rem, 6vw, 4.5rem) / 0.85 'DM Serif Display', serif;
        font-style: italic;
        letter-spacing: -0.02em;
    }
    .sub {
        font-size: 0.72rem;
        letter-spacing: 0.14em;
        text-transform: uppercase;
    }

    .card {
        position: absolute;
        left: 1.25rem;
        bottom: 5.4rem;
        width: min(22rem, calc(100% - 2.5rem));
        background: #efe6d4;
        color: #14120f;
        padding: 0.9rem 1rem 1rem;
        border-left: 4px solid #c8361d;
    }
    .card-in {
        animation: rise 0.5s cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    @keyframes rise {
        from { opacity: 0; transform: translateY(8px); }
    }
    .num {
        font-size: 0.68rem;
        letter-spacing: 0.16em;
        color: #c8361d;
        font-weight: 600;
    }
    .title {
        font: 400 1.45rem/1.1 'DM Serif Display', serif;
        margin-top: 0.25rem;
    }
    .body {
        font-size: 0.85rem;
        line-height: 1.4;
        margin-top: 0.35rem;
        color: #4a443b;
    }
    .go {
        display: inline-block;
        margin-top: 0.55rem;
        color: #14120f;
        font-weight: 600;
        font-size: 0.9rem;
        text-decoration-color: #c8361d;
        text-decoration-thickness: 2px;
        text-underline-offset: 3px;
    }
    .sr {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
    }

    .hint {
        position: absolute;
        left: 50%;
        top: 50%;
        translate: -50% -50%;
        font: italic 400 clamp(1.6rem, 4vw, 2.6rem) 'DM Serif Display', serif;
        color: #fff;
        mix-blend-mode: difference;
        pointer-events: none;
        animation: pulse 2.4s ease-in-out infinite;
    }
    @keyframes pulse {
        50% { opacity: 0.35; }
    }

    .pages {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        display: flex;
        align-items: stretch;
        background: #14120f;
        border-top: 1px solid #3a342b;
        height: 4.2rem;
    }
    .pages ol {
        flex: 1;
        display: flex;
        list-style: none;
        overflow-x: auto;
        scrollbar-width: none;
    }
    .pages li {
        flex: 1;
        min-width: 4.5rem;
    }
    .pages button {
        all: unset;
        cursor: pointer;
        box-sizing: border-box;
    }
    .pages ol button {
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 0.45rem;
        padding: 0 0.6rem;
        border-left: 1px solid #2a261f;
        color: #8c8273;
        font-size: 0.72rem;
        letter-spacing: 0.04em;
    }
    .tick {
        display: block;
        height: 3px;
        background: #3a342b;
        transition: background 0.3s;
    }
    .pages ol button:hover {
        color: #efe6d4;
    }
    .pages ol button.on {
        color: #efe6d4;
    }
    .pages ol button.on .tick {
        background: #c8361d;
    }
    .lbl {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .arrow {
        width: 3.5rem;
        display: grid !important;
        place-items: center;
        font-size: 1.2rem;
        color: #efe6d4;
    }
    .arrow:hover {
        background: #2a261f;
    }
    .pages button:focus-visible {
        outline: 2px solid #c8361d;
        outline-offset: -2px;
    }

    .tools {
        position: absolute;
        right: 1.25rem;
        bottom: 5.4rem;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 0.35rem;
    }
    .tools button {
        font: 600 0.72rem/1 'Space Grotesk', sans-serif;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        padding: 0.55rem 0.75rem;
        background: #14120f;
        color: #efe6d4;
        border: 1px solid #3a342b;
        cursor: pointer;
    }
    .tools button:hover {
        border-color: #c8361d;
    }
    .tools button[aria-pressed='true'] {
        background: #efe6d4;
        color: #14120f;
        border-color: #efe6d4;
    }

    @media (max-width: 640px) {
        .card {
            bottom: 4.9rem;
            left: 0.75rem;
            width: calc(100% - 6.5rem);
            padding: 0.7rem 0.8rem;
        }
        .title {
            font-size: 1.15rem;
        }
        .body {
            font-size: 0.78rem;
        }
        .tools {
            right: 0.75rem;
            bottom: 4.9rem;
        }
        .tools button {
            padding: 0.5rem 0.55rem;
            font-size: 0.62rem;
        }
        .pages {
            height: 3.8rem;
        }
        .lbl {
            display: none;
        }
        .pages li {
            min-width: 1.6rem;
        }
        .mast {
            top: 3.6rem;
        }
    }

    .fallback {
        position: absolute;
        inset: 0;
        overflow: auto;
        padding: 4rem 1.25rem;
        display: grid;
        gap: 1.5rem;
        max-width: 50rem;
        margin: 0 auto;
    }
    .fallback h2 {
        font: 400 2rem 'DM Serif Display', serif;
    }
    .fallback a {
        color: inherit;
    }
</style>
