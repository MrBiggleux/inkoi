import { create } from 'zustand';
import { withRole } from '@/lib/book';
import type { BookRole } from '@/lib/types';
import { persist } from 'zustand/middleware';
import { withLook, type PageLook } from '@/features/appearance/model';
import { withFolderSettings, type FolderSettings } from '@/features/folders/model';
import { withJournal, type Mood } from '@/features/journal/model';
import {
  withCover,
  type BookCover,
  type LibraryFilter,
  type LibraryMode,
  type LibrarySort,
} from '@/features/library/model';
import { backend } from '@/lib/backend';
import type { PageDescription, PageMeta } from '@/lib/types';
import { toast } from './toasts';
import { describeError } from '@/i18n';

interface LibraryState {
  /** Métadonnées des pages (épinglé, apparence), lues en une fois. */
  metas: Map<string, PageMeta>;
  loaded: boolean;
  mode: LibraryMode;
  sort: LibrarySort;
  filter: LibraryFilter;
  /** Dossier intelligent montré à la place du filtre par type (#99) ; `null` : aucun. */
  smartFolder: string | null;
  load: () => Promise<void>;
  /** Couverture choisie (#85) ; `null` : celle par défaut. Les erreurs remontent à l'appelant. */
  setCover: (pageId: string, cover: BookCover | null) => Promise<void>;
  /** Réglages d'un dossier (#86), appliqués tout de suite et rétablis si l'écriture échoue. */
  setFolder: (pageId: string, patch: Partial<FolderSettings>) => Promise<void>;
  /** Apparence d'une page (#89) ; `null` rend un réglage au thème. Appliquée tout de suite. */
  setLook: (pageId: string, patch: { [K in keyof PageLook]?: PageLook[K] | null }) => Promise<void>;
  /** Humeur, météo ou date d'une entrée du journal (#110) ; `null` retire un champ. */
  setJournal: (
    pageId: string,
    patch: { date?: string; mood?: Mood | null; weather?: string | null },
  ) => Promise<void>;
  /** Rôle d'une partie de livre (L1.3) ; `chapter` (par défaut) retire la clé. */
  setBookRole: (pageId: string, role: BookRole) => Promise<void>;
  /** Épingle ou désépingle une page (étagère du haut de la bibliothèque). */
  togglePin: (pageId: string) => Promise<void>;
  /** Description d'une page (#287) ; `null` la retire. Appliquée tout de suite. */
  setDescription: (pageId: string, description: PageDescription | null) => Promise<void>;
  /** Étiquettes d'une page ; appliquées tout de suite, rétablies si l'écriture échoue. */
  setTags: (pageId: string, tags: string[]) => Promise<void>;
  /**
   * Renomme une étiquette sur toutes les pages (`to` : `null` la retire), en une transaction
   * du cœur. Rend le nombre de pages modifiées ; les erreurs remontent à l'appelant.
   */
  renameTag: (from: string, to: string | null) => Promise<number>;
  setMode: (mode: LibraryMode) => void;
  setSort: (sort: LibrarySort) => void;
  setFilter: (filter: LibraryFilter) => void;
  setSmartFolder: (id: string | null) => void;
}

/**
 * Bibliothèque (#84) : métadonnées des pages et préférences d'affichage (vue, tri, filtre),
 * gardées dans le stockage local comme la disposition des panneaux.
 */
