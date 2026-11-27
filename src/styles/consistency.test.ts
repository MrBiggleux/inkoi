// Garde-fou de cohérence visuelle (docs/UI.md) : les valeurs hors système ne peuvent que baisser.
//
// Chaque règle compte, par feuille de style, les déclarations qui contournent le système (taille
// hors échelle, arrondi en dur, durée en dur…). `consistency.baseline.json` garde le compte du
// jour où la règle est née : un fichier ne peut plus en ajouter, et chaque nettoyage abaisse la
// référence. Une nouvelle feuille de style part de zéro.
//
// - Le test échoue avec un compte au-dessus de la référence : corriger le CSS (docs/UI.md), ne
//   pas relever la référence.
// - Il échoue aussi avec un compte en dessous : abaisser la référence, à la main ou par
//   `UI_BASELINE=write npx vitest run src/styles/consistency.test.ts` (qui ne relève jamais rien).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
const BASELINE = path.join(__dirname, 'consistency.baseline.json');

/** Tailles de texte de l'interface, en rem (11, 12, 13, 14, 15, 16, 18, 20, 24, 30 et 36 px). */
const TYPE_SCALE = [
  '0.6875rem',
  '0.75rem',
  '0.8125rem',
  '0.875rem',
  '0.9375rem',
  '1rem',
  '1.125rem',
  '1.25rem',
  '1.5rem',
  '1.875rem',
  '2.25rem',
];
const WEIGHTS = ['400', '500', '600', '700'];

/** Valeur sans ses `var(…)` ni `calc(…)` : il ne reste que ce qui est écrit en dur. */
const literal = (value: string) => value.replace(/(?:var|calc)\((?:[^()]|\([^()]*\))*\)/g, '');

type Rule = { hint: string; breaks: (property: string, value: string) => boolean };

const RULES: Record<string, Rule> = {
  fontSize: {
    hint: `taille de texte hors de l'échelle (${TYPE_SCALE.join(', ')})`,
    breaks: (property, value) =>
      property === 'font-size' && /^\d*\.?\d+rem$/.test(value) && !TYPE_SCALE.includes(value),
  },
  fontWeight: {
    hint: `graisse hors de ${WEIGHTS.join(', ')} (ou var(--heading-weight))`,
    breaks: (property, value) =>
      property === 'font-weight' && /^\d+$/.test(value) && !WEIGHTS.includes(value),
  },
  radius: {
    hint: 'arrondi en dur : var(--radius), var(--radius-sm), 999px, 50 % ou 2 px au plus',
    breaks: (property, value) =>
      property === 'border-radius' &&
      [...literal(value).matchAll(/(\d*\.?\d+)px/g)].some(
        ([, px]) => Number(px) > 2 && Number(px) !== 999,
      ),
  },
  motion: {
    hint: 'durée en dur : var(--motion-duration) (réglage « Animations » du thème)',
    breaks: (property, value) =>
      /^(transition|animation)(-duration)?$/.test(property) &&
      !/infinite/.test(value) &&
      /\d*\.?\d+m?s\b/.test(literal(value)),
  },
  uppercase: {
    hint: "capitales : sur-titres en bas de casse (DESIGN §3, pas d'en-têtes d'outil de développeur)",
    breaks: (property, value) => property === 'text-transform' && value === 'uppercase',
  },
  border: {
    hint: 'bordure en dur : var(--border-line), ou var(--border-width) solid var(--border-strong)',
    breaks: (property, value) =>
      /^border(-(top|right|bottom|left|inline|block)(-(start|end))?)?$/.test(property) &&
      /^1px solid var\(--border(-strong)?\)$/.test(value),
  },
};

/** Feuilles vérifiées : tout le CSS, sauf les palettes et les polices embarquées. */
const cssFiles = () =>
  (readdirSync(SRC, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.css'))
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => f !== 'styles/themes.css' && f !== 'styles/fonts.css')
    .sort();

/** Déclarations d'une feuille de style qui enfreignent chaque règle (`ligne : déclaration`). */
function offenders(file: string): Record<string, string[]> {
  const css = readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, ' '),
  );
  const found: Record<string, string[]> = {};
  for (const match of css.matchAll(/(?<=[{;\s])([a-z-]+)\s*:\s*([^;{}]+);/g)) {
    const [, property, raw] = match;
    const value = raw.trim().replace(/\s+/g, ' ');
    const line = css.slice(0, match.index).split('\n').length;
    for (const [name, rule] of Object.entries(RULES)) {
      if (rule.breaks(property, value))
        (found[name] ??= []).push(`${line} : ${property}: ${value}`);
    }
  }
  return found;
}

type Baseline = Record<string, Record<string, number>>;
let baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as Baseline;

describe('cohérence visuelle (docs/UI.md)', () => {
  const current = Object.fromEntries(cssFiles().map((f) => [f, offenders(f)]));

  if (process.env.UI_BASELINE === 'write') {
    // Réécriture de la référence, vers le bas seulement : un écart nouveau reste une erreur.
    const next: Baseline = {};
    for (const [file, found] of Object.entries(current)) {
      for (const [name, lines] of Object.entries(found)) {
        const count = Math.min(lines.length, baseline[file]?.[name] ?? 0);
        if (count) (next[file] ??= {})[name] = count;
      }
    }
    writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
    baseline = next;
  }

  it.each(Object.keys(RULES))('%s : aucun écart de plus que la référence', (name) => {
    const added = Object.entries(current).flatMap(([file, found]) => {
      const lines = found[name] ?? [];
      const allowed = baseline[file]?.[name] ?? 0;
      return lines.length > allowed
        ? [`${file} : ${lines.length} au lieu de ${allowed} au plus\n    ${lines.join('\n    ')}`]
        : [];
    });
    expect(added, `${RULES[name].hint}\n  ${added.join('\n  ')}`).toEqual([]);
  });

  it('la référence suit les nettoyages (elle ne garde pas de marge)', () => {
    const stale = Object.entries(baseline).flatMap(([file, counts]) =>
      Object.entries(counts)
        .filter(([name, allowed]) => (current[file]?.[name]?.length ?? 0) < allowed)
        .map(
          ([name, allowed]) =>
            `${file} ${name} : ${current[file]?.[name]?.length ?? 0} < ${allowed}`,
        ),
    );
    expect(
      stale,
      'abaisser consistency.baseline.json (UI_BASELINE=write npx vitest run src/styles/consistency.test.ts)',
    ).toEqual([]);
  });
});
