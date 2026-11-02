import { afterEach, describe, expect, it, vi } from 'vitest';

const invokeConnector = vi.fn();
vi.mock('./connectors', () => ({
  connectorsAvailable: true,
  invokeConnector: (...args: unknown[]) => invokeConnector(...args),
  getConnectorConfig: vi.fn(),
  listConnectors: vi.fn(),
  setConnectorConfig: vi.fn(),
}));

const { fetchJiraIssue } = await import('./jira');

const issue = (key: string, siteId = 'acme') => ({ key, siteId, summary: key });

describe('tickets Jira regroupés', () => {
  afterEach(() => invokeConnector.mockReset());

  it('une requête par site pour les demandes du même instant', async () => {
    invokeConnector.mockImplementation((_id: string, _action: string, input: { keys: string[] }) =>
      Promise.resolve(input.keys.filter((k) => k !== 'PAY-404').map((k) => issue(k))),
    );
    const results = await Promise.allSettled([
      fetchJiraIssue('PAY-1', 'acme'),
      fetchJiraIssue('PAY-2', 'acme'),
      fetchJiraIssue('PAY-1', 'acme'),
      fetchJiraIssue('PAY-404', 'acme'),
      fetchJiraIssue('OPS-7', 'interne'),
    ]);
    expect(invokeConnector).toHaveBeenCalledTimes(2);
    expect(invokeConnector).toHaveBeenCalledWith('jira', 'get_issues', {
      keys: ['PAY-1', 'PAY-2', 'PAY-404'],
      siteId: 'acme',
    });
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
    const missing = results[3] as PromiseRejectedResult;
    // Même code que le connecteur du kit (`issueNotFound`), sujet : la clé.
    expect(missing.reason).toMatchObject({ code: 'connectorIssueNotFound', subject: 'PAY-404' });
  });

  it('une erreur de Jira est transmise à chaque demande', async () => {
    invokeConnector.mockRejectedValue(new Error('Jira injoignable'));
    const results = await Promise.allSettled([fetchJiraIssue('PAY-1'), fetchJiraIssue('PAY-2')]);
    expect(invokeConnector).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
  });
});
