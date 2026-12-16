// Bande des miniatures (#2) : l'encre d'une miniature n'est retracée que si les tracés de sa page
// ont changé (#666). Une page dupliquée, insérée ou supprimée change le rang ou le total de toutes
// les miniatures ; sans cette règle, le contour de tous les tracés déjà lus était recalculé à
// chaque geste (4 s pour dupliquer une page dans un carnet de 200 pages, docs/PERFORMANCE.md).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./strokes', async (original) => {
  const actual = await original<typeof import('./strokes')>();
  return { ...actual, strokeOutline: vi.fn(actual.strokeOutline) };
});
vi.mock('./pdfDocument', () => ({ renderPdfPage: vi.fn(() => () => undefined) }));

import type { InkStroke, NotebookContent } from '@/lib/types';
import { duplicatePage, insertPage, removePage, setPageStrokes } from './notebookPages';
import { PageStrip } from './PageStrip';
import { strokeOutline } from './strokes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stroke = (id: string): InkStroke => ({
  id,
  tool: 'pen',
  color: '#23324d',
  size: 3,
  points: [
    { x: 10, y: 20, p: 0.5 },
    { x: 60, y: 40, p: 0.5 },
  ],
});
const book = (): NotebookContent => ({
  paper: 'lined',
  paperColor: 'cream',
  pages: [
    { id: 'a', strokes: [stroke('a1'), stroke('a2'), stroke('a3')] },
    { id: 'b', strokes: [stroke('b1'), stroke('b2')] },
    { id: 'c', strokeCount: 4 },
    { id: 'd', strokes: [stroke('d1')] },
  ],
});

let host: HTMLDivElement;
let render: (notebook: NotebookContent) => Promise<void>;
let unmount: () => void;

beforeEach(() => {
  const Observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('ResizeObserver', Observer);
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const noop = () => undefined;
  render = (notebook) =>
    act(async () =>
      root.render(
        <PageStrip
          notebook={notebook}
          current="a"
          onGo={noop}
          onInsert={noop}
          onDuplicate={noop}
          onMove={noop}
          onRemove={noop}
          onNeed={noop}
        />,
      ),
    );
  unmount = () => act(() => root.unmount());
});

afterEach(() => {
  unmount();
  host.remove();
  vi.unstubAllGlobals();
  vi.mocked(strokeOutline).mockClear();
});

/** Tracés dont le contour a été calculé depuis le dernier relevé. */
const traced = () => {
  const ids = vi.mocked(strokeOutline).mock.calls.map(([s]) => s.id);
  vi.mocked(strokeOutline).mockClear();
  return ids.sort();
};
const paths = (id: string) => host.querySelectorAll(`[data-thumb="${id}"] path`).length;

describe('encre des miniatures (#666)', () => {
  it('une page dupliquée ne fait retracer que sa copie', async () => {
    const notebook = book();
    await render(notebook);
    // Au premier rendu : les tracés des pages chargées, pas ceux de la page qui ne l'est pas.
    expect(traced()).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'd1']);

    const copied = duplicatePage(
      notebook,
      'b',
      'full',
      (() => {
        let n = 0;
        return () => `copie-${++n}`;
      })(),
    );
    if ('refused' in copied) throw new Error(copied.refused);
    await render(copied.notebook);
    // Toutes les miniatures ont changé de total, celles d'après de rang : seule la copie est tracée.
    expect(traced()).toEqual(['copie-2', 'copie-3']);
    expect(host.querySelectorAll('[data-thumb]')).toHaveLength(5);
    expect([paths('a'), paths('b'), paths('copie-1'), paths('d')]).toEqual([3, 2, 2, 1]);
    expect(host.querySelector('[data-thumb="d"] button')?.getAttribute('aria-label')).toBe(
      'Page 5 sur 5',
    );
  });

  it('insérer, supprimer ou annuler ne retrace rien ; un tracé posé ne retrace que sa page', async () => {
    const notebook = book();
    await render(notebook);
    traced();
    const [inserted] = insertPage(notebook, 'a');
    await render(inserted);
    expect(traced()).toEqual([]);
    await render(removePage(inserted, 'd'));
    expect(traced()).toEqual([]);
    await render(notebook);
    expect(traced()).toEqual(['d1']);
    await render(setPageStrokes(notebook, 'b', [...notebook.pages[1].strokes!, stroke('b3')]));
    expect(traced()).toEqual(['b1', 'b2', 'b3']);
  });
});
