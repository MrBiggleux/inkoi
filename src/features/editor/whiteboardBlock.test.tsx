// Vue du bloc « Tableau blanc » d'un document (ADR 0023, lot W1.7), devant le moteur de
// démonstration : rien n'est lu hors de l'écran, l'aperçu suit son tableau, et ce qui manque se
// dit par une phrase, le bloc restant en place. L'image elle-même demande un vrai canevas : ici
// un contexte note ce qui est peint ; le résultat se regarde dans Chromium (PR du lot).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactNodeViewProps } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const painted: { pixels: number; texts: string[] }[] = [];
/** Appelé à chaque peinture, avant qu'elle ne rende la main (une largeur qui change pendant). */
let onPaint: (() => void) | null = null;

/**
 * jsdom n'a pas de canevas : un contexte qui note ce qu'on lui demande (modèle :
 * `scenePaint.test.ts`). Une image copiée sur le canevas du bloc compte pour une peinture, avec
 * les textes du brouillon dont elle vient.
 */
function recordingCanvas() {
  const texts = new WeakMap<HTMLCanvasElement, string[]>();
  const context = (canvas: HTMLCanvasElement) => {
    if (!texts.has(canvas)) texts.set(canvas, []);
    return new Proxy(
      {},
      {
        get: (_, key: string) =>
          key === 'canvas'
            ? canvas
            : (...args: unknown[]) => {
                if (key === 'fillText') texts.get(canvas)!.push(String(args[0]));
                if (key === 'drawImage') {
                  painted.push({
                    pixels: canvas.width,
                    texts: texts.get(args[0] as HTMLCanvasElement) ?? [],
                  });
                  onPaint?.();
                }
                if (key === 'measureText') return { width: String(args[0]).length * 7 };
                return { data: new Uint8ClampedArray(4) };
              },
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return context(this);
  } as unknown as HTMLCanvasElement['getContext']);
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      roundRect() {}
    },
  );
}

import { heldPictures } from '@/features/export/whiteboardFrame';
import { boardTemplate } from '@/features/whiteboard/templates';
import { backend } from '@/lib/backend';
import { whiteboardRegions } from '@/lib/backend/demoWhiteboard';
import { useSearchTarget } from '@/store/searchTarget';
import { useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { markFreshWhiteboardBlock, WhiteboardBlockView } from './whiteboardBlock';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne fait pas défiler : la liste garde le choix visible par `scrollIntoView`.
Element.prototype.scrollIntoView ??= () => {};

const wait = (ms = 20) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until<T>(find: () => T | null | undefined | false, label: string): Promise<T> {
  for (let i = 0; i < 80; i++) {
    const found = find();
    if (found) return found;
    await wait();
  }
  throw new Error(`jamais : ${label}`);
}

/* ── L'écran : un `IntersectionObserver` que l'essai commande ───────── */

// Jamais vidé : l'application n'en crée qu'un, gardé d'un essai à l'autre (`useOnScreen`).
const observers: FakeObserver[] = [];
class FakeObserver {
  readonly watched = new Set<Element>();
  constructor(readonly callback: IntersectionObserverCallback) {
    observers.push(this);
  }
  observe(element: Element) {
    this.watched.add(element);
  }
  unobserve(element: Element) {
    this.watched.delete(element);
  }
  disconnect() {
    this.watched.clear();
  }
}
/** Fait entrer le bloc à l'écran, ou l'en fait sortir. */
const onScreen = (host: Element, visible: boolean) =>
  act(async () => {
    const block = host.querySelector('.wb-view')!;
    for (const observer of observers)
      if (observer.watched.has(block))
        observer.callback(
          [{ target: block, isIntersecting: visible } as IntersectionObserverEntry],
          observer as unknown as IntersectionObserver,
        );
  });

/* ── La mise en page : une largeur de feuille que l'essai commande ──── */

/**
 * jsdom ne met rien en page. Ici la feuille a la largeur `sheet.width` dès qu'elle a ses
 * proportions et qu'aucun parent ne la cache, zéro sinon ; l'observateur la donne quand elle
 * change, comme un navigateur (jamais dans le même pas que le changement).
 */
const sheet = { width: 400 };
/** L'observateur se tait : les largeurs changent sans qu'il le dise. */
let resizeMuted = false;
const sheetWidth = (el: Element) =>
  el.isConnected && el.hasAttribute('style') && !el.closest('[hidden]') ? sheet.width : 0;
class FakeResizeObserver {
  private known = new Map<Element, number>();
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(callback: ResizeObserverCallback) {
    this.timer = setInterval(() => {
      if (resizeMuted) return;
      for (const [el, before] of this.known) {
        const now = sheetWidth(el);
        if (now === before) continue;
        this.known.set(el, now);
        callback([], this as unknown as ResizeObserver);
      }
    }, 2);
  }
  observe(el: Element) {
    this.known.set(el, -1);
  }
  unobserve(el: Element) {
    this.known.delete(el);
  }
  disconnect() {
    clearInterval(this.timer);
  }
}
/** Un écran de densité `density`, où la feuille est large de `width` pixels CSS. */
function layOut(width: number, density = 1) {
  sheet.width = width;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('devicePixelRatio', density);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return this.classList.contains('wbv-sheet') ? sheetWidth(this) : 0;
  });
}

