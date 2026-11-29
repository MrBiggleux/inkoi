import { create } from 'zustand';
import { NARROW } from '@/bestiaire/dockContext';
import { zoneOf } from '@/bestiaire/docking';
import { useLayout } from './layout';

export type SettingsTab =
  'general' | 'shortcuts' | 'appearance' | 'sync' | 'ai' | 'connectors' | 'imports' | 'data';
/** Boîte de dialogue ouverte sur une page. */
export type PageDialog = {
  type: 'move' | 'export' | 'saveTemplate' | 'cover' | 'version';
  pageId: string;
  /** Version à nommer (`version`, V1.3) ; sans elle, une nouvelle version est enregistrée. */
  versionId?: string;
  /** Nom actuel de cette version. */
  label?: string | null;
  /** « Déplacer vers… » de plusieurs pages (sélection de l'arbre, E1.1), `pageId` en tête. */
  pageIds?: string[];
};

/** Onglet de la vue GitHub. */
export type GitHubTab = 'issues' | 'pulls' | 'projects' | 'repos' | 'stats';

interface UiState {
  /** Vue principale : la page ouverte, la bibliothèque (#84) ou l'accueil (#88). */
  view: 'page' | 'library' | 'home' | 'github';
  /** Ouvre la bibliothèque (une page ouverte ensuite la remplace). */
  showLibrary: () => void;
  /** Ouvre l'accueil (une page ouverte ensuite le remplace). */
  showHome: () => void;
  /** Vue GitHub : issues (C3.3), projets (C3.5) ou dépôts (C3.7). */
  showGitHub: (tab?: GitHubTab) => void;
  /** Onglet de la vue GitHub, gardé d'une ouverture à l'autre. */
  githubTab: GitHubTab;
  paletteOpen: boolean;
  templatesOpen: boolean;
  /** Fenêtre des réglages ouverte. */
  settingsOpen: boolean;
  /** Fenêtre de la corbeille ouverte. */
  trashOpen: boolean;
  /** Section affichée, gardée d'une ouverture à l'autre. */
  settingsTab: SettingsTab;
  /** Ligne de base de données ouverte dans le panneau de détail. */
  openRow: { pageId: string; rowId: string } | null;
  dialog: PageDialog | null;
  /** Sur petit écran, les panneaux recouvrent la page : on les referme après une action. */
  closeSidebarOnMobile: () => void;
  setPaletteOpen: (open: boolean) => void;
  setTemplatesOpen: (open: boolean) => void;
  setTrashOpen: (open: boolean) => void;
  /** Ouvre les réglages sur `tab`, sinon sur la dernière section affichée. */
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setOpenRow: (row: { pageId: string; rowId: string } | null) => void;
  setDialog: (dialog: PageDialog | null) => void;
}

export const isNarrowScreen = () =>
  typeof window !== 'undefined' && window.matchMedia(NARROW).matches;

/** Sur petit écran, replie les zones latérales (tiroirs) qui recouvrent la page. */
function closeDrawers() {
  if (!isNarrowScreen()) return;
  const { collapse } = useLayout.getState();
  collapse('left');
  collapse('right');
}

/**
 * Barre latérale (bouton de la barre de titre, Ctrl+\) : la zone du panneau Pages, repliée ou
 * dépliée ; Pages rouvert s'il était fermé (#82).
 */
export function toggleSidebar() {
  const { docking, show, toggleZone, setFocus, focus } = useLayout.getState();
  if (focus) setFocus(false);
  const zone = zoneOf(docking, 'pages');
  if (docking.hidden.includes('pages')) show('pages');
  else toggleZone(zone);
}

export const useUiStore = create<UiState>((set) => ({
  view: 'page',
  showLibrary: () => {
    closeDrawers();
    set({ view: 'library', paletteOpen: false });
  },
  showHome: () => {
    closeDrawers();
    set({ view: 'home', paletteOpen: false });
  },
  showGitHub: (tab) => {
    closeDrawers();
    set((s) => ({ view: 'github', paletteOpen: false, githubTab: tab ?? s.githubTab }));
  },
  githubTab: 'issues',
  paletteOpen: false,
  templatesOpen: false,
  settingsOpen: false,
  trashOpen: false,
  settingsTab: 'appearance',
  openRow: null,
  dialog: null,
  closeSidebarOnMobile: closeDrawers,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setTemplatesOpen: (templatesOpen) => {
    closeDrawers();
    set({ templatesOpen, paletteOpen: false });
  },
  setTrashOpen: (trashOpen) => {
    closeDrawers();
    set({ trashOpen, paletteOpen: false });
  },
  openSettings: (tab) => {
    closeDrawers();
    set((s) => ({ settingsOpen: true, settingsTab: tab ?? s.settingsTab, paletteOpen: false }));
  },
  closeSettings: () => set({ settingsOpen: false }),
  setOpenRow: (openRow) => set({ openRow }),
  setDialog: (dialog) => set({ dialog }),
}));
