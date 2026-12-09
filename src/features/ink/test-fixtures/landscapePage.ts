// Carnet fabriqué pour l'essai « une page existante en paysage rend le même SVG qu'avant le
// lot » (ADR 0022, lot 2). Aucune donnée réelle : un fond PDF qui n'existe pas (seule sa taille
// compte), des tracés calculés, une image d'un pixel.
//
// - `paysage` : une page d'avant l'ADR 0022, sans `size`, qui porte un PDF A4 en paysage. Le PDF
//   y est « contenu en haut » ; des notes ont été prises dans la bande libre du dessous.
// - `portrait` : une page ordinaire, au papier du carnet.
//
// Le rendu attendu (`landscapePage.before.json`) a été produit par le code de `main` au commit
// `fdaf5b5` (version 0.2.0-beta.13), avant toute ligne du lot : il ne se régénère pas.
import type { InkStroke, NotebookContent } from '@/lib/types';

/** Trait ondulé de `length` unités vers la droite : assez de points pour un vrai contour. */
function wave(
  id: string,
  tool: InkStroke['tool'],
  color: string,
  size: number,
  x: number,
  y: number,
  length: number,
): InkStroke {
  return {
    id,
    tool,
    color,
    size,
    points: Array.from({ length: 12 }, (_, i) => ({
      x: Math.round((x + (length * i) / 11) * 10) / 10,
      y: Math.round((y + Math.sin(i / 1.5) * 18) * 10) / 10,
      // Pression variable : le contour dépend d'elle, comme pour un stylet.
      p: 0.3 + (i % 4) * 0.15,
    })),
  };
}

export const landscapeNotebook: NotebookContent = {
  paper: 'lined',
  paperColor: 'cream',
  pages: [
    {
      id: 'paysage',
      paper: 'blank',
      paperColor: 'white',
      pdf: { ref: 'plan-fabrique.pdf', page: 3, width: 841.89, height: 595.28 },
      strokes: [
        // Sur le PDF.
        wave('s-plan', 'pen', '#23324d', 3, 120, 240, 520),
        wave('s-fluo', 'highlighter', '#ffe45c', 18, 200, 420, 400),
        // Dans la bande libre, sous le PDF (au-delà de 707,1 unités).
        wave('s-notes', 'pen', '#9b2c2c', 6, 90, 980, 700),
        wave('s-bas', 'pen', '#23324d', 3, 300, 1320, 380),
      ],
      texts: [
        // i18n-ignore : donnée d'essai, jamais affichée ; son texte est dans le rendu de référence.
        { id: 't-notes', text: 'Notes sous le plan', x: 80, y: 780, width: 420, size: 28 },
        { id: 't-plan', text: 'Lundi', x: 640, y: 120, width: 200, size: 38, rotate: -6 },
      ],
      images: [{ id: 'i-photo', ref: 'photo.png', x: 760, y: 1120, width: 240, ratio: 0.5 }],
    },
    {
      id: 'portrait',
      strokes: [wave('s-portrait', 'pen', '#23324d', 6, 150, 700, 600)],
    },
  ],
};

/** Données des images de l'export : la photo, et la page 3 du PDF (clé de `pdfImageKey`). */
export const landscapeImages = new Map([
  ['photo.png', 'data:image/png;base64,iVBORw0KGgo='],
  ['pdf:plan-fabrique.pdf#3', 'data:image/jpeg;base64,/9j/4AAQ'],
]);
