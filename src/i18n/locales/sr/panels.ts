import type { Messages } from '../../index';

export const panels: Messages['panels'] = {
  pages: { title: 'Stranice' },
  tasks: { title: 'Zadaci' },
  outline: {
    title: 'Sadržaj',
    empty: 'U ovom dokumentu nema naslova. Dodaj ih sa „#“ na početku reda.',
    noDocument: 'Sadržaj prikazuje naslove otvorenog dokumenta.',
  },
  backlinks: {
    title: 'Povratne veze',
    empty: 'Nijedna stranica ne pominje ovu. Pomeni je negde sa „[[“.',
    noPage: 'Otvori stranicu da vidiš one koje je pominju.',
    loading: 'Traže se stranice koje pominju ovu…',
  },
  appearance: {
    title: 'Izgled',
    menu: 'Izgled…',
    noPage: 'Otvori stranicu, svesku ili fasciklu da izabereš njen izgled.',
    intro: 'Samo za „{title}“. Podešavanje ostavljeno na „Tema“ prati temu aplikacije.',
    theme: 'Tema',
    font: 'Font',
    paper: 'Papir',
    papers: { plain: 'Prazan', lined: 'Linije', dotted: 'Tačke', grid: 'Kvadratići' },
    paperNotebook: 'Stranice sveske zadržavaju svoj papir (meni Papir sveske).',
    accent: 'Akcenat',
    accents: {
      ink: 'Mastilo',
      terracotta: 'Terakota',
      plum: 'Šljiva',
      teal: 'Tirkizna',
      sage: 'Žalfija',
      berry: 'Malina',
    },
    width: 'Širina stranice',
    background: 'Pozadina',
    backgrounds: {
      cream: 'Krem',
      sand: 'Pesak',
      sage: 'Žalfija',
      sky: 'Nebo',
      rose: 'Ruža',
      lavender: 'Lavanda',
    },
    reset: 'Sve vrati na temu',
    contrast: 'Visok kontrast je uključen: akcenat i pozadina prate temu.',
  },
};
