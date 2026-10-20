import type { Page, PageSummary } from "../types";
import type { Storage } from "./types";

const DB_NAME = "notylus";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("pages", { keyPath: "id" });
      db.createObjectStore("settings");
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

function toSummary({ content: _content, createdAt: _createdAt, cover: _cover, ...summary }: Page): PageSummary {
  return summary;
}

/** Stockage navigateur : même comportement que la version SQLite. */
export function createIndexedDbStorage(): Storage {
  const dbPromise = openDb();

  async function store(name: "pages" | "settings", mode: IDBTransactionMode = "readonly") {
    return (await dbPromise).transaction(name, mode).objectStore(name);
  }

  async function allPages(): Promise<Page[]> {
    return promisify((await store("pages")).getAll());
  }

  async function getPage(id: string): Promise<Page> {
    const page = await promisify<Page | undefined>((await store("pages")).get(id));
    if (!page) throw new Error(`page introuvable : ${id}`);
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
      await promisify((await store("pages", "readwrite")).add(page));
      return page;
    },

    async updatePage(id, patch) {
      if (patch.parentId) {
        // Même règle que le cœur Rust : pas de page placée dans sa propre descendance.
        const byId = new Map((await allPages()).map((p) => [p.id, p]));
        for (let current: string | null = patch.parentId; current; current = byId.get(current)?.parentId ?? null) {
          if (current === id) throw new Error("une page ne peut pas être placée dans elle-même ou dans une de ses sous-pages");
        }
      }
      const page = { ...(await getPage(id)), ...patch, updatedAt: new Date().toISOString() };
      await promisify((await store("pages", "readwrite")).put(page));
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
      const pagesStore = await store("pages", "readwrite");
      await Promise.all([...doomed].map((d) => promisify(pagesStore.delete(d))));
    },

    async getSetting(key) {
      const value = await promisify((await store("settings")).get(key));
      return value ?? null;
    },

    async setSetting(key, value) {
      await promisify((await store("settings", "readwrite")).put(value, key));
    },
  };
}
