import { focusLost, focusResting, refocus, restFocus } from '@/bestiaire/focus';
import { useActiveEditor } from '@/features/editor/activeEditor';

/**
 * Focus de la coque (docs/UI.md §4) : il ne retombe jamais sur `<body>`. Ce qui se ferme sans être
 * une fenêtre du kit (la palette de commandes, un tiroir de panneaux) rend le focus par ici : à
 * l'élément qui l'avait, sinon à un élément utile de la page.
 */

/** Au doigt, poser le curseur dans le texte ferait monter le clavier virtuel sans raison. */
const byTouch = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

/**
 * Surface de contenu : le conteneur défilant de la vue (page, Accueil, Bibliothèque), pour que les
 * flèches et Page suivante la fassent défiler ; sinon la surface elle-même.
 */
function surface(): HTMLElement | null {
  const main = document.querySelector<HTMLElement>('main.main');
  if (!main) return null;
  const scroller = [...main.children].find(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && /auto|scroll/.test(getComputedStyle(child).overflowY),
  );
  return scroller ?? main;
}

/** Pose le focus sur la surface de contenu (Accueil, Bibliothèque) : Tab mène à son premier élément. */
export function focusSurface() {
  const target = surface();
  if (target) restFocus(target);
}

/**
 * Pose le focus sur un élément utile de la page : le texte du document ouvert, sinon la surface de
 * contenu, d'où Tab mène au premier élément de la page.
 */
export function focusPage() {
  const editor = useActiveEditor.getState().editor;
  if (editor?.isEditable && editor.view.dom.isConnected && !byTouch()) {
    // `view.focus()` garde la sélection du document et ne fait pas défiler la page.
    editor.view.focus();
    if (!focusLost()) return;
  }
  const target = surface();
  if (target) restFocus(target);
}

/**
 * Rend le focus à `origin` (l'élément qui l'avait avant l'ouverture) s'il est perdu ; à défaut, à
 * la page. Ne fait rien si le focus est déjà ailleurs : une commande qui l'a posé elle-même garde
 * la main.
 */
export function returnFocus(origin: Element | null, leaving?: Element | null) {
  if (!focusLost(leaving)) return;
  if (!leaving?.contains(origin)) refocus(origin);
  if (focusLost(leaving)) focusPage();
}

/** Durée de la veille de `holdFocus` : le temps qu'une page ouverte par la commande s'affiche. */
const HOLD_MS = 2000;
let release: (() => void) | undefined;

/**
 * Rend le focus (`returnFocus`), puis veille le temps que les effets d'une commande s'affichent :
 * une commande peut retirer de l'écran l'élément qui vient de reprendre le focus (autre page, autre
 * vue, zone repliée, mode focus), et il retomberait alors sur `<body>`. Tant que rien d'autre ne
 * l'a pris, il revient à la page ; posé faute de mieux sur la surface de contenu, il passe au
 * texte du document dès que celui-ci est là.
 *
 * La veille s'arrête au premier geste (touche, pointeur) : le focus est alors à l'utilisateur.
 * Renvoie son arrêt.
 */
export function holdFocus(origin: Element | null, leaving?: Element | null): () => void {
  release?.();
  returnFocus(origin, leaving);
  const until = performance.now() + HOLD_MS;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', stop, true);
    window.removeEventListener('pointerdown', stop, true);
    if (release === stop) release = undefined;
  };
  const watch = () => {
    // Perdu, ou en attente sur la surface de contenu : la page, et son texte s'il est arrivé.
    if (focusLost() || focusResting()) focusPage();
    if (performance.now() < until) frame = requestAnimationFrame(watch);
    else stop();
  };
  frame = requestAnimationFrame(watch);
  window.addEventListener('keydown', stop, true);
  window.addEventListener('pointerdown', stop, true);
  release = stop;
  return stop;
}
