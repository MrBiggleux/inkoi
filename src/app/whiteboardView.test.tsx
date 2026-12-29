// Le tableau blanc a sa vue (lot W1.2 de l'ADR 0023, #620). Ces essais retournent ceux du lot
// W1.1 (`whiteboardWithoutView.test.tsx`, retiré avec la ligne `whiteboard: 0` de
// `DRAWN_SCHEMAS`), qui fixaient ce que faisait une version sans vue :
//
// - le type a une vue ; « Nouveau » et la palette de commandes le proposent, après Diagramme ;
// - une page Tableau blanc s'ouvre dans son canevas, large, et y reste montée quand la page est
//   relue après une synchronisation ;
// - son menu propose la copie, l'export, l'impression et le modèle (lots W1.5 et W1.8) ;
// - une copie emporte tout le tableau, objets des régions compris, pas la seule page légère.
import { MotionGlobalConfig } from 'motion/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KIND_INFO, kindInfo } from '@/components/kinds';
import { exportFormatsFor } from '@/features/export';
import { getFullPage } from '@/features/export/fullPage';
import { matchesFilter } from '@/features/library/model';
import { SmartFolderDialog } from '@/features/smartFolders/SmartFolderDialog';
import { stubCanvas, stubFrames } from '@/features/whiteboard/test-fixtures/board';
import { backend } from '@/lib/backend';
import { currentSchema, drawnSchema, hasView, isReadOnlyPage, PAGE_KINDS } from '@/lib/pageKinds';
import type { PageSummary } from '@/lib/types';
import { openSearchHit, useSearchTarget } from '@/store/searchTarget';
import { useSmartFolders } from '@/store/smartFolders';
import { pageViewStates, useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CommandPalette } from './CommandPalette';
import { NewPageMenu } from './NewPageMenu';
import { PageMenu } from './PageMenu';
import { PageView } from './PageView';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const name = KIND_INFO.whiteboard.label;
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
const ITEMS = [
  { id: 'c1', type: 'frame', x: 0, y: 0, width: 800, height: 400, title: 'Cadre' },
  { id: 'n1', type: 'note', x: 40, y: 40, width: 200, height: 200, text: 'Idée' },
  stroke('s1', 300, 300),
  // Une autre région, lue à part.
  { id: 'n2', type: 'note', x: 6000, y: 6000, width: 200, height: 200, text: 'Loin' },
  stroke('s2', 6100, 6300),
];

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
async function render(node: React.ReactNode) {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(node));
}
async function makeBoard(title = 'Atelier'): Promise<PageSummary> {
  const created = await backend.createPage({ parentId: null, title, kind: 'whiteboard' });
  await backend.updatePage(created.id, {
    content: { schema: 1, background: 'grid', items: ITEMS },
  });
  const pages = await backend.listPages();
  useWorkspace.setState({ pages });
  return pages.find((page) => page.id === created.id)!;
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
  document.body.replaceChildren();
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
});

