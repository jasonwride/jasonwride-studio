// How photos are grouped on /photos and which ones the homepage film strip shows.
// A photo's roll comes from its "series" in photos.json; `order` only sets the
// sequence. Photos in a roll but missing from `order` go at the end, and photos
// with no series land in a "Loose frames" roll, so nothing imported goes missing.
// Rolls appear on the page in this order (roll numbers still follow the dates).
// Names here are public: keep people's names out.

export interface RollInfo {
  series: string;
  note: string;
  order: string[];
}

export const ROLLS: RollInfo[] = [
  {
    series: 'The garage',
    note: 'Senior pictures on the top floor of a parking garage, with a tennis racket and teal Jordans.',
    order: [
      'garage-sneakers',
      'garage-wink',
      'garage-stomp',
      'garage-profile',
      'garage-tennis-ball',
      'garage-run',
      'garage-peek',
      'garage-exit',
    ],
  },
  {
    series: 'Halloween',
    note: 'A hilltop at golden hour, then pumpkins and lightsabers after dark.',
    order: [
      'halloween-lake-look',
      'halloween-golden',
      'halloween-overlook',
      'halloween-guitar',
      'halloween-lone-tree',
      'halloween-flex',
      'halloween-silhouette',
      'halloween-pumpkin-head',
      'halloween-saber-glow',
      'halloween-saber-duel',
    ],
  },
  {
    series: 'Cave & creek',
    note: 'A one-year anniversary shoot along a creek at peak fall color.',
    order: ['IMG_7799', 'IMG_8004-2', 'creek-cheer', 'creek-tongue', 'creek-dip', 'creek-stack', 'cave-mouth'],
  },
  {
    series: 'Barn & reeds',
    note: 'Senior pictures: an old barn, one patient goat, and tall grass by the river.',
    order: ['barn-smirk', 'barn-laugh', 'barn-goat', 'barn-mono', 'reeds-grass', 'reeds-snack', 'reeds-nap'],
  },
  {
    series: 'Orchard',
    note: 'Senior pictures in a spring orchard, then brick and painted walls downtown.',
    order: ['orchard-close', 'orchard-row', 'orchard-chair', 'orchard-doorway', 'orchard-teal-wall'],
  },
  {
    series: 'Canyon',
    note: 'Late fall in the canyon, down by the stream.',
    order: ['canyon-hug', 'canyon-dip', 'IMG_8504', 'IMG_8545-2', 'canyon-stream'],
  },
  {
    series: "Sadie's",
    note: "Group photos in the woods before the Sadie's dance.",
    order: ['IMG_8686-2', 'sadies-climb', 'IMG_8907', 'IMG_8934'],
  },
];

/** The homepage film strip: a mix from every roll, in this order. */
export const FEATURED = [
  'garage-sneakers',
  'halloween-saber-glow',
  'barn-smirk',
  'cave-mouth',
  'orchard-close',
  'garage-run',
  'halloween-pumpkin-head',
  'creek-tongue',
  'IMG_8934',
  'reeds-nap',
  'canyon-dip',
  'garage-peek',
  'halloween-overlook',
  'barn-goat',
  'IMG_7799',
  'orchard-row',
];
