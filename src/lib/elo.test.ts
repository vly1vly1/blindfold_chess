import { describe, expect, it } from 'vitest';
import { makeRng } from './rng';
import {
  expectedOutcome,
  difficultyFor,
  itemLearningRate,
  newAbility,
  newDifficulty,
  outcomeScore,
  pCorrect,
  selectByTargetP,
  updateRatings,
  type Candidate,
} from './elo';

describe('pCorrect', () => {
  it('is 0.5 when ability matches difficulty', () => {
    expect(pCorrect(0, 0)).toBeCloseTo(0.5);
    expect(pCorrect(2.5, 2.5)).toBeCloseTo(0.5);
  });

  it('rises with ability and falls with difficulty', () => {
    expect(pCorrect(2, 0)).toBeGreaterThan(0.8);
    expect(pCorrect(-2, 0)).toBeLessThan(0.2);
  });
});

describe('outcomeScore', () => {
  const D = 1500;

  it('gives a fast correct answer the maximum and a fast wrong one the minimum', () => {
    // Guessing "light" instantly on a binary question must be the worst outcome.
    expect(outcomeScore(true, 0, D)).toBe(1);
    expect(outcomeScore(false, 0, D)).toBe(0);
  });

  it('always scores right above wrong, however slow', () => {
    for (const slow of [0, D, 3 * D, 100 * D]) {
      for (const other of [0, D, 3 * D, 100 * D]) {
        expect(outcomeScore(true, slow, D)).toBeGreaterThan(outcomeScore(false, other, D));
      }
    }
  });

  it('still tells speeds apart well past the deadline', () => {
    // The old rule scored all of these 0.5, so a beginner at 3-4 s taught it nothing.
    const scores = [500, 1500, 2500, 3500, 4500].map((t) => outcomeScore(true, t, D));
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]).toBeLessThan(scores[i - 1] - 0.05);
    }
  });

  it('stays in range for absurd latencies and a zero deadline', () => {
    expect(outcomeScore(true, 1e9, D)).toBe(0.5);
    expect(outcomeScore(false, 1e9, D)).toBe(0.25);
    expect(outcomeScore(true, 500, 0)).toBe(1);
  });

  it('difficultyFor inverts the expected outcome at ability 0', () => {
    const p = expectedOutcome(0.9, 3000, D);
    expect(pCorrect(0, difficultyFor(p, 5).delta)).toBeCloseTo(p);
  });
});

describe('itemLearningRate', () => {
  it('decays with observations', () => {
    expect(itemLearningRate(0)).toBeCloseTo(0.6);
    expect(itemLearningRate(20)).toBeCloseTo(0.3);
    expect(itemLearningRate(100)).toBeCloseTo(0.1);
  });

  it('is strictly decreasing and stays positive', () => {
    let prev = Infinity;
    for (let n = 0; n < 500; n += 10) {
      const k = itemLearningRate(n);
      expect(k).toBeLessThan(prev);
      expect(k).toBeGreaterThan(0);
      prev = k;
    }
  });
});

describe('updateRatings', () => {
  const D = 2000;

  it('raises ability and lowers difficulty on a fast correct answer', () => {
    const r = updateRatings(newAbility(0), newDifficulty(0), {
      correct: true,
      latencyMs: 200,
      deadlineMs: D,
    });
    expect(r.ability.theta).toBeGreaterThan(0);
    expect(r.difficulty.delta).toBeLessThan(0);
    expect(r.difficulty.n).toBe(1);
  });

  it('lowers ability and raises difficulty on a fast wrong answer', () => {
    const r = updateRatings(newAbility(0), newDifficulty(0), {
      correct: false,
      latencyMs: 200,
      deadlineMs: D,
    });
    expect(r.ability.theta).toBeLessThan(0);
    expect(r.difficulty.delta).toBeGreaterThan(0);
  });

  it('rates a slow miss as harder and a slow hit as easier', () => {
    const slow = (correct: boolean) =>
      updateRatings(newAbility(0), newDifficulty(0), { correct, latencyMs: 3500, deadlineMs: 1500 })
        .difficulty.delta;
    expect(slow(false)).toBeGreaterThan(0);
    expect(slow(true)).toBeLessThan(0);
  });

  it('converges to the speed-compressed fixed point, not to 1', () => {
    let ability = newAbility(0);
    let difficulty = newDifficulty(0);
    for (let i = 0; i < 800; i++) {
      const r = updateRatings(ability, difficulty, { correct: true, latencyMs: D, deadlineMs: D });
      ability = r.ability;
      difficulty = r.difficulty;
    }
    // Always right, exactly at the deadline: 1 - (1/4)/2.
    expect(pCorrect(ability.theta, difficulty.delta)).toBeCloseTo(0.875, 2);
  });

  it('converges higher for a faster learner than a slower one', () => {
    const settle = (latencyMs: number) => {
      let ability = newAbility(0);
      let difficulty = newDifficulty(0);
      for (let i = 0; i < 400; i++) {
        const r = updateRatings(ability, difficulty, { correct: true, latencyMs, deadlineMs: D });
        ability = r.ability;
        difficulty = r.difficulty;
      }
      return pCorrect(ability.theta, difficulty.delta);
    };
    expect(settle(200)).toBeGreaterThan(settle(1200));
  });

  it('recovers a struggling item: repeated failures make it register as hard', () => {
    let ability = newAbility(0);
    let difficulty = newDifficulty(0);
    for (let i = 0; i < 50; i++) {
      const r = updateRatings(ability, difficulty, {
        correct: false,
        latencyMs: 400,
        deadlineMs: D,
      });
      ability = r.ability;
      difficulty = r.difficulty;
    }
    expect(difficulty.delta).toBeGreaterThan(ability.theta);
  });

  it('makes later observations move difficulty less than early ones', () => {
    const outcome = { correct: true, latencyMs: 300, deadlineMs: D };
    const early = updateRatings(newAbility(0), newDifficulty(0), outcome);
    const late = updateRatings(newAbility(0), { delta: 0, n: 200 }, outcome);
    expect(Math.abs(late.difficulty.delta)).toBeLessThan(Math.abs(early.difficulty.delta));
  });
});