export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => {
      /**
       * Écrit l'apparence d'une page tout de suite dans le store (réglage visible sans attendre),
       * puis dans la base ; rétablie et signalée si l'écriture échoue.
       */
      const writeAppearance = async (pageId: string, change: (appearance: unknown) => unknown) => {
        const previous = get().metas.get(pageId);
        const appearance = change(previous?.appearance ?? null);
        const optimistic: PageMeta = { pageId, pinned: false, tags: [], ...previous, appearance };
        set((s) => ({ metas: new Map(s.metas).set(pageId, optimistic) }));
        try {
          const meta = await backend.updatePageMeta(pageId, { appearance });
          set((s) => ({ metas: new Map(s.metas).set(pageId, meta) }));
        } catch (e) {
          set((s) => {
            const metas = new Map(s.metas);
            if (previous) metas.set(pageId, previous);
            else metas.delete(pageId);
            return { metas };
          });
          toast(describeError(e), 'error');
        }
      };
      /** Description écrite tout de suite dans le store, puis dans la base ; rétablie si échec. */
      const writeDescription = async (pageId: string, description: PageDescription | null) => {
        const previous = get().metas.get(pageId);
        const optimistic: PageMeta = {
          pageId,
          pinned: false,
          tags: [],
          appearance: null,
          ...previous,
        };
        delete optimistic.description;
        if (description?.text.trim()) optimistic.description = description;
        set((s) => ({ metas: new Map(s.metas).set(pageId, optimistic) }));
        try {
          const meta = await backend.updatePageMeta(pageId, { description });
          set((s) => ({ metas: new Map(s.metas).set(pageId, meta) }));
        } catch (e) {
          set((s) => {
            const metas = new Map(s.metas);
            if (previous) metas.set(pageId, previous);
            else metas.delete(pageId);
            return { metas };
          });
          toast(describeError(e), 'error');
        }
      };
      return {
        metas: new Map(),
        loaded: false,
        mode: 'covers',
        sort: 'recent',
        filter: 'all',
        smartFolder: null,
        async load() {
          const list = await backend.listPageMeta();
          set({ metas: new Map(list.map((m) => [m.pageId, m])), loaded: true });
        },
        async setCover(pageId, cover) {
          const appearance = withCover(get().metas.get(pageId)?.appearance ?? null, cover);
          const meta = await backend.updatePageMeta(pageId, { appearance });
          set((s) => ({ metas: new Map(s.metas).set(pageId, meta) }));
        },
        setLook(pageId, patch) {
          return writeAppearance(pageId, (a) => withLook(a, patch));
        },
        setFolder(pageId, patch) {
          return writeAppearance(pageId, (a) => withFolderSettings(a, patch));
        },
        setBookRole(pageId, role) {
          return writeAppearance(pageId, (a) => withRole(a, role));
        },
        setJournal(pageId, patch) {
          return writeAppearance(pageId, (a) => withJournal(a, patch));
        },
        setDescription: writeDescription,
        async setTags(pageId, tags) {
          const previous = get().metas.get(pageId);
          const optimistic: PageMeta = {
            pageId,
            pinned: false,
            appearance: null,
            ...previous,
            tags,
          };
          set((s) => ({ metas: new Map(s.metas).set(pageId, optimistic) }));
          try {
            const meta = await backend.updatePageMeta(pageId, { tags });
            set((s) => ({ metas: new Map(s.metas).set(pageId, meta) }));
          } catch (e) {
            set((s) => {
              const metas = new Map(s.metas);
              if (previous) metas.set(pageId, previous);
              else metas.delete(pageId);
              return { metas };
            });
            toast(describeError(e), 'error');
          }
        },
        async renameTag(from, to) {
          const changed = await backend.renameTag(from, to);
          // Une page sans autre métadonnée perd sa ligne : elle garde ici une entrée vide,
          // équivalente à l'absence (épingle et apparence par défaut).
          set((s) => {
            const metas = new Map(s.metas);
            for (const meta of changed) metas.set(meta.pageId, meta);
            return { metas };
          });
          return changed.length;
        },
        async togglePin(pageId) {
          const pinned = !get().metas.get(pageId)?.pinned;
          try {
            const meta = await backend.updatePageMeta(pageId, { pinned });
            set((s) => ({ metas: new Map(s.metas).set(pageId, meta) }));
          } catch (e) {
            toast(describeError(e), 'error');
          }
        },
        setMode: (mode) => set({ mode }),
        setSort: (sort) => set({ sort }),
        setFilter: (filter) => set({ filter, smartFolder: null }),
        setSmartFolder: (smartFolder) => set({ smartFolder }),
      };
    },
    {
      name: 'inkoi.library',
      partialize: (s) => ({
        mode: s.mode,
        sort: s.sort,
        filter: s.filter,
        smartFolder: s.smartFolder,
      }),
    },
  ),
);
