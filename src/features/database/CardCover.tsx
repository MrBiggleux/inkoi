import { memo, useEffect } from 'react';
import { coverStyle } from '@/features/cover/covers';
import {
  cardHasPicture,
  forgetMissingImage,
  knownImage,
  markBrokenImage,
  useBrokenImage,
  useCardPicture,
} from './cardImage';
import { useDatabase } from './context';
import { useImageAddress } from './files';
import type { Row, View } from './model';

/** Image d'une carte : l'image elle-même, ou un fond neutre. */
export const CardCover = memo(function CardCover({
  row,
  view,
  height,
  className = 'card-cover',
  hideEmpty = false,
}: {
  row: Row;
  view: View;
  height?: number;
  className?: string;
  /**
   * Pas de cadre sans image (kanban, blog). Le cadre se décide sans attendre l'image : l'aperçu de
   * la ligne dit si son contenu en a une (`cardHasPicture`), le cadre est donc là dès le premier
   * rendu, ou jamais. Seule une image qui ne peut pas se montrer (adresse refusée, pièce jointe
   * introuvable, image qui ne se charge pas) le retire ensuite ; elle est réessayée selon la
   * règle de `markBrokenImage` (base rouverte, ligne changée, pièce jointe arrivée).
   */
  hideEmpty?: boolean;
}) {
  const { pageId, db } = useDatabase();
  // Couverture de la ligne (ADR 0021) : un dégradé ou une couleur remplit le cadre ; une image
  // garde la position choisie dans la fiche.
  const { image, cover } = useCardPicture(pageId, db, view, row);
  const { url, failed } = useImageAddress(image);
  // Image lue dans le contenu, faute d'être dans l'aperçu (`image: true`).
  const fromContent = knownImage(db, view, row) === undefined;
  // Image qui ne peut pas se montrer : notée hors de la carte (`markBrokenImage`), pour qu'elle ne
  // réessaie pas à chaque retour à l'écran pendant le défilement.
  const broken = useBrokenImage(pageId, row, image);
  useEffect(() => {
    if (image && failed) markBrokenImage(pageId, row, image, { fromContent, reason: 'missing' });
    // Pièce jointe introuvable qui se résout enfin (arrivée par la synchronisation).
    else if (image && url && broken?.reason === 'missing') forgetMissingImage(pageId, row, image);
  }, [pageId, row, image, failed, url, broken, fromContent]);
  if (cover && cover.type !== 'image')
    return (
      <div className={className} style={{ ...coverStyle(cover), ...(height && { height }) }} />
    );
  if (hideEmpty && (!cardHasPicture(pageId, db, view, row) || broken || failed)) return null;
  return (
    <div className={className} style={height ? { height } : undefined}>
      {url && !broken && (
        <img
          src={url}
          alt=""
          draggable={false}
          loading="lazy"
          onError={() => image && markBrokenImage(pageId, row, image, { fromContent })}
          style={{
            objectFit: view.card?.fit === 'contain' ? 'contain' : 'cover',
            ...(cover?.y !== undefined && { objectPosition: `center ${cover.y}%` }),
          }}
        />
      )}
    </div>
  );
});
