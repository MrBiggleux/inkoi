import { useEffect, useRef, type RefObject } from 'react';
import { focusLayer, focusLost, focusOrigin, refocus } from './focus';

/** Ce qui peut prendre le focus par nature : une ancre posée à un point de l'écran ne le peut pas. */
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';

/**
 * Focus d'une couche passagère (menu, popover) ouverte depuis `opener` (`null` : fermée), rendue
 * dans `layer`. Refermée alors qu'elle avait le focus (entrée choisie, Échap depuis une entrée),
 * elle le rend à `opener` (ou à ce qui le porte, `refocus`) au lieu de le laisser retomber sur
 * `<body>` avec elle. Quand `opener` ne peut pas le prendre (menu ouvert à un point, par un clic
 * droit dans le vide ; ancre dans le texte d'un éditeur), c'est l'élément qui avait le focus à
 * l'ouverture qui en tient lieu.
 *
 * - Seulement si la couche a servi : ouverte depuis `opener` (au clavier, ou d'un clic), ou
 *   touchée depuis (focus ou pointeur dedans). Un sous-menu ouvert au survol, puis refermé sans
 *   qu'on y soit entré, ne prend le focus à personne.
 * - Seulement si le focus est perdu : après un clic ailleurs, il va là où l'on a cliqué ; une
 *   fenêtre ouverte par une entrée, ou le code qui rend le focus au texte, gardent la main.
 * - Tant qu'elle est ouverte, ce qui s'ouvre depuis une de ses entrées prend `opener` pour
 *   origine (`focusLayer`, `focusOrigin`).
 */
export function useFocusReturn(layer: RefObject<HTMLElement | null>, opener: HTMLElement | null) {
  // Ouverture en cours (voir le nettoyage de l'effet).
  const opening = useRef<object | null>(null);
  useEffect(() => {
    const node = layer.current;
    if (!opener || !node) return;
    const token = {};
    opening.current = token;
    const origin = focusOrigin();
    // Déjà dans la couche à l'ouverture : un champ `autoFocus` de son contenu.
    const inside = !!origin && node.contains(origin);
    const target =
      origin && !inside && !opener.matches(FOCUSABLE) && !opener.contains(origin) ? origin : opener;
    focusLayer(node, target);
    let used = !!origin && (inside || opener.contains(origin));
    const use = () => {
      used = true;
    };
    node.addEventListener('focusin', use);
    node.addEventListener('pointerdown', use, true);
    return () => {
      node.removeEventListener('focusin', use);
      node.removeEventListener('pointerdown', use, true);
      // Un instant plus tard : en développement, React rejoue une fois chaque effet (mode
      // strict), et ce nettoyage-là n'est pas une fermeture. L'effet rejoué a alors déjà posé son
      // propre jeton ; sans cette garde, un champ `autoFocus` de la couche perdait le focus dès
      // l'ouverture.
      queueMicrotask(() => {
        if (opening.current !== token) return;
        opening.current = null;
        if (used && focusLost(node)) refocus(target);
      });
    };
  }, [layer, opener]);
}