/* ── Tableaux et blocs ──────────────────────────────────────────────── */

type Item = Record<string, unknown>;
const frame = (id: string, x: number, title = '', y = 0, width = 400): Item => ({
  id,
  type: 'frame',
  z: `a${id}`,
  x,
  y,
  width,
  height: 300,
  title,
});
const note = (id: string, x: number, text = id, y = 20): Item => ({
  id,
  type: 'note',
  z: `b${id}`,
  x,
  y,
  width: 120,
  height: 80,
  text,
});

let docId = '';
async function refresh() {
  await act(async () => useWorkspace.setState({ pages: await backend.listPages() }));
}
async function board(items: Item[], title = 'Atelier') {
  const page = await backend.createPage({ parentId: null, title, kind: 'whiteboard' });
  await backend.updatePage(page.id, { content: { schema: 1, background: 'grid', items } });
  await refresh();
  return page.id;
}

interface Mounted {
  host: HTMLElement;
  root: Root;
  attrs: { pageId: string | null; frameId: string | null };
  editable: boolean;
  update: ReturnType<typeof vi.fn>;
  render: () => void;
}
const mounted: Mounted[] = [];

/** Un bloc monté comme dans un document ; `updateAttributes` y change vraiment ses attributs. */
async function mount(
  attrs: Mounted['attrs'],
  {
    editable = true,
    pos = 7,
    chain,
  }: { editable?: boolean; pos?: number; chain?: () => unknown } = {},
): Promise<Mounted> {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const block: Mounted = {
    host,
    root,
    attrs: { ...attrs },
    editable,
    update: vi.fn(),
    render: () => {
      const props = {
        node: { attrs: { ...block.attrs } },
        updateAttributes: block.update,
        editor: { isEditable: block.editable, chain, storage: { pageContext: { pageId: docId } } },
        selected: false,
        getPos: () => pos,
      } as unknown as ReactNodeViewProps;
      root.render(<WhiteboardBlockView {...props} />);
    },
  };
  // Appelé depuis un geste, déjà dans un `act` : deux `act` qui se chevauchent bloquent React.
  block.update.mockImplementation((patch: Partial<Mounted['attrs']>) => {
    Object.assign(block.attrs, patch);
    block.render();
  });
  mounted.push(block);
  await act(async () => block.render());
  return block;
}

const note$ = (host: Element) => host.querySelector('.wbv-note')?.textContent ?? null;
const preview$ = (host: Element) => host.querySelector<HTMLButtonElement>('.wbv-preview')!;
const canvas$ = (host: Element) => host.querySelector('canvas')!;
/** Ce qu'une touche laisse voir : « déjà traitée » ne se dit que d'un évènement annulable. */
const key = (el: Element, name: string) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });
const typeIn = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const field = (host: Element) => host.querySelector<HTMLInputElement>('.wbv-picker input')!;
const shown = (host: Element) => !preview$(host).hidden && canvas$(host).width > 0;

beforeEach(async () => {
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  recordingCanvas();
  painted.length = 0;
  onPaint = null;
  resizeMuted = false;
  useToasts.setState({ toasts: [] });
  for (const page of await backend.listPages())
    if (!page.parentId) await backend.deletePage(page.id);
  const doc = await backend.createPage({ parentId: null, title: 'Compte rendu', kind: 'document' });
  docId = doc.id;
  await refresh();
  useWorkspace.setState({ currentId: docId, revisions: {} });
  useSearchTarget.setState({ target: null, frameTarget: null });
});

