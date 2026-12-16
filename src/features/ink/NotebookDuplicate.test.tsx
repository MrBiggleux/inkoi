// Dupliquer une page de carnet (#666), dans le vrai `NotebookEditor` : les tracés d'une page
// jamais affichée sont lus avant la copie, la copie part au cœur avec ses propres identifiants,
// « Annuler » la retire et « Rétablir » la remet, la page créée est affichée et reçoit le focus,
// le menu se parcourt au clavier, et les liens du PDF marchent sur la copie. La copie elle-même
// (champs repris, identifiants) est essayée à part (`notebookPages.test.ts`).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => ({ save: vi.fn() }));

vi.mock('./pdfDocument', () => ({
  pdfPageLinks: vi.fn(),
  pdfLinkPage: vi.fn(),
  importPdf: vi.fn(),
  PdfTooLarge: class extends Error {},
  renderPdfPage: vi.fn(() => () => undefined),
}));
// Une image importée : seule compte la sélection qu'elle laisse sur sa page.
vi.mock('./pageImages', async (original) => ({
  ...(await original<typeof import('./pageImages')>()),
  importPageImage: vi.fn(async () => ({ ref: 'photo.png', ratio: 1 })),
}));
vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, getNotebookPages: vi.fn(), awaitsJournal: vi.fn() },
  };
});
// L'enregistrement différé de la page : on ne garde que ce qu'il reçoit.
vi.mock('@/store/workspace', async (original) => ({
  ...(await original<typeof import('@/store/workspace')>()),
  usePageSaver: () => saved.save,
}));

