import { useEffect } from 'react';
import {
  AlignLeft,
  Tag,
  AppWindow,
  Bookmark,
  BookPlus,
  LibraryBig,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FilePlus2,
  Link2,
  Eye,
  Download,
  FolderInput,
  History,
  ImagePlus,
  Save,
  LayoutTemplate,
  Paintbrush,
  Palette,
  Pencil,
  Pin,
  Sticker,
  Printer,
  SpellCheck2,
  Languages,
  Layers,
  Plus,
  Presentation,
  WandSparkles,
  Trash2,
} from 'lucide-react';
import { Popover } from '@/components/Popover';
import { SubMenu } from '@/components/SubMenu';
import { MenuItem, MenuList, MenuSeparator } from '@/components/ui';
import { openSpaceDialog } from '@/features/spaces/dialogs';
import { SpaceDot } from '@/features/spaces/SpaceSwitcher';
import { spaceName, useSpaces } from '@/store/spaces';
import type { PageSummary } from '@/lib/types';
import { useT } from '@/i18n';
import { toast, useToasts } from '@/store/toasts';
import { useDecor } from '@/store/decor';
import { useLayout } from '@/store/layout';
import { useTagUi } from '@/features/tags/store';
import { editDescription } from '@/store/descriptionEditor';
import { useLibrary } from '@/store/library';
import { useAiEnabled } from '@/store/ai';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { hasView } from '@/lib/pageKinds';
import { useWorkspace } from '@/store/workspace';
import { copyPageLink } from './pageLink';
import { addBookPart } from '@/features/book/actions';
import { useBoardConversion } from '@/store/boardConversion';
import { useConvertibleBoard } from './useConvertibleBoard';

/** Actions propres à l'arborescence (E1.1), absentes du menu de l'en-tête de page. */
export interface TreeMenuActions {
  /** Ouvre le choix du type de la nouvelle sous-page. */
  addInside: () => void;
  /** Déplie ou replie la page et toutes ses sous-pages (si elle en a). */
  expandAll?: (open: boolean) => void;
  /** Livre ou page d'un livre (L1.3) : ouvre « Ajouter au livre… ». */
  bookAdd?: () => void;
  /** Page d'un livre (L1.3) : ouvre « Rôle dans le livre… ». */
  bookRole?: () => void;
}

interface PageMenuProps {
  page: PageSummary;
  anchor: HTMLElement | null;
  onClose: () => void;
  onRename?: () => void;
  tree?: TreeMenuActions;
  /**
   * En-tête d'une page sans couverture : ouvre le choix de la couverture. Quand l'en-tête est
   * étroit, ses boutons « Ajouter… » quittent la rangée (shell.css) et restent ici.
   */
  onAddCover?: () => void;
}

