import type { Messages } from '../../index';

export const common: Messages['common'] = {
  close: 'Zatvori',
  withShortcut: '{label} ({keys})',
  keys: {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
    enter: 'Enter',
    escape: 'Esc',
    tab: 'Tab',
    space: 'Razmak',
    delete: 'Del',
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
    click: 'klik',
    wheel: 'točkić',
  },
  labelled: '{label}: {value}',
  kit: {
    cancel: 'Otkaži',
    maximize: 'Uvećaj',
    restore: 'Vrati veličinu',
    resize: 'Prevucite za promenu veličine, dvostruki klik za podrazumevanu veličinu',
  },
  untitled: 'Bez naslova',
  justNow: 'upravo sada',
  days: {
    today: 'Danas',
    tomorrow: 'Sutra',
    yesterday: 'Juče',
    at: '{day} u {time}',
  },
  units: { b: 'B', kb: 'KB', mb: 'MB', gb: 'GB' },
  pages: { one: '{count} stranica', few: '{count} stranice', other: '{count} stranica' },
  corruptPage: {
    title: 'Nečitljiv sadržaj',
    body: 'Sadržaj ove stranice nije mogao da se pročita. Sklonjen je takav kakav je, ništa nije obrisano, i nalazi se u izvozima (quarantine.json). Naslov, ikona i podstranice ostaju upotrebljivi.',
    reset: 'Počni ispočetka od prazne stranice',
    resetConfirm:
      'Stranica će početi od praznog sadržaja. Original ostaje sačuvan zasebno i neće biti obrisan.',
    failed: 'Stranica nije mogla da se otvori',
  },
  attachments: { one: '{count} prilog', few: '{count} priloga', other: '{count} priloga' },
};
