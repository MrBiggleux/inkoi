import { isTauri } from "./platform";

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
  unreadable: number;
  postponed: number;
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
  lastError: string | null;
  lastReport: SyncReport | null;
}

export interface FolderInfo {
  /** Dossier du coffre : celui choisi, ou son sous-dossier « Notylus ». */
  vaultDir: string;
  exists: boolean;
  hasPages: boolean;
}

export interface ConnectRequest {
  vaultDir: string;
  passphrase: string;
  deviceName: string;
  remember: boolean;
  replaceLocal: boolean;
}

const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
};

export const syncApi = {
  status: () => invoke<SyncStatus>("sync_status"),
  inspect: (folder: string) => invoke<FolderInfo>("sync_inspect", { folder }),
  connect: (request: ConnectRequest) => invoke<SyncStatus>("sync_connect", { request }),
  unlock: (passphrase: string, remember: boolean) => invoke<SyncStatus>("sync_unlock", { passphrase, remember }),
  now: () => invoke<SyncReport>("sync_now"),
  configure: (settings: { deviceName?: string; auto?: boolean }) => invoke<SyncStatus>("sync_configure", { settings }),
  disconnect: () => invoke<SyncStatus>("sync_disconnect"),
  /** Boîte de dialogue native de choix d'un dossier. */
  async pickFolder(): Promise<string | null> {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const folder = await open({ directory: true, title: "Dossier de synchronisation" });
    return typeof folder === "string" ? folder : null;
  },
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
  const words = passphrase.trim().split(/[\s\-_.]+/).filter((w) => w.length >= 3).length;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d\s]/].filter((r) => r.test(passphrase)).length;
  const repeated = /^(.)\1*$/.test(passphrase) || /^(?:0123|1234|abcd|azer|qwer|motdepasse|password)/i.test(passphrase);
  let score = length < MIN_PASSPHRASE || repeated ? 0 : length < 16 ? 1 : length < 22 ? 2 : 3;
  if (score > 0 && (words >= 4 || classes >= 3)) score += 1;
  const clamped = Math.min(score, 4) as Strength["score"];
  const labels = ["Trop courte", "Moyenne", "Bonne", "Très bonne", "Excellente"];
  return { score: clamped, label: length < MIN_PASSPHRASE ? `Trop courte (${MIN_PASSPHRASE} caractères au moins)` : labels[clamped] };
}
