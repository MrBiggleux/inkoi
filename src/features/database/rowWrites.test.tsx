// Rien de ce qui est saisi dans une ligne ne se perd en changeant de façon de l'ouvrir, d'onglet
// ou de page (relecture du lot R1.2). Le moteur simulé suit le cœur : une écriture prend du temps,
// et une lecture ne l'attend pas d'elle-même (`db::read` passe par un lecteur du pool).
import { act, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const at = '2026-11-20T08:00:00.000Z';
type Cells = Record<string, string | null>;
interface Stored {
  id: string;
  content: { rows: { id: string; cells: Cells }[] } & Record<string, unknown>;
}
const disk: Record<string, Stored> = {};
const log: string[] = [];
const base = (id: string, title: string) => ({
  id,
  kind: 'database',
  title,
  icon: null,
  parentId: null,
  position: 0,
  updatedAt: at,
  createdAt: at,
  cover: null,
  schema: 1,
  content: {
    properties: [
      { id: 't', name: 'Note', type: 'title' },
      { id: 'n', name: 'Lieu', type: 'text' },
    ],
    rows: [
      { id: 'r1', cells: { t: 'Lectures' }, createdAt: at, updatedAt: at },
      { id: 'r2', cells: { t: 'Potager' }, createdAt: at, updatedAt: at },
    ],
    views: [{ id: 'v', name: 'Tableau', type: 'table' }],
    activeViewId: 'v',
  },
});
const titles = (id: string) => disk[id].content.rows.map((r) => r.cells.t);

// Sous la règle du contrat (`readAfterWrite`), pas à sa place : c'est le moteur qui est simulé.
vi.mock('@/lib/backend/demo', async (original) => {
  const actual = await original<typeof import('@/lib/backend/demo')>();
  return {
    ...actual,
    demoBackend: {
      ...actual.demoBackend,
      getPage: vi.fn(async (id: string) => {
        log.push(`lu ${id} : ${titles(id).join(', ')}`);
        return structuredClone(disk[id]);
      }),
      // L'écriture se termine 40 ms plus tard ; une lecture émise entre-temps lit l'ancien contenu.
      updatePage: vi.fn(
        (id: string, patch: Partial<Stored>) =>
          new Promise((resolve) =>
            setTimeout(() => {
              disk[id] = { ...disk[id], ...patch } as Stored;
              log.push(`écrit ${id} : ${titles(id).join(', ')}`);
              resolve(structuredClone(disk[id]));
            }, 40),
          ),
      ),
      getRowContent: vi.fn(async () => null),
      setRowContent: vi.fn(async () => null),
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { PageView } from '@/app/PageView';
import { demoBackend } from '@/lib/backend/demo';
import { flushPendingSaves } from '@/lib/hooks';
import { closeTab } from '@/app/tabActions';
import type { Page, PageSummary } from '@/lib/types';
import { openRowInTab } from '@/store/rowTarget';
import { currentTabKey, useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { Cell } from './Cell';
import { DatabaseContext, type DatabaseContextValue } from './context';
import { DatabaseView } from './DatabaseView';
import type { DatabaseContent } from './model';
import { rowOpener } from './rowOpener';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wait = (ms = 30) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until<T>(find: () => T | null | undefined | false, label: string): Promise<T> {
  for (let i = 0; i < 80; i++) {
    const found = find();
    if (found) return found;
    await wait(25);
  }
  throw new Error(`jamais : ${label}`);
}
/** Saisie dans un champ, sans le quitter : la valeur passe par le mutateur natif. */
const type = (field: HTMLTextAreaElement | HTMLInputElement, value: string) =>
  act(async () => {
    field.focus();
    const proto =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const click = (target: Element | null | undefined) =>
  act(async () => (target as HTMLElement).click());
const rowTitle = (scope: string) =>
  document.querySelector<HTMLTextAreaElement>(`${scope} textarea.page-title`);

let host: HTMLElement;
let unmount: () => void;

async function mount(node: React.ReactNode, current: string) {
  const summary = (id: string, title: string) =>
    ({
      id,
      kind: 'database',
      title,
      icon: null,
      parentId: null,
      position: 0,
      updatedAt: at,
    }) as PageSummary;
  useWorkspace.setState({
    pages: [summary('A', 'Carnet'), summary('D', 'Hôte'), summary('B', 'Autre')],
    currentId: current,
    currentRowId: null,
    revisions: {},
  });
  await useTabs.getState().load();
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(node));
}

beforeEach(() => {
  log.length = 0;
  disk.A = base('A', 'Carnet');
  disk.D = base('D', 'Hôte');
  disk.B = base('B', 'Autre');
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
  useTabs.setState({ tabs: [], closed: [], ready: false });
});
afterEach(() => {
  unmount();
  host.remove();
  document.querySelectorAll('.popover').forEach((p) => p.remove());
});

/**
 * La page D affichée, et une vue de la base A posée dedans (le bloc d'un document). La vue reste
 * montée quand on quitte D : dans l'application, l'ancienne page ne sort qu'une fois la suivante
 * lue, et son enregistrement retardé ne partirait qu'à ce moment-là, après la lecture.
 */
function Embedded() {
  return (
    <>
      <PageView />
      <DatabaseView page={structuredClone(disk.A) as unknown as Page} viewId="v" />
    </>
  );
}

describe('une base écrite par une vue, relue par une autre', () => {
  beforeEach(async () => {
    await mount(<Embedded />, 'D');
    await until(() => host.querySelectorAll('.database').length === 2, 'les deux vues');
    await act(async () => useUiStore.getState().setOpenRow({ pageId: 'A', rowId: 'r1' }));
    await until(() => rowTitle('.row-drawer'), 'le volet');
  });

  it('titre saisi dans le volet d’une vue intégrée, puis « Ouvrir en pleine page »', async () => {
    await type(rowTitle('.row-drawer')!, 'Lectures de vacances');
    await click(host.querySelector('.row-drawer button[aria-label="Ouvrir en pleine page"]'));
    await until(() => rowTitle('.row-page'), 'la ligne en pleine page');
    await wait(120);
    // La pleine page lit la base après l'écriture du titre, pas avant.
    expect(rowTitle('.row-page')!.value).toBe('Lectures de vacances');
    expect(log.filter((l) => l.includes(' A ')).slice(0, 2)).toEqual([
      'écrit A : Lectures de vacances, Potager',
      'lu A : Lectures de vacances, Potager',
    ]);

    // Une modification de plus, en pleine page : elle ne renvoie pas une base périmée.
    await click(host.querySelector('.row-page .row-prop .cell-text'));
    const input = host.querySelector<HTMLInputElement>('.row-page .cell-input')!;
    await type(input, 'Lyon');
    await act(async () => input.blur());
    await wait(700);
    expect(disk.A.content.rows[0].cells).toEqual({ t: 'Lectures de vacances', n: 'Lyon' });
  });

  it('ligne créée dans la vue intégrée, puis ouverte en pleine page : elle existe toujours', async () => {
    await click(host.querySelector('.row-drawer .add-row-end'));
    await until(() => rowTitle('.row-drawer')?.value === '', 'la ligne vierge');
    await type(rowTitle('.row-drawer')!, 'Semis');
    await click(host.querySelector('.row-drawer button[aria-label="Ouvrir en pleine page"]'));
    await until(() => rowTitle('.row-page'), 'la ligne en pleine page');
    await wait(120);
    expect(rowTitle('.row-page')!.value).toBe('Semis');
    expect(useToasts.getState().toasts).toEqual([]);
    expect(useWorkspace.getState().currentRowId).toBeTruthy();
    // Un enregistrement de plus : la ligne neuve n'est pas supprimée.
    await click(host.querySelector('.row-page .row-prop .cell-text'));
    const input = host.querySelector<HTMLInputElement>('.row-page .cell-input')!;
    await type(input, 'Serre');
    await act(async () => input.blur());
    await wait(700);
    expect(titles('A')).toEqual(['Lectures', 'Potager', 'Semis']);
  });

  it('titre validé dans la vue intégrée, puis la base ouverte depuis l’arbre (cas d’avant le lot)', async () => {
    await type(rowTitle('.row-drawer')!, 'Lectures de vacances');
    await act(async () => rowTitle('.row-drawer')!.blur());
    // L'enregistrement de la base est encore retardé : rien n'est parti.
    expect(log).toEqual(['lu D : Lectures, Potager']);
    await act(async () => useWorkspace.getState().open('A'));
    await until(() => log.some((l) => l.startsWith('lu A')), 'la lecture de la base');
    expect(log.find((l) => l.startsWith('lu A'))).toBe('lu A : Lectures de vacances, Potager');
  });
});

describe('changer d’onglet ou fermer au clavier, une saisie en cours', () => {
  it('titre en saisie dans le volet, onglet suivant : la même ligne en pleine page', async () => {
    await mount(<PageView />, 'A');
    await until(() => host.querySelector('.database'), 'la base');
    useTabs.setState({ tabs: [{ pageId: 'A' }, { pageId: 'A', rowId: 'r2', title: 'Potager' }] });
    await act(async () => useUiStore.getState().setOpenRow({ pageId: 'A', rowId: 'r2' }));
    await until(() => rowTitle('.row-drawer'), 'le volet');
    await type(rowTitle('.row-drawer')!, 'Potager d’été');
    // Ctrl + Tab : `useTabs.cycle(1)` (raccourci `nextTab`).
    await act(async () => useTabs.getState().cycle(1));
    await until(() => rowTitle('.row-page'), 'la ligne en pleine page');
    expect(rowTitle('.row-page')!.value).toBe('Potager d’été');
    // Puis retour à la base, sans toucher au titre : il n'est pas réécrit à l'ancienne valeur.
    await act(async () => useTabs.getState().cycle(1));
    await wait(700);
    expect(titles('A')).toEqual(['Lectures', 'Potager d’été']);
    expect(useTabs.getState().tabs[1]).toEqual({
      pageId: 'A',
      rowId: 'r2',
      title: 'Potager d’été',
    });
  });

  it('cellule en saisie en pleine page, puis l’onglet fermé au clavier', async () => {
    await mount(<PageView />, 'A');
    await until(() => host.querySelector('.database'), 'la base');
    await act(async () => useWorkspace.getState().open('A', 'r2'));
    await until(() => rowTitle('.row-page'), 'la ligne en pleine page');
    useTabs.setState({ tabs: [...useTabs.getState().tabs, { pageId: 'B' }] });
    await click(host.querySelector('.row-page .row-prop .cell-text'));
    await type(host.querySelector<HTMLInputElement>('.row-page .cell-input')!, 'Lyon');
    // Ctrl + W (raccourci `closeTab`) : le champ ne perd pas le focus avant d'être démonté.
    await act(async () => closeTab(currentTabKey()!));
    await wait(700);
    expect(useWorkspace.getState().currentId).toBe('B');
    expect(disk.A.content.rows[1].cells).toEqual({ t: 'Potager', n: 'Lyon' });
  });
});

describe('cellule du tableau en saisie, une autre ligne ouverte par le clic du milieu', () => {
  it('la saisie est écrite avant de partir', async () => {
    const content = base('A', 'Carnet').content as unknown as DatabaseContent;
    const change = vi.fn();
    const context: DatabaseContextValue = {
      pageId: 'A',
      db: content,
      view: content.views[0],
      rows: content.rows,
      change,
      commit: async () => {},
      stageContent: () => {},
      showPreview: () => {},
      // Comme `DatabaseView` : le clic du milieu ouvre la ligne dans un onglet.
      openRow: (id, how) => how === 'tab' && openRowInTab('A', id),
    };
    await mount(
      <DatabaseContext.Provider value={context}>
        <Cell row={content.rows[0]} property={content.properties[1]} autoEdit />
        <button data-open {...rowOpener(context.openRow, 'r2')} />
      </DatabaseContext.Provider>,
      'A',
    );
    await type(host.querySelector<HTMLInputElement>('.cell-input')!, 'Lyon');
    const open = host.querySelector<HTMLButtonElement>('[data-open]')!;
    await act(async () => {
      // Clic du milieu : `mousedown` annulé (pas de défilement automatique), donc pas de `blur`.
      open.dispatchEvent(
        new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true }),
      );
      open.dispatchEvent(
        new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }),
      );
    });
    expect(useWorkspace.getState().currentRowId).toBe('r2');
    // La cellule a été écrite dans la base (`change`), sans attendre de perdre le focus.
    expect(change).toHaveBeenCalledTimes(1);
    const written = change.mock.calls[0][0](content) as DatabaseContent;
    expect(written.rows[0].cells.n).toBe('Lyon');
  });
});

/** Base tenue en état, comme `DatabaseView` : `change` la réécrit et redessine la cellule. */
let liveDb: DatabaseContent;
let dropCell: () => void;
function LiveCell({ initial }: { initial: DatabaseContent }) {
  const [db, setDb] = useState(initial);
  const [shown, setShown] = useState(true);
  // Astuce React : un rendu ne touche rien hors du composant ; l'effet tient ces repères à jour.
  useEffect(() => {
    liveDb = db;
    dropCell = () => setShown(false);
  });
  const change = useCallback(
    (update: (db: DatabaseContent) => DatabaseContent) => setDb((d) => update(d)),
    [],
  );
  const context: DatabaseContextValue = {
    pageId: 'A',
    db,
    view: db.views[0],
    rows: db.rows,
    change,
    commit: async () => {},
    stageContent: () => {},
    showPreview: () => {},
    openRow: () => {},
  };
  return (
    <DatabaseContext.Provider value={context}>
      {shown && <Cell row={db.rows[0]} property={db.properties[1]} autoEdit />}
    </DatabaseContext.Provider>
  );
}

describe('cellule en saisie qui disparaît sans avoir perdu le focus (relecture de #501)', () => {
  const content = () => {
    const db = base('A', 'Carnet').content as unknown as DatabaseContent;
    db.rows[0].cells.n = 'Paris';
    return db;
  };
  const field = () => host.querySelector<HTMLInputElement>('.cell-input')!;

  it('est écrite au démontage : ligne sortie de la fenêtre du tableau, page remontée', async () => {
    await mount(<LiveCell initial={content()} />, 'A');
    await type(field(), 'Lyon');
    // Ni `blur` (le navigateur n'en envoie pas à un champ démonté), ni changement de page.
    await act(async () => dropCell());
    expect(host.querySelector('.cell-input')).toBeNull();
    expect(liveDb.rows[0].cells.n).toBe('Lyon');
  });

  it('abandonnée par Échap, elle ne s’écrit pas au démontage', async () => {
    await mount(<LiveCell initial={content()} />, 'A');
    await type(field(), 'Lyon');
    await act(async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => dropCell());
    expect(liveDb.rows[0].cells.n).toBe('Paris');
  });

  it('Échap rend la valeur d’avant la saisie, même déjà écrite par une purge', async () => {
    await mount(<LiveCell initial={content()} />, 'A');
    await type(field(), 'Lyon');
    // Synchronisation automatique, ligne voisine ouverte en volet : ce qui est tapé est écrit.
    await act(async () => flushPendingSaves());
    expect(liveDb.rows[0].cells.n).toBe('Lyon');
    await act(async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('.cell-input')).toBeNull();
    expect(liveDb.rows[0].cells.n).toBe('Paris');
  });
});

/** La page laisse la place à l'accueil ou à la bibliothèque, comme dans la coque (`App`). */
function Shell() {
  const view = useUiStore((s) => s.view);
  return view === 'page' ? <PageView /> : <p>accueil</p>;
}

describe('page démontée sans passer par `open` : accueil, bibliothèque, verrou du journal', () => {
  const sent = () => vi.mocked(demoBackend.updatePage).mock.calls;
  beforeEach(() => {
    vi.mocked(demoBackend.updatePage).mockClear();
    // jsdom n'a pas `matchMedia`, que lisent `showHome` et `showLibrary` (écran étroit).
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('cellule en saisie, puis l’accueil : écrite pendant le démontage', async () => {
    await mount(<Shell />, 'A');
    await until(() => host.querySelector('.database'), 'la base');
    await act(async () => useWorkspace.getState().open('A', 'r2'));
    await until(() => rowTitle('.row-page'), 'la ligne en pleine page');
    await click(host.querySelector('.row-page .row-prop .cell-text'));
    await type(host.querySelector<HTMLInputElement>('.row-page .cell-input')!, 'Lyon');
    // ⌘⇧H (raccourci `home`) : `PageView` est démontée, le champ n'a pas perdu le focus.
    await act(async () => useUiStore.getState().showHome());
    expect(host.querySelector('.row-page')).toBeNull();
    // Partie tout de suite, pas 500 ms plus tard par un minuteur réarmé après le démontage.
    expect(sent()).toHaveLength(1);
    await wait(120);
    expect(disk.A.content.rows[1].cells).toEqual({ t: 'Potager', n: 'Lyon' });
  });

  it('titre en saisie dans le volet, puis la page démontée et rechargée : ni retard ni copie', async () => {
    await mount(<Shell />, 'A');
    await until(() => host.querySelector('.database'), 'la base');
    await act(async () => useUiStore.getState().setOpenRow({ pageId: 'A', rowId: 'r1' }));
    await until(() => rowTitle('.row-drawer'), 'le volet');
    await type(rowTitle('.row-drawer')!, 'Lectures de vacances');
    await act(async () => useUiStore.getState().showLibrary());
    expect(sent()).toHaveLength(1);
    // Verrouillage du journal : tout est démonté, puis la page ouverte est rechargée (révision).
    // Une écriture partie après coup viserait une version dépassée et deviendrait une copie.
    await act(async () => useWorkspace.setState({ revisions: { A: 1 } }));
    await wait(700);
    expect(sent()).toHaveLength(1);
    expect(useToasts.getState().toasts).toEqual([]);
    expect(titles('A')).toEqual(['Lectures de vacances', 'Potager']);
  });
});
