import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleCalendarConfig } from './googleCalendar';

const invokeConnector = vi.fn();
const getConnectorConfig = vi.fn();

vi.mock('./connectors', () => ({
  connectorsAvailable: true,
  invokeConnector: (...args: unknown[]) => invokeConnector(...args),
  getConnectorConfig: (...args: unknown[]) => getConnectorConfig(...args),
  listConnectors: () => Promise.resolve([{ id: 'google-calendar', enabled: true }]),
  setConnectorConfig: vi.fn(),
}));

const { useGoogleCalendar } = await import('./googleCalendar');

const one: GoogleCalendarConfig = {
  client: { id: '1-a.apps.googleusercontent.com', secret: '' },
  accounts: [{ id: 'account-1', email: 'moi@gmail.com', hasToken: true, calendars: [] }],
  feeds: [],
  connected: true,
};

const two: GoogleCalendarConfig = {
  ...one,
  accounts: [
    ...one.accounts,
    { id: 'account-2', email: 'travail@gmail.com', hasToken: true, calendars: [] },
  ],
};

describe('comptes Google Agenda (magasin)', () => {
  beforeEach(async () => {
    invokeConnector.mockReset();
    getConnectorConfig.mockReset();
    getConnectorConfig.mockResolvedValue(two);
    await useGoogleCalendar.getState().load();
  });

  it('la déconnexion dit ce qu’il en est chez Google', async () => {
    const { disconnect } = useGoogleCalendar.getState();
    invokeConnector.mockResolvedValueOnce({ ...one, revoked: true });
    expect(await disconnect('account-2')).toBe('revoked');
    expect(invokeConnector).toHaveBeenCalledWith('google-calendar', 'disconnect', {
      accountId: 'account-2',
    });
    expect(useGoogleCalendar.getState().config.accounts).toHaveLength(1);

    invokeConnector.mockResolvedValueOnce({ ...one, revoked: false, notRevoked: 'unreachable' });
    expect(await disconnect('account-2')).toBe('unreachable');
    // Jeton illisible au trousseau : rien n'a pu être révoqué, et l'interface le saura.
    invokeConnector.mockResolvedValueOnce({ ...one, revoked: false, notRevoked: 'noToken' });
    expect(await disconnect('account-2')).toBe('noToken');
    // Cœur d'une version précédente : `revoked: false` seul valait « Google injoignable ».
    invokeConnector.mockResolvedValueOnce({ ...one, revoked: false });
    expect(await disconnect('account-2')).toBe('unreachable');
  });

  it('connexion non enregistrée (trousseau) : l’erreur remonte, la liste dit ce qui est', async () => {
    getConnectorConfig.mockResolvedValue(one);
    await useGoogleCalendar.getState().load();
    // Le compte est connecté pour la session, mais l'enregistrement a été refusé.
    const refused = Object.assign(new Error('keyringUnavailable'), { code: 'keyringUnavailable' });
    invokeConnector.mockRejectedValueOnce(refused);
    getConnectorConfig.mockResolvedValue(two);
    await expect(useGoogleCalendar.getState().connect()).rejects.toBe(refused);
    const state = useGoogleCalendar.getState();
    expect(state.connecting).toBe(false);
    expect(state.config.accounts.map((a) => a.id)).toEqual(['account-1', 'account-2']);

    // Connexion annulée : rien n'a changé, et un moteur injoignable ne masque pas l'erreur.
    const cancelled = new Error('connexion annulée');
    invokeConnector.mockRejectedValueOnce(cancelled);
    getConnectorConfig.mockRejectedValue(new Error('moteur injoignable'));
    await expect(useGoogleCalendar.getState().connect()).rejects.toBe(cancelled);
    expect(useGoogleCalendar.getState().config.accounts).toHaveLength(2);
  });
});
