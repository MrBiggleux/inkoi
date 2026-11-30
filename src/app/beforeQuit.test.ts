// Avant de quitter : ce qui attend part, puis on attend que ce soit écrit.
import { describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let finish = () => {};
vi.mock('@/lib/hooks', () => ({ flushPendingSaves: () => calls.push('saisies et pages') }));
vi.mock('@/store/home', () => ({
  useHome: { getState: () => ({ flush: () => calls.push('accueil') }) },
}));
vi.mock('@/lib/backend/writesInFlight', () => ({
  writesSettled: () =>
    new Promise<void>((resolve) => {
      calls.push('attente des écritures');
      finish = resolve;
    }),
}));

const { prepareToQuit } = await import('./beforeQuit');

describe('prepareToQuit', () => {
  it('envoie les saisies, les pages et la taille en attente, puis attend leurs écritures', async () => {
    let done = false;
    const ready = prepareToQuit().then(() => (done = true));
    await Promise.resolve();
    expect(calls).toEqual(['saisies et pages', 'accueil', 'attente des écritures']);
    expect(done).toBe(false);
    finish();
    await ready;
    expect(done).toBe(true);
  });
});
