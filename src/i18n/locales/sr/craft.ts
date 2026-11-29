import type { Messages } from '../../index';

export const craft: Messages['craft'] = {
  settings: {
    guideCreate:
      'U Craftu (njegov interfejs nije preveden na srpski) otvorite „Connections” u bočnoj traci, kliknite na „Add Your First API Connection” i izaberite prostor, ili dokumente, koje uvozite.',
    guideCopy: 'Kopirajte adresu Craft Connect API-ja koju Craft prikazuje i nalepite je ispod.',
    guideToken:
      'Ako je veza zaštićena tokenom, nalepite i njega. Adresa i token ostaju u sistemskom privesku.',
    link: 'Adresa Craft Connect API-ja',
    replaceLink: 'Zameni adresu Craft Connect API-ja',
    linkSaved: 'Adresa sačuvana (skrivena)',
    token: 'Token (neobavezno)',
    replaceToken: 'Zameni token',
    tokenSaved: 'Token sačuvan (skriven)',
    optional: 'Samo ako veza traži token',
    save: 'Sačuvaj i testiraj',
    savedHint:
      'Veza je sačuvana u sistemskom privesku. Inkoi samo čita: ništa se ne menja u Craftu.',
    choose: 'Izaberi dokumente za uvoz',
    test: 'Testiraj vezu',
    testOk: {
      one: 'Povezano sa Craftom: {count} dokument',
      few: 'Povezano sa Craftom: {count} dokumenta',
      other: 'Povezano sa Craftom: {count} dokumenata',
    },
    removeToken: 'Ukloni token',
    forgetConnection: 'Zaboravi vezu',
    forgetTitle: 'Zaboraviti vezu sa Craftom?',
    forgetMessage:
      'Adresa Craft Connect API-ja i token se uklanjaju iz priveska. Već uvezene stranice ostaju u Inkoiju.',
    forget: 'Zaboravi',
  },
  import: {
    title: 'Uvoz iz Crafta',
    reportTitle: 'Uvoz iz Crafta',
    loading: 'Čitanje dokumenata prostora…',
    chooseHint:
      'Označite dokumente za uvoz: njihove podstranice idu za njima. Već uvezen dokument se prepisuje samo ako zatražite njegovo ažuriranje.',
    filter: 'Filtriraj dokumente',
    listLabel: 'Dokumenti Craft prostora',
    empty: 'Nema dokumenata u ovoj vezi.',
    untitled: 'Bez naslova',
    alreadyImported: 'Već uvezeno',
    selected: {
      one: 'Izabran {count} dokument',
      few: 'Izabrana {count} dokumenta',
      other: 'Izabrano {count} dokumenata',
    },
    import: 'Uvezi',
    cancel: 'Prekini',
    cancelling: 'Prekidanje…',
    preparing: 'Pretvaranje i upis stranica…',
    progress: 'Dokument {done} od {total}: {title}',
    rateHint:
      'Craft ograničava broj zahteva: otprilike jedan dokument na 0,65 sekunde. Ako se prekine, uvoz ništa ne upisuje.',
  },
};
