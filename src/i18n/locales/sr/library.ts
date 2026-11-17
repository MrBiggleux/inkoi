import type { Messages } from '../../index';

export const library: Messages['library'] = {
  title: 'Biblioteka',
  open: 'Otvori',
  pin: 'Zakači u biblioteku',
  unpin: 'Otkači',
  pinned: 'Zakačeno',
  recents: 'Nedavno',
  all: 'Sve sveske · {count}',
  empty: 'Nema svezaka ove vrste.',
  emptyHint: 'Izaberi drugi filter ili napravi svesku dugmetom „Nova sveska“.',
  newNotebook: 'Nova sveska',
  mode: { covers: 'Korice', list: 'Lista' },
  sort: {
    label: 'Sortiraj biblioteku',
    prefix: 'Sortiraj: {sort}',
    recent: 'nedavno',
    title: 'naslov',
    kind: 'vrsta',
  },
  filters: {
    label: 'Filtriraj po vrsti',
    all: 'Sve',
    notebook: 'Sveske',
    document: 'Dokumenti',
    data: 'Baze i tabele',
    diagram: 'Dijagrami',
    portfolio: 'Portfoliji',
  },
};
