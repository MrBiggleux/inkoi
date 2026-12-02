import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from './tokens';

/*
 * Import d'apparence (`packActions.ts`) : un thème seul est un choix explicite (`chooseTheme`),
 * et les thèmes d'un pack s'ajoutent à ceux du profil, lus d'abord.
 */
const settings = new Map<string, unknown>();
/** Réglages dont la lecture échoue. */
const unreadable = new Set<string>();
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  const engine = refusingEngine(settings);
  return {
    backend: {
      ...engine,
      getSetting: async (key: string) => {
        if (unreadable.has(key)) throw { code: 'unavailable' };
        return engine.getSetting(key);
      },
    },
  };
});
let picked: File | null = null;
const saveFile = vi.fn(async () => false);
vi.mock('@/lib/files', () => ({
  pickFile: async () => picked,
  saveFile: (...args: unknown[]) => saveFile(...(args as [])),
}));

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const { PRESETS } = await import('./tokens');
const { buildPack } = await import('./packs');
const preset = (id: string): Theme => ({ ...PRESETS.find((p) => p.id === id)! });

/** Nouveau lancement : magasin rechargé, réglages pas encore lus. */
async function fresh() {
  vi.resetModules();
  const { useThemeStore } = await import('@/store/theme');
  const { importAppearance, exportPack } = await import('./packActions');
  const { useToasts } = await import('@/store/toasts');
  const { t, describeError } = await import('@/i18n');
  const messages = () => useToasts.getState().toasts.map((m) => `${m.kind} : ${m.message}`);
  const refusal = `error : ${t('appearance.packs.errors.personalUnreadable')}`;
  /** Erreur réelle du moteur, telle que l'interface la décrit. */
  const engineError = `error : ${describeError({ code: 'unavailable' })}`;
  return { store: useThemeStore, importAppearance, exportPack, messages, refusal, engineError };
}

beforeEach(() => {
  settings.clear();
  unreadable.clear();
  saveFile.mockClear();
  localStorage.clear();
  settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
});

describe('import d’apparence', () => {
  it('thème seul, sombre, sous un système clair : appliqué, et le suivi du système s’arrête', async () => {
    settings.set('ui.theme', preset('pivoine'));
    const { store, importAppearance } = await fresh();
    await store.getState().load();
    expect(store.getState().followSystem).toBe(true);
    const theme = { ...preset('ardoise'), id: 'custom', name: 'Importé' };
    picked = new File([JSON.stringify(theme)], 'importe.inkoi-theme.json');
    await importAppearance();
    expect(store.getState()).toMatchObject({ theme: { name: 'Importé' }, followSystem: false });
    expect(settings.get('ui.followSystem')).toBe(false);
  });

  it('pack importé avant la lecture des réglages : ses thèmes s’ajoutent à ceux du profil', async () => {
    const mine: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [structuredClone(mine)]);
    const { store, importAppearance } = await fresh();
    expect(store.getState().loaded).toBe(false);
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    const bytes = buildPack({
      name: 'Pack',
      theme: shared,
      themes: [shared],
      looks: [],
      images: [],
    });
    picked = new File([bytes as Uint8Array<ArrayBuffer>], 'pack.inkoi-pack');
    await importAppearance();
    await vi.waitFor(() => expect((settings.get('ui.themes') as Theme[]).length).toBe(2));
    const list = settings.get('ui.themes') as Theme[];
    expect(list[0]).toMatchObject({ id: 'perso-1', name: 'Bureau' });
    expect(list[1]).toMatchObject({ name: 'Partagé', palette: 'nenuphar' });
    expect(store.getState().theme.id).toBe(list[1].id);
  });

  it('pack importé avec une liste de thèmes illisible : rien n’est importé, et c’est dit', async () => {
    const mine: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [structuredClone(mine)]);
    unreadable.add('ui.themes');
    const { store, importAppearance, messages, refusal } = await fresh();
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    const bytes = buildPack({
      name: 'Pack',
      theme: shared,
      themes: [shared],
      looks: [],
      images: [],
    });
    picked = new File([bytes as Uint8Array<ArrayBuffer>], 'pack.inkoi-pack');
    await importAppearance();
    expect(messages()).toEqual([refusal]);
    expect(settings.get('ui.themes')).toEqual([mine]);
    expect(store.getState().theme.id).toBe('pivoine');

    // Lisible ensuite : le même import passe.
    unreadable.clear();
    await importAppearance();
    await vi.waitFor(() => expect((settings.get('ui.themes') as Theme[]).length).toBe(2));
  });

  it('export avec une liste de thèmes illisible : pas de pack sans eux, et c’est dit', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [{ ...preset('brume'), id: 'perso-1', name: 'Bureau' }]);
    unreadable.add('ui.themes');
    const { store, exportPack, messages, refusal } = await fresh();
    await store
      .getState()
      .load()
      .catch(() => {});
    await exportPack();
    expect(saveFile).not.toHaveBeenCalled();
    expect(messages()).toEqual([refusal]);
  });

  it('lecture du thème en échec : import et export disent l’erreur réelle, pas la liste', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    unreadable.add('ui.theme');
    const { importAppearance, exportPack, messages, engineError } = await fresh();
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    const bytes = buildPack({
      name: 'Pack',
      theme: shared,
      themes: [shared],
      looks: [],
      images: [],
    });
    picked = new File([bytes as Uint8Array<ArrayBuffer>], 'pack.inkoi-pack');
    await importAppearance();
    await exportPack();
    expect(messages()).toEqual([engineError, engineError]);
    expect(settings.get('ui.themes')).toEqual([]);
    expect(saveFile).not.toHaveBeenCalled();
  });
});
