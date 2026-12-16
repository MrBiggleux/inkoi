import { t } from '@/i18n';
import { backend, type EngineError } from './backend';

export interface SyncDevice {
  id: string;
  name: string;
  lastSync: string;
}

export interface SyncConflict {
  pageId: string;
  title: string;
  /** Page contenant la version perdante, si elle apportait du contenu. */
  copyId: string | null;
}

export interface SyncReport {
  sent: number;
  received: number;
  deleted: number;
  conflicts: SyncConflict[];
  /** Pages modifiées ici par la synchronisation. */
  changed: string[];
  attachmentsSent: number;
  attachmentsReceived: number;
  /** Pièces jointes mises de côté par un retrait reçu d'un autre appareil (M2.3). */
  attachmentsSetAside: number;
  /** Copies du coffre de pièces jointes retirées ici, pas encore effacées (nouvel essai au passage suivant). */
  attachmentsUnremoved: number;
  /** Fichiers du coffre illisibles (abîmés, copie en cours), relus au passage suivant. */
  unreadable: number;
  /**
   * Fichiers du coffre que l'outil de synchronisation n'a pas encore téléchargés ici (#659) : ils
   * ont leur taille, pas leur contenu. Relus au passage suivant ; pas comptés dans `unreadable`.
   */
  notDownloaded: number;
  postponed: number;
  /** Versions écrites par une version plus récente d'Inkoi, laissées de côté (#94). */
  newer: number;
  /** Documents en Yjs (#101) : modifications publiées dans le journal. */
  docsSent: number;
  /** Documents en Yjs : documents qui ont reçu des modifications d'un autre appareil. */
  docsReceived: number;
  /** Coffre passé du format 1 au format 2 pendant ce passage (#102) : documents amorcés. */
  migrated: number | null;
  /** Espaces créés, renommés ou supprimés par un autre appareil (E1.5) : à relire. */
  spacesChanged?: boolean;
  /** Bibliothèque des décors changée par celle d'un autre appareil (#665) : à relire. */
  decorLibraryChanged?: boolean;
  /** Versions nommées publiées par cet appareil (V1.6). */
  versionsSent?: number;
  /** Versions nommées reçues d'un autre appareil (ou renommées là-bas) : le panneau les relit. */
  versionsReceived?: number;
  /** Documents dont le journal de cet appareil n'a pas pu être réparé ici (nouvel essai au passage suivant). */
  journalsUnhealed?: number;
  /** Pages touchées par #635 réparées pendant ce passage (#638), une seule fois. */
  docsRepaired?: number;
  /** Pages touchées par #635 laissées telles quelles (#638), dites une seule fois. */
  docsLeftAside?: number;
  devices: SyncDevice[];
  /** Autres appareils présents dans le coffre dont la fiche ne se lit pas encore ici (#659). */
  unreadDevices: string[];
}

export interface SyncStatus {
  configured: boolean;
  unlocked: boolean;
  folder: string | null;
  deviceId: string | null;
  deviceName: string;
  auto: boolean;
  lastSync: string | null;
  lastError: EngineError | null;
  lastReport: SyncReport | null;
  /**
   * Ancien dossier du coffre, resté en place après un déplacement (M2.5) : il n'est jamais retiré
   * d'office, son retrait est proposé à part.
   */
  previousFolder?: string | null;
}

export interface FolderInfo {
  /** Jeton du dossier choisi, à renvoyer à `connect` : l'interface ne manipule jamais de chemin. */
  token: string;
  /** Dossier du coffre : celui choisi, ou son sous-dossier « Inkoi » (affichage seulement). */
  vaultDir: string;
  exists: boolean;
  hasPages: boolean;
  /** Copies en conflit laissées par l'outil de synchronisation (#171). */
  foreign: ForeignFiles;
}

