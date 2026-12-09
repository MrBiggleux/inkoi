// Garde-fou de l'ADR 0022 §1 : « Une seule fonction lit la taille d'une page […]. Un essai refuse
// l'usage direct de la hauteur fixe ailleurs. »
//
// La hauteur d'un A4 (1 414 unités, `PAGE_HEIGHT`) n'appartient qu'à `pageSize.ts`. Partout
// ailleurs, la hauteur d'une page se demande à `pageSize(page)`. Deux formes sont refusées :
//
// - la constante `PAGE_HEIGHT` ou le nombre `1414` dans le code ou le CSS ;
// - `pdfFrame` et `outsideFrame` appelées sans la taille de la page. Leur second paramètre n'est
//   facultatif que pour `pdfBackground.test.ts`, que l'ADR interdit de modifier (§2) : sans lui,
//   la page est prise pour un A4, ce qui est exactement l'erreur à empêcher.
//
// Les essais et leurs données ne sont pas regardés (ils nomment la hauteur pour la vérifier).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../..');

/** Seul fichier qui porte la hauteur fixe. */
const OWNER = 'features/ink/pageSize.ts';

/**
 * Fichiers qui nomment encore la hauteur fixe, un par un, avec leur raison et le nombre de lignes
 * qui la nomment. Aucun motif large : un nouveau fichier ne passe pas sans une entrée ici, une
 * ligne de plus dans un fichier excepté est refusée comme ailleurs, et une entrée devenue inutile
 * ou trop large fait tomber l'essai « chaque exception sert encore ».
 */
const ALLOWED: Record<string, { why: string; lines: number }> = {
  // ── Lot 3 de l'ADR 0022 (« Exports et impression ») : à retirer par ce lot. ──────────────
  // Export SVG : `notebookToSvg` empile encore les pages à la hauteur d'un A4.
  'features/export/svg.ts': { why: 'lot 3', lines: 4 },
  // Export HTML et impression : `viewBox` de chaque page à la taille d'un A4.
  'features/export/html.ts': { why: 'lot 3', lines: 2 },
  // Export PDF : chaque page du carnet sur une feuille A4.
  'features/export/pdf.ts': { why: 'lot 3', lines: 2 },
  // ── Hors lots : pas la hauteur d'une page que l'on dessine. ──────────────────────────────
  // Réexporte `PAGE_HEIGHT` pour `pdfBackground.test.ts`, que l'ADR interdit de modifier (§2).
  'features/ink/strokes.ts': { why: 'réexport pour un essai gelé', lines: 1 },
  // Échantillons du sélecteur de papier (`.paper-option`) : des vignettes d'un A4, pas des pages.
  'features/ink/notebook.css': { why: 'vignettes du sélecteur de papier', lines: 1 },
};

/** La constante, le nombre, et le rapport écrit à la main (`calc(96px * 1.414)`). */
const FIXED_HEIGHT = /\bPAGE_HEIGHT\b|\b1414\b|\b1[.,]414\b/;

/** Fichiers de `src/` que l'on livre : code et CSS, sans les essais ni leurs données. */
function sources(): string[] {
  return (readdirSync(SRC, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => /\.(ts|tsx|css)$/.test(f))
    .filter((f) => !/\.test\.tsx?$/.test(f) && !f.includes('test-fixtures/'));
}

const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8');

/** Lignes d'un fichier qui nomment la hauteur fixe. */
function fixedHeights(file: string): string[] {
  return read(file)
    .split('\n')
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => FIXED_HEIGHT.test(line))
    .map(({ line, i }) => `${file}:${i + 1} ${line.trim()}`);
}

/**
 * Appels de `pdfFrame` ou d'`outsideFrame` à un seul argument. Les arguments sont comptés à la
 * main (parenthèses, crochets et accolades suivis) : un appel sur plusieurs lignes, ou dont
 * l'argument est lui-même un appel, est vu comme les autres.
 */
