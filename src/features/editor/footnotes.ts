import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import {
  AddMarkStep,
  AddNodeMarkStep,
  AttrStep,
  DocAttrStep,
  RemoveMarkStep,
  RemoveNodeMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
} from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { create } from 'zustand';
import { t } from '@/i18n';
import { scrollBehavior } from '@/lib/motion';
import { FOOTNOTE, footnotePreview, readFootnote } from './footnoteModel';

/**
 * Notes de bas de page (L1.1, ADR 0016 §2) : nœud en ligne et atomique `footnote`. Son texte est
 * l'attribut `content` (contenu en ligne d'un paragraphe) ; il s'édite dans une petite fenêtre
 * (`FootnoteEditorHost`) et la liste des notes s'affiche sous le document (`FootnoteList`).
 *
 * Le numéro n'est pas enregistré : un greffon garde la position de chaque appel de note, dans
 * l'ordre du document, et la donne aux vues par une décoration. Il ne reparcourt le document
 * que si une transaction ajoute, retire ou déplace une note ; sinon les positions suivent la
 * transaction (frappe ordinaire : aucun parcours, même avec 200 notes).
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    footnote: {
      /** Insère une note au curseur et ouvre sa fenêtre d'édition. */
      insertFootnote: () => ReturnType;
    };
  }
}

interface FootnoteState {
  /** Position de chaque appel de note, dans l'ordre du document. */
  positions: number[];
  decorations: DecorationSet;
}

export const footnoteKey = new PluginKey<FootnoteState>('footnotes');

function scan(doc: PMNode): FootnoteState {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === FOOTNOTE) positions.push(pos);
    // Un nœud en ligne n'a pas d'enfants qui comptent ; on ne descend pas dans les feuilles.
    return !node.isLeaf;
  });
  const decorations = DecorationSet.create(
    doc,
    positions.map((pos, i) => Decoration.node(pos, pos + 1, {}, { footnote: i + 1 })),
  );
  return { positions, decorations };
}

const hasFootnote = (node: PMNode | { descendants: PMNode['descendants'] }) => {
  let found = false;
  node.descendants((child) => {
    if (child.type.name === FOOTNOTE) found = true;
    return !found;
  });
  return found;
};

const MOVELESS = [
  AddMarkStep,
  RemoveMarkStep,
  AddNodeMarkStep,
  RemoveNodeMarkStep,
  AttrStep,
  DocAttrStep,
];

/**
 * La transaction peut-elle changer l'ensemble ou l'ordre des notes ? Vrai dès qu'une étape
 * remplace un passage qui en contient une, ou en insère une ; toute étape inconnue compte.
 */
export function touchesFootnotes(tr: Transaction): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i];
    if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) {
      // Marques et attributs ne déplacent rien (`instanceof` : les noms de classes sont
      // raccourcis par la compilation).
      if (MOVELESS.some((kind) => step instanceof kind)) continue;
      return true;
    }
    const { from, to, slice } = step as unknown as {
      from: number;
      to: number;
      slice: { content: { descendants: PMNode['descendants'] } };
    };
    const before = tr.docs[i];
    if (to > from) {
      let found = false;
      before.nodesBetween(from, to, (node) => {
        if (node.type.name === FOOTNOTE) found = true;
        return !found;
      });
      if (found) return true;
    }
    if (hasFootnote(slice.content)) return true;
  }
  return false;
}

/** Positions des appels de note, dans l'ordre (état courant de l'éditeur). */
export function footnotePositions(state: EditorState): readonly number[] {
  return footnoteKey.getState(state)?.positions ?? [];
}

/**
 * Textes des notes, dans l'ordre. Rend les attributs eux-mêmes (mêmes références d'une
 * transaction à l'autre) : `useEditorState` ne redessine la liste que si une note change.
 */
export function footnoteContents(state: EditorState): unknown[] {
  return footnotePositions(state).map((pos) => state.doc.nodeAt(pos)?.attrs.content ?? null);
}

// --- Fenêtre d'édition ---------------------------------------------------------------------

export interface FootnoteTarget {
  editor: Editor;
  pos: number;
  /** Note tout juste insérée : retirée si on la ferme sans rien écrire. */
  fresh: boolean;
}

/** Note en cours d'édition (une seule à la fois, dans tout l'éditeur). */
export const useFootnoteEdit = create<{ target: FootnoteTarget | null }>(() => ({
  target: null,
}));

export function openFootnote(editor: Editor, pos: number, fresh = false) {
  if (editor.isDestroyed || editor.state.doc.nodeAt(pos)?.type.name !== FOOTNOTE) return;
  useFootnoteEdit.setState({ target: { editor, pos, fresh } });
}

