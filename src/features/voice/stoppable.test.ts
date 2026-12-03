import { expect, it, vi } from 'vitest';
import { orStopped } from './stoppable';

it('attente arrêtée : rejette avec `cancelled` ; menée à bout : n’écoute plus l’arrêt', async () => {
  const stop = new AbortController();
  const off = vi.spyOn(stop.signal, 'removeEventListener');
  await expect(orStopped(stop.signal, Promise.resolve('fini'))).resolves.toBe('fini');
  expect(off).toHaveBeenCalledWith('abort', expect.any(Function));
  const waiting = orStopped(stop.signal, new Promise(() => {}));
  stop.abort();
  await expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
  await expect(orStopped(stop.signal, Promise.resolve())).rejects.toMatchObject({
    code: 'cancelled',
  });
});
