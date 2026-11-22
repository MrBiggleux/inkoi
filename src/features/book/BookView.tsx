import { BookOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { BookContent, BookOutline, Page } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import './book.css';

/**
 * Page Livre (L1.2, ADR 0016) : le plan du livre, lu par le cœur (parties dans l'ordre de l'arbre,
 * rôle, mots). L'arborescence du livre, le panneau de mise en page et la couverture viendront
 * avec L1.3 ; ici, la page montre ce que le cœur sait du livre.
 */
export function BookView({ page }: { page: Page }) {
  const t = useT();
  const locale = useLocale();
  const content = (page.content ?? {}) as BookContent;
  // Relu quand une page ou un rôle change (création, déplacement, renommage, apparence).
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const [outline, setOutline] = useState<BookOutline | null>(null);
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

  const number = (n: number) => n.toLocaleString(locale);
  return (
    <div className="book-view">
      <p className="book-meta">
        <BookOpen size={15} aria-hidden />
        {[content.author, content.subtitle].filter(Boolean).join(' · ') || t('pages.book.noAuthor')}
      </p>
      {outline && (
        <>
          <p className="book-total">
            {t('pages.book.words', { count: outline.words, n: number(outline.words) })}
          </p>
          {outline.parts.length ? (
            <ol className="book-outline" aria-label={t('pages.book.outline')}>
              {outline.parts.map((part) => (
                <li key={part.id} style={{ paddingLeft: part.depth * 18 }}>
                  <button
                    type="button"
                    className="book-part"
                    onClick={() => useWorkspace.getState().open(part.id)}
                  >
                    <PageIcon kind={part.kind} size={15} />
                    <span className="book-part-title">{part.title || t('common.untitled')}</span>
                    <span className="book-role">{t(`pages.book.roles.${part.role}`)}</span>
                    <span className="book-words">{number(part.words)}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="book-empty">{t('pages.book.empty')}</p>
          )}
        </>
      )}
    </div>
  );
}
