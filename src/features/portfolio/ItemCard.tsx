import { memo, type DragEvent, type KeyboardEvent } from 'react';
import { useT } from '@/i18n';
import { ItemThumb } from './ItemThumb';
import { itemTitle, KIND_ICONS } from './labels';
import type { PortfolioItem } from './model';
import { displayKind } from './ops';

interface ItemCardProps {
  item: PortfolioItem;
  /** Glisser pour réordonner (ordre manuel, en écriture). */
  reorder: boolean;
  onOpen: (id: string) => void;
  onKeyDown?: (id: string, event: KeyboardEvent<HTMLButtonElement>) => void;
  onDragStart?: (id: string) => void;
  onDropOn?: (id: string) => void;
}

/**
 * Carte d'un élément. Astuce React : `memo` et des fonctions stables (identifiant en argument
 * plutôt qu'une fonction par carte) : modifier un élément ne redessine que sa carte.
 */
export const ItemCard = memo(function ItemCard({
  item,
  reorder,
  onOpen,
  onKeyDown,
  onDragStart,
  onDropOn,
}: ItemCardProps) {
  const t = useT();
  const kind = displayKind(item);
  const Icon = KIND_ICONS[kind];
  const title = itemTitle(item, t('portfolio.untitled'));
  const drag = reorder
    ? {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/x-notylus-portfolio', item.id);
          onDragStart?.(item.id);
        },
        onDragOver: (e: DragEvent) => {
          if (e.dataTransfer.types.includes('text/x-notylus-portfolio')) e.preventDefault();
        },
        onDrop: (e: DragEvent) => {
          if (!e.dataTransfer.types.includes('text/x-notylus-portfolio')) return;
          e.preventDefault();
          e.stopPropagation();
          onDropOn?.(item.id);
        },
      }
    : {};
  return (
    <button
      type="button"
      className={`pf-card kind-${kind}`}
      data-id={item.id}
      aria-label={t('common.labelled', { label: t(`portfolio.kinds.${kind}`), value: title })}
      onClick={() => onOpen(item.id)}
      onKeyDown={(e) => onKeyDown?.(item.id, e)}
      {...drag}
    >
      <ItemThumb item={item} />
      <span className="pf-card-body">
        <span className="pf-card-title">
          <Icon size={13} aria-hidden className="pf-kind-icon" />
          <span>{title}</span>
        </span>
        {item.caption && <span className="pf-card-caption">{item.caption}</span>}
        {item.tags.length > 0 && (
          <span className="pf-tags">
            {item.tags.map((tag) => (
              <span key={tag} className="pf-tag">
                {tag}
              </span>
            ))}
          </span>
        )}
      </span>
    </button>
  );
});
