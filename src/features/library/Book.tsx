import { Palette, Pin } from 'lucide-react';
import { memo } from 'react';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { PageIcon } from '@/components/PageIcon';
import { KIND_INFO } from '@/components/kinds';
import { t } from '@/i18n';
import { relativeTime } from '@/lib/time';
import type { PageSummary } from '@/lib/types';
import { useFlight } from '@/store/flight';
import { useLibrary } from '@/store/library';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CoverFace } from './CoverFace';
import type { BookCover } from './model';

/**
 * Menu d'un livre (clic droit, Maj+F10) : l'ouvrir, changer sa couverture, l'épingler ou le
 * désépingler. Un dossier (#86) n'a pas de couverture : sa couleur se choisit dans sa vue.
 */
function bookMenu(page: PageSummary, pinned: boolean): MenuItem[] {
  return [
    { label: t('library.open'), onClick: () => useWorkspace.getState().open(page.id) },
    ...(page.kind === 'folder'
      ? []
      : [
          {
            label: t('library.cover.edit'),
            icon: <Palette size={14} />,
            onClick: () => useUiStore.getState().setDialog({ type: 'cover', pageId: page.id }),
          },
        ]),
    {
      label: pinned ? t('library.unpin') : t('library.pin'),
      icon: <Pin size={14} />,
      onClick: () => void useLibrary.getState().togglePin(page.id),
    },
  ];
}

interface BookProps {
  page: PageSummary;
  cover: BookCover;
  pinned: boolean;
  /** Seul livre atteint par Tab dans sa grille (« roving tabindex »). */
  tabbable: boolean;
  index: number;
  now: number;
}

/**
 * Un livre de l'étagère (#84) : couverture (teinte, motif, tranche), étiquette au titre,
 * élastique pour un carnet, marque-page pour un document ; titre, type et date dessous.
 * Astuce React : `memo` ne le redessine que si ses props changent (une grille de 500 livres).
 */
export const Book = memo(function Book({ page, cover, pinned, tabbable, index, now }: BookProps) {
  const title = page.title || t('common.untitled');
  // Retour à la bibliothèque (#87) : caché le temps que sa copie en vol le rejoigne.
  const landing = useFlight((s) => s.flight?.dir === 'close' && s.flight.id === page.id);
  return (
    <button
      type="button"
      className={`book kind-${page.kind}${landing ? ' in-flight' : ''}`}
      data-book-id={page.id}
      data-index={index}
      tabIndex={tabbable ? 0 : -1}
      aria-label={`${title}, ${KIND_INFO[page.kind].label}${pinned ? `, ${t('library.pinned')}` : ''}`}
      onClick={() => useWorkspace.getState().open(page.id)}
      onContextMenu={(e) => openMenu(e, bookMenu(page, pinned))}
      onKeyDown={(e) => {
        if (!isMenuKey(e)) return;
        e.preventDefault();
        openMenuFrom(e.currentTarget, bookMenu(page, pinned));
      }}
    >
      <CoverFace
        cover={cover}
        title={title}
        kind={page.kind}
        icon={page.icon}
        pageId={page.id}
        updatedAt={page.updatedAt}
        pin={
          pinned && (
            <span className="book-pin">
              <Pin size={12} />
            </span>
          )
        }
      />
      <span className="book-title">{title}</span>
      <span className="book-meta">
        {KIND_INFO[page.kind].label} · {relativeTime(page.updatedAt, now)}
      </span>
    </button>
  );
});

/** Ligne de la vue en liste : icône, titre, type et date. */
export const BookRow = memo(function BookRow({
  page,
  pinned,
  tabbable,
  index,
  now,
}: Omit<BookProps, 'cover'>) {
  const title = page.title || t('common.untitled');
  return (
    <button
      type="button"
      className="book-row"
      data-index={index}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => useWorkspace.getState().open(page.id)}
      onContextMenu={(e) => openMenu(e, bookMenu(page, pinned))}
      onKeyDown={(e) => {
        if (!isMenuKey(e)) return;
        e.preventDefault();
        openMenuFrom(e.currentTarget, bookMenu(page, pinned));
      }}
    >
      <PageIcon kind={page.kind} icon={page.icon} size={16} />
      <span className="book-row-title">{title}</span>
      {pinned && <Pin size={12} className="faint" aria-label={t('library.pinned')} />}
      <span className="book-row-kind">{KIND_INFO[page.kind].label}</span>
      <span className="book-row-date">{relativeTime(page.updatedAt, now)}</span>
    </button>
  );
});
