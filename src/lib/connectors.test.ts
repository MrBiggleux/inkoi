import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError } from './backend/errors';

const invoke = vi.fn();
vi.mock('./backend', () => ({ backend: { invokeConnector: (...a: unknown[]) => invoke(...a) } }));
const { invokeConnector } = await import('./connectors');

describe('lectures des connecteurs', () => {
  beforeEach(() => {
    invoke.mockReset();
    vi.useFakeTimers();
  });

  it('relancées après une erreur passagère', async () => {
    invoke.mockRejectedValueOnce(new BackendError('network')).mockResolvedValueOnce(['ok']);
    const result = invokeConnector('jira', 'get_issues', {});
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual(['ok']);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('jamais pour une écriture ni pour une erreur durable', async () => {
    invoke.mockRejectedValue(new BackendError('network'));
    await expect(invokeConnector('confluence', 'watch', {})).rejects.toThrow();
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockReset().mockRejectedValue(new BackendError('connectorTokenRejected'));
    await expect(invokeConnector('jira', 'get_issues', {})).rejects.toThrow();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('abandonne après deux nouvelles tentatives', async () => {
    invoke.mockRejectedValue(new BackendError('timeout'));
    const result = invokeConnector('jira', 'search', {});
    const settled = expect(result).rejects.toThrow();
    await vi.runAllTimersAsync();
    await settled;
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});
