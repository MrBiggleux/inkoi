// Non-régression (ADR 0023 § 5, lot W1.6) : un diagramme en mode `board` déjà créé s'ouvre et se
// modifie exactement comme avant, dans la page Diagramme (`DiagramEditor`) comme dans le bloc
// diagramme d'un document (`DiagramCanvas`, le même canevas). Écrit avant le retrait de la
// création du mode `board` : ces essais passent avant et après, sans être modifiés.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { DiagramCanvas, DiagramEditor } from './DiagramEditor';
import type { DiagramContent } from './model';
import { emptyDiagram, readDiagram } from './ops';
import { retroBoard } from './samples';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
// jsdom ne capture pas le pointeur : le geste d'encre n'en dépend pas pour se lire.
HTMLElement.prototype.setPointerCapture ??= () => {};
HTMLElement.prototype.releasePointerCapture ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;
Element.prototype.scrollIntoView ??= () => {};

const settle = (ms = 0) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // jsdom n'a pas de canevas : le tracé en cours se dessine dans le vide, le geste reste lu.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D,
  );
  vi.stubGlobal('Path2D', class {});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  act(() => root.unmount());
  host.remove();
  await settle();
});

const canvas = () => host.querySelector<HTMLElement>('.dg-canvas')!;
const button = (label: string) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
const click = (element: Element) =>
  act(() => void element.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const key = (target: Element, init: KeyboardEventInit) =>
  act(
    () =>
      void target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      ),
  );
function pointer(type: string, x: number, y: number) {
  act(
    () =>
      void host.querySelector('.dg-ink-live')!.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
        }),
      ),
  );
}

/** Deux notes, un cadre, un tracé lisible et une entrée d'encre illisible, gardée telle quelle. */
function board(): DiagramContent {
  return {
    ...emptyDiagram('board'),
    nodes: [
      { id: 'cadre', shape: 'container', x: 0, y: 0, width: 400, height: 300, text: 'Idées' },
      { id: 'a', shape: 'note', x: 32, y: 48, width: 160, height: 120, text: 'Première' },
      { id: 'b', shape: 'note', x: 224, y: 48, width: 160, height: 120, text: 'Seconde' },
    ],
    ink: [
      { futur: true },
      {
        id: 't1',
        tool: 'pen',
        color: 'currentColor',
        size: 4,
        points: [
          { x: 10, y: 10, p: 0.5 },
          { x: 60, y: 40, p: 0.5 },
        ],
      },
    ],
  };
}

