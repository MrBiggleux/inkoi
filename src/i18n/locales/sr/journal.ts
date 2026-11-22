import type { Messages } from '../../index';

/** Dnevnik (#110): panel i zaglavlje unosa. */
export const journal: Messages['journal'] = {
  title: 'Dnevnik',
  today: 'Danas',
  previousMonth: 'Prethodni mesec',
  nextMonth: 'Sledeći mesec',
  calendar: 'Kalendar dnevnika',
  dayWritten: '{date}, unos napisan',
  dayEmpty: '{date}, još nema unosa',
  onThisDay: 'Na današnji dan',
  onThisDayEmpty: 'Ništa na ovaj datum prethodnih godina.',
  yearsAgo: {
    one: 'pre {count} godinu',
    few: 'pre {count} godine',
    other: 'pre {count} godina',
  },
  mood: {
    label: 'Raspoloženje',
    clear: 'Ukloni raspoloženje',
    m1: 'Loš dan',
    m2: 'Težak dan',
    m3: 'Običan dan',
    m4: 'Dobar dan',
    m5: 'Odličan dan',
  },
  weather: { label: 'Vreme, uneto ručno', placeholder: '12 °C, oblačno' },
  photo: 'Fotografija',
  drawing: 'Crtež',
  entry: 'Unos u dnevnik',
};
