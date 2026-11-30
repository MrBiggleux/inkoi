import { create } from 'zustand';
import { backend } from '@/lib/backend';
import { delayedWrite } from '@/lib/hooks';
import {
  closeOthers,
  closeRight,
  closeTab,
  cycle,
  moveTab,
  navigate,
  prune,
  readTabs,
  syncRows,
  tabKey,
  togglePin,
  type RowLabel,
  type Tab,
  type Target,
} from '@/features/tabs/model';
import { useUiStore } from './ui';
import { TABS_KEY, useWorkspace } from './workspace';

/** Onglets fermés que « Rouvrir » peut ramener. */
const CLOSED_LIMIT = 20;

/**
 * Défilement et sélection de chaque onglet (#292) : seul l'onglet actif est monté, les autres
 * retrouvent leur place en revenant. Gardés en mémoire, pas au redémarrage. Par clé d'onglet
 * (`tabKey`) : une ligne ouverte en pleine page a sa place à elle, distincte de celle de sa base.
 */
export interface PageViewState {
  scroll: number;
  /** Sélection ProseMirror (`Selection.toJSON()`) d'un document. */
  selection?: unknown;
}
export const pageViewStates = new Map<string, PageViewState>();

interface TabsState {
  tabs: Tab[];
  /** Ce que montraient les onglets fermés, le plus récent en dernier. */
  closed: Target[];
  ready: boolean;
  /**
   * Onglet neuf, sur l'Accueil (bouton « + », raccourci `newTab`, #518) : il n'a pas encore de
   * page, et la première qui s'ouvre le remplit au lieu de remplacer l'onglet courant. Il
   * disparaît dès que l'on quitte l'Accueil. Jamais enregistré.
   */
  fresh: boolean;
  load: () => Promise<void>;
  /**
   * Ouvre une page dans un nouvel onglet, montré aussitôt (clic du milieu, Ctrl / ⌘ + clic ou
   * Entrée, menu : `app/pageOpener.tsx`) ; avec `rowId`, une ligne de cette base (ADR 0021 §4).
   * Une page déjà ouverte dans un onglet : cet onglet est montré, sans doublon (`navigate`).
   */
  openInNewTab: (pageId: string, rowId?: string | null) => void;
  /** Onglet neuf sur l'Accueil (`fresh`). */
  newTab: () => void;
  /** Ferme l'onglet neuf : la page de l'onglet courant revient, s'il y en a une. */
  closeFresh: () => void;
  /** Les onglets se désignent par leur clé (`tabKey`) : celle d'une page est son identifiant. */
  close: (key: string) => void;
  closeOthers: (key: string) => void;
  closeRight: (key: string) => void;
  reopen: () => void;
  move: (key: string, to: number) => void;
  togglePin: (key: string) => void;
  /** Onglet suivant (1) ou précédent (-1). */
  cycle: (step: 1 | -1) => void;
  /**
   * La base `pageId` vient d'être lue ou modifiée : les onglets de ses lignes prennent leur titre
   * et leur icône du jour, et celui d'une ligne disparue (`label` rend `null`) se ferme. Si c'est
   * la ligne affichée, sa base prend sa place.
   */
  syncRows: (pageId: string, label: (rowId: string) => RowLabel | null) => void;
}

/** Adresse de ce que montre la surface de contenu : la page courante, ou l'une de ses lignes. */
export function currentTarget(
  state: { currentId: string | null; currentRowId: string | null } = useWorkspace.getState(),
): Target | null {
  return state.currentId ? { pageId: state.currentId, rowId: state.currentRowId } : null;
}

/** Clé de l'onglet affiché (`tabKey`), `null` sans page ouverte. */
export const currentTabKey = () => {
  const target = currentTarget();
  return target ? tabKey(target) : null;
};

/** Onglet gardé le plus proche de `current` (à droite d'abord), `null` s'il n'en reste aucun. */
function nearestKept(tabs: Tab[], kept: Tab[], current: string): Tab | null {
  const i = tabs.findIndex((t) => tabKey(t) === current);
  for (let d = 1; d < tabs.length; d++) {
    for (const j of [i + d, i - d]) {
      if (tabs[j] && kept.includes(tabs[j])) return tabs[j];
    }
  }
  return null;
}

