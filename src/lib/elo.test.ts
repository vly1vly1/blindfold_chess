import { describe, expect, it } from 'vitest';
import { makeRng } from './rng';
import {
  itemLearningRate,
  newAbility,
  newDifficulty,
  pCorrect,
  selectByTargetP,
  srt,
  srtWeight,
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

describe('srt — the anti-guessing property', () => {
  const D = 2000;

  it('gives a fast correct answer the maximum', () => {
    expect(srt(true, 0, D)).toBeCloseTo(1);
    expect(srtWeight(true, 0, D)).toBeCloseTo(1);
  });

  it('gives a fast WRONG answer the minimum', () => {
    // This is the whole point: guessing "light" instantly on a binary question
    // must be punished harder than answering slowly and correctly.
    expect(srt(false, 0, D)).toBeCloseTo(-1);
    expect(srtWeight(false, 0, D)).toBeCloseTo(0);
  });

  it('makes any at-deadline answer uninformative regardless of correctness', () => {
    expect(srtWeight(true, D, D)).toBeCloseTo(0.5);
    expect(srtWeight(false, D, D)).toBeCloseTo(0.5);
  });

  it('clamps answers arriving after the deadline', () => {
    expect(srtWeight(true, D * 10, D)).toBeCloseTo(0.5);
    expect(srtWeight(false, D * 10, D)).toBeCloseTo(0.5);
  });

  it('scores a slow correct answer above a fast wrong one', () => {
    expect(srtWeight(true, 1800, D)).toBeGreaterThan(srtWeight(false, 100, D));
  });

  it('decreases monotonically with latency when correct', () => {
    const scores = [0, 500, 1000, 1500, 2000].map((t) => srtWeight(true, t, D));
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]).toBeLessThan(scores[i - 1]);
    }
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

  it('barely moves anything on an at-deadline answer', () => {
    const r = updateRatings(newAbility(0), newDifficulty(0), {
      correct: true,
      latencyMs: D,
      deadlineMs: D,
    });
    expect(Math.abs(r.ability.theta)).toBeLessThan(1e-9);
  });

  it('converges to the speed-compressed fixed point, not to 1', () => {
    // With SRT scoring the fixed point is P = E[w]. For a=1, t=300, D=2000:
    //   u = (2D - t) / 2D = 3700/4000 = 0.925, and E[w] = 1*u = 0.925.
    // Converging to 1.0 would mean the speed signal had been discarded.
    let ability = newAbility(0);
    let difficulty = newDifficulty(0);
    for (let i = 0; i < 400; i++) {
      const r = updateRatings(ability, difficulty, {
        correct: true,
        latencyMs: 300,
        deadlineMs: D,
      });
      ability = r.ability;
      difficulty = r.difficulty;
    }
    expect(pCorrect(ability.theta, difficulty.delta)).toBeCloseTo(0.925, 2);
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
