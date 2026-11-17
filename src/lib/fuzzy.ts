/**
 * Score de correspondance floue (#73, repris de la palette de Gitsune) : les lettres de la
 * requête doivent apparaître dans l'ordre ; une suite contiguë et un début de mot comptent
 * plus, une sous-chaîne exacte encore plus (et davantage en tête). Insensible à la casse et aux
 * accents (« reglages » trouve « Réglages »). `-1` : pas de correspondance.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = fold(query.trim());
  if (!q) return 0;
  const t = fold(text);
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

/** Minuscules sans accents, même longueur que le texte d'origine pour les lettres courantes. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
