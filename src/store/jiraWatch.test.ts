import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JiraIssue } from '@/lib/jira';

const settings = new Map<string, unknown>();
const notify = vi.fn();
const invokeConnector = vi.fn();

vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: (key: string) => Promise.resolve(settings.get(key) ?? null),
    setSetting: (key: string, value: unknown) => Promise.resolve(void settings.set(key, value)),
  },
  describeError: (e: unknown) => String(e),
}));
vi.mock('@/lib/notify', () => ({ notify: (...args: unknown[]) => notify(...args) }));
vi.mock('@/lib/connectors', () => ({
  connectorsAvailable: true,
  invokeConnector: (...args: unknown[]) => invokeConnector(...args),
  getConnectorConfig: vi.fn(),
  listConnectors: vi.fn(),
  setConnectorConfig: vi.fn(),
}));

const { useJira } = await import('@/lib/jira');
const { newAssignments, uniqueIssues, useJiraWatch } = await import('./jiraWatch');

const issue = (key: string, siteId = 'acme') =>
  ({ key, siteId, siteName: 'Acme', summary: `Ticket ${key}`, url: '' }) as JiraIssue;

/** Réponses du connecteur : tickets assignés et mentions de l'interrogation en cours. */
let assigned: JiraIssue[] = [];
let mentioned: JiraIssue[] = [];

describe('suivi Jira', () => {
  beforeEach(async () => {
    settings.clear();
    notify.mockReset();
    invokeConnector.mockReset();
    invokeConnector.mockImplementation((_id: string, action: string) =>
      Promise.resolve(action === 'query' ? { issues: assigned, truncated: false } : mentioned),
    );
    useJira.setState({
      enabled: true,
      loaded: true,
      sites: [
        {
          id: 'acme',
          name: 'Acme',
          baseUrl: '',
          deployment: 'cloud',
          auth: { type: 'basic', username: 'a', token: '' },
        },
        { id: 'public', name: 'Public', baseUrl: '', deployment: 'server', auth: { type: 'none' } },
      ],
    });
    await useJiraWatch.getState().load();
  });

  it('premier passage : aucune notification pour les tickets déjà assignés', () => {
    expect(newAssignments(undefined, [issue('PAY-1')])).toEqual([]);
    expect(newAssignments(['PAY-1'], [issue('PAY-1'), issue('PAY-2')]).map((i) => i.key)).toEqual([
      'PAY-2',
    ]);
  });

  it('une requête par site avec compte, puis une notification par nouvelle assignation', async () => {
    assigned = [issue('PAY-1')];
    await useJiraWatch.getState().check();
    expect(notify).not.toHaveBeenCalled();
    // Le site public (anonyme) n'est jamais interrogé.
    expect(invokeConnector.mock.calls.every(([, , input]) => input.siteId === 'acme')).toBe(true);
    expect(invokeConnector.mock.calls.filter(([, action]) => action === 'query')).toHaveLength(1);

    assigned = [issue('PAY-1'), issue('PAY-2')];
    await useJiraWatch.getState().check();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toContain('PAY-2');

    // Relancement de l'application : l'état connu est relu, rien ne sonne à nouveau.
    await useJiraWatch.getState().load();
    await useJiraWatch.getState().check();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('mentions sans doublon, masquées jusqu’à ce qu’elles quittent « En cours »', async () => {
    expect(uniqueIssues([issue('PAY-1'), issue('PAY-1'), issue('PAY-1', 'autre')])).toHaveLength(2);
    mentioned = [issue('PAY-7'), issue('PAY-7'), issue('PAY-8')];
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().mentions.map((i) => i.key)).toEqual(['PAY-7', 'PAY-8']);

    await useJiraWatch.getState().hide(issue('PAY-7'));
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().hidden).toEqual(['acme:PAY-7']);

    // PAY-7 n'est plus en cours : sa tâche disparaît, et son masquage est oublié.
    mentioned = [issue('PAY-8')];
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().mentions.map((i) => i.key)).toEqual(['PAY-8']);
    expect(useJiraWatch.getState().hidden).toEqual([]);
  });

  it('mentions désactivées : aucune requête de mentions', async () => {
    await useJiraWatch.getState().saveSettings({ mentions: false });
    await useJiraWatch.getState().check();
    expect(invokeConnector.mock.calls.some(([, action]) => action === 'mentions')).toBe(false);
  });
});
