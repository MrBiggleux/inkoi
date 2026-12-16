import {
  cleanCollectionName,
  MAX_LIBRARY_IMAGES,
  readLibrary,
  type LibraryChange,
  type LibraryChanged,
} from '@/features/decor/collections';

/**
 * « Mes images » du moteur de démonstration (et des moteurs simulés des tests) : l'opération
 * `decor_library_change` appliquée à une liste, sans registre ni synchronisation. La règle de
 * fusion entre appareils vit dans le cœur (`crates/inkoi-core/src/decor_library.rs`, ADR 0006) ;
 * ici, seulement ce que l'interface voit après chaque opération sur un seul appareil.
 */
export function applyLibraryChange(value: unknown, change: LibraryChange): LibraryChanged {
  const images = readLibrary(value);
  switch (change.op) {
    case 'add': {
      const ids = new Set(images.map((i) => i.id));
      const hashes = new Set(images.flatMap((i) => (i.hash ? [i.hash] : [])));
      let added = 0;
      for (const image of readLibrary(change.images)) {
        if (images.length >= MAX_LIBRARY_IMAGES) break;
        if (ids.has(image.id) || (image.hash && hashes.has(image.hash))) continue;
        images.push(image);
        ids.add(image.id);
        if (image.hash) hashes.add(image.hash);
        added += 1;
      }
      return { images, added };
    }
    case 'remove': {
      const gone = new Set(change.ids);
      return { images: images.filter((i) => !gone.has(i.id)), added: 0 };
    }
    case 'renameCollection': {
      const name = cleanCollectionName(change.to);
      if (!name) return { images, added: 0 };
      return {
        images: images.map((i) => (i.collection === change.from ? { ...i, collection: name } : i)),
        added: 0,
      };
    }
    case 'removeCollection':
      return { images: images.filter((i) => i.collection !== change.name), added: 0 };
  }
}
