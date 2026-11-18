import { describe, expect, it } from 'vitest';
import { latencyStats } from './inkLatency';

describe('latence du trait (#93)', () => {
  it('médiane, 95e centile et maximum', () => {
    expect(latencyStats([])).toBeNull();
    const samples = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(latencyStats(samples)).toEqual({ count: 100, median: 50, p95: 95, max: 100 });
    expect(latencyStats([7])).toEqual({ count: 1, median: 7, p95: 7, max: 7 });
  });
});
