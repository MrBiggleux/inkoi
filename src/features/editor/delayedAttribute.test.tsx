// Dessin d'un diagramme pas encore posé dans le document : posé avant de quitter (ou de changer
// de page), et quand le bloc disparaît tant que l'éditeur vit.
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { startPendingSaves } from '@/lib/hooks';
import { useDelayedAttribute } from './delayedAttribute';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
});

function mount(applied: string[], alive: () => boolean) {
  let save: (value: string) => void = () => undefined;
  function Block() {
    const delayed = useDelayedAttribute<string>((value) => applied.push(value), alive, 10_000);
    useLayoutEffect(() => {
      save = delayed.save;
    });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(<Block />));
  return (value: string) => save(value);
}

describe('useDelayedAttribute', () => {
  it('posé avant de quitter ou de changer de page (`startPendingSaves`), une fois', async () => {
    const applied: string[] = [];
    const save = mount(applied, () => true);
    save('trait 1');
    save('trait 2');
    await startPendingSaves().started;
    expect(applied).toEqual(['trait 2']);
    await startPendingSaves().started;
    expect(applied).toEqual(['trait 2']);
  });

  it('posé quand le bloc disparaît, si l’éditeur vit encore ; perdu sinon', () => {
    const applied: string[] = [];
    let alive = true;
    const save = mount(applied, () => alive);
    save('dessin');
    act(() => root!.unmount());
    root = null;
    expect(applied).toEqual(['dessin']);
    const later: string[] = [];
    const saveLater = mount(later, () => alive);
    saveLater('autre');
    alive = false;
    act(() => root!.unmount());
    root = null;
    expect(later).toEqual([]);
  });
});
