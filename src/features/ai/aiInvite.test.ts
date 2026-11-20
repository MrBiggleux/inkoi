import { beforeEach, describe, expect, it, vi } from 'vitest';

const settings = new Map<string, unknown>();
const status = {
  installed: true,
  version: '1',
  auth: { source: 'login', login: 'x', detail: null },
};
vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
    aiCopilotStatus: async () => status,
  },
}));

const { inviteToAi } = await import('./aiInvite');
const { useToasts } = await import('@/store/toasts');
const { useAi } = await import('@/store/ai');

describe('invitation à l’IA', () => {
  beforeEach(() => {
    settings.clear();
    useToasts.setState({ toasts: [] });
    useAi.setState({ config: undefined });
  });

  it('une seule fois, quand Copilot est connecté et l’IA désactivée', async () => {
    await inviteToAi();
    expect(useToasts.getState().toasts).toHaveLength(1);
    expect(useToasts.getState().toasts[0].action).toBeDefined();
    await inviteToAi();
    expect(useToasts.getState().toasts).toHaveLength(1);
  });

  it('rien si un fournisseur est déjà choisi', async () => {
    settings.set('ai.provider', { provider: 'claude' });
    settings.set('ai', { provider: 'claude' });
    useAi.setState({ config: { provider: 'claude' } as never });
    const load = vi.spyOn(useAi.getState(), 'load').mockResolvedValue();
    await inviteToAi();
    expect(useToasts.getState().toasts).toHaveLength(0);
    load.mockRestore();
  });

  it('rien sans connexion de la CLI', async () => {
    const auth = status.auth;
    (status as { auth: unknown }).auth = null;
    await inviteToAi();
    expect(useToasts.getState().toasts).toHaveLength(0);
    (status as { auth: unknown }).auth = auth;
  });
});
