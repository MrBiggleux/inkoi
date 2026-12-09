// Carnet reçu d'un autre appareil avant son journal (#646) : il se lit, et rien ne s'y écrit
// jusqu'à son arrivée. Sans attente, il s'écrit comme avant.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { dragEvent } from '@/test/dragEvents';
import { NotebookEditor } from './NotebookEditor';

const { importPageImage } = vi.hoisted(() => ({
  importPageImage: vi.fn(async () => ({ ref: 'image-ajoutee', ratio: 1 })),
}));
vi.mock('./pageImages', async (original) => ({
  ...(await original<typeof import('./pageImages')>()),
  importPageImage,
}));
// jsdom ne dessine pas : la page n'est ici qu'une cible.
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const svg = () =>
  new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'papier.svg', { type: 'image/svg+xml' });

let host: HTMLDivElement;
let root: Root;
let notebook: Page;

beforeEach(async () => {
  importPageImage.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const created = await backend.createPage({ parentId: null, title: 'Carnet', kind: 'notebook' });
  notebook = await backend.updatePage(created.id, {
    content: { pages: [{ id: 'p1', strokes: [] }] },
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  host.remove();
  await settle();
});

async function open(awaiting: boolean) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  await act(async () => root.render(<NotebookEditor page={notebook} />));
  await settle();
}

const toolbar = () => host.querySelector('.ink-toolbar')!;
const body = () => host.querySelector('.notebook-body')!;
const notice = () => host.querySelector('.page-notice');

describe('carnet qui attend son journal', () => {
  it('se lit, sans barre ni pages actives, avec un avis', async () => {
    await open(true);
    expect(notice()?.textContent).toMatch(/autre appareil/);
    expect(toolbar().hasAttribute('inert')).toBe(true);
    expect(toolbar().classList.contains('awaiting')).toBe(true);
    expect(body().hasAttribute('inert')).toBe(true);
  });

  it("n'ajoute pas un fichier déposé", async () => {
    await open(true);
    const page = host.querySelector('[data-page-id="p1"]')!;
    act(() => {
      dragEvent('dragover', page, { files: [svg()] });
      dragEvent('drop', page, { files: [svg()] });
    });
    await settle();
    expect(importPageImage).not.toHaveBeenCalled();
  });

  it('ne colle pas une image du presse-papiers', async () => {
    await open(true);
    const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { files: [svg()] },
    });
    act(() => {
      document.body.dispatchEvent(event);
    });
    await settle();
    expect(importPageImage).not.toHaveBeenCalled();
  });

  it('avant la réponse du moteur : éteint, sans avis ni barre grisée', async () => {
    vi.spyOn(backend, 'awaitsJournal').mockReturnValue(new Promise(() => {}));
    await act(async () => root.render(<NotebookEditor page={notebook} />));
    expect(notice()).toBeNull();
    expect(toolbar().hasAttribute('inert')).toBe(true);
    expect(toolbar().classList.contains('awaiting')).toBe(false);
    expect(body().hasAttribute('inert')).toBe(true);
  });

  it('sans attente, s’écrit comme avant', async () => {
    await open(false);
    expect(notice()).toBeNull();
    expect(toolbar().hasAttribute('inert')).toBe(false);
    expect(toolbar().classList.contains('awaiting')).toBe(false);
    expect(body().hasAttribute('inert')).toBe(false);
    const page = host.querySelector('[data-page-id="p1"]')!;
    act(() => {
      dragEvent('dragover', page, { files: [svg()] });
      dragEvent('drop', page, { files: [svg()] });
    });
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(1);
    const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { files: [svg()] },
    });
    act(() => {
      document.body.dispatchEvent(event);
    });
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(2);
  });
});
