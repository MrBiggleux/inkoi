import type { Editor } from '@tiptap/core';
import { TaskItem } from '@tiptap/extension-list';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { Bell, CalendarDays, Flag, Repeat, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import { Select } from '@/bestiaire/Select';
import { Popover } from '@/components/Popover';
import { REMINDER_LABELS } from '@/features/database/DatePicker';
import type { ReminderOffset } from '@/features/database/model';
import { currentLocale, t as translate, useT } from '@/i18n';
import { uid } from '@/lib/id';
import { formatNaturalDate } from '@/lib/naturalDate';
import { TASK_PRIORITIES, TASK_REPEATS, type TaskPriority, type TaskRepeat } from '@/lib/tasks';
import { isoDate } from '@/lib/time';
import {
  EMPTY_DETAILS,
  hasDetails,
  readTaskDetails,
  reminderIn,
  rolledOver,
  type TaskDetails,
} from './taskDetails';

/**
 * Tâches enrichies : la case à cocher porte ses détails (échéance, heure, rappel, répétition,
 * priorité, indicateur) dans ses attributs. Une ligne discrète les montre sous le texte de la
 * tâche, comme dans Craft ; un clic dessus, le bouton qui apparaît au survol ou le raccourci
 * `taskDetails` ouvrent la fenêtre de détails. Les tâches datées rejoignent le panneau Tâches
 * (`propertyId: 'task'`, extraction commune `src/lib/tasks.ts` et cœur Rust).
 *
 * Astuce React : la ligne de détails n'est pas un composant React mais une « décoration »
 * ProseMirror (du DOM ajouté à l'affichage, hors du document) ; seule la fenêtre est en React.
 * Les deux communiquent par un petit store Zustand, comme un service partagé d'Angular.
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    taskDetails: {
      /** Ouvre la fenêtre de détails de la tâche sous le curseur. */
      openTaskDetails: () => ReturnType;
    };
  }
}

// --- Fenêtre ouverte ----------------------------------------------------------------------------

interface TaskDetailsUi {
  editor: Editor | null;
  id: string | null;
  anchor: HTMLElement | null;
  open: (editor: Editor, id: string, anchor: HTMLElement) => void;
  close: () => void;
}

export const useTaskDetailsUi = create<TaskDetailsUi>((set) => ({
  editor: null,
  id: null,
  anchor: null,
  open: (editor, id, anchor) => set({ editor, id, anchor }),
  close: () => set({ editor: null, id: null, anchor: null }),
}));

/** Position de la tâche d'identifiant `id`, ou `null` si elle n'existe plus. */
function findTask(doc: PMNode, id: string): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'taskItem' && node.attrs.id === id) {
      found = { node, pos };
      return false;
    }
    return !node.isTextblock;
  });
  return found;
}

/**
 * Ouvre la fenêtre pour la tâche à `pos` ; une tâche sans identifiant en reçoit un (elle est
 * ensuite retrouvée par lui, même si le document bouge entre-temps).
 */
function openAt(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== 'taskItem' || !editor.isEditable) return;
  let id = node.attrs.id as string | null;
  if (!id) {
    id = uid();
    editor.view.dispatch(
      editor.state.tr
        .setNodeMarkup(pos, undefined, { ...node.attrs, id })
        .setMeta('addToHistory', false),
    );
  }
  const dom = editor.view.nodeDOM(pos);
  const anchor =
    (dom instanceof HTMLElement && dom.querySelector<HTMLElement>(':scope > div')) ||
    (dom instanceof HTMLElement ? dom : null);
  if (anchor) useTaskDetailsUi.getState().open(editor, id, anchor);
}

// --- Ligne de détails (décorations) -------------------------------------------------------------

/** Icônes de lucide (licence ISC), en DOM simple pour les décorations. */
const ICONS = {
  calendar:
    '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  repeat:
    '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
  high: '<path d="m17 11-5-5-5 5"/><path d="m17 18-5-5-5 5"/>',
  medium: '<path d="m18 15-6-6-6 6"/>',
  low: '<path d="m6 9 6 6 6-6"/>',
} as const;

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    width: '12',
    height: '12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(k, v);
  // Tracés constants, jamais de texte de l'utilisateur.
  svg.innerHTML = ICONS[name];
  return svg;
}

