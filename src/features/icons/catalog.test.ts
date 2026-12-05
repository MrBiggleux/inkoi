import { describe, expect, it } from 'vitest';
import fr from 'emojibase-data/fr/compact.json';
import versions from 'emojibase-data/versions/emoji.json';
import {
  buildCatalog,
  pushRecent,
  searchCatalog,
  tooRecent,
  withSkin,
  type RawEmoji,
} from './catalog';

const catalog = buildCatalog(fr as unknown as RawEmoji[], tooRecent(versions));

describe('catalogue des emojis', () => {
  it('reprend toutes les catégories, sans les composants', () => {
    expect(catalog.length).toBeGreaterThan(1800);
    expect(new Set(catalog.map((e) => e.group)).size).toBe(9);
    expect(catalog[0].group).toBe('smileys');
  });

  it('cherche en français, sans accents', () => {
    expect(searchCatalog(catalog, 'fusee')[0].emoji).toBe('🚀');
    expect(searchCatalog(catalog, 'coeur rouge').map((e) => e.emoji)).toContain('❤️');
    expect(searchCatalog(catalog, '  ')).toEqual([]);
    // Règle commune du repli (#520) : « œ » s'écrit « oe », un tiret ou une apostrophe une espace.
    expect(searchCatalog(catalog, 'oeil').map((e) => e.label)).toContain('œil');
    expect(searchCatalog(catalog, 'œil')[0].label).toBe(searchCatalog(catalog, 'oeil')[0].label);
    expect(searchCatalog(catalog, 'porte monnaie')[0].label).toBe('porte-monnaie');
    expect(searchCatalog(catalog, 'porte-monnaie')[0].label).toBe('porte-monnaie');
  });

  it('applique la teinte de peau quand l’emoji en a une', () => {
    const wave = catalog.find((e) => e.emoji === '👋')!;
    expect(withSkin(wave, 0)).toBe('👋');
    expect(withSkin(wave, 3)).toBe('👋🏽');
    const rocket = catalog.find((e) => e.emoji === '🚀')!;
    expect(withSkin(rocket, 3)).toBe('🚀');
  });

  it('écarte les emojis trop récents pour les polices courantes', () => {
    // Visage avec des cernes (Emoji 16).
    expect(catalog.some((e) => e.emoji === '🫩')).toBe(false);
    expect(catalog.some((e) => e.emoji === '🫠')).toBe(true);
  });

  it('garde les récents sans doublon', () => {
    expect(pushRecent(['📘', '🚀'], '🚀')).toEqual(['🚀', '📘']);
    expect(pushRecent([], 'x', 1)).toEqual(['x']);
  });
});
