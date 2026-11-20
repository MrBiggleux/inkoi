import { AlignLeft, ImagePlus, MoreHorizontal, SmilePlus } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { isImageIcon } from '@/lib/pageIcon';
import { kindInfo } from '@/components/kinds';
import { CoverPicker } from '@/features/cover/PageCover';
import { Popover, useAnchor } from '@/components/Popover';
import { folderPalette, folderSettings } from '@/features/folders/model';
import { useT } from '@/i18n';
import { useDebouncedCallback } from '@/lib/hooks';
import { relativeTime } from '@/lib/time';
import type { Page, PageCover } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { editDescription } from '@/store/descriptionEditor';
import { PageDescription } from './PageDescription';
import { PageMenu } from './PageMenu';

const ICONS = [
  '📄',
  '📝',
  '📓',
  '✏️',
  '💡',
  '📌',
  '✅',
  '📅',
  '🎯',
  '🚀',
  '📚',
  '🧠',
  '🎨',
  '🎵',
  '🌱',
  '🏠',
  '💼',
  '🔬',
  '🧪',
  '⭐',
  '❤️',
  '🔥',
  '🌍',
  '☕',
  '📊',
  '💰',
  '🗂️',
  '📁',
  '🧾',
  '🛒',
  '✈️',
  '🏋️',
  '🎓',
  '🧩',
  '🗓️',
  '📈',
];

export function PageHeader({
  page,
  onCoverChange,
  onCover = false,
}: {
  page: Page;
  onCoverChange: (cover: PageCover | null) => void;
  /** Posé sur la couverture (option « Titre sur la couverture ») : couleurs du voile. */
  onCover?: boolean;
}) {
  const t = useT();
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === page.id));
  const update = useWorkspace((s) => s.update);
  // Le titre à jour vient de l'arbre des pages : l'en-tête est recréé quand il passe sur la
  // couverture ou en sort, alors que `page` garde le titre du chargement.
  const [title, setTitle] = useState(summary?.title ?? page.title);
  const [icon, setIcon] = useState(page.icon);
  // Dossier (#86) : la tuile de l'icône prend la couleur du dossier.
  const folderAppearance = useLibrary((s) =>
    page.kind === 'folder' ? s.metas.get(page.id)?.appearance : undefined,
  );
  const tint =
    page.kind === 'folder' ? folderPalette(page.id, folderSettings(folderAppearance)) : undefined;
  const hasDescription = useLibrary((s) => !!s.metas.get(page.id)?.description);
  const picker = useAnchor();
  const menu = useAnchor();
  const coverPicker = useAnchor();
  const saveTitle = useDebouncedCallback(
    (value: string) => void update(page.id, { title: value }),
    400,
  );

  const chooseIcon = (value: string | null) => {
    setIcon(value);
    picker.close();
    void update(page.id, { icon: value });
  };

  return (
    <header className={`page-header${onCover ? ' on-cover' : ''}`}>
      <div className="page-header-top">
        <button
          className={`page-icon${tint ? ' folder-tile' : ''}`}
          style={
            tint &&
            ({
              '--book': tint.base,
              '--book-label': tint.label,
              '--book-ink': tint.ink,
            } as CSSProperties)
          }
          onClick={picker.toggle}
          aria-label={t('shell.pageHeader.changeIcon')}
        >
          {isImageIcon(icon) ? (
            <PageIcon kind={page.kind} icon={icon} size={40} />
          ) : icon ? (
            icon
          ) : (
            <PageIcon kind={page.kind} size={30} />
          )}
        </button>
        <div className="page-meta">
          <span className={`kind-pill kind-${page.kind}`}>
            <PageIcon kind={page.kind} size={12} />
            {kindInfo(page.kind).label}
          </span>
          {summary && (
            <span className="faint">
              {t('shell.pageHeader.modified', { time: relativeTime(summary.updatedAt) })}
            </span>
          )}
        </div>
        <div className="spacer" />
        {!hasDescription && (
          <button className="add-cover" onClick={() => editDescription(page.id)}>
            <AlignLeft size={14} /> {t('shell.description.add')}
          </button>
        )}
        {!page.cover && (
          <button className="add-cover" onClick={coverPicker.toggle}>
            <ImagePlus size={14} /> {t('cover.add')}
          </button>
        )}
        <CoverPicker
          anchor={coverPicker.anchor}
          onClose={coverPicker.close}
          onPick={onCoverChange}
          current={null}
        />
        <button className="icon-btn" title={t('shell.pageHeader.actions')} onClick={menu.toggle}>
          <MoreHorizontal size={17} />
        </button>
        {summary && <PageMenu page={summary} anchor={menu.anchor} onClose={menu.close} />}
      </div>
      <input
        className="page-title"
        value={title}
        placeholder={t('common.untitled')}
        onChange={(e) => {
          setTitle(e.target.value);
          saveTitle(e.target.value);
        }}
      />
      {/* Titre sur la couverture : la description passe sous la couverture (PageView). */}
      {!onCover && <PageDescription pageId={page.id} />}
      <Popover anchor={picker.anchor} onClose={picker.close} className="icon-grid">
        <div className="icon-grid-head">
          <SmilePlus size={14} /> {t('shell.pageHeader.iconTitle')}
        </div>
        <div className="icon-grid-items">
          {ICONS.map((i) => (
            <button key={i} onClick={() => chooseIcon(i)}>
              {i}
            </button>
          ))}
        </div>
        {icon && (
          <button className="btn small ghost icon-remove" onClick={() => chooseIcon(null)}>
            {t('shell.pageHeader.useKindIcon')}
          </button>
        )}
      </Popover>
    </header>
  );
}