/** Les mêmes gestes sur le canevas, quel que soit ce qui le porte (page ou bloc). */
function behavesAsBefore(
  mount: (initial: DiagramContent) => Promise<void>,
  saved: () => Promise<DiagramContent>,
) {
  it('s’ouvre avec ses outils, ses formes et son encre, sans rien enregistrer', async () => {
    await mount(board());
    expect(canvas().classList.contains('dg-board')).toBe(true);
    expect(canvas().classList.contains('tool-select')).toBe(true);
    const bar = host.querySelector('[role="toolbar"][aria-label="Tableau blanc"]')!;
    const tools = [...bar.querySelectorAll('[aria-label="Outil"] button')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(tools).toEqual(['Sélectionner', 'Stylo', 'Surligneur', 'Gomme', 'Lasso']);
    for (const label of ['Ajouter une note', 'Ajouter un cadre', 'Ajouter un texte'])
      expect(button(label), label).not.toBeNull();
    expect(host.querySelectorAll('.react-flow__node')).toHaveLength(3);
    expect(host.querySelectorAll('.dg-node.shape-note')).toHaveLength(2);
    expect(host.querySelector('.dg-node.shape-container')?.textContent).toBe('Idées');
    // Le tracé lisible est dessiné ; l'entrée illisible ne l'est pas.
    expect(host.querySelectorAll('.dg-ink path')).toHaveLength(1);
    // Pas d'état vide, ni de bouton de départ : le tableau a du contenu.
    expect(host.querySelector('.dg-empty')).toBeNull();
  });

  it('les lettres choisissent l’outil, la barre aussi', async () => {
    await mount(board());
    key(canvas(), { key: 'p' });
    expect(canvas().classList.contains('tool-pen')).toBe(true);
    expect(button('Stylo')?.getAttribute('aria-pressed')).toBe('true');
    click(button('Gomme')!);
    expect(canvas().classList.contains('tool-eraser')).toBe(true);
    key(canvas(), { key: 'v' });
    expect(canvas().classList.contains('tool-select')).toBe(true);
  });

  it('ajoute une note, à écrire aussitôt, et l’enregistre', async () => {
    await mount(board());
    click(button('Ajouter une note')!);
    const field = host.querySelector<HTMLTextAreaElement>('textarea.dg-editor');
    expect(field).not.toBeNull();
    const diagram = await saved();
    expect(diagram.mode).toBe('board');
    expect(diagram.nodes).toHaveLength(4);
    const note = diagram.nodes[3];
    expect(note).toMatchObject({ shape: 'note', width: 160, height: 120, text: '' });
    // Les formes d'avant et l'encre, illisible comprise, sont enregistrées telles quelles.
    expect(diagram.nodes.slice(0, 3)).toEqual(board().nodes);
    expect(diagram.ink).toEqual(board().ink);
  });

  it('trace un trait au stylo et l’enregistre après les tracés d’avant', async () => {
    await mount(board());
    key(canvas(), { key: 'p' });
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 140, 120);
    pointer('pointermove', 180, 100);
    pointer('pointerup', 180, 100);
    const diagram = await saved();
    expect(diagram.ink).toHaveLength(3);
    // L'entrée illisible reste en tête, le tracé d'avant est intact.
    expect(diagram.ink.slice(0, 2)).toEqual(board().ink);
    expect(diagram.ink[2]).toMatchObject({ tool: 'pen', color: 'currentColor', size: 6 });
    expect((diagram.ink[2] as { points: unknown[] }).points).toHaveLength(3);
    expect(diagram.nodes).toEqual(board().nodes);
    expect(host.querySelectorAll('.dg-ink path')).toHaveLength(2);
  });

  it('relie deux formes au clavier et enregistre le lien', async () => {
    await mount(board());
    // Tab choisit la première forme ; « Relier à… » propose les autres.
    key(canvas(), { key: 'Tab' });
    await settle();
    const connect = host.querySelector<HTMLElement>('[aria-label="Relier à…"]')!;
    expect(connect).not.toBeNull();
    click(connect);
    await settle();
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (o) => o.textContent === 'Seconde',
    )!;
    click(option);
    const diagram = await saved();
    expect(diagram.edges).toHaveLength(1);
    expect(diagram.edges[0]).toMatchObject({
      source: 'cadre',
      target: 'b',
      sourceSide: 'right',
      targetSide: 'left',
    });
    expect(diagram.mode).toBe('board');
  });
}

describe('bloc diagramme en mode tableau (`DiagramCanvas`)', () => {
  let saves: DiagramContent[] = [];
  beforeEach(() => {
    saves = [];
  });
  behavesAsBefore(
    async (initial) => {
      await act(async () =>
        root.render(<DiagramCanvas initial={initial} onSave={(d) => saves.push(d)} />),
      );
      await settle();
      expect(saves).toEqual([]);
    },
    async () => saves.at(-1)!,
  );
});

describe('page Diagramme en mode tableau (`DiagramEditor`)', () => {
  let page: Page;
  let update: MockInstance<typeof backend.updatePage>;
  behavesAsBefore(
    async (initial) => {
      const created = await backend.createPage({ parentId: null, title: 'Rétro', kind: 'diagram' });
      page = await backend.updatePage(created.id, { content: initial });
      vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(false);
      update = vi.spyOn(backend, 'updatePage');
      await act(async () => root.render(<DiagramEditor page={page} />));
      await settle();
      expect(update).not.toHaveBeenCalled();
    },
    async () => {
      // Enregistrement retardé de la page (400 ms), une seule écriture par geste.
      await settle(500);
      expect(update).toHaveBeenCalledTimes(1);
      const stored = readDiagram((await backend.getPage(page.id)).content);
      if (!stored.ok) throw new Error(stored.reason);
      return stored.diagram;
    },
  );

  it('le tableau d’exemple s’ouvre en mode tableau, avec toutes ses formes', async () => {
    const created = await backend.createPage({ parentId: null, title: 'Rétro', kind: 'diagram' });
    page = await backend.updatePage(created.id, { content: retroBoard() });
    vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(false);
    await act(async () => root.render(<DiagramEditor page={page} />));
    await settle();
    expect(canvas().classList.contains('dg-board')).toBe(true);
    expect(host.querySelectorAll('.react-flow__node')).toHaveLength(9);
    expect(host.querySelectorAll('.dg-ink path')).toHaveLength(3);
  });
});
