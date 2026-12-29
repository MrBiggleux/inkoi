import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateInfo } from '@/lib/updates';

const settings = new Map<string, unknown>();
const engine = {
  info: null as UpdateInfo | null,
  downloadError: null as unknown,
  installed: 0,
};
vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
    checkUpdate: async () => engine.info,
    async downloadUpdate(_version: string, onProgress: (received: number, total: number) => void) {
      onProgress(50, 100);
      if (engine.downloadError) throw engine.downloadError;
      onProgress(100, 100);
    },
    installUpdate: async () => {
      engine.installed++;
      return 'restarting';
    },
    openUrl: vi.fn(async () => {}),
  },
}));

const { useUpdates } = await import('./updates');
const { backend } = await import('@/lib/backend');

const info = (patch: Partial<UpdateInfo> = {}): UpdateInfo => ({
  current: '0.1.0',
  version: '0.2.0',
  date: '2026-11-17',
  notes: '### ✨ Nouveautés\n\n* mises à jour',
  prerelease: false,
  file: { name: 'Inkoi_0.2.0_x64-setup.exe', size: 100 },
  installs: true,
  pageUrl: 'https://github.com/MrBiggleux/inkoi/releases/tag/v0.2.0',
  ...patch,
});

beforeEach(() => {
  settings.clear();
  engine.info = null;
  engine.downloadError = null;
  engine.installed = 0;
  useUpdates.setState({
    loaded: false,
    auto: true,
    prerelease: false,
    skipped: null,
    info: null,
    checked: false,
    phase: 'idle',
    progress: 0,
    error: null,
  });
});

describe('mises à jour (#72)', () => {
  it('à jour : rien à signaler', async () => {
    await useUpdates.getState().check();
    expect(useUpdates.getState()).toMatchObject({ info: null, checked: true, error: null });
  });

  it('télécharge, vérifie puis installe la version trouvée', async () => {
    engine.info = info();
    await useUpdates.getState().check();
    expect(useUpdates.getState().info?.version).toBe('0.2.0');
    await useUpdates.getState().install();
    expect(engine.installed).toBe(1);
    expect(useUpdates.getState()).toMatchObject({ phase: 'restarting', progress: 1 });
  });

  it('signature refusée : rien n’est installé, l’erreur est gardée', async () => {
    engine.info = info();
    engine.downloadError = { code: 'updateSignature', detail: 'signature invalide' };
    await useUpdates.getState().check();
    await useUpdates.getState().install();
    expect(engine.installed).toBe(0);
    expect(useUpdates.getState()).toMatchObject({
      phase: 'idle',
      error: { code: 'updateSignature' },
    });
  });

  it('sans installateur vérifiable : la page de la version', async () => {
    engine.info = info({ file: null, installs: false });
    await useUpdates.getState().check();
    await useUpdates.getState().install();
    expect(backend.openUrl).toHaveBeenCalledWith(
      'https://github.com/MrBiggleux/inkoi/releases/tag/v0.2.0',
    );
    expect(engine.installed).toBe(0);
  });

  it('version ignorée et réglages enregistrés dans `ui.updates`', async () => {
    engine.info = info();
    await useUpdates.getState().check();
    useUpdates.getState().skip();
    expect(settings.get('ui.updates')).toEqual({ auto: true, prerelease: false, skipped: '0.2.0' });
    // La pastille ne la signale plus.
    const state = useUpdates.getState();
    expect(state.info && state.info.version !== state.skipped).toBe(false);
    useUpdates.getState().set({ auto: false });
    expect(settings.get('ui.updates')).toMatchObject({ auto: false });
  });

  it('relit les réglages enregistrés', async () => {
    settings.set('ui.updates', { auto: false, prerelease: true, skipped: '0.3.0' });
    await useUpdates.getState().load();
    expect(useUpdates.getState()).toMatchObject({
      auto: false,
      prerelease: true,
      skipped: '0.3.0',
    });
  });
});
