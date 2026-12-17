// Les connecteurs du tableau blanc dans la vue montée (ADR 0023 § 3 et § 7, lot W1.4), devant le
// moteur de démonstration : outil Connecteur, lien au clavier, connecteur choisi (barre, étiquette
// écrite sur place, poignées de bout), suivi pendant un geste, bout disparu, presse-papiers,
// bibliothèque de formes déposée, et la prise d'un connecteur au doigt.
//
// jsdom ne fait ni mise en page ni dessin : le canevas reçoit une taille posée à la main, et les
// images (`requestAnimationFrame`) sont jouées par l'essai.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHAPE_DRAG_TYPE } from '@/features/diagram/library';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { dragEvent } from '@/test/dragEvents';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { TEXT_DELAY } from './ObjectEditor';
import { frame, note, sticker, stroke, stubCanvas, stubFrames } from './test-fixtures/board';
import { WhiteboardView, type BoardProbe } from './WhiteboardView';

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
/** De n1 (100 à 300) à f1 (500 à 660, 100 à 190) : un trait droit à hauteur de 145. */
const link = {
  id: 'k1',
  type: 'connector',
  z: 'a6',
  from: { item: 'n1', point: { x: 300, y: 200 } },
  to: { item: 'f1', point: { x: 500, y: 145 } },
  path: 'straight',
  arrow: 'end',
  dashed: false,
  hue: null,
  label: 'mène à',
  futur: { gardé: true },
};
const FULL = [frame, note, shape, sticker, link, stroke('s1', 420, 420, 'a5', 80)];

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
const editor = () => $<HTMLTextAreaElement>('.wb-editor');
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
function type(value: string) {
  const field = editor()!;
  act(() => {
    field.value = value;
    field.setSelectionRange(value.length, value.length);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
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
    },
  });
  act(() => void target.dispatchEvent(event));
  return { event, store };
}

