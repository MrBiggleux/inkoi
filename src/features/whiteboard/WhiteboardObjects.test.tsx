// Les objets du tableau blanc (ADR 0023, lot W1.3) dans la vue montée, devant le moteur de
// démonstration : outils de pose, texte écrit en différé, sélection et gestes (rien ne s'écrit
// avant leur fin), barre flottante, objet inconnu, presse-papiers, dépôt, panneaux, clavier.
//
// jsdom ne fait ni mise en page ni dessin : le canevas reçoit une taille posée à la main, et les
// images (`requestAnimationFrame`) sont jouées par l'essai.
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { flushPendingSaves, startPendingSaves } from '@/lib/hooks';
import type { Page } from '@/lib/types';
import { dragEvent, dragFromApp } from '@/test/dragEvents';
import { useDecor } from '@/store/decor';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useActiveBoard } from './activeBoard';
import { PLANE_LIMIT } from './geometry';
import { TEXT_DELAY } from './objectDraft';
import { frame, note, sticker, stroke, stubCanvas, stubFrames } from './test-fixtures/board';
import { trackEditors } from './test-fixtures/editor';
import { AllSelection } from '@tiptap/pm/state';
import { WhiteboardView, type BoardProbe } from './WhiteboardView';

const { importPageImage } = vi.hoisted(() => ({
  importPageImage: vi.fn(async () => ({ ref: 'piece-jointe.jpg', ratio: 0.5 })),
}));
vi.mock('@/features/ink/pageImages', async (original) => ({
  ...(await original<typeof import('@/features/ink/pageImages')>()),
  importPageImage,
}));

const PIECE = '11111111-2222-4333-8444-555555555555.png';
const { decodedSize } = vi.hoisted(() => ({
  decodedSize: vi.fn(async (): Promise<{ width: number; height: number } | null> => null),
}));
vi.mock('@/features/export/decorRaster', () => ({ decodedSize }));
vi.mock('@/lib/useAttachmentUrl', () => ({
  useAttachmentUrl: (id?: string) => (id ? `asset://${id}` : undefined),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 1280;
const HEIGHT = 800;

const shape = {
  id: 'f1',
  type: 'shape',
  z: 'a3',
  shape: 'rounded',
  x: 500,
  y: 100,
  width: 160,
  height: 90,
  rotate: 0,
  hue: 'blue',
  fill: true,
  text: 'Étape',
};
const text = {
  id: 't1',
  type: 'text',
  z: 'a4',
  x: 500,
  y: 300,
  width: 300,
  text: 'Un texte',
  fontSize: 24,
  font: 'inter',
};
const FULL = [frame, note, shape, text, sticker, stroke('s1', 420, 420, 'a5', 80)];

let host: HTMLDivElement;
let root: Root;
let frames: ReturnType<typeof stubFrames>;
let probe: BoardProbe | null = null;
let write: ReturnType<typeof vi.spyOn>;

const settle = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => frames.run(2));
  }
};
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
// Dans tout le document : les fenêtres de la barre (teintes, aligner) sont montées hors de la vue.
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const canvas = () => $('.wb-canvas')!;
const live = () => $('.wb-live')!;
const box = () => $('.lasso-box');
const editor = () => $('.wb-editor');
let editors: Awaited<ReturnType<typeof trackEditors>>;
const shownText = () => editors.text(editor()!);
const bar = (label: RegExp | string) =>
  all('.wb-bar button, .popover button').find((b) =>
    typeof label === 'string'
      ? b.getAttribute('aria-label') === label || b.textContent === label
      : label.test(b.getAttribute('aria-label') ?? ''),
  );
const view = () => probe!.view();
/** Point du plan, en coordonnées de l'écran. */
const at = (x: number, y: number): [number, number] => [x + view().tx, y + view().ty];
const toasts = () => useToasts.getState().toasts.map((toast) => toast.message);

async function makeBoard(items: unknown[] | null): Promise<Page> {
  const created = await backend.createPage({
    parentId: null,
    title: 'Atelier',
    kind: 'whiteboard',
  });
  if (items)
    await backend.updatePage(created.id, { content: { schema: 1, background: 'dots', items } });
  return backend.getPage(created.id);
}
/** Tous les objets du tableau, régions comprises (la page légère n'a que l'enveloppe). */
async function everything(page: Page) {
  const light = (await backend.getPage(page.id)).content as {
    items: Record<string, unknown>[];
    regions: { rx: number; ry: number }[];
  };
  const regions = await backend.getWhiteboardRegions(page.id, light.regions);
  return [...light.items, ...regions.flatMap((r) => r.items as Record<string, unknown>[])];
}
const find = async (page: Page, id: string) => (await everything(page)).find((i) => i.id === id);

async function mount(page: Page, awaiting = false) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  write = vi.spyOn(backend, 'writeWhiteboard');
  await act(async () =>
    root.render(<WhiteboardView page={page} onProbe={(next) => (probe = next ?? probe)} />),
  );
  await settle();
}

function point(target: Element, type: string, x: number, y: number, init: PointerEventInit = {}) {
  act(() => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        ...init,
      }),
    );
  });
}
/** Un geste sur le canevas (`live`) ou sur un élément de la sélection. */
function drag(points: [number, number][], target: Element = live(), init: PointerEventInit = {}) {
  point(target, 'pointerdown', ...points[0], init);
  for (const [x, y] of points.slice(1)) point(target, 'pointermove', x, y, init);
  point(target, 'pointerup', ...points[points.length - 1], init);
}
const tap = (x: number, y: number, target: Element = live()) => drag([[x, y]], target);
function key(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
}
const type = (value: string) => editors.type(editor()!, value);
const click = (element: Element | undefined | null) => act(() => (element as HTMLElement).click());
type Written = {
  items?: Record<string, unknown>[];
  removed?: string[];
  places?: { id: string; at: string }[];
};
const written = (n = -1) => (write.mock.calls.at(n)?.[1] ?? {}) as Written;
/**
 * Presse-papiers d'un évènement `copy`, `cut` ou `paste`. `types` : ce que le presse-papiers dit
 * porter (par défaut, les formats donnés).
 */
function clipboard(
  kind: string,
  target: Element,
  data: Record<string, string> = {},
  files: File[] = [],
  types?: string[],
) {
  const store = { ...data };
  const event = new Event(kind, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files,
      get types() {
        return types ?? [...Object.keys(store), ...(files.length ? ['Files'] : [])];
      },
      getData: (format: string) => store[format] ?? '',
      setData: (format: string, value: string) => void (store[format] = value),
      clearData: () => {
        for (const format of Object.keys(store)) delete store[format];
      },
    },
  });
  act(() => void target.dispatchEvent(event));
  return { event, store };
}

