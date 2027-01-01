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
    'Stranicu je napravila ili izmenila novija verzija Inkoija: ažurirajte Inkoi da biste je menjali',
  awaitingJournal:
    'Stranica je stigla sa drugog uređaja pre svojih poslednjih izmena: moći ćete da je menjate čim one stignu. Ništa nije upisano',
  notAwaitingJournal:
    'Ova stranica više ne čeka svoje poslednje izmene: već može da se menja. Ništa nije kopirano',
  unknownKind: 'Ova verzija Inkoija ne poznaje ovaj tip stranice',
  invalidContent: 'Sadržaj odbijen: ne odgovara tipu stranice',
  whiteboardOutOfBounds: 'Ovaj objekat bi izašao izvan granica table: ništa nije sačuvano',
  docUpdateIncomplete:
    'Izmena nije sačuvana: nedostaje prethodni upis u ovu stranicu. Ništa nije izgubljeno, izmena čeka da bude sačuvana',
  rowImageChanged: 'Naslovna slika ili slika se u međuvremenu promenila: ništa nije premešteno',
  rowImageLost: 'Ovo premeštanje bi izgubilo sliku: ništa nije izmenjeno',
  imageNotAttachable:
    'Ova ugrađena slika ne može da postane prilog (nečitljiva je ili je u formatu koji ne prikazuju svi uređaji): ništa nije premešteno',
  coverNotShown:
    'Ovaj format slike se ne prikazuje kao naslovna slika unosa u dnevnik: ništa nije premešteno',
  journalLocked: 'Dnevnik je zaključan: otključajte ga da biste čitali ili menjali ovaj unos',
  journalWrongPassphrase: 'Pogrešna tajna fraza dnevnika',
  journalWrongRecovery: 'Pogrešan ključ za oporavak: proverite 24 reči i njihov redosled',
  journalAlreadyEnabled: 'Zaključavanje dnevnika je već uključeno',
  journalNotEnabled: 'Zaključavanje dnevnika nije uključeno',
  journalCorrupt: 'Dnevnik je nečitljiv: ništa nije izmenjeno',
  settingNotAllowed: 'Podešavanje nije dostupno iz interfejsa: {subject}',
  databaseBusy:
    'Baza je zauzeta sinhronizacijom, uvozom ili olakšavanjem stranica: pokušajte ponovo kada se to završi. Ništa nije izmenjeno',
  diskSpace: 'Nema dovoljno slobodnog prostora na disku: ništa nije izmenjeno',
  databaseDamaged:
    'Provera integriteta baze je pronašla problem: ništa nije izmenjeno. Izvezite podatke (Podešavanja › Podaci) pre bilo čega drugog',
  compactedDamaged:
    'Baza je sažeta, ali je njena provera zatim pronašla problem. Izvezite podatke (Podešavanja › Podaci) pre bilo čega drugog',
  spaceNotFound: 'Prostor nije pronađen',
  spaceNotEmpty: 'Ovaj prostor još sadrži stranice: prvo ih premestite ili obrišite',
  lastSpace: 'Poslednji prostor ne može da se obriše',
  versionNotFound: 'Verzija nije pronađena: možda je obrisana',
  versionCorrupt: 'Nečitljiva verzija: ništa nije izmenjeno',
  versionKindChanged: 'Ova stranica je promenila vrstu od ove verzije: vratite je kao kopiju',
  versionSealed: 'Verzija unosa iz dnevnika ne može da se kopira van dnevnika',
  pathNotAllowed: 'Lokacija nije dozvoljena: izaberite je u dijalogu',
  invalidAttachment: 'Prilog nije pronađen',
  io: 'Čitanje ili upis datoteke nije moguće',
  invalidInput: 'Neispravni parametri',
  aiNotConfigured: 'Nijedan AI dobavljač nije podešen',
  aiToolUnknown: 'Nepoznat alat ili isključen konektor: {subject}',
  aiToolNotConfirmed: 'Upis blokiran, bez vaše potvrde: {subject}',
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
  connectorTooLarge: '{subject} premašuje dozvoljenu veličinu',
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
  syncFolderMissing:
    'Sef nije pronađen u fascikli za sinhronizaciju: disk nije povezan, ili je sef premešten sa drugog uređaja?',
  syncPassphraseChanged: 'Tajna fraza sefa je promenjena: ponovo ga otključajte',
  syncVaultNotFound:
    'U ovoj fascikli nema sefa: proverite izabranu fasciklu ili sačekajte da alat za sinhronizaciju završi kopiranje',
  wrongPassphrase: 'Pogrešna tajna fraza',
  notAVault: 'Ova fascikla ne sadrži ispravan Inkoi sef',
  unsupportedVault: 'Ovaj sef koristi noviji format: ažurirajte Inkoi da biste ga sinhronizovali',
  vaultExists: 'Sef već postoji u ovoj fascikli',
  vaultCorrupt: 'Datoteka sefa je nečitljiva (nepotpuna ili izmenjena)',
  syncBusy: 'Sinhronizacija je u toku: pokušajte ponovo kada se završi. Ništa nije izmenjeno',
  vaultDifferent: 'Ova fascikla sadrži drugi sef: ništa nije izmenjeno',
  syncDestinationNotEmpty: 'Ova fascikla već sadrži druge datoteke: izaberite praznu fasciklu',
  syncSameFolder: 'Ova fascikla je već fascikla sefa: izaberite drugu',
  vaultCopyMismatch:
    'Ponovo pročitana kopija se razlikuje od izvornog sefa: uklonjena je, ništa drugo nije izmenjeno',
  syncFolderAhead:
    'Stara fascikla sadrži datoteke kojih nema u novoj, ili nisu čitljive ({subject}): neki drugi uređaj možda i dalje piše u nju, ili neka datoteka nedostaje. Prvo povežite ostale uređaje sa novom fasciklom i pustite ih da se sinhronizuju; ništa nije obrisano. Ako ste sigurni da ništa nećete izgubiti, izaberite „Zadrži je“ i obrišite fasciklu ručno',
  syncNotDownloaded:
    'Sef još nije ceo na ovom uređaju (datoteke koje još nisu preuzete: {subject}): nije kopiran, ništa nije izmenjeno. Zatražite od alata za sinhronizaciju da preuzme celu fasciklu sefa, pa pokušajte ponovo',
  syncFolderNotDownloaded:
    'Neke datoteke iz sefa još nisu na ovom uređaju, u staroj ili u novoj fascikli (datoteke koje još nisu preuzete: {subject}): stara fascikla nije obrisana, ništa nije izmenjeno. Zatražite od alata za sinhronizaciju da preuzme obe fascikle u celosti, pa pokušajte ponovo',
  vaultSymlink:
    'Sef sadrži simboličku vezu ({subject}): Inkoi je ne prati, kopija bi bila nepotpuna. Zamenite je fasciklom ili datotekom na koju pokazuje; ništa nije izmenjeno',
  syncOldFolderMissing:
    'Stara fascikla nije pronađena (disk nije povezan, ili je fascikla već obrisana): ništa nije obrisano. Povežite disk ponovo, ili izaberite „Zadrži je“ da se više ne nudi',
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
  webImportDisabled:
    'Čitanje veb stranica radi uvoza recepta nije dozvoljeno: uključite ga u prozoru za uvoz',
  noWebRecipe: 'Ova stranica ne objavljuje strukturisan recept: ništa nije uvezeno',
  notAnImage: 'Preuzeti fajl nije slika',
  downloadTooLarge: 'Preuzeti fajl je prevelik',
  commandNoFolder: 'Prvo izaberite radnu fasciklu ovog bloka',
  notACraftExport:
    'Ova datoteka nije Craft izvoz: u programu Craft izvezite fasciklu ili dokument u formatu Markdown',
  notAGoodnotesBackup:
    'Ova datoteka nije Goodnotes rezervna kopija: u programu Goodnotes, Podešavanja › Rezervna kopija, izvezite rezervnu kopiju (ZIP datoteku)',
  goodnotesUnreadable: 'Nečitljiva Goodnotes rezervna kopija ({subject}): ništa nije uvezeno',
  goodnotesImportRunning: 'Goodnotes uvoz je već u toku: sačekajte da se završi',
  noNotesToImport:
    'Nema beleški za uvoz: izaberite Markdown (.md) ili tekstualne (.txt) datoteke, ili fasciklu Obsidian trezora',
  keyringUnavailable:
    'Pristup sistemskom privesku za ključeve je odbijen, privezak je zaključan ili nije dostupan od pokretanja Inkoi-ja: ništa nije sačuvano ni obrisano. Ponovo pokrenite Inkoi i dozvolite pristup kada sistem to zatraži; na Linuxu instalirajte GNOME Keyring ili KWallet',
  keyringStaleItem:
    'Stara stavka u privesku za ključeve ne može da se obriše ({subject}): ništa nije sačuvano. Obrišite je ručno (Keychain Access na macOS-u: potražite navedeni servis, pa nalog), pa pokušajte ponovo.',
  notADocx: 'Ova datoteka nije Word dokument (.docx): u Word-u je sačuvajte u formatu .docx',
  bookCompose: 'Knjiga nije mogla da se složi (greška u Inkoi-ju, prijavite je)',
  bookFiguresChanged: 'Tabla ili dijagram u knjizi upravo se promenio: pokušajte ponovo',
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
