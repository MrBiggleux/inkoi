import { describe, expect, it } from 'vitest';
import css from '../../styles/themes.css?raw';
import { PAGE_BACKDROPS, PAGE_BACKGROUNDS } from './contentColors';
import { contrastRatio, parseColor, type Rgba } from './contrast';
import { PALETTES, type ThemeKind } from './palettes';

/**
 * Halos (ADR 0019 §3) : deux lueurs de l'accent sur le fond de la coque. Ces tests refont le
 * calcul de themes.css dans le pire des cas, le coin de la fenêtre, où le halo est entier, et
 * vérifient que tout ce qui se lit sur la coque y garde les seuils des palettes (themes.test.ts)
 * et des teintes de coque (contentColors.test.ts).
 */

/** Corps d'un bloc de themes.css, d'après son sélecteur exact. */
function block(selector: string): string {
  const escaped = selector.replace(/[[\]^()]/g, '\\$&');
  const body = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1];
  if (body === undefined) throw new Error(`bloc introuvable : ${selector}`);
  return body;
}
/** Variables `#rrggbb` d'un bloc. */
const hexes = (body: string): Record<string, string> =>
  Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]),
  );
/** Valeur d'une variable d'un bloc, telle qu'elle est écrite. */
const value = (body: string, name: string): string => {
  const found = new RegExp(`--${name}:\\s*([^;]+);`).exec(body)?.[1];
  if (found === undefined) throw new Error(`variable introuvable : --${name}`);
  return found.trim();
};
const percent = (text: string) => parseFloat(text) / 100;

const FAMILY_BLOCKS: Record<ThemeKind, string> = {
  light: block(":root,\n[data-kind='light']"),
  dark: block("[data-kind='dark']"),
};
/**
 * Réglages des halos d'une famille : voile, part de l'accent dans le voile, opacité du halo le
 * plus fort. `tinted` : ceux d'une coque teintée par sa page (`--halo-tint-*`).
 */
const halo = (kind: ThemeKind, tinted: boolean) => {
  const body = FAMILY_BLOCKS[kind];
  const name = (token: string) => (tinted ? `halo-tint-${token}` : `halo-${token}`);
  return {
    veil: value(body, 'halo-veil') === 'white' ? 255 : 0,
    tone: percent(value(body, name('tone'))),
    alpha: Math.max(percent(value(body, name('a'))), percent(value(body, name('b')))),
  };
};

const HALOS = block(':root,\n[data-palette],\n[data-shell-tint]');

/** `color-mix(in srgb, a p, b)` : mélange des composantes sRGB, comme le navigateur. */
const mix = (a: Rgba, b: Rgba, p: number): Rgba => ({
  r: a.r * p + b.r * (1 - p),
  g: a.g * p + b.g * (1 - p),
  b: a.b * p + b.b * (1 - p),
  a: 1,
});
const rgb = (hex: string) => parseColor(hex)!;
const css255 = ({ r, g, b }: Rgba) => `rgb(${r} ${g} ${b})`;

/** Fond de la coque au coin de la fenêtre : le halo entier, de l'accent donné, posé dessus. */
function haloed(fond: string, accent: string, kind: ThemeKind, tinted = false): string {
  const { veil, tone, alpha } = halo(kind, tinted);
  const color = mix(rgb(accent), { r: veil, g: veil, b: veil, a: 1 }, tone);
  return css255(mix(color, rgb(fond), alpha));
}
const contrast = (foreground: string, background: string) => contrastRatio(foreground, background)!;

/** Seuil d'un jeton de palette lu sur la coque : texte, accent, erreurs et code à 4,5:1, états à 3:1. */
const minimumOf = (token: string) =>
  /^(text|text-muted|text-faint|accent|error)$|^syn-/.test(token)
    ? 4.5
    : /^(ok|warn)$/.test(token)
      ? 3
      : 0;

const ordinary = PALETTES.filter((p) => !p.highContrast).map((p) => ({
  ...p,
  vars: hexes(block(`[data-palette='${p.id}']`)),
}));
const family = (kind: ThemeKind) =>
  Object.entries(hexes(FAMILY_BLOCKS[kind])).filter(([name]) => /^(hue|kind)-/.test(name));

