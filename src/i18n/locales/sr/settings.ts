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
  ai: {
    providers: {
      local: 'Lokalni model',
      compatible: 'Kompatibilno sa OpenAI',
    },
    tiers: {
      fast: 'Brz i ekonomičan',
      balanced: 'Uravnotežen',
      capable: 'Najsposobniji',
    },
  },
  connectors: {
    localNetwork: 'Server u lokalnoj mreži',
    localNetworkHint:
      'Iz bezbednosnih razloga, Notylus pristupa samo javnom internetu. Uključite ovu opciju za Data Center u vašoj firmi (privatna adresa, VPN).',
    localNetworkSuggested: 'Ova adresa izgleda lokalno: opcija je verovatno potrebna.',
  },
};
