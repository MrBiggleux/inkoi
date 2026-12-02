import { create } from 'zustand';
import {
  firstTheme,
  readBootAppearance,
  shownTheme,
  withCopy,
  writeBootAppearance,
} from '@/features/theme/boot';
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
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { delayedWrite } from '@/lib/hooks';
import { toast } from '@/store/toasts';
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
  /**
   * La liste des thèmes personnels n'a pas pu être lue (moteur en erreur, valeur illisible). Elle
   * reste telle quelle en base, jamais réécrite : enregistrer, renommer, dupliquer, supprimer ou
   * importer un thème personnel ne fait rien, et le panneau le dit (`PersonalThemes.tsx`).
   */
  personalUnreadable: boolean;
  /**
   * Relit la liste des thèmes personnels si elle était illisible (ouverture de « Mes thèmes »,
   * action qui en a besoin, retouche du thème personnel actif). Rend `true` si elle est lisible.
   */
  ensurePersonal: () => Promise<boolean>;
  /** Lit les réglages ; rejoint une lecture en cours au lieu d'en lancer une seconde. */
  load: () => Promise<void>;
  /**
   * Au démarrage d'une fenêtre : attend la lecture lancée avant le premier rendu
   * (`app/firstPaint.ts`), sans relire ce qui vient de l'être.
   */
  loadOnce: () => Promise<void>;
  /**
   * Appelle `ready` une fois les réglages lus, tout de suite s'ils le sont déjà, sinon à la
   * première lecture réussie (relancée par une action). Rend de quoi ne plus l'attendre.
   */
  whenLoaded: (ready: () => void) => () => void;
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
  /**
   * Aligne le thème affiché sur la préférence du système, si le suivi est actif, et sur la copie
   * du thème personnel affiché (`shownTheme`). N'écrit rien : le thème enregistré reste celui
   * choisi (`firstTheme` fait le même calcul au lancement).
   */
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

/**
 * Dernière copie lue du thème personnel affiché, gardée avec la copie de démarrage : lue au
 * chargement du module, puis tenue à jour à chaque écriture de celle-ci (pas de relecture du
 * stockage local pendant un glissé de curseur).
 */
let kept: Theme | undefined = boot?.personal;

/** Copie lue du thème personnel `theme` : celle de « Mes thèmes », ou la copie gardée (`kept`). */
function readCopy(
  theme: Theme,
  { personal, personalUnreadable }: Pick<ThemeState, 'personal' | 'personalUnreadable'>,
): Theme | undefined {
  if (!personalUnreadable) return personal.find((p) => p.id === theme.id);
  return kept?.id === theme.id ? kept : undefined;
}

/**
 * Copie connue du thème personnel `theme`, pour l'affichage. Liste lisible : celle de « Mes
 * thèmes ». Liste illisible : la copie gardée, la liste ne s'écrivant pas tant qu'elle est
 * illisible, avec les retouches faites à l'aveugle rejouées dessus en mémoire (`retouchCopy`, comme
 * le fera la relecture) : l'affichage et la copie restent égaux, comme avec une liste lisible. La
 * première image et le magasin font ainsi le même calcul (`shownTheme`), et une lecture ratée ne
 * change pas ce qui est affiché.
 */
function copyOf(
  theme: Theme,
  state: Pick<ThemeState, 'personal' | 'personalUnreadable'>,
): Theme | undefined {
  const copy = readCopy(theme, state);
  if (!copy || !state.personalUnreadable) return copy;
  return blindRetouches.reduce(
    (current, { id, retouch, palette }) =>
      id === current.id ? retouchCopy(current, retouch, palette) : current,
    copy,
  );
}

/** Réglage secondaire : `undefined` si sa lecture échoue (`null` : il n'est pas enregistré). */
const optional = <T>(key: string) => backend.getSetting<T>(key).catch(() => undefined);

/**
 * Relecture d'une fenêtre qui a déjà lu les réglages (note rapide, à chaque réaffichage) : ce
 * qu'elle relit peut être en retard sur une écriture retardée de la fenêtre principale. Elle ne
 * réécrit donc pas la copie de l'apparence pour la première image, que la fenêtre où le thème a
 * changé tient déjà à jour.
 */
let rereading = false;

/**
 * Liste des thèmes personnels lisible : absente, ou une liste d'objets. Sinon (échec de lecture,
 * autre chose qu'une liste, élément qui n'est pas un thème), elle n'est jamais remplacée.
 */
const personalReadable = (value: unknown) =>
  value === null ||
  (Array.isArray(value) && value.every((t) => !!t && typeof t === 'object' && !Array.isArray(t)));

/** Actions remises à plus tard par `untilLoaded`, attendues avant de quitter (`beforeQuit.ts`). */
const deferred = new Set<Promise<unknown>>();

