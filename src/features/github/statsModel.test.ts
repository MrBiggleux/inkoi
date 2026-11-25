import { describe, expect, it } from 'vitest';
import {
  bars,
  busiestWeek,
  isRepoName,
  niceMax,
  rememberedStats,
  rememberStats,
  totals,
} from './statsModel';

const week = (week: number, commits: number, additions = 0, deletions = 0) => ({
  week,
  commits,
  additions,
  deletions,
});

describe('Statistiques GitHub : échelle, barres, totaux', () => {
  it('maximum rond de l’axe', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(12)).toBe(20);
    expect(niceMax(23)).toBe(25);
    expect(niceMax(480)).toBe(500);
    expect(niceMax(1000)).toBe(1000);
  });

  it('barres posées sur la ligne de base, vers le haut ou vers le bas', () => {
    const up = bars([0, 5, 10], 300, 100, 10);
    expect(up.map((b) => b.height)).toEqual([0, 50, 100]);
    expect(up[2]).toMatchObject({ y: 0, x: 201, width: 98 });
    const down = bars([5], 100, 40, 10, 50, false);
    expect(down[0]).toMatchObject({ y: 50, height: 20 });
    expect(bars([], 100, 100, 1)).toEqual([]);
  });

  it('totaux, semaine la plus active et noms de dépôt', () => {
    const weeks = [week(1, 2, 10, 1), week(2, 5, 3, 3), week(3, 5)];
    expect(totals(weeks)).toEqual({ commits: 12, additions: 13, deletions: 4 });
    expect(busiestWeek(weeks)?.week).toBe(3);
    expect(busiestWeek([week(1, 0)])).toBeNull();
    expect(isRepoName('acme-demo/site')).toBe(true);
    expect(isRepoName('acme demo/site')).toBe(false);
  });

  it('dépôt et période mémorisés par compte', () => {
    rememberStats('moi', { repo: 'acme/api' });
    rememberStats('moi', { weeks: 26 });
    expect(rememberedStats('moi')).toEqual({ repo: 'acme/api', weeks: 26 });
    expect(rememberedStats('autre')).toEqual({});
  });
});
