import type { Page, PageSummary } from '../types';
import { AI_PROVIDER_KEY, type AiConfig } from '../ai/types';
import { BackendError } from './errors';
import type { Backend } from './index';

/*
 * Moteur du navigateur : pages, réglages et pièces jointes dans IndexedDB, comme la version
 * SQLite. Les fonctions qui demandent le cœur Rust (connecteurs, synchronisation) refusent
 * avec `unavailableInBrowser`. Remplacé par le moteur de démonstration en F2.2 (ADR 0002).
 *
 * Comme `tauri.ts`, ce module est chargé par `await import` depuis `index.ts` : les modules
 * qui importent `backend` (liens, IA…) ne sont chargés qu'au moment de l'appel.
 */

const DB_NAME = 'notylus';
// v2 : pièces jointes.
const DB_VERSION = 2;

type StoreName = 'pages' | 'settings' | 'attachments';

interface StoredAttachment {
  id: string;
  name: string;
  data: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Chaque magasin n'est créé qu'une fois : la mise à jour d'une base existante garde ses pages.
      if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
      if (!db.objectStoreNames.contains('attachments'))
        db.createObjectStore('attachments', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Transforme une requête IndexedDB (à callbacks) en promesse. */
function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function toSummary({
  content: _content,
  createdAt: _createdAt,
  cover: _cover,
  ...summary
}: Page): PageSummary {
  return summary;
}

const unavailable = (): Promise<never> => Promise.reject(new BackendError('unavailableInBrowser'));

/** Demandes à l'IA en cours, interrompues par `aiCancel`. */
const aiRuns = new Map<string, AbortController>();

function createWebBackend(): Backend {
  // Base ouverte au premier accès : charger le module (tests, version web) ne touche à rien.
  let dbPromise: Promise<IDBDatabase> | null = null;

  // Une adresse `blob:` par pièce jointe et par session, réutilisée par tous les blocs qui l'affichent.
  const urls = new Map<string, Promise<string>>();

  async function attachment(id: string): Promise<StoredAttachment> {
    const found = await promisify<StoredAttachment | undefined>(
      (await store('attachments')).get(id),
    );
    if (!found) throw new BackendError('invalidAttachment', id);
    return found;
  }

  async function store(name: StoreName, mode: IDBTransactionMode = 'readonly') {
    dbPromise ??= openDb();
    return (await dbPromise).transaction(name, mode).objectStore(name);
  }

  async function allPages(): Promise<Page[]> {
    return promisify((await store('pages')).getAll());
  }

  async function getPage(id: string): Promise<Page> {
    const page = await promisify<Page | undefined>((await store('pages')).get(id));
    if (!page) throw new BackendError('pageNotFound', id);
    return page;
  }

  return {
    async listPages() {
      return (await allPages()).sort((a, b) => a.position - b.position).map(toSummary);
    },

    getPage,

    async createPage(input) {
      const siblings = (await allPages()).filter((p) => p.parentId === input.parentId);
      const now = new Date().toISOString();
      const page: Page = {
        id: crypto.randomUUID(),
        parentId: input.parentId,
        title: input.title,
        icon: input.icon ?? null,
        kind: input.kind,
        content: null,
        cover: null,
        position: Math.max(0, ...siblings.map((p) => p.position)) + 1,
        createdAt: now,
        updatedAt: now,
      };
      await promisify((await store('pages', 'readwrite')).add(page));
      return page;
    },

    async updatePage(id, patch) {
      if (patch.parentId) {
        // Même règle que le cœur Rust : pas de page placée dans sa propre descendance.
        const byId = new Map((await allPages()).map((p) => [p.id, p]));
        for (
          let current: string | null = patch.parentId;
          current;
          current = byId.get(current)?.parentId ?? null
        ) {
          if (current === id) throw new BackendError('invalidParent');
        }
      }
      const page = { ...(await getPage(id)), ...patch, updatedAt: new Date().toISOString() };
      await promisify((await store('pages', 'readwrite')).put(page));
      return page;
    },

    async deletePage(id) {
      const pages = await allPages();
      // Suppression en cascade, comme `ON DELETE CASCADE` côté SQLite.
      const doomed = new Set([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const p of pages) {
          if (p.parentId && doomed.has(p.parentId) && !doomed.has(p.id)) {
            doomed.add(p.id);
            grew = true;
          }
        }
      }
      const pagesStore = await store('pages', 'readwrite');
      await Promise.all([...doomed].map((d) => promisify(pagesStore.delete(d))));
    },

    async getSetting(key) {
      const value = await promisify((await store('settings')).get(key));
      return value ?? null;
    },

    async setSetting(key, value) {
      await promisify((await store('settings', 'readwrite')).put(value, key));
    },

    async saveAttachment(data, name) {
      const id = crypto.randomUUID();
      await promisify(
        (await store('attachments', 'readwrite')).add({
          id,
          name,
          data,
        } satisfies StoredAttachment),
      );
      return id;
    },

    attachmentUrl(id) {
      if (!urls.has(id)) {
        const url = attachment(id).then((a) => URL.createObjectURL(a.data));
        // Un échec n'est pas mémorisé : un nouvel essai relira la base.
        url.catch(() => urls.delete(id));
        urls.set(id, url);
      }
      return urls.get(id)!;
    },

    async openAttachment(id) {
      window.open(await this.attachmentUrl(id), '_blank', 'noopener');
    },

    async saveFile(fileName, data) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return true;
    },

    async aiComplete(request, onText) {
      const config = await this.getSetting<AiConfig>(AI_PROVIDER_KEY);
      if (!config) throw new BackendError('aiNotConfigured');
      // Import dynamique : le SDK n'est chargé que si l'IA est utilisée.
      const { completeInBrowser } = await import('../ai/web');
      const controller = new AbortController();
      aiRuns.set(request.opId, controller);
      try {
        const result = await completeInBrowser(config, request, controller.signal);
        if (!result) throw new BackendError('unavailableInBrowser');
        onText(result.text);
        return result;
      } catch (error) {
        if (controller.signal.aborted) return { text: '', cancelled: true };
        throw error;
      } finally {
        aiRuns.delete(request.opId);
      }
    },
    async aiCancel(opId) {
      aiRuns.get(opId)?.abort();
    },
    async aiStatus() {
      // Le navigateur garde la clé dans le réglage lui-même (pas de trousseau).
      const config = await this.getSetting<AiConfig>(AI_PROVIDER_KEY);
      const has = (provider: string) => config?.provider === provider && !!config.apiKey;
      return {
        anthropicKey: has('anthropic'),
        openaiKey: false,
        geminiKey: false,
        compatibleKey: has('compatible'),
      };
    },
    aiCheck: unavailable,
    async aiLocalModels(endpoint, _provider, key) {
      const { localModelsInBrowser } = await import('../ai/web');
      return localModelsInBrowser(endpoint, key);
    },
    aiCopilotStatus: () => Promise.resolve({ installed: false }),
    aiCopilotLogin: unavailable,
    aiCopilotLoginCancel: () => Promise.resolve(),

    // Les connecteurs s'exécutent côté Rust : la liste est vide, le reste est refusé.
    listConnectors: () => Promise.resolve([]),
    setConnectorEnabled: unavailable,
    getConnectorConfig: unavailable,
    setConnectorConfig: unavailable,
    invokeConnector: unavailable,

    async linkPreview(url) {
      const { previewInBrowser } = await import('./webLinks');
      return previewInBrowser(url);
    },
    async openUrl(url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    async notify(title, body) {
      if (!('Notification' in window)) return;
      if (Notification.permission === 'default') await Notification.requestPermission();
      if (Notification.permission === 'granted')
        new Notification(title, { body, icon: '/icon.svg' });
    },

    // La synchronisation lit et écrit un dossier du disque : réservée à l'application.
    syncStatus: unavailable,
    syncChooseFolder: unavailable,
    syncConnect: unavailable,
    syncUnlock: unavailable,
    syncNow: unavailable,
    syncConfigure: unavailable,
    syncDisconnect: unavailable,
  };
}

export const webBackend = createWebBackend();
