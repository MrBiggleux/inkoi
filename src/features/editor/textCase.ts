import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { currentLocale } from '@/i18n';

/**
 * Changement de casse de la sélection, comme le bouton « Aa » de Word : comme une phrase,
 * minuscules, MAJUSCULES, Chaque Mot En Capitale. Maj + F3 passe de l'une à l'autre (minuscules,
 * MAJUSCULES, Chaque Mot), comme dans Word.
 *
 * Le texte garde ses marques (gras, lien, exposant…) : chaque morceau de texte est réécrit avec les
 * siennes. Le mot et la phrase se lisent dans tout le paragraphe, y compris avant la sélection : un
 * mot sélectionné à moitié ne prend pas de capitale en son milieu.
 */
export type TextCase = 'sentence' | 'lower' | 'upper' | 'title';
export const TEXT_CASES: readonly TextCase[] = ['sentence', 'lower', 'upper', 'title'];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textCase: {
      setTextCase: (mode: TextCase) => ReturnType;
      /** Maj + F3 : minuscules, puis MAJUSCULES, puis Chaque Mot, puis minuscules. */
      cycleTextCase: () => ReturnType;
    };
  }
}

const LETTER = /\p{L}/u;
/**
 * Accent décomposé (« e » suivi de U+0301, collage depuis macOS) : il fait partie de la lettre
 * qui le précède, il n'ouvre pas de mot.
 */
const COMBINING = /\p{M}/u;
/**
 * Digrammes en un caractère (serbe et croate : dž, lj, nj ; dz) : leur forme de titre n'est pas
 * leur majuscule (« ǅep », pas « Ǆep »). `toLocaleUpperCase` ne la donne pas.
 */
const TITLE: Record<string, string> = {
  Ǆ: 'ǅ',
  ǅ: 'ǅ',
  ǆ: 'ǅ',
  Ǉ: 'ǈ',
  ǈ: 'ǈ',
  ǉ: 'ǈ',
  Ǌ: 'ǋ',
  ǋ: 'ǋ',
  ǌ: 'ǋ',
  Ǳ: 'ǲ',
  ǲ: 'ǲ',
  ǳ: 'ǲ',
};
/** Apostrophe dans un mot (« l’eau », « aujourd'hui ») : le mot continue. */
const APOSTROPHE = /['’]/;
/** Fin de phrase : la lettre qui suit (après des espaces ou des guillemets) prend la capitale. */
const SENTENCE_END = /[.!?…]/;

/**
 * Casse de `text`, lu à partir de l'indice `start` de `context` (le paragraphe entier) : le
 * caractère précédent dit si l'on est en début de mot ou de phrase.
 */
export function changeCase(
  context: string,
  start: number,
  end: number,
  mode: TextCase,
  locale = currentLocale(),
): string {
  const upper = (c: string) => c.toLocaleUpperCase(locale);
  // Connu : « İ » (i turc à point) en minuscule hors du turc garde un point combinant (« i̇ »).
  const lower = (c: string) => c.toLocaleLowerCase(locale);
  const capital = (c: string) => TITLE[c] ?? upper(c);
  if (mode === 'upper') return upper(context.slice(start, end));
  if (mode === 'lower') return lower(context.slice(start, end));
  let out = '';
  // État au début de la sélection, lu dans ce qui la précède.
  let wordStart = true;
  let sentenceStart = true;
  for (let i = 0; i < end; i++) {
    const c = context[i];
    const isLetter = LETTER.test(c);
    if (i >= start) {
      const first = isLetter && (mode === 'title' ? wordStart : sentenceStart);
      out += isLetter ? (first ? capital(c) : lower(c)) : c;
    }
    if (isLetter || COMBINING.test(c) || /\p{N}/u.test(c)) {
      wordStart = false;
      sentenceStart = false;
    } else if (APOSTROPHE.test(c) && i > 0 && LETTER.test(context[i - 1])) {
      // « l’eau » : pas de nouveau mot après l'apostrophe.
    } else {
      wordStart = true;
      if (SENTENCE_END.test(c)) sentenceStart = true;
    }
  }
  return out;
}

/** Casse actuelle d'un texte, pour Maj + F3 (`null` : mélangée ou sans lettre). */
export function caseOf(text: string, locale = currentLocale()): TextCase | null {
  if (!LETTER.test(text)) return null;
  if (text === text.toLocaleLowerCase(locale)) return 'lower';
  if (text === text.toLocaleUpperCase(locale)) return 'upper';
  if (text === changeCase(text, 0, text.length, 'title', locale)) return 'title';
  return null;
}

/** Morceaux de texte de la sélection, avec leur paragraphe (pour le contexte). */
function textRuns(doc: PMNode, from: number, to: number) {
  const runs: { pos: number; node: PMNode; block: PMNode; blockStart: number }[] = [];
  doc.nodesBetween(from, to, (node, pos, parent) => {
    if (!node.isText || !parent) return;
    const $pos = doc.resolve(pos);
    runs.push({ pos, node, block: parent, blockStart: $pos.start() });
  });
  return runs;
}

/** Réécrit la sélection dans la casse `mode` ; rend `false` si elle est vide. */
export function applyTextCase(tr: Transaction, mode: TextCase): boolean {
  const { empty, ranges } = tr.selection;
  if (empty) return false;
  // Toutes les plages (plusieurs cellules d'un tableau), chacune avec ses bornes.
  const runs = ranges.flatMap(({ $from, $to }) =>
    textRuns(tr.doc, $from.pos, $to.pos).map((run) => ({ ...run, from: $from.pos, to: $to.pos })),
  );
  if (!runs.length) return false;
  const blockText = new Map<PMNode, string>();
  // De la fin vers le début : une réécriture qui change de longueur (« ß » → « SS ») ne
  // décale pas les morceaux qui restent à traiter.
  runs.sort((a, b) => b.pos - a.pos);
  for (const { pos, node, block, blockStart, from, to } of runs) {
    let context = blockText.get(block);
    if (context === undefined) {
      // Texte du paragraphe, un caractère par position (un nœud en ligne compte pour une espace).
      context = block.textBetween(0, block.content.size, undefined, ' ');
      blockText.set(block, context);
    }
    const start = Math.max(from, pos);
    const stop = Math.min(to, pos + node.nodeSize);
    const text = changeCase(context, start - blockStart, stop - blockStart, mode);
    if (text === context.slice(start - blockStart, stop - blockStart)) continue;
    tr.replaceWith(start, stop, tr.doc.type.schema.text(text, node.marks));
  }
  // La sélection suit seule : ses bornes sont des débuts et des fins de morceaux réécrits, qui
  // restent au début et à la fin du nouveau texte, quelle que soit sa longueur.
  return true;
}

/** Casse suivante pour Maj + F3, d'après celle de la sélection. */
function nextCase(editor: Editor): TextCase {
  const { from, to } = editor.state.selection;
  const current = caseOf(editor.state.doc.textBetween(from, to, ' ', ' '));
  return current === 'lower' ? 'upper' : current === 'upper' ? 'title' : 'lower';
}

export const TextCaseCommands = Extension.create({
  name: 'textCase',
  addCommands() {
    return {
      setTextCase:
        (mode) =>
        ({ tr, dispatch }) =>
          dispatch ? applyTextCase(tr, mode) : !tr.selection.empty,
      cycleTextCase:
        () =>
        ({ commands }) =>
          commands.setTextCase(nextCase(this.editor)),
    };
  },
  addKeyboardShortcuts() {
    return { 'Shift-F3': () => this.editor.commands.cycleTextCase() };
  },
});
