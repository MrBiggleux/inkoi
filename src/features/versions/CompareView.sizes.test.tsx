// Comparaison de versions d'un carnet (ADR 0018 §5) : chaque miniature est à la taille de sa
// page (ADR 0022 §5). La page comparée est lue par `getFullPage`, remplacé ici.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const current = vi.hoisted(() => ({ page: null as unknown }));
vi.mock('@/features/export/fullPage', () => ({
  getFullPage: vi.fn(async () => current.page),
}));

import type { PageVersion } from '@/lib/types';
import { CompareView } from './CompareView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LANDSCAPE = { width: 841.89, height: 595.28 };
const stroke = (id: string) => ({
  id,
  tool: 'pen',
  color: '#23324d',
  size: 3,
  points: [
    { x: 100, y: 100, p: 0.5 },
    { x: 400, y: 500, p: 0.5 },
  ],
});
const notebook = (pages: object[]) => ({
  id: 'nb',
  kind: 'notebook',
  title: 'Plans',
  content: { paper: 'lined', pages },
});
/** Avant : une page A4 qui sera ajustée, une page A4 qui sera retirée, une page en paysage. */
const BEFORE = notebook([
  { id: 'ajustee', strokes: [stroke('a')] },
  { id: 'retiree', strokes: [stroke('b')] },
  { id: 'paysage', size: LANDSCAPE, strokes: [stroke('c')] },
]);
/** Après : la première page ajustée en paysage, un tracé de plus, une page haute ajoutée. */
const AFTER = notebook([
  { id: 'ajustee', size: LANDSCAPE, strokes: [stroke('a')] },
  { id: 'paysage', size: LANDSCAPE, strokes: [stroke('c'), stroke('d')] },
  { id: 'ajoutee', size: { width: 500, height: 1000 }, strokes: [] },
]);

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('miniatures de la comparaison d’un carnet (ADR 0022 §5)', () => {
  it('chaque côté est à la taille de sa page ; une place vide prend celle d’en face', async () => {
    current.page = AFTER;
    const version = { summary: { pageId: 'nb' }, page: BEFORE } as unknown as PageVersion;
    await act(async () => root.render(<CompareView version={version} />));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    const rows = [...host.querySelectorAll('.version-thumbs')].map((row) =>
      [...row.querySelectorAll<HTMLElement>('.version-thumb')].map((thumb) => ({
        ratio: thumb.style.aspectRatio,
        empty: thumb.classList.contains('empty'),
      })),
    );
    expect(rows).toEqual([
      // Page ajustée entre les deux versions : un A4 avant, un paysage après.
      [
        { ratio: '1000 / 1414', empty: false },
        { ratio: '1000 / 707.1', empty: false },
      ],
      // Page en paysage modifiée : en paysage des deux côtés.
      [
        { ratio: '1000 / 707.1', empty: false },
        { ratio: '1000 / 707.1', empty: false },
      ],
      // Page ajoutée (haute) : la place vide d'avant a sa taille.
      [
        { ratio: '1000 / 2000', empty: true },
        { ratio: '1000 / 2000', empty: false },
      ],
      // Page retirée (A4) : la place vide d'après a la sienne.
      [
        { ratio: '1000 / 1414', empty: false },
        { ratio: '1000 / 1414', empty: true },
      ],
    ]);
    // Le dessin lui-même est à la taille de la page : le cadre ne le coupe ni ne l'étire.
    const images = [...host.querySelectorAll<HTMLImageElement>('img.version-thumb')];
    expect(decodeURIComponent(images[0].src)).toContain('viewBox="0 0 1000 1414"');
    expect(decodeURIComponent(images[1].src)).toContain('viewBox="0 0 1000 707.1"');
  });
});