afterEach(async () => {
  for (const block of mounted.splice(0)) {
    await act(async () => block.root.unmount());
    block.host.remove();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('aperçu rendu à l’écran seulement', () => {
  it('hors de l’écran : aucun tableau n’est lu, rien n’est peint', async () => {
    const id = await board([frame('f', 0, 'Idées'), note('n', 20)]);
    const page = vi.spyOn(backend, 'getPage');
    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    const blocks: Mounted[] = [];
    for (let i = 0; i < 10; i++) blocks.push(await mount({ pageId: id, frameId: 'f' }));
    await wait(60);
    expect(page).not.toHaveBeenCalled();
    expect(regions).not.toHaveBeenCalled();
    expect(painted).toHaveLength(0);
    // Le bloc est là, avec son titre : seul l'aperçu attend.
    expect(blocks[0].host.querySelector('.wbv-name')?.textContent).toBe('Atelier');

    // Un seul arrive à l'écran : lui seul lit et peint.
    await onScreen(blocks[3].host, true);
    await until(() => shown(blocks[3].host), 'l’aperçu du bloc à l’écran');
    expect(page).toHaveBeenCalledTimes(1);
    expect(regions).toHaveBeenCalledTimes(1);
    expect(painted).toHaveLength(1);
    expect(blocks.filter((b) => canvas$(b.host).width > 0)).toHaveLength(1);
  });

  it('sorti de l’écran : le canevas et l’image sont rendus, la place reste', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const before = heldPictures();
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    expect(heldPictures()).toBe(before + 1);
    const sheet = host.querySelector<HTMLElement>('.wbv-sheet')!;
    expect(sheet.style.getPropertyValue('--wbv-ratio')).toBe(String(400 / 300));

    await onScreen(host, false);
    await wait();
    expect(canvas$(host).width).toBe(0);
    expect(heldPictures()).toBe(before);
    // Ses proportions restent : le document ne saute pas quand on revient.
    expect(sheet.style.getPropertyValue('--wbv-ratio')).toBe(String(400 / 300));

    // De retour : relu (c'est là que l'on apprend qu'il a changé), repeint.
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu au retour');
    expect(painted).toHaveLength(2);
  });

  it('bloc supprimé du document : rien ne reste en mémoire', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const before = heldPictures();
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');
    await act(async () => block.root.unmount());
    expect(heldPictures()).toBe(before);
  });

  it('le même tableau cité par deux cadres, et deux fois le même : chacun son image', async () => {
    const id = await board([
      frame('f', 0, 'Un'),
      note('a', 20, 'dans un'),
      frame('g', 600, 'Deux'),
      note('b', 620, 'dans deux'),
    ]);
    const before = heldPictures();
    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    const blocks = [
      await mount({ pageId: id, frameId: 'f' }),
      await mount({ pageId: id, frameId: 'g' }),
      await mount({ pageId: id, frameId: 'f' }),
    ];
    for (const block of blocks) await onScreen(block.host, true);
    await until(() => blocks.every((b) => shown(b.host)), 'les trois aperçus');
    // Deux cadres : deux images préparées, pas trois.
    expect(heldPictures()).toBe(before + 2);
    expect(regions).toHaveBeenCalledTimes(2);
    expect(painted.map((p) => p.texts.includes('dans un'))).toEqual([true, false, true]);
  });
});

describe('netteté : ce que l’écran demande, sans jamais boucler', () => {
  const twice = 2 * 640;
  it.each([
    // Largeurs en ,5 et ,6 : la feuille est arrondie au pixel du dessus, l'image à deux pixels
    // par unité est plus étroite que ce que l'écran demande.
    { width: 400.5, sheetAt: 401, density: 2, pixels: 801 },
    { width: 400.6, sheetAt: 401, density: 2, pixels: 801 },
    { width: 640, sheetAt: 640, density: 2, pixels: twice },
    // Au-delà de deux pixels par unité, l'image n'a plus rien à donner.
    { width: 640, sheetAt: 640, density: 2.5, pixels: twice },
    { width: 640, sheetAt: 640, density: 3, pixels: twice },
    { width: 640, sheetAt: 320, density: 1.25, pixels: 400 },
  ])(
    'cadre de $width, feuille de $sheetAt, densité $density : une peinture, puis le repos',
    async ({ width, sheetAt, density, pixels }) => {
      const id = await board([frame('f', 0, '', 0, width), note('n', 20)]);
      layOut(sheetAt, density);
      const { host } = await mount({ pageId: id, frameId: 'f' });
      await onScreen(host, true);
      await until(() => shown(host), 'l’aperçu');
      expect(canvas$(host).width).toBe(pixels);
      // Au repos : le temps passe, rien n'est repeint.
      await wait(150);
      expect(painted).toHaveLength(1);
    },
  );

  it('une feuille élargie est repeinte, une feuille rétrécie ne l’est pas', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    layOut(200);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    sheet.width = 120;
    await wait(60);
    expect(painted.map((p) => p.pixels)).toEqual([200]);
    sheet.width = 300;
    await until(() => painted.length > 1, 'la seconde peinture');
    await wait(60);
    expect(painted.map((p) => p.pixels)).toEqual([200, 300]);
  });

  it('déjà peinte à deux pixels par unité, une feuille élargie ne l’est pas de nouveau', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    layOut(300, 3);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    sheet.width = 400;
    await wait(60);
    expect(painted.map((p) => p.pixels)).toEqual([800]);
  });

  it.each([
    { order: 'le rendu avant la fin de la lecture', fast: false },
    // Comme un second bloc du même cadre, qui reprend une image déjà prête : la lecture finit
    // avant le rendu qui pose les proportions de la feuille, la première peinture ne trouve
    // aucune largeur et attend l'observateur.
    { order: 'la lecture finie avant le rendu', fast: true },
  ])(
    'élargie pendant la peinture : la nouvelle largeur est peinte ensuite ($order)',
    async ({ fast }) => {
      const id = await board([frame('f', 0), note('n', 20)]);
      if (fast) {
        const content = (await backend.getPage(id))!.content;
        vi.spyOn(backend, 'getWhiteboardRegions').mockImplementation(async (_, keys) =>
          whiteboardRegions(content, keys),
        );
      }
      layOut(100);
      // Dès la première peinture, l'observateur se tait : c'est la fin de la peinture qui doit voir
      // la nouvelle largeur. Avant, il donne la largeur de la feuille, comme un navigateur.
      onPaint = () => {
        sheet.width = 300;
        resizeMuted = true;
      };
      const { host } = await mount({ pageId: id, frameId: 'f' });
      await onScreen(host, true);
      await until(() => painted.length > 1, 'la seconde peinture');
      await wait(60);
      expect(painted.map((p) => p.pixels)).toEqual([100, 300]);
    },
  );
});

