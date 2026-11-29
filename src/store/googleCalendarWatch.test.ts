import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleCalendarConfig } from '@/lib/googleCalendar';

const settings = new Map<string, unknown>();
const invokeConnector = vi.fn();
const getConnectorConfig = vi.fn();
const toast = vi.fn();

vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: (key: string) => Promise.resolve(settings.get(key) ?? null),
    setSetting: (key: string, value: unknown) => Promise.resolve(void settings.set(key, value)),
  },
  describeError: (e: unknown) => String(e),
}));
vi.mock('@/lib/connectors', () => ({
  connectorsAvailable: true,
  invokeConnector: (...args: unknown[]) => invokeConnector(...args),
  getConnectorConfig: (...args: unknown[]) => getConnectorConfig(...args),
  listConnectors: () => Promise.resolve([{ id: 'google-calendar', enabled: true }]),
  setConnectorConfig: vi.fn(),
}));

vi.mock('./toasts', () => ({ toast: (...args: unknown[]) => toast(...args) }));

const { useGoogleCalendar } = await import('@/lib/googleCalendar');
const { useGoogleCalendarWatch } = await import('./googleCalendarWatch');

const connected: GoogleCalendarConfig = {
  client: { id: '1-a.apps.googleusercontent.com', secret: '' },
  accounts: [
    { id: 'account-1', email: 'moi@gmail.com', hasToken: true, calendars: [] },
    { id: 'account-2', email: 'travail@gmail.com', hasToken: true, calendars: [] },
  ],
  feeds: [],
  connected: true,
};

/** Les mêmes réglages, l'accès du second compte retiré chez Google. */
const secondRevoked: GoogleCalendarConfig = {
  ...connected,
  accounts: connected.accounts.map((a) => (a.id === 'account-2' ? { ...a, hasToken: false } : a)),
};

describe('synchronisation de Google Agenda', () => {
  beforeEach(async () => {
    settings.clear();
    invokeConnector.mockReset();
    getConnectorConfig.mockReset();
    toast.mockReset();
    getConnectorConfig.mockResolvedValue(connected);
    useGoogleCalendarWatch.setState({ syncing: false, error: null, version: 0, lastAttempt: null });
    await useGoogleCalendar.getState().load();
    await useGoogleCalendarWatch.getState().load();
  });

  it('réglages par défaut : toutes les 15 minutes', () => {
    expect(useGoogleCalendarWatch.getState().settings).toEqual({
      enabled: true,
      intervalMinutes: 15,
      reminders: true,
      agenda: true,
    });
  });

  it('une synchronisation relance la lecture des vues', async () => {
    invokeConnector.mockResolvedValue({
      lastSync: '2026-10-30T12:00:00Z',
      errors: [],
      connected: true,
      reconnect: [],
    });
    await useGoogleCalendarWatch.getState().sync();
    expect(invokeConnector).toHaveBeenCalledWith('google-calendar', 'sync', {});
    expect(useGoogleCalendarWatch.getState()).toMatchObject({
      lastSync: '2026-10-30T12:00:00Z',
      error: null,
      version: 1,
    });
    // Tout va bien : les réglages ne sont pas relus, aucun message.
    expect(getConnectorConfig).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });

  it('accès d’un compte retiré chez Google : ce compte est nommé, les autres restent', async () => {
    invokeConnector.mockResolvedValue({
      lastSync: null,
      errors: [
        { calendar: 'travail@gmail.com', accountId: 'account-2', message: 'reconnectez ce compte' },
      ],
      connected: true,
      reconnect: ['account-2'],
    });
    getConnectorConfig.mockResolvedValue(secondRevoked);
    await useGoogleCalendarWatch.getState().sync();
    expect(useGoogleCalendarWatch.getState().error).toBe(
      'travail@gmail.com : reconnectez ce compte',
    );
    // Les réglages relus montrent le compte « à reconnecter » ; l'autre est toujours connecté.
    const { config } = useGoogleCalendar.getState();
    expect(config.accounts.map((a) => a.hasToken)).toEqual([true, false]);
    expect(config.connected).toBe(true);
    // Un message dit lequel, une seule fois.
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toContain('travail@gmail.com');

    // Synchronisations suivantes : le compte est toujours à reconnecter, sans nouveau message.
    invokeConnector.mockResolvedValue({
      lastSync: '2026-10-30T12:15:00Z',
      errors: [],
      connected: true,
      reconnect: ['account-2'],
    });
    await useGoogleCalendarWatch.getState().sync();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(useGoogleCalendarWatch.getState().error).toBeNull();
  });

  it('comptes tous à reconnecter : le cache reste lisible', async () => {
    const none: GoogleCalendarConfig = {
      ...connected,
      accounts: connected.accounts.map((a) => ({ ...a, hasToken: false })),
      connected: false,
    };
    getConnectorConfig.mockResolvedValue(none);
    await useGoogleCalendar.getState().load();
    invokeConnector.mockResolvedValue({ events: [], lastSync: '2026-10-30T12:00:00Z' });
    await useGoogleCalendarWatch.getState().loadUpcoming();
    expect(invokeConnector).toHaveBeenCalledWith('google-calendar', 'events', expect.anything());
  });

  it('rien à lire : aucune requête', async () => {
    getConnectorConfig.mockResolvedValue({ ...connected, accounts: [], connected: false });
    await useGoogleCalendar.getState().load();
    await useGoogleCalendarWatch.getState().sync();
    expect(invokeConnector).not.toHaveBeenCalled();
  });
});
