import type { Messages } from '../../index';

/** Lična početna strana (#88). */
export const home: Messages['home'] = {
  title: 'Početna',
  greeting: {
    night: 'Laku noć.',
    morning: 'Dobro jutro.',
    afternoon: 'Dobar dan.',
    evening: 'Dobro veče.',
  },
  customize: 'Prilagodi početnu',
  done: 'Gotovo',
  dailyPage: 'Stranica dana',
  empty: 'Početna je prazna.',
  emptyHint: 'Prilagodi je da dodaš vidžete.',
  add: 'Dodaj vidžet',
  remove: 'Ukloni „{name}“',
  handle: 'Premesti „{name}“',
  handleTip: 'Prevuci da pomeriš · Shift + strelice za veličinu',
  /** Veličina vidžeta (ručica u uglu, pokazivačem ili strelicama). */
  resize: 'Promeni veličinu „{name}“',
  size: {
    columns: { one: '{count} kolona', few: '{count} kolone', other: '{count} kolona' },
    rows: { one: '{count} red', few: '{count} reda', other: '{count} redova' },
    value: '{columns} puta {rows}',
    changed: '„{name}“: {size}.',
    cancelled: 'Veličina „{name}“ nije promenjena.',
    narrow: 'Na uskom ekranu veličina vidžeta se ne menja: važi za široke ekrane.',
  },
  /** Birač vidžeta: grupe i kratak opis ispod svakog naziva. */
  groups: { journal: 'Dnevnik', work: 'Posao', pages: 'Stranice' },
  descriptions: {
    today: 'Prvi redovi današnje stranice, ili način da je započneš.',
    quote: 'Citat iz javnog domena, svakog dana novi.',
    tasks: 'Zakasneli i današnji zadaci, za čekiranje na licu mesta.',
    recents: 'Nedavno otvorene stranice, kao hrbati knjiga.',
    pinned: 'Zakačene stranice, na jedan klik.',
    jira: 'Jira tiketi koji su ti dodeljeni.',
    onThisDay: 'Zapis iz dnevnika napisan ovog dana prethodnih godina.',
    writing: 'Reči napisane danas, niz dana i ciljevi.',
  },
  widgets: {
    today: 'Stranica dana',
    quote: 'Citat dana',
    tasks: 'Danas',
    recents: 'Nedavno',
    pinned: 'Prikačeno',
    jira: 'Moji Jira tiketi',
    onThisDay: 'Pre godinu dana',
    writing: 'Današnje pisanje',
  },
  onThisDay: {
    empty:
      'Ništa na ovaj datum prethodnih godina. Današnja stranica dana pojaviće se ovde za godinu dana.',
    open: 'Otvori unos od {date}',
  },
  today: {
    empty: 'Danas još nema stranice.',
    write: 'Napiši stranicu dana',
    open: 'Otvori stranicu dana',
  },
  tasks: {
    empty: 'Za danas ništa nije planirano.',
    overdue: 'kasni',
    all: 'Svi zadaci',
  },
  recents: { empty: 'Ovde će se pojaviti stranice koje otvaraš.' },
  pinned: { empty: 'Prikači stranicu (meni stranice) da je nađeš ovde.' },
  jira: {
    notReady: 'Podesite Jiru (sa nalogom) da biste ovde videli tikete koji su vam dodeljeni.',
    configure: 'Podesi Jiru',
    empty: 'Nijedan tiket vam nije dodeljen.',
    loading: 'Učitavanje tiketa…',
    overdue: 'kasni · {date}',
    all: 'Prikaži sve u Jiri',
    refresh: 'Osveži',
  },
  quotes: {
    q1: { text: 'Pisati znači govoriti a da te niko ne prekida.', author: 'Žil Renar' },
    q2: { text: 'Ne slikam biće, slikam prolaženje.', author: 'Montenj' },
    q3: { text: 'Srce ima svoje razloge koje razum ne poznaje.', author: 'Blez Paskal' },
    q4: { text: 'Treba obrađivati svoj vrt.', author: 'Volter' },
    q5: { text: 'Što se dobro zamisli, jasno se i kaže.', author: 'Nikola Boalo' },
    q6: {
      text: 'Nije da imamo malo vremena, nego da ga mnogo gubimo.',
      author: 'Seneka',
    },
    q7: { text: 'Ne vredi trčati; treba krenuti na vreme.', author: 'Žan de La Fonten' },
    q8: { text: 'Niko ne ulazi dvaput u istu reku.', author: 'Heraklit' },
    q9: { text: 'Putovanje od hiljadu milja počinje jednim korakom.', author: 'Lao Ce' },
  },
  dnd: {
    instructions:
      'Da premestiš vidžet, pritisni razmaknicu ili Enter, pa koristi strelice. Razmaknica ili Enter ga spušta, Escape otkazuje. Shift + strelice menjaju njegovu veličinu.',
    picked: '„{name}“ je podignut.',
    over: '„{name}“ je na mestu {position} od {count}.',
    dropped: '„{name}“ je spušten na mesto {position} od {count}.',
    cancelled: 'Premeštanje „{name}“ je otkazano.',
  },
  settings: {
    startup: 'Prikaži početnu pri pokretanju',
    startupHint: 'U suprotnom, Inkoi ponovo otvara poslednju stranicu.',
  },
};