/** Moment d'un rappel, en clair (« demain à 09:00 », « 15 minutes avant »). */
export function reminderText(reminder: string): string {
  if (reminder.startsWith('at:'))
    return formatNaturalDate({ date: reminder.slice(3, 13), time: reminder.slice(14, 19) });
  return REMINDER_LABELS[reminder as ReminderOffset] ?? '';
}

/** Échéance passée, aujourd'hui ou à venir (couleur de la puce). */
function dueState(d: TaskDetails, checked: boolean, now = new Date()): string {
  if (!d.due || checked) return '';
  const today = isoDate(now);
  if (d.due < today) return 'overdue';
  if (d.due > today) return '';
  if (
    d.time &&
    d.time <
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  )
    return 'overdue';
  return 'today';
}

function chip(cls: string, name: keyof typeof ICONS, text: string, label = text) {
  const span = document.createElement('span');
  span.className = `task-meta-chip ${cls}`;
  span.title = label;
  span.append(icon(name));
  if (text) span.append(document.createTextNode(text));
  return span;
}

/** Tâche autour d'une décoration (sa position bouge avec le document). */
function openAround(editor: Editor, widgetPos: number | undefined) {
  if (widgetPos === undefined) return;
  const $pos = editor.state.doc.resolve(widgetPos);
  for (let depth = $pos.depth; depth > 0; depth--)
    if ($pos.node(depth).type.name === 'taskItem') return openAt(editor, $pos.before(depth));
}

/** Ligne affichée sous le texte d'une tâche : un bouton qui ouvre la fenêtre de détails. */
function metaLine(
  editor: Editor,
  d: TaskDetails,
  checked: boolean,
  getPos: () => number | undefined,
) {
  const line = document.createElement('button');
  line.type = 'button';
  line.className = 'task-meta';
  line.contentEditable = 'false';
  line.tabIndex = -1;
  const parts: string[] = [];
  if (d.due) {
    const text = formatNaturalDate({ date: d.due, time: d.time });
    const state = dueState(d, checked);
    line.append(chip(`due ${state}`, 'calendar', text));
    parts.push(text);
  }
  if (d.repeat) {
    const text = translate(`editor.taskDetails.repeats.${d.repeat}`);
    line.append(chip('repeat', 'repeat', '', text));
    parts.push(text);
  }
  if (d.reminder !== 'none') {
    const text = reminderText(d.reminder);
    line.append(chip('reminder', 'bell', d.reminder.startsWith('at:') ? text : '', text));
    parts.push(translate('editor.taskDetails.reminderAt', { when: text }));
  }
  if (d.priority) {
    const text = translate(`editor.taskDetails.priorities.${d.priority}`);
    const label = translate('editor.taskDetails.priorityOf', { priority: text });
    const el = chip('priority', d.priority, text, label);
    el.dataset.priority = d.priority;
    line.append(el);
    parts.push(label);
  }
  if (d.flagged) {
    const text = translate('editor.taskDetails.flagged');
    line.append(chip('flag', 'flag', '', text));
    parts.push(text);
  }
  line.setAttribute(
    'aria-label',
    translate('editor.taskDetails.meta', { details: parts.join(', ') }),
  );
  line.addEventListener('mousedown', (e) => e.preventDefault());
  line.addEventListener('click', () => openAround(editor, getPos()));
  return line;
}

/** Bouton du survol, pour une tâche sans détails. */
function addButton(editor: Editor, getPos: () => number | undefined) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'task-meta-add';
  button.contentEditable = 'false';
  button.tabIndex = -1;
  button.title = translate('editor.taskDetails.add');
  button.setAttribute('aria-label', translate('editor.taskDetails.add'));
  button.append(icon('calendar'));
  button.addEventListener('mousedown', (e) => e.preventDefault());
  button.addEventListener('click', () => openAround(editor, getPos()));
  return button;
}

