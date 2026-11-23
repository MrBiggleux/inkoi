import { Mark, mergeAttributes, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { create } from 'zustand';

/**
 * Termes de l'index du livre (L1.7, ADR 0016 §4) : marque `indexTerm` posée sur un mot ou une
 * expression, avec une entrée (le texte marqué si elle est vide) et une sous-entrée facultative.
 * Le cœur en tire la page Index à l'export (numéros de page en PDF, liens en EPUB) ; dans
 * l'éditeur, le terme est simplement souligné en pointillé et listé dans le panneau Index.
 */

export const INDEX_TERM = 'indexTerm';

export interface IndexTermAttrs {
  /** Entrée de l'index ; `null` : le texte marqué. */
  entry: string | null;
  sub: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    indexTerm: {
      /** Ouvre la fenêtre de l'index sur la sélection (ou le terme au curseur). */
      editIndexTerm: () => ReturnType;
    };
  }
}

const clean = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ') : null;

/** Une occurrence marquée du document : plage, texte et entrée effective. */
export interface IndexOccurrence {
  from: number;
  to: number;
  text: string;
  entry: string;
  sub: string | null;
  /** Entrée choisie par l'auteur (`null` : le texte marqué). */
  ownEntry: string | null;
}

/**
 * Occurrences dans l'ordre du document. Des textes voisins portant la même marque (un mot en gras
 * au milieu du terme) forment une seule occurrence, comme dans le cœur (`convert.rs`).
 */
export function indexTermsOf(doc: PMNode): IndexOccurrence[] {
  const out: IndexOccurrence[] = [];
  let open: (IndexOccurrence & { key: string }) | null = null;
  const close = () => {
    if (!open) return;
    const { key: _key, ...occurrence } = open;
    const entry = occurrence.ownEntry ?? clean(occurrence.text);
    if (entry) out.push({ ...occurrence, entry });
    open = null;
  };
  doc.descendants((node, pos) => {
    if (!node.isInline) {
      close();
      return true;
    }
    const mark = node.marks.find((m) => m.type.name === INDEX_TERM);
    if (!mark || !node.isText) {
      close();
      return false;
    }
    const ownEntry = clean(mark.attrs.entry);
    const sub = clean(mark.attrs.sub);
    const key = `${ownEntry ?? ''}\u0000${sub ?? ''}`;
    if (open && open.key === key && open.to === pos) {
      open.to = pos + node.nodeSize;
      open.text += node.text ?? '';
    } else {
      close();
      open = {
        key,
        from: pos,
        to: pos + node.nodeSize,
        text: node.text ?? '',
        entry: '',
        sub,
        ownEntry,
      };
    }
    return false;
  });
  close();
  return out;
}

/** Entrée du panneau : occurrences propres et sous-entrées, triées selon la langue. */
export interface IndexGroup {
  entry: string;
  occurrences: IndexOccurrence[];
  subs: { sub: string; occurrences: IndexOccurrence[] }[];
}

/** Regroupe les occurrences par entrée (casse et espaces ignorés), comme la page Index. */
export function groupIndexTerms(occurrences: IndexOccurrence[], locale: string): IndexGroup[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const groups = new Map<string, IndexGroup>();
  for (const occurrence of occurrences) {
    const key = occurrence.entry.toLocaleLowerCase(locale);
    let group = groups.get(key);
    if (!group) {
      group = { entry: occurrence.entry, occurrences: [], subs: [] };
      groups.set(key, group);
    }
    if (!occurrence.sub) {
      group.occurrences.push(occurrence);
      continue;
    }
    const subKey = occurrence.sub.toLocaleLowerCase(locale);
    let sub = group.subs.find((s) => s.sub.toLocaleLowerCase(locale) === subKey);
    if (!sub) {
      sub = { sub: occurrence.sub, occurrences: [] };
      group.subs.push(sub);
    }
    sub.occurrences.push(occurrence);
  }
  const sorted = [...groups.values()].sort((a, b) => collator.compare(a.entry, b.entry));
  for (const group of sorted) group.subs.sort((a, b) => collator.compare(a.sub, b.sub));
  return sorted;
}

