// Tailles que l'interface écrit (ADR 0022 §1 et §6, lot 4) : celle d'une page créée depuis un
// PDF (`sizeForPdf`) et celle d'une page vierge qui suit une autre page (`sizeToCopy`).
//
// La règle tient en une phrase : **une taille écrite par l'interface est toujours acceptée par
// le cœur**. Les cas de `pdf_page_size_cases.json` sont lus des deux côtés : ici, l'interface
// doit produire la taille dite ; dans `page_size_tests.rs`, le cœur doit l'accepter et refuser
// celle que le PDF donnerait telle quelle.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  A4_TOLERANCE,
  MAX_PAGE_HEIGHT,
  MIN_PAGE_HEIGHT,
  PAGE_HEIGHT,
  hasOwnSize,
  pageSize,
  sizeCanBeCopied,
  sizeForPdf,
  sizeToCopy,
} from './pageSize';
import { pdfFrame } from './pdfBackground';

interface Case {
  name: string;
  pdf: { width: number; height: number };
  size: { width: number; height: number } | null;
  units: number;
  refusedAsIs?: boolean;
}

const { cases } = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/pdf_page_size_cases.json'),
    'utf8',
  ),
) as { cases: Case[] };

const LANDSCAPE = { width: 841.89, height: 595.28 };

describe('taille d’une page créée depuis un PDF (ADR 0022 §1)', () => {
  it('la suite partagée couvre chaque règle', () => {
    expect(cases.length).toBeGreaterThanOrEqual(28);
    expect(cases.some((c) => c.size === null)).toBe(true);
    expect(cases.some((c) => c.size && !c.refusedAsIs)).toBe(true);
    expect(cases.some((c) => c.refusedAsIs && c.units === MAX_PAGE_HEIGHT)).toBe(true);
    expect(cases.some((c) => c.refusedAsIs && c.units === MIN_PAGE_HEIGHT)).toBe(true);
  });

  it.each(cases)('$name', ({ pdf, size, units, refusedAsIs }) => {
    expect(sizeForPdf(pdf) ?? null).toEqual(size);
    // La page obtenue, à l'écran : sa hauteur en unités, et ses points pour l'export.
    const page = size ? { size } : {};
    expect(pageSize(page).height).toBe(units);
    expect(hasOwnSize(page)).toBe(size !== null);
    // Ce que l'interface écrit est accepté par le cœur ; la taille du PDF telle quelle ne
    // l'aurait pas été quand il est plus étiré que les bornes.
    expect(sizeCanBeCopied(page)).toBe(true);
    expect(sizeCanBeCopied({ size: pdf })).toBe(!refusedAsIs);
    // Une taille recopiée du PDF est la sienne, au nombre près : rien n'est arrondi de plus.
    if (size && !refusedAsIs) expect(size).toEqual(pdf);
  });

  it('un A4 en portrait reste sans taille, à 2 unités près, bornes comprises', () => {
    expect(A4_TOLERANCE).toBe(2);
    const at = (units: number) => sizeForPdf({ width: 1000, height: units });
    for (const units of [PAGE_HEIGHT - 2, PAGE_HEIGHT - 1.9, PAGE_HEIGHT, PAGE_HEIGHT + 2])
      expect(at(units), `${units}`).toBeUndefined();
    for (const units of [PAGE_HEIGHT - 2.1, PAGE_HEIGHT + 2.1, PAGE_HEIGHT - 3, PAGE_HEIGHT + 3])
      expect(at(units), `${units}`).toEqual({ width: 1000, height: units });
    // Seules les proportions comptent : un A4 deux fois plus grand reste sans taille.
    expect(sizeForPdf({ width: 1190.56, height: 1683.78 })).toBeUndefined();
  });

  it('un PDF plus étiré que les bornes est contenu à sa taille réelle dans une page à la borne', () => {
    // Trop haut : il garde sa hauteur, la page est plus large que lui, et il y est centré.
    const tall = { width: 300, height: 3000 };
    const tallPage = pageSize({ size: sizeForPdf(tall) });
    expect(tallPage.height).toBe(MAX_PAGE_HEIGHT);
    expect(tallPage.points.height).toBe(3000);
    expect(tallPage.points.width).toBeGreaterThan(300);
    const tallFrame = pdfFrame(tall, tallPage);
    expect(tallFrame).toMatchObject({ y: 0, height: MAX_PAGE_HEIGHT });
    expect(tallFrame.x).toBeCloseTo((1000 - tallFrame.width) / 2, 1);
    // Trop large : il garde sa largeur, la page est plus haute que lui, et il y est posé en haut.
    const wide = { width: 3000, height: 300 };
    const widePage = pageSize({ size: sizeForPdf(wide) });
    expect(widePage.height).toBe(MIN_PAGE_HEIGHT);
    expect(widePage.points).toEqual({ width: 3000, height: 1062 });
    expect(pdfFrame(wide, widePage)).toEqual({ x: 0, y: 0, width: 1000, height: 100 });
    // À sa taille réelle : un point du PDF fait la même longueur que un point de la page.
    for (const [pdf, page, frame] of [
      [tall, tallPage, tallFrame],
      [wide, widePage, pdfFrame(wide, widePage)],
    ] as const) {
      expect(frame.width / pdf.width).toBeCloseTo(1000 / page.points.width, 2);
      expect(frame.height / pdf.height).toBeCloseTo(page.height / page.points.height, 2);
    }
  });

  it('balayage : toute taille de PDF donne une taille que le cœur accepte, PDF contenu', () => {
    // Suite pseudo-aléatoire fixe (congruence linéaire) : les mêmes cas à chaque passage.
    let seed = 20261217;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    // Du centième de point à 14 400 points (200 pouces, la plus grande page d'un PDF), au
    // centième comme `importPdf` les arrondit ; un tirage sur trois est proche d'une borne.
    const side = () => Math.max(0.01, Math.round(10 ** (random() * 6.2 - 2) * 100) / 100);
    const near = (bound: number, width: number) =>
      Math.round(((width * bound) / 1000) * (1 + (random() - 0.5) * 0.002) * 100) / 100;
    let sized = 0;
    let bounded = 0;
    for (let i = 0; i < 30_000; i++) {
      const width = side();
      const pick = i % 6;
      const height =
        pick === 0
          ? Math.max(0.01, near(MAX_PAGE_HEIGHT, width))
          : pick === 1
            ? Math.max(0.01, near(MIN_PAGE_HEIGHT, width))
            : side();
      const pdf = { width, height };
      const size = sizeForPdf(pdf);
      if (!size) {
        // Seul un A4 en portrait reste sans taille.
        const units = Math.round(((1000 * height) / width) * 10) / 10;
        expect(Math.abs(units - PAGE_HEIGHT), JSON.stringify(pdf)).toBeLessThanOrEqual(2);
        continue;
      }
      sized++;
      expect(sizeCanBeCopied({ size }), JSON.stringify({ pdf, size })).toBe(true);
      // La page contient le PDF à sa taille réelle : aucun côté n'est plus petit que le sien.
      expect(size.width, JSON.stringify(pdf)).toBeGreaterThanOrEqual(width);
      expect(size.height, JSON.stringify(pdf)).toBeGreaterThanOrEqual(height);
      if (size.width !== width || size.height !== height) {
        bounded++;
        // Un seul côté grandit, et la taille du PDF telle quelle aurait été refusée.
        expect(size.width === width || size.height === height).toBe(true);
        expect(sizeCanBeCopied({ size: pdf })).toBe(false);
      }
    }
    expect(sized).toBeGreaterThan(20_000);
    expect(bounded).toBeGreaterThan(5_000);
  });

  it('une taille de PDF illisible ou démesurée ne donne aucune taille, jamais une taille refusée', () => {
    for (const pdf of [
      {},
      { width: 0, height: 100 },
      { width: 100, height: -1 },
      { width: Number.NaN, height: 100 },
      { width: '595', height: 842 },
      { width: Infinity, height: 100 },
    ])
      expect(sizeForPdf(pdf), JSON.stringify(pdf)).toBeUndefined();
    // Dimensions dont le calcul déborde : la page reste un A4 plutôt que de porter une taille
    // que le cœur refuserait (dernière ligne de `sizeForPdf`).
    expect(sizeForPdf({ width: 1e308, height: 1e308 })).toBeUndefined();
  });
});