function decorations(editor: Editor, doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  const day = isoDate(new Date());
  doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return !node.isTextblock;
    const first = node.firstChild;
    if (!first?.isTextblock) return true;
    const d = readTaskDetails(node.attrs);
    const checked = node.attrs.checked === true;
    if (hasDetails(d)) {
      // Entre le paragraphe de la tâche et ses sous-tâches : la ligne reste sous son texte.
      const key = `task-meta:${JSON.stringify(d)}:${checked}:${day}:${currentLocale()}`;
      decos.push(
        Decoration.widget(
          pos + 1 + first.nodeSize,
          (_view, getPos) => metaLine(editor, d, checked, getPos),
          {
            key,
            side: -1,
            ignoreSelection: true,
          },
        ),
      );
    } else if (editor.isEditable) {
      decos.push(
        Decoration.widget(pos + first.nodeSize, (_view, getPos) => addButton(editor, getPos), {
          key: `task-add:${currentLocale()}`,
          side: 1,
          ignoreSelection: true,
        }),
      );
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

const metaKey = new PluginKey<DecorationSet>('taskDetailsMeta');
const rollKey = new PluginKey('taskDetailsRoll');

/** Tâches cochées dans cette transaction, avec leur position (identifiant → position). */
function checkedRepeats(doc: PMNode): Map<string, { node: PMNode; pos: number }> {
  const found = new Map<string, { node: PMNode; pos: number }>();
  doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return !node.isTextblock;
    if (node.attrs.checked === true && node.attrs.repeat && node.attrs.due && node.attrs.id)
      found.set(node.attrs.id as string, { node, pos });
    return true;
  });
  return found;
}

// --- Extension ----------------------------------------------------------------------------------

/** Attribut gardé dans le document, absent du HTML s'il est vide, jamais recopié par Entrée. */
const attr = (name: string, read: (v: string) => unknown = (v) => v) => ({
  default: name === 'flagged' ? false : name === 'reminder' ? 'none' : null,
  keepOnSplit: false,
  parseHTML: (el: HTMLElement) => {
    const v = el.getAttribute(`data-${name}`);
    return v === null ? undefined : read(v);
  },
  renderHTML: (attrs: Record<string, unknown>) =>
    attrs[name] === null || attrs[name] === false || attrs[name] === 'none'
      ? {}
      : { [`data-${name}`]: String(attrs[name]) },
});

export const RichTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      id: attr('id'),
      due: attr('due'),
      time: attr('time'),
      reminder: attr('reminder'),
      repeat: attr('repeat'),
      priority: attr('priority'),
      flagged: attr('flagged', (v) => v === 'true'),
    };
  },

  addCommands() {
    return {
      ...this.parent?.(),
      openTaskDetails:
        () =>
        ({ editor, state }) => {
          const { $from } = state.selection;
          for (let depth = $from.depth; depth > 0; depth--) {
            if ($from.node(depth).type.name === 'taskItem') {
              // Après la transaction en cours : la fenêtre peut en lancer une (identifiant).
              const pos = $from.before(depth);
              queueMicrotask(() => openAt(editor, pos));
              return true;
            }
          }
          return false;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      // Raccourci nommé `taskDetails` (`lib/shortcuts.ts`).
      'Mod-Alt-t': () => this.editor.commands.openTaskDetails(),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      ...(this.parent?.() ?? []),
      new Plugin<DecorationSet>({
        key: metaKey,
        state: {
          init: (_, state) => decorations(editor, state.doc),
          apply: (tr, old, _prev, state) =>
            tr.docChanged || tr.getMeta(metaKey) ? decorations(editor, state.doc) : old,
        },
        props: { decorations: (state) => metaKey.getState(state) },
      }),
      // Tâche répétée cochée : elle reste ouverte et passe à l'échéance suivante. Les
      // changements venus d'un autre appareil (Yjs) sont déjà passés par là.
      new Plugin({
        key: rollKey,
        appendTransaction: (trs, oldState, newState) => {
          if (!trs.some((tr) => tr.docChanged && !tr.getMeta(ySyncPluginKey))) return null;
          const now = checkedRepeats(newState.doc);
          if (!now.size) return null;
          const before = checkedRepeats(oldState.doc);
          let tr = null;
          for (const [id, { node, pos }] of now) {
            if (before.has(id)) continue;
            const roll = rolledOver(readTaskDetails(node.attrs));
            if (!roll) continue;
            tr ??= newState.tr;
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...roll, checked: false });
          }
          return tr;
        },
      }),
    ];
  },
});

