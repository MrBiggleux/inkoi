// Arriver sur une page d'un carnet : la cible du défilement sous la barre collée, et la page que
// la barre annonce ensuite. Le calcul seul ; l'éditeur est essayé dans `NotebookArrival.test.tsx`,
// et la mise en page réelle se mesure dans un navigateur (docs/PERFORMANCE.md).
import { describe, expect, it } from 'vitest';
import { arrivalAt, nextArrival, scrollTopUnderBar, stuckBarBottom } from './pageArrival';

describe('bas de la barre collée', () => {
  it('décalage, hauteur et boîte intérieure de la zone : les mesures de 1 280 et de 390 px', () => {
    // 1 280 px : marge intérieure de 40, `top` de -32, barre de 122 px : collée de 8 à 130.
    expect(stuckBarBottom({ inset: -32, height: 122 }, 40)).toBe(130);
    // 390 px : marge de 24, `top` de -20, barre de 238 px sur plusieurs lignes : de 4 à 242.
    expect(stuckBarBottom({ inset: -20, height: 238 }, 24)).toBe(242);
  });

  it('une barre qui n’est pas collante, ou pas mesurable, ne couvre rien', () => {
    expect(stuckBarBottom({ inset: Number.NaN, height: 122 }, 40)).toBe(0);
    expect(stuckBarBottom({ inset: -32, height: Number.NaN }, 40)).toBe(0);
    // Collée au-dessus de la zone : rien n'en dépasse.
    expect(stuckBarBottom({ inset: -200, height: 122 }, 40)).toBe(0);
  });
});

describe('défilement qui pose une page sous la barre', () => {
  it('le haut de la page finit sous la barre, à la marge près', () => {
    // Page à 1 000 px dans le défilement, barre collée jusqu'à 130 : la page arrive à 142.
    const top = scrollTopUnderBar(1000, 130, 12);
    expect(top).toBe(858);
    expect(1000 - top).toBe(130 + 12);
    // Sans barre collée : la marge seule, comme avant.
    expect(scrollTopUnderBar(1000, 0, 12)).toBe(988);
  });
});

describe('page annoncée après « aller à une page »', () => {
  it('tient pendant le défilement animé, puis une fois arrivé', () => {
    let arrival = arrivalAt('p4', 1268);
    for (const scrollTop of [533, 700, 1100, 1260, 1267.5, 1268, 1268]) {
      const next = nextArrival(arrival, scrollTop);
      expect(next, `à ${scrollTop}`).not.toBeNull();
      arrival = next!;
    }
    expect(arrival).toMatchObject({ id: 'p4', reached: true });
  });

  it('en remontant aussi : seule compte la distance à la cible', () => {
    let arrival = arrivalAt('p1', 166);
    for (const scrollTop of [1932, 900, 400, 167]) arrival = nextArrival(arrival, scrollTop)!;
    expect(arrival.reached).toBe(true);
  });

  it('une mesure sans défilement (fenêtre redimensionnée) ne la lâche pas', () => {
    const travelling = nextArrival(arrivalAt('p4', 1268), 700)!;
    expect(nextArrival(travelling, 700)).not.toBeNull();
    const reached = nextArrival(travelling, 1268)!;
    expect(nextArrival(reached, 1269)).not.toBeNull();
  });

  it('arrivé, puis on défile soi-même : elle ne tient plus', () => {
    const reached = nextArrival(arrivalAt('p4', 1268), 1268)!;
    expect(nextArrival(reached, 1298)).toBeNull();
    expect(nextArrival(reached, 1238)).toBeNull();
  });

  it('en route, on repart dans l’autre sens : elle ne tient plus', () => {
    const travelling = nextArrival(nextArrival(arrivalAt('p4', 1268), 700)!, 900)!;
    expect(nextArrival(travelling, 880)).toBeNull();
  });

  it('déjà sur place : arrivée dès la première mesure', () => {
    expect(nextArrival(arrivalAt('p1', 0), 0)).toMatchObject({ reached: true, distance: 0 });
  });
});