/**
 * Fichiers étrangers au coffre (#171) : copies en conflit de QSync, OneDrive, Syncthing… Inkoi
 * les ignore ; leur présence signale un outil de synchronisation qui a confondu deux états.
 */
export interface ForeignFiles {
  total: number;
  /** Les premiers, en chemins relatifs au coffre. */
  sample: string[];
}

/** Premier appareil (créer) ou suivant (rejoindre un coffre qui doit déjà être là). */
export type ConnectMode = 'create' | 'join';

export interface ConnectRequest {
  folderToken: string;
  passphrase: string;
  deviceName: string;
  remember: boolean;
  mode: ConnectMode;
  replaceLocal: boolean;
}

/** Ce que contient le dossier choisi pour déplacer ou copier le coffre (M2.5). */
export type DestinationState =
  /** Absent ou vide : le coffre peut y être copié. */
  | 'free'
  /** Il contient déjà ce coffre : l'appareil peut s'y relier sans copier. */
  | 'same-vault'
  | 'other-vault'
  /** Il contient autre chose qu'un coffre. */
  | 'occupied'
  /** C'est le dossier où l'appareil synchronise déjà. */
  | 'current';

export interface DestinationInfo {
  /** Jeton du dossier choisi, à renvoyer à `relocate` : l'interface ne manipule jamais de chemin. */
  token: string;
  /** Dossier que le coffre occuperait (affichage seulement). */
  vaultDir: string;
  state: DestinationState;
  /** Le dossier courant contient encore le coffre : sans lui, ni copie ni déplacement. */
  sourceAvailable: boolean;
}

/**
 * - `move` : copie contrôlée, puis l'appareil est relié au nouveau dossier ;
 * - `relink` : le dossier contient déjà ce coffre, l'appareil y est relié sans copier ;
 * - `copy` : copie contrôlée seulement, le dossier de synchronisation ne change pas.
 */
export type RelocateMode = 'move' | 'relink' | 'copy';

export interface RelocateRequest {
  folderToken: string;
  /** Identifiant de l'opération : son avancement et son annulation. */
  opId: string;
  mode: RelocateMode;
  /** Changer de dossier, coffre verrouillé : la phrase secrète (jamais gardée). */
  passphrase?: string;
  remember?: boolean;
}

export interface RelocateProgress {
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
  /** Tout est copié : la copie est relue. */
  verifying: boolean;
}

/** Ce qu'a fait le retrait (ou l'oubli) de l'ancien dossier du coffre. */
export interface OldFolderResult {
  /** Pièces jointes du nouveau dossier abîmées, réparées par l'exemplaire de l'ancien. */
  repaired: number;
  status: SyncStatus;
}

export interface RelocateResult {
  /** Fichiers et octets copiés et contrôlés (déplacer, copier). */
  files: number;
  bytes: number;
  /**
   * Changer de dossier : fichiers du dossier précédent ajoutés au nouveau, qui ne les avait pas ou
   * les avait en plus ancien (tous appareils confondus), contrôlés comme une copie.
   */
  carried: number;
  /** L'ancien dossier n'était plus lisible : rien n'a pu en être repris. */
  sourceMissing: boolean;
  /** Fichiers de l'ancien dossier qui n'ont pas pu être lus, laissés de côté. */
  unreadable: number;
  /**
   * Changer de dossier : fichiers du journal du nouveau dossier abîmés, alors que l'ancien les a
   * lisibles. Signalés, jamais remplacés ; ce que cet appareil en connaît y est renvoyé.
   */
  journalDamaged: number;
  /**
   * Changer de dossier : fichiers du coffre qui ne sont pas téléchargés sur cet appareil (#662),
   * dans l'ancien dossier ou dans le nouveau. Ni recopiés, ni remplacés : lus une fois arrivés.
   */
  notDownloaded: number;
  /**
   * Changer de dossier : pages dont une version, dans le nouveau dossier, n'est pas encore
   * téléchargée (#662). Elles ne sont pas renvoyées avant son arrivée.
   */
  pendingPages: number;
  /**
   * Changer de dossier : documents dont le journal de cet appareil ne se lisait pas d'un bout à
   * l'autre dans le nouveau dossier, couverts par un instantané de leur état (rien à faire).
   */
  healed: number;
  /** Changer de dossier : journaux de l'ancien dossier arrêtés devant un fichier manquant. */
  journalGaps: number;
  /** Changer de dossier : journaux de l'ancien dossier arrêtés devant un format plus récent. */
  journalNewer: number;
  /**
   * Changer de dossier : ce que le nouveau dossier n'a pas et que le passage suivant y publiera,
   * d'après l'état de cet appareil.
   */
  republish: { pages: number; docs: number };
  status: SyncStatus;
}

