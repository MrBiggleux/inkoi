// Avant de quitter, dans l'application : la page répond au cœur (`app_quit_ready`) une fois
// ce qui attendait envoyé, et même si l'envoi échoue (le cœur quitterait sinon au bout de son
// délai).
import { afterEach, describe, expect, it, vi } from 'vitest';

const listeners = new Map<string, () => void>();
const invoke = vi.fn(async (_command: string) => undefined);
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string) => invoke(command),
  convertFileSrc: (path: string) => path,
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    listeners.set(name, handler);
    return () => listeners.delete(name);
  },
}));

const { tauriBackend } = await import('./tauri');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  listeners.clear();
  invoke.mockClear();
});

describe('onBeforeQuit (Tauri)', () => {
  it('écoute `inkoi://before-quit`, envoie ce qui attend, puis répond', async () => {
    const order: string[] = [];
    let release = () => {};
    const handler = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            order.push('écrit');
            resolve();
          };
        }),
    );
    invoke.mockImplementation(async (command) => void order.push(command));
    const stop = tauriBackend.onBeforeQuit(handler);
    await settle();
    listeners.get('inkoi://before-quit')!();
    await settle();
    // Pas de réponse avant la fin des écritures.
    expect(order).toEqual([]);
    release();
    await settle();
    expect(order).toEqual(['écrit', 'app_quit_ready']);
    stop();
    expect(listeners.has('inkoi://before-quit')).toBe(false);
  });

  it('répond même si l’envoi échoue', async () => {
    tauriBackend.onBeforeQuit(() => Promise.reject(new Error('disque plein')));
    await settle();
    listeners.get('inkoi://before-quit')!();
    await settle();
    expect(invoke).toHaveBeenCalledWith('app_quit_ready');
  });

  it('arrêté avant d’être branché : n’écoute pas', async () => {
    tauriBackend.onBeforeQuit(async () => undefined)();
    await settle();
    expect(listeners.has('inkoi://before-quit')).toBe(false);
  });
});
