import { afterEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { warnAboutKeychain } from './keychainNotice';

afterEach(() => {
  vi.restoreAllMocks();
  useToasts.setState({ toasts: [] });
});

describe('trousseau au lancement', () => {
  it('ne dit rien quand tout va bien', async () => {
    vi.spyOn(backend, 'secretsStatus').mockResolvedValue({ unread: false, quarantine: null });
    await warnAboutKeychain();
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('nomme la copie de quarantaine et signale un refus, jusqu’à ce qu’on ferme', async () => {
    vi.useFakeTimers();
    vi.spyOn(backend, 'secretsStatus').mockResolvedValue({
      unread: true,
      quarantine: 'secrets.quarantaine.0123456789abcdef',
    });
    await warnAboutKeychain();
    vi.advanceTimersByTime(60_000);
    const messages = useToasts.getState().toasts.map((toast) => toast.message);
    vi.useRealTimers();
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('secrets.quarantaine.0123456789abcdef');
    expect(messages[1]).toContain('Trousseau du système refusé');
    expect(useToasts.getState().toasts.every((toast) => toast.kind === 'error')).toBe(true);
  });

  it('se tait si le moteur ne répond pas', async () => {
    vi.spyOn(backend, 'secretsStatus').mockRejectedValue(new Error('indisponible'));
    await warnAboutKeychain();
    expect(useToasts.getState().toasts).toEqual([]);
  });
});
