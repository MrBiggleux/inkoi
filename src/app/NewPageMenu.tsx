import { LayoutTemplate } from 'lucide-react';
import { PageIcon } from '@/components/PageIcon';
import { KIND_INFO } from '@/components/kinds';
import { Popover } from '@/components/Popover';
import { MenuSeparator } from '@/components/ui';
import type { PageKind } from '@/lib/types';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';

const KINDS: PageKind[] = [
  'document',
  'notebook',
  'database',
  'spreadsheet',
  'diagram',
  'portfolio',
  'folder',
];

interface NewPageMenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  parentId?: string | null;
  placement?: 'bottom-start' | 'bottom-end' | 'right-start';
}

/** Choix du type de page à créer, avec accès aux modèles. */
export function NewPageMenu({
  anchor,
  onClose,
  parentId = null,
  placement = 'bottom-end',
}: NewPageMenuProps) {
  const create = useWorkspace((s) => s.create);
  const { closeSidebarOnMobile, setTemplatesOpen } = useUiStore();

  return (
    <Popover anchor={anchor} onClose={onClose} placement={placement} className="new-page-menu">
      {KINDS.map((kind) => (
        <button
          key={kind}
          className="menu-item rich"
          onClick={() => {
            onClose();
            closeSidebarOnMobile();
            void create(kind, parentId);
          }}
        >
          <span className="kind-badge">
            <PageIcon kind={kind} size={16} />
          </span>
          <span className="label">
            <strong>{KIND_INFO[kind].label}</strong>
            <small>{KIND_INFO[kind].description}</small>
          </span>
        </button>
      ))}
      <MenuSeparator />
      <button
        className="menu-item rich"
        onClick={() => {
          onClose();
          setTemplatesOpen(true);
        }}
      >
        <span className="kind-badge accent">
          <LayoutTemplate size={16} />
        </span>
        <span className="label">
          <strong>Depuis un modèle…</strong>
          <small>Tâches, projet, budget, partition…</small>
        </span>
      </button>
    </Popover>
  );
}
