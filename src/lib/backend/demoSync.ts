import type { DestinationInfo, FolderInfo, SyncReport, SyncStatus } from '../sync';
import type { Backend } from './index';
import { BackendError, type ErrorCode } from './errors';

/*
 * Synchronisation simulée pour le moteur de démonstration (`demo.ts`) : l'écran des réglages se
 * parcourt en entier (créer, rejoindre, changer de dossier…), mais aucun dossier n'est lu ni
 * écrit, et rien n'est chiffré ni envoyé.
 *
 * Les refus sont ceux du cœur (`src-tauri/src/sync.rs`), avec les mêmes codes et dans le même
 * ordre : un écran qui marche ici ne doit pas être refusé là-bas. Seule la phrase secrète n'est
 * pas vérifiée : toutes ouvrent le coffre.
 *
 * Un navigateur n'ouvre pas le dialogue natif : chaque choix rend le dossier suivant d'une liste
 * fixe, pour que « Changer » passe en revue tous les cas.
 *
 * Chargé avec `demo.ts` : n'importe que des types et `errors.ts` (scripts/check-bundle.mjs).
 */

type SyncBackend = Pick<Backend, Extract<keyof Backend, `sync${string}`>>;

/**
 * État de départ, lu dans l'adresse (`?sync=…`) ; `missing` : coffre absent de son dossier ;
 * `undownloaded` : relié, mais l'outil de synchronisation n'a pas téléchargé ici les fichiers d'un
 * autre appareil (#659), dont la fiche ne se lit donc pas. Déplacer ou copier le coffre est alors
 * refusé, changer de dossier les compte, et l'ancien dossier ne se supprime pas (#662).
 */
export const DEMO_SYNC_STARTS = [
  'on',
  'locked',
  'missing',
  'locked-missing',
  'undownloaded',
] as const;
export type DemoSyncStart = (typeof DEMO_SYNC_STARTS)[number];

const OFF: SyncStatus = {
  configured: false,
  unlocked: false,
  folder: null,
  deviceId: null,
  deviceName: 'Navigateur (démo)',
  auto: false,
  lastSync: null,
  lastError: null,
  lastReport: null,
  previousFolder: null,
};

const DEVICE = 'd'.repeat(32);
const ONEDRIVE = '/Users/camille/OneDrive/Inkoi';
const NAS = '/Volumes/NAS/Inkoi';
/** Dossier où un autre appareil a déjà mis le coffre relié ici. */
const MOVED = '/Volumes/Maison/Inkoi';
const OCCUPIED = '/Users/camille/Documents/Inkoi';

/** Mise en place : un dossier vide, puis un qui contient déjà un coffre. */
const FOLDERS = [ONEDRIVE, NAS];
/** Déplacer, copier, changer de dossier : ce coffre, rien, un autre coffre, d'autres fichiers. */
const DESTINATIONS = [MOVED, '/Volumes/USB/Inkoi', '/Volumes/Bureau/Inkoi', OCCUPIED];

const none = () => ({ total: 0, sample: [] });

const fail = (code: ErrorCode, subject?: string): never => {
  throw new BackendError(code, subject);
};

