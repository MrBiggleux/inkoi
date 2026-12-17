// Écriture de la taille des pages (ADR 0022, lot 4), dans le vrai `NotebookEditor` : un PDF
// choisi ou déposé pose la taille de ses pages, une page vierge prend celle de la page qu'elle
// suit, et le choix du papier s'éteint sur une page que son PDF remplit.
//
// pdf.js n'est pas chargé (sa lecture des tailles est essayée dans `pdfDocument.sizes.test.ts`) :
// `importPdf` rend les fonds qu'on lui prépare. jsdom ne fait pas de mise en page : seules les
// hauteurs que l'éditeur écrit sur ses feuilles sont lues.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), importPdf: vi.fn() }));

vi.mock('./pdfDocument', () => ({
  pdfPageLinks: vi.fn(async () => []),
  pdfLinkPage: vi.fn(),
  importPdf: mocks.importPdf,
  PdfTooLarge: class extends Error {},
  renderPdfPage: vi.fn(() => () => undefined),
}));
vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, getNotebookPages: vi.fn(async () => ({})) },
  };
});
// L'enregistrement différé de la page : on ne garde que ce qu'il reçoit.
vi.mock('@/store/workspace', async (original) => ({
  ...(await original<typeof import('@/store/workspace')>()),
  usePageSaver: () => mocks.save,
}));

import { translate } from '@/i18n';
import type { NotebookContent, NotebookPage, Page } from '@/lib/types';
import { dragEvent } from '@/test/dragEvents';
import { useLanguageStore } from '@/store/language';
import { useToasts } from '@/store/toasts';
import { NotebookEditor } from './NotebookEditor';
import { sizeCanBeCopied } from './pageSize';
import type { PdfBackground } from './pdfBackground';
import { pdfPages } from './test-fixtures/notebookWrites';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LANDSCAPE = { width: 841.89, height: 595.28 };
const REASON = 'Le PDF remplit cette page : son papier ne se voit pas, il n’y a rien à choisir.';

let host: HTMLDivElement;
let unmount: () => void;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const lastSaved = () => mocks.save.mock.calls.at(-1)?.[0] as NotebookContent;
const sheets = () => $$('.notebook-page').map((s) => [s.dataset.pageId, s.style.height]);
const toasts = () => useToasts.getState().toasts.map((t) => [t.kind, t.message]);
/** Bouton du papier : le seul de la barre qui ouvre son sélecteur. */
const paperButton = () => $<HTMLButtonElement>('.ink-toolbar button:has(.lucide-scroll-text)')!;
const picker = () => document.querySelector('.paper-picker');

async function click(target: Element | null | undefined) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => (target as HTMLElement).click());
  await settle();
}

const pdfFile = () => new File(['%PDF-1.4'], 'planificateur.pdf', { type: 'application/pdf' });

/** Choisit un PDF par le bouton « PDF » de la barre : son champ de fichier caché. */
async function choosePdf(backgrounds: PdfBackground[]) {
  mocks.importPdf.mockResolvedValueOnce(backgrounds);
  const input = $<HTMLInputElement>('.ink-toolbar input[accept="application/pdf,.pdf"]')!;
  Object.defineProperty(input, 'files', { value: [pdfFile()], configurable: true });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
}

async function mount(pages: NotebookPage[]) {
  host = document.createElement('div');
  host.className = 'page-scroll';
  Object.defineProperty(host, 'clientHeight', { value: 900 });
  host.scrollTo = (() => undefined) as typeof host.scrollTo;
  document.body.append(host);
  const content: NotebookContent = { paper: 'lined', paperColor: 'cream', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Plans', content } as unknown as Page;
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<NotebookEditor page={page} />));
  await settle();
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy({}, { get: () => () => undefined }) as never,
  );
  vi.stubGlobal('Path2D', class {});
  const Observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  useLanguageStore.setState({ language: 'fr' });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  unmount();
  host.remove();
  document.querySelectorAll('.paper-picker').forEach((el) => el.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mocks.save.mockClear();
  mocks.importPdf.mockReset();
});

