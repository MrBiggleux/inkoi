// Le tableau blanc occupe toute la surface de la page, son en-tête posé sur le canevas (ADR 0023
// § 7, amendement accepté le 29 décembre 2026, #704). Ici la page entière, montée devant le moteur
// de démonstration :
//
// - l'en-tête est dans la vue, réduit au fil d'Ariane, à l'icône, au titre et au menu ; le type,
//   la date, les étiquettes et la description sont dans l'onglet Infos ;
// - un tableau n'a pas de couverture : aucune entrée, rien d'affiché, et celle qui est
//   enregistrée n'est ni effacée ni réécrite, même après un changement de titre et une
//   synchronisation ;
// - le titre : vide, en cours d'écriture pendant qu'un tracé arrive d'un autre appareil ;
// - tableau qui attend son journal, partie d'un livre, ordre de tabulation ;
// - les autres types de page ne changent pas.
//
// Ce que la vue garde libre sous l'en-tête, son effacement et le pincement :
// `features/whiteboard/WhiteboardHead.test.tsx`. La feuille de style : `whiteboard.css.test.ts`.
import { MotionGlobalConfig } from 'motion/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePagePreview, type PagePreview } from '@/features/editor/pagePreview';
import { InfoPanel } from '@/features/panels/InfoPanel';
import { stubCanvas, stubFrames } from '@/features/whiteboard/test-fixtures/board';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import type { PageCover, PageSummary } from '@/lib/types';
import { useCoverRequest } from '@/store/coverRequest';
import { useLayout } from '@/store/layout';
import { useLibrary } from '@/store/library';
import { pageViewStates, useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { PageMenu } from './PageMenu';
import { PageView } from './PageView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (id: string, x: number, text: string) => ({
  id,
  type: 'note',
  x,
  y: 40,
  width: 200,
  height: 200,
  text,
});
const stroke = (id: string, x: number, y: number) => ({
  id,
  type: 'stroke',
  tool: 'pen',
  color: 'currentColor',
  size: 3,
  points: [
    { x, y, p: 0.5 },
    { x: x + 30, y: y + 4, p: 0.5 },
  ],
});
const ITEMS = [note('n1', 40, 'Idée'), stroke('s1', 300, 300)];

let host: HTMLElement;
let unmount: () => void = () => undefined;
let frames: ReturnType<typeof stubFrames>;
const wait = (ms = 30) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until(test: () => unknown, label: string) {
  for (let i = 0; i < 80; i++) {
    act(() => frames.run(2));
    if (test()) return;
    await wait(25);
  }
  throw new Error(`jamais : ${label}`);
}
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);

async function makePage(
  kind: 'whiteboard' | 'document',
  init: { title?: string; parentId?: string | null; cover?: PageCover } = {},
): Promise<PageSummary> {
  const created = await backend.createPage({
    parentId: init.parentId ?? null,
    title: init.title ?? 'Atelier',
    kind,
  });
  if (kind === 'whiteboard')
    await backend.updatePage(created.id, {
      content: { schema: 1, background: 'grid', items: ITEMS },
    });
  if (init.cover) await backend.updatePage(created.id, { cover: init.cover });
  const pages = await backend.listPages();
  useWorkspace.setState({ pages });
  return pages.find((page) => page.id === created.id)!;
}

/** Ouvre la page dans `PageView`, avec ce que l'on monte à côté (onglet Infos). */
async function open(page: PageSummary, beside: React.ReactNode = null) {
  useWorkspace.setState({ currentId: page.id });
  await useTabs.getState().load();
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () =>
    root.render(
      <>
        <PageView />
        {beside}
      </>,
    ),
  );
  if (page.kind === 'whiteboard') {
    await until(() => $('.wb-canvas'), 'le canevas du tableau');
    await until(() => $('.wb-object[data-id="n1"]'), 'le post-it de l’écran');
  } else await until(() => $('article'), 'la page');
}

function type(field: HTMLTextAreaElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const title = () => $<HTMLTextAreaElement>('.wb-head textarea.page-title')!;
const menuLabels = () =>
  [...document.querySelectorAll('.menu-item')].map((item) => item.textContent ?? '');
async function openMenu() {
  act(() => $('.wb-head .head-menu')!.click());
  await until(() => document.querySelector('.menu-item'), 'le menu de la page');
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  frames = stubFrames();
  stubCanvas();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1280);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  localStorage.clear();
  pageViewStates.clear();
  useUiStore.setState({ openRow: null, view: 'page', dialog: null });
  useToasts.setState({ toasts: [] });
  useTabs.setState({ tabs: [], closed: [], ready: false });
  useWorkspace.setState({ pages: [], currentId: null, currentRowId: null, revisions: {} });
  useCoverRequest.setState({ pageId: null, cover: null });
  document.body.replaceChildren();
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
});