export function createDemoSync(start: DemoSyncStart | null = null): SyncBackend {
  let status: SyncStatus = { ...OFF };
  /** Coffre que contient chaque dossier (son identifiant). */
  const vaults = new Map([
    [NAS, 'coffre-nas'],
    ['/Volumes/Bureau/Inkoi', 'coffre-bureau'],
  ]);
  /** Coffre relié ici. */
  let vault = '';
  const tokens = new Map<string, string>();
  let issued = 0;
  let picked = 0;
  let aimed = 0;

  const now = () => new Date().toISOString();
  // Fichiers d'un autre appareil pas encore téléchargés ici (#659) : relus à chaque passage.
  const undownloaded = start === 'undownloaded';
  // Les mêmes fichiers, vus par le déplacement du coffre (#662) : ni copiés, ni tenus pour lus.
  const hollow = undownloaded ? 14 : 0;
  const report = (): SyncReport => ({
    sent: 0,
    received: 0,
    deleted: 0,
    conflicts: [],
    changed: [],
    attachmentsSent: 0,
    attachmentsReceived: 0,
    attachmentsSetAside: 0,
    attachmentsUnremoved: 0,
    unreadable: undownloaded ? 1 : 0,
    notDownloaded: hollow,
    postponed: 0,
    newer: 0,
    docsSent: 0,
    docsReceived: 0,
    // Pages touchées par #635 (#638) : la démonstration n'en a pas, rien à réparer.
    docsRepaired: 0,
    docsLeftAside: 0,
    migrated: null,
    devices: [
      { id: DEVICE, name: status.deviceName, lastSync: now() },
      { id: 'e'.repeat(32), name: 'Portable de Camille', lastSync: now() },
    ],
    unreadDevices: undownloaded ? ['3fa2c19e'.padEnd(32, '0')] : [],
  });

  const grant = (dir: string) => {
    const token = `demo-${++issued}`;
    tokens.set(token, dir);
    return token;
  };
  const granted = (token: string): string => tokens.get(token) ?? fail('pathNotAllowed');
  const linked = () => void (status.configured || fail('syncNotConfigured'));
  /** Le dossier de synchronisation contient encore le coffre relié. */
  const present = () => vaults.get(status.folder ?? '') === vault;

  const link = (folder: string, deviceName = OFF.deviceName) => {
    vault = vaults.get(folder) ?? `coffre-${folder}`;
    vaults.set(folder, vault).set(MOVED, vault);
    status = {
      ...OFF,
      configured: true,
      unlocked: true,
      folder,
      deviceId: DEVICE,
      deviceName,
      auto: true,
    };
  };

  if (start) {
    link(ONEDRIVE);
    if (start.startsWith('locked')) status.unlocked = false;
    else status = { ...status, lastSync: now(), lastReport: report() };
    if (start.endsWith('missing')) vaults.delete(ONEDRIVE);
    // Verrouillé, le cœur ne l'apprend qu'en essayant d'ouvrir le coffre.
    if (start === 'missing') status.lastError = { code: 'syncFolderMissing' };
  }

  const folder = (token: string): FolderInfo => {
    const vaultDir = granted(token);
    const exists = vaults.has(vaultDir);
    return { token, vaultDir, exists, hasPages: exists, foreign: none() };
  };
  const destination = (token: string): DestinationInfo => {
    const vaultDir = granted(token);
    const found = vaults.get(vaultDir);
    return {
      token,
      vaultDir,
      state:
        vaultDir === status.folder
          ? 'current'
          : found
            ? found === vault
              ? 'same-vault'
              : 'other-vault'
            : vaultDir === OCCUPIED
              ? 'occupied'
              : 'free',
      sourceAvailable: present(),
    };
  };

  // Astuce TypeScript : une fonction `async` transforme un `throw` en promesse refusée, comme une
  // commande Tauri qui rend une erreur.
  return {
    syncStatus: async () => ({ ...status }),
    syncChooseFolder: async () => folder(grant(FOLDERS[picked++ % FOLDERS.length])),
    syncInspectFolder: async (token) => folder(token),
    async syncCheckFolder() {
      linked();
      if (!present()) fail('syncFolderMissing');
      return none();
    },
    async syncConnect({ folderToken, mode, deviceName }) {
      const { vaultDir, exists } = folder(folderToken);
      if (exists && mode === 'create') fail('vaultExists');
      if (!exists && mode === 'join') fail('syncVaultNotFound');
      tokens.delete(folderToken);
      link(vaultDir, deviceName);
      return { ...status };
    },
    async syncUnlock() {
      linked();
      if (!present()) fail('syncFolderMissing');
      status = { ...status, unlocked: true, lastError: null };
      return { ...status };
    },
    async syncNow() {
      linked();
      const code = !status.unlocked ? 'syncLocked' : !present() ? 'syncFolderMissing' : null;
      if (code) {
        status = { ...status, lastError: { code } };
        return fail(code);
      }
      const lastReport = report();
      status = { ...status, lastSync: now(), lastError: null, lastReport };
      return lastReport;
    },
    async syncConfigure(settings) {
      linked();
      status = { ...status, ...settings };
      return { ...status };
    },
    async syncDisconnect() {
      status = { ...OFF };
      return { ...status };
    },
    async syncChooseDestination() {
      linked();
      return destination(grant(DESTINATIONS[aimed++ % DESTINATIONS.length]));
    },
    async syncInspectDestination(token) {
      linked();
      return destination(token);
    },
    async syncRelocate({ folderToken, mode, passphrase }) {
      const dest = granted(folderToken);
      linked();
      if (mode !== 'relink' && !status.unlocked) fail('syncLocked');
      const { state, sourceAvailable } = destination(folderToken);
      if (state === 'current') fail('syncSameFolder');
      if (mode === 'relink') {
        // Changer de dossier : le coffre relié doit déjà être là.
        if (state === 'other-vault') fail('vaultDifferent');
        if (state !== 'same-vault') fail('syncVaultNotFound');
        if (!status.unlocked && !passphrase) fail('syncLocked');
      } else {
        // Copie contrôlée : la source d'abord, puis un dossier libre.
        if (!sourceAvailable) fail('notAVault');
        if (state === 'same-vault' || state === 'other-vault') fail('vaultExists');
        if (state === 'occupied') fail('syncDestinationNotEmpty');
        // Des fichiers du coffre ne sont pas téléchargés ici (#662) : rien n'est copié.
        if (hollow > 0) fail('syncNotDownloaded', String(hollow));
        vaults.set(dest, vault);
      }
      tokens.delete(folderToken);
      if (mode !== 'copy')
        status = {
          ...status,
          unlocked: true,
          folder: dest,
          lastError: null,
          previousFolder: sourceAvailable ? status.folder : null,
        };
      const copied = mode !== 'relink';
      return {
        files: copied ? 128 : 0,
        bytes: copied ? 4_200_000 : 0,
        carried: 0,
        sourceMissing: !sourceAvailable,
        unreadable: 0,
        // Changer de dossier : ni recopiés ni remplacés, et les pages concernées attendent (#662).
        notDownloaded: copied ? 0 : hollow,
        pendingPages: copied || hollow === 0 ? 0 : 2,
        journalDamaged: 0,
        healed: 0,
        journalGaps: 0,
        journalNewer: 0,
        republish: { pages: 0, docs: 0 },
        status: { ...status },
      };
    },
    syncRelocateCancel: async () => undefined,
    async syncOldFolder(action) {
      linked();
      if (action === 'remove' && !status.unlocked) fail('syncLocked');
      // Un double fait de zéros ne couvre rien (#662) : l'ancien dossier reste, et le dit.
      if (action === 'remove' && status.previousFolder && hollow > 0)
        fail('syncFolderNotDownloaded', String(hollow));
      if (action === 'remove' && status.previousFolder) vaults.delete(status.previousFolder);
      status = { ...status, previousFolder: null };
      return { repaired: 0, status: { ...status } };
    },
  };
}