beforeEach(() => {
  frames = stubFrames();
  stubCanvas();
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
  sessionStorage.clear();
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

const linkBox = () => $('.wb-connector-box');
const connectorEl = (id: string) => $(`.wb-connector[data-id="${id}"]`);
const status = () => $('.wb-link-status')!.textContent;
const tool = (label: RegExp) =>
  all('.wb-palette > .icon-btn').find((b) => label.test(b.getAttribute('aria-label') ?? ''))!;
type Raw = Record<string, unknown>;
const connectorsOf = (items: Raw[] | undefined) =>
  (items ?? []).filter((item) => item.type === 'connector');

describe('créer un connecteur', () => {
  it('outil Connecteur : glisser d’un objet à un autre ; écrit une fois, choisi, avec sa barre', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    // § 7 : dixième outil de la palette, sa lettre au clavier.
    key(canvas(), { key: 'c' });
    expect(tool(/^Connecteur/).getAttribute('aria-pressed')).toBe('true');
    point(live(), 'pointerdown', ...at(150, 150));
    point(live(), 'pointermove', ...at(300, 300));
    // Pendant le geste : le lien se montre (tracé, objet de départ), rien ne s'écrit.
    expect($('.wb-link-ghost .wb-link-object.source')).not.toBeNull();
    point(live(), 'pointermove', ...at(580, 250));
    point(live(), 'pointermove', ...at(330, 340));
    // Au-dessus de l'objet inconnu : il est visé, avec ses quatre accroches.
    expect($('.wb-link-object.target')).not.toBeNull();
    expect(all('.wb-link-dot')).toHaveLength(4);
    expect(write).not.toHaveBeenCalled();
    point(live(), 'pointerup', ...at(330, 340));
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    const [made] = connectorsOf(written().items);
    expect(made).toMatchObject({
      type: 'connector',
      // En diagonale : le côté du bas de l'un, celui du haut de l'autre.
      from: { item: 'n1', point: { x: 200, y: 300 } },
      to: { item: 'x1', point: { x: 340, y: 300 } },
      path: 'curve',
      arrow: 'end',
      label: '',
    });
    // Le cœur calcule sa clé : rien n'est envoyé pour elle.
    expect('z' in made).toBe(false);
    // Le connecteur posé est choisi, son cadre a le focus, l'outil revient à la sélection.
    expect(linkBox()!.dataset.selected).toBe(made.id);
    expect(document.activeElement).toBe(linkBox());
    expect(tool(/^Sélection/).getAttribute('aria-pressed')).toBe('true');
    expect(linkBox()!.getAttribute('aria-label')).toBe(
      'Connecteur de Post-it : Idée à Objet créé par une version plus récente d’Inkoi',
    );
    // Sa barre : seulement ce qui a un sens pour un connecteur.
    expect(all('.wb-bar button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Teinte',
      'Droit',
      'À angles droits',
      'Courbe',
      'Sans flèche',
      'Flèche au départ',
      'Flèche à l’arrivée',
      'Flèche aux deux bouts',
      'Pointillés',
      'Écrire l’étiquette',
      'Changer l’objet de départ',
      'Changer l’objet d’arrivée',
      'Devant les autres objets (l’encre reste au-dessus)',
      'Derrière les autres objets',
      'Supprimer',
    ]);
  });

  it('lâché sur une accroche : ce côté est choisi ; ailleurs sur l’objet, aucun', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'c' });
    // L'accroche du haut de la forme est en (580, 100).
    drag([at(150, 150), at(400, 120), at(582, 103)]);
    await settle();
    expect(connectorsOf(written().items)[0].to).toEqual({
      item: 'f1',
      side: 'top',
      point: { x: 580, y: 100 },
    });
  });

  it('toucher un objet, puis un autre : relié ; le vide abandonne', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'c' });
    tap(...at(150, 150));
    await settle();
    expect($('.wb-link-object.source')).not.toBeNull();
    tap(...at(580, 150));
    await settle();
    expect(connectorsOf(written().items)[0]).toMatchObject({
      from: { item: 'n1' },
      to: { item: 'f1' },
    });
    // Toucher un objet, puis le vide : rien n'est écrit.
    const calls = write.mock.calls.length;
    key(canvas(), { key: 'c' });
    tap(...at(150, 150));
    tap(...at(1100, 700));
    await settle();
    expect($('.wb-link-ghost')).toBeNull();
    expect(write).toHaveBeenCalledTimes(calls);
  });

  it('seul l’appui principal finit un lien : ni le clic du milieu, ni le clic droit, ni un doigt quand le stylet dessine', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'c' });
    tap(...at(150, 150));
    await settle();
    expect($('.wb-link-object.source')).not.toBeNull();
    // Clic du milieu sur un autre objet : la vue se déplace, le lien attend toujours.
    const before = view();
    drag([at(580, 150), at(560, 120)], live(), { button: 1, buttons: 4 });
    expect(view()).not.toEqual(before);
    // Clic droit sur un autre objet, puis dans le vide.
    point(live(), 'pointerdown', ...at(340, 340), { button: 2, buttons: 2 });
    point(live(), 'pointerup', ...at(340, 340), { button: 2, buttons: 0 });
    point(live(), 'pointerdown', ...at(1100, 700), { button: 2, buttons: 2 });
    point(live(), 'pointerup', ...at(1100, 700), { button: 2, buttons: 0 });
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect($('.wb-link-ghost')).not.toBeNull();
    // Un appui principal sur la forme : relié.
    tap(...at(580, 150));
    await settle();
    expect(connectorsOf(written().items)[0]).toMatchObject({
      from: { item: 'n1' },
      to: { item: 'f1' },
    });
  });

  it('un doigt, quand seul le stylet dessine, déplace la vue sans toucher au lien', async () => {
    await mount(await makeBoard(FULL));
    // Le premier stylet vu active « stylet seulement ».
    point(live(), 'pointermove', 10, 10, { pointerType: 'pen', buttons: 0 });
    await settle();
    key(canvas(), { key: 'c' });
    drag([at(150, 150)], live(), { pointerType: 'pen' });
    await settle();
    expect($('.wb-link-object.source')).not.toBeNull();
    const before = view();
    drag([at(580, 150), at(540, 120), at(520, 100)], live(), { pointerType: 'touch' });
    await settle();
    expect(view()).not.toEqual(before);
    expect(write).not.toHaveBeenCalled();
    expect($('.wb-link-ghost')).not.toBeNull();
  });

  it('règles simples : ni vers lui-même, ni dans le vide, ni depuis le vide', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'c' });
    // D'un objet à lui-même.
    drag([at(150, 150), at(200, 200), at(250, 250)]);
    // Lâché dans le vide.
    drag([at(150, 150), at(600, 600), at(1100, 700)]);
    // Parti du vide.
    drag([at(1100, 700), at(600, 600), at(150, 150)]);
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect($('.wb-link-ghost')).toBeNull();
  });

  it('vers un cadre, et un second connecteur entre les mêmes objets : permis', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'c' });
    // Le cadre se prend par son bord (y = -40).
    drag([at(150, 150), at(300, 0), at(400, -40)]);
    await settle();
    expect(connectorsOf(written().items)[0].to).toMatchObject({ item: 'c1' });
    key(canvas(), { key: 'c' });
    drag([at(150, 150), at(400, 140), at(580, 150)]);
    await settle();
    // k1 relie déjà n1 à f1 : un second est créé à côté.
    const second = connectorsOf(written().items)[0];
    expect(second).toMatchObject({ from: { item: 'n1' }, to: { item: 'f1' } });
    expect(second.id).not.toBe('k1');
  });

  it('au clavier : un objet choisi, C, Tab jusqu’à l’autre, un côté, Entrée', async () => {
    await mount(await makeBoard(FULL));
    // Tab : le cadre d'abord, puis le post-it.
    key(canvas(), { key: 'Tab' });
    key(canvas(), { key: 'Tab' });
    expect(box()!.dataset.selected).toBe('n1');
    key(box()!, { key: 'c' });
    // Le lien commence ; la phrase qui dit quoi faire est lue, une fois.
    expect(status()).toMatch(/^Relier : Tab pour choisir l’autre objet/);
    expect(toasts()[0]).toMatch(/^Relier/);
    expect(document.activeElement).toBe(canvas());
    // Tab : le cadre, puis la forme (le post-it, départ du lien, n'est pas proposé).
    key(canvas(), { key: 'Tab' });
    expect(status()).toBe('Vers : Cadre : Plan');
    key(canvas(), { key: 'Tab' });
    expect(status()).toBe('Vers : Forme : Étape');
    expect($('.wb-link-object.target')).not.toBeNull();
    key(canvas(), { key: 'ArrowDown' });
    expect(status()).toBe('Côté du bas');
    expect($('.wb-link-dot.active')).not.toBeNull();
    const enter = key(canvas(), { key: 'Enter' });
    expect(enter.defaultPrevented).toBe(true);
    await settle();
    expect(connectorsOf(written().items)[0]).toMatchObject({
      from: { item: 'n1' },
      to: { item: 'f1', side: 'bottom', point: { x: 580, y: 190 } },
    });
    expect(document.activeElement).toBe(linkBox());
  });

  it('l’aide du lien est lue à chaque fois, affichée une fois par session, et retirée à la fin', async () => {
    await mount(await makeBoard(FULL));
    const hints = () => toasts().filter((message) => message.startsWith('Relier'));
    for (let n = 0; n < 3; n++) {
      key(canvas(), { key: 'Tab' });
      key(canvas(), { key: 'Tab' });
      key(box()!, { key: 'c' });
      expect(status()).toMatch(/^Relier/);
      expect(hints()).toHaveLength(n === 0 ? 1 : 0);
      key(canvas(), { key: 'Escape' });
      // Le lien abandonné, le message part avec lui.
      expect(hints()).toEqual([]);
      key(canvas(), { key: 'Escape' });
    }
  });

  it('le tableau passe en lecture seule pendant un lien : le lien et son aide disparaissent', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'Tab' });
    key(canvas(), { key: 'Tab' });
    key(box()!, { key: 'c' });
    expect($('.wb-link-ghost')).not.toBeNull();
    // Un journal arrive : le tableau attend désormais la suite.
    vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(true);
    act(() => useWorkspace.setState({ revisions: { [page.id]: 1 } }));
    await settle();
    expect($('.wb-link-ghost')).toBeNull();
    expect(status()).toBe('');
    expect(toasts().filter((message) => message.startsWith('Relier'))).toEqual([]);
  });

  it('un lien commencé à l’outil, rien de choisi : la lecture seule l’abandonne pour de bon', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'c' });
    tap(...at(150, 150));
    await settle();
    expect($('.wb-link-object.source')).not.toBeNull();
    const awaits = vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(true);
    act(() => useWorkspace.setState({ revisions: { [page.id]: 1 } }));
    await settle();
    // L'attente levée : un appui sur un autre objet ne reprend pas le lien d'avant.
    awaits.mockResolvedValue(false);
    act(() => useWorkspace.setState({ revisions: { [page.id]: 2 } }));
    await settle();
    tap(...at(580, 150));
    await settle();
    expect(write).not.toHaveBeenCalled();
  });

  it('au clavier : Échap abandonne le lien, rien n’est écrit, l’outil ne change pas', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'Tab' });
    key(canvas(), { key: 'Tab' });
    key(box()!, { key: 'c' });
    key(canvas(), { key: 'Tab' });
    key(canvas(), { key: 'Escape' });
    await settle();
    expect($('.wb-link-ghost')).toBeNull();
    expect(status()).toBe('');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('un connecteur choisi', () => {
  it('se prend par son tracé ; son nom dit ce qu’il relie, étiquette comprise', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    // Sur le trait (de 300, 200 à 500, 145 : y = 172,5 en x = 400), hors de tout objet.
    tap(...at(400, 173));
    expect(linkBox()!.dataset.selected).toBe('k1');
    expect(linkBox()!.getAttribute('aria-label')).toBe(
      'Connecteur de Post-it : Idée à Forme : Étape : mène à',
    );
    expect(document.activeElement).toBe(linkBox());
    // Ses poignées de bout, sur les accroches.
    const ends = all('.wb-end');
    expect(ends.map((end) => [end.style.left, end.style.top])).toEqual([
      ['300px', '200px'],
      ['500px', '145px'],
    ]);
    // À dix pixels du trait, rien : on ne prend pas un connecteur de loin à la souris.
    key(linkBox()!, { key: 'Escape' });
    tap(...at(400, 186));
    expect(linkBox()).toBeNull();
  });

  it('Tab passe aux connecteurs après les objets ; Suppr l’efface, le focus revient au canevas', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    // Le cadre, le post-it, la forme, l'objet inconnu, puis le connecteur.
    key(canvas(), { key: 'Tab' });
    for (let n = 0; n < 4; n++) key(document.activeElement!, { key: 'Tab' });
    expect(linkBox()!.dataset.selected).toBe('k1');
    key(linkBox()!, { key: 'Delete' });
    await settle();
    expect(written()).toMatchObject({ removed: ['k1'] });
    expect(document.activeElement).toBe(canvas());
    expect(await find(page, 'k1')).toBeUndefined();
  });

  it('étiquette écrite sur place : un geste, champs inconnus gardés', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    key(linkBox()!, { key: 'Enter' });
    expect(editor()).not.toBeNull();
    expect(editor()!.tagName).toBe('INPUT');
    expect(editor()!.getAttribute('aria-label')).toBe('Étiquette du connecteur');
    expect(document.activeElement).toBe(editor());
    // L'étiquette affichée n'est pas répétée sous le champ.
    expect(connectorEl('k1')!.querySelector('text')).toBeNull();
    type('conduit à');
    await act(async () => new Promise((resolve) => setTimeout(resolve, TEXT_DELAY + 50)));
    type('conduit vers');
    key(editor()!, { key: 'Enter' });
    await settle();
    expect(await find(page, 'k1')).toMatchObject({ label: 'conduit vers', futur: { gardé: true } });
    expect(document.activeElement).toBe(linkBox());
    expect(connectorEl('k1')!.querySelector('text')!.textContent).toBe('conduit vers');
    // Deux écritures, un seul geste : « Annuler » rend l'étiquette d'avant.
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(await find(page, 'k1')).toMatchObject({ label: 'mène à' });
  });

  it('dans l’étiquette, Entrée, Retour arrière et Suppr sont du texte, pas des commandes', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    key(linkBox()!, { key: 'Enter' });
    for (const name of ['Backspace', 'Delete']) key(editor()!, { key: name });
    await settle();
    expect(await find(page, 'k1')).toBeDefined();
    expect(editor()).not.toBeNull();
    // Entrée termine l'étiquette, une fois, sans la rouvrir.
    key(editor()!, { key: 'Enter' });
    expect(editor()).toBeNull();
  });

  it('une étiquette longue finit par des points de suspension ; son champ et son nom la gardent entière', async () => {
    const long = 'une étiquette beaucoup trop longue pour tenir entre les deux objets';
    await mount(
      await makeBoard([...FULL.filter((item) => item !== link), { ...link, label: long }]),
    );
    const shown = connectorEl('k1')!.querySelector('text')!.textContent!;
    expect(shown.endsWith('…')).toBe(true);
    expect(shown.length).toBeLessThan(long.length);
    expect(connectorEl('k1')!.getAttribute('aria-label')).toContain(long);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    key(linkBox()!, { key: 'Enter' });
    expect(editor()!.value).toBe(long);
  });

  it('toucher de nouveau un connecteur choisi ouvre son étiquette', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    tap(...at(400, 173));
    expect(editor()!.getAttribute('aria-label')).toBe('Étiquette du connecteur');
  });

  it('sa barre se pose au-dessus de ses objets, pas sur le post-it qu’il relie', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    // Le trait commence à 145 ; le post-it et la forme qu'il relie, à 100. La barre se pose
    // au-dessus des deux (écart de 12 px), pas au-dessus du seul trait.
    const top = Number.parseFloat($('.wb-bar-place')!.style.top);
    expect(top).toBeLessThanOrEqual(at(0, 100)[1] - 12);
  });

  it('barre : tracé, flèche, pointillés, teinte ; seul le champ changé est écrit', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    click(bar('À angles droits'));
    await settle();
    expect(written().items).toEqual([expect.objectContaining({ id: 'k1', path: 'step' })]);
    click(bar('Flèche aux deux bouts'));
    click(bar('Pointillés'));
    click(bar('Teinte'));
    click(bar('Vert'));
    await settle();
    expect(await find(page, 'k1')).toMatchObject({
      path: 'step',
      arrow: 'both',
      dashed: true,
      hue: 'green',
      label: 'mène à',
      futur: { gardé: true },
    });
    expect(connectorEl('k1')!.getAttribute('class')).toContain('dashed');
    // Le choix montré suit le connecteur.
    expect(bar('Pointillés')!.getAttribute('aria-pressed')).toBe('true');
    expect(bar('À angles droits')!.getAttribute('aria-pressed')).toBe('true');
    // Déjà à angles droits : rien n'est écrit.
    const calls = write.mock.calls.length;
    click(bar('À angles droits'));
    await settle();
    expect(write).toHaveBeenCalledTimes(calls);
  });

  it('poignée d’un bout tirée sur un autre objet : rattaché ; lâchée dans le vide : rien', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    const end = () => all('.wb-end')[1];
    drag([at(500, 145), at(420, 300), at(1100, 700)], end());
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect($('.wb-link-ghost')).toBeNull();
    // Un simple appui ne change rien au connecteur : il passe à ce qui est dessous. Au doigt et
    // de loin, la zone de la poignée couvre une partie de l'objet relié, qui reste à portée.
    tap(...at(505, 150), end());
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect(box()!.dataset.selected).toBe('f1');
    tap(...at(400, 173));
    expect(linkBox()!.dataset.selected).toBe('k1');
    drag([at(500, 145), at(420, 300), at(340, 340)], end());
    await settle();
    expect(written().items).toEqual([
      expect.objectContaining({ id: 'k1', to: { item: 'x1', point: { x: 340, y: 300 } } }),
    ]);
    // L'autre bout du connecteur n'est pas une cible : survolé, rien n'est visé ; lâché, rien.
    point(end(), 'pointerdown', ...at(340, 300));
    point(end(), 'pointermove', ...at(200, 200));
    point(end(), 'pointermove', ...at(150, 150));
    expect($('.wb-link-object.target')).toBeNull();
    point(end(), 'pointerup', ...at(150, 150));
    await settle();
    expect(await find(page, 'k1')).toMatchObject({ to: { item: 'x1' } });
  });

  it('barre « Changer l’objet d’arrivée » : au clavier, Tab puis Entrée', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    click(bar('Changer l’objet d’arrivée'));
    // Tab : le cadre (le post-it, à l'autre bout, n'est pas proposé).
    key(canvas(), { key: 'Tab' });
    expect(status()).toBe('Vers : Cadre : Plan');
    key(canvas(), { key: 'Enter' });
    await settle();
    expect(await find(page, 'k1')).toMatchObject({ from: { item: 'n1' }, to: { item: 'c1' } });
  });
});

