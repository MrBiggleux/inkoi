import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  BookPlus,
  FileText,
  LibraryBig,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { Select } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { BOOK_ROLES, ROLE_ICONS } from '@/lib/book';
import type { BookContent, BookOutline, BookPart, Page, PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useUiStore } from '@/store/ui';
import { useAi } from '@/store/ai';
import { useBookReview } from '@/store/bookReview';
import { BookReviewDialog } from './BookReviewDialog';
import { useWorkspace } from '@/store/workspace';
import { addBookPart } from './actions';
import { BookAddMenu } from './BookMenus';
import { BookLayout } from './BookLayout';
import './book.css';

/** Sœurs d'une page, dans l'ordre de l'arbre. */
function siblingsOf(pages: readonly PageSummary[], id: string): PageSummary[] {
  const page = pages.find((p) => p.id === id);
  if (!page) return [];
  return pages.filter((p) => p.parentId === page.parentId).sort((a, b) => a.position - b.position);
}

/**
 * Monte ou descend une partie parmi ses sœurs. Le cœur calcule la position (ADR 0006) : l'ordre
 * de l'arbre est l'ordre du livre.
 */
async function shift(id: string, step: -1 | 1) {
  const { pages, move } = useWorkspace.getState();
  const siblings = siblingsOf(pages, id);
  const index = siblings.findIndex((p) => p.id === id);
  const parentId = siblings[index]?.parentId ?? null;
  if (index < 0) return;
  if (step === -1 && index > 0) await move(id, parentId, siblings[index - 1].id);
  if (step === 1 && index < siblings.length - 1)
    await move(id, parentId, siblings[index + 2]?.id ?? null);
}

/**
 * Page Livre (L1.2, L1.3) : le plan du livre lu par le cœur (parties dans l'ordre de l'arbre,
 * rôle, mots), réordonnable (boutons ou Alt + flèches), avec le rôle de chaque partie, l'ajout
 * de parties et le panneau de mise en page.
 */
export function BookView({ page }: { page: Page }) {
  const t = useT();
  const locale = useLocale();
  const content = (page.content ?? {}) as BookContent;
  // Relu quand une page ou un rôle change (création, déplacement, renommage, apparence).
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const [outline, setOutline] = useState<BookOutline | null>(null);
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // Relecture par l'IA (L1.12) : seulement si l'IA est configurée ; séance interrompue à reprendre.
  const aiReady = useAi((s) => !!s.config?.provider);
  const paused = useBookReview((s) =>
    s.session?.bookId === page.id && !s.active ? s.session : null,
  );
  useEffect(() => {
    let live = true;
    backend
      .bookOutline(page.id)
      .then((o) => live && setOutline(o))
      .catch(() => live && setOutline(null));
    return () => {
      live = false;
    };
  }, [page.id, pages, metas]);
  useEffect(() => {
    if (!useLibrary.getState().loaded) void useLibrary.getState().load();
  }, []);

  const number = (n: number) => n.toLocaleString(locale);
  const roleOptions = BOOK_ROLES.map((role) => ({
    value: role,
    label: t(`pages.book.roles.${role}`),
    icon: <span aria-hidden>{ROLE_ICONS[role]}</span>,
  }));

  // Alt + flèches sur une ligne du plan : monter ou descendre la partie (comme dans l'arbre).
  const onKey = (event: KeyboardEvent<HTMLElement>, part: BookPart) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    void shift(part.id, event.key === 'ArrowUp' ? -1 : 1).then(() =>
      // Le focus suit la partie déplacée.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-book-part="${part.id}"]`)?.focus(),
      ),
    );
  };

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
          <ol className="book-outline" aria-label={t('pages.book.outline')}>
            {outline.parts.map((part, i) => (
              <li key={part.id} style={{ paddingLeft: part.depth * 18 }}>
                <div className="book-part">
                  <button
                    type="button"
                    className="book-part-open"
                    data-book-part={part.id}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    onKeyDown={(e) => onKey(e, part)}
                    onClick={() => useWorkspace.getState().open(part.id)}
                  >
                    <PageIcon
                      kind={part.kind}
                      icon={pages.find((p) => p.id === part.id)?.icon}
                      size={15}
                    />
                    <span className="book-part-title">{part.title || t('common.untitled')}</span>
                  </button>
                  <Select
                    value={part.role}
                    options={roleOptions}
                    onChange={(role) => void useLibrary.getState().setBookRole(part.id, role)}
                    aria-label={t('pages.book.roleOf', {
                      title: part.title || t('common.untitled'),
                    })}
                    className="small book-role"
                  />
                  <span className="book-words" title={t('pages.book.wordsTitle')}>
                    {number(part.words)}
                  </span>
                  <span className="book-move">
                    <button
                      type="button"
                      className="icon-btn small"
                      aria-label={t('pages.book.moveUp', {
                        title: part.title || t('common.untitled'),
                      })}
                      disabled={i === 0}
                      onClick={() => void shift(part.id, -1)}
                    >
                      <ArrowUp size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="icon-btn small"
                      aria-label={t('pages.book.moveDown', {
                        title: part.title || t('common.untitled'),
                      })}
                      disabled={i === outline.parts.length - 1}
                      onClick={() => void shift(part.id, 1)}
                    >
                      <ArrowDown size={14} aria-hidden />
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="book-empty">{t('pages.book.empty')}</p>
        ))}
      {/* Clé : le panneau repart du contenu enregistré quand on ouvre un autre livre. */}
      <BookLayout key={page.id} pageId={page.id} content={content} />
    </div>
  );
}
