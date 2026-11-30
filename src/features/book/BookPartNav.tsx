import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect } from 'react';
import { useLocale, useT } from '@/i18n';
import { bookOf } from '@/lib/book';
import { matchesShortcut, shortcutText } from '@/lib/shortcuts';
import type { BookPart } from '@/lib/types';
import { useBookReader } from '@/store/bookReader';
import { useWorkspace } from '@/store/workspace';
import { neighbours } from './reader';
import { useBookOutline } from './useBookOutline';
import './reader.css';
import { pageOpener } from '@/app/pageOpener';

/**
 * Navigateur d'une partie du livre (demande de l'auteur) : en haut de la page, le livre, la
 * position dans le plan, la partie précédente et la suivante (Alt + Page↑ / Page↓) et « Lire » ;
 * en bas, les titres de la précédente et de la suivante, pour enchaîner la relecture. Rien pour
 * une page hors d'un livre.
 */
export function BookPartNav({ pageId, place }: { pageId: string; place: 'top' | 'bottom' }) {
  const book = useWorkspace((s) => bookOf(s.pages, pageId));
  const outline = useBookOutline(book?.id);
  const position = outline ? neighbours(outline.parts, pageId) : null;
  const ready = !!book && !!position && position.index >= 0;
  if (!ready) return null;
  return place === 'top' ? (
    <TopNav
      bookId={book.id}
      bookTitle={book.title}
      pageId={pageId}
      index={position.index}
      total={outline?.parts.length ?? 0}
      previous={position.previous}
      next={position.next}
    />
  ) : (
    <BottomNav previous={position.previous} next={position.next} />
  );
}

const open = (part: BookPart | null) => {
  if (part) useWorkspace.getState().open(part.id);
};

function TopNav({
  bookId,
  bookTitle,
  pageId,
  index,
  total,
  previous,
  next,
}: {
  bookId: string;
  bookTitle: string;
  pageId: string;
  index: number;
  total: number;
  previous: BookPart | null;
  next: BookPart | null;
}) {
  const t = useT();
  const locale = useLocale();
  const untitled = t('common.untitled');
  // Raccourcis de la page ouverte : partie précédente ou suivante du livre.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = matchesShortcut(event, 'bookPrevPart')
        ? previous
        : matchesShortcut(event, 'bookNextPart')
          ? next
          : undefined;
      if (target === undefined) return;
      event.preventDefault();
      open(target);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next]);

  return (
    <nav className="book-nav" aria-label={t('pages.book.nav.label')}>
      <button type="button" className="book-nav-book" {...pageOpener(bookId)}>
        <span aria-hidden>📕</span>
        <span className="book-nav-title">{bookTitle || untitled}</span>
      </button>
      <span className="book-nav-position">
        {t('pages.book.nav.position', {
          n: (index + 1).toLocaleString(locale),
          total: total.toLocaleString(locale),
        })}
      </span>
      <span className="spacer" />
      <button
        type="button"
        className="icon-btn small"
        disabled={!previous}
        aria-label={t('pages.book.nav.previous', { title: previous?.title || untitled })}
        data-tip={`${t('pages.book.nav.previous', { title: previous?.title || untitled })} (${shortcutText('bookPrevPart', t)})`}
        {...(previous ? pageOpener(previous.id) : {})}
      >
        <ChevronLeft size={15} aria-hidden />
      </button>
      <button
        type="button"
        className="icon-btn small"
        disabled={!next}
        aria-label={t('pages.book.nav.next', { title: next?.title || untitled })}
        data-tip={`${t('pages.book.nav.next', { title: next?.title || untitled })} (${shortcutText('bookNextPart', t)})`}
        {...(next ? pageOpener(next.id) : {})}
      >
        <ChevronRight size={15} aria-hidden />
      </button>
      <button
        type="button"
        className="btn small ghost"
        onClick={() => useBookReader.getState().open(bookId, pageId)}
      >
        <BookOpen size={14} aria-hidden /> {t('pages.book.nav.read')}
      </button>
    </nav>
  );
}

function BottomNav({ previous, next }: { previous: BookPart | null; next: BookPart | null }) {
  const t = useT();
  if (!previous && !next) return null;
  const untitled = t('common.untitled');
  return (
    <nav className="book-nav-bottom" aria-label={t('pages.book.nav.label')}>
      {previous ? (
        <button type="button" className="book-nav-card" {...pageOpener(previous.id)}>
          <span className="book-nav-card-label">
            <ChevronLeft size={14} aria-hidden /> {t('pages.book.nav.previousLabel')}
          </span>
          <span className="book-nav-card-title">{previous.title || untitled}</span>
        </button>
      ) : (
        <span />
      )}
      {next && (
        <button type="button" className="book-nav-card next" {...pageOpener(next.id)}>
          <span className="book-nav-card-label">
            {t('pages.book.nav.nextLabel')} <ChevronRight size={14} aria-hidden />
          </span>
          <span className="book-nav-card-title">{next.title || untitled}</span>
        </button>
      )}
    </nav>
  );
}
