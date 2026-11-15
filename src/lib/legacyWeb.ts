import { BackendError } from './backend/errors';
import { buildArchive, withoutSecrets, type ArchiveManifest } from './archive';
import type { Page } from './types';

/*
 * Récupération des données de l'ancienne version web (IndexedDB, retirée par F2.3 et l'ADR 0002).
 * La base n'est lue qu'en lecture seule, jamais modifiée ni supprimée : l'utilisateur en garde la
 * maîtrise. Les données sortent en archive « toutes mes données », à importer dans l'application.
 */

const DB_NAME = 'notylus';

interface StoredAttachment {
  id: string;
  name: string;
  data: Blob;
}

/** Vrai si ce navigateur garde des pages de l'ancienne version web. */
export async function hasLegacyWebData(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || !('databases' in indexedDB)) return false;
  try {
    const databases = await indexedDB.databases();
    if (!databases.some((d) => d.name === DB_NAME)) return false;
    const db = await open();
    try {
      if (!db.objectStoreNames.contains('pages')) return false;
      return (await request(db.transaction('pages').objectStore('pages').count())) > 0;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Sans numéro de version : la base est ouverte telle quelle, jamais mise à niveau.
    const req = indexedDB.open(DB_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Base absente : on n'en crée surtout pas une vide.
    req.onupgradeneeded = () => {
      req.transaction?.abort();
      reject(new BackendError('invalidData', DB_NAME));
    };
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readAll<T>(db: IDBDatabase, name: string): Promise<T[]> {
  if (!db.objectStoreNames.contains(name)) return [];
  return request(db.transaction(name).objectStore(name).getAll() as IDBRequest<T[]>);
}

/** Archive de toutes les données de l'ancienne version web (clé d'IA retirée). */
export async function exportLegacyWebData(): Promise<{ blob: Blob; manifest: ArchiveManifest }> {
  const db = await open();
  try {
    const pages = await readAll<Page>(db, 'pages');
    const settings: Record<string, unknown> = {};
    if (db.objectStoreNames.contains('settings')) {
      const store = db.transaction('settings').objectStore('settings');
      const [keys, values] = await Promise.all([
        request(store.getAllKeys()),
        request(store.getAll()),
      ]);
      keys.forEach((key, i) => (settings[String(key)] = values[i]));
    }
    const stored = await readAll<StoredAttachment>(db, 'attachments');
    const attachments = await Promise.all(
      stored.map(async (a) => ({
        id: a.id,
        name: a.name,
        data: new Uint8Array(await a.data.arrayBuffer()),
      })),
    );
    const { bytes, manifest } = buildArchive(
      { pages, settings: withoutSecrets(settings), attachments },
      'Notylus web',
    );
    return {
      blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
      manifest,
    };
  } finally {
    db.close();
  }
}
