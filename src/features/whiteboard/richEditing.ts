import { baseKeymap, chainCommands, splitBlock } from '@tiptap/pm/commands';
import { closeHistory, history, redo, undo } from '@tiptap/pm/history';
import { InputRule, inputRules, undoInputRule } from '@tiptap/pm/inputrules';
import { keymap } from '@tiptap/pm/keymap';
import {
  Schema,
  Slice,
  type DOMParser,
  type Mark,
  type MarkType,
  type Node as PmNode,
} from '@tiptap/pm/model';
import {
  EditorState,
  Plugin,
  TextSelection,
  type Command,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  isLinkUrl,
  isPlain,
  lineNumbers,
  LIST_KINDS,
  listIndent,
  plainRich,
  type ListKind,
  type RichLine,
  type RichLink,
  type RichRun,
  type RichText,
} from './richText';
import { linesOfHtml } from './richPaste';
import type { TextMark, TextState } from './textSession';

/*
 * Le texte riche d'un objet dans ProseMirror (issue 703), sans vue ni React : le schéma, la
 * conversion depuis et vers `RichText`, et les commandes. ProseMirror est déjà là, sous les
 * documents ; TipTap n'apporterait rien à un texte sans blocs.
 *
 * Le schéma suit le format : le document est une suite de lignes, et une liste est un attribut de
 * ses lignes, pas un bloc autour d'elles. Un aller-retour ne change donc rien, et une ligne du
 * texte enregistré est toujours une ligne de l'écran.
 */

export const schema = new Schema({
  nodes: {
    doc: { content: 'line+' },
    line: {
      content: 'text*',
      attrs: { list: { default: null }, checked: { default: false }, extra: { default: null } },
      // Relu de son propre DOM, après une frappe du navigateur ; un collage passe par `richPaste`.
      parseDOM: [
        {
          tag: 'div.wb-line',
          getAttrs: ({ dataset }) => ({
            list: LIST_KINDS.includes(dataset.list as ListKind) ? dataset.list : null,
            checked: dataset.checked === 'true',
          }),
        },
        { tag: 'div' },
      ],
      toDOM: ({ attrs }) => [
        'div',
        {
          class: 'wb-line',
          ...(attrs.list && { 'data-list': attrs.list as string }),
          ...(attrs.list === 'check' && { 'data-checked': String(attrs.checked) }),
        },
        0,
      ],
    },
    text: {},
  },
  marks: {
    link: {
      attrs: { link: {} },
      inclusive: false,
      parseDOM: [
        {
          tag: 'a',
          getAttrs: (element) => {
            const page = element.dataset.page;
            const url = element.getAttribute('href') ?? '';
            if (page) return { link: { page } };
            return isLinkUrl(url) ? { link: { url } } : false;
          },
        },
      ],
      toDOM: ({ attrs }) => {
        const link = attrs.link as RichLink;
        return [
          'a',
          'page' in link
            ? { class: 'wb-link', 'data-page': link.page }
            : { class: 'wb-link', href: link.url },
          0,
        ];
      },
    },
    /** `on` faux : ce morceau n'est pas en gras dans un objet qui l'est. */
    bold: {
      attrs: { on: { default: true } },
      parseDOM: [{ tag: 'strong' }, { tag: 'b' }, { tag: 'span.wb-regular', attrs: { on: false } }],
      toDOM: ({ attrs }) => (attrs.on ? ['b', 0] : ['span', { class: 'wb-regular' }, 0]),
    },
    italic: {
      parseDOM: [{ tag: 'i' }, { tag: 'em' }],
      toDOM: () => ['i', 0],
    },
    strike: {
      parseDOM: [{ tag: 's' }],
      toDOM: () => ['s', 0],
    },
    /** Champs qu'une version plus récente a écrits sur ce morceau : gardés avec lui. */
    extra: { attrs: { fields: {} }, inclusive: false, toDOM: () => ['span', 0] },
  },
});

const { marks } = schema;
const lineType = schema.nodes.line;

/* ── Conversion ──────────────────────────────────────────────────────── */

function runNode(run: RichRun): PmNode {
  const own: Mark[] = [];
  if (run.link) own.push(marks.link.create({ link: run.link }));
  if (run.bold !== undefined) own.push(marks.bold.create({ on: run.bold }));
  if (run.italic) own.push(marks.italic.create());
  if (run.strike) own.push(marks.strike.create());
  if (run.extra) own.push(marks.extra.create({ fields: run.extra }));
  return schema.text(run.text, own);
}

