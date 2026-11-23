import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', () => ({ backend: { setSetting: async () => {} } }));
let reduced = false;
// `showLibrary` ferme les tiroirs d'un écran étroit : jsdom n'a pas `matchMedia`.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
vi.mock('@/lib/motion', () => ({ reducedMotion: () => reduced }));

const { startBookFlights, useFlight } = await import('./flight');
const { useUiStore } = await import('./ui');
const { useWorkspace } = await import('./workspace');

const summary = (id: string, kind: 'notebook' | 'folder') => ({
  id,
  parentId: null,
  title: id,
  icon: null,
  kind,
  position: 0,
  updatedAt: '2026-11-17',
  spaceId: 'personal',
});

let stop: () => void;
beforeEach(() => {
  reduced = false;
  useFlight.setState({ flight: null });
  useUiStore.setState({ view: 'library' });
  useWorkspace.setState({ pages: [summary('carnet', 'notebook'), summary('dossier', 'folder')] });
  document.body.innerHTML =
    '<button data-book-id="carnet"><span class="book-cover"></span></button>';
  stop = startBookFlights();
});
afterEach(() => stop());

describe('ouverture d’un carnet (#87)', () => {
  it('part de la couverture cliquée, encore à l’écran', () => {
    useWorkspace.getState().open('carnet');
    const flight = useFlight.getState().flight;
    expect(flight).toMatchObject({ id: 'carnet', dir: 'open' });
    expect(flight?.from).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('revient vers la bibliothèque, puis atterrit', () => {
    useWorkspace.getState().open('carnet');
    useUiStore.getState().showLibrary();
    const flight = useFlight.getState().flight!;
    expect(flight).toMatchObject({ id: 'carnet', dir: 'close', from: null });
    useFlight.getState().land(flight.key - 1);
    expect(useFlight.getState().flight).not.toBeNull();
    useFlight.getState().land(flight.key);
    expect(useFlight.getState().flight).toBeNull();
  });

  it('ne vole ni avec les animations coupées, ni pour un dossier, ni sans livre à l’écran', () => {
    reduced = true;
    useWorkspace.getState().open('carnet');
    expect(useFlight.getState().flight).toBeNull();
    reduced = false;
    useUiStore.getState().showLibrary();
    useWorkspace.getState().open('dossier');
    expect(useFlight.getState().flight).toBeNull();
    useUiStore.getState().showLibrary();
    document.body.innerHTML = '';
    useWorkspace.getState().open('carnet');
    expect(useFlight.getState().flight).toBeNull();
  });
});
