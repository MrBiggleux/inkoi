import { useSyncExternalStore } from 'react';
import type { SystemContrast } from '@/store/theme';
import { useThemeStore } from '@/store/theme';

/**
 * Media query du système, ou rien là où `matchMedia` n'existe pas (jsdom) : le module se charge
 * alors quand même, et la requête vaut « non ». Il est importé par l'éditeur (ambiance d'une page,
 * `features/appearance/mood.ts`), donc par ses tests.
 */
const query = (media: string) =>
  typeof window.matchMedia === 'function' ? window.matchMedia(media) : null;
const contrastQuery = query('(prefers-contrast: more)');
/** Couleurs forcées : thème de contraste de Windows (le navigateur impose ses couleurs). */
const forcedQuery = query('(forced-colors: active)');

/**
 * Suit une media query.
 *
 * Astuce React : `useSyncExternalStore` est fait pour une source externe à React (ici le
 * système) ; c'est l'équivalent d'un `fromEvent` RxJS côté Angular, sans `useEffect` ni état
 * en double.
 */
function useMedia(query: MediaQueryList | null) {
  return useSyncExternalStore(
    (notify) => {
      query?.addEventListener('change', notify);
      return () => query?.removeEventListener('change', notify);
    },
    () => query?.matches ?? false,
  );
}

/**
 * Contraste demandé par le système à cet instant, hors de React : pour la première image, avant
 * le premier rendu (`app/firstPaint.ts`). Même règle que `useSystemContrast`.
 */
export function currentSystemContrast(follow: boolean): SystemContrast {
  const forced = forcedQuery?.matches ?? false;
  const contrast = contrastQuery?.matches ?? false;
  return { high: follow && (contrast || forced), forced: follow && forced };
}

/** Contraste élevé demandé par le système, si le réglage « Suivre le contraste » est actif. */
export function useSystemContrast(): SystemContrast {
  const follow = useThemeStore((s) => s.systemContrast);
  // Astuce React : deux appels séparés, jamais `a || useMedia(…)` (un hook ne s'appelle pas
  // sous condition : leur ordre doit rester le même à chaque rendu).
  const contrast = useMedia(contrastQuery);
  const forced = useMedia(forcedQuery);
  return { high: follow && (contrast || forced), forced: follow && forced };
}
