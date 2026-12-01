import { create } from 'zustand';
import { firstTheme, readBootAppearance, writeBootAppearance } from '@/features/theme/boot';
import { HIGH_CONTRAST_PALETTES, paletteInfo } from '@/features/theme/palettes';
import {
  clampSidebarWidth,
  DEFAULT_THEME,
  keepSidebarLayout,
  pairedTheme,
  parseTheme,
  startingTheme,
  themeColorVars,
  themeToCssVars,
  type Theme,
} from '@/features/theme/tokens';
import { backend } from '@/lib/backend';
import { delayedWrite } from '@/lib/hooks';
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
/**
 * Réglages qu'un profil qui a déjà servi a forcément : les nouveautés vues (`store/onboarding.ts`,
 * écrit au premier lancement) ou, avant elles, la dernière page ouverte (`store/workspace.ts`).
 * Ils ne comptent que si aucun thème n'est enregistré.
 */
const KNOWN_PROFILE_KEYS = ['ui.onboarding', 'ui.lastPage'] as const;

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
  /** Lit les réglages ; rejoint une lecture en cours au lieu d'en lancer une seconde. */
  load: () => Promise<void>;
  /**
   * Au démarrage d'une fenêtre : attend la lecture lancée avant le premier rendu
   * (`app/firstPaint.ts`), sans relire ce qui vient de l'être.
   */
  loadOnce: () => Promise<void>;
  /** Enregistre le thème actif comme thème personnel, et le garde actif (ses retouches suivent). */
  savePersonal: (name: string) => void;
  renamePersonal: (id: string, name: string) => void;
  duplicatePersonal: (id: string) => void;
  deletePersonal: (id: string) => void;
  applyPersonal: (id: string) => void;
  /**
   * Ajoute des thèmes (pack importé), sous des noms libres ; renvoie ceux ajoutés. Aucun tant
   * que les réglages ne sont pas lus (`loadOnce` d'abord) : la liste écrite remplacerait la vraie.
   */
  addPersonal: (themes: Theme[]) => Theme[];
  /**
   * Remplace le thème ou le modifie via une fonction. Tant que les réglages ne sont pas lus, le
   * changement se voit mais rien ne s'écrit : il est rejoué sur le thème du profil une fois lu
   * (`untilLoaded`), d'où l'intérêt de la forme fonction.
   */
  setTheme: (next: Theme | ((current: Theme) => Theme)) => void;
  /**
   * Choix explicite d'un thème (galerie, palette de commandes, thème personnel, import), en
   * conservant la disposition de la barre latérale. Choisir un thème de l'autre luminosité que
   * le système arrête le suivi du système, comme le bouton soleil / lune : sinon le lancement
   * suivant le remplaçait par son thème associé.
   */
  chooseTheme: (theme: Theme) => void;
  /** Applique un préréglage : un choix explicite (`chooseTheme`). */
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

/** Le système est en sombre (faux là où `matchMedia` n'existe pas : jsdom). */
const systemDark = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-color-scheme: dark)').matches;

/**
 * Copie de l'apparence gardée par le lancement précédent (`features/theme/boot.ts`), lue une fois
 * au chargement du module : le magasin démarre sur le thème du profil, pas sur celui par défaut.
 */
const boot = readBootAppearance();

/** Lecture des réglages en cours : un second appel la rejoint au lieu de relire. */
let loading: Promise<void> | null = null;

/**
 * Thème et thèmes personnels : les curseurs émettent beaucoup d'évènements, on regroupe les
 * écritures (une, 300 ms après la dernière), envoyées sans attendre avant de changer de page ou
 * de quitter (`delayedWrite`, `flushPendingSaves`).
 */
const saveThemeSoon = delayedWrite(300);
const savePersonalSoon = delayedWrite(300);
const savePersonalList = (list: Theme[]) =>
  savePersonalSoon(() => backend.setSetting(PERSONAL_KEY, list));

/** Réglage secondaire : `undefined` si sa lecture échoue (`null` : il n'est pas enregistré). */
const optional = <T>(key: string) => backend.getSetting<T>(key).catch(() => undefined);

/**
 * Lit les réglages du thème et les pose dans le magasin (`load`).
 *
 * Le thème et les thèmes personnels sont les données du profil : si l'un des deux ne se lit pas,
 * la lecture échoue en entier, rien n'est écrit et le magasin reste « non lu ». Les autres
 * réglages ne doivent jamais empêcher de les lire (une clé refusée par le moteur a ainsi fait
 * perdre le thème à chaque lancement) : illisibles, ils gardent leur valeur du moment.
 */
