import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '@/features/theme/tokens';

/*
 * Relecture de la PR 548 : défauts trouvés après coup, chacun tenu par un essai. Même banc que
 * `theme.restart.test.ts` (moteur simulé qui refuse ce que le vrai refuse), avec des réglages
 * dont la lecture échoue (`unreadable`) et des lectures que l'on retient (`stalled`).
 */
const settings = new Map<string, unknown>();
const unreadable = new Set<string>();
/** Lectures du moteur, par réglage. */
const reads = new Map<string, number>();
/** Tant que ce n'est pas `null`, toute lecture attend (moteur lent au démarrage). */
let stalled: Promise<void> | null = null;
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  const engine = refusingEngine(settings);
  return {
    backend: {
      ...engine,
      getSetting: async (key: string) => {
        if (stalled) await stalled;
        reads.set(key, (reads.get(key) ?? 0) + 1);
        if (unreadable.has(key)) throw { code: 'unavailable' };
        return engine.getSetting(key);
      },
    },
  };
});

let systemDark = false;
window.matchMedia = ((query: string) => ({
  matches: systemDark && query.includes('dark'),
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const { PRESETS } = await import('@/features/theme/tokens');
const preset = (id: string): Theme => ({ ...PRESETS.find((p) => p.id === id)! });
const saved = (key: string) => structuredClone(settings.get(key));
const knownProfile = () =>
  settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });

async function launch(dark = systemDark) {
  systemDark = dark;
  vi.resetModules();
  const store = (await import('./theme')).useThemeStore;
  const first = store.getState().theme;
  await store
    .getState()
    .load()
    .catch(() => {});
  await vi.runAllTimersAsync();
  return { store, first };
}

beforeEach(() => {
  reads.clear();
  vi.useFakeTimers();
  settings.clear();
  unreadable.clear();
  stalled = null;
  localStorage.clear();
  systemDark = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('1. le suivi du système change ce qui est affiché, jamais ce qui est enregistré', () => {
  it('un thème personnel clair, choisi sous un système clair, reste clair et garde le suivi', async () => {
    const bureau: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    const evening = await launch(true);
    evening.store.getState().applyPreset(preset('koi-sombre'));
    await vi.runAllTimersAsync();
    const morning = await launch(false);
    morning.store.getState().applyPersonal('perso-1');
    await vi.runAllTimersAsync();
    const { theme, followSystem } = morning.store.getState();
    expect({
      listePalette: (saved('ui.themes') as Theme[])[0].palette,
      affichée: theme.palette,
      sombre: theme.dark,
      followSystem,
      followSystemEnregistré: saved('ui.followSystem'),
    }).toEqual({
      listePalette: 'brume',
      affichée: 'brume',
      sombre: false,
      followSystem: true,
      followSystemEnregistré: undefined,
    });
  });
});

describe('soupçon : thème choisi sous un système clair, suivi resté actif par défaut', () => {
  it('au lancement sous un système sombre, le thème associé est affiché, le choix reste en base', async () => {
    settings.set('ui.theme', preset('pivoine'));
    knownProfile();
    const { store } = await launch(true);
    expect(store.getState().theme.id).toBe('figue');
    expect(saved('ui.theme')).toEqual(preset('pivoine'));
    expect(settings.has('ui.followSystem')).toBe(false);
  });
});

describe('2. aucun chemin n’écrit un thème dérivé de celui par défaut', () => {
  it('lecture ratée, puis le système change de luminosité : le thème choisi reste en base', async () => {
    const figue: Theme = { ...preset('figue') };
    settings.set('ui.theme', structuredClone(figue));
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.theme');
    const { store } = await launch(false);
    // Apparence automatique de macOS au coucher du soleil.
    systemDark = true;
    store.getState().syncWithSystem(true);
    await vi.runAllTimersAsync();
    expect(saved('ui.theme')).toEqual(figue);
    expect(saved('ui.followSystem')).toBe(false);
  });
});

describe('3. thèmes personnels illisibles', () => {
  it('le thème, lisible, est affiché et un choix explicite est enregistré', async () => {
    const mine: Theme = { ...preset('figue'), id: 'custom', name: 'Le mien' };
    settings.set('ui.theme', structuredClone(mine));
    settings.set('ui.themes', []);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    const shown = store.getState().theme.id;
    store.getState().applyPreset(preset('ardoise'));
    await vi.runAllTimersAsync();
    const next = await launch(false);
    expect({
      affichéAuLancement: shown,
      loaded: store.getState().loaded,
      enregistré: (saved('ui.theme') as Theme).id,
      lancementSuivant: next.store.getState().theme.id,
    }).toEqual({
      affichéAuLancement: 'custom',
      loaded: true,
      enregistré: 'ardoise',
      lancementSuivant: 'ardoise',
    });
  });
});

describe('4. copie de démarrage', () => {
  it('la copie de démarrage porte le dernier thème choisi', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    settings.set('ui.followSystem', false);
    knownProfile();
    const main = await launch(false);
    vi.resetModules();
    const quick = (await import('./theme')).useThemeStore;
    await quick.getState().load();
    main.store.getState().applyPreset(preset('nenuphar'));
    await quick.getState().load();
    await vi.runAllTimersAsync();
    expect(saved('ui.theme')).toMatchObject({ id: 'nenuphar' });
    const { readBootAppearance } = await import('@/features/theme/boot');
    expect(readBootAppearance()?.theme.id).toBe('nenuphar');
  });
});

/*
 * Mutations qui survivaient aux essais de la PR 548 : chacune est tenue ici.
 */
describe('avant la lecture des réglages, rien n’est écrit', () => {
  const bureau: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };

  beforeEach(() => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    settings.set('ui.followSystem', true);
    knownProfile();
  });

  it('renommer, dupliquer, supprimer, soleil / lune : rien, tant que la lecture échoue', async () => {
    unreadable.add('ui.theme');
    const { store } = await launch(false);
    expect(store.getState().loaded).toBe(false);
    const { renamePersonal, duplicatePersonal, deletePersonal, toggleDark } = store.getState();
    renamePersonal('perso-1', 'Autre');
    duplicatePersonal('perso-1');
    deletePersonal('perso-1');
    toggleDark();
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual([bureau]);
    expect(saved('ui.theme')).toEqual(bureau);
    expect(saved('ui.followSystem')).toBe(true);
  });

  it('dupliquer pendant la lecture : la copie est faite une fois la liste lue', async () => {
    let release = () => {};
    stalled = new Promise((resolve) => (release = resolve));
    vi.resetModules();
    const store = (await import('./theme')).useThemeStore;
    const loading = store.getState().load();
    store.getState().duplicatePersonal('perso-1');
    release();
    stalled = null;
    await loading;
    await vi.runAllTimersAsync();
    const list = saved('ui.themes') as Theme[];
    expect(list.map((t) => t.name)).toEqual(['Bureau', 'Bureau (2)']);
    expect(list[1].palette).toBe('brume');
  });

  it('le système change avant la lecture : le thème affiché ne bouge pas', async () => {
    let release = () => {};
    stalled = new Promise((resolve) => (release = resolve));
    vi.resetModules();
    const store = (await import('./theme')).useThemeStore;
    const loading = store.getState().load();
    const before = store.getState().theme;
    store.getState().syncWithSystem(true);
    expect(store.getState().theme).toBe(before);
    release();
    stalled = null;
    await loading;
    await vi.runAllTimersAsync();
    expect(saved('ui.theme')).toEqual(bureau);
  });

  it('un préréglage choisi pendant la lecture s’affiche tout de suite, et s’enregistre après', async () => {
    let release = () => {};
    stalled = new Promise((resolve) => (release = resolve));
    vi.resetModules();
    const store = (await import('./theme')).useThemeStore;
    const loading = store.getState().load();
    store.getState().applyPreset(preset('ardoise'));
    expect(store.getState().theme.id).toBe('ardoise');
    expect(saved('ui.theme')).toEqual(bureau);
    release();
    stalled = null;
    await loading;
    await vi.runAllTimersAsync();
    expect(saved('ui.theme')).toMatchObject({ id: 'ardoise' });
    // Préréglage sombre sous un système clair : le suivi s'arrête, une fois les réglages lus.
    expect(saved('ui.followSystem')).toBe(false);
  });

  it('les actions remises à plus tard sont faites avant de quitter', async () => {
    let release = () => {};
    stalled = new Promise((resolve) => (release = resolve));
    vi.resetModules();
    const { useThemeStore: store, themeActionsSettled } = await import('./theme');
    store.getState().applyPreset(preset('nenuphar'));
    const settled = themeActionsSettled();
    let done = false;
    void settled.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    release();
    stalled = null;
    expect(await settled).toBe(true);
    expect(store.getState().theme.id).toBe('nenuphar');
    // Comme `prepareToQuit` : les écritures retardées partent sans attendre leur délai.
    const { startPendingSaves } = await import('@/lib/hooks');
    expect(saved('ui.theme')).toEqual(bureau);
    await startPendingSaves().started;
    expect(saved('ui.theme')).toMatchObject({ id: 'nenuphar' });
  });
});

