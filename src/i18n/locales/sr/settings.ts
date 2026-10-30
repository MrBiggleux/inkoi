import type { Messages } from '../../index';

export const settings: Messages['settings'] = {
  title: 'Podešavanja',
  sectionsLabel: 'Odeljci podešavanja',
  sections: {
    general: 'Opšte',
    appearance: 'Izgled',
    ai: 'Veštačka inteligencija',
    connectors: 'Konektori',
    sync: 'Sinhronizacija',
    data: 'Podaci',
  },
  general: {
    language: 'Jezik',
    languageHint: 'Jezik interfejsa, datuma i brojeva. Pri prvom pokretanju, jezik sistema.',
    partial: 'Prevod napreduje ekran po ekran: neki tekstovi su još na francuskom.',
  },
};