afterEach(() => {
  unmount();
  unmount = () => undefined;
  act(() => useUiStore.getState().setPaletteOpen(false));
  MotionGlobalConfig.skipAnimations = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('tableau blanc : le type a sa vue', () => {
  it('se dessine au schéma que le cœur sait écrire', () => {
    expect([currentSchema('whiteboard'), drawnSchema('whiteboard')]).toEqual([1, 1]);
    expect(hasView('whiteboard')).toBe(true);
    expect(isReadOnlyPage({ kind: 'whiteboard', schema: 1 })).toBe(false);
    // Un schéma plus récent reste en lecture seule, comme pour tout type.
    expect(isReadOnlyPage({ kind: 'whiteboard', schema: 2 })).toBe(true);
    // Plus aucun type connu n'est sans vue ; un type inconnu n'en a toujours pas.
    for (const kind of PAGE_KINDS) expect(hasView(kind), kind).toBe(true);
    expect(hasView('slides')).toBe(false);
    expect(name).toBe('Tableau blanc');
    expect(kindInfo('whiteboard')).toBe(KIND_INFO.whiteboard);
    // Ses exports (lot W1.5) : image, image vectorielle, PDF d'une page par cadre.
    expect(exportFormatsFor('whiteboard')).toEqual(['png', 'svg', 'pdf']);
  });

  it('se range avec les diagrammes dans la bibliothèque', () => {
    const page = { kind: 'whiteboard' } as PageSummary;
    expect(matchesFilter(page, 'diagram')).toBe(true);
    expect(matchesFilter(page, 'all')).toBe(true);
    expect(matchesFilter(page, 'document')).toBe(false);
  });
});

describe('tableau blanc : on peut en créer', () => {
  it('« Nouveau » le propose juste après Diagramme', async () => {
    const original = useWorkspace.getState().create;
    const create = vi.fn(async () => ({}) as never);
    useWorkspace.setState({ create });
    try {
      const anchor = document.body.appendChild(document.createElement('button'));
      await render(<NewPageMenu anchor={anchor} onClose={() => undefined} parentId="parent" />);
      const offered = [...document.querySelectorAll('.new-page-menu .menu-item strong')].map(
        (label) => label.textContent,
      );
      expect(offered[offered.indexOf(KIND_INFO.diagram.label) + 1]).toBe(name);
      const item = [...document.querySelectorAll<HTMLElement>('.new-page-menu .menu-item')].find(
        (entry) => entry.querySelector('strong')?.textContent === name,
      )!;
      act(() => item.click());
    } finally {
      // Le magasin est partagé par les essais suivants : sa vraie création revient quoi qu'il arrive.
      useWorkspace.setState({ create: original });
    }
    expect(create).toHaveBeenCalledWith('whiteboard', 'parent');
  });

  it('la palette de commandes le crée', async () => {
    await render(<CommandPalette />);
    act(() => useUiStore.getState().setPaletteOpen(true));
    const input = document.querySelector<HTMLInputElement>('.palette input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setValue.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const commands = [...document.querySelectorAll('.palette .palette-label')].map((option) =>
      (option.textContent ?? '').toLowerCase(),
    );
    expect(commands.filter((label) => label.includes(name.toLowerCase()))).toHaveLength(1);
  });

  it('une page créée s’écrit aussitôt : le cœur la tient dès sa création', async () => {
    const page = await backend.createPage({ parentId: null, title: '', kind: 'whiteboard' });
    expect(await backend.awaitsJournal(page.id)).toBe(false);
    const written = await backend.writeWhiteboard(page.id, { items: [stroke('s', 0, 0)] });
    expect(written.items).toMatchObject([{ id: 's', region: { rx: 0, ry: 0 } }]);
  });

  it('est un type que l’on filtre dans un dossier intelligent', async () => {
    useSmartFolders.setState({ editing: 'new' });
    await render(<SmartFolderDialog />);
    await until(() => document.querySelector('.smart-chips .chip'), 'les types du filtre');
    const kinds = [...document.querySelectorAll('.smart-chips')][0];
    const chips = [...kinds.querySelectorAll('.chip')].map((chip) => chip.textContent?.trim());
    expect(chips).toContain(name);
    await act(async () => useSmartFolders.getState().edit(null));
  });
});

describe('tableau blanc : une page', () => {
  it('s’ouvre dans son canevas, large, et y reste montée quand la page est relue', async () => {
    const board = await makeBoard();
    const read = vi.spyOn(backend, 'getPage');
    const write = vi.spyOn(backend, 'writeWhiteboard');
    const update = vi.spyOn(backend, 'updatePage');
    useWorkspace.setState({ currentId: board.id });
    await useTabs.getState().load();
    await render(<PageView />);
    await until(() => host.querySelector('.wb-canvas'), 'le canevas du tableau');
    await until(() => host.querySelector('.wb-object[data-id="n1"]'), 'le post-it de l’écran');
    const article = host.querySelector('article')!;
    expect(article.className).toContain('page-whiteboard');
    expect(article.className).toContain('wide');
    // Ni avis de lecture seule, ni aperçu : un éditeur.
    expect(host.querySelector('.page-readonly, iframe')).toBeNull();
    // Le fond du tableau est celui qui est enregistré.
    expect(host.querySelector<HTMLElement>('.wb-pattern')!.dataset.background).toBe('grid');
    const canvas = host.querySelector('.wb-canvas')!;
    // Une synchronisation relit la page (sa révision change) : le canevas n'est pas remonté.
    const reads = read.mock.calls.length;
    await backend.writeWhiteboard(board.id, {
      items: [{ id: 'recu', type: 'note', x: 300, y: 40, width: 200, height: 200, text: 'Reçu' }],
    });
    write.mockClear();
    await act(async () => useWorkspace.getState().refresh([board.id]));
    await until(() => host.querySelector('.wb-object[data-id="recu"]'), 'l’objet reçu');
    expect(read.mock.calls.length).toBeGreaterThan(reads);
    expect(host.querySelector('.wb-canvas')).toBe(canvas);
    expect(host.querySelector('article')).toBe(article);
    // Ouvrir, relire : rien n'a été écrit.
    expect(write).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('a un menu avec la copie, l’export et l’impression (W1.5), et « Enregistrer comme modèle » (W1.8)', async () => {
    const board = await makeBoard();
    const labels = async (page: PageSummary) => {
      const anchor = document.body.appendChild(document.createElement('button'));
      await render(
        <PageMenu
          page={page}
          anchor={anchor}
          onClose={() => undefined}
          tree={{ addInside: () => undefined } as never}
        />,
      );
      const found = [...document.querySelectorAll('.menu-item')].map(
        (item) => item.textContent ?? '',
      );
      unmount();
      return found;
    };
    const { t } = await import('@/i18n');
    const offered = [
      t('shell.pageMenu.saveTemplate'),
      t('shell.pageMenu.export'),
      t('shell.pageMenu.print'),
      t('shell.pageMenu.duplicate'),
      t('shell.pageMenu.newInside'),
      t('library.cover.edit'),
      t('decor.menu'),
      t('shell.pageMenu.versions'),
    ];
    const menu = await labels(board);
    for (const label of offered) expect(menu, label).toContain(label);
    // Un dossier n'a pas de contenu à garder : l'essai regarde les bons libellés.
    const folder = await labels({ ...board, id: 'dossier', kind: 'folder' });
    expect(folder).not.toContain(t('shell.pageMenu.saveTemplate'));
  });

  it('« Enregistrer comme modèle » ouvre la fenêtre pour ce tableau', async () => {
    const board = await makeBoard();
    const anchor = document.body.appendChild(document.createElement('button'));
    const onClose = vi.fn();
    await render(
      <PageMenu
        page={board}
        anchor={anchor}
        onClose={onClose}
        tree={{ addInside: () => undefined } as never}
      />,
    );
    const { t } = await import('@/i18n');
    const item = [...document.querySelectorAll<HTMLElement>('.menu-item')].find(
      (entry) => entry.textContent === t('shell.pageMenu.saveTemplate'),
    )!;
    await act(async () => item.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().dialog).toEqual({ type: 'saveTemplate', pageId: board.id });
  });

  it('se duplique en entier : objets et tracés de toutes ses régions', async () => {
    const board = await makeBoard();
    // La page ouverte est légère : l'enveloppe et le résumé des régions, sans leurs objets.
    const light = (await backend.getPage(board.id)).content as { items: unknown[] };
    expect(light.items).toHaveLength(1);
    const full = (await getFullPage(board.id)).content as { items: { id: string }[] };
    expect('regions' in full).toBe(false);
    expect(full.items.map((item) => item.id).sort()).toEqual(['c1', 'n1', 'n2', 's1', 's2']);

    const copy = await useWorkspace.getState().duplicate(board.id);
    expect(copy.id).not.toBe(board.id);
    const copied = (await getFullPage(copy.id)).content as {
      background: string;
      items: { id: string }[];
    };
    expect(copied.background).toBe('grid');
    expect(copied.items.map((item) => item.id).sort()).toEqual(['c1', 'n1', 'n2', 's1', 's2']);
    // L'original n'a pas bougé, et la copie s'écrit.
    expect(((await getFullPage(board.id)).content as { items: unknown[] }).items).toHaveLength(5);
    expect(await backend.awaitsJournal(copy.id)).toBe(false);
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('un tableau de plus de 48 régions se copie en entier, par plusieurs lectures', async () => {
    const created = await backend.createPage({
      parentId: null,
      title: 'Grand',
      kind: 'whiteboard',
    });
    const strokes = Array.from({ length: 60 }, (_, i) => ({
      id: `t${i}`,
      type: 'stroke',
      tool: 'pen',
      color: 'currentColor',
      size: 3,
      points: [
        { x: i * 2048 + 10, y: 10, p: 0.5 },
        { x: i * 2048 + 50, y: 20, p: 0.5 },
      ],
    }));
    await backend.updatePage(created.id, { content: { schema: 1, items: strokes } });
    useWorkspace.setState({ pages: await backend.listPages() });
    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    const copy = await useWorkspace.getState().duplicate(created.id);
    // Lue par lots : aucun appel ne demande tout le tableau d'un coup.
    const asked = regions.mock.calls.map((call) => call[1].length);
    expect(asked).toEqual([48, 12]);
    regions.mockRestore();
    const copied = (await getFullPage(copy.id)).content as { items: { id: string }[] };
    expect(copied.items.map((item) => item.id).sort()).toEqual(
      strokes.map((item) => item.id).sort(),
    );
  });

  it('se trouve par son texte : le résultat ouvre la page, sans viser de bloc', async () => {
    const board = await makeBoard();
    openSearchHit({ pageId: board.id, spaceId: 'personal', block: 'w:n1', snippet: 'Idée' });
    expect(useWorkspace.getState().currentId).toBe(board.id);
    expect(useSearchTarget.getState().target).toBeNull();
    await render(<PageView />);
    await until(() => host.querySelector('.wb-canvas'), 'le canevas du tableau');
  });
});
