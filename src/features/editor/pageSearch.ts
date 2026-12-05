import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findFolded, foldText, isOnlySeparators } from '@/lib/fold';
import { hasFindBar, useFindUi } from './findUi';

// Ouverture de la recherche : dans un module léger (`findUi.ts`), repris ici pour ses usages.
export { useFindUi };

/**
 * Recherche dans la page (barre de document) : les occurrences d'un texte, par la règle commune
 * du repli (`foldText`, #520 : « ete » trouve « Été », « coeur » trouve « Cœur », « porte
 * monnaie » trouve « porte-monnaie »), surlignées par des décorations ; l'occurrence courante est
 * mise en avant. Remplacer passe par des transactions ordinaires : annuler, Yjs et la
 * synchronisation suivent. `findMatches` est pure et testée (`pageSearch.test.ts`).
 */

export interface Match {
  from: number;
  to: number;
}

/**
 * Ce que l'on cherche : le repli de la saisie, ou la saisie telle quelle quand elle n'est faite
 * que de séparateurs. Chercher « — » trouve les tirets cadratins, pas toutes les espaces et
 * apostrophes de la page (ils se replient tous en une espace), ce que « tout remplacer »
 * changerait d'un coup. Un guillemet ou un tiret au bord de la saisie ne compte pas (« "cœur" »
 * cherche « cœur ») ; une espace tapée au bord compte, dans les deux cas (« de » suivi d'une
 * espace ne trouve pas « des », un tiret entre deux espaces ne trouve pas celui de
 * « porte—monnaie »).
 */
function needleOf(query: string): { folded: string } | { literal: string } | null {
  if (!query.trim()) return null;
  if (isOnlySeparators(query)) return { literal: query };
  let folded = foldText(query);
  if (!/^\s/u.test(query)) folded = folded.trimStart();
  if (!/\s$/u.test(query)) folded = folded.trimEnd();
  return { folded };
}

/** Nombre maximal d'occurrences surlignées (un mot très courant dans un long document). */
export const MAX_MATCHES = 1000;

/**
 * Occurrences de `query` dans le texte du document, bloc de texte par bloc de texte (une
 * occurrence ne traverse pas deux paragraphes). Les nœuds en ligne sans texte (dates, mentions)
 * comptent pour un caractère qui ne correspond à rien.
 */
export function findMatches(doc: PMNode, query: string): Match[] {
  const needle = needleOf(query);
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
    const left = MAX_MATCHES - matches.length;
    if ('literal' in needle) {
      let index = text.indexOf(needle.literal);
      while (index !== -1 && matches.length < MAX_MATCHES) {
        const last = index + needle.literal.length - 1;
        matches.push({ from: positions[index], to: positions[last] + 1 });
        index = text.indexOf(needle.literal, last + 1);
      }
      return false;
    }
    // Le repli ne garde pas les longueurs (« œ » donne « oe ») : `findFolded` rend les bornes dans
    // le texte d'origine. Un bloc sans occurrence n'en paie pas le calcul. Occurrences entières
    // seulement : « e » ne trouve pas la moitié de « œ », que « tout remplacer » écraserait
    // (« Cœur », e → é, donnait « Céur »).
    if (!foldText(text).includes(needle.folded)) return false;
    for (const range of findFolded(text, needle.folded, left, true))
      matches.push({ from: positions[range.start], to: positions[range.end - 1] + 1 });
    return false;
  });
  return matches;
}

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
        // Sans barre où l'afficher (contenu d'une ligne de base), rien ne s'ouvre.
        if (!hasFindBar(this.editor)) return false;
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