beforeEach(async () => {
  editors = await trackEditors();
  frames = stubFrames();
  stubCanvas();
  importPageImage.mockClear();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: WIDTH,
    bottom: HEIGHT,
    width: WIDTH,
    height: HEIGHT,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  localStorage.clear();
  useToasts.setState({ toasts: [] });
  useWorkspace.setState({ revisions: {} });
  probe = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  act(() => root.unmount());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  host.remove();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('poser un objet', () => {
  it('post-it : un clic le pose, entier et sans clé ; le focus est dans son texte', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'n' });
    tap(...at(700, 500));
    await settle();
    expect(written().items).toEqual([
      expect.objectContaining({ type: 'note', x: 600, y: 400, width: 200, height: 200, text: '' }),
    ]);
    // Le cœur calcule la clé `z` : l'interface n'en envoie pas, ni de place (devant par défaut).
    expect('z' in written().items![0]).toBe(false);
    expect(written().places).toBeUndefined();
    // Après une création, le focus est dans le texte à remplir, jamais sur `<body>`.
    expect(document.activeElement).toBe(editor());
    expect(editor()!.getAttribute('contenteditable')).toBe('true');
    // L'outil revient à la sélection, et l'objet est choisi.
    expect(all('.wb-palette > .icon-btn')[0].getAttribute('aria-pressed')).toBe('true');
    expect(box()!.dataset.selected).toBe(written().items![0].id);
  });

  it('en développement (effets rejoués par StrictMode), le focus reste dans le texte', async () => {
    // Le cadre de l'objet prend le focus à son montage : rejoué après celui du champ, il le lui
    // reprenait, et le champ, quitté, se refermait aussitôt.
    const page = await makeBoard(FULL);
    vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(false);
    write = vi.spyOn(backend, 'writeWhiteboard');
    await act(async () =>
      root.render(
        <StrictMode>
          <WhiteboardView page={page} onProbe={(next) => (probe = next ?? probe)} />
        </StrictMode>,
      ),
    );
    await settle();
    key(canvas(), { key: 'n' });
    tap(...at(700, 500));
    await settle();
    expect(editor()).not.toBeNull();
    expect(document.activeElement).toBe(editor());
  });

  it('forme tirée : elle prend le rectangle ; l’outil Forme pose aussi un cadre, titre en focus', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'r' });
    drag([at(900, 500), at(1000, 540), at(1100, 600)]);
    await settle();
    expect(written().items).toEqual([
      expect.objectContaining({
        type: 'shape',
        shape: 'rounded',
        x: 900,
        y: 500,
        width: 200,
        height: 100,
      }),
    ]);
    key(editor()!, { key: 'Escape' });
    // Touche F : l'outil Forme pose un cadre, dont on écrit le titre sur une ligne.
    key(canvas(), { key: 'f' });
    drag([at(-600, -500), at(-400, -300), at(-200, -100)]);
    await settle();
    expect(written().items).toEqual([
      expect.objectContaining({
        type: 'frame',
        x: -600,
        y: -500,
        width: 400,
        height: 400,
        title: '',
      }),
    ]);
    expect(document.activeElement).toBe(editor());
    expect(editor()!.tagName).toBe('INPUT');
    type('Suite');
    key(editor()!, { key: 'Enter' });
    await settle();
    expect(await find(page, written().items![0].id as string)).toMatchObject({ title: 'Suite' });
    // Le cadre est dans le plan de l'onglet Infos.
    expect(useActiveBoard.getState().frames.map((f) => f.title)).toContain('Suite');
  });

  it('la forme à poser se choisit dans les réglages de l’outil', async () => {
    await mount(await makeBoard(FULL));
    const tool = all('.wb-palette > .icon-btn').find(
      (b) => b.getAttribute('aria-label') === 'Forme',
    )!;
    click(tool);
    // L'outil déjà choisi ouvre ses réglages.
    click(tool);
    const choices = all('.wb-shape-choices button').map((b) => b.getAttribute('aria-label'));
    expect(choices).toEqual([
      'Rectangle',
      'Rectangle arrondi',
      'Ellipse',
      'Losange',
      'Triangle',
      'Hexagone',
      'Étoile',
      'Nuage',
      'Cadre',
    ]);
    click(all('.wb-shape-choices button')[2]);
    tap(...at(900, 500));
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'shape', shape: 'ellipse' });
  });

  it('au bord du plan : rien n’est envoyé au cœur pour être refusé', async () => {
    const page = await makeBoard([{ ...note, x: PLANE_LIMIT - 300, y: 0 }]);
    await mount(page);
    act(() => probe!.setView({ zoom: 1, tx: WIDTH / 2 - PLANE_LIMIT, ty: HEIGHT / 2 }));
    await settle();
    key(canvas(), { key: 'n' });
    tap(...at(PLANE_LIMIT - 20, 100));
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect(toasts()).toEqual([
      'Bord du tableau atteint : la sélection ne peut pas aller plus loin.',
    ]);
  });
});

