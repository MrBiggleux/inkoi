import type { Messages } from '../../index';

export const confluence: Messages['confluence'] = {
  settings: {
    cloudHint: 'Isti token kao za Jira Cloud',
    publicHint: 'Samo čitanje javnih prostora',
    bearerHint: 'Preporučeno (Confluence 7.9 i novije)',
    addressPlaceholder: 'https://tim.atlassian.net ili https://wiki.firma.rs',
    cloud: 'Confluence Cloud',
    serverHint: 'Confluence Server ili Data Center vaše firme',
    borrowedFrom: 'Preuzet sa Jira sajta „{name}”',
    borrow: 'Preuzmi token Jira sajta',
    borrowHint:
      'Preuzmite token Jira sajta „{name}”: ista adresa, isti Atlassian nalog. Prelazi iz jednog unosa priveska u drugi a da se ne prikaže.',
    anonymousHint:
      'Anonimno čitanje: vidljivi su samo javni prostori, bez omiljenih i praćenih stranica.',
    cloudTokenHint:
      'Atlassian API token važi i za Jiru i za Confluence; ostaje u privesku ključeva sistema.',
    bearerTokenHint: 'U Confluenceu: avatar → Podešavanja → Lični pristupni tokeni.',
    passwordHint:
      'Radije koristite lični pristupni token ako ga vaša verzija Confluencea podržava.',
    namePlaceholder: 'Viki tima',
    connectedAs: 'Prijavljeni kao {user}',
    anonymous: 'Anonimno čitanje',
    removeMessage: 'Već umetnute stranice ostaju prikazane.',
    addSite: 'Dodaj Confluence sajt',
    fromJiraTitle: 'Ista adresa kao Jira sajt: {url}',
    fromJira: 'Preuzmi „{name}” iz Jire',
  },
  watch: {
    title: 'Praćene stranice',
    listLabel: 'Praćene Confluence stranice',
    version: ' · verzija {version}',
    remote: 'praćena i u Confluenceu',
    openPage: 'Otvori {title} u Confluenceu',
    unfollow: 'Prestani da pratiš',
    empty:
      'Nema praćenih stranica: izaberite „Prati ovu stranicu” u meniju kartice ili liste Confluencea (desni klik ili taster Meni).',
    poll: 'Proveravaj praćene stranice u pozadini',
    pollHint:
      'Jedan zahtev za sve praćene stranice jednog sajta. Pauzirano van mreže i kad je prozor sakriven.',
    frequencyLabel: 'Učestalost provere praćenih stranica',
    notify: 'Obaveštavaj o izmenama',
    notifyHint:
      'Sistemsko obaveštenje kada neko drugi izmeni praćenu stranicu; vaše izmene se zanemaruju.',
  },
  follow: {
    follow: 'Prati ovu stranicu',
    followed: 'Pratite „{title}”',
    followRemote: 'Prati i u Confluenceu…',
    followedRemote: 'Pratite „{title}” u Notylusu i Confluenceu',
  },
  unavailable: {
    desktopOnly: 'Confluence stranice se prikazuju u desktop i mobilnoj aplikaciji.',
    page: 'ovu stranicu',
    list: 'ovu listu',
  },
  page: {
    fallbackTitle: 'Confluence stranica',
    openInConfluence: 'Otvori u Confluenceu',
    copyAddress: 'Kopiraj adresu',
    openLabel: '{title} — otvori u Confluenceu',
    blogpost: 'Blog objava',
    page: 'Stranica',
    modifiedBy: ' — izmenio/la {author}',
    version: ' · verzija {version}',
    followed: 'Praćena',
    refresh: 'Osveži',
    reload: 'Ponovo učitaj',
    delete: 'Obriši',
    unknownError: 'nepoznata greška',
  },
  list: {
    favourites: 'Omiljene Confluence stranice',
    watched: 'Praćene Confluence stranice',
    pages: { one: '{count} stranica', few: '{count} stranice', other: '{count} stranica' },
    pagesTruncated: {
      one: '{count}+ stranica',
      few: '{count}+ stranice',
      other: '{count}+ stranica',
    },
    favouritesTab: 'Omiljene',
    watchedTab: 'Praćene',
    site: 'Confluence sajt',
    noFavourites: 'Nema omiljenih stranica: dodajte ih zvezdicom u Confluenceu.',
    noWatched: 'Nema praćenih stranica.',
    truncated: {
      one: 'Lista je ograničena na prvu {count} stranicu.',
      few: 'Lista je ograničena na prve {count} stranice.',
      other: 'Lista je ograničena na prvih {count} stranica.',
    },
  },
};
