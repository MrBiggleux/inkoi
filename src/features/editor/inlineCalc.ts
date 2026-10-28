import { Extension, InputRule } from '@tiptap/core';
import { evaluateExpression, formatValue, isError, normalizeInline } from '@/lib/formula';

/** Au-delà, on ne cherche plus d'expression : un calcul en ligne reste court. */
const MAX_LENGTH = 160;

/** Un vrai calcul : au moins un opérateur entre deux termes, ou un appel de fonction. */
const looksLikeMath = (expr: string) =>
  /[\d)%]\s*[-+*/^]\s*[\d(]/.test(expr) || /[A-Za-zÀ-ÿ.]+\s*\(/.test(expr);

/**
 * Cherche, à la fin de `text`, l'expression la plus longue qui se calcule sans erreur.
 * Les points de départ possibles sont le début du texte et chaque espace ou ponctuation :
 * « Total : 12 * 3 + 4 » donne « 12 * 3 + 4 ».
 */
export function evaluateInline(text: string): { expr: string; result: string } | null {
  const source = text.slice(-MAX_LENGTH);
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (/[\s:;,!?«»"']/.test(source[i])) starts.push(i + 1);
  for (const start of starts) {
    const expr = source.slice(start).trim();
    if (!expr || !looksLikeMath(expr)) continue;
    const value = evaluateExpression(normalizeInline(expr));
    if (value === null || isError(value) || typeof value === 'string') continue;
    return { expr, result: formatValue(value) };
  }
  return null;
}

/**
 * Calcul dans le texte : taper « 1250 * 12 = » suivi d'une espace ajoute le résultat.
 * Retour arrière juste après annule l'ajout (comportement des règles de saisie TipTap).
 */
export const InlineCalc = Extension.create({
  name: 'inlineCalc',

  addInputRules() {
    return [
      new InputRule({
        find: /=\s$/,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.spec.code || $from.marks().some((m) => m.type.name === 'code'))
            return null;
          const before = state.doc.textBetween($from.start(), range.from, '\n');
          const found = evaluateInline(before);
          if (!found) return null;
          state.tr.insertText(`= ${found.result} `, range.from, range.to);
        },
      }),
    ];
  },
});