describe('halos (ADR 0019 §3)', () => {
  it('déclarés dans themes.css : deux dégradés radiaux dérivés de l’accent', () => {
    expect(value(HALOS, 'halo-color')).toContain('var(--halo-accent, var(--accent))');
    expect(value(HALOS, 'halo-1')).toContain('var(--halo-color) var(--halo-a)');
    expect(value(HALOS, 'halo-2')).toContain('var(--halo-color) var(--halo-b)');
    expect(value(HALOS, 'halos').match(/radial-gradient\(/g)).toHaveLength(2);
  });

  it('aux coins opposés, sans se recouvrir', () => {
    const gradients = [
      ...value(HALOS, 'halos').matchAll(
        /radial-gradient\(\s*([\d.]+)% ([\d.]+)% at (\d+)% (\d+)%,[^,]+,\s*transparent ([\d.]+)%\s*\)/g,
      ),
    ].map(([, width, height, x, y, stop]) => ({
      // Rayons utiles du halo, en part de la fenêtre.
      width: percent(width) * percent(stop),
      height: percent(height) * percent(stop),
      corner: `${x} ${y}`,
    }));
    expect(gradients.map((g) => g.corner)).toEqual(['0 0', '100 100']);
    expect(gradients[0].width + gradients[1].width).toBeLessThan(1);
    expect(gradients[0].height + gradients[1].height).toBeLessThan(1);
  });

  it('absents en contraste élevé et en couleurs forcées, coupés par le réglage « Halos »', () => {
    const off = /\n([^{}]*)\{\s*--halos: none;\s*\}/.exec(css)?.[1] ?? '';
    for (const selector of [
      "[data-halos='off']",
      "[data-palette^='contraste']",
      "[data-forced='on']",
    ])
      expect(off).toContain(selector);
    // Y compris là où les halos sont recomposés : palette locale, coque teintée.
    expect(off).toContain(':is([data-palette], [data-shell-tint])');
    // Les palettes à contraste élevé portent bien ce préfixe.
    for (const p of PALETTES.filter((p) => p.highContrast)) expect(p.id).toMatch(/^contraste/);
  });

  it.each(ordinary.map((p) => [p.id, p] as const))(
    '%s : texte, accent, états et code gardent leurs seuils sous le halo',
    (_id, palette) => {
      const fond = haloed(palette.vars['bg-elev'], palette.vars['accent'], palette.kind);
      for (const [token, color] of Object.entries(palette.vars)) {
        const minimum = minimumOf(token);
        if (minimum) expect(contrast(color, fond), token).toBeGreaterThanOrEqual(minimum);
      }
      // Teintes des étiquettes et des types de page (icônes de l'arbre) : 3:1.
      for (const [token, color] of family(palette.kind))
        expect(contrast(color, fond), token).toBeGreaterThanOrEqual(3);
    },
  );

  // Coque teintée par sa page (§1) : le halo prend l'accent de la teinte, sur le fond des barres,
  // avec les réglages plus pâles de sa famille.
  it('une coque teintée prend les réglages `--halo-tint-*` de sa famille', () => {
    // La règle propre à la coque teintée, pas le bloc commun qui finit par le même sélecteur.
    const rule = /\*\/\n\[data-shell-tint\] \{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    for (const token of ['tone', 'a', 'b'])
      expect(value(rule![1], `halo-${token}`)).toBe(`var(--halo-tint-${token})`);
    // Après les familles, à spécificité égale : la coque peut porter `data-kind`.
    expect(rule!.index).toBeGreaterThan(css.indexOf("\n[data-kind='dark'] {"));
  });

  const tints = [
    ...PAGE_BACKGROUNDS.map((b) => ({ name: `fond ${b.id}`, shell: b.shell })),
    ...PAGE_BACKDROPS.map((b) => ({ name: `arrière-plan ${b.id}`, shell: b.shell })),
  ].flatMap(({ name, shell }) =>
    (['light', 'dark'] as const).map((kind) => ({
      name: `${name} (${kind})`,
      kind,
      tint: shell[kind],
    })),
  );

  it.each(tints.map((t) => [t.name, t] as const))(
    'coque teintée, %s : mêmes seuils sous le halo de sa teinte',
    (_name, { kind, tint }) => {
      const fond = haloed(tint.elev, tint.accent, kind, true);
      for (const token of ['text', 'muted', 'accent'] as const)
        expect(contrast(tint[token], fond), token).toBeGreaterThanOrEqual(4.5);
      // États et code restent ceux de la palette de l'application.
      for (const palette of ordinary.filter((p) => p.kind === kind))
        for (const [token, color] of Object.entries(palette.vars)) {
          const minimum = /^(error$|syn-)/.test(token) ? 4.5 : /^(ok|warn)$/.test(token) ? 3 : 0;
          if (minimum)
            expect(contrast(color, fond), `${palette.id} ${token}`).toBeGreaterThanOrEqual(minimum);
        }
      for (const [token, color] of family(kind))
        expect(contrast(color, fond), token).toBeGreaterThanOrEqual(3);
    },
  );
});