describe('selectByTargetP', () => {
  function pool(deltas: number[]): Candidate[] {
    return deltas.map((delta, i) => ({ id: `i${i}`, difficulty: { delta, n: 5 } }));
  }

  it('returns null on an empty pool', () => {
    expect(selectByTargetP(newAbility(0), [], makeRng(1))).toBeNull();
  });

  it('picks the item closest to the target probability', () => {
    // theta=0; we want P=0.8, i.e. delta = -ln(4) ~= -1.386.
    const candidates = pool([0, -1.4, -5, 3]);
    expect(selectByTargetP(newAbility(0), candidates, makeRng(1), { spread: 0 })).toBe('i1');
  });

  it('avoids repeating the previous item', () => {
    const candidates = pool([-1.4, -1.41]);
    const picked = selectByTargetP(newAbility(0), candidates, makeRng(1), {
      previousId: 'i0',
      spread: 0,
    });
    expect(picked).toBe('i1');
  });

  it('allows a repeat when it is the only candidate', () => {
    const candidates = pool([-1.4]);
    expect(
      selectByTargetP(newAbility(0), candidates, makeRng(1), { previousId: 'i0', spread: 0 }),
    ).toBe('i0');
  });

  it('shuffles between equally-good candidates', () => {
    const candidates = pool([-1.386, -1.386, -1.386]);
    const seen = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      seen.add(selectByTargetP(newAbility(0), candidates, makeRng(seed), { spread: 0 })!);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('tracks a rising ability toward harder items', () => {
    const candidates = pool([-3, -1.4, 0, 1.5, 3]);
    const easy = selectByTargetP(newAbility(-1.5), candidates, makeRng(1), { spread: 0 });
    const hard = selectByTargetP(newAbility(3), candidates, makeRng(1), { spread: 0 });
    const deltaOf = (id: string) => candidates.find((c) => c.id === id)!.difficulty.delta;
    expect(deltaOf(hard!)).toBeGreaterThan(deltaOf(easy!));
  });

  it('honours a custom target probability', () => {
    const candidates = pool([-3, -1.4, 0]);
    // Target 0.5 means we want delta == theta == 0.
    expect(
      selectByTargetP(newAbility(0), candidates, makeRng(1), { targetP: 0.5, spread: 0 }),
    ).toBe('i2');
  });

  it('concentrates practice on items of intermediate true difficulty', () => {
    // A GROUND-TRUTH learner: each square has a real accuracy the model cannot
    // see. (Generating outcomes from the model's own P would be circular and
    // would collapse every item to the same fixed point.)
    const rng = makeRng(7);
    const truth = new Map<string, number>();
    for (let i = 0; i < 64; i++) {
      // Squares they know cold, squares they half-know, squares they cannot do.
      truth.set(`sq${i}`, [0.99, 0.85, 0.6, 0.2][i % 4]);
    }

    let ability = newAbility(0);
    const items = new Map<string, ReturnType<typeof newDifficulty>>();
    for (const id of truth.keys()) items.set(id, newDifficulty(0));

    let previousId: string | undefined;
    const picks: string[] = [];
    for (let trial = 0; trial < 4000; trial++) {
      const candidates = [...items].map(([id, difficulty]) => ({ id, difficulty }));
      const id = selectByTargetP(ability, candidates, rng, { previousId })!;
      picks.push(id);
      const a = truth.get(id)!;
      const correct = rng() < a;
      // Faster when they know it, slower when they don't.
      const latencyMs = correct ? 500 + (1 - a) * 900 : 1700;
      const r = updateRatings(ability, items.get(id)!, { correct, latencyMs, deadlineMs: 2000 });
      ability = r.ability;
      items.set(id, r.difficulty);
      previousId = id;
    }

    const tail = picks.slice(-2000);
    const share = (a: number) =>
      tail.filter((id) => truth.get(id) === a).length / tail.length;

    // The 0.85 band is the productive zone; it must beat both the squares they have
    // already mastered and the ones they reliably fail.
    expect(share(0.85)).toBeGreaterThan(share(0.99));
    expect(share(0.85)).toBeGreaterThan(share(0.2));
    // And the hopeless items must not dominate the session.
    expect(share(0.2)).toBeLessThan(0.4);
  });

  it('orders learned difficulty to match ground truth', () => {
    const rng = makeRng(11);
    const truth = { easy: 0.98, mid: 0.75, hard: 0.25 };
    let ability = newAbility(0);
    const items = {
      easy: newDifficulty(0),
      mid: newDifficulty(0),
      hard: newDifficulty(0),
    };
    for (let trial = 0; trial < 3000; trial++) {
      for (const key of ['easy', 'mid', 'hard'] as const) {
        const correct = rng() < truth[key];
        const r = updateRatings(ability, items[key], {
          correct,
          latencyMs: correct ? 700 : 1700,
          deadlineMs: 2000,
        });
        ability = r.ability;
        items[key] = r.difficulty;
      }
    }
    expect(items.easy.delta).toBeLessThan(items.mid.delta);
    expect(items.mid.delta).toBeLessThan(items.hard.delta);
  });
});
