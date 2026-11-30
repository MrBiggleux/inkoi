import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tabKey } from '@/features/tabs/model';
import type { PageSummary } from '@/lib/types';

// Réglages en mémoire à la place du moteur.
const settings = new Map<string, unknown>();
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
  },
}));

// jsdom n'a pas `matchMedia`, que lisent l'Accueil et la Bibliothèque (écran étroit).
window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;

const { useWorkspace } = await import('./workspace');
const { useTabs, currentTabKey, pageViewStates } = await import('./tabs');
const { useUiStore } = await import('./ui');
const { useSpaces } = await import('./spaces');

const summary = (id: string): PageSummary =>
  ({ id, kind: 'document', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
/** Onglets en clair : `a` une page, `a/r` la ligne `r` de la base `a`, `*` un onglet épinglé. */
const ids = () => useTabs.getState().tabs.map((t) => (t.pinned ? `${tabKey(t)}*` : tabKey(t)));
const shown = () => currentTabKey();

beforeEach(() => {
  settings.clear();
  useTabs.setState({ tabs: [], closed: [], ready: false, fresh: false });
  useUiStore.setState({ view: 'page' });
  useWorkspace.setState({
    pages: ['a', 'b', 'c'].map(summary),
    currentId: 'b',
    currentRowId: null,
  });
});

describe('onglets enregistrés (#292)', () => {
  it('reprend les onglets au démarrage, sans les pages disparues, avec la page courante', async () => {
    settings.set('ui.tabs', { tabs: [{ pageId: 'a', pinned: true }, { pageId: 'zz' }] });
    await useTabs.getState().load();
    expect(ids()).toEqual(['a*', 'b']);
  });

  it('suit les ouvertures et ferme l’onglet d’une page supprimée', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('c');
    expect(ids()).toEqual(['b', 'c']);
    expect(useWorkspace.getState().currentId).toBe('c');
    useWorkspace.setState({ pages: ['a', 'b'].map(summary) });
    expect(ids()).toEqual(['b']);
  });

  it('fermer l’onglet actif affiche sa voisine, et se rouvre', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useTabs.getState().openInNewTab('c');
    expect(ids()).toEqual(['b', 'a', 'c']);
    useWorkspace.getState().open('a');
    useTabs.getState().close('a');
    expect(ids()).toEqual(['b', 'c']);
    expect(useWorkspace.getState().currentId).toBe('c');
    useTabs.getState().reopen();
    expect(ids()).toEqual(['b', 'c', 'a']);
    expect(useWorkspace.getState().currentId).toBe('a');
  });
});