export const richDoc = (rich: RichText): PmNode =>
  schema.node(
    'doc',
    null,
    rich.map((line) =>
      lineType.create(
        { list: line.list ?? null, checked: !!line.checked, extra: line.extra ?? null },
        line.runs.map(runNode),
      ),
    ),
  );

export function docRich(doc: PmNode): RichText {
  const lines: RichLine[] = [];
  doc.forEach(({ attrs, content }) => {
    const runs: RichRun[] = [];
    content.forEach((node) => {
      const run: RichRun = { text: node.text ?? '' };
      for (const mark of node.marks) {
        if (mark.type === marks.bold) run.bold = mark.attrs.on as boolean;
        else if (mark.type === marks.italic) run.italic = true;
        else if (mark.type === marks.strike) run.strike = true;
        else if (mark.type === marks.link) run.link = mark.attrs.link as RichLink;
        else run.extra = mark.attrs.fields as Record<string, unknown>;
      }
      runs.push(run);
    });
    lines.push({
      runs,
      ...(attrs.list && { list: attrs.list as ListKind }),
      ...(attrs.list === 'check' && attrs.checked && { checked: true }),
      ...(attrs.extra && { extra: attrs.extra as Record<string, unknown> }),
    });
  });
  return lines;
}

/** Texte et mise en forme d'un document ; `null` : rien à mettre en forme. */
export function docText(doc: PmNode): { text: string; rich: RichText | null } {
  const rich = docRich(doc);
  return {
    text: rich.map((line) => line.runs.map((run) => run.text).join('')).join('\n'),
    rich: isPlain(rich) ? null : rich,
  };
}

/**
 * Remplace le document par un autre en ne touchant que ce qui diffère : le curseur reste devant le
 * même caractère. Hors de l'historique : annuler ne retire pas ce qu'un autre appareil a écrit.
 */
export function replaceDoc(state: EditorState, next: PmNode): Transaction | null {
  const start = state.doc.content.findDiffStart(next.content);
  if (start === null) return null;
  const end = state.doc.content.findDiffEnd(next.content)!;
  // Une même lettre répétée : les deux bouts se croisent, on les écarte.
  const overlap = start - Math.min(end.a, end.b);
  const by = Math.max(0, overlap);
  return state.tr
    .replace(start, end.a + by, next.slice(start, end.b + by))
    .setMeta('addToHistory', false);
}

/* ── Commandes ───────────────────────────────────────────────────────── */

/** Les morceaux de texte de la sélection. */
function selectedText(state: EditorState): PmNode[] {
  const found: PmNode[] = [];
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText && pos < to && pos + node.nodeSize > from) found.push(node);
  });
  return found;
}

const boldOn = (list: readonly Mark[], base: boolean) =>
  (marks.bold.isInSet(list)?.attrs.on as boolean | undefined) ?? base;

function markOn(state: EditorState, mark: TextMark, base: boolean): boolean {
  const on = (list: readonly Mark[]) =>
    mark === 'bold' ? boldOn(list, base) : !!marks[mark].isInSet(list);
  if (state.selection.empty) return on(state.storedMarks ?? state.selection.$from.marks());
  const text = selectedText(state);
  return text.length > 0 && text.every((node) => on(node.marks));
}

/** `base` : l'objet entier est en gras ; un morceau qui le retire porte alors `bold: false`. */
export const toggleMark =
  (mark: TextMark, base: boolean): Command =>
  (state, dispatch) => {
    const on = !markOn(state, mark, base);
    const type: MarkType = marks[mark];
    // Le gras déjà donné par l'objet ne s'écrit pas une seconde fois.
    const wanted =
      mark === 'bold' ? (on === base ? null : type.create({ on })) : on ? type.create() : null;
    const { tr } = state;
    const { from, to, empty } = state.selection;
    if (empty) {
      tr.removeStoredMark(type);
      if (wanted) tr.addStoredMark(wanted);
    } else {
      tr.removeMark(from, to, type);
      if (wanted) tr.addMark(from, to, wanted);
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };

function eachLine(state: EditorState, run: (line: PmNode, pos: number) => void) {
  state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
    if (node.type === lineType) run(node, pos);
  });
}

function listOf(state: EditorState): ListKind | null {
  const kinds = new Set<ListKind | null>();
  eachLine(state, (line) => kinds.add(line.attrs.list as ListKind | null));
  return kinds.size === 1 ? [...kinds][0] : null;
}

