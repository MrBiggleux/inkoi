import { describe, expect, it } from 'vitest';
import { readingMinutes, recordWriting, writingStats, type WritingRecord } from './writing';

// Mêmes cas que `writing.rs` (cœur).
describe('mots écrits par jour', () => {
  const records = new Map<string, WritingRecord>();
  const write = (page: string, day: string, before: number, words: number) =>
    recordWriting(records, page, day, before, words);
  write('one', '2026-11-20', 0, 3);
  write('one', '2026-11-20', 3, 5);
  write('one', '2026-11-21', 5, 7);
  write('two', '2026-11-22', 0, 4);
  write('two', '2026-11-22', 4, 1);
  write('two', '2026-11-23', 1, 6);
  write('elsewhere', '2026-11-23', 0, 3);

  it('compte les mots écrits chaque jour dans un livre', () => {
    const stats = writingStats(records.values(), new Set(['one', 'two']), '2026-11-23', 7);
    expect(stats.days.map((d) => d.words)).toEqual([0, 0, 0, 5, 2, 1, 5]);
    expect(stats.days[0].day).toBe('2026-11-17');
    expect(stats).toMatchObject({ today: 5, best: 5, streak: 4 });
    expect(writingStats(records.values(), null, '2026-11-23', 3).today).toBe(8);
  });

  it('garde la série jusqu’à la fin du jour', () => {
    expect(writingStats(records.values(), null, '2026-11-24', 30).streak).toBe(4);
    expect(writingStats(records.values(), null, '2026-11-25', 30).streak).toBe(0);
  });

  it('estime le temps de lecture', () => {
    expect([readingMinutes(0), readingMinutes(50), readingMinutes(2380)]).toEqual([0, 1, 10]);
  });
});
