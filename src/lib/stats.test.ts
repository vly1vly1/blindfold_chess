import { describe, expect, it } from 'vitest';
import { makeRng, weightedSample } from './rng';
import {
  DEFAULT_GATE,
  accuracy,
  worstByAnchor,
  emptyStat,
  isFluent,
  medianLatency,
  recordAttempt,
  selectItems,
  summarise,
  weakness,
  type ItemStat,
  type StatMap,
} from './stats';

function drill(id: string, results: Array<[correct: boolean, ms: number]>): ItemStat {
  return results.reduce(
    (stat, [correct, latencyMs], i) =>
      recordAttempt(stat, { correct, latencyMs, now: 1000 + i }),
    emptyStat(id),
  );
}

describe('recordAttempt', () => {
  it('counts attempts and correctness', () => {
    const s = drill('e4', [[true, 900], [false, 3000], [true, 1100]]);
    expect(s.attempts).toBe(3);
    expect(s.correct).toBe(2);
    expect(accuracy(s)).toBeCloseTo(2 / 3);
  });

  it('only samples latency from correct answers', () => {
    const s = drill('e4', [[true, 900], [false, 50], [true, 1100]]);
    // The 50ms wrong answer (a wild guess) must not make the item look fast.
    expect(s.recentLatencies).toEqual([900, 1100]);
    expect(medianLatency(s)).toBe(1000);
  });

  it('tracks and resets streaks', () => {
    expect(drill('a1', [[true, 1], [true, 1], [true, 1]]).streak).toBe(3);
    expect(drill('a1', [[true, 1], [true, 1], [false, 1]]).streak).toBe(0);
    expect(drill('a1', [[false, 1], [true, 1]]).streak).toBe(1);
  });

  it('caps the latency window at 10 samples', () => {
    const s = drill('a1', Array.from({ length: 25 }, (_, i) => [true, i] as [boolean, number]));
    expect(s.recentLatencies).toHaveLength(10);
    expect(s.recentLatencies[0]).toBe(15);
    expect(s.attempts).toBe(25);
  });

  it('records lastSeenAt', () => {
    expect(drill('a1', [[true, 1], [true, 1]]).lastSeenAt).toBe(1001);
    expect(emptyStat('a1').lastSeenAt).toBe(0);
  });
});

describe('medianLatency', () => {
  it('is null before any correct answer', () => {
    expect(medianLatency(emptyStat('a1'))).toBeNull();
    expect(medianLatency(drill('a1', [[false, 500]]))).toBeNull();
  });

  it('averages the middle pair when even', () => {
    expect(medianLatency(drill('a1', [[true, 100], [true, 300]]))).toBe(200);
  });

  it('takes the middle when odd', () => {
    expect(medianLatency(drill('a1', [[true, 100], [true, 5000], [true, 300]]))).toBe(300);
  });

  it('is robust to a single slow outlier', () => {
    const s = drill('a1', [[true, 800], [true, 900], [true, 30000], [true, 850], [true, 870]]);
    expect(medianLatency(s)).toBe(870);
  });
});

describe('isFluent', () => {
  const fast = Array.from({ length: 8 }, () => [true, 900] as [boolean, number]);

  it('requires enough attempts', () => {
    expect(isFluent(drill('a1', fast.slice(0, 3)))).toBe(false);
    expect(isFluent(drill('a1', fast))).toBe(true);
  });

  it('rejects accurate but slow', () => {
    const slow = Array.from({ length: 8 }, () => [true, 4000] as [boolean, number]);
    expect(accuracy(drill('a1', slow))).toBe(1);
    expect(isFluent(drill('a1', slow))).toBe(false);
  });

  it('rejects fast but inaccurate', () => {
    const sloppy: Array<[boolean, number]> = [
      [true, 500], [false, 500], [true, 500], [false, 500],
      [true, 500], [false, 500], [true, 500], [true, 500],
    ];
    expect(medianLatency(drill('a1', sloppy))!).toBeLessThan(DEFAULT_GATE.maxMedianMs);
    expect(isFluent(drill('a1', sloppy))).toBe(false);
  });

  it('accepts exactly at the boundary', () => {
    const boundary = Array.from({ length: 6 }, () => [true, 2000] as [boolean, number]);
    expect(isFluent(drill('a1', boundary))).toBe(true);
  });
});

describe('weakness', () => {
  it('maxes out for unseen items', () => {
    expect(weakness(emptyStat('a1'))).toBe(1);
  });

  it('ranks a fluent item below a struggling one', () => {
    const strong = drill('a1', Array.from({ length: 8 }, () => [true, 700] as [boolean, number]));
    const weak = drill('h7', [[false, 4000], [true, 5000], [false, 3000]]);
    expect(weakness(strong)).toBeLessThan(weakness(weak));
  });

  it('stays within 0..1', () => {
    const cases = [
      drill('a1', [[false, 99999]]),
      drill('a1', [[true, 1]]),
      drill('a1', Array.from({ length: 20 }, () => [false, 9000] as [boolean, number])),
    ];
    for (const c of cases) {
      expect(weakness(c)).toBeGreaterThanOrEqual(0);
      expect(weakness(c)).toBeLessThanOrEqual(1);
    }
  });

  it('is suppressed by a long correct streak', () => {
    const short = drill('a1', [[true, 1500], [true, 1500]]);
    const long = drill('a1', Array.from({ length: 8 }, () => [true, 1500] as [boolean, number]));
    expect(weakness(long)).toBeLessThan(weakness(short));
  });
});

