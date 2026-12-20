<script>
    import Lightbox from './Lightbox.svelte';

    /**
     * Every shoot as a roll on a contact sheet. Frames start as color negatives
     * and develop as they scroll into view; a hover circles the frame in grease
     * pencil, the way you'd mark a pick; a click opens the print.
     * @type {{ rolls: { n: number, slug: string, title: string, note: string, when: string, photos: import('../lib/photos').Photo[] }[] }}
     */
    let { rolls = [] } = $props();

    // One flat list so next/previous in the viewer runs on into the next roll
    const all = $derived(rolls.flatMap((r) => r.photos.map((p) => ({ ...p, roll: r.title }))));
    const offsets = $derived(rolls.map((_, i) => rolls.slice(0, i).reduce((n, r) => n + r.photos.length, 0)));
    let open = $state(null);

    // Developing only happens with JS on and motion allowed; otherwise every
    // frame simply shows as a print.
    let armed = $state(false);
    let developed = $state({});
    let sheet;

    $effect(() => {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        armed = true;
        let queue = 0;
        const io = new IntersectionObserver(
            (entries) => {
                for (const e of entries) {
                    if (!e.isIntersecting) continue;
                    io.unobserve(e.target);
                    const id = e.target.dataset.id;
                    // Frames that arrive together develop one after another
                    setTimeout(() => {
                        developed[id] = true;
                        queue = Math.max(0, queue - 1);
                    }, 120 * queue++);
                }
            },
            { threshold: 0.35 }
        );
        for (const el of sheet.querySelectorAll('.frame')) io.observe(el);
        return () => io.disconnect();
    });

    // A slightly wobbly hand-drawn loop, different for each frame
    function circlePath(seed) {
        const r = (n) => (((Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453) % 1) + 1) % 1;
        const pts = [];
        for (let k = 0; k <= 26; k++) {
            const t = (k / 24) * Math.PI * 2 + r(1);
            const wob = 1 + (r(k + 2) - 0.5) * 0.07;
            pts.push([50 + Math.cos(t) * 48 * wob, 50 + Math.sin(t) * 46 * wob]);
        }
        return 'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join(' L');
    }
</script>

