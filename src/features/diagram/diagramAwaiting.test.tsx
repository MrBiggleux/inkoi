// Diagramme reçu d'un autre appareil avant son journal (#646) : il se lit, sans palette de
// formes, avec un avis ; sans attente, il s'écrit comme avant.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { DiagramEditor } from './DiagramEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let host: HTMLDivElement;
let root: Root;
let diagram: Page;

beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  diagram = await backend.createPage({ parentId: null, title: 'Schéma', kind: 'diagram' });
});

afterEach(async () => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  host.remove();
  await settle();
});

async function open(awaiting: boolean) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  await act(async () => root.render(<DiagramEditor page={diagram} />));
  await settle();
}

describe('diagramme qui attend son journal', () => {
  it('se lit, sans palette de formes, avec un avis', async () => {
    await open(true);
    expect(host.querySelector('.page-notice')?.textContent).toMatch(/autre appareil/);
    expect(host.querySelector('.react-flow')).not.toBeNull();
    expect(host.querySelector('[aria-label="Bibliothèque de formes"]')).toBeNull();
  });

  it('avant la réponse du moteur : rien ne se monte', async () => {
    vi.spyOn(backend, 'awaitsJournal').mockReturnValue(new Promise(() => {}));
    await act(async () => root.render(<DiagramEditor page={diagram} />));
    expect(host.querySelector('.react-flow')).toBeNull();
    expect(host.querySelector('[aria-label="Bibliothèque de formes"]')).toBeNull();
  });

  it('sans attente, s’écrit comme avant', async () => {
    await open(false);
    expect(host.querySelector('.page-notice')).toBeNull();
    expect(host.querySelector('[aria-label="Bibliothèque de formes"]')).not.toBeNull();
  });
});
