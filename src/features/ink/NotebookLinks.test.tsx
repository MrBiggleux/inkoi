// Liens d'un PDF dans un carnet (#562), dans le vrai `NotebookEditor` : l'outil en cours décide
// (un tracé n'ouvre rien, l'outil « Liens » ouvre), les liens se parcourent au clavier, on
// revient d'où l'on vient, un lien sortant demande une confirmation, et le focus ne retombe
// jamais sur <body>. La lecture des liens par pdf.js est essayée à part (`pdfLinks.test.ts`) :
// ici, `pdfDocument.ts` est remplacé par une table de liens.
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
vi.mock('@/bestiaire/confirm', () => ({ askConfirm: vi.fn(async () => true) }));
vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      getNotebookPages: vi.fn(async () => ({})),
      openUrl: vi.fn(async () => undefined),
    },
  };
});
// L'enregistrement différé de la page : on ne garde que ce qu'il reçoit.
vi.mock('@/store/workspace', async (original) => ({
  ...(await original<typeof import('@/store/workspace')>()),
  usePageSaver: () => saved.save,
}));

import { askConfirm } from '@/bestiaire/confirm';
import { useMenu, type MenuEntry } from '@/bestiaire/contextMenu';
import { backend } from '@/lib/backend';
import type { NotebookContent, NotebookPage, Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { NotebookEditor } from './NotebookEditor';
import type { PdfBackground } from './pdfBackground';
import { importPdf, pdfLinkPage, pdfPageLinks } from './pdfDocument';
import type { PdfLink, PdfLinkTarget } from './pdfLinks';
import { PAGE_HEIGHT } from './strokes';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REF = 'planner.pdf';
/** Hauteur d'une page et de son intervalle, à l'échelle 1 (`GAP` de `NotebookEditor`). */
const STEP = PAGE_HEIGHT + 24;

const pdfPage = (id: string, page: number): NotebookPage => ({
  id,
  strokes: [],
  pdf: { ref: REF, page, width: 595.28, height: 841.89 },
});
const blank = (id: string): NotebookPage => ({ id, strokes: [] });

const link = (id: string, x: number, y: number, target: PdfLinkTarget): PdfLink => ({
  id,
  rect: { x, y, width: 20, height: 20 },
  target,
});
const toPage = (page: number): PdfLinkTarget => ({ kind: 'dest', dest: `page:${page}` });

/** Liens de chaque page du PDF d'essai : des onglets vers d'autres pages, un lien sortant. */
const LINKS: Record<number, PdfLink[]> = {
  1: [
    link('vers-5', 100, 100, toPage(5)),
    link('vers-3', 124, 100, toPage(3)),
    link('web', 400, 100, { kind: 'url', url: 'https://example.org/agenda' }),
    link('nulle-part', 100, 400, { kind: 'dest', dest: 'inconnue' }),
    link('vers-9', 400, 400, toPage(9)),
  ],
  3: [link('vers-5', 100, 100, toPage(5))],
  5: [link('vers-1', 100, 100, toPage(1))],
};

let host: HTMLDivElement;
let unmount: () => void;
/** Dernier défilement demandé au conteneur. */
let scrolled: ScrollToOptions | null = null;
/** Bas de la barre du carnet, collée en haut du conteneur (jsdom ne place rien : 0 par défaut). */
let toolbarBottom = 0;

/** Monte le carnet dans un conteneur défilant dont on simule la géométrie (jsdom n'en a pas). */
async function mount(pages: NotebookPage[]) {
  host = document.createElement('div');
  host.className = 'page-scroll';
  Object.defineProperty(host, 'clientHeight', { value: 900 });
  let top = 0;
  Object.defineProperty(host, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
  // Comme un navigateur : la position est bornée à 0, et rien n'est annoncé si elle ne change pas.
  host.scrollTo = ((options: ScrollToOptions) => {
    const next = Math.max(0, options.top ?? 0);
    scrolled = options;
    if (next === top) return;
    top = next;
    host.dispatchEvent(new Event('scroll'));
  }) as typeof host.scrollTo;
  document.body.append(host);
  const content: NotebookContent = { paper: 'blank', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Planificateur', content } as unknown as Page;
  const root = createRoot(host);
  let mounted = true;
  unmount = () => {
    if (mounted) act(() => root.unmount());
    mounted = false;
  };
  await act(async () => root.render(<NotebookEditor page={page} />));
  await settle();
}

/** Laisse passer le délai de lecture des liens, une image de défilement et les promesses. */
const settle = (ms = 200) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const button = (label: RegExp) =>
  $$('button').find((b) => label.test(b.getAttribute('aria-label') ?? b.title)) ?? null;
const section = (id: string) => $(`[data-page-id="${id}"]`);
const linksOf = (id: string) => [
  ...(section(id)?.querySelectorAll<HTMLElement>('.pdf-link') ?? []),
];
/** Liens d'une page où l'on vient d'arriver : lus un instant après qu'elle est montée. */
async function linksAt(id: string) {
  for (let tries = 0; tries < 40 && !linksOf(id).length; tries++) await settle(25);
  return linksOf(id);
}
const pageLabel = () => $('.ink-page-number')?.textContent;
const messages = () => useToasts.getState().toasts.map((t) => t.message);
const focused = () => document.activeElement as HTMLElement;

async function click(target: Element | null | undefined) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => (target as HTMLElement).click());
  await settle();
}
const chooseLinks = () => click(button(/^Liens/));

function pointer(target: Element, type: string, init: PointerEventInit) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }));
}
/** Un tracé au stylet sur le canevas d'une page, en travers de la zone du premier lien. */
async function draw(pageId: string) {
  const canvas = section(pageId)!.querySelector('canvas.ink-live')!;
  await act(async () => {
    pointer(canvas, 'pointerdown', { pointerType: 'pen', clientX: 95, clientY: 105, buttons: 1 });
    pointer(canvas, 'pointermove', { pointerType: 'pen', clientX: 110, clientY: 110, buttons: 1 });
    pointer(canvas, 'pointermove', { pointerType: 'pen', clientX: 130, clientY: 112, buttons: 1 });
    pointer(canvas, 'pointerup', { pointerType: 'pen', clientX: 130, clientY: 112 });
  });
  await settle(30);
}
const strokesSaved = (pageId: string) => {
  const last = saved.save.mock.calls.at(-1)?.[0] as NotebookContent | undefined;
  return last?.pages.find((p) => p.id === pageId)?.strokes?.length ?? 0;
};

