// Dépôts sur un carnet : un fichier venu d'ailleurs (Finder, autre application) est importé, une
// image tirée dans la fenêtre ne l'est jamais. WebKit met l'image tirée en type `Files` : un clic
// qui bougeait un peu sur la vignette d'un papier la déposait sur la page, comme une image.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { dragEvent } from '@/test/dragEvents';
import { NotebookEditor } from './NotebookEditor';

const { importPageImage, importPdf } = vi.hoisted(() => ({
  importPageImage: vi.fn(async () => ({ ref: 'image-ajoutee', ratio: 1 })),
  importPdf: vi.fn(async () => []),
}));
vi.mock('./pageImages', async (original) => ({
  ...(await original<typeof import('./pageImages')>()),
  importPageImage,
}));
// pdf.js n'est pas chargé : seul compte que l'import soit demandé.
vi.mock('./pdfDocument', () => ({ importPdf, PdfTooLarge: class extends Error {} }));
// jsdom ne dessine pas : la page n'est ici qu'une cible de dépôt.
vi.mock('./NotebookPageView', () => ({
  NotebookPageView: ({ page }: { page: { id: string } }) => (
    <div className="notebook-page" data-page-id={page.id} />
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const svg = () =>
  new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'papier.svg', { type: 'image/svg+xml' });
const pdf = () => new File(['%PDF-1.4'], 'cours.pdf', { type: 'application/pdf' });

/** Évènement de glisser portant des fichiers, comme le moteur l'émet. */
const drag = (type: string, target: Element, files: File[] = []) =>
  dragEvent(type, target, { files });

/** Laisse finir les promesses (import) et la remise à zéro qui suit un dépôt. */
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  importPageImage.mockClear();
  importPdf.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const created = await backend.createPage({ parentId: null, title: 'Croquis', kind: 'notebook' });
  const notebook = await backend.updatePage(created.id, {
    content: { pages: [{ id: 'p1', strokes: [] }] },
  });
  await act(async () => root.render(<NotebookEditor page={notebook} />));
});

afterEach(async () => {
  // Un glisser laissé en cours par un essai ne doit pas déborder sur le suivant.
  document.dispatchEvent(new Event('pointerdown'));
  act(() => root.unmount());
  host.remove();
  await settle();
});

/** Ouvre le choix du papier et rend ses vignettes. */
function openPaperPicker() {
  const button = host.querySelector<HTMLButtonElement>(
    '.ink-toolbar button[title="Choisir le papier"]',
  );
  expect(button).not.toBeNull();
  act(() => button!.click());
  const thumbs = [
    ...document.querySelectorAll<HTMLImageElement>('.paper-picker .paper-option img'),
  ];
  expect(thumbs.length).toBeGreaterThan(1);
  return thumbs;
}

const page = () => host.querySelector('[data-page-id="p1"]')!;

describe('dépôts sur un carnet', () => {
  it('les vignettes du papier ne se tirent pas', () => {
    for (const img of openPaperPicker()) expect(img.draggable).toBe(false);
  });

  it("une vignette tirée et lâchée sur elle-même n'ajoute aucune image", async () => {
    const [thumb] = openPaperPicker();
    drag('dragstart', thumb);
    const drop = drag('drop', thumb, [svg()]);
    await settle();
    expect(importPageImage).not.toHaveBeenCalled();
    // Le dépôt est pris : le moteur n'en fait rien d'autre (ouvrir le fichier, par exemple).
    expect(drop.defaultPrevented).toBe(true);
  });

  it("une vignette lâchée sur elle-même un moment après son départ n'ajoute aucune image", async () => {
    const [thumb] = openPaperPicker();
    drag('dragstart', thumb);
    // Le geste dure : le dépôt arrive après la vérification de l'annulation du départ.
    await settle();
    drag('drop', thumb, [svg()]);
    await settle();
    expect(importPageImage).not.toHaveBeenCalled();
  });

  it("une image tirée dans la fenêtre et lâchée sur la page n'est pas importée", async () => {
    const [thumb] = openPaperPicker();
    drag('dragstart', thumb);
    drag('drop', page(), [svg()]);
    await settle();
    expect(importPageImage).not.toHaveBeenCalled();
  });

  it('une image venue du Finder est ajoutée à la page, comme avant', async () => {
    drag('dragover', page(), [svg()]);
    const drop = drag('drop', page(), [svg()]);
    await settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(importPageImage).toHaveBeenCalledTimes(1);
  });

  it('un PDF venu du Finder est importé, comme avant', async () => {
    drag('drop', page(), [pdf()]);
    await vi.waitFor(() => expect(importPdf).toHaveBeenCalledTimes(1));
    expect(importPageImage).not.toHaveBeenCalled();
  });

  it('après un glisser annulé, le premier fichier venu du Finder est importé', async () => {
    const [thumb] = openPaperPicker();
    // Geste sans glisser (`dragstart` annulé, par dnd-kit par exemple) : il finit par `pointerup`,
    // sans `dragend` ni dépôt. La fenêtre peut ensuite recevoir un fichier sans le moindre appui.
    drag('dragstart', thumb);
    drag('pointerup', thumb);
    drag('drop', page(), [svg()]);
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(1);
  });

  // Comportement de Chromium (WebView2 sous Windows), qui envoie `dragend` à l'élément tiré même
  // retiré de la page. WebKit (macOS) ne le fait pas toujours : ce cas n'y est pas garanti, voir
  // `src/lib/dragOrigin.ts`.
  it('Chromium : vignette tirée, fenêtre refermée, lâchée hors de la fenêtre, le premier fichier du Finder est importé', async () => {
    const [thumb] = openPaperPicker();
    drag('dragstart', thumb);
    // Échap referme le choix du papier pendant le glisser : la vignette quitte la page.
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(thumb.isConnected).toBe(false);
    // Lâchée hors de la fenêtre : ni dépôt ici, ni appui ; seule la vignette reçoit `dragend`
    // (Chromium ; WebKit peut ne l'envoyer à personne).
    drag('dragend', thumb);
    drag('drop', page(), [svg()]);
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(1);
  });

  it('après un glisser interne, un fichier venu du Finder est de nouveau importé', async () => {
    const [thumb] = openPaperPicker();
    // Glisser fini normalement.
    drag('dragstart', thumb);
    drag('dragend', thumb);
    drag('drop', page(), [svg()]);
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(1);
    // Glisser dont l'élément tiré a disparu (pas de `dragend`) : le dépôt suffit à tout remettre.
    drag('dragstart', thumb);
    drag('drop', page(), [svg()]);
    await settle();
    drag('drop', page(), [svg()]);
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(2);
    // Glisser abandonné hors de la fenêtre, sans `dragend` ni dépôt : le prochain appui suffit.
    drag('dragstart', thumb);
    drag('pointerdown', page());
    drag('drop', page(), [svg()]);
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(3);
  });
});