describe('suivre ses objets', () => {
  it('un objet tiré : le connecteur le suit à l’écran, puis s’écrit avec lui, une fois', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    const path = () => connectorEl('k1')!.querySelector(':scope > path')!.getAttribute('d');
    expect(path()).toBe('M300,200 L500,145');
    point(live(), 'pointerdown', ...at(150, 150));
    point(live(), 'pointermove', ...at(150, 200));
    point(live(), 'pointermove', ...at(150, 250));
    // Pendant le geste, rien n'est écrit, et le connecteur suit déjà le post-it.
    expect(path()).toBe('M300,300 L500,145');
    expect(write).not.toHaveBeenCalled();
    point(live(), 'pointerup', ...at(150, 250));
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(written().items!.map((item) => item.id)).toEqual(['n1', 'k1']);
    expect(await find(page, 'k1')).toMatchObject({
      from: { item: 'n1', point: { x: 300, y: 300 } },
    });
    // Un seul geste à annuler, pour l'objet et son connecteur.
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(await find(page, 'n1')).toMatchObject({ y: 100 });
    expect(await find(page, 'k1')).toMatchObject({ from: { point: { x: 300, y: 200 } } });
    expect(path()).toBe('M300,200 L500,145');
  });

  it('objet tourné : le connecteur part de son côté tourné', async () => {
    const sided = { ...link, from: { item: 'n1', side: 'right', point: { x: 300, y: 200 } } };
    await mount(await makeBoard([...FULL.filter((item) => item !== link), sided]));
    key(canvas(), { key: 'v' });
    tap(...at(150, 150));
    // ] : un quinzième de tour de plus.
    for (let n = 0; n < 6; n++) key(box()!, { key: ']' });
    await settle();
    // Un quart de tour : son côté droit est en bas (200, 300).
    const d = connectorEl('k1')!.querySelector(':scope > path')!.getAttribute('d')!;
    expect(d.startsWith('M200,300')).toBe(true);
  });
});

