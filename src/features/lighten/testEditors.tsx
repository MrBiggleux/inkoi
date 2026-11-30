// Outillage commun aux tests qui montent un vrai éditeur (document ou fiche d'une ligne) pendant
// un vrai `lightenPages`, sur le moteur de démonstration.
import { act } from 'react';
import { vi } from 'vitest';
import { backend } from '@/lib/backend';
import { lightenPages } from './lighten';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Ce que jsdom n'a pas et que l'éditeur appelle.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;
Element.prototype.scrollIntoView ??= () => {};
// Animations réduites ou non (`lib/motion.ts`) : la fiche défile jusqu'à la tâche qu'on ouvre.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as Record<string, unknown>).ResizeObserver ??= Observer;
(globalThis as Record<string, unknown>).IntersectionObserver ??= Observer;
// Orthographe : pas de Worker dans jsdom, le correcteur ne répond jamais.
(globalThis as Record<string, unknown>).Worker ??= class {
  onmessage: unknown = null;
  postMessage() {}
  terminate() {}
};

export const PNG = 'data:image/png;base64,iVBORw0KGgo=';
export const paragraph = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
// i18n-ignore : contenu d'essai, jamais affiché par l'application.
export const picture = { type: 'image', attrs: { src: PNG, alt: 'Plage', caption: 'La plage' } };

/** Laisse passer les promesses en attente, puis `ms` millisecondes. */
export const settle = (ms = 0) =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((done) => setTimeout(done, ms));
  });

/** Tape dans le champ de légende de l'image, un `<input>` que la lecture seule ne désactive pas. */
export async function typeCaption(host: HTMLElement, caption: string) {
  const input = host.querySelector<HTMLInputElement>('input.image-caption');
  // i18n-ignore : erreur d'un test, jamais affichée par l'application.
  if (!input) throw new Error('champ de légende introuvable');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, caption);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Allège la page. `during` s'exécute une fois la page convertie par le moteur, avant la fin du
 * gel (au premier passage seulement) ; `before`, la page gelée mais pas encore convertie. Rend le
 * compte rendu et le nombre de passages de conversion.
 */
export async function lightenWhile(
  id: string,
  during: () => Promise<void>,
  before: () => Promise<void> = async () => {},
) {
  const original = backend.lightenPage;
  let passes = 0;
  const spy = vi.spyOn(backend, 'lightenPage').mockImplementation(async function (pageId) {
    passes += 1;
    if (passes === 1) await before();
    const done = await original.call(backend, pageId);
    if (passes === 1) await during();
    return done;
  });
  // Hors d'un `act` englobant : il retiendrait le montage d'un éditeur jusqu'à la fin du passage.
  const report = await lightenPages([id]);
  await settle(750);
  spy.mockRestore();
  return { report, passes };
}
