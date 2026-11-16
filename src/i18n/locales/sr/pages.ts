import type { Messages } from '../../index';

export const pages: Messages['pages'] = {
  copyOf: '{title} (kopija)',
  kinds: {
    document: { label: 'Dokument', description: 'Tekst, naslovi, liste, zadaci, proračuni' },
    notebook: { label: 'Rukom pisana sveska', description: 'Pisanje olovkom na papiru po izboru' },
    database: { label: 'Baza podataka', description: 'Tabela, kanban, kalendar, podsetnici' },
    spreadsheet: { label: 'Tabela proračuna', description: 'Ćelije, formule i grafikoni' },
    folder: { label: 'Fascikla', description: 'Grupisanje stranica' },
    diagram: { label: 'Dijagram', description: 'Organizacione šeme, tokovi, oblici i spojnice' },
    portfolio: {
      label: 'Portfolio',
      description: 'Slike, video snimci, linkovi i datoteke na jednom mestu',
    },
  },
};