describe('onglet d’une ligne de base (ADR 0021 §4)', () => {
  it('ouvre une ligne en pleine page dans l’onglet de sa base, et y revient', async () => {
    await useTabs.getState().load();
    useWorkspace.getState().open('b', 'r');
    expect(ids()).toEqual(['b/r']);
    expect(shown()).toBe('b/r');
    // Fil d'Ariane : la base, sans la ligne.
    useWorkspace.getState().open('b');
    expect(ids()).toEqual(['b']);
    expect(useWorkspace.getState().currentRowId).toBeNull();
  });

  it('ouvre une ligne dans un onglet à elle, que fermer celui de la base laisse ouvert', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('b', 'r');
    expect(ids()).toEqual(['b', 'b/r']);
    expect(shown()).toBe('b/r');
    useTabs.getState().close('b');
    expect(ids()).toEqual(['b/r']);
    // L'onglet affiché n'a pas bougé.
    expect(shown()).toBe('b/r');
    // Fermer l'onglet de la ligne affichée : la voisine, puis « Rouvrir » ramène la ligne.
    useTabs.getState().openInNewTab('a');
    useWorkspace.getState().open('b', 'r');
    useTabs.getState().close('b/r');
    expect(ids()).toEqual(['a']);
    expect(shown()).toBe('a');
    useTabs.getState().reopen();
    expect(ids()).toEqual(['a', 'b/r']);
    expect(shown()).toBe('b/r');
  });

  it('passe d’un onglet à l’autre, lignes comprises', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('b', 'r');
    useTabs.getState().openInNewTab('c');
    expect(ids()).toEqual(['b', 'b/r', 'c']);
    useTabs.getState().cycle(-1);
    expect(shown()).toBe('b/r');
    useTabs.getState().cycle(-1);
    expect(shown()).toBe('b');
  });

  it('se ferme avec sa base mise à la corbeille', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a', 'r');
    useWorkspace.getState().open('b');
    expect(ids()).toEqual(['b', 'a/r']);
    useWorkspace.setState({ pages: ['b', 'c'].map(summary) });
    expect(ids()).toEqual(['b']);
  });

  it('prend le libellé de sa ligne, et se ferme si elle n’existe plus', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('b', 'r');
    useTabs.getState().openInNewTab('b', 's');
    useWorkspace.getState().open('b');
    const rows: Record<string, { title: string; icon?: string }> = {
      r: { title: 'Potager', icon: '🌱' },
      s: { title: 'Courses' },
    };
    useTabs.getState().syncRows('b', (rowId) => rows[rowId] ?? null);
    expect(useTabs.getState().tabs).toEqual([
      { pageId: 'b' },
      { pageId: 'b', rowId: 'r', title: 'Potager', icon: '🌱' },
      { pageId: 'b', rowId: 's', title: 'Courses' },
    ]);
    delete rows.s;
    useTabs.getState().syncRows('b', (rowId) => rows[rowId] ?? null);
    expect(ids()).toEqual(['b', 'b/r']);
    expect(shown()).toBe('b');
  });

  it('un onglet de ligne renommé garde sa place notée ; celle d’une ligne disparue s’efface', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('b', 'r');
    useTabs.getState().syncRows('b', () => ({ title: 'Potager' }));
    useWorkspace.getState().open('b');
    pageViewStates.set('b/r', { scroll: 120 });
    // La ligne est renommée : son onglet change de libellé, pas de place.
    useTabs.getState().syncRows('b', () => ({ title: 'Potager d’été' }));
    expect(useTabs.getState().tabs[1]).toEqual({ pageId: 'b', rowId: 'r', title: 'Potager d’été' });
    expect(pageViewStates.get('b/r')).toEqual({ scroll: 120 });
    useTabs.getState().syncRows('b', () => null);
    expect(pageViewStates.has('b/r')).toBe(false);
  });

  it('la ligne affichée disparaît : sa base prend sa place, dans le même onglet', async () => {
    await useTabs.getState().load();
    useWorkspace.getState().open('b', 'r');
    useTabs.getState().openInNewTab('c');
    useWorkspace.getState().open('b', 'r');
    expect(ids()).toEqual(['b/r', 'c']);
    useTabs.getState().syncRows('b', () => null);
    expect(ids()).toEqual(['b', 'c']);
    expect(shown()).toBe('b');
  });

  it('la ligne affichée disparaît alors que sa base a déjà un onglet : c’est lui qui s’affiche', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('b', 'r');
    expect(ids()).toEqual(['b', 'b/r']);
    useTabs.getState().syncRows('b', () => null);
    expect(ids()).toEqual(['b']);
    expect(shown()).toBe('b');
  });

  it('se restaure au lancement, avec son libellé, la ligne affichée comprise', async () => {
    vi.useFakeTimers();
    try {
      await useTabs.getState().load();
      useTabs.getState().openInNewTab('b', 'r');
      useTabs.getState().syncRows('b', () => ({ title: 'Potager', icon: '🌱' }));
      vi.advanceTimersByTime(500);
      await Promise.resolve();
    } finally {
      vi.useRealTimers();
    }
    expect(settings.get('ui.tabs')).toEqual({
      tabs: [{ pageId: 'b' }, { pageId: 'b', rowId: 'r', title: 'Potager', icon: '🌱' }],
      active: { pageId: 'b', rowId: 'r' },
    });

    // Nouveau lancement : la dernière page est la base ; la ligne se lit dans les onglets.
    settings.set('ui.lastPage', 'b');
    useTabs.setState({ tabs: [], closed: [], ready: false, fresh: false });
    useUiStore.setState({ view: 'page' });
    const { readActiveRow } = await import('@/features/tabs/model');
    useWorkspace.setState({
      currentId: 'b',
      currentRowId: readActiveRow(settings.get('ui.tabs'), 'b'),
    });
    await useTabs.getState().load();
    expect(useTabs.getState().tabs).toEqual([
      { pageId: 'b' },
      { pageId: 'b', rowId: 'r', title: 'Potager', icon: '🌱' },
    ]);
    expect(shown()).toBe('b/r');
  });

  it('revenir sur l’onglet d’une page efface la ligne notée comme affichée', async () => {
    vi.useFakeTimers();
    try {
      await useTabs.getState().load();
      useTabs.getState().openInNewTab('b', 'r');
      vi.advanceTimersByTime(500);
      useWorkspace.getState().open('b');
      vi.advanceTimersByTime(500);
      await Promise.resolve();
    } finally {
      vi.useRealTimers();
    }
    expect(settings.get('ui.tabs')).toEqual({
      tabs: [{ pageId: 'b' }, { pageId: 'b', rowId: 'r' }],
    });
  });
});