describe('aperçu tenu à jour, sans minuterie', () => {
  it('le tableau modifié ailleurs : l’aperçu à l’écran est repeint', async () => {
    const id = await board([frame('f', 0), note('n', 20, 'Avant')]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    expect(painted.at(-1)!.texts).toContain('Avant');

    // Dans un autre onglet, ou par une synchronisation : la liste des pages l'apprend.
    await wait(5);
    await backend.writeWhiteboard(id, { items: [note('n', 20, 'Après')] });
    await refresh();
    await until(() => painted.at(-1)!.texts.includes('Après'), 'l’aperçu repeint');
    // L'ancienne image est restée jusque-là : jamais de bloc vide entre les deux.
    expect(shown(host)).toBe(true);
  });

  it('un modèle posé dans le tableau cité : le tableau entier le montre, le cadre reste le même', async () => {
    const id = await board([frame('f', 0, 'Le mien'), note('n', 20, 'Reste')]);
    const whole = await mount({ pageId: id, frameId: null });
    const mine = await mount({ pageId: id, frameId: 'f' });
    for (const { host } of [whole, mine]) await onScreen(host, true);
    await until(() => shown(whole.host) && shown(mine.host), 'les deux aperçus');

    // Ce que fait l'onglet Insérer du tableau (lot W1.8) : une écriture, à côté de ce qui est là.
    const pose = boardTemplate('retrospective', { x: 600, y: 0 });
    painted.length = 0;
    await wait(5);
    await backend.writeWhiteboard(id, { items: pose.map((o) => o.raw as Item) });
    await refresh();
    await until(() => painted.length >= 2, 'les deux aperçus repeints');
    await wait(40);
    // L'un a tout, l'autre n'a que ce qu'il avait.
    const notes = pose.filter((o) => o.kind === 'note').map((o) => o.text);
    expect(notes).toHaveLength(6);
    const all = painted.map((p) => p.texts.join(' ')).find((text) => text.includes(notes[0]))!;
    for (const text of ['Le mien', 'Reste', ...notes]) expect(all).toContain(text);
    expect(painted.map((p) => [...p.texts].sort())).toContainEqual(['Le mien', 'Reste']);

    // Un cadre du modèle se cite comme un autre, avec ses post-its et pas ceux du voisin.
    const [kept, tried] = pose.filter((o) => o.kind === 'frame');
    painted.length = 0;
    const { host } = await mount({ pageId: id, frameId: kept.id });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu du cadre du modèle');
    const seen = painted.at(-1)!.texts.join(' ');
    const inside = (o: (typeof pose)[number], f: typeof kept) =>
      o.kind === 'note' && o.x >= f.x && o.x < f.x + f.width;
    for (const o of pose.filter((o) => inside(o, kept))) expect(seen).toContain(o.text);
    for (const o of pose.filter((o) => inside(o, tried))) expect(seen).not.toContain(o.text);
  });

  it('une synchronisation reçue (révision) relit le tableau, même date', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    const page = vi.spyOn(backend, 'getPage');
    await act(async () => useWorkspace.setState({ revisions: { [id]: 1 } }));
    await until(() => page.mock.calls.length > 0, 'la relecture');
    await wait(40);
    // Rien de neuf dans le tableau : relu, pas repeint.
    expect(painted).toHaveLength(1);
  });

  it('une liste des pages qui change sans lui ne relit rien', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    const page = vi.spyOn(backend, 'getPage');
    await backend.createPage({ parentId: null, title: 'Autre', kind: 'document' });
    await refresh();
    await wait(40);
    expect(page).not.toHaveBeenCalled();
  });
});

