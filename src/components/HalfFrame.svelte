<script lang="ts">
    // An unexposed half-frame at the end of the roll. It develops while you look at it; click it
    // and you go through it, into /play/twelve-frames.
    import { onMount } from 'svelte';
    import type { Lake } from '../lib/lake';
    import { isWinter } from '../lib/season';

    interface Props {
        lake: Lake;
        /** holds the strip still while you're going in */
        onhold: (on: boolean) => void;
    }
    let { lake, onhold }: Props = $props();

    let link: HTMLAnchorElement;
    let still = $state<Lake['winter'] | null>(null); // picked in the browser, so only one season loads
    let undo: (() => void) | null = null;

    onMount(() => {
        still = lake[isWinter() ? 'winter' : 'autumn'];
        // coming back with the Back button, step out of the picture
        const back = (e: PageTransitionEvent) => { if (e.persisted) { undo?.(); undo = null; } };
        addEventListener('pageshow', back);
        return () => removeEventListener('pageshow', back);
    });

    let fetched = false;
    function warm() {
        if (fetched || !still) return;
        fetched = true;
        new Image().src = still.full;
    }

    function click(e: MouseEvent) {
        // leave new-tab clicks alone
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        if (!still || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        e.preventDefault();
        if (!undo) enter(still);
    }

    function enter(pic: Lake['winter']) {
        const root = document.documentElement, body = document.body;
        const W = root.clientWidth, H = innerHeight;
        const f = link.getBoundingClientRect(), b = body.getBoundingClientRect();
        const S = Math.max(W / f.width, H / f.height) * 1.02;
        const tx = W / 2 - (f.left + f.width / 2) * S, ty = H / 2 - (f.top + f.height / 2) * S;

        // The picture sits over the page, so it stays sharp while the page is blown up
        const view = document.createElement('div');
        view.setAttribute('aria-hidden', 'true');
        view.style.cssText = 'position:fixed;z-index:3000;background:#0c0b0a';
        // the negative, and the print washing up over it
        const [neg, pos] = [0, 1].map(() => {
            const d = document.createElement('div');
            d.style.cssText = `position:absolute;inset:0;background:url("${pic.full}") 50%/cover,url("${pic.small}") 50%/cover`;
            view.append(d);
            return d;
        });
        neg.style.filter = NEG;
        const wash = 'linear-gradient(#0000 40%,#000 60%)';
        pos.style.cssText += `;mask:${wash} 0 0/100% 250%;-webkit-mask:${wash} 0 0/100% 250%`;
        root.append(view);
        const own = link.querySelector('img')!;
        own.style.visibility = 'hidden';
        const before = { root: root.style.overflowX, origin: body.style.transformOrigin };
        root.style.overflowX = 'clip';
        body.style.transformOrigin = `${-b.left}px ${-b.top}px`;
        onhold(true);

        const page: Keyframe[] = [], pane: Keyframe[] = [];
        for (let i = 0; i <= 30; i++) {
            const t = i / 30, e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
            // walking towards something grows it by a ratio, not by an amount
            const k = (S ** e - 1) / (S - 1), mix = (a: number, z: number) => a + (z - a) * k;
            page.push({ transform: `translate(${mix(0, tx)}px,${mix(0, ty)}px) scale(${mix(1, S)})` });
            pane.push({ left: `${mix(f.left, 0)}px`, top: `${mix(f.top, 0)}px`, width: `${mix(f.width, W)}px`, height: `${mix(f.height, H)}px` });
        }
        const time = { duration: 1500, fill: 'both' as const };
        const runs = [
            body.animate(page, time),
            view.animate(pane, time),
            pos.animate([{ maskPosition: '0 0' }, { maskPosition: '0 100%' }], { ...time, delay: 150, duration: 1050, easing: 'ease-in-out' })
        ];
        undo = () => {
            runs.forEach((r) => r.cancel());
            view.remove();
            own.style.visibility = '';
            root.style.overflowX = before.root;
            body.style.transformOrigin = before.origin;
            onhold(false);
        };
        let gone = false;
        const go = () => { if (!gone) { gone = true; location.href = link.href; } };
        runs[1].onfinish = go;
        // a browser that's too busy to draw still gets you there
        setTimeout(go, 3200);
    }
    const NEG = 'invert(1) sepia(0.75) saturate(1.7) brightness(0.62)';
</script>

<a
    bind:this={link}
    class="half"
    href="/play/twelve-frames"
    draggable="false"
    aria-label="Half a frame nobody exposed. Walk into Twelve Frames"
    onclick={click}
    onpointerenter={warm}
    onpointerdown={warm}
    onfocus={warm}
>
    {#if still}<img src={still.small} alt="" loading="lazy" decoding="async" draggable="false" style:filter={NEG} />{/if}
</a>

<style>
    .half {
        display: block;
        height: 300px;
        width: 212px;
        background: #0c0a09;
        overflow: hidden;
        -webkit-tap-highlight-color: transparent;
    }
    img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
        /* there's something on it, if you look */
        opacity: 0.26;
        transition: opacity 1.1s ease-in;
    }
    .half:is(:hover, :focus-visible) img { opacity: 1; }
    .half:focus-visible { outline: 3px solid var(--accent-color, #c23a17); outline-offset: 4px; }
    @media (max-width: 600px) { .half { height: 220px; width: 156px; } }
    @media (prefers-reduced-motion: reduce) { img { transition: none; } }
</style>
