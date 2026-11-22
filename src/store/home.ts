import { create } from 'zustand';
import {
  DEFAULT_HOME,
  readHomeSettings,
  type HomeSettings,
  type WidgetType,
} from '@/features/home/model';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { openToday } from './journal';
import { toast } from './toasts';
import { useUiStore } from './ui';

/** Réglage `ui.home` (liste blanche de `src-tauri/src/settings_access.rs`), propre à l'appareil. */
const KEY = 'ui.home';

interface HomeState extends HomeSettings {
  loaded: boolean;
  /** Mode « Personnaliser l'accueil » : retirer, ajouter, réorganiser. */
  editing: boolean;
  load: () => Promise<void>;
  setStartup: (startup: boolean) => void;
  setWidgets: (widgets: WidgetType[]) => void;
  setEditing: (editing: boolean) => void;
}

let loading: Promise<void> | null = null;

/** Accueil personnel (#88) : widgets affichés, leur ordre, et l'accueil au démarrage. */
export const useHome = create<HomeState>((set, get) => {
  const save = () => {
    const { startup, widgets } = get();
    void backend
      .setSetting(KEY, { startup, widgets })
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
      set({ widgets });
      save();
    },
    setEditing: (editing) => set({ editing }),
  };
});

/** Ouvre la page du jour, ou la crée (journal, #110). */
export const openDailyPage = (now = new Date()) => openToday(now);

/** Affiche l'accueil au démarrage si le réglage le demande. */
export async function showHomeAtStartup(): Promise<void> {
  await useHome.getState().load();
  if (useHome.getState().startup) useUiStore.setState({ view: 'home' });
}
