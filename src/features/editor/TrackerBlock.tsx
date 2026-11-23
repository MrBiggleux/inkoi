import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import {
  Annoyed,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Frown,
  Laugh,
  Meh,
  Plus,
  Repeat,
  Smile,
  SmilePlus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { dayDate, dayKey } from '@/features/journal/model';
import {
  cellValue,
  LABEL_MAX,
  MAX_ROWS,
  monthDays,
  moodAverage,
  moveCell,
  nextValue,
  readTracker,
  renamedRow,
  rowCount,
  withCells,
  withMonth,
  withoutRow,
  withRow,
  type Tracker,
} from '@/features/journal/trackers';
import { useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import './tracker.css';

const MOOD_ICONS = { 1: Frown, 2: Annoyed, 3: Meh, 4: Smile, 5: Laugh } as const;
const KIND_ICONS = { habit: Repeat, mood: SmilePlus, reading: BookOpen } as const;

/** Tracé en cours au doigt, au stylet ou à la souris : une ligne, une valeur, des jours. */
interface Stroke {
  row: string;
  value: number;
  days: Set<string>;
}

/**
 * Grille de suivi (#115) : habitudes, humeur ou lecture sur un mois. Cocher au clavier (flèches,
 * Espace, chiffres pour l'humeur), d'un clic, du doigt ou au stylet (en glissant sur plusieurs
 * jours) écrit la même donnée : les attributs du bloc, synchronisés avec la page.
 */
function TrackerView({ node, updateAttributes, selected, editor }: NodeViewProps) {
  const t = useT();
  const locale = useLocale();
  const today = dayKey(new Date(useNow()));
  const tracker = useMemo(() => readTracker(node.attrs), [node.attrs]);
  const editable = editor.isEditable;
  const days = useMemo(() => monthDays(tracker.month), [tracker.month]);
  const save = (next: Tracker) =>
    updateAttributes({
      kind: next.kind,
      title: next.title,
      month: next.month,
      rows: next.rows,
      marks: next.marks,
    });

  // Case active (une seule dans l'ordre de tabulation, grille WAI-ARIA).
  const [focus, setFocus] = useState(() => ({
    row: 0,
    col: Math.max(0, days.indexOf(today)),
  }));
  const at = {
    row: Math.min(focus.row, tracker.rows.length - 1),
    col: Math.min(focus.col, days.length - 1),
  };
  const grid = useRef<HTMLDivElement>(null);
  // Astuce React : une ref pour l'intention « donner le focus après le rendu », consommée par un
  // effet sans dépendances ; elle ne provoque pas de rendu de plus.
  const pendingFocus = useRef(false);
  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    grid.current?.querySelector<HTMLElement>('[data-day][tabindex="0"]')?.focus();
  });

  // Tracé en cours : affiché tout de suite, écrit d'un coup au lâcher (une seule modification).
  const stroke = useRef<Stroke | null>(null);
  const [preview, setPreview] = useState<Stroke | null>(null);
  const shown = (row: string, day: string) =>
    preview && preview.row === row && preview.days.has(day)
      ? preview.value
      : cellValue(tracker, row, day);

  const cellAt = (x: number, y: number) =>
    (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-day]');

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!editable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-day]');
    if (!cell) return;
    const row = cell.dataset.row!;
    const day = cell.dataset.day!;
    // Pas de sélection de texte ni de glisser de l'éditeur ; la case reçoit le focus clavier.
    e.preventDefault();
    cell.focus({ preventScroll: true });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointeur déjà relâché : le tracé se limite à cette case.
    }
    const next: Stroke = {
      row,
      value: nextValue(tracker.kind, cellValue(tracker, row, day)),
      days: new Set([day]),
    };
    stroke.current = next;
    setPreview(next);
    setFocus({ row: tracker.rows.findIndex((r) => r.id === row), col: days.indexOf(day) });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const current = stroke.current;
    if (!current) return;
    const cell = cellAt(e.clientX, e.clientY);
    const day = cell?.dataset.row === current.row ? cell.dataset.day : undefined;
    if (!day || current.days.has(day)) return;
    current.days.add(day);
    setPreview({ ...current, days: new Set(current.days) });
  };
  const onPointerUp = () => {
    const current = stroke.current;
    stroke.current = null;
    setPreview(null);
    if (current) save(withCells(tracker, current.row, [...current.days], current.value));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const row = tracker.rows[at.row];
    if (!row) return;
    const day = days[at.col];
    const moved = moveCell(at, e.key, tracker.rows.length, days.length);
    let value: number | null = null;
    if (e.key === ' ' || e.key === 'Enter')
      value = nextValue(tracker.kind, cellValue(tracker, row.id, day));
    else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === '0') value = 0;
    else if (tracker.kind === 'mood' && /^[1-5]$/.test(e.key)) value = Number(e.key);
    if (!moved && value === null) return;
    e.preventDefault();
    if (moved) {
      setFocus(moved);
      pendingFocus.current = true;
    } else if (editable && value !== null) save(withCells(tracker, row.id, [day], value));
  };

  const Icon = KIND_ICONS[tracker.kind];
  const month = dayDate(`${tracker.month}-01`).toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
  });
  const dayLabel = (day: string) =>
    dayDate(day).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const stateLabel = (value: number) =>
    tracker.kind === 'mood'
      ? value
        ? t(`journal.mood.m${value as 1 | 2 | 3 | 4 | 5}`)
        : t('editor.tracker.empty')
      : value
        ? t('editor.tracker.done')
        : t('editor.tracker.notDone');
  const rowName = (label: string) => label || t(`editor.tracker.rowPlaceholder.${tracker.kind}`);

  return (
    <NodeViewWrapper
      className={`tracker-block${selected ? ' selected' : ''}`}
      data-tracker={tracker.kind}
    >
      <div className="tracker-head" contentEditable={false}>
        <Icon size={16} aria-hidden className="tracker-icon" />
        <input
          className="tracker-title"
          value={tracker.title}
          maxLength={LABEL_MAX}
          readOnly={!editable}
          placeholder={t(`editor.tracker.titlePlaceholder.${tracker.kind}`)}
          aria-label={t('editor.tracker.title')}
          onChange={(e) => save({ ...tracker, title: e.target.value })}
        />
        <span className="tracker-month">
          <button
            type="button"
            className="icon-btn"
            aria-label={t('journal.previousMonth')}
            onClick={() => save(withMonth(tracker, -1))}
            disabled={!editable}
          >
            <ChevronLeft size={15} aria-hidden />
          </button>
          <span aria-live="polite">{month}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('journal.nextMonth')}
            onClick={() => save(withMonth(tracker, 1))}
            disabled={!editable}
          >
            <ChevronRight size={15} aria-hidden />
          </button>
        </span>
      </div>
      <div className="tracker-scroll" contentEditable={false}>
        <div
          ref={grid}
          className="tracker-grid"
          role="grid"
          aria-label={tracker.title || t(`editor.tracker.titlePlaceholder.${tracker.kind}`)}
          aria-readonly={!editable}
          style={{ ['--tracker-days' as string]: days.length }}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div role="row" className="tracker-row tracker-days">
            <span role="columnheader" className="tracker-label" />
            {days.map((day) => (
              <span
                key={day}
                role="columnheader"
                className={`tracker-day${day === today ? ' today' : ''}${[0, 6].includes(dayDate(day).getDay()) ? ' weekend' : ''}`}
                aria-label={dayLabel(day)}
              >
                {Number(day.slice(8))}
              </span>
            ))}
            <span role="columnheader" className="tracker-total">
              {tracker.kind === 'mood' ? t('editor.tracker.average') : t('editor.tracker.total')}
            </span>
          </div>
          {tracker.rows.map((row, r) => {
            const average = tracker.kind === 'mood' ? moodAverage(tracker, row.id) : null;
            return (
              <div role="row" className="tracker-row" key={row.id}>
                <span role="rowheader" className="tracker-label">
                  {tracker.kind === 'mood' ? (
                    <span className="tracker-name">{t('journal.mood.label')}</span>
                  ) : (
                    <>
                      <input
                        value={row.label}
                        maxLength={LABEL_MAX}
                        readOnly={!editable}
                        placeholder={rowName('')}
                        title={row.label || undefined}
                        aria-label={t('editor.tracker.rowName')}
                        onChange={(e) => save(renamedRow(tracker, row.id, e.target.value))}
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                      {editable && (
                        <button
                          type="button"
                          className="tracker-remove"
                          aria-label={t('editor.tracker.removeRow', { name: rowName(row.label) })}
                          title={t('editor.tracker.removeRow', { name: rowName(row.label) })}
                          onClick={() => save(withoutRow(tracker, row.id))}
                        >
                          <X size={13} aria-hidden />
                        </button>
                      )}
                    </>
                  )}
                </span>
                {days.map((day, c) => {
                  const value = shown(row.id, day);
                  const MoodIcon =
                    tracker.kind === 'mood' && value
                      ? MOOD_ICONS[value as keyof typeof MOOD_ICONS]
                      : null;
                  return (
                    <span
                      key={day}
                      role="gridcell"
                      className={`tracker-cell${value ? ' filled' : ''}${day === today ? ' today' : ''}`}
                      data-row={row.id}
                      data-day={day}
                      data-value={value || undefined}
                      tabIndex={r === at.row && c === at.col ? 0 : -1}
                      aria-label={t('editor.tracker.cell', {
                        row: rowName(row.label),
                        day: dayLabel(day),
                        state: stateLabel(value),
                      })}
                      onFocus={() => setFocus({ row: r, col: c })}
                    >
                      {MoodIcon ? (
                        <MoodIcon size={14} aria-hidden />
                      ) : value ? (
                        <Check size={13} aria-hidden />
                      ) : null}
                    </span>
                  );
                })}
                <span className="tracker-total">
                  {tracker.kind === 'mood'
                    ? (average?.toLocaleString(locale) ?? '–')
                    : `${rowCount(tracker, row.id)}/${days.length}`}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {editable && tracker.kind !== 'mood' && tracker.rows.length < MAX_ROWS && (
        <button
          type="button"
          className="btn ghost tracker-add"
          contentEditable={false}
          onClick={() => save(withRow(tracker))}
        >
          <Plus size={14} aria-hidden /> {t(`editor.tracker.addRow.${tracker.kind}`)}
        </button>
      )}
    </NodeViewWrapper>
  );
}

/** Bloc « Suivi » : une grille du mois, enregistrée dans ses attributs. */
export const TrackerBlock = Node.create({
  name: 'tracker',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    // Attributs objets : gardés tels quels dans le JSON et dans Yjs (cartes imbriquées).
    return {
      kind: { default: 'habit' },
      title: { default: '' },
      month: { default: null },
      rows: { default: [] },
      marks: { default: {} },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-tracker]',
        getAttrs: (el) => {
          try {
            return JSON.parse((el as HTMLElement).getAttribute('data-state') ?? '{}');
          } catch {
            return {};
          }
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    // Copier-coller : la grille voyage dans un attribut, le titre reste lisible.
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-tracker': node.attrs.kind,
        'data-state': JSON.stringify(node.attrs),
      }),
      String(node.attrs.title ?? ''),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TrackerView, {
      // Les cases, les champs et le tracé gardent leurs touches et leurs pointeurs.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});
