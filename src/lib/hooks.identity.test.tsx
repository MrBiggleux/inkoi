// Stabilité des valeurs rendues par les hooks à état dérivé (#149). Un objet ou un tableau
// recréé à chaque rendu relance sans fin un composant qui le compare (`!==`) ou qui en dépend
// dans un effet : deux boucles de rendus trouvées pendant le remaniement, à ne pas reproduire.
import { act, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { useLinkPreview } from './useLinkPreview';
import { useSearch } from './useSearch';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let unmount: (() => void) | undefined;
afterEach(() => unmount?.());

/** Rend `useValue` puis force deux nouveaux rendus ; renvoie les valeurs vues à chaque rendu. */
function renders<T>(useValue: () => T): T[] {
  const seen: T[] = [];
  let rerender = () => {};
  function Probe() {
    const [, force] = useReducer((n: number) => n + 1, 0);
    rerender = force;
    seen.push(useValue());
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  unmount = () => act(() => root.unmount());
  act(() => root.render(<Probe />));
  act(() => rerender());
  act(() => rerender());
  return seen;
}

const never = () => new Promise<never>(() => {});

describe('identité stable des hooks à état dérivé (#149)', () => {
  it('useSearch : la même liste vide d’un rendu à l’autre, avec ou sans requête', () => {
    for (const key of [null, 'requête']) {
      const seen = renders(() => useSearch(key, never).items);
      expect(seen.length).toBeGreaterThanOrEqual(3);
      expect(new Set(seen).size, String(key)).toBe(1);
    }
  });

  it('useLinkPreview : le même aperçu minimal pendant le chargement', () => {
    const seen = renders(() => useLinkPreview('https://example.com/page'));
    expect(seen.every((s) => s.loading)).toBe(true);
    expect(new Set(seen.map((s) => s.preview)).size).toBe(1);
  });
});