export const toggleList =
  (list: ListKind): Command =>
  (state, dispatch) => {
    const next = listOf(state) === list ? null : list;
    const { tr } = state;
    eachLine(state, (line, pos) =>
      tr.setNodeMarkup(pos, null, { ...line.attrs, list: next, checked: false }),
    );
    dispatch?.(tr.scrollIntoView());
    return true;
  };

/** Coche ou décoche la ligne à `pos` (celle du curseur sans elle) ; faux hors d'une liste à cocher. */
export const toggleCheckAt =
  (pos?: number): Command =>
  (state, dispatch) => {
    const at = pos ?? state.selection.$from.before(1);
    const line = state.doc.nodeAt(at);
    if (line?.attrs.list !== 'check') return false;
    dispatch?.(state.tr.setNodeMarkup(at, null, { ...line.attrs, checked: !line.attrs.checked }));
    return true;
  };

/** Le lien au curseur, sur toute sa longueur. */
function linkAround(state: EditorState): { from: number; to: number; link: RichLink } | null {
  const { $from } = state.selection;
  const start = $from.start();
  let found: { from: number; to: number; link: RichLink } | null = null;
  let last: { from: number; to: number; link: RichLink } | null = null;
  $from.parent.forEach((node, offset) => {
    const link = marks.link.isInSet(node.marks)?.attrs.link as RichLink | undefined;
    const from = start + offset;
    const to = from + node.nodeSize;
    if (!link) return (last = null);
    last =
      last && JSON.stringify(last.link) === JSON.stringify(link)
        ? { ...last, to }
        : { from, to, link };
    if (last.from <= $from.pos && $from.pos <= last.to) found = last;
    return undefined;
  });
  return found;
}

/** Le mot au curseur ; `null` s'il n'est dans aucun. */
function wordAround({ selection: { $from } }: EditorState): { from: number; to: number } | null {
  const text = $from.parent.textContent;
  const before = /[\p{L}\p{N}_'’-]*$/u.exec(text.slice(0, $from.parentOffset))![0].length;
  const after = /^[\p{L}\p{N}_'’-]*/u.exec(text.slice($from.parentOffset))![0].length;
  return before + after ? { from: $from.pos - before, to: $from.pos + after } : null;
}

/**
 * Pose un lien sur la sélection, sinon sur le lien ou le mot au curseur ; sans rien de tout cela,
 * `title` est écrit et porte le lien. `null` le retire.
 */
export const setLink =
  (link: RichLink | null, title = ''): Command =>
  (state, dispatch) => {
    const { tr, selection } = state;
    const range = selection.empty
      ? (linkAround(state) ?? wordAround(state))
      : { from: selection.from, to: selection.to };
    if (range) {
      tr.removeMark(range.from, range.to, marks.link);
      if (link) tr.addMark(range.from, range.to, marks.link.create({ link }));
    } else if (link && title) {
      // Sur une seule ligne : le titre d'une page n'en a qu'une.
      const node = schema.text(title.replace(/\s+/g, ' '), [marks.link.create({ link })]);
      tr.replaceSelectionWith(node, false);
    } else return false;
    dispatch?.(tr.scrollIntoView());
    return true;
  };

/** Ce qui est actif sous le curseur ou dans la sélection. */
export function textState(state: EditorState, base: boolean): TextState {
  const links = state.selection.empty
    ? [linkAround(state)?.link]
    : selectedText(state).map((n) => marks.link.isInSet(n.marks)?.attrs.link as RichLink);
  return {
    bold: markOn(state, 'bold', base),
    italic: markOn(state, 'italic', base),
    strike: markOn(state, 'strike', base),
    list: listOf(state),
    link: links.find(Boolean) ?? null,
  };
}

/* ── Frappe ──────────────────────────────────────────────────────────── */

/** Entrée : la ligne suivante est de la même liste, à cocher de nouveau ; vide, elle en sort. */
const splitLine: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const line = $from.parent;
  if (empty && line.attrs.list && !line.content.size) {
    dispatch?.(state.tr.setNodeMarkup($from.before(), null, { list: null, checked: false }));
    return true;
  }
  return splitBlock(
    state,
    dispatch &&
      ((tr) => {
        const at = tr.selection.$from.before();
        dispatch(tr.setNodeMarkup(at, null, { list: line.attrs.list as unknown, checked: false }));
      }),
    view,
  );
};

/** Retour arrière au début d'une ligne de liste : elle sort de la liste, son texte reste. */
const leaveList: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset || !$from.parent.attrs.list) return false;
  dispatch?.(state.tr.setNodeMarkup($from.before(), null, { list: null, checked: false }));
  return true;
};

