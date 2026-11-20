import { create } from 'zustand';
import { backend } from '@/lib/backend';
import {
  closeOthers,
  closeRight,
  closeTab,
  cycle,
  moveTab,
  navigate,
  prune,
  readTabs,
  togglePin,
  type Tab,
} from '@/features/tabs/model';
import { useWorkspace } from './workspace';

/** Onglets enregistrés, relus au démarrage (clé lisible par l'interface : `UI_KEYS`). */
const TABS_KEY = 'ui.tabs';
/** Onglets fermés que « Rouvrir » peut ramener. */
const CLOSED_LIMIT = 20;

/**
 * Défilement et sélection de chaque page ouverte (#292) : seul l'onglet actif est monté, les
 * autres retrouvent leur place en revenant. Gardés en mémoire, pas au redémarrage.
 */
export interface PageViewState {
  scroll: number;
  /** Sélection ProseMirror (`Selection.toJSON()`) d'un document. */
  selection?: unknown;
}
export const pageViewStates = new Map<string, PageViewState>();

interface TabsState {
  tabs: Tab[];
  /** Pages des onglets fermés, la plus récente en dernier. */
  closed: string[];
  ready: boolean;
  load: () => Promise<void>;
  /** Ouvre une page dans un nouvel onglet (clic du milieu, Ctrl + clic, menu). */
  openInNewTab: (pageId: string) => void;
  close: (pageId: string) => void;
  closeOthers: (pageId: string) => void;
  closeRight: (pageId: string) => void;
  reopen: () => void;
  move: (pageId: string, to: number) => void;
  togglePin: (pageId: string) => void;
  /** Onglet suivant (1) ou précédent (-1). */
  cycle: (step: 1 | -1) => void;
}

/** Onglet gardé le plus proche de `current` (à droite d'abord), `null` s'il n'en reste aucun. */
function nearestKept(tabs: Tab[], kept: Tab[], current: string): string | null {
  const i = tabs.findIndex((t) => t.pageId === current);
  for (let d = 1; d < tabs.length; d++) {
    for (const j of [i + d, i - d]) {
      if (tabs[j] && kept.includes(tabs[j])) return tabs[j].pageId;
    }
  }
  return null;
}

// Prochaine ouverture : dans un nouvel onglet plutôt qu'à la place de l'onglet courant.
let nextInNewTab = false;

export const useTabs = create<TabsState>((set, get) => {
  /** Ferme des onglets : la page affichée passe à une voisine si la sienne se ferme. */
  const closeMany = (kept: Tab[]) => {
    const { tabs, closed } = get();
    const gone = tabs.filter((t) => !kept.includes(t)).map((t) => t.pageId);
    if (!gone.length) return;
    const current = useWorkspace.getState().currentId;
    const next = current && gone.includes(current) ? nearestKept(tabs, kept, current) : undefined;
    for (const id of gone) pageViewStates.delete(id);
    set({ tabs: kept, closed: [...closed, ...gone].slice(-CLOSED_LIMIT) });
    if (next !== undefined) useWorkspace.getState().open(next);
  };

  return {
    tabs: [],
    closed: [],
    ready: false,

    async load() {
      if (get().ready) return;
      const saved = readTabs(await backend.getSetting<unknown>(TABS_KEY).catch(() => null));
      const { pages, currentId } = useWorkspace.getState();
      const known = new Set(pages.map((p) => p.id));
      let tabs = prune(saved, (id) => known.has(id));
      if (currentId) tabs = navigate(tabs, null, currentId, true);
      set({ tabs, ready: true });
    },

    openInNewTab(pageId) {
      nextInNewTab = true;
      useWorkspace.getState().open(pageId);
      nextInNewTab = false;
    },

    close(pageId) {
      closeMany(closeTab(get().tabs, pageId));
    },
    closeOthers(pageId) {
      closeMany(closeOthers(get().tabs, pageId));
    },
    closeRight(pageId) {
      closeMany(closeRight(get().tabs, pageId));
    },

    reopen() {
      const { closed } = get();
      const known = new Set(useWorkspace.getState().pages.map((p) => p.id));
      const index = closed.findLastIndex((id) => known.has(id));
      if (index < 0) return;
      set({ closed: closed.slice(0, index) });
      get().openInNewTab(closed[index]);
    },

    move(pageId, to) {
      set({ tabs: moveTab(get().tabs, pageId, to) });
    },
    togglePin(pageId) {
      set({ tabs: togglePin(get().tabs, pageId) });
    },

    cycle(step) {
      const next = cycle(get().tabs, useWorkspace.getState().currentId, step);
      if (next) useWorkspace.getState().open(next);
    },
  };
});

// La page affichée suit l'onglet actif : toute ouverture (arbre, lien, palette, recherche…)
// passe par `useWorkspace.open`, que les onglets suivent ici.
useWorkspace.subscribe((state, previous) => {
  const tabs = useTabs.getState();
  if (!tabs.ready) return;
  let next = tabs.tabs;
  if (state.pages !== previous.pages) {
    const known = new Set(state.pages.map((p) => p.id));
    next = prune(next, (id) => known.has(id));
  }
  if (state.currentId && state.currentId !== previous.currentId) {
    next = navigate(next, previous.currentId, state.currentId, nextInNewTab);
  }
  if (next !== tabs.tabs) useTabs.setState({ tabs: next });
});

// Onglets enregistrés peu après chaque changement (un seul écrit pour une rafale).
let saveTimer: number | undefined;
useTabs.subscribe((state, previous) => {
  if (!state.ready || state.tabs === previous.tabs) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void backend.setSetting(TABS_KEY, { tabs: useTabs.getState().tabs }).catch(() => undefined);
  }, 400);
});