/** Entrée du menu d'une miniature (clic droit), par son libellé. */
async function thumbMenu(pageId: string, label: string) {
  if (!$('.page-strip')) await click(button(/miniatures/));
  const thumb = $(`[data-thumb="${pageId}"]`)!;
  await act(async () => {
    (thumb.querySelector('button') ?? thumb).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    );
  });
  const entry = useMenu
    .getState()
    .menu!.items.find((i): i is MenuEntry => typeof i === 'object' && !!i && i.label === label)!;
  await act(async () => entry.onClick!());
  useMenu.getState().hide();
  await settle();
}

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
  // Aller à une page importée (`goTo`) demande s'il faut réduire les animations.
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('IntersectionObserver', Observer);
  HTMLElement.prototype.setPointerCapture = () => undefined;
  // La colonne des pages remonte du défilement ; tout le reste est en (0, 0).
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('ink-toolbar')) return new DOMRect(0, toolbarBottom - 60, 0, 60);
    const y = this.classList.contains('notebook-pages') ? -host.scrollTop : 0;
    return new DOMRect(0, y, 0, 0);
  });
  vi.mocked(pdfPageLinks).mockImplementation(async (bg: PdfBackground) => LINKS[bg.page] ?? []);
  vi.mocked(pdfLinkPage).mockImplementation(async (_bg, target) => {
    const dest = target.kind === 'dest' && typeof target.dest === 'string' ? target.dest : '';
    return dest.startsWith('page:') ? Number(dest.slice(5)) : null;
  });
  vi.mocked(askConfirm).mockResolvedValue(true);
  useToasts.setState({ toasts: [] });
  toolbarBottom = 0;
});

afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(pdfPageLinks).mockReset();
  vi.mocked(pdfLinkPage).mockReset();
  vi.mocked(backend.openUrl).mockClear();
  vi.mocked(askConfirm).mockReset();
  saved.save.mockClear();
});

const PLANNER = [1, 2, 3, 4, 5, 6].map((n) => pdfPage(`p${n}`, n));

describe('l’outil en cours décide (#562)', () => {
  it('au stylo, un tracé sur une zone de lien s’écrit et n’ouvre rien ; aucun lien n’est lu', async () => {
    await mount(PLANNER);
    expect($('.pdf-links')).toBeNull();
    await draw('p1');
    expect(strokesSaved('p1')).toBe(1);
    expect(pdfPageLinks).not.toHaveBeenCalled();
    expect(pdfLinkPage).not.toHaveBeenCalled();
    expect(host.scrollTop).toBe(0);
    expect(button(/^Revenir à la page/)).toBeNull();
  });

  it('avec l’outil Liens, un appui mène à la page qui porte la page visée, sans rien écrire', async () => {
    await mount(PLANNER);
    await chooseLinks();
    // Seules les pages à l'écran sont lues : les deux premières, pas les six.
    expect(vi.mocked(pdfPageLinks).mock.calls.map(([bg]) => bg.page)).toEqual([1, 2]);
    expect(linksOf('p1')).toHaveLength(5);
    await click(linksOf('p1')[0]);
    expect(host.scrollTop).toBe(4 * STEP - 12);
    // Un saut, pas un défilement animé à travers les pages intermédiaires.
    expect(scrolled?.behavior).toBe('auto');
    expect(pageLabel()).toBe('Page 5 sur 6');
    // Le lien suivi a quitté l'écran : le focus est sur la page d'arrivée, pas sur <body>.
    expect(focused()).toBe(section('p5'));
    expect(saved.save).not.toHaveBeenCalled();
  });

  it('la page d’arrivée ne finit pas sous la barre du carnet ; le retour rend la place exacte', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await act(async () => host.scrollTo({ top: 300 }));
    await settle(50);
    // La barre, collée en haut, recouvre les 140 premiers pixels du conteneur.
    toolbarBottom = 140;
    await click(linksOf('p1')[0]);
    expect(host.scrollTop).toBe(4 * STEP - 12 - 140);
    await click(button(/^Revenir à la page 1/));
    expect(host.scrollTop).toBe(300);
    // Une barre qui ne recouvre rien (au-dessus du conteneur) ne déplace pas la page.
    toolbarBottom = -40;
    await click((await linksAt('p1'))[0]);
    expect(host.scrollTop).toBe(4 * STEP - 12);
  });

  it('une page qui ne fait que passer à l’écran n’est pas lue', async () => {
    await mount(PLANNER);
    // L'outil choisi, on file aussitôt quatre pages plus bas, avant le délai de lecture.
    // Horloge simulée : l'essai ne dépend pas de la charge de la machine.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
    });
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await act(async () => button(/^Liens/)!.click());
    await pass(60);
    await act(async () => host.scrollTo({ top: 4 * STEP }));
    // Une image : les pages à l'écran changent. Puis le délai de lecture des nouvelles.
    await pass(20);
    await pass(300);
    vi.useRealTimers();
    expect(vi.mocked(pdfPageLinks).mock.calls.map(([bg]) => bg.page)).toEqual([4, 5, 6]);
  });

  it('avec l’outil Liens, un appui sur l’encre n’écrit rien, même sur une page sans PDF', async () => {
    await mount([...PLANNER, blank('note')]);
    const live = () => section('p1')!.querySelector<HTMLElement>('canvas.ink-live')!;
    expect(live().style.pointerEvents).toBe('');
    await chooseLinks();
    // Le canevas laisse passer le doigt : la page défile au lieu de commencer un tracé.
    expect(live().style.pointerEvents).toBe('none');
    await draw('p1');
    expect(saved.save).not.toHaveBeenCalled();
    expect(button(/^Annuler/)).toHaveProperty('disabled', true);
  });

  it('un carnet sans PDF ne propose pas l’outil', async () => {
    await mount([blank('a'), blank('b')]);
    expect(button(/^Liens/)).toBeNull();
    expect(button(/^Stylo/)).not.toBeNull();
  });

  it('le dernier PDF retiré, l’outil Liens disparaît et le stylo écrit de nouveau', async () => {
    await mount([blank('note'), pdfPage('p1', 1)]);
    await chooseLinks();
    await thumbMenu('p1', 'Supprimer la page');
    expect(button(/^Liens/)).toBeNull();
    await draw('note');
    expect(strokesSaved('note')).toBe(1);
  });

  it('un PDF importé ensuite ne ramène pas l’outil Liens sans qu’on le choisisse', async () => {
    await mount([blank('note'), pdfPage('p1', 1)]);
    await chooseLinks();
    await thumbMenu('p1', 'Supprimer la page');
    vi.mocked(importPdf).mockResolvedValue([{ ref: REF, page: 1, width: 595.28, height: 841.89 }]);
    const input = $<HTMLInputElement>('input[type="file"][accept*="pdf"]')!;
    const file = new File(['%PDF-1.4'], 'agenda.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(importPdf).toHaveBeenCalled();
    expect(button(/^Liens/)).not.toBeNull();
    // Le stylo est resté l'outil : le tracé suivant, sur la page importée, s'écrit.
    const imported = $$('[data-page-id]')
      .map((el) => el.dataset.pageId!)
      .find((id) => id !== 'note')!;
    await draw(imported);
    expect(strokesSaved(imported)).toBe(1);
  });

  it('un fond PDF illisible ne propose pas l’outil', async () => {
    await mount([blank('a'), { id: 'b', strokes: [], pdf: { ref: REF } } as never]);
    expect(button(/^Liens/)).toBeNull();
  });

  it('avec l’outil Liens, les images et textes de la page ne répondent plus au clavier', async () => {
    const page: NotebookPage = {
      ...pdfPage('p1', 1),
      images: [{ id: 'img', ref: 'a.png', x: 300, y: 600, width: 100, ratio: 1, rotate: 0 }],
      texts: [
        { id: 'txt', text: 'Note', x: 100, y: 800, width: 200, size: 24, color: 'auto', rotate: 0 },
      ],
    };
    await mount([page, pdfPage('p2', 2)]);
    const image = () => section('p1')!.querySelector<HTMLElement>('.page-image')!;
    const text = () => section('p1')!.querySelector<HTMLElement>('.page-text')!;
    expect(image().tabIndex).toBe(0);
    expect(text().tabIndex).toBe(0);
    // L'image avait le focus avant le passage à l'outil Liens : elle le garde.
    await act(async () => image().focus());
    await chooseLinks();
    expect(image().hasAttribute('tabindex')).toBe(false);
    expect(text().hasAttribute('tabindex')).toBe(false);
    for (const name of ['Delete', 'Backspace', 'ArrowRight', '+', ']'])
      await act(async () => {
        image().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
      });
    await act(async () => {
      text().dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      text().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle(50);
    expect(saved.save).not.toHaveBeenCalled();
    // Entrée n'a pas ouvert l'écriture : passer à l'outil texte ne montre aucun champ.
    await click(button(/^Texte/));
    expect(section('p1')!.querySelector('textarea')).toBeNull();
  });
});

describe('zones de toucher (#562)', () => {
  /** Appui en (x, y) sur la couche des liens de la première page, à côté des zones. */
  async function tap(pointerType: string, x: number, y: number) {
    const layer = section('p1')!.querySelector('.pdf-links')!;
    await act(async () => {
      pointer(layer, 'pointerdown', { pointerType, clientX: x, clientY: y });
      layer.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    });
    await settle();
  }

  it('au doigt, un appui juste à côté d’une petite zone suit ce lien', async () => {
    await mount(PLANNER);
    await chooseLinks();
    // 8 unités à gauche de « vers-5 » (zone de 20, élargie à 44).
    await tap('touch', 92, 110);
    expect(pageLabel()).toBe('Page 5 sur 6');
  });

  it('au stylet aussi', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await tap('pen', 92, 110);
    expect(pageLabel()).toBe('Page 5 sur 6');
  });

  it('entre deux petites zones, le doigt suit la plus proche', async () => {
    await mount(PLANNER);
    await chooseLinks();
    // Entre « vers-5 » (100 à 120) et « vers-3 » (124 à 144), plus près de la seconde.
    await tap('touch', 123, 110);
    expect(pageLabel()).toBe('Page 3 sur 6');
  });

  it('à la souris, un clic à côté d’une zone ne suit rien', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await tap('mouse', 92, 110);
    expect(host.scrollTop).toBe(0);
    expect(pdfLinkPage).not.toHaveBeenCalled();
  });
});