describe('lecture des réglages', () => {
  it('un signe de profil illisible compte pour un profil connu : Papeterie, pas Koï', async () => {
    unreadable.add('ui.onboarding');
    await launch(false);
    expect(saved('ui.theme')).toEqual({ id: 'papeterie-clair', palette: 'papeterie-clair' });
  });

  it('réglages secondaires illisibles à une relecture : leur valeur du moment est gardée', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.followPage', false);
    settings.set('ui.formatBar', true);
    settings.set('ui.systemContrast', false);
    // Tous les réglages lus : la copie de l'apparence n'est pas consultée.
    settings.set('ui.followSystem', true);
    knownProfile();
    const { store } = await launch(false);
    const values = () => {
      const { followPage, formatBar, systemContrast } = store.getState();
      return { followPage, formatBar, systemContrast };
    };
    expect(values()).toEqual({ followPage: false, formatBar: true, systemContrast: false });
    for (const key of ['ui.followPage', 'ui.formatBar', 'ui.systemContrast']) unreadable.add(key);
    await store.getState().load();
    expect(values()).toEqual({ followPage: false, formatBar: true, systemContrast: false });
  });

  it('whenLoaded attend la première lecture réussie, même relancée par une action', async () => {
    settings.set('ui.theme', preset('pivoine'));
    unreadable.add('ui.theme');
    const { store } = await launch(false);
    const ready = vi.fn();
    store.getState().whenLoaded(ready);
    expect(ready).not.toHaveBeenCalled();
    unreadable.clear();
    store.getState().applyPreset(preset('figue'));
    await vi.runAllTimersAsync();
    expect(ready).toHaveBeenCalledTimes(1);
    // Déjà lus : tout de suite.
    store.getState().whenLoaded(ready);
    expect(ready).toHaveBeenCalledTimes(2);
  });
});

