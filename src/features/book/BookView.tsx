import { BookOpen, BookOpenText, BookPlus, FileText, LibraryBig, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import type { BookContent, Page } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useUiStore } from '@/store/ui';
import { useAi } from '@/store/ai';
import { useBookReview } from '@/store/bookReview';
import { BookReviewDialog } from './BookReviewDialog';
import { addBookPart } from './actions';
import { BookAddMenu } from './BookMenus';
import { BookLayout } from './BookLayout';
import { BookPlan } from './BookPlan';
import { WritingPanel } from '@/features/writing/WritingPanel';
import { loadPosition } from './reader';
import { useBookOutline } from './useBookOutline';
import { useBookReader } from '@/store/bookReader';
import './book.css';

/**
 * Page Livre (L1.2, L1.3) : le plan du livre lu par le cœur (`BookPlan` : parties dans l'ordre
 * de l'arbre, rôle, mots, branches repliables, réorganisation en lot), l'ajout de parties et le
 * panneau de mise en page.
 */
export function BookView({ page }: { page: Page }) {
  const t = useT();
  const locale = useLocale();
  const content = (page.content ?? {}) as BookContent;
  // Relu quand une page ou un rôle change (création, déplacement, renommage, apparence).
  const outline = useBookOutline(page.id);
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // Relecture par l'IA (L1.12) : seulement si l'IA est configurée ; séance interrompue à reprendre.
  const aiReady = useAi((s) => !!s.config?.provider);
  const paused = useBookReview((s) =>
    s.session?.bookId === page.id && !s.active ? s.session : null,
  );
  useEffect(() => {
    if (!useLibrary.getState().loaded) void useLibrary.getState().load();
  }, []);

  const number = (n: number) => n.toLocaleString(locale);
  return (
    <div className="book-view">
      <p className="book-meta">
        <BookOpen size={15} aria-hidden />
        {[content.author, content.subtitle].filter(Boolean).join(' · ') || t('pages.book.noAuthor')}
      </p>
      <div className="book-actions">
        <button type="button" className="btn" onClick={() => void addBookPart(page.id, 'chapter')}>
          <BookPlus size={15} aria-hidden /> {t('pages.book.addChapter')}
        </button>
        <button
          type="button"
          className="btn ghost"
          aria-haspopup="menu"
          onClick={(e) => setAddAnchor(e.currentTarget)}
        >
          <LibraryBig size={15} aria-hidden /> {t('pages.book.addToBookMenu')}
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={() => useUiStore.getState().setDialog({ type: 'export', pageId: page.id })}
        >
          <FileText size={15} aria-hidden /> {t('pages.book.export.button')}
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={!outline?.parts.length}
          onClick={() => useBookReader.getState().open(page.id)}
        >
          <BookOpenText size={15} aria-hidden />{' '}
          {t(loadPosition(page.id) ? 'pages.book.reader.resume' : 'pages.book.reader.button')}
        </button>
        {aiReady &&
          (paused ? (
            <button
              type="button"
              className="btn ghost"
              onClick={() => useBookReview.getState().resume()}
            >
              <Sparkles size={15} aria-hidden />{' '}
              {t('pages.book.review.resume', {
                n: paused.index + 1,
                total: paused.parts.length,
              })}
            </button>
          ) : (
            <button
              type="button"
              className="btn ghost"
              disabled={!outline}
              onClick={() => setReviewing(true)}
            >
              <Sparkles size={15} aria-hidden /> {t('pages.book.review.button')}
            </button>
          ))}
        {outline && (
          <span className="book-total">
            {t('pages.book.words', { count: outline.words, n: number(outline.words) })}
          </span>
        )}
      </div>
      {reviewing && outline && (
        <BookReviewDialog
          outline={outline}
          bookTitle={page.title || t('common.untitled')}
          onClose={() => setReviewing(false)}
        />
      )}
      {addAnchor && (
        <BookAddMenu parentId={page.id} anchor={addAnchor} onClose={() => setAddAnchor(null)} />
      )}
      {outline &&
        (outline.parts.length ? (
          <BookPlan bookId={page.id} outline={outline} />
        ) : (
          <p className="book-empty">{t('pages.book.empty')}</p>
        ))}
      {/* Clé : le panneau repart du contenu enregistré quand on ouvre un autre livre. */}
      {/* Objectifs d'écriture et mots écrits par jour (L1.8). */}
      <WritingPanel
        key={`writing-${page.id}`}
        bookId={page.id}
        content={content}
        totalWords={outline?.words ?? 0}
      />
      <BookLayout key={page.id} pageId={page.id} content={content} />
    </div>
  );
}
