import { useEffect, useState, useSyncExternalStore } from 'react';
import { imageAttachment } from '@/features/editor/imageSource';
import { isAttachmentId } from '@/lib/attachmentId';
import { backend } from '@/lib/backend';
import { cardImageKind } from '@/lib/rowContent';
import { fileRefs, isImageFile } from './files';
import type { CardImageSource, DatabaseContent, Row, View } from './model';
import { rowCover, rowCoverImage } from './rowLook';
import type { PageCover } from '@/lib/types';

/**
 * Image d'une carte (#288). Couverture et propriétés Fichiers sont dans la ligne ; la première
 * image du contenu est dans son aperçu (`preview.image`, calculé par le cœur à chaque lecture et
 * renvoyé à chaque enregistrement du contenu). Seule une image que l'aperçu ne recopie pas
 * (`data:`, adresse trop longue : `image: true`) demande de lire le contenu, pour les cartes
 * affichées seulement (vues virtualisées), et ce jusqu'au changement suivant de l'aperçu.
 */

/** Source de l'image d'une vue : la galerie et le blog en montrent une par défaut. */
export function cardImageSource(view: View): CardImageSource {
  return view.card?.image ?? (view.type === 'gallery' || view.type === 'blog' ? 'auto' : 'none');
}

/** Image trouvée sans charger le contenu, `undefined` s'il faut regarder le contenu. */
export function cardImageInRow(
  db: DatabaseContent,
  view: View,
  row: Row,
): string | null | undefined {
  const source = cardImageSource(view);
  if (source === 'none') return null;
  if (source === 'content') return undefined;
  if (source === 'property') {
    const property = db.properties.find((p) => p.id === view.card?.imageProperty);
    if (!property) return null;
    return fileRefs(row.cells[property.id]).find(isImageFile)?.ref ?? null;
  }
  const cover = rowCoverImage(row);
  if (cover) return cover;
  for (const property of db.properties) {
    if (property.type !== 'files') continue;
    const image = fileRefs(row.cells[property.id]).find(isImageFile);
    if (image) return image.ref;
  }
  return undefined;
}

/**
 * Couverture de la ligne à montrer sur sa carte (ADR 0021), quand la vue prend son image
 * « automatiquement » : la couverture passe avant les fichiers et le contenu, quelle que soit sa
 * forme. Une image porte sa position ; un dégradé ou une couleur remplit le cadre.
 */
export function cardCoverInRow(view: View, row: Row): PageCover | null {
  return cardImageSource(view) === 'auto' ? rowCover(row) : null;
}

interface Node {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
}

/**
 * Première image d'un document qu'une carte sait afficher : bloc image, ou pièce jointe de type
 * image. Un bloc image rend sa pièce jointe (ADR 0020) ou, sinon, son adresse ; mêmes règles que
 * l'éditeur (`imageSource.ts`), un identifiant qui n'en a pas la forme n'étant jamais rendu. Une
 * image que la carte ne saurait pas afficher (`http:`, SVG `data:`…) est passée, comme dans
 * l'aperçu de la ligne (`cardImageKind`).
 */
export function firstImage(content: unknown): string | null {
  const stack: Node[] = content && typeof content === 'object' ? [content as Node] : [];
  while (stack.length) {
    const node = stack.shift()!;
    const attrs = node.attrs ?? {};
    if (node.type === 'image') {
      const image = imageAttachment(attrs) ?? (typeof attrs.src === 'string' && attrs.src);
      if (image && cardImageKind(image)) return image;
    }
    if (
      node.type === 'attachment' &&
      typeof attrs.id === 'string' &&
      isAttachmentId(attrs.id) &&
      typeof attrs.mime === 'string' &&
      attrs.mime.startsWith('image/')
    )
      return attrs.id;
    if (Array.isArray(node.content)) stack.unshift(...node.content);
  }
  return null;
}

/**
 * Première image du contenu d'après l'aperçu de la ligne : sa référence, `null` sans image,
 * `undefined` s'il faut la lire dans le contenu (`image: true`).
 */
export function previewImage(row: Row): string | null | undefined {
  const image = row.preview?.image;
  if (typeof image === 'string') return image;
  return image === true ? undefined : null;
}

/**
 * Image de la ligne pour sa carte, sans lire le contenu : `undefined` seulement si l'aperçu dit
 * qu'il y en a une à aller chercher dans le contenu.
 */
export function knownImage(db: DatabaseContent, view: View, row: Row): string | null | undefined {
  const inRow = cardImageInRow(db, view, row);
  return inRow !== undefined ? inRow : previewImage(row);
}

/**
 * Images qu'une carte n'a pas pu montrer : adresse refusée, pièce jointe introuvable, image qui ne
 * se charge pas. Gardées hors des cartes, par base, pour qu'une carte virtualisée qui revient à
 * l'écran pendant le défilement n'essaie pas de nouveau (cadre qui réapparaît, puis hauteur qui
 * saute).
 *
 * Un échec est réessayé :
 * - à l'ouverture de cette base, et quand elle est relue (contenu reçu, version restaurée) :
 *   `forgetBrokenImages` ;
 * - quand la ligne change (date, aperçu, couverture) : il est noté avec l'état de la ligne ;
 * - pour une pièce jointe introuvable, quand son adresse se résout enfin : la carte la redemande
 *   à son montage et à chaque arrivée de pièces jointes (`useAttachmentAddress`), et seule celle
 *   qui arrive sort de l'échec ; les autres restent sans cadre, sans clignoter.
 */
