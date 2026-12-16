import { create } from 'zustand';
import {
  cleanCollectionName,
  MAX_LIBRARY_IMAGES,
  readLibrary,
  type LibraryImage,
} from '@/features/decor/collections';
import { backend } from '@/lib/backend';

/** Réglage `decor.library` (liste blanche de `src-tauri/src/settings_access.rs`). */
const KEY = 'decor.library';

export { MAX_LIBRARY_IMAGES, type LibraryImage };

interface DecorLibraryState {
  images: LibraryImage[];
  loaded: boolean;
  load: () => Promise<void>;
  /**
   * Ajoute des images (celles déjà là, par leur identifiant, sont écartées) dans la limite du
   * plafond, et rend le nombre d'images ajoutées une fois la bibliothèque enregistrée. L'appelant
   * vérifie la place avant d'enregistrer des pièces jointes : rien n'est coupé en silence.
   */
  add: (images: LibraryImage[]) => Promise<number>;
  /** Retire de la bibliothèque (les décorations déjà posées restent). */
  remove: (id: string) => void;
  /** Renomme une collection ; vers un nom déjà pris, les deux n'en font plus qu'une. */
  renameCollection: (from: string, to: string) => void;
  /** Retire une collection entière (les décorations déjà posées restent). */
  removeCollection: (name: string) => void;
}

/**
 * « Mes images » du sélecteur de décorations, rangées en collections (#663), partagées en pack.
 *
 * Un seul réglage, réécrit en entier : 1 Mo de JSON pour 5 000 images, quelques millisecondes
 * (mesures dans `docs/PERFORMANCE.md`). Le calcul des citations lit tous les réglages : une image
 * de la bibliothèque reste citée, jamais proposée au nettoyage des pièces jointes.
 */
export const useDecorLibrary = create<DecorLibraryState>((set, get) => {
  // Écritures l'une après l'autre, chacune avec l'état du moment : deux changements rapprochés
  // ne peuvent pas s'enregistrer dans le désordre.
  let queue: Promise<void> = Promise.resolve();
  const write = (images: LibraryImage[]) => {
    set({ images });
    const saved = queue.then(() => backend.setSetting(KEY, get().images));
    queue = saved.catch(() => undefined);
    return saved;
  };
  const quiet = (saved: Promise<void>) => void saved.catch(() => undefined);
  return {
    images: [],
    loaded: false,
    async load() {
      if (get().loaded) return;
      set({ images: readLibrary(await backend.getSetting<unknown>(KEY)), loaded: true });
    },
    async add(images) {
      const known = new Set(get().images.map((i) => i.id));
      const room = Math.max(0, MAX_LIBRARY_IMAGES - get().images.length);
      const added = images.filter((i) => !known.has(i.id)).slice(0, room);
      if (added.length) await write([...get().images, ...added]);
      return added.length;
    },
    remove: (id) => quiet(write(get().images.filter((i) => i.id !== id))),
    renameCollection(from, to) {
      const name = cleanCollectionName(to);
      if (!name || name === from) return;
      quiet(
        write(get().images.map((i) => (i.collection === from ? { ...i, collection: name } : i))),
      );
    },
    removeCollection: (name) => quiet(write(get().images.filter((i) => i.collection !== name))),
  };
});

/** Place restante dans la bibliothèque : vérifiée avant un import, qui ne coupe jamais en silence. */
export const libraryRoom = () =>
  Math.max(0, MAX_LIBRARY_IMAGES - useDecorLibrary.getState().images.length);