describe('clavier et retour (#562)', () => {
  const key = (target: Element, name: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
      );
    });

  it('un seul arrêt de tabulation par page ; les flèches parcourent les liens', async () => {
    await mount(PLANNER);
    await chooseLinks();
    const links = linksOf('p1');
    expect(links.map((l) => l.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual([
      'Lien 1 sur 5',
      'Lien 2 sur 5',
      'Lien 3 sur 5, hors d’Inkoi : https://example.org/agenda',
      'Lien 4 sur 5',
      'Lien 5 sur 5',
    ]);
    await act(async () => links[0].focus());
    await key(focused(), 'ArrowRight');
    expect(focused()).toBe(links[1]);
    await key(focused(), 'ArrowDown');
    expect(focused()).toBe(links[2]);
    await key(focused(), 'ArrowLeft');
    expect(focused()).toBe(links[1]);
    await key(focused(), 'End');
    expect(focused()).toBe(links[4]);
    // Au bout, la flèche ne sort pas de la page.
    await key(focused(), 'ArrowRight');
    expect(focused()).toBe(links[4]);
    await key(focused(), 'Home');
    expect(focused()).toBe(links[0]);
    // Le lien atteint devient l'arrêt de tabulation de la page.
    await key(focused(), 'ArrowRight');
    expect(linksOf('p1').map((l) => l.tabIndex)).toEqual([-1, 0, -1, -1, -1]);
  });

  it('Entrée suit le lien, Alt + ← ramène à la page d’origine, focus compris', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await act(async () => linksOf('p1')[0].focus());
    // Entrée sur un bouton : le navigateur en fait un clic.
    await click(focused());
    expect(pageLabel()).toBe('Page 5 sur 6');
    expect(focused()).toBe(section('p5'));
    const back = button(/^Revenir à la page 1 \(Alt\+←\)$/);
    expect(back).not.toBeNull();

    // Dans un champ de saisie, Alt + ← déplace le curseur : le carnet ne bouge pas.
    const field = document.createElement('textarea');
    $('.notebook')!.append(field);
    await key(field, 'ArrowLeft', { altKey: true });
    await settle(50);
    expect(pageLabel()).toBe('Page 5 sur 6');
    field.remove();

    // Alt + Maj + ← n'est pas le raccourci : rien.
    await key(focused(), 'ArrowLeft', { altKey: true, shiftKey: true });
    await settle(50);
    expect(pageLabel()).toBe('Page 5 sur 6');

    // Alt + ← est aussi « page précédente » de la WebView sous Windows : la touche est gardée.
    const alt = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => void focused().dispatchEvent(alt));
    expect(alt.defaultPrevented).toBe(true);
    await settle();
    expect(host.scrollTop).toBe(0);
    expect(pageLabel()).toBe('Page 1 sur 6');
    expect(focused()).toBe(section('p1'));
    expect(button(/^Revenir à la page/)).toBeNull();
  });

  it('le bouton Revenir remonte le fil, page par page, et rend la place où l’on était', async () => {
    await mount(PLANNER);
    await chooseLinks();
    // On a fait défiler la première page de 300 px avant de suivre le lien.
    await act(async () => host.scrollTo({ top: 300 }));
    await settle(50);
    await click(linksOf('p1')[1]);
    expect(pageLabel()).toBe('Page 3 sur 6');
    await click((await linksAt('p3'))[0]);
    expect(pageLabel()).toBe('Page 5 sur 6');

    await click(button(/^Revenir à la page 3/));
    expect(host.scrollTop).toBe(2 * STEP - 12);
    expect(focused()).toBe(section('p3'));
    await click(button(/^Revenir à la page 1/));
    expect(host.scrollTop).toBe(300);
    // Le bouton a disparu avec le fil : le focus est sur la page, pas sur <body>.
    expect(button(/^Revenir à la page/)).toBeNull();
    expect(focused()).toBe(section('p1'));
  });

  it('au zoom, le retour rend la même place à l’écran', async () => {
    await mount(PLANNER);
    await click(button(/^Zoom avant/));
    await chooseLinks();
    await act(async () => host.scrollTo({ top: 300 }));
    await settle(50);
    await click(linksOf('p1')[1]);
    expect(pageLabel()).toBe('Page 3 sur 6');
    await click(button(/^Revenir à la page 1/));
    expect(host.scrollTop).toBe(300);
  });

  it('un lien vers sa propre page ne laisse pas de retour', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[0]);
    await click((await linksAt('p5'))[0]);
    await click(button(/^Revenir à la page 5/));
    await click(button(/^Revenir à la page 1/));
    vi.mocked(pdfLinkPage).mockResolvedValue(1);
    // Au clavier : le focus est sur le lien, la page ne défile pas (elle est déjà en haut).
    const own = (await linksAt('p1'))[0];
    await act(async () => own.focus());
    await click(own);
    expect(pageLabel()).toBe('Page 1 sur 6');
    expect(button(/^Revenir à la page/)).toBeNull();
    // La page est déjà à l'écran : elle prend le focus tout de suite.
    expect(focused()).toBe(section('p1'));
  });
});

