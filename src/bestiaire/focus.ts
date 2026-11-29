// Focus du kit : il ne retombe jamais sur `<body>`. Ce qui disparaît avec le focus (tiroir du dock,
// zone repliée) le rend à l'élément qui l'avait, sinon à un conteneur de la page (`restFocus`).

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
