import { useEffect } from 'react';
import {
  Copy,
  Download,
  FolderInput,
  LayoutTemplate,
  Paintbrush,
  Palette,
  Pencil,
  Pin,
  Sticker,
  Printer,
  SpellCheck2,
  Languages,
  WandSparkles,
  Trash2,
} from 'lucide-react';
import { Popover } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { useT } from '@/i18n';
import { useToasts } from '@/store/toasts';
import { useDecor } from '@/store/decor';
import { useLayout } from '@/store/layout';
import { useLibrary } from '@/store/library';
import { useAiEnabled } from '@/store/ai';
import { usePageAi } from '@/store/pageAi';
import { useReview } from '@/store/review';
import { useUiStore } from '@/store/ui';
import { isKnownKind } from '@/lib/pageKinds';
import { useWorkspace } from '@/store/workspace';

interface PageMenuProps {
  page: PageSummary;
  anchor: HTMLElement | null;
  onClose: () => void;
  onRename?: () => void;
}

/** Actions sur une page : partagé entre l'arborescence et l'en-tête de page. */
export function PageMenu({ page, anchor, onClose, onRename }: PageMenuProps) {
  const t = useT();
  const { duplicate, remove, restore } = useWorkspace();
  const setDialog = useUiStore((s) => s.setDialog);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  // Type d'une version plus récente (#94) : ni copie, ni export, ni modèle de son contenu.
  const known = isKnownKind(page.kind);
  const exportable = known && page.kind !== 'folder';
  // Épinglée dans la bibliothèque (#84) ; métadonnées lues à la première ouverture du menu.
  const pinned = useLibrary((s) => !!s.metas.get(page.id)?.pinned);
  const loaded = useLibrary((s) => s.loaded);
  // Actions de l'IA sur toute la page : seulement quand un fournisseur est choisi.
  const ai = useAiEnabled();
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);

  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-end">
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
      {known && (
        <MenuItem
          icon={<Copy size={15} />}
          label={t('shell.pageMenu.duplicate')}
          onClick={run(() => void duplicate(page.id))}
        />
      )}
      {known && page.kind !== 'folder' && (
        <MenuItem
          icon={<Palette size={15} />}
          label={t('library.cover.edit')}
          onClick={run(() => setDialog({ type: 'cover', pageId: page.id }))}
        />
      )}
      {(page.kind === 'document' || page.kind === 'notebook') && (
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
              useWorkspace.getState().open(page.id);
              useReview.getState().request(page.id);
            })}
          />
          <MenuItem
            icon={<Languages size={15} />}
            label={t('ai.page.translateMenu')}
            onClick={run(() => {
              useWorkspace.getState().open(page.id);
              usePageAi.getState().request(page.id, 'translate');
            })}
          />
          <MenuItem
            icon={<WandSparkles size={15} />}
            label={t('ai.page.format')}
            onClick={run(() => {
              useWorkspace.getState().open(page.id);
              usePageAi.getState().request(page.id, 'format');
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
              const { printPage } = await import('@/features/export');
              const { withRowContents } = await import('@/features/export/rowContents');
              await printPage(await withRowContents(await backend.getPage(page.id)));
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
    </Popover>
  );
}