describe('écrire dans un objet', () => {
  it('la frappe s’écrit en différé, en une fois, et ne fait qu’un geste à annuler', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    await settle();
    // L'objet choisi, touché de nouveau (ou Entrée) : on écrit dedans.
    key(box()!, { key: 'Enter' });
    expect(document.activeElement).toBe(editor());
    expect(shownText()).toBe('Idée');
    vi.useFakeTimers();
    type('Idée n');
    type('Idée neuve');
    // Rien n'est écrit pendant la frappe.
    await act(async () => vi.advanceTimersByTimeAsync(TEXT_DELAY - 10));
    expect(write).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(20));
    expect(write).toHaveBeenCalledTimes(1);
    // Le texte part entier (le cœur en déduit la différence pour son `Y.Text`), avec l'objet.
    expect(written().items).toEqual([{ ...note, text: 'Idée neuve' }]);
    type('Idée neuve, à creuser');
    await act(async () => vi.advanceTimersByTimeAsync(TEXT_DELAY + 10));
    vi.useRealTimers();
    await settle();
    expect(write).toHaveBeenCalledTimes(2);
    key(editor()!, { key: 'Escape' });
    await settle();
    // Échap ferme le champ : le focus revient à l'objet, pas à `<body>`.
    expect(editor()).toBeNull();
    expect(document.activeElement).toBe(box());
    key(box()!, { key: 'z', ctrlKey: true });
    await settle();
    expect(await find(page, 'n1')).toMatchObject({ text: 'Idée' });
    expect(document.activeElement).toBe(canvas());
  });

  it.each([
    ['quitter la page, changer d’onglet (`flushPendingSaves`)', () => flushPendingSaves()],
    ['fermer l’application (`startPendingSaves`, attendu)', () => startPendingSaves().started],
  ])('rien ne se perd pendant l’attente : %s', async (_label, leave) => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    key(box()!, { key: 'Enter' });
    type('Tapé juste avant de partir');
    expect(write).not.toHaveBeenCalled();
    await act(async () => void (await leave()));
    expect(write).toHaveBeenCalledTimes(1);
    expect(await find(page, 'n1')).toMatchObject({ text: 'Tapé juste avant de partir' });
  });

  it('rien ne se perd si la vue se démonte pendant l’attente', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    key(box()!, { key: 'Enter' });
    type('Tapé puis démonté');
    act(() => root.unmount());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    root = createRoot(host);
    expect(await find(page, 'n1')).toMatchObject({ text: 'Tapé puis démonté' });
  });

  it('champ quitté : la frappe est écrite, et le focus n’est pas repris', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    key(box()!, { key: 'Enter' });
    type('Quitté');
    const other = document.createElement('input');
    document.body.append(other);
    act(() => other.focus());
    await settle();
    expect(editor()).toBeNull();
    expect(await find(page, 'n1')).toMatchObject({ text: 'Quitté' });
    expect(document.activeElement).toBe(other);
  });

  it('texte reçu d’un autre appareil pendant la frappe : fusionné, sans écraser ni déplacer le curseur', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    key(box()!, { key: 'Enter' });
    type('Idée simple');
    const field = editor()!;
    // Un autre appareil écrit au début du même post-it : le journal arrive, la page est relue.
    write.mockRestore();
    await backend.writeWhiteboard(page.id, { items: [{ ...note, text: 'Bonne idée' }] });
    write = vi.spyOn(backend, 'writeWhiteboard');
    await act(async () =>
      root.render(
        <WhiteboardView
          page={await backend.getPage(page.id)}
          onProbe={(next) => (probe = next ?? probe)}
        />,
      ),
    );
    await settle();
    // Les deux frappes sont gardées, et le champ est resté le même (pas de remontage).
    expect(editor()).toBe(field);
    expect(shownText()).toBe('Bonne idée simple');
    expect(document.activeElement).toBe(field);
    // Le curseur était à la fin de ce qui est tapé : il y est encore.
    expect(editors.view().state.selection.$from.parentOffset).toBe('Bonne idée simple'.length);
    act(() => flushPendingSaves());
    await settle();
    expect(await find(page, 'n1')).toMatchObject({ text: 'Bonne idée simple' });
  });

  it('texte posé puis abandonné vide : rien ne reste à annuler', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    const undo = () => all('.wb-history button')[0] as HTMLButtonElement;
    key(canvas(), { key: 't' });
    tap(...at(900, 600));
    await settle();
    const id = written().items![0].id as string;
    key(editor()!, { key: 'Escape' });
    await settle();
    expect(await find(page, id)).toBeUndefined();
    // Ni la pose ni le retrait ne sont dans l'historique : « Annuler » ne ferait revenir qu'un
    // texte vide, donc invisible.
    expect(undo().disabled).toBe(true);
    const calls = write.mock.calls.length;
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(write).toHaveBeenCalledTimes(calls);
    expect(await everything(page)).toHaveLength(FULL.length);
  });

  it('texte posé et écrit : un seul geste ; vidé puis quitté, « Annuler » le rend avec son texte', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 't' });
    tap(...at(900, 600));
    await settle();
    const id = written().items![0].id as string;
    type('Un mot');
    key(editor()!, { key: 'Escape' });
    await settle();
    expect(await find(page, id)).toMatchObject({ text: 'Un mot' });
    // Poser et écrire : une seule chose à annuler.
    key(box()!, { key: 'z', ctrlKey: true });
    await settle();
    expect(await find(page, id)).toBeUndefined();
    expect((all('.wb-history button')[0] as HTMLButtonElement).disabled).toBe(true);
    // Un texte qui existait, vidé puis quitté : il part, et revient entier.
    tap(...at(520, 310));
    key(box()!, { key: 'Enter' });
    type('');
    key(editor()!, { key: 'Escape' });
    await settle();
    expect(await find(page, 't1')).toBeUndefined();
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(await find(page, 't1')).toMatchObject({ text: 'Un texte' });
  });

  it('un texte laissé vide part avec son champ', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 't' });
    tap(...at(900, 600));
    await settle();
    const id = written().items![0].id as string;
    expect(written().items![0]).toMatchObject({ type: 'text', x: 900, y: 600, text: '' });
    key(editor()!, { key: 'Escape' });
    await settle();
    expect(written()).toMatchObject({ removed: [id] });
    expect(await find(page, id)).toBeUndefined();
    expect(document.activeElement).toBe(canvas());
  });

  it('les touches tapées dans le champ ne sont pas des raccourcis du tableau', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    key(box()!, { key: 'Enter' });
    for (const letter of ['p', 'e', 'n', 'Delete', 'ArrowLeft', 'Tab'])
      key(editor()!, { key: letter });
    key(editor()!, { key: 'z', ctrlKey: true });
    expect(editor()).not.toBeNull();
    expect(all('.wb-palette > .icon-btn')[0].getAttribute('aria-pressed')).toBe('true');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('texte riche (issue 703)', () => {
  const rich = [
    { runs: [{ text: 'Idée', bold: true }] },
    { list: 'check', runs: [{ text: 'une ' }, { text: 'page', link: { page: 'p1' } }] },
  ];
  const styled = { ...note, text: 'Idée\nune page', rich };
  const open = async (item: Record<string, unknown>) => {
    const page = await makeBoard([item]);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    return page;
  };

  it('affiché dans son style ; déplacé, il garde sa mise en forme', async () => {
    const page = await open(styled);
    const shown = $('.wb-object[data-id="n1"]')!;
    expect(shown.querySelector('b')!.textContent).toBe('Idée');
    expect(shown.querySelector('.wb-line[data-list="check"]')!.textContent).toBe('une page');
    // Un lecteur d'écran lit le texte en clair.
    expect(shown.getAttribute('aria-label')).toBe('Post-it : Idée\nune page');
    key(box()!, { key: 'ArrowRight' });
    await settle();
    expect(await find(page, 'n1')).toMatchObject({ rich, text: styled.text });
  });

  it('sans mise en forme, le texte reste un seul nœud et `rich` n’est pas écrit', async () => {
    await open(note);
    expect($('.wb-object[data-id="n1"]')!.innerHTML).toBe('Idée');
    key(box()!, { key: 'Enter' });
    type('Idée neuve');
    key(editor()!, { key: 'Escape' });
    await settle();
    expect(written().items).toEqual([{ ...note, text: 'Idée neuve' }]);
  });

  it('au clavier : raccourcis, barre, et retour au texte sans le fermer', async () => {
    const page = await open(note);
    key(box()!, { key: 'Enter' });
    editors.select(0, 4);
    expect(key(editor()!, { key: 'i', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(bar('Italique')!.getAttribute('aria-pressed')).toBe('true');
    // Pendant l'écriture, la barre a les commandes du texte à la place de celles de l'objet.
    expect(bar('Supprimer')).toBeUndefined();
    key(editor()!, { key: 'F10', altKey: true });
    expect(document.activeElement!.closest('.wb-bar')).not.toBeNull();
    key(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(editor());
    click(bar('Liste à cocher'));
    key(editor()!, { key: 'Enter', ctrlKey: true, shiftKey: true });
    key(editor()!, { key: 'Enter', ctrlKey: true });
    await settle();
    expect(editor()).toBeNull();
    expect(await find(page, 'n1')).toMatchObject({
      text: 'Idée',
      rich: [{ list: 'check', checked: true, runs: [{ text: 'Idée', italic: true }] }],
    });
    expect(bar('Supprimer')).toBeDefined();
  });

  it('le gras de l’objet entier remplace celui de ses mots', async () => {
    const page = await open(styled);
    click(bar('Gras'));
    await settle();
    const saved = await find(page, 'n1');
    expect(saved).toMatchObject({ bold: true });
    expect(JSON.stringify(saved!.rich)).not.toContain('bold');
  });

  it('un lien se pose sur une page, sort de la barre, et la page supprimée le dit', async () => {
    const page = await makeBoard([note]);
    const target = await backend.createPage({
      parentId: null,
      title: 'Plan 703',
      kind: 'document',
    });
    useWorkspace.setState({ pages: await backend.listPages() });
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    key(box()!, { key: 'Enter' });
    editors.select(0, 4);
    click(bar('Lien'));
    const field = document.querySelector<HTMLInputElement>('.wb-link-picker input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '703');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    key(field, { key: 'Enter' });
    expect(document.activeElement).toBe(editor());
    key(editor()!, { key: 'Escape' });
    await settle();
    expect(await find(page, 'n1')).toMatchObject({
      rich: [{ runs: [{ text: 'Idée', link: { page: target.id } }] }],
    });
    expect(await backend.linkSources(target.id)).toEqual([{ pageId: page.id }]);
    const go = vi.spyOn(useWorkspace.getState(), 'open').mockImplementation(() => {});
    click(bar('Ouvrir le lien'));
    expect(go).toHaveBeenCalledWith(target.id, undefined);
    useWorkspace.setState({ pages: [] });
    click(bar('Ouvrir le lien'));
    expect(toasts()).toEqual(['Cette page a été supprimée']);
  });

  /** Un post-it vide ouvert en écriture. */
  const openEmpty = async () => {
    const page = await open({ ...note, text: '' });
    key(box()!, { key: 'Enter' });
    return page;
  };
  const pasteHtml = (html: string) =>
    clipboard('paste', editor()!, { 'text/html': html, 'text/plain': 'texte' });
  const lines = () =>
    (editors.rich() as { list?: string; checked?: boolean; runs: { text: string }[] }[]).map(
      ({ list, checked, runs }) => [
        `${list ?? '-'}${checked ? ' x' : ''}`,
        runs.map((run) => run.text).join(''),
      ],
    );

  it('adresse collée sur un texte choisi : elle en devient le lien', async () => {
    await open(note);
    key(box()!, { key: 'Enter' });
    editors.select(0, 4);
    clipboard('paste', editor()!, { 'text/plain': 'https://exemple.fr/a' });
    expect(editors.rich()).toEqual([
      { runs: [{ text: 'Idée', link: { url: 'https://exemple.fr/a' } }] },
    ]);
  });

  describe('au pointeur, sans ouvrir le texte', () => {
    let under: () => (Element | null)[];
    beforeEach(() => {
      document.elementsFromPoint = () => under().filter((element) => element !== null);
    });
    afterEach(() => {
      delete (document as Partial<Document>).elementsFromPoint;
    });

    it('une case de l’objet choisi se coche ; celle d’un autre, posé dessus, non', async () => {
      const page = await open(styled);
      under = () => [$('[data-id="n1"] .wb-check')];
      tap(...at(150, 150), box()!);
      await settle();
      expect(editor()).toBeNull();
      expect(await find(page, 'n1')).toMatchObject({
        text: styled.text,
        rich: [rich[0], { ...rich[1], checked: true }],
      });
      const calls = write.mock.calls.length;
      const other = document.createElement('div');
      other.className = 'wb-object';
      other.dataset.id = 'dessus';
      other.innerHTML = '<span class="wb-check" data-line="1"></span>';
      $('.wb-objects')!.append(other);
      under = () => [other.firstElementChild];
      tap(...at(150, 150), box()!);
      expect(write).toHaveBeenCalledTimes(calls);
      expect(editor()).not.toBeNull();
      other.remove();
    });

    it('⌘/Ctrl + clic ouvre un lien ; un clic simple, non', async () => {
      await open({
        ...styled,
        rich: [
          { runs: [{ text: 'Idée', link: { page: 'p1' } }] },
          { runs: [{ text: 'une page' }] },
        ],
      });
      useWorkspace.setState({ pages: [{ id: 'p1', title: 'Plan' }] as never });
      const go = vi.spyOn(useWorkspace.getState(), 'open').mockImplementation(() => {});
      under = () => [$('[data-id="n1"] .wb-link')];
      const press = (ctrlKey: boolean) =>
        act(() => void box()!.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey })));
      press(false);
      expect(go).not.toHaveBeenCalled();
      press(true);
      expect(go).toHaveBeenCalledWith('p1', undefined);
      // Le geste n'ouvre pas le texte au passage.
      drag([at(150, 150)], box()!, { ctrlKey: true });
      expect(editor()).toBeNull();
    });
  });

  it('liste commencée dans un post-it vide : elle le reste une fois écrite', async () => {
    const page = await openEmpty();
    click(bar('Liste à puces'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, TEXT_DELAY + 50)));
    await settle();
    expect(await find(page, 'n1')).toMatchObject({
      text: '',
      rich: [{ list: 'bullet', runs: [] }],
    });
    expect(editors.rich()).toEqual([{ list: 'bullet', runs: [] }]);
    // Un mot, puis effacé : la puce reste.
    editors.type(editor()!, [{ list: 'bullet', runs: [{ text: 'un' }] }]);
    editors.type(editor()!, [{ list: 'bullet', runs: [] }]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, TEXT_DELAY + 50)));
    await settle();
    expect(editors.rich()).toEqual([{ list: 'bullet', runs: [] }]);
  });

  it('liste collée : sa première ligne en est aussi', async () => {
    await openEmpty();
    pasteHtml('<ul><li>un</li><li>deux</li></ul>');
    expect(lines()).toEqual([
      ['bullet', 'un'],
      ['bullet', 'deux'],
    ]);
  });

  it('cases collées d’un document Inkoi : une ligne par case, cochées ou non', async () => {
    await openEmpty();
    pasteHtml(
      '<ul data-type="taskList" data-pm-slice="4 4 [&quot;taskList&quot;,null]">' +
        '<li data-checked="true" data-type="taskItem"><label contenteditable="false"><input type="checkbox" checked="checked"><span></span></label><div><p>fait</p></div></li>' +
        '<li data-checked="false" data-type="taskItem"><label contenteditable="false"><input type="checkbox"><span></span></label><div><p>à faire</p></div></li></ul>',
    );
    expect(lines()).toEqual([
      ['check x', 'fait'],
      ['check', 'à faire'],
    ]);
  });

  it('copier : le texte brut garde un seul retour entre deux lignes', async () => {
    await openEmpty();
    type('a\n\nb\nc');
    act(() => {
      const { state } = editors.view();
      editors.view().dispatch(state.tr.setSelection(new AllSelection(state.doc)));
    });
    expect(clipboard('copy', editor()!).store['text/plain']).toBe('a\n\nb\nc');
  });

  it('mise en forme reçue pendant la frappe : gardée avec ce qui est tapé', async () => {
    const page = await open(note);
    key(box()!, { key: 'Enter' });
    type('Idée simple');
    write.mockRestore();
    await backend.writeWhiteboard(page.id, {
      items: [{ ...note, rich: [{ runs: [{ text: 'Idée', bold: true }] }] }],
    });
    await act(async () =>
      root.render(<WhiteboardView page={await backend.getPage(page.id)} onProbe={() => {}} />),
    );
    await settle();
    expect(editors.rich()).toEqual([{ runs: [{ text: 'Idée', bold: true }, { text: ' simple' }] }]);
    act(() => flushPendingSaves());
    await settle();
    expect(await find(page, 'n1')).toMatchObject({ text: 'Idée simple' });
  });
});

