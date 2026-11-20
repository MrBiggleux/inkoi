import { memo } from 'react';
import { useCardImage } from './cardImage';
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
  if (hideEmpty && !url) return null;
  return (
    <div className={className} style={height ? { height } : undefined}>
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          loading="lazy"
          style={{ objectFit: view.card?.fit === 'contain' ? 'contain' : 'cover' }}
        />
      )}
    </div>
  );
});
