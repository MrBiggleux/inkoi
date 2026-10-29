import { create } from 'zustand';
import { HIGH_CONTRAST_PALETTES, paletteInfo } from '@/features/theme/palettes';
import {
  clampSidebarWidth,
  DEFAULT_THEME,
  keepSidebarLayout,
  pairedTheme,
  parseTheme,
  themeColorVars,
  themeToCssVars,
  type Theme,
} from '@/features/theme/tokens';
import { backend } from '@/lib/backend';

const THEME_KEY = 'ui.theme';
const FOLLOW_SYSTEM_KEY = 'ui.followSystem';
const SYSTEM_CONTRAST_KEY = 'ui.systemContrast';

interface ThemeState {
  theme: Theme;
  /** Bascule automatiquement entre clair et sombre selon le système. */
  followSystem: boolean;
  /**
   * Suit le contraste élevé du système (`prefers-contrast: more`, couleurs forcées de
   * Windows) : la palette à contraste élevé de la famille remplace alors celle du thème.
   */
  systemContrast: boolean;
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
  setSystemContrast: (follow: boolean) => void;
  /** Aligne le thème sur la préférence du système, si le suivi est actif. */
  syncWithSystem: (systemDark: boolean) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: DEFAULT_THEME,
  followSystem: true,
  systemContrast: true,

  async load() {
    const [saved, follow, contrast] = await Promise.all([
      backend.getSetting<unknown>(THEME_KEY),
      backend.getSetting<boolean>(FOLLOW_SYSTEM_KEY),
      backend.getSetting<boolean>(SYSTEM_CONTRAST_KEY),
    ]);
    set({
      ...(saved ? { theme: parseTheme(saved) } : {}),
      followSystem: follow ?? true,
      systemContrast: contrast ?? true,
    });
    get().syncWithSystem(window.matchMedia('(prefers-color-scheme: dark)').matches);
  },

  setTheme(next) {
    const theme = typeof next === 'function' ? next(get().theme) : next;
    set({ theme });
    // Les curseurs émettent beaucoup d'événements : on regroupe les écritures.
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void backend.setSetting(THEME_KEY, theme), 300);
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
    void backend.setSetting(FOLLOW_SYSTEM_KEY, followSystem);
    if (followSystem)
      get().syncWithSystem(window.matchMedia('(prefers-color-scheme: dark)').matches);
  },

  setSystemContrast(systemContrast) {
    set({ systemContrast });
    void backend.setSetting(SYSTEM_CONTRAST_KEY, systemContrast);
  },

  syncWithSystem(systemDark) {
    const { followSystem, theme } = get();
    // Des couleurs personnalisées fixent la famille : jamais effacées sans action explicite.
    if (followSystem && theme.dark !== systemDark && !theme.colors)
      get().applyPreset(pairedTheme(theme));
  },
}));

/** Contraste demandé par le système, au moment d'appliquer le thème. */
export interface SystemContrast {
  /** Palette à contraste élevé (`prefers-contrast: more` ou couleurs forcées). */
  high: boolean;
  /** Couleurs forcées de Windows : couleurs du système (`data-forced`). */
  forced: boolean;
}

/** Variables posées en ligne par le thème précédent, retirées avant d'appliquer le suivant. */
let inlineVars: string[] = [];

/**
 * Applique le thème au document : palette (`data-palette`, `data-kind`, styles/themes.css),
 * couleurs personnalisées, variables CSS, attributs et CSS libre. En contraste élevé, la
 * palette de contraste de la famille remplace celle du thème, sans ses couleurs personnalisées.
 */
export function applyTheme(
  theme: Theme,
  contrast: SystemContrast = { high: false, forced: false },
) {
  const root = document.documentElement;
  const kind = paletteInfo(theme.palette).kind;
  const palette = contrast.high ? HIGH_CONTRAST_PALETTES[kind] : theme.palette;
  const vars = {
    ...themeToCssVars(theme),
    ...(contrast.high || paletteInfo(theme.palette).highContrast ? {} : themeColorVars(theme)),
  };
  for (const name of inlineVars) if (!(name in vars)) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  inlineVars = Object.keys(vars);

  root.dataset.palette = palette;
  root.dataset.kind = kind;
  // Ancien attribut, gardé pour le CSS personnalisé de la v0.1.
  root.dataset.theme = kind;
  root.dataset.codeColors = theme.codeColors;
  if (contrast.forced) root.dataset.forced = 'on';
  else delete root.dataset.forced;
  root.dataset.sidebarSide = theme.layout.sidebarSide;
  root.dataset.density = theme.density;
  root.dataset.shadow = theme.shape.shadow;
  root.classList.toggle('reduce-motion', !theme.motion.enabled);
  root.style.colorScheme = kind;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-elev').trim());

  let style = document.getElementById('notylus-custom-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'notylus-custom-css';
    document.head.append(style);
  }
  style.textContent = theme.customCss;
}