import { ContextMenu } from '@/bestiaire/Menu';
import { useMenu, type MenuEntry } from '@/bestiaire/contextMenu';
import { backend } from '@/lib/backend';
import { mergeNotebookPages } from '@/lib/notebook';
import type { InkStroke, NotebookContent, NotebookPage, Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { NotebookEditor } from './NotebookEditor';
import type { PdfBackground } from './pdfBackground';
import { pdfLinkPage, pdfPageLinks } from './pdfDocument';
import type { PdfLink } from './pdfLinks';
import { PAGE_HEIGHT } from './strokes';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REF = 'planificateur.pdf';
/** Hauteur d'une page et de son intervalle, à l'échelle 1 (`GAP` de `NotebookEditor`). */
const STEP = PAGE_HEIGHT + 24;

const stroke = (id: string): InkStroke => ({
  id,
  tool: 'pen',
  color: '#23324d',
  size: 3,
  points: [{ x: 10, y: 20, p: 0.5 }],
});
const pdfPage = (id: string, page: number, more: Partial<NotebookPage> = {}): NotebookPage => ({
  id,
  paper: 'blank',
  paperColor: 'white',
  strokes: [],
  pdf: { ref: REF, page, width: 595.28, height: 841.89 },
  ...more,
});

/** Tracés que le cœur garde pour la page jamais affichée : l'interface n'a que leur nombre. */
const STORED: Record<string, InkStroke[]> = { p6: [stroke('a'), stroke('b'), stroke('c')] };
/**
 * Planificateur de six pages, tel que l'interface l'ouvre : la première page est écrite et
 * chargée ; la sixième, loin de l'écran, n'a pas ses tracés (`strokeCount`).
 */
const planner = (): NotebookPage[] => [
  pdfPage('p1', 1, {
    strokes: [stroke('s1'), stroke('s2')],
    texts: [{ id: 't1', text: 'Lundi', x: 40, y: 40, width: 200, size: 24, color: '#000' }],
    decorations: [{ id: 'd1', type: 'sticker', ref: 'star', tone: 'accent', x: 500, y: 300 }],
  }),
  pdfPage('p2', 2),
  pdfPage('p3', 3),
  pdfPage('p4', 4),
  pdfPage('p5', 5),
  (({ strokes: _strokes, ...light }) => ({ ...light, strokeCount: 3 }))(pdfPage('p6', 6)),
];

const link = (id: string, page: number): PdfLink => ({
  id,
  rect: { x: 100, y: 100, width: 20, height: 20 },
  target: { kind: 'dest', dest: `page:${page}` },
});
/** Liens de chaque page du PDF d'essai. */
const LINKS: Record<number, PdfLink[]> = { 1: [link('vers-5', 5)], 5: [link('vers-1', 1)] };

let host: HTMLDivElement;
let unmount: () => void;
/** Bas de la barre du carnet, collée en haut du conteneur (jsdom ne place rien : 0 par défaut). */
let toolbarBottom = 0;

/** Monte le carnet dans un conteneur défilant dont on simule la géométrie (jsdom n'en a pas). */
async function mount(pages: NotebookPage[], withMenu = false) {
  host = document.createElement('div');
  host.className = 'page-scroll';
  Object.defineProperty(host, 'clientHeight', { value: 900 });
  let top = 0;
  Object.defineProperty(host, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
  host.scrollTo = ((options: ScrollToOptions) => {
    const next = Math.max(0, options.top ?? 0);
    if (next === top) return;
    top = next;
    host.dispatchEvent(new Event('scroll'));
  }) as typeof host.scrollTo;
  document.body.append(host);
  const content: NotebookContent = { paper: 'lined', paperColor: 'cream', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Planificateur', content } as unknown as Page;
  const root = createRoot(host);
  let mounted = true;
  unmount = () => {
    if (mounted) act(() => root.unmount());
    mounted = false;
  };
  await act(async () =>
    root.render(
      <>
        <NotebookEditor page={page} />
        {withMenu && <ContextMenu />}
      </>,
    ),
  );
  await settle();
}

/** Laisse passer une image de défilement, le délai de lecture des liens et les promesses. */
const settle = (ms = 200) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const button = (label: RegExp) =>
  $$('button').find((b) => label.test(b.getAttribute('aria-label') ?? b.title)) ?? null;
const section = (id: string) => $(`[data-page-id="${id}"]`);
const thumb = (id: string) => $<HTMLButtonElement>(`[data-thumb="${id}"] button`)!;
const pageLabel = () => $('.ink-page-number')?.textContent;
const messages = () => useToasts.getState().toasts.map((t) => t.message);
const focused = () => document.activeElement as HTMLElement;

async function click(target: Element | null | undefined) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => (target as HTMLElement).click());
  await settle();
}
const openStrip = async () => {
  if (!$('.page-strip')) await click(button(/miniatures/));
};

/** Entrée du menu d'une miniature (clic droit), par son libellé. */
async function thumbMenu(pageId: string, label: string) {
  await openStrip();
  await act(async () => {
    thumb(pageId).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  const entry = useMenu
    .getState()
    .menu!.items.find((i): i is MenuEntry => typeof i === 'object' && !!i && i.label === label)!;
  expect(entry, `entrée « ${label} »`).toBeTruthy();
  await act(async () => entry.onClick!());
  useMenu.getState().hide();
  await settle();
}

/** Dernier contenu envoyé à l'enregistrement. */
const lastSaved = () => saved.save.mock.calls.at(-1)![0] as NotebookContent;
const idsOf = (list: unknown[] | undefined) => (list ?? []).map((o) => (o as { id: string }).id);
/** La page qui suit `id` dans le dernier enregistrement : sa copie. */
const copyOf = (id: string) => {
  const pages = lastSaved().pages;
  return pages[pages.findIndex((p) => p.id === id) + 1];
};

beforeEach(() => {
  // jsdom n'a ni canevas, ni tracé vectoriel, ni observateurs, ni capture du pointeur.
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
  // Les miniatures ne demandent donc jamais leurs tracés : la sixième page reste non chargée.
  vi.stubGlobal('IntersectionObserver', Observer);
  // « Réduire les animations » : aller à une page est immédiat.
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  HTMLElement.prototype.setPointerCapture = () => undefined;
  // La colonne des pages remonte du défilement ; tout le reste est en (0, 0).
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('ink-toolbar')) return new DOMRect(0, toolbarBottom - 60, 0, 60);
    const y = this.classList.contains('notebook-pages') ? -host.scrollTop : 0;
    return new DOMRect(0, y, 0, 0);
  });
  toolbarBottom = 0;
  vi.mocked(pdfPageLinks).mockImplementation(async (bg: PdfBackground) => LINKS[bg.page] ?? []);
  vi.mocked(pdfLinkPage).mockImplementation(async (_bg, target) => {
    const dest = target.kind === 'dest' && typeof target.dest === 'string' ? target.dest : '';
    return dest.startsWith('page:') ? Number(dest.slice(5)) : null;
  });
  // Le cœur : les tracés des pages qu'il connaît, les autres omises.
  vi.mocked(backend.getNotebookPages).mockImplementation(async (_notebook, ids) =>
    Object.fromEntries(ids.filter((id) => id in STORED).map((id) => [id, STORED[id]])),
  );
  vi.mocked(backend.awaitsJournal).mockResolvedValue(false);
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  unmount();
  host.remove();
  useMenu.getState().hide();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(pdfPageLinks).mockReset();
  vi.mocked(pdfLinkPage).mockReset();
  vi.mocked(backend.getNotebookPages).mockReset();
  vi.mocked(backend.awaitsJournal).mockReset();
  saved.save.mockClear();
});

