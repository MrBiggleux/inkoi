import type { Messages } from '../../index';

export const googleCalendar: Messages['googleCalendar'] = {
  guide: {
    summary: 'Napravite svoj Google ID klijenta (jednom, oko 5 minuta)',
    intro:
      'Inkoi ne prolazi ni kroz jedan server: povezuje se sa Googleom pomoću ID-ja koji pripada vama, napravljenog u vašem sopstvenom Google Cloud projektu (besplatno).',
    projectLink: 'Napravite projekat',
    projectAfter: ' u Google Cloud konzoli (naziv po želji, na primer „Inkoi”).',
    apiBefore: 'U tom projektu ',
    apiLink: 'uključite Google Calendar API',
    apiAfter: '.',
    consentLink: 'Podesite ekran za saglasnost',
    consentMiddle: ': tip korisnika „Spoljni”, vaša adresa kao adresa za podršku. Zatim u odeljku ',
    audienceLink: 'Audience',
    audienceAfter: ' dodajte među test korisnike adresu svakog Google naloga koji povezujete.',
    clientLink: 'Napravite OAuth klijent',
    clientMiddle: ' tipa ',
    clientType: 'Desktop aplikacija',
    clientAfter: '.',
    copy: 'Kopirajte ID klijenta i tajnu klijenta ispod.',
    testing:
      'Dok je aplikacija „U testiranju”, mogu se prijaviti samo nalozi dodati među test korisnike, a Google traži ponovnu prijavu svakih 7 dana. Da biste to izbegli, objavite je (Audience → „Objavi aplikaciju”): Google će tada pri prijavi prikazati „Aplikacija nije verifikovana”; to je vaš sopstveni projekat, možete nastaviti („Napredno”). Traži se samo čitanje kalendara.',
  },
  account: {
    title: 'Google nalozi',
    connected: 'Nalog {account} je povezan sa Google Kalendarom',
    disconnectTitle: 'Prekinuti vezu sa nalogom {account}?',
    disconnectMessage:
      'Pristup ovog naloga se opoziva kod Googlea, a događaji njegovih kalendara sačuvani za čitanje van mreže se brišu. Ostali nalozi i iCal adrese ostaju.',
    disconnect: 'Prekini vezu',
    disconnectLabel: 'Prekini vezu sa nalogom {account}',
    disconnectMessageNoToken:
      'Ovaj nalog se zaboravlja, a događaji njegovih kalendara sačuvani za čitanje van mreže se brišu. Ostali nalozi i iCal adrese ostaju.',
    notRevoked:
      'Nalog je zaboravljen, ali Google nije bio dostupan: uklonite pristup u svom Google nalogu (Bezbednost → Aplikacije trećih strana).',
    notRevokedNoToken:
      'Nalog je zaboravljen, ali njegov token nije mogao da se pročita iz priveska ključeva: pristup nije opozvan. Ako još postoji, uklonite ga u svom Google nalogu (Bezbednost → Aplikacije trećih strana).',
    connectedAccount: 'Povezan nalog',
    readOnly: 'Samo čitanje kalendara · token se čuva u privesku ključeva sistema',
    reconnectTag: 'Ponovo povezati',
    reconnectHint:
      'Pristup je uklonjen ili je istekao kod Googlea. Označeni kalendari su sačuvani; ostali nalozi nastavljaju.',
    unreadableHint:
      'Token nije moguće pročitati iz priveska ključeva sistema. Ponovo pokrenite Inkoi kada privezak bude dostupan ili ponovo povežite ovaj nalog. Označeni kalendari su sačuvani.',
    reconnect: 'Poveži ponovo',
    reconnectLabel: 'Ponovo poveži nalog {account}',
    reconnectNotice:
      'Google Kalendar: nalog {account} treba ponovo povezati (Podešavanja → Konektori). Ostali nalozi nastavljaju.',
    calendars: 'Kalendari naloga {account}',
    reload: 'Ponovo učitaj listu kalendara',
    reloadLabel: 'Ponovo učitaj listu kalendara naloga {account}',
    primary: 'glavni',
    alsoIn: 'takođe u nalogu {account}',
    add: 'Dodaj nalog',
    testUsersBefore:
      'Google je odbio pristup? Ako je vaš projekat „U testiranju”, dodajte ovaj nalog u odeljku ',
    testUsersAfter: ' → test korisnici.',
    clientId: 'ID klijenta',
    clientSecret: 'Tajna klijenta',
    secretSaved: 'Sačuvano — ostavite prazno da je zadržite',
    secretHint:
      'Čuvaju se u privesku ključeva sistema, nikad u fajlu. Google traži tajnu klijenta čak i od desktop aplikacija; prijava je dodatno zaštićena PKCE-om.',
    waiting: 'Završite prijavu u svom pregledaču…',
    saveClientFirst: 'Prvo sačuvajte ID klijenta',
    connect: 'Prijavi se na Google',
  },
  feeds: {
    title: 'Bez naloga: tajna iCal adresa',
    hint: 'U Google Kalendaru: Podešavanja → izaberite kalendar → „Integrisanje kalendara” → „Tajna adresa u iCal formatu”. Samo za čitanje; adresa se čuva u privesku ključeva, kao lozinka.',
    removeTitle: 'Ukloniti kalendar {name}?',
    removeMessage: 'Njegovi događaji nestaju iz kalendara i podsetnika.',
    remove: 'Ukloni',
    removeLabel: 'Ukloni {name}',
    secretAddress: 'Tajna iCal adresa · calendar.google.com',
    url: 'Tajna adresa u iCal formatu',
    name: 'Prikazani naziv',
    namePlaceholder: 'Porodični kalendar',
    add: 'Dodaj iCal adresu',
  },
  watch: {
    title: 'Sinhronizacija',
    background: 'Sinhronizuj u pozadini',
    backgroundHint:
      'Jedan zahtev po kalendaru, samo za izmene. Pauzirano van mreže i kad je prozor sakriven; događaji ostaju čitljivi van mreže.',
    backgroundLabel: 'Sinhronizuj Google Kalendar u pozadini',
    frequencyLabel: 'Učestalost sinhronizacije',
    reminders: 'Podsetnici za događaje',
    remindersHint:
      'Podsetnici tipa „obaveštenje” za svaki događaj (inače oni iz kalendara), jednom, dok je aplikacija otvorena.',
    remindersLabel: 'Podsetnici za događaje iz Google Kalendara',
    agenda: 'U panelu Zadaci i podsetnici',
    agendaHint: 'Događaji za danas i narednih 7 dana, pored zadataka.',
    agendaLabel: 'Događaji iz Google Kalendara u panelu Zadaci i podsetnici',
    lastSync: 'Poslednja sinhronizacija {when}',
    notSynced: 'Još nije sinhronizovano.',
    syncNow: 'Sinhronizuj sada',
  },
  event: {
    until: 'Do {day}',
    allDay: 'Ceo dan',
    untilTime: 'Do {time}',
    today: 'danas',
    now: 'sada',
    inMinutes: { one: 'za {count} minut', few: 'za {count} minuta', other: 'za {count} minuta' },
    at: 'u {time}',
    dayAt: '{day} u {time}',
  },
  buckets: {
    today: 'Danas',
    tomorrow: 'Sutra',
    week: 'U narednih 7 dana',
  },
};
