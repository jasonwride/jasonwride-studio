// Shared facts + copy for the Round 5 concepts, so every toy says the same true things.

export const EMAIL = 'jason.wride@utah.edu';
export const GITHUB = 'https://github.com/twitterspree';
export const REPO = 'https://github.com/twitterspree/jasonwride-studio';

export const BIO = {
  name: 'Jason Wride',
  short: 'IS student at the University of Utah. I also take photos and build things.',
  where: 'Santaquin, Utah',
  camera: 'Canon EOS M50',
  lens: 'Viltrox 56mm f/1.4',
};

export interface Project {
  id: string;
  name: string;
  blurb: string;
  stack: string[];
  href?: string;
  status: string;
}

export const PROJECTS: Project[] = [
  {
    id: 'tree',
    name: 'The Tree of Life',
    blurb: 'A radial cladogram of convergent evolution. Pick a trait like flight or venom and watch unrelated lineages that evolved it light up.',
    stack: ['Svelte', 'Canvas API', 'Python'],
    href: '/tree-of-life',
    status: 'Live',
  },
  {
    id: 'rag',
    name: 'Local RAG Assistant',
    blurb: 'Search and ask questions about my own iMessage history with local models through Ollama. Nothing leaves my machine.',
    stack: ['SwiftUI', 'Ollama', 'Vector DB'],
    status: 'Private repo',
  },
  {
    id: 'studio',
    name: 'jasonwride.studio',
    blurb: 'This site. Astro + Svelte, a WebGL depth effect on my portrait, and far too many design concepts.',
    stack: ['Astro', 'Svelte', 'WebGL'],
    href: REPO,
    status: 'Public repo',
  },
];

export const SKILLS = ['TypeScript', 'Svelte', 'Swift & SwiftUI', 'Python', 'Photography'];
