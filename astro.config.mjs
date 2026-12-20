// @ts-check
import { defineConfig, sharpImageService } from 'astro/config';
import svelte from '@astrojs/svelte';

// https://astro.build/config
// Fully static site — Cloudflare serves ./dist as static assets (see wrangler.jsonc).
export default defineConfig({
  site: 'https://jasonwride.studio',
  integrations: [svelte()],
  image: {
    // AVIF effort 4 (sharp's default) made Cloudflare builds take ~12 min.
    // Effort 3 encodes ~4.7x faster for files only ~3% bigger (measured on the gallery).
    service: sharpImageService({ avif: { effort: 3 } }),
  },
});