describe('thème personnel affiché dans l’autre luminosité', () => {
  it('une retouche s’enregistre dans la copie, qui garde sa palette', async () => {
    const bureau: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    const evening = await launch(true);
    expect(evening.store.getState().theme.palette).toBe('ardoise');
    evening.store.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius: 3 } }));
    await vi.runAllTimersAsync();
    const list = saved('ui.themes') as Theme[];
    expect(list[0]).toMatchObject({ palette: 'brume', dark: false, shape: { radius: 3 } });

    const morning = await launch(false);
    expect(morning.store.getState().theme).toMatchObject({
      id: 'perso-1',
      palette: 'brume',
      shape: { radius: 3 },
    });
  });
});

/*
 * Relecture de la PR 568 : défauts rejoués par des essais qui échouaient sur 4beb3dd.
 */
describe('relecture de la PR 568', () => {
  const bureau: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };

  it('1. couper le suivi pendant que le thème associé est affiché le garde au redémarrage', async () => {
    settings.set('ui.theme', preset('pivoine'));
    knownProfile();
    const evening = await launch(true);
    expect(evening.store.getState().theme.id).toBe('figue');
    evening.store.getState().setFollowSystem(false);
    await vi.runAllTimersAsync();
    const next = await launch(true);
    expect(next.store.getState()).toMatchObject({ theme: { id: 'figue' }, followSystem: false });
    // Sous un système clair aussi : la luminosité est maintenant choisie.
    const morning = await launch(false);
    expect(morning.store.getState().theme.id).toBe('figue');
  });

  it('1 bis. thème personnel : couper le suivi garde l’affichage, la copie garde sa palette', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    const { store } = await launch(true);
    store.getState().setFollowSystem(false);
    await vi.runAllTimersAsync();
    expect((saved('ui.themes') as Theme[])[0]).toEqual(bureau);
    const next = await launch(false);
    expect(next.store.getState().theme).toMatchObject({ id: 'perso-1', palette: 'ardoise' });
  });

  it('2. une couleur retouchée sur la palette associée ne rend pas sombre la copie claire', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    const { store } = await launch(true);
    expect(store.getState().theme.palette).toBe('ardoise');
    store
      .getState()
      .setTheme((t) => ({ ...t, colors: { accent: '#ff0066' }, shape: { ...t.shape, radius: 4 } }));
    await vi.runAllTimersAsync();
    // La copie garde sa palette et ses couleurs (aucune) ; la retouche de forme y va.
    const copy = (saved('ui.themes') as Theme[])[0];
    expect(copy).toMatchObject({ palette: 'brume', dark: false, shape: { radius: 4 } });
    expect(copy.colors).toBeUndefined();
    const next = await launch(false);
    next.store.getState().applyPersonal('perso-1');
    await vi.runAllTimersAsync();
    expect(next.store.getState().theme).toMatchObject({ palette: 'brume', dark: false });
  });

  it('3. soleil / lune sur un thème personnel aux couleurs retouchées : la copie les garde', async () => {
    const colored: Theme = { ...bureau, colors: { accent: '#ff0066' } };
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    const { store } = await launch(false);
    store.getState().toggleDark();
    await vi.runAllTimersAsync();
    expect(store.getState().theme.palette).toBe('ardoise');
    expect((saved('ui.themes') as Theme[])[0]).toEqual(colored);
    // Retour : le thème enregistré, couleurs comprises.
    store.getState().toggleDark();
    await vi.runAllTimersAsync();
    expect(store.getState().theme).toMatchObject({
      palette: 'brume',
      colors: { accent: '#ff0066' },
    });
  });

  it('4. retouche faite pendant que la liste est illisible : elle atteint la copie une fois relue', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    expect(store.getState().personalUnreadable).toBe(true);
    // La lecture échoue encore au moment de la retouche.
    store.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius: 4 } }));
    await vi.runAllTimersAsync();
    expect(store.getState().personalUnreadable).toBe(true);
    expect(saved('ui.themes')).toEqual([bureau]);
    // Elle réussit plus tard (ouverture de « Mes thèmes ») : la retouche atteint la copie.
    unreadable.clear();
    expect(await store.getState().ensurePersonal()).toBe(true);
    await vi.runAllTimersAsync();
    expect((saved('ui.themes') as Theme[])[0]).toMatchObject({
      id: 'perso-1',
      palette: 'brume',
      shape: { radius: 4 },
    });
    const next = await launch(false);
    next.store.getState().applyPersonal('perso-1');
    await vi.runAllTimersAsync();
    expect(next.store.getState().theme.shape.radius).toBe(4);
  });

  it('4 bis. ui.themes relue à la demande ; illisible, rien n’est écrit et elle reste à l’écart', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    // Toujours illisible : `false`, la liste reste à l'écart, une action dessus ne fait rien.
    expect(await store.getState().ensurePersonal()).toBe(false);
    store.getState().deletePersonal('perso-1');
    store.getState().savePersonal('Nouveau');
    await vi.runAllTimersAsync();
    expect(store.getState()).toMatchObject({ personal: [], personalUnreadable: true });
    expect(saved('ui.themes')).toEqual([bureau]);
    // Lisible : relue, sans rien réécrire.
    unreadable.clear();
    expect(await store.getState().ensurePersonal()).toBe(true);
    await vi.runAllTimersAsync();
    expect(store.getState()).toMatchObject({ personal: [bureau], personalUnreadable: false });
    expect(saved('ui.themes')).toEqual([bureau]);
  });
});

