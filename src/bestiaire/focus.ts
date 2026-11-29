// Focus du kit : il ne retombe jamais sur `<body>`. Ce qui disparaît avec le focus (tiroir du dock,
// zone repliée) le rend à l'élément qui l'avait, sinon à un conteneur de la page (`restFocus`).

/** Bouton ou lien pressé : celui qui ouvre, même si le navigateur ne lui donne pas le focus. */
const PRESSABLE = 'button, [role="button"], a[href]';
let pressed: Element | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => {
      pressed = (e.target as Element | null)?.closest?.(PRESSABLE) ?? null;
    },
    true,
  );
  // Une touche après le clic : ce qui s'ouvre ensuite ne vient pas de ce bouton.
  document.addEventListener('keydown', () => void (pressed = null), true);
}

/**
 * Élément d'où vient une ouverture (fenêtre, tiroir, palette), à qui rendre le focus à la
 * fermeture : celui qui a le focus, sinon le bouton pressé à l'instant. Sous macOS, WebKit ne
 * donne pas le focus à un bouton cliqué, et le retire à l'élément qui l'avait : sans ce repère,
 * une fenêtre ouverte à la souris n'aurait personne à qui le rendre.
 */
export function focusOrigin(): Element | null {
  const active = document.activeElement;
  if (active && active !== document.body) return active;
  return pressed?.isConnected ? pressed : null;
}

/** Le focus est perdu : nulle part, sur `<body>`, ou dans `leaving`, qui va disparaître. */
export function focusLost(leaving?: Element | null): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !!leaving?.contains(active);
}

/** Le focus attend sur un conteneur (`restFocus`), faute d'un meilleur endroit. */
export const focusResting = () =>
  document.activeElement instanceof HTMLElement &&
  document.activeElement.dataset.focusRest !== undefined;

/**
 * Pose le focus sur un conteneur qui n'est pas une commande (surface de contenu, zone de la page) :
 * Tab mène ensuite à son premier élément et, s'il défile, les flèches le font défiler.
 *
 * `tabindex="-1"` n'est posé que le temps où il garde le focus : laissé en place, tout clic dans
 * un vide de la page donnerait le focus au conteneur. `data-focus-rest` retire l'anneau
 * (`bestiaire.css`) : autour de toute une page, il n'indiquerait rien.
 */
export function restFocus(element: HTMLElement) {
  if (document.activeElement === element) return;
  element.setAttribute('tabindex', '-1');
  element.dataset.focusRest = '';
  element.addEventListener(
    'blur',
    () => {
      element.removeAttribute('tabindex');
      delete element.dataset.focusRest;
    },
    { once: true },
  );
  element.focus({ preventScroll: true });
}
