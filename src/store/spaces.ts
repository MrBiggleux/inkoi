import { useMemo } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { PERSONAL_SPACE, type Space, type SpacePatch } from '@/lib/types';
import { toast } from './toasts';

/** Bibliothèque, dossiers intelligents et tâches : l'espace affiché seul, ou tous. */
export type SpaceScope = 'current' | 'all';

/** Réglage de l'espace du journal (liste de `src-tauri/src/settings_access.rs`). */
const JOURNAL_SPACE_KEY = 'ui.journalSpace';

/**
 * Espaces (E1.4, ADR 0017) : la liste vient du cœur, qui tient aussi l'espace de chaque page.
 * Ici, l'espace affiché et le filtre, retenus par appareil (stockage local) : l'arbre, la
 * recherche et les créations à la racine les suivent. Avec un seul espace, rien ne change.
 */
interface SpacesState {
  spaces: Space[];
  /** Espace affiché dans l'arbre et où naissent les pages racines. */
  current: string;
  loaded: boolean;
  /** Bibliothèque, dossiers intelligents et tâches : l'espace affiché seul, ou tous. */
  scope: SpaceScope;
  /** Espace où naît la page du jour (réglage `ui.journalSpace`, synchronisé) ; `null` : défaut. */
  journalSpace: string | null;
  load: () => Promise<void>;
  setScope: (scope: SpaceScope) => void;
  setJournalSpace: (id: string) => Promise<void>;
  select: (id: string) => void;
  create: (name: string, color?: string | null, icon?: string | null) => Promise<Space | null>;
  update: (id: string, patch: SpacePatch) => Promise<void>;
  /** Monte (-1) ou descend (+1) un espace d'un rang. */
  shift: (id: string, step: -1 | 1) => Promise<void>;
  remove: (id: string) => Promise<boolean>;
}

const fail = (e: unknown) => toast(describeError(e), 'error');

export const useSpaces = create<SpacesState>()(
  persist(
    (set, get) => ({
      spaces: [],
      current: PERSONAL_SPACE,
      loaded: false,
      scope: 'current',
      journalSpace: null,

      async load() {
        const [spaces, journalSpace] = await Promise.all([
          backend.listSpaces(),
          backend.getSetting<string>(JOURNAL_SPACE_KEY).catch(() => null),
        ]);
        const current = spaces.some((s) => s.id === get().current)
          ? get().current
          : (spaces[0]?.id ?? PERSONAL_SPACE);
        set({ spaces, current, journalSpace: journalSpace ?? null, loaded: true });
      },

      setScope(scope) {
        set({ scope });
      },

      async setJournalSpace(id) {
        set({ journalSpace: id });
        try {
          await backend.setSetting(JOURNAL_SPACE_KEY, id);
        } catch (e) {
          fail(e);
        }
      },

      select(id) {
        if (id !== get().current && get().spaces.some((s) => s.id === id)) set({ current: id });
      },

      async create(name, color = null, icon = null) {
        try {
          const space = await backend.createSpace({ name, color, icon });
          set({ spaces: [...get().spaces, space] });
          return space;
        } catch (e) {
          fail(e);
          return null;
        }
      },

      async update(id, patch) {
        try {
          const space = await backend.updateSpace(id, patch);
          set({ spaces: get().spaces.map((s) => (s.id === id ? space : s)) });
        } catch (e) {
          fail(e);
        }
      },

      async shift(id, step) {
        const ids = get().spaces.map((s) => s.id);
        const from = ids.indexOf(id);
        const to = from + step;
        if (from < 0 || to < 0 || to >= ids.length) return;
        [ids[from], ids[to]] = [ids[to], ids[from]];
        try {
          set({ spaces: await backend.reorderSpaces(ids) });
        } catch (e) {
          fail(e);
        }
      },

      async remove(id) {
        try {
          await backend.deleteSpace(id);
        } catch (e) {
          fail(e);
          return false;
        }
        const spaces = get().spaces.filter((s) => s.id !== id);
        set({
          spaces,
          current: get().current === id ? (spaces[0]?.id ?? PERSONAL_SPACE) : get().current,
        });
        return true;
      },
    }),
    // Espace affiché et filtre propres à l'appareil ; la liste vient toujours du cœur.
    { name: 'inkoi.spaces', partialize: (s) => ({ current: s.current, scope: s.scope }) },
  ),
);

/** Nom affiché : l'espace « Personnel » d'origine a un nom vide, traduit ici. */
export const spaceName = (space: Pick<Space, 'id' | 'name'> | undefined) =>
  space?.name || (space?.id === PERSONAL_SPACE ? t('spaces.personal') : t('spaces.untitled'));

/** Plusieurs espaces : sans cela, l'interface reste celle d'avant les espaces. */
export const useHasSpaces = () => useSpaces((s) => s.spaces.length > 1);

/**
 * Espace du journal (#110) : celui choisi s'il existe encore, sinon « Personnel », sinon le
 * premier. `null` hors espaces chargés (le cœur prend alors l'espace par défaut).
 */
export function journalSpace(): string | null {
  const { loaded, spaces, journalSpace: chosen } = useSpaces.getState();
  if (!loaded) return null;
  for (const id of [chosen, PERSONAL_SPACE]) if (id && spaces.some((s) => s.id === id)) return id;
  return spaces[0]?.id ?? null;
}

/**
 * Filtre « espace » (E1.4) : une page en fait partie si l'on montre tous les espaces, s'il n'y en
 * a qu'un, ou si elle est dans l'espace affiché. Astuce React : le hook rend une fonction
 * mémorisée, à mettre dans les dépendances d'un `useMemo` qui filtre.
 */
export function useInScope(): (spaceId: string) => boolean {
  const single = useSpaces((s) => s.spaces.length < 2);
  const scope = useSpaces((s) => s.scope);
  const current = useSpaces((s) => s.current);
  return useMemo(
    () => (single || scope === 'all' ? () => true : (spaceId: string) => spaceId === current),
    [single, scope, current],
  );
}

/** Espace courant, ou celui où ranger une page racine (`null` hors espaces chargés). */
export const currentSpace = () => {
  const { loaded, current } = useSpaces.getState();
  return loaded ? current : null;
};

/**
 * Pages importées (Notion, Craft, OneNote) : leur dossier d'import rejoint l'espace affiché (E1.4).
 * Avec un seul espace, rien à faire. L'archive, elle, garde les espaces qu'elle contient.
 */
export async function importIntoCurrentSpace(folderId: string | null): Promise<void> {
  const { spaces, current, loaded } = useSpaces.getState();
  if (!folderId || !loaded || spaces.length < 2) return;
  try {
    await backend.movePageToSpace(folderId, current);
  } catch (e) {
    fail(e);
  }
}
