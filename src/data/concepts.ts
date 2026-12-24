// Registry of every design concept, used by the concept switcher and /concepts index.

export interface ConceptInfo {
  id: string;
  label: string;
  round: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  /** One line: what the site *is* in this concept */
  thesis: string;
}

export const ROUNDS: Record<ConceptInfo['round'], { title: string; blurb: string }> = {
  1: { title: 'Round 1 — Looks', blurb: 'Three visual directions for the same portfolio.' },
  2: { title: 'Round 2 — Worlds', blurb: 'The portfolio as a place or an object, with play built in.' },
  3: { title: 'Round 3 — From the landscapes', blurb: 'Ideas that came out of the Santaquin + Oregon photos.' },
  4: { title: 'Round 4 — What the site is', blurb: 'Not a skin: five different answers to what jasonwride.studio should *do*.' },
  5: { title: 'Round 5 — Off the deep end', blurb: 'No brief, no restraint. The site as a toy, a machine, a game, an instrument.' },
  6: { title: 'Round 6 — GPU', blurb: 'Showing off. Fluids, terrain and point clouds, all rendered live on your graphics card.' },
  7: { title: 'Round 7 — A whole world', blurb: 'A valley with weather, a sky and a goat. Bring a camera.' },
};

export const CONCEPTS: ConceptInfo[] = [
  { id: 'book', label: 'The Book', round: 1, thesis: 'A photo monograph you page through.' },
  { id: 'contact-sheet', label: 'Contact Sheet', round: 1, thesis: 'A darkroom: develop negatives, circle your faves.' },
  { id: 'swiss', label: 'Swiss Index', round: 1, thesis: 'A strict poster grid with a name that dodges you.' },
  { id: 'field-notes', label: 'Field Notes', round: 2, thesis: 'A naturalist’s notebook of pinned specimens.' },
  { id: 'trading-cards', label: 'Trading Cards', round: 2, thesis: 'Rip a booster pack, collect the set.' },
  { id: 'trailhead', label: 'Trailhead', round: 2, thesis: 'A topo map trail that draws itself as you scroll.' },
  { id: 'golden-hour', label: 'Golden Hour', round: 3, thesis: 'Follows the real sun over Santaquin.' },
  { id: 'fogged-window', label: 'Fogged Window', round: 3, thesis: 'Wipe the glass to see outside.' },
  { id: 'text-me', label: 'Text Me', round: 4, thesis: 'The site is a conversation — an iMessage thread with Jason.' },
  { id: 'viewfinder', label: 'Viewfinder', round: 4, thesis: 'The site is a camera you operate.' },
  { id: 'almanac', label: 'The Almanac', round: 4, thesis: 'The site is a daily paper that’s different every day.' },
  { id: 'by-the-numbers', label: 'By the Numbers', round: 4, thesis: 'The site is a data story about how Jason shoots.' },
  { id: 'building', label: 'The Building', round: 4, thesis: 'The site is a building — take the elevator.' },
  { id: 'mini-golf', label: 'Mini Golf', round: 5, thesis: 'Six holes. Sink a putt to open each part of the site.' },
  { id: 'receipt', label: 'The Receipt', round: 5, thesis: 'The site prints itself on thermal paper. Tear it off.' },
  { id: 'radio', label: 'Jason FM', round: 5, thesis: 'Tune a dial through static to find each station.' },
  { id: 'vending', label: 'Vending Machine', round: 5, thesis: 'Punch in B4, watch the coil turn, grab what drops.' },
  { id: 'rabbit-hole', label: 'Rabbit Hole', round: 5, thesis: 'An endless zoom: fall into a photo, land in the next.' },
  { id: 'adventure', label: 'Text Adventure', round: 5, thesis: 'A parser game. > look at jason.' },
  { id: 'synth', label: 'Photo Synth', round: 5, thesis: 'Every photo is a key. Play the portfolio.' },
  { id: 'gravity', label: 'Gravity', round: 5, thesis: 'A perfectly normal homepage — until you knock it over.' },
  { id: 'ink', label: 'Ink', round: 6, thesis: 'Every page is dye in water. Stir it; it settles back.' },
  { id: 'point-cloud', label: 'Point Cloud', round: 6, thesis: '160,000 points that keep rebuilding themselves into the site.' },
  { id: 'relief', label: 'Relief', round: 6, thesis: 'Every photo carved into a terrain model. Flood it, light it, walk around it.' },
  { id: 'twelve-frames', label: 'Twelve Frames', round: 7, thesis: 'The portfolio is a place. You get a camera, last light and one roll of film.' },
];

export type ConceptId = (typeof CONCEPTS)[number]['id'];
