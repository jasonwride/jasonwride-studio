// Behaviour for FullStop.astro
const stop = document.querySelector<HTMLAnchorElement>('.full-stop');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let undo: (() => void) | null = null;

stop?.addEventListener('click', (e) => {
  // leave new-tab clicks alone
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button || calm.matches) return;
  e.preventDefault();
  if (!undo) swallow(stop);
});
// coming back with the Back button, put everything where it was
window.addEventListener('pageshow', (e) => { if (e.persisted) { undo?.(); undo = null; } });

/** the pieces of the page you can see, small enough to fly on their own */
function pieces(hole: Element) {
  const W = innerWidth, H = innerHeight, out: HTMLElement[] = [];
  const visit = (el: Element) => {
    if (!(el instanceof HTMLElement) || el === hole || el.matches('script, style, template, link')) return;
    const b = el.getBoundingClientRect(), css = getComputedStyle(el);
    if (css.display !== 'contents' && (!b.width || !b.height || css.visibility === 'hidden')) return;
    const off = b.bottom < 0 || b.top > H || b.right < 0 || b.left > W;
    const kids = [...el.children].filter((k) => k instanceof HTMLElement);
    if (off && !kids.length) return;
    // paragraphs come apart into words
    if (!kids.length && el.matches('p, figcaption span') && (el.textContent ?? '').trim().includes(' ')) {
      const words = (el.textContent ?? '').trim().split(/\s+/);
      el.replaceChildren(...words.flatMap((w, i) => { const s = document.createElement('span'); s.textContent = w; return i ? [' ', s] : [s]; }));
      out.push(...(el.children as unknown as HTMLElement[]));
      return;
    }
    const solid = el.matches('a:not(:has(img)), button, canvas, img, svg, .hero-image-container');
    if (kids.length && !solid && (el.contains(hole) || css.display === 'contents' || b.width * b.height > W * H * 0.035)) kids.forEach(visit);
    else if (!off) out.push(el);
  };
  [...document.body.children].forEach(visit);
  return out.slice(0, 260);
}

function swallow(link: HTMLAnchorElement) {
  const c = link.querySelector('circle')!.getBoundingClientRect();
  const hx = c.left + c.width / 2, hy = c.top + c.height / 2, r0 = c.width / 2;
  const all = pieces(link).map((el) => {
    const b = el.getBoundingClientRect(), css = getComputedStyle(el);
    return { el, x: b.left + b.width / 2, y: b.top + b.height / 2, was: css.transform === 'none' ? '' : css.transform, inline: css.display === 'inline' };
  });
  const far = Math.max(1, ...all.map((p) => Math.hypot(p.x - hx, p.y - hy)));
  const runs: Animation[] = [];
  let last = 0;
  for (const p of all) {
    const dx = p.x - hx, dy = p.y - hy, d = Math.hypot(dx, dy), a0 = Math.atan2(dy, dx);
    if (p.inline) p.el.style.display = 'inline-block';
    const delay = 60 + 850 * (d / far) ** 0.8, duration = 620 + 320 * (d / far);
    last = Math.max(last, delay + duration);
    const frames: Keyframe[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14, near = 1 - t ** 2.4;
      // swings round as it falls, long towards the hole and thin across
      const a = a0 + 1.15 * t * t, x = hx + Math.cos(a) * d * near - p.x, y = hy + Math.sin(a) * d * near - p.y;
      const long = (1 + 1.5 * t * t) * Math.min(1, near * 2.2 + 0.02), thin = Math.max(0.02, 1 - 0.95 * t ** 1.3) * Math.min(1, near * 3 + 0.02);
      frames.push({ offset: t, transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${a.toFixed(3)}rad) scale(${long.toFixed(3)},${thin.toFixed(3)}) rotate(${(-a0).toFixed(3)}rad) ${p.was}` });
    }
    runs.push(p.el.animate(frames, { delay, duration, fill: 'both' }));
  }
  // the hole fattens on what it eats, then takes the rest
  const dark = document.createElement('div');
  dark.setAttribute('aria-hidden', 'true');
  dark.style.cssText = `position:fixed;left:${hx}px;top:${hy}px;width:200px;height:200px;margin:-100px;border-radius:50%;background:#000;z-index:3000;box-shadow:0 0 0 3px var(--accent-color)`;
  document.documentElement.append(dark);
  const all_ = (Math.hypot(Math.max(hx, innerWidth - hx), Math.max(hy, innerHeight - hy)) + 20) / 100, s0 = r0 / 100, s1 = Math.max(0.24, s0 * 3);
  const total = last + 420, k = last / total;
  const grow = dark.animate([
    { offset: 0, transform: `scale(${s0})` },
    { offset: k, transform: `scale(${s1})`, easing: 'cubic-bezier(.6,-.5,.7,.4)' },
    { offset: 1, transform: `scale(${all_})` },
  ], { duration: total, fill: 'both' });
  undo = () => { runs.forEach((q) => q.cancel()); grow.cancel(); dark.remove(); all.forEach((p) => { if (p.inline) p.el.style.display = ''; }); };
  let gone = false;
  const go = () => { if (!gone) { gone = true; location.href = link.href; } };
  grow.onfinish = go;
  setTimeout(go, 3500);
}
export {};
