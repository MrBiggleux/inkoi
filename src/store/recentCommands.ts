import { create } from 'zustand';
import { backend } from '@/lib/backend';

const KEY = 'ui.recentCommands';
/** Commandes récentes gardées (identifiants de la palette : `page:…`, `settings`, `theme:…`). */
const MAX = 6;

interface RecentCommandsState {
  ids: string[];
  loaded: boolean;
  load: () => Promise<void>;
  /** Place la commande en tête des récentes. */
  use: (id: string) => void;
}

export const useRecentCommands = create<RecentCommandsState>((set, get) => ({
  ids: [],
  loaded: false,
  async load() {
    if (get().loaded) return;
    const saved = await backend.getSetting<unknown>(KEY);
    const ids = Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
    set({ ids: ids.slice(0, MAX), loaded: true });
  },
  use(id) {
    const ids = [id, ...get().ids.filter((other) => other !== id)].slice(0, MAX);
    set({ ids });
    void backend.setSetting(KEY, ids);
  },
}));
