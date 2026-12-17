import { describe, expect, it } from 'vitest';
import { tileKey } from './geometry';
import { TileCache, tileBudget, tileBytes, tileRatio, worstViewTiles } from './tiles';

// Mémoire des tuiles (ADR 0023, amendement du § 2, point 3) : bornée selon la plateforme et la
// densité ; au plafond, les moins récemment vues sont oubliées, jamais celles de la vue.

const MB = 1024 * 1024;

describe('plafond', () => {
  it('suit la densité de l’écran, plafonnée à 2', () => {
    expect(tileRatio(1)).toBe(1);
    expect(tileRatio(1.5)).toBe(1.5);
    expect(tileRatio(3)).toBe(2);
    expect(tileRatio(0.5)).toBe(1);
    expect(tileBytes(1)).toBe(256 * 256 * 4);
    expect(tileBytes(2)).toBe(MB);
  });

  it('suit la plateforme : ordinateur, puis téléphone ou appareil de 4 Go', () => {
    expect(tileBudget({ ratio: 1, coarse: false })).toBe(96 * MB);
    expect(tileBudget({ ratio: 2, coarse: false })).toBe(192 * MB);
    expect(tileBudget({ ratio: 2, coarse: true })).toBe(96 * MB);
    expect(tileBudget({ ratio: 2, coarse: false, deviceMemory: 4 })).toBe(96 * MB);
    expect(tileBudget({ ratio: 2, coarse: false, deviceMemory: 8 })).toBe(192 * MB);
  });

  it('laisse toujours une fois et demie la vue en cours', () => {
    // 1 280 × 800 : 88 tuiles au pire, 88 Mo à densité 2 ; le plafond de 192 Mo les couvre.
    expect(worstViewTiles(1280, 800)).toBe(88);
    expect(tileBudget({ ratio: 2, coarse: false }, 88)).toBe(192 * MB);
    // Un grand écran : le plafond monte avec la vue.
    const big = worstViewTiles(2560, 1440);
    expect(tileBudget({ ratio: 2, coarse: false }, big)).toBe(Math.ceil(big * 1.5) * MB);
    expect(tileBudget({ ratio: 2, coarse: true }, big)).toBeGreaterThan(big * MB);
  });
});

describe('éviction au plafond', () => {
  const fill = (cache: TileCache<string>, count: number, used: (i: number) => number) => {
    for (let i = 0; i < count; i++) cache.set(0, i, 0, `t${i}`, MB, used(i));
  };

  it('ne fait rien sous le plafond', () => {
    const cache = new TileCache<string>(4 * MB);
    fill(cache, 4, (i) => i);
    expect(cache.evict(new Set())).toBe(0);
    expect(cache.size).toBe(4);
  });

  it('oublie les tuiles les moins récemment vues, jusqu’au plafond', () => {
    const cache = new TileCache<string>(4 * MB);
    fill(cache, 7, (i) => 10 - i);
    expect(cache.bytes).toBe(7 * MB);
    expect(cache.evict(new Set())).toBe(3);
    expect(cache.bytes).toBe(4 * MB);
    // Les plus anciennes (les dernières posées ici) sont parties.
    expect([0, 1, 2, 3].every((i) => cache.get(0, i, 0))).toBe(true);
    expect([4, 5, 6].some((i) => cache.get(0, i, 0))).toBe(false);
    expect(cache.evicted).toBe(3);
  });

  it('garde toujours les tuiles de la vue en cours, même au-delà du plafond', () => {
    const cache = new TileCache<string>(2 * MB);
    fill(cache, 6, (i) => i);
    // La vue demande les quatre plus anciennes.
    const keep = new Set([0, 1, 2, 3].map((i) => tileKey(0, i, 0)));
    expect(cache.evict(keep)).toBe(2);
    expect(cache.size).toBe(4);
    expect([0, 1, 2, 3].every((i) => cache.get(0, i, 0))).toBe(true);
    expect(cache.bytes).toBe(4 * MB);
  });

  it('remplace une tuile sans la compter deux fois', () => {
    const cache = new TileCache<string>(8 * MB);
    cache.set(0, 0, 0, 'a', MB, 1);
    cache.set(0, 0, 0, 'b', MB, 2);
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(MB);
    expect(cache.get(0, 0, 0)?.canvas).toBe('b');
  });
});

describe('redessin', () => {
  it('marque à repeindre les tuiles qui touchent un rectangle, à tous les paliers', () => {
    const cache = new TileCache<string>(64 * MB);
    cache.set(0, 0, 0, 'a', MB, 1); // 0..256
    cache.set(0, 3, 0, 'b', MB, 1); // 768..1024
    cache.set(-2, 0, 0, 'c', MB, 1); // 0..1024, palier lointain
    cache.invalidate({ x0: 10, y0: 10, x1: 40, y1: 40 });
    expect(cache.get(0, 0, 0)?.stale).toBe(true);
    expect(cache.get(0, 3, 0)?.stale).toBe(false);
    expect(cache.get(-2, 0, 0)?.stale).toBe(true);
    // Une tuile repeinte n'est plus périmée ; sans rectangle, toutes le deviennent.
    cache.set(0, 0, 0, 'a2', MB, 2);
    expect(cache.get(0, 0, 0)?.stale).toBe(false);
    cache.invalidate();
    expect([cache.get(0, 0, 0), cache.get(0, 3, 0)].every((t) => t?.stale)).toBe(true);
  });

  it('oublie tout quand la densité change', () => {
    const cache = new TileCache<string>(64 * MB);
    cache.set(0, 0, 0, 'a', MB, 1);
    cache.clear();
    expect([cache.size, cache.bytes]).toEqual([0, 0]);
  });
});
