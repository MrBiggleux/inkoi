import { Extension, mergeAttributes, Node, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { AtSign, Bell, CalendarDays, Check, Trash2, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Popover } from '@/components/Popover';
import { REMINDER_LABELS } from '@/features/database/DatePicker';
import type { ReminderOffset } from '@/features/database/model';
import { uid } from '@/lib/id';
import {
  formatDay,
  formatNaturalDate,
  parseNaturalDate,
  type NaturalDate,
} from '@/lib/naturalDate';
import { backend } from '@/lib/backend';
import { isoDate } from '@/lib/time';
import { useWorkspace } from '@/store/workspace';
import { floatingMenu, type MenuChoice } from './floatingMenu';
import { createMentionedPage, currentPageId, pageChoices } from './pageLinks';
import { Select } from '@/bestiaire/Select';
import { t as translate, useT } from '@/i18n';
import { foldedIncludes, foldQuery, sortText } from '@/lib/fold';

// --- Date et rappel en ligne ---------------------------------------------------------------------

export interface DateAttrs {
  id: string;
  date: string;
  time: string | null;
  reminder: ReminderOffset;
  done: boolean;
}

/** Puce de date ; avec un rappel (cloche), elle apparaît aussi dans le panneau Tâches. */
export function dateMentionContent(value: NaturalDate, reminder: ReminderOffset = 'none') {
  return {
    type: 'dateMention',
    attrs: { id: uid(), date: value.date, time: value.time, reminder, done: false },
  };
}

function DateChipView({ node, updateAttributes, deleteNode, editor }: ReactNodeViewProps) {
  const t = useT();
  // Rappel absent ou inconnu (contenu importé, `null` du cœur) : pas de rappel, sans planter.
  const raw = node.attrs as DateAttrs;
  const attrs: DateAttrs = {
    ...raw,
    reminder: raw.reminder in REMINDER_LABELS ? raw.reminder : 'none',
  };
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const now = new Date();
  const when = new Date(`${attrs.date}T${attrs.time ?? '23:59'}`);
  const overdue = !attrs.done && attrs.reminder !== 'none' && when < now;
  const label = formatNaturalDate({ date: attrs.date, time: attrs.time });

  return (
    <NodeViewWrapper as="span" className="mention-wrap">
      <span
        className={`date-chip${overdue ? ' overdue' : ''}${attrs.done ? ' done' : ''}${attrs.date === isoDate(now) ? ' today' : ''}`}
        title={
          attrs.reminder !== 'none'
            ? t('editor.mentions.reminderTitle', {
                when: REMINDER_LABELS[attrs.reminder].toLowerCase(),
              })
            : t('editor.mentions.editDate')
        }
        onClick={(e) => editor.isEditable && setAnchor(e.currentTarget)}
      >
        {attrs.reminder !== 'none' ? <Bell size={12} /> : <CalendarDays size={12} />}
        {label}
      </span>
      <Popover anchor={anchor} onClose={() => setAnchor(null)} className="date-popover">
        <div className="date-editor" onMouseDown={(e) => e.stopPropagation()}>
          <label className="field">
            <span>{t('editor.mentions.date')}</span>
            <input
              className="input"
              type="date"
              value={attrs.date}
              onChange={(e) => e.target.value && updateAttributes({ date: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('editor.mentions.time')}</span>
            <input
              className="input"
              type="time"
              value={attrs.time ?? ''}
              onChange={(e) => updateAttributes({ time: e.target.value || null })}
            />
          </label>
          <label className="field">
            <span>{t('editor.mentions.reminder')}</span>
            <Select
              value={attrs.reminder}
              onChange={(reminder) => updateAttributes({ reminder })}
              options={Object.entries(REMINDER_LABELS).map(([value, label]) => ({ value, label }))}
            />
          </label>
          <div className="row">
            {attrs.reminder !== 'none' && (
              <button
                type="button"
                className="btn small"
                onClick={() => updateAttributes({ done: !attrs.done })}
              >
                <Check size={13} />{' '}
                {attrs.done ? t('editor.mentions.redo') : t('editor.mentions.done')}
              </button>
            )}
            <button type="button" className="btn small ghost danger" onClick={deleteNode}>
              <Trash2 size={13} /> {t('editor.actions.remove')}
            </button>
          </div>
        </div>
      </Popover>
    </NodeViewWrapper>
  );
}

export const DateMention = Node.create({
  name: 'dateMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      id: { default: null },
      date: { default: '' },
      time: { default: null },
      reminder: { default: 'none' },
      done: { default: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'time[data-mention]',
        getAttrs: (el) => ({
          date: el.getAttribute('datetime')?.slice(0, 10) ?? '',
          time: el.getAttribute('datetime')?.slice(11, 16) || null,
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const datetime = node.attrs.time ? `${node.attrs.date}T${node.attrs.time}` : node.attrs.date;
    return [
      'time',
      mergeAttributes(HTMLAttributes, { 'data-mention': 'date', datetime }),
      formatNaturalDate({ date: node.attrs.date, time: node.attrs.time }),
    ];
  },

  renderText({ node }) {
    return formatNaturalDate({ date: node.attrs.date, time: node.attrs.time });
  },

  addNodeView() {
    return ReactNodeViewRenderer(DateChipView);
  },
});

// --- Personnes ----------------------------------------------------------------------------------

const PEOPLE_KEY = 'mentions.people';
let people: string[] | null = null;

async function loadPeople(): Promise<string[]> {
  people ??= (await backend.getSetting<string[]>(PEOPLE_KEY)) ?? [];
  return people;
}

/** Retient une personne mentionnée (les plus récentes d'abord). */
async function rememberPerson(name: string) {
  const list = await loadPeople();
  people = [name, ...list.filter((p) => sortText(p) !== sortText(name))].slice(0, 200);
  await backend.setSetting(PEOPLE_KEY, people);
}

function PersonChipView({ node }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper as="span" className="mention-wrap">
      <span className="person-chip">
        <AtSign size={11} />
        {node.attrs.name}
      </span>
    </NodeViewWrapper>
  );
}

export const PersonMention = Node.create({
  name: 'personMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes: () => ({ name: { default: '' } }),
  parseHTML: () => [
    {
      tag: 'span[data-person]',
      getAttrs: (el) => ({ name: el.getAttribute('data-person') ?? '' }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, { 'data-person': node.attrs.name }),
    `@${node.attrs.name}`,
  ],
  renderText: ({ node }) => `@${node.attrs.name}`,

  addNodeView() {
    return ReactNodeViewRenderer(PersonChipView);
  },
});

// --- Menu « @ » ---------------------------------------------------------------------------------

type MentionChoice = MenuChoice &
  (
    | { kind: 'date'; value: NaturalDate; reminder: ReminderOffset }
    | { kind: 'page'; pageId?: string; create?: string }
    | { kind: 'person'; name: string }
  );

/** Dates proposées sans saisie, puis interprétation de la saisie (« demain 9h » → rappel). */
export function dateChoices(query: string, now = new Date()): MentionChoice[] {
  const q = query.trim();
  const choices: MentionChoice[] = [];
  const parsed = q ? parseNaturalDate(q, now) : null;
  if (parsed) {
    choices.push({
      key: `date:${q}`,
      kind: 'date',
      value: parsed,
      reminder: 'none',
      title: formatNaturalDate(parsed, now),
      hint: translate('editor.mentions.date'),
      icon: <CalendarDays size={16} />,
      group: translate('editor.mentions.datesGroup'),
    });
    if (parsed.time) {
      choices.unshift({
        key: `remind:${q}`,
        kind: 'date',
        value: parsed,
        reminder: '0',
        title: translate('editor.mentions.reminderChoice', {
          date: formatNaturalDate(parsed, now).replace(/^./, (c) => c.toLowerCase()),
        }),
        hint: translate('editor.mentions.reminderHint'),
        icon: <Bell size={16} />,
        group: translate('editor.mentions.datesGroup'),
      });
    }
  } else if (!q) {
    for (const word of ["aujourd'hui", 'demain', 'lundi']) {
      const value = parseNaturalDate(word, now)!;
      choices.push({
        key: `date:${word}`,
        kind: 'date',
        value,
        reminder: 'none',
        title: formatDay(value.date, now),
        hint: translate('editor.mentions.date'),
        icon: <CalendarDays size={16} />,
        group: translate('editor.mentions.datesGroup'),
      });
    }
  }
  return choices;
}

/** Personnes déjà mentionnées qui correspondent, puis « Ajouter « Nom » ». */
export function personChoices(list: string[], query: string): MentionChoice[] {
  const q = foldQuery(query);
  const found: MentionChoice[] = list
    .filter((name) => foldedIncludes(name, q))
    .slice(0, 5)
    .map((name) => ({
      key: `person:${name}`,
      kind: 'person',
      name,
      title: name,
      icon: <UserRound size={16} />,
      group: translate('editor.mentions.peopleGroup'),
    }));
  const name = query.trim();
  if (
    name &&
    name.length <= 60 &&
    !list.some((p) => sortText(p) === sortText(name)) &&
    !parseNaturalDate(name)
  ) {
    found.push({
      key: `person-new:${name}`,
      kind: 'person',
      name,
      title: translate('editor.mentions.mentionNew', { name }),
      hint: translate('editor.mentions.newPerson'),
      icon: <UserRound size={16} />,
      group: translate('editor.mentions.peopleGroup'),
    });
  }
  return found;
}

function insertMention(editor: Editor, range: Range, choice: MentionChoice) {
  if (choice.kind === 'page') {
    if (choice.create) return void createMentionedPage(editor, range, choice.create);
    const title = useWorkspace.getState().pages.find((p) => p.id === choice.pageId)?.title ?? '';
    return editor
      .chain()
      .focus()
      .deleteRange(range)
      .insertContent([
        { type: 'pageMention', attrs: { pageId: choice.pageId, title } },
        { type: 'text', text: ' ' },
      ])
      .run();
  }
  if (choice.kind === 'person') {
    void rememberPerson(choice.name);
    return editor
      .chain()
      .focus()
      .deleteRange(range)
      .insertContent([
        { type: 'personMention', attrs: { name: choice.name } },
        { type: 'text', text: ' ' },
      ])
      .run();
  }
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent([dateMentionContent(choice.value, choice.reminder), { type: 'text', text: ' ' }])
    .run();
}

/** « @ » : dates (« demain 9h » crée un rappel), pages et personnes. */
export const MentionSuggest = Extension.create({
  name: 'mentionSuggest',

  addProseMirrorPlugins() {
    return [
      Suggestion<MentionChoice, MentionChoice>({
        editor: this.editor,
        pluginKey: new PluginKey('mentionSuggestion'),
        char: '@',
        allowSpaces: true,
        // Une adresse e-mail (« moi@exemple.fr ») n'ouvre pas le menu.
        allowedPrefixes: [' ', '(', ' '],
        // Avec des espaces, le menu reste ouvert tant qu'il propose quelque chose.
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from, range.to).slice(1);
          return (
            !query.includes(' ') ||
            dateChoices(query).length > 0 ||
            pageChoices(useWorkspace.getState().pages, query, null).length > 1
          );
        },
        items: async ({ query, editor }) => {
          const pages = pageChoices(useWorkspace.getState().pages, query, currentPageId(editor))
            .filter((p) => !p.create)
            .slice(0, 5)
            .map((p): MentionChoice => ({ ...p, kind: 'page', pageId: p.pageId }));
          return [...dateChoices(query), ...pages, ...personChoices(await loadPeople(), query)];
        },
        command: ({ editor, range, props }) => insertMention(editor, range, props),
        render: floatingMenu<MentionChoice>(() => translate('editor.mentions.empty')),
      }),
    ];
  },
});

export const mentionExtensions = [DateMention, PersonMention, MentionSuggest];
