import { describe, expect, it } from 'vitest';
import { fuzzyScore } from './fuzzy';

describe('score flou de la palette (#73)', () => {
  it('lettres dans l’ordre, sans casse ni accents', () => {
    expect(fuzzyScore('reglages', 'Ouvrir les réglages')).toBeGreaterThan(0);
    expect(fuzzyScore('bdl', 'Budget de lancement')).toBeGreaterThan(0);
    expect(fuzzyScore('xyz', 'Budget de lancement')).toBe(-1);
    expect(fuzzyScore('', 'tout')).toBe(0);
  });

  it('sous-chaîne > début de mot > lettres éparses', () => {
    const exact = fuzzyScore('budget', 'Budget mensuel');
    const words = fuzzyScore('bm', 'Budget mensuel');
    const scattered = fuzzyScore('bm', 'abomination');
    expect(exact).toBeGreaterThan(words);
    expect(words).toBeGreaterThan(scattered);
    // En tête ou en début de mot avant le milieu d'un mot.
    expect(fuzzyScore('cal', 'Calendrier')).toBeGreaterThan(fuzzyScore('cal', 'Local'));
  });

  it('les espaces de la requête séparent des mots dans le désordre de frappe', () => {
    expect(fuzzyScore('nouv doc', 'Nouveau : document')).toBeGreaterThan(0);
  });
});
