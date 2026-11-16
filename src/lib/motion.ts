/**
 * Animations coupées (#68) : par le thème (`data-motion='off'` sur `<html>`, réglage
 * « Animations ») ou par le système (« réduire les animations »). Pour ce que le CSS ne couvre
 * pas : défilements et animations lancés en JavaScript.
 */
export function reducedMotion(): boolean {
  return (
    document.documentElement.dataset.motion === 'off' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Défilement doux, ou immédiat si les animations sont coupées. */
export const scrollBehavior = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth');
