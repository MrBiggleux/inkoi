import { create } from 'zustand';
import { readSavedLooks, type PageLook, type SavedLook } from '@/features/appearance/model';
import { uniqueName } from '@/features/theme/personal';
import { backend } from '@/lib/backend';

/** Réglage `ui.looks` (liste blanche de `src-tauri/src/settings_access.rs`). */
const KEY = 'ui.looks';

interface LooksState {
  looks: SavedLook[];
  loaded: boolean;
  load: () => Promise<void>;
  /** Enregistre une apparence sous un nom libre. */
  save: (name: string, look: PageLook) => void;
  remove: (id: string) => void;
  /** Ajoute des styles (pack importé), sous des noms libres ; renvoie leur nombre. */
  addMany: (looks: SavedLook[]) => number;
}

/** Styles de page enregistrés (#92) : proposés dans le panneau Apparence, partagés en pack. */
export const useLooks = create<LooksState>((set, get) => {
  const write = (looks: SavedLook[]) => {
    set({ looks });
    void backend.setSetting(KEY, looks);
  };
  return {
    looks: [],
    loaded: false,
    async load() {
      if (get().loaded) return;
      set({ looks: readSavedLooks(await backend.getSetting<unknown>(KEY)), loaded: true });
    },
    save(name, look) {
      const looks = get().looks;
      const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!clean || !Object.keys(look).length) return;
      write([
        ...looks,
        {
          id: crypto.randomUUID(),
          name: uniqueName(
            clean,
            looks.map((l) => l.name),
          ),
          look,
        },
      ]);
    },
    remove: (id) => write(get().looks.filter((l) => l.id !== id)),
    addMany(added) {
      const looks = [...get().looks];
      for (const l of added)
        looks.push({
          ...l,
          id: crypto.randomUUID(),
          name: uniqueName(
            l.name,
            looks.map((x) => x.name),
          ),
        });
      write(looks);
      return added.length;
    },
  };
});
