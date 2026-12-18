import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOOK_COVERS,
  CONTENT_GRADIENTS,
  COVER_GRADIENTS,
  DECOR_PRINT,
  decorPrint,
  PAGE_ACCENTS,
  PAGE_BACKDROPS,
  PAGE_BACKGROUNDS,
  PAGE_ON_ACCENT,
  PAGE_TEXTS,
  PAPER_PALETTES,
  printTint,
  SHEET_FILLS,
  SHEET_ON_FILL,
  SHEET_RULE_STYLES,
  TEXT_COLORS,
  WHITEBOARD_PRINT,
} from './contentColors';
import { BLOCK_TINT } from '@/features/editor/paint';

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

  it('dégradés du texte lisibles (3:1) sur Papeterie et Papeterie de nuit, entre les couleurs aussi', () => {
    /** Couleur à `t` (0 à 1) entre deux autres, comme le navigateur (sRGB). */
    const mix = (a: string, b: string, t: number) =>
      `#${[1, 3, 5]
        .map((i) => {
          const [x, y] = [a, b].map((c) => parseInt(c.slice(i, i + 2), 16));
          return Math.round(x + (y - x) * t)
            .toString(16)
            .padStart(2, '0');
        })
        .join('')}`;
    expect(CONTENT_GRADIENTS.length).toBeGreaterThanOrEqual(10);
    for (const { id, stops } of CONTENT_GRADIENTS)
      for (let i = 0; i < stops.length - 1; i++)
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const color = mix(stops[i], stops[i + 1], t);
          expect(contrast(color, '#fbf8f2'), `${id} ${color} sur clair`).toBeGreaterThanOrEqual(3);
          expect(contrast(color, '#24212b'), `${id} ${color} sur sombre`).toBeGreaterThanOrEqual(3);
        }
  });

  it('encre par défaut lisible sur chaque papier', () => {
    for (const [id, p] of Object.entries(PAPER_PALETTES))
      expect(contrast(p.defaultInk, p.background), id).toBeGreaterThanOrEqual(7);
  });

  it('décorations imprimées (#664) : chaque teinte tient 3:1 sur son papier et sur son liseré', () => {
    for (const [paper, palette] of Object.entries(PAPER_PALETTES)) {
      const { cut, ...tones } = decorPrint(paper as keyof typeof PAPER_PALETTES);
      for (const [tone, color] of Object.entries(tones)) {
        expect(contrast(color, palette.background), `${tone} sur ${paper}`).toBeGreaterThanOrEqual(
          3,
        );
        expect(contrast(color, cut), `${tone} sur le liseré (${paper})`).toBeGreaterThanOrEqual(3);
      }
    }
    // Les documents s'exportent sur blanc, avec la famille claire ; l'ardoise a la sienne.
    expect(decorPrint('white')).toBe(DECOR_PRINT.light);
    expect(decorPrint('dark')).toBe(DECOR_PRINT.dark);
  });

  it('tableau blanc imprimé (ADR 0023, W1.5) : textes, traits et teintes lisibles sur la feuille', () => {
    const P = WHITEBOARD_PRINT;
    expect(contrast(P.text, P.paper)).toBeGreaterThanOrEqual(7);
    expect(contrast(P.ink, P.paper)).toBeGreaterThanOrEqual(7);
    // Titre d'un cadre, boîte d'un objet inconnu : du texte et un repère, 4,5:1.
    expect(contrast(P.muted, P.paper)).toBeGreaterThanOrEqual(4.5);
    // Traits d'une forme, d'un connecteur et bord d'un cadre : 3:1.
    for (const line of [P.stroke, P.frame])
      expect(contrast(line, P.paper), line).toBeGreaterThanOrEqual(3);
    for (const [hue, color] of Object.entries(P.hues)) {
      expect(contrast(color, P.paper), hue).toBeGreaterThanOrEqual(3);
      // Le texte d'un post-it et d'une forme teintés se lit sur leur aplat (4,5:1).
      expect(
        contrast(P.text, printTint(color, P.noteTint)),
        `post-it ${hue}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(P.text, printTint(color, P.shapeTint)),
        `forme ${hue}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    // Le fond (points, quadrillage, lignes) reste discret sous l'encre, mais se voit.
    expect(contrast(P.pattern, P.paper)).toBeGreaterThan(1.2);
    expect(contrast(P.pattern, P.paper)).toBeLessThan(2);
    expect(printTint('#336699', 1)).toBe('#336699');
    expect(printTint('#336699', 0)).toBe('#ffffff');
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

describe('fonds de bloc choisis librement', () => {
  it('le texte de chaque palette se lit (4,5:1) sur n’importe quelle couleur', () => {
    const css = readFileSync(path.join(SRC, 'styles/themes.css'), 'utf8');
    const blocks = [...css.matchAll(/\[data-palette='([^']+)'\]\s*\{([^}]*)\}/g)];
    const over = (color: string, bg: string) =>
      `#${[1, 3, 5]
        .map((i) => {
          const [c, b] = [color, bg].map((hex) => parseInt(hex.slice(i, i + 2), 16));
          return Math.round(c * BLOCK_TINT + b * (1 - BLOCK_TINT))
            .toString(16)
            .padStart(2, '0');
        })
        .join('')}`;
    // Les extrêmes suffisent : toute autre couleur est entre elles.
    const corners = ['00', 'ff'].flatMap((r) =>
      ['00', 'ff'].flatMap((g) => ['00', 'ff'].map((b) => `#${r}${g}${b}`)),
    );
    let seen = 0;
    for (const [, name, body] of blocks) {
      const bg = /--bg:\s*(#[0-9a-f]{6})/i.exec(body)?.[1];
      const text = /--text:\s*(#[0-9a-f]{6})/i.exec(body)?.[1];
      // En contraste élevé, ces fonds s'effacent.
      if (!bg || !text || name.startsWith('contraste')) continue;
      seen++;
      const side = contrast(bg, '#000000') > contrast(bg, '#ffffff') ? 'light' : 'dark';
      // La page peut porter un fond à elle. Focus et Bloc n'ajoutent rien dessous : le fond choisi
      // remplace celui de la décoration (`paint.test.tsx`).
      for (const page of [bg, ...PAGE_BACKGROUNDS.map((b) => b[side])])
        for (const color of corners)
          expect(
            contrast(text, over(color, page)),
            `${name} / ${page} / ${color}`,
          ).toBeGreaterThanOrEqual(4.5);
    }
    expect(seen).toBeGreaterThan(3);
  });
});

describe('teintes de coque (ADR 0019)', () => {
  const css = readFileSync(path.join(SRC, 'styles/themes.css'), 'utf8');
  /** Variables `#rrggbb` d'un bloc de themes.css. */
  const hexes = (body: string) =>
    Object.fromEntries(
      [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]),
    );
  const kind = (bg: string) =>
    contrast(bg, '#000000') > contrast(bg, '#ffffff') ? 'light' : 'dark';
  // Palettes du thème, hors contraste élevé (la coque n'y est pas teintée) : leurs états et leur
  // coloration du code restent ceux de l'application dans une coque teintée.
  const palettes = [...css.matchAll(/\[data-palette='([^']+)'\]\s*\{([^}]*)\}/g)]
    .map(([, name, body]) => ({ name, vars: hexes(body) }))
    .filter((p) => p.vars.bg && !p.name.startsWith('contraste'));
  // Jetons de famille : teintes des étiquettes et des types de page (icônes de l'arbre).
  const family = {
    light: hexes(/:root,\n\[data-kind='light'\] \{([^}]*)\}/.exec(css)?.[1] ?? ''),
    dark: hexes(/\[data-kind='dark'\] \{([^}]*)\}/.exec(css)?.[1] ?? ''),
  };
  const tints = [
    ...PAGE_BACKGROUNDS.map((b) => ({ ...b, name: `fond ${b.id}` })),
    ...PAGE_BACKDROPS.map((b) => ({ ...b, name: `arrière-plan ${b.id}` })),
  ].flatMap((source) =>
    (['light', 'dark'] as const).map((side) => ({
      name: `${source.name} (${side})`,
      side,
      tint: source.shell[side],
    })),
  );

  it('chaque fond et chaque arrière-plan déclare des aplats, en clair et en sombre', () => {
    expect(tints).toHaveLength((PAGE_BACKGROUNDS.length + PAGE_BACKDROPS.length) * 2);
    for (const { name, side, tint } of tints) {
      for (const [key, color] of Object.entries(tint))
        expect(color, `${name} / ${key}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(kind(tint.elev), name).toBe(side);
    }
  });

  it('trois fonds du plus clair au plus soutenu : onglet actif, champs, barres', () => {
    const luminance = (color: string) => contrast(color, '#000000');
    for (const { name, tint } of tints) {
      expect(luminance(tint.bg), name).toBeGreaterThan(luminance(tint.elev2));
      expect(luminance(tint.elev2), name).toBeGreaterThan(luminance(tint.elev));
    }
  });

  it('l’onglet actif d’un fond de page a la couleur de la page', () => {
    for (const background of PAGE_BACKGROUNDS)
      for (const side of ['light', 'dark'] as const)
        expect(background.shell[side].bg, `${background.id} (${side})`).toBe(background[side]);
  });

  // Mêmes seuils que les palettes (themes.test.ts) : texte à 4,5:1 sur chaque fond, accent à
  // 4,5:1 sur le fond et les barres comme sous le texte posé dessus.
  it('texte, texte atténué et accent lisibles (4,5:1) sur les fonds de la coque', () => {
    for (const { name, side, tint } of tints) {
      for (const [fond, bg] of Object.entries({ bg: tint.bg, elev: tint.elev, elev2: tint.elev2 }))
        for (const text of ['text', 'muted'] as const)
          expect(contrast(tint[text], bg), `${name} : ${text} / ${fond}`).toBeGreaterThanOrEqual(
            4.5,
          );
      for (const fond of ['bg', 'elev'] as const)
        expect(
          contrast(tint.accent, tint[fond]),
          `${name} : accent / ${fond}`,
        ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(tint.accent, PAGE_ON_ACCENT[side]),
        `${name} : texte sur l’accent`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('états et code de chaque palette lisibles sur les fonds de la coque', () => {
    expect(palettes.length).toBeGreaterThan(3);
    for (const { name, side, tint } of tints)
      for (const palette of palettes.filter((p) => kind(p.vars.bg) === side))
        for (const [fond, bg] of Object.entries({
          bg: tint.bg,
          elev: tint.elev,
          elev2: tint.elev2,
        }))
          for (const [token, color] of Object.entries(palette.vars)) {
            // Erreurs et code se lisent comme du texte ; états (icônes, pastilles) : 3:1.
            const minimum = /^(syn-|error$)/.test(token) ? 4.5 : /^(ok|warn)$/.test(token) ? 3 : 0;
            if (minimum)
              expect(
                contrast(color, bg),
                `${name} : ${palette.name} ${token} / ${fond}`,
              ).toBeGreaterThanOrEqual(minimum);
          }
  });

  it('teintes et types de page lisibles (3:1) sur le fond et les barres de la coque', () => {
    for (const { name, side, tint } of tints) {
      const teintes = Object.entries(family[side]).filter(([n]) => /^(hue|kind)-/.test(n));
      expect(teintes).toHaveLength(16);
      for (const [token, color] of teintes)
        for (const fond of ['bg', 'elev'] as const)
          expect(
            contrast(color, tint[fond]),
            `${name} : ${token} / ${fond}`,
          ).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('arrière-plans à motif (ADR 0019 §4)', () => {
  /** Calques d'une valeur `background`, coupée aux virgules hors parenthèses. */
  const layersOf = (value: string) => {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    [...value].forEach((char, i) => {
      if (char === '(') depth++;
      else if (char === ')') depth--;
      else if (char === ',' && depth === 0) {
        parts.push(value.slice(start, i).trim());
        start = i + 1;
      }
    });
    return [...parts, value.slice(start).trim()];
  };
  const variants = PAGE_BACKDROPS.flatMap((b) =>
    (['light', 'dark'] as const).map((side) => ({ name: `${b.id} (${side})`, value: b[side] })),
  );

  it('des dégradés CSS, sans image', () => {
    for (const { name, value } of variants) {
      expect(value, name).not.toMatch(/url\(|image-set\(/);
      for (const layer of layersOf(value))
        expect(layer, name).toMatch(/^(#[0-9a-f]{6}$|(repeating-)?(linear|radial)-gradient\()/);
    }
  });

  it('le fond est le dernier calque, et le premier #rrggbb de la valeur (repris par le PDF)', () => {
    for (const { name, value } of variants) {
      const layers = layersOf(value);
      // Les calques du motif sont en rgba() : `solidOf` (export PDF) lit la couleur du fond.
      for (const layer of layers.slice(0, -1)) expect(layer, name).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(layers.at(-1), name).toMatch(/#[0-9a-f]{6}\b/i);
    }
  });

  it('un motif reste léger : dix calques au plus, chacun répété sur une tuile ou étendu à la page', () => {
    for (const { name, value } of variants) {
      const layers = layersOf(value);
      expect(layers.length, name).toBeLessThanOrEqual(10);
      // Un point (`circle at … px`) a toujours sa tuile : sans elle, il ne serait peint qu'une fois.
      for (const layer of layers.filter((l) => /circle at \d/.test(l)))
        expect(layer, name).toMatch(/\) 0 0 \/ \d+px \d+px$/);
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
