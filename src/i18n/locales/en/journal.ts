import type { Messages } from '../../index';

/** Journal (#110): panel and entry header. */
export const journal: Messages['journal'] = {
  title: 'Journal',
  today: 'Today',
  previousMonth: 'Previous month',
  nextMonth: 'Next month',
  calendar: 'Journal calendar',
  dayWritten: '{date}, entry written',
  dayEmpty: '{date}, no entry yet',
  onThisDay: 'On this day',
  onThisDayEmpty: 'Nothing on this date in past years.',
  yearsAgo: { one: '{count} year ago', other: '{count} years ago' },
  mood: {
    label: 'Mood',
    clear: 'Clear the mood',
    m1: 'Bad day',
    m2: 'Hard day',
    m3: 'Ordinary day',
    m4: 'Good day',
    m5: 'Great day',
  },
  weather: { label: 'Weather, typed by hand', placeholder: '54 °F, cloudy' },
  photo: 'Photo',
  drawing: 'Drawing',
  entry: 'Journal entry',
};
