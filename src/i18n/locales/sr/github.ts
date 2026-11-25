import type { Messages } from '../../index';

export const github: Messages['github'] = {
  settings: {
    server: 'Server',
    serverHint: 'github.com, ili adresa vašeg GitHub Enterprise Servera',
    auth: {
      pat: 'Lični pristupni token',
      oauth: 'Prijava preko GitHuba',
      none: 'Samo javni repozitorijumi',
    },
    authHint: {
      pat: 'Klasični (ghp_…) ili sa preciznim dozvolama (github_pat_…)',
      oauth: 'Token dobijen prijavom pomoću koda',
      none: 'Anonimno čitanje, bez tokena',
    },
    tokenHint: 'Token se čuva u sistemskom privesku za ključeve, nikad u bazi ni u fajlu.',
    oauthHint: 'Token prijave preko GitHuba ostaje u sistemskom privesku za ključeve.',
    anonymousHint:
      'Javni repozitorijumi samo za čitanje, najviše 60 zahteva na sat; bez projekata i bez pisanja.',
    createToken: 'Napravi token (opsezi već popunjeni)',
    namePlaceholder: 'Lično, Posao…',
    addAccount: 'Dodaj nalog',
    removeTitle: 'Ukloniti nalog {name}?',
    removeMessage:
      'Njegov token se briše iz sistemskog priveska za ključeve. Kasnije se možete ponovo povezati.',
    connectedAs: 'Prijavljeni kao @{login}',
    anonymous: 'Anonimno čitanje',
    rateLimit: 'Preostalo {remaining} od {limit} zahteva',
    kinds: {
      classic: 'klasični token',
      fineGrained: 'token sa preciznim dozvolama',
      oauth: 'prijava preko GitHuba',
      app: 'token aplikacije',
      unknown: 'token',
    },
    missingScopes: 'Nedostaju opsezi: {scopes}. GitHub će odbiti funkcije kojima su potrebni.',
    unknownScopes:
      'Token sa preciznim dozvolama: GitHub ne otkriva njegova prava. Dodelite Contents i Metadata za čitanje, Issues i Pull requests za pisanje, i Projects za table.',
    newToken: 'Napravi potpun token',
    orToken: 'ili pomoću ličnog pristupnog tokena:',
    device: {
      start: 'Prijavi se preko GitHuba',
      reconnect: 'Ponovo se prijavi',
      hint: 'Bez kopiranja tokena: kod koji se unosi na GitHub stranici.',
      code: 'Kod za unos na GitHubu',
      copyAndOpen: 'Kopiraj kod i otvori GitHub',
      waiting: 'Čeka se vaše odobrenje…',
      expires: 'Kod važi {minutes} min.',
      done: 'GitHub nalog povezan: @{login}',
    },
  },

  outbox: {
    title: 'Izmene van mreže',
    hint: 'Napravljene bez mreže, šalju se same kada se ona vrati. Ako je neko u međuvremenu promenio ista polja na GitHubu, GitHub zadržava svoju verziju, a vaša vam se ponovo predlaže.',
    send: 'Pošalji sada',
    sending: 'Slanje…',
    needsReview: {
      one: 'Jedna GitHub izmena napravljena van mreže čeka vaš izbor (Podešavanja › Konektori › GitHub).',
      few: '{count} GitHub izmene napravljene van mreže čekaju vaš izbor (Podešavanja › Konektori › GitHub).',
      other:
        '{count} GitHub izmena napravljenih van mreže čeka vaš izbor (Podešavanja › Konektori › GitHub).',
    },
    stillOffline: 'Mreže i dalje nema: izmene i dalje čekaju.',
    report: 'Poslato: {sent} · u sukobu: {conflicts} · neuspešno: {failed}',
    status: {
      pending: 'Čeka mrežu',
      conflict: 'Promenjena i na GitHubu',
      failed: 'GitHub ju je odbio',
    },
    actions: {
      create_issue: 'Novi issue',
      update_issue: 'Izmena za',
      comment_issue: 'Komentar na',
      move_project_item: 'Premeštanje na tabli',
      add_to_project: 'Dodavanje na tablu',
      other: 'Izmena',
    },
    fields: {
      title: 'naslov',
      body: 'opis',
      state: 'stanje',
      labels: 'oznake',
      assignees: 'dodeljene osobe',
    },
    onGitHub: 'Na GitHubu:',
    yours: 'Vaša:',
    force: 'Ipak primeni',
    retry: 'Pokušaj ponovo',
    comment: 'Objavi kao komentar',
    discard: 'Odustani',
    discardTitle: 'Odustati od ove izmene?',
    discardMessage: 'Neće biti poslata GitHubu i ne može se povratiti.',
    commentIntro:
      'Izmena napravljena van mreže u Inkoiju, nije primenjena (u međuvremenu promenjena na GitHubu):',
    commentField: '**{field}**: {value}',
    commented: 'Vaša verzija je objavljena kao komentar.',
  },
};
