// Fenêtre d'export (#664) : un document décoré y est annoncé avant l'export, puisque seul le HTML
// reprend ses décorations ; un document sans décoration, ou un carnet, n'y montre aucun avis.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { ExportDialog } from './ExportDialog';
import { makePage } from './test-fixtures';
import { deco } from './test-fixtures/decorations';

const DECORATIONS = [
  deco('a', 'sticker', 'star', 'accent', 100, 100, 110),
  deco('b', 'washi', 'dots', 'ok', 300, 40, 260, -4),
];
const paragraph = { type: 'paragraph', content: [{ type: 'text', text: 'Bonjour' }] };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

async function open(page: ReturnType<typeof makePage>) {
  vi.spyOn(backend, 'getPage').mockResolvedValue(page);
  vi.spyOn(backend, 'getRowContents').mockResolvedValue({});
  await act(async () => root.render(<ExportDialog pageId={page.id} />));
  await act(async () => {});
  return document.querySelector('.export-dialog') as HTMLElement;
}

describe('avis de la fenêtre d’export', () => {
  it('document décoré : l’avis dit combien, et quelle sortie les reprend', async () => {
    const dialog = await open(
      makePage('document', {
        type: 'doc',
        attrs: { decorations: DECORATIONS },
        content: [paragraph],
      }),
    );
    const notice = dialog.querySelector('.page-notice[role="note"]');
    expect(notice?.textContent).toMatch(/2 décorations/);
    expect(notice?.textContent).toMatch(/Seule la page web \(HTML\) les reprend/);
    // Il précède les formats : on le lit avant de choisir.
    expect(notice?.nextElementSibling?.className).toBe('format-grid');
  });

  it('document sans décoration : aucun avis', async () => {
    const dialog = await open(makePage('document', { type: 'doc', content: [paragraph] }));
    expect(dialog.querySelector('.format-grid')).toBeTruthy();
    expect(dialog.querySelector('.page-notice')).toBeNull();
  });

  it('carnet décoré : toutes ses sorties les reprennent, aucun avis', async () => {
    const dialog = await open(
      makePage('notebook', { pages: [{ id: 'p1', strokes: [], decorations: DECORATIONS }] }),
    );
    expect(dialog.querySelector('.format-grid')).toBeTruthy();
    expect(dialog.querySelector('.page-notice')).toBeNull();
  });
});