// Prochaine ouverture : dans un nouvel onglet plutôt qu'à la place de l'onglet courant.
let nextInNewTab = false;
/** Vue d'où l'onglet neuf a été ouvert : sa fermeture y ramène (#518). */
let freshFrom: ReturnType<typeof useUiStore.getState>['view'] = 'page';

export const useTabs = create<TabsState>((set, get) => {
  /** Ferme des onglets : l'onglet affiché passe à un voisin si le sien se ferme. */
  const closeMany = (kept: Tab[]) => {
    const { tabs, closed } = get();
    const gone = tabs.filter((t) => !kept.includes(t));
    if (!gone.length) return;
    const current = currentTabKey();
    const leaving = !!current && gone.some((t) => tabKey(t) === current);
    const next = leaving ? nearestKept(tabs, kept, current) : undefined;
    for (const tab of gone) pageViewStates.delete(tabKey(tab));
    set({
      tabs: kept,
      closed: [
        ...closed,
        ...gone.map(({ pageId, rowId }): Target => (rowId ? { pageId, rowId } : { pageId })),
      ].slice(-CLOSED_LIMIT),
    });
    // Hors d'une page (Accueil, onglet neuf, Bibliothèque), fermer l'onglet de la page courante
    // ne fait pas quitter la vue : sa voisine devient seulement la page courante (#518).
    const stay = useUiStore.getState().view !== 'page';
    if (next !== undefined)
      useWorkspace.getState().open(next?.pageId ?? null, next?.rowId, { stay });
  };

  return {
    tabs: [],
    closed: [],
    ready: false,
    fresh: false,

    async load() {
      if (get().ready) return;
      const saved = readTabs(await backend.getSetting<unknown>(TABS_KEY).catch(() => null));
      const { pages } = useWorkspace.getState();
      const known = new Set(pages.map((p) => p.id));
      let tabs = prune(saved, (id) => known.has(id));
      const current = currentTarget();
      if (current) tabs = navigate(tabs, null, current, true);
      set({ tabs, ready: true });
    },

    openInNewTab(pageId, rowId) {
      nextInNewTab = true;
      useWorkspace.getState().open(pageId, rowId);
      nextInNewTab = false;
    },

    newTab() {
      if (!get().fresh) freshFrom = useUiStore.getState().view;
      set({ fresh: true });
      useUiStore.getState().showHome();
    },

    closeFresh() {
      if (!get().fresh) return;
      set({ fresh: false });
      // Retour là où l'on était : la page courante, ou l'Accueil, la Bibliothèque, GitHub, par
      // l'action de la vue (tiroirs refermés, palette fermée).
      const ui = useUiStore.getState();
      if (freshFrom === 'home') return ui.showHome();
      if (freshFrom === 'library') return ui.showLibrary();
      if (freshFrom === 'github') return ui.showGitHub();
      const { currentId, currentRowId, open } = useWorkspace.getState();
      if (currentId) open(currentId, currentRowId);
    },

    close(key) {
      closeMany(closeTab(get().tabs, key));
    },
    closeOthers(key) {
      closeMany(closeOthers(get().tabs, key));
    },
    closeRight(key) {
      closeMany(closeRight(get().tabs, key));
    },

    reopen() {
      const { closed } = get();
      const known = new Set(useWorkspace.getState().pages.map((p) => p.id));
      // Une ligne supprimée depuis : sa base, à la lecture, referme l'onglet (`syncRows`).
      const index = closed.findLastIndex((target) => known.has(target.pageId));
      if (index < 0) return;
      set({ closed: closed.slice(0, index) });
      get().openInNewTab(closed[index].pageId, closed[index].rowId);
    },

    move(key, to) {
      set({ tabs: moveTab(get().tabs, key, to) });
    },
    togglePin(key) {
      set({ tabs: togglePin(get().tabs, key) });
    },

    cycle(step) {
      const { tabs, fresh } = get();
      // Depuis l'onglet neuf, le dernier de la rangée : le suivant est le premier, le précédent
      // le dernier des autres.
      const next = fresh
        ? step === 1
          ? tabs[0]
          : tabs.at(-1)
        : cycle(tabs, currentTabKey(), step);
      if (next) useWorkspace.getState().open(next.pageId, next.rowId);
    },

    syncRows(pageId, label) {
      if (!get().ready) return;
      const { currentId, currentRowId, open } = useWorkspace.getState();
      // La ligne affichée n'existe plus (supprimée ici, ou sur un autre appareil) : sa base prend
      // sa place, dans le même onglet. Ni erreur, ni page vide.
      if (currentId === pageId && currentRowId && !label(currentRowId)) open(pageId);
      const tabs = get().tabs;
      const next = syncRows(tabs, pageId, label);
      if (next === tabs) return;
      // Par clé, pas par objet : un onglet seulement renommé est un nouvel objet, et garde sa
      // place ; seul celui d'une ligne disparue la perd.
      const kept = new Set(next.map(tabKey));
      for (const tab of tabs) if (!kept.has(tabKey(tab))) pageViewStates.delete(tabKey(tab));
      set({ tabs: next });
    },
  };
});

