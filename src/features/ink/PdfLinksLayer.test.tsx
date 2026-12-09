// Couche des liens d'une page (#562), seule : le clic passe par le point visé (pas par le bouton
// du dessus), le zoom et le pointeur règlent la marge du doigt, une lecture dépassée n'écrase pas
// la suivante, l'arrêt de tabulation ne se perd pas, et les flèches ne font rien d'autre.
// La lecture par pdf.js est remplacée par une table de liens ; le carnet entier est joué dans
// `NotebookLinks.test.tsx`.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./pdfDocument', () => ({ pdfPageLinks: vi.fn() }));

import { pageSize } from './pageSize';
import type { PageBox, PdfBackground } from './pdfBackground';
import { pdfPageLinks } from './pdfDocument';
import type { PdfLink } from './pdfLinks';
import { PdfLinksLayer } from './PdfLinksLayer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bg = (page: number): PdfBackground => ({ ref: 'planner.pdf', page, width: 595, height: 842 });
const link = (id: string, x: number, y: number, size = 20): PdfLink => ({
  id,
  rect: { x, y, width: size, height: size },
  target: { kind: 'dest', dest: id },
});

let host: HTMLDivElement;
let root: Root;
let followed: string[];

async function render(page: PdfBackground, scale = 1, size: PageBox = pageSize(null)) {
  await act(async () =>
    root.render(
      <PdfLinksLayer
        bg={page}
        page={size}
        pageId="p"
        scale={scale}
        onFollow={(_id, _bg, l) => followed.push(l.id)}
      />,
    ),
  );
}
/** Laisse passer le délai de lecture et les promesses. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 180))));
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.pdf-link')];
const layer = () => host.querySelector<HTMLElement>('.pdf-links')!;

/** Appui d'un pointeur en (x, y) pixels, reçu par `target` (l'élément du dessus à cet endroit). */
async function tap(target: Element, pointerType: string, x: number, y: number) {
  await act(async () => {
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
    target.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, detail: 1 }),
    );
  });
}

beforeEach(() => {
  followed = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.mocked(pdfPageLinks).mockReset();
});

describe('les zones suivent la taille de la page (ADR 0022 §5)', () => {
  it('lues pour cette taille, et placées en pourcentages de cette page', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([link('case', 250, 353.55, 100)]);
    const landscape = pageSize({ size: { width: 841.89, height: 595.28 } });
    await render(bg(1), 1, landscape);
    await settle();
    // La lecture reçoit la taille de la page : les zones sont celles de `pdfFrame` pour elle.
    expect(vi.mocked(pdfPageLinks).mock.calls.at(-1)).toEqual([bg(1), landscape]);
    const { left, top, width, height } = buttons()[0].style;
    expect([left, width]).toEqual(['25%', '10%']);
    // À mi-hauteur d'une page de 707,1 unités, pas d'un A4 (où ce serait 25 %).
    expect(parseFloat(top)).toBeCloseTo(50);
    expect(parseFloat(height)).toBeCloseTo((100 / 707.1) * 100);
  });

  it('la page change de taille : les liens sont relus', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([link('case', 100, 100)]);
    const page = bg(1);
    // La taille enregistrée dans la page : le même objet d'un rendu à l'autre.
    const size = { width: 841.89, height: 595.28 };
    await render(page);
    await settle();
    expect(pdfPageLinks).toHaveBeenCalledTimes(1);
    await render(page, 1, pageSize({ size }));
    await settle();
    expect(pdfPageLinks).toHaveBeenCalledTimes(2);
    // Même fond, même taille (la page a été réécrite autour d'elle) : rien n'est relu.
    await render(page, 1, pageSize({ size, strokes: [] } as { size: unknown }));
    await settle();
    expect(pdfPageLinks).toHaveBeenCalledTimes(2);
  });
});

