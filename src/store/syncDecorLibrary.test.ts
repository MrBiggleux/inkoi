// « Mes images » entre appareils (#665) : un passage qui a changé la bibliothèque la fait relire,
// et seulement celui-là.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      syncStatus: vi.fn(),
      syncNow: vi.fn(),
      getSetting: vi.fn(),
    },
  };
});

import { backend } from '@/lib/backend';
import type { SyncReport, SyncStatus } from '@/lib/sync';
import { useDecorLibrary } from '@/store/decorLibrary';
import { useSync } from '@/store/sync';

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

const image = (id: string) => ({ id, name: id, kind: 'png' as const, collection: 'Stickers' });

afterEach(() => {
  vi.clearAllMocks();
});

describe('bibliothèque des décors reçue d’un autre appareil (#665)', () => {
  it('se relit après un passage qui l’a changée, pas après les autres', async () => {
    api.syncStatus.mockResolvedValue(status);
    useSync.setState({ status, phase: 'idle' });
    useDecorLibrary.setState({ images: [image('ici.png')], loaded: true });
    let stored = [image('ici.png')];
    api.getSetting.mockImplementation(async () => stored as never);

    // Un passage ordinaire : la liste n'est pas relue.
    api.syncNow.mockResolvedValueOnce(report());
    await useSync.getState().run();
    expect(api.getSetting).not.toHaveBeenCalledWith('decor.library');

    // La collection d'un autre appareil arrive.
    stored = [image('ici.png'), image('distante.png')];
    api.syncNow.mockResolvedValueOnce(report({ decorLibraryChanged: true }));
    await useSync.getState().run();
    await vi.waitFor(() =>
      expect(useDecorLibrary.getState().images.map((i) => i.id)).toEqual([
        'ici.png',
        'distante.png',
      ]),
    );
  });

  it('ne lit rien si le sélecteur n’a jamais ouvert la bibliothèque', async () => {
    api.syncStatus.mockResolvedValue(status);
    useSync.setState({ status, phase: 'idle' });
    useDecorLibrary.setState({ images: [], loaded: false });
    api.syncNow.mockResolvedValueOnce(report({ decorLibraryChanged: true }));
    await useSync.getState().run();
    expect(api.getSetting).not.toHaveBeenCalledWith('decor.library');
    expect(useDecorLibrary.getState().loaded).toBe(false);
  });
});