describe('pages déplacées ou supprimées (#562)', () => {
  it('après un réordonnancement, le lien mène à la page qui porte la page visée', async () => {
    await mount(PLANNER);
    // La page 5 du PDF remonte de deux rangs : elle est maintenant la troisième du carnet.
    await thumbMenu('p5', 'Monter la page');
    await thumbMenu('p5', 'Monter la page');
    await chooseLinks();
    await click(linksOf('p1')[0]);
    expect(pageLabel()).toBe('Page 3 sur 6');
    expect(focused()).toBe(section('p5'));
  });

  it('une page visée qui n’est plus dans le carnet : on le dit, on ne bouge pas', async () => {
    await mount(PLANNER);
    await thumbMenu('p5', 'Supprimer la page');
    await chooseLinks();
    await click(linksOf('p1')[0]);
    expect(messages()).toEqual(['La page 5 du PDF n’est plus dans ce carnet.']);
    expect(host.scrollTop).toBe(0);
    expect(button(/^Revenir à la page/)).toBeNull();
    // Page du PDF que le carnet n'a jamais portée : même réponse.
    await click(linksOf('p1')[4]);
    expect(messages()).toContain('La page 9 du PDF n’est plus dans ce carnet.');
    expect(host.scrollTop).toBe(0);
  });

  it('une destination introuvable dans le PDF : on le dit, on ne bouge pas', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[3]);
    expect(messages()).toEqual(['Ce lien ne mène à aucune page du PDF.']);
    expect(host.scrollTop).toBe(0);
    expect(button(/^Revenir à la page/)).toBeNull();
  });

  it('un PDF illisible : la page n’a pas de lien, rien ne plante', async () => {
    vi.mocked(pdfPageLinks).mockRejectedValue(new Error('pdf'));
    await mount(PLANNER);
    await chooseLinks();
    expect(pdfPageLinks).toHaveBeenCalled();
    expect($('.pdf-links')).not.toBeNull();
    expect($$('.pdf-link')).toHaveLength(0);
  });

  it('le carnet fermé pendant la recherche : aucun message', async () => {
    let answer!: (page: number | null) => void;
    vi.mocked(pdfLinkPage).mockImplementation(() => new Promise((r) => (answer = r)));
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[3]);
    unmount();
    await act(async () => answer(null));
    await settle(50);
    expect(messages()).toEqual([]);
  });

  it('la page d’origine supprimée, le retour passe à celle d’avant, ou disparaît', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[1]);
    await click((await linksAt('p3'))[0]);
    expect(button(/^Revenir à la page 3/)).not.toBeNull();
    await thumbMenu('p3', 'Supprimer la page');
    // Le fil saute la page disparue : retour à la première.
    await click(button(/^Revenir à la page 1/));
    expect(pageLabel()).toBe('Page 1 sur 5');
    expect(button(/^Revenir à la page/)).toBeNull();
  });
});

