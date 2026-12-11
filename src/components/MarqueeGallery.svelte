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
</script>

<div class="marquee-container">
    <div class="marquee-track" class:paused={selected}>
        <!-- The track is rendered twice for a seamless loop; the duplicate is inert, so only the first copy is focusable or announced -->
        {#each [0, 1] as copy}
            <ul class="marquee-set" aria-hidden={copy === 1 ? 'true' : undefined} inert={copy === 1}>
                {#each images as img, i (img.id)}
                    <li data-frame={i + 1}>
                        <button
                            class="img-btn"
                            onclick={(e) => open(img, e)}
                            aria-label="View larger: {img.alt}"
                        >
                            <img
                                src={img.thumb}
                                srcset={img.srcset}
                                alt=""
                                width={img.width}
                                height={img.height}
                                class="marquee-item"
                                loading="lazy"
                                decoding="async"
                            />
                        </button>
                    </li>
                {/each}
            </ul>
        {/each}
    </div>
</div>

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
    }

    .marquee-track {
        display: flex;
        width: max-content;
        animation: scroll 50s linear infinite;
    }

    /* Pause while the visitor is looking at (or tabbing through) a photo */
    .marquee-track:hover,
    .marquee-track:focus-within,
    .marquee-track.paused {
        animation-play-state: paused;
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

    @keyframes scroll {
        from { transform: translateX(0); }
        to { transform: translateX(-50%); }
    }

    /* Reduced motion: no auto-scroll, let people swipe/scroll the strip instead */
    @media (prefers-reduced-motion: reduce) {
        .marquee-container {
            overflow-x: auto;
        }
        .marquee-track {
            animation: none;
        }
        .marquee-set[aria-hidden='true'] {
            display: none;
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