describe('ce qui manque : une phrase, le bloc reste, il se répare seul', () => {
  it('tableau à la corbeille, puis restauré', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');

    await backend.deletePage(id);
    await refresh();
    await until(() => note$(block.host), 'la phrase');
    expect(note$(block.host)).toBe(
      'Ce tableau est dans la corbeille : son aperçu revient dès qu’il est restauré.',
    );
    expect(preview$(block.host).hidden).toBe(true);
    // Rien n'est remplacé : le bloc garde ce qu'il cite.
    expect(block.update).not.toHaveBeenCalled();
    expect(block.attrs).toEqual({ pageId: id, frameId: 'f' });

    await backend.restoreFromTrash(id);
    await refresh();
    await until(() => shown(block.host), 'l’aperçu revenu');
    expect(note$(block.host)).toBeNull();
  });

  it('à la corbeille puis restauré pendant qu’on le regarde : l’image revient', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    layOut(400);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    await backend.deletePage(id);
    await refresh();
    await until(() => note$(host), 'la phrase');
    // Cachée, l'image ne garde pas sa mémoire.
    expect(canvas$(host).width).toBe(0);
    await backend.restoreFromTrash(id);
    await refresh();
    await until(() => shown(host), 'l’aperçu revenu');
    await wait(60);
    expect(painted).toHaveLength(2);
  });

  it('tableau illisible un moment, même date au retour : l’image revient', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    layOut(400);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    const get = vi.spyOn(backend, 'getPage').mockRejectedValue(new Error('disque occupé'));
    await act(async () => useWorkspace.setState({ revisions: { [id]: 1 } }));
    await until(() => note$(host), 'la phrase');
    get.mockRestore();
    await act(async () => useWorkspace.setState({ revisions: { [id]: 2 } }));
    await until(() => shown(host), 'l’aperçu revenu');
  });

  it('une peinture qui échoue le dit ; le tableau changé, l’image revient', async () => {
    const id = await board([frame('f', 0), note('n', 20, 'Avant')]);
    layOut(400);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    const read = vi
      .spyOn(backend, 'getWhiteboardRegions')
      .mockRejectedValue(new Error('disque occupé'));
    await wait(5);
    await backend.writeWhiteboard(id, { items: [note('n', 20, 'Entre-deux')] });
    await refresh();
    await until(() => note$(host), 'la phrase');
    expect(canvas$(host).width).toBe(0);
    read.mockRestore();
    await wait(5);
    await backend.writeWhiteboard(id, { items: [note('n', 20, 'Après')] });
    await refresh();
    await until(() => shown(host), 'l’aperçu revenu');
    expect(painted.at(-1)!.texts).toContain('Après');
  });

  it('tableau pas encore arrivé (autre appareil), puis reçu', async () => {
    // Le bloc arrive avant le tableau : son identifiant est inconnu ici.
    const elsewhere = await backend.createPage({
      parentId: null,
      title: 'Venu d’ailleurs',
      kind: 'whiteboard',
    });
    await backend.updatePage(elsewhere.id, {
      content: { schema: 1, background: 'grid', items: [frame('f', 0), note('n', 20)] },
    });
    const real = backend.getPage.bind(backend);
    const get = vi.spyOn(backend, 'getPage').mockImplementation(async (id) => {
      if (id === elsewhere.id)
        throw new (await import('@/lib/backend/errors')).BackendError('pageNotFound');
      return real(id);
    });
    const block = await mount({ pageId: elsewhere.id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => note$(block.host), 'la phrase');
    expect(note$(block.host)).toBe(
      'Tableau introuvable : il a été supprimé, ou n’est pas encore arrivé sur cet appareil.',
    );
    expect(block.host.querySelector('.wbv-title')).toBeNull();

    // La synchronisation l'apporte : la liste des pages le dit, l'aperçu vient seul.
    get.mockRestore();
    await refresh();
    await until(() => shown(block.host), 'l’aperçu du tableau arrivé');
    expect(block.host.querySelector('.wbv-name')?.textContent).toBe('Venu d’ailleurs');
    expect(block.update).not.toHaveBeenCalled();
  });

  it('cadre supprimé : le bloc le dit, garde sa référence, et propose d’en choisir un autre', async () => {
    const id = await board([frame('f', 0, 'Premier'), frame('g', 600, 'Second'), note('n', 20)]);
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');

    await wait(5);
    await backend.writeWhiteboard(id, { removed: ['f'] });
    await refresh();
    await until(() => note$(block.host), 'la phrase');
    expect(note$(block.host)).toBe('Ce cadre n’existe plus dans le tableau.');
    expect(block.attrs.frameId).toBe('f');
    expect(block.host.querySelector('.wbv-frame')?.textContent).toBe('Cadre introuvable');
    // Le tableau s'ouvre toujours.
    expect(block.host.querySelector('.wbv-title')).not.toBeNull();
  });

  it('cadre renommé : le bloc suit le nouveau nom', async () => {
    const id = await board([frame('f', 0, 'Brouillon'), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    expect(host.querySelector('.wbv-frame')?.textContent).toBe('Brouillon');
    await wait(5);
    await backend.writeWhiteboard(id, { items: [frame('f', 0, 'Décisions')] });
    await refresh();
    await until(
      () => host.querySelector('.wbv-frame')?.textContent === 'Décisions',
      'le nouveau nom',
    );
  });

  it('la page citée n’est pas un tableau : dit, sans rien lire', async () => {
    const page = vi.spyOn(backend, 'getWhiteboardRegions');
    const { host } = await mount({ pageId: docId, frameId: null });
    await onScreen(host, true);
    await until(() => note$(host), 'la phrase');
    expect(note$(host)).toBe('Cette page n’est pas un tableau blanc.');
    expect(host.querySelector('.wbv-title')).toBeNull();
    expect(page).not.toHaveBeenCalled();
  });

  it('tableau vide : dit vide, et s’ouvre', async () => {
    const id = await board([]);
    const { host } = await mount({ pageId: id, frameId: null });
    await onScreen(host, true);
    await until(() => note$(host), 'la phrase');
    expect(note$(host)).toBe('Ce tableau est vide.');
    expect(host.querySelector('.wbv-title')).not.toBeNull();
    // Sans cadre : rien à choisir, donc pas de liste.
    expect(host.querySelector('.wbv-frame')).toBeNull();
  });

  it('image du tableau absente : l’aperçu sort, et le bloc le dit', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('absente');
    });
    const id = await board([
      frame('f', 0),
      { id: 'i', type: 'image', z: 'c', ref: 'absente.png', x: 20, y: 20, width: 100, ratio: 1 },
    ]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    expect(note$(host)).toBe(
      '1 image manque dans cet aperçu : sa pièce jointe est introuvable ou illisible.',
    );
  });
});

