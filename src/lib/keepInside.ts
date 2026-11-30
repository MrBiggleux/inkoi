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

/**
 * Menu ouvert sous son bouton (`top: calc(100% + …)`) : gardé dans la largeur (`keepInside`), et
 * ouvert au-dessus (`data-above`, règle dans la feuille du menu) quand il dépasserait le bas de la
 * fenêtre alors qu'il y a plus de place au-dessus du bouton (barre de la sélection près du bas).
 */
export function keepInView(el: HTMLElement | null, margin = 8) {
  if (!el) return;
  keepInside(el);
  delete el.dataset.above;
  // Ce par rapport à quoi le menu est placé : son bouton, ou la barre qui le porte.
  const anchor = (el.offsetParent ?? el.parentElement)?.getBoundingClientRect();
  if (!anchor) return;
  const rect = el.getBoundingClientRect();
  const room = window.innerHeight - margin;
  if (rect.bottom > room && anchor.top > room - anchor.bottom) el.dataset.above = '';
}
