import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { create } from 'zustand';

/**
 * Recherche dans la page (barre de document) : les occurrences d'un texte, sans tenir compte de
 * la casse ni des accents (« ete » trouve « Été »), surlignées par des décorations ; l'occurrence
 * courante est mise en avant. Remplacer passe par des transactions ordinaires : annuler, Yjs et
 * la synchronisation suivent. `findMatches` est pure et testée (`pageSearch.test.ts`).
 */

export interface Match {
  from: number;
  to: number;
}

/** Un caractère sans casse ni accent, de même longueur (pour garder les positions). */
function fold(char: string): string {
  const plain = char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return plain.length === 1 ? plain : char.toLowerCase().slice(0, 1) || char;
}
// Unité UTF-16 par unité : les positions de ProseMirror comptent ainsi (un emoji vaut deux).
const foldText = (text: string) => text.split('').map(fold).join('');

/** Nombre maximal d'occurrences surlignées (un mot très courant dans un long document). */
export const MAX_MATCHES = 1000;

/**
 * Occurrences de `query` dans le texte du document, bloc de texte par bloc de texte (une
 * occurrence ne traverse pas deux paragraphes). Les nœuds en ligne sans texte (dates, mentions)
 * comptent pour un caractère qui ne correspond à rien.
 */
export function findMatches(doc: PMNode, query: string): Match[] {
  const needle = foldText(query.trim() ? query : '');
  if (!needle) return [];
  const matches: Match[] = [];
  doc.descendants((node, pos) => {
    if (matches.length >= MAX_MATCHES) return false;
    if (!node.isTextblock) return true;
    // Texte du bloc et position de chaque unité UTF-16.
    let text = '';
    const positions: number[] = [];
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) {
        const value = child.text ?? '';
        for (let i = 0; i < value.length; i++) positions.push(start + i);
        text += value;
      } else {
        positions.push(start);
        text += '￼';
      }
    });
    const hay = foldText(text);
    let index = hay.indexOf(needle);
    while (index !== -1 && matches.length < MAX_MATCHES) {
      const last = index + needle.length - 1;
      matches.push({ from: positions[index], to: positions[last] + 1 });
      index = hay.indexOf(needle, index + needle.length);
    }
    return false;
  });
  return matches;
}

/** Recherche ouverte (par éditeur) : le raccourci de `pageSearch` l'ouvre, la barre la montre. */
export const useFindUi = create<{
  editor: Editor | null;
  /** Change à chaque ouverture, pour reprendre le focus même si la recherche est déjà ouverte. */
  token: number;
  open: (editor: Editor) => void;
  close: () => void;
}>((set) => ({
  editor: null,
  token: 0,
  open: (editor) => set((s) => ({ editor, token: s.token + 1 })),
  close: () => set({ editor: null }),
}));

// --- Greffon ------------------------------------------------------------------------------------

export interface SearchState {
  query: string;
  matches: Match[];
  /** Rang de l'occurrence courante, -1 sans occurrence. */
  current: number;
}

const EMPTY: SearchState = { query: '', matches: [], current: -1 };
export const pageSearchKey = new PluginKey<SearchState>('pageSearch');

type Meta = { query: string } | { current: number };

/** Occurrence courante : la première après `from` (le curseur), sinon la première. */
const firstAfter = (matches: Match[], from: number) => {
  if (!matches.length) return -1;
  const index = matches.findIndex((m) => m.from >= from);
  return index === -1 ? 0 : index;
};

export const PageSearch = Extension.create({
  name: 'pageSearch',
  addKeyboardShortcuts() {
    return {
      // Raccourci nommé `findInPage` (`lib/shortcuts.ts`) : la WebView n'a pas de recherche.
      'Mod-f': () => {
        useFindUi.getState().open(this.editor);
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: pageSearchKey,
        state: {
          init: () => EMPTY,
          apply(tr, value, _old, state) {
            const meta = tr.getMeta(pageSearchKey) as Meta | undefined;
            if (meta && 'query' in meta) {
              const matches = findMatches(state.doc, meta.query);
              return {
                query: meta.query,
                matches,
                current: firstAfter(matches, state.selection.from),
              };
            }
            if (meta && 'current' in meta) return { ...value, current: meta.current };
            if (!tr.docChanged || !value.query) return value;
            // Texte modifié pendant la recherche : occurrences recalculées, la courante gardée
            // au plus près.
            const at = value.matches[value.current];
            const matches = findMatches(state.doc, value.query);
            const mapped = at ? tr.mapping.map(at.from) : 0;
            return { ...value, matches, current: firstAfter(matches, mapped) };
          },
        },
        props: {
          decorations(state) {
            const { matches, current } = pageSearchKey.getState(state) ?? EMPTY;
            if (!matches.length) return null;
            return DecorationSet.create(
              state.doc,
              matches.map((m, i) =>
                Decoration.inline(m.from, m.to, {
                  class: i === current ? 'search-match current' : 'search-match',
                }),
              ),
            );
          },
        },
      }),
    ];
  },
});

export const searchState = (state: EditorState): SearchState =>
  pageSearchKey.getState(state) ?? EMPTY;

/** Fait défiler jusqu'à l'occurrence courante, sans prendre le focus du champ de recherche. */
function reveal(editor: Editor) {
  const { matches, current } = searchState(editor.state);
  const match = matches[current];
  if (!match) return;
  const { node } = editor.view.domAtPos(match.from);
  const element = node instanceof Element ? node : node.parentElement;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  element?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
}

/** Cherche `query` (vide : efface la recherche). */
export function setSearchQuery(editor: Editor, query: string) {
  editor.view.dispatch(editor.state.tr.setMeta(pageSearchKey, { query }));
  reveal(editor);
}

/** Occurrence suivante (1) ou précédente (-1), en boucle. */
export function stepMatch(editor: Editor, delta: 1 | -1) {
  const { matches, current } = searchState(editor.state);
  if (!matches.length) return;
  const next = (current + delta + matches.length) % matches.length;
  editor.view.dispatch(editor.state.tr.setMeta(pageSearchKey, { current: next }));
  reveal(editor);
}

/** Remplace l'occurrence courante puis passe à la suivante. */
export function replaceCurrent(editor: Editor, replacement: string) {
  const { matches, current } = searchState(editor.state);
  const match = matches[current];
  if (!match || !editor.isEditable) return;
  const tr = editor.state.tr;
  if (replacement) tr.insertText(replacement, match.from, match.to);
  else tr.delete(match.from, match.to);
  editor.view.dispatch(tr);
  reveal(editor);
}

/** Remplace toutes les occurrences en une seule étape d'annulation ; nombre remplacé. */
export function replaceAll(editor: Editor, replacement: string): number {
  const { matches } = searchState(editor.state);
  if (!matches.length || !editor.isEditable) return 0;
  const tr = editor.state.tr;
  // De la fin vers le début : les positions des occurrences restantes ne bougent pas.
  for (const match of [...matches].reverse()) {
    if (replacement) tr.insertText(replacement, match.from, match.to);
    else tr.delete(match.from, match.to);
  }
  editor.view.dispatch(tr);
  return matches.length;
}

/** Ferme la recherche : l'occurrence courante devient la sélection, comme dans un navigateur. */
export function closeSearch(editor: Editor) {
  if (editor.isDestroyed) return;
  const { matches, current } = searchState(editor.state);
  const match = matches[current];
  const tr = editor.state.tr.setMeta(pageSearchKey, { query: '' });
  if (match) tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
  editor.view.dispatch(tr);
  editor.view.focus();
}
