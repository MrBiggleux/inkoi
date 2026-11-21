import { describe, expect, it } from 'vitest';
import { keepsColumns } from './columns';

// Galerie aux cartes de 240 px et 16 px d'écart, comme `GalleryView`.
const columns = (width: number) => Math.floor((width + 16) / (240 + 16));

describe('colonnes de la galerie', () => {
  it('garde le nombre actuel à une barre de défilement près', () => {
    // 1008 px : 4 colonnes ; 1000 px (barre de 8 px en plus) en donnerait 3.
    expect(columns(1008)).toBe(4);
    expect(columns(1000)).toBe(3);
    expect(keepsColumns(4, columns, 1000)).toBe(true);
    // Plus large : la colonne de plus est prise (la boucle s'arrête là, la barre ne la retire plus).
    expect(keepsColumns(3, columns, 1008)).toBe(false);
  });

  it("change quand la largeur l'impose vraiment", () => {
    expect(keepsColumns(4, columns, 700)).toBe(false);
    expect(keepsColumns(2, columns, 1300)).toBe(false);
  });
});
