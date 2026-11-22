import { describe, expect, it } from 'vitest';
import { layoutOf, pageSize } from './layout';

describe('mise en page du livre (L1.3)', () => {
  it('mêmes valeurs par défaut que le cœur', () => {
    const eff = layoutOf({ chaptersOnRecto: false });
    expect(eff.format.preset).toBe('a5');
    expect(eff.margins).toEqual({ inner: 20, outer: 15, top: 18, bottom: 20 });
    expect(eff.chaptersOnRecto).toBe(false);
    expect(eff.noteNumbering).toBe('chapter');
  });

  it('dimensions des formats', () => {
    expect(pageSize({ preset: 'a4' })).toEqual([210, 297]);
    expect(pageSize({ preset: '6x9' })).toEqual([152.4, 228.6]);
    expect(pageSize({ preset: 'custom', width: 130, height: 200 })).toEqual([130, 200]);
    expect(pageSize({ preset: 'custom' })).toEqual([148, 210]);
  });
});