describe('choisir un tableau, puis un cadre', () => {
  it('bloc neuf : la liste des tableaux, sans celui qu’on a déjà', async () => {
    await board([frame('f', 0)], 'Rétro');
    await board([], 'Rétro');
    await board([], '');
    const { host } = await mount({ pageId: null, frameId: null });
    const input = host.querySelector<HTMLInputElement>('.wbv-picker input')!;
    expect(input.getAttribute('aria-label')).toBe('Chercher un tableau blanc…');
    await act(async () => input.focus());
    await act(async () => input.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const labels = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    // Deux tableaux du même titre, à la racine : un rang les distingue.
    expect(labels).toEqual(['Rétro', 'Rétro (2)', 'Tableau sans titre']);
  });

  it('un tableau choisi : son premier cadre, dans l’ordre du plan', async () => {
    const id = await board([
      frame('bas', 0, 'En bas', 900),
      frame('haut', 0, 'En haut'),
      note('n', 20),
    ]);
    const block = await mount({ pageId: null, frameId: null });
    const input = block.host.querySelector<HTMLInputElement>('.wbv-picker input')!;
    await act(async () => {
      // Astuce React : un champ contrôlé ne voit une valeur posée à la main que par le
      // « setter » natif, suivi d'un évènement `input`.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'atel',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    await until(() => block.update.mock.calls.length, 'le choix');
    expect(block.update).toHaveBeenCalledWith({ pageId: id, frameId: 'haut' });
    // Le focus passe au choix du cadre : il ne retombe pas sur la page.
    await until(() => block.host.querySelector('.wbv-frame'), 'la liste des cadres');
    await wait();
    expect(document.activeElement).toBe(block.host.querySelector('.wbv-frame'));
  });

  it('un tableau sans cadre : le tableau entier', async () => {
    const id = await board([note('n', 20)], 'Sans cadre');
    const block = await mount({ pageId: null, frameId: null });
    const input = block.host.querySelector<HTMLInputElement>('.wbv-picker input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Sans cadre',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    await until(() => block.update.mock.calls.length, 'le choix');
    expect(block.update).toHaveBeenCalledWith({ pageId: id, frameId: null });
    await until(() => block.host.querySelector('.wbv-title'), 'le titre');
    await wait();
    // Pas de liste des cadres : le focus va au titre.
    expect(document.activeElement).toBe(block.host.querySelector('.wbv-title'));
  });

  it('option choisie aux flèches : elle l’emporte sur le texte tapé, une seule fois', async () => {
    const first = await board([], 'Rétro');
    const second = await board([], 'Rétro');
    const block = await mount({ pageId: null, frameId: null });
    const input = field(block.host);
    await typeIn(input, 'Rétro');
    // Le texte désigne « Rétro » à la lettre ; les flèches ont mené à « Rétro (2) ».
    await key(input, 'ArrowDown');
    await key(input, 'ArrowDown');
    const active = document.getElementById(input.getAttribute('aria-activedescendant')!);
    expect(active?.textContent).toBe('Rétro (2)');
    await key(input, 'Enter');
    await until(() => block.update.mock.calls.length, 'le choix');
    await wait(60);
    const order = useWorkspace.getState().pages.filter((p) => [first, second].includes(p.id));
    expect(block.update.mock.calls).toEqual([[{ pageId: order[1].id, frameId: null }]]);
  });

  it('un texte qui en désigne plusieurs ne choisit rien', async () => {
    await board([], 'Atelier A');
    await board([], 'Atelier B');
    const block = await mount({ pageId: null, frameId: null });
    await typeIn(field(block.host), 'atelier');
    await key(field(block.host), 'Enter');
    await wait(40);
    expect(block.update).not.toHaveBeenCalled();
  });

  it('Échap ferme d’abord la liste, puis le choix', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    await board([], 'Autre');
    const block = await mount({ pageId: id, frameId: 'f' });
    await act(async () => block.host.querySelector<HTMLButtonElement>('.icon-btn')!.click());
    await typeIn(field(block.host), 'aut');
    expect(field(block.host).getAttribute('aria-expanded')).toBe('true');
    await key(field(block.host), 'Escape');
    expect(field(block.host).getAttribute('aria-expanded')).toBe('false');
    await key(field(block.host), 'Escape');
    expect(field(block.host)).toBeNull();
  });

  it('Échap sans tableau : le bloc est choisi dans le document, qui reprend la main', async () => {
    await board([], 'Autre');
    const calls: unknown[][] = [];
    const chain = () => ({
      focus: () => ({
        setNodeSelection: (pos: number) => ({ run: () => calls.push(['choisi', pos]) }),
      }),
    });
    const { host } = await mount({ pageId: null, frameId: null }, { pos: 12, chain });
    await key(field(host), 'Escape');
    expect(calls).toEqual([['choisi', 12]]);
  });

  it('en changeant, le tableau déjà montré n’est pas proposé', async () => {
    const id = await board([frame('f', 0)], 'Celui-ci');
    await board([], 'Autre');
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await act(async () => host.querySelector<HTMLButtonElement>('.icon-btn')!.click());
    await act(async () => field(host).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const labels = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(labels).toEqual(['Autre']);
  });

  it('bloc tout juste inséré : son champ prend le focus ; un bloc déjà rempli le lui laisse', async () => {
    const id = await board([frame('f', 0)]);
    markFreshWhiteboardBlock();
    const filled = await mount({ pageId: id, frameId: 'f' });
    expect(filled.host.contains(document.activeElement)).toBe(false);
    const empty = await mount({ pageId: null, frameId: null });
    expect(document.activeElement).toBe(field(empty.host));
    // Une fois : un autre bloc vide, monté plus tard, ne prend rien.
    const later = await mount({ pageId: null, frameId: null });
    expect(later.host.contains(document.activeElement)).toBe(false);
  });

  it('deux clics sur « Nouveau tableau blanc » n’en créent qu’un', async () => {
    const block = await mount({ pageId: null, frameId: null });
    const create = block.host.querySelector<HTMLButtonElement>('.wbv-picker .btn')!;
    const before = useWorkspace.getState().pages.length;
    await act(async () => {
      create.click();
      create.click();
    });
    await until(() => block.update.mock.calls.length, 'la création');
    await wait(60);
    expect(useWorkspace.getState().pages).toHaveLength(before + 1);
    expect(block.update).toHaveBeenCalledTimes(1);
  });

  it('une création qui échoue se dit, et l’on peut réessayer', async () => {
    const block = await mount({ pageId: null, frameId: null });
    const create = () =>
      act(async () => block.host.querySelector<HTMLButtonElement>('.wbv-picker .btn')!.click());
    vi.spyOn(backend, 'createPage').mockRejectedValueOnce(new Error('disque plein'));
    await create();
    await until(() => useToasts.getState().toasts.length, 'le message');
    expect(useToasts.getState().toasts[0]).toMatchObject({ kind: 'error' });
    expect(block.update).not.toHaveBeenCalled();
    await create();
    await until(() => block.update.mock.calls.length, 'la création');
  });

  it('« Nouveau tableau blanc » : une sous-page du document, sans quitter celui-ci', async () => {
    const block = await mount({ pageId: null, frameId: null });
    const create = block.host.querySelector<HTMLButtonElement>('.wbv-picker .btn')!;
    expect(create.textContent).toContain('Nouveau tableau blanc');
    await act(async () => create.click());
    await until(() => block.update.mock.calls.length, 'la création');
    const created = useWorkspace.getState().pages.find((p) => p.id === block.attrs.pageId)!;
    expect(created).toMatchObject({ kind: 'whiteboard', parentId: docId, title: 'Tableau blanc' });
    expect(block.attrs.frameId).toBeNull();
    expect(useWorkspace.getState().currentId).toBe(docId);
  });

  it('changer de tableau, puis Échap : rien n’est changé, le focus revient au bloc', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    await board([], 'Autre');
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');
    await act(async () => block.host.querySelector<HTMLButtonElement>('.icon-btn')!.click());
    const input = await until(
      () => block.host.querySelector<HTMLInputElement>('.wbv-picker input'),
      'le champ',
    );
    expect(document.activeElement).toBe(input);
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    await until(() => block.host.querySelector('.wbv-frame'), 'le bloc revenu');
    await wait();
    expect(block.update).not.toHaveBeenCalled();
    expect(block.host.contains(document.activeElement)).toBe(true);
    await until(() => shown(block.host), 'l’aperçu revenu');
  });

  it('changer de tableau puis Échap : l’image est repeinte, pas une feuille vide', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    await board([], 'Autre');
    layOut(400);
    const before = heldPictures();
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    const old = canvas$(host);
    await act(async () => host.querySelector<HTMLButtonElement>('.icon-btn')!.click());
    // Pendant le choix, l'aperçu n'est pas dans la page : rien n'est gardé pour lui.
    expect(heldPictures()).toBe(before);
    await key(field(host), 'Escape');
    // React a monté un autre canevas, vide.
    expect(canvas$(host)).not.toBe(old);
    await until(() => canvas$(host).width === 400, 'l’image repeinte');
    expect(painted).toHaveLength(2);
  });

  it('au retour du choix, l’attente se voit tant que l’image n’est pas là', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    await board([], 'Autre');
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    let give = () => {};
    const slow = new Promise<void>((resolve) => (give = resolve));
    const real = backend.getWhiteboardRegions.bind(backend);
    vi.spyOn(backend, 'getWhiteboardRegions').mockImplementation(async (...args) => {
      await slow;
      return real(...args);
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.icon-btn')!.click());
    await key(field(host), 'Escape');
    await wait(40);
    expect(host.querySelector('.loading-bar')).not.toBeNull();
    give();
    await until(() => shown(host), 'l’aperçu');
    expect(host.querySelector('.loading-bar')).toBeNull();
  });

  it('« Tout le tableau » : aucun cadre, pas un cadre au nom vide', async () => {
    const id = await board([frame('f', 0, 'Un'), note('n', 20)]);
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');
    await act(async () => block.host.querySelector<HTMLButtonElement>('.wbv-frame')!.click());
    await act(async () => document.querySelector<HTMLElement>('[role="option"]')!.click());
    expect(block.update).toHaveBeenCalledWith({ frameId: null });
  });

  it('un autre cadre : l’image de l’ancien s’efface aussitôt', async () => {
    const id = await board([frame('f', 0, 'Un'), frame('g', 600, 'Deux'), note('n', 620)]);
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');
    // Les objets du second cadre tardent : sous son nom, l'image du premier serait fausse.
    let give = () => {};
    const slow = new Promise<void>((resolve) => (give = resolve));
    const real = backend.getWhiteboardRegions.bind(backend);
    vi.spyOn(backend, 'getWhiteboardRegions').mockImplementation(async (...args) => {
      await slow;
      return real(...args);
    });
    block.attrs.frameId = 'g';
    await act(async () => block.render());
    await wait(40);
    expect(canvas$(block.host).width).toBe(0);
    expect(block.host.querySelector('.loading-bar')).not.toBeNull();
    give();
    await until(() => shown(block.host), 'l’aperçu du second cadre');
  });

  it('un autre cadre choisi : seul `frameId` change', async () => {
    const id = await board([frame('f', 0, 'Un'), frame('g', 600, 'Deux'), note('n', 620, 'là')]);
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await until(() => shown(block.host), 'l’aperçu');
    const trigger = block.host.querySelector<HTMLButtonElement>('.wbv-frame')!;
    await act(async () => trigger.click());
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((o) => o.textContent)).toEqual(['Tout le tableau', 'Un', 'Deux']);
    await act(async () => options[2].click());
    expect(block.update).toHaveBeenCalledWith({ frameId: 'g' });
    await until(() => painted.at(-1)!.texts.includes('là'), 'l’aperçu du second cadre');
  });
});

describe('ouvrir le tableau', () => {
  it('clic sur l’aperçu ou le titre : le tableau, sur ce cadre, et le bloc de départ noté', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' }, { pos: 42 });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    await act(async () => preview$(host).click());
    expect(useWorkspace.getState().currentId).toBe(id);
    expect(useSearchTarget.getState().frameTarget).toEqual({ pageId: id, frameId: 'f' });
    expect(useSearchTarget.getState().target).toEqual({
      pageId: docId,
      board: { pageId: id, frameId: 'f' },
      near: 42,
    });
  });

  it('Ctrl + clic, clic du milieu : un nouvel onglet, le document garde le sien', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    const newTab = vi.spyOn(useTabs.getState(), 'openInNewTab').mockImplementation(() => undefined);
    const title = host.querySelector<HTMLButtonElement>('.wbv-title')!;
    await act(async () =>
      title.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })),
    );
    await act(async () =>
      title.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 })),
    );
    expect(newTab.mock.calls.map(([page]) => page)).toEqual([id, id]);
    expect(useWorkspace.getState().currentId).toBe(docId);
    // Pas de retour à noter : le document n'a pas été quitté.
    expect(useSearchTarget.getState().target).toBeNull();
  });

  it('un seul arrêt de tabulation ouvre : le titre ; l’aperçu se clique', async () => {
    const id = await board([frame('f', 0, 'Idées'), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    expect(preview$(host).tabIndex).toBe(-1);
    const title = host.querySelector<HTMLButtonElement>('.wbv-title')!;
    expect(title.tabIndex).toBe(0);
    expect(title.title).toBe('Ouvrir le tableau sur le cadre « Idées »');
    expect(canvas$(host).getAttribute('aria-label')).toBe(
      'Aperçu du cadre « Idées » du tableau « Atelier »',
    );
  });
});

