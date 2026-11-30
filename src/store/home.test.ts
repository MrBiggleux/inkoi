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

  it('une taille s’écrit après la dernière, une seule fois', () => {
    const { setSize } = useHome.getState();
    setSize('quote', { w: 2, h: 2 });
    vi.advanceTimersByTime(SIZE_SAVE_DELAY - 1);
    setSize('quote', { w: 3, h: 2 });
    vi.advanceTimersByTime(SIZE_SAVE_DELAY - 1);
    expect(writes).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[0][1]).toMatchObject({ sizes: { quote: { w: 3, h: 2 } } });
  });

  it('la même taille ne déclenche rien', () => {
    useHome.getState().setSize('quote', { w: 1, h: 2 });
    vi.advanceTimersByTime(SIZE_SAVE_DELAY);
    expect(writes).not.toHaveBeenCalled();
  });

  it('écrit aussitôt en quittant le mode Personnaliser ou la page', () => {
    useHome.getState().setSize('quote', { w: 2, h: 2 });
    useHome.getState().setEditing(false);
    expect(writes).toHaveBeenCalledTimes(1);
    useHome.getState().setSize('tasks', { w: 2, h: 2 });
    window.dispatchEvent(new Event('pagehide'));
    expect(writes).toHaveBeenCalledTimes(2);
    // Rien ne reste en attente.
    vi.advanceTimersByTime(SIZE_SAVE_DELAY);
    expect(writes).toHaveBeenCalledTimes(2);
  });
});
