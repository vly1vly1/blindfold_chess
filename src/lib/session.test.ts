import { describe, expect, it } from 'vitest';
import { DRILLS } from './drills';
import { pCorrect } from './elo';
import { makeRng } from './rng';
import {
  FATIGUE_WINDOW,
  INTERRUPTED_MS,
  applyResult,
  blockDrills,
  getRatings,
  isFatigued,
  isInterrupted,
  medianOf,
  motorBaselineFrom,
  nextBlockTrial,
  nextItem,
  nextTrial,
  summariseSession,
  type TrialResult,
} from './session';
import { emptyProfile, type Profile } from './storage';

function result(over: Partial<TrialResult> = {}): TrialResult {
  return {
    drillId: 'find-white',
    itemId: 'e4',
    expected: 'e4',
    answer: 'e4',
    correct: true,
    latencyMs: 1000,
    at: 1_700_000_000_000,
    ...over,
  };
}

describe('medianOf', () => {
  it('handles empty, odd and even', () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf([5])).toBe(5);
    expect(medianOf([1, 2, 3])).toBe(2);
    expect(medianOf([1, 2, 3, 4])).toBe(3); // rounds the midpoint
  });

  it('ignores non-finite values', () => {
    expect(medianOf([1, Number.NaN, 3])).toBe(2);
    expect(medianOf([Number.NaN])).toBeNull();
  });
});

describe('interruption handling', () => {
  it('flags only very long trials', () => {
    expect(isInterrupted(9_999)).toBe(false);
    expect(isInterrupted(INTERRUPTED_MS)).toBe(true);
  });

  it('counts an interrupted trial for accuracy but not for latency', () => {
    let p = emptyProfile(0);
    p = applyResult(p, result({ latencyMs: 60_000 }));
    const stat = p.stats['find-white'].e4;
    expect(stat.attempts).toBe(1);
    expect(stat.correct).toBe(1);
    // One walk-away must not make e4 look like a 60-second square forever.
    expect(stat.recentLatencies).toEqual([]);
  });
});

