import type { KeyboardEvent } from 'react';

/**
 * Touche tenue : le navigateur presse le bouton à chaque répétition. Un bouton qui agit hors de la
 * page n'agit qu'une fois par appui.
 */
export function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}