describe('selectItems', () => {
  const board = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'];

  it('returns the requested count without duplicates', () => {
    const picked = selectItems({}, board, 5, makeRng(42));
    expect(picked).toHaveLength(5);
    expect(new Set(picked).size).toBe(5);
  });

  it('is deterministic for a given seed', () => {
    expect(selectItems({}, board, 4, makeRng(7))).toEqual(selectItems({}, board, 4, makeRng(7)));
  });

  it('favours weak items over mastered ones', () => {
    const stats: StatMap = {};
    for (const id of board) {
      stats[id] = drill(id, Array.from({ length: 8 }, () => [true, 600] as [boolean, number]));
    }
    stats['g7'] = drill('g7', [[false, 5000], [false, 4000], [false, 6000]]);

    let g7Count = 0;
    for (let seed = 0; seed < 300; seed++) {
      if (selectItems(stats, board, 2, makeRng(seed)).includes('g7')) g7Count++;
    }
    // Uniform selection of 2 from 8 would hit g7 ~25% of the time.
    expect(g7Count / 300).toBeGreaterThan(0.5);
  });

  it('still revisits mastered items occasionally', () => {
    const stats: StatMap = {
      a1: drill('a1', Array.from({ length: 10 }, () => [true, 500] as [boolean, number])),
    };
    let a1Count = 0;
    for (let seed = 0; seed < 400; seed++) {
      if (selectItems(stats, board, 3, makeRng(seed)).includes('a1')) a1Count++;
    }
    expect(a1Count).toBeGreaterThan(0);
  });

  it('honours exclusions when the pool is big enough', () => {
    for (let seed = 0; seed < 50; seed++) {
      expect(selectItems({}, board, 3, makeRng(seed), { exclude: ['a1'] })).not.toContain('a1');
    }
  });

  it('ignores exclusions rather than under-filling a small pool', () => {
    const tiny = ['a1', 'b2'];
    const picked = selectItems({}, tiny, 2, makeRng(1), { exclude: ['a1'] });
    expect(picked).toHaveLength(2);
    expect(new Set(picked)).toEqual(new Set(tiny));
  });

  it('never asks for more than the pool holds', () => {
    expect(selectItems({}, ['a1', 'b2'], 10, makeRng(1))).toHaveLength(2);
  });
});

describe('weightedSample', () => {
  it('respects relative weights', () => {
    const rng = makeRng(99);
    let heavy = 0;
    for (let i = 0; i < 1000; i++) {
      if (weightedSample(['x', 'y'], [9, 1], 1, rng)[0] === 'x') heavy++;
    }
    expect(heavy / 1000).toBeGreaterThan(0.8);
  });

  it('can still draw zero-weight items when forced to fill', () => {
    expect(weightedSample(['x', 'y'], [0, 0], 2, makeRng(3)).sort()).toEqual(['x', 'y']);
  });
});

describe('summarise', () => {
  const board = ['a1', 'b2', 'c3', 'd4'];

  it('reports an empty board', () => {
    const s = summarise({}, board);
    expect(s).toMatchObject({ total: 4, fluent: 0, seen: 0, overallMedianMs: null, accuracy: 0 });
  });

  it('counts fluent and seen separately', () => {
    const stats: StatMap = {
      a1: drill('a1', Array.from({ length: 8 }, () => [true, 800] as [boolean, number])),
      b2: drill('b2', [[true, 900]]),
    };
    const s = summarise(stats, board);
    expect(s.seen).toBe(2);
    expect(s.fluent).toBe(1); // b2 has too few attempts
    expect(s.overallMedianMs).toBeGreaterThan(0);
  });
});

describe('worstByAnchor', () => {
  it('keeps the slowest item per anchor and drops anchorless ones', () => {
    const stats: StatMap = {
      'e3>ne': drill('e3>ne', [[true, 800], [true, 1200]]),
      'e3>sw': drill('e3>sw', [[true, 1600], [false, 2000]]),
      'a1>ne': drill('a1>ne', [[true, 500]]),
    };
    const merged = worstByAnchor(stats, (id) =>
      id === 'a1>ne' ? null : id.slice(0, 2),
    );

    expect(Object.keys(merged).sort()).toEqual(['e3']);
    // Coverage sums across the square's items…
    expect(merged.e3.attempts).toBe(4);
    expect(merged.e3.correct).toBe(3);
    // …but the latency shown is the slow direction's, never a blend that
    // would let a fast ↗ hide a slow ↙.
    expect(medianLatency(merged.e3)).toBe(1600);
  });

  it('shows no latency while no direction has a correct answer yet', () => {
    const stats: StatMap = {
      'e3>ne': drill('e3>ne', [[false, 900]]),
    };
    const merged = worstByAnchor(stats, (id) => id.slice(0, 2));
    expect(merged.e3.attempts).toBe(1);
    expect(medianLatency(merged.e3)).toBeNull();
  });
});
