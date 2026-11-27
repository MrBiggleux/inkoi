import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOOK_COVERS,
  COVER_GRADIENTS,
  PAGE_ACCENTS,
  PAGE_BACKGROUNDS,
  PAGE_ON_ACCENT,
  PAGE_TEXTS,
  PAPER_PALETTES,
  SHEET_FILLS,
  SHEET_ON_FILL,
  SHEET_RULE_STYLES,
  TEXT_COLORS,
} from './contentColors';

const SRC = path.resolve(__dirname, '../..');

/** Fichiers de `src/` d'une extension, chemins relatifs à `src/`. */
function files(extensions: string[]): string[] {
  return (readdirSync(SRC, { recursive: true }) as string[])
    .filter((f) => extensions.includes(path.extname(f)))
    .map((f) => f.split(path.sep).join('/'));
}

/** Rapport de contraste WCAG entre deux couleurs `#rrggbb`. */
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

describe('aucune couleur en dur (ADR 0010)', () => {
  it('aucune couleur dans le CSS hors de styles/themes.css', () => {
    const fautifs = files(['.css'])
      .filter((f) => f !== 'styles/themes.css')
      .flatMap((f) =>
        readFileSync(path.join(SRC, f), 'utf8')
          .split('\n')
          .map((ligne, i) => ({ f, i, ligne }))
          .filter(({ ligne }) => /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(/i.test(ligne)),
      )
      .map(({ f, i, ligne }) => `${f}:${i + 1} ${ligne.trim()}`);
    expect(fautifs).toEqual([]);
  });

  it('aucune couleur dans le code hors des couleurs de contenu', () => {
    // Exceptions : couleurs de contenu, migration des thèmes de la v0.1 (fonds des anciens
    // thèmes d'éditeurs), tests et leurs données.
    const permis = new Set(['features/theme/contentColors.ts', 'features/theme/tokens.ts']);
    const fautifs = files(['.ts', '.tsx'])
      .filter((f) => !permis.has(f) && !/\.test\.tsx?$|test-fixtures/.test(f))
      .flatMap((f) =>
        readFileSync(path.join(SRC, f), 'utf8')
          .split('\n')
          .map((ligne, i) => ({ f, i, ligne }))
          .filter(({ ligne }) => /['"`]#[0-9a-f]{3,8}\b|\brgba?\(\d/i.test(ligne)),
      )
      .map(({ f, i, ligne }) => `${f}:${i + 1} ${ligne.trim()}`);
    expect(fautifs).toEqual([]);
  });
});

describe('couleurs de contenu', () => {
  it('titre lisible (4,5:1) sur l’étiquette de chaque couverture de livre (#84)', () => {
    for (const cover of BOOK_COVERS)
      expect(contrast(cover.ink, cover.label), cover.base).toBeGreaterThanOrEqual(4.5);
  });

  it('couleurs du texte lisibles (3:1) sur Papeterie et Papeterie de nuit', () => {
    for (const { name, color } of TEXT_COLORS) {
      expect(contrast(color, '#fbf8f2'), `${name} sur clair`).toBeGreaterThanOrEqual(3);
      expect(contrast(color, '#24212b'), `${name} sur sombre`).toBeGreaterThanOrEqual(3);
    }
  });

  it('encre par défaut lisible sur chaque papier', () => {
    for (const [id, p] of Object.entries(PAPER_PALETTES))
      expect(contrast(p.defaultInk, p.background), id).toBeGreaterThanOrEqual(7);
  });

  it('identifiants de couverture uniques (enregistrés dans les pages)', () => {
    const ids = COVER_GRADIENTS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining(['aurore', 'sable', 'peche', 'papier', 'ardoise', 'nebuleuse']),
    );
  });
});

describe('couleurs du texte importées de Notion', () => {
  it('la copie du cœur Rust (notion/blocks.rs) reste identique à TEXT_COLORS', () => {
    const rust = readFileSync(
      path.resolve(SRC, '../crates/inkoi-core/src/notion/blocks.rs'),
      'utf8',
    );
    const table = /pub const TEXT_COLORS[^=]*=\s*\[([\s\S]*?)\];/.exec(rust)?.[1] ?? '';
    const hexes = [...table.matchAll(/"(#[0-9a-f]{6})"/g)].map((m) => m[1]);
    expect(hexes).toEqual(TEXT_COLORS.map((c) => c.color));
  });
});

describe('apparence par objet (#89)', () => {
  // Palettes du thème (hors contraste élevé, où l'apparence par objet est ignorée).
  const css = readFileSync(path.join(SRC, 'styles/themes.css'), 'utf8');
  const palettes = [...css.matchAll(/\[data-palette='([^']+)'\]\s*\{([^}]*)\}/g)]
    .map(([, name, body]) => ({
      name,
      bg: /--bg:\s*(#[0-9a-f]{6})/i.exec(body)?.[1],
      text: /--text:\s*(#[0-9a-f]{6})/i.exec(body)?.[1],
    }))
    .filter((p): p is { name: string; bg: string; text: string } => !!p.bg && !!p.text)
    .filter((p) => !p.name.startsWith('contraste'));
  const kind = (bg: string) =>
    contrast(bg, '#000000') > contrast(bg, '#ffffff') ? 'light' : 'dark';

  it('le texte de chaque palette reste lisible sur chaque fond de page', () => {
    expect(palettes.length).toBeGreaterThan(3);
    for (const palette of palettes) {
      const side = kind(palette.bg);
      for (const bg of PAGE_BACKGROUNDS)
        expect(
          contrast(palette.text, bg[side]),
          `${palette.name} / ${bg.id}`,
        ).toBeGreaterThanOrEqual(7);
    }
  });

  it('chaque couleur de texte de page se lit sur le fond du thème et sur chaque fond (#315)', () => {
    for (const palette of palettes) {
      const side = kind(palette.bg);
      for (const text of PAGE_TEXTS)
        for (const bg of [palette.bg, ...PAGE_BACKGROUNDS.map((b) => b[side])])
          expect(contrast(text[side], bg), `${palette.name} / ${text.id}`).toBeGreaterThanOrEqual(
            7,
          );
    }
  });

  it('chaque accent se lit sur le fond du thème et sur chaque fond de page', () => {
    for (const palette of palettes) {
      const side = kind(palette.bg);
      for (const accent of PAGE_ACCENTS) {
        for (const bg of [palette.bg, ...PAGE_BACKGROUNDS.map((b) => b[side])])
          expect(
            contrast(accent[side], bg),
            `${palette.name} / ${accent.id}`,
          ).toBeGreaterThanOrEqual(4.5);
        expect(contrast(accent[side], PAGE_ON_ACCENT[side])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('couleurs du tableur (#20)', () => {
  it('chaque style de règle se lit sur son fond (4,5:1)', () => {
    for (const style of SHEET_RULE_STYLES)
      expect(contrast(style.color, style.fill), style.id).toBeGreaterThanOrEqual(4.5);
  });

  it('chaque fond proposé a une encre lisible (4,5:1)', () => {
    for (const fill of SHEET_FILLS)
      expect(
        Math.max(contrast(SHEET_ON_FILL.dark, fill), contrast(SHEET_ON_FILL.light, fill)),
        fill,
      ).toBeGreaterThanOrEqual(4.5);
  });
});
