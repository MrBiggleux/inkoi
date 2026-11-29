import { AlignLeft, ChevronRight, ImagePlus, MoreHorizontal, Tag } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { PageIcon } from '@/components/PageIcon';
import { isImageIcon } from '@/lib/pageIcon';
import { kindInfo } from '@/components/kinds';
import { CoverPicker } from '@/features/cover/PageCover';
import { Popover, useAnchor } from '@/components/Popover';
import { folderPalette, folderSettings } from '@/features/folders/model';
import { useT } from '@/i18n';
import { useDebouncedCallback } from '@/lib/hooks';
import { relativeTime } from '@/lib/time';
import type { Page, PageCover, PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { ancestorsOf, takeTitleFocus, useWorkspace } from '@/store/workspace';
import { IconPicker } from '@/features/icons/IconPicker';
import { editDescription } from '@/store/descriptionEditor';
import { PageTags } from '@/features/tags/PageTags';
import { useTagUi } from '@/features/tags/store';
import { PageDescription } from './PageDescription';
import { PageMenu } from './PageMenu';
import { oneLine } from './pageTitle';

const NO_PARENTS: PageSummary[] = [];

/**
 * Le curseur est-il sur la dernière ligne affichée du titre ? Lu dans la réplique du champ, qui
 * passe à la ligne aux mêmes endroits : une zone de texte ne dit pas où est son curseur à l'écran.
 */
function onLastLine(replica: HTMLElement | null, offset: number): boolean {
  const text = replica?.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE || !text.textContent) return true;
  const length = text.textContent.length;
  const lineTop = (at: number) => {
    const start = Math.max(0, Math.min(at, length - 1));
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    // Sans moteur de mise en page (tests), pas de rectangles : une seule ligne.
    const rects = range.getClientRects?.();
    return rects?.length ? rects[rects.length - 1].top : 0;
  };
  return lineTop(offset) >= lineTop(length - 1) - 1;
}

/**
 * Fil d'Ariane (ADR 0019 §2) : les pages parentes, au-dessus du titre. Il a quitté la barre de
 * titre, qui porte les onglets ; une page à la racine n'en a pas.
 *
 * Astuce React : `useShallow` compare le tableau élément par élément ; l'en-tête ne se redessine
 * que si le chemin change, pas à chaque enregistrement d'une autre page.
 */
function Breadcrumb({ pageId }: { pageId: string }) {
  const t = useT();
  const parents = useWorkspace(
    useShallow((s) => {
      const path = ancestorsOf(s.pages, pageId);
      return path.length > 1 ? path.slice(0, -1) : NO_PARENTS;
    }),
  );
  if (!parents.length) return null;
  return (
    <nav className="breadcrumb" aria-label={t('shell.pageHeader.breadcrumb')}>
      {parents.map((parent, index) => (
        <Fragment key={parent.id}>
          {index > 0 && <ChevronRight size={14} className="faint" aria-hidden />}
          <button
            type="button"
            className="crumb"
            onClick={() => useWorkspace.getState().open(parent.id)}
          >
            <PageIcon kind={parent.kind} icon={parent.icon} size={14} />
            <span>{parent.title || t('common.untitled')}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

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
  const hasTags = useLibrary((s) => !!s.metas.get(page.id)?.tags.length);
  const picker = useAnchor();
  const menu = useAnchor();
  const coverPicker = useAnchor();
  // En-tête étroit : « Ajouter une couverture » passe par le menu de la page ; le choix s'ouvre
  // alors sous le bouton du menu, seul repère resté à l'écran.
  const menuButton = useRef<HTMLButtonElement>(null);
  const saveTitle = useDebouncedCallback(
    (value: string) => void update(page.id, { title: value }),
    400,
  );
  // Page vierge tout juste créée : le curseur attend dans le titre, on la nomme sans clic.
  const titleInput = useRef<HTMLTextAreaElement>(null);
  const titleReplica = useRef<HTMLDivElement>(null);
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
    picker.close();
    void update(page.id, { icon: value });
  };

  return (
    <header className={`page-header${onCover ? ' on-cover' : ''}`}>
      <Breadcrumb pageId={page.id} />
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
            <span className="kind-pill-label">{kindInfo(page.kind).label}</span>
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
        <button
          ref={menuButton}
          className="icon-btn"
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
            onAddCover={page.cover ? undefined : addCoverFromMenu}
          />
        )}
      </div>
      {/*
        Titre : un champ d'une seule ligne de texte, mais qui passe à la ligne à l'écran et grandit
        avec son contenu, pour rester entier quand la page est étroite. La réplique invisible,
        superposée dans la même case de grille, lui donne sa hauteur (shell.css).
        Astuce React : c'est le pendant d'un `cdkTextareaAutosize` d'Angular, sans mesure en
        JavaScript : la grille CSS suit seule la largeur de la page.
      */}
      <div className="page-title-box">
        <div ref={titleReplica} className="page-title page-title-replica" aria-hidden>
          {title || t('common.untitled')}
        </div>
        <textarea
          ref={titleInput}
          className="page-title"
          rows={1}
          value={title}
          placeholder={t('common.untitled')}
          onChange={(e) => {
            const value = oneLine(e.target.value);
            setTitle(value);
            saveTitle(value);
          }}
          onKeyDown={(e) => {
            if ((e.key !== 'Enter' && e.key !== 'ArrowDown') || e.nativeEvent.isComposing) return;
            // Flèche bas dans un titre sur plusieurs lignes : d'abord la ligne suivante du titre.
            if (
              e.key === 'ArrowDown' &&
              title &&
              !onLastLine(titleReplica.current, e.currentTarget.selectionStart)
            )
              return;
            // Entrée ou flèche bas : du titre au texte de la page (document), comme sur une
            // feuille. Entrée n'insère jamais de saut de ligne, quel que soit le type de page.
            const editor = e.currentTarget
              .closest('.page-scroll')
              ?.querySelector<HTMLElement>('.page .editor-shell .ProseMirror');
            if (e.key === 'Enter') e.preventDefault();
            if (!editor) return;
            e.preventDefault();
            editor.focus();
          }}
        />
      </div>
      {/* Titre sur la couverture : la description passe sous la couverture (PageView). */}
      {!onCover && <PageTags pageId={page.id} />}
      {!onCover && <PageDescription pageId={page.id} />}
      <Popover anchor={picker.anchor} onClose={picker.close} className="icon-picker-popover">
        <IconPicker current={icon} onPick={chooseIcon} />
      </Popover>
    </header>
  );
}
