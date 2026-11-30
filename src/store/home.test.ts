// Accueil : réglage `ui.home` (ordre, tailles), écritures regroupées et vidées à temps.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { SIZE_SAVE_DELAY, useHome } from './home';

let writes: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  writes = vi.spyOn(backend, 'setSetting').mockResolvedValue(undefined as never);
  useHome.setState({ startup: true, editing: true, widgets: ['quote', 'tasks'], sizes: {} });
});

afterEach(() => {
  // Une rafale ouverte se referme avant le test suivant (le magasin garde son minuteur).
  vi.advanceTimersByTime(SIZE_SAVE_DELAY * 3);
  useHome.getState().flush();
  writes.mockRestore();
  vi.useRealTimers();
});

describe('réglage de l’accueil', () => {
  it('retirer un widget retire sa taille, et écrit tout de suite', () => {
    useHome.setState({ sizes: { quote: { w: 2, h: 2 }, tasks: { w: 1, h: 3 } } });
    useHome.getState().setWidgets(['tasks']);
    expect(useHome.getState().sizes).toEqual({ tasks: { w: 1, h: 3 } });
    expect(writes).toHaveBeenCalledWith('ui.home', {
      startup: true,
      widgets: ['tasks'],
      sizes: { tasks: { w: 1, h: 3 } },
    });
  });

  it('la première taille s’écrit aussitôt, le reste d’une rafale une seule fois', () => {
    const { setSize } = useHome.getState();
    setSize('quote', { w: 2, h: 2 });
    expect(writes).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SIZE_SAVE_DELAY - 1);
    setSize('quote', { w: 3, h: 2 });
    setSize('quote', { w: 3, h: 3 });
    expect(writes).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(writes.mock.calls[1][1]).toMatchObject({ sizes: { quote: { w: 3, h: 3 } } });
    // La rafale finie, plus rien ne part ; une nouvelle taille repart aussitôt.
    vi.advanceTimersByTime(SIZE_SAVE_DELAY * 3);
    expect(writes).toHaveBeenCalledTimes(2);
    setSize('quote', { w: 1, h: 2 });
    expect(writes).toHaveBeenCalledTimes(3);
  });

  it('la même taille ne déclenche rien', () => {
    useHome.getState().setSize('quote', { w: 1, h: 2 });
    vi.advanceTimersByTime(SIZE_SAVE_DELAY);
    expect(writes).not.toHaveBeenCalled();
  });

  it('ce qui attend part aussitôt : mode Personnaliser quitté, fenêtre cachée, page fermée', () => {
    const { setSize } = useHome.getState();
    const burst = (w: number) => {
      setSize('quote', { w, h: 2 });
      setSize('quote', { w, h: 3 });
    };
    const leaves: [string, () => void][] = [
      ['setEditing', () => useHome.getState().setEditing(false)],
      [
        'visibilitychange',
        () => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'hidden',
          });
          document.dispatchEvent(new Event('visibilitychange'));
          delete (document as { visibilityState?: string }).visibilityState;
        },
      ],
      ['beforeunload', () => window.dispatchEvent(new Event('beforeunload'))],
      ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    ];
    leaves.forEach(([name, leave], i) => {
      writes.mockClear();
      vi.advanceTimersByTime(SIZE_SAVE_DELAY * 3);
      burst(i + 2);
      expect(writes, name).toHaveBeenCalledTimes(1);
      leave();
      expect(writes, name).toHaveBeenCalledTimes(2);
      expect(writes.mock.calls[1][1], name).toMatchObject({ sizes: { quote: { w: i + 2, h: 3 } } });
    });
    // La fenêtre qui redevient visible n'écrit rien de plus.
    writes.mockClear();
    vi.advanceTimersByTime(SIZE_SAVE_DELAY * 3);
    burst(9);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(writes).toHaveBeenCalledTimes(1);
    useHome.getState().flush();
    // Rien ne reste en attente.
    writes.mockClear();
    vi.advanceTimersByTime(SIZE_SAVE_DELAY * 3);
    expect(writes).not.toHaveBeenCalled();
  });
});

describe('vidage avant de quitter', () => {
  it('rend la fin de l’écriture en attente', async () => {
    let finish = () => {};
    writes.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)) as never);
    const { setSize } = useHome.getState();
    setSize('quote', { w: 2, h: 2 });
    setSize('quote', { w: 3, h: 2 });
    let done = false;
    const flushed = useHome
      .getState()
      .flush()
      .then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    finish();
    await flushed;
    expect(done).toBe(true);
  });
});
