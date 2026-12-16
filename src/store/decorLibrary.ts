import { create } from 'zustand';
import {
  cleanCollectionName,
  MAX_LIBRARY_IMAGES,
  readLibrary,
  type LibraryChange,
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
   * Relit la bibliothèque après un passage de synchronisation qui l'a changée (#665), une fois
   * les opérations en cours enregistrées. Sans effet si elle n'a jamais été lue.
   */
  reload: () => Promise<void>;
  /**
   * Ajoute des images (celles déjà là, par leur identifiant ou leur empreinte, sont écartées) dans
   * la limite du plafond, et rend le nombre d'images ajoutées une fois la bibliothèque
   * enregistrée. L'appelant vérifie la place avant d'enregistrer des pièces jointes : rien n'est
   * coupé en silence.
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
 * « Mes images » du sélecteur de décorations, rangées en collections (#663), partagées en pack
 * et synchronisées entre appareils (#665).
 *
 * Chaque changement part au cœur comme une **opération** (`decorLibraryChange`), appliquée à la
 * bibliothèque du moment : un passage de synchronisation qui en apporte d'un autre appareil entre
 * deux changements n'est jamais écrasé par une liste réécrite en entier, et un retrait est daté
 * pour ne pas revenir. Le cœur rend la bibliothèque à jour, qui remplace celle d'ici. Le calcul
 * des citations lit tous les réglages : une image de la bibliothèque reste citée, jamais proposée
 * au nettoyage des pièces jointes.
 */
export const useDecorLibrary = create<DecorLibraryState>((set, get) => {
  // Opérations l'une après l'autre, dans l'ordre où l'utilisateur les a faites.
  let queue: Promise<unknown> = Promise.resolve();
  // Opérations pas encore rendues par le cœur : tant qu'il en reste, l'état affiché (déjà
  // changé) n'est pas remplacé par une réponse plus ancienne.
  let pending = 0;
  // Réponses reçues : une relecture partie avant l'une d'elles est dépassée.
  let answered = 0;
  const change = (operation: LibraryChange, shown?: (images: LibraryImage[]) => LibraryImage[]) => {
    if (shown) set({ images: shown(get().images) });
    pending += 1;
    const done = queue.then(() => backend.decorLibraryChange(operation));
    queue = done.then(
      ({ images }) => {
        pending -= 1;
        answered += 1;
        if (!pending) set({ images: readLibrary(images) });
      },
      async () => {
        pending -= 1;
        answered += 1;
        // Refusée : la bibliothèque enregistrée reprend la main, rien n'est affiché à tort.
        if (!pending) set({ images: readLibrary(await backend.getSetting<unknown>(KEY)) });
      },
    );
    return done.then(({ added }) => added);
  };
  const quiet = (done: Promise<number>) => void done.catch(() => undefined);
  return {
    images: [],
    loaded: false,
    async load() {
      if (get().loaded) return;
      set({ images: readLibrary(await backend.getSetting<unknown>(KEY)), loaded: true });
    },
    async reload() {
      if (!get().loaded) return;
      await queue;
      // Astuce React : un store Zustand se lit et s'écrit aussi hors des composants, ici depuis
      // la synchronisation ; seuls les composants abonnés à `images` se redessinent. Une
      // opération lancée ou finie pendant la lecture garde la main : sa réponse porte aussi ce
      // que la synchronisation a apporté, et la lecture, peut-être plus ancienne, est oubliée.
      const seen = answered;
      const images = readLibrary(await backend.getSetting<unknown>(KEY));
      if (!pending && answered === seen) set({ images });
    },
    add: (images) => (images.length ? change({ op: 'add', images }) : Promise.resolve(0)),
    remove: (id) =>
      quiet(change({ op: 'remove', ids: [id] }, (images) => images.filter((i) => i.id !== id))),
    renameCollection(from, to) {
      const name = cleanCollectionName(to);
      if (!name || name === from) return;
      quiet(
        change({ op: 'renameCollection', from, to: name }, (images) =>
          images.map((i) => (i.collection === from ? { ...i, collection: name } : i)),
        ),
      );
    },
    removeCollection: (name) =>
      quiet(
        change({ op: 'removeCollection', name }, (images) =>
          images.filter((i) => i.collection !== name),
        ),
      ),
  };
});

/** Place restante dans la bibliothèque : vérifiée avant un import, qui ne coupe jamais en silence. */
export const libraryRoom = () =>
  Math.max(0, MAX_LIBRARY_IMAGES - useDecorLibrary.getState().images.length);
