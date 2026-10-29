import { describe, expect, it } from 'vitest';
import css from '../../styles/themes.css?raw';
import { CODE_COLORS, HIGH_CONTRAST_PALETTES, PALETTES, paletteInfo } from './palettes';

/** Variables `#rrggbb` d'un bloc de themes.css (`[data-palette='…']`, coloration du code…). */
function variables(selector: string): Record<string, string> {
  const escaped = selector.replace(/[[\]]/g, '\\$&');
  const block = new RegExp(`${escaped} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]),
  );
}
const palette = (id: string) => variables(`[data-palette='${id}']`);

/** Rapport de contraste WCAG entre deux couleurs. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TOKENS = [
  'bg',
  'bg-elev',
  'bg-elev-2',
  'bg-hover',
  'text',
  'text-muted',
  'text-faint',
  'border',
  'border-strong',
  'accent',
  'on-accent',
  'error',
  'ok',
  'warn',
  'syn-keyword',
  'syn-string',
  'syn-number',
  'syn-comment',
  'syn-type',
  'syn-function',
  'syn-property',
  'syn-constant',
  'syn-link',
];

describe('palettes (ADR 0010)', () => {
  it('chaque palette a tous ses jetons dans themes.css', () => {
    for (const { id } of PALETTES)
      expect(Object.keys(palette(id)).sort(), id).toEqual([...TOKENS].sort());
  });

  it('palettes associées de familles opposées', () => {
    for (const p of PALETTES) {
      expect(paletteInfo(p.pair).kind, p.id).not.toBe(p.kind);
      expect(paletteInfo(p.pair).pair, p.id).toBe(p.id);
    }
  });

  it('une palette à contraste élevé par famille', () => {
    expect(paletteInfo(HIGH_CONTRAST_PALETTES.light)).toMatchObject({
      kind: 'light',
      highContrast: true,
    });
    expect(paletteInfo(HIGH_CONTRAST_PALETTES.dark)).toMatchObject({
      kind: 'dark',
      highContrast: true,
    });
  });

  it.each(PALETTES.map((p) => [p.id, !!p.highContrast] as const))(
    '%s : contrastes WCAG',
    (id, highContrast) => {
      const v = palette(id);
      // Texte : 4,5:1 au moins (AA), 7:1 en contraste élevé (AAA), survol compris.
      const minimum = highContrast ? 7 : 4.5;
      const fonds = ['bg', 'bg-elev', 'bg-elev-2'];
      for (const bg of highContrast ? [...fonds, 'bg-hover'] : fonds) {
        for (const text of ['text', 'text-muted', 'text-faint'])
          expect(contrast(v[text], v[bg]), `${text} / ${bg}`).toBeGreaterThanOrEqual(minimum);
      }
      for (const bg of fonds) {
        for (const [name, color] of Object.entries(v)) {
          // Liens, erreurs et code se lisent comme du texte.
          if (/^(syn-|error$)/.test(name))
            expect(contrast(color, v[bg]), `${name} / ${bg}`).toBeGreaterThanOrEqual(4.5);
          // États (icônes, pastilles) : 3:1, comme un composant d'interface.
          if (/^(ok|warn)$/.test(name))
            expect(contrast(color, v[bg]), `${name} / ${bg}`).toBeGreaterThanOrEqual(
              highContrast ? 4.5 : 3,
            );
          if (highContrast && name === 'border-strong')
            expect(contrast(color, v[bg]), `${name} / ${bg}`).toBeGreaterThanOrEqual(3);
        }
      }
      for (const bg of ['bg', 'bg-elev'])
        expect(contrast(v['accent'], v[bg]), `accent / ${bg}`).toBeGreaterThanOrEqual(minimum);
      expect(contrast(v['accent'], v['on-accent'])).toBeGreaterThanOrEqual(minimum);
    },
  );

  it('accents d’Inkoi : encre de Chine sur Papeterie et Lanterne', () => {
    expect(palette('papeterie-clair')['accent']).toBe('#3f5170');
    expect(palette('lanterne-sombre')['accent']).toBe('#a9b8d4');
  });
});

describe('coloration du code', () => {
  it('chaque famille définit les neuf couleurs pour chacune de ses familles de thème', () => {
    for (const { id, kinds } of CODE_COLORS.filter((c) => c.id !== 'auto'))
      for (const kind of kinds)
        expect(
          Object.keys(variables(`[data-code-colors='${id}'][data-kind='${kind}']`)),
          `${id} ${kind}`,
        ).toHaveLength(9);
  });
});

describe('couleurs forcées', () => {
  it('couleurs du système, sans laisser le navigateur les imposer', () => {
    const forced = /:root\[data-forced='on'\] \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(forced).toContain('forced-color-adjust: none');
    for (const name of ['--bg: Canvas', '--text: CanvasText', '--accent: Highlight'])
      expect(forced).toContain(name);
  });
});

describe('jetons de famille', () => {
  const famille = (kind: 'light' | 'dark') =>
    variables(kind === 'light' ? ":root,\n[data-kind='light']" : "[data-kind='dark']");
  const FONDS = { light: palette('papeterie-clair'), dark: palette('papeterie-sombre') };

  it.each(['light', 'dark'] as const)('%s : teintes et types de page lisibles (3:1)', (kind) => {
    const v = famille(kind);
    const teintes = Object.entries(v).filter(([n]) => /^(hue|kind)-/.test(n));
    expect(teintes).toHaveLength(14);
    for (const [name, color] of teintes)
      for (const bg of ['bg', 'bg-elev'])
        expect(contrast(color, FONDS[kind][bg]), `${name} / ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it.each(['light', 'dark'] as const)('%s : huit séries de graphiques', (kind) => {
    expect(Object.keys(famille(kind)).filter((n) => n.startsWith('series-'))).toHaveLength(8);
  });
});