async function readSettings(
  set: (partial: Partial<ThemeState>) => void,
  get: () => ThemeState,
): Promise<void> {
  const [saved, personal, follow, contrast, followPage, formatBar, ...signs] = await Promise.all([
    backend.getSetting<unknown>(THEME_KEY),
    backend.getSetting<unknown>(PERSONAL_KEY),
    optional<boolean>(FOLLOW_SYSTEM_KEY),
    optional<boolean>(SYSTEM_CONTRAST_KEY),
    optional<boolean>(FOLLOW_PAGE_KEY),
    optional<boolean>(FORMAT_BAR_KEY),
    // Lus dans la même volée que le thème, avant que le reste du démarrage n'écrive les siens.
    ...KNOWN_PROFILE_KEYS.map((key) => optional<unknown>(key)),
  ]);
  // Aucun thème enregistré : un profil neuf prend la palette par défaut, un profil qui a déjà
  // servi garde Papeterie, qu'il avait sans l'avoir choisie (ADR 0019 §3). Le choix est noté
  // aussitôt, palette seule : le profil, connu dès le prochain lancement, ne change plus de
  // couleurs, et le reste du préréglage continue de suivre l'application.
  let theme = saved ? parseTheme(saved) : null;
  // Le moteur n'a pas tout alors que cette fenêtre en a gardé une copie (réglages remis à zéro,
  // moteur de démonstration qui repart de rien) : on garde ce que l'on voyait, thème et suivi du
  // système, plutôt que de revenir aux valeurs par défaut.
  const copy = theme && follow !== null && contrast !== null ? null : readBootAppearance();
  if (!theme) {
    // Un signe illisible compte pour un profil connu : jamais le thème d'un profil neuf par erreur.
    theme = copy ? copy.theme : startingTheme(signs.some((value) => value !== null));
    void backend.setSetting(THEME_KEY, copy ? theme : { id: theme.id, palette: theme.palette });
  }
  const current = get();
  set({
    personal: readPersonalThemes(personal),
    theme,
    followSystem:
      follow === undefined ? current.followSystem : (follow ?? copy?.followSystem ?? true),
    systemContrast:
      contrast === undefined ? current.systemContrast : (contrast ?? copy?.systemContrast ?? true),
    // Activé par défaut (décision prise à l'acceptation de l'ADR 0019).
    followPage: followPage === undefined ? current.followPage : (followPage ?? true),
    // Masquée par défaut, pour tous (même décision) : seul un choix explicite la rétablit.
    formatBar: formatBar === undefined ? current.formatBar : formatBar === true,
    loaded: true,
  });
  // « Suivre le système » illisible : on ne bascule pas d'après une valeur supposée.
  if (follow !== undefined) get().syncWithSystem(systemDark());
}

/**
 * Réglages pas encore lus (démarrage, ou lecture en échec) : le magasin ne connaît ni le thème du
 * profil ni ses thèmes personnels, seulement ceux par défaut ou la copie du lancement précédent.
 * Ce qu'il écrirait alors remplacerait les vrais. L'action attend donc une lecture réussie,
 * qu'elle relance, et `replay` la rejoue sur les réglages du profil ; si la lecture échoue encore,
 * rien n'est écrit. Rend `true` quand l'action est remise à plus tard.
 */