interface Broken {
  /** État de la ligne quand l'image a échoué (`rowState`). */
  state: string;
  /** `missing` : adresse refusée ou pièce jointe introuvable ; `load` : l'image ne se charge pas. */
  reason: 'missing' | 'load';
}
const broken = new Map<string, Broken>();
const brokenListeners = new Set<() => void>();
/** Image du contenu lue faute d'être dans l'aperçu (`image: true`) : notée sans sa référence. */
const FROM_CONTENT = '';
const brokenKey = (pageId: string, row: Row, ref: string) => `${pageId}\u0000${row.id}\u0000${ref}`;
/** Ce qui, dans une ligne, peut changer son image. Calculé seulement s'il y a un échec à comparer. */
const rowState = (row: Row) =>
  `${row.updatedAt}|${row.cover ?? ''}|${JSON.stringify(row.coverLook ?? null)}|${JSON.stringify(row.preview ?? null)}`;
const notifyBroken = () => brokenListeners.forEach((listener) => listener());

/** Une image de la ligne est en échec. Sans échec noté (le cas courant), un simple accès à la table. */
function brokenEntry(pageId: string, row: Row, ref: string): Broken | null {
  if (!broken.size) return null;
  const entry = broken.get(brokenKey(pageId, row, ref));
  return entry && entry.state === rowState(row) ? entry : null;
}
const isBroken = (pageId: string, row: Row, ref: string) => !!brokenEntry(pageId, row, ref);

/**
 * Note qu'une image de la ligne n'a pas pu être montrée ; ses cartes se redessinent. `fromContent` :
 * l'image avait été lue dans le contenu (`image: true`), l'estimation de hauteur le saura aussi.
 */
export function markBrokenImage(
  pageId: string,
  row: Row,
  ref: string,
  {
    fromContent = false,
    reason = 'load',
  }: { fromContent?: boolean; reason?: Broken['reason'] } = {},
) {
  if (
    brokenEntry(pageId, row, ref)?.reason === reason &&
    (!fromContent || isBroken(pageId, row, FROM_CONTENT))
  )
    return;
  const entry = { state: rowState(row), reason };
  broken.set(brokenKey(pageId, row, ref), entry);
  if (fromContent) broken.set(brokenKey(pageId, row, FROM_CONTENT), entry);
  notifyBroken();
}

/** Pièce jointe enfin résolue (arrivée par la synchronisation) : elle sort de l'échec. */
export function forgetMissingImage(pageId: string, row: Row, ref: string) {
  if (brokenEntry(pageId, row, ref)?.reason !== 'missing') return;
  broken.delete(brokenKey(pageId, row, ref));
  broken.delete(brokenKey(pageId, row, FROM_CONTENT));
  notifyBroken();
}

/** Base ouverte ou relue : ses images en échec sont réessayées, pas celles des autres bases. */
export function forgetBrokenImages(pageId: string) {
  const prefix = `${pageId}\u0000`;
  let changed = false;
  for (const key of broken.keys())
    if (key.startsWith(prefix)) {
      broken.delete(key);
      changed = true;
    }
  if (changed) notifyBroken();
}

/**
 * Astuce React : `useSyncExternalStore` lit un état qui vit hors de React (ici, les images en
 * échec) et redessine le composant quand il change.
 */
export function useBrokenImage(pageId: string, row: Row, ref: string | null): Broken | null {
  return useSyncExternalStore(
    (listener) => {
      brokenListeners.add(listener);
      return () => brokenListeners.delete(listener);
    },
    () => (ref ? brokenEntry(pageId, row, ref) : null),
  );
}

/**
 * La carte de la ligne a-t-elle quelque chose dans son cadre ? Répond sans lire le contenu ni
 * attendre une image : le kanban s'en sert pour ne pas dessiner de cadre vide et pour estimer la
 * hauteur des cartes (même réponse, donc pas de saut quand la carte est mesurée). Une image en
 * échec ne compte pas, qu'elle vienne de la ligne, de son aperçu ou de son contenu.
 */
export function cardHasPicture(pageId: string, db: DatabaseContent, view: View, row: Row): boolean {
  const source = cardImageSource(view);
  if (source === 'none') return false;
  const image = knownImage(db, view, row);
  const failed =
    typeof image === 'string'
      ? isBroken(pageId, row, image)
      : image === undefined && isBroken(pageId, row, FROM_CONTENT);
  if (image !== null && !failed) return true;
  if (source === 'property') return false;
  // « Première image du contenu » : la couverture ne prend le cadre que si le contenu n'a pas
  // d'image (`cardPicture`), pas si son image est en échec.
  if (source === 'content' && image !== null) return false;
  // Couverture de la ligne : un dégradé ou une couleur remplit toujours le cadre ; une image en
  // échec ne compte pas.
  const cover = rowCover(row);
  return !!cover && !(cover.type === 'image' && isBroken(pageId, row, cover.value));
}

