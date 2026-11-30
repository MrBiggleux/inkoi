// Vidage de ce qui attend (`startPendingSaves`, `flushPendingSaves`, `delayedWrite`) : chaque
// enregistrement rend la promesse de son écriture, attendue avant de quitter ; une erreur n'arrête
// pas les autres ; un enregistrement qui en arme un autre est vidé aussi.
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  delayedWrite,
  flushPendingSaves,
  startPendingSaves,
  useDebouncedCallback,
  usePendingEdit,
} from './hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

/** Monte un composant qui expose son appel retardé. */
function mountDebounced(fn: (value: string) => unknown): (value: string) => unknown {
  let call: (value: string) => unknown = () => undefined;
  function View() {
    const debounced = useDebouncedCallback(fn, 10_000);
    useLayoutEffect(() => {
      call = debounced;
    });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(<View />));
  return (value) => call(value);
}

describe('startPendingSaves', () => {
  it('attend une écriture qui lit d’abord (un livre relit son contenu avant d’écrire)', async () => {
    const log: string[] = [];
    const save = mountDebounced(async (value) => {
      await tick(5);
      log.push('lecture');
      // Plusieurs `await` avant d'écrire : rien ne permettrait de deviner l'écriture à venir.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await tick(5);
      log.push(`écriture ${value}`);
    });
    save('livre');
    await startPendingSaves().started;
    log.push('prêt à quitter');
    expect(log).toEqual(['lecture', 'écriture livre', 'prêt à quitter']);
  });

  it('une saisie qui lève n’empêche pas les autres ; `flushPendingSaves` la lève ensuite', async () => {
    const log: string[] = [];
    function Editing() {
      usePendingEdit(() => {
        throw new Error('saisie');
      });
      return null;
    }
    root = createRoot(document.createElement('div'));
    act(() => root!.render(<Editing />));
    const later = delayedWrite(10_000);
    later(() => log.push('thème'));
    const { errors, started } = startPendingSaves();
    await started;
    expect(errors).toHaveLength(1);
    expect(log).toEqual(['thème']);
    later(() => log.push('onglets'));
    expect(() => flushPendingSaves()).toThrow('saisie');
    expect(log).toEqual(['thème', 'onglets']);
  });

  it('une saisie posée dans un document arme son enregistrement, vidé dans le même appel', async () => {
    const log: string[] = [];
    const saveDocument = mountDebounced((value) => log.push(`document ${value}`));
    let drawing: string | null = 'diagramme';
    function Diagram() {
      // Comme un dessin pas encore posé : le poser déclenche l'enregistrement du document.
      usePendingEdit(() => {
        if (drawing) saveDocument(drawing);
        drawing = null;
      });
      return null;
    }
    const other = createRoot(document.createElement('div'));
    act(() => other.render(<Diagram />));
    await startPendingSaves().started;
    expect(log).toEqual(['document diagramme']);
    act(() => other.unmount());
  });
});

describe('passages', () => {
  it('une sauvegarde retardée qui en arme une autre : les deux partent dans le même vidage', async () => {
    const log: string[] = [];
    const second = delayedWrite(10_000);
    const first = delayedWrite(10_000);
    first(() => {
      log.push('dessin');
      // Comme un dessin posé dans son document : le document a son propre enregistrement.
      second(() => log.push('document'));
    });
    await startPendingSaves().started;
    expect(log).toEqual(['dessin', 'document']);
  });
});

describe('delayedWrite', () => {
  it('une rafale fait une écriture, la dernière ; vidée sans attendre, et attendue', async () => {
    const log: string[] = [];
    const schedule = delayedWrite(10_000);
    for (const value of ['a', 'b', 'c'])
      schedule(async () => {
        await tick(5);
        log.push(value);
      });
    await startPendingSaves().started;
    expect(log).toEqual(['c']);
    // Rien ne reste en attente.
    await startPendingSaves().started;
    expect(log).toEqual(['c']);
  });

  it('part seule après le délai', async () => {
    const log: string[] = [];
    const schedule = delayedWrite(5);
    schedule(() => log.push('onglets'));
    await tick(20);
    expect(log).toEqual(['onglets']);
    await startPendingSaves().started;
    expect(log).toEqual(['onglets']);
  });
});