<nav class="roll-index" aria-label="Rolls">
    {#each rolls as r}
        <a href="#{r.slug}" class="roll-tab">
            <span class="roll-tab-n">{String(r.n).padStart(2, '0')}</span>
            <span class="roll-tab-title">{r.title}</span>
            <span class="roll-tab-count">{r.photos.length}</span>
        </a>
    {/each}
</nav>

<div class="rolls" class:armed bind:this={sheet}>
    {#each rolls as r, ri (r.slug)}
        <section class="roll" id={r.slug} aria-labelledby="{r.slug}-title">
            <header class="roll-head">
                <p class="roll-n mono">Roll {String(r.n).padStart(2, '0')}</p>
                <h2 class="roll-title" id="{r.slug}-title">{r.title}</h2>
                <p class="roll-meta mono">{r.when} &middot; {r.photos.length} frames</p>
                <p class="roll-note">{r.note}</p>
            </header>

            <ul class="film">
                {#each r.photos as p, i (p.id)}
                    {@const ar = p.width / p.height}
                    <li class="frame-wrap" style:--ar={ar} data-frame={i + 1}>
                        <button
                            class="frame"
                            class:developed={developed[p.id]}
                            data-id={p.id}
                            onpointerenter={() => (developed[p.id] = true)}
                            onclick={() => (open = offsets[ri] + i)}
                            aria-label="View larger: {p.alt}"
                        >
                            <img
                                src={p.thumb}
                                srcset={p.srcsetW}
                                sizes="(max-width: 600px) 60vw, 34vw"
                                alt=""
                                width={p.width}
                                height={p.height}
                                loading="lazy"
                                decoding="async"
                                draggable="false"
                            />
                            <svg class="grease" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                                <path d={circlePath(offsets[ri] + i)} pathLength="1" />
                            </svg>
                        </button>
                    </li>
                {/each}
            </ul>
        </section>
    {/each}
</div>

<Lightbox photos={all} bind:index={open} label={(p) => p.roll} />

<style>
    /* Index of rolls: labels like the end of a film box */
    .roll-index {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        margin: 0 0 3.5rem;
    }

    .roll-tab {
        display: inline-flex;
        align-items: baseline;
        gap: 0.55rem;
        padding: 0.45rem 0.7rem;
        border: 1.5px solid var(--rule);
        color: var(--text-base);
        text-decoration: none;
        font-family: var(--font-mono);
        font-size: 0.78rem;
        transition: background-color 0.15s ease, color 0.15s ease;
    }

    .roll-tab:hover {
        background: var(--text-base);
        color: var(--bg-base);
    }

    .roll-tab-n {
        color: var(--accent-color);
        font-weight: 500;
    }

    .roll-tab:hover .roll-tab-n {
        color: inherit;
    }

    .roll-tab-title {
        font-family: var(--font-display);
        font-weight: 700;
        font-size: 0.95rem;
        font-variation-settings: 'wdth' 85;
    }

    .roll-tab-count {
        color: var(--text-muted);
    }

    .roll-tab:hover .roll-tab-count {
        color: inherit;
        opacity: 0.7;
    }

    /* A roll: ruled heading, then its frames on a strip of film */
    .roll {
        margin-bottom: 5rem;
        scroll-margin-top: 1.5rem;
    }

    .roll-head {
        display: grid;
        grid-template-columns: auto 1fr auto;
        align-items: baseline;
        column-gap: 1rem;
        padding-bottom: 0.75rem;
        margin-bottom: 1.25rem;
        border-bottom: 2px solid var(--rule);
    }

    .roll-n {
        margin: 0;
        color: var(--accent-color);
    }

    .roll-title {
        margin: 0;
        font-family: var(--font-display);
        font-weight: 800;
        font-variation-settings: 'wdth' 80;
        font-size: clamp(1.9rem, 4.5vw, 3rem);
        line-height: 1;
        letter-spacing: -0.015em;
    }

    .roll-meta {
        margin: 0;
        color: var(--text-muted);
        text-align: right;
    }

    .roll-note {
        grid-column: 1 / -1;
        margin: 0.6rem 0 0;
        max-width: 60ch;
        color: var(--text-muted);
    }

    @media (max-width: 600px) {
        .roll-head {
            grid-template-columns: 1fr;
        }
        .roll-meta {
            text-align: left;
            margin-top: 0.35rem;
        }
    }

    .film {
        --hole: var(--bg-base, #f2eee5);
        display: flex;
        flex-wrap: wrap;
        gap: 2.1rem 0.9rem; /* room under each row for the edge print */
        margin: 0;
        padding: 34px 0.9rem 48px;
        list-style: none;
        background:
            repeating-linear-gradient(90deg, transparent 0 7px, var(--hole) 7px 19px, transparent 19px 26px)
                left top 11px / 100% 12px no-repeat,
            repeating-linear-gradient(90deg, transparent 0 7px, var(--hole) 7px 19px, transparent 19px 26px)
                left bottom 11px / 100% 12px no-repeat,
            var(--film-base, #1b1714);
    }

    /* Justified rows: each frame grows in proportion to its shape, so rows
       come out level without cropping. The filler stops the last row stretching. */
    .frame-wrap {
        position: relative;
        flex: calc(var(--ar) * 100) 1 calc(var(--ar) * 230px);
        aspect-ratio: var(--ar);
        max-height: 420px;
    }

    .film::after {
        content: '';
        flex: 1000 1 0;
    }

    @media (max-width: 600px) {
        .film {
            gap: 1.9rem 0.6rem;
            padding-inline: 0.6rem;
        }
        .frame-wrap {
            flex-basis: calc(var(--ar) * 105px);
        }
        .frame-wrap::after {
            font-size: 0.6rem;
        }
    }

    /* Edge print, like the numbers on a real negative */
    .frame-wrap::after {
        content: attr(data-frame) '  \25B8  ' attr(data-frame) 'A';
        white-space: pre;
        position: absolute;
        left: 2px;
        bottom: -22px;
        font: 500 0.68rem/1 var(--font-mono, monospace);
        letter-spacing: 0.08em;
        color: var(--edge-print, #e8a33d);
        pointer-events: none;
    }

    .frame {
        display: block;
        position: relative;
        width: 100%;
        height: 100%;
        padding: 0;
        border: none;
        background: #2a2420;
        cursor: zoom-in;
    }

    .frame img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    /* Undeveloped: a color negative, inverted under the orange mask */
    .frame::before {
        content: '';
        position: absolute;
        inset: 0;
        z-index: 1;
        background: #c8682e;
        mix-blend-mode: multiply;
        opacity: 0;
        transition: opacity 0.3s ease;
        pointer-events: none;
    }

    .armed .frame:not(.developed) img {
        filter: invert(1) contrast(0.85);
    }

    .armed .frame:not(.developed)::before {
        opacity: 0.55;
    }

    /* Developing: the negative goes to blank paper and the print comes up out
       of it, like a print in the developer tray (a straight invert fades through
       flat grey instead) */
    .armed .frame.developed img {
        animation: develop 1.5s cubic-bezier(0.3, 0, 0.2, 1);
    }

    @keyframes develop {
        0% {
            filter: brightness(2.6) contrast(0.25) saturate(0);
        }
        45% {
            filter: brightness(1.35) contrast(0.7) saturate(0.5);
        }
        100% {
            filter: none;
        }
    }

    /* Grease pencil: the loop draws itself on hover */
    .grease {
        position: absolute;
        inset: -9px;
        width: calc(100% + 18px);
        height: calc(100% + 18px);
        z-index: 2;
        overflow: visible;
        pointer-events: none;
    }

    .grease path {
        fill: none;
        stroke: var(--accent-color, #c23a17);
        stroke-width: 1.4; /* viewBox units: no non-scaling-stroke, it breaks pathLength dashes */
        stroke-linecap: round;
        stroke-dasharray: 1;
        stroke-dashoffset: 1;
        transition: stroke-dashoffset 0.35s ease;
    }

    .frame:hover .grease path,
    .frame:focus-visible .grease path {
        stroke-dashoffset: 0;
    }

    .frame:focus-visible {
        outline: none;
    }
</style>