describe('le point visé décide, quel que soit le pointeur (#562)', () => {
  it('à la souris, le plus petit de deux liens qui se recouvrent, même s’il est dessous', async () => {
    // Même ligne, même coin : le grand vient après dans l'ordre de lecture, donc par-dessus.
    vi.mocked(pdfPageLinks).mockResolvedValue([
      link('petit', 100, 100),
      link('grand', 100, 101, 300),
    ]);
    await render(bg(1));
    await settle();
    const [, big] = buttons();
    // Le navigateur donne le clic au bouton du dessus : le grand.
    await tap(big, 'mouse', 110, 110);
    expect(followed).toEqual(['petit']);
    // Hors du petit, dans le grand : le grand.
    await tap(big, 'mouse', 300, 300);
    expect(followed).toEqual(['petit', 'grand']);
  });

  it('au bord d’une zone, un clic reçu par un lien le suit, même arrondi hors de sa zone', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([link('case', 100, 100)]);
    await render(bg(1));
    await settle();
    // Le navigateur a donné le clic au lien, mais son point arrondi tombe 0,5 px avant la zone.
    await tap(buttons()[0], 'mouse', 99.5, 99.5);
    expect(followed).toEqual(['case']);
    // Reçu par la couche au même point : aucun lien n'est visé.
    await tap(layer(), 'mouse', 99.5, 99.5);
    expect(followed).toEqual(['case']);
  });

  it('au clavier (un clic sans pointeur), le lien qui a le focus', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([
      link('petit', 100, 100),
      link('grand', 100, 101, 300),
    ]);
    await render(bg(1));
    await settle();
    await act(async () => buttons()[1].click());
    expect(followed).toEqual(['grand']);
  });

  it('au stylet comme au doigt, une petite zone est élargie à 44 px', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([link('case', 100, 100)]);
    await render(bg(1));
    await settle();
    // 8 px à gauche d'une zone de 20 : dans les 44 px au stylet, rien à la souris.
    await tap(layer(), 'mouse', 92, 110);
    expect(followed).toEqual([]);
    await tap(layer(), 'pen', 92, 110);
    expect(followed).toEqual(['case']);
    await tap(layer(), 'touch', 92, 110);
    expect(followed).toEqual(['case', 'case']);
  });

  it('au zoom 2, les 44 px restent 44 px à l’écran, et le point est ramené à la page', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([link('case', 100, 100)]);
    await render(bg(1), 2);
    await settle();
    // La zone est à 200…240 px à l'écran ; 44 px de large, c'est 2 px de marge de chaque côté.
    await tap(layer(), 'touch', 197, 220);
    expect(followed).toEqual([]);
    await tap(layer(), 'touch', 199, 220);
    expect(followed).toEqual(['case']);
    // À la souris, le point est converti : 230 px à l'écran, c'est 115 sur la page.
    await tap(layer(), 'mouse', 230, 230);
    expect(followed).toEqual(['case', 'case']);
  });
});

describe('lecture et clavier (#562)', () => {
  it('une lecture dépassée n’écrase pas celle du fond suivant', async () => {
    let first!: (links: PdfLink[]) => void;
    let second!: (links: PdfLink[]) => void;
    vi.mocked(pdfPageLinks)
      .mockImplementationOnce(() => new Promise((r) => (first = r)))
      .mockImplementationOnce(() => new Promise((r) => (second = r)));
    await render(bg(1));
    await settle();
    await render(bg(2));
    await settle();
    await act(async () => second([link('nouveau', 10, 10)]));
    await act(async () => first([link('a', 10, 10), link('b', 40, 10), link('c', 70, 10)]));
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Lien 1 sur 1']);
  });

  it('moins de liens après une relecture : le premier redevient l’arrêt de tabulation', async () => {
    vi.mocked(pdfPageLinks)
      .mockResolvedValueOnce([link('a', 10, 10), link('b', 40, 10), link('c', 70, 10)])
      .mockResolvedValueOnce([link('seul', 10, 10)]);
    await render(bg(1));
    await settle();
    await act(async () => buttons()[2].focus());
    expect(buttons().map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
    await render(bg(2));
    await settle();
    expect(buttons().map((b) => b.tabIndex)).toEqual([0]);
  });

  it('les flèches parcourent les liens sans faire défiler ; avec un modificateur, rien', async () => {
    vi.mocked(pdfPageLinks).mockResolvedValue([link('a', 10, 10), link('b', 40, 10)]);
    await render(bg(1));
    await settle();
    const [a, b] = buttons();
    await act(async () => a.focus());
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => void document.activeElement!.dispatchEvent(event));
      return event;
    };
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      const event = press({ key: 'ArrowRight', [modifier]: true });
      expect(document.activeElement, modifier).toBe(a);
      expect(event.defaultPrevented, modifier).toBe(false);
    }
    const event = press({ key: 'ArrowRight' });
    expect(document.activeElement).toBe(b);
    expect(event.defaultPrevented).toBe(true);
    expect(b.getAttribute('aria-label')).toBe('Lien 2 sur 2');
  });
});
