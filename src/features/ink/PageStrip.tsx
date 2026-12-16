import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, CopyPlus, LayoutTemplate, Plus, Trash2 } from 'lucide-react';
import { memo, useEffect, useMemo, useRef } from 'react';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { useT } from '@/i18n';
import { pagePaper, strokeCount } from '@/lib/notebook';
import type { InkStroke, NotebookContent, NotebookPage } from '@/lib/types';
import type { DuplicateMode } from './notebookPages';
import { pageSize, type PageSize } from './pageSize';
import { paperDataUri } from './paper';
import { outlineToSvgPath, paintOrder, strokeOutline } from './strokes';
import { readPdfBackground } from './pdfBackground';
import { PdfLayer } from './PdfLayer';

interface StripProps {
  notebook: NotebookContent;
  current: string | null;
  onGo: (id: string) => void;
  onInsert: (afterId: string) => void;
  /** Copie de la page, placée juste après : entière, ou son seul modèle (#666). */
  onDuplicate: (id: string, mode: DuplicateMode) => void;
  onMove: (id: string, to: number) => void;
  onRemove: (id: string) => void;
  /** Miniatures à l'écran dont les tracés ne sont pas encore lus. */
  onNeed: (ids: string[]) => void;
}

/**
 * Miniatures des pages (#2) : aller à une page, insérer après, dupliquer (entière ou vierge,
 * #666), monter, descendre, supprimer
 * (menu au clic droit ou touche Menu / Maj+F10), réordonner en glissant ou au clavier
 * (Alt+↑ / Alt+↓). Les tracés d'une miniature ne sont lus que lorsqu'elle s'affiche. Toutes les
 * miniatures ont la même largeur, et chacune la hauteur de sa page (`pageSize`, ADR 0022 §5) ;
 * la bande les monte encore toutes : sa virtualisation relève de #564.
 */