describe('applyResult', () => {
  it('creates rating and stat entries on first contact', () => {
    const p = applyResult(emptyProfile(0), result());
    expect(p.stats['find-white'].e4.attempts).toBe(1);
    expect(p.ratings['find-white'].items.e4.n).toBe(1);
  });

  it('does not mutate the input profile', () => {
    const before = emptyProfile(0);
    const snapshot = JSON.stringify(before);
    applyResult(before, result());
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('keeps drills in separate rating vectors', () => {
    let p = emptyProfile(0);
    p = applyResult(p, result({ drillId: 'find-white' }));
    p = applyResult(p, result({ drillId: 'find-black' }));
    expect(Object.keys(p.ratings).sort()).toEqual(['find-black', 'find-white']);
    expect(p.ratings['find-white'].items.e4.n).toBe(1);
    expect(p.ratings['find-black'].items.e4.n).toBe(1);
  });

  it('raises ability after a run of fast correct answers', () => {
    let p = emptyProfile(0);
    for (let i = 0; i < 30; i++) {
      p = applyResult(p, result({ latencyMs: 400, itemId: `sq${i % 8}` }));
    }
    expect(getRatings(p, 'find-white').ability.theta).toBeGreaterThan(0);
  });

  it('lowers ability after a run of fast wrong answers', () => {
    let p = emptyProfile(0);
    for (let i = 0; i < 30; i++) {
      p = applyResult(p, result({ latencyMs: 300, correct: false, itemId: `sq${i % 8}` }));
    }
    expect(getRatings(p, 'find-white').ability.theta).toBeLessThan(0);
  });

  it('makes a repeatedly-missed square register as harder than a mastered one', () => {
    let p = emptyProfile(0);
    for (let i = 0; i < 20; i++) {
      p = applyResult(p, result({ itemId: 'a1', correct: true, latencyMs: 500 }));
      p = applyResult(p, result({ itemId: 'g6', correct: false, latencyMs: 900 }));
    }
    const items = getRatings(p, 'find-white').items;
    expect(items.g6.delta).toBeGreaterThan(items.a1.delta);
  });
});

describe('item selection', () => {
  it('returns a legal item for a fresh profile', () => {
    const id = nextItem(emptyProfile(0), 'find-white', makeRng(1));
    expect(DRILLS['find-white'].items).toContain(id!);
  });

  it('never repeats the immediately previous item', () => {
    let p = emptyProfile(0);
    let previous: string | undefined;
    const rng = makeRng(5);
    for (let i = 0; i < 200; i++) {
      const id = nextItem(p, 'find-white', rng, previous)!;
      expect(id).not.toBe(previous);
      p = applyResult(p, result({ itemId: id }));
      previous = id;
    }
  });

  it('builds a trial matching the selected item', () => {
    const trial = nextTrial(emptyProfile(0), 'name-white', makeRng(3))!;
    expect(trial.drillId).toBe('name-white');
    expect(trial.stimulus).toEqual({ kind: 'mark', square: trial.itemId });
  });

  it('drifts toward the squares the learner keeps missing', () => {
    // Three squares they fail, everything else they nail.
    const hard = new Set(['b7', 'g3', 'c6']);
    let p = emptyProfile(0);
    const rng = makeRng(9);
    let previous: string | undefined;
    for (let i = 0; i < 3000; i++) {
      const id = nextItem(p, 'find-white', rng, previous)!;
      const correct = hard.has(id) ? rng() < 0.25 : rng() < 0.97;
      p = applyResult(
        p,
        result({ itemId: id, correct, latencyMs: correct ? 700 : 1400 }),
      );
      previous = id;
    }
    const items = getRatings(p, 'find-white').items;
    const hardDelta = [...hard].reduce((s, id) => s + items[id].delta, 0) / hard.size;
    const easyIds = DRILLS['find-white'].items.filter((id) => !hard.has(id));
    const easyDelta = easyIds.reduce((s, id) => s + (items[id]?.delta ?? 0), 0) / easyIds.length;
    expect(hardDelta).toBeGreaterThan(easyDelta);
  });

  it('keeps the drill inside a sane difficulty band as ability grows', () => {
    let p = emptyProfile(0);
    const rng = makeRng(4);
    let previous: string | undefined;
    for (let i = 0; i < 800; i++) {
      const id = nextItem(p, 'find-white', rng, previous)!;
      p = applyResult(p, result({ itemId: id, correct: rng() < 0.85, latencyMs: 800 }));
      previous = id;
    }
    const { ability, items } = getRatings(p, 'find-white');
    const ps = Object.values(items).map((d) => pCorrect(ability.theta, d.delta));
    const mean = ps.reduce((a, b) => a + b, 0) / ps.length;
    // Not pinned at ceiling or floor — the pool stays challengeable.
    expect(mean).toBeGreaterThan(0.3);
    expect(mean).toBeLessThan(0.95);
  });
});

describe('fatigue detection', () => {
  const fast = (n: number) => Array.from({ length: n }, () => result({ latencyMs: 800 }));
  const slow = (n: number) => Array.from({ length: n }, () => result({ latencyMs: 1400 }));

  it('needs a full two windows before deciding anything', () => {
    expect(isFatigued([...fast(FATIGUE_WINDOW), ...slow(FATIGUE_WINDOW - 1)])).toBe(false);
  });

  it('does not fire on a steady pace', () => {
    expect(isFatigued(fast(40))).toBe(false);
  });

  it('fires when the tail slows past the ratio', () => {
    expect(isFatigued([...fast(FATIGUE_WINDOW), ...slow(FATIGUE_WINDOW)])).toBe(true);
  });

  it('does not fire on a mild slowdown below the ratio', () => {
    const mild = Array.from({ length: FATIGUE_WINDOW }, () => result({ latencyMs: 950 }));
    expect(isFatigued([...fast(FATIGUE_WINDOW), ...mild])).toBe(false);
  });

  it('ignores wrong answers rather than reading them as fatigue', () => {
    const wrongSlow = Array.from({ length: FATIGUE_WINDOW }, () =>
      result({ correct: false, latencyMs: 5000 }),
    );
    expect(isFatigued([...fast(FATIGUE_WINDOW), ...wrongSlow, ...fast(FATIGUE_WINDOW)])).toBe(
      false,
    );
  });

  it('ignores a single interruption', () => {
    const withPause = [...fast(FATIGUE_WINDOW), result({ latencyMs: 120_000 }), ...fast(FATIGUE_WINDOW)];
    expect(isFatigued(withPause)).toBe(false);
  });
});

describe('summariseSession', () => {
  it('summarises an empty session', () => {
    expect(summariseSession('colour', [])).toMatchObject({
      answered: 0,
      correct: 0,
      accuracy: 0,
      medianMs: null,
    });
  });

  it('reports accuracy and the correct-only median', () => {
    const s = summariseSession('find-white', [
      result({ correct: true, latencyMs: 1000 }),
      result({ correct: false, latencyMs: 200 }),
      result({ correct: true, latencyMs: 1400 }),
    ]);
    expect(s.answered).toBe(3);
    expect(s.correct).toBe(2);
    expect(s.accuracy).toBeCloseTo(2 / 3);
    expect(s.medianMs).toBe(1200);
  });
});

describe('motor calibration', () => {
  it('is null without calibration trials', () => {
    expect(motorBaselineFrom([result({ drillId: 'find-white' })])).toBeNull();
  });

  it('takes the median of correct calibration taps', () => {
    const taps = [300, 340, 380].map((latencyMs) =>
      result({ drillId: 'motor-cal', latencyMs }),
    );
    expect(motorBaselineFrom(taps)).toBe(340);
  });

  it('excludes misses and interruptions', () => {
    const taps: TrialResult[] = [
      result({ drillId: 'motor-cal', latencyMs: 300 }),
      result({ drillId: 'motor-cal', latencyMs: 320 }),
      result({ drillId: 'motor-cal', latencyMs: 340 }),
      result({ drillId: 'motor-cal', latencyMs: 90_000 }),
      result({ drillId: 'motor-cal', latencyMs: 50, correct: false }),
    ];
    expect(motorBaselineFrom(taps)).toBe(320);
  });
});

describe('profile integration', () => {
  it('accumulates a realistic session without losing data', () => {
    let p: Profile = emptyProfile(0);
    const rng = makeRng(2);
    let previous: string | undefined;
    const results: TrialResult[] = [];
    for (let i = 0; i < 120; i++) {
      const trial = nextTrial(p, 'colour', rng, previous)!;
      const correct = rng() < 0.9;
      const r = result({
        drillId: 'colour',
        itemId: trial.itemId,
        expected: trial.expected,
        answer: correct ? trial.expected : 'light',
        correct,
        latencyMs: 900,
      });
      results.push(r);
      p = applyResult(p, r);
      previous = trial.itemId;
    }
    const totalAttempts = Object.values(p.stats.colour).reduce((s, st) => s + st.attempts, 0);
    expect(totalAttempts).toBe(120);
    expect(summariseSession('colour', results).answered).toBe(120);
  });
});

describe('per-drill interruption threshold', () => {
  it('keeps a 12s knight-sight trial in the latency profile', () => {
    const knight = result({
      drillId: 'knight-white',
      itemId: 'f3',
      expected: 'd2,d4,e1,e5,g1,g5,h2,h4',
      answer: 'd2,d4,e1,e5,g1,g5,h2,h4',
      latencyMs: 12_000,
    });
    const p = applyResult(emptyProfile(0), knight);
    expect(p.stats['knight-white'].f3.recentLatencies).toEqual([12_000]);
  });

  it('still drops a 12s single-tap trial as an interruption', () => {
    const slow = result({ latencyMs: 12_000 });
    const p = applyResult(emptyProfile(0), slow);
    expect(p.stats['find-white'].e4.recentLatencies).toEqual([]);
    expect(p.stats['find-white'].e4.attempts).toBe(1);
  });

  it('exposes the threshold override to isInterrupted', () => {
    expect(isInterrupted(12_000)).toBe(true);
    expect(isInterrupted(12_000, 25_000)).toBe(false);
    expect(isInterrupted(INTERRUPTED_MS)).toBe(true);
  });
});

describe('mixed blocks', () => {
  it('draw from the block drill alone when there is no mix', () => {
    expect(blockDrills({ drillId: 'find-white' })).toEqual(['find-white']);
    expect(blockDrills({ drillId: 'find-white', mix: [] })).toEqual(['find-white']);
  });

  it('draw trials from both sides, each tagged with its own drill', () => {
    const rng = makeRng(7);
    const profile = emptyProfile(0);
    const block = { drillId: 'find-white' as const, mix: ['find-white', 'find-black'] as const };
    const seen = { white: 0, black: 0 };
    for (let i = 0; i < 200; i++) {
      const trial = nextBlockTrial(profile, block, rng)!;
      expect(['find-white', 'find-black']).toContain(trial.drillId);
      expect(trial.orientation).toBe(trial.drillId === 'find-white' ? 'white' : 'black');
      seen[trial.orientation]++;
    }
    expect(seen.white).toBeGreaterThan(60);
    expect(seen.black).toBeGreaterThan(60);
  });

  it('credit each answer to the side that produced it', () => {
    let profile = emptyProfile(0);
    profile = applyResult(profile, result({ drillId: 'find-black', itemId: 'a1', expected: 'a1', answer: 'a1' }));
    expect(profile.stats['find-black']?.a1?.attempts).toBe(1);
    expect(profile.stats['find-white']).toBeUndefined();
  });
});

describe('ratings for a slow learner', () => {
  /** 16 squares take 4.5 s, the rest 2 s; all are past the 1.5 s deadline. */
  const slow = new Set(DRILLS['find-white'].items.filter((_, i) => i % 4 === 0));
  const latency = (id: string) => (slow.has(id) ? 4500 : 2000);

  function shareOfSlow(p: Profile, trials: number, seed: number) {
    const rng = makeRng(seed);
    let previous: string | undefined;
    let hits = 0;
    for (let i = 0; i < trials; i++) {
      const id = nextItem(p, 'find-white', rng, previous)!;
      if (slow.has(id)) hits++;
      previous = id;
    }
    return hits / trials;
  }

  it('rebuilds ratings made under the old rule from the saved stats', () => {
    let p = emptyProfile(0);
    for (let round = 0; round < 6; round++) {
      for (const id of DRILLS['find-white'].items) {
        p = applyResult(p, result({ itemId: id, latencyMs: latency(id) }));
      }
    }
    // What the old version left behind: every square rated the same.
    const flat = Object.fromEntries(
      DRILLS['find-white'].items.map((id) => [id, { delta: 0, n: 6 }]),
    );
    const old: Profile = {
      ...p,
      ratings: { 'find-white': { ability: { theta: 0 }, items: flat } },
    };
    const { items } = getRatings(old, 'find-white');
    expect(items.a1.delta).toBeGreaterThan(items.b1.delta);
    expect(shareOfSlow(old, 4000, 3)).toBeGreaterThan(0.33); // an even share is 0.25
    // Once answered, the rebuilt ratings are stored and not rebuilt again.
    const next = applyResult(old, result({ itemId: 'a1' }));
    expect(getRatings(next, 'find-white')).toBe(next.ratings['find-white']);
    expect(next.stats).not.toBe(old.stats);
  });

  it('does not rate a right answer that was interrupted', () => {
    const p = applyResult(emptyProfile(0), result({ latencyMs: 60_000 }));
    expect(getRatings(p, 'find-white').items.e4).toEqual({ delta: 0, n: 0 });
  });
});
