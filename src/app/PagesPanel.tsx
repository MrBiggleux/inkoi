import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState, type DragEvent } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { useAnchor } from '@/components/Popover';
import { useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { childrenOf, isSelfOrDescendant, useWorkspace } from '@/store/workspace';
import { NewPageMenu } from './NewPageMenu';
import { PageMenu } from './PageMenu';

const DRAG_TYPE = 'application/x-notylus-page';

/** Page en cours de glissement (dataTransfer n'est pas lisible pendant dragover). */
let draggedId: string | null = null;

function useDropTarget(targetId: string | null) {
  const t = useT();
  const { pages, move } = useWorkspace();
  const [over, setOver] = useState(false);
  const canDrop = () =>
    !!draggedId &&
    draggedId !== targetId &&
    (targetId === null || !isSelfOrDescendant(pages, draggedId, targetId));

  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!canDrop()) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        const id = event.dataTransfer.getData(DRAG_TYPE);
        if (id && canDrop()) {
          const target = pages.find((p) => p.id === targetId);
          void move(id, targetId).then(() =>
            toast(
              target
                ? t('shell.move.movedInto', { title: target.title || t('common.untitled') })
                : t('shell.move.movedToRoot'),
            ),
          );
        }
      },
    },
  };
}

function TreeItem({ page, depth }: { page: PageSummary; depth: number }) {
  const t = useT();
  const { pages, currentId, open, update } = useWorkspace();
  const closeSidebarOnMobile = useUiStore((s) => s.closeSidebarOnMobile);
  const [expanded, setExpanded] = useState(depth === 0 || page.kind === 'folder');
  const [renaming, setRenaming] = useState(false);
  const menu = useAnchor();
  const addMenu = useAnchor();
  const drop = useDropTarget(page.id);
  const children = childrenOf(pages, page.id);

  return (
    <li>
      <div
        className={`tree-row${page.id === currentId ? ' active' : ''}${drop.over ? ' drop-inside' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable={!renaming}
        onDragStart={(e) => {
          draggedId = page.id;
          e.dataTransfer.setData(DRAG_TYPE, page.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => (draggedId = null)}
        {...drop.handlers}
        onClick={() => {
          open(page.id);
          closeSidebarOnMobile();
        }}
        onDoubleClick={() => setRenaming(true)}
      >
        <button
          className={`tree-toggle${children.length ? '' : ' empty'}`}
          aria-label={expanded ? t('shell.pagesPanel.collapse') : t('shell.pagesPanel.expand')}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
        >
          <ChevronRight size={13} style={{ transform: `rotate(${expanded ? 90 : 0}deg)` }} />
        </button>
        <PageIcon kind={page.kind} icon={page.icon} size={15} />
        {renaming ? (
          <input
            className="tree-rename"
            autoFocus
            defaultValue={page.title}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              setRenaming(false);
              if (e.target.value !== page.title) void update(page.id, { title: e.target.value });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setRenaming(false);
            }}
          />
        ) : (
          <span className="tree-title">{page.title || t('common.untitled')}</span>
        )}
        {page.kind === 'folder' && children.length > 0 && (
          <span className="tree-count">{children.length}</span>
        )}
        <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className="icon-btn small"
            title={t('shell.pagesPanel.addInside')}
            onClick={addMenu.toggle}
          >
            <Plus size={14} />
          </button>
          <button
            className="icon-btn small"
            title={t('shell.pagesPanel.actions')}
            onClick={menu.toggle}
          >
            <MoreHorizontal size={14} />
          </button>
        </span>
      </div>
      <NewPageMenu
        anchor={addMenu.anchor}
        onClose={() => {
          addMenu.close();
          setExpanded(true);
        }}
        parentId={page.id}
        placement="right-start"
      />
      <PageMenu
        page={page}
        anchor={menu.anchor}
        onClose={menu.close}
        onRename={() => setRenaming(true)}
      />
      <AnimatePresence initial={false}>
        {expanded && children.length > 0 && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
          >
            {children.map((child) => (
              <TreeItem key={child.id} page={child} depth={depth + 1} />
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

export function PagesPanel() {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const addMenu = useAnchor();
  const rootDrop = useDropTarget(null);

  return (
    <div className="side-panel">
      <header className="side-head">
        <h2>{t('shell.pagesPanel.title')}</h2>
        <button
          className="icon-btn small"
          title={t('shell.pagesPanel.newPage')}
          onClick={addMenu.toggle}
        >
          <Plus size={15} />
        </button>
        <NewPageMenu anchor={addMenu.anchor} onClose={addMenu.close} placement="bottom-end" />
      </header>
      <div className={`tree-scroll${rootDrop.over ? ' drop-root' : ''}`} {...rootDrop.handlers}>
        <ul className="tree">
          {childrenOf(pages, null).map((page) => (
            <TreeItem key={page.id} page={page} depth={0} />
          ))}
        </ul>
        <p className="tree-hint">{t('shell.pagesPanel.dropHint')}</p>
      </div>
    </div>
  );
}
