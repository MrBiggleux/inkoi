// Lot W1.6 (ADR 0023 § 5) : le mode `board` ne se crée plus. Un diagramme vide ne propose plus
// « Commencer un tableau blanc », dans la page Diagramme comme dans le bloc d'un document (le même
// canevas) ; un diagramme déjà en mode tableau, même vide, garde ses outils.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGES, translate } from '@/i18n';
import { backend } from '@/lib/backend';
import { DiagramCanvas, DiagramEditor } from './DiagramEditor';
import type { DiagramContent } from './model';
import { emptyDiagram } from './ops';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  host.remove();
  await settle();
});

const starts = () =>
  [...host.querySelectorAll('.dg-empty button')].map((button) => button.textContent?.trim());

async function page(content: DiagramContent | null) {
  const created = await backend.createPage({ parentId: null, title: 'Schéma', kind: 'diagram' });
  const stored = content ? await backend.updatePage(created.id, { content }) : created;
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(false);
  await act(async () => root.render(<DiagramEditor page={stored} />));
  await settle();
}

async function block(content: DiagramContent, saves: DiagramContent[] = []) {
  await act(async () =>
    root.render(<DiagramCanvas initial={content} onSave={(d) => saves.push(d)} />),
  );
  await settle();
  return saves;
}

describe('création du mode tableau retirée', () => {
  it('page Diagramme vide : une seule action de départ, la carte mentale', async () => {
    await page(null);
    expect(starts()).toEqual(['Commencer une carte mentale']);
    expect(host.querySelector('.dg-empty')?.textContent).not.toMatch(/tableau blanc/i);
    expect(host.querySelector('[role="toolbar"][aria-label="Tableau blanc"]')).toBeNull();
  });

  it('bloc diagramme vide : de même, et rien ne le fait passer en mode tableau', async () => {
    const saves = await block(emptyDiagram());
    expect(starts()).toEqual(['Commencer une carte mentale']);
    // La carte mentale reste un départ possible ; aucun enregistrement n'écrit `board`.
    act(() => host.querySelector<HTMLElement>('.dg-empty button')!.click());
    await settle();
    expect(saves.length).toBeGreaterThan(0);
    expect(saves.every((saved) => saved.mode !== 'board')).toBe(true);
  });

  it('un diagramme déjà en mode tableau, vide, s’ouvre avec ses outils et son invite', async () => {
    await page(emptyDiagram('board'));
    expect(host.querySelector('.dg-canvas')?.classList.contains('dg-board')).toBe(true);
    expect(host.querySelector('[role="toolbar"][aria-label="Tableau blanc"]')).not.toBeNull();
    expect(starts()).toEqual([]);
    expect(host.querySelector('.dg-empty')?.textContent).toMatch(/Écrivez au stylo/);
  });

  it('les lettres des outils du tableau ne font rien dans un diagramme qui n’en est pas un', async () => {
    const saves = await block(emptyDiagram());
    const canvas = host.querySelector<HTMLElement>('.dg-canvas')!;
    act(
      () =>
        void canvas.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true }),
        ),
    );
    expect(canvas.className).not.toMatch(/dg-board|tool-pen/);
    expect(saves).toEqual([]);
  });

  it('le texte du bouton retiré n’existe plus dans aucune langue', () => {
    for (const { code } of LANGUAGES)
      expect(translate(code, 'diagram.board.start' as never), code).toBe('diagram.board.start');
  });
});
