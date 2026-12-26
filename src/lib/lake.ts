import { getImage } from 'astro:assets';
import winter from '../assets/twelve/winter.jpg';
import autumn from '../assets/twelve/autumn.jpg';

/** Stills of the lake in Twelve Frames, taken from its own opening view */
export async function loadLake() {
  const [w, a, wSmall, aSmall] = await Promise.all([
    getImage({ src: winter, width: 1800, format: 'avif', quality: 55 }),
    getImage({ src: autumn, width: 1800, format: 'avif', quality: 55 }),
    getImage({ src: winter, width: 720, format: 'avif', quality: 50 }),
    getImage({ src: autumn, width: 720, format: 'avif', quality: 50 }),
  ]);
  return { winter: { full: w.src, small: wSmall.src }, autumn: { full: a.src, small: aSmall.src } };
}
export type Lake = Awaited<ReturnType<typeof loadLake>>;
