import { describe, expect, it, vi } from 'vitest';

const getSetting = vi.fn();
vi.mock('@/lib/backend', () => ({ backend: { getSetting: (k: string) => getSetting(k) } }));
const { useAi } = await import('./ai');

describe('réglage de l’IA au démarrage', () => {
  it('une lecture qui échoue est refaite, sans conclure « désactivée »', async () => {
    vi.useFakeTimers();
    getSetting
      .mockRejectedValueOnce(new Error('moteur occupé'))
      .mockResolvedValueOnce({ provider: 'copilot' });
    const done = useAi.getState().load();
    expect(useAi.getState().config).toBeUndefined();
    await vi.runAllTimersAsync();
    await done;
    expect(useAi.getState().config).toEqual({ provider: 'copilot' });
    vi.useRealTimers();
  });
});
