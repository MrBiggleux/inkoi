import {
  ChevronsDownUp,
  ChevronsUpDown,
  FilePlus2,
  FolderInput,
  FolderPlus,
  Layers,
  LayoutGrid,
  Pin,
  PinOff,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import { Popover } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { t as translate, useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { topLevelSelection } from './tree';
import { openSpaceDialog } from '@/features/spaces/dialogs';

/**
 * Menus de l'arborescence (E1.1) : celui de plusieurs pages sélectionnées et celui de la zone vide
 * sous les pages. Le menu d'une seule page reste `PageMenu`.
 */

interface SelectionMenuProps {
  ids: ReadonlySet<string>;
  anchor: HTMLElement | null;
  onClose: () => void;
  /** Vide la sélection (après une action, ou à la demande). */
  onClear: () => void;
}

/** Actions sur plusieurs pages : déplacer, épingler, supprimer d'un coup. */
export function SelectionMenu({ ids, anchor, onClose, onClear }: SelectionMenuProps) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const loaded = useLibrary((s) => s.loaded);
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);
  const selected = pages.filter((p) => ids.has(p.id));
  // Les dossiers ne s'épinglent pas (comme dans le menu d'une page).
  const pinnable = selected.filter((p) => p.kind !== 'folder');
  const allPinned = pinnable.length > 0 && pinnable.every((p) => metas.get(p.id)?.pinned);
  const count = selected.length;
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-end">
      <p className="menu-label" role="presentation">
        {t('shell.selection.count', { count })}
      </p>
      <MenuItem
        icon={<FolderInput size={15} />}
        label={t('shell.selection.move')}
        onClick={run(() => {
          const list = topLevelSelection(pages, ids);
          if (!list.length) return;
          useUiStore.getState().setDialog({
            type: 'move',
            pageId: list[0].id,
            pageIds: list.map((p) => p.id),
          });
          onClear();
        })}
      />
      {pinnable.length > 0 && (
        <MenuItem
          icon={allPinned ? <PinOff size={15} /> : <Pin size={15} />}
          label={allPinned ? t('shell.selection.unpin') : t('shell.selection.pin')}
          onClick={run(() => {
            const library = useLibrary.getState();
            for (const page of pinnable)
              if (!!library.metas.get(page.id)?.pinned === allPinned)
                void library.togglePin(page.id);
          })}
        />
      )}
      <MenuItem icon={<X size={15} />} label={t('shell.selection.clear')} onClick={run(onClear)} />
      <MenuSeparator />
      <MenuItem
        icon={<Trash2 size={15} />}
        label={t('shell.selection.delete', { count })}
        danger
        onClick={run(() => {
          onClear();
          void removeAll(topLevelSelection(pages, ids));
        })}
      />
    </Popover>
  );
}

/**
 * Corbeille de plusieurs pages, avec leurs sous-pages : une seule notification, et « Annuler »
 * les ramène toutes (comme pour une page, pas de confirmation : rien n'est perdu).
 */
async function removeAll(list: PageSummary[]) {
  const { remove, restore } = useWorkspace.getState();
  const removed: string[] = [];
  for (const page of list) {
    try {
      await remove(page.id);
      removed.push(page.id);
    } catch {
      // Erreur déjà signalée par le moteur ; les autres pages continuent.
    }
  }
  if (!removed.length) return;
  const t = translate;
  useToasts.getState().push(
    {
      kind: 'success',
      message: t('shell.selection.deleted', { count: removed.length }),
      action: {
        label: t('trash.undo'),
        run: () =>
          void (async () => {
            for (const id of removed) await restore(id);
          })(),
      },
    },
    8000,
  );
}

interface AreaMenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  /** Ouvre le choix complet des types de page, à la racine. */
  onNewOther: () => void;
  onExpandAll: (open: boolean) => void;
}

/** Clic droit sous les pages : créer à la racine, tout déplier ou tout replier. */
export function AreaMenu({ anchor, onClose, onNewOther, onExpandAll }: AreaMenuProps) {
  const t = useT();
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const create = (kind: 'document' | 'folder') =>
    run(() => {
      useUiStore.getState().closeSidebarOnMobile();
      void useWorkspace.getState().create(kind, null);
    });
  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-start">
      <MenuItem
        icon={<FilePlus2 size={15} />}
        label={t('shell.treeArea.newPage')}
        onClick={create('document')}
      />
      <MenuItem
        icon={<FolderPlus size={15} />}
        label={t('shell.treeArea.newFolder')}
        onClick={create('folder')}
      />
      <MenuItem
        icon={<LayoutGrid size={15} />}
        label={t('shell.treeArea.newOther')}
        onClick={run(onNewOther)}
      />
      <MenuItem
        icon={<Layers size={15} />}
        label={t('spaces.newSpace')}
        onClick={run(() => openSpaceDialog('create'))}
      />
      <MenuSeparator />
      <MenuItem
        icon={<ChevronsUpDown size={15} />}
        label={t('shell.treeArea.expandAll')}
        onClick={run(() => onExpandAll(true))}
      />
      <MenuItem
        icon={<ChevronsDownUp size={15} />}
        label={t('shell.treeArea.collapseAll')}
        onClick={run(() => onExpandAll(false))}
      />
    </Popover>
  );
}
