import type { Messages } from '../../index';

export const sync: Messages['sync'] = {
  title: 'Sinhronizacija',
  unavailable:
    'Sinhronizacija između uređaja ide preko fascikle na vašem računaru (OneDrive, Google Drive, NAS…): dostupna je u desktop aplikaciji.',
  secret: {
    show: 'Prikaži',
    hide: 'Sakrij',
  },
  strength: {
    tooShortMin: 'Prekratka (najmanje {min} znakova)',
    tooShort: 'Prekratka',
    fair: 'Osrednja',
    good: 'Dobra',
    veryGood: 'Vrlo dobra',
    excellent: 'Odlična',
  },
  setup: {
    title: 'Sinhronizujte svoje uređaje',
    intro:
      'Inkoi smešta vaše stranice u fasciklu koju već sinhronizujete. Sve se šifruje na ovom uređaju pre upisa: servis za skladištenje vidi samo nečitljive fajlove.',
    oneDriveAlt: 'ili Google Drive za računar',
    nasAlt: 'deljena mrežna fascikla, Synology Drive, Syncthing…',
    folderStep: '1. Fascikla',
    existingVault: 'Postojeći sef: unesite njegovu tajnu frazu',
    newVault: 'Ovde će biti napravljen novi sef',
    noVaultYet: 'Ovde za sada nema sefa',
    change: 'Promeni',
    folderHint:
      'Na prvom uređaju izaberite, na primer, svoju OneDrive fasciklu: u njoj će biti napravljena potfascikla „Inkoi”. Na sledećim uređajima izaberite istu fasciklu.',
    chooseFolder: 'Izaberi fasciklu…',
    passphraseStep: '2. Tajna fraza sefa',
    joinStep: '2. Pridruživanje sefu',
    passphraseHint:
      'Fraza od više reči je istovremeno jaka i laka za pamćenje („tavan limun bicikl oluja”).',
    passphraseMin: 'Tajna fraza (najmanje {min} znakova)',
    confirmation: 'Potvrda',
    mismatch: 'Dva unosa se razlikuju.',
    warning:
      'Zapišite je na sigurnom mestu. Nikada se ne čuva u fascikli: bez nje niko (ni vi) neće moći ponovo da pročita sef.',
    localPages: 'Stranice na ovom uređaju',
    merge: 'Spoji',
    mergeHint: 'Stranice sa ovog uređaja dodaju se onima iz sefa.',
    replace: 'Preuzmi sef',
    replaceHint:
      'Ovaj uređaj preuzima stranice i prostore iz sefa; njegovi se ne šalju sefu. Idealno za polazak od kopije sa drugog računara.',
    replaceSafety:
      'Pre pridruživanja Inkoi čuva kopiju baze ovog uređaja (fascikla „backups” u podacima aplikacije). Njegove stranice zatim idu u korpu, odakle se mogu vratiti; njegovi prostori ustupaju mesto prostorima iz sefa.',
    emptyVault:
      'Nijedan uređaj još nije objavio stranicu u ovom sefu: proverite da li je kopija fascikle potpuna pre preuzimanja sefa.',
    modeLabel: 'Ova fascikla',
    modeCreate: 'Napravi sef',
    modeCreateHint: 'Prvi uređaj: vaše stranice postaju polazna tačka za sledeće.',
    modeJoin: 'Pridruži se sefu',
    modeJoinHint: 'Drugi uređaj je već napravio sef u ovoj fascikli.',
    notYet:
      'Ovde još nema sefa. Proverite da li ste izabrali istu fasciklu kao na drugom uređaju ili sačekajte da alat za sinhronizaciju (QSync, OneDrive…) završi kopiranje fascikle „Inkoi”. Drugi sef se ne pravi.',
    recheck: 'Proveri ponovo',
    preparing: 'Priprema ključa…',
    create: 'Napravi sef i sinhronizuj',
    join: 'Pridruži se i sinhronizuj',
  },
  /** Kopije u sukobu koje je alat za sinhronizaciju ostavio u sefu (#171). */
  foreign: {
    title: {
      one: '{count} fajl koji ne pripada sefu',
      few: '{count} fajla koja ne pripadaju sefu',
      other: '{count} fajlova koji ne pripadaju sefu',
    },
    hint: 'Verovatno kopije u sukobu koje je napravio alat za sinhronizaciju (QSync, OneDrive, Syncthing…). Inkoi ih zanemaruje i ništa se ne gubi; možete ih obrisati. Ako se ponovo pojave, proverite podešavanja alata (jedna sinhronizovana fascikla, bez ručnog kopiranja).',
    more: { one: 'i još {count}', few: 'i još {count}', other: 'i još {count}' },
    recheck: 'Proveri fasciklu',
  },
  passphrase: 'Tajna fraza',
  deviceName: 'Naziv ovog uređaja',
  deviceNameHint: 'Prikazuje se na vašim drugim uređajima.',
  remember: 'Zapamti ključ na ovom uređaju',
  rememberHint: 'U privesku ključeva sistema: bez ponovnog unosa fraze pri pokretanju.',
  rememberHintShort: 'U privesku ključeva sistema.',
  rememberSwitch: 'Zapamti ključ',
  unlock: {
    hint: 'Unesite tajnu frazu da biste nastavili sinhronizaciju.',
    action: 'Otključaj',
  },
  phase: {
    unavailable: 'Nedostupna',
    off: 'Isključena',
    locked: 'Sef je zaključan',
    idle: 'Ažurno',
    syncing: 'Sinhronizacija…',
    error: 'Sinhronizacija nije uspela',
  },
  lastSync: 'Poslednja sinhronizacija {when}',
  firstPending: 'Prva sinhronizacija na čekanju',
  syncNow: 'Sinhronizuj',
  stats: {
    sent: { one: 'poslata', few: 'poslate', other: 'poslatih' },
    received: { one: 'primljena', few: 'primljene', other: 'primljenih' },
    attachments: { one: 'prilog', few: 'priloga', other: 'priloga' },
    conflicts: { one: 'sukob', few: 'sukoba', other: 'sukoba' },
    newer: {
      one: 'stavka iz novije verzije Inkoija: ažurirajte Inkoi da biste je primili',
      few: 'stavke iz novije verzije Inkoija: ažurirajte Inkoi da biste ih primili',
      other: 'stavki iz novije verzije Inkoija: ažurirajte Inkoi da biste ih primili',
    },
    unremoved: {
      one: 'uklonjen prilog čija kopija u sefu nije mogla da se obriše: novi pokušaj pri sledećoj sinhronizaciji',
      few: 'uklonjena priloga čija kopija u sefu nije mogla da se obriše: novi pokušaj pri sledećoj sinhronizaciji',
      other:
        'uklonjenih priloga čija kopija u sefu nije mogla da se obriše: novi pokušaj pri sledećoj sinhronizaciji',
    },
  },
  devices: 'Povezani uređaji',
  thisDevice: 'ovaj uređaj',
  settings: 'Podešavanja',
  auto: 'Automatska sinhronizacija',
  autoHint: 'Pri pokretanju, svakog minuta i ubrzo posle vaših izmena.',
  vault: 'Sef',
  encryption:
    'Šifrovano s kraja na kraj: XChaCha20-Poly1305, ključ izveden iz vaše fraze pomoću Argon2id.',
  conflictHint:
    'Dokument izmenjen na dva uređaja spaja obe izmene, blok po blok. Ostale stranice zadržavaju najnoviju verziju; druga se čuva u kopiji „(version en conflit)”.',
  disconnect: 'Prekini vezu ovog uređaja',
  disconnectConfirm: 'Potvrdi prekid veze',
  disconnectHint:
    'Stranice ostaju na ovom uređaju i u fascikli; ključ se uklanja iz priveska ključeva.',
  indicator: {
    syncing: 'Sinhronizacija u toku…',
    locked: 'Sef je zaključan: kliknite da ga otključate',
    error: 'Sinhronizacija nije uspela: {error}',
    synced: 'Sinhronizovano {when}',
  },
  toast: {
    untitled: 'Bez naslova',
    conflictCopy:
      '„{title}” je izmenjena na dva uređaja: zadržana je najnovija verzija, druga je u kopiji.',
    conflict: '„{title}” je izmenjena na dva uređaja: zadržana je najnovija verzija.',
    viewCopy: 'Prikaži kopiju',
    sent: {
      one: '{count} stranica poslata',
      few: '{count} stranice poslate',
      other: '{count} stranica poslato',
    },
    received: {
      one: '{count} stranica primljena',
      few: '{count} stranice primljene',
      other: '{count} stranica primljeno',
    },
    deleted: {
      one: '{count} stranica obrisana',
      few: '{count} stranice obrisane',
      other: '{count} stranica obrisano',
    },
    done: 'Sinhronizovano: {parts}.',
    upToDate: 'Već je ažurno.',
    migrated:
      'Sef je ažuriran: dokumenti menjani na više uređaja sada se spajaju blok po blok. Ažurirajte Inkoi na ostalim uređajima da biste nastavili sa sinhronizacijom.',
  },
};