/*
 * Relecture du commit 79b56d8 (PR 568) : deux défauts et des points mineurs.
 */
describe('relecture du commit 79b56d8', () => {
  const bureau: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
  const colored: Theme = { ...bureau, colors: { accent: '#ff0066' } };
  /** Bureau sur Ardoise, sans couleurs : ce que laisse soleil / lune. */
  const darkBureau = (): Theme => {
    const { colors: _colors, ...rest } = colored;
    return { ...rest, palette: 'ardoise', dark: true };
  };

  it('1. relecture de la liste après soleil / lune : la copie garde ses couleurs, l’affichage les reprend', async () => {
    settings.set('ui.theme', darkBureau());
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    unreadable.clear();
    store.getState().toggleDark();
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual([colored]);
    const chosen = saved('ui.theme');
    // La liste revient : l'affichage, sur la palette de la copie, se réaligne sur elle.
    expect(await store.getState().ensurePersonal()).toBe(true);
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual([colored]);
    expect(store.getState().theme).toMatchObject({
      palette: 'brume',
      colors: { accent: '#ff0066' },
    });
    // Sans réécrire le thème choisi (limite 2 de la PR 568) : le lancement suivant affiche quand
    // même la copie, couleurs comprises, dès la première image.
    expect(saved('ui.theme')).toEqual(chosen);
    const next = await launch(false);
    expect(next.first).toEqual(store.getState().theme);
    expect(next.store.getState().theme).toEqual(store.getState().theme);
  });

  it('1 bis. même chemin avec le suivi actif : une retouche à l’aveugle ne retire rien à la copie', async () => {
    settings.set('ui.theme', darkBureau());
    settings.set('ui.themes', [structuredClone(colored)]);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    expect(store.getState().theme).toMatchObject({ palette: 'brume' });
    unreadable.clear();
    store.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius: 4 } }));
    store.getState().setSidebarWidth(300);
    await vi.runAllTimersAsync();
    const copy = (saved('ui.themes') as Theme[])[0];
    expect(copy).toMatchObject({
      palette: 'brume',
      colors: { accent: '#ff0066' },
      shape: { radius: 4 },
    });
  });

  it('1 ter. couper le suivi ou changer la largeur ne sont pas des retouches de la copie', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(colored)]);
    knownProfile();
    const { store } = await launch(true);
    store.getState().setFollowSystem(false);
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual([colored]);
  });

  it('2. rétablir le suivi : le lancement suivant affiche le thème affiché en quittant', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    const { store } = await launch(false);
    store.getState().toggleDark();
    store.getState().setFollowSystem(true);
    systemDark = true;
    store.getState().syncWithSystem(true);
    await vi.runAllTimersAsync();
    const shown = store.getState().theme;
    const next = await launch(true);
    expect(next.first).toEqual(shown);
    expect(next.store.getState().theme).toEqual(shown);
    expect(saved('ui.themes')).toEqual([colored]);
  });

  it('choisir un préréglage pendant qu’un thème personnel est actif ne touche pas à sa copie', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    const { store } = await launch(false);
    store.getState().applyPreset(preset('pivoine'));
    await vi.runAllTimersAsync();
    expect(store.getState().theme.id).toBe('pivoine');
    expect(saved('ui.themes')).toEqual([colored]);
  });

  it('une couleur retouchée sur la palette associée se perd au premier soleil / lune (règle)', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    const { store } = await launch(true);
    store.getState().setTheme((t) => ({ ...t, colors: { accent: '#00ccff' } }));
    store.getState().toggleDark();
    await vi.runAllTimersAsync();
    expect(store.getState().theme.palette).toBe('brume');
    expect(store.getState().theme.colors).toBeUndefined();
    expect(saved('ui.themes')).toEqual([bureau]);
  });

  it('liste durablement illisible : un curseur glissé ne relit pas le moteur à chaque évènement', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    const before = reads.get('ui.themes') ?? 0;
    // Un évènement toutes les 16 ms, comme un curseur glissé.
    for (let radius = 0; radius < 20; radius++) {
      store.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius } }));
      await vi.advanceTimersByTimeAsync(16);
    }
    await vi.runAllTimersAsync();
    expect((reads.get('ui.themes') ?? 0) - before).toBeLessThanOrEqual(1);
    expect(saved('ui.themes')).toEqual([bureau]);
  });

  it('quitter après une retouche à l’aveugle, liste redevenue lisible : la copie est écrite', async () => {
    settings.set('ui.theme', structuredClone(bureau));
    settings.set('ui.themes', [structuredClone(bureau)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    vi.resetModules();
    const { useThemeStore: store, themeActionsSettled } = await import('./theme');
    const { startPendingSaves } = await import('@/lib/hooks');
    await store
      .getState()
      .load()
      .catch(() => {});
    store.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius: 4 } }));
    unreadable.clear();
    // Comme `prepareToQuit`, sans faire avancer le temps.
    const started = startPendingSaves().started;
    if (await themeActionsSettled()) await startPendingSaves().started;
    await started;
    expect((saved('ui.themes') as Theme[])[0]).toMatchObject({ shape: { radius: 4 } });
  });

  it('la relecture lancée par « Mes thèmes » est attendue avant de quitter', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [structuredClone(bureau)]);
    knownProfile();
    unreadable.add('ui.themes');
    vi.resetModules();
    const { useThemeStore: store, themeActionsSettled } = await import('./theme');
    await store.getState().load();
    unreadable.clear();
    void store.getState().ensurePersonal();
    expect(await themeActionsSettled()).toBe(true);
    expect(store.getState().personalUnreadable).toBe(false);
  });
});

