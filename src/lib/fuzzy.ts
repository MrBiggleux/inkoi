import { foldQuery, foldText } from './fold';

/**
 * Score de correspondance floue (#73, repris de la palette de Gitsune) : les lettres de la
 * requête doivent apparaître dans l'ordre ; une suite contiguë et un début de mot comptent
 * plus, une sous-chaîne exacte encore plus (et davantage en tête). Par la règle commune du repli
 * (`foldText` : « reglages » trouve « Réglages », « coeur » trouve « Cœur »). `-1` : pas de
 * correspondance.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = foldQuery(query);
  if (!q) return 0;
  const t = foldText(text);
  const direct = t.indexOf(q);
  if (direct >= 0)
    return 1000 - direct + (direct === 0 || /[\s/_.-]/.test(t[direct - 1]) ? 200 : 0);
  let score = 0;
  let last = -2;
  let from = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    const index = t.indexOf(ch, from);
    if (index < 0) return -1;
    score += index === last + 1 ? 12 : 1;
    if (index === 0 || /[\s/_.-]/.test(t[index - 1])) score += 8;
    last = index;
    from = index + 1;
  }
  return score;
}