/** Actions sur une page : partagé entre l'arborescence et l'en-tête de page. */
export function PageMenu({ page, anchor, onClose, onRename, tree, onAddCover }: PageMenuProps) {
  const t = useT();
  const { duplicate, remove, restore } = useWorkspace.getState();
  const currentId = useWorkspace((s) => s.currentId);
  const setDialog = useUiStore((s) => s.setDialog);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  // Tableau blanc (ADR 0023 § 7) : son en-tête, posé sur le canevas, ne porte ni étiquettes ni
  // description. Elles s'écrivent dans l'onglet Infos, que le menu ouvre.
  const showDetails = () => {
    if (page.kind === 'whiteboard') useLayout.getState().show('info');
  };
  // Type d'une version plus récente (#94), ou sans vue dans celle-ci : ni copie, ni export, ni
  // modèle de son contenu.
  const known = hasView(page.kind);
  const exportable = known && page.kind !== 'folder';
  // Épinglée dans la bibliothèque (#84) ; métadonnées lues à la première ouverture du menu.
  const pinned = useLibrary((s) => !!s.metas.get(page.id)?.pinned);
  const description = useLibrary((s) => s.metas.get(page.id)?.description);
  const loaded = useLibrary((s) => s.loaded);
  // Actions de l'IA sur toute la page : seulement quand un fournisseur est choisi.
  const ai = useAiEnabled();
  const spaces = useSpaces((s) => s.spaces);
  const otherSpaces = spaces.filter((s) => s.id !== page.spaceId);
  // Diagramme en mode tableau qui se lit (ADR 0023 § 5) : seul à pouvoir devenir un tableau blanc.
  const convertible = useConvertibleBoard(page);
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);

  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-end">
      {/* `MenuList` (docs/UI.md § 4) : la première entrée prend le focus, les flèches passent de
          l'une à l'autre, Tab et Échap referment. Sans elle, le menu, rendu au bout du document,
          est hors d'atteinte au clavier. */}
      <MenuList label={t('shell.pageHeader.actions')} onClose={onClose}>
        {/* Arborescence (E1.1) : créer dedans, déplier ou replier une branche. */}
        {tree && known && (
          <MenuItem
            icon={<FilePlus2 size={15} />}
            label={
              page.kind === 'folder'
                ? t('shell.pageMenu.newInFolder')
                : t('shell.pageMenu.newInside')
            }
            onClick={run(tree.addInside)}
          />
        )}
        {/* Livre (L1.3) : un chapitre d'un geste, les autres parties à leur place. */}
        {tree?.bookAdd && (
          <>
            <MenuItem
              icon={<BookPlus size={15} />}
              label={t('pages.book.addChapter')}
              onClick={run(() => void addBookPart(page.id, 'chapter'))}
            />
            <MenuItem
              icon={<LibraryBig size={15} />}
              label={t('pages.book.addToBookMenu')}
              onClick={run(tree.bookAdd)}
            />
          </>
        )}
        {tree?.bookRole && (
          <MenuItem
            icon={<Bookmark size={15} />}
            label={t('pages.book.roleMenu')}
            onClick={run(tree.bookRole)}
          />
        )}
        {tree?.expandAll && (
          <>
            <MenuItem
              icon={<ChevronsUpDown size={15} />}
              label={t('shell.pageMenu.expandAll')}
              onClick={run(() => tree.expandAll?.(true))}
            />
            <MenuItem
              icon={<ChevronsDownUp size={15} />}
              label={t('shell.pageMenu.collapseAll')}
              onClick={run(() => tree.expandAll?.(false))}
            />
          </>
        )}
        {tree && <MenuSeparator />}
        {/* Onglets (#292) : la page courante a déjà le sien. */}
        {page.id !== currentId && (
          <MenuItem
            icon={<AppWindow size={15} />}
            label={t('shell.tabs.openInNewTab')}
            onClick={run(() => useTabs.getState().openInNewTab(page.id))}
          />
        )}
        <MenuItem
          icon={<Link2 size={15} />}
          label={t('shell.pageMenu.copyLink')}
          onClick={run(() => void copyPageLink(page))}
        />
        <MenuSeparator />
        {onRename && (
          <MenuItem
            icon={<Pencil size={15} />}
            label={t('shell.pageMenu.rename')}
            onClick={run(onRename)}
          />
        )}
        <MenuItem
          icon={<FolderInput size={15} />}
          label={t('shell.pageMenu.move')}
          onClick={run(() => setDialog({ type: 'move', pageId: page.id }))}
        />
        {/* Espaces (E1.4) : la page et sa branche, à la racine d'un autre espace (sous-menu). */}
        <SubMenu icon={<Layers size={15} />} label={t('spaces.moveTo')}>
          {otherSpaces.map((space) => (
            <MenuItem
              key={space.id}
              icon={<SpaceDot color={space.color} />}
              label={spaceName(space)}
              onClick={run(
                () =>
                  void useWorkspace
                    .getState()
                    .moveToSpace(page.id, space.id)
                    .then(() => toast(t('spaces.movedTo', { name: spaceName(space) }), 'success')),
              )}
            />
          ))}
          {otherSpaces.length > 0 && <MenuSeparator />}
          <MenuItem
            icon={<Plus size={15} />}
            label={t('spaces.newSpace')}
            onClick={run(() => openSpaceDialog('create', { movePageId: page.id }))}
          />
        </SubMenu>
        {known && (
          <MenuItem
            icon={<Copy size={15} />}
            label={t('shell.pageMenu.duplicate')}
            onClick={run(() => void duplicate(page.id))}
          />
        )}
        {/* Lot W1.6 : une copie en page Tableau blanc, à côté ; l'original n'est pas touché. */}
        {convertible && (
          <MenuItem
            icon={<Presentation size={15} />}
            label={t('whiteboard.convert.menu')}
            onClick={run(() => void useBoardConversion.getState().convert(page.id))}
          />
        )}
        {known && page.kind !== 'folder' && (
          <MenuItem
            icon={<Palette size={15} />}
            label={t('library.cover.edit')}
            onClick={run(() => setDialog({ type: 'cover', pageId: page.id }))}
          />
        )}
        {(page.kind === 'document' || page.kind === 'notebook' || page.kind === 'whiteboard') && (
          <MenuItem
            icon={<Sticker size={15} />}
            label={t('decor.menu')}
            onClick={run(() => {
              // Le sélecteur s'ouvre dès que l'éditeur de cette page est prêt.
              useWorkspace.getState().open(page.id);
              useDecor.getState().openPicker();
            })}
          />
        )}
        <MenuItem
          icon={<Paintbrush size={15} />}
          label={t('panels.appearance.menu')}
          onClick={run(() => {
            // Le panneau règle la page ouverte : celle du menu le devient.
            useWorkspace.getState().open(page.id);
            useLayout.getState().show('appearance');
          })}
        />
        <MenuItem
          icon={description?.hidden ? <Eye size={15} /> : <AlignLeft size={15} />}
          label={
            !description
              ? t('shell.description.add')
              : description.hidden
                ? t('shell.description.show')
                : t('shell.description.hide')
          }
          onClick={run(() => {
            if (description) {
              // Montrée : là où elle se lit (l'onglet Infos, pour un tableau blanc), si c'est bien
              // ce tableau qui est ouvert. Depuis l'arborescence, le menu d'une autre page n'ouvre
              // pas le panneau de celle que l'on regarde.
              if (description.hidden && currentId === page.id) showDetails();
              void useLibrary
                .getState()
                .setDescription(page.id, { ...description, hidden: !description.hidden });
            } else {
              useWorkspace.getState().open(page.id);
              showDetails();
              editDescription(page.id);
            }
          })}
        />
        <MenuItem
          icon={<Tag size={15} />}
          label={t('tags.add')}
          onClick={run(() => {
            useWorkspace.getState().open(page.id);
            showDetails();
            useTagUi.getState().edit(page.id);
          })}
        />
        {onAddCover && (
          <MenuItem
            icon={<ImagePlus size={15} />}
            label={t('cover.add')}
            onClick={run(onAddCover)}
          />
        )}
        {page.kind !== 'folder' && (
          <MenuItem
            icon={<Pin size={15} />}
            label={pinned ? t('library.unpin') : t('library.pin')}
            onClick={run(() => void useLibrary.getState().togglePin(page.id))}
          />
        )}
        {ai && page.kind === 'document' && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<SpellCheck2 size={15} />}
              label={t('ai.review.menu')}
              onClick={run(() => {
                // Lancée par l'éditeur de la page, une fois ouvert (`ReviewPanel`).
                // Chargé ici : la relecture tire ProseMirror, inutile au démarrage de la coque.
                useWorkspace.getState().open(page.id);
                void import('@/store/review').then(({ useReview }) =>
                  useReview.getState().request(page.id),
                );
              })}
            />
            <MenuItem
              icon={<Languages size={15} />}
              label={t('ai.page.translateMenu')}
              onClick={run(() => {
                useWorkspace.getState().open(page.id);
                void import('@/store/pageAi').then(({ usePageAi }) =>
                  usePageAi.getState().request(page.id, 'translate'),
                );
              })}
            />
            <MenuItem
              icon={<WandSparkles size={15} />}
              label={t('ai.page.format')}
              onClick={run(() => {
                useWorkspace.getState().open(page.id);
                void import('@/store/pageAi').then(({ usePageAi }) =>
                  usePageAi.getState().request(page.id, 'format'),
                );
              })}
            />
          </>
        )}
        {exportable && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<Download size={15} />}
              label={t('shell.pageMenu.export')}
              onClick={run(() => setDialog({ type: 'export', pageId: page.id }))}
            />
            <MenuItem
              icon={<Printer size={15} />}
              label={t('shell.pageMenu.print')}
              onClick={run(async () => {
                const { printPage, reportPreparingPrint, reportPrinted } =
                  await import('@/features/export');
                const { getFullPage } = await import('@/features/export/fullPage');
                const full = await getFullPage(page.id);
                // Carnet à fond PDF (#669) : ses pages sont rendues avant la fenêtre d'impression ;
                // l'attente se voit, elle est dite.
                reportPreparingPrint(full);
                // Décorations que la feuille ne porte pas (#664) : dit après l'impression.
                reportPrinted(full, await printPage(full));
              })}
            />
            <MenuItem
              icon={<LayoutTemplate size={15} />}
              label={t('shell.pageMenu.saveTemplate')}
              onClick={run(() => setDialog({ type: 'saveTemplate', pageId: page.id }))}
            />
          </>
        )}
        <MenuSeparator />
        {/* Versions (V1.3, ADR 0018) : l'historique s'ouvre à côté de la page ouverte. */}
        <MenuItem
          icon={<History size={15} />}
          label={t('shell.pageMenu.versions')}
          onClick={run(() => {
            void useWorkspace.getState().open(page.id);
            useLayout.getState().show('versions');
          })}
        />
        <MenuItem
          icon={<Save size={15} />}
          label={t('shell.pageMenu.saveVersion')}
          onClick={run(() => setDialog({ type: 'version', pageId: page.id }))}
        />
        <MenuSeparator />
        <MenuItem
          icon={<Trash2 size={15} />}
          label={t('shell.pageMenu.delete')}
          danger
          onClick={run(() => {
            // Plus de confirmation : la page part à la corbeille, avec ses sous-pages, et
            // « Annuler » la ramène aussitôt.
            void remove(page.id).then(() =>
              useToasts.getState().push(
                {
                  kind: 'success',
                  message: t('trash.moved', { title: page.title || t('trash.untitled') }),
                  action: { label: t('trash.undo'), run: () => void restore(page.id) },
                },
                8000,
              ),
            );
          })}
        />
      </MenuList>
    </Popover>
  );
}
