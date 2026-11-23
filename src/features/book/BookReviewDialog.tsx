import { Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useLocale, useT } from '@/i18n';
import type { BookOutline } from '@/lib/types';
import { useBookReview } from '@/store/bookReview';
import { defaultSelection, estimate, newSession, reviewable } from './review';

/**
 * « Relire le livre avec l'IA » (L1.12) : choix des parties (un seul article, ou tout le texte du
 * livre), estimation du volume envoyé, puis une séance partie par partie. Seul le texte des
 * parties choisies est envoyé, au fil de la séance.
 */
export function BookReviewDialog({
  outline,
  bookTitle,
  onClose,
}: {
  outline: BookOutline;
  bookTitle: string;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [selected, setSelected] = useState(() => defaultSelection(outline));
  const parts = outline.parts.filter(reviewable);
  const total = useMemo(() => estimate(outline, selected), [outline, selected]);
  const number = (n: number) => n.toLocaleString(locale);
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal
      open
      onClose={onClose}
      title={t('pages.book.review.title')}
      className="book-review-dialog"
    >
      <div className="modal-body book-review">
        <p className="hint">{t('pages.book.review.hint')}</p>
        <div className="book-review-bulk">
          <button
            type="button"
            className="btn small"
            onClick={() => setSelected(defaultSelection(outline))}
          >
            {t('pages.book.review.all')}
          </button>
          <button type="button" className="btn small ghost" onClick={() => setSelected(new Set())}>
            {t('pages.book.review.none')}
          </button>
        </div>
        {parts.length ? (
          <ul className="book-review-parts" aria-label={t('pages.book.review.parts')}>
            {parts.map((part) => (
              <li key={part.id} style={{ paddingLeft: part.depth * 18 }}>
                <label className="book-check">
                  <input
                    type="checkbox"
                    checked={selected.has(part.id)}
                    onChange={() => toggle(part.id)}
                  />
                  <span className="book-review-title">{part.title || t('common.untitled')}</span>
                  <span className="book-words">{number(part.words)}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="book-empty">{t('pages.book.review.nothing')}</p>
        )}
        <p className="book-review-estimate" aria-live="polite">
          {t('pages.book.review.estimate', {
            parts: number(selected.size),
            words: number(total.words),
            requests: number(total.requests),
          })}
        </p>
        <p className="hint">{t('pages.book.review.privacy')}</p>
      </div>
      <footer className="modal-footer">
        <button type="button" className="btn" onClick={onClose}>
          {t('pages.book.review.cancel')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!selected.size}
          onClick={() => {
            onClose();
            useBookReview.getState().begin(newSession(outline, bookTitle, selected));
          }}
        >
          <Sparkles size={15} aria-hidden /> {t('pages.book.review.start')}
        </button>
      </footer>
    </Modal>
  );
}
