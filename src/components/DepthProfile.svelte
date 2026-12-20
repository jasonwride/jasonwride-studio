<script>
    import { onMount } from 'svelte';

    // strength: how far the nearest and farthest parts travel, as a share of the image.
    // focus: the depth (0 far … 1 near) that stays still.
    let { src = '', depthSrc = '', alt = '', width, height, strength = 0.1, focus = 0.2 } = $props();

    let canvas;
    let container;
    // The static <img> is always rendered (fast paint, no-WebGL fallback);
    // the canvas fades in over it once both textures are on the GPU.
    let glReady = $state(false);

    const VERT = `
        attribute vec2 position;
        varying vec2 vUv;
        uniform vec2 u_corr; // "cover" crop correction

        void main() {
            vUv = (position * 0.5) * u_corr + 0.5;
            vUv.y = 1.0 - vUv.y;
            gl_Position = vec4(position, 0.0, 1.0);
        }
    `;

    // Ray-marched depth parallax. For each screen pixel, walk from the nearest depth to
    // the farthest and take the first surface the ray meets, so the near parts (nose,
    // collar, strap) cover what's behind them instead of smearing over it.
    // u_focus is the depth that stays put: nearer moves with the pointer, farther against it.
    const FRAG = `
        precision mediump float;
        uniform sampler2D u_image;
        uniform sampler2D u_depth;
        uniform vec2 u_mouse;
        uniform float u_strength;
        uniform float u_focus;
        uniform vec2 u_texel;
        varying vec2 vUv;

        const int STEPS = 28;

        float depthAt(vec2 uv) { return texture2D(u_depth, uv).r; }

        void main() {
            vec2 dir = u_mouse * u_strength;
            float prevT = 1.0;
            float prevDiff = -1.0;
            vec2 uv = vUv;
            for (int i = 0; i <= STEPS; i++) {
                float t = 1.0 - float(i) / float(STEPS);
                vec2 p = vUv + dir * (t - u_focus);
                float diff = depthAt(p) - t;
                if (diff >= 0.0) {
                    // Refine between this step and the last
                    float w = diff / max(diff - prevDiff, 1e-4);
                    float hit = mix(t, prevT, w);
                    uv = vUv + dir * (hit - u_focus);
                    break;
                }
                prevT = t;
                prevDiff = diff;
            }

            vec4 color = texture2D(u_image, uv);
            if (color.a < 0.01) discard;

            // A little light from the pointer's side, from the depth's slope, so the relief reads
            float dx = depthAt(uv + vec2(u_texel.x * 3.0, 0.0)) - depthAt(uv - vec2(u_texel.x * 3.0, 0.0));
            float dy = depthAt(uv - vec2(0.0, u_texel.y * 3.0)) - depthAt(uv + vec2(0.0, u_texel.y * 3.0));
            float light = dot(vec2(dx, dy), u_mouse) * 2.2;
            color.rgb *= 1.0 + clamp(light, -0.12, 0.12);
            gl_FragColor = color;
        }
    `;

    function compile(gl, type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            throw new Error(gl.getShaderInfoLog(shader) ?? 'shader compile failed');
        }
        return shader;
    }

    function loadImage(url) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = url;
        });
    }

    onMount(() => {
        // Respect reduced motion: the static portrait is the whole experience
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

        const gl = canvas.getContext('webgl', { premultipliedAlpha: true });
        if (!gl) return;

        let program;
        try {
            program = gl.createProgram();
            gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
            gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
        } catch (err) {
            console.warn('DepthProfile: falling back to static image', err);
            return;
        }
        gl.useProgram(program);
        // Pre-multiply alpha to avoid a white halo around the cut-out
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
        const positionLoc = gl.getAttribLocation(program, 'position');
        gl.enableVertexAttribArray(positionLoc);
        gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

        const uMouse = gl.getUniformLocation(program, 'u_mouse');
        const uCorr = gl.getUniformLocation(program, 'u_corr');
        gl.uniform1f(gl.getUniformLocation(program, 'u_strength'), strength);
        gl.uniform1f(gl.getUniformLocation(program, 'u_focus'), focus);
        const uTexel = gl.getUniformLocation(program, 'u_texel');
        gl.uniform1i(gl.getUniformLocation(program, 'u_image'), 0);
        gl.uniform1i(gl.getUniformLocation(program, 'u_depth'), 1);

        function upload(img, unit) {
            const tex = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        }

        let imageAspect = 1;
        let mouseX = 0, mouseY = 0, targetX = 0, targetY = 0;
        let frame = 0;
        let visible = true;
        let disposed = false;

        function resize() {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = container.clientWidth;
            const h = container.clientHeight;
            if (!w || !h) return;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            gl.viewport(0, 0, canvas.width, canvas.height);

            const canvasAspect = w / h;
            let sx = 1, sy = 1;
            if (canvasAspect > imageAspect) sy = imageAspect / canvasAspect; // crop top/bottom
            else sx = canvasAspect / imageAspect; // crop sides
            gl.uniform2f(uCorr, sx, sy);
            draw();
        }

        function draw() {
            gl.uniform2f(uMouse, mouseX, mouseY);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
        }

        // Where the view is pointed comes from one of three places: the mouse, anywhere on
        // the page (it looks toward the cursor); on touch screens, the portrait's spot on
        // screen as you scroll past; and when nothing's moving, a slow idle sway.
        const touch = window.matchMedia('(hover: none)').matches;
        const IDLE_MS = 2500;
        let lastInput = -Infinity;
        let pointerX = 0, pointerY = 0;

        function aim(now) {
            const idle = now - lastInput > IDLE_MS;
            // Fade the sway in once input stops, so it doesn't jump
            const swayAmt = idle ? Math.min(1, (now - lastInput - IDLE_MS) / 1500) : 0;
            const swayX = Math.sin(now / 2300) * 0.55;
            const swayY = Math.sin(now / 3100 + 1.3) * 0.3;
            let x = pointerX, y = pointerY;
            if (touch) {
                const rect = container.getBoundingClientRect();
                const mid = rect.top + rect.height / 2;
                y = Math.max(-1, Math.min(1, (window.innerHeight / 2 - mid) / (window.innerHeight / 2)));
                x = 0;
                return [swayX + x, y + swayY * 0.5];
            }
            return [x + (swayX - x) * swayAmt, y + (swayY - y) * swayAmt];
        }

        function tick(now) {
            [targetX, targetY] = aim(now);
            mouseX += (targetX - mouseX) * 0.07;
            mouseY += (targetY - mouseY) * 0.07;
            draw();
            frame = visible ? requestAnimationFrame(tick) : 0;
        }

        function wake() {
            if (!frame && visible && glReady) frame = requestAnimationFrame(tick);
        }

        // Pointer position relative to the portrait's centre, scaled to the viewport so the
        // whole screen is the range, not just the photo
        function onPointerMove(e) {
            if (e.pointerType === 'touch') return;
            const rect = container.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            pointerX = Math.max(-1, Math.min(1, (e.clientX - cx) / (window.innerWidth / 2)));
            pointerY = Math.max(-1, Math.min(1, -(e.clientY - cy) / (window.innerHeight / 2)));
            lastInput = performance.now();
            wake();
        }

        function onPointerLeave() {
            // Mouse left the window: ease back to centre, then the sway takes over
            pointerX = 0;
            pointerY = 0;
        }

        const io = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            wake();
        });
        io.observe(container);

        const ro = new ResizeObserver(resize);

        Promise.all([loadImage(src), loadImage(depthSrc)])
            .then(([img, depth]) => {
                if (disposed) return;
                imageAspect = img.width / img.height;
                upload(img, 0);
                upload(depth, 1);
                gl.uniform2f(uTexel, 1 / depth.width, 1 / depth.height);
                ro.observe(container);
                resize();
                glReady = true;
                wake();
            })
            .catch((err) => console.warn('DepthProfile: texture load failed', err));

        window.addEventListener('pointermove', onPointerMove, { passive: true });
        document.documentElement.addEventListener('pointerleave', onPointerLeave);

        return () => {
            disposed = true;
            cancelAnimationFrame(frame);
            io.disconnect();
            ro.disconnect();
            window.removeEventListener('pointermove', onPointerMove);
            document.documentElement.removeEventListener('pointerleave', onPointerLeave);
        };
    });
</script>

<div class="depth-container" bind:this={container}>
    <img class="depth-fallback" class:hidden={glReady} {src} {alt} {width} {height} fetchpriority="high" decoding="async" />
    <canvas bind:this={canvas} class:ready={glReady} aria-hidden="true"></canvas>
</div>

<style>
    .depth-container {
        width: 100%;
        height: 100%;
        position: relative;
        overflow: hidden;
    }

    .depth-fallback,
    canvas {
        position: absolute;
        inset: 0;
        display: block;
        width: 100%;
        height: 100%;
    }

    .depth-fallback {
        object-fit: cover;
        transition: opacity 0.4s ease;
    }

    /* Hide once the canvas takes over, or the static silhouette ghosts behind the parallax */
    .depth-fallback.hidden {
        opacity: 0;
    }

    canvas {
        opacity: 0;
        transition: opacity 0.4s ease;
    }

    canvas.ready {
        opacity: 1;
    }
</style>
