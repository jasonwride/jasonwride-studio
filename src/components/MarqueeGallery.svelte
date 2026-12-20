<script>
    /** @type {{ images: { id: string, thumb: string, srcset: string, width: number, height: number, full: string, alt: string, date?: string, exif?: string }[] }} */
    let { images = [] } = $props();

    let selected = $state(null);
    let dialog;
    let opener = null;

    // A native <dialog> opened with showModal() renders in the browser's top layer,
    // so no z-index/stacking context can cover it, and the page behind goes inert.
    function open(img, e) {
        opener = e.currentTarget;
        selected = img;
        dialog.showModal();
    }

    function close() {
        dialog.close();
    }

    // Fires for the close button, backdrop clicks, and the native Escape key
    function onClose() {
        selected = null;
        opener?.focus();
        opener = null;
    }

    // ---- Motion: the strip drifts on its own, and can be grabbed, dragged and flung.
    // x is the track's offset in px, kept in (-setWidth, 0] so the doubled set loops seamlessly.
    // v is its velocity in px/s; after a fling it eases back to the slow drift.
    const DRIFT_SECONDS = 50; // one full lap of the set when left alone
    const COAST = 0.75; // seconds for a fling to lose ~63% of its extra speed
    const MAX_V = 9000;

    let container;
    let track;
    let firstSet;
    let x = 0;
    let v = 0;
    let setWidth = 0;
    let hovering = $state(false);
    let focusInside = $state(false);
    let dragging = $state(false);
    let reducedMotion = false;

    let pointerId = null;
    let startX = 0;
    let startOffset = 0;
    let moved = false;
    let samples = []; // recent [time, clientX] while dragging, for fling speed

    // Reduced motion: no drift, but dragging and flinging (which the visitor starts) still work
    function drift() {
        if (reducedMotion || hovering || focusInside || selected || !setWidth) return 0;
        return -setWidth / DRIFT_SECONDS;
    }

    function wrap(n) {
        if (!setWidth) return n;
        n %= setWidth;
        return n > 0 ? n - setWidth : n;
    }

    function render() {
        track.style.transform = `translate3d(${x}px, 0, 0)`;
    }

    // Lazy thumbnails can't keep up with a fling, so load them all once someone starts flinging
    let loadedAll = false;
    function loadAll() {
        if (loadedAll) return;
        loadedAll = true;
        for (const img of track.querySelectorAll('img[loading="lazy"]')) img.loading = 'eager';
    }

    function onPointerDown(e) {
        if (e.button !== 0 || pointerId !== null) return;
        pointerId = e.pointerId;
        startX = e.clientX;
        startOffset = x;
        moved = false;
        samples = [[e.timeStamp, e.clientX]];
        v = 0; // grabbing a moving strip stops it, like a hand on film
    }

    function onPointerMove(e) {
        if (e.pointerId !== pointerId) return;
        const dx = e.clientX - startX;
        if (!moved) {
            if (Math.abs(dx) < 6) return; // still a click
            moved = true;
            dragging = true;
            container.setPointerCapture(e.pointerId);
            loadAll();
        }
        x = wrap(startOffset + dx);
        samples.push([e.timeStamp, e.clientX]);
        while (samples.length > 2 && e.timeStamp - samples[0][0] > 100) samples.shift();
        render();
    }

    function onPointerUp(e) {
        if (e.pointerId !== pointerId) return;
        pointerId = null;
        if (!moved) return;
        const [t0, x0] = samples[0];
        const dt = (e.timeStamp - t0) / 1000;
        // A pause before letting go means "put it down here", not a fling
        const still = e.timeStamp - samples[samples.length - 1][0] > 60;
        v = still || dt <= 0 ? 0 : Math.max(-MAX_V, Math.min(MAX_V, (e.clientX - x0) / dt));
        dragging = false;
        // The click that ends a drag fires right after this; let later clicks (and Enter) through
        setTimeout(() => (moved = false));
    }

    // A drag ends with a click on whatever frame is under the pointer; don't open it
    function onClickCapture(e) {
        if (moved) {
            e.stopPropagation();
            e.preventDefault();
        }
    }

    // Trackpad swipes sideways (and shift+wheel) push the strip too
    function onWheel(e) {
        const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
        if (!dx) return;
        e.preventDefault();
        loadAll();
        x = wrap(x - dx);
        v = 0;
        render();
    }

    $effect(() => {
        const mq = matchMedia('(prefers-reduced-motion: reduce)');
        const setMq = () => (reducedMotion = mq.matches);
        setMq();
        mq.addEventListener('change', setMq);

        const ro = new ResizeObserver(() => {
            setWidth = firstSet.offsetWidth;
            x = wrap(x);
            render();
        });
        ro.observe(firstSet);

        // Non-passive so a sideways swipe doesn't also scroll the page or go "back"
        container.addEventListener('wheel', onWheel, { passive: false });

        let last = performance.now();
        let raf = requestAnimationFrame(function frame(now) {
            const dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            if (pointerId === null || !moved) {
                const target = drift();
                v = target + (v - target) * Math.exp(-dt / COAST);
                if (Math.abs(v) > 0.01) {
                    x = wrap(x + v * dt);
                    render();
                }
            }
            raf = requestAnimationFrame(frame);
        });

        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            mq.removeEventListener('change', setMq);
            container.removeEventListener('wheel', onWheel);
        };
    });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    class="marquee-container"
    class:dragging
    bind:this={container}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onpointerenter={(e) => e.pointerType === 'mouse' && (hovering = true)}
    onpointerleave={() => (hovering = false)}
    onfocusin={(e) => (focusInside = e.target.matches(':focus-visible'))}
    onfocusout={(e) => (focusInside = container.contains(e.relatedTarget))}
    onclickcapture={onClickCapture}
