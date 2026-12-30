import type { Messages } from '../../index';

export const settings: Messages['settings'] = {
  title: 'Podešavanja',
  sectionsLabel: 'Odeljci podešavanja',
  sections: {
    general: 'Opšte',
    shortcuts: 'Prečice na tastaturi',
    appearance: 'Izgled',
    ai: 'Veštačka inteligencija',
    connectors: 'Konektori',
    imports: 'Uvoz',
    sync: 'Sinhronizacija',
    data: 'Podaci',
  },
  general: {
    language: 'Jezik',
    languageHint: 'Jezik interfejsa, datuma i brojeva. Pri prvom pokretanju, jezik sistema.',
    help: 'Pomoć',
    helpHint: 'Vodič kroz svaku funkciju, prečice i napomene o izdanju.',
    openHelp: 'Otvori pomoć',
    openReleases: 'Napomene o izdanju',
    whatsNew: 'Prikaži novosti posle ažuriranja',
    whatsNewHint: 'Napomene nove verzije otvaraju se jednom, pri prvom pokretanju posle nje.',
    developer: 'Programer',
    inkLatency: 'Meri kašnjenje poteza',
    inkLatencyHint:
      'Prikazuje, iznad sveske ili na tabli, kašnjenje između pokazivača i ekrana (cilj: manje od 16 ms).',
    background: 'U pozadini',
    quickNoteShortcut: 'Globalna prečica za brzu belešku',
    quickNoteShortcutHint:
      '{shortcut} otvara brzu belešku iz bilo koje aplikacije, čak i kad je Inkoi sakriven. Podrazumevano isključeno.',
    tray: 'Zadrži Inkoi u sistemskoj traci',
    trayHint:
      'Zatvaranje prozora ga sakriva: podsetnici nastavljaju da zvone. Ikona ponovo otvara Inkoi, a njen meni ga zatvara.',
    autostart: 'Pokreni Inkoi pri prijavljivanju',
    autostartHint: 'Inkoi se pokreće bez prozora, u sistemskoj traci, zbog današnjih podsetnika.',
    backgroundDemo: 'Dostupno u aplikaciji za računar.',
  },
  commands: {
    title: 'Blokovi komandi',
    enabled: 'Dozvoli blokove komandi',
    enabledHint:
      'Podrazumevano isključeno, samo na ovom uređaju. Komanda se nikad ne izvršava sama: samo kada pritisnete njeno dugme „Pokreni“, uz potvrdu prvi put.',
    shell: 'Školjka (shell)',
    shellAuto: 'Automatski (vaš shell na Linuxu i macOS-u, PowerShell na Windowsu)',
    approved: {
      one: '{count} potvrđena komanda',
      few: '{count} potvrđene komande',
      other: '{count} potvrđenih komandi',
    },
    approvedHint: 'Komande za koje ste označili „Ne pitaj ponovo“.',
    forget: 'Ponovo pitaj za sve',
  },
  spell: {
    title: 'Pravopis',
    enabled: 'Podvuci pravopisne greške',
    enabledHint:
      'Proverava se na uređaju (Hunspell rečnici), bez veštačke inteligencije i bez slanja. Desni klik, taster Meni ili F7 na podvučenoj reči: predlozi.',
    languages: 'Jezici za proveru',
    languagesHint:
      'Podrazumevano: jezik interfejsa, plus engleski. Bar jedan jezik ostaje označen.',
    words: 'Lični rečnik',
    wordsEmpty: 'Reči dodate iz menija podvučene reči pojaviće se ovde.',
    removeWord: 'Ukloni „{word}”',
  },
  ai: {
    providers: {
      local: 'Lokalni model',
      compatible: 'Kompatibilno sa OpenAI',
    },
    tiers: {
      fast: 'Brz i ekonomičan',
      balanced: 'Uravnotežen',
      capable: 'Najsposobniji',
    },
  },
  connectors: {
    localNetwork: 'Server u lokalnoj mreži',
    localNetworkHint:
      'Iz bezbednosnih razloga, Inkoi pristupa samo javnom internetu. Uključite ovu opciju za Data Center u vašoj firmi (privatna adresa, VPN), ili za Cloud sajt kome se pristupa preko korporativnog proksija kao što je Zscaler, koji adresu usmerava kroz lokalnu mrežu.',
    localNetworkSuggested: 'Ova adresa izgleda lokalno: opcija je verovatno potrebna.',
  },
  imports: {
    title: 'Uvoz',
    hint: 'Unesite svoje beleške u Inkoi, iz druge aplikacije ili iz datoteka. Sve se dešava na ovom uređaju.',
    appsTitle: 'Iz aplikacije',
    filesTitle: 'Iz datoteka',
    howTo: 'Kako izvesti?',
    notionHint: 'Stranice, podstranice i baze podataka iz izvoza „Markdown & CSV”.',
    craftHint:
      'Ceo prostor: preko Craft Connect API-ja, koji čuva podstranice. Markdown ili TextBundle izvoz ih prepisuje kao tekst u nadređenu stranicu.',
    reimportUpdate: 'Ažuriraj već uvezene stranice',
    reimportUpdateHint:
      'Stranica koju niste menjali u Inkoiju dobija svoju verziju iz Crafta. Njeno mesto, oznake, izgled i veze ka njoj ostaju; prethodna verzija se čuva u istoriji.',
    reimportReplace: 'Zameni i stranice izmenjene u Inkoiju',
    reimportReplaceHint:
      'Inače se zadržavaju i navode u izveštaju. Kada se zamene, njihova trenutna verzija ostaje u istoriji verzija.',
    obsidianHint: 'Ceo trezor: fascikle, beleške, veze [[…]] među beleškama, slike i prilozi.',
    obsidianHowTo:
      'Izaberite fasciklu svog trezora (onu koja sadrži skrivenu fasciklu .obsidian) ili ZIP te fascikle. Veze [[Beleška]], [[Beleška|tekst]] i ![[slika.png]] postaju veze ka stranicama i slike; YAML zaglavlje beleški se uklanja; podešavanja i korpa Obsidiana se zanemaruju. Veza ka nepostojećoj belešci zadržava svoj tekst.',
    obsidianFolder: 'Izaberite fasciklu trezora',
    obsidianZip: 'Izaberite ZIP trezora',
    obsidianFolderTitle: 'Uvezeno iz Obsidiana — {date}',
    obsidianReport: 'Uvoz iz Obsidiana',
    evernoteHint:
      'Vaše beležnice izvezene kao .enex: beleške, polja za potvrdu, slike, prilozi, oznake i datumi.',
    evernoteHowTo:
      'U Evernoteu, desni klik na beležnicu › Izvezi beležnicu…, format ENEX. Ovde izaberite jednu ili više .enex datoteka: svaka beležnica postaje fascikla. Tekst koji je Evernote šifrovao ostaje šifrovan (označen sa 🔒).',
    evernoteImport: 'Izaberite .enex datoteke',
    evernoteFolderTitle: 'Uvezeno iz Evernotea — {date}',
    evernoteReport: 'Uvoz iz Evernotea',
    keepHint:
      'Vaše beleške i liste za potvrdu, sa slikama, glasovnim beleškama, linkovima, oznakama i pribadačama.',
    keepHowTo:
      'Na takeout.google.com ostavite samo „Keep” i pokrenite izvoz. Ovde izaberite primljeni ZIP ili njegovu raspakovanu fasciklu. Arhivirane beleške idu u podfasciklu, one iz korpe se ne uvoze.',
    keepZip: 'Izaberite Takeout ZIP',
    keepFolder: 'Izaberite raspakovanu fasciklu',
    keepFolderTitle: 'Uvezeno iz Google Keepa — {date}',
    keepArchive: 'Keep arhiva',
    keepReport: 'Uvoz iz Google Keepa',
    docsHint:
      'Vaši Google Docs (ili Word) dokumenti kao .docx: naslovi, liste, tabele, slike, linkovi i fusnote.',
    docsHowTo:
      'U Google Docs: Datoteka › Preuzmi › Microsoft Word (.docx). Za ceo Drive: takeout.google.com, samo „Drive”; zatim izaberite primljeni ZIP, njegove fascikle se čuvaju. Svaka datoteka postaje dokument (za knjigu koristite uvoz Word rukopisa).',
    docsImport: 'Izaberite .docx datoteke ili ZIP',
    docsFolderTitle: 'Uvezeno iz Google Docs — {date}',
    docsReport: 'Uvoz iz Google Docs',
    appleNotesHint:
      'Apple Notes izvozi samo u PDF: svaka beleška postaje beležnica, njene stranice spremne za beleške.',
    appleNotesHowTo:
      'U Notes (Mac, iPhone ili iPad): otvorite belešku, pa Datoteka › Izvezi kao PDF (ili Deli › Štampaj › Sačuvaj kao PDF). Ovde izaberite jedan ili više PDF-ova. Da bi tekst ostao izmenljiv, kopirajte belešku i nalepite je u Inkoi dokument.',
    goodnotesHint:
      'Vaše Goodnotes sveske u PDF-u: beležnica po svesci, svaka stranica kao pozadina, spremna za olovku.',
    goodnotesHowTo:
      'U Goodnotesu: otvorite svesku, pa Deli › Izvezi › PDF (sa beleškama). Ovde izaberite jedan ili više PDF-ova. Stranice stižu kao pozadina: pišete preko njih, original ostaje netaknut.',
    pdfImport: 'Izaberite PDF-ove',
    pdfFolderTitle: 'Uvezeni PDF-ovi — {date}',
    pdfReport: 'Uvoz PDF-ova',
    onenoteHint:
      'Vaše OneNote sveske, odeljak po odeljak, sa mastilom: preko Microsoft konektora (potreban nalog).',
    craftApi: 'Preko Craft Connect API-ja',
    onenoteOpen: 'Otvori OneNote konektor',
    xlsxTitle: 'Excel, LibreOffice, Numbers',
    xlsxHint:
      'Radne sveske .xlsx: jedna tabela po datoteci, sa listovima, formulama, formatima, bojama i pravilima uslovnog formatiranja.',
    xlsxFiles: 'Izaberite radne sveske',
    xlsxFolderTitle: 'Uvezene radne sveske — {date}',
    xlsxReport: 'Uvoz radnih svezaka',
    markdownTitle: 'Markdown i tekst',
    markdownHint:
      'Datoteke .md ili .txt, ZIP ili cela fascikla: jedan dokument po datoteci, fascikle se čuvaju.',
    markdownFiles: 'Izaberite datoteke',
    markdownFolderPick: 'Izaberite fasciklu',
    markdownFolderTitle: 'Uvezeno iz datoteka — {date}',
    markdownReport: 'Uvoz iz datoteka',
    rule: 'Ništa se ne prepisuje: svaki uvoz stiže u fasciklu sa datumom u prikazanom prostoru, a ponovni uvoz istih beleški ne pravi duplikate. Ono što se ne može pretvoriti kakvo jeste navodi se u izveštaju.',
  },
  data: {
    lighten: {
      title: 'Olakšaj stranice',
      hint: 'Slike koje su još sačuvane u sadržaju stranica postaju prilozi: stranice se brže otvaraju, čuvaju i sinhronizuju. Pre toga se čuva verzija svake stranice, a unosi dnevnika se ne diraju. Baza se time ne smanjuje: ranija verzija čuva slike u svom sadržaju. Kada se ta verzija ukloni, „Sažmi bazu” vraća prostor disku.',
      run: 'Olakšaj stranice',
      stop: 'Prekini',
      searching: 'Traženje stranica za olakšavanje…',
      progress: 'Stranica {done} od {total}: {title}',
      nothing: 'Nema stranica za olakšavanje.',
      pages: {
        one: '{count} stranica olakšana',
        few: '{count} stranice olakšane',
        other: '{count} stranica olakšano',
      },
      images: {
        one: '{count} slika izdvojena iz sadržaja',
        few: '{count} slike izdvojene iz sadržaja',
        other: '{count} slika izdvojeno iz sadržaja',
      },
      summary: '{pages}, {images}: {before} → {after}.',
      interrupted: {
        one: 'Prekinuto: ostaje još {count} stranica za olakšavanje. Ponovno pokretanje nastavlja tamo gde je stalo.',
        few: 'Prekinuto: ostaju još {count} stranice za olakšavanje. Ponovno pokretanje nastavlja tamo gde je stalo.',
        other:
          'Prekinuto: ostaje još {count} stranica za olakšavanje. Ponovno pokretanje nastavlja tamo gde je stalo.',
      },
      kept: {
        one: '{count} nečitljiva slika je ostala u svojoj stranici:',
        few: '{count} nečitljive slike su ostale u svojoj stranici:',
        other: '{count} nečitljivih slika je ostalo u svojoj stranici:',
      },
      metadataKept: {
        one: '{count} slika zadržava metapodatke, koje Inkoi ne ume bezbedno da ukloni:',
        few: '{count} slike zadržavaju metapodatke, koje Inkoi ne ume bezbedno da ukloni:',
        other: '{count} slika zadržava metapodatke, koje Inkoi ne ume bezbedno da ukloni:',
      },
      readOnly: {
        one: '{count} stranica čeka noviju verziju Inkoija ili kraj sinhronizacije: ostala je kakva je bila.',
        few: '{count} stranice čekaju noviju verziju Inkoija ili kraj sinhronizacije: ostale su kakve su bile.',
        other:
          '{count} stranica čeka noviju verziju Inkoija ili kraj sinhronizacije: ostale su kakve su bile.',
      },
      failed: {
        one: '{count} stranica nije mogla da se olakša i ostala je kakva je bila:',
        few: '{count} stranice nisu mogle da se olakšaju i ostale su kakve su bile:',
        other: '{count} stranica nije moglo da se olakša i ostale su kakve su bile:',
      },
      busy: {
        one: '{count} stranica je menjana tokom pretvaranja i zadržava deo slika. Pokrenite radnju ponovo:',
        few: '{count} stranice su menjane tokom pretvaranja i zadržavaju deo slika. Pokrenite radnju ponovo:',
        other:
          '{count} stranica je menjano tokom pretvaranja i zadržava deo slika. Pokrenite radnju ponovo:',
      },
      room: {
        title: 'Nema mesta za sve verzije',
        message:
          'Verzije sačuvane pre olakšavanja zauzeće do {needed}, a od najvećeg prostora za verzije ostalo je {left}. Najstarije od tih verzija biće uklanjane usput da bi se napravilo mesta za sledeće; one koje ne stanu neće biti sačuvane. Verzije drugih stranica se ne diraju.',
        confirm: 'Ipak olakšaj',
      },
      evicted: {
        one: '{count} ranija verzija je morala da bude uklonjena: najveći prostor za verzije je dostignut.',
        few: '{count} ranije verzije su morale da budu uklonjene: najveći prostor za verzije je dostignut.',
        other:
          '{count} ranijih verzija je moralo da bude uklonjeno: najveći prostor za verzije je dostignut.',
      },
      item: '{title}: {name}',
      unnamedImage: 'slika bez opisa',
    },
    storage: {
      title: 'Prostor na disku',
      hint: 'Obrisana ili olakšana stranica i uklonjena verzija ostavljaju slobodan prostor u bazi: baza ga ponovo koristi, ali ga ne vraća disku. Sažimanje ga vraća, a da ništa ne menja na vašim stranicama.',
      database: 'Baza podataka',
      versions: 'od toga verzije stranica',
      attachments: 'Prilozi',
      files: {
        one: '{size}, {count} datoteka',
        few: '{size}, {count} datoteke',
        other: '{size}, {count} datoteka',
      },
      pendingIndexes:
        'Biće ponovo izgrađeno pri sledećem pokretanju: {names}. Inkoi se ipak otvara; ono što od njih zavisi može dotle nedostajati.',
      indexes: {
        rowLinks: 'veze ka redovima',
        rowLinksRepair: 'popravka veza ka redovima',
        tasks: 'zadaci',
        rowTasks: 'zadaci u karticama',
        search: 'pretraga',
        rowTitles: 'naslovi redova koje predlaže „[[”',
        boardLinks: 'povratne veze belih tabli',
      },
      run: 'Sažmi bazu',
      running: 'Sažimanje je u toku: stranice ostaju čitljive, čuvanje čeka da se završi.',
      lightening: 'Sažimanje čeka da se završi olakšavanje stranica.',
      done: 'Baza je sažeta: {before} → {after}.',
      already: 'Baza je već bila sažeta: {size}.',
      unreadable: 'Veličine nisu dostupne: {message}',
      pending:
        'Baza je sažeta, ali stara datoteka još nije vraćena disku (drži je čitanje koje je u toku, ili ju je sistem za sada odbio): za trenutak ponovo pokrenite sažimanje.',
      unchecked:
        'Njena provera nije mogla da se obavi ({reason}): ništa nije pronađeno, a sledeće sažimanje će prvo proveriti bazu.',
      openData: 'Otvori Podatke',
      diskSpace:
        'Za sažimanje baze potrebno je {needed} slobodnog prostora na disku, a ostalo je {available}. Ništa nije izmenjeno.',
    },
    attachments: {
      title: 'Prilozi',
      hint: 'Slike, fajlovi, video-snimci i zvuci vaših stranica, sa onim što navodi svaki od njih: stranice, redovi, verzije, korpa. Cela baza se čita kada se prikaz otvori, nikada ranije.',
      open: 'Prikaži priloge',
      loading: 'Čitanje baze…',
      failed: 'Čitanje nije uspelo: {message}',
      retry: 'Pokušaj ponovo',
      search: 'Pretraži priloge',
      sort: 'Poređaj po',
      sorts: {
        date: 'Datumu',
        name: 'Nazivu',
        size: 'Veličini',
        type: 'Vrsti',
        citations: 'Navođenjima',
      },
      filter: 'Prilozi za prikaz',
      filters: {
        all: 'Svi · {count}',
        orphan: 'Napušteni · {count}',
        recent: 'Skorašnji · {count}',
        kept: 'Sačuvani · {count}',
        unknown: 'Nepoznati · {count}',
        aside: 'Odloženi · {count}',
        decor: 'Ukrasi · {count}',
      },
      summary: {
        one: '{count} prilog, {size}',
        few: '{count} priloga, {size}',
        other: '{count} priloga, {size}',
      },
      list: 'Prilozi',
      empty: 'Nema priloga.',
      noMatch: 'Nijedan prilog ne odgovara.',
      cited: {
        one: '{count} navođenje',
        few: '{count} navođenja',
        other: '{count} navođenja',
      },
      kept: 'Sačuvan',
      recent: 'Skorašnji',
      unknown: 'Nepoznat',
      orphan: 'Napušten',
      locked: {
        one: 'Dnevnik je zaključan: {count} zapečaćena stavka nije pročitana. Ono što ništa drugo ne navodi prikazano je kao nepoznato, bez naziva i pregleda.',
        few: 'Dnevnik je zaključan: {count} zapečaćene stavke nisu pročitane. Ono što ništa drugo ne navodi prikazano je kao nepoznato, bez naziva i pregleda.',
        other:
          'Dnevnik je zaključan: {count} zapečaćenih stavki nije pročitano. Ono što ništa drugo ne navodi prikazano je kao nepoznato, bez naziva i pregleda.',
      },
      kinds: {
        image: 'Slika',
        pdf: 'PDF',
        video: 'Video',
        audio: 'Zvuk',
        file: 'Fajl',
      },
      back: 'Svi prilozi',
      size: 'Veličina',
      date: 'Datum',
      type: 'Vrsta',
      id: 'Identifikator',
      citedBy: 'Navode ga',
      keptBy: 'Čuvaju ga',
      noneCited:
        'Fajl je stariji od {days} dana, a ništa sačuvano ga danas ne navodi: ni stranica, ni red, ni verzija, ni korpa. Od kada, proračun ne zna; nesačuvane izmene, istorija poništavanja i ostava se ne čitaju.',
      recentCited:
        'Ništa sačuvano ga još ne navodi, ali je mlađi od {days} dana: ono što ga navodi možda još nije sačuvano (izmena u toku, poništavanje, ostava). Napuštenim se smatra tek posle tog roka.',
      unknownCited:
        'Ništa od onoga što je moglo da se pročita ga ne navodi: možda unos zaključanog dnevnika ili oštećen izvor.',
      keptOnly:
        'Nijedna stranica ni red ga ne navode, samo verzija, korpa, izdvojeni sadržaj ili stanje dokumenta bez stranice (još nije stigla ili je obrisana): nije napušten.',
      unreadable: {
        one: '{count} oštećen izvor nije mogao da se pročita: ono što ništa drugo ne navodi prikazano je kao nepoznato.',
        few: '{count} oštećena izvora nisu mogla da se pročitaju: ono što ništa drugo ne navodi prikazano je kao nepoznato.',
        other:
          '{count} oštećenih izvora nije moglo da se pročita: ono što ništa drugo ne navodi prikazano je kao nepoznato.',
      },
      unreadableSource: '{place} „{title}”',
      foreign: {
        one: '{count} fajl u fascikli nije prilog: nije naveden.',
        few: '{count} fajla u fascikli nisu prilozi: nisu navedeni.',
        other: '{count} fajlova u fascikli nisu prilozi: nisu navedeni.',
      },
      draft: 'Nacrt brze beleške',
      places: {
        page: 'Stranica',
        row: 'Red baze „{base}”',
        settings: 'Podešavanja',
        space: 'Prostor',
        version: 'Verzija',
        trash: 'Korpa',
        quarantine: 'Izdvojeni sadržaj',
        detached: 'Stanje dokumenta bez stranice',
        draft: 'Brza beleška',
      },
      decorLibrary: 'Biblioteka ukrasa',
      decorLibraryUnread: 'Biblioteka ukrasa u sefu, još nije pročitana',
      setting: 'Podešavanje aplikacije',
      untitled: 'Bez naslova',
      journal: 'Unos u dnevnik',
      openPage: 'Otvori',
      aside: 'Odložen',
      select: 'Izaberi „{name}”',
      selectAll: 'Svi napušteni',
      selection: {
        one: 'Izabran {count} od {total}, {size}',
        few: 'Izabrana {count} od {total}, {size}',
        other: 'Izabrano {count} od {total}, {size}',
      },
      setAside: 'Odloži',
      asideTitle: {
        one: 'Odložiti {count} prilog?',
        few: 'Odložiti {count} priloga?',
        other: 'Odložiti {count} priloga?',
      },
      asideConfirm: {
        one: 'Ostaje čitljiv {days} dana. Dana {date}, ako ga do tada ništa ne navodi, trajno se uklanja sa ovog uređaja i iz trezora sinhronizacije: oslobađa se {size}. Drugi uređaji će ga zatim i sami odložiti, osim tamo gde ga neka stranica navodi. Do tada ga možete vratiti.',
        few: 'Ostaju čitljivi {days} dana. Dana {date}, oni koje do tada ništa ne navodi trajno se uklanjaju sa ovog uređaja i iz trezora sinhronizacije: oslobađa se {size}. Drugi uređaji će ih zatim i sami odložiti, osim tamo gde ih neka stranica navodi. Do tada ih možete vratiti.',
        other:
          'Ostaju čitljivi {days} dana. Dana {date}, oni koje do tada ništa ne navodi trajno se uklanjaju sa ovog uređaja i iz trezora sinhronizacije: oslobađa se {size}. Drugi uređaji će ih zatim i sami odložiti, osim tamo gde ih neka stranica navodi. Do tada ih možete vratiti.',
      },
      asideDone: {
        one: 'Odložen je {count} prilog: {size} se oslobađa {date}.',
        few: 'Odložena su {count} priloga: {size} se oslobađa {date}.',
        other: 'Odloženo je {count} priloga: {size} se oslobađa {date}.',
      },
      asideRefused: {
        one: '{count} više nije napušten: ostaje.',
        few: '{count} više nisu napušteni: ostaju.',
        other: '{count} više nisu napušteni: ostaju.',
      },
      asideFailed: 'Odlaganje nije uspelo: {message}',
      removal: 'Uklanjanje',
      removalOn: 'uklanja se {date}',
      asideNote:
        'Odložen {at}. Trajno se uklanja {date} ako ga do tada ništa ne navodi; do tada ostaje čitljiv.',
      asideReceived:
        'Odložen {at}, posle uklanjanja na drugom sinhronizovanom uređaju. Trajno se uklanja {date} ako ga do tada ovde ništa ne navodi. „Vrati” ga čuva samo na ovom uređaju.',
      asideCitedAgain: 'Odložen, ali ponovo naveden: ostaje.',
      asideKeptAgain:
        'Odložen, ali ga od tada čuva verzija, korpa ili stanje dokumenta bez stranice: ostaje.',
      asideUnknown:
        'Odložen {at}. Jedan izvor nije mogao da se pročita (zaključan dnevnik ili oštećen izvor): čeka da se sve pročita, i biće uklonjen od {date} samo ako ga ništa ne navodi.',
      asideRecent:
        'Odložen {at}, ali je njegov fajl mlađi od {days} dana (možda ga je uvoz ponovo upotrebio): čeka taj rok, i biće uklonjen od {date} samo ako ga ništa ne navodi.',
      restore: 'Vrati',
      restored: 'Prilog je vraćen: neće biti uklonjen.',
      restoreFailed: 'Vraćanje nije uspelo: {message}',
    },
    versions: {
      title: 'Istorija verzija',
      hint: 'Inkoi čuva ranije stanje vaših stranica: pri prvoj izmeni u sesiji, zatim najviše jednom na svakih 10 minuta, i pre rizičnih radnji (VI, uvoz, sinhronizacija koja uklanja mnogo). Starije verzije se proređuju: sve tokom 24 sata, jedna po satu tokom 7 dana, jedna po danu tokom 30 dana, zatim jedna nedeljno. Imenovane verzije ostaju.',
      horizon: 'Čuvaj automatske verzije',
      oneYear: '1 godinu',
      months: { one: '{count} mesec', few: '{count} meseca', other: '{count} meseci' },
      forever: 'Zauvek',
      budget: 'Najviše prostora',
      usage: {
        one: '{size} od {budget}, {count} verzija',
        few: '{size} od {budget}, {count} verzije',
        other: '{size} od {budget}, {count} verzija',
      },
      reached:
        'Najviše prostora je dostignuto {date}: verzije su uklonjene, prvo one sačuvane pre olakšavanja stranica, zatim najstarije automatske.',
    },
    importsMoved:
      'Uvoz iz Notiona, Crafta, Obsidiana, OneNotea, Worda, Markdowna i glasovnih beleški nalazi se u odeljku',
    title: 'Svi moji podaci',
    hint: 'ZIP arhiva čitljiva i bez Inkoija: sve vaše stranice, podešavanja i prilozi. Ključevi i tokeni, sačuvani u sistemskom privesku ključeva, nikada nisu deo nje.',
    demoNote: 'U demonstraciji sadrži simulirane stranice.',
    export: 'Izvezi sve moje podatke',
    exporting: 'Izvoz u toku…',
    import: 'Uvezi arhivu',
    importing: 'Uvoz u toku…',
    importHint:
      'Uvoz ništa ne prepisuje: stranice stižu u fasciklu „Uvezeni podaci“, stranica koja već postoji ostaje kakva jeste, a vaša trenutna podešavanja ostaju na mestu. Veštačka inteligencija ostaje isključena dok je ovde ne uključite.',
    exported: 'Arhiva je sačuvana: {pages}, {attachments}',
    imported: {
      one: '{count} stranica je uvezena',
      few: '{count} stranice su uvezene',
      other: '{count} stranica je uvezeno',
    },
    alreadyThere: {
      one: '{count} već postoji',
      few: '{count} već postoje',
      other: '{count} već postoji',
    },
    nothingToImport: 'Nema šta da se uveze: sve ove stranice već postoje',
    whiteboardsAwaiting: {
      one: '{count} tabla je stigla bez stanja sinhronizacije: ostaje samo za čitanje',
      few: '{count} table su stigle bez stanja sinhronizacije: ostaju samo za čitanje',
      other: '{count} tabli je stiglo bez stanja sinhronizacije: ostaju samo za čitanje',
    },
    pagesRealigned: {
      one: '{count} stranica je preuzela sadržaj sačuvan na ovom uređaju; drugačiji sadržaj iz arhive je u njenim verzijama',
      few: '{count} stranice su preuzele sadržaj sačuvan na ovom uređaju; drugačiji sadržaj iz arhive je u njihovim verzijama',
      other:
        '{count} stranica je preuzelo sadržaj sačuvan na ovom uređaju; drugačiji sadržaj iz arhive je u njihovim verzijama',
    },
    whiteboardsRealigned: {
      one: '{count} tabla je preuzela sadržaj sačuvan na ovom uređaju; drugačiji sadržaj iz arhive je u njenim verzijama',
      few: '{count} table su preuzele sadržaj sačuvan na ovom uređaju; drugačiji sadržaj iz arhive je u njihovim verzijama',
      other:
        '{count} tabli je preuzelo sadržaj sačuvan na ovom uređaju; drugačiji sadržaj iz arhive je u njihovim verzijama',
    },
    statesRejected: {
      one: '{count} nečitljivo stanje sinhronizacije je ostavljeno po strani',
      few: '{count} nečitljiva stanja sinhronizacije su ostavljena po strani',
      other: '{count} nečitljivih stanja sinhronizacije je ostavljeno po strani',
    },
    notionTitle: 'Uvoz iz Notiona',
    notionHint:
      'U Notionu otvorite meni ⋯ stranice ili radnog prostora, izaberite „Export“, format „Markdown & CSV“ sa podstranicama, a zatim ovde izaberite preuzeti ZIP (veliki izvoz podeljen na više delova prihvata se takav kakav je). Bez naloga i bez mreže: sve se dešava na ovom uređaju.',
    notionImport: 'Uvezi izvoz iz Notiona',
    notionRule:
      'Isto pravilo: ništa se ne prepisuje, stranice stižu u fasciklu „Uvezeno iz Notiona“, a drugi uvoz ne pravi duplikate. Ono što se ne može pretvoriti takvo kakvo jeste čuva se kao tekst i navodi u izveštaju.',
    craftTitle: 'Uvoz iz Crafta',
    craftHint:
      'U aplikaciji Craft izvezite ceo prostor (prikaz „Organize” ili „All Documents”, meni ⋯ gore desno › Export), fasciklu (meni ⋯ fascikle › Export, na Macu) ili dokument (Share › Export) u formatu Markdown ili TextBundle, a zatim ovde izaberite ZIP, .textpack ili .md datoteku. Bez naloga i bez mreže: sve se dešava na ovom uređaju.',
    craftImport: 'Uvezi izvoz iz Crafta',
    craftRule:
      'Isto pravilo: ništa se ne prepisuje, stranice stižu u fasciklu „Uvezeno iz Crafta“, a drugi uvoz ne pravi duplikate. Fascikle i podstranice zadržavaju svoje mesto, isticanje (`==…==`, `::…::`), okviri, sklopivi blokovi, velike slike i YouTube video snimci se čuvaju; veza ka dokumentu koji nije u izvozu zadržava svoj tekst i navodi se u izveštaju.',
    craftFolder: 'Uvezeno iz Crafta — {date}',
    craftReport: 'Uvoz iz Crafta',
    legacyTitle: 'Podaci iz stare veb verzije',
    legacyHint:
      'Ovaj pregledač čuva stranice iz veb verzije Inkoija, koja se više ne održava. Sačuvajte ih u arhivu, a zatim je uvezite u aplikaciju za računar. Ništa se ne briše iz pregledača.',
    legacyRecover: 'Sačuvaj u arhivu',
    legacyRecovering: 'Čuvanje…',
    legacySaved: 'Arhiva veb verzije je sačuvana: {pages}',
  },
  notionReport: {
    title: 'Uvoz iz Notiona',
    openPages: 'Otvori uvezene stranice',
    pagesCreated: {
      one: '{count} stranica je napravljena',
      few: '{count} stranice su napravljene',
      other: '{count} stranica je napravljeno',
    },
    databases: {
      one: '{count} baza ({rows})',
      few: '{count} baze ({rows})',
      other: '{count} baza ({rows})',
    },
    rows: { one: '{count} red', few: '{count} reda', other: '{count} redova' },
    skipped: {
      one: '{count} stranica je već uvezena',
      few: '{count} stranice su već uvezene',
      other: '{count} stranica je već uvezeno',
    },
    updated: {
      one: '{count} stranica je ažurirana',
      few: '{count} stranice su ažurirane',
      other: '{count} stranica je ažurirano',
    },
    kept: {
      one: '{count} stranica je zadržana (izmenjena u Inkoiju)',
      few: '{count} stranice su zadržane (izmenjene u Inkoiju)',
      other: '{count} stranica je zadržano (izmenjene u Inkoiju)',
    },
    unchanged: {
      one: '{count} stranica je nepromenjena',
      few: '{count} stranice su nepromenjene',
      other: '{count} stranica je nepromenjeno',
    },
    upToDate: 'Sve je već ažurno: ništa nije ponovo upisano.',
    versionsKept:
      'Prethodna verzija svake ažurirane stranice je u njenoj istoriji (meni stranice › Istorija verzija).',
    keptTitle: 'Zadržano kakvo jeste',
    keptHint: 'Ništa nije obrisano ni prepisano: ove stranice i datoteke su ostale kakve su bile.',
    alreadyThereUpdate:
      'Ove stranice već postoje: nisu zamenjene. Da biste ih ažurirali, ponovite uvoz sa uključenim „Ažuriraj već uvezene stranice“.',
    nothing: 'Nema šta da se uveze.',
    alreadyThere:
      'Ove stranice već postoje: nisu zamenjene. Najpre ih obrišite da biste ih ponovo uvezli.',
    allConverted: 'Sve je pretvoreno.',
    toCheck: 'Za proveru',
    toCheckHint:
      'Ove stavke nije bilo moguće pretvoriti takve kakve jesu. Njihov sadržaj je sačuvan na stranici, kao tekst ili kao prilog.',
    more: {
      one: '… i još {count} napomena.',
      few: '… i još {count} napomene.',
      other: '… i još {count} napomena.',
    },
  },
};