/*
 * Trois limites laissées par la PR 568, rejouées avec ce banc : chacune échouait sur f63c60c.
 * Règle retenue (`shownTheme`, features/theme/boot.ts) : un thème personnel affiché sur la palette
 * de sa copie montre sa copie, couleurs comprises, et ces couleurs-là ne figent pas la famille (le
 * retour sur cette palette les rend). Le même calcul sert à la première image et au magasin.
 */
describe('limites de la PR 568', () => {
  const bureau: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
  const colored: Theme = { ...bureau, colors: { accent: '#ff0066' } };
  /** Bureau sur Ardoise, sans couleurs : ce que laisse soleil / lune. */
  const darkBureau = (): Theme => {
    const { colors: _colors, ...rest } = colored;
    return { ...rest, palette: 'ardoise', dark: true };
  };

  it('1. revenu sur sa palette par le suivi : affiché avec ses couleurs, jusqu’aux lancements suivants', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    const { store } = await launch(false);
    store.getState().toggleDark();
    expect(store.getState().theme).toEqual(darkBureau());
    store.getState().setFollowSystem(true);
    await vi.runAllTimersAsync();
    expect(store.getState().theme).toEqual(colored);
    // Une autre couleur retouchée : l'affichage et la copie restent égaux.
    store.getState().setTheme((t) => ({ ...t, colors: { ...(t.colors ?? {}), text: '#00ccff' } }));
    await vi.runAllTimersAsync();
    const copy = (saved('ui.themes') as Theme[])[0];
    expect(copy.colors).toEqual({ accent: '#ff0066', text: '#00ccff' });
    expect(store.getState().theme).toEqual(copy);
    const shown = store.getState().theme;

    // Le thème affiché en quittant est celui du lancement suivant, première image comprise.
    const morning = await launch(false);
    expect(morning.first).toEqual(shown);
    expect(morning.store.getState().theme).toEqual(shown);
    // Le suivi reste actif : de nuit, la palette associée, sans les couleurs de la copie.
    const evening = await launch(true);
    expect(evening.first).toEqual(evening.store.getState().theme);
    expect(evening.store.getState().theme).toMatchObject({ palette: 'ardoise', dark: true });
    expect(evening.store.getState().theme.colors).toBeUndefined();
    const back = await launch(false);
    expect(back.first).toEqual(shown);
    expect(back.store.getState().theme).toEqual(shown);
    expect(saved('ui.themes')).toEqual([copy]);
  });

  it('1 bis. le système repasse en clair pendant la session : la copie, couleurs comprises', async () => {
    settings.set('ui.theme', darkBureau());
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', true);
    knownProfile();
    const { store } = await launch(true);
    expect(store.getState().theme).toEqual(darkBureau());
    systemDark = false;
    store.getState().syncWithSystem(false);
    expect(store.getState().theme).toEqual(colored);
    // Et de nouveau sombre : il suit toujours.
    systemDark = true;
    store.getState().syncWithSystem(true);
    expect(store.getState().theme).toEqual(darkBureau());
    await vi.runAllTimersAsync();
    expect(saved('ui.theme')).toEqual(darkBureau());
    expect(saved('ui.themes')).toEqual([colored]);
  });

  it('1 ter. première image d’un lancement sur la palette de la copie : avec ses couleurs', async () => {
    settings.set('ui.theme', darkBureau());
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', true);
    knownProfile();
    await launch(true);
    const morning = await launch(false);
    expect(morning.first).toEqual(colored);
    expect(morning.store.getState().theme).toEqual(colored);
  });

  /** Profil de la limite 2, liste illisible ou non au lancement, puis `gesture`. */
  async function limit2(unreadableAtLaunch: boolean, gesture: 'retouche' | 'mesThemes') {
    settings.clear();
    localStorage.clear();
    settings.set('ui.theme', darkBureau());
    settings.set('ui.themes', [structuredClone(colored)]);
    knownProfile();
    if (unreadableAtLaunch) unreadable.add('ui.themes');
    const { store } = await launch(false);
    unreadable.clear();
    if (gesture === 'retouche')
      store.getState().setTheme((t) => ({ ...t, shape: { ...t.shape, radius: 4 } }));
    else await store.getState().ensurePersonal();
    await vi.runAllTimersAsync();
    const chosen = saved('ui.theme') as Theme;
    const day = store.getState().theme;
    systemDark = true;
    store.getState().syncWithSystem(true);
    const night = store.getState().theme;
    // Lancements suivants, de nuit puis de jour : première image et thème lu.
    const evening = await launch(true);
    const morning = await launch(false);
    const next = [evening, morning].map(({ first, store }) => ({
      first,
      shown: store.getState().theme,
    }));
    return { chosen, behaviour: { day, night, next, themes: saved('ui.themes') as Theme[] } };
  }

  it.each(['retouche', 'mesThemes'] as const)(
    '2. liste illisible au lancement puis relue (%s) : ui.theme n’est pas réécrit, le profil suit le système',
    async (gesture) => {
      const blind = await limit2(true, gesture);
      // La relecture n'écrit pas le thème choisi : sans couleurs, comme avant elle (la retouche,
      // elle, l'écrit, sur le thème affiché à ce moment-là).
      expect(blind.chosen.colors).toBeUndefined();
      expect(blind.chosen.palette).toBe(gesture === 'retouche' ? 'brume' : 'ardoise');
      // L'affichage, lui, s'est réaligné sur la copie, et le profil suit toujours le système.
      const { day, night, next } = blind.behaviour;
      expect(day).toMatchObject({ palette: 'brume', colors: { accent: '#ff0066' } });
      expect(night).toMatchObject({ palette: 'ardoise', dark: true });
      for (const launched of next) expect(launched.first).toEqual(launched.shown);
      expect(next.map((launched) => launched.shown.palette)).toEqual(['ardoise', 'brume']);
      // Même comportement qu'avec une liste lisible au lancement.
      const readable = await limit2(false, gesture);
      expect(blind.behaviour).toEqual(readable.behaviour);
    },
  );

  it('3 a. liste illisible toute une session, soleil / lune deux fois : les couleurs reviennent ensuite', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    // Un lancement avec la liste lisible : la copie de démarrage connaît la copie.
    await launch(false);
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    store.getState().toggleDark();
    store.getState().toggleDark();
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual([colored]);
    // Dès cette session : soleil / lune reprend la copie gardée, couleurs comprises.
    expect(store.getState().theme).toEqual(colored);
    // Liste illisible : ce que l'on savait de la copie n'est pas effacé de la copie de démarrage.
    const { readBootAppearance } = await import('@/features/theme/boot');
    expect(readBootAppearance()?.personal).toEqual(colored);
    unreadable.clear();
    const next = await launch(false);
    expect(next.first).toEqual(colored);
    expect(next.store.getState().theme).toEqual(colored);
    expect(saved('ui.themes')).toEqual([colored]);
  });

  it('3 a bis. la copie gardée n’est reprise que pour le même thème personnel', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    await launch(false);
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    store.getState().applyPreset(preset('pivoine'));
    await vi.runAllTimersAsync();
    const { readBootAppearance } = await import('@/features/theme/boot');
    expect(readBootAppearance()?.personal).toBeUndefined();
  });

  it('3 b. retouche faite à l’aveugle, liste toujours illisible : l’application le dit', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    const { useToasts } = await import('@/store/toasts');
    const { t } = await import('@/i18n');
    /** Annonces faites, même refermées depuis. */
    const announced: string[] = [];
    useToasts.subscribe((state, previous) => {
      for (const toast of state.toasts)
        if (!previous.toasts.includes(toast)) announced.push(toast.message);
    });
    // Un curseur glissé : une seule annonce.
    for (const radius of [3, 4]) {
      store.getState().setTheme((th) => ({ ...th, shape: { ...th.shape, radius } }));
      await vi.advanceTimersByTimeAsync(16);
    }
    await vi.advanceTimersByTimeAsync(1500);
    const expected = t('appearance.personal.notSaved', { name: 'Bureau' });
    expect(announced).toEqual([expected]);
    expect(saved('ui.themes')).toEqual([colored]);
    // Une autre retouche, la liste toujours illisible : déjà dit, pas répété.
    store.getState().setTheme((th) => ({ ...th, shape: { ...th.shape, radius: 4 } }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(announced).toEqual([expected]);
    // La liste se relit avant de quitter : la retouche atteint la copie, rien de plus n'est dit.
    unreadable.clear();
    expect(await store.getState().ensurePersonal()).toBe(true);
    await vi.runAllTimersAsync();
    expect((saved('ui.themes') as Theme[])[0].shape.radius).toBe(4);
    store.getState().setTheme((th) => ({ ...th, shape: { ...th.shape, radius: 5 } }));
    await vi.runAllTimersAsync();
    expect(announced).toEqual([expected]);
  });

  it('3 b bis. la liste redevient lisible avant la relecture : la retouche atteint la copie, sans annonce', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    const { useToasts } = await import('@/store/toasts');
    const announced: string[] = [];
    useToasts.subscribe((state) => announced.push(...state.toasts.map((toast) => toast.message)));
    store.getState().setTheme((th) => ({ ...th, shape: { ...th.shape, radius: 4 } }));
    unreadable.clear();
    await vi.runAllTimersAsync();
    expect((saved('ui.themes') as Theme[])[0]).toEqual({
      ...colored,
      shape: { ...colored.shape, radius: 4 },
    });
    expect(store.getState().theme).toEqual((saved('ui.themes') as Theme[])[0]);
    expect(announced).toEqual([]);
  });

  it('3 b ter. retouche annoncée, liste redevenue lisible : relue avant de quitter, la copie la reçoit', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', false);
    knownProfile();
    unreadable.add('ui.themes');
    vi.resetModules();
    const { useThemeStore: store, themeActionsSettled } = await import('./theme');
    const { startPendingSaves } = await import('@/lib/hooks');
    await store.getState().load();
    store.getState().setTheme((th) => ({ ...th, shape: { ...th.shape, radius: 4 } }));
    // La relecture d'une seconde après échoue : l'annonce est faite, plus rien n'attend.
    await vi.advanceTimersByTimeAsync(1500);
    expect(saved('ui.themes')).toEqual([colored]);
    unreadable.clear();
    // Comme `prepareToQuit`, sans faire avancer le temps.
    const started = startPendingSaves().started;
    if (await themeActionsSettled()) await startPendingSaves().started;
    await started;
    expect((saved('ui.themes') as Theme[])[0]).toEqual({
      ...colored,
      shape: { ...colored.shape, radius: 4 },
    });
  });

  /** Bureau coloré choisi, suivi actif : un lancement à liste lisible, puis un sous un système sombre. */
  async function point3(unreadableThen: boolean) {
    settings.clear();
    localStorage.clear();
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    settings.set('ui.followSystem', true);
    knownProfile();
    await launch(false);
    if (unreadableThen) unreadable.add('ui.themes');
    const { store, first } = await launch(true);
    const evening = { first, shown: store.getState().theme };
    // Le système repasse en clair pendant la session.
    systemDark = false;
    store.getState().syncWithSystem(false);
    const morning = store.getState().theme;
    unreadable.clear();
    return { evening, morning };
  }

  it('relecture de 09eeefb, point 3 : une lecture ratée de la liste ne change pas l’affichage', async () => {
    const blind = await point3(true);
    expect(blind.evening.first).toEqual(blind.evening.shown);
    expect(blind.evening.shown).toMatchObject({ palette: 'ardoise', dark: true });
    expect(blind.morning).toEqual(colored);
    expect(blind).toEqual(await point3(false));
    expect(saved('ui.theme')).toEqual(colored);
    expect(saved('ui.themes')).toEqual([colored]);
  });

  it.each([
    ['le rayon', (th: Theme): Theme => ({ ...th, shape: { ...th.shape, radius: 4 } })],
    [
      'une couleur',
      (th: Theme): Theme => ({ ...th, colors: { ...(th.colors ?? {}), accent: '#00ccff' } }),
    ],
  ])(
    'relecture de 7b78980 : la copie gardée ne retire pas de l’écran une retouche faite à l’aveugle (%s)',
    async (_cas, retouch) => {
      settings.set('ui.theme', structuredClone(colored));
      settings.set('ui.themes', [structuredClone(colored)]);
      settings.set('ui.followSystem', true);
      knownProfile();
      await launch(false);
      unreadable.add('ui.themes');
      const { store } = await launch(false);
      store.getState().setTheme(retouch);
      // Relecture ratée : l'avis dit « elle reste affichée ».
      await vi.advanceTimersByTimeAsync(1500);
      const retouched = retouch(colored);
      expect(store.getState().theme).toEqual(retouched);
      expect(saved('ui.theme')).toEqual(retouched);
      // Le suivi du système recalcule l'affichage, sans que le système change.
      store.getState().syncWithSystem(false);
      expect(store.getState().theme).toEqual(retouched);
      // Aller-retour sombre / clair.
      systemDark = true;
      store.getState().syncWithSystem(true);
      expect(store.getState().theme).toMatchObject({ palette: 'ardoise', dark: true });
      systemDark = false;
      store.getState().syncWithSystem(false);
      expect(store.getState().theme).toEqual(retouched);
      // Couper le suivi enregistre l'affichage : la retouche reste dans `ui.theme`.
      store.getState().setFollowSystem(false);
      await vi.advanceTimersByTimeAsync(1500);
      expect(saved('ui.theme')).toEqual(retouched);
      expect(saved('ui.themes')).toEqual([colored]);
      // La copie de démarrage garde la copie lue, pas la retouche qui ne l'a pas atteinte.
      const { readBootAppearance } = await import('@/features/theme/boot');
      expect(readBootAppearance()?.personal).toEqual(colored);
      // La liste se relit : la retouche atteint la copie, l'affichage ne bouge pas.
      unreadable.clear();
      expect(await store.getState().ensurePersonal()).toBe(true);
      await vi.runAllTimersAsync();
      expect((saved('ui.themes') as Theme[])[0]).toEqual(retouched);
      expect(store.getState().theme).toEqual(retouched);
    },
  );

  it('liste illisible : un curseur glissé ne relit pas la copie de démarrage', async () => {
    settings.set('ui.theme', structuredClone(colored));
    settings.set('ui.themes', [structuredClone(colored)]);
    knownProfile();
    await launch(false);
    unreadable.add('ui.themes');
    const { store } = await launch(false);
    const { BOOT_KEY } = await import('@/features/theme/boot');
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    for (let radius = 0; radius < 20; radius++) {
      store.getState().setTheme((th) => ({ ...th, shape: { ...th.shape, radius } }));
      store.getState().syncWithSystem(false);
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(getItem.mock.calls.filter(([key]) => key === BOOT_KEY)).toEqual([]);
    getItem.mockRestore();
    expect(store.getState().theme.shape.radius).toBe(19);
  });
});
