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