describe('sélection et gestes', () => {
  it('outil Sélection : prendre un objet et le tirer n’écrit qu’au relâchement', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    point(live(), 'pointerdown', ...at(150, 150));
    expect(box()!.dataset.selected).toBe('n1');
    point(live(), 'pointermove', ...at(200, 180));
    point(live(), 'pointermove', ...at(350, 230));
    // Pendant le geste : l'objet est montré déplacé, rien n'est écrit, pas de barre flottante.
    expect($('.wb-object[data-id="n1"]')!.style).toMatchObject({ left: '300px', top: '180px' });
    expect(write).not.toHaveBeenCalled();
    expect($('.wb-bar')).toBeNull();
    point(live(), 'pointerup', ...at(350, 230));
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(written().items).toEqual([{ ...note, x: 300, y: 180 }]);
    expect($('.wb-bar')).not.toBeNull();
  });

  it('l’objet déjà choisi, touché sans le déplacer : on écrit dedans', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    expect(editor()).toBeNull();
    // Le cadre est au-dessus de l'objet : c'est lui qui reçoit le second toucher.
    tap(...at(150, 150), box()!);
    expect(document.activeElement).toBe(editor());
    expect(write).not.toHaveBeenCalled();
  });

  it('⌘/Ctrl + D duplique l’objet choisi, comme une sélection au lasso', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    expect(key(box()!, { key: 'd', ctrlKey: true }).defaultPrevented).toBe(true);
    await settle();
    expect(written().items).toEqual([
      expect.objectContaining({ type: 'note', text: 'Idée', x: 120, y: 120 }),
    ]);
    expect(written().items![0].id).not.toBe('n1');
    expect('z' in written().items![0]).toBe(false);
    // La copie est choisie, l'original n'a pas bougé.
    expect(box()!.dataset.selected).toBe(written().items![0].id);
    expect(await find(page, 'n1')).toMatchObject({ x: 100, y: 100 });
  });

  it('cadre choisi : il se prend par ses bords et son titre, son intérieur reste libre', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    // Le bord gauche du cadre (x = -40).
    tap(...at(-40, 300));
    expect(box()!.dataset.selected).toBe('c1');
    // Son cadre de sélection ne reçoit pas le pointeur (CSS, `.hollow`) : seuls quatre bords,
    // le titre et les poignées le prennent. Il suit le trait du cadre, sans marge.
    expect(box()!.className).toContain('hollow');
    expect(all('.wb-edge').map((edge) => edge.className.replace('wb-edge ', ''))).toEqual([
      'top',
      'right',
      'bottom',
      'left',
      'title',
    ]);
    expect(box()!.style).toMatchObject({ left: '-40px', top: '-40px', width: '900px' });
    // Un post-it dans le cadre : le clic arrive au canevas, qui le prend.
    tap(...at(150, 150));
    expect(box()!.dataset.selected).toBe('n1');
    expect(box()!.className).not.toContain('hollow');
    expect(all('.wb-edge')).toEqual([]);
    // Un bord tiré déplace le cadre ; son titre touché ouvre le titre.
    tap(...at(-40, 300));
    drag(
      [
        [0, 0],
        [30, 20],
        [60, 40],
      ],
      $('.wb-edge.left')!,
    );
    await settle();
    expect(await find(page, 'c1')).toMatchObject({ x: 20, y: 0 });
    tap(0, 0, $('.wb-edge.title')!);
    expect(editor()!.tagName).toBe('INPUT');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('flèches : l’objet choisi se déplace, Maj pour un grand pas ; une écriture par touche', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    expect(key(box()!, { key: 'ArrowRight' }).defaultPrevented).toBe(true);
    key(box()!, { key: 'ArrowDown', shiftKey: true });
    await settle();
    expect(write).toHaveBeenCalledTimes(2);
    expect(await find(page, 'n1')).toMatchObject({ x: 105, y: 120 });
    // La vue, elle, n'a pas bougé : les flèches sont à l'objet.
    expect(view()).toEqual({ zoom: 1, tx: WIDTH / 2 - 410, ty: HEIGHT / 2 - 260 });
  });

  it('poignées : redimensionner et tourner se montrent sans rien écrire, puis s’écrivent une fois', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    const handle = $('.wb-handle.se')!;
    point(handle, 'pointerdown', 0, 0);
    point(handle, 'pointermove', 60, 40);
    expect($('.wb-object[data-id="n1"]')!.style).toMatchObject({ width: '260px', height: '240px' });
    expect(write).not.toHaveBeenCalled();
    point(handle, 'pointerup', 60, 40);
    await settle();
    expect(written().items).toEqual([{ ...note, width: 260, height: 240 }]);
    // Crochet droit : un quart de tour en six pressions de 15°.
    for (let i = 0; i < 6; i++) key(box()!, { key: ']' });
    await settle();
    expect(await find(page, 'n1')).toMatchObject({ rotate: 90 });
  });

  it('un objet seul ne sort pas du plan ; une sélection de plusieurs s’arrête au bord', async () => {
    const edge = { ...note, x: PLANE_LIMIT - 210, y: 0 };
    const other = { ...note, id: 'n2', x: PLANE_LIMIT - 600, y: 0 };
    const page = await makeBoard([edge, other]);
    await mount(page);
    act(() => probe!.setView({ zoom: 1, tx: WIDTH / 2 - PLANE_LIMIT + 300, ty: HEIGHT / 2 - 100 }));
    await settle();
    key(canvas(), { key: 'v' });
    tap(...at(PLANE_LIMIT - 100, 100));
    key(box()!, { key: 'ArrowRight', shiftKey: true });
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect(toasts()).toHaveLength(1);
    // Les deux post-its au lasso, poussés de 20 : le groupe s'arrête à 10 du bord.
    key(canvas(), { key: 'l' });
    drag([
      at(PLANE_LIMIT - 700, -50),
      at(PLANE_LIMIT - 1, -50),
      at(PLANE_LIMIT - 1, 250),
      at(PLANE_LIMIT - 700, 250),
      at(PLANE_LIMIT - 700, -50),
    ]);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 2 éléments');
    key(box()!, { key: 'ArrowRight', shiftKey: true });
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(await find(page, 'n1')).toMatchObject({ x: PLANE_LIMIT - 200 });
    expect(await find(page, 'n2')).toMatchObject({ x: PLANE_LIMIT - 590 });
  });

  it('une sélection mêlée (tracé et objets) se déplace d’un bloc, en une écriture', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'l' });
    drag([at(90, 90), at(540, 90), at(540, 470), at(90, 470), at(90, 90)]);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 2 éléments');
    key(box()!, { key: 'ArrowDown' });
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(written().items!.map((item) => item.id)).toEqual(['s1', 'n1']);
    expect(await find(page, 'n1')).toMatchObject({ x: 100, y: 105 });
    const moved = (await find(page, 's1')) as { points: { y: number }[] };
    expect(moved.points[0].y).toBe(425);
  });

  it('Échap désélectionne où que soit le focus, et le rend au canevas', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    const bold = bar('Gras')!;
    act(() => bold.focus());
    key(bold, { key: 'Escape' });
    expect(box()).toBeNull();
    expect($('.wb-bar')).toBeNull();
    expect(document.activeElement).toBe(canvas());
  });
});

