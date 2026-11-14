import type { Messages } from '../../index';

export const database: Messages['database'] = {
  views: {
    table: 'Tabela',
    board: 'Kanban',
    calendar: 'Kalendar',
    timeline: 'Hronologija',
  },
  viewsIn: {
    table: 'tabeli',
    board: 'kanbanu',
    calendar: 'kalendaru',
    timeline: 'hronologiji',
  },
  timeline: {
    start: 'Početak',
    end: 'Kraj',
    progress: 'Napredak',
    group: 'Grupiši po',
    none: 'Bez',
    noEnd: 'Bez (prekretnice)',
    scale: 'Razmera',
    scales: { day: 'Dani', week: 'Nedelje', month: 'Meseci' },
    today: 'Danas',
    task: 'Zadatak',
    duration: 'Trajanje',
    days: { one: '{count} d', other: '{count} d' },
    milestone: 'Prekretnica',
    unscheduled: 'Za planiranje',
    schedule: 'Zakaži {title} za {date}',
    noGroup: 'Bez vrednosti',
    newTask: 'Novi zadatak',
    untitled: 'Bez naslova',
    week: 'N{number}',
    needDate:
      'Hronologija raspoređuje redove po svojstvu tipa „Datum” (početak), i drugom za kraj.',
    createDates: 'Napravi svojstva „Početak” i „Kraj”',
    barLabel: '{title}: od {start} do {end}, {progress} %',
    milestoneLabel: '{title}: prekretnica {start}',
    keyboardHint:
      'Strelice: pomeri za jedan dan · Shift + strelice: promeni kraj · Alt + strelice: promeni početak · Enter: otvori',
    tasks: { one: '{count} zadatak', few: '{count} zadatka', other: '{count} zadataka' },
  },
};