/**
 * Attend que les actions faites avant la lecture des réglages soient rejouées (ou abandonnées si
 * elle échoue). Rend `true` s'il y en avait : leurs écritures retardées sont alors à envoyer.
 */
export async function themeActionsSettled(): Promise<boolean> {
  // Retouches à l'aveugle encore en attente (leur relecture a échoué, et l'application l'a dit) :
  // une dernière relecture, pour qu'elles atteignent la copie si la liste se lit maintenant.
  const { personalUnreadable, ensurePersonal } = useThemeStore.getState();
  if (blindRetouches.length && personalUnreadable) void ensurePersonal();
  let waited = false;
  while (deferred.size) {
    waited = true;
    await Promise.allSettled([...deferred]);
  }
  return waited;
}

/**
 * Lit les réglages du thème et les pose dans le magasin (`load`).
 *
 * Le thème est la donnée du profil : s'il ne se lit pas, la lecture échoue, rien n'est écrit et
 * le magasin reste « non lu ». Rien d'autre ne doit l'empêcher (une clé refusée par le moteur a
 * ainsi fait perdre le thème à chaque lancement) : les réglages secondaires illisibles gardent
 * leur valeur du moment, et une liste de thèmes personnels illisible est laissée telle quelle en
 * base, sans jamais être réécrite (`personalUnreadable`).
 */