describe('lien sortant (#562)', () => {
  it('demande une confirmation qui montre l’adresse, puis ouvre le navigateur', async () => {
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[2]);
    // L'hôte, en entier et à part, avant l'adresse complète.
    expect(askConfirm).toHaveBeenCalledWith({
      title: 'Ouvrir dans le navigateur ?',
      message:
        'Ce lien du PDF mène hors d’Inkoi.\nSite : example.org\nAdresse complète : https://example.org/agenda',
      confirmLabel: 'Ouvrir',
    });
    expect(backend.openUrl).toHaveBeenCalledWith('https://example.org/agenda');
    expect(host.scrollTop).toBe(0);
    expect(button(/^Revenir à la page/)).toBeNull();
  });

  it('un courriel : la confirmation montre le destinataire', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([
      link('mail', 100, 100, { kind: 'url', url: 'mailto:auteur@example.org' }),
    ]);
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[0]);
    expect(askConfirm).toHaveBeenCalledWith({
      title: 'Écrire un courriel ?',
      message:
        'Ce lien du PDF ouvre un nouveau courriel dans votre messagerie.\nDestinataires : auteur@example.org',
      confirmLabel: 'Ouvrir',
    });
    expect(backend.openUrl).toHaveBeenCalledWith('mailto:auteur@example.org');
  });

  it('un hôte très long, beaucoup de destinataires : rien dans le titre, tout dans le message', async () => {
    // Le début se lit comme la banque ; c'est la fin qui dit où l'on va. Le titre, coupé par la
    // fin sur une ligne, n'en porte rien ; le message les donne en entier.
    const host = `www.banque.exemple${'.connexion-securisee'.repeat(9)}.evil.example`;
    const url = `https://${host}/login`;
    const to = Array.from({ length: 6 }, (_, i) => `personne${i}@example.org`).join(',');
    vi.mocked(pdfPageLinks).mockResolvedValue([
      link('long', 100, 100, { kind: 'url', url }),
      link('mails', 300, 100, { kind: 'url', url: `mailto:${to}` }),
    ]);
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[0]);
    expect(askConfirm).toHaveBeenLastCalledWith({
      title: 'Ouvrir dans le navigateur ?',
      message: `Ce lien du PDF mène hors d’Inkoi.\nSite : ${host}\nAdresse complète : ${url}`,
      confirmLabel: 'Ouvrir',
    });
    await click(linksOf('p1')[1]);
    expect(askConfirm).toHaveBeenLastCalledWith({
      title: 'Écrire un courriel ?',
      message: `Ce lien du PDF ouvre un nouveau courriel dans votre messagerie.\nDestinataires : ${to}`,
      confirmLabel: 'Ouvrir',
    });
  });

  it('refusé : rien ne s’ouvre', async () => {
    vi.mocked(askConfirm).mockResolvedValue(false);
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[2]);
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(backend.openUrl).not.toHaveBeenCalled();
  });

  it('le navigateur ne s’ouvre pas : un message, pas une erreur', async () => {
    vi.mocked(backend.openUrl).mockRejectedValueOnce(new Error('opener'));
    await mount(PLANNER);
    await chooseLinks();
    await click(linksOf('p1')[2]);
    expect(messages()).toEqual(['Le lien n’a pas pu être ouvert.']);
  });
});
