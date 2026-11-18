import { create } from 'zustand';
import { backend } from '@/lib/backend';

/** Réglage `decor.library` (liste blanche de `src-tauri/src/settings_access.rs`). */
const KEY = 'decor.library';
export const MAX_LIBRARY_IMAGES = 200;

/** Image de décoration gardée pour être reposée (#92) : pièce jointe, SVG assaini ou PNG. */
export interface LibraryImage {
  /** Pièce jointe. */
  id: string;
  name: string;
  kind: 'svg' | 'png';
}

const readLibrary = (value: unknown): LibraryImage[] =>
  (Array.isArray(value) ? value : [])
    .filter(
      (i): i is LibraryImage =>
        !!i &&
        typeof i.id === 'string' &&
        i.id.length > 0 &&
        typeof i.name === 'string' &&
        (i.kind === 'svg' || i.kind === 'png'),
    )
    .slice(0, MAX_LIBRARY_IMAGES);

interface DecorLibraryState {
  images: LibraryImage[];
  loaded: boolean;
  load: () => Promise<void>;
  add: (images: LibraryImage[]) => void;
  /** Retire de la bibliothèque (les décorations déjà posées restent). */
  remove: (id: string) => void;
}

/** « Mes images » du sélecteur de décorations, partagées en pack. */
export const useDecorLibrary = create<DecorLibraryState>((set, get) => {
  const write = (images: LibraryImage[]) => {
    set({ images });
    void backend.setSetting(KEY, images);
  };
  return {
    images: [],
    loaded: false,
    async load() {
      if (get().loaded) return;
      set({ images: readLibrary(await backend.getSetting<unknown>(KEY)), loaded: true });
    },
    add: (images) => {
      const known = new Set(get().images.map((i) => i.id));
      write(
        [...get().images, ...images.filter((i) => !known.has(i.id))].slice(0, MAX_LIBRARY_IMAGES),
      );
    },
    remove: (id) => write(get().images.filter((i) => i.id !== id)),
  };
});