describe('bout disparu', () => {
  it('objet relié supprimé : le connecteur reste, en pointillés ; « Annuler » le rend plein', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(580, 150));
    key(box()!, { key: 'Delete' });
    await settle();
    expect(written()).toMatchObject({ removed: ['f1'] });
    const connector = connectorEl('k1')!;
    expect(connector.getAttribute('class')).toContain('lost');
    expect(connector.getAttribute('aria-label')).toBe(
      'Connecteur de Post-it : Idée à un objet disparu : mène à',
    );
    // Toujours là où il était, sélectionnable et supprimable.
    expect(connector.querySelector(':scope > path')!.getAttribute('d')).toBe('M300,200 L500,145');
    tap(...at(400, 173));
    expect(linkBox()!.dataset.selected).toBe('k1');
    key(linkBox()!, { key: 'Escape' });
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(connectorEl('k1')!.getAttribute('class')).not.toContain('lost');
  });

  it('bout dont la région n’est pas lue : plein, « un objet hors de l’écran »', async () => {
    const far = { ...note, id: 'loin', x: 9000, y: 9000, text: 'Loin' };
    const toFar = { ...link, id: 'k2', to: { item: 'loin', point: { x: 9000, y: 9100 } } };
    await mount(await makeBoard([...FULL, far, toFar]));
    const connector = connectorEl('k2')!;
    expect(connector.getAttribute('class')).not.toContain('lost');
    expect(connector.getAttribute('aria-label')).toBe(
      'Connecteur de Post-it : Idée à un objet hors de l’écran : mène à',
    );
  });

  it('la gomme ne prend que l’encre : un connecteur sous elle reste', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'e' });
    drag([at(400, 120), at(400, 173), at(400, 170)]);
    await settle();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('copier, coller, dupliquer', () => {
  it('objets et connecteur copiés ensemble : les bouts visent les copies', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'l' });
    // Le post-it, la forme et le milieu du connecteur.
    drag([at(90, 90), at(700, 90), at(700, 210), at(90, 210), at(90, 90)]);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 3 éléments');
    const copied = clipboard('copy', box()!);
    // Le texte, pour une autre application : ceux des objets et l'étiquette.
    expect(copied.store['text/plain']).toBe('Idée\nÉtape\nmène à');
    clipboard('paste', canvas(), copied.store);
    await settle();
    const pasted = written().items!;
    const [connector] = connectorsOf(pasted);
    const ids = pasted.filter((item) => item.type !== 'connector').map((item) => item.id);
    expect(ids).toHaveLength(2);
    expect([(connector.from as Raw).item, (connector.to as Raw).item]).toEqual(ids);
    expect(connector).toMatchObject({ label: 'mène à', futur: { gardé: true } });
    expect('z' in connector).toBe(false);
    expect(await everything(page)).toHaveLength(FULL.length + 3);
  });

  it('connecteur copié avec un seul de ses objets : l’autre bout reste sur l’original', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(400, 173));
    // ⌘/Ctrl + D sur le connecteur seul : son double tomberait exactement sur lui, rien n'est
    // créé ; recollé dans ce tableau non plus.
    key(linkBox()!, { key: 'd', ctrlKey: true });
    clipboard('paste', canvas(), clipboard('copy', linkBox()!).store);
    await settle();
    expect(write).not.toHaveBeenCalled();
    expect(linkBox()!.dataset.selected).toBe('k1');
    // Le post-it et le connecteur, sans la forme.
    key(canvas(), { key: 'l' });
    drag([at(90, 90), at(450, 90), at(450, 210), at(90, 210), at(90, 90)]);
    const copied = clipboard('copy', box()!);
    clipboard('paste', canvas(), copied.store);
    await settle();
    const pasted = written().items!;
    const copy = pasted.find((item) => item.type === 'note')!;
    for (const connector of connectorsOf(pasted)) {
      expect((connector.from as Raw).item).toBe(copy.id);
      expect((connector.to as Raw).item).toBe('f1');
    }
  });

  it('recollé ici avec un bout disparu : ce bout suit la copie, l’autre reste sur l’original', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    tap(...at(580, 150));
    key(box()!, { key: 'Delete' });
    await settle();
    // `f1` supprimé : le bout de k1 est disparu. Le post-it et le connecteur, copiés et recollés.
    key(canvas(), { key: 'l' });
    drag([at(90, 90), at(450, 90), at(450, 210), at(90, 210), at(90, 90)]);
    clipboard('paste', canvas(), clipboard('copy', box()!).store);
    await settle();
    const pasted = written().items!;
    const copy = pasted.find((item) => item.type === 'note')!;
    const [connector] = connectorsOf(pasted);
    expect((connector.from as Raw).item).toBe(copy.id);
    // Rien à suivre là où il visait : son point a suivi la copie, du même décalage.
    expect((connector.to as Raw).item).toBe('f1');
    expect((connector.to as Raw).point).toEqual({
      x: 500 + (copy.x as number) - 100,
      y: 145 + (copy.y as number) - 100,
    });
  });

  it('collé dans un autre tableau : un bout sans copie y est disparu', async () => {
    const first = await makeBoard(FULL);
    await mount(first);
    key(canvas(), { key: 'l' });
    drag([at(90, 90), at(450, 90), at(450, 210), at(90, 210), at(90, 90)]);
    const copied = clipboard('copy', box()!);
    act(() => root.unmount());
    root = createRoot(host);
    const other = await makeBoard([]);
    await mount(other);
    clipboard('paste', canvas(), copied.store);
    await settle();
    const [connector] = connectorsOf(written().items);
    expect((connector.to as Raw).item).toBe('f1');
    // Là-bas, `f1` n'existe pas : son point a suivi la copie, du même décalage que le post-it.
    const copy = written().items!.find((item) => item.type === 'note')!;
    const shift = (copy.x as number) - 100;
    expect((connector.to as Raw).point).toEqual({
      x: 500 + shift,
      y: 145 + (copy.y as number) - 100,
    });
    expect(shift).not.toBe(0);
    await settle();
    expect(connectorEl(connector.id as string)!.getAttribute('class')).toContain('lost');
  });
});

