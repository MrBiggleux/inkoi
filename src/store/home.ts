import { create } from 'zustand';
import {
  DEFAULT_HOME,
  readHomeSettings,
  sizesOf,
  withSize,
  type HomeSettings,
  type WidgetSize,
  type WidgetType,
} from '@/features/home/model';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { openToday } from './journal';
import { toast } from './toasts';
import { useUiStore } from './ui';

/** Réglage `ui.home` (liste blanche de `src-tauri/src/settings_access.rs`), propre à l'appareil. */
const KEY = 'ui.home';
/**
 * Écriture des tailles : la première part tout de suite, les suivantes de la même rafale sont
 * regroupées en une seule, écrite `SIZE_SAVE_DELAY` après la précédente. Dix flèches de suite font
 * deux écritures, pas dix ; une taille changée seule (un geste) est écrite aussitôt. Ce qui attend
 * part sans délai à la sortie du mode Personnaliser, quand l'accueil se ferme (`setEditing(false)`
 * au démontage), quand la fenêtre est cachée (`visibilitychange` : réduite, ou fermée vers l'icône
 * de la barre des menus) et quand la page se ferme (`beforeunload`, `pagehide`).
 *
 * Limite : « Quitter » (`app.exit` côté Rust) ne laisse aucun évènement à la page ; seule la fin
 * d'une rafale de moins de `SIZE_SAVE_DELAY` peut s'y perdre (comme la frappe d'une page, écrite
 * 400 ms après).
 */
export const SIZE_SAVE_DELAY = 500;

interface HomeState extends HomeSettings {
  loaded: boolean;
  /** Mode « Personnaliser l'accueil » : retirer, ajouter, réorganiser. */
  editing: boolean;
  load: () => Promise<void>;
  setStartup: (startup: boolean) => void;
  setWidgets: (widgets: WidgetType[]) => void;
  /** Nouvelle taille d'un widget (retirée du réglage si c'est celle par défaut), écrite peu après. */
  setSize: (type: WidgetType, size: WidgetSize) => void;
  setEditing: (editing: boolean) => void;
  /** Écrit tout de suite une taille en attente. */
  flush: () => void;
}

let loading: Promise<void> | null = null;

/** Accueil personnel (#88) : widgets affichés, leur ordre, leur taille et l'accueil au démarrage. */
export const useHome = create<HomeState>((set, get) => {
  /** Rafale en cours : ouverte par la dernière écriture d'une taille, pour `SIZE_SAVE_DELAY`. */
  let burst: ReturnType<typeof setTimeout> | null = null;
  /** Une taille a changé depuis la dernière écriture. */
  let dirty = false;
  const save = () => {
    dirty = false;
    const { startup, widgets, sizes } = get();
    void backend
      .setSetting(KEY, { startup, widgets, sizes })
      .catch((e) => toast(describeError(e), 'error'));
  };
  return {
    ...DEFAULT_HOME,
    loaded: false,
    editing: false,
    load() {
      loading ??= backend
        .getSetting<unknown>(KEY)
        .then((value) => set({ ...readHomeSettings(value), loaded: true }))
        .catch(() => set({ loaded: true }));
      return loading;
    },
    setStartup(startup) {
      set({ startup });
      save();
    },
    setWidgets(widgets) {
      // Un widget retiré perd sa taille : ajouté de nouveau, il reprend celle par défaut.
      set({ widgets, sizes: sizesOf(get().sizes, widgets) });
      save();
    },
    setSize(type, size) {
      const sizes = withSize(get().sizes, type, size);
      if (sizes === get().sizes) return;
      set({ sizes });
      if (burst) {
        dirty = true;
        return;
      }
      save();
      const close = () => {
        burst = null;
        if (dirty) {
          save();
          burst = setTimeout(close, SIZE_SAVE_DELAY);
        }
      };
      burst = setTimeout(close, SIZE_SAVE_DELAY);
    },
    setEditing(editing) {
      set({ editing });
      if (!editing) get().flush();
    },
    flush() {
      if (dirty) save();
    },
  };
});

// Fenêtre cachée ou page fermée juste après un changement de taille : rien ne se perd.
if (typeof window !== 'undefined') {
  const flush = () => useHome.getState().flush();
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

/** Ouvre la page du jour, ou la crée (journal, #110). */
export const openDailyPage = (now = new Date()) => openToday(now);

/** Affiche l'accueil au démarrage si le réglage le demande. */
export async function showHomeAtStartup(): Promise<void> {
  await useHome.getState().load();
  if (useHome.getState().startup) useUiStore.setState({ view: 'home' });
}