function framesWithoutPage(file: string, source: string): string[] {
  const found: string[] = [];
  const call = /\b(pdfFrame|outsideFrame)\(/g;
  for (let match = call.exec(source); match; match = call.exec(source)) {
    // La déclaration de la fonction n'est pas un appel.
    if (/function\s+$/.test(source.slice(0, match.index))) continue;
    let depth = 0;
    let commas = 0;
    let end = match.index + match[0].length;
    for (; end < source.length; end++) {
      const c = source[end];
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (c === ',' && depth === 0 && source.slice(end + 1, source.indexOf(')', end)).trim())
        commas++;
    }
    if (commas === 0) {
      const line = source.slice(0, match.index).split('\n').length;
      found.push(`${file}:${line} ${source.slice(match.index, end + 1).replace(/\s+/g, ' ')}`);
    }
  }
  return found;
}

describe('la hauteur fixe d’une page ne sert que dans son module (ADR 0022 §1)', () => {
  it('aucun fichier ne nomme PAGE_HEIGHT ni 1414 hors de pageSize.ts et des exceptions', () => {
    const faulty = sources()
      .filter((f) => f !== OWNER && !(f in ALLOWED))
      .flatMap(fixedHeights);
    expect(faulty).toEqual([]);
  });

  it('chaque exception sert encore, pour le nombre de lignes dit : il ne peut que baisser', () => {
    const all = sources();
    // Ce que chaque fichier excepté nomme vraiment : une ligne de plus est une hauteur fixe de
    // plus, une ligne de moins se reporte ici (comme la référence de `consistency.test.ts`).
    const counted = Object.fromEntries(
      Object.keys(ALLOWED).map((f) => [f, all.includes(f) ? fixedHeights(f).length : 0]),
    );
    expect(counted).toEqual(
      Object.fromEntries(Object.entries(ALLOWED).map(([f, { lines }]) => [f, lines])),
    );
    expect(Object.values(counted).every((lines) => lines > 0)).toBe(true);
    // Les exceptions du lot 3 sont bien les seules à lui être laissées : les trois exports.
    expect(Object.keys(ALLOWED).filter((f) => ALLOWED[f].why === 'lot 3')).toEqual([
      'features/export/svg.ts',
      'features/export/html.ts',
      'features/export/pdf.ts',
    ]);
  });

  it('la hauteur fixe est bien dans son module', () => {
    expect(fixedHeights(OWNER).length).toBeGreaterThan(0);
  });

  it('reconnaît la constante, le nombre et le rapport, pas un nombre qui les contient', () => {
    for (const line of [
      'const h = PAGE_HEIGHT * scale;',
      'viewBox="0 0 1000 1414"',
      'aspect-ratio: 1000 / 1414;',
      'height: calc(96px * 1.414);',
    ])
      expect(FIXED_HEIGHT.test(line), line).toBe(true);
    for (const line of [
      'const id = 141421;',
      'MAX_PAGE_HEIGHT',
      'x="21414.5"',
      'pageSize(page).height',
    ])
      expect(FIXED_HEIGHT.test(line), line).toBe(false);
  });

  it('pdfFrame et outsideFrame reçoivent toujours la taille de la page', () => {
    const faulty = sources()
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => framesWithoutPage(f, read(f)));
    expect(faulty).toEqual([]);
  });

  it('le compteur d’arguments voit un appel sans taille, sur une ou plusieurs lignes', () => {
    const seen = (source: string) => framesWithoutPage('x.ts', source).length;
    expect(seen('const f = pdfFrame(bg);')).toBe(1);
    expect(seen('const f = pdfFrame(readPdfBackground(page.pdf, strict));')).toBe(1);
    expect(seen('outsideFrame(\n  pdfFrame(bg, size),\n);')).toBe(1);
    expect(seen('pdfFrame({ width: 1, height: 2 })')).toBe(1);
    expect(seen('const f = pdfFrame(bg, pageSize(pages[index]));')).toBe(0);
    expect(seen('outsideFrame(pdfFrame(bg, size), size)')).toBe(0);
    expect(seen('export function pdfFrame(\n  bg: Bg,\n  page: PageBox = PLAIN,\n): Rect {')).toBe(
      0,
    );
    expect(seen('export function outsideFrame(frame: Rect): Rect[] {')).toBe(0);
  });
});