describe('une page dont les tracés ne sont pas chargés (#666)', () => {
  it('se duplique en entier : ses tracés sont lus avant la copie', async () => {
    await mount(planner());
    await openStrip();
    // La sixième page n'a jamais été affichée : rien n'a été lu pour elle.
    expect(section('p6')).toBeNull();
    expect(backend.getNotebookPages).not.toHaveBeenCalled();

    await thumbMenu('p6', 'Dupliquer la page');
    expect(backend.getNotebookPages).toHaveBeenCalledWith('nb', ['p6']);
    const sent = lastSaved();
    expect(sent.pages.map((p) => p.id).slice(0, 6)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect(sent.pages).toHaveLength(7);
    const copy = copyOf('p6');
    // Les trois tracés, les mêmes, sous d'autres identifiants.
    expect(copy.strokes).toHaveLength(3);
    expect(copy.strokes!.map(({ id: _id, ...rest }) => rest)).toEqual(
      STORED.p6.map(({ id: _id, ...rest }) => rest),
    );
    expect(idsOf(copy.strokes).filter((id) => ['a', 'b', 'c', 'p6'].includes(id))).toEqual([]);
    expect(copy.id).not.toBe('p6');
    expect(copy.pdf).toEqual({ ref: REF, page: 6, width: 595.28, height: 841.89 });
    // La page d'origine part sans ses tracés : le cœur garde les siens.
    const source = sent.pages[5];
    expect(source).not.toHaveProperty('strokes');
    expect(source.strokeCount).toBe(3);

    // Ce que le moteur garde après cet enregistrement : deux pages de trois tracés.
    const before = {
      pages: planner().map((p) => (p.id === 'p6' ? { ...p, strokes: STORED.p6 } : p)),
    };
    const stored = mergeNotebookPages(before, sent) as NotebookContent;
    expect(stored.pages.slice(5).map((p) => p.strokes?.length)).toEqual([3, 3]);
  });

  it('n’est pas copiée si ses tracés ne peuvent pas être lus : ni page vide, ni enregistrement', async () => {
    await mount(planner());
    vi.mocked(backend.getNotebookPages).mockRejectedValueOnce(new Error('base occupée'));
    await thumbMenu('p6', 'Dupliquer la page');
    expect(saved.save).not.toHaveBeenCalled();
    expect($$('[data-thumb]')).toHaveLength(6);
    expect(messages()).toEqual([
      'La page n’a pas été dupliquée : ses tracés n’ont pas pu être lus.',
    ]);
    expect(button(/^Annuler/)).toHaveProperty('disabled', true);

    // Le cœur ne connaît pas la page, qui annonce pourtant trois tracés : même refus.
    useToasts.setState({ toasts: [] });
    vi.mocked(backend.getNotebookPages).mockResolvedValueOnce({});
    await thumbMenu('p6', 'Dupliquer la page');
    expect(saved.save).not.toHaveBeenCalled();
    expect(messages()).toHaveLength(1);
  });

  it('un carnet passé en lecture seule pendant la lecture des tracés n’est pas écrit', async () => {
    await mount(planner());
    let release!: (strokes: Record<string, InkStroke[]>) => void;
    vi.mocked(backend.getNotebookPages).mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    await thumbMenu('p6', 'Dupliquer la page');
    // Pendant la lecture, une page du carnet arrive d'un autre appareil avant son journal
    // (#646) : le carnet ne s'écrit plus.
    vi.mocked(backend.awaitsJournal).mockResolvedValue(true);
    await act(async () =>
      useWorkspace.setState((s) => ({
        revisions: { ...s.revisions, nb: (s.revisions.nb ?? 0) + 1 },
      })),
    );
    await settle();
    await act(async () => release({ p6: STORED.p6 }));
    await settle();
    expect(saved.save).not.toHaveBeenCalled();
    expect($$('[data-thumb]')).toHaveLength(6);
  });

  it('« Dupliquer vierge » ne lit rien : le papier et le fond PDF, sans tracé', async () => {
    await mount(planner());
    await thumbMenu('p6', 'Dupliquer vierge');
    // La copie est partie sans attendre aucune lecture. La page d'origine, arrivée à l'écran
    // avec sa copie, n'est lue qu'ensuite, pour être dessinée.
    const [written] = saved.save.mock.invocationCallOrder;
    const reads = vi.mocked(backend.getNotebookPages).mock.invocationCallOrder;
    expect(reads.every((read) => read > written)).toBe(true);
    const copy = copyOf('p6');
    expect(copy).toEqual({
      id: copy.id,
      paper: 'blank',
      paperColor: 'white',
      pdf: { ref: REF, page: 6, width: 595.28, height: 841.89 },
      strokes: [],
    });
  });
});

describe('dupliquer la page en cours (#666)', () => {
  it('« Dupliquer la page » reprend tracés, textes et décorations sous de nouveaux identifiants', async () => {
    await mount(planner());
    await thumbMenu('p1', 'Dupliquer la page');
    const [source, copy] = lastSaved().pages;
    expect(source.id).toBe('p1');
    expect(copy.strokes).toHaveLength(2);
    expect(copy.texts).toHaveLength(1);
    expect(copy.decorations).toHaveLength(1);
    const taken = ['p1', 's1', 's2', 't1', 'd1'];
    const mine = [
      copy.id,
      ...idsOf(copy.strokes),
      ...idsOf(copy.texts),
      ...idsOf(copy.decorations),
    ];
    expect(mine.filter((id) => taken.includes(id))).toEqual([]);
    expect(new Set(mine).size).toBe(5);
    // La page d'origine est intacte à l'écran : ses deux tracés, son texte, sa décoration.
    expect(thumb('p1').title).toBe('2 tracés');
    expect(thumb(copy.id).title).toBe('2 tracés');
  });

  it('la page créée est affichée et reçoit le focus', async () => {
    await mount(planner());
    await thumbMenu('p1', 'Dupliquer vierge');
    const copy = copyOf('p1');
    expect(host.scrollTop).toBe(STEP - 12);
    expect(pageLabel()).toBe('Page 2 sur 7');
    expect(focused()).toBe(section(copy.id));
  });

  it('le haut de la page créée ne finit pas sous la barre du carnet', async () => {
    await mount(planner());
    // La barre, collée en haut, recouvre les 140 premiers pixels du conteneur.
    toolbarBottom = 140;
    await thumbMenu('p1', 'Dupliquer vierge');
    expect(host.scrollTop).toBe(STEP - 12 - 140);
  });

  it('« Annuler » retire la copie, « Rétablir » la remet, la même', async () => {
    await mount(planner());
    expect(button(/^Annuler/)).toHaveProperty('disabled', true);
    await thumbMenu('p1', 'Dupliquer la page');
    const copy = copyOf('p1');
    expect($$('[data-thumb]')).toHaveLength(7);

    await click(button(/^Annuler/));
    expect(lastSaved().pages.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect($$('[data-thumb]')).toHaveLength(6);
    expect(section(copy.id)).toBeNull();
    expect(button(/^Annuler/)).toHaveProperty('disabled', true);
    // Le focus était sur la copie : il revient à la page d'origine, pas sur <body>.
    expect(focused()).toBe(section('p1'));
    expect(host.scrollTop).toBe(0);

    await click(button(/^Rétablir/));
    const back = copyOf('p1');
    // La même page, à sa place, avec ses tracés : ils repartent au cœur, qui n'a plus sa ligne.
    expect(back).toEqual(copy);
    expect(lastSaved().pages.map((p) => p.id)).toEqual([
      'p1',
      copy.id,
      'p2',
      'p3',
      'p4',
      'p5',
      'p6',
    ]);
    expect(focused()).toBe(section(copy.id));
    expect(button(/^Rétablir/)).toHaveProperty('disabled', true);

    // Et l'on peut l'annuler de nouveau.
    await click(button(/^Annuler/));
    expect($$('[data-thumb]')).toHaveLength(6);
  });

  it('annuler depuis la barre laisse le focus sur son bouton', async () => {
    await mount(planner());
    await thumbMenu('p1', 'Dupliquer vierge');
    const undo = button(/^Annuler/)!;
    act(() => undo.focus());
    await click(undo);
    expect($$('[data-thumb]')).toHaveLength(6);
    expect(focused()).toBe(undo);
  });

  it('la sélection posée sur la copie part avec elle', async () => {
    await mount(planner());
    await thumbMenu('p1', 'Dupliquer vierge');
    const copy = copyOf('p1');
    // Une image ajoutée à la page en cours, la copie : elle y reste sélectionnée.
    const input = $<HTMLInputElement>('input[type="file"][accept*="image/png"]')!;
    const file = new File(['png'], 'photo.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(copyOf('p1').images).toHaveLength(1);
    const actions = () => $('[role="group"][aria-label="Sélection"]');
    expect(actions()).not.toBeNull();
    // Première annulation : l'image. Seconde : la copie, et la sélection qui la visait.
    await click(button(/^Annuler/));
    expect(section(copy.id)).not.toBeNull();
    await click(button(/^Annuler/));
    expect(section(copy.id)).toBeNull();
    expect(actions()).toBeNull();
  });

  it('une page dont la taille ne peut pas être recopiée n’est pas dupliquée, et un message le dit', async () => {
    // Taille hors des bornes du cœur, reçue d'ailleurs : tolérée sur sa page, refusée sur une
    // page neuve, et avec elle tout l'enregistrement du carnet.
    await mount([pdfPage('p1', 1, { size: { width: 100, height: 1000 } }), pdfPage('p2', 2)]);
    for (const entry of ['Dupliquer la page', 'Dupliquer vierge']) {
      useToasts.setState({ toasts: [] });
      await thumbMenu('p1', entry);
      expect(saved.save).not.toHaveBeenCalled();
      expect($$('[data-thumb]')).toHaveLength(2);
      expect(messages()).toEqual([
        'La page n’a pas été dupliquée : sa taille n’est pas de celles que cette version d’Inkoi sait écrire.',
      ]);
    }
  });

  it('une copie supprimée depuis ne se retire pas deux fois : l’étape est oubliée', async () => {
    await mount(planner());
    await thumbMenu('p1', 'Dupliquer vierge');
    const copy = copyOf('p1');
    await thumbMenu(copy.id, 'Supprimer la page');
    expect($$('[data-thumb]')).toHaveLength(6);
    const calls = saved.save.mock.calls.length;
    await click(button(/^Annuler/));
    expect($$('[data-thumb]')).toHaveLength(6);
    expect(saved.save.mock.calls).toHaveLength(calls);
    expect(button(/^Annuler/)).toHaveProperty('disabled', true);
    expect(button(/^Rétablir/)).toHaveProperty('disabled', true);
  });
});

describe('au clavier (#666)', () => {
  it('Maj+F10 sur une miniature ouvre le menu ; les deux gestes s’y choisissent aux flèches', async () => {
    await mount(planner(), true);
    await openStrip();
    act(() => thumb('p2').focus());
    await act(async () => {
      thumb('p2').dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'F10',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle(50);
    // Le focus est sur la première entrée du menu.
    const labels = $$('[role="menuitem"]').map((b) => b.textContent);
    expect(labels.slice(0, 3)).toEqual([
      'Insérer une page après',
      'Dupliquer la page',
      'Dupliquer vierge',
    ]);
    expect(focused().textContent).toBe('Insérer une page après');
    for (const expected of ['Dupliquer la page', 'Dupliquer vierge']) {
      await act(async () => {
        focused().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
        );
      });
      expect(focused().textContent).toBe(expected);
    }
    // Entrée sur un bouton : un clic.
    await click(focused());
    const copy = copyOf('p2');
    expect(copy.pdf).toMatchObject({ page: 2 });
    expect(copy.strokes).toEqual([]);
    expect(focused()).toBe(section(copy.id));
  });
});

describe('liens du PDF sur la copie (#666)', () => {
  it('la copie porte les liens de sa page du PDF, et ils mènent où ils menaient', async () => {
    await mount(planner());
    await thumbMenu('p1', 'Dupliquer vierge');
    const copy = copyOf('p1');
    await click(button(/^Liens/));
    await settle();
    const links = [...section(copy.id)!.querySelectorAll<HTMLElement>('.pdf-link')];
    expect(links).toHaveLength(1);
    // Même pièce jointe, même page : rien d'autre n'est demandé au PDF que pour la page d'origine.
    expect(vi.mocked(pdfPageLinks).mock.calls.every(([bg]) => bg.ref === REF && bg.page <= 2)).toBe(
      true,
    );
    await click(links[0]);
    // La page 5 du PDF est maintenant la sixième du carnet.
    expect(host.scrollTop).toBe(5 * STEP - 12);
    expect(pageLabel()).toBe('Page 6 sur 7');
    expect(focused()).toBe(section('p5'));
  });
});
