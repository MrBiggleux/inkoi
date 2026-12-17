// « Une page que son PDF remplit ne montre plus son papier » (ADR 0022 §6) : quand une page
// est-elle remplie ? `pdfBackground.test.ts` est gelé par l'ADR (§2) : cet essai est à part.
import { describe, expect, it } from 'vitest';
import { pageSize, sizeForPdf } from './pageSize';
import { outsideFrame, pdfFillsPage, pdfFrame } from './pdfBackground';

const bg = (width: number, height: number) => ({ ref: 'fabrique.pdf', page: 1, width, height });
/** Page créée par l'import depuis une page de PDF de cette taille. */
const imported = (width: number, height: number) => {
  const pdf = bg(width, height);
  const size = sizeForPdf(pdf);
  return size ? { pdf, size } : { pdf };
};

describe('page remplie par son PDF', () => {
  it('une page à la taille de son PDF est remplie', () => {
    for (const [width, height] of [
      [841.89, 595.28],
      [612, 792],
      [792, 612],
      [960, 540],
      [419.53, 595.28],
      [1000, 1411.9],
      [1000, 2828.04],
      [1000, 353.96],
    ])
      expect(pdfFillsPage(imported(width, height)), `${width} × ${height}`).toBe(true);
  });

  it('un PDF en A4 portrait remplit sa page sans taille, à une demi-unité près', () => {
    expect(pdfFillsPage(imported(595.28, 841.89))).toBe(true);
    // A4 arrondi au point : 0,4 unité de papier de chaque côté, que l'export ne dessine pas.
    expect(pdfFillsPage(imported(595, 842))).toBe(true);
    expect(pdfFillsPage(imported(841.89, 1190.55))).toBe(true);
  });

  it('aux seuils d’un A4 (à 2 unités près), il reste un filet de papier : la page n’est pas dite remplie', () => {
    // Sans taille propre, le PDF est contenu dans un A4 : une unité de papier en haut et en bas
    // (1 412), ou 0,7 de chaque côté (1 416). L'écran et l'export les dessinent.
    for (const height of [1412, 1416]) {
      const page = imported(1000, height);
      expect('size' in page).toBe(false);
      expect(pdfFillsPage(page)).toBe(false);
      expect(outsideFrame(pdfFrame(page.pdf, pageSize(page)), pageSize(page))).toHaveLength(2);
    }
  });

  it('une page partiellement remplie ne l’est pas : son papier se voit dans les bandes', () => {
    // PDF en paysage d'avant l'ADR, « contenu en haut » d'un A4 : la bande du dessous.
    expect(pdfFillsPage({ pdf: bg(841.89, 595.28) })).toBe(false);
    // Page Letter d'avant l'ADR, sur un A4 : deux bandes de 60 unités.
    expect(pdfFillsPage({ pdf: bg(612, 792) })).toBe(false);
    // PDF plus étiré que les bornes, contenu dans une page à la borne.
    expect(pdfFillsPage(imported(300, 3000))).toBe(false);
    expect(pdfFillsPage(imported(3000, 300))).toBe(false);
    // Page en paysage qui porte un PDF en portrait (fabriquée).
    expect(pdfFillsPage({ pdf: bg(595.28, 841.89), size: { width: 841.89, height: 595.28 } })).toBe(
      false,
    );
  });

  it('sans fond PDF lisible, rien ne la remplit', () => {
    expect(pdfFillsPage({})).toBe(false);
    expect(pdfFillsPage({ size: { width: 841.89, height: 595.28 } })).toBe(false);
    expect(pdfFillsPage({ pdf: { ref: '', page: 1, width: 595, height: 842 } })).toBe(false);
    expect(pdfFillsPage({ pdf: 'fabrique.pdf' })).toBe(false);
  });
});
