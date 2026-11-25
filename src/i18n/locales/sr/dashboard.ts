import type { Messages } from '../../index';

/** Kontrolna tabla (C6.1): mreža vidžeta, upite računa jezgro. */
export const dashboard: Messages['dashboard'] = {
  label: 'Kontrolna tabla',
  add: 'Dodaj vidžet',
  refresh: 'Osveži brojeve',
  empty: {
    title: 'Prazna kontrolna tabla',
    hint: 'Dodajte vidžet: broj redova baze (ili jednog njenog prikaza), ili belešku.',
  },
  untitled: 'Bez naslova',
  widget: 'Vidžet {title}',
  edit: 'Izmeni',
  remove: 'Ukloni',
  removeTitle: 'Ukloniti vidžet „{title}”?',
  removeMessage: 'Nestaje samo vidžet: baza koju broji ostaje netaknuta.',
  move: 'Pomeri vidžet',
  resize: 'Promeni veličinu vidžeta',
  keyboardHint:
    'Izabrani vidžet: strelice ga pomeraju, Shift + strelice menjaju veličinu, Enter ga menja, Delete ga uklanja.',
  position: 'Kolona {x}, red {y}, {w} kolona na {h} redova',
  rows: { one: 'red', few: 'reda', other: 'redova' },
  outOf: { one: 'od {count} reda', few: 'od {count} reda', other: 'od {count} redova' },
  openBase: 'Otvori {title}',
  computing: 'Računanje…',
  newer: 'Vidžet iz novije verzije Inkoi-ja: čuva se kakav jeste.',
  types: {
    count: 'Broj redova',
    note: 'Beleška',
  },
  errors: {
    pageNotFound: 'Baza više ne postoji.',
    notDatabase: 'Ova stranica nije baza.',
    viewNotFound: 'Izabrani prikaz više ne postoji.',
    unsupportedQuery: 'Filter prikaza ne može da se izračuna (formula, relacija…).',
    unknownSource: 'Izvor nepoznat ovoj verziji.',
    failed: 'Računanje nije moguće.',
  },
  editor: {
    addTitle: 'Novi vidžet',
    editTitle: 'Izmeni vidžet',
    name: 'Naslov',
    namePlaceholder: 'Otvoreni zadaci',
    type: 'Vrsta vidžeta',
    base: 'Baza',
    chooseBase: 'Izaberite bazu',
    noBase: 'Nema baza u vašim stranicama: prvo napravite jednu.',
    view: 'Prikaz (njegovi filteri)',
    allRows: 'Svi redovi',
    ownFilters: {
      one: 'Ovaj vidžet ima i {count} sopstveni filter, zadržan.',
      few: 'Ovaj vidžet ima i {count} sopstvena filtera, zadržana.',
      other: 'Ovaj vidžet ima i {count} sopstvenih filtera, zadržanih.',
    },
    text: 'Tekst',
    save: 'Sačuvaj',
  },
};
