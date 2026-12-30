import { AlignLeft, ImagePlus, MoreHorizontal, Tag } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { IconTile, PageBreadcrumb, PageTitleField } from '@/components/PageHead';
import { PageIcon } from '@/components/PageIcon';
import { isImageIcon } from '@/lib/pageIcon';
import { kindInfo } from '@/components/kinds';
import { CoverPicker } from '@/features/cover/PageCover';
import { useAnchor } from '@/components/Popover';
import { folderPalette, folderSettings } from '@/features/folders/model';
import { useT } from '@/i18n';
import { useDebouncedCallback } from '@/lib/hooks';
import { relativeTime } from '@/lib/time';
import type { Page, PageCover } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { takeTitleFocus, useWorkspace } from '@/store/workspace';
import { editDescription } from '@/store/descriptionEditor';
import { PageTaskProgress } from '@/features/editor/TaskProgressBadge';
import { PageTags } from '@/features/tags/PageTags';
import { useTagUi } from '@/features/tags/store';
import { PageDescription } from './PageDescription';
import { PageMenu } from './PageMenu';

export function PageHeader({
  page,
  onCoverChange,
  onCover = false,
  onCanvas = false,
}: {
  page: Page;
  onCoverChange: (cover: PageCover | null) => void;
  /** Posé sur la couverture (option « Titre sur la couverture ») : couleurs du voile. */
  onCover?: boolean;
  /**
   * Posé sur le canevas d'un tableau blanc (ADR 0023 § 7, amendement du 29 décembre 2026) : une
   * ligne, sans fond. Il ne garde que le fil d'Ariane, l'icône, le titre et le menu ; le type, la
   * date, les étiquettes et la description sont dans l'onglet Infos, et il n'y a pas de
   * couverture.
   */
  onCanvas?: boolean;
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
  const hasTags = useLibrary((s) => !!s.metas.get(page.id)?.tags.length);
  const menu = useAnchor();
  const coverPicker = useAnchor();
  // En-tête étroit : « Ajouter une couverture » passe par le menu de la page ; le choix s'ouvre
  // alors sous le bouton du menu, seul repère resté à l'écran.
  const menuButton = useRef<HTMLButtonElement>(null);
  const saveTitle = useDebouncedCallback((value: string) => update(page.id, { title: value }), 400);
  // Page vierge tout juste créée : le curseur attend dans le titre, on la nomme sans clic.
  const titleInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (takeTitleFocus(page.id)) titleInput.current?.focus();
  }, [page.id]);

  const addCoverFromMenu = () => {
    const button = menuButton.current;
    if (!button) return;
    // Le menu vient de se fermer : le focus revient sur son bouton, pas sur `<body>`.
    button.focus();
    coverPicker.open({ currentTarget: button });
  };

  const chooseIcon = (value: string | null) => {
    setIcon(value);
    void update(page.id, { icon: value });
  };

  const actions = (
    <>
      <button
        ref={menuButton}
        className={`icon-btn${onCanvas ? ' head-menu' : ''}`}
        title={t('shell.pageHeader.actions')}
        aria-label={t('shell.pageHeader.actions')}
        onClick={menu.toggle}
      >
        <MoreHorizontal size={17} />
      </button>
      {summary && (
        <PageMenu
          page={summary}
          anchor={menu.anchor}
          onClose={menu.close}
          onAddCover={page.cover || onCanvas ? undefined : addCoverFromMenu}
        />
      )}
    </>
  );
  const titleField = (
    <PageTitleField
      inputRef={titleInput}
      value={title}
      placeholder={t('common.untitled')}
      onChange={(value) => {
        setTitle(value);
        saveTitle(value);
      }}
      // Entrée ou flèche bas : du titre au texte de la page (document), ou au canevas, désigné
      // par son rôle : la classe du canevas ne doit pas se lire dans le code chargé au démarrage
      // (`scripts/check-bundle.mjs` y reconnaît la vue du tableau, chargée à la demande).
      editorOf={(field) =>
        field
          .closest('.page-scroll')
          ?.querySelector<HTMLElement>(
            onCanvas ? '.page [role="application"]' : '.page .editor-shell .ProseMirror',
          )
      }
    />
  );
  const tile = (size: number) => (
    <IconTile
      current={icon}
      onPick={chooseIcon}
      label={t('shell.pageHeader.changeIcon')}
      className={tint ? 'folder-tile' : ''}
      style={
        tint &&
        ({
          '--book': tint.base,
          '--book-label': tint.label,
          '--book-ink': tint.ink,
        } as CSSProperties)
      }
    >
      {isImageIcon(icon) ? (
        <PageIcon kind={page.kind} icon={icon} size={Math.round(size * 1.33)} />
      ) : icon ? (
        icon
      ) : (
        <PageIcon kind={page.kind} size={size} />
      )}
    </IconTile>
  );

  // Sur le canevas : le fil d'Ariane, puis une ligne (icône et titre à gauche, menu à droite).
  // Le vide entre les deux laisse passer le pointeur vers le canevas (whiteboard.css).
  if (onCanvas)
    return (
      <header className="page-header on-canvas">
        <PageBreadcrumb pageId={page.id} />
        <div className="page-header-top">
          <div className="head-title">
            {tile(18)}
            {titleField}
          </div>
          <div className="spacer" />
          {actions}
        </div>
      </header>
    );

  return (
    <header className={`page-header${onCover ? ' on-cover' : ''}`}>
      {/* Fil d'Ariane (ADR 0019 §2) : les pages parentes ; une page à la racine n'en a pas. */}
      <PageBreadcrumb pageId={page.id} />
      <div className="page-header-top">
        {tile(30)}
        <div className="page-meta">
          <span className="page-meta-row">
            <span className={`kind-pill kind-${page.kind}`}>
              <PageIcon kind={page.kind} size={12} />
              <span className="kind-pill-label">{kindInfo(page.kind).label}</span>
            </span>
            {/* Avancement des cases de la page, publié par son éditeur ; rien sans case. */}
            <PageTaskProgress pageId={page.id} />
          </span>
          {summary && (
            <span className="faint">
              {t('shell.pageHeader.modified', { time: relativeTime(summary.updatedAt) })}
            </span>
          )}
        </div>
        <div className="spacer" />
        {!hasTags && (
          <button className="add-cover" onClick={() => useTagUi.getState().edit(page.id)}>
            <Tag size={14} /> {t('tags.addShort')}
          </button>
        )}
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
        {actions}
      </div>
      {/* Titre : champ partagé avec la fiche d'une ligne de base (`PageTitleField`). */}
      {titleField}
      {/* Titre sur la couverture : la description passe sous la couverture (PageView). */}
      {!onCover && <PageTags pageId={page.id} />}
      {!onCover && <PageDescription pageId={page.id} />}
    </header>
  );
}