describe('décorations (#701)', () => {
  const open = () => $('.wb-palette [aria-label="Ajouter une décoration…"]') as HTMLButtonElement;
  const placeDecor = async (
    choice: Parameters<ReturnType<typeof useDecor.getState>['place']>[0],
  ) => {
    await act(async () => useDecor.getState().place(choice));
    await settle();
  };

  it('la palette ouvre la fenêtre ; le motif se pose au milieu de la vue, choisi, en focus', async () => {
    const page = await makeBoard([note]);
    await mount(page);
    click(open());
    expect(useDecor.getState().pickerOpen).toBe(true);
    await placeDecor({ type: 'sticker', ref: 'star', tone: 'warn' });
    expect(useDecor.getState().pickerOpen).toBe(false);
    const [item] = written().items!;
    expect(item).toMatchObject({
      type: 'decoration',
      decor: 'sticker',
      motif: 'star',
      tone: 'warn',
    });
    expect(item).not.toHaveProperty('z');
    expect(box()!.dataset.selected).toBe(item.id);
    expect(document.activeElement).toBe(box());
    expect(box()!.getAttribute('aria-label')).toBe('Autocollant : Étoile');
    // Dessinée par la bibliothèque des carnets, dans le jeton du thème.
    const shown = $(`.wb-object[data-id="${item.id as string}"]`) as HTMLElement;
    expect(shown.style.color).toBe('var(--warn)');
    expect(shown.querySelector('svg.decor-art')).not.toBeNull();
    // Coins seuls : ses proportions sont celles du dessin. Pas de texte à ouvrir.
    expect(all('.wb-handle')).toHaveLength(4);
    key(box()!, { key: 'Enter' });
    expect(editor()).toBeNull();
  });

  it('sa barre : les cinq teintes du thème, puis devant, derrière, supprimer', async () => {
    const page = await makeBoard([]);
    await mount(page);
    await placeDecor({ type: 'stamp', ref: 'done', tone: 'accent' });
    const { id } = written().items![0];
    expect(bar('Teinte')).toBeFalsy();
    click(bar('Teinte de la décoration'));
    expect(all('.wb-hue').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Accent',
      'Vert',
      'Ambre',
      'Rouge',
      'Gris',
    ]);
    click(bar('Vert'));
    await settle();
    expect(await find(page, id as string)).toMatchObject({ tone: 'ok', motif: 'done' });
    key(box()!, { key: 'Delete' });
    await settle();
    expect(await find(page, id as string)).toBeUndefined();
    expect(document.activeElement).toBe(canvas());
  });

  it('« Mes images » : un objet image qui cite la pièce jointe, sans rien réimporter', async () => {
    await mount(await makeBoard([]));
    await placeDecor({ type: 'image', ref: 'collection.png', tone: 'accent' });
    expect(written().items![0]).toMatchObject({
      type: 'image',
      ref: 'collection.png',
      decor: true,
    });
    expect(importPageImage).not.toHaveBeenCalled();
    expect($('.wb-object.image.bare')).not.toBeNull();
    expect($('.wb-bar')).not.toBeNull();
    expect(bar('Teinte de la décoration')).toBeFalsy();
  });

  it('« Mes images » garde ses proportions, et l’ombre des décorations', async () => {
    vi.spyOn(backend, 'attachmentUrl').mockResolvedValue('asset://piece');
    decodedSize.mockResolvedValueOnce({ width: 100, height: 50 });
    await mount(await makeBoard([]));
    await placeDecor({ type: 'image', ref: PIECE, tone: 'accent' });
    expect(written().items![0]).toMatchObject({ ratio: 0.5, width: 220 });
    // `decor-art` porte l'ombre (`decor.css`).
    expect($('.wb-object.image.bare img')?.className).toBe('decor-art');
  });

  it('au bord du plan : la décoration est refusée, et c’est dit', async () => {
    await mount(await makeBoard([]));
    act(() => probe!.setView({ zoom: 1, tx: WIDTH / 2 - PLANE_LIMIT, ty: HEIGHT / 2 }));
    await settle();
    await placeDecor({ type: 'sticker', ref: 'star', tone: 'accent' });
    expect(write).not.toHaveBeenCalled();
    expect(toasts()).toEqual([
      'Bord du tableau atteint : la sélection ne peut pas aller plus loin.',
    ]);
  });

  it('tableau qui attend ses journaux : bouton éteint, et la fenêtre ne s’ouvrira pas ailleurs', async () => {
    useDecor.setState({ adder: null, pickerOpen: false, wanted: true });
    await mount(await makeBoard([note]), true);
    expect(open().disabled).toBe(true);
    expect(useDecor.getState()).toMatchObject({ adder: null, pickerOpen: false, wanted: false });
  });
});