function untilLoaded(replay: () => void): boolean {
  const { loaded, load } = useThemeStore.getState();
  if (loaded) return false;
  void load().then(replay, () => {});
  return true;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: boot ? firstTheme(boot, systemDark()) : DEFAULT_THEME,
  personal: [],
  followSystem: boot?.followSystem ?? true,
  systemContrast: boot?.systemContrast ?? true,
  followPage: true,
  formatBar: false,
  loaded: false,

  load() {
    // `main.tsx` lance la lecture avant le premier rendu, `App` la demande à son tour : une seule.
    loading ??= readSettings(set, get).finally(() => {
      loading = null;
    });
    return loading;
  },

  loadOnce() {
    return get().loaded ? Promise.resolve() : get().load();
  },

  setTheme(next) {
    const theme = typeof next === 'function' ? next(get().theme) : next;
    set({ theme });
    // Astuce React : comme `setState((prev) => …)`, une fonction s'applique au thème du moment où
    // elle s'exécute. Rejouée après la lecture des réglages, elle retouche le thème du profil.
    if (untilLoaded(() => get().setTheme(next))) return;
    // Thème personnel actif : sa copie enregistrée suit les retouches.
    if (isPersonalId(theme.id) && get().personal.some((p) => p.id === theme.id)) {
      const personal = get().personal.map((p) => (p.id === theme.id ? theme : p));
      set({ personal });
      savePersonalList(personal);
    }
    // Les curseurs émettent beaucoup d'événements : on regroupe les écritures.
    saveThemeSoon(() => backend.setSetting(THEME_KEY, theme));
  },

  savePersonal(name) {
    if (untilLoaded(() => get().savePersonal(name))) return;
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
    if (untilLoaded(() => get().renamePersonal(id, name))) return;
    const { personal, theme } = get();
    const others = personal.filter((p) => p.id !== id).map((p) => p.name);
    const list = personal.map((p) =>
      p.id === id ? { ...p, name: uniqueName(cleanName(name, p.name), others) } : p,
    );
    set({ personal: list });
    savePersonalList(list);
    const renamed = list.find((p) => p.id === id);
    if (renamed && theme.id === id) get().setTheme((t) => ({ ...t, name: renamed.name }));
  },

  duplicatePersonal(id) {
    if (untilLoaded(() => get().duplicatePersonal(id))) return;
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
    if (untilLoaded(() => get().deletePersonal(id))) return;
    const list = get().personal.filter((p) => p.id !== id);
    set({ personal: list });
    savePersonalList(list);
    // Le thème affiché reste à l'écran, mais n'est plus lié à la liste.
    if (get().theme.id === id) get().setTheme((t) => ({ ...t, id: 'custom' }));
  },

  applyPersonal(id) {
    const theme = get().personal.find((p) => p.id === id);
    if (theme) get().chooseTheme(theme);
  },

  addPersonal(themes) {
    if (!get().loaded) return [];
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

  chooseTheme(theme) {
    if (untilLoaded(() => get().chooseTheme(theme))) {
      // Visible tout de suite ; enregistré, avec le suivi du système, une fois les réglages lus.
      set({ theme: keepSidebarLayout(theme, get().theme) });
      return;
    }
    // Choisir manuellement la luminosité désactive le suivi du système : il ramènerait le thème
    // associé dès le prochain lancement (des couleurs personnalisées fixent déjà la famille, mais
    // les retirer la libère).
    if (get().followSystem && theme.dark !== systemDark()) get().setFollowSystem(false);
    get().setTheme((current) => keepSidebarLayout(theme, current));
  },

  applyPreset(preset) {
    get().chooseTheme(preset);
  },

  setSidebarWidth(width) {
    get().setTheme((t) => ({
      ...t,
      layout: { ...t.layout, sidebarWidth: clampSidebarWidth(width) },
    }));
  },

  toggleDark() {
    // Avant la lecture des réglages, on ne sait pas de quelle luminosité est le thème du profil.
    if (untilLoaded(() => get().toggleDark())) return;
    // Choisir manuellement la luminosité désactive le suivi du système.
    get().setFollowSystem(false);
    get().setTheme((current) => keepSidebarLayout(pairedTheme(current), current));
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
    const { followSystem, theme, loaded } = get();
    // Réglages pas encore lus : on ignore si ce thème suit le système (`readSettings` le fera).
    if (!loaded) return;
    // Des couleurs personnalisées fixent la famille : jamais effacées sans action explicite.
    if (followSystem && theme.dark !== systemDark && !theme.colors)
      get().setTheme(keepSidebarLayout(pairedTheme(theme), theme));
  },
}));

// Copie pour la première image du prochain lancement (`features/theme/boot.ts`) : tenue à jour dès
// que les réglages sont lus, jamais avant, pour ne pas y noter le thème par défaut d'un profil
// dont on ne sait encore rien.
useThemeStore.subscribe((state, previous) => {
  if (!state.loaded) return;
  if (
    previous.loaded &&
    state.theme === previous.theme &&
    state.followSystem === previous.followSystem &&
    state.systemContrast === previous.systemContrast
  )
    return;
  writeBootAppearance({
    theme: state.theme,
    followSystem: state.followSystem,
    systemContrast: state.systemContrast,
  });
});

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
  // Halos (ADR 0019 §3) : dessinés par styles/themes.css, jamais en contraste élevé.
  root.dataset.halos = theme.shape.halos ? 'on' : 'off';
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