/** Fait défiler jusqu'à l'appel de la note `index` (0 = première) et le sélectionne. */
export function revealFootnote(editor: Editor, index: number) {
  const pos = footnotePositions(editor.state)[index];
  if (pos === undefined) return;
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof HTMLElement)
    dom.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  editor.view.focus();
}

/** Fait défiler jusqu'à la note `index` dans la liste sous le document. */
export function revealFootnoteEntry(editor: Editor, index: number) {
  const root = editor.view.dom.closest('.editor-shell')?.parentElement ?? document;
  const entry = root.querySelector<HTMLElement>(`[data-footnote-entry="${index + 1}"]`);
  if (!entry) return;
  entry.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  entry.querySelector<HTMLElement>('button')?.focus();
}

// --- Nœud ----------------------------------------------------------------------------------

const numberOf = (decorations: readonly Decoration[]): number | null => {
  for (const d of decorations) {
    const n = (d.spec as { footnote?: number }).footnote;
    if (typeof n === 'number') return n;
  }
  return null;
};

export const Footnote = Node.create({
  name: FOOTNOTE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  // Avant les listes : Entrée sur une note sélectionnée l'ouvre au lieu de couper la ligne.
  priority: 150,

  addAttributes() {
    return {
      content: {
        default: [],
        // Copier-coller dans Inkoi : le texte de la note voyage en JSON dans le HTML.
        parseHTML: (el) => {
          try {
            return readFootnote({ content: JSON.parse(el.getAttribute('data-content') ?? '[]') });
          } catch {
            return [];
          }
        },
        renderHTML: (attrs) => ({ 'data-content': JSON.stringify(attrs.content ?? []) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'sup[data-footnote]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['sup', mergeAttributes(HTMLAttributes, { 'data-footnote': '' }), '*'];
  },

  renderText({ node }) {
    return `[${footnotePreview(readFootnote(node.attrs))}]`;
  },

  addCommands() {
    return {
      insertFootnote:
        () =>
        ({ state, tr, dispatch, editor }) => {
          const type = state.schema.nodes[FOOTNOTE];
          const { $from } = state.selection;
          if (
            !type ||
            !$from.parent.type.contentMatch.matchType(type) ||
            $from.parent.type.spec.code
          )
            return false;
          if (dispatch) {
            const at = state.selection.from;
            tr.replaceSelectionWith(type.create({ content: [] }), false);
            // La fenêtre s'ouvre une fois la vue à jour (après l'envoi de la transaction).
            window.setTimeout(() => openFootnote(editor, tr.mapping.map(at, -1), true));
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      // Raccourci nommé `footnote` (`lib/shortcuts.ts`), comme dans Word.
      'Mod-Alt-f': () => this.editor.commands.insertFootnote(),
      Enter: () => {
        const { selection } = this.editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== FOOTNOTE)
          return false;
        openFootnote(this.editor, selection.from);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<FootnoteState>({
        key: footnoteKey,
        state: {
          init: (_config, state) => scan(state.doc),
          apply: (tr, value) => {
            if (!tr.docChanged) return value;
            if (touchesFootnotes(tr)) return scan(tr.doc);
            return {
              positions: value.positions.map((pos) => tr.mapping.map(pos, 1)),
              decorations: value.decorations.map(tr.mapping, tr.doc),
            };
          },
        },
        props: {
          decorations: (state) => footnoteKey.getState(state)?.decorations,
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor, decorations }) => {
      const dom = document.createElement('sup');
      dom.className = 'footnote-ref';
      dom.dataset.footnote = '';
      dom.contentEditable = 'false';
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      dom.append(button);

      let current = node;
      let number = numberOf(decorations);
      const paint = () => {
        const preview = footnotePreview(readFootnote(current.attrs as Record<string, unknown>));
        button.textContent = number ? String(number) : '*';
        button.setAttribute(
          'aria-label',
          preview
            ? t('editor.footnote.label', { n: number ?? '', text: preview })
            : t('editor.footnote.labelEmpty', { n: number ?? '' }),
        );
        button.title = preview || t('editor.footnote.empty');
      };
      paint();
      // Un clic ouvre la note (lecture seule : son texte, sans édition).
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos !== undefined) openFootnote(editor, pos);
      });

      return {
        dom,
        update: (updated, decos) => {
          if (updated.type !== current.type) return false;
          current = updated;
          number = numberOf(decos);
          paint();
          return true;
        },
        stopEvent: (event) => event.target === button && event.type !== 'dragstart',
        ignoreMutation: () => true,
      };
    };
  },
});
