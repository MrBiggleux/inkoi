// Pages touchées par #635 (#638) : la réparation se fait une fois, au passage de synchronisation,
// et le passage qui l'a faite le dit une fois, sans rien laisser à l'écran ensuite.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, syncStatus: vi.fn(), syncNow: vi.fn() },
  };
});

import { backend } from '@/lib/backend';
import type { SyncReport, SyncStatus } from '@/lib/sync';
import { useSync } from '@/store/sync';
import { useToasts } from '@/store/toasts';

const api = vi.mocked(backend);

const status: SyncStatus = {
  configured: true,
  unlocked: true,
  folder: '/coffre',
  deviceId: 'a'.repeat(32),
  deviceName: 'Appareil',
  auto: true,
  lastSync: null,
  lastError: null,
  lastReport: null,
  previousFolder: null,
};

const report = (extra: Partial<SyncReport> = {}): SyncReport => ({
  sent: 0,
  received: 0,
  deleted: 0,
  conflicts: [],
  changed: [],
  attachmentsSent: 0,
  attachmentsReceived: 0,
  attachmentsSetAside: 0,
  attachmentsUnremoved: 0,
  unreadable: 0,
  notDownloaded: 0,
  postponed: 0,
  newer: 0,
  docsSent: 0,
  docsReceived: 0,
  migrated: null,
  devices: [],
  unreadDevices: [],
  ...extra,
});

afterEach(() => {
  vi.clearAllMocks();
  useToasts.setState({ toasts: [] });
});

describe('réparation des pages touchées par #635 (#638)', () => {
  it('le passage qui répare le dit une fois ; les suivants ne disent rien', async () => {
    api.syncStatus.mockResolvedValue(status);
    useSync.setState({ status, phase: 'idle' });
    useToasts.setState({ toasts: [] });
    api.syncNow.mockResolvedValueOnce(report({ docsRepaired: 5, docsLeftAside: 1 }));
    await useSync.getState().run();
    const messages = useToasts.getState().toasts.map((t) => t.message);
    expect(messages).toEqual([
      '5 pages réparées : des modifications que l’éditeur ne montrait plus sont revenues. Une version d’avant chaque réparation est gardée.',
      '1 page n’a pas pu être réparée sans risque : elle est laissée telle quelle.',
    ]);
    // Un passage ordinaire : rien de plus.
    api.syncNow.mockResolvedValueOnce(report());
    await useSync.getState().run();
    expect(useToasts.getState().toasts.map((t) => t.message)).toEqual(messages);
  });
});
