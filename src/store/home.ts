import { create } from 'zustand';
import {
  dailyPage,
  dayKey,
  DEFAULT_HOME,
  readHomeSettings,
  withJournalDate,
  type HomeSettings,
  type WidgetType,
} from '@/features/home/model';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { useLibrary } from './library';
import { toast } from './toasts';
import { useUiStore } from './ui';
import { useWorkspace } from './workspace';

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

/**
 * Ouvre la page du jour, ou la crée avec le modèle « Journal » et la marque du jour
 * (`page_meta`, synchronisée : les autres appareils la retrouvent).
 */
export async function openDailyPage(now = new Date()): Promise<void> {
  const date = dayKey(now);
  const library = useLibrary.getState();
  if (!library.loaded) await library.load();
  const existing = dailyPage(useWorkspace.getState().pages, useLibrary.getState().metas, date);
  if (existing) {
    useWorkspace.getState().open(existing.id);
    return;
  }
  try {
    const [{ TEMPLATES }, { instantiate }] = await Promise.all([
      import('@/features/templates/catalog'),
      import('@/features/templates/instantiate'),
    ]);
    const journal = TEMPLATES.find((t) => t.id === 'journal')!;
    const page = await instantiate(journal.build(), null);
    const previous = useLibrary.getState().metas.get(page.id)?.appearance ?? null;
    const meta = await backend.updatePageMeta(page.id, {
      appearance: withJournalDate(previous, date),
    });
    useLibrary.setState((s) => ({ metas: new Map(s.metas).set(page.id, meta) }));
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

/** Affiche l'accueil au démarrage si le réglage le demande. */
export async function showHomeAtStartup(): Promise<void> {
  await useHome.getState().load();
  if (useHome.getState().startup) useUiStore.setState({ view: 'home' });
}