/** Redessine les lignes de détails (langue changée). */
export function refreshTaskMeta(editor: Editor) {
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(metaKey, true));
}

// --- Fenêtre de détails -------------------------------------------------------------------------

type ReminderChoice =
  'none' | Exclude<ReminderOffset, 'none' | `at:${string}`> | 'in1h' | 'in4h' | 'custom';

const shiftDay = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoDate(d);
};

/** Fenêtre de détails de la tâche ouverte, montée une fois par éditeur. */
export function TaskDetailsHost({ editor }: { editor: Editor }) {
  const t = useT();
  const ui = useTaskDetailsUi();
  const open = ui.editor === editor && ui.id !== null;
  const [, rerender] = useState(0);

  // Langue changée (`t` change) : les lignes de détails se redessinent.
  useEffect(() => {
    refreshTaskMeta(editor);
  }, [editor, t]);

  // Suit le document : une modification (ici ou ailleurs) relit les détails.
  useEffect(() => {
    if (!open) return;
    const onUpdate = () => rerender((n) => n + 1);
    editor.on('transaction', onUpdate);
    return () => {
      editor.off('transaction', onUpdate);
    };
  }, [editor, open]);

  const close = useCallback(() => {
    const { id } = useTaskDetailsUi.getState();
    useTaskDetailsUi.getState().close();
    if (editor.isDestroyed) return;
    // Retour au clavier à la fin du texte de la tâche (pas à l'ancienne sélection).
    const found = id ? findTask(editor.state.doc, id) : null;
    const first = found?.node.firstChild;
    if (found && first?.isTextblock)
      editor
        .chain()
        .focus(undefined, { scrollIntoView: false })
        .setTextSelection(found.pos + first.nodeSize)
        .run();
    else editor.commands.focus(undefined, { scrollIntoView: false });
  }, [editor]);

  const task = open && ui.id ? findTask(editor.state.doc, ui.id) : null;
  // Tâche supprimée pendant que la fenêtre était ouverte : elle se ferme.
  useEffect(() => {
    if (open && !task) useTaskDetailsUi.getState().close();
  }, [open, task]);
  if (!open || !task) return null;

  const d = readTaskDetails(task.node.attrs);
  const update = (change: Partial<TaskDetails>) => {
    const found = ui.id ? findTask(editor.state.doc, ui.id) : null;
    if (!found) return;
    const next = { ...readTaskDetails(found.node.attrs), ...change };
    // Sans échéance, la tâche quitte le panneau Tâches : ni heure, ni répétition, ni rappel.
    if (!next.due) Object.assign(next, { time: null, repeat: null, reminder: 'none' });
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, ...next }),
    );
  };

  const today = shiftDay(0);
  const tomorrow = shiftDay(1);
  const reminderChoice: ReminderChoice = d.reminder.startsWith('at:')
    ? 'custom'
    : (d.reminder as ReminderChoice);
  const reminderOptions: { value: ReminderChoice; label: string }[] = [
    { value: 'none', label: t('editor.taskDetails.reminders.none') },
    ...(d.due
      ? (['0', '5', '15', '60', '1440'] as const).map((value) => ({
          value,
          label: REMINDER_LABELS[value],
        }))
      : []),
    { value: 'in1h', label: t('editor.taskDetails.reminders.in1h') },
    { value: 'in4h', label: t('editor.taskDetails.reminders.in4h') },
    { value: 'custom', label: t('editor.taskDetails.reminders.custom') },
  ];
  const chooseReminder = (choice: ReminderChoice) => {
    if (choice === 'in1h') return update(reminderIn(d, 60));
    if (choice === 'in4h') return update(reminderIn(d, 240));
    if (choice === 'custom') {
      if (d.reminder.startsWith('at:')) return;
      const at = `${d.due ?? today}T${d.time ?? '09:00'}`;
      return update({ reminder: `at:${at}`, due: d.due ?? today });
    }
    update({ reminder: choice });
  };

  return (
    <Popover anchor={ui.anchor} onClose={close} className="task-details-popover">
      <div
        className="task-details"
        role="dialog"
        aria-label={t('editor.taskDetails.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3 className="task-details-title">{t('editor.taskDetails.title')}</h3>

        <fieldset className="task-details-field">
          <legend>
            <CalendarDays size={13} aria-hidden /> {t('editor.taskDetails.due')}
          </legend>
          <div className="task-details-choices">
            <button
              type="button"
              className={`btn small${d.due === today ? ' is-active' : ''}`}
              aria-pressed={d.due === today}
              onClick={() => update({ due: today })}
            >
              {t('editor.taskDetails.today')}
            </button>
            <button
              type="button"
              className={`btn small${d.due === tomorrow ? ' is-active' : ''}`}
              aria-pressed={d.due === tomorrow}
              onClick={() => update({ due: tomorrow })}
            >
              {t('editor.taskDetails.tomorrow')}
            </button>
            {d.due && (
              <button
                type="button"
                className="btn small ghost"
                onClick={() => update({ due: null })}
              >
                {t('editor.taskDetails.noDue')}
              </button>
            )}
          </div>
          <div className="task-details-row">
            <input
              className="input"
              type="date"
              aria-label={t('editor.taskDetails.customDate')}
              value={d.due ?? ''}
              onChange={(e) => update({ due: e.target.value || null })}
            />
            <input
              className="input"
              type="time"
              aria-label={t('editor.taskDetails.time')}
              value={d.time ?? ''}
              disabled={!d.due}
              onChange={(e) => update({ time: e.target.value || null })}
            />
          </div>
        </fieldset>

        <label className="task-details-field">
          <span>
            <Repeat size={13} aria-hidden /> {t('editor.taskDetails.repeat')}
          </span>
          <Select<'never' | TaskRepeat>
            value={d.repeat ?? 'never'}
            disabled={!d.due}
            title={d.due ? undefined : t('editor.taskDetails.repeatNeedsDue')}
            onChange={(repeat) => update({ repeat: repeat === 'never' ? null : repeat })}
            options={[
              { value: 'never', label: t('editor.taskDetails.repeats.never') },
              ...TASK_REPEATS.map((value) => ({
                value,
                label: t(`editor.taskDetails.repeats.${value}`),
              })),
            ]}
          />
        </label>

        <label className="task-details-field">
          <span>
            <Bell size={13} aria-hidden /> {t('editor.taskDetails.reminder')}
          </span>
          <Select value={reminderChoice} onChange={chooseReminder} options={reminderOptions} />
        </label>
        {d.reminder.startsWith('at:') && (
          <input
            className="input task-details-at"
            type="datetime-local"
            aria-label={t('editor.taskDetails.reminderMoment')}
            value={d.reminder.slice(3)}
            onChange={(e) =>
              e.target.value && update({ reminder: `at:${e.target.value.slice(0, 16)}` })
            }
          />
        )}

        <fieldset className="task-details-field">
          <legend>{t('editor.taskDetails.priority')}</legend>
          <div className="task-details-choices" role="radiogroup">
            {([null, ...TASK_PRIORITIES] as (TaskPriority | null)[]).map((priority) => (
              <button
                key={priority ?? 'none'}
                type="button"
                role="radio"
                aria-checked={d.priority === priority}
                data-priority={priority ?? undefined}
                className={`btn small${d.priority === priority ? ' is-active' : ''}`}
                onClick={() => update({ priority })}
              >
                {t(`editor.taskDetails.priorities.${priority ?? 'none'}`)}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="task-details-footer">
          <button
            type="button"
            className={`btn small task-details-flag${d.flagged ? ' is-active' : ''}`}
            aria-pressed={d.flagged}
            onClick={() => update({ flagged: !d.flagged })}
          >
            <Flag size={13} aria-hidden /> {t('editor.taskDetails.flag')}
          </button>
          {hasDetails(d) && (
            <button
              type="button"
              className="btn small ghost danger"
              onClick={() => update(EMPTY_DETAILS)}
            >
              <Trash2 size={13} aria-hidden /> {t('editor.taskDetails.clear')}
            </button>
          )}
        </div>
      </div>
    </Popover>
  );
}
