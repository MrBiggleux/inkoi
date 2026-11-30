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
 * Délai avant d'écrire une taille : dix flèches de suite font une écriture, pas dix. L'écriture
 * en attente part aussitôt à la sortie du mode Personnaliser, quand l'accueil se ferme
 * (`setEditing(false)` au démontage) et quand la page se ferme (`pagehide`).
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
  let pending: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (pending) clearTimeout(pending);
    pending = null;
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
      if (pending) clearTimeout(pending);
      pending = setTimeout(save, SIZE_SAVE_DELAY);
    },
    setEditing(editing) {
      set({ editing });
      if (!editing) get().flush();
    },
    flush() {
      if (pending) save();
    },
  };
});

// Page fermée (ou application quittée) juste après un changement de taille : rien ne se perd.
if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => useHome.getState().flush());

/** Ouvre la page du jour, ou la crée (journal, #110). */
export const openDailyPage = (now = new Date()) => openToday(now);

/** Affiche l'accueil au démarrage si le réglage le demande. */
export async function showHomeAtStartup(): Promise<void> {
  await useHome.getState().load();
  if (useHome.getState().startup) useUiStore.setState({ view: 'home' });
}