describe('taille d’une page vierge, reprise de la page qu’elle suit (ADR 0022 §6)', () => {
  it('sans taille propre : aucune, la page vierge est un A4 en portrait', () => {
    for (const page of [{}, { size: undefined }, { size: null }, null, undefined])
      expect(sizeToCopy(page)).toBeUndefined();
  });

  it('une taille que le cœur accepte est reprise telle quelle, dans un objet à elle', () => {
    const page = { size: { ...LANDSCAPE, future: 'champ inconnu' } };
    expect(sizeToCopy(page)).toEqual(LANDSCAPE);
    expect(sizeToCopy(page)).not.toBe(page.size);
    for (const { size } of cases) if (size) expect(sizeToCopy({ size })).toEqual(size);
  });

  it('une taille hors bornes, tolérée sur sa page : la page vierge prend la taille dessinée, à la borne', () => {
    for (const [size, units] of [
      [{ width: 300, height: 3000 }, MAX_PAGE_HEIGHT],
      [{ width: 1000, height: 2828.1 }, MAX_PAGE_HEIGHT],
      [{ width: 3000, height: 300 }, MIN_PAGE_HEIGHT],
      [{ width: 595.28, height: 100 }, MIN_PAGE_HEIGHT],
      [{ width: 7, height: 1e9 }, MAX_PAGE_HEIGHT],
    ] as const) {
      const page = { size };
      expect(sizeCanBeCopied(page)).toBe(false);
      const copied = sizeToCopy(page)!;
      expect(sizeCanBeCopied({ size: copied }), JSON.stringify(size)).toBe(true);
      // La même hauteur à l'écran que sa voisine, et les mêmes points à l'export.
      expect(pageSize({ size: copied }).height).toBe(units);
      expect(pageSize({ size: copied }).height).toBe(pageSize(page).height);
      expect(copied).toEqual(pageSize(page).points);
    }
  });

  it('une taille illisible est lue comme un A4 : la page vierge n’en reçoit aucune', () => {
    for (const size of ['A3', 1414, [595, 842], {}, { width: 595 }, { width: 0, height: 842 }]) {
      expect(sizeCanBeCopied({ size })).toBe(false);
      expect(sizeToCopy({ size })).toBeUndefined();
    }
  });

  it('une taille dont la borne ne se calcule pas juste n’est pas écrite', () => {
    // Nombres dénormalisés : `largeur × 354 / 1 000` y perd sa précision, et la hauteur obtenue
    // (353,8 unités) ne retombe pas sur la borne. La page vierge reste un A4 (dernière ligne de
    // `sizeToCopy`) plutôt que de faire refuser l'enregistrement.
    const page = { size: { width: 1e-320, height: 5e-324 } };
    expect(pageSize(page).height).toBe(MIN_PAGE_HEIGHT);
    expect(sizeCanBeCopied({ size: pageSize(page).points })).toBe(false);
    expect(sizeToCopy(page)).toBeUndefined();
  });
});