describe('barre flottante de la sélection', () => {
  it('n’est là que pendant une sélection, et ne montre que ce que l’objet a', async () => {
    await mount(await makeBoard(FULL));
    expect($('.wb-bar')).toBeNull();
    key(canvas(), { key: 'v' });
    const labels = () =>
      all('.wb-bar > button, .wb-bar .segmented button').map(
        (b) => b.getAttribute('aria-label') ?? b.textContent,
      );
    tap(...at(150, 150));
    expect($('.wb-bar')!.getAttribute('role')).toBe('toolbar');
    expect(labels()).toEqual([
      'Teinte',
      'Texte plus petit',
      'Texte plus grand',
      'Gras',
      'Devant les autres objets (l’encre reste au-dessus)',
      'Derrière les autres objets',
      'Supprimer',
    ]);
    // Une forme a aussi le contour ou le remplissage ; un texte, la police.
    tap(...at(580, 145));
    expect(labels()).toContain('Contour');
    expect(labels()).toContain('Rempli');
    tap(...at(520, 310));
    expect($('.wb-bar-font')).not.toBeNull();
    // Un tracé seul : ni teinte ni empilement (l'encre est toujours au-dessus) ; « Redresser »,
    // qui ne vaut que pour l'encre (#702).
    tap(...at(440, 425));
    expect(labels()).toEqual(['Redresser', 'Supprimer']);
    key(box()!, { key: 'Escape' });
    expect($('.wb-bar')).toBeNull();
  });

  it('teinte, gras, taille du texte, contour : chaque réglage écrit l’objet entier', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(580, 145));
    click(bar('Teinte'));
    expect(all('.wb-hue').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Sans teinte',
      'Jaune',
      'Orange',
      'Rouge',
      'Rose',
      'Violet',
      'Bleu',
      'Vert',
      'Brun',
      'Gris',
    ]);
    click(bar('Vert'));
    await settle();
    expect(written().items).toEqual([{ ...shape, hue: 'green' }]);
    click(bar('Gras'));
    click(bar('Contour'));
    click(bar('Texte plus grand'));
    await settle();
    expect(await find(page, 'f1')).toMatchObject({
      hue: 'green',
      bold: true,
      fill: false,
      fontSize: 16,
    });
    // Sans teinte : `null`, les couleurs du thème.
    click(bar('Teinte'));
    click(bar('Sans teinte'));
    await settle();
    expect(await find(page, 'f1')).toMatchObject({ hue: null });
    // La sélection est toujours là après chaque réglage.
    expect(box()!.dataset.selected).toBe('f1');
  });

  it('devant, derrière : une place demandée au cœur, jamais une clé calculée ici', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    click(bar(/^Devant/));
    await settle();
    expect(written().places).toEqual([{ id: 'n1', at: 'front', item: null }]);
    expect('z' in written().items![0]).toBe(false);
    const front = ((await find(page, 'n1')) as { z: string }).z;
    expect(front > 'a5').toBe(true);
    click(bar(/^Derrière/));
    await settle();
    expect(written().places).toEqual([{ id: 'n1', at: 'back', item: null }]);
    expect(((await find(page, 'n1')) as { z: string }).z < 'a0').toBe(true);
  });

  it('aligner : à partir de deux choses, chacune sur la boîte de la sélection', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    expect(bar('Aligner')).toBeUndefined();
    key(canvas(), { key: 'l' });
    drag([at(90, 50), at(700, 50), at(700, 290), at(90, 290), at(90, 50)]);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 2 éléments');
    click(bar('Aligner'));
    click(bar('Aligner en bas'));
    await settle();
    // Le post-it (100 à 300) reste, la forme (100 à 190) descend sur le même bas.
    expect(written().items!.map((item) => item.id)).toEqual(['f1']);
    expect(await find(page, 'f1')).toMatchObject({ y: 210 });
  });

  it('supprimer : l’objet part, la barre aussi, et le focus revient au canevas', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    const remove = bar('Supprimer')!;
    act(() => remove.focus());
    click(remove);
    await settle();
    expect(written()).toMatchObject({ removed: ['n1'], items: [] });
    expect(await find(page, 'n1')).toBeUndefined();
    expect($('.wb-bar')).toBeNull();
    expect(document.activeElement).toBe(canvas());
  });
});

