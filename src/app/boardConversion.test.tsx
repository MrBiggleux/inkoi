// « Convertir en tableau blanc » (ADR 0023 § 5, lot W1.6) : l'entrée du menu de la page, l'action
// et la fenêtre du compte rendu, devant le moteur de démonstration.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardConvertDialog } from '@/features/whiteboard/BoardConvertDialog';
import { convertedTitle } from '@/features/whiteboard/convertBoard';
import { emptyDiagram } from '@/features/diagram/ops';
import { leaveRequestFlow, retroBoard } from '@/features/diagram/samples';
import type { DiagramContent } from '@/features/diagram/model';
import { t } from '@/i18n';
import { backend, BackendError } from '@/lib/backend';
import type { Page, PageSummary } from '@/lib/types';
import { useBoardConversion } from '@/store/boardConversion';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { holdFocus } from './focus';
import { PageMenu } from './PageMenu';

// Le focus tenu sur la page ouverte se regarde dans un navigateur ; ici, que la demande est faite.
vi.mock('./focus', async (original) => ({
  ...(await original<typeof import('./focus')>()),
  holdFocus: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let unmount = () => undefined as void;
const wait = (ms = 20) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until(test: () => unknown, label: string) {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await wait(10);
  }
  throw new Error(`jamais : ${label}`);
}
async function render(node: React.ReactNode) {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(node));
}

let folder: Page;
/** Une page Diagramme dans le dossier de l'essai, suivie d'une autre page. */
async function makeDiagram(content: unknown, title = 'Rétro'): Promise<PageSummary> {
  const created = await backend.createPage({ parentId: folder.id, title, kind: 'diagram' });
  await backend.updatePage(created.id, { content });
  await backend.createPage({ parentId: folder.id, title: 'Suite', kind: 'document' });
  return refresh(created.id);
}
async function refresh(id: string): Promise<PageSummary> {
  const pages = await backend.listPages();
  useWorkspace.setState({ pages });
  return pages.find((page) => page.id === id)!;
}
const siblings = () =>
  useWorkspace
    .getState()
    .pages.filter((page) => page.parentId === folder.id)
    .sort((a, b) => a.position - b.position);
const toasts = () => useToasts.getState().toasts;
const dialog = () => document.querySelector<HTMLElement>('.modal');
const convert = (id: string) => act(() => useBoardConversion.getState().convert(id));

beforeEach(async () => {
  MotionGlobalConfig.skipAnimations = true;
  useToasts.setState({ toasts: [] });
  useBoardConversion.setState({ status: 'idle', dismissed: false, page: null, report: null });
  useWorkspace.setState({ pages: [], currentId: null, currentRowId: null, revisions: {} });
  document.body.replaceChildren();
  host = document.createElement('main');
  document.body.append(host);
  folder = await backend.createPage({ parentId: null, title: 'Essai', kind: 'folder' });
});

afterEach(() => {
  unmount();
  unmount = () => undefined;
  MotionGlobalConfig.skipAnimations = false;
  vi.restoreAllMocks();
});

describe('menu de la page', () => {
  async function offered(page: PageSummary) {
    const anchor = document.body.appendChild(document.createElement('button'));
    await render(<PageMenu page={page} anchor={anchor} onClose={() => undefined} />);
    // Le mode d'un diagramme est dans son contenu, lu à l'ouverture du menu.
    await wait(40);
    const labels = [...document.querySelectorAll('.menu-item')].map((item) => item.textContent);
    unmount();
    return labels.includes(t('whiteboard.convert.menu'));
  }

  it('propose la conversion pour un diagramme en mode tableau, et pour lui seul', async () => {
    expect(await offered(await makeDiagram(retroBoard()))).toBe(true);
    expect(await offered(await makeDiagram(leaveRequestFlow(), 'Flux'))).toBe(false);
    expect(await offered(await makeDiagram(emptyDiagram('mindmap'), 'Carte'))).toBe(false);
    // Page Diagramme vierge : un diagramme vide, en mode flux.
    expect(await offered(await makeDiagram(null, 'Vierge'))).toBe(false);
    const board = await backend.createPage({
      parentId: folder.id,
      title: 'Tableau',
      kind: 'whiteboard',
    });
    expect(await offered(await refresh(board.id))).toBe(false);
  });

  it('ne la propose pas pour un diagramme qui ne se lit pas', async () => {
    const newer = { ...retroBoard(), schema: 2 };
    expect(await offered(await makeDiagram(newer, 'Plus récent'))).toBe(false);
    const broken = { ...retroBoard(), nodes: [{ id: 'n', shape: 'note' }] };
    expect(await offered(await makeDiagram(broken, 'Abîmé'))).toBe(false);
  });

  it('relit le diagramme quand sa date change, pas autrement', async () => {
    const page = await makeDiagram(emptyDiagram('flow'), 'Changeant');
    const read = vi.spyOn(backend, 'getPage');
    expect(await offered(page)).toBe(false);
    expect(await offered(page)).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    // Devenu un tableau sur un autre appareil resté à une version d'avant : sa date a changé.
    await wait(5);
    await backend.updatePage(page.id, { content: retroBoard() });
    expect(await offered(await refresh(page.id))).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('se parcourt au clavier : première entrée au focus, flèches, sous-menu à part', async () => {
    const page = await makeDiagram(retroBoard());
    const close = vi.fn();
    const anchor = document.body.appendChild(document.createElement('button'));
    await render(<PageMenu page={page} anchor={anchor} onClose={close} />);
    await wait(40);
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe(t('shell.pageHeader.actions'));
    const items = [...menu.querySelectorAll<HTMLElement>('.menu-item')];
    expect(items.map((item) => item.textContent)).toContain(t('whiteboard.convert.menu'));
    expect(document.activeElement).toBe(items[0]);
    const press = (key: string) =>
      act(
        () =>
          void document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
          ),
      );
    press('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    press('End');
    expect(document.activeElement).toBe(items.at(-1));
    press('ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    // Jusqu'à la conversion, aux flèches.
    const target = items.findIndex((item) => item.textContent === t('whiteboard.convert.menu'));
    for (let i = 0; i < target; i++) press('ArrowDown');
    expect(document.activeElement?.textContent).toBe(t('whiteboard.convert.menu'));
    // Sous-menu « Déplacer vers un espace » : ses flèches ne déplacent pas le focus du menu.
    const sub = items.find((item) => item.classList.contains('has-submenu'))!;
    act(() => sub.focus());
    press('ArrowRight');
    await wait(40);
    const inside = document.querySelector<HTMLElement>('.submenu button')!;
    expect(document.activeElement).toBe(inside);
    press('ArrowDown');
    expect(document.querySelector('.submenu')!.contains(document.activeElement)).toBe(true);
    // Tab referme le menu.
    act(() => items[0].focus());
    press('Tab');
    expect(close).toHaveBeenCalled();
  });

  it('l’entrée lance la conversion de cette page', async () => {
    const page = await makeDiagram(retroBoard());
    const run = vi.spyOn(useBoardConversion.getState(), 'convert').mockResolvedValue();
    const close = vi.fn();
    const anchor = document.body.appendChild(document.createElement('button'));
    await render(<PageMenu page={page} anchor={anchor} onClose={close} />);
    await until(
      () =>
        [...document.querySelectorAll('.menu-item')].some(
          (item) => item.textContent === t('whiteboard.convert.menu'),
        ),
      'entrée du menu',
    );
    const item = [...document.querySelectorAll<HTMLElement>('.menu-item')].find(
      (entry) => entry.textContent === t('whiteboard.convert.menu'),
    )!;
    act(() => item.click());
    expect(close).toHaveBeenCalled();
    expect(run).toHaveBeenCalledWith(page.id);
  });
});

describe('conversion', () => {
  it('crée le tableau juste après le diagramme, sans toucher l’original ni changer de page', async () => {
    const page = await makeDiagram(retroBoard());
    const original = await backend.getPage(page.id);
    useWorkspace.setState({ currentId: page.id });
    await render(<BoardConvertDialog />);
    await convert(page.id);

    const [first, copy, next] = siblings();
    expect([first.id, next.title]).toEqual([page.id, 'Suite']);
    expect(copy).toMatchObject({ kind: 'whiteboard', title: 'Rétro (tableau blanc)' });
    expect(await backend.getPage(page.id)).toEqual(original);
    // La page affichée reste le diagramme : c'est l'utilisateur qui choisit d'ouvrir la copie.
    expect(useWorkspace.getState().currentId).toBe(page.id);
    expect(await backend.awaitsJournal(copy.id)).toBe(false);
    expect(toasts()).toEqual([]);
  });

  it('la copie reprend l’icône et la couverture du diagramme', async () => {
    const page = await makeDiagram(retroBoard(), 'Habillée');
    const cover = { type: 'gradient', value: 'aurore' } as const;
    await backend.updatePage(page.id, { icon: '🖍️', cover });
    await refresh(page.id);
    await convert(page.id);
    const copy = await backend.getPage(siblings()[1].id);
    expect([copy.kind, copy.icon, copy.cover]).toEqual(['whiteboard', '🖍️', cover]);
  });

  it('rend compte de ce qui a été converti, le focus sur « Ouvrir le tableau blanc »', async () => {
    const page = await makeDiagram(retroBoard());
    await render(<BoardConvertDialog />);
    await convert(page.id);
    await wait();
    expect(dialog()?.querySelector('h2')?.textContent).toBe(t('whiteboard.convert.doneTitle'));
    expect(dialog()?.textContent).toContain('« Rétro (tableau blanc) »');
    const counts = [...dialog()!.querySelectorAll('.board-convert-counts li')].map(
      (item) => item.textContent,
    );
    expect(counts).toEqual(['6 post-its', '2 cadres', '1 texte', '3 tracés']);
    // Rien de particulier à signaler pour ce tableau.
    expect(dialog()?.querySelector('.board-convert-remarks')).toBeNull();
    const open = [...dialog()!.querySelectorAll('button')].find(
      (button) => button.textContent === t('whiteboard.convert.open'),
    )!;
    expect(document.activeElement).toBe(open);
    expect(open.classList.contains('primary')).toBe(true);
    expect(dialog()!.querySelectorAll('.btn.primary')).toHaveLength(1);
  });

  it('« Ouvrir le tableau blanc » ouvre la copie ; « Fermer » laisse le diagramme', async () => {
    const page = await makeDiagram(retroBoard());
    useWorkspace.setState({ currentId: page.id });
    await render(<BoardConvertDialog />);
    await convert(page.id);
    const press = (label: string) =>
      act(() =>
        [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click(),
      );
    press(t('common.close'));
    expect(useBoardConversion.getState().status).toBe('idle');
    expect(useWorkspace.getState().currentId).toBe(page.id);

    await convert(page.id);
    const copy = useBoardConversion.getState().page!;
    expect(holdFocus).not.toHaveBeenCalled();
    press(t('whiteboard.convert.open'));
    expect(useWorkspace.getState().currentId).toBe(copy.id);
    expect(useBoardConversion.getState().status).toBe('idle');
    // Le bouton d'origine part avec la page du diagramme : le focus est demandé pour la page.
    expect(holdFocus).toHaveBeenCalledWith(null);
  });

  it('dit ce qui n’a pas d’équivalent, une ligne par raison', async () => {
    const source: DiagramContent = {
      ...emptyDiagram('board'),
      nodes: [
        { id: 'a', shape: 'note', x: 0, y: 0, width: 160, height: 120, text: 'A' },
        { id: 'loin', shape: 'rounded', x: 2_000_000, y: 0, width: 160, height: 80, text: '' },
        { id: 'plat', shape: 'rounded', x: 0, y: 300, width: -10, height: 80, text: '' },
        {
          id: 'c',
          shape: 'rounded',
          x: 300,
          y: 0,
          width: 160,
          height: 80,
          text: '',
          collapsed: true,
        },
      ],
      edges: [{ id: 'e', source: 'a', target: 'absente' }],
      ink: [{ futur: true }, 12],
    };
    const page = await makeDiagram(source, 'Abîmé par endroits');
    await render(<BoardConvertDialog />);
    await convert(page.id);
    const remarks = [...dialog()!.querySelectorAll('.board-convert-remarks li')].map(
      (item) => item.textContent,
    );
    expect(remarks).toEqual([
      t('whiteboard.convert.unreadableInk', { count: 2 }),
      t('whiteboard.convert.looseConnectors', { count: 1 }),
      t('whiteboard.convert.unsized', { count: 1 }),
      t('whiteboard.convert.withExtras', { count: 1 }),
      t('whiteboard.convert.outside', { count: 1 }),
    ]);
    expect(remarks[0]).toBe(
      '2 tracés illisibles sont gardés tels quels, sans être dessinés, comme dans le diagramme.',
    );
  });

  it('un diagramme en mode tableau vide donne un tableau vide, et le dit', async () => {
    const page = await makeDiagram(emptyDiagram('board'), 'Vide');
    await render(<BoardConvertDialog />);
    await convert(page.id);
    expect(dialog()?.textContent).toContain(t('whiteboard.convert.empty'));
    expect(siblings()[1]).toMatchObject({ kind: 'whiteboard', title: 'Vide (tableau blanc)' });
  });

  it('deux conversions de suite : deux copies, chacune son nom', async () => {
    const page = await makeDiagram(retroBoard());
    await convert(page.id);
    act(() => useBoardConversion.getState().close());
    await convert(page.id);
    act(() => useBoardConversion.getState().close());
    await convert(page.id);
    const titles = siblings().map((p) => p.title);
    // La plus récente est la plus proche de l'original.
    expect(titles).toEqual([
      'Rétro',
      'Rétro (tableau blanc) 3',
      'Rétro (tableau blanc) 2',
      'Rétro (tableau blanc)',
      'Suite',
    ]);
    expect(new Set(siblings().map((p) => p.id)).size).toBe(5);
  });

  it('une seule conversion à la fois', async () => {
    const page = await makeDiagram(retroBoard());
    await act(async () => {
      const { convert: run } = useBoardConversion.getState();
      await Promise.all([run(page.id), run(page.id)]);
    });
    expect(siblings().filter((p) => p.kind === 'whiteboard')).toHaveLength(1);
  });

  it('le dernier geste du diagramme ouvert, pas encore enregistré, est dans la copie', async () => {
    const page = await makeDiagram(emptyDiagram('board'), 'En cours');
    const { delayedWrite } = await import('@/lib/hooks');
    const schedule = delayedWrite(60_000);
    schedule(() => backend.updatePage(page.id, { content: retroBoard() }));
    await render(<BoardConvertDialog />);
    await convert(page.id);
    expect(useBoardConversion.getState().report).toMatchObject({ notes: 6, strokes: 3 });
  });
});

describe('refus', () => {
  const refused = async (content: unknown, message: string, title: string) => {
    const page = await makeDiagram(content, title);
    const count = (await backend.listPages()).length;
    await render(<BoardConvertDialog />);
    await convert(page.id);
    expect(toasts().map((toast) => [toast.kind, toast.message])).toEqual([['error', message]]);
    expect(await backend.listPages()).toHaveLength(count);
    expect(useBoardConversion.getState().status).toBe('idle');
    expect(dialog()).toBeNull();
    unmount();
    useToasts.setState({ toasts: [] });
  };

  it('un diagramme d’un autre mode, plus récent ou illisible : expliqué, rien n’est créé', async () => {
    await refused(leaveRequestFlow(), t('whiteboard.convert.refused.notBoard'), 'Flux');
    await refused(
      { ...retroBoard(), schema: 2 },
      t('whiteboard.convert.refused.newer'),
      'Plus récent',
    );
    await refused(
      { ...retroBoard(), edges: [{ id: 'e' }] },
      t('whiteboard.convert.refused.invalid'),
      'Abîmé',
    );
    await refused(null, t('whiteboard.convert.refused.notBoard'), 'Vierge');
  });

  it('une page qui n’est pas un diagramme, ou à la corbeille', async () => {
    const doc = await backend.createPage({ parentId: folder.id, title: 'Note', kind: 'document' });
    await backend.updatePage(doc.id, { content: { type: 'doc', content: [] } });
    await convert(doc.id);
    expect(toasts().at(-1)?.message).toBe(t('whiteboard.convert.refused.notBoard'));
    // Une page d'un autre type n'est jamais lue comme un diagramme, quoi que porte son contenu.
    const { boardRefusal } = await import('@/features/whiteboard/convertBoard');
    expect(boardRefusal({ kind: 'spreadsheet', content: retroBoard() as never })).toBe('notBoard');
    expect(boardRefusal({ kind: 'diagram', content: retroBoard() as never })).toBeNull();
    const page = await makeDiagram(retroBoard(), 'Jetée');
    await backend.deletePage(page.id);
    const count = (await backend.listPages()).length;
    await convert(page.id);
    expect(toasts().at(-1)?.kind).toBe('error');
    expect(toasts().at(-1)?.message).toContain('aucune page n’a été créée');
    expect(await backend.listPages()).toHaveLength(count);
  });

  it('une création refusée par le moteur ne laisse aucune page, et le dit une fois', async () => {
    const page = await makeDiagram(retroBoard());
    const count = (await backend.listPages()).length;
    vi.spyOn(backend, 'createWhiteboardBeside').mockRejectedValue(
      new BackendError('invalidContent', page.id, 'objet « a » écrit deux fois'),
    );
    await render(<BoardConvertDialog />);
    await convert(page.id);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ kind: 'error' });
    expect(toasts()[0].message).toContain('aucune page n’a été créée');
    expect(await backend.listPages()).toHaveLength(count);
    expect(dialog()).toBeNull();
  });
});

describe('fenêtre fermée pendant la conversion', () => {
  it('la conversion finit, et une annonce propose d’ouvrir le tableau', async () => {
    const page = await makeDiagram(retroBoard());
    let release: (() => void) | null = null;
    const real = backend.createWhiteboardBeside.bind(backend);
    vi.spyOn(backend, 'createWhiteboardBeside').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return real(...args);
    });
    await render(<BoardConvertDialog />);
    let finished: Promise<void> = Promise.resolve();
    act(() => void (finished = useBoardConversion.getState().convert(page.id)));
    await until(() => dialog()?.textContent?.includes(t('whiteboard.convert.working')), 'en cours');
    expect(dialog()?.querySelector('[role="status"]')).not.toBeNull();
    // Échap ferme ce qui est ouvert, même pendant le travail.
    act(
      () =>
        void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    expect(useBoardConversion.getState()).toMatchObject({ status: 'working', dismissed: true });
    await until(() => release, 'création demandée au moteur');
    await act(async () => {
      release!();
      await finished;
    });
    expect(useBoardConversion.getState().status).toBe('idle');
    const [toast] = toasts();
    expect(toast).toMatchObject({
      kind: 'success',
      message: t('whiteboard.convert.doneToast', { title: 'Rétro (tableau blanc)' }),
    });
    expect(toast.action?.label).toBe(t('whiteboard.convert.open'));
    act(() => toast.action!.run());
    expect(useWorkspace.getState().currentId).toBe(siblings()[1].id);
  });
});

describe('conversion plus longue que l’ouverture de la fenêtre', () => {
  it('le focus passe du bouton de fermeture à « Ouvrir le tableau blanc » quand le compte rendu arrive', async () => {
    const page = await makeDiagram(retroBoard());
    let release: (() => void) | null = null;
    const real = backend.createWhiteboardBeside.bind(backend);
    vi.spyOn(backend, 'createWhiteboardBeside').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return real(...args);
    });
    await render(<BoardConvertDialog />);
    let finished: Promise<void> = Promise.resolve();
    act(() => void (finished = useBoardConversion.getState().convert(page.id)));
    await until(() => release, 'création demandée au moteur');
    // La fenêtre a pris le focus pendant le travail : seul son bouton de fermeture existe.
    await wait(60);
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).not.toBe(t('whiteboard.convert.open'));
    await act(async () => {
      release!();
      await finished;
    });
    expect(document.activeElement?.textContent).toBe(t('whiteboard.convert.open'));
  });
});

describe('titre de la copie', () => {
  it('le titre du diagramme, puis un numéro si une voisine le porte déjà', () => {
    expect(convertedTitle('Rétro', [], t)).toBe('Rétro (tableau blanc)');
    expect(convertedTitle('  Rétro ', ['Rétro'], t)).toBe('Rétro (tableau blanc)');
    expect(convertedTitle('Rétro', ['Rétro (tableau blanc)'], t)).toBe('Rétro (tableau blanc) 2');
    expect(convertedTitle('Rétro', ['Rétro (tableau blanc)', 'Rétro (tableau blanc) 3'], t)).toBe(
      'Rétro (tableau blanc) 2',
    );
    expect(convertedTitle('Rétro', ['Rétro (tableau blanc)', 'Rétro (tableau blanc) 2'], t)).toBe(
      'Rétro (tableau blanc) 3',
    );
    expect(convertedTitle('', [], t)).toBe('Tableau blanc converti');
    expect(convertedTitle('   ', ['Tableau blanc converti'], t)).toBe('Tableau blanc converti 2');
  });
});