/** Fenêtre « Terme de l'index » : plage visée et valeurs de départ. */
export interface IndexTermTarget {
  editor: Editor;
  from: number;
  to: number;
  text: string;
  entry: string;
  sub: string;
  /** La plage porte déjà une marque (bouton « Retirer de l'index »). */
  existing: boolean;
}

export const useIndexTermDialog = create<{ target: IndexTermTarget | null }>(() => ({
  target: null,
}));

/**
 * Ouvre la fenêtre sur la sélection, ou sur le terme marqué au curseur. Rien sans texte choisi.
 */
export function openIndexTerm(editor: Editor): boolean {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const at = indexTermsOf(state.doc).find((o) =>
    empty ? o.from <= from && from <= o.to : o.from <= from && to <= o.to,
  );
  const range = at && (empty || (at.from === from && at.to === to)) ? at : null;
  if (!range && empty) return false;
  const start = range?.from ?? from;
  const end = range?.to ?? to;
  const text = state.doc.textBetween(start, end, ' ').trim();
  if (!text) return false;
  useIndexTermDialog.setState({
    target: {
      editor,
      from: start,
      to: end,
      text,
      entry: range?.ownEntry ?? at?.ownEntry ?? '',
      sub: range?.sub ?? at?.sub ?? '',
      existing: !!range,
    },
  });
  return true;
}

/** Pose (ou remplace) la marque sur la plage visée. */
export function applyIndexTerm(target: IndexTermTarget, entry: string, sub: string) {
  const own = clean(entry);
  const attrs: IndexTermAttrs = {
    // L'entrée égale au texte marqué n'est pas gardée : elle suivra une correction du texte.
    entry: own && own !== clean(target.text) ? own : null,
    sub: clean(sub),
  };
  target.editor
    .chain()
    .focus()
    .setTextSelection({ from: target.from, to: target.to })
    .unsetMark(INDEX_TERM)
    .setMark(INDEX_TERM, attrs)
    .setTextSelection(target.to)
    .run();
}

/** Retire le terme de l'index (le texte reste). */
export function removeIndexTerm(target: IndexTermTarget) {
  target.editor
    .chain()
    .focus()
    .setTextSelection({ from: target.from, to: target.to })
    .unsetMark(INDEX_TERM)
    .setTextSelection(target.to)
    .run();
}

/** Sélectionne une occurrence et l'amène à l'écran (panneau Index). */
export function revealIndexTerm(editor: Editor, occurrence: IndexOccurrence) {
  editor
    .chain()
    .focus()
    .setTextSelection({ from: occurrence.from, to: occurrence.to })
    .scrollIntoView()
    .run();
}

export const IndexTerm = Mark.create({
  name: INDEX_TERM,
  // Le terme ne s'étend pas à la frappe qui le suit.
  inclusive: false,
  addAttributes() {
    return {
      entry: {
        default: null,
        parseHTML: (el) => clean(el.getAttribute('data-entry')),
        renderHTML: (attrs) => (attrs.entry ? { 'data-entry': attrs.entry } : {}),
      },
      sub: {
        default: null,
        parseHTML: (el) => clean(el.getAttribute('data-sub')),
        renderHTML: (attrs) => (attrs.sub ? { 'data-sub': attrs.sub } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-index-term]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-index-term': '', class: 'index-term' }),
      0,
    ];
  },
  addCommands() {
    return {
      editIndexTerm:
        () =>
        ({ editor }) =>
          openIndexTerm(editor),
    };
  },
  addKeyboardShortcuts() {
    // Raccourci nommé `indexTerm` (`lib/shortcuts.ts`), celui de Word pour « Marquer l'entrée ».
    return { 'Alt-Shift-x': () => this.editor.commands.editIndexTerm() };
  },
});