>
    <div class="marquee-track" bind:this={track}>
        <!-- The set is rendered twice for a seamless loop; the duplicate is inert, so only the first copy is focusable or announced -->
        <ul class="marquee-set" bind:this={firstSet}>
            {@render frames()}
        </ul>
        <ul class="marquee-set" aria-hidden="true" inert>
            {@render frames()}
        </ul>
    </div>
</div>

{#snippet frames()}
    {#each images as img, i (img.id)}
        <li data-frame={i + 1}>
            <button class="img-btn" onclick={(e) => open(img, e)} aria-label="View larger: {img.alt}">
                <img
                    src={img.thumb}
                    srcset={img.srcset}
                    alt=""
                    width={img.width}
                    height={img.height}
                    class="marquee-item"
                    loading="lazy"
                    decoding="async"
                    draggable="false"
                />
            </button>
        </li>
    {/each}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog class="lightbox" bind:this={dialog} aria-label={selected?.alt} onclick={close} onclose={onClose}>
    {#if selected}
        <figure class="lightbox-print">
            <img src={selected.full} alt={selected.alt} />
            {#if selected.exif || selected.date}
                <figcaption>{[selected.date, selected.exif].filter(Boolean).join(' · ')}</figcaption>
            {/if}
        </figure>
    {/if}
    <button class="lightbox-close" onclick={close} aria-label="Close" autofocus>✕</button>
</dialog>

<style>
    /* A strip of 35mm film: dark base, sprocket holes punched through to the
       page, frame numbers printed on the edge. Holes and numbers live on each
       set, so they travel with the photos. */
    .marquee-container {
        width: 100%;
        overflow: hidden;
        position: relative;
        background: var(--film-base, #1b1714);
        cursor: grab;
        user-select: none;
        -webkit-user-select: none;
        touch-action: pan-y; /* sideways swipes move the strip; vertical ones still scroll the page */
    }

    /* Motion (drift, drag, fling) is driven from the script above */
    .marquee-track {
        display: flex;
        width: max-content;
        will-change: transform;
    }

    .marquee-container.dragging,
    .marquee-container.dragging .img-btn {
        cursor: grabbing;
    }

    /* No circling a frame mid-drag */
    .marquee-container.dragging .img-btn::after {
        opacity: 0;
    }

    .marquee-set {
        --hole: var(--bg-base, #f2eee5);
        display: flex;
        gap: 1.25rem;
        padding: 30px 1.25rem 44px 0; /* right padding matches gap so the loop seam is even */
        list-style: none;
        background:
            repeating-linear-gradient(90deg, transparent 0 7px, var(--hole) 7px 19px, transparent 19px 26px)
                left top 9px / 100% 12px no-repeat,
            repeating-linear-gradient(90deg, transparent 0 7px, var(--hole) 7px 19px, transparent 19px 26px)
                left bottom 9px / 100% 12px no-repeat;
    }

    .marquee-set li {
        position: relative;
    }

    /* Edge print, like the numbers on a real negative */
    .marquee-set li::after {
        content: attr(data-frame) '  \25B8  ' attr(data-frame) 'A';
        white-space: pre;
        position: absolute;
        left: 2px;
        bottom: -24px;
        font: 500 0.68rem/1 var(--font-mono, monospace);
        letter-spacing: 0.08em;
        color: var(--edge-print, #e8a33d);
        pointer-events: none;
    }

    .img-btn {
        background: none;
        border: none;
        padding: 0;
        cursor: zoom-in;
        display: block;
        position: relative;
    }

    .marquee-item {
        height: 300px;
        width: auto;
        object-fit: cover;
        display: block;
        background: #2a2420;
    }

    /* Hover marks the frame the way you'd circle a pick on a contact sheet */
    .img-btn::after {
        content: '';
        position: absolute;
        inset: -7px;
        border: 3px solid var(--accent-color, #c23a17);
        border-radius: 46% 54% 44% 56% / 52% 46% 54% 48%;
        opacity: 0;
        transform: rotate(-2deg) scale(0.94);
        transition: opacity 0.15s ease, transform 0.2s ease;
        pointer-events: none;
    }

    .img-btn:hover::after,
    .img-btn:focus-visible::after {
        opacity: 1;
        transform: rotate(-2deg) scale(1);
    }

    .img-btn:focus-visible {
        outline: none;
    }

    @media (max-width: 600px) {
        .marquee-item {
            height: 220px;
        }
    }

    /* Lock page scroll while the lightbox is open */
    :global(html:has(dialog.lightbox[open])) {
        overflow: hidden;
    }

    .lightbox {
        /* Reset UA dialog styles and fill the viewport */
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        max-width: none;
        max-height: none;
        margin: 0;
        padding: 0;
        border: none;
        background: transparent;
        cursor: zoom-out;
        overscroll-behavior: contain;
    }

    .lightbox[open] {
        display: flex;
        justify-content: center;
        align-items: center;
        animation: fadeIn 0.2s ease;
    }

    .lightbox::backdrop {
        background: rgba(14, 12, 11, 0.94);
    }

    /* The enlargement is a print: white border, caption underneath */
    .lightbox-print {
        margin: 0;
        padding: 14px 14px 0;
        background: #f7f4ee;
        max-width: 92vw;
        max-height: 92vh;
        display: flex;
        flex-direction: column;
    }

    .lightbox img {
        display: block;
        max-width: 100%;
        max-height: calc(92vh - 60px);
        object-fit: contain;
    }

    .lightbox-print figcaption {
        padding: 10px 0 12px;
        font: 0.75rem/1 var(--font-mono, monospace);
        color: #3d3934;
        letter-spacing: 0.03em;
    }

    .lightbox-print:not(:has(figcaption)) {
        padding-bottom: 14px;
    }

    .lightbox-close {
        position: absolute;
        top: 1.25rem;
        right: 1.25rem;
        width: 44px;
        height: 44px;
        border: 1px solid rgba(255, 255, 255, 0.5);
        background: transparent;
        color: #fff;
        font: 1rem var(--font-mono, monospace);
        cursor: pointer;
    }

    .lightbox-close:hover {
        background: #fff;
        color: #111;
    }

    @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }
</style>
