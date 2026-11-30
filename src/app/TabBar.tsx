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
import { House, Pin, PinOff, Plus, X } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Popover } from '@/components/Popover';
import { PageIcon } from '@/components/PageIcon';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { RowIcon } from '@/features/database/RowIcon';
import { tabKey, type Tab } from '@/features/tabs/model';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { closeTab as closeAndFocus, closeFreshTab, openNewTab } from './tabActions';

/** Clé du menu de l'onglet neuf, qui n'a pas de page (aucune clé d'onglet n'est vide). */
const FRESH = '';

/** Bouton de l'onglet `key` dans la rangée. Cherché sans sélecteur : une clé porte un « / ». */
const tabButton = (list: HTMLElement | null, key: string) =>
  [...(list?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])].find(
    (button) => button.dataset.tab === key,
  );

/**
 * Un onglet : un clic l'active, le clic du milieu le ferme, un clic droit ouvre ses actions.
 * Celui d'une ligne de base (ADR 0021 §4) porte l'icône et le titre de la ligne, gardés par
 * l'onglet lui-même (`Tab.title`, `Tab.icon`) : il s'affiche sans que sa base soit lue. Une ligne
 * sans icône montre celle de sa base.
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
  onMenu: (key: string, anchor: HTMLElement) => void;
}) {
  const t = useT();
  const key = tabKey(tab);
  const page = useWorkspace((s) => s.pages.find((p) => p.id === tab.pageId));
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: key,
  });
  if (!page) return null;
  const title = tab.rowId
    ? tab.title || t('database.untitled')
    : page.title || t('common.untitled');
  const close = (e: MouseEvent) => {
    e.stopPropagation();
    closeAndFocus(key);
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
        data-tab={key}
        onClick={() => useWorkspace.getState().open(tab.pageId, tab.rowId)}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          closeAndFocus(key);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onMenu(key, e.currentTarget);
        }}
      >
        {tab.rowId && tab.icon ? (
          <RowIcon icon={tab.icon} size={14} />
        ) : (
          <PageIcon kind={page.kind} icon={page.icon} size={14} />
        )}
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
 * Pages ouvertes en onglets (#292), dans la barre de titre (ADR 0019 §2) : une seule barre en haut
 * de la fenêtre. La rangée occupe la place libre de la barre même sans onglet, et pousse ainsi la
 * recherche et les boutons à droite. Sur l'Accueil ou dans la Bibliothèque, les onglets restent
 * là, aucun n'est actif.
 *
 * Clavier : flèches pour passer d'un onglet à l'autre, Entrée pour l'ouvrir, Suppr pour le
 * fermer, Maj + flèche pour le déplacer, Maj + F10 (ou touche Menu) pour ses actions.
 *
 * Au bout de la rangée, « + » ouvre un onglet neuf sur l'Accueil (#518, raccourci `newTab`) :
 * montré comme un onglet de plus tant que l'Accueil est affiché, il prend la première page qui
 * s'ouvre.
 */