async function readSettings(
  set: (partial: Partial<ThemeState>) => void,
  get: () => ThemeState,
): Promise<void> {
  const wasLoaded = get().loaded;
  const [saved, personal, follow, contrast, followPage, formatBar, ...signs] = await Promise.all([
    backend.getSetting<unknown>(THEME_KEY),
    optional<unknown>(PERSONAL_KEY),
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
  const personalOk = personal !== undefined && personalReadable(personal);
  const list = personalOk ? readPersonalThemes(personal) : [];
  const followSystem =
    follow === undefined ? current.followSystem : (follow ?? copy?.followSystem ?? true);
  rereading = wasLoaded;
  try {
    set({
      personal: list,
      personalUnreadable: !personalOk,
      // Thème choisi, affiché selon la règle de la première image (`shownTheme`) : rien n'est
      // écrit. « Suivre le système » illisible : on ne bascule pas d'après une valeur supposée.
      theme: shownTheme(
        theme,
        copyOf(theme, { personal: list, personalUnreadable: !personalOk }),
        follow !== undefined && followSystem,
        systemDark(),
      ),
      followSystem,
      systemContrast:
        contrast === undefined
          ? current.systemContrast
          : (contrast ?? copy?.systemContrast ?? true),
      // Activé par défaut (décision prise à l'acceptation de l'ADR 0019).
      followPage: followPage === undefined ? current.followPage : (followPage ?? true),
      // Masquée par défaut, pour tous (même décision) : seul un choix explicite la rétablit.
      formatBar: formatBar === undefined ? current.formatBar : formatBar === true,
      loaded: true,
    });
  } finally {
    rereading = false;
  }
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
  const pending = load().then(replay, () => {});
  deferred.add(pending);
  void pending.finally(() => deferred.delete(pending));
  return true;
}

/**
 * Règle de la copie d'un thème personnel (« Mes thèmes ») : elle n'est écrite que par les gestes
 * de « Mes thèmes » et par une retouche (`setTheme` avec une fonction). La retouche s'applique à
 * la copie elle-même, jamais le thème affiché recopié par-dessus : la copie garde sa palette et
 * sa luminosité, et ses couleurs personnalisées, sauf pour une retouche de couleur faite sur sa
 * propre palette (`shownPalette`). Des couleurs pensées pour l'autre famille n'ont pas de sens
 * sur la sienne : retouchées sur la palette associée, elles restent au thème affiché.
 */
function retouchCopy(stored: Theme, retouch: (theme: Theme) => Theme, shownPalette: string): Theme {
  const next = retouch(stored);
  return {
    ...next,
    id: stored.id,
    palette: stored.palette,
    dark: stored.dark,
    colors: shownPalette === stored.palette ? next.colors : stored.colors,
  };
}

/**
 * Thème de l'autre luminosité choisi par soleil / lune : le thème associé (`pairedTheme`), ou la
 * copie d'un thème personnel qui revient à sa palette (`withCopy`), comme le suivi du système. La
 * disposition de la barre latérale reste celle de l'écran.
 */
function otherLuminosity(current: Theme, state: ThemeState): Theme {
  return withCopy(keepSidebarLayout(pairedTheme(current), current), copyOf(current, state));
}

/**
 * Retouches du thème personnel actif faites pendant que sa liste était illisible : rejouées sur
 * la copie (`retouchCopy`) à la prochaine lecture réussie (`ensurePersonal`).
 */
const blindRetouches: { id: string; retouch: (theme: Theme) => Theme; palette: string }[] = [];
/**
 * Relecture de la liste après une retouche à l'aveugle : une, une seconde après la dernière
 * retouche (un curseur glissé ne relit pas le moteur à chaque évènement), envoyée sans attendre
 * avant de quitter (`delayedWrite`).
 */
const rereadPersonalSoon = delayedWrite(1000);
/**
 * Une retouche à l'aveugle n'a pas pu atteindre la copie, et l'application l'a dit : une fois,
 * jusqu'à la prochaine lecture réussie de la liste (un curseur glissé ne répète pas l'annonce).
 */
let blindAnnounced = false;

/** Suit une promesse jusqu'à sa fin, pour qu'elle soit attendue avant de quitter. */
function track(promise: Promise<unknown>) {
  deferred.add(promise);
  void promise.finally(() => deferred.delete(promise));
}
/** Relecture de la liste en cours : un second appel la rejoint. */
let personalReading: Promise<boolean> | null = null;

/**
 * Remet une action de « Mes thèmes » à la relecture de la liste, si elle était illisible : rejouée
 * si la liste se lit, abandonnée sinon (rien n'est écrit). Rend `true` quand l'action attend.
 */
function untilPersonal(replay: () => void): boolean {
  const { personalUnreadable, ensurePersonal } = useThemeStore.getState();
  if (!personalUnreadable) return false;
  track(
    ensurePersonal().then((ok) => {
      if (ok) replay();
    }),
  );
  return true;
}

export const useThemeStore = create<ThemeState>((set, get, api) => {
  /**
   * Affiche un thème et l'enregistre comme thème choisi (`ui.theme`), sans toucher à la copie d'un
   * thème personnel : choix d'un thème, soleil / lune, suivi coupé. Rejoué après la lecture des
   * réglages s'il arrive avant.
   */
  const show = (next: Theme | ((current: Theme) => Theme)) => {
    const theme = typeof next === 'function' ? next(get().theme) : next;
    set({ theme });
    if (untilLoaded(() => show(next))) return;
    // Les curseurs émettent beaucoup d'événements : on regroupe les écritures.
    saveThemeSoon(() => backend.setSetting(THEME_KEY, theme));
  };

  /** Pose le thème affiché que donne la règle (`shownTheme`), sans rien écrire. */
  const realign = (follow: boolean, dark: boolean) => {
    const { theme } = get();
    const shown = shownTheme(theme, copyOf(theme, get()), follow, dark);
    if (JSON.stringify(shown) !== JSON.stringify(theme)) set({ theme: shown });
  };

  /** Retouche du thème personnel actif `shown` : appliquée à sa copie (`retouchCopy`). */
  const retouchPersonal = (shown: Theme, retouch: (theme: Theme) => Theme) => {
    if (get().personalUnreadable) {
      blindRetouches.push({ id: shown.id, retouch, palette: shown.palette });
      // Liste encore illisible à la relecture : la retouche n'est qu'à l'écran et dans `ui.theme`,
      // pas dans la copie, qui l'emportera au lancement suivant (`shownTheme`). On le dit.
      rereadPersonalSoon(() =>
        get()
          .ensurePersonal()
          .then((ok) => {
            if (ok || blindAnnounced || !blindRetouches.length) return;
            blindAnnounced = true;
            toast(t('appearance.personal.notSaved', { name: shown.name }), 'error');
          }),
      );
      return;
    }
    const stored = get().personal.find((p) => p.id === shown.id);
    if (!stored) return;
    const copy = retouchCopy(stored, retouch, shown.palette);
    const personal = get().personal.map((p) => (p.id === stored.id ? copy : p));
    set({ personal });
    savePersonalList(personal);
  };

  /**
   * Liste relue après avoir été illisible : les retouches faites à l'aveugle y sont rejouées, et
   * l'affichage se réaligne (`shownTheme`) : sur la palette de la copie du thème personnel actif,
   * il la montre (un changement de luminosité fait sans la liste a pu en retirer les couleurs).
   * Le thème choisi (`ui.theme`) n'est pas réécrit : la règle donne le même affichage avec ou sans
   * les couleurs de la copie, au lancement suivant comme maintenant.
   */
  const personalReadAgain = (read: Theme[]) => {
    let list = read;
    let retouched = false;
    for (const { id, retouch, palette } of blindRetouches.splice(0)) {
      const stored = list.find((p) => p.id === id);
      if (!stored) continue;
      list = list.map((p) => (p === stored ? retouchCopy(stored, retouch, palette) : p));
      retouched = true;
    }
    blindAnnounced = false;
    set({ personal: list, personalUnreadable: false });
    if (retouched) savePersonalList(list);
    realign(get().followSystem, systemDark());
  };

  return {
    theme: boot ? firstTheme(boot, systemDark()) : DEFAULT_THEME,
    personal: [],
    personalUnreadable: false,

    ensurePersonal() {
      if (!get().loaded)
        return get()
          .loadOnce()
          .then(
            () => get().ensurePersonal(),
            () => false,
          );
      if (!get().personalUnreadable) return Promise.resolve(true);
      if (!personalReading) {
        personalReading = backend
          .getSetting<unknown>(PERSONAL_KEY)
          .then(
            (value) => {
              if (!personalReadable(value)) return false;
              personalReadAgain(readPersonalThemes(value));
              return true;
            },
            () => false,
          )
          .finally(() => {
            personalReading = null;
          });
        // Attendue avant de quitter, d'où qu'elle vienne (« Mes thèmes », retouche, action).
        track(personalReading);
      }
      return personalReading;
    },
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

    whenLoaded(ready) {
      if (get().loaded) {
        ready();
        return () => {};
      }
      const stop = api.subscribe((state) => {
        if (!state.loaded) return;
        stop();
        ready();
      });
      return stop;
    },

    setTheme(next) {
      const shown = get().theme;
      const theme = typeof next === 'function' ? next(shown) : next;
      set({ theme });
      // Astuce React : comme `setState((prev) => …)`, une fonction s'applique au thème du moment où
      // elle s'exécute. Rejouée après la lecture des réglages, elle retouche le thème du profil ;
      // appliquée à la copie d'un thème personnel, elle la retouche sans la remplacer.
      if (untilLoaded(() => get().setTheme(next))) return;
      if (typeof next === 'function' && isPersonalId(shown.id)) retouchPersonal(shown, next);
      // Les curseurs émettent beaucoup d'événements : on regroupe les écritures.
      saveThemeSoon(() => backend.setSetting(THEME_KEY, theme));
    },

    savePersonal(name) {
      if (untilLoaded(() => get().savePersonal(name))) return;
      // Liste illisible : relue d'abord, jamais réécrite tant qu'elle ne se lit pas.
      if (untilPersonal(() => get().savePersonal(name))) return;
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
      show(saved);
    },

    renamePersonal(id, name) {
      if (untilLoaded(() => get().renamePersonal(id, name))) return;
      // Liste illisible : relue d'abord, jamais réécrite tant qu'elle ne se lit pas.
      if (untilPersonal(() => get().renamePersonal(id, name))) return;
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
      // Liste illisible : relue d'abord, jamais réécrite tant qu'elle ne se lit pas.
      if (untilPersonal(() => get().duplicatePersonal(id))) return;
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
      // Liste illisible : relue d'abord, jamais réécrite tant qu'elle ne se lit pas.
      if (untilPersonal(() => get().deletePersonal(id))) return;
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
      if (!get().loaded || get().personalUnreadable) return [];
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
      show((current) => keepSidebarLayout(theme, current));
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
      show((current) => otherLuminosity(current, get()));
    },

    setFollowSystem(followSystem) {
      set({ followSystem });
      void backend.setSetting(FOLLOW_SYSTEM_KEY, followSystem);
      if (followSystem)
        get().syncWithSystem(window.matchMedia('(prefers-color-scheme: dark)').matches);
      // Suivi coupé : le thème affiché, peut-être le thème associé posé par le suivi (qui n'écrit
      // rien), devient le thème choisi. Ce n'est pas une retouche : la copie d'un thème personnel
      // n'y est pas touchée.
      else if (get().loaded) show(get().theme);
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
      // Réglages pas encore lus : on ignore si ce thème suit le système (`readSettings` le fera).
      if (!get().loaded) return;
      // Affichage seulement : avant #548, l'écrire remplaçait le thème du profil par le thème par
      // défaut quand la lecture avait échoué, et réécrivait la copie d'un thème personnel. Même
      // calcul qu'au lancement (`firstTheme`).
      realign(get().followSystem, systemDark);
    },
  };
});

// Copie pour la première image du prochain lancement (`features/theme/boot.ts`) : tenue à jour dès
// que les réglages sont lus, jamais avant, pour ne pas y noter le thème par défaut d'un profil
// dont on ne sait encore rien.
useThemeStore.subscribe((state, previous) => {
  if (!state.loaded || rereading) return;
  if (
    previous.loaded &&
    state.theme === previous.theme &&
    state.personal === previous.personal &&
    state.followSystem === previous.followSystem &&
    state.systemContrast === previous.systemContrast
  )
    return;
  // Liste illisible : la copie gardée est reprise, pas effacée, et sans les retouches à l'aveugle,
  // qui ne l'ont pas encore atteinte (`readCopy`).
  kept = readCopy(state.theme, state);
  writeBootAppearance({
    theme: state.theme,
    personal: kept,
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
