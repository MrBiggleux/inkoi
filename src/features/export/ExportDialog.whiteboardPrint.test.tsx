// Impression d'un tableau blanc depuis la fenêtre d'export (lot W1.5, relecture) : elle suit
// « Ce qui s'exporte » (un cadre, la sélection), comme les formats ; le menu de la page, lui,
// imprime tout le tableau.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as attachments from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { exportBoard } from '@/features/whiteboard/test-fixtures/exportBoard';
import { makePage } from './test-fixtures';

const printPage = vi.fn(async (_page: unknown, _options: { scope?: unknown } = {}) => ({
  missingDecorations: 0,
  missingPdfPages: 0,
}));
vi.mock('./print', () => ({
  printPage: (...args: Parameters<typeof printPage>) => printPage(...args),
}));

const { ExportDialog } = await import('./ExportDialog');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  printPage.mockClear();
  vi.spyOn(attachments, 'attachmentUrl').mockRejectedValue(new Error('absente'));
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  useActiveBoard.setState({ pageId: null, selection: [] });
});

async function open() {
  const page = makePage('whiteboard', exportBoard('p.png'), 'Atelier');
  vi.spyOn(backend, 'getPage').mockResolvedValue(page);
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(false);
  await act(async () => root.render(<ExportDialog pageId={page.id} />));
  for (let i = 0; i < 20 && !document.querySelector('.export-dialog .select-trigger'); i++)
    await act(async () => new Promise((r) => setTimeout(r, 10)));
  return document.querySelector('.export-dialog') as HTMLElement;
}

const printButton = (dialog: HTMLElement) =>
  dialog.querySelector<HTMLButtonElement>('.modal-body > .btn')!;

describe('impression d’un tableau blanc depuis la fenêtre d’export', () => {
  it('tout le tableau par défaut', async () => {
    const dialog = await open();
    await act(async () => printButton(dialog).click());
    expect(printPage.mock.calls[0][1]).toMatchObject({ scope: { kind: 'board' } });
  });

  it('le cadre ou la sélection choisis au-dessus', async () => {
    useActiveBoard.setState({ pageId: 'p1', selection: ['s1', 's2'] });
    const dialog = await open();
    await act(async () => dialog.querySelector<HTMLButtonElement>('.select-trigger')!.click());
    const frame = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      o.textContent?.startsWith('Cadre : Atelier'),
    )!;
    await act(async () => frame.click());
    await act(async () => printButton(dialog).click());
    expect(printPage.mock.calls[0][1]).toMatchObject({ scope: { kind: 'frame', id: 'f1' } });
    await act(async () => dialog.querySelector<HTMLButtonElement>('.select-trigger')!.click());
    const selection = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      o.textContent?.startsWith('La sélection'),
    )!;
    await act(async () => selection.click());
    await act(async () => printButton(dialog).click());
    expect(printPage.mock.calls[1][1]).toMatchObject({
      scope: { kind: 'selection', ids: ['s1', 's2'] },
    });
  });
});