describe('PDF ajouté à un carnet : chaque page à la taille de sa page de PDF', () => {
  it('PDF en paysage choisi dans un carnet neuf : la page vierge est remplacée, tout part au cœur', async () => {
    await mount([{ id: 'p1', strokes: [] }]);
    await choosePdf(pdfPages('plan.pdf', 3, LANDSCAPE.width, LANDSCAPE.height));
    const saved = lastSaved();
    expect(saved.pages).toHaveLength(3);
    for (const page of saved.pages) {
      expect(page.size).toEqual(LANDSCAPE);
      expect(page.pdf).toMatchObject({ ref: 'plan.pdf', ...LANDSCAPE });
      // Pages neuves : elles partent avec leurs tracés (aucun), pas avec un nombre.
      expect(page.strokes).toEqual([]);
      expect(sizeCanBeCopied(page)).toBe(true);
    }
    // Les feuilles montées sont en paysage : 707,1 unités, à l'échelle 1.
    expect(sheets().map(([, height]) => height)).toEqual(['707.1px', '707.1px', '707.1px']);
    expect(toasts()).toEqual([['success', '3 pages importées.']]);
  });

  it('PDF en A4 portrait : aucune page ne porte de taille', async () => {
    await mount([{ id: 'p1', strokes: [] }]);
    await choosePdf(pdfPages('cours.pdf', 2, 595.28, 841.89));
    expect(lastSaved().pages.map((p) => 'size' in p)).toEqual([false, false]);
    expect(sheets().map(([, height]) => height)).toEqual(['1414px', '1414px']);
  });

  it('PDF déposé sur une page : ses pages viennent après elle, à leur taille', async () => {
    await mount([
      { id: 'a', strokes: [] },
      { id: 'b', strokes: [] },
    ]);
    // Deux pages déjà écrites : le carnet n'est pas remplacé.
    mocks.importPdf.mockResolvedValueOnce([
      { ref: 'mele.pdf', page: 1, ...LANDSCAPE },
      { ref: 'mele.pdf', page: 2, width: 300, height: 3000 },
    ]);
    const first = $('[data-page-id="a"]')!;
    dragEvent('dragover', first, { files: [pdfFile()] });
    dragEvent('drop', first, { files: [pdfFile()] });
    await settle();
    const saved = lastSaved();
    expect(saved.pages.map((p) => p.size)).toEqual([
      undefined,
      LANDSCAPE,
      // Plus haute que la borne : une page à la borne, jamais un refus.
      { width: 1060.83, height: 3000 },
      undefined,
    ]);
    expect(saved.pages[0].id).toBe('a');
    expect(saved.pages[3].id).toBe('b');
    expect(saved.pages.every(sizeCanBeCopied)).toBe(true);
  });
});

describe('page vierge : la taille de la page qu’elle suit', () => {
  const planner: NotebookPage[] = [
    { id: 'p1', strokes: [] },
    {
      id: 'p2',
      paper: 'blank',
      paperColor: 'white',
      size: LANDSCAPE,
      pdf: { ref: 'plan.pdf', page: 1, ...LANDSCAPE },
      strokes: [],
    },
  ];

  it('« Ajouter une page » après une page en paysage : une page en paysage', async () => {
    await mount(planner);
    await click($('.notebook-add-page'));
    const saved = lastSaved();
    expect(saved.pages.map((p) => p.id).slice(0, 2)).toEqual(['p1', 'p2']);
    const blank = saved.pages[2];
    expect(blank).toEqual({
      id: blank.id,
      paper: 'blank',
      paperColor: 'white',
      size: LANDSCAPE,
      strokes: [],
    });
  });

  it('« + » après la page en cours, un A4 : une page sans taille, écrite comme avant', async () => {
    await mount(planner);
    await click($('.ink-toolbar button[aria-label="Insérer une page après"]'));
    const saved = lastSaved();
    expect(saved.pages.map((p) => p.id)[0]).toBe('p1');
    const blank = saved.pages[1];
    expect(blank).toEqual({ id: blank.id, paper: 'lined', paperColor: 'cream', strokes: [] });
    expect(saved.pages[2].id).toBe('p2');
  });

  it('après une page à la taille hors bornes, reçue d’ailleurs : la page vierge s’enregistre', async () => {
    await mount([{ id: 'recue', size: { width: 300, height: 3000 }, strokes: [] }]);
    await click($('.notebook-add-page'));
    const saved = lastSaved();
    // La page reçue repart telle quelle (le cœur la tolère), la page vierge à la borne.
    expect(saved.pages[0].size).toEqual({ width: 300, height: 3000 });
    expect(sizeCanBeCopied(saved.pages[0])).toBe(false);
    expect(sizeCanBeCopied(saved.pages[1])).toBe(true);
    expect(sheets().map(([, height]) => height)).toEqual(['2828px', '2828px']);
  });
});

