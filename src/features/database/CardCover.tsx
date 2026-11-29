import { memo } from 'react';
import { coverStyle } from '@/features/cover/covers';
import { cardCoverInRow, useCardImage } from './cardImage';
import { useDatabase } from './context';
import { useImageUrl } from './files';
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
  /** Pas de cadre vide sans image (blog). */
  hideEmpty?: boolean;
}) {
  const { pageId, db } = useDatabase();
  const image = useCardImage(pageId, db, view, row);
  const url = useImageUrl(image);
  // Couverture de la ligne (ADR 0021) : un dégradé ou une couleur remplit le cadre ; une image
  // garde la position choisie dans la fiche.
  const cover = cardCoverInRow(view, row);
  if (cover && cover.type !== 'image')
    return (
      <div className={className} style={{ ...coverStyle(cover), ...(height && { height }) }} />
    );
  if (hideEmpty && !url) return null;
  return (
    <div className={className} style={height ? { height } : undefined}>
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          loading="lazy"
          style={{
            objectFit: view.card?.fit === 'contain' ? 'contain' : 'cover',
            ...(cover?.y !== undefined && { objectPosition: `center ${cover.y}%` }),
          }}
        />
      )}
    </div>
  );
});
