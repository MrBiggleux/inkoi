import { describe, expect, it } from 'vitest';
import { passphraseStrength } from './sync';

describe('robustesse de la phrase secrète', () => {
  it('refuse les phrases courtes ou triviales', () => {
    expect(passphraseStrength('Tr0ub4dor&3').score).toBe(0);
    expect(passphraseStrength('aaaaaaaaaaaaaaaa').score).toBe(0);
    expect(passphraseStrength('motdepasse123456').score).toBe(0);
  });

  it('préfère la longueur et les mots', () => {
    const short = passphraseStrength('chevalcorrect');
    const words = passphraseStrength('grenier citron vélo tempête');
    expect(short.score).toBeGreaterThan(0);
    expect(words.score).toBeGreaterThan(short.score);
    expect(words.score).toBe(4);
  });
});