describe('choix du papier sur une page que son PDF remplit', () => {
  const filled: NotebookPage = {
    id: 'plan',
    paper: 'blank',
    paperColor: 'white',
    size: LANDSCAPE,
    pdf: { ref: 'plan.pdf', page: 1, ...LANDSCAPE },
    strokes: [],
  };

  it('éteint, mais atteignable : il garde le focus, son info-bulle et son motif', async () => {
    await mount([filled]);
    const button = paperButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    // Pas `disabled` : le bouton reste dans le parcours de Tab et reçoit le focus.
    expect(button.disabled).toBe(false);
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(button.title).toBe(REASON);
    // Le motif est lu par un lecteur d'écran, après le nom du bouton (le papier de la page).
    expect(button.textContent?.trim()).toBe('Vierge');
    const described = document.getElementById(button.getAttribute('aria-describedby')!);
    expect(described?.textContent).toBe(REASON);
    expect(described?.className).toBe('sr-only');
  });

  it('l’activer n’ouvre rien et dit pourquoi (au doigt, aucune info-bulle ne s’affiche)', async () => {
    await mount([filled]);
    await click(paperButton());
    expect(picker()).toBeNull();
    expect(toasts()).toEqual([['info', REASON]]);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('le motif est dit dans les trois langues', async () => {
    const texts = (['fr', 'en', 'sr'] as const).map((language) =>
      translate(language, 'ink.paperLocked'),
    );
    expect(texts[0]).toBe(REASON);
    expect(new Set(texts).size).toBe(3);
    for (const text of texts) expect(text).toMatch(/PDF/);
    useLanguageStore.setState({ language: 'sr' });
    await mount([filled]);
    expect(paperButton().title).toBe(texts[2]);
    expect(
      document.getElementById(paperButton().getAttribute('aria-describedby')!)?.textContent,
    ).toBe(texts[2]);
  });

  it('page partiellement remplie (PDF en paysage sur un A4 d’avant) : le papier se choisit', async () => {
    await mount([{ id: 'diapo', pdf: { ref: 'vieux.pdf', page: 1, ...LANDSCAPE }, strokes: [] }]);
    const button = paperButton();
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    expect(button.title).toBe('Choisir le papier');
    await click(button);
    expect(picker()).not.toBeNull();
    // Le papier choisi s'écrit sur la page : il se voit dans la bande sous le PDF.
    await click(document.querySelector('.paper-picker .paper-option[title*="carreaux" i]'));
    expect(lastSaved().pages[0].paper).not.toBe(undefined);
    expect(toasts()).toEqual([]);
  });

  it('page sans PDF : le papier se choisit, comme avant', async () => {
    await mount([{ id: 'p1', strokes: [] }]);
    expect(paperButton().hasAttribute('aria-disabled')).toBe(false);
    await click(paperButton());
    expect(picker()).not.toBeNull();
  });

  it('sélecteur ouvert, puis un PDF remplit la page en cours : il se referme, le bouton s’éteint', async () => {
    await mount([{ id: 'p1', strokes: [] }]);
    await click(paperButton());
    expect(picker()).not.toBeNull();
    await choosePdf(pdfPages('plan.pdf', 2, LANDSCAPE.width, LANDSCAPE.height));
    expect(picker()).toBeNull();
    expect(paperButton().getAttribute('aria-disabled')).toBe('true');
  });
});