describe('document en lecture seule', () => {
  it('on voit et on ouvre, on ne choisit rien', async () => {
    const id = await board([frame('f', 0, 'Idées'), note('n', 20)]);
    const { host } = await mount({ pageId: id, frameId: 'f' }, { editable: false });
    await onScreen(host, true);
    await until(() => shown(host), 'l’aperçu');
    expect(host.querySelector('.wbv-frame')).toBeNull();
    expect(host.querySelector('.icon-btn')).toBeNull();
    expect(host.querySelector('.wbv-frame-name')?.textContent).toBe('Idées');
    await act(async () => preview$(host).click());
    expect(useWorkspace.getState().currentId).toBe(id);
  });

  it('passé en lecture seule pendant le choix : l’aperçu revient', async () => {
    const id = await board([frame('f', 0), note('n', 20)]);
    await board([], 'Autre');
    const block = await mount({ pageId: id, frameId: 'f' });
    await onScreen(block.host, true);
    await act(async () => block.host.querySelector<HTMLButtonElement>('.icon-btn')!.click());
    expect(field(block.host)).not.toBeNull();
    block.editable = false;
    await act(async () => block.render());
    expect(field(block.host)).toBeNull();
    await until(() => shown(block.host), 'l’aperçu');
  });

  it('bloc sans tableau : une phrase, pas de champ', async () => {
    const { host } = await mount({ pageId: null, frameId: null }, { editable: false });
    expect(host.querySelector('input, button')).toBeNull();
    expect(note$(host)).toBe('Aucun tableau blanc choisi.');
  });
});
