import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, MoveDiagonal2, Pencil, Plus, Settings2, X } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { EmptyState } from '@/components/Illustration';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuList } from '@/components/ui';
import { useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import { useHome, openDailyPage } from '@/store/home';
import { useLibrary } from '@/store/library';
import { gridMetrics, isNarrowScreen, type GridMetrics } from './grid';
import {
  clampSize,
  greetingOf,
  missingByGroup,
  sameSize,
  shownWidth,
  SIZE_KEYS,
  sizeFromDrag,
  sizeFromKey,
  sizeOf,
  storedSize,
  type WidgetSize,
  type WidgetType,
} from './model';
import { WidgetIcon } from './icons';
import {
  JiraWidget,
  OnThisDayWidget,
  PinnedWidget,
  QuoteWidget,
  RecentsWidget,
  TasksWidget,
  TodayWidget,
} from './widgets';
import { WritingWidget } from '@/features/writing/WritingWidget';
import './home.css';

/**
 * Contenu de chaque widget. Astuce React : des éléments créés une fois pour toutes gardent leur
 * identité d'un rendu à l'autre ; React ne redessine donc pas un widget quand l'accueil change
 * (un autre widget qui grandit), seulement quand ce qu'il lit change (sa taille, ses données).
 */
const WIDGETS: Record<WidgetType, ReactNode> = {
  today: <TodayWidget />,
  quote: <QuoteWidget />,
  tasks: <TasksWidget />,
  recents: <RecentsWidget />,
  pinned: <PinnedWidget />,
  jira: <JiraWidget />,
  onThisDay: <OnThisDayWidget />,
  writing: <WritingWidget />,
};

/** Largeur du sélecteur de widgets (`.home-add-menu`), pour le placer sur la surface de contenu. */
const ADD_MENU_WIDTH = 360;

/** Raccourcis de la poignée de déplacement : Espace saisit (dnd-kit), Maj + flèches la taille. */
const HANDLE_KEYS = 'Space Enter Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown';

/** Taille affichée, la largeur bornée par les colonnes à l'écran. */
const shownSize = (size: WidgetSize, columns: number): WidgetSize => ({
  ...size,
  w: shownWidth(size, columns),
});

/** Geste en cours sur une poignée de taille : de quoi calculer la taille visée, et l'annuler. */
interface Gesture {
  type: WidgetType;
  pointerId: number;
  handle: HTMLElement;
  x: number;
  y: number;
  start: { width: number; height: number };
  /** Taille enregistrée au départ (telle quelle, éventuellement hors bornes). */
  from: WidgetSize;
  target: WidgetSize;
  grid: GridMetrics;
}

/**
 * Accueil personnel (#88, maquette `a-light-accueil`, grille « bento ») : salutation, puis des
 * widgets choisis, réorganisés (glisser à la souris, au doigt ou au clavier, dnd-kit) et
 * redimensionnés (poignée du coin au pointeur, Maj + flèches sur la poignée de déplacement). Ne lit que ce qui est déjà en mémoire
 * (pages, métadonnées, tâches), sauf la page du jour : il s'affiche dès le démarrage. Chargé à
 * la demande (`React.lazy`, voir `App.tsx`).
 */
export default function Home() {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const widgets = useHome((s) => s.widgets);
  const sizes = useHome((s) => s.sizes);
  const editing = useHome((s) => s.editing);
  const { setWidgets, setEditing } = useHome.getState();
  const addMenu = useAnchor();

  useEffect(() => {
    if (!useLibrary.getState().loaded) void useLibrary.getState().load();
    // Le mode Personnaliser ne survit pas à la sortie de l'accueil.
    return () => useHome.getState().setEditing(false);
  }, []);

  const date = new Date(now);
  const heading = `${date.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })} · ${date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const name = (id: unknown) => t(`home.widgets.${id as WidgetType}`);
  const position = (id: unknown) => widgets.indexOf(id as WidgetType) + 1;
  const announcements: Announcements = useMemo(
    () => ({
      onDragStart: ({ active }) => t('home.dnd.picked', { name: name(active.id) }),
      onDragOver: ({ active, over }) =>
        over
          ? t('home.dnd.over', {
              name: name(active.id),
              position: position(over.id),
              count: widgets.length,
            })
          : undefined,
      onDragEnd: ({ active, over }) =>
        t('home.dnd.dropped', {
          name: name(active.id),
          position: position(over?.id ?? active.id),
          count: widgets.length,
        }),
      onDragCancel: ({ active }) => t('home.dnd.cancelled', { name: name(active.id) }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, widgets],
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const next = widgets.filter((w) => w !== active.id);
    next.splice(widgets.indexOf(over.id as WidgetType), 0, active.id as WidgetType);
    setWidgets(next);
  };
  const groups = missingByGroup(widgets);
  const showGrid = widgets.length > 0 || editing;

  /* Colonnes à l'écran : la largeur d'un widget ne les dépasse pas (`shownWidth`). */
  const grid = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const read = () => setColumns(gridMetrics(el).columns);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [showGrid]);

  /* Redimensionnement : aperçu de la taille visée pendant le geste, écrite en le lâchant. */
  // Taille visée et place de l'étiquette qui la montre, près du pointeur : le widget peut changer
  // de place en changeant de taille (il passe sous un widget haut), l'étiquette reste en vue.
  const [preview, setPreview] = useState<{
    type: WidgetType;
    size: WidgetSize;
    x: number;
    y: number;
  } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const badge = useRef<HTMLSpanElement>(null);
  // Étiquette à côté du pointeur, de l'autre côté près d'un bord : toujours dans la fenêtre.
  const placeBadge = useCallback((x: number, y: number) => {
    const el = badge.current;
    if (!el) return;
    const gap = 16;
    const left = x + gap + el.offsetWidth > window.innerWidth ? x - gap - el.offsetWidth : x + gap;
    const top =
      y + gap + el.offsetHeight > window.innerHeight ? y - gap - el.offsetHeight : y + gap;
    // Pointeur hors de la fenêtre (geste capturé) : l'étiquette reste au bord.
    el.style.left = `${Math.max(0, Math.min(left, window.innerWidth - el.offsetWidth))}px`;
    el.style.top = `${Math.max(0, Math.min(top, window.innerHeight - el.offsetHeight))}px`;
  }, []);
  const [live, setLive] = useState('');
  const sizeLabel = useCallback(
    (size: WidgetSize) =>
      t('home.size.value', {
        columns: t('home.size.columns', { count: size.w }),
        rows: t('home.size.rows', { count: size.h }),
      }),
    [t],
  );
  const stopGesture = useCallback(() => {
    const g = gesture.current;
    gesture.current = null;
    setPreview(null);
    if (g?.handle.isConnected && g.handle.hasPointerCapture(g.pointerId))
      g.handle.releasePointerCapture(g.pointerId);
    return g;
  }, []);
  const announce = useCallback(
    (type: WidgetType, size: WidgetSize, columns: number) => {
      const shown = clampSize(type, size);
      setLive(
        t('home.size.changed', {
          name: t(`home.widgets.${type}`),
          size: sizeLabel({ ...shown, w: shownWidth(shown, columns) }),
        }),
      );
    },
    [sizeLabel, t],
  );
  /** Fin du geste : la taille visée est écrite (si elle a changé) et annoncée. */
  const finishGesture = useCallback(() => {
    const g = stopGesture();
    if (!g || sameSize(g.target, g.from)) return;
    useHome.getState().setSize(g.type, g.target);
    announce(g.type, g.target, g.grid.columns);
  }, [announce, stopGesture]);
  const cancelGesture = useCallback(() => {
    const g = stopGesture();
    if (g) setLive(t('home.size.cancelled', { name: t(`home.widgets.${g.type}`) }));
  }, [stopGesture, t]);
  const onResizeStart = useCallback((event: ReactPointerEvent<HTMLElement>, type: WidgetType) => {
    const frame = event.currentTarget.closest<HTMLElement>('.widget');
    if (event.button !== 0 || !grid.current || !frame) return;
    event.preventDefault();
    event.stopPropagation();
    // Un geste à la fois : un second doigt sur une autre poignée est ignoré. Un geste dont la
    // poignée a disparu (widget retiré, mode Personnaliser quitté) ne compte plus.
    if (gesture.current?.handle.isConnected) return;
    const rect = frame.getBoundingClientRect();
    const from = storedSize(useHome.getState().sizes, type);
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      type,
      pointerId: event.pointerId,
      handle: event.currentTarget,
      x: event.clientX,
      y: event.clientY,
      start: { width: rect.width, height: rect.height },
      from,
      target: from,
      grid: gridMetrics(grid.current),
    };
    setPreview({ type, size: from, x: event.clientX, y: event.clientY });
  }, []);
  const onResizeMove = useCallback(
    (event: ReactPointerEvent) => {
      const g = gesture.current;
      if (!g || event.pointerId !== g.pointerId) return;
      // Bouton lâché sans que `pointerup` arrive (hors de la fenêtre) : le geste se termine.
      if (event.pointerType === 'mouse' && event.buttons === 0) return finishGesture();
      const target = sizeFromDrag(
        g.type,
        g.from,
        g.start,
        { x: event.clientX - g.x, y: event.clientY - g.y },
        g.grid,
      );
      // Un rendu seulement quand la case visée change, pas à chaque pixel : entre deux, l'étiquette
      // suit le pointeur par son style.
      if (sameSize(target, g.target)) {
        placeBadge(event.clientX, event.clientY);
        return;
      }
      g.target = target;
      setPreview({ type: g.type, size: target, x: event.clientX, y: event.clientY });
    },
    [finishGesture, placeBadge],
  );
  const onResizeEnd = useCallback(
    (event: ReactPointerEvent) => {
      if (gesture.current && event.pointerId === gesture.current.pointerId) finishGesture();
    },
    [finishGesture],
  );
  // Capture perdue sans `pointerup` (geste interrompu par le système) : annulé.
  const onResizeLost = useCallback(
    (event: ReactPointerEvent) => {
      if (gesture.current && event.pointerId === gesture.current.pointerId) cancelGesture();
    },
    [cancelGesture],
  );
  useLayoutEffect(() => {
    if (preview) placeBadge(preview.x, preview.y);
  }, [preview, placeBadge]);
  // Un geste dont le widget n'est plus là ou dont la poignée a disparu (mode Personnaliser quitté)
  // n'a plus d'aperçu : la grille reprend les tailles enregistrées, sans étiquette.
  // Astuce React : un état se corrige pendant le rendu quand ce qu'il suppose ne tient plus ; la
  // poignée démontée ne recevra pas `pointerup`, et le geste suivant repart de zéro.
  if (preview && (!editing || !widgets.includes(preview.type))) setPreview(null);
  const shownPreview = preview && editing && widgets.includes(preview.type) ? preview : null;
  // Échap annule le geste, où que soit le focus, avant tout autre usage de la touche.
  const resizing = shownPreview !== null;
  useEffect(() => {
    if (!resizing) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelGesture();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [resizing, cancelGesture]);
  /**
   * Maj + flèches sur la poignée de déplacement d'un widget : sa taille, d'un pas, comme sur la
   * page Tableau de bord (Maj + flèches sur le widget). Annoncé seulement s'il change.
   */
  const onResizeKey = useCallback(
    (event: KeyboardEvent, type: WidgetType) => {
      const stored = storedSize(useHome.getState().sizes, type);
      const next = sizeFromKey(type, stored, event.key, columns);
      if (!next) return;
      event.preventDefault();
      // Écran étroit : la taille ne s'y voit pas (une colonne, deux rangées au plus) ; rien ne
      // change, et l'annonce dit pourquoi.
      if (isNarrowScreen()) return setLive(t('home.size.narrow'));
      if (sameSize(next, stored)) return;
      useHome.getState().setSize(type, next);
      // Le widget peut changer de place sur la grille : la poignée (qui a le focus) reste en vue.
      const handle = event.currentTarget as HTMLElement;
      requestAnimationFrame(() => handle.scrollIntoView?.({ block: 'nearest' }));
      announce(type, next, columns);
    },
    [announce, columns, t],
  );

  /* Sélecteur : placé pour rester sur la surface de contenu (pas sur le panneau de droite). */
  const [addPlacement, setAddPlacement] = useState<'bottom-start' | 'bottom-end'>('bottom-start');
  const openAdd = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const tile = event.currentTarget.getBoundingClientRect();
    const surface = (event.currentTarget.closest('.main') ?? document.body).getBoundingClientRect();
    setAddPlacement(tile.left + ADD_MENU_WIDTH > surface.right ? 'bottom-end' : 'bottom-start');
    addMenu.toggle(event);
  };

  return (
    <div className="home" id="home-scroll">
      <header className="home-head">
        <div>
          <p className="home-date">{heading}</p>
          <h1>{t(`home.greeting.${greetingOf(date.getHours())}`)}</h1>
        </div>
        <span className="spacer" />
        <button
          type="button"
          className={`btn${editing ? ' on' : ''}`}
          aria-pressed={editing}
          onClick={() => setEditing(!editing)}
        >
          <Settings2 size={15} aria-hidden /> {editing ? t('home.done') : t('home.customize')}
        </button>
        <button type="button" className="btn primary" onClick={() => void openDailyPage()}>
          <Pencil size={15} aria-hidden /> {t('home.dailyPage')}
        </button>
      </header>

      {!showGrid ? (
        <EmptyState kind="start" title={t('home.empty')} hint={t('home.emptyHint')} />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{
            announcements,
            screenReaderInstructions: { draggable: t('home.dnd.instructions') },
          }}
        >
          <SortableContext items={widgets} strategy={rectSortingStrategy}>
            <div
              ref={grid}
              className={`home-grid${editing ? ' editing' : ''}${resizing ? ' resizing' : ''}`}
            >
              {widgets.map((type) => {
                const size =
                  shownPreview?.type === type
                    ? clampSize(type, shownPreview.size)
                    : sizeOf(sizes, type);
                return (
                  <WidgetFrame
                    key={type}
                    type={type}
                    editing={editing}
                    width={shownWidth(size, columns)}
                    height={size.h}
                    sizing={shownPreview?.type === type}
                    onResizeStart={onResizeStart}
                    onResizeMove={onResizeMove}
                    onResizeEnd={onResizeEnd}
                    onResizeCancel={cancelGesture}
                    onResizeLost={onResizeLost}
                    onResizeKey={onResizeKey}
                  >
                    {WIDGETS[type]}
                  </WidgetFrame>
                );
              })}
              {editing && groups.length > 0 && (
                <>
                  <button
                    type="button"
                    className="widget widget-add"
                    aria-haspopup="menu"
                    aria-expanded={!!addMenu.anchor}
                    onClick={openAdd}
                  >
                    <Plus size={20} aria-hidden /> {t('home.add')}
                  </button>
                  <Popover
                    anchor={addMenu.anchor}
                    onClose={addMenu.close}
                    placement={addPlacement}
                    className="home-add-menu"
                  >
                    <MenuList label={t('home.add')} onClose={addMenu.close}>
                      {groups.map(([group, types]) => (
                        // Dans un menu, un groupe est un `role="group"` nommé ; son titre visible
                        // est masqué aux lecteurs d'écran (le nom du groupe le dit déjà).
                        <div
                          key={group}
                          role="group"
                          className="home-add-group"
                          aria-label={t(`home.groups.${group}`)}
                        >
                          <p className="panel-heading" aria-hidden>
                            {t(`home.groups.${group}`)}
                          </p>
                          {types.map((type) => (
                            <button
                              key={type}
                              type="button"
                              role="menuitem"
                              className="menu-item panel-action"
                              onClick={() => {
                                setWidgets([...widgets, type]);
                                addMenu.close();
                              }}
                            >
                              <span className="panel-action-icon" aria-hidden>
                                <WidgetIcon type={type} />
                              </span>
                              <span className="panel-action-text">
                                <strong>{t(`home.widgets.${type}`)}</strong>
                                <span>{t(`home.descriptions.${type}`)}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      ))}
                    </MenuList>
                  </Popover>
                </>
              )}
            </div>
          </SortableContext>
        </DndContext>
      )}
      {shownPreview &&
        createPortal(
          <span ref={badge} className="widget-size" aria-hidden>
            {sizeLabel(shownSize(clampSize(shownPreview.type, shownPreview.size), columns))}
          </span>,
          document.body,
        )}
      <div className="sr-only home-live" role="status" aria-live="polite">
        {live}
      </div>
    </div>
  );
}

/**
 * Cadre d'un widget : titre et, en mode Personnaliser, poignée de déplacement, bouton Retirer et
 * poignée de taille (coin inférieur droit). Chaque widget mesure
 * lui-même ce qui tient dans sa zone (`useFit`).
 */
const WidgetFrame = memo(function WidgetFrame({
  type,
  editing,
  width,
  height,
  sizing,
  onResizeStart,
  onResizeMove,
  onResizeEnd,
  onResizeCancel,
  onResizeLost,
  onResizeKey,
  children,
}: {
  type: WidgetType;
  editing: boolean;
  width: number;
  height: number;
  /** Geste de redimensionnement en cours sur ce widget. */
  sizing: boolean;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>, type: WidgetType) => void;
  onResizeMove: (event: ReactPointerEvent) => void;
  onResizeEnd: (event: ReactPointerEvent) => void;
  onResizeCancel: () => void;
  onResizeLost: (event: ReactPointerEvent) => void;
  onResizeKey: (event: KeyboardEvent, type: WidgetType) => void;
  children: ReactNode;
}) {
  const t = useT();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: type, disabled: !editing });
  const title = t(`home.widgets.${type}`);
  const remove = () =>
    useHome.getState().setWidgets(useHome.getState().widgets.filter((w) => w !== type));
  return (
    <section
      ref={setNodeRef}
      className={`widget widget-${type}${isDragging ? ' dragging' : ''}${sizing ? ' sizing' : ''}`}
      data-h={height}
      style={
        {
          transform: CSS.Translate.toString(transform),
          transition,
          '--span-w': width,
          '--span-h': height,
        } as CSSProperties
      }
      aria-labelledby={`widget-${type}`}
    >
      <header className="widget-head">
        <h2 id={`widget-${type}`}>{title}</h2>
        {editing && (
          <span className="widget-tools">
            <button
              ref={setActivatorNodeRef}
              type="button"
              className="icon-btn widget-handle"
              aria-label={t('home.handle', { name: title })}
              aria-keyshortcuts={HANDLE_KEYS}
              data-tip={t('home.handleTip')}
              {...attributes}
              {...listeners}
              onKeyDown={(event) => {
                // Maj + flèches : la taille (pas pendant un déplacement au clavier, où les
                // flèches appartiennent à dnd-kit) ; le reste va à dnd-kit (Espace, Entrée).
                if (event.shiftKey && SIZE_KEYS[event.key] && !isDragging)
                  return onResizeKey(event, type);
                listeners?.onKeyDown?.(event);
              }}
            >
              <GripVertical size={16} aria-hidden />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('home.remove', { name: title })}
              onClick={remove}
            >
              <X size={16} aria-hidden />
            </button>
          </span>
        )}
      </header>
      {/*
        En mode Personnaliser, on range les widgets, on ne s'en sert pas : leur contenu est inerte
        (ni clic ni focus). La poignée du coin ne recouvre ainsi aucune commande (« Actualiser » de
        Jira, un livre des récents), et aucun contenu n'est raccourci pour lui faire place.
      */}
      <div className="widget-body" inert={editing}>
        {children}
      </div>
      {editing && (
        // Poignée du pointeur seulement, comme sur la page Tableau de bord : au clavier, la
        // taille se règle par Maj + flèches sur la poignée de déplacement.
        <span
          className="widget-resize"
          role="presentation"
          data-tip={t('home.resize', { name: title })}
          onPointerDown={(e) => onResizeStart(e, type)}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          onPointerCancel={onResizeCancel}
          onLostPointerCapture={onResizeLost}
        >
          <MoveDiagonal2 size={14} aria-hidden />
        </span>
      )}
    </section>
  );
});
