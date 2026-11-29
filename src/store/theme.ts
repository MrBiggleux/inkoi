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
import {
  asPersonal,
  cleanName,
  isPersonalId,
  MAX_PERSONAL_THEMES,
  readPersonalThemes,
  uniqueName,
} from '@/features/theme/personal';

const THEME_KEY = 'ui.theme';
const FOLLOW_SYSTEM_KEY = 'ui.followSystem';
const SYSTEM_CONTRAST_KEY = 'ui.systemContrast';
/** Thèmes personnels enregistrés (#92). */
const PERSONAL_KEY = 'ui.themes';
/** « L'interface suit la page » (ADR 0019). */
const FOLLOW_PAGE_KEY = 'ui.followPage';
/** « Afficher la barre de mise en forme » (ADR 0019 §2). */
const FORMAT_BAR_KEY = 'ui.formatBar';

interface ThemeState {
  theme: Theme;
  /** Bascule automatiquement entre clair et sombre selon le système. */
  followSystem: boolean;
  /**
   * Suit le contraste élevé du système (`prefers-contrast: more`, couleurs forcées de
   * Windows) : la palette à contraste élevé de la famille remplace alors celle du thème.
   */
  systemContrast: boolean;
  /**
   * « L'interface suit la page » (ADR 0019 §1) : la coque prend la teinte de la page ouverte.
   * Réglage de l'application, comme le suivi du système : ni exporté avec un thème, ni changé par
   * un préréglage.
   */
  followPage: boolean;
  /**
   * « Afficher la barre de mise en forme » (ADR 0019 §2) : la barre d'outils du document, masquée
   * par défaut pour tous. Réglage de l'application, hors du thème comme `followPage`.
   */
  formatBar: boolean;
  /** Réglages lus (`load`) : d'ici là, la coque ne se teinte pas (pas d'éclair au démarrage). */
  loaded: boolean;
  /** Thèmes personnels enregistrés (#92), dans l'ordre de la liste. */
  personal: Theme[];
  load: () => Promise<void>;
  /** Enregistre le thème actif comme thème personnel, et le garde actif (ses retouches suivent). */
  savePersonal: (name: string) => void;
  renamePersonal: (id: string, name: string) => void;
  duplicatePersonal: (id: string) => void;
  deletePersonal: (id: string) => void;
  applyPersonal: (id: string) => void;
  /** Ajoute des thèmes (pack importé), sous des noms libres ; renvoie ceux ajoutés. */
  addPersonal: (themes: Theme[]) => Theme[];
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
  setFollowPage: (follow: boolean) => void;
  setFormatBar: (shown: boolean) => void;
  /** Aligne le thème sur la préférence du système, si le suivi est actif. */
  syncWithSystem: (systemDark: boolean) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let personalTimer: ReturnType<typeof setTimeout> | undefined;
const savePersonalList = (list: Theme[]) => {
  clearTimeout(personalTimer);
  personalTimer = setTimeout(() => void backend.setSetting(PERSONAL_KEY, list), 300);
};

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: DEFAULT_THEME,
  personal: [],
  followSystem: true,
  systemContrast: true,
  followPage: true,
  formatBar: false,
  loaded: false,

  async load() {
    const [saved, follow, contrast, personal, followPage, formatBar] = await Promise.all([
      backend.getSetting<unknown>(THEME_KEY),
      backend.getSetting<boolean>(FOLLOW_SYSTEM_KEY),
      backend.getSetting<boolean>(SYSTEM_CONTRAST_KEY),
      backend.getSetting<unknown>(PERSONAL_KEY),
      backend.getSetting<boolean>(FOLLOW_PAGE_KEY),
      backend.getSetting<boolean>(FORMAT_BAR_KEY),
    ]);
    set({
      personal: readPersonalThemes(personal),
      ...(saved ? { theme: parseTheme(saved) } : {}),
      followSystem: follow ?? true,
      systemContrast: contrast ?? true,
      // Activé par défaut (décision prise à l'acceptation de l'ADR 0019).
      followPage: followPage ?? true,
      // Masquée par défaut, pour tous (même décision) : seul un choix explicite la rétablit.
      formatBar: formatBar === true,
      loaded: true,
    });
    get().syncWithSystem(window.matchMedia('(prefers-color-scheme: dark)').matches);
  },

  setTheme(next) {
    const theme = typeof next === 'function' ? next(get().theme) : next;
    set({ theme });
    // Thème personnel actif : sa copie enregistrée suit les retouches.
    if (isPersonalId(theme.id) && get().personal.some((p) => p.id === theme.id)) {
      const personal = get().personal.map((p) => (p.id === theme.id ? theme : p));
      set({ personal });
      savePersonalList(personal);
    }
    // Les curseurs émettent beaucoup d'événements : on regroupe les écritures.
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void backend.setSetting(THEME_KEY, theme), 300);
  },

  savePersonal(name) {
    const { theme, personal } = get();
    if (personal.length >= MAX_PERSONAL_THEMES) return;
    const saved = asPersonal(
      theme,
      cleanName(name, theme.name),
      personal.map((p) => p.name),
    );
    const list = [...personal, saved];
    set({ personal: list });
    savePersonalList(list);
    get().setTheme(saved);
  },

  renamePersonal(id, name) {
    const { personal, theme } = get();
    const others = personal.filter((p) => p.id !== id).map((p) => p.name);
    const list = personal.map((p) =>
      p.id === id ? { ...p, name: uniqueName(cleanName(name, p.name), others) } : p,
    );
    set({ personal: list });
    savePersonalList(list);
    const renamed = list.find((p) => p.id === id);
    if (renamed && theme.id === id) get().setTheme({ ...theme, name: renamed.name });
  },

  duplicatePersonal(id) {
    const { personal } = get();
    const source = personal.find((p) => p.id === id);
    if (!source || personal.length >= MAX_PERSONAL_THEMES) return;
    const index = personal.indexOf(source);
    const copy = asPersonal(
      source,
      source.name,
      personal.map((p) => p.name),
    );
    const list = [...personal.slice(0, index + 1), copy, ...personal.slice(index + 1)];
    set({ personal: list });
    savePersonalList(list);
  },

  deletePersonal(id) {
    const list = get().personal.filter((p) => p.id !== id);
    set({ personal: list });
    savePersonalList(list);
    // Le thème affiché reste à l'écran, mais n'est plus lié à la liste.
    if (get().theme.id === id) get().setTheme({ ...get().theme, id: 'custom' });
  },

  applyPersonal(id) {
    const theme = get().personal.find((p) => p.id === id);
    if (theme) get().setTheme(keepSidebarLayout(theme, get().theme));
  },

  addPersonal(themes) {
    const list = [...get().personal];
    const added: Theme[] = [];
    for (const theme of themes) {
      if (list.length >= MAX_PERSONAL_THEMES) break;
      const copy = asPersonal(
        theme,
        theme.name,
        list.map((p) => p.name),
      );
      list.push(copy);
      added.push(copy);
    }
    set({ personal: list });
    savePersonalList(list);
    return added;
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

  setFollowPage(followPage) {
    set({ followPage });
    void backend.setSetting(FOLLOW_PAGE_KEY, followPage);
  },

  setFormatBar(formatBar) {
    set({ formatBar });
    void backend.setSetting(FORMAT_BAR_KEY, formatBar);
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
  root.dataset.motion = theme.motion.enabled ? 'on' : 'off';
  root.style.colorScheme = kind;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-elev').trim());

  let style = document.getElementById('inkoi-custom-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'inkoi-custom-css';
    document.head.append(style);
  }
  style.textContent = theme.customCss;
}
