import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleCalendarConfig } from '@/lib/googleCalendar';

const settings = new Map<string, unknown>();
const invokeConnector = vi.fn();
const getConnectorConfig = vi.fn();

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

const { useGoogleCalendar } = await import('@/lib/googleCalendar');
const { useGoogleCalendarWatch } = await import('./googleCalendarWatch');

const connected: GoogleCalendarConfig = {
  client: { id: '1-a.apps.googleusercontent.com', secret: '' },
  account: { email: 'moi@gmail.com', hasToken: true },
  calendars: [],
  feeds: [],
  connected: true,
};

describe('synchronisation de Google Agenda', () => {
  beforeEach(async () => {
    settings.clear();
    invokeConnector.mockReset();
    getConnectorConfig.mockReset();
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
    });
    await useGoogleCalendarWatch.getState().sync();
    expect(invokeConnector).toHaveBeenCalledWith('google-calendar', 'sync', {});
    expect(useGoogleCalendarWatch.getState()).toMatchObject({
      lastSync: '2026-10-30T12:00:00Z',
      error: null,
      version: 1,
    });
  });

  it('accès retiré chez Google : erreur affichée et réglages relus', async () => {
    invokeConnector.mockResolvedValue({
      lastSync: null,
      errors: [{ calendar: 'Moi', message: 'reconnectez votre compte' }],
      connected: false,
    });
    getConnectorConfig.mockResolvedValue({ ...connected, account: null, connected: false });
    await useGoogleCalendarWatch.getState().sync();
    expect(useGoogleCalendarWatch.getState().error).toBe('Moi : reconnectez votre compte');
    expect(useGoogleCalendar.getState().config.connected).toBe(false);
  });

  it('rien à lire : aucune requête', async () => {
    getConnectorConfig.mockResolvedValue({ ...connected, account: null, connected: false });
    await useGoogleCalendar.getState().load();
    await useGoogleCalendarWatch.getState().sync();
    expect(invokeConnector).not.toHaveBeenCalled();
  });
});
