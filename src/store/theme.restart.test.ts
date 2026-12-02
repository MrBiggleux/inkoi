import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '@/features/theme/tokens';

/*
 * Le thème d'un profil d'un lancement à l'autre (« une mise à jour ne change jamais le thème d'un
 * profil existant »).
 *
 * Le moteur simulé refuse ce que le vrai refuse : un réglage absent de
 * `src-tauri/src/settings_access.rs` échoue à la lecture comme à l'écriture. Le moteur de
 * démonstration et les autres tests acceptent tout : c'est ce qui a caché la perte du thème à
 * chaque lancement de l'application installée.
 */
const settings = new Map<string, unknown>();
/** Réglages dont la lecture échoue (moteur indisponible, valeur illisible). */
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

let systemDark = false;
window.matchMedia = ((query: string) => ({
  matches: systemDark && query.includes('dark'),
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const { PRESETS, pairedTheme } = await import('@/features/theme/tokens');
const preset = (id: string): Theme => ({ ...PRESETS.find((p) => p.id === id)! });

/** Ce qui est enregistré, relu sans lien avec le magasin. */
const saved = (key: string) => structuredClone(settings.get(key));

/**
 * Nouveau lancement : le magasin est rechargé (il relit la copie de l'apparence gardée par le
 * lancement précédent), puis les réglages sont lus et les écritures retardées sont faites.
 */
async function launch(dark = systemDark) {
  systemDark = dark;
  vi.resetModules();
  const store = (await import('./theme')).useThemeStore;
  /** Thème de la première image, avant toute lecture du moteur. */
  const first = store.getState().theme;
  await store.getState().load();
  await vi.runAllTimersAsync();
  return { store, first };
}

beforeEach(() => {
  vi.useFakeTimers();
  settings.clear();
  unreadable.clear();
  localStorage.clear();
  systemDark = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('avec un moteur qui refuse les réglages hors de sa liste, comme le vrai', () => {
  it('le thème choisi est celui du lancement suivant, dès la première image', async () => {
    const { store } = await launch();
    store.getState().setFollowSystem(false);
    store.getState().applyPreset(preset('lanterne-sombre'));
    await vi.runAllTimersAsync();

    const next = await launch();
    expect(next.first.id).toBe('lanterne-sombre');
    expect(next.store.getState()).toMatchObject({
      theme: { id: 'lanterne-sombre', palette: 'lanterne-sombre' },
      followSystem: false,
      loaded: true,
    });
  });

  it('« l’interface suit la page » et la barre de mise en forme sont enregistrés', async () => {
    const { store } = await launch();
    store.getState().setFollowPage(false);
    store.getState().setFormatBar(true);
    await vi.runAllTimersAsync();
    expect(saved('ui.followPage')).toBe(false);
    expect(saved('ui.formatBar')).toBe(true);

    const next = await launch();
    expect(next.store.getState()).toMatchObject({ followPage: false, formatBar: true });
  });
});

describe('lecture ratée : un thème réel n’est jamais écrasé', () => {
  const mine: Theme = { ...preset('lanterne-clair'), id: 'custom', name: 'Le mien' };
  const personal: Theme[] = [{ ...preset('brume'), id: 'perso-1', name: 'Bureau' }];

  beforeEach(() => {
    settings.set('ui.theme', structuredClone(mine));
    settings.set('ui.themes', structuredClone(personal));
    settings.set('ui.followSystem', false);
    settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
  });

  it.each(['ui.followSystem', 'ui.systemContrast', 'ui.followPage', 'ui.formatBar'])(
    'réglage secondaire illisible (%s) : le thème et les thèmes personnels sont lus quand même',
    async (key) => {
      unreadable.add(key);
      const { store } = await launch();
      expect(store.getState()).toMatchObject({ theme: mine, personal, loaded: true });
      expect(saved('ui.theme')).toEqual(mine);
      expect(saved('ui.themes')).toEqual(personal);
    },
  );

  it.each([
    ['avec la copie de l’apparence du lancement précédent', true],
    ['sans copie (premier lancement après une mise à jour)', false],
  ])(
    '« suivre le système » illisible, %s : le thème ne bascule pas d’après une valeur supposée',
    async (_cas, withCopy) => {
      if (withCopy) await launch();
      unreadable.add('ui.followSystem');
      // Thème clair, que le profil ne fait pas suivre le système, sous un système passé en sombre.
      const { store } = await launch(true);
      expect(store.getState().theme).toEqual(mine);
      if (withCopy) expect(store.getState().followSystem).toBe(false);
      expect(saved('ui.theme')).toEqual(mine);
    },
  );

  it.each(['ui.theme'])(
    '%s illisible : rien n’est écrit, ni au lancement ni par une retouche',
    async (key) => {
      unreadable.add(key);
      vi.resetModules();
      const store = (await import('./theme')).useThemeStore;
      await expect(store.getState().load()).rejects.toBeDefined();
      expect(store.getState().loaded).toBe(false);

      // Ctrl + (taille du texte), un préréglage, le bouton soleil / lune, un thème enregistré :
      // le magasin ne connaît que le thème par défaut, qui ne doit pas remplacer le vrai.
      const { setTheme, applyPreset, toggleDark, savePersonal, addPersonal } = store.getState();
      setTheme((t) => ({ ...t, layout: { ...t.layout, uiScale: 1.25 } }));
      applyPreset(preset('pivoine'));
      toggleDark();
      savePersonal('Nouveau');
      addPersonal([preset('ardoise')]);
      await vi.runAllTimersAsync();

      expect(saved('ui.theme')).toEqual(mine);
      expect(saved('ui.themes')).toEqual(personal);
    },
  );

  it('ui.themes illisible : le thème est lu, la liste n’est jamais réécrite', async () => {
    unreadable.add('ui.themes');
    const { store } = await launch();
    expect(store.getState()).toMatchObject({ theme: mine, loaded: true, personalUnreadable: true });
    const { savePersonal, addPersonal, renamePersonal, duplicatePersonal, deletePersonal } =
      store.getState();
    savePersonal('Nouveau');
    expect(addPersonal([preset('ardoise')])).toEqual([]);
    renamePersonal('perso-1', 'Autre');
    duplicatePersonal('perso-1');
    deletePersonal('perso-1');
    store.getState().setTheme((t) => ({ ...t, layout: { ...t.layout, uiScale: 1.25 } }));
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual(personal);
    // Le thème, lui, s'enregistre.
    expect(saved('ui.theme')).toEqual({ ...mine, layout: { ...mine.layout, uiScale: 1.25 } });

    // Lisible au lancement suivant : la liste revient, intacte.
    unreadable.clear();
    const next = await launch();
    expect(next.store.getState()).toMatchObject({ personal, personalUnreadable: false });
  });

  it.each([
    ['autre chose qu’une liste', { perso: 1 }],
    ['un élément qui n’est pas un thème', [{ ...preset('brume'), id: 'perso-1' }, 'abîmé']],
  ])('ui.themes lu mais inattendu (%s) : gardé tel quel', async (_cas, value) => {
    settings.set('ui.themes', structuredClone(value));
    const { store } = await launch();
    expect(store.getState()).toMatchObject({ personal: [], personalUnreadable: true });
    store.getState().savePersonal('Nouveau');
    await vi.runAllTimersAsync();
    expect(saved('ui.themes')).toEqual(value);
  });

  it('la lecture réussit ensuite : la retouche attendue s’applique au vrai thème', async () => {
    unreadable.add('ui.theme');
    vi.resetModules();
    const store = (await import('./theme')).useThemeStore;
    await expect(store.getState().load()).rejects.toBeDefined();

    unreadable.clear();
    store.getState().setTheme((t) => ({ ...t, layout: { ...t.layout, uiScale: 1.25 } }));
    // Visible tout de suite, sur le thème affiché.
    expect(store.getState().theme.layout.uiScale).toBe(1.25);
    await vi.runAllTimersAsync();

    const expected = { ...mine, layout: { ...mine.layout, uiScale: 1.25 } };
    expect(store.getState()).toMatchObject({ theme: expected, personal, loaded: true });
    expect(saved('ui.theme')).toEqual(expected);
    expect(saved('ui.themes')).toEqual(personal);
  });
});

describe('choisir un thème de l’autre luminosité que le système', () => {
  it('préréglage sombre sous un système clair : gardé au lancement suivant', async () => {
    const { store } = await launch(false);
    expect(store.getState().followSystem).toBe(true);
    store.getState().applyPreset(preset('figue'));
    await vi.runAllTimersAsync();
    // Même règle que le bouton soleil / lune : la luminosité est choisie, le suivi s'arrête.
    expect(store.getState().followSystem).toBe(false);

    const next = await launch(false);
    expect(next.first.id).toBe('figue');
    expect(next.store.getState()).toMatchObject({ theme: { id: 'figue' }, followSystem: false });
    expect(saved('ui.theme')).toMatchObject({ id: 'figue', palette: 'figue' });
  });

  it('thème personnel clair sous un système sombre : gardé, et sa copie enregistrée aussi', async () => {
    const light: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.themes', [structuredClone(light)]);
    const { store } = await launch(true);
    expect(store.getState().theme.id).toBe('koi-sombre');
    store.getState().applyPersonal('perso-1');
    await vi.runAllTimersAsync();

    const next = await launch(true);
    expect(next.first).toMatchObject({ id: 'perso-1', palette: 'brume' });
    expect(next.store.getState().theme).toMatchObject({ id: 'perso-1', palette: 'brume' });
    expect(saved('ui.themes')).toEqual([light]);
  });

  it('thème importé, sombre à couleurs personnalisées, sous un système clair : gardé', async () => {
    const imported: Theme = {
      ...preset('ardoise'),
      id: 'custom',
      name: 'Importé',
      colors: { accent: '#ff0066' },
    };
    const { store } = await launch(false);
    store.getState().chooseTheme(imported);
    await vi.runAllTimersAsync();
    expect(store.getState().followSystem).toBe(false);
    // « Revenir aux couleurs de la palette » (éditeur) : le thème reste sombre au lancement suivant.
    store.getState().setTheme(({ colors: _colors, ...rest }) => rest);
    await vi.runAllTimersAsync();

    const next = await launch(false);
    expect(next.first).toMatchObject({ id: 'custom', palette: 'ardoise' });
    expect(next.store.getState().theme).toMatchObject({ id: 'custom', palette: 'ardoise' });
  });

  it('thème de la luminosité du système : le suivi reste, et suit au lancement suivant', async () => {
    const { store } = await launch(false);
    store.getState().applyPreset(preset('pivoine'));
    await vi.runAllTimersAsync();
    expect(store.getState().followSystem).toBe(true);

    const next = await launch(true);
    expect(next.first.id).toBe('figue');
    expect(next.store.getState()).toMatchObject({ theme: { id: 'figue' }, followSystem: true });
  });

  it('profil neuf sous un système sombre : Koï de nuit, et le suivi reste actif', async () => {
    const { store } = await launch(true);
    expect(store.getState()).toMatchObject({ theme: { id: 'koi-sombre' }, followSystem: true });
    expect(settings.has('ui.followSystem')).toBe(false);
  });
});

/*
 * Garde-fou général : un profil retrouve exactement ce qu'il avait, lancement après lancement,
 * que le système soit en clair ou en sombre, avec ou sans « suivre le système ».
 */
describe('un profil retrouve exactement son apparence après un redémarrage', () => {
  const layout: Theme['layout'] = {
    sidebarSide: 'right',
    sidebarWidth: 320,
    contentWidth: 'wide',
    uiScale: 1.25,
  };
  const custom: Theme = {
    ...preset('brume'),
    id: 'custom',
    name: 'Brume (personnalisé)',
    codeColors: 'github',
    typography: { ...preset('brume').typography, contentFont: 'literata', baseSize: 18 },
    shape: { radius: 2, borderWidth: 2, shadow: 'none', halos: false },
    density: 'compact',
    motion: { enabled: true, duration: 0.5 },
    layout,
    customCss: '.page { letter-spacing: 0.01em; }',
  };
  const other: Theme = { ...preset('ardoise'), id: 'perso-2', name: 'Soir' };

  const PROFILES: Record<string, { theme: Theme; personal: Theme[] }> = {
    'préréglage retouché sans devenir personnel (code, largeur, barre latérale, taille du texte)': {
      theme: { ...preset('pivoine'), codeColors: 'github', layout },
      personal: [],
    },
    'thème retouché (formes, densité, police, vitesse, CSS)': { theme: custom, personal: [] },
    'thème à couleurs personnalisées': {
      theme: { ...custom, colors: { accent: '#ff0066' }, syntax: { keyword: '#aa00aa' } },
      personal: [],
    },
    'thème personnel actif': {
      theme: { ...custom, id: 'perso-1', name: 'Le mien' },
      personal: [{ ...custom, id: 'perso-1', name: 'Le mien' }, other],
    },
  };

  /** Le même thème dans l'autre luminosité, quand il suit le système. */
  const paired = (theme: Theme): Theme => {
    const pair = pairedTheme(theme);
    return { ...pair, layout: theme.layout };
  };

  describe.each(Object.entries(PROFILES))('%s', (_name, profile) => {
    describe.each([true, false])('suivre le système : %s', (followSystem) => {
      const follows = followSystem && !profile.theme.colors;

      beforeEach(() => {
        settings.set('ui.theme', structuredClone(profile.theme));
        settings.set('ui.themes', structuredClone(profile.personal));
        settings.set('ui.followSystem', followSystem);
        settings.set('ui.systemContrast', false);
        settings.set('ui.followPage', false);
        settings.set('ui.formatBar', true);
        settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
      });

      const expectProfile = (state: object, theme: Theme, personal: Theme[]) =>
        expect(state).toMatchObject({
          theme,
          personal,
          followSystem,
          systemContrast: false,
          followPage: false,
          formatBar: true,
          loaded: true,
        });

      it('même luminosité que le système : identique, et rien n’est réécrit', async () => {
        // Premier lancement sans copie de l'apparence (celui d'après la mise à jour qui
        // l'introduit), puis un second avec elle.
        for (const withCopy of [false, true]) {
          const { store, first } = await launch(profile.theme.dark);
          if (withCopy) expect(first).toEqual(profile.theme);
          expectProfile(store.getState(), profile.theme, profile.personal);
          expect(store.getState().theme).toEqual(profile.theme);
          expect(saved('ui.theme')).toEqual(profile.theme);
          expect(saved('ui.themes')).toEqual(profile.personal);
          expect(saved('ui.followSystem')).toBe(followSystem);
        }
      });

      it('système passé dans l’autre luminosité, puis revenu : rien n’est perdu', async () => {
        await launch(profile.theme.dark);

        // Autre luminosité : le thème associé s'il suit le système, le même sinon.
        const shown = follows ? paired(profile.theme) : profile.theme;
        const flipped = await launch(!profile.theme.dark);
        expect(flipped.first).toEqual(shown);
        expect(flipped.store.getState().theme).toEqual(shown);
        expectProfile(flipped.store.getState(), shown, profile.personal);
        // Le suivi du système ne change que l'affichage : rien n'est réécrit.
        expect(saved('ui.theme')).toEqual(profile.theme);
        expect(saved('ui.themes')).toEqual(profile.personal);
        // Seule la palette a changé : tout ce qui a été réglé est encore là.
        expect(shown).toMatchObject({
          codeColors: profile.theme.codeColors,
          layout: profile.theme.layout,
          density: profile.theme.density,
          motion: profile.theme.motion,
          customCss: profile.theme.customCss,
        });

        // Retour : exactement le thème de départ.
        const back = await launch(profile.theme.dark);
        expect(back.first).toEqual(profile.theme);
        expect(back.store.getState().theme).toEqual(profile.theme);
        expectProfile(back.store.getState(), profile.theme, profile.personal);
        expect(saved('ui.theme')).toEqual(profile.theme);
        expect(saved('ui.themes')).toEqual(profile.personal);
        expect(saved('ui.followSystem')).toBe(followSystem);
      });
    });
  });
});