// La surface de contenu suit l'onglet actif : toute ouverture (arbre, lien, palette, recherche,
// ligne en pleine page…) passe par `useWorkspace.open`, que les onglets suivent ici.
useWorkspace.subscribe((state, previous) => {
  const tabs = useTabs.getState();
  if (!tabs.ready) return;
  let next = tabs.tabs;
  if (state.pages !== previous.pages) {
    const known = new Set(state.pages.map((p) => p.id));
    next = prune(next, (id) => known.has(id));
  }
  const target = currentTarget(state);
  const from = currentTarget(previous);
  if (target && (!from || tabKey(target) !== tabKey(from))) {
    // L'onglet neuf est au bout de la rangée : la page qu'il reçoit y reste. Un geste qui ouvre de
    // lui-même un nouvel onglet (Ctrl / ⌘ + clic, Rouvrir) le place, lui, à droite de l'onglet
    // courant, comme sans onglet neuf.
    next =
      tabs.fresh && !nextInNewTab
        ? navigate(next, null, target, true)
        : navigate(next, from, target, nextInNewTab);
  }
  if (next !== tabs.tabs) useTabs.setState({ tabs: next });
});

// L'onglet neuf ne vit que sur l'Accueil : une page qui s'ouvre l'a rempli (ci-dessus), toute
// autre vue le referme.
useUiStore.subscribe((state) => {
  if (state.view !== 'home' && useTabs.getState().fresh) useTabs.setState({ fresh: false });
});

/** Réglage `ui.tabs` : les onglets, et celui d'une ligne s'il était affiché (`readActiveRow`). */
function saved() {
  const { currentId, currentRowId } = useWorkspace.getState();
  const tabs = useTabs.getState().tabs;
  return currentId && currentRowId
    ? { tabs, active: { pageId: currentId, rowId: currentRowId } }
    : { tabs };
}

// Onglets enregistrés peu après chaque changement (un seul écrit pour une rafale), envoyés sans
// attendre avant de changer de page ou de quitter (`delayedWrite`, `flushPendingSaves`).
const scheduleTabs = delayedWrite(400);
function saveSoon() {
  // Lus au moment d'écrire : la dernière liste de la rafale.
  scheduleTabs(() => backend.setSetting(TABS_KEY, saved()).catch(() => undefined));
}
useTabs.subscribe((state, previous) => {
  if (state.ready && state.tabs !== previous.tabs) saveSoon();
});
// Passer d'un onglet à l'autre ne change pas la liste : la ligne affichée, elle, se note quand
// même, pour la retrouver au lancement.
useWorkspace.subscribe((state, previous) => {
  if (!useTabs.getState().ready) return;
  if (state.currentRowId !== previous.currentRowId) saveSoon();
  else if (state.currentRowId && state.currentId !== previous.currentId) saveSoon();
});
