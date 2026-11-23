/**
 * Garde un menu flottant dans la zone visible : décalage horizontal (en pixels) qui ramène
 * `[left, right]` entre les bords `[min, max]`, à `margin` près. Un menu plus large que la zone
 * s'aligne sur son bord gauche (le début du texte reste lisible).
 */
export function horizontalShift(
  box: { left: number; right: number },
  bounds: { left: number; right: number },
  margin = 8,
): number {
  const min = bounds.left + margin;
  const max = bounds.right - margin;
  if (box.right - box.left > max - min) return min - box.left;
  if (box.left < min) return min - box.left;
  if (box.right > max) return max - box.right;
  return 0;
}

/** Zone qui découpe `el` : son premier ancêtre qui masque ce qui dépasse, sinon la fenêtre. */
function clipBounds(el: HTMLElement): { left: number; right: number } {
  let left = 0;
  let right = document.documentElement.clientWidth || window.innerWidth;
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowX;
    if (overflow !== 'visible') {
      const rect = node.getBoundingClientRect();
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
      break;
    }
  }
  return { left, right };
}

/**
 * Décale `el` (propriété CSS `translate`, indépendante du `transform` des animations) pour qu'il
 * ne sorte pas de la zone qui le découpe. À appeler après son affichage.
 */
export function keepInside(el: HTMLElement | null) {
  if (!el) return;
  el.style.translate = '';
  const rect = el.getBoundingClientRect();
  const shift = horizontalShift(rect, clipBounds(el));
  if (shift) el.style.translate = `${Math.round(shift)}px 0`;
}
