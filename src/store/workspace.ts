import { create } from "zustand";
import { storage } from "@/lib/storage";
import type { Page, PageCover, PageKind, PagePatch, PageSummary } from "@/lib/types";

/** Contenu initial d'une page créée (modèle, duplication, import). */
export interface PageInit {
  title?: string;
  icon?: string | null;
  content?: unknown;
  cover?: PageCover | null;
}

interface WorkspaceState {
  pages: PageSummary[];
  currentId: string | null;
  loaded: boolean;
  /**
   * Incrémenté quand le contenu d'une page change hors de son éditeur
   * (tâche cochée depuis l'agenda…) : la vue ouverte se recharge.
   */
  revisions: Record<string, number>;
  load: () => Promise<void>;
  open: (id: string | null) => void;
  create: (kind: PageKind, parentId?: string | null, init?: PageInit) => Promise<Page>;
  update: (id: string, patch: PagePatch) => Promise<Page>;
  /** Modifie le contenu d'une page depuis l'extérieur de son éditeur. */
  updateContent: (id: string, content: unknown) => Promise<void>;
  move: (id: string, parentId: string | null) => Promise<void>;
  duplicate: (id: string) => Promise<Page>;
  remove: (id: string) => Promise<void>;
}

const LAST_PAGE_KEY = "ui.lastPage";

// Partagé entre les appels : StrictMode exécute les effets deux fois en développement,
// et deux chargements concurrents créeraient deux pages d'accueil.
let loading: Promise<void> | null = null;

const toSummary = ({ content: _content, createdAt: _createdAt, cover: _cover, ...summary }: Page): PageSummary => summary;

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  pages: [],
  currentId: null,
  loaded: false,
  revisions: {},

  load() {
    loading ??= (async () => {
      let pages = await storage.listPages();
      if (pages.length === 0) {
        const { seedWorkspace } = await import("@/features/templates/seed");
        await seedWorkspace();
        pages = await storage.listPages();
      }
      const last = await storage.getSetting<string>(LAST_PAGE_KEY);
      // Sans page mémorisée : la première page racine (les positions sont propres à chaque niveau).
      const currentId = pages.some((p) => p.id === last) ? last : (childrenOf(pages, null)[0]?.id ?? null);
      set({ pages, currentId, loaded: true });
    })();
    return loading;
  },

  open(id) {
    set({ currentId: id });
    void storage.setSetting(LAST_PAGE_KEY, id);
  },

  async create(kind, parentId = null, init = {}) {
    let page = await storage.createPage({ kind, parentId, title: init.title ?? "", icon: init.icon ?? null });
    const patch: PagePatch = {
      ...(init.content !== undefined && { content: init.content }),
      ...(init.cover && { cover: init.cover }),
    };
    if (Object.keys(patch).length) page = await storage.updatePage(page.id, patch);
    set({ pages: [...get().pages, toSummary(page)] });
    get().open(page.id);
    return page;
  },

  async update(id, patch) {
    const page = await storage.updatePage(id, patch);
    // Seuls les champs de la barre latérale sont recopiés dans la liste.
    set({ pages: get().pages.map((p) => (p.id === id ? toSummary(page) : p)) });
    return page;
  },

  async updateContent(id, content) {
    await get().update(id, { content });
    set({ revisions: { ...get().revisions, [id]: (get().revisions[id] ?? 0) + 1 } });
  },

  async move(id, parentId) {
    const siblings = get().pages.filter((p) => p.parentId === parentId && p.id !== id);
    const position = Math.max(0, ...siblings.map((p) => p.position)) + 1;
    await get().update(id, { parentId, position });
  },

  async duplicate(id) {
    const source = await storage.getPage(id);
    const copy = await get().create(source.kind, source.parentId, {
      title: source.title ? `${source.title} (copie)` : "",
      icon: source.icon,
      content: source.content,
      cover: source.cover,
    });
    return copy;
  },

  async remove(id) {
    await storage.deletePage(id);
    const pages = await storage.listPages();
    const { currentId } = get();
    set({ pages });
    if (!pages.some((p) => p.id === currentId)) get().open(childrenOf(pages, null)[0]?.id ?? null);
  },
}));

/** Enfants directs d'une page, dans l'ordre de la barre latérale. */
export function childrenOf(pages: PageSummary[], parentId: string | null): PageSummary[] {
  return pages.filter((p) => p.parentId === parentId).sort((a, b) => a.position - b.position);
}

/** Chemin de la racine jusqu'à la page (fil d'Ariane). */
export function ancestorsOf(pages: PageSummary[], id: string): PageSummary[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const path: PageSummary[] = [];
  for (let current = byId.get(id); current; current = current.parentId ? byId.get(current.parentId) : undefined) {
    path.unshift(current);
  }
  return path;
}

/** Vrai si `candidate` est `id` ou l'une de ses descendantes (déplacement interdit). */
export function isSelfOrDescendant(pages: PageSummary[], id: string, candidate: string): boolean {
  return ancestorsOf(pages, candidate).some((p) => p.id === id);
}
