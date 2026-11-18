import type { Messages } from '../../index';

/** Ukrasi: nalepnice, washi trake, pečati (#91). */
export const decor: Messages['decor'] = {
  title: 'Ukrasi',
  menu: 'Dodaj ukras…',
  tabs: { sticker: 'Nalepnice', washi: 'Washi trake', stamp: 'Pečati', image: 'Moje slike' },
  tone: 'Nijansa',
  tones: { accent: 'Akcenat', ok: 'Zelena', warn: 'Ćilibar', error: 'Crvena', muted: 'Siva' },
  types: { sticker: 'Nalepnica', washi: 'Washi traka', stamp: 'Pečat', image: 'Slika' },
  stickers: {
    star: 'Zvezda',
    heart: 'Srce',
    flower: 'Cvet',
    leaf: 'List',
    sun: 'Sunce',
    cloud: 'Oblak',
    sparkle: 'Iskre',
    check: 'Kvačica',
    arrow: 'Strelica',
    bookmark: 'Obeleživač',
  },
  washi: {
    stripes: 'Pruge',
    dots: 'Tufne',
    grid: 'Kvadratići',
    zigzag: 'Cik-cak',
    plain: 'Jednobojna',
  },
  stamps: { done: 'Urađeno', important: 'Važno', review: 'Za proveru', favorite: 'Omiljeno' },
  stampDate: 'Današnji datum',
  library: {
    empty: 'Uvezene slike će se pojaviti ovde.',
    remove: 'Ukloni „{name}“ iz mojih slika',
  },
  import: 'Uvezi sliku…',
  importHint:
    'PNG, JPEG, WebP ili SVG. SVG se čisti pre čuvanja: skripte, veze i stilovi se uklanjaju.',
  importFailed: 'Ova slika nije mogla da se uveze (nečitljiv format ili prevelika datoteka).',
  roleDescription: 'pokretni ukras',
  keyboardHint:
    'Strelice za pomeranje (Shift: dalje), uglaste zagrade za okretanje, plus i minus za veličinu, Delete za uklanjanje.',
  rotate: 'Okreni',
  remove: 'Ukloni ukras',
};
