/**
 * Prépare une expression écrite « à la française » pour le moteur de formules :
 * `3 x 4`, `12 × 3`, `10 ÷ 4`, `1 250,5` (espaces des milliers, virgule décimale).
 */
export function normalizeInline(expr: string): string {
  let out = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/(\d)\s*x\s*(?=[\d(])/gi, '$1*')
    .replace(/(\d)\s(?=\d{3}\b)/g, '$1');
  // Une virgule entre deux chiffres est décimale, sauf si elle peut séparer les arguments
  // d'une fonction écrite à l'anglaise : SUM(1,2).
  const englishCall = /[A-Za-zÀ-ÿ.]\s*\(/.test(out) && !out.includes(';');
  if (!englishCall) out = out.replace(/(\d),(\d)/g, '$1.$2');
  return out;
}
