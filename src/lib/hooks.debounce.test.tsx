// Appel retardé (`useDebouncedCallback`) autour du démontage : ce qui attend part en quittant
// l'écran, et un appel fait après coup n'arme pas un minuteur que plus personne ne viderait.
import { act, StrictMode, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebouncedCallback } from './hooks';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let saved: string[];
let save: (value: string) => void;

/** Vue qui enregistre avec retard, comme `DatabaseView` ; `children` écrit par elle. */
function View({ children }: { children?: React.ReactNode }) {
  const debounced = useDebouncedCallback((value: string) => void saved.push(value), 500);
  // Astuce React : un rendu ne touche rien hors du composant ; l'effet tient ce repère à jour.
  useLayoutEffect(() => {
    save = debounced;
  });
  return children;
}
/** Enfant qui écrit en quittant l'écran ce qu'il tenait encore (titre d'une ligne, cellule). */
function LayoutChild() {
  useLayoutEffect(() => {
    return () => save('enfant');
  }, []);
  return null;
}
function PassiveChild() {
  useEffect(() => {
    return () => save('enfant');
  }, []);
  return null;
}

function mount(node: React.ReactNode) {
  const root = createRoot(document.createElement('div'));
  act(() => root.render(node));
  return () => act(() => root.unmount());
}

beforeEach(() => {
  saved = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('appel retardé et démontage', () => {
  it('attend le délai, et part au démontage s’il attendait encore', () => {
    const unmount = mount(<View />);
    save('un');
    save('deux');
    expect(saved).toEqual([]);
    act(() => vi.advanceTimersByTime(500));
    expect(saved).toEqual(['deux']);
    save('trois');
    unmount();
    expect(saved).toEqual(['deux', 'trois']);
  });

  it('un appel fait après le démontage s’exécute tout de suite', () => {
    const unmount = mount(<View />);
    unmount();
    save('après');
    expect(saved).toEqual(['après']);
    act(() => vi.advanceTimersByTime(1000));
    expect(saved).toEqual(['après']);
  });

  it('un enfant qui écrit dans le nettoyage d’un `useLayoutEffect` passe avant : une seule écriture', () => {
    const unmount = mount(
      <View>
        <LayoutChild />
      </View>,
    );
    save('vue');
    unmount();
    expect(saved).toEqual(['enfant']);
  });

  it('dans celui d’un `useEffect`, il passe après la vue : écrit quand même, sans attendre', () => {
    const unmount = mount(
      <View>
        <PassiveChild />
      </View>,
    );
    save('vue');
    unmount();
    expect(saved).toEqual(['vue', 'enfant']);
    act(() => vi.advanceTimersByTime(1000));
    expect(saved).toEqual(['vue', 'enfant']);
  });

  it('en mode strict (effets rejoués une fois), l’appel reste retardé', () => {
    const unmount = mount(
      <StrictMode>
        <View />
      </StrictMode>,
    );
    save('un');
    expect(saved).toEqual([]);
    act(() => vi.advanceTimersByTime(500));
    expect(saved).toEqual(['un']);
    unmount();
  });
});
