import type { Messages } from '../../index';

export const notices: Messages['notices'] = {
  open: 'Otvori',
  reminder: 'Podsetnik: {title}',
  tasks: 'Zadaci',
  atTime: ' u {time}',
  due: {
    today: 'rok je danas',
    tomorrow: 'rok je sutra',
    overdue: 'rok je prošao',
    on: 'rok {date}',
  },
  tray: {
    quickNote: 'Brza beleška',
    open: 'Otvori Inkoi',
    quit: 'Zatvori Inkoi',
    tooltip: 'Inkoi: podsetnici uključeni',
  },
  jira: {
    due: 'Rok u Jiri: {title}',
    assigned: 'Dodeljen Jira tiket: {key}',
    assignedMany: {
      one: 'Dodeljen vam je {count} Jira tiket',
      few: 'Dodeljena su vam {count} Jira tiketa',
      other: 'Dodeljeno vam je {count} Jira tiketa',
    },
    reminders: {
      sameDay: 'Istog dana u 9 h',
      dayBefore: 'Dan ranije u 9 h',
      none: 'Bez podsetnika',
    },
  },
  confluence: {
    followTitle: 'Pratiti i u Confluenceu?',
    followMessage:
      'Inkoi će vas dodati među posmatrače stranice „{title}” na {site}: stranica će se pratiti u Inkoiju i u Confluenceu, koji će vam slati i svoja obaveštenja.',
    followConfirm: 'Prati u Confluenceu',
    unfollowTitle: 'Prestati s praćenjem i u Confluenceu?',
    unfollowMessage:
      'Inkoi je dodao vaše praćenje stranice „{title}” u Confluenceu. Ukloniti ga i tamo?',
    unfollowConfirm: 'Ukloni i u Confluenceu',
    unfollowLocal: 'Samo u Inkoiju',
    changed: 'Izmenjena Confluence stranica: {title}',
    changedMany: {
      one: 'Izmenjena je {count} praćena Confluence stranica',
      few: 'Izmenjene su {count} praćene Confluence stranice',
      other: 'Izmenjeno je {count} praćenih Confluence stranica',
    },
    by: 'autor: {author}',
    version: 'verzija {version}',
  },
  staleEdit: {
    copyTitle: '{title} (lokalne izmene)',
    message:
      '„{title}” je izmenjena na drugom uređaju dok ste kucali: vaše poslednje izmene su u kopiji.',
    openCopy: 'Otvori kopiju',
    notWritten: 'Stranica se u međuvremenu promenila na drugom mestu: ništa nije upisano u nju.',
  },
  syncFailed: 'Sinhronizacija nije uspela: {error}.',
  importFolder: 'Uvezeni podaci — {date}',
  orphanFiles: 'Datoteke bez stranice',
};