/** « - », « 1. » ou « [] » suivis d'une espace, au début d'une ligne : une liste. */
const listRule = (match: RegExp, list: ListKind) =>
  new InputRule(match, (state, found, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.parent.attrs.list) return null;
    const checked = list === 'check' && /x/i.test(found[0]);
    return closeHistory(state.tr)
      .delete(start, end)
      .setNodeMarkup($start.before(), null, { list, checked });
  });

/** Numéros et retraits des listes, posés sur les lignes (le CSS les dessine, `.wb-line`). */
const listMarks = new Plugin({
  props: {
    decorations: ({ doc }) => {
      const numbers = lineNumbers(docRich(doc));
      const found: Decoration[] = [];
      doc.forEach((line, pos, n) => {
        if (line.attrs.list)
          found.push(
            Decoration.node(
              pos,
              pos + line.nodeSize,
              lineMarker(line.attrs.list as ListKind, numbers[n]),
            ),
          );
      });
      return DecorationSet.create(doc, found);
    },
  },
});

/** Attributs d'une ligne de liste, les mêmes à l'écran (`RichTextView`) et dans l'éditeur. */
export const lineMarker = (list: ListKind, number: number | null) => ({
  ...(list !== 'check' && { 'data-marker': list === 'number' ? `${number}.` : '•' }),
  style: `--wb-indent: ${listIndent(number)}em`,
});

/** La sélection reste visible quand le focus est à la barre (choix d'un lien). */
const heldSelection = new Plugin<boolean>({
  state: {
    init: () => false,
    apply: (tr, held) => (tr.getMeta('held') as boolean | undefined) ?? held,
  },
  props: {
    decorations(state) {
      const { from, to, empty } = state.selection;
      if (empty || !this.getState(state)) return null;
      return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'wb-held' })]);
    },
  },
});

/** Des lignes à coller, ouvertes aux deux bouts : la première continue la ligne du curseur. */
const pasted = (rich: RichText): Slice =>
  rich.length ? new Slice(richDoc(rich).content, 1, 1) : Slice.empty;

const clipboard = new Plugin({
  props: {
    clipboardTextParser: (text) => pasted(plainRich(text.replace(/\r\n?/g, '\n'))),
    // ProseMirror n'en appelle que `parseSlice`, pour un collage comme pour un dépôt.
    clipboardParser: {
      parseSlice: (dom: Node, options?: { preserveWhitespace?: boolean | 'full' }) =>
        pasted(linesOfHtml(dom, !!options?.preserveWhitespace)),
    } as unknown as DOMParser,
    // Une ligne du texte, une ligne copiée (deux par défaut entre deux blocs).
    clipboardTextSerializer: ({ content }) => content.textBetween(0, content.size, '\n'),
    handlePaste: (view, event, slice) => {
      const { state } = view;
      const { $from, empty } = state.selection;
      // Une adresse seule collée sur un texte choisi : elle en devient le lien.
      const url = event.clipboardData?.getData('text/plain').trim() ?? '';
      if (!empty && isLinkUrl(url)) return setLink({ url })(state, view.dispatch);
      // Collée au début d'une ligne, une liste y garde sa première puce. Un morceau de ligne copié
      // d'un tableau n'apporte que son texte.
      const { firstChild, childCount } = slice.content;
      const piece =
        childCount === 1 && !!event.clipboardData?.getData('text/html').includes('wb-line');
      if (!firstChild?.attrs.list || $from.parentOffset || piece) return false;
      const at = $from.before(1);
      const tr = state.tr.replaceSelection(slice);
      tr.setNodeMarkup(at, null, firstChild.attrs);
      view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste'));
      return true;
    },
  },
});

export function richState(rich: RichText): EditorState {
  const doc = richDoc(rich);
  return EditorState.create({
    doc,
    selection: TextSelection.atEnd(doc),
    plugins: [
      inputRules({
        rules: [
          listRule(/^[-*]\s$/, 'bullet'),
          listRule(/^1[.)]\s$/, 'number'),
          listRule(/^\[[ x]?\]\s$/i, 'check'),
        ],
      }),
      keymap({
        Enter: splitLine,
        'Shift-Enter': splitLine,
        Backspace: chainCommands(undoInputRule, leaveList),
      }),
      keymap(baseKeymap),
      history(),
      listMarks,
      heldSelection,
      clipboard,
    ],
  });
}

export { redo, undo };
