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
import { GripVertical, Pencil, Plus, Settings2, X } from 'lucide-react';
import { useEffect, useMemo, type ReactNode } from 'react';
import { EmptyState } from '@/components/Illustration';
import { Popover, useAnchor } from '@/components/Popover';
import { useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import { useHome, openDailyPage } from '@/store/home';
import { useLibrary } from '@/store/library';
import { greetingOf, missingWidgets, TALL_WIDGETS, type WidgetType } from './model';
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

const WIDGETS: Record<WidgetType, () => ReactNode> = {
  today: () => <TodayWidget />,
  quote: () => <QuoteWidget />,
  tasks: () => <TasksWidget />,
  recents: () => <RecentsWidget />,
  pinned: () => <PinnedWidget />,
  jira: () => <JiraWidget />,
  onThisDay: () => <OnThisDayWidget />,
  writing: () => <WritingWidget />,
};

/**
 * Accueil personnel (#88, maquette `a-light-accueil`, grille « bento ») : salutation, puis des
 * widgets choisis et réorganisés (glisser à la souris, au doigt ou au clavier, dnd-kit). Ne lit
 * que ce qui est déjà en mémoire (pages, métadonnées, tâches), sauf la page du jour : il
 * s'affiche dès le démarrage. Chargé à la demande (`React.lazy`, voir `App.tsx`).
 */
export default function Home() {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const widgets = useHome((s) => s.widgets);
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
  const missing = missingWidgets(widgets);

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

      {widgets.length === 0 && !editing ? (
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
            <div className={`home-grid${editing ? ' editing' : ''}`}>
              {widgets.map((type) => (
                <WidgetFrame key={type} type={type} editing={editing}>
                  {WIDGETS[type]()}
                </WidgetFrame>
              ))}
              {editing && missing.length > 0 && (
                <>
                  <button type="button" className="widget widget-add" onClick={addMenu.toggle}>
                    <Plus size={20} aria-hidden /> {t('home.add')}
                  </button>
                  <Popover
                    anchor={addMenu.anchor}
                    onClose={addMenu.close}
                    className="home-add-menu"
                  >
                    {missing.map((type) => (
                      <button
                        key={type}
                        type="button"
                        className="menu-item"
                        onClick={() => {
                          setWidgets([...widgets, type]);
                          addMenu.close();
                        }}
                      >
                        {t(`home.widgets.${type}`)}
                      </button>
                    ))}
                  </Popover>
                </>
              )}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

/** Cadre d'un widget : titre, et en mode Personnaliser, poignée et bouton Retirer. */
function WidgetFrame({
  type,
  editing,
  children,
}: {
  type: WidgetType;
  editing: boolean;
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
      className={`widget widget-${type}${TALL_WIDGETS.includes(type) ? ' tall' : ''}${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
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
              {...attributes}
              {...listeners}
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
      <div className="widget-body">{children}</div>
    </section>
  );
}
