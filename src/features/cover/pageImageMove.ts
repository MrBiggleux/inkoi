import {
  coverValueOfImage,
  imageAttrsOfCover,
  imageInContent,
  imageNode,
  keptImageAttrs,
} from '@/features/editor/imageMove';
import type { PageImageMove, PageImageMoved } from '@/lib/backend';
import type { PageCover } from '@/lib/types';
import { isSafeImage } from './covers';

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
 * `null` si l'image ne peut pas être une couverture : adresse `http:`, ou, dans une entrée du
 * journal (`inline` : ses images restent intégrées), `data:` d'un type que le bandeau n'affiche
 * pas (`isSafeImage` : SVG, BMP…). Ailleurs une telle image sort d'abord en pièce jointe.
 */
export function pageMoveToCover(
  cover: PageCover | null,
  attrs: Record<string, unknown>,
  path: number[],
  inline = false,
): PageImageMove | null {
  const value = coverValueOfImage(attrs);
  if (!value) return null;
  if (inline && /^data:/i.test(value) && !isSafeImage(value)) return null;
  // Déjà la couverture : l'image quitte seulement le contenu, rien ne s'échange.
  const swapped = cover?.type === 'image' && cover.value !== value ? imageOfPageCover(cover) : null;
  return {
    expect: [cover],
    take: { value, path },
    put: swapped ? { node: imageNode(swapped), path } : null,
    cover: coverFor(value, attrs, cover),
  };
}

/**
 * Vers le contenu : l'image de couverture en tête du contenu, la page sans couverture. Si le
 * contenu a déjà un bloc de la même image qui porte tout ce qu'il porterait (légende,
 * `blockId`…), le cœur n'en ajoute pas un second : la couverture part, et il le dit
 * (`PageImageMoved.put` vaut `null`).
 */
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
 * `null` si la couverture a changé depuis, ou si l'image échangée n'est plus dans le contenu.
 *
 * L'annulation ne défait que ce que le cœur dit avoir fait (`moved.put`) :
 * - un bloc est **entré** dans le contenu (l'ancienne image de couverture, échangée) : c'est lui
 *   qui en ressort, pris à la place où le geste l'a mis, tel qu'il y est alors ;
 * - **aucun** n'est entré (pas de couverture d'avant, dégradé, couleur, image qui était déjà la
 *   couverture, ou dont le contenu avait un bloc qui portait déjà tout) : rien ne sort du contenu,
 *   et la couverture d'avant revient telle qu'elle était.
 *
 * Le bloc remis peut avoir un double dans le contenu (la même photo insérée deux fois) : il porte
 * donc le nombre de blocs identiques que le contenu avait juste après le geste (`twins`), et
 * n'entre que si le contenu n'en a pas davantage. Ce compte est celui du cœur, rendu avec le geste
 * (`moved.twins`, calculé dans sa transaction sur le contenu écrit) : l'interface ne relit pas la
 * page pour le refaire (ADR 0006). Une annulation remet le bloc à côté de son double ; une seconde
 * annulation (le bouton reste dans le centre de notifications) le trouve déjà remis et ne remet
 * rien.
 *
 * Le bloc remis est celui que le cœur a compté : l'image de la couverture **écrite par le geste**
 * (`moved.cover`), avec ce qu'elle gardait alors. La couverture de maintenant ne sert qu'à vérifier
 * que c'est toujours la même image : si elle a perdu depuis ce qu'elle gardait (image rechoisie,
 * synchronisation), un bloc refait d'après elle ne serait plus celui du compte, et un autre bloc
 * de la même image le ferait écarter.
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
  const back = imageNode(imageOfPageCover(written)!);
  const { twins } = moved;
  if (moved.put) {
    const old = imageInContent(now.content, moved.put, path);
    if (!old) return null;
    return {
      expect: [now.cover],
      take: { value: moved.put, path: old.path },
      put: { node: back, path: old.path, twins },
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
    put: { node: back, path, twins },
    cover: previous,
  };
}

/**
 * « Annuler » d'un geste vers le contenu. `null` si la page a repris une couverture, ou si
 * l'image entrée a quitté le contenu.
 *
 * - Un bloc est **entré** (`moved.put`) : il quitte le contenu et redevient la couverture, avec
 *   son cadrage d'avant (`previous`).
 * - **Aucun** n'est entré (le contenu avait déjà un bloc de l'image qui portait tout) : la
 *   couverture d'avant revient seule, et le bloc qui était déjà dans le contenu n'est pas touché.
 */
export function undoToContent(
  now: Stored,
  moved: PageImageMoved,
  previous: PageCover | null,
): PageImageMove | null {
  if (now.cover) return null;
  if (!moved.put)
    return previous?.type === 'image'
      ? { expect: [null], take: null, put: null, cover: previous }
      : null;
  const image = imageInContent(now.content, moved.put, [0]);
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
