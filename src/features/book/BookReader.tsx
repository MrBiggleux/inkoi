import { useVirtualizer } from '@tanstack/react-virtual';
import { BookOpen, ChevronLeft, ChevronRight, Minus, PenLine, Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { blocksToHtml, footnotesToHtml } from '@/features/export/html';
import { withAttachmentImages } from '@/features/export/images';
import { docBlocks } from '@/features/export/prosemirror';
import { useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { openExternal } from '@/lib/links';
import { scrollBehavior } from '@/lib/motion';
import type { BookPart } from '@/lib/types';
import { useBookReader } from '@/store/bookReader';
import { useWorkspace } from '@/store/workspace';
import {
  estimateHeight,
  loadPosition,
  loadSize,
  prefixAnchors,
  readableParts,
  READER_SIZES,
  savePosition,
  saveSize,
} from './reader';
import { useBookOutline } from './useBookOutline';
import './reader.css';

/** Hauteur d'une entrée de la table des matières (zone de toucher de 44 px). */
const TOC_ROW = 44;

/**
 * Mode lecture d'un livre (demande de l'auteur) : tout le texte à la suite, partie après partie,
 * en lecture seule, avec la table des matières à côté. Les parties sont lues à leur approche
 * (liste virtualisée : un manuscrit de 400 articles ne charge que ce qui s'affiche) et rendues
 * par l'export HTML (texte échappé, sans script). La dernière partie lue et la taille du texte
 * sont gardées sur l'appareil.
 */
export function BookReader() {
  const bookId = useBookReader((s) => s.bookId);
  if (!bookId) return null;
  // Astuce React : la clé repart de zéro (position, cache des parties) pour un autre livre.
  return <Reader key={bookId} bookId={bookId} />;
}

function Reader({ bookId }: { bookId: string }) {
  const t = useT();
  const locale = useLocale();
  const close = useBookReader((s) => s.close);
  const startId = useBookReader((s) => s.startId);
  const book = useWorkspace((s) => s.pages.find((p) => p.id === bookId));
  const outline = useBookOutline(bookId);
  const parts = useMemo(() => (outline ? readableParts(outline.parts) : []), [outline]);
  const [size, setSize] = useState(loadSize);
  // HTML des parties déjà lues (la clé du composant le vide pour un autre livre).
  const [html, setHtml] = useState<ReadonlyMap<string, string>>(new Map());
  const loading = useRef(new Set<string>());

  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: parts.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => estimateHeight(parts[i]),
    overscan: 2,
    getItemKey: (i) => parts[i].id,
    // Marge en bas : la dernière partie peut aussi venir en haut du lecteur.
    paddingEnd: window.innerHeight,
  });
  const items = virtualizer.getVirtualItems();

  // Lecture des parties affichées (et de leurs voisines, par `overscan`).
  useEffect(() => {
    for (const item of items) {
      const part = parts[item.index];
      if (!part || html.has(part.id) || loading.current.has(part.id)) continue;
      loading.current.add(part.id);
      backend
        .getPage(part.id)
        // Images en pièces jointes (ADR 0020) : lues comme pour un export.
        .then((page) => withAttachmentImages(page.content))
        .then((content) => {
          const blocks = docBlocks(content);
          const body = blocksToHtml(blocks) + footnotesToHtml(blocks);
          setHtml((map) => new Map(map).set(part.id, prefixAnchors(body, `p${item.index}`)));
        })
        // Partie illisible ou fermée (journal verrouillé) : son titre seul, jamais de contenu.
        .catch(() => setHtml((map) => new Map(map).set(part.id, '')))
        .finally(() => loading.current.delete(part.id));
    }
  }, [items, parts, html]);

  // Partie de départ : celle demandée, sinon la dernière lue ; une seule fois, quand le plan arrive.
  // Les hauteurs sont estimées avant la lecture des parties : tant que l'on n'a pas fait défiler
  // soi-même, la partie de départ est remise en haut à chaque partie mesurée.
  const started = useRef(false);
  const pinned = useRef<number | null>(null);
  useEffect(() => {
    if (started.current || !parts.length) return;
    started.current = true;
    const wanted = startId ?? loadPosition(bookId);
    pinned.current = Math.max(
      0,
      parts.findIndex((p) => p.id === wanted),
    );
    virtualizer.scrollToIndex(pinned.current, { align: 'start' });
  }, [parts, startId, bookId, virtualizer]);
  useEffect(() => {
    if (pinned.current !== null) virtualizer.scrollToIndex(pinned.current, { align: 'start' });
  }, [html, virtualizer]);
  const unpin = () => {
    pinned.current = null;
  };

  // Partie en cours : la dernière dont le haut est passé sous le bord du lecteur.
  const offset = virtualizer.scrollOffset ?? 0;
  const currentIndex = useMemo(() => {
    let found = items[0]?.index ?? 0;
    for (const item of items) if (item.start <= offset + 80) found = item.index;
    return found;
  }, [items, offset]);
  const currentPart = parts[currentIndex] ?? null;
  const currentId = currentPart?.id;
  useEffect(() => {
    if (currentId && started.current) savePosition(bookId, currentId);
  }, [currentId, bookId]);

  const goTo = useCallback(
    (index: number) => {
      if (index < 0 || index >= parts.length) return;
      pinned.current = null;
      virtualizer.scrollToIndex(index, {
        align: 'start',
        behavior: scrollBehavior(),
      });
    },
    [parts.length, virtualizer],
  );

  const changeSize = (step: 1 | -1) => {
    const at = READER_SIZES.indexOf(size as (typeof READER_SIZES)[number]);
    const next = READER_SIZES[Math.min(READER_SIZES.length - 1, Math.max(0, at + step))];
    setSize(next);
    saveSize(next);
  };

  // Liens du texte : une note mène à son appel dans le lecteur, un lien web s'ouvre au navigateur.
  const onLink = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as HTMLElement).closest('a');
    if (!link) return;
    const href = link.getAttribute('href') ?? '';
    event.preventDefault();
    if (href.startsWith('#')) {
      scroller.current
        ?.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)
        ?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    } else if (/^(https?:|mailto:)/i.test(href)) void openExternal(href);
  };

  const edit = () => {
    if (!currentPart) return;
    close();
    useWorkspace.getState().open(currentPart.id);
  };

  const number = (n: number) => n.toLocaleString(locale);
  const title = book?.title || t('common.untitled');

  return (
    <Modal
      open
      onClose={close}
      title={t('pages.book.reader.title', { title })}
      className="book-reader-dialog"
    >
      <div
        className="book-reader"
        onKeyDown={(e) => {
          // Alt + ↑ / ↓ : partie précédente ou suivante (PageUp / PageDown défilent le texte).
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          goTo(currentIndex + (e.key === 'ArrowUp' ? -1 : 1));
        }}
      >
        <ReaderToc parts={parts} current={currentIndex} onGo={goTo} />
        <div className="book-reader-main">
          <div className="book-reader-bar" role="toolbar" aria-label={t('pages.book.reader.tools')}>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('pages.book.reader.previous')}
              aria-keyshortcuts="Alt+ArrowUp"
              disabled={currentIndex <= 0}
              onClick={() => goTo(currentIndex - 1)}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <span className="book-reader-where" aria-live="polite">
              {parts.length
                ? t('pages.book.reader.position', {
                    n: number(currentIndex + 1),
                    total: number(parts.length),
                    title: currentPart?.title || t('common.untitled'),
                  })
                : t('pages.book.reader.loading')}
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('pages.book.reader.next')}
              aria-keyshortcuts="Alt+ArrowDown"
              disabled={currentIndex >= parts.length - 1}
              onClick={() => goTo(currentIndex + 1)}
            >
              <ChevronRight size={16} aria-hidden />
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="icon-btn"
              aria-label={t('pages.book.reader.smaller')}
              disabled={size === READER_SIZES[0]}
              onClick={() => changeSize(-1)}
            >
              <Minus size={15} aria-hidden />
            </button>
            <span className="book-reader-size">{size} %</span>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('pages.book.reader.larger')}
              disabled={size === READER_SIZES[READER_SIZES.length - 1]}
              onClick={() => changeSize(1)}
            >
              <Plus size={15} aria-hidden />
            </button>
            <button type="button" className="btn small" disabled={!currentPart} onClick={edit}>
              <PenLine size={14} aria-hidden /> {t('pages.book.reader.edit')}
            </button>
          </div>
          {outline && !parts.length ? (
            <p className="book-empty">{t('pages.book.reader.empty')}</p>
          ) : (
            <div
              className="book-reader-scroll"
              ref={scroller}
              tabIndex={0}
              aria-label={t('pages.book.reader.text')}
              onClick={onLink}
              onWheel={unpin}
              onTouchStart={unpin}
              onPointerDown={unpin}
              onKeyDown={unpin}
            >
              <div
                className="book-reader-text"
                style={{
                  height: virtualizer.getTotalSize(),
                  fontSize: `${(1.15 * size) / 100}rem`,
                }}
              >
                {items.map((item) => {
                  const part = parts[item.index];
                  return (
                    <ReaderPart
                      key={part.id}
                      part={part}
                      html={html.get(part.id)}
                      index={item.index}
                      top={item.start}
                      measure={virtualizer.measureElement}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Une partie du livre : son titre selon son rôle, puis son texte (ou sa place, avant lecture). */
const ReaderPart = memo(function ReaderPart({
  part,
  html,
  index,
  top,
  measure,
}: {
  part: BookPart;
  html: string | undefined;
  index: number;
  top: number;
  measure: (node: Element | null) => void;
}) {
  const t = useT();
  const Heading = part.role === 'part' || part.depth === 0 ? 'h2' : 'h3';
  return (
    <section
      ref={measure}
      data-index={index}
      className={`book-reader-part role-${part.role}`}
      style={{ transform: `translateY(${top}px)` }}
      aria-busy={html === undefined}
    >
      <Heading className="book-reader-heading">{part.title || t('common.untitled')}</Heading>
      {html === undefined ? (
        <div
          className="book-reader-placeholder"
          style={{ height: Math.max(40, part.words * 2.4) }}
        />
      ) : (
        // Rendu de l'export HTML : texte échappé, liens filtrés, aucun script (`features/export/html.ts`).
        <div className="book-reader-body" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </section>
  );
});

/** Table des matières du lecteur (virtualisée), la partie en cours en évidence et à l'écran. */
function ReaderToc({
  parts,
  current,
  onGo,
}: {
  parts: BookPart[];
  current: number;
  onGo: (index: number) => void;
}) {
  const t = useT();
  const box = useRef<HTMLElement>(null);
  const virtualizer = useVirtualizer({
    count: parts.length,
    getScrollElement: () => box.current,
    estimateSize: () => TOC_ROW,
    overscan: 8,
  });
  useEffect(() => {
    if (parts.length) virtualizer.scrollToIndex(current, { align: 'auto' });
  }, [current, parts.length, virtualizer]);
  return (
    <nav className="book-reader-toc" ref={box} aria-label={t('pages.book.reader.contents')}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((item) => {
          const part = parts[item.index];
          return (
            <button
              key={part.id}
              type="button"
              className={`book-reader-toc-entry${item.index === current ? ' is-current' : ''}`}
              aria-current={item.index === current ? 'true' : undefined}
              style={{
                transform: `translateY(${item.start}px)`,
                height: TOC_ROW,
                paddingLeft: 10 + part.depth * 14,
              }}
              onClick={() => onGo(item.index)}
            >
              {part.role === 'part' && <BookOpen size={13} aria-hidden />}
              <span>{part.title || t('common.untitled')}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