export function TabBar() {
  const t = useT();
  const tabs = useTabs((s) => s.tabs);
  // Hors d'une page (Accueil, Bibliothèque, GitHub), `currentId` garde la dernière page ouverte :
  // son onglet n'est pas actif pour autant.
  // Astuce React : le sélecteur rend une chaîne (la clé de l'onglet affiché), comparée par valeur :
  // la rangée ne se redessine que si l'onglet actif change.
  const currentKey = useWorkspace((s) =>
    s.currentId ? tabKey({ pageId: s.currentId, rowId: s.currentRowId }) : null,
  );
  const onPage = useUiStore((s) => s.view === 'page');
  const activeId = onPage ? currentKey : null;
  const fresh = useTabs((s) => s.fresh);
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  // Astuce React : `useCallback` garde la même fonction d'un rendu à l'autre ; passée en prop à
  // des onglets en `memo`, elle ne les fait pas redessiner.
  const onMenu = useCallback((key: string, anchor: HTMLElement) => setMenu({ key, anchor }), []);
  const list = useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Rangée trop étroite pour tous les onglets : elle défile sans barre visible, l'onglet actif
  // revient donc de lui-même dans la vue.
  useEffect(() => {
    const active = fresh
      ? list.current?.querySelector<HTMLElement>('[data-fresh-tab]')
      : activeId
        ? tabButton(list.current, activeId)
        : null;
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs, fresh]);

  const activeIndex = fresh ? -2 : tabs.findIndex((tab) => tabKey(tab) === activeId);
  const focusTab = (tab: Tab | undefined) =>
    tab && requestAnimationFrame(() => tabButton(list.current, tabKey(tab))?.focus());
  const focusFresh = () =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>('[data-fresh-tab]')?.focus(),
    );
  /** L'onglet de rang `i`, l'onglet neuf compté au bout de la rangée. */
  const focusAt = (i: number) => (i === tabs.length && fresh ? focusFresh() : focusTab(tabs[i]));
  const count = tabs.length + (fresh ? 1 : 0);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = (e.target as HTMLElement).dataset.tab;
    if (!key) return;
    const i = tabs.findIndex((tab) => tabKey(tab) === key);
    const store = useTabs.getState();
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step && e.shiftKey) {
      e.preventDefault();
      store.move(key, i + step);
      focusTab(tabs[i]);
    } else if (step) {
      e.preventDefault();
      focusAt((i + step + count) % count);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focusAt(e.key === 'Home' ? 0 : count - 1);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      // Le focus passe à l'onglet voisin ; le dernier onglet fermé, à la page (`closeAndFocus`).
      const neighbour = tabs[i + 1] ?? tabs[i - 1];
      if (neighbour) {
        store.close(key);
        focusTab(neighbour);
      } else closeAndFocus(key);
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      setMenu({ key, anchor: e.target as HTMLElement });
    }
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    useTabs.getState().move(
      String(active.id),
      tabs.findIndex((tab) => tabKey(tab) === over.id),
    );
  };

  const menuTab = menu && tabs.find((tab) => tabKey(tab) === menu.key);
  const run = (action: () => void) => () => {
    setMenu(null);
    action();
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      {/* Sans aucun onglet (Accueil d'un espace vide, onglets tous fermés), la rangée n'a rien à
          montrer sur écran étroit, où elle prend une ligne à elle : l'Accueil ouvre les pages. */}
      <div className={`tab-bar${tabs.length || fresh ? '' : ' empty'}`}>
        <div
          ref={list}
          className="tab-list"
          role="tablist"
          aria-label={t('shell.tabs.label')}
          onKeyDown={onKeyDown}
        >
          <SortableContext items={tabs.map(tabKey)} strategy={horizontalListSortingStrategy}>
            {tabs.map((tab, i) => (
              <TabItem
                key={tabKey(tab)}
                tab={tab}
                active={tabKey(tab) === activeId}
                focusable={activeIndex === -1 ? i === 0 : i === activeIndex}
                onMenu={onMenu}
              />
            ))}
          </SortableContext>
          {fresh && (
            <div className="tab active">
              <button
                type="button"
                role="tab"
                className="tab-main"
                aria-selected
                data-fresh-tab=""
                onAuxClick={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  closeFreshTab();
                }}
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ key: FRESH, anchor: e.currentTarget });
                }}
                // Dernier de la rangée : ← mène au précédent, → et Début au premier, Fin y reste.
                onKeyDown={(e) => {
                  if (e.key === 'Delete') closeFreshTab();
                  else if (e.key === 'ArrowLeft') focusAt(count - 2);
                  else if (e.key === 'ArrowRight' || e.key === 'Home') focusAt(0);
                  else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))
                    setMenu({ key: FRESH, anchor: e.currentTarget });
                  else if (e.key !== 'End') return;
                  e.preventDefault();
                }}
              >
                <House size={14} />
                <span className="tab-title">{t('home.title')}</span>
              </button>
              <button
                type="button"
                className="tab-close"
                tabIndex={-1}
                aria-label={t('shell.tabs.close')}
                data-tip={t('shell.tabs.close')}
                onClick={closeFreshTab}
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className="icon-btn tab-new"
          aria-label={t('shell.tabs.newTab')}
          data-tip={t('shell.tabs.newTabTip', { shortcut: shortcutText('newTab', t) })}
          onClick={openNewTab}
        >
          <Plus size={15} />
        </button>
      </div>
      {menu?.key === FRESH && fresh && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} placement="bottom-start">
          <MenuItem
            icon={<X size={15} />}
            label={t('shell.tabs.close')}
            onClick={run(closeFreshTab)}
          />
        </Popover>
      )}
      {menu && menuTab && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} placement="bottom-start">
          <MenuItem
            icon={menuTab.pinned ? <PinOff size={15} /> : <Pin size={15} />}
            label={menuTab.pinned ? t('shell.tabs.unpin') : t('shell.tabs.pin')}
            onClick={run(() => useTabs.getState().togglePin(menu.key))}
          />
          <MenuSeparator />
          <MenuItem
            icon={<X size={15} />}
            label={t('shell.tabs.close')}
            onClick={run(() => closeAndFocus(menu.key))}
          />
          <MenuItem
            label={t('shell.tabs.closeOthers')}
            onClick={run(() => useTabs.getState().closeOthers(menu.key))}
          />
          <MenuItem
            label={t('shell.tabs.closeRight')}
            onClick={run(() => useTabs.getState().closeRight(menu.key))}
          />
        </Popover>
      )}
    </DndContext>
  );
}
