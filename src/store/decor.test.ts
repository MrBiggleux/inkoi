import { beforeEach, describe, expect, it } from 'vitest';
import { useDecor } from './decor';

describe('sélecteur de décorations (#91)', () => {
  beforeEach(() => useDecor.setState({ adder: null, pickerOpen: false, wanted: false }));

  it('reste ouvert quand l’éditeur se réinscrit dans le même passage', async () => {
    const off = useDecor.getState().register(() => undefined);
    useDecor.getState().openPicker();
    // Comme React : nettoyage de l'ancien effet, puis nouvel effet, sans attendre.
    off();
    useDecor.getState().register(() => undefined);
    await Promise.resolve();
    expect(useDecor.getState().pickerOpen).toBe(true);
  });

  it('se ferme quand l’éditeur disparaît', async () => {
    const off = useDecor.getState().register(() => undefined);
    useDecor.getState().openPicker();
    off();
    await Promise.resolve();
    expect(useDecor.getState()).toMatchObject({ adder: null, pickerOpen: false });
  });
});
