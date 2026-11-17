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
};
