import type { Messages } from '../../index';

export const writing: Messages['writing'] = {
  title: 'Pisanje',
  goalWords: 'Cilj knjige (reči)',
  dailyGoal: 'Dnevni cilj (reči)',
  none: 'Nema',
  ofGoal: '{words} reči od {goal} ({percent} %)',
  bookWords: { one: '{n} reč u knjizi', few: '{n} reči u knjizi', other: '{n} reči u knjizi' },
  today: {
    one: '{n} reč napisana danas',
    few: '{n} reči napisane danas',
    other: '{n} reči napisano danas',
  },
  todayOfGoal: '{words} / {goal} reči danas',
  streak: { one: 'niz od {n} dana', few: 'niz od {n} dana', other: 'niz od {n} dana' },
  best: 'najbolji dan: {n} reči',
  chartLabel: 'Reči napisane u poslednjih {days} dana: ukupno {words}',
  dayTitle: '{date}: {words} reči',
  saveFailed: 'Cilj nije sačuvan: {error}',
  docStats: '{words} · {signs} znakova · {minutes} min čitanja',
  words: { one: '{n} reč', few: '{n} reči', other: '{n} reči' },
  widgetToday: {
    one: 'reč napisana danas',
    few: 'reči napisane danas',
    other: 'reči napisano danas',
  },
};