afterEach(() => {
  unmount();
  unmount = () => undefined;
  MotionGlobalConfig.skipAnimations = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('tableau blanc : toute la surface de la page', () => {
  it('la page ne défile plus, et son en-tête est posé sur le canevas', async () => {
    await open(await makePage('whiteboard'));
    expect($('.page-scroll')!.classList.contains('page-canvas')).toBe(true);
    const article = $('article')!;
    expect(article.className).toContain('page-whiteboard');
    expect(article.className).toContain('on-canvas');
    // L'en-tête n'est plus au-dessus du contenu : il est dans la vue, avant le canevas.
    expect(article.querySelector(':scope > .page-header')).toBeNull();
    const head = $('.wb-shell.full > .wb-head > .page-header.on-canvas')!;
    expect(head).not.toBeNull();
    expect(
      head.compareDocumentPosition($('.wb-canvas')!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(host.querySelectorAll('.page-header')).toHaveLength(1);
  });

  it('il garde l’icône, le titre et le menu ; type, date, étiquettes et description n’y sont plus', async () => {
    await open(await makePage('whiteboard'));
    const head = $('.wb-head')!;
    expect(head.querySelector('.head-title .page-icon')).not.toBeNull();
    expect(title().value).toBe('Atelier');
    expect(head.querySelector('.head-menu')!.getAttribute('aria-label')).toBe(
      t('shell.pageHeader.actions'),
    );
    for (const gone of [
      '.kind-pill',
      '.page-meta',
      '.page-tags',
      '.page-description',
      '.add-cover',
      '.page-header-add',
    ])
      expect(head.querySelector(gone), gone).toBeNull();
    // Aucun bouton d'ajout au survol : il ne reste que l'icône et le menu.
    expect([...head.querySelectorAll('button')].map((button) => button.className)).toEqual([
      expect.stringContaining('page-icon'),
      'icon-btn head-menu',
    ]);
  });

  it('une page à la racine n’a pas de fil d’Ariane, une sous-page a le sien, avant le titre', async () => {
    const parent = await makePage('document', { title: 'Projet' });
    const board = await makePage('whiteboard', { parentId: parent.id });
    await open(board);
    const crumb = $('.wb-head .breadcrumb .crumb')!;
    expect(crumb.textContent).toContain('Projet');
    expect(crumb.compareDocumentPosition(title()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ordre de tabulation : fil d’Ariane, icône, titre, menu, canevas, puis la palette', async () => {
    const parent = await makePage('document', { title: 'Projet' });
    await open(await makePage('whiteboard', { parentId: parent.id }));
    const stops = [...host.querySelectorAll<HTMLElement>('button, textarea, [tabindex]')].filter(
      (element) =>
        element.tabIndex >= 0 &&
        !(element as HTMLButtonElement).disabled &&
        element.closest('.page'),
    );
    const place = (selector: string) => stops.indexOf($(selector)!);
    const order = [
      '.wb-head .crumb',
      '.wb-head .page-icon',
      '.wb-head textarea.page-title',
      '.wb-head .head-menu',
      '.wb-canvas',
      '.wb-palette button',
    ].map(place);
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Rien d'autre que l'en-tête avant le canevas.
    expect(order[4]).toBe(4);
  });

  it('Entrée dans le titre mène au canevas : le focus ne retombe pas sur la page', async () => {
    await open(await makePage('whiteboard'));
    act(() => title().focus());
    act(
      () =>
        void title().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        ),
    );
    expect(document.activeElement).toBe($('.wb-canvas'));
  });

  it('un document garde son en-tête, ses gouttières et sa couverture', async () => {
    const cover: PageCover = { type: 'gradient', value: 'sunset' };
    await open(await makePage('document', { cover }));
    expect($('.page-scroll')!.classList.contains('page-canvas')).toBe(false);
    const article = $('article')!;
    expect(article.className).not.toContain('on-canvas');
    expect(article.className).toContain('has-cover');
    expect(article.querySelector(':scope > .page-header .kind-pill')).not.toBeNull();
    expect($('.wb-head')).toBeNull();
    expect($('.page-cover')).not.toBeNull();
  });
});

describe('tableau blanc : pas de couverture', () => {
  const COVERS: [string, PageCover][] = [
    ['sans titre sur la couverture', { type: 'gradient', value: 'sunset', height: 'large' }],
    ['avec le titre sur la couverture', { type: 'color', value: 'teal', title: true }],
  ];

  it.each(COVERS)(
    'couverture enregistrée, %s : rien ne s’affiche, rien ne se perd',
    async (_name, cover) => {
      const board = await makePage('whiteboard', { cover });
      const update = vi.spyOn(backend, 'updatePage');
      const fields = vi.spyOn(backend, 'updatePageFields');
      await open(board);
      // Ni bandeau, ni classe de couverture : le titre est à sa place commune, sur le canevas.
      expect($('.page-cover')).toBeNull();
      const article = $('article')!;
      expect(article.className).not.toContain('has-cover');
      expect(article.className).not.toContain('title-on-cover');
      expect(host.querySelectorAll('.page-header')).toHaveLength(1);
      expect(title().value).toBe('Atelier');
      // Les étiquettes et la description « sous la couverture » ne sont pas posées dans la page.
      expect(article.querySelector(':scope > .page-tags, :scope > .page-description')).toBeNull();
      // Ouvrir n'écrit rien.
      expect(fields).not.toHaveBeenCalled();
      expect((await backend.getPage(board.id)).cover).toEqual(cover);

      // Changer le titre n'envoie que le titre.
      type(title(), 'Atelier du jeudi');
      await act(async () => flushPendingSaves());
      await until(() => fields.mock.calls.length, 'le titre enregistré');
      expect(fields.mock.calls).toEqual([[board.id, { title: 'Atelier du jeudi' }]]);
      expect((await backend.getPage(board.id)).cover).toEqual(cover);

      // Une synchronisation relit la page : toujours rien d'affiché, rien de réécrit.
      await backend.writeWhiteboard(board.id, { items: [note('recu', 300, 'Reçu')] });
      await act(async () => useWorkspace.getState().refresh([board.id]));
      await until(() => $('.wb-object[data-id="recu"]'), 'l’objet reçu');
      expect($('.page-cover')).toBeNull();
      expect($('article')!.className).not.toContain('has-cover');
      expect(fields.mock.calls).toHaveLength(1);
      expect(update).not.toHaveBeenCalled();
      const kept = await backend.getPage(board.id);
      expect(kept.cover).toEqual(cover);
      expect(kept.title).toBe('Atelier du jeudi');
    },
  );

  it('aucune entrée : ni dans l’en-tête, ni dans son menu', async () => {
    await open(await makePage('whiteboard'));
    expect($('.wb-head .add-cover')).toBeNull();
    await openMenu();
    expect(menuLabels()).not.toContain(t('cover.add'));
    // La couverture de bibliothèque (le plat du livre) est un autre objet : elle reste.
    expect(menuLabels()).toContain(t('library.cover.edit'));
  });

  it('une demande de couverture venue d’ailleurs n’écrit rien', async () => {
    const board = await makePage('whiteboard');
    const update = vi.spyOn(backend, 'updatePage');
    const fields = vi.spyOn(backend, 'updatePageFields');
    await open(board);
    act(() => useCoverRequest.getState().request(board.id, { type: 'color', value: 'rose' }));
    await wait(60);
    expect($('.page-cover')).toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect(fields).not.toHaveBeenCalled();
    expect((await backend.getPage(board.id)).cover ?? null).toBeNull();
  });

  it('la même demande pose la couverture d’un document', async () => {
    const page = await makePage('document');
    const fields = vi.spyOn(backend, 'updatePageFields');
    await open(page);
    const cover: PageCover = { type: 'color', value: 'rose' };
    act(() => useCoverRequest.getState().request(page.id, cover));
    await until(() => fields.mock.calls.length, 'la couverture enregistrée');
    expect(fields).toHaveBeenCalledWith(page.id, { cover });
  });

  it('la carte d’une page ne dessine pas la couverture d’un tableau', async () => {
    const cover: PageCover = { type: 'gradient', value: 'sunset' };
    const board = await makePage('whiteboard', { cover });
    const other = await makePage('document', { cover });
    const seen: Record<string, PagePreview | null> = {};
    function Card({ pageId }: { pageId: string }) {
      seen[pageId] = usePagePreview(pageId, 'v1', true);
      return null;
    }
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    await act(async () =>
      root.render(
        <>
          <Card pageId={board.id} />
          <Card pageId={other.id} />
        </>,
      ),
    );
    await until(() => seen[board.id] && seen[other.id], 'les aperçus');
    expect(seen[board.id]!.cover).toBeNull();
    expect(seen[other.id]!.cover).toEqual(cover);
  });
});

describe('tableau blanc : le titre', () => {
  it('titre vide : le texte d’attente est à sa place, marqué pour la feuille de style', async () => {
    await open(await makePage('whiteboard', { title: '' }));
    const replica = $('.wb-head .page-title-replica')!;
    expect(title().value).toBe('');
    expect(title().placeholder).toBe(t('common.untitled'));
    expect(replica.textContent).toBe(t('common.untitled'));
    expect(replica.hasAttribute('data-empty')).toBe(true);
    // Dès qu'il y a un titre, la marque part.
    type(title(), 'A');
    expect(replica.hasAttribute('data-empty')).toBe(false);
    expect(replica.textContent).toBe('A');
  });

  it('titre très long : une seule ligne dans le champ et dans sa réplique', async () => {
    const long = 'Rétrospective du sprint 12 et préparation du lancement de printemps '.repeat(4);
    await open(await makePage('whiteboard', { title: long.trim() }));
    // Le texte est entier dans le champ ; les points de suspension viennent de la feuille.
    expect(title().value).toBe(long.trim());
    expect(title().rows).toBe(1);
    expect($('.wb-head .page-title-replica')!.textContent).toBe(long.trim());
    // Un saut de ligne collé ne passe pas dans le titre.
    type(title(), 'Une ligne\npuis une autre');
    expect(title().value).not.toContain('\n');
  });

  it('en cours d’écriture pendant qu’un tracé arrive d’un autre appareil : ni le focus ni le texte ne bougent', async () => {
    const board = await makePage('whiteboard');
    const update = vi.spyOn(backend, 'updatePageFields');
    await open(board);
    const field = title();
    act(() => field.focus());
    type(field, 'Atelier du je');
    // Un autre appareil trace : la page est relue (sa révision change).
    await backend.writeWhiteboard(board.id, { items: [stroke('distant', 500, 500)] });
    await act(async () => useWorkspace.getState().refresh([board.id]));
    await until(() => $('.wb-object[data-id="n1"]'), 'le tableau relu');
    await wait(60);
    // Le champ n'a pas été remonté : même élément, même texte, toujours le focus.
    expect(title()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('Atelier du je');
    // On finit d'écrire : seul le titre part, et il est entier.
    type(field, 'Atelier du jeudi');
    await act(async () => flushPendingSaves());
    await until(() => update.mock.calls.length, 'le titre enregistré');
    expect(update.mock.calls.at(-1)).toEqual([board.id, { title: 'Atelier du jeudi' }]);
    expect((await backend.getPage(board.id)).title).toBe('Atelier du jeudi');
  });
});

describe('tableau blanc : ce qui a quitté l’en-tête', () => {
  it('l’onglet Infos porte le type, la date, les étiquettes et la description', async () => {
    const board = await makePage('whiteboard');
    await useLibrary.getState().load();
    await act(async () => useLibrary.getState().setTags(board.id, ['atelier']));
    await act(async () =>
      useLibrary.getState().setDescription(board.id, { text: 'Notes de jeudi', hidden: false }),
    );
    await open(board, <InfoPanel />);
    await until(() => document.querySelector('.info-board'), 'les informations du tableau');
    const info = document.querySelector('.info-board')!;
    expect(info.querySelector('.kind-pill.kind-whiteboard')).not.toBeNull();
    expect(info.querySelector('.info-board-meta')!.textContent).toMatch(/Modifié/);
    expect(info.querySelector('.page-tags')!.textContent).toContain('atelier');
    expect(info.querySelector('.page-description')!.textContent).toContain('Notes de jeudi');
    // Rien de tout cela sur le canevas.
    expect($('.wb-head .page-tags, .wb-head .page-description, .wb-head .kind-pill')).toBeNull();
  });

  it('sans étiquette ni description : l’onglet Infos propose de les ajouter', async () => {
    const board = await makePage('whiteboard');
    await useLibrary.getState().load();
    await open(board, <InfoPanel />);
    await until(() => document.querySelector('.info-board-add'), 'les ajouts');
    const labels = [...document.querySelectorAll('.info-board-add button')].map((button) =>
      button.textContent?.trim(),
    );
    expect(labels).toEqual([t('tags.addShort'), t('shell.description.add')]);
    for (const button of document.querySelectorAll('.info-board-add button'))
      expect(button.className).toBe('btn small ghost');
  });

  it('Échap dans un champ de l’onglet Infos : le focus revient au bouton, jamais sur la page', async () => {
    const board = await makePage('whiteboard');
    await useLibrary.getState().load();
    await open(board, <InfoPanel />);
    await until(() => document.querySelector('.info-board-add'), 'les ajouts');
    for (const [name, field] of [
      ['description', 'textarea.page-description-editor'],
      ['tags', '.page-tags input'],
    ] as const) {
      const add = document.querySelector<HTMLElement>(`.info-board-add [data-add="${name}"]`)!;
      act(() => add.click());
      await until(() => document.querySelector(`.info-board ${field}`), `le champ (${name})`);
      const input = document.querySelector<HTMLElement>(`.info-board ${field}`)!;
      act(() => input.focus());
      expect(document.activeElement).toBe(input);
      act(
        () =>
          void input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
          ),
      );
      // Le champ a disparu : sans rien faire, le focus serait sur `<body>`.
      await until(
        () => !document.querySelector(`.info-board ${field}`),
        `le champ fermé (${name})`,
      );
      act(() => frames.run(2));
      expect(document.activeElement, name).toBe(
        document.querySelector(`.info-board-add [data-add="${name}"]`),
      );
    }
  });

  it('une description écrite dans l’onglet Infos : le focus va à elle, et rien n’arrive sur le canevas', async () => {
    const board = await makePage('whiteboard');
    await useLibrary.getState().load();
    await open(board, <InfoPanel />);
    await until(() => document.querySelector('.info-board-add'), 'les ajouts');
    act(() => document.querySelector<HTMLElement>('[data-add="description"]')!.click());
    await until(() => document.querySelector('.info-board textarea'), 'le champ');
    const input = document.querySelector<HTMLTextAreaElement>('.info-board textarea')!;
    type(input, 'Notes de jeudi');
    act(
      () =>
        void input.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
        ),
    );
    await until(() => document.querySelector('.info-board .page-description'), 'la description');
    act(() => frames.run(2));
    expect(document.activeElement).toBe(document.querySelector('.info-board .page-description'));
    expect(useLibrary.getState().metas.get(board.id)?.description?.text).toBe('Notes de jeudi');
    expect($('.wb-head .page-description')).toBeNull();
  });

  it.each([
    ['description', 'shell.description.add'],
    ['étiquettes', 'tags.add'],
  ] as const)('« %s » du menu ouvre l’onglet Infos, où elle s’écrit', async (_name, label) => {
    await useLibrary.getState().load();
    await open(await makePage('whiteboard'));
    const show = vi.spyOn(useLayout.getState(), 'show');
    await openMenu();
    const item = [...document.querySelectorAll<HTMLElement>('.menu-item')].find(
      (entry) => entry.textContent === t(label),
    )!;
    expect(item).toBeDefined();
    act(() => item.click());
    expect(show).toHaveBeenCalledWith('info');
  });

  it('« Afficher la description » du menu ouvre l’onglet Infos, où elle se lit ; « Masquer » ne l’ouvre pas', async () => {
    await useLibrary.getState().load();
    const page = await makePage('whiteboard');
    await open(page);
    await useLibrary.getState().setDescription(page.id, { text: 'Notes de jeudi', hidden: true });
    const show = vi.spyOn(useLayout.getState(), 'show');
    const choose = async (label: string) => {
      await openMenu();
      const item = [...document.querySelectorAll<HTMLElement>('.menu-item')].find(
        (entry) => entry.textContent === label,
      )!;
      expect(item, label).toBeDefined();
      act(() => item.click());
    };
    await choose(t('shell.description.show'));
    expect(show).toHaveBeenCalledWith('info');
    expect(useLibrary.getState().metas.get(page.id)?.description?.hidden).toBe(false);
    show.mockClear();
    await choose(t('shell.description.hide'));
    expect(show).not.toHaveBeenCalled();
    expect(useLibrary.getState().metas.get(page.id)?.description?.hidden).toBe(true);
  });

  it('depuis l’arborescence, « Afficher la description » d’un tableau qui n’est pas ouvert n’ouvre pas le panneau d’une autre page', async () => {
    await useLibrary.getState().load();
    const board = await makePage('whiteboard');
    await useLibrary.getState().setDescription(board.id, { text: 'Notes de jeudi', hidden: true });
    // Un document est ouvert ; le menu est celui du tableau, dans l'arborescence.
    const shown = await makePage('document');
    const anchor = document.createElement('button');
    document.body.append(anchor);
    await open(shown, <PageMenu page={board} anchor={anchor} onClose={() => {}} />);
    const show = vi.spyOn(useLayout.getState(), 'show');
    await until(() => document.querySelector('.menu-item'), 'le menu du tableau');
    const item = [...document.querySelectorAll<HTMLElement>('.menu-item')].find(
      (entry) => entry.textContent === t('shell.description.show'),
    )!;
    expect(item).toBeDefined();
    act(() => item.click());
    // La description est montrée, sans changer de page ni ouvrir les infos du document.
    expect(useLibrary.getState().metas.get(board.id)?.description?.hidden).toBe(false);
    expect(show).not.toHaveBeenCalled();
    expect(useWorkspace.getState().currentId).toBe(shown.id);
  });

  it('pour un document, le même menu n’ouvre aucun panneau', async () => {
    await useLibrary.getState().load();
    const page = await makePage('document');
    await open(page);
    const show = vi.spyOn(useLayout.getState(), 'show');
    act(() =>
      $('.page-header .icon-btn[aria-label="' + t('shell.pageHeader.actions') + '"]')!.click(),
    );
    await until(() => document.querySelector('.menu-item'), 'le menu de la page');
    const item = [...document.querySelectorAll<HTMLElement>('.menu-item')].find(
      (entry) => entry.textContent === t('shell.description.add'),
    )!;
    act(() => item.click());
    expect(show).not.toHaveBeenCalled();
  });
});

describe('tableau blanc : lecture seule et livre', () => {
  it('tableau qui attend son journal : l’en-tête reste, l’avis est posé sous lui', async () => {
    const board = await makePage('whiteboard');
    vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(true);
    const update = vi.spyOn(backend, 'updatePageFields');
    await open(board);
    await until(() => $('.wb-shell > .page-notice'), 'l’avis de lecture seule');
    expect($('.wb-head .head-menu')).not.toBeNull();
    // Dans le document : en-tête, avis, canevas.
    const [head, notice, canvas] = ['.wb-head', '.wb-shell > .page-notice', '.wb-canvas'].map(
      (selector) => $(selector)!,
    );
    expect(head.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Le titre suit la règle de toute page qui attend son journal : c'est une métadonnée, il
    // reste un champ que l'on peut écrire.
    expect(title().readOnly).toBe(false);
    expect(title().disabled).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it('tableau d’une version plus récente : pas de canevas, donc l’en-tête ordinaire', async () => {
    const board = await makePage('whiteboard');
    useWorkspace.setState({
      pages: useWorkspace.getState().pages.map((page) => ({ ...page, schema: 99 })),
    });
    const real = backend.getPage.bind(backend);
    vi.spyOn(backend, 'getPage').mockImplementation(async (id) => ({
      ...(await real(id)),
      schema: 99,
    }));
    useWorkspace.setState({ currentId: board.id });
    await useTabs.getState().load();
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    await act(async () => root.render(<PageView />));
    await until(() => $('article'), 'la page');
    expect($('.page-scroll')!.classList.contains('page-canvas')).toBe(false);
    expect($('article')!.className).not.toContain('on-canvas');
    expect($('article > .page-header .kind-pill')).not.toBeNull();
    expect($('.wb-canvas')).toBeNull();
  });

  it('partie d’un livre : son navigateur est posé sur le canevas, sous le titre', async () => {
    const book = await backend.createPage({ parentId: null, title: 'Le livre', kind: 'book' });
    await backend.createPage({ parentId: book.id, title: 'Chapitre 1', kind: 'document' });
    const board = await makePage('whiteboard', { parentId: book.id, title: 'Carte' });
    await useLibrary.getState().load();
    await open(board);
    await until(() => $('.wb-head .book-nav'), 'le navigateur du livre');
    const nav = $('.wb-head > .book-nav')!;
    expect(nav.textContent).toContain('Le livre');
    // Après l'en-tête, avant le canevas ; plus rien dans la page autour de la vue.
    expect(
      $('.wb-head .page-header')!.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      nav.compareDocumentPosition($('.wb-canvas')!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(host.querySelectorAll('.book-nav')).toHaveLength(1);
    expect($('article > .book-nav, article > .book-nav-cards, article > nav')).toBeNull();
    // Précédente et suivante y sont : les cartes du bas n'ont plus de bas de page.
    expect(nav.querySelectorAll('button.icon-btn')).toHaveLength(2);
  });
});
