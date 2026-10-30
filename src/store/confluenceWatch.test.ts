import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfluenceChange, ConfluencePage } from '@/lib/confluence';

const settings = new Map<string, unknown>();
const notify = vi.fn();
const invokeConnector = vi.fn();
const askConfirm = vi.fn();

vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: (key: string) => Promise.resolve(settings.get(key) ?? null),
    setSetting: (key: string, value: unknown) => Promise.resolve(void settings.set(key, value)),
  },
  describeError: (e: unknown) => String(e),
}));
vi.mock('@/lib/notify', () => ({ notify: (...args: unknown[]) => notify(...args) }));
vi.mock('@/bestiaire/confirm', () => ({ askConfirm: (...args: unknown[]) => askConfirm(...args) }));
vi.mock('@/lib/connectors', () => ({
  connectorsAvailable: true,
  invokeConnector: (...args: unknown[]) => invokeConnector(...args),
  getConnectorConfig: vi.fn(),
  listConnectors: vi.fn(),
  setConnectorConfig: vi.fn(),
}));

const { useConfluence } = await import('@/lib/confluence');
const { changedByOthers, sinceDate, useConfluenceWatch } = await import('./confluenceWatch');

const page = (id: string, version: number, extra: Partial<ConfluenceChange> = {}) =>
  ({
    id,
    siteId: 'acme',
    siteName: 'Acme',
    title: `Page ${id}`,
    url: `https://acme.atlassian.net/wiki/spaces/DOC/pages/${id}`,
    kind: 'page',
    space: null,
    author: 'Léa Dubois',
    modified: null,
    version,
    byMe: false,
    ...extra,
  }) as ConfluenceChange;

/** Réponse du connecteur à l'interrogation en cours. */
let current: ConfluenceChange[] = [];

describe('suivi Confluence', () => {
  beforeEach(async () => {
    settings.clear();
    notify.mockReset();
    askConfirm.mockReset();
    invokeConnector.mockReset();
    invokeConnector.mockImplementation((_id: string, action: string) =>
      Promise.resolve(action === 'changes' ? current : { watching: action === 'watch' }),
    );
    useConfluence.setState({
      enabled: true,
      loaded: true,
      sites: [
        {
          id: 'acme',
          name: 'Acme',
          baseUrl: 'https://acme.atlassian.net',
          deployment: 'cloud',
          auth: { type: 'basic', username: 'moi', token: '' },
        },
      ],
    });
    await useConfluenceWatch.getState().load();
  });

  it('aucune notification pour les modifications antérieures au suivi', async () => {
    await useConfluenceWatch.getState().follow(page('1', 5) as ConfluencePage);
    current = [page('1', 5)];
    await useConfluenceWatch.getState().check();
    expect(notify).not.toHaveBeenCalled();
  });

  it('une modification par quelqu’un d’autre est notifiée une fois, avec auteur et version', async () => {
    await useConfluenceWatch.getState().follow(page('1', 5) as ConfluencePage);
    current = [page('1', 6)];
    await useConfluenceWatch.getState().check();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'Page Confluence modifiée : Page 1',
      'par Léa Dubois · version 6 · Acme',
    );
    await useConfluenceWatch.getState().check();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(useConfluenceWatch.getState().pages[0].version).toBe(6);
  });

  it('mes propres modifications sont ignorées, mais leur version est retenue', async () => {
    await useConfluenceWatch.getState().follow(page('1', 5) as ConfluencePage);
    current = [page('1', 6, { byMe: true })];
    await useConfluenceWatch.getState().check();
    expect(notify).not.toHaveBeenCalled();
    expect(useConfluenceWatch.getState().pages[0].version).toBe(6);
  });

  it('une seule requête par interrogation, quel que soit le nombre de pages suivies', async () => {
    for (let i = 1; i <= 40; i++)
      await useConfluenceWatch.getState().follow(page(String(i), 1) as ConfluencePage);
    current = [];
    await useConfluenceWatch.getState().check();
    const calls = invokeConnector.mock.calls.filter(([, action]) => action === 'changes');
    expect(calls).toHaveLength(1);
    expect((calls[0][2] as { ids: string[] }).ids).toHaveLength(40);
  });

  it('suivre dans Confluence demande une confirmation ; refusée, rien n’est écrit', async () => {
    askConfirm.mockResolvedValueOnce(false);
    expect(
      await useConfluenceWatch.getState().follow(page('1', 1) as ConfluencePage, { remote: true }),
    ).toBe(false);
    expect(invokeConnector).not.toHaveBeenCalled();
    expect(useConfluenceWatch.getState().pages).toEqual([]);

    askConfirm.mockResolvedValueOnce(true);
    await useConfluenceWatch.getState().follow(page('1', 1) as ConfluencePage, { remote: true });
    expect(invokeConnector).toHaveBeenCalledWith('confluence', 'watch', {
      id: '1',
      siteId: 'acme',
    });
    expect(useConfluenceWatch.getState().pages[0].remote).toBe(true);

    // Arrêter : « Seulement dans Notylus » ne touche pas à Confluence.
    askConfirm.mockResolvedValueOnce(false);
    await useConfluenceWatch.getState().unfollow(useConfluenceWatch.getState().pages[0]);
    expect(invokeConnector).not.toHaveBeenCalledWith('confluence', 'unwatch', expect.anything());
    expect(useConfluenceWatch.getState().pages).toEqual([]);
  });

  it('fonctions pures : comparaison et date passée à CQL', () => {
    const followed = [{ ...page('1', 3), remote: false, followedAt: 0 }];
    expect(changedByOthers(followed, [page('1', 4)])).toHaveLength(1);
    expect(changedByOthers(followed, [page('1', 3)])).toEqual([]);
    expect(changedByOthers(followed, [page('2', 9)])).toEqual([]);
    const noon = new Date(2026, 9, 30, 12).getTime();
    expect(sinceDate({ pages: [], lastCheck: noon })).toBe('2026-10-29');
    expect(sinceDate({ pages: [], lastCheck: null })).toBeNull();
  });
});
