import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = new Map<string, unknown>();
/** Le moteur ne répond pas tant que ce n'est pas `null` (lecture qui traîne). */
let stalled: Promise<void> | null = null;
vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: async (key: string) => {
      if (stalled) await stalled;
      return settings.get(key) ?? null;
    },
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
  },
}));

// jsdom n'a pas `matchMedia` : requêtes du système réglées par chaque test.
const media = { dark: false, contrast: false, forced: false };
window.matchMedia = ((query: string) => ({
  get matches() {
    return (
      (query.includes('prefers-color-scheme: dark') && media.dark) ||
      (query.includes('prefers-contrast: more') && media.contrast) ||
      (query.includes('forced-colors: active') && media.forced)
    );
  },
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const root = document.documentElement;

/** Nouveau lancement : modules rechargés, document sans thème, comme une fenêtre qui s'ouvre. */
async function launch() {
  vi.resetModules();
  for (const name of Object.keys(root.dataset)) delete root.dataset[name];
  root.removeAttribute('style');
  const { startAppearance, FIRST_PAINT_LIMIT } = await import('./firstPaint');
  const { useThemeStore } = await import('@/store/theme');
  const { PRESETS } = await import('@/features/theme/tokens');
  const { writeBootAppearance } = await import('@/features/theme/boot');
  return {
    startAppearance,
    FIRST_PAINT_LIMIT,
    store: useThemeStore,
    writeBootAppearance,
    preset: (id: string) => PRESETS.find((p) => p.id === id)!,
  };
}

/** Garde une copie de l'apparence, comme l'aurait fait le lancement précédent. */
async function keepCopy(id: string, flags = { followSystem: true, systemContrast: true }) {
  const { writeBootAppearance, preset } = await launch();
  writeBootAppearance({ theme: preset(id), ...flags });
}

/**
 * Ce que la fenêtre montre, changement après changement : la palette posée sur le document, et si
 * l'application est visible (`data-boot` absent). Rejoué d'après les mutations du document, dans
 * l'ordre : chaque relevé donne l'ancienne valeur d'un attribut, la nouvelle est l'ancienne du
 * relevé suivant du même attribut, ou sa valeur d'aujourd'hui.
 */
function watchScreen() {
  const names = ['data-palette', 'data-boot'] as const;
  const state = Object.fromEntries(names.map((name) => [name, root.getAttribute(name)]));
  const records: MutationRecord[] = [];
  // Les relevés arrivent à la fin de chaque tâche ; les derniers sont pris à la lecture.
  const observer = new MutationObserver((list) => records.push(...list));
  observer.observe(root, {
    attributes: true,
    attributeOldValue: true,
    attributeFilter: [...names],
  });
  return {
    /** Palettes vues pendant que l'application était visible. */
    visible() {
      records.push(...observer.takeRecords());
      const shown = new Set<string | null>();
      const now = { ...state };
      records.forEach((record, index) => {
        const name = record.attributeName!;
        const next = records.slice(index + 1).find((later) => later.attributeName === name);
        now[name] = next ? next.oldValue : root.getAttribute(name);
        if (now['data-boot'] === null) shown.add(now['data-palette']);
      });
      return [...shown];
    },
    stop: () => observer.disconnect(),
  };
}

beforeEach(() => {
  settings.clear();
  localStorage.clear();
  stalled = null;
  Object.assign(media, { dark: false, contrast: false, forced: false });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('première image, copie de l’apparence présente', () => {
  it('le thème du profil est posé avant le premier rendu, sans rien attendre', async () => {
    await keepCopy('papeterie-clair');
    settings.set('ui.theme', { id: 'papeterie-clair', palette: 'papeterie-clair' });
    const { startAppearance, store } = await launch();
    startAppearance();
    // Synchrone : aucune lecture du moteur n'a encore répondu.
    expect(store.getState().loaded).toBe(false);
    expect(root.dataset).toMatchObject({ palette: 'papeterie-clair', kind: 'light', halos: 'on' });
    expect(root.dataset.boot).toBeUndefined();
    // Formes, densité et taille du texte comprises.
    expect(root.style.getPropertyValue('--radius')).toBe('12px');
    expect(root.style.getPropertyValue('--space')).toBe('8px');
    expect(root.style.getPropertyValue('--ui-scale')).toBe('1');
  });

  it('un profil sur Papeterie ne montre jamais Koï, du lancement à la fin de la lecture', async () => {
    await keepCopy('papeterie-clair');
    settings.set('ui.theme', { id: 'papeterie-clair', palette: 'papeterie-clair' });
    settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
    const { startAppearance, store } = await launch();
    const screen = watchScreen();
    startAppearance();
    await store.getState().load();
    expect(screen.visible()).toEqual(['papeterie-clair']);
    screen.stop();
  });

  it('thème sombre : sombre dès la première image', async () => {
    media.dark = true;
    await keepCopy('lanterne-sombre');
    const { startAppearance } = await launch();
    startAppearance();
    expect(root.dataset).toMatchObject({ palette: 'lanterne-sombre', kind: 'dark' });
    expect(root.style.colorScheme).toBe('dark');
  });

  it('suivre le système : le thème associé si le système a changé de luminosité', async () => {
    await keepCopy('koi-clair');
    media.dark = true;
    const { startAppearance } = await launch();
    startAppearance();
    expect(root.dataset).toMatchObject({ palette: 'koi-sombre', kind: 'dark' });
  });

  it('contraste élevé demandé par le système : la palette de contraste de la famille', async () => {
    await keepCopy('papeterie-sombre');
    media.dark = true;
    media.contrast = true;
    const { startAppearance } = await launch();
    startAppearance();
    expect(root.dataset).toMatchObject({ palette: 'contraste-sombre', kind: 'dark' });
    expect(root.dataset.forced).toBeUndefined();
  });

  it('couleurs forcées : couleurs du système', async () => {
    await keepCopy('papeterie-clair');
    media.forced = true;
    const { startAppearance } = await launch();
    startAppearance();
    expect(root.dataset).toMatchObject({ palette: 'contraste-clair', forced: 'on' });
  });

  it('contraste du système non suivi : la palette du thème', async () => {
    await keepCopy('papeterie-clair', { followSystem: true, systemContrast: false });
    media.contrast = true;
    const { startAppearance } = await launch();
    startAppearance();
    expect(root.dataset.palette).toBe('papeterie-clair');
  });
});

describe('première image, sans copie de l’apparence', () => {
  it('profil qui a déjà servi (premier lancement après la mise à jour) : rien n’est montré avant Papeterie', async () => {
    settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
    const { startAppearance, store } = await launch();
    const screen = watchScreen();
    startAppearance();
    // En attente : l'application est montée, mais invisible, et la lecture est déjà lancée.
    expect(root.dataset.boot).toBe('pending');
    await store.getState().load();
    await Promise.resolve();
    expect(root.dataset.boot).toBeUndefined();
    expect(root.dataset.palette).toBe('papeterie-clair');
    expect(screen.visible()).toEqual(['papeterie-clair']);
    screen.stop();
  });

  it('thème enregistré dans le moteur : montré d’emblée, sans passer par celui par défaut', async () => {
    media.dark = true;
    settings.set('ui.theme', { id: 'lanterne-sombre', palette: 'lanterne-sombre' });
    const { startAppearance, store } = await launch();
    const screen = watchScreen();
    startAppearance();
    await store.getState().load();
    await Promise.resolve();
    expect(screen.visible()).toEqual(['lanterne-sombre']);
    screen.stop();
  });

  it('profil neuf : Koï, et la copie est gardée pour le lancement suivant', async () => {
    const { startAppearance, store } = await launch();
    const screen = watchScreen();
    startAppearance();
    await store.getState().load();
    await Promise.resolve();
    expect(screen.visible()).toEqual(['koi-clair']);
    screen.stop();
    // Lancement suivant : plus d'attente.
    const next = await launch();
    next.startAppearance();
    expect(root.dataset.boot).toBeUndefined();
    expect(root.dataset.palette).toBe('koi-clair');
  });

  it('moteur qui ne répond pas : la fenêtre se montre quand même, au bout du délai', async () => {
    vi.useFakeTimers();
    let answer = () => {};
    stalled = new Promise<void>((resolve) => {
      answer = resolve;
    });
    settings.set('ui.theme', { id: 'papeterie-clair', palette: 'papeterie-clair' });
    const { startAppearance, FIRST_PAINT_LIMIT } = await launch();
    startAppearance();
    vi.advanceTimersByTime(FIRST_PAINT_LIMIT - 1);
    expect(root.dataset.boot).toBe('pending');
    vi.advanceTimersByTime(1);
    expect(root.dataset.boot).toBeUndefined();
    expect(root.dataset.palette).toBe('koi-clair');
    answer();
  });
});

describe('page vide d’avant le démarrage (public/first-paint.js)', () => {
  const ROOT = path.resolve(__dirname, '../..');
  const script = readFileSync(path.join(ROOT, 'public/first-paint.js'), 'utf8');
  const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = readFileSync(path.join(ROOT, 'src/styles/themes.css'), 'utf8');
  /** Exécute le script comme le navigateur, avant l'application. */
  const run = () => {
    delete root.dataset.bootKind;
    // Le fichier tel qu'il est servi, sans passer par un module.
    new Function(script)();
    return root.dataset.bootKind;
  };
  const keep = async (
    id: string,
    flags = { followSystem: false, systemContrast: true },
    colors?: Record<string, string>,
  ) => {
    const { writeBootAppearance, preset } = await launch();
    const theme = colors ? { ...preset(id), id: 'custom', colors } : preset(id);
    writeBootAppearance({ theme, ...flags });
  };

  it('chargé par index.html avant l’application, d’un fichier à part : aucun script en ligne', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.map(([, attributes]) => /src="([^"]+)"/.exec(attributes)?.[1])).toEqual([
      '/first-paint.js',
      '/src/main.tsx',
    ]);
    // Politique de sécurité du contenu (`script-src 'self'`) : rien entre les balises.
    for (const [, , body] of scripts) expect(body.trim()).toBe('');
    // Bloquant : ni module, ni `defer`, ni `async`, qui s'exécuteraient après la première image.
    expect(scripts[0][1]).not.toMatch(/type=|defer|async/);
  });

  it('lit la copie de l’apparence sous sa clé', async () => {
    const { BOOT_KEY } = await import('@/features/theme/boot');
    expect(script).toContain(`getItem('${BOOT_KEY}')`);
  });

  it('thème sombre gardé sans suivre le système : page vide sombre', async () => {
    await keep('lanterne-sombre');
    expect(run()).toBe('dark');
  });

  it('thème clair gardé sans suivre le système : page vide claire', async () => {
    await keep('papeterie-clair');
    expect(run()).toBe('light');
  });

  it('le thème suit le système : rien à poser, la page vide le suit d’elle-même', async () => {
    await keep('lanterne-sombre', { followSystem: true, systemContrast: true });
    expect(run()).toBeUndefined();
  });

  it('couleurs personnalisées : la famille est fixée, même en suivant le système', async () => {
    await keep(
      'papeterie-sombre',
      { followSystem: true, systemContrast: true },
      { accent: '#ff0066' },
    );
    expect(run()).toBe('dark');
  });

  it('couleurs de la copie d’un thème personnel, sur sa palette : la famille n’est pas fixée', async () => {
    const { writeBootAppearance, preset } = await launch();
    const mine = {
      ...preset('brume'),
      id: 'perso-1',
      name: 'Bureau',
      colors: { accent: '#ff0066' },
    };
    writeBootAppearance({ theme: mine, personal: mine, followSystem: true, systemContrast: true });
    expect(run()).toBeUndefined();
    // Sur la palette associée, des couleurs retouchées là fixent la famille.
    const dark = { ...mine, palette: 'ardoise' as const, dark: true };
    writeBootAppearance({ theme: dark, personal: mine, followSystem: true, systemContrast: true });
    expect(run()).toBe('dark');
  });

  it.each([
    ['pas de copie', null],
    ['JSON abîmé', '{"v":1,"theme":'],
    ['autre format', JSON.stringify({ v: 2, theme: { dark: true }, followSystem: false })],
    // `boot.ts` ignore une copie dont la palette est inconnue : la page vide aussi.
    [
      'palette inconnue',
      JSON.stringify({ v: 1, theme: { palette: 'darcula', dark: true }, followSystem: false }),
    ],
  ])('%s : rien, sans erreur', async (_cas, raw) => {
    const { BOOT_KEY } = await import('@/features/theme/boot');
    if (raw) localStorage.setItem(BOOT_KEY, raw);
    expect(run()).toBeUndefined();
  });

  /*
   * Même lecture que `boot.ts` (`readBootAppearance`, `parseTheme`, `shownTheme`) pour une copie
   * que le magasin n'aurait pas écrite : la luminosité vient de la palette, et des couleurs vides
   * ne sont pas des couleurs.
   */
  describe('même lecture que boot.ts', () => {
    const write = async (data: object) => {
      const { BOOT_KEY } = await import('@/features/theme/boot');
      localStorage.setItem(BOOT_KEY, JSON.stringify({ v: 1, ...data }));
    };
    /** Luminosité de la première image selon `boot.ts`, quand elle ne suit pas le système. */
    const bootKind = async () => {
      const { readBootAppearance, firstTheme } = await import('@/features/theme/boot');
      const copy = readBootAppearance()!;
      const themeA = firstTheme(copy, false);
      const themeB = firstTheme(copy, true);
      // Le thème ne dépend pas du système : il a une luminosité fixe.
      return themeA.dark === themeB.dark ? (themeA.dark ? 'dark' : 'light') : undefined;
    };

    it('chaque palette donne sa luminosité, sans dépendre d’un champ `dark`', async () => {
      const { PALETTES } = await import('@/features/theme/palettes');
      for (const palette of PALETTES) {
        await write({ theme: { palette: palette.id }, followSystem: false });
        expect([palette.id, run()]).toEqual([palette.id, palette.kind]);
        expect(await bootKind()).toBe(palette.kind);
      }
    });

    it('la table du script a exactement les palettes de palettes.ts', async () => {
      const { PALETTES } = await import('@/features/theme/palettes');
      const table = /var KINDS = \{([^}]*)\}/.exec(script)![1];
      const kinds = Object.fromEntries(
        // Clés avec ou sans apostrophes (Prettier les retire quand elles sont inutiles).
        [...table.matchAll(/'?([a-z-]+)'?: '(light|dark)'/g)].map(([, id, kind]) => [id, kind]),
      );
      expect(kinds).toEqual(Object.fromEntries(PALETTES.map((p) => [p.id, p.kind])));
    });

    it('un champ `dark` contraire à la palette ne compte pas', async () => {
      await write({ theme: { palette: 'ardoise', dark: false }, followSystem: false });
      expect(run()).toBe('dark');
      expect(await bootKind()).toBe('dark');
    });

    it('des couleurs vides ne figent pas la famille', async () => {
      await write({ theme: { palette: 'ardoise', dark: true, colors: {} }, followSystem: true });
      expect(run()).toBeUndefined();
      expect(await bootKind()).toBeUndefined();
    });

    it('une copie de thème personnel d’une palette inconnue ne compte pas', async () => {
      const theme = {
        id: 'perso-1',
        palette: 'ardoise',
        dark: true,
        colors: { accent: '#ff0066' },
      };
      await write({ theme, personal: { ...theme, palette: 'darcula' }, followSystem: true });
      expect(run()).toBe('dark');
      expect(await bootKind()).toBe('dark');
    });
  });

  it('la feuille de style donne cette luminosité à la page vide, tant que le thème n’est pas posé', () => {
    for (const kind of ['light', 'dark'])
      expect(css).toContain(
        `:root:not([data-palette])[data-boot-kind='${kind}'] {\n  color-scheme: ${kind} !important;\n}`,
      );
  });

  it('le thème posé, l’indication est retirée', async () => {
    await keep('lanterne-sombre');
    const { startAppearance } = await launch();
    root.dataset.bootKind = 'dark';
    startAppearance();
    expect(root.dataset.bootKind).toBeUndefined();
    expect(root.dataset).toMatchObject({ palette: 'lanterne-sombre', kind: 'dark' });
  });
});
