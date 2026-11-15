import { create } from 'zustand';

export type SettingsTab = 'general' | 'appearance' | 'sync' | 'ai' | 'connectors' | 'data';
/** Boîte de dialogue ouverte sur une page. */
export type PageDialog = { type: 'move' | 'export' | 'saveTemplate'; pageId: string };

/** Panneau affiché à côté de la barre d'activité. */
export type SidePanel = 'pages' | 'agenda';

interface UiState {
  sidebarOpen: boolean;
  sidePanel: SidePanel;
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
  toggleSidebar: () => void;
  /** Ouvre un panneau ; un second clic sur le panneau actif replie la barre latérale. */
  showPanel: (panel: SidePanel) => void;
  /** Sur petit écran, la barre recouvre la page : on la referme après une action. */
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
  typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches;

export const useUiStore = create<UiState>((set, get) => ({
  sidebarOpen: !isNarrowScreen(),
  sidePanel: 'pages',
  paletteOpen: false,
  templatesOpen: false,
  settingsOpen: false,
  trashOpen: false,
  settingsTab: 'appearance',
  openRow: null,
  dialog: null,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  showPanel(panel) {
    const { sidePanel, sidebarOpen } = get();
    if (sidePanel === panel && sidebarOpen) set({ sidebarOpen: false });
    else set({ sidePanel: panel, sidebarOpen: true });
  },
  closeSidebarOnMobile: () => {
    if (isNarrowScreen()) set({ sidebarOpen: false });
  },
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setTemplatesOpen: (templatesOpen) =>
    set({ templatesOpen, paletteOpen: false, ...(isNarrowScreen() && { sidebarOpen: false }) }),
  setTrashOpen: (trashOpen) =>
    set({ trashOpen, paletteOpen: false, ...(isNarrowScreen() && { sidebarOpen: false }) }),
  openSettings: (tab) =>
    set((s) => ({
      settingsOpen: true,
      settingsTab: tab ?? s.settingsTab,
      paletteOpen: false,
      ...(isNarrowScreen() && { sidebarOpen: false }),
    })),
  closeSettings: () => set({ settingsOpen: false }),
  setOpenRow: (openRow) => set({ openRow }),
  setDialog: (dialog) => set({ dialog }),
}));
