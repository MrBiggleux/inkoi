import type { Messages } from '../../index';

export const onenote: Messages['onenote'] = {
  settings: {
    guideRegister:
      'Registruj aplikaciju u Microsoft Entra (Azure portal › Registracije aplikacija › Nova registracija), za naloge iz bilo kog direktorijuma i lične Microsoft naloge.',
    guideRedirect:
      'Platforma „Mobilne i desktop aplikacije“, URI za preusmeravanje http://localhost (Inkoi odgovara na 127.0.0.1, slobodan port).',
    guidePermissions:
      'Delegirane dozvole za Microsoft Graph API: Notes.Read i User.Read, samo za čitanje. Tajna klijenta nije potrebna.',
    guideCopy: 'Kopiraj njen „ID aplikacije (klijenta)“ ispod.',
    openPortal: 'Otvori portal',
    clientId: 'ID aplikacije (klijenta)',
    save: 'Sačuvaj',
    saved: 'Identifikator je sačuvan.',
    connect: 'Prijavi se preko Microsofta',
    connecting: 'Prijava u pregledaču je u toku…',
    cancel: 'Otkaži',
    connected: 'Microsoft nalog je povezan.',
    connectedAs: 'Povezano: {account}',
    connectedAccount: 'Microsoft nalog',
    disconnect: 'Odjavi se',
    disconnectTitle: 'Odjaviti se iz OneNotea?',
    disconnectMessage:
      'Inkoi zaboravlja nalog (token napušta privezak ključeva). Već uvezene stranice ostaju. Da ukloniš i pristup kod Microsofta: Microsoft nalog › Privatnost › Aplikacije i usluge.',
    choose: 'Izaberi odeljke za uvoz',
  },
  import: {
    title: 'Uvoz iz OneNotea',
    loading: 'Čitanje tvojih beležnica…',
    chooseHint:
      'Označi odeljke za uvoz. Beležnica ili grupa odeljaka označava sve svoje odeljke. Već uvezena stranica ostaje kakva jeste.',
    treeLabel: 'OneNote beležnice',
    empty: 'U ovom nalogu nema beležnica.',
    selected: {
      one: '{count} odeljak izabran',
      few: '{count} odeljka izabrana',
      other: '{count} odeljaka izabrano',
    },
    import: 'Uvezi',
    cancel: 'Prekini',
    cancelling: 'Prekidanje…',
    preparing: 'Priprema…',
    progress: '{done}, {pending} na čekanju — {title}',
    pagesRead: {
      one: '{count} stranica pročitana',
      few: '{count} stranice pročitane',
      other: '{count} stranica pročitano',
    },
    rateHint:
      'Microsoft ograničava brzinu: velika beležnica traje nekoliko minuta. Slike i prilozi se preuzimaju usput. Ništa se ne upisuje pre kraja.',
    untitled: 'Bez naslova',
    expand: 'Proširi',
    collapse: 'Skupi',
    notebook: 'Beležnica',
    sectionGroup: 'Grupa odeljaka',
    section: 'Odeljak',
  },
  folderTitle: 'Uvezeno iz OneNotea — {date}',
};
