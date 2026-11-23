import { Pause, SkipForward, Sparkles } from 'lucide-react';
import { useT } from '@/i18n';
import { useBookReview } from '@/store/bookReview';
import { useReview } from '@/store/review';
import './book.css';

/**
 * Barre de la relecture d'un livre (L1.12) : partie en cours sur le total, état de sa relecture,
 * « Partie suivante » et « Interrompre » (la séance est gardée : « Reprendre » sur la page du
 * livre). Les propositions de chaque partie se traitent dans la page, comme pour une page seule.
 */
export function BookReviewBar() {
  const t = useT();
  const session = useBookReview((s) => s.session);
  const active = useBookReview((s) => s.active);
  const status = useReview((s) => s.status);
  const batch = useReview((s) => s.batch);
  const batches = useReview((s) => s.batches);
  if (!session || !active) return null;
  const part = session.parts[session.index];
  const last = session.index + 1 >= session.parts.length;
  return (
    <div className="book-review-bar" role="region" aria-label={t('pages.book.review.bar')}>
      <Sparkles size={15} aria-hidden />
      <span className="book-review-where" aria-live="polite">
        {t('pages.book.review.progress', {
          book: session.bookTitle,
          n: session.index + 1,
          total: session.parts.length,
          part: part.title || t('common.untitled'),
        })}
        <span className="faint">
          {' · '}
          {status === 'running'
            ? t('ai.review.running', { done: batch, total: batches })
            : t('pages.book.review.inPage')}
        </span>
      </span>
      <button
        type="button"
        className="btn small ghost"
        onClick={() => useBookReview.getState().pause()}
      >
        <Pause size={13} aria-hidden /> {t('pages.book.review.pause')}
      </button>
      <button
        type="button"
        className="btn small primary"
        onClick={() => useBookReview.getState().next()}
      >
        <SkipForward size={13} aria-hidden />{' '}
        {last ? t('pages.book.review.finish') : t('pages.book.review.next')}
      </button>
    </div>
  );
}
