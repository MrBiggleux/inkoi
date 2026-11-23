import type { Messages } from '../../index';

export const writing: Messages['writing'] = {
  title: 'Writing',
  goalWords: 'Book goal (words)',
  dailyGoal: 'Daily goal (words)',
  none: 'None',
  ofGoal: '{words} words of {goal} ({percent}%)',
  bookWords: { one: '{n} word in the book', other: '{n} words in the book' },
  today: { one: '{n} word written today', other: '{n} words written today' },
  todayOfGoal: '{words} / {goal} words today',
  streak: { one: '{n}-day streak', other: '{n}-day streak' },
  best: 'best day: {n} words',
  chartLabel: 'Words written over the last {days} days: {words} in total',
  dayTitle: '{date}: {words} words',
  saveFailed: 'Goal not saved: {error}',
  docStats: '{words} · {signs} characters · {minutes} min read',
  words: { one: '{n} word', other: '{n} words' },
  widgetToday: { one: 'word written today', other: 'words written today' },
};
