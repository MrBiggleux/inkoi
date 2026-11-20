import type { Messages } from '../../index';

export const errors: Messages['errors'] = {
  pageNotFound: 'Stranica nije pronađena',
  invalidParent: 'Stranica ne može biti smeštena u samu sebe ili u neku od svojih podstranica',
  database: 'Greška baze podataka',
  databaseUnavailable: 'Baza podataka nije dostupna: ponovo pokrenite aplikaciju',
  invalidData: 'Nečitljivi podaci',
  pageExists: 'Ova stranica već postoji: u međuvremenu se vratila (sinhronizacija ili uvoz)',
  corruptContent: 'Nečitljiv sadržaj stranice, sklonjen bez izmena',
  readOnlyContent:
    'Stranicu je napravila novija verzija Inkoija: njen sadržaj se ovde ne može menjati',
  unknownKind: 'Ova verzija Inkoija ne poznaje ovaj tip stranice',
  invalidContent: 'Sadržaj odbijen: ne odgovara tipu stranice',
  settingNotAllowed: 'Podešavanje nije dostupno iz interfejsa: {subject}',
  pathNotAllowed: 'Lokacija nije dozvoljena: izaberite je u dijalogu',
  invalidAttachment: 'Prilog nije pronađen',
  io: 'Čitanje ili upis datoteke nije moguće',
  invalidInput: 'Neispravni parametri',
  aiNotConfigured: 'Nijedan AI dobavljač nije podešen',
  aiDisabled: 'Administrator je isključio AI pomoć na ovom računaru ({subject})',
  aiConfigInvalid: 'Neispravna AI konfiguracija',
  aiApi: 'Greška AI servisa ({subject})',
  aiRefused: 'Model je odbio zahtev',
  aiKeyRejected: '{subject} je odbio ključ: proverite ga u podešavanjima',
  aiKeyMissing: 'Nema sačuvanog ključa za {subject}',
  aiBusy: '{subject} je preopterećen ili je dostignuto ograničenje: pokušajte ponovo za trenutak',
  aiContextExceeded: 'Tekst je predugačak za model {subject}: izaberite kraći odlomak',
  aiModelMissing: 'Model „{subject}” nije pronađen na serveru',
  aiServerUnreachable: 'Server nije dostupan ({subject}): da li je pokrenut?',
  aiBlocked:
    'Lokalna ili privatna adresa odbijena za onlajn servis ({subject}): za server na vašoj mreži izaberite „Lokalni model” ili „Kompatibilno sa OpenAI”',
  copilotMissing: 'GitHub Copilot CLI nije pronađen: instalirajte ga, pa pokušajte ponovo',
  copilotLogin: 'Prijava na GitHub Copilot CLI nije uspela',
  commandFailed: 'Spoljni program nije uspeo',
  connectorNotFound: 'Nepoznat konektor: {subject}',
  connectorDisabled: 'Konektor „{subject}” nije uključen',
  connectorActionNotFound: 'Nepoznata radnja: {subject}',
  connectorFailed: 'Konektor nije uspeo',
  connectorNotConfigurable: 'Konektor „{subject}” nema podešavanja',
  connectorNoSite:
    'Nijedan sajt nije podešen za ovaj konektor ({subject}): dodajte ga u Podešavanja → Konektori',
  connectorUnknownSite: 'Nepoznat sajt: {subject}',
  connectorSiteNotConfigured: 'Sajt {subject} nije podešen: dodajte ga u Podešavanja → Konektori',
  connectorDuplicateSite: 'Dva sajta imaju isti identifikator: {subject}',
  connectorInvalidReference: '„{subject}” nije ni ključ, ni identifikator, ni adresa',
  connectorUnrecognizedUrl: 'Ova adresa ne označava ni tiket ni stranicu: {subject}',
  connectorShortLink:
    'Kratke veze Confluence-a (/x/…) nisu prepoznate: otvorite stranicu i kopirajte njenu punu adresu',
  connectorIssueNotFound: 'Tiket {subject} nije pronađen ili nije vidljiv ovom nalogu',
  connectorPageNotFound: 'Stranica {subject} nije pronađena ili nije vidljiva ovom nalogu',
  connectorAccountRequired:
    'Ova radnja zahteva nalog: dodajte svoje podatke za prijavu sajtu ({subject})',
  connectorUnexpectedResponse: 'Neočekivan odgovor od {subject}',
  connectorBlocked:
    'Lokalna ili privatna adresa je odbijena ({subject}): za server u vašoj mreži uključite „Server u lokalnoj mreži” u podešavanjima sajta',
  connectorTokenRejected:
    '{subject} odbija podatke za prijavu: proverite e-adresu i API token (Cloud) ili lični pristupni token (sopstveni server)',
  connectorForbidden:
    '{subject} je odbio pristup; posle više neuspeha, Atlassian može zahtevati prijavu u pregledaču',
  connectorResourceNotFound: 'Nije pronađeno na {subject}: proverite adresu sajta',
  connectorRateLimited: '{subject} ograničava broj zahteva: pokušajte ponovo za trenutak',
  connectorApi: '{subject} je vratio grešku',
  connectorPullRequestNotFound: 'Pull request {subject} nije pronađen ili nije vidljiv ovom nalogu',
  connectorMissingScope: 'Token nema potreban opseg ({subject}): napravite novi sa tim opsegom',
  connectorSsoRequired:
    'Organizacija je zaštićena SAML-om ({subject}): odobrite token za ovu organizaciju na GitHub-u',
  connectorOwnPullRequest: 'Ne možete odobriti niti tražiti izmene na sopstvenom pull requestu',
  connectorDeviceCodeExpired: 'Kod za prijavu je istekao: ponovo započnite prijavu',
  connectorAuthorizationDenied: 'Prijava je odbijena na stranici GitHub-a',
  connectorDeviceFlowDisabled:
    'Prijava kodom je isključena za ovu OAuth aplikaciju ({subject}): uključite „Device Flow” u njenim podešavanjima na GitHub-u',
  invalidUrl: 'Neispravna adresa: {subject}',
  urlNotPublic: 'Lokalna ili privatna adresa: nema pregleda za ovaj link',
  httpStatus: 'Stranica je odgovorila {subject}',
  network: 'Greška mreže ({subject})',
  timeout: 'Vreme je isteklo ({subject})',
  syncNotConfigured: 'Sinhronizacija nije podešena',
  syncLocked: 'Sef je zaključan: unesite tajnu frazu',
  syncFolderMissing: 'Fascikla za sinhronizaciju nije pronađena (mrežni disk nije povezan?)',
  syncPassphraseChanged: 'Tajna fraza sefa je promenjena: ponovo ga otključajte',
  wrongPassphrase: 'Pogrešna tajna fraza',
  notAVault: 'Ova fascikla ne sadrži ispravan Inkoi sef',
  unsupportedVault: 'Ovaj sef koristi noviji format: ažurirajte Inkoi da biste ga sinhronizovali',
  vaultExists: 'Sef već postoji u ovoj fascikli',
  vaultCorrupt: 'Datoteka sefa je nečitljiva (nepotpuna ili izmenjena)',
  updateFailed: 'Ažuriranje nije uspelo',
  updateChecksum: 'Oštećena datoteka ažuriranja ({subject}): otisak se ne poklapa, obrisana je',
  updateSignature:
    'Ažuriranje odbijeno: potpis nedostaje ili nije ispravan. Ništa nije instalirano',
  notAnArchive: 'Ova datoteka nije Inkoi arhiva',
  unsupportedArchive: 'Arhivu je napravila novija verzija programa Inkoi: ažurirajte aplikaciju',
  notANotionExport:
    'Ova datoteka nije Notion izvoz: u programu Notion izaberite „Export”, format „Markdown & CSV”',
  transcribeModelMissing: 'Model za transkripciju nedostaje: prvo ga preuzmite',
  transcribeModelCorrupt:
    'Model za transkripciju je nepotpun ili izmenjen: obrisan je, preuzmite ga ponovo',
  transcribeFailed: 'Transkripcija nije uspela',
  aiTranscribeUnsupported: '{subject} ne transkribuje zvuk',
  audioTooLarge: 'Zvuk je prevelik za slanje (najviše 25 MB): transkribujte ga na ovom uređaju',
  commandBlocksDisabled:
    'Blokovi komandi su isključeni: uključite ih u Podešavanja › Opšte › Blokovi komandi',
  commandNoFolder: 'Prvo izaberite radnu fasciklu ovog bloka',
  notACraftExport:
    'Ova datoteka nije Craft izvoz: u programu Craft izvezite fasciklu ili dokument u formatu Markdown',
  keyringUnavailable:
    'Sistemski privezak za ključeve nije dostupan: ključ nije sačuvan (otključajte ga ili instalirajte GNOME Keyring ili KWallet na Linuxu)',
  interrupted: 'Dijalog je prekinut',
  cancelled: 'Operacija je otkazana: ništa nije upisano',
  internal: 'Interna greška',
  unavailableInBrowser: 'Dostupno samo u aplikaciji',
  unknown: 'Neočekivana greška ({subject})',
  withDetail: '{message}: {detail}',
};

export const errorsBare: Messages['errorsBare'] = {
  aiDisabled: 'Administrator je isključio AI pomoć na ovom računaru',
  aiApi: 'Greška AI servisa',
  aiBlocked:
    'Lokalna ili privatna adresa odbijena za onlajn servis: za server na vašoj mreži izaberite „Lokalni model” ili „Kompatibilno sa OpenAI”',
  connectorMissingScope: 'Token nema potreban opseg: napravite novi sa traženim opsegom',
  aiModelMissing: 'Nijedan model nije izabran za server',
  network: 'Greška mreže',
  timeout: 'Vreme je isteklo',
  connectorBlocked:
    'Lokalna ili privatna adresa je odbijena: za server u vašoj mreži uključite „Server u lokalnoj mreži” u podešavanjima sajta',
  connectorTokenRejected:
    'Podaci za prijavu su odbijeni: proverite e-adresu i API token (Cloud) ili lični pristupni token (sopstveni server)',
  connectorRateLimited: 'Servis ograničava broj zahteva: pokušajte ponovo za trenutak',
  connectorApi: 'Servis je vratio grešku',
};
