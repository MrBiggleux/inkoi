import { describe, expect, it } from 'vitest';
import { answer, askConfirm, useConfirmations } from './confirm';

const demande = { title: 'Supprimer ?', confirmLabel: 'Supprimer', danger: true };

describe('askConfirm', () => {
  it('se résout par la réponse, puis la fenêtre se ferme', async () => {
    const reponse = askConfirm(demande);
    expect(useConfirmations.getState().pending?.title).toBe('Supprimer ?');
    answer(true);
    await expect(reponse).resolves.toBe(true);
    expect(useConfirmations.getState().pending).toBeNull();
    // Le texte reste affiché pendant l'animation de fermeture.
    expect(useConfirmations.getState().shown?.title).toBe('Supprimer ?');
  });

  it('une nouvelle demande annule la précédente', async () => {
    const premiere = askConfirm(demande);
    const seconde = askConfirm({ ...demande, title: 'Effacer ?' });
    await expect(premiere).resolves.toBe(false);
    answer(false);
    await expect(seconde).resolves.toBe(false);
  });

  it('répondre sans demande en cours ne fait rien', () => {
    expect(() => answer(true)).not.toThrow();
  });
});
