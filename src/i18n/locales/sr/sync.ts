import type { Messages } from '../../index';

export const sync: Messages['sync'] = {
  title: 'Sinhronizacija',
  demo: 'Demo: sinhronizacija je simulirana, nijedna fascikla se ne čita niti menja.',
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
    folderStep: '1. Sef i fascikla',
    existingVault: 'Sef je pronađen ovde: unesite njegovu tajnu frazu da biste mu se pridružili',
    newVault: 'Ovde će biti napravljen novi sef',
    noVaultYet: 'Ovde za sada nema sefa',
    change: 'Promeni',
    folderCreate:
      'Na primer, vaša OneDrive fascikla: u njoj će biti napravljena potfascikla „Inkoi”.',
    folderJoin: 'Ista fascikla kao na vašem drugom uređaju.',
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
    modeLabel: 'Napravi sef ili mu se pridruži',
    modeCreate: 'Napravi sef',
    modeCreateHint: 'Prvi uređaj: vaše stranice postaju polazna tačka za sledeće.',
    modeJoin: 'Pridruži se sefu',
    modeJoinHint: 'Drugi uređaj je već napravio sef: ovaj se povezuje sa njim.',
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
    unhealed: {
      one: 'dokument čiji dnevnik sa ovog uređaja nije mogao da se popravi: novi pokušaj pri sledećoj sinhronizaciji',
      few: 'dokumenta čiji dnevnik sa ovog uređaja nije mogao da se popravi: novi pokušaj pri sledećoj sinhronizaciji',
      other:
        'dokumenata čiji dnevnik sa ovog uređaja nije mogao da se popravi: novi pokušaj pri sledećoj sinhronizaciji',
    },
    unreadable: {
      one: 'nečitljiva datoteka: ponovo se čita pri sledećoj sinhronizaciji',
      few: 'nečitljive datoteke: ponovo se čitaju pri sledećoj sinhronizaciji',
      other: 'nečitljivih datoteka: ponovo se čitaju pri sledećoj sinhronizaciji',
    },
    notDownloaded: {
      one: 'datoteka iz sefa još nije na ovom uređaju',
      few: 'datoteke iz sefa još nisu na ovom uređaju',
      other: 'datoteka iz sefa još nije na ovom uređaju',
    },
  },
  notDownloaded: {
    title: 'Sef još nije ceo na ovom uređaju',
    hint: 'Vaš alat za sinhronizaciju napravio je ove datoteke u punoj veličini, bez preuzimanja sadržaja. Ništa nije izgubljeno: Inkoi će ih pročitati čim stignu. Podesite alat da celu fasciklu sefa čuva na ovom uređaju (uvek zadrži, bez datoteka „na zahtev”).',
  },
  devices: 'Povezani uređaji',
  thisDevice: 'ovaj uređaj',
  unreadDevice: {
    name: 'Uređaj {id}',
    state: 'još nije pročitan',
    hint: 'Prisutan je u sefu; njegova datoteka uređaja još ne može da se pročita na ovom uređaju.',
  },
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
  /** Odeljak „Sef”: kada služi svako dugme iz `relocate`, i prekid veze. */
  actions: {
    change: 'Sef je već na drugom mestu',
    changeHint: 'Povezuje ovaj uređaj sa fasciklom u kojoj se sef sada nalazi.',
    move: 'Prenesi sef',
    moveHint: 'Kopira ga u drugu fasciklu, a zatim povezuje ovaj uređaj sa njom.',
    copy: 'Sačuvaj kopiju',
    copyHint: 'Na USB memoriji, disku… Fascikla za sinhronizaciju se ne menja.',
    leave: 'Pridruži se drugom sefu ili prekini',
    leaveHint:
      'Da biste se pridružili drugom, prvo prekinite vezu ovog uređaja, zatim izaberite „Pridruži se sefu”.',
  },
  /** Premeštanje ili kopiranje sefa (M2.5, `RelocateVault.tsx`). */
  relocate: {
    move: 'Premesti sef…',
    copy: 'Kopiraj sef…',
    change: 'Promeni fasciklu…',
    moveTitle: 'Premeštanje sefa',
    copyTitle: 'Kopiranje sefa',
    changeTitle: 'Promena fascikle',
    moveIntro:
      'Sef se kopira u izabranu fasciklu, kopija se proverava, a zatim se ovaj uređaj povezuje sa njom: isti sef, ista tajna fraza, ništa se ne šalje ponovo. Ako fascikla već sadrži ovaj sef, dopunjava se iz trenutne fascikle, a zatim se uređaj povezuje sa njom. Stara fascikla ostaje na mestu.',
    copyIntro:
      'Proverena kopija sefa, na USB memoriji, spoljnom disku ili mrežnom deljenju. Fascikla za sinhronizaciju se ne menja.',
    copyContains:
      'Kopija je šifrovana kao i sef: čita se pomoću tajne fraze, na bilo kom računaru, preko „Pridruži se sefu“ pa „Preuzmi sef“. Ne sadrži podešavanja ovog uređaja ni neimenovane verzije stranica: za potpunu arhivu koristite „Izvezi sve moje podatke“ (Podešavanja › Podaci).',
    changeIntro:
      'Sef je promenio mesto: izaberite fasciklu u kojoj se sada nalazi. Ovaj uređaj se povezuje sa njom pod istim imenom; ponovo šalje samo ono što ovoj fascikli nedostaje.',
    noFolder: 'Nijedna fascikla nije izabrana',
    choose: 'Izaberi fasciklu…',
    chooseAnother: 'Promeni',
    state: {
      free: 'Slobodna fascikla: sef će biti kopiran ovde',
      sameVault:
        'Ova fascikla već sadrži ovaj sef: uređaj će biti povezan sa njom i ponovo će poslati ono što joj nedostaje',
      sameVaultComplete:
        'Ova fascikla već sadrži ovaj sef: biće dopunjena iz trenutne fascikle, a zatim će uređaj biti povezan sa njom',
      sameVaultCopy:
        'Ova fascikla već sadrži kopiju ovog sefa: izaberite drugu, ili je prvo uklonite',
      otherVault: 'Ova fascikla sadrži drugi sef: izaberite drugu',
      otherVaultJoin:
        'Ova fascikla sadrži drugi sef. Da biste mu se pridružili, prvo prekinite vezu ovog uređaja, zatim izaberite „Pridruži se sefu”',
      occupied: 'Ova fascikla već sadrži druge datoteke: izaberite praznu fasciklu',
      current: 'Ovo je već fascikla sefa',
      notHere:
        'Ovaj sef nije u ovoj fascikli. Da biste ga tamo preneli, koristite „Premesti sef…”; ako ga alat za sinhronizaciju upravo kopira, sačekajte da završi',
      notYet:
        'Ovde za sada nema sefa: proverite fasciklu ili sačekajte da alat za sinhronizaciju završi kopiranje',
    },
    recheck: 'Proveri ponovo',
    passphraseHint: 'Sef je zaključan na ovom uređaju: unesite njegovu tajnu frazu.',
    startMove: 'Kopiraj i poveži ovaj uređaj',
    startRelink: 'Poveži ovaj uređaj',
    startCopy: 'Kopiraj sef',
    preparing: 'Priprema…',
    progress: '{done} od {total} datoteka ({size})',
    progressLabel: 'Napredak kopiranja',
    verifying: 'Provera kopije…',
    cancel: 'Otkaži',
    cancelling: 'Otkazivanje…',
    doneMove: {
      one: 'Sef je premešten: {count} datoteka kopirana i proverena ({size}). Ovaj uređaj sada sinhronizuje u novoj fascikli.',
      few: 'Sef je premešten: {count} datoteke kopirane i proverene ({size}). Ovaj uređaj sada sinhronizuje u novoj fascikli.',
      other:
        'Sef je premešten: {count} datoteka kopirano i provereno ({size}). Ovaj uređaj sada sinhronizuje u novoj fascikli.',
    },
    doneCopy: {
      one: 'Proverena kopija: {count} datoteka ({size}).',
      few: 'Proverena kopija: {count} datoteke ({size}).',
      other: 'Proverena kopija: {count} datoteka ({size}).',
    },
    doneRelink: 'Ovaj uređaj sada sinhronizuje u ovoj fascikli.',
    carried: {
      one: '{count} datoteka koju ova fascikla nije imala, ili je imala u starijoj verziji, dodata je iz prethodne fascikle i proverena ({size}).',
      few: '{count} datoteke koje ova fascikla nije imala, ili ih je imala u starijoj verziji, dodate su iz prethodne fascikle i proverene ({size}).',
      other:
        '{count} datoteka koje ova fascikla nije imala, ili ih je imala u starijoj verziji, dodato je iz prethodne fascikle i provereno ({size}).',
    },
    sourceMissing: 'Stara fascikla više nije dostupna: ništa nije moglo da se preuzme iz nje.',
    unreadable: {
      one: '{count} datoteka iz stare fascikle nije mogla da se pročita: ostavljena je po strani.',
      few: '{count} datoteke iz stare fascikle nisu mogle da se pročitaju: ostavljene su po strani.',
      other:
        '{count} datoteka iz stare fascikle nije moglo da se pročita: ostavljene su po strani.',
    },
    notDownloaded: {
      one: '{count} datoteka iz sefa još nije na ovom uređaju: Inkoi je nije ni kopirao ni zamenio, i pročitaće je čim stigne.',
      few: '{count} datoteke iz sefa još nisu na ovom uređaju: Inkoi ih nije ni kopirao ni zamenio, i pročitaće ih čim stignu.',
      other:
        '{count} datoteka iz sefa još nije na ovom uređaju: Inkoi ih nije ni kopirao ni zamenio, i pročitaće ih čim stignu.',
    },
    pendingPages: {
      one: '{count} stranica čeka verziju koju ova fascikla još nije do kraja primila: biće ponovo poslata, ako bude potrebno, tek kada ta verzija stigne.',
      few: '{count} stranice čekaju verziju koju ova fascikla još nije do kraja primila: biće ponovo poslate, ako bude potrebno, tek kada te verzije stignu.',
      other:
        '{count} stranica čeka verziju koju ova fascikla još nije do kraja primila: biće ponovo poslate, ako bude potrebno, tek kada te verzije stignu.',
    },
    refreshFailed:
      'Stranice izmenjene u staroj fascikli nisu mogle ponovo da se učitaju na ekranu ({error}): ponovo ih otvorite da biste videli najnoviju verziju.',
    journalDamaged: {
      one: '{count} datoteka dnevnika u novoj fascikli je oštećena: Inkoi je ne zamenjuje. Ono što ovaj uređaj zna o njoj biće ponovo poslato pri sledećoj sinhronizaciji.',
      few: '{count} datoteke dnevnika u novoj fascikli su oštećene: Inkoi ih ne zamenjuje. Ono što ovaj uređaj zna o njima biće ponovo poslato pri sledećoj sinhronizaciji.',
      other:
        '{count} datoteka dnevnika u novoj fascikli je oštećeno: Inkoi ih ne zamenjuje. Ono što ovaj uređaj zna o njima biće ponovo poslato pri sledećoj sinhronizaciji.',
    },
    journalGaps: {
      one: '{count} dnevnik iz stare fascikle staje kod datoteke koja nedostaje: ono što sledi nije moglo da se pročita, a stara fascikla ne može da se obriše dok se ta datoteka ne vrati.',
      few: '{count} dnevnika iz stare fascikle staju kod datoteke koja nedostaje: ono što sledi nije moglo da se pročita, a stara fascikla ne može da se obriše dok se te datoteke ne vrate.',
      other:
        '{count} dnevnika iz stare fascikle staje kod datoteke koja nedostaje: ono što sledi nije moglo da se pročita, a stara fascikla ne može da se obriše dok se te datoteke ne vrate.',
    },
    journalNewer: {
      one: '{count} dnevnik iz stare fascikle sadrži izmene novije verzije Inkoija: nisu mogle da se pročitaju. Ažurirajte Inkoi.',
      few: '{count} dnevnika iz stare fascikle sadrže izmene novije verzije Inkoija: nisu mogle da se pročitaju. Ažurirajte Inkoi.',
      other:
        '{count} dnevnika iz stare fascikle sadrži izmene novije verzije Inkoija: nisu mogle da se pročitaju. Ažurirajte Inkoi.',
    },
    republish: {
      one: 'Ova fascikla nema sve što je ovaj uređaj objavio: {count} stranica ili dokument biće ponovo poslat pri sledećoj sinhronizaciji.',
      few: 'Ova fascikla nema sve što je ovaj uređaj objavio: {count} stranice ili dokumenta biće ponovo poslata pri sledećoj sinhronizaciji.',
      other:
        'Ova fascikla nema sve što je ovaj uređaj objavio: {count} stranica ili dokumenata biće ponovo poslato pri sledećoj sinhronizaciji.',
    },
    nothingToSend:
      'Ova fascikla već ima sve što je ovaj uređaj objavio: nema šta da se ponovo šalje.',
    otherDevices:
      'Na ostalim uređajima otvorite Podešavanja › Sinhronizacija, zatim „Promeni fasciklu…“, i izaberite novu fasciklu: povezuju se sa njom pod istim imenom.',
  },
  /** Sef više nije u fascikli za sinhronizaciju (premešten sa drugog uređaja). */
  moved: {
    title: 'Sef više nije u ovoj fascikli',
    hint: 'Ako disk nije povezan, povežite ga ponovo. Ako je sef premešten sa drugog uređaja, povežite ovaj sa novom fasciklom, bez pravljenja novog sefa.',
  },
  /** Stara fascikla sefa, ostavljena na mestu posle premeštanja. */
  oldFolder: {
    title: 'Stara fascikla sefa je ostala na mestu',
    hint: 'Zadržite je dok ostali uređaji ne promene fasciklu. Inkoi je briše samo ako ne sadrži ništa više od nove.',
    remove: 'Obriši staru fasciklu',
    keep: 'Zadrži je',
    confirmTitle: 'Obrisati staru fasciklu sefa?',
    confirmMessage:
      'Datoteke sefa biće trajno obrisane iz „{folder}“. Sef ostaje netaknut u novoj fascikli.',
    removed: 'Stara fascikla sefa je obrisana.',
    removedRepaired: {
      one: 'Stara fascikla sefa je obrisana. {count} oštećeni prilog iz nove fascikle je prvo popravljen.',
      few: 'Stara fascikla sefa je obrisana. {count} oštećena priloga iz nove fascikle su prvo popravljena.',
      other:
        'Stara fascikla sefa je obrisana. {count} oštećenih priloga iz nove fascikle je prvo popravljeno.',
    },
  },
  indicator: {
    syncing: 'Sinhronizacija u toku…',
    locked: 'Sef je zaključan: kliknite da ga otključate',
    error: 'Sinhronizacija nije uspela: {error}',
    synced: 'Sinhronizovano {when}',
    notDownloaded: {
      one: 'Sinhronizovano {when}; {count} datoteka iz sefa još nije na ovom uređaju',
      few: 'Sinhronizovano {when}; {count} datoteke iz sefa još nisu na ovom uređaju',
      other: 'Sinhronizovano {when}; {count} datoteka iz sefa još nije na ovom uređaju',
    },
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
    repaired: {
      one: '{count} stranica popravljena: vratile su se izmene koje uređivač više nije prikazivao. Sačuvana je verzija od pre popravke.',
      few: '{count} stranice popravljene: vratile su se izmene koje uređivač više nije prikazivao. Sačuvana je verzija od pre svake popravke.',
      other:
        '{count} stranica popravljeno: vratile su se izmene koje uređivač više nije prikazivao. Sačuvana je verzija od pre svake popravke.',
    },
    leftAside: {
      one: '{count} stranica nije mogla bezbedno da se popravi: ostavljena je kakva je bila.',
      few: '{count} stranice nisu mogle bezbedno da se poprave: ostavljene su kakve su bile.',
      other: '{count} stranica nije moglo bezbedno da se popravi: ostavljene su kakve su bile.',
    },
  },
};