describe('commandes du bas', () => {
  it('la vue place la palette d’après les largeurs mesurées, pas d’après un seuil', async () => {
    // jsdom ne met rien en page : la palette et le zoom reçoivent leurs largeurs à la main.
    const width = (element: HTMLElement) =>
      element.classList.contains('wb-palette')
        ? 700
        : element.classList.contains('wb-corner')
          ? 300
          : 0;
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return width(this);
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return width(this);
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return width(this) || WIDTH;
    });
    await mount(await makeBoard(FULL));
    // 1 280 px : centrée, la palette (700) toucherait le zoom (300) ; à gauche, elle tient.
    expect($('.wb-stage')!.dataset.controls).toBe('left');
  });
});

describe('bibliothèque de formes (onglet Insérer)', () => {
  it('une forme glissée se pose là où on la lâche, à sa taille, et son texte s’ouvre', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    // Le glisser part de l'onglet Insérer : la fenêtre a vu son départ.
    const tile = document.createElement('button');
    document.body.append(tile);
    dragEvent('dragstart', tile);
    const carrying = (type: string, value: string) => {
      const event = new Event(type === 'over' ? 'dragover' : 'drop', {
        bubbles: true,
        cancelable: true,
      });
      const [x, y] = at(1000, 500);
      Object.defineProperties(event, {
        clientX: { value: x },
        clientY: { value: y },
        dataTransfer: {
          value: {
            files: [],
            items: [{ kind: 'string' }],
            types: [SHAPE_DRAG_TYPE],
            getData: (format: string) => (format === SHAPE_DRAG_TYPE ? value : ''),
          },
        },
      });
      act(() => void live().dispatchEvent(event));
      return event;
    };
    expect(carrying('over', 'netServer').defaultPrevented).toBe(true);
    expect(carrying('drop', 'netServer').defaultPrevented).toBe(true);
    await settle();
    // Un pictogramme de 64 × 64, centré sur le point de dépôt.
    expect(written().items).toEqual([
      expect.objectContaining({
        type: 'shape',
        shape: 'netServer',
        x: 968,
        y: 468,
        width: 64,
        height: 64,
      }),
    ]);
    expect(document.activeElement).toBe(editor());
    // Une forme dont le nom dit ce qu'elle est.
    key(editor()!, { key: 'Escape' });
    expect(box()!.getAttribute('aria-label')).toBe('Forme : Serveur');
    // Une forme inconnue de cette version n'est pas posée.
    const calls = write.mock.calls.length;
    carrying('drop', 'formeDuFutur');
    await settle();
    expect(write).toHaveBeenCalledTimes(calls);
  });

  it('une forme d’une version plus récente déjà sur le tableau garde son repli', async () => {
    const newer = { ...shape, id: 'f9', shape: 'hologramme', text: '' };
    await mount(await makeBoard([...FULL, newer]));
    const drawn = $('.wb-object[data-id="f9"]')!;
    // Le rectangle, et son identifiant pour nom.
    expect(drawn.querySelector('.wb-outline')!.getAttribute('d')).toMatch(/^M1\.5,1\.5 H/);
    expect(drawn.getAttribute('aria-label')).toBe('Forme : hologramme');
  });

  it('les formes à texte placé autrement : sous la forme, en compartiments, en bandeau', async () => {
    const kinds = [
      { ...shape, id: 'a', shape: 'umlActor', width: 40, height: 72, text: 'Client' },
      {
        ...shape,
        id: 'b',
        shape: 'umlClass',
        width: 190,
        height: 128,
        text: 'Page\n--\ntitre\n--\nouvrir()',
      },
      { ...shape, id: 'c', shape: 'bpmnPool', width: 560, height: 176, text: 'Équipe' },
      { ...shape, id: 'd', shape: 'netServer', width: 64, height: 64, text: '' },
    ];
    await mount(await makeBoard(kinds));
    expect($('.wb-object[data-id="a"] .wb-below')!.textContent).toBe('Client');
    expect(
      [...$('.wb-object[data-id="b"]')!.querySelectorAll('.wb-compartment')].map(
        (c) => c.textContent,
      ),
    ).toEqual(['Page', 'titre', 'ouvrir()']);
    expect($('.wb-object[data-id="c"] .wb-slot.vertical')!.textContent).toBe('Équipe');
    expect($('.wb-object[data-id="d"] .wb-pictogram')).not.toBeNull();
  });
});
