// Origine d'un glisser : un fichier déposé ne compte que s'il vient d'ailleurs que de la fenêtre.
import { afterEach, describe, expect, it } from 'vitest';
import { draggedFromApp, droppedFiles } from './dragOrigin';

const data = (...files: File[]) => ({ files }) as unknown as DataTransfer;
const image = () => new File(['x'], 'image.png', { type: 'image/png' });

// Un glisser laissé en cours par un essai ne doit pas déborder sur le suivant.
afterEach(() => document.dispatchEvent(new Event('pointerdown')));

describe('origine des glisser', () => {
  it("garde les fichiers d'un glisser venu d'ailleurs", () => {
    expect(draggedFromApp()).toBe(false);
    expect(droppedFiles(data(image()))).toHaveLength(1);
    expect(droppedFiles(null)).toEqual([]);
  });

  it("n'en rend aucun pendant un glisser parti de la fenêtre", () => {
    const img = document.createElement('img');
    document.body.append(img);
    // Arrêter la propagation ne cache pas le départ (écoute en phase de capture).
    img.addEventListener('dragstart', (e) => e.stopPropagation());
    img.dispatchEvent(new Event('dragstart', { bubbles: true }));
    expect(draggedFromApp()).toBe(true);
    expect(droppedFiles(data(image()))).toEqual([]);
    img.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(droppedFiles(data(image()))).toHaveLength(1);
    img.remove();
  });

  it("un dragstart non annulé reste armé après un tour, jusqu'au dépôt", async () => {
    const img = document.createElement('img');
    document.body.append(img);
    img.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    // Un vrai dépôt arrive bien après le départ : la vérification de l'annulation est passée.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(draggedFromApp()).toBe(true);
    expect(droppedFiles(data(image()))).toEqual([]);
    img.remove();
  });

  // Comportement de Chromium ; WebKit peut n'envoyer `dragend` à personne (voir le module).
  it("Chromium : l'élément tiré retiré de la page reçoit encore dragend, remis à zéro", () => {
    const img = document.createElement('img');
    document.body.append(img);
    img.dispatchEvent(new Event('dragstart', { bubbles: true }));
    // Fenêtre refermée pendant le glisser : le document ne voit plus passer sa fin.
    img.remove();
    img.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(draggedFromApp()).toBe(false);
  });

  it("dragend arrêté par l'élément tiré ne cache pas la fin du glisser", () => {
    const img = document.createElement('img');
    document.body.append(img);
    img.addEventListener('dragend', (e) => e.stopImmediatePropagation());
    img.dispatchEvent(new Event('dragstart', { bubbles: true }));
    img.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(draggedFromApp()).toBe(false);
    img.remove();
  });

  it("un dragstart annulé n'arme pas : aucun glisser n'a lieu", async () => {
    const img = document.createElement('img');
    document.body.append(img);
    // Ce que fait dnd-kit pendant ses glisser, sur `window`.
    const cancel = (e: Event) => e.preventDefault();
    window.addEventListener('dragstart', cancel);
    img.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    window.removeEventListener('dragstart', cancel);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(draggedFromApp()).toBe(false);
    img.remove();
  });

  it.each(['pointerup', 'pointerdown'])('%s remet à zéro, même arrêté en route', (type) => {
    const img = document.createElement('img');
    document.body.append(img);
    img.dispatchEvent(new Event('dragstart', { bubbles: true }));
    expect(draggedFromApp()).toBe(true);
    img.addEventListener(type, (e) => e.stopPropagation());
    img.dispatchEvent(new Event(type, { bubbles: true }));
    expect(draggedFromApp()).toBe(false);
    img.remove();
  });
});
