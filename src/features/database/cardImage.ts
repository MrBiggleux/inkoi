import { useEffect, useState } from 'react';
import { imageAttachment } from '@/features/editor/imageSource';
import { backend } from '@/lib/backend';
import { fileRefs, isImageFile } from './files';
import type { CardImageSource, DatabaseContent, Row, View } from './model';
import { rowCover, rowCoverImage } from './rowLook';
import type { PageCover } from '@/lib/types';

/**
 * Image d'une carte (#288). Couverture et propriétés Fichiers sont dans la ligne ; la première
 * image du contenu demande le contenu de la ligne, chargé seulement pour les cartes affichées
 * (vues virtualisées) et gardé en cache jusqu'à la modification suivante de la ligne.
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
 * Première image d'un document : bloc image, ou pièce jointe de type image. Un bloc image rend sa
 * pièce jointe (ADR 0020) ou, sinon, son adresse ; mêmes règles que l'éditeur (`imageSource.ts`),
 * un identifiant qui n'en a pas la forme n'étant jamais rendu.
 */
export function firstImage(content: unknown): string | null {
  const stack: Node[] = content && typeof content === 'object' ? [content as Node] : [];
  while (stack.length) {
    const node = stack.shift()!;
    const attrs = node.attrs ?? {};
    if (node.type === 'image') {
      const image = imageAttachment(attrs) ?? (typeof attrs.src === 'string' && attrs.src);
      if (image) return image;
    }
    if (
      node.type === 'attachment' &&
      typeof attrs.id === 'string' &&
      typeof attrs.mime === 'string' &&
      attrs.mime.startsWith('image/')
    )
      return attrs.id;
    if (Array.isArray(node.content)) stack.unshift(...node.content);
  }
  return null;
}

const fromContent = new Map<string, Promise<string | null>>();

function contentImage(pageId: string, row: Row): Promise<string | null> {
  const key = `${pageId}:${row.id}:${row.updatedAt}`;
  let found = fromContent.get(key);
  if (!found) {
    found = backend.getRowContent(pageId, row.id).then(firstImage, () => null);
    fromContent.set(key, found);
  }
  return found;
}

/** Image de la carte d'une ligne, `null` s'il n'y en a pas (ou pas encore). */
export function useCardImage(pageId: string, db: DatabaseContent, view: View, row: Row) {
  const inRow = cardImageInRow(db, view, row);
  const [loaded, setLoaded] = useState<{ key: string; image: string | null } | null>(null);
  const key = `${pageId}:${row.id}:${row.updatedAt}`;
  useEffect(() => {
    if (inRow !== undefined) return;
    let cancelled = false;
    void contentImage(pageId, row).then((image) => {
      if (!cancelled) setLoaded({ key, image });
    });
    return () => {
      cancelled = true;
    };
  }, [inRow, key, pageId, row]);
  if (inRow !== undefined) return inRow;
  return loaded?.key === key ? loaded.image : null;
}
