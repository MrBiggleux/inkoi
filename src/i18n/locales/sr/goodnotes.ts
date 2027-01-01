import type { Messages } from '../../index';

/** Uvoz Goodnotes rezervne kopije (#559): Podešavanja › Uvoz, prozor uvoza i izveštaj. */
export const goodnotes: Messages['goodnotes'] = {
  hint: 'Cela vaša Goodnotes rezervna kopija: fascikle, beležnice i stranice sa pozadinom, spremne za olovku. Potezi, tekst i slike stižu u jednoj od sledećih verzija.',
  howTo:
    'U programu Goodnotes: Podešavanja › Rezervna kopija, pa izvezite rezervnu kopiju (ZIP datoteku). Ovde je izaberite. Sve stiže u fasciklu sa datumom, ništa se ne zamenjuje; ponovni uvoz ne pravi duplikate. Za jednu svesku izvezenu u PDF (Deli › Izvezi › PDF) izaberite PDF-ove: svaka stranica stiže kao pozadina, sa beleškama, spljoštena.',
  chooseBackup: 'Izaberite rezervnu kopiju',
  choosePdf: 'Izaberite izvezene PDF-ove',
  folderTitle: 'Uvezeno iz Goodnotesa — {date}',
  untitled: 'Bez naslova',
  reimport: {
    update: 'Ažuriraj već uvezene beležnice',
    updateHint:
      'Stranice dodate u Goodnotesu stižu na svoje mesto; stranica koju niste dirali u Inkoiju dobija novu pozadinu. Stranica sa beleškama, ili obrisana, u Inkoiju ostaje kakva jeste; prethodna verzija beležnice čuva se u istoriji.',
    replace: 'Zameni i stranice izmenjene u Inkoiju',
    replaceHint:
      'Njihova pozadina i veličina vraćaju se na one iz Goodnotesa, vaši potezi ostaju; stranice obrisane u Inkoiju se vraćaju, a obrisana beležnica se ponovo pravi.',
  },
  dialog: {
    title: 'Uvoz Goodnotes rezervne kopije',
    reading: 'Čitanje rezervne kopije…',
    notebooks: { one: '{count} beležnica', few: '{count} beležnice', other: '{count} beležnica' },
    folders: { one: '{count} fascikla', few: '{count} fascikle', other: '{count} fascikli' },
    taken:
      'Uvozi se: fascikle i njihove ikone, beležnice, njihove stranice redom, u veličini PDF pozadine.',
    notYet:
      'Još se ne uvozi: potezi, tekstualna polja i slike. Izveštaj ih broji; jedna od sledećih verzija dodaće ih već uvezenim beležnicama, bez ponovnog pravljenja.',
    import: 'Uvezi',
    cancel: 'Prekini',
    cancelling: 'Prekidanje…',
    preparing: 'Otvaranje rezervne kopije…',
    progress: 'Beležnica {notebook} od {notebooks}: {title}',
    pages: 'Stranica {done} od {total}',
    runningHint:
      'Tokom uvoza možete nastaviti s radom. Ako ga prekinete, zadržava već stigle beležnice, cele, i navodi ostale.',
  },
  report: {
    title: 'Uvoz iz Goodnotesa',
    notebooks: {
      one: 'Napravljena {count} beležnica',
      few: 'Napravljene {count} beležnice',
      other: 'Napravljeno {count} beležnica',
    },
    pages: { one: '{count} stranica', few: '{count} stranice', other: '{count} stranica' },
    folders: { one: '{count} fascikla', few: '{count} fascikle', other: '{count} fascikli' },
    attachments: {
      one: '{count} PDF pozadina',
      few: '{count} PDF pozadine',
      other: '{count} PDF pozadina',
    },
    reused: {
      one: '{count} pozadina već postoji',
      few: '{count} pozadine već postoje',
      other: '{count} pozadina već postoji',
    },
    skipped: {
      one: '{count} beležnica već postoji',
      few: '{count} beležnice već postoje',
      other: '{count} beležnica već postoji',
    },
    updated: {
      one: 'Ažurirana {count} beležnica',
      few: 'Ažurirane {count} beležnice',
      other: 'Ažurirano {count} beležnica',
    },
    kept: {
      one: '{count} beležnica ostavljena kakva jeste',
      few: '{count} beležnice ostavljene kakve jesu',
      other: '{count} beležnica ostavljeno kakve jesu',
    },
    unchanged: {
      one: '{count} beležnica već ažurna',
      few: '{count} beležnice već ažurne',
      other: '{count} beležnica već ažurno',
    },
    nothing: 'Nijedna beležnica nije napravljena.',
    versionsKept: 'Svaka ažurirana beležnica čuva prethodnu verziju (Verzije stranice).',
    cancelled: {
      one: 'Uvoz prekinut: {count} beležnica nije obrađena. Ponovo pokrenite uvoz da je preuzmete: već stigle beležnice se ne prave ponovo.',
      few: 'Uvoz prekinut: {count} beležnice nisu obrađene. Ponovo pokrenite uvoz da ih preuzmete: već stigle beležnice se ne prave ponovo.',
      other:
        'Uvoz prekinut: {count} beležnica nije obrađeno. Ponovo pokrenite uvoz da ih preuzmete: već stigle beležnice se ne prave ponovo.',
    },
    diskFull:
      'Uvoz zaustavljen: disk je pun. Stigle beležnice su cele; oslobodite prostor i ponovo pokrenite uvoz za ostale.',
    linesTitle: 'Beležnice',
    status: {
      created: 'napravljena',
      alreadyThere: 'već uvezena, ostavljena kakva jeste',
      inTrash: 'u korpi, ostavljena tamo',
      deletedInInkoi: 'obrisana u Inkoiju, nije ponovo napravljena',
      updated: 'ažurirana',
      unchanged: 'već ažurna',
      kept: 'ostavljena kakva jeste',
      failed: 'nije uvezena',
    },
    failedBecause: 'nije uvezena: {reason}',
    pagesAdded: {
      one: 'dodata {count} stranica',
      few: 'dodate {count} stranice',
      other: 'dodato {count} stranica',
    },
    pagesUpdated: {
      one: 'ažurirana {count} stranica',
      few: 'ažurirane {count} stranice',
      other: 'ažurirano {count} stranica',
    },
    pagesKept: {
      one: '{count} stranica izmenjena u Inkoiju, zadržana',
      few: '{count} stranice izmenjene u Inkoiju, zadržane',
      other: '{count} stranica izmenjeno u Inkoiju, zadržano',
    },
    pagesDeleted: {
      one: '{count} stranica obrisana u Inkoiju, nije vraćena',
      few: '{count} stranice obrisane u Inkoiju, nisu vraćene',
      other: '{count} stranica obrisano u Inkoiju, nije vraćeno',
    },
    pagesMissing: {
      one: '{count} stranica nedostaje u rezervnoj kopiji, zadržana',
      few: '{count} stranice nedostaju u rezervnoj kopiji, zadržane',
      other: '{count} stranica nedostaje u rezervnoj kopiji, zadržano',
    },
    pagesUnknown: {
      one: '{count} Goodnotes stranica nije dodata (beležnica uvezena na drugom uređaju: „Zameni i stranice izmenjene u Inkoiju” je dodaje)',
      few: '{count} Goodnotes stranice nisu dodate (beležnica uvezena na drugom uređaju: „Zameni i stranice izmenjene u Inkoiju” ih dodaje)',
      other:
        '{count} Goodnotes stranica nije dodato (beležnica uvezena na drugom uređaju: „Zameni i stranice izmenjene u Inkoiju” ih dodaje)',
    },
    backgroundsMissing: {
      one: '{count} stranica bez pozadine',
      few: '{count} stranice bez pozadine',
      other: '{count} stranica bez pozadine',
    },
    notTakenTitle: 'Još nije uvezeno',
    notTakenHint:
      'Ovo ostaje u Goodnotesu i u vašoj rezervnoj kopiji. Jedna od sledećih verzija dodaće ih već uvezenim beležnicama, bez ponovnog pravljenja.',
    strokes: { one: '{count} potez', few: '{count} poteza', other: '{count} poteza' },
    texts: {
      one: '{count} tekstualno polje',
      few: '{count} tekstualna polja',
      other: '{count} tekstualnih polja',
    },
    images: { one: '{count} slika', few: '{count} slike', other: '{count} slika' },
    unknown: {
      one: '{count} nepoznat element',
      few: '{count} nepoznata elementa',
      other: '{count} nepoznatih elemenata',
    },
    unreadablePages: {
      one: '{count} stranica sa nečitljivim elementima',
      few: '{count} stranice sa nečitljivim elementima',
      other: '{count} stranica sa nečitljivim elementima',
    },
    issuesTitle: 'Za proveru',
    remainingTitle: 'Nije obrađeno',
    openPages: 'Otvori uvezene beležnice',
    errors: {
      zip: 'oštećena datoteka ili nije beležnica',
      missingEntry: 'nepotpuna beležnica',
      unsupportedVersion:
        'beležnica iz verzije Goodnotesa koju ova verzija Inkoija ne ume da pročita',
      truncated: 'odsečena beležnica',
      malformed: 'nečitljiva beležnica',
      tooLarge: 'prevelika beležnica',
      unsupported: 'format beležnice još nije podržan',
      io: 'greška čitanja ili pisanja',
      diskFull: 'disk je pun',
      database: 'baza je odbila upis',
    },
    issues: {
      suspiciousPath: 'Putanje svedene na jednostavnu putanju',
      emptyFolder: 'Prazne fascikle, nisu napravljene',
      metaUnreadable: 'Nečitljive ikone fascikli: podrazumevana ikona',
      duplicateNotebook: 'Duplirane beležnice u Goodnotesu, uvezene obe',
      folderIconUnknown: 'Nepoznate ikone fascikli: podrazumevana ikona',
      backgroundMissing: 'Stranice bez pozadine (PDF nedostaje ili je nečitljiv)',
    },
  },
};
