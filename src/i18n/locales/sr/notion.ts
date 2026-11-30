import type { Messages } from '../../index';

export const notion: Messages['notion'] = {
  settings: {
    connected: 'Povezano sa Notionom',
    workspace: ': {workspace}',
    user: ' ({name})',
    testOk: 'Veza je uspešna',
    forgetTitle: 'Zaboraviti Notion token?',
    forgetMessage: 'Uklanja se iz priveska ključeva sistema. Već uvezene stranice ostaju.',
    forget: 'Zaboravi',
    guideCreateBefore: 'Napravite ',
    guideCreateInternal: 'internu',
    guideCreateAfter:
      ' integraciju na Notion stranici integracija, samo sa mogućnošću „Čitanje sadržaja”.',
    openIntegrations: 'Otvori stranicu integracija',
    guideCopy: 'Kopirajte njenu „tajnu interne integracije” i nalepite je ispod.',
    guideShare:
      'U Notionu, na svakoj stranici ili bazi za uvoz: meni ⋯ › Veze › dodajte integraciju. Njene podstranice idu uz nju.',
    replaceToken: 'Zameni token',
    secret: 'Tajna integracije',
    tokenSaved: 'Token je sačuvan u privesku ključeva',
    save: 'Sačuvaj',
    savedHint:
      'Token se čuva u privesku ključeva sistema; nikad se ponovo ne prikazuje. Samo čitanje: ništa se ne šalje u Notion.',
    choose: 'Izaberi stranice za uvoz…',
    test: 'Testiraj vezu',
    forgetToken: 'Zaboravi token',
  },
  import: {
    title: 'Uvoz iz Notiona',
    updateTitle: {
      one: 'Ažurirati {count} već uvezenu stranicu?',
      few: 'Ažurirati {count} već uvezene stranice?',
      other: 'Ažurirati {count} već uvezenih stranica?',
    },
    quoted: '„{title}”',
    updateMessage: {
      one: '{titles}: njen naslov i sadržaj biće zamenjeni trenutnom verzijom iz Notiona. U suprotnom, ostaje kakva jeste.',
      few: '{titles}: njihovi naslovi i sadržaj biće zamenjeni trenutnom verzijom iz Notiona. U suprotnom, ostaju kakve jesu.',
      other:
        '{titles}: njihovi naslovi i sadržaj biće zamenjeni trenutnom verzijom iz Notiona. U suprotnom, ostaju kakve jesu.',
    },
    update: 'Ažuriraj',
    keep: {
      one: 'Zadrži je kakva jeste',
      few: 'Zadrži ih kakve jesu',
      other: 'Zadrži ih kakve jesu',
    },
    cancelling: 'Otkazivanje…',
    cancel: 'Otkaži uvoz',
    selected: {
      one: '{count} izabrana stavka',
      few: '{count} izabrane stavke',
      other: '{count} izabranih stavki',
    },
    import: 'Uvezi',
    loading: 'Čitanje deljenih stranica…',
    progress: '{done}, {pending} na čekanju — {title}',
    pagesRead: {
      one: '{count} pročitana stranica',
      few: '{count} pročitane stranice',
      other: '{count} pročitanih stranica',
    },
    preparing: 'Priprema…',
    rateHint:
      'Notion ograničava brzinu na 3 zahteva u sekundi: veliki prostor traje nekoliko minuta. Fajlovi se preuzimaju tokom čitanja. Ništa se ne upisuje pre kraja, a otkazivanje ne ostavlja nikakav trag.',
    chooseHint:
      'Označite stranice ili baze: njihove podstranice i baze idu uz njih. Ovde se pojavljuju samo stranice deljene sa integracijom.',
    filter: 'Filtriraj po naslovu',
    empty: 'Nema deljenih stranica: u Notionu dodajte integraciju željenim stranicama (⋯ › Veze).',
    treeLabel: 'Deljene Notion stranice',
    truncated: 'Više od {count} stavki: filtrirajte da biste pronašli ostale.',
    collapse: 'Skupi',
    expand: 'Proširi',
    untitled: 'Bez naslova',
    alreadyImported: 'Već uvezena',
  },
  folderTitle: 'Uvezeno iz Notiona — {date}',
  issues: {
    htmlKept: 'HTML zadržan kao običan tekst',
    unresolvedLink: 'Veza ka stranici ili fajlu kojeg nema u izvozu (tekst zadržan)',
    missingFile: 'Slika ili fajl nisu pronađeni u izvozu',
    imageAsAttachment: 'Slika zadržana kao priloženi fajl, bez bloka slike',
    remoteImage:
      'Udaljena slika nije sačuvana: blok zadržava adresu, koja možda više neće raditi (privremena veza, ograničen pristup)',
    metadataKept:
      'Slika zadržana sa metapodacima (lokacija, uređaj, autor): nisu mogli biti bezbedno uklonjeni',
    metaNotApplied: 'Oznake ili zakačenje nisu preneti za ovu stranicu: sama stranica je uvezena',
    unreadableText: 'Pogrešno kodiran tekst: nečitljivi znakovi zamenjeni',
    invalidCsv: 'Nečitljiva baza, zadržana takva kakva je u dokumentu',
    orphanFile: 'Fajl koji ne pominje nijedna stranica, dodat kao prilog',
    tooLarge: 'Tekstualni fajl je prevelik, zadržan kao prilog',
    unsupportedBlock: 'Notion blok bez ekvivalenta: tekst zadržan',
    viewPartial:
      'Prikaz baze delimično preuzet (filter „ili“, relativni datum) ili bez ekvivalenta',
    keptModified: 'Stranica izmenjena u Inkoiju: zadržana kakva jeste',
    missingInSource: 'Podstranica više nije u izvoru: zadržana u Inkoiju',
    attachmentDropped: 'Prilog koji stranica više ne navodi: datoteka ostaje, uz prethodnu verziju',
    rowAsPage:
      'Red već uvezene baze, dodat ili popunjen u međuvremenu: njegov sadržaj je sačuvan na stranici ispod baze',
    rowAmbiguous:
      'Redovi istog naslova koje ništa ne razlikuje: njihovi sadržaji su dodeljeni redosledom datoteka',
  },
};
