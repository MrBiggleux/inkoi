import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { horizontalListSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Pin, PinOff, X } from 'lucide-react';
import { memo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Popover } from '@/components/Popover';
import { PageIcon } from '@/components/PageIcon';
import { MenuItem, MenuSeparator } from '@/components/ui';
import type { Tab } from '@/features/tabs/model';
import { useT } from '@/i18n';
import { useTabs } from '@/store/tabs';
import { useWorkspace } from '@/store/workspace';

/**
 * Un onglet : un clic l'active, le clic du milieu le ferme, un clic droit ouvre ses actions.
 *
 * Astuce React : `memo` évite de redessiner les onglets dont les props n'ont pas changé quand un
 * seul devient actif ; les actions passent par `useTabs.getState()` pour garder des props stables.
 */
const TabItem = memo(function TabItem({
  tab,
  active,
  focusable,
  onMenu,
}: {
  tab: Tab;
  active: boolean;
  focusable: boolean;
  onMenu: (pageId: string, anchor: HTMLElement) => void;
}) {
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === tab.pageId));
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: tab.pageId,
  });
  if (!page) return null;
  const title = page.title || t('common.untitled');
  const close = (e: MouseEvent) => {
    e.stopPropagation();
    useTabs.getState().close(tab.pageId);
  };
  return (
    <div
      ref={setNodeRef}
      className={`tab${active ? ' active' : ''}${tab.pinned ? ' pinned' : ''}${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-tip={tab.pinned ? title : undefined}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        // Après les attributs de dnd-kit (`role="button"`, `tabIndex`) : l'onglet garde son rôle.
        role="tab"
        tabIndex={focusable ? 0 : -1}
        className="tab-main"
        aria-selected={active}
        aria-label={tab.pinned ? t('shell.tabs.pinned', { title }) : title}
        data-tab={tab.pageId}
        onClick={() => useWorkspace.getState().open(tab.pageId)}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          useTabs.getState().close(tab.pageId);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onMenu(tab.pageId, e.currentTarget);
        }}
      >
        <PageIcon kind={page.kind} icon={page.icon} size={14} />
        {!tab.pinned && <span className="tab-title">{title}</span>}
      </button>
      {!tab.pinned && (
        <button
          type="button"
          className="tab-close"
          tabIndex={-1}
          aria-label={t('shell.tabs.close')}
          data-tip={t('shell.tabs.close')}
          onClick={close}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
});

/**
 * Barre des pages ouvertes en onglets (#292), au-dessus de la page. Affichée dès qu'il y a deux
 * onglets ou un onglet épinglé : une seule page ouverte garde l'écran tel qu'avant.
 *
 * Clavier : flèches pour passer d'un onglet à l'autre, Entrée pour l'ouvrir, Suppr pour le
 * fermer, Maj + flèche pour le déplacer, Maj + F10 (ou touche Menu) pour ses actions.
 */
export function TabBar() {
  const t = useT();
  const tabs = useTabs((s) => s.tabs);
  const currentId = useWorkspace((s) => s.currentId);
  const [menu, setMenu] = useState<{ pageId: string; anchor: HTMLElement } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  if (tabs.length < 2 && !tabs.some((tab) => tab.pinned)) return null;

  const activeIndex = tabs.findIndex((tab) => tab.pageId === currentId);
  const focusTab = (pageId: string | undefined) =>
    pageId &&
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-tab="${pageId}"]`)?.focus(),
    );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const pageId = (e.target as HTMLElement).dataset.tab;
    if (!pageId) return;
    const i = tabs.findIndex((tab) => tab.pageId === pageId);
    const store = useTabs.getState();
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step && e.shiftKey) {
      e.preventDefault();
      store.move(pageId, i + step);
      focusTab(pageId);
    } else if (step) {
      e.preventDefault();
      focusTab(tabs[(i + step + tabs.length) % tabs.length].pageId);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focusTab(tabs[e.key === 'Home' ? 0 : tabs.length - 1].pageId);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      store.close(pageId);
      focusTab(tabs[i + 1]?.pageId ?? tabs[i - 1]?.pageId);
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      setMenu({ pageId, anchor: e.target as HTMLElement });
    }
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    useTabs.getState().move(
      String(active.id),
      tabs.findIndex((tab) => tab.pageId === over.id),
    );
  };

  const menuTab = menu && tabs.find((tab) => tab.pageId === menu.pageId);
  const run = (action: () => void) => () => {
    setMenu(null);
    action();
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <div
        ref={list}
        className="tab-bar"
        role="tablist"
        aria-label={t('shell.tabs.label')}
        onKeyDown={onKeyDown}
      >
        <SortableContext
          items={tabs.map((tab) => tab.pageId)}
          strategy={horizontalListSortingStrategy}
        >
          {tabs.map((tab, i) => (
            <TabItem
              key={tab.pageId}
              tab={tab}
              active={tab.pageId === currentId}
              focusable={activeIndex < 0 ? i === 0 : i === activeIndex}
              onMenu={(pageId, anchor) => setMenu({ pageId, anchor })}
            />
          ))}
        </SortableContext>
      </div>
      {menu && menuTab && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} placement="bottom-start">
          <MenuItem
            icon={menuTab.pinned ? <PinOff size={15} /> : <Pin size={15} />}
            label={menuTab.pinned ? t('shell.tabs.unpin') : t('shell.tabs.pin')}
            onClick={run(() => useTabs.getState().togglePin(menu.pageId))}
          />
          <MenuSeparator />
          <MenuItem
            icon={<X size={15} />}
            label={t('shell.tabs.close')}
            onClick={run(() => useTabs.getState().close(menu.pageId))}
          />
          <MenuItem
            label={t('shell.tabs.closeOthers')}
            onClick={run(() => useTabs.getState().closeOthers(menu.pageId))}
          />
          <MenuItem
            label={t('shell.tabs.closeRight')}
            onClick={run(() => useTabs.getState().closeRight(menu.pageId))}
          />
        </Popover>
      )}
    </DndContext>
  );
}