describe('onglet neuf sur l’Accueil (« + », #518)', () => {
  it('montre l’Accueil ; la page ouverte ensuite prend un onglet de plus, au bout', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useWorkspace.getState().open('b');
    expect(ids()).toEqual(['b', 'a']);
    useTabs.getState().newTab();
    expect(useUiStore.getState().view).toBe('home');
    expect(useTabs.getState().fresh).toBe(true);
    // Un clic simple depuis l'Accueil : l'onglet neuf, et non celui de la page d'avant.
    useWorkspace.getState().open('c');
    expect(ids()).toEqual(['b', 'a', 'c']);
    expect(shown()).toBe('c');
    expect(useTabs.getState().fresh).toBe(false);
    // Rempli, il redevient un onglet comme les autres : la page suivante le remplace.
    useWorkspace.getState().open('a');
    useWorkspace.getState().open('b');
    expect(ids()).toEqual(['b', 'a', 'c']);
  });

  it('une page déjà ouverte dans un onglet : il est montré, l’onglet neuf disparaît', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useTabs.getState().newTab();
    useWorkspace.getState().open('b');
    expect(ids()).toEqual(['b', 'a']);
    expect(shown()).toBe('b');
    expect(useTabs.getState().fresh).toBe(false);
  });

  it('quitter l’Accueil le referme : la page suivante remplace l’onglet courant, comme avant', async () => {
    await useTabs.getState().load();
    useTabs.getState().newTab();
    useUiStore.getState().showLibrary();
    expect(useTabs.getState().fresh).toBe(false);
    useWorkspace.getState().open('c');
    expect(ids()).toEqual(['c']);
  });

  it('le fermer ramène la page de l’onglet courant', async () => {
    await useTabs.getState().load();
    useTabs.getState().newTab();
    useTabs.getState().closeFresh();
    expect(useTabs.getState().fresh).toBe(false);
    expect(useUiStore.getState().view).toBe('page');
    expect(shown()).toBe('b');
    expect(ids()).toEqual(['b']);
  });

  it('fermer l’onglet de la page courante depuis l’onglet neuf : on reste sur l’Accueil', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useTabs.getState().newTab();
    useTabs.getState().close('a');
    expect(useUiStore.getState().view).toBe('home');
    expect(useTabs.getState().fresh).toBe(true);
    expect(ids()).toEqual(['b']);
    // Sa voisine devient la page courante, que l'onglet neuf fermé ramènera.
    useTabs.getState().closeFresh();
    expect(useUiStore.getState().view).toBe('page');
    expect(shown()).toBe('b');
  });

  it('fermer l’onglet d’une page depuis l’Accueil ou la Bibliothèque n’en fait pas sortir', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useUiStore.getState().showLibrary();
    useTabs.getState().close('a');
    expect(useUiStore.getState().view).toBe('library');
    expect(shown()).toBe('b');
  });

  it('ouvert depuis l’Accueil ou la Bibliothèque, le fermer y ramène', async () => {
    await useTabs.getState().load();
    useUiStore.getState().showLibrary();
    useTabs.getState().newTab();
    expect(useUiStore.getState().view).toBe('home');
    useTabs.getState().closeFresh();
    expect(useUiStore.getState().view).toBe('library');
    useUiStore.getState().showHome();
    useTabs.getState().newTab();
    useTabs.getState().closeFresh();
    expect(useUiStore.getState().view).toBe('home');
    expect(useTabs.getState().fresh).toBe(false);
  });

  it('Rouvrir ou Ctrl + clic depuis l’onglet neuf : à droite de l’onglet courant, comme sans lui', async () => {
    useWorkspace.setState({ pages: ['a', 'b', 'c', 'd'].map(summary), currentId: 'd' });
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useTabs.getState().openInNewTab('b');
    useWorkspace.getState().open('d');
    useTabs.getState().close('a');
    useTabs.getState().newTab();
    useTabs.getState().reopen();
    expect(ids()).toEqual(['d', 'a', 'b']);
    useWorkspace.getState().open('d');
    useTabs.getState().newTab();
    useTabs.getState().openInNewTab('c');
    expect(ids()).toEqual(['d', 'c', 'a', 'b']);
  });

  it('Ctrl + Page suivante ou précédente depuis l’onglet neuf, le dernier de la rangée', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useTabs.getState().openInNewTab('c');
    useWorkspace.getState().open('a');
    useTabs.getState().newTab();
    useTabs.getState().cycle(1);
    expect(shown()).toBe('b');
    expect(useTabs.getState().fresh).toBe(false);
    useTabs.getState().newTab();
    useTabs.getState().cycle(-1);
    expect(shown()).toBe('c');
    expect(useUiStore.getState().view).toBe('page');
  });

  it('fermer l’onglet courant depuis la Bibliothèque ne change pas l’espace affiché', async () => {
    const spaced = (id: string, spaceId: string) => ({ ...summary(id), spaceId });
    useSpaces.setState({
      spaces: [{ id: 's1' }, { id: 's2' }] as ReturnType<typeof useSpaces.getState>['spaces'],
      current: 's1',
    });
    useWorkspace.setState({ pages: [spaced('b', 's1'), spaced('a', 's2')], currentId: 'b' });
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useWorkspace.getState().open('b');
    expect(useSpaces.getState().current).toBe('s1');
    useUiStore.getState().showLibrary();
    // Sa voisine, dans l'autre espace, devient la page courante, sans s'afficher.
    useTabs.getState().close('b');
    expect(shown()).toBe('a');
    expect(useUiStore.getState().view).toBe('library');
    expect(useSpaces.getState().current).toBe('s1');
    // Ouverte pour de bon, elle emmène l'arbre dans son espace, comme avant.
    useWorkspace.getState().open('a');
    expect(useSpaces.getState().current).toBe('s2');
  });

  it('le fermer passe par l’action de la vue d’origine : ses effets suivent', async () => {
    await useTabs.getState().load();
    useUiStore.getState().showLibrary();
    useTabs.getState().newTab();
    // La palette ouverte entre-temps : `showLibrary` la ferme, une vue posée à la main non.
    useUiStore.setState({ paletteOpen: true });
    useTabs.getState().closeFresh();
    expect(useUiStore.getState().view).toBe('library');
    expect(useUiStore.getState().paletteOpen).toBe(false);
  });
});

describe('écriture retardée des onglets', () => {
  it('part sans attendre avant de changer de page ou de quitter (`flushPendingSaves`)', async () => {
    const { startPendingSaves } = await import('@/lib/hooks');
    await useTabs.getState().load();
    settings.clear();
    // Un onglet épinglé : la liste change sans changer de page (ouvrir une page viderait déjà
    // ce qui attend, `useWorkspace.open`).
    useTabs.setState({ tabs: useTabs.getState().tabs.map((tab) => ({ ...tab, pinned: true })) });
    expect(settings.has('ui.tabs')).toBe(false);
    await startPendingSaves().started;
    expect(settings.get('ui.tabs')).toMatchObject({ tabs: [{ pageId: 'b', pinned: true }] });
  });
});
