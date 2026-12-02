import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = new Map<string, unknown>();
vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
  },
}));

// jsdom n'a pas `matchMedia` : le système est en clair, sauf mention contraire.
let systemDark = false;
window.matchMedia = ((query: string) => ({
  matches: systemDark && query.includes('dark'),
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const { applyTheme, useThemeStore } = await import('./theme');
const { DEFAULT_THEME, PRESETS } = await import('@/features/theme/tokens');
const { BOOT_KEY, readBootAppearance, writeBootAppearance } = await import('@/features/theme/boot');

const preset = (id: string) => PRESETS.find((p) => p.id === id)!;

/**
 * Nouveau lancement : le magasin est rechargé, il relit donc la copie de l'apparence gardée dans
 * le stockage local. Les préréglages viennent du même rechargement (identités comparables).
 */
async function relaunch() {
  vi.resetModules();
  const store = (await import('./theme')).useThemeStore;
  const presets = (await import('@/features/theme/tokens')).PRESETS;
  return { store, preset: (id: string) => presets.find((p) => p.id === id)! };
}

beforeEach(() => {
  vi.useFakeTimers();
  settings.clear();
  localStorage.clear();
  systemDark = false;
  useThemeStore.setState({ theme: DEFAULT_THEME, followSystem: true, loaded: false });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('thème de départ (ADR 0019 §3)', () => {
  it('profil neuf : Koï, noté aussitôt par sa palette', async () => {
    await useThemeStore.getState().load();
    expect(useThemeStore.getState().theme).toBe(preset('koi-clair'));
    expect(settings.get('ui.theme')).toEqual({ id: 'koi-clair', palette: 'koi-clair' });
  });

  it('profil neuf, système en sombre : Koï de nuit affiché, Koï enregistré', async () => {
    systemDark = true;
    await useThemeStore.getState().load();
    expect(useThemeStore.getState().theme.id).toBe('koi-sombre');
    vi.runAllTimers();
    // Le suivi du système ne change que l'affichage : le thème enregistré reste celui de départ.
    expect(settings.get('ui.theme')).toEqual({ id: 'koi-clair', palette: 'koi-clair' });
  });

  it('profil neuf relancé : toujours Koï, alors qu’il est maintenant connu', async () => {
    await useThemeStore.getState().load();
    // Écrits par le reste du démarrage, après la lecture du thème.
    settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
    settings.set('ui.lastPage', 'page-1');
    useThemeStore.setState({ theme: DEFAULT_THEME, loaded: false });
    await useThemeStore.getState().load();
    expect(useThemeStore.getState().theme.id).toBe('koi-clair');
  });

  it.each([
    ['nouveautés déjà vues', 'ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true }],
    ['une page déjà ouverte (avant les nouveautés)', 'ui.lastPage', 'page-1'],
  ])(
    'profil qui a déjà servi (%s), sans thème enregistré : Papeterie',
    async (_cas, key, value) => {
      settings.set(key, value);
      await useThemeStore.getState().load();
      expect(useThemeStore.getState().theme).toBe(preset('papeterie-clair'));
      // Noté : il ne repassera plus par ce choix.
      expect(settings.get('ui.theme')).toEqual({
        id: 'papeterie-clair',
        palette: 'papeterie-clair',
      });
    },
  );

  it('thème enregistré : gardé tel quel, rien n’est réécrit', async () => {
    const saved = { ...preset('lanterne-clair'), id: 'custom', name: 'Le mien' };
    const { halos: _halos, ...shape } = saved.shape;
    // Enregistré avant les halos.
    settings.set('ui.theme', { ...saved, shape });
    settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
    await useThemeStore.getState().load();
    vi.runAllTimers();
    expect(useThemeStore.getState().theme).toMatchObject({
      id: 'custom',
      name: 'Le mien',
      palette: 'lanterne-clair',
      shape: { ...shape, halos: true },
    });
    expect(settings.get('ui.theme')).toEqual({ ...saved, shape });
  });

  it('Papeterie de nuit enregistrée par le suivi du système : gardée', async () => {
    systemDark = true;
    settings.set('ui.theme', { id: 'papeterie-sombre', palette: 'papeterie-sombre' });
    await useThemeStore.getState().load();
    expect(useThemeStore.getState().theme.id).toBe('papeterie-sombre');
  });
});

describe('copie de l’apparence pour la première image', () => {
  it('écrite dès que les réglages sont lus, puis à chaque changement', async () => {
    await useThemeStore.getState().load();
    expect(readBootAppearance()).toMatchObject({
      theme: { id: 'koi-clair', palette: 'koi-clair' },
      followSystem: true,
      systemContrast: true,
    });
    // Sans attendre l'enregistrement différé du thème dans le moteur.
    useThemeStore.getState().applyPreset(preset('lanterne-clair'));
    expect(readBootAppearance()?.theme.id).toBe('lanterne-clair');
    useThemeStore.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius: 2 } }));
    expect(readBootAppearance()?.theme.shape.radius).toBe(2);
    useThemeStore.getState().setFollowSystem(false);
    useThemeStore.getState().setSystemContrast(false);
    expect(readBootAppearance()).toMatchObject({ followSystem: false, systemContrast: false });
  });

  it('jamais écrite avant la lecture des réglages : le thème par défaut n’y est pas noté', () => {
    useThemeStore.getState().setSidebarWidth(320);
    expect(localStorage.getItem(BOOT_KEY)).toBeNull();
  });

  it('au lancement suivant, le magasin démarre sur elle', async () => {
    writeBootAppearance({
      theme: {
        ...preset('lanterne-sombre'),
        shape: { ...preset('lanterne-sombre').shape, radius: 3 },
      },
      followSystem: false,
      systemContrast: false,
    });
    const { store } = await relaunch();
    expect(store.getState()).toMatchObject({
      theme: { id: 'lanterne-sombre', palette: 'lanterne-sombre', shape: { radius: 3 } },
      followSystem: false,
      systemContrast: false,
      loaded: false,
    });
  });

  it('système passé en sombre depuis : le thème associé dès le départ', async () => {
    writeBootAppearance({ theme: preset('koi-clair'), followSystem: true, systemContrast: true });
    systemDark = true;
    const { store } = await relaunch();
    expect(store.getState().theme.id).toBe('koi-sombre');
  });

  it('illisible : ignorée, le magasin démarre sur le thème par défaut', async () => {
    localStorage.setItem(BOOT_KEY, '{"v":1,"theme":');
    const { store } = await relaunch();
    expect(store.getState().theme.id).toBe('koi-clair');
  });

  it('un profil sur Papeterie ne passe jamais par Koï', async () => {
    // Lancement d'avant : Papeterie enregistrée dans le moteur, et sa copie.
    settings.set('ui.theme', { id: 'papeterie-clair', palette: 'papeterie-clair' });
    settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
    writeBootAppearance({
      theme: preset('papeterie-clair'),
      followSystem: true,
      systemContrast: true,
    });
    const { store } = await relaunch();
    const seen = [store.getState().theme.palette];
    store.subscribe((state) => seen.push(state.theme.palette));
    await store.getState().load();
    vi.runAllTimers();
    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen)).toEqual(new Set(['papeterie-clair']));
  });

  it('Papeterie de nuit, système en sombre : jamais de thème clair ni de Koï', async () => {
    systemDark = true;
    settings.set('ui.theme', { id: 'papeterie-sombre', palette: 'papeterie-sombre' });
    writeBootAppearance({
      theme: preset('papeterie-sombre'),
      followSystem: true,
      systemContrast: true,
    });
    const { store } = await relaunch();
    const seen = [store.getState().theme.palette];
    store.subscribe((state) => seen.push(state.theme.palette));
    await store.getState().load();
    expect(new Set(seen)).toEqual(new Set(['papeterie-sombre']));
  });

  it('le moteur n’a plus de thème : celui de la copie est gardé, et réenregistré', async () => {
    writeBootAppearance({
      theme: { ...preset('lanterne-clair'), id: 'custom', name: 'Le mien' },
      followSystem: false,
      systemContrast: true,
    });
    const { store } = await relaunch();
    await store.getState().load();
    expect(store.getState()).toMatchObject({
      theme: { id: 'custom', name: 'Le mien', palette: 'lanterne-clair' },
      followSystem: false,
    });
    expect(settings.get('ui.theme')).toMatchObject({ id: 'custom', palette: 'lanterne-clair' });
  });

  it('copie sans suivi du système, moteur sans réglages : le thème ne bascule pas, même relu', async () => {
    // Thème sombre gardé sous un système clair.
    writeBootAppearance({
      theme: preset('lanterne-sombre'),
      followSystem: false,
      systemContrast: false,
    });
    const { store } = await relaunch();
    const seen = [store.getState().theme.palette];
    store.subscribe((state) => seen.push(state.theme.palette));
    await store.getState().load();
    // Seconde lecture : le thème est maintenant dans le moteur, pas le suivi du système.
    await store.getState().load();
    vi.runAllTimers();
    expect(new Set(seen)).toEqual(new Set(['lanterne-sombre']));
    expect(store.getState()).toMatchObject({ followSystem: false, systemContrast: false });
  });

  it('au démarrage, la lecture déjà faite n’est pas refaite', async () => {
    const { backend } = await import('@/lib/backend');
    const read = vi.spyOn(backend, 'getSetting');
    await useThemeStore.getState().loadOnce();
    const reads = read.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    await useThemeStore.getState().loadOnce();
    expect(read.mock.calls).toHaveLength(reads);
    read.mockRestore();
  });

  it('deux lectures demandées en même temps n’en font qu’une', async () => {
    const reads: string[] = [];
    const { backend } = await import('@/lib/backend');
    const read = vi.spyOn(backend, 'getSetting').mockImplementation(async (key: string) => {
      reads.push(key);
      return (settings.get(key) ?? null) as never;
    });
    const first = useThemeStore.getState().load();
    expect(useThemeStore.getState().load()).toBe(first);
    await first;
    expect(reads.filter((key) => key === 'ui.theme')).toHaveLength(1);
    // Une lecture terminée, la suivante relit (la note rapide relit à chaque réaffichage).
    await useThemeStore.getState().load();
    expect(reads.filter((key) => key === 'ui.theme')).toHaveLength(2);
    read.mockRestore();
  });
});

describe('applyTheme', () => {
  it('pose le réglage des halos sur la racine', () => {
    applyTheme(DEFAULT_THEME);
    expect(document.documentElement.dataset.halos).toBe('on');
    applyTheme({ ...DEFAULT_THEME, shape: { ...DEFAULT_THEME.shape, halos: false } });
    expect(document.documentElement.dataset.halos).toBe('off');
  });
});

describe('écriture retardée du thème', () => {
  it('part sans attendre avant de changer de page ou de quitter (`flushPendingSaves`)', async () => {
    // Magasin et vidage du même chargement (les relancements plus haut rechargent les modules).
    vi.resetModules();
    const { startPendingSaves } = await import('@/lib/hooks');
    const { useThemeStore: store } = await import('./theme');
    // Réglages lus d'abord : avant cela, une retouche attend et rien ne s'écrit.
    await store.getState().load();
    settings.delete('ui.theme');
    const { setTheme } = store.getState();
    setTheme((theme) => ({ ...theme, id: 'retouche-avant-de-quitter' }));
    expect(settings.has('ui.theme')).toBe(false);
    await startPendingSaves().started;
    expect((settings.get('ui.theme') as { id: string }).id).toBe('retouche-avant-de-quitter');
  });
});
