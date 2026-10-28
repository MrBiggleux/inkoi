/**
 * Outils numériques purs : arrondis « à la Excel » et mise en forme française.
 * Sans dépendance, partagés par le moteur et l'affichage.
 */

export type RoundMode = 'near' | 'up' | 'down';

/** Gomme le bruit binaire (0,1 + 0,2) en gardant 15 chiffres significatifs, comme Excel. */
export function cleanFloat(n: number): number {
  // `+ 0` transforme -0 en 0.
  return Number.isFinite(n) ? parseFloat(n.toPrecision(15)) + 0 : n;
}

/** Décale la virgule de `digits` rangs (négatif = vers la gauche) sans perte inutile. */
function shift(x: number, digits: number): number {
  return digits >= 0 ? x * 10 ** digits : x / 10 ** -digits;
}

/** Arrondi à `digits` décimales : au plus proche (moitié loin de zéro), vers le haut ou vers zéro. */
export function roundTo(n: number, digits: number, mode: RoundMode = 'near'): number {
  const scaled = cleanFloat(shift(Math.abs(n), digits));
  const r =
    mode === 'near' ? Math.round(scaled) : mode === 'up' ? Math.ceil(scaled) : Math.floor(scaled);
  const out = Math.sign(n) * shift(r, -digits);
  return out === 0 ? 0 : out;
}

/** Groupe les milliers par espaces : « 1234567 » → « 1 234 567 ». */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Format « général » : virgule décimale, au plus 10 décimales, notation E au-delà de 1e15. */
export function formatAuto(n: number): string {
  if (!Number.isFinite(n)) return '#NUM!';
  const clean = cleanFloat(n);
  if (Math.abs(clean) >= 1e15) return clean.toExponential().replace('.', ',').replace('e', 'E');
  let s = clean.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s.replace('.', ',');
}

/** Nombre de décimales fixe, milliers groupés : 1234.5 → « 1 234,50 ». */
export function formatFixed(n: number, decimals: number): string {
  if (!Number.isFinite(n)) return '#NUM!';
  const r = roundTo(n, decimals);
  if (Math.abs(r) >= 1e21) return formatAuto(r);
  const [int, dec] = Math.abs(r).toFixed(decimals).split('.');
  return (r < 0 ? '-' : '') + groupThousands(int) + (dec ? `,${dec}` : '');
}

/** Pourcentage : 0.125 → « 12,5 % » (2 décimales au plus). */
export function formatPercent(n: number): string {
  if (!Number.isFinite(n)) return '#NUM!';
  return `${formatAuto(roundTo(n * 100, 2))} %`;
}
