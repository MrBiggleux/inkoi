import {
  coverValueOfImage,
  imageAttrsOfCover,
  imageInContent,
  imageNode,
  keptImageAttrs,
} from '@/features/editor/imageMove';
import type { PageImageMove, PageImageMoved } from '@/lib/backend';
import type { PageCover } from '@/lib/types';

/*
 * Une image passe du contenu d'une page ordinaire (un document) à sa couverture, et inversement
 * (demande du 1er décembre 2026) : le geste des fiches (`features/database/rowImageMove.ts`),
 * étendu aux pages. Le cœur fait le déplacement, en une transaction, et refuse ce qui ferait
 * disparaître une image (`crates/inkoi-core/src/page_image.rs`). Ce module décrit le geste voulu
 * (`PageImageMove`) ; l'enchaînement est dans `usePageImageMove.ts`. Fonctions pures.
 *
 * Ce qui passe d'un côté à l'autre, comme pour une fiche :
 * - **vers la couverture** : une pièce jointe, une adresse `https:`, ou une image intégrée
 *   (`data:`), que le cœur sort d'abord en pièce jointe (sauf dans une entrée du journal, où elle
 *   reste intégrée). Légende, texte de remplacement, largeur et proportions sont gardés avec la
 *   couverture (`cover.image`), sans s'afficher. La hauteur d'une couverture déjà en place et son
 *   option « titre sur la couverture » restent ; l'image est centrée ;
 * - **vers le contenu** : un bloc image en tête, qui reprend ce qui avait été gardé ;
 * - **une couverture image déjà en place** prend la place de l'image déplacée dans le contenu ; un
 *   dégradé ou une couleur sont remplacés, et « Annuler » les rend.
 */

/** Bloc image que redevient l'image de cette couverture ; `null` sans image (dégradé, couleur). */
export function imageOfPageCover(
  cover: PageCover | null | undefined,
): Record<string, unknown> | null {
  if (cover?.type !== 'image' || !cover.value) return null;
  return imageAttrsOfCover(cover.value, cover.image);
}

/** Ce qu'une couverture garde en changeant d'image : la hauteur du bandeau, le titre posé dessus. */
const layoutOf = (cover: PageCover | null | undefined): Partial<PageCover> => ({
  ...(cover?.height ? { height: cover.height } : {}),
  ...(cover?.title ? { title: true } : {}),
});

/** Couverture qui montre cette image, avec ce que l'image avait dans le contenu (`attrs`). */
function coverFor(value: string, attrs: unknown, previous: PageCover | null): PageCover {
  const keep = keptImageAttrs(attrs);
  const same = previous?.type === 'image' && previous.value === value;
  return {
    type: 'image',
    value,
    ...(same && typeof previous.y === 'number' ? { y: previous.y } : {}),
    ...layoutOf(previous),
    ...(Object.keys(keep).length ? { image: keep } : {}),
  };
}

/**
 * Vers la couverture : l'image de `attrs` (à `path`) quitte le contenu et devient la couverture ;
 * une image de couverture déjà là prend sa place ; sinon la couverture d'avant est remplacée.
 * `null` si l'image ne peut pas être une couverture (adresse `http:`).
 */
export function pageMoveToCover(
  cover: PageCover | null,
  attrs: Record<string, unknown>,
  path: number[],
): PageImageMove | null {
  const value = coverValueOfImage(attrs);
  if (!value) return null;
  // Déjà la couverture : l'image quitte seulement le contenu, rien ne s'échange.
  const swapped = cover?.type === 'image' && cover.value !== value ? imageOfPageCover(cover) : null;
  return {
    expect: [cover],
    take: { value, path },
    put: swapped ? { node: imageNode(swapped), path } : null,
    cover: coverFor(value, attrs, cover),
  };
}

/** Vers le contenu : l'image de couverture en tête du contenu, la page sans couverture. */
export function pageMoveToContent(cover: PageCover | null): PageImageMove | null {
  const attrs = imageOfPageCover(cover);
  if (!attrs) return null;
  return { expect: [cover], take: null, put: { node: imageNode(attrs), path: [0] }, cover: null };
}

/** Page telle qu'enregistrée au moment d'annuler : sa couverture et son contenu. */
interface Stored {
  cover: PageCover | null;
  content: unknown;
}

/**
 * « Annuler » d'un geste vers la couverture, à partir de ce qui est enregistré au moment
 * d'annuler : l'image retourne à sa place (`path`), et la couverture d'avant (`previous`) revient.
 * Une image de couverture d'avant, passée dans le contenu (`moved.put`), y est reprise telle
 * qu'elle y est alors. `null` si la couverture a changé depuis, ou si cette image n'est plus là.
 */
export function undoToCover(
  now: Stored,
  moved: PageImageMoved,
  previous: PageCover | null,
  path: number[],
): PageImageMove | null {
  const written = moved.cover;
  if (written?.type !== 'image' || now.cover?.type !== 'image') return null;
  if (now.cover.value !== written.value) return null;
  const back = imageOfPageCover(now.cover)!;
  if (moved.put) {
    // L'ancienne couverture, telle qu'elle est maintenant dans le contenu, y revient.
    const old = imageInContent(now.content, moved.put);
    if (!old) return null;
    return {
      expect: [now.cover],
      take: { value: moved.put, path: old.path },
      put: { node: imageNode(back), path: old.path },
      cover: {
        ...coverFor(moved.put, old.attrs, null),
        ...(typeof previous?.y === 'number' ? { y: previous.y } : {}),
        ...layoutOf(previous),
      },
    };
  }
  return {
    expect: [now.cover],
    take: null,
    put: { node: imageNode(back), path },
    // Un dégradé ou une couleur d'avant reviennent ; une image d'avant aurait été échangée.
    cover: previous?.type === 'image' ? null : previous,
  };
}

/**
 * « Annuler » d'un geste vers le contenu : l'image (`moved.put`) quitte le contenu et redevient la
 * couverture, avec son cadrage d'avant (`previous`). `null` si la page a repris une couverture, ou
 * si l'image a quitté le contenu.
 */
export function undoToContent(
  now: Stored,
  moved: PageImageMoved,
  previous: PageCover | null,
): PageImageMove | null {
  if (now.cover || !moved.put) return null;
  const image = imageInContent(now.content, moved.put);
  if (!image) return null;
  return {
    expect: [null],
    take: { value: moved.put, path: image.path },
    put: null,
    cover: {
      ...coverFor(moved.put, image.attrs, null),
      ...(typeof previous?.y === 'number' ? { y: previous.y } : {}),
      ...layoutOf(previous),
    },
  };
}
