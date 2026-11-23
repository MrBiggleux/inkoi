import type { Messages } from '../../index';

/** Oznake: na stranicama, panel Oznake. */
export const tags: Messages['tags'] = {
  title: 'Oznake',
  ofPage: 'Oznake stranice',
  addShort: 'Oznaka',
  add: 'Dodaj oznaku',
  placeholder: 'Nova oznaka…',
  remove: 'Ukloni oznaku „{tag}”',
  showPages: 'Stranice sa oznakom „{tag}”',
  panel: {
    title: 'Oznake',
    empty:
      'Još nema oznaka. Dodajte je stranici: dugme „Oznaka” ispod naslova ili meni ⋯ stranice.',
    filter: 'Filtriraj oznake',
    hint: 'Izaberite oznaku da vidite njene stranice; {mod} + klik dodaje još jednu (stranice koje imaju sve).',
    pagesOf: 'Stranice: {tags}',
    noPages: 'Nijedna stranica u ovom prostoru nema sve ove oznake.',
    rename: 'Preimenuj',
    renameTitle: 'Preimenuj oznaku „{tag}”',
    newName: 'Novi naziv',
    merge: 'Spoji',
    mergeHint: '„{tag}” već postoji: dve oznake će biti spojene.',
    renamed: 'Oznaka preimenovana na {pages}',
    delete: 'Obriši oznaku',
    deleteTitle: 'Obrisati oznaku „{tag}”?',
    deleteMessage: 'Uklanja se sa {pages}. Same stranice ostaju.',
  },
};
