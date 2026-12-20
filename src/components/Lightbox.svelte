<script>
    /**
     * Full-size viewer shared by the homepage strip and /photos.
     * Set `index` to open it on that photo; it goes back to null when closed.
     * @type {{
     *   photos: { id: string, full: string, alt: string, date?: string, exif?: string }[],
     *   index: number | null,
     *   label?: (photo: any) => string | undefined,
     * }}
     */
    let { photos = [], index = $bindable(null), label = () => undefined } = $props();

    let dialog;
    let opener = null;
    const photo = $derived(index === null ? null : photos[index]);
    const many = $derived(photos.length > 1);

    // A native <dialog> opened with showModal() renders in the browser's top layer,
    // so no z-index/stacking context can cover it, and the page behind goes inert.
    $effect(() => {
        if (index !== null && dialog && !dialog.open) {
            opener = document.activeElement;
            dialog.showModal();
        }
    });

    // Warm the cache for the neighbours so next/previous feels instant
    $effect(() => {
        if (index === null || !many) return;
        for (const d of [-1, 1]) new Image().src = photos[(index + d + photos.length) % photos.length].full;
    });

    function step(d, e) {
        e?.stopPropagation();
        index = (index + d + photos.length) % photos.length;
    }

    function close() {
        dialog.close();
    }

    // Fires for the close button, backdrop clicks, and the native Escape key
    function onClose() {
        index = null;
        opener?.focus?.();
        opener = null;
    }

    function onKey(e) {
        if (!many) return;
        if (e.key === 'ArrowRight') step(1);
        else if (e.key === 'ArrowLeft') step(-1);
    }

    // Swipe sideways on touch screens to move through the roll
    let swipe = null;
    let swiped = false;
    function onDown(e) {
        swiped = false;
        if (e.pointerType !== 'mouse') swipe = { x: e.clientX, y: e.clientY };
    }
    function onUp(e) {
        if (!swipe || !many) return (swipe = null);
        const dx = e.clientX - swipe.x;
        const dy = e.clientY - swipe.y;
        swipe = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            swiped = true;
            step(dx < 0 ? 1 : -1);
        }
    }

    function onClick() {
        // A swipe ends with a click; it shouldn't close the viewer
        if (swiped) return (swiped = false);
        close();
    }

    const caption = $derived(photo ? [label(photo), photo.date, photo.exif].filter(Boolean).join(' · ') : '');
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
    class="lightbox"
    bind:this={dialog}
    aria-label={photo?.alt}
    onclick={onClick}
    onclose={onClose}
    onkeydown={onKey}
    onpointerdown={onDown}
    onpointerup={onUp}
    onpointercancel={() => (swipe = null)}
>
    {#if photo}
        <figure class="lightbox-print">
            {#key photo.id}
                <img src={photo.full} alt={photo.alt} />
            {/key}
            <figcaption>
                <span>{caption}</span>
                {#if many}<span class="count">{index + 1} / {photos.length}</span>{/if}
            </figcaption>
        </figure>
    {/if}
    {#if many}
        <button class="lightbox-step prev" onclick={(e) => step(-1, e)} aria-label="Previous photo">&larr;</button>
        <button class="lightbox-step next" onclick={(e) => step(1, e)} aria-label="Next photo">&rarr;</button>
    {/if}
    <button class="lightbox-close" onclick={close} aria-label="Close" autofocus>✕</button>
</dialog>

<style>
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
        touch-action: pan-y;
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
        max-width: min(92vw, 100% - 8rem);
        max-height: 92vh;
        display: flex;
        flex-direction: column;
    }

    .lightbox img {
        display: block;
        max-width: 100%;
        max-height: calc(92vh - 60px);
        object-fit: contain;
        animation: develop 0.35s ease;
    }

    .lightbox-print figcaption {
        display: flex;
        justify-content: space-between;
        gap: 1.5rem;
        padding: 10px 0 12px;
        font: 0.75rem/1.3 var(--font-mono, monospace);
        color: #3d3934;
        letter-spacing: 0.03em;
    }

    .count {
        white-space: nowrap;
        color: #8a8378;
    }

    .lightbox-close,
    .lightbox-step {
        position: absolute;
        width: 44px;
        height: 44px;
        border: 1px solid rgba(255, 255, 255, 0.5);
        background: transparent;
        color: #fff;
        font: 1rem var(--font-mono, monospace);
        cursor: pointer;
    }

    .lightbox-close {
        top: 1.25rem;
        right: 1.25rem;
    }

    .lightbox-step {
        top: 50%;
        translate: 0 -50%;
    }

    .prev {
        left: 1.25rem;
    }

    .next {
        right: 1.25rem;
    }

    .lightbox-close:hover,
    .lightbox-step:hover {
        background: #fff;
        color: #111;
    }

    /* Phones: the print fills the width; arrows drop below it (swiping works too) */
    @media (max-width: 700px) {
        .lightbox-print {
            max-width: 94vw;
        }
        .lightbox-step {
            top: auto;
            bottom: 1.25rem;
            translate: none;
        }
    }

    @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }

    @keyframes develop {
        from { opacity: 0.4; filter: brightness(1.6) contrast(0.6); }
        to { opacity: 1; filter: none; }
    }
</style>