export const syncApi = {
  status: () => backend.syncStatus(),
  /** Choix du dossier par la boîte de dialogue native, ouverte par le cœur (`null` si annulé). */
  chooseFolder: () => backend.syncChooseFolder(),
  inspectFolder: (token: string) => backend.syncInspectFolder(token),
  checkFolder: () => backend.syncCheckFolder(),
  connect: (request: ConnectRequest) => backend.syncConnect(request),
  unlock: (passphrase: string, remember: boolean) => backend.syncUnlock(passphrase, remember),
  now: () => backend.syncNow(),
  configure: (settings: { deviceName?: string; auto?: boolean }) => backend.syncConfigure(settings),
  disconnect: () => backend.syncDisconnect(),
  /** Choix de la destination du coffre, par la boîte de dialogue native (`null` si annulé). */
  chooseDestination: () => backend.syncChooseDestination(),
  inspectDestination: (token: string) => backend.syncInspectDestination(token),
  relocate: (
    request: RelocateRequest,
    onProgress: (progress: RelocateProgress) => void,
    onChanged: (pages: string[]) => void,
  ) => backend.syncRelocate(request, onProgress, onChanged),
  cancelRelocate: (opId: string) => backend.syncRelocateCancel(opId),
  /** Retirer l'ancien dossier du coffre (après confirmation), ou le garder sans plus le proposer. */
  oldFolder: (action: 'remove' | 'forget') => backend.syncOldFolder(action),
};

/** Longueur minimale d'une phrase secrète de coffre. */
export const MIN_PASSPHRASE = 12;

export interface Strength {
  /** 0 (trop faible) à 4 (excellente). */
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
}

/**
 * Estimation simple de la robustesse : la longueur prime (une phrase de plusieurs mots vaut
 * mieux qu'un mot de passe court et compliqué), la variété des caractères aide un peu.
 */
export function passphraseStrength(passphrase: string): Strength {
  const length = [...passphrase].length;
  const words = passphrase
    .trim()
    .split(/[\s\-_.]+/)
    .filter((w) => w.length >= 3).length;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d\s]/].filter((r) =>
    r.test(passphrase),
  ).length;
  const repeated =
    /^(.)\1*$/.test(passphrase) ||
    /^(?:0123|1234|abcd|azer|qwer|motdepasse|password)/i.test(passphrase);
  let score = length < MIN_PASSPHRASE || repeated ? 0 : length < 16 ? 1 : length < 22 ? 2 : 3;
  if (score > 0 && (words >= 4 || classes >= 3)) score += 1;
  const clamped = Math.min(score, 4) as Strength['score'];
  // Libellés lus dans la langue courante, au moment de l'appel.
  const labels = [
    t('sync.strength.tooShort'),
    t('sync.strength.fair'),
    t('sync.strength.good'),
    t('sync.strength.veryGood'),
    t('sync.strength.excellent'),
  ];
  return {
    score: clamped,
    label:
      length < MIN_PASSPHRASE
        ? t('sync.strength.tooShortMin', { min: MIN_PASSPHRASE })
        : labels[clamped],
  };
}
