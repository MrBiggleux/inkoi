import type { Messages } from '../../index';

/** Knjiga recepata (D7.4): uređeni list, štampa. */
export const recipes: Messages['recipes'] = {
  details: 'Detalji recepta',
  chipLabel: '{name}: ',
  allProperties: 'Sva svojstva',
  print: 'Odštampaj list',
  printSize: 'Štampaj u formatu {size}',
  /** Režim „u kuhinji” (D7.6). */
  cooking: {
    start: 'U kuhinji',
    startHint: 'Pratite recept preko celog ekrana, korak po korak',
    title: 'U kuhinji',
    stepOf: 'Korak {n} od {total}',
    usedHere: 'Sastojci za ovaj korak',
    ingredients: 'Sastojci',
    progress: 'Napredak kroz recept',
    navigation: 'Koraci',
    previous: 'Prethodni',
    next: 'Sledeći',
    finish: 'Završi',
    keys: 'Strelice ili razmaknica za promenu koraka, Esc za izlaz. Na ekranu osetljivom na dodir prevucite.',
    empty: 'Ovaj recept nema ni sastojke ni korake.',
  },
  /** Spisak za kupovinu (D7.6). */
  shopping: {
    open: 'Spisak za kupovinu',
    title: 'Spisak za kupovinu',
    recipes: 'Recepti',
    noRecipe: 'Nijedan list u ovoj knjizi još nema blok Sastojci.',
    list: { one: '{count} stavka', few: '{count} stavke', other: '{count} stavki' },
    empty: 'Označite jedan ili više recepata.',
    aisleOf: 'Odeljak za „{item}”',
    target: 'U',
    newPage: 'Novu stranicu',
    send: 'Napravi spisak',
    pageTitle: 'Kupovina za {date}',
    done: {
      one: 'Spisak za kupovinu je spreman: {count} stavka.',
      few: 'Spisak za kupovinu je spreman: {count} stavke.',
      other: 'Spisak za kupovinu je spreman: {count} stavki.',
    },
    aisles: {
      produce: 'Voće i povrće',
      bakery: 'Pekara',
      dairy: 'Mlečni proizvodi i jaja',
      meat: 'Meso',
      fish: 'Riba',
      pantry: 'Namirnice',
      spices: 'Začini i dodaci',
      frozen: 'Smrznuto',
      drinks: 'Pića',
      household: 'Domaćinstvo',
      other: 'Ostalo',
    },
  },
};
