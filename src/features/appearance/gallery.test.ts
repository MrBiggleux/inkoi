import { describe, expect, it } from 'vitest';
import { galleryFor, inSeason } from './gallery';
import { LOOK_FAMILIES, LOOK_PRESETS, type LookPreset } from './model';

/** Date locale à midi : le rang du jour ne dépend pas du fuseau de la machine de test. */
const on = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12);
const families = (date: Date) => galleryFor(date).map((g) => g.family);
const seasonal = (date: Date) =>
  galleryFor(date)
    .find((g) => g.family === 'seasonal')!
    .presets.map((p) => p.id);

describe('galerie de styles selon la date (ADR 0019 §4)', () => {
  it('décembre : la fête ouvre la galerie, avant la saison qui la contient', () => {
    const date = on(2026, 12, 15);
    expect(families(date)).toEqual(['seasonal', 'light', 'dark', 'material']);
    expect(seasonal(date)).toEqual([
      'festive',
      'firstSnow',
      // Puis l'ordre du calendrier : le réveillon dans douze jours, le printemps, l'automne.
      'newYear',
      'spring',
      'cinnamon',
      'pumpkin',
      'birthday',
    ]);
  });

  it('fin octobre : la citrouille avant l’automne, Noël ensuite', () => {
    const date = on(2026, 10, 28);
    expect(families(date)[0]).toBe('seasonal');
    expect(seasonal(date)).toEqual([
      'pumpkin',
      'cinnamon',
      'festive',
      'firstSnow',
      'newYear',
      'spring',
      'birthday',
    ]);
  });

  it('printemps : le style de la saison en tête', () => {
    const date = on(2027, 4, 15);
    expect(families(date)[0]).toBe('seasonal');
    expect(seasonal(date)).toEqual([
      'spring',
      'cinnamon',
      'pumpkin',
      'festive',
      'firstSnow',
      'newYear',
      'birthday',
    ]);
  });

  it('une date sans fête ni saison : les familles dans leur ordre, les fêtes à la fin', () => {
    const date = on(2027, 7, 15);
    expect(families(date)).toEqual([...LOOK_FAMILIES]);
    expect(galleryFor(date).every((g) => !g.current)).toBe(true);
    // Les styles de saison restent proposés, le prochain du calendrier en premier.
    expect(seasonal(date)).toEqual([
      'cinnamon',
      'pumpkin',
      'festive',
      'firstSnow',
      'newYear',
      'spring',
      'birthday',
    ]);
    // Les autres familles gardent l'ordre de `LOOK_PRESETS`.
    expect(galleryFor(date)[0].presets.map((p) => p.id)).toEqual(
      LOOK_PRESETS.filter((p) => p.family === 'light').map((p) => p.id),
    );
  });

  it('une période passe le Nouvel An, bornes comprises', () => {
    const newYear = LOOK_PRESETS.find((p) => p.id === 'newYear')!.season;
    expect(inSeason(newYear, on(2026, 12, 26))).toBe(false);
    expect(inSeason(newYear, on(2026, 12, 27))).toBe(true);
    expect(inSeason(newYear, on(2027, 1, 6))).toBe(true);
    expect(inSeason(newYear, on(2027, 1, 7))).toBe(false);
    expect(seasonal(on(2026, 12, 31)).slice(0, 2)).toEqual(['newYear', 'firstSnow']);
    // Noël passé : il ne reviendra qu'après le printemps et l'automne.
    expect(seasonal(on(2027, 1, 2))).toEqual([
      'newYear',
      'firstSnow',
      'spring',
      'cinnamon',
      'pumpkin',
      'festive',
      'birthday',
    ]);
  });

  it('le 29 février est un jour d’hiver comme les autres', () => {
    const winter = LOOK_PRESETS.find((p) => p.id === 'firstSnow')!.season;
    expect(inSeason(winter, on(2028, 2, 29))).toBe(true);
    expect(inSeason(winter, on(2027, 2, 28))).toBe(true);
    expect(inSeason(winter, on(2027, 3, 1))).toBe(false);
  });

  it('chaque style est dans la galerie, une fois, quelle que soit la date', () => {
    for (const date of [on(2026, 12, 25), on(2027, 3, 1), on(2027, 8, 1), on(2028, 2, 29)]) {
      const ids = galleryFor(date).flatMap((g) => g.presets.map((p) => p.id));
      expect([...ids].sort()).toEqual(LOOK_PRESETS.map((p) => p.id).sort());
    }
  });

  it('une famille sans style n’a pas d’en-tête', () => {
    const only: LookPreset[] = [{ id: 'seul', family: 'dark', look: { mood: 'dark' } }];
    expect(galleryFor(on(2027, 7, 15), only).map((g) => g.family)).toEqual(['dark']);
  });
});

describe('styles de la galerie', () => {
  it('une vingtaine de styles en quatre familles, identifiants uniques', () => {
    const ids = LOOK_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(20);
    expect(new Set(LOOK_PRESETS.map((p) => p.family))).toEqual(new Set(LOOK_FAMILIES));
    // Les sept styles d'avant l'ADR 0019 gardent leur identifiant.
    expect(ids).toEqual(
      expect.arrayContaining([
        'paper',
        'studio',
        'garden',
        'lagoon',
        'sunrise',
        'twilight',
        'journal',
      ]),
    );
  });

  it('saisons et fêtes : Noël, Nouvel An, automne, Halloween, printemps et anniversaire', () => {
    const current = (date: Date) =>
      LOOK_PRESETS.filter((p) => 'season' in p && inSeason(p.season, date)).map((p) => p.id);
    expect(current(on(2026, 12, 24))).toContain('festive');
    expect(current(on(2027, 1, 1))).toContain('newYear');
    expect(current(on(2026, 10, 1))).toContain('cinnamon');
    expect(current(on(2026, 10, 31))).toContain('pumpkin');
    expect(current(on(2027, 5, 1))).toContain('spring');
    const birthday = LOOK_PRESETS.find((p) => p.id === 'birthday')!;
    expect(birthday.family).toBe('seasonal');
    expect('season' in birthday).toBe(false);
  });

  it('la famille « sombres » est toujours sombre ; seuls des styles de saison ont une période', () => {
    for (const preset of LOOK_PRESETS) {
      const look: LookPreset['look'] = preset.look;
      if (preset.family === 'dark') expect(look.mood, preset.id).toBe('dark');
      if ('season' in preset) expect(preset.family, preset.id).toBe('seasonal');
    }
  });
});
