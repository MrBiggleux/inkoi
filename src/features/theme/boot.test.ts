import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOT_KEY, firstTheme, readBootAppearance, shownTheme, writeBootAppearance } from './boot';
import { PRESETS, type Theme } from './tokens';

const preset = (id: string) => PRESETS.find((p) => p.id === id)!;
const copyOf = (theme: Theme, followSystem = true, systemContrast = true) => ({
  theme,
  followSystem,
  systemContrast,
});

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('copie de l’apparence pour la première image', () => {
  it('écrite puis relue telle quelle', () => {
    const theme = {
      ...preset('lanterne-clair'),
      id: 'custom',
      name: 'Le mien',
      colors: { accent: '#ff0066' },
      shape: { ...preset('lanterne-clair').shape, radius: 3, halos: false },
    };
    writeBootAppearance(copyOf(theme, false, true));
    expect(readBootAppearance()).toEqual({ theme, followSystem: false, systemContrast: true });
  });

  it('ne contient que l’apparence, sous une clé au nom d’Inkoi', () => {
    writeBootAppearance(copyOf(preset('papeterie-clair')));
    expect(BOOT_KEY).toBe('inkoi.theme.boot');
    expect(Object.keys(localStorage)).toEqual([BOOT_KEY]);
    const stored = JSON.parse(localStorage.getItem(BOOT_KEY)!) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(['followSystem', 'systemContrast', 'theme', 'v']);
  });

  it('absente : rien', () => {
    expect(readBootAppearance()).toBeNull();
  });

  it.each([
    ['JSON abîmé', '{"v":1,"theme":'],
    ['autre chose qu’un objet', '"papeterie-clair"'],
    ['autre format', JSON.stringify({ v: 2, theme: { palette: 'papeterie-clair' } })],
    ['sans thème', JSON.stringify({ v: 1 })],
    ['palette inconnue', JSON.stringify({ v: 1, theme: { palette: 'darcula' } })],
  ])('illisible (%s) : ignorée', (_cas, raw) => {
    localStorage.setItem(BOOT_KEY, raw);
    expect(readBootAppearance()).toBeNull();
  });

  it('thème incomplet : complété d’après le préréglage de sa palette', () => {
    localStorage.setItem(BOOT_KEY, JSON.stringify({ v: 1, theme: { palette: 'brume' } }));
    expect(readBootAppearance()).toEqual(copyOf(preset('brume')));
  });

  it('stockage refusé : ni erreur, ni copie', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refusé');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('plein');
    });
    expect(() => writeBootAppearance(copyOf(preset('koi-clair')))).not.toThrow();
    expect(readBootAppearance()).toBeNull();
  });
});

describe('thème de la première image', () => {
  it('celui de la copie quand le système n’a pas changé', () => {
    const copy = copyOf(preset('papeterie-clair'));
    expect(firstTheme(copy, false)).toBe(copy.theme);
  });

  it('son thème associé quand le système a changé de luminosité et qu’il le suit', () => {
    const theme = {
      ...preset('papeterie-clair'),
      layout: { ...preset('papeterie-clair').layout, sidebarWidth: 380, uiScale: 1.25 },
    };
    const first = firstTheme(copyOf(theme), true);
    expect(first.id).toBe('papeterie-sombre');
    // La disposition et la taille du texte choisies restent (`keepSidebarLayout`).
    expect(first.layout).toMatchObject({ sidebarWidth: 380, uiScale: 1.25 });
  });

  it('inchangé sans suivi du système, ou avec des couleurs personnalisées', () => {
    const light = preset('papeterie-clair');
    expect(firstTheme(copyOf(light, false), true)).toBe(light);
    const custom = { ...light, id: 'custom', colors: { accent: '#ff0066' } };
    expect(firstTheme(copyOf(custom), true)).toBe(custom);
  });
});

describe('thème personnel : la règle de la première image est celle du magasin (`shownTheme`)', () => {
  const mine: Theme = {
    ...preset('brume'),
    id: 'perso-1',
    name: 'Bureau',
    colors: { accent: '#ff0066' },
  };
  const { colors: _colors, ...plain } = mine;
  const dark: Theme = { ...plain, palette: 'ardoise', dark: true };

  it('la copie est gardée avec l’apparence, et relue', () => {
    writeBootAppearance({ ...copyOf(dark), personal: mine });
    expect(readBootAppearance()).toEqual({ ...copyOf(dark), personal: mine });
  });

  it('sur la palette de sa copie, il la montre, couleurs comprises', () => {
    expect(shownTheme(plain, mine, false, false)).toEqual(mine);
    // Par le suivi du système, depuis la palette associée.
    expect(firstTheme({ ...copyOf(dark), personal: mine }, false)).toEqual(mine);
  });

  it('les couleurs de la copie ne figent pas la famille : il suit le système', () => {
    expect(shownTheme(mine, mine, true, true)).toEqual(dark);
  });

  it('des couleurs retouchées sur la palette associée la figent, comme pour un préréglage', () => {
    const tinted = { ...dark, colors: { accent: '#00ccff' } };
    expect(shownTheme(tinted, mine, true, false)).toBe(tinted);
  });

  it('copie inconnue (liste illisible) : ses couleurs figent la famille, rien ne se perd', () => {
    expect(shownTheme(mine, undefined, true, true)).toBe(mine);
  });

  it('la disposition de la barre latérale reste celle de l’écran', () => {
    const wide = { ...plain, layout: { ...plain.layout, sidebarWidth: 380, uiScale: 1.25 } };
    expect(shownTheme(wide, mine, false, false).layout).toMatchObject({
      sidebarWidth: 380,
      uiScale: 1.25,
    });
  });
});