export function PageStrip({
  notebook,
  current,
  onGo,
  onInsert,
  onDuplicate,
  onMove,
  onRemove,
  onNeed,
}: StripProps) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = notebook.pages.map((p) => p.id);
  const idsKey = ids.join('|');

  // Miniatures à l'écran : leurs tracés sont demandés au carnet.
  const need = useRef(onNeed);
  useEffect(() => {
    need.current = onNeed;
  });
  useEffect(() => {
    const root = list.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const wanted = entries
          .filter((e) => e.isIntersecting)
          .map((e) => (e.target as HTMLElement).dataset.thumb!)
          .filter(Boolean);
        if (wanted.length) need.current(wanted);
      },
      { root, rootMargin: '200px 0px' },
    );
    root.querySelectorAll('[data-thumb]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [idsKey]);

  const items = (page: NotebookPage, index: number): MenuItem[] => [
    {
      label: t('ink.pages.insertAfter'),
      icon: <Plus size={14} />,
      onClick: () => onInsert(page.id),
    },
    {
      label: t('ink.pages.duplicate'),
      icon: <CopyPlus size={14} />,
      onClick: () => onDuplicate(page.id, 'full'),
    },
    {
      label: t('ink.pages.duplicateBlank'),
      icon: <LayoutTemplate size={14} />,
      onClick: () => onDuplicate(page.id, 'blank'),
    },
    '-',
    {
      label: t('ink.pages.moveUp'),
      icon: <ArrowUp size={14} />,
      disabled: index === 0,
      onClick: () => onMove(page.id, index - 1),
    },
    {
      label: t('ink.pages.moveDown'),
      icon: <ArrowDown size={14} />,
      disabled: index === notebook.pages.length - 1,
      onClick: () => onMove(page.id, index + 1),
    },
    '-',
    {
      label: t('ink.pages.remove'),
      icon: <Trash2 size={14} />,
      danger: true,
      disabled: notebook.pages.length <= 1,
      onClick: () => onRemove(page.id),
    },
  ];

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onMove(String(active.id), ids.indexOf(String(over.id)));
  };

  return (
    <nav className="page-strip" aria-label={t('ink.pages.title')}>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol ref={list}>
            {notebook.pages.map((page, index) => (
              <Thumb
                key={page.id}
                notebook={notebook}
                page={page}
                index={index}
                active={page.id === current}
                onGo={onGo}
                onMenu={(event, keyboard) =>
                  keyboard
                    ? openMenuFrom(event.currentTarget as HTMLElement, items(page, index))
                    : openMenu(event as React.MouseEvent, items(page, index))
                }
                onMove={onMove}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <button
        type="button"
        className="btn small page-strip-add"
        onClick={() => onInsert(notebook.pages[notebook.pages.length - 1].id)}
      >
        <Plus size={14} aria-hidden /> {t('ink.pages.add')}
      </button>
    </nav>
  );
}

const Thumb = memo(function Thumb({
  notebook,
  page,
  index,
  active,
  onGo,
  onMenu,
  onMove,
}: {
  notebook: NotebookContent;
  page: NotebookPage;
  index: number;
  active: boolean;
  onGo: (id: string) => void;
  onMenu: (event: React.MouseEvent | React.KeyboardEvent, keyboard: boolean) => void;
  onMove: (id: string, to: number) => void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page.id,
  });
  const { paper, paperColor } = pagePaper(notebook, page);
  const pdf = useMemo(() => readPdfBackground(page.pdf), [page.pdf]);
  // Le même objet tant que la page garde son `size` : il sert de dépendance sans `useMemo`.
  const size = pageSize(page);
  const paperUri = useMemo(() => paperDataUri(paper, paperColor, size), [paper, paperColor, size]);
  const label = t('ink.pages.label', { index: index + 1, total: notebook.pages.length });
  return (
    <li
      ref={setNodeRef}
      className={`page-thumb${active ? ' active' : ''}${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-thumb={page.id}
    >
      <button
        type="button"
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        title={t('ink.pages.strokes', { count: strokeCount(page) })}
        {...attributes}
        {...listeners}
        onClick={() => onGo(page.id)}
        onContextMenu={(e) => onMenu(e, false)}
        onKeyDown={(e) => {
          if (isMenuKey(e)) {
            e.preventDefault();
            onMenu(e, true);
          } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            onMove(page.id, index + (e.key === 'ArrowUp' ? -1 : 1));
          } else if (e.key === 'Enter') {
            onGo(page.id);
          } else listeners?.onKeyDown?.(e);
        }}
      >
        <span
          className="page-thumb-paper"
          // Proportions de la page : la largeur est celle de la bande, la hauteur en découle.
          style={{ aspectRatio: `${size.width} / ${size.height}` }}
        >
          <img src={paperUri} alt="" draggable={false} />
          {pdf && <PdfLayer bg={pdf} page={size} />}
          {page.strokes && <ThumbInk strokes={page.strokes} size={size} />}
        </span>
        <span className="page-thumb-number" aria-hidden>
          {index + 1}
        </span>
      </button>
    </li>
  );
});

/**
 * Encre d'une miniature : les 600 premiers tracés de la page, en SVG. À part et mémoïsée : une
 * page insérée, dupliquée ou supprimée change le rang ou le total de chaque miniature, qui sont
 * donc toutes rendues de nouveau, mais leur encre n'est recalculée que si leurs tracés ont changé
 * (la liste et la taille sont les mêmes objets d'un rendu à l'autre). Sans cela, dupliquer une
 * page d'un carnet de 200 pages retraçait le contour des tracés de toutes les miniatures déjà
 * lues (#666, docs/PERFORMANCE.md).
 *
 * Astuce React : `memo` compare les props par identité. Un état immuable s'y prête : tant que la
 * page n'est pas modifiée, `page.strokes` reste le même tableau. C'est l'équivalent d'un
 * composant Angular en `ChangeDetectionStrategy.OnPush`.
 */
const ThumbInk = memo(function ThumbInk({
  strokes,
  size,
}: {
  strokes: InkStroke[];
  size: PageSize;
}) {
  return (
    <svg viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden>
      {paintOrder(strokes.slice(0, 600)).map((stroke) => (
        <path
          key={stroke.id}
          d={outlineToSvgPath(strokeOutline(stroke))}
          fill={stroke.color}
          opacity={stroke.tool === 'highlighter' ? 0.35 : 1}
        />
      ))}
    </svg>
  );
});
