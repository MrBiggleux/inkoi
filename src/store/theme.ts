import { create } from 'zustand';
import {
  clampSidebarWidth,
  DEFAULT_THEME,
  keepSidebarLayout,
  pairedTheme,
  parseTheme,
  themeToCssVars,
  type Theme,
} from '@/features/theme/tokens';
import { storage } from '@/lib/storage';

const THEME_KEY = 'ui.theme';
const FOLLOW_SYSTEM_KEY = 'ui.followSystem';

interface ThemeState {
  theme: Theme;
  /** Bascule automatiquement entre clair et sombre selon le système. */
  followSystem: boolean;
  load: () => Promise<void>;
  /** Remplace le thème (préréglage, import) ou le modifie via une fonction. */
  setTheme: (next: Theme | ((current: Theme) => Theme)) => void;
  /** Applique un préréglage en conservant la disposition de la barre latérale. */
  applyPreset: (preset: Theme) => void;
  /** Largeur de la barre latérale (poignée de redimensionnement), sans créer de thème « perso ». */
  setSidebarWidth: (width: number) => void;
  /** Passe au thème de luminosité opposée (bouton soleil / lune). */
  toggleDark: () => void;
  setFollowSystem: (follow: boolean) => void;
  /** Aligne le thème sur la préférence du système, si le suivi est actif. */
  syncWithSystem: (systemDark: boolean) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: DEFAULT_THEME,
  followSystem: true,

  async load() {
    const [saved, follow] = await Promise.all([
      storage.getSetting<unknown>(THEME_KEY),
      storage.getSetting<boolean>(FOLLOW_SYSTEM_KEY),
    ]);
    set({ ...(saved ? { theme: parseTheme(saved) } : {}), followSystem: follow ?? true });
    get().syncWithSystem(window.matchMedia('(prefers-color-scheme: dark)').matches);
  },

  setTheme(next) {
    const theme = typeof next === 'function' ? next(get().theme) : next;
    set({ theme });
    // Les curseurs émettent beaucoup d'événements : on regroupe les écritures.
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void storage.setSetting(THEME_KEY, theme), 300);
  },

  applyPreset(preset) {
    get().setTheme(keepSidebarLayout(preset, get().theme));
  },

  setSidebarWidth(width) {
    get().setTheme((t) => ({
      ...t,
      layout: { ...t.layout, sidebarWidth: clampSidebarWidth(width) },
    }));
  },

  toggleDark() {
    // Choisir manuellement la luminosité désactive le suivi du système.
    get().setFollowSystem(false);
    get().applyPreset(pairedTheme(get().theme));
  },

  setFollowSystem(followSystem) {
    set({ followSystem });
    void storage.setSetting(FOLLOW_SYSTEM_KEY, followSystem);
    if (followSystem)
      get().syncWithSystem(window.matchMedia('(prefers-color-scheme: dark)').matches);
  },

  syncWithSystem(systemDark) {
    const { followSystem, theme } = get();
    if (followSystem && theme.dark !== systemDark) get().applyPreset(pairedTheme(theme));
  },
}));

/** Applique le thème au document : variables CSS, attributs et CSS libre. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(themeToCssVars(theme)))
    root.style.setProperty(name, value);
  root.dataset.sidebarSide = theme.layout.sidebarSide;
  root.dataset.density = theme.density;
  root.dataset.theme = theme.dark ? 'dark' : 'light';
  root.classList.toggle('reduce-motion', !theme.motion.enabled);
  root.style.colorScheme = theme.dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colors.surface);

  let style = document.getElementById('notylus-custom-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'notylus-custom-css';
    document.head.append(style);
  }
  style.textContent = theme.customCss;
}