/**
 * Contenu lu pour une image que l'aperçu ne recopie pas (`image: true`), par ligne, tant que
 * l'aperçu reste le même. Il se périme :
 * - quand la fiche enregistre son contenu (`forgetContentImage`) ou que l'aperçu change ;
 * - quand la base est fermée ou relue (contenu reçu, version restaurée) : `openContentImages`
 *   vide ses lignes au démontage de sa dernière vue ;
 * - au-delà de `MAX_CONTENT_IMAGES` lignes, les plus anciennes d'abord (une image `data:` peut
 *   peser plusieurs Mo).
 */
const MAX_CONTENT_IMAGES = 200;
const fromContent = new Map<string, { preview: string; image: Promise<string | null> }>();
const openBases = new Map<string, number>();

function contentImage(pageId: string, rowId: string, preview: object): Promise<string | null> {
  const key = `${pageId}:${rowId}`;
  const shape = JSON.stringify(preview);
  const found = fromContent.get(key);
  if (found?.preview === shape) {
    // Récemment servie : passe en dernier, loin de l'éviction.
    fromContent.delete(key);
    fromContent.set(key, found);
    return found.image;
  }
  const image = backend.getRowContent(pageId, rowId).then(firstImage, () => null);
  fromContent.delete(key);
  fromContent.set(key, { preview: shape, image });
  while (fromContent.size > MAX_CONTENT_IMAGES)
    fromContent.delete(fromContent.keys().next().value!);
  return image;
}

/** Contenu d'une fiche enregistré : son image se relira, même si son aperçu n'a pas changé. */
export function forgetContentImage(pageId: string, rowId: string) {
  fromContent.delete(`${pageId}:${rowId}`);
}

/**
 * Une vue de la base est ouverte ; rend de quoi la fermer. À la fermeture de la dernière (base
 * quittée, ou relue après un contenu reçu), les images lues dans ses fiches sont oubliées.
 */
export function openContentImages(pageId: string): () => void {
  openBases.set(pageId, (openBases.get(pageId) ?? 0) + 1);
  return () => {
    const left = (openBases.get(pageId) ?? 1) - 1;
    if (left > 0) return void openBases.set(pageId, left);
    openBases.delete(pageId);
    for (const key of [...fromContent.keys()])
      if (key.startsWith(`${pageId}:`)) fromContent.delete(key);
  };
}

/**
 * Image de la ligne pour sa carte : `null` s'il n'y en a pas, `undefined` tant que le contenu, où
 * il faut la chercher, n'est pas lu.
 */
function useRowImage(
  pageId: string,
  db: DatabaseContent,
  view: View,
  row: Row,
): string | null | undefined {
  const known = knownImage(db, view, row);
  const preview = row.preview;
  const [loaded, setLoaded] = useState<{ preview: object; image: string | null } | null>(null);
  useEffect(() => {
    if (known !== undefined || !preview) return;
    let cancelled = false;
    void contentImage(pageId, row.id, preview).then((image) => {
      if (!cancelled) setLoaded({ preview, image });
    });
    return () => {
      cancelled = true;
    };
  }, [known, pageId, row.id, preview]);
  if (known !== undefined) return known;
  return loaded && loaded.preview === preview ? loaded.image : undefined;
}

/** Image de la carte d'une ligne, `null` s'il n'y en a pas (ou pas encore). */
export function useCardImage(pageId: string, db: DatabaseContent, view: View, row: Row) {
  return useRowImage(pageId, db, view, row) ?? null;
}

/** Ce qu'une carte montre dans son cadre : une image, et la couverture de la ligne s'il y a lieu. */
export interface CardPicture {
  image: string | null;
  /** Couverture à suivre : sa position pour une image, son dégradé ou sa couleur sinon. */
  cover: PageCover | null;
}

/**
 * Ce que montre le cadre d'une carte. « Première image du contenu » retombe sur la couverture de
 * la ligne quand son contenu n'a pas d'image : une image mise en couverture depuis le contenu
 * (`useRowImageMove`) reste sur la carte, au lieu d'y laisser un cadre vide. Tant que le contenu
 * n'est pas lu, rien : la couverture ne passe pas un instant devant l'image du contenu.
 */
export function cardPicture(view: View, row: Row, image: string | null | undefined): CardPicture {
  const source = cardImageSource(view);
  if (source === 'auto') return { image: image ?? null, cover: rowCover(row) };
  if (source === 'content' && image === null) {
    const cover = rowCover(row);
    return { image: cover?.type === 'image' ? cover.value : null, cover };
  }
  return { image: image ?? null, cover: null };
}

/** Le cadre de la carte d'une ligne : son image et, s'il y a lieu, sa couverture. */
export function useCardPicture(
  pageId: string,
  db: DatabaseContent,
  view: View,
  row: Row,
): CardPicture {
  return cardPicture(view, row, useRowImage(pageId, db, view, row));
}
