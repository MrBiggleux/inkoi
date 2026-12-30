import type { RichLink } from './richText';

/** Ce qu'un point de l'écran touche dans le texte d'un objet : un lien, ou la case d'une ligne. */
export interface RichHit {
  /** L'objet dont c'est le texte. */
  id: string;
  link?: RichLink;
  /** Ligne à cocher ou décocher. */
  line?: number;
}

/** Rayon d'une case au doigt : une zone de 44 px, quel que soit le zoom du tableau. */
const TOUCH = 22;

/**
 * La case la plus proche du doigt, à sa portée. Des zones de 44 px posées sur chaque ligne se
 * recouvriraient ; ici, entre deux cases voisines, la plus proche l'emporte.
 */
function nearestCheck(object: Element, x: number, y: number): string | undefined {
  let best = TOUCH;
  let line: string | undefined;
  for (const check of object.querySelectorAll<HTMLElement>('.wb-check')) {
    const box = check.getBoundingClientRect();
    const away = Math.hypot(x - (box.left + box.width / 2), y - (box.top + box.height / 2));
    if (away > best) continue;
    best = away;
    line = check.dataset.line;
  }
  return line;
}

/**
 * Les objets sont montés sous l'encre et ne reçoivent pas le pointeur (`.wb-objects`). Le temps de
 * la question, ils le reçoivent : le navigateur répond alors lui-même, zoom et rotation compris.
 * `touch` : au doigt, une case se prend de plus loin.
 */
export function richHit(host: Element, x: number, y: number, touch = false): RichHit | null {
  const layer = host.querySelector<HTMLElement>('.wb-objects');
  if (!layer || typeof document.elementsFromPoint !== 'function') return null;
  layer.style.pointerEvents = 'auto';
  try {
    for (const element of document.elementsFromPoint(x, y)) {
      if (!layer.contains(element)) continue;
      // Le premier objet sous le point est celui du dessus : ce qu'il recouvre ne compte pas.
      const object = element.closest<HTMLElement>('.wb-object');
      const id = object?.dataset.id;
      if (!id) continue;
      const link = element.closest<HTMLElement>('.wb-link')?.dataset.link;
      if (link) return { id, link: JSON.parse(link) as RichLink };
      const check =
        element.closest<HTMLElement>('.wb-check')?.dataset.line ??
        (touch ? nearestCheck(object, x, y) : undefined);
      return check === undefined ? { id } : { id, line: Number(check) };
    }
    return null;
  } finally {
    layer.style.pointerEvents = '';
  }
}