describe('objet d’une version plus récente', () => {
  it('se choisit seul : aucun geste ne l’écrit, seule sa boîte se supprime', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(340, 370));
    expect(box()!.dataset.selected).toBe('x1');
    expect(box()!.className).toContain('fixed');
    expect(all('.wb-handle')).toEqual([]);
    expect(all('.wb-bar button').map((b) => b.getAttribute('aria-label'))).toEqual(['Supprimer']);
    // Ni les flèches, ni l'échelle, ni la rotation, ni un glisser, ni Entrée.
    for (const k of ['ArrowRight', '+', ']', 'Enter']) key(box()!, { key: k });
    drag([at(340, 370), at(400, 400), at(460, 430)], box()!);
    await settle();
    expect(editor()).toBeNull();
    expect(write).not.toHaveBeenCalled();
    key(box()!, { key: 'Delete' });
    await settle();
    expect(written()).toMatchObject({ removed: ['x1'], items: [] });
    expect(await find(page, 'x1')).toBeUndefined();
    // « Annuler » le rend tel qu'il était, champ inconnu compris.
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(await find(page, 'x1')).toEqual(sticker);
  });
});

describe('presse-papiers et dépôt', () => {
  const photo = () => new File(['x'], 'photo.png', { type: 'image/png' });

  it('image collée : une pièce jointe, jamais dans le contenu', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    const { event } = clipboard('paste', canvas(), {}, [photo()]);
    await settle();
    expect(event.defaultPrevented).toBe(true);
    expect(importPageImage).toHaveBeenCalledTimes(1);
    expect(written().items).toEqual([
      {
        id: expect.any(String),
        type: 'image',
        ref: 'piece-jointe.jpg',
        x: 410,
        y: 260,
        width: 480,
        ratio: 0.5,
        rotate: 0,
      },
    ]);
    // Rien de l'image elle-même n'est dans ce qui est écrit.
    expect(JSON.stringify(written())).not.toMatch(/data:|base64/);
    expect(box()!.dataset.selected).toBe(written().items![0].id);
  });

  it('texte collé : un post-it ; un texte long ou de beaucoup de lignes : un texte', async () => {
    await mount(await makeBoard(FULL));
    clipboard('paste', canvas(), { 'text/plain': '  Une idée venue d’ailleurs  ' });
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'note', text: 'Une idée venue d’ailleurs' });
    clipboard('paste', canvas(), { 'text/plain': 'mot '.repeat(120) });
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'text', width: 320 });
    clipboard('paste', canvas(), { 'text/plain': Array(12).fill('ligne').join('\n') });
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'text' });
    // Collé, pas tapé : le champ ne s'ouvre pas, l'objet est choisi.
    expect(editor()).toBeNull();
    expect(box()!.dataset.selected).toBe(written().items![0].id);
  });

  it('objets copiés d’un tableau : collés en objets, sous de nouveaux identifiants, sans clé', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'l' });
    drag([at(90, 90), at(540, 90), at(540, 470), at(90, 470), at(90, 90)]);
    // ⌘/Ctrl + C n'est pas pris par le cadre : le navigateur envoie `copy`.
    expect(key(box()!, { key: 'c', ctrlKey: true }).defaultPrevented).toBe(false);
    const copied = clipboard('copy', box()!);
    expect(copied.event.defaultPrevented).toBe(true);
    expect(copied.store['text/plain']).toBe('Idée');
    expect(write).not.toHaveBeenCalled();
    clipboard('paste', canvas(), copied.store);
    await settle();
    const pasted = written().items!;
    expect(pasted.map((item) => item.type)).toEqual(['stroke', 'note']);
    expect(pasted.every((item) => item.id !== 's1' && item.id !== 'n1' && !('z' in item))).toBe(
      true,
    );
    expect(pasted[1]).toMatchObject({ text: 'Idée', width: 200 });
    // Les copies sont choisies, les originaux n'ont pas bougé.
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 2 éléments');
    expect(await find(page, 'n1')).toMatchObject({ x: 100, y: 100 });
    expect(await everything(page)).toHaveLength(FULL.length + 2);
  });

  it('presse-papiers qui ne rend pas notre type : ce qui a été copié ici est retrouvé par son texte', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(580, 145));
    const copied = clipboard('copy', box()!);
    expect(copied.store['text/plain']).toBe('Étape');
    clipboard('paste', canvas(), { 'text/plain': copied.store['text/plain'] });
    await settle();
    // Une forme, pas un post-it qui porterait son texte.
    expect(written().items![0]).toMatchObject({ type: 'shape', shape: 'rounded', text: 'Étape' });
    expect(written().items![0].id).not.toBe('f1');
    // Un autre texte entre-temps dans le presse-papiers : c'est lui qui est collé.
    clipboard('paste', canvas(), { 'text/plain': 'Autre chose' });
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'note', text: 'Autre chose' });
  });

  it('tracé copié ici, puis image copiée ailleurs : c’est l’image qui est collée', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(440, 425));
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 1 élément');
    // Un tracé n'a pas de texte : le presse-papiers reçoit un texte vide.
    const copied = clipboard('copy', box()!);
    expect(copied.store['text/plain']).toBe('');
    // Entre-temps, une image copiée dans une autre application : pas de texte non plus.
    clipboard('paste', canvas(), {}, [photo()]);
    await settle();
    expect(importPageImage).toHaveBeenCalledTimes(1);
    expect(written().items!.map((item) => item.type)).toEqual(['image']);
  });

  it('copie sans texte : retrouvée seulement si le presse-papiers ne porte rien d’autre', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(440, 425));
    clipboard('copy', box()!);
    // Autre chose a été copié depuis (du texte mis en forme, sans texte brut) : rien d'ici.
    clipboard('paste', canvas(), {}, [], ['text/html']);
    await settle();
    expect(write).not.toHaveBeenCalled();
    // Le presse-papiers ne porte que notre texte vide : c'est bien la copie d'ici.
    clipboard('paste', canvas(), { 'text/plain': '' });
    await settle();
    expect(written().items!.map((item) => item.type)).toEqual(['stroke']);
    expect(written().items![0].id).not.toBe('s1');
  });

  it('couper retire ce qui est copié ; dans un champ, coller reste du texte', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    clipboard('cut', box()!);
    await settle();
    expect(written()).toMatchObject({ removed: ['n1'] });
    expect(await find(page, 'n1')).toBeUndefined();
    tap(...at(580, 145));
    key(box()!, { key: 'Enter' });
    const calls = write.mock.calls.length;
    const pasted = clipboard('paste', editor()!, { 'text/plain': 'dans le champ' });
    await settle();
    // L'éditeur le prend pour lui : il est dans le texte, et n'a posé aucun objet.
    expect(pasted.event.defaultPrevented).toBe(true);
    expect(shownText()).toContain('dans le champ');
    // Copier dans le champ copie du texte, pas l'objet choisi.
    expect(clipboard('copy', editor()!).event.defaultPrevented).toBe(false);
    expect(write).toHaveBeenCalledTimes(calls);
  });

  it('fichier déposé depuis une autre application : une image, là où il tombe', async () => {
    await mount(await makeBoard(FULL));
    const over = dragEvent('dragover', live(), { files: [photo()] });
    expect(over.defaultPrevented).toBe(true);
    const [x, y] = at(900, 500);
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperties(drop, {
      clientX: { value: x },
      clientY: { value: y },
      dataTransfer: {
        value: { files: [photo()], items: [{ kind: 'file' }], types: ['Files'], getData: () => '' },
      },
    });
    act(() => void live().dispatchEvent(drop));
    await settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(written().items).toEqual([
      expect.objectContaining({ type: 'image', ref: 'piece-jointe.jpg', x: 900, y: 500 }),
    ]);
  });

  it('fichier qui n’est pas une image : le dépôt est pris, rien n’est importé, et c’est dit', async () => {
    await mount(await makeBoard(FULL));
    const pdf = new File(['%PDF-1.4'], 'cours.pdf', { type: 'application/pdf' });
    expect(dragEvent('dragover', live(), { files: [pdf] }).defaultPrevented).toBe(true);
    // Accepté au survol, donc pris au dépôt : sinon le moteur ouvrirait le fichier.
    expect(dragEvent('drop', live(), { files: [pdf] }).defaultPrevented).toBe(true);
    await settle();
    expect(importPageImage).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(toasts()).toEqual(['Seules les images se déposent sur un tableau blanc.']);
    // Une image et un PDF ensemble : l'image est posée, le reste est dit.
    const both = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperties(both, {
      clientX: { value: 600 },
      clientY: { value: 400 },
      dataTransfer: {
        value: {
          files: [photo(), pdf],
          items: [{ kind: 'file' }],
          types: ['Files'],
          getData: () => '',
        },
      },
    });
    act(() => void live().dispatchEvent(both));
    await settle();
    expect(written().items!.map((item) => item.type)).toEqual(['image']);
    expect(toasts()).toHaveLength(2);
  });

  it('un glisser parti de la fenêtre n’importe jamais un fichier', async () => {
    await mount(await makeBoard(FULL));
    const source = document.createElement('img');
    document.body.append(source);
    const drop = dragFromApp(source, live(), [photo()]);
    await settle();
    // Le dépôt est pris, pour que le moteur n'en fasse rien d'autre ; rien n'est importé.
    expect(drop.defaultPrevented).toBe(true);
    expect(importPageImage).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('panneaux et état vide', () => {
  it('« Ajouter un post-it » sur un tableau vide : posé au milieu, focus dans son texte', async () => {
    const page = await makeBoard(null);
    await mount(page);
    click(all('.wb-empty button').find((b) => b.textContent === 'Ajouter un post-it'));
    await settle();
    expect($('.wb-empty')).toBeNull();
    expect(written().items![0]).toMatchObject({ type: 'note', x: -100, y: -100 });
    expect(document.activeElement).toBe(editor());
  });

  it('onglet Insérer : post-it, texte, cadre, forme et image se posent au milieu de la vue', async () => {
    await mount(await makeBoard(FULL));
    const board = () => useActiveBoard.getState();
    act(() => board().insert('note'));
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'note', x: 310, y: 160 });
    expect(document.activeElement).toBe(editor());
    key(editor()!, { key: 'Escape' });
    act(() => board().insert({ shape: 'star' }));
    await settle();
    // Une forme de la bibliothèque prend la taille que la bibliothèque lui donne (110 × 104).
    expect(written().items![0]).toMatchObject({
      type: 'shape',
      shape: 'star',
      x: 355,
      y: 208,
      width: 110,
      height: 104,
    });
    key(editor()!, { key: 'Escape' });
    act(() => board().insert('frame'));
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'frame', x: 10, y: 10, width: 800 });
    key(editor()!, { key: 'Escape' });
    // L'image passe par le sélecteur de fichiers de la vue.
    const input = $<HTMLInputElement>('input[type="file"]')!;
    const opened = vi.spyOn(input, 'click').mockImplementation(() => {});
    act(() => board().pickImage());
    expect(opened).toHaveBeenCalled();
    Object.defineProperty(input, 'files', {
      value: [new File(['x'], 'p.png', { type: 'image/png' })],
      configurable: true,
    });
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'image', ref: 'piece-jointe.jpg' });
  });

  it('onglet Infos : un clic sur un cadre y amène la vue, et le choisit', async () => {
    const far = { ...frame, id: 'c2', x: 6000, y: 0, title: 'Loin' };
    await mount(await makeBoard([...FULL, far]));
    expect(useActiveBoard.getState().frames).toEqual([
      { id: 'c1', title: 'Plan' },
      { id: 'c2', title: 'Loin' },
    ]);
    expect(useActiveBoard.getState().count).toBe(7);
    act(() => useActiveBoard.getState().goToFrame('c2'));
    await settle();
    expect(6000 * view().zoom + view().tx).toBeGreaterThanOrEqual(0);
    expect(6900 * view().zoom + view().tx).toBeLessThanOrEqual(WIDTH);
    expect(box()!.dataset.selected).toBe('c2');
    expect(document.activeElement).toBe(box());
  });

  it('tableau qui attend ses journaux : rien ne se pose, ne se choisit ni ne se colle', async () => {
    await mount(await makeBoard(FULL), true);
    tap(...at(150, 150));
    expect(box()).toBeNull();
    act(() => useActiveBoard.getState().insert('note'));
    clipboard('paste', canvas(), { 'text/plain': 'refusé' });
    clipboard('paste', canvas(), {}, [new File(['x'], 'p.png', { type: 'image/png' })]);
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect(importPageImage).not.toHaveBeenCalled();
    expect($('.wb-bar')).toBeNull();
  });
});
