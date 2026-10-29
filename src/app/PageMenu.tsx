import { Copy, Download, FolderInput, LayoutTemplate, Pencil, Printer, Trash2 } from 'lucide-react';
import { Popover } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { askConfirm } from '@/bestiaire/confirm';

interface PageMenuProps {
  page: PageSummary;
  anchor: HTMLElement | null;
  onClose: () => void;
  onRename?: () => void;
}

/** Actions sur une page : partagé entre l'arborescence et l'en-tête de page. */
export function PageMenu({ page, anchor, onClose, onRename }: PageMenuProps) {
  const { duplicate, remove } = useWorkspace();
  const setDialog = useUiStore((s) => s.setDialog);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const exportable = page.kind !== 'folder';

  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-end">
      {onRename && (
        <MenuItem icon={<Pencil size={15} />} label="Renommer" onClick={run(onRename)} />
      )}
      <MenuItem
        icon={<FolderInput size={15} />}
        label="Déplacer vers…"
        onClick={run(() => setDialog({ type: 'move', pageId: page.id }))}
      />
      <MenuItem
        icon={<Copy size={15} />}
        label="Dupliquer"
        onClick={run(() => void duplicate(page.id))}
      />
      {exportable && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<Download size={15} />}
            label="Exporter…"
            onClick={run(() => setDialog({ type: 'export', pageId: page.id }))}
          />
          <MenuItem
            icon={<Printer size={15} />}
            label="Imprimer"
            onClick={run(async () => {
              const { printPage } = await import('@/features/export');
              await printPage(await backend.getPage(page.id));
            })}
          />
          <MenuItem
            icon={<LayoutTemplate size={15} />}
            label="Enregistrer comme modèle"
            onClick={run(() => setDialog({ type: 'saveTemplate', pageId: page.id }))}
          />
        </>
      )}
      <MenuSeparator />
      <MenuItem
        icon={<Trash2 size={15} />}
        label="Supprimer"
        danger
        onClick={run(() => {
          const what =
            page.kind === 'folder'
              ? 'ce dossier et tout son contenu'
              : 'cette page et ses sous-pages';
          void askConfirm({
            title: `Supprimer « ${page.title || 'Sans titre'} » ?`,
            message: `Cela supprime ${what}.`,
            confirmLabel: 'Supprimer',
            danger: true,
          }).then(async (ok) => {
            if (!ok) return;
            await remove(page.id);
            toast('Page supprimée');
          });
        })}
      />
    </Popover>
  );
}
