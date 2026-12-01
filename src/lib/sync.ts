import { t } from '@/i18n';
import { backend, type EngineError } from './backend';
import { isTauri } from './platform';

/** Synchronisation par dossier partagé : réservée à l'application (accès aux fichiers). */
export const syncAvailable = isTauri;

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
  unreadable: number;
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
  /** Versions nommées publiées par cet appareil (V1.6). */
  versionsSent?: number;
  /** Versions nommées reçues d'un autre appareil (ou renommées là-bas) : le panneau les relit. */
  versionsReceived?: number;
  devices: SyncDevice[];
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
