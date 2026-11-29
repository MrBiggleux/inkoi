import { describe, expect, it } from 'vitest';
import { oneLine } from './pageTitle';

describe('titre de page sur une seule ligne de texte', () => {
  it('laisse un titre ordinaire tel quel, espaces compris', () => {
    expect(oneLine('Réunion d’équipe — 29 novembre')).toBe('Réunion d’équipe — 29 novembre');
    expect(oneLine('Compte rendu ')).toBe('Compte rendu ');
    expect(oneLine('')).toBe('');
  });

  it('remplace chaque retour à la ligne collé par une espace', () => {
    expect(oneLine('Première ligne\nDeuxième ligne')).toBe('Première ligne Deuxième ligne');
    expect(oneLine('Première\r\nDeuxième\rTroisième')).toBe('Première Deuxième Troisième');
  });

  it('ne garde ni les lignes vides ni les espaces autour d’un saut', () => {
    expect(oneLine('Titre  \n\n   suite')).toBe('Titre suite');
    expect(oneLine('Titre\n')).toBe('Titre ');
  });
});
