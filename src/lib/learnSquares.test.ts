import { describe, expect, it } from 'vitest';
import { ALL_SQUARES } from './board';
import {
  MAX_SHAKY,
  NEW_PER_DAY,
  TEACHING_ORDER,
  countsTowardStats,
  learnStatus,
  nextLearnSquare,
  recordTaught,
} from './learnSquares';
import { makeRng } from './rng';
import { applyResult, type TrialResult } from './session';
import { emptyProfile, type Profile } from './storage';

const DAY = 86_400_000;
const NOON = new Date(2026, 0, 5, 12).getTime();

type Learner = (sq: string, day: number) => { correct: boolean; latencyMs: number };
const quick: Learner = () => ({ correct: true, latencyMs: 1200 });

/** Plays one round exactly as the session screen does. */
function play(profile: Profile, now: number, learner: Learner, seed = 1, limit = Infinity) {
  const status = learnStatus(profile, now);
  const rng = makeRng(seed);
  const results: TrialResult[] = [];
  let p = profile;
  const day = Math.round((now - NOON) / DAY);
  for (let i = 0; i < Math.min(status.trialCount, limit); i++) {
    const sq = nextLearnSquare(p, status.set, results, rng)!;
    const r: TrialResult = {
      drillId: 'find-white', itemId: sq, expected: sq, answer: sq, at: now, ...learner(sq, day),
    };
    if (countsTowardStats(status.set, results, sq)) p = applyResult(p, r);
    results.push(r);
  }
  return { profile: recordTaught(p, status.set, results, now), results, status };
}

const asked = (results: TrialResult[]) => results.map((r) => r.itemId);
const count = (xs: string[], x: string) => xs.filter((y) => y === x).length;

describe('teaching order', () => {
  it('has every square once, four a day with no shared file or rank', () => {
    expect([...TEACHING_ORDER].sort()).toEqual([...ALL_SQUARES].sort());
    for (let i = 0; i < 64; i += NEW_PER_DAY) {
      const four = TEACHING_ORDER.slice(i, i + NEW_PER_DAY);
      expect(new Set(four.map((s) => s[0])).size).toBe(4);
      expect(new Set(four.map((s) => s[1])).size).toBe(4);
    }
  });
});

describe('a day', () => {
  it('starts a new learner on the first four, in a short round', () => {
    const { status, results, profile } = play(emptyProfile(0), NOON, quick);
    expect(status.toShow).toEqual(['a1', 'd4', 'e5', 'h8']);
    expect(results).toHaveLength(20);
    expect(Object.keys(profile.taught!).sort()).toEqual(['a1', 'd4', 'e5', 'h8']);
  });

  it('teaches no more the same day, and four more the next', () => {
    const { profile } = play(emptyProfile(0), NOON, quick);
    const again = learnStatus(profile, NOON + 3_600_000);
    expect(again.toShow).toEqual([]);
    expect(again.set.fresh).toHaveLength(4);
    expect(learnStatus(profile, NOON + DAY).toShow).toEqual(['a8', 'd5', 'e4', 'h1']);
  });

  it('keeps untouched squares for later when stopped early', () => {
    const { profile } = play(emptyProfile(0), NOON, quick, 1, 1);
    const done = Object.keys(profile.taught!);
    expect(done).toHaveLength(1);
    const next = learnStatus(profile, NOON + 1000);
    expect(next.set.fresh).toHaveLength(4);
    expect([...next.toShow, ...done].sort()).toEqual(['a1', 'd4', 'e5', 'h8']);
  });

  it('skips squares already quick from Find the square', () => {
    let p = emptyProfile(0);
    for (let i = 0; i < 5; i++) {
      p = applyResult(p, {
        drillId: 'find-white', itemId: 'a1', expected: 'a1', answer: 'a1',
        correct: true, latencyMs: 900, at: NOON - DAY,
      });
    }
    const s = learnStatus(p, NOON);
    expect(s.toShow).not.toContain('a1');
    expect(s.set.review).toContain('a1');
    expect(s.learned).toBe(1);
  });
});

describe('a round', () => {
  // Ten days in, so there is plenty to review.
  let base = emptyProfile(0);
  for (let d = 0; d < 6; d++) base = play(base, NOON + d * DAY, quick, d).profile;

  it('never asks the same square twice running, nor one not taught', () => {
    const { results, status } = play(base, NOON + 6 * DAY, (sq) => ({
      correct: sq.charCodeAt(0) % 3 !== 0, latencyMs: 3500,
    }));
    const ids = asked(results);
    ids.forEach((id, i) => expect(id).not.toBe(ids[i - 1]));
    const legal = new Set([...status.set.fresh, ...status.set.review]);
    expect(ids.every((id) => legal.has(id))).toBe(true);
  });

  it('brings new squares back at growing gaps', () => {
    const { results, status } = play(base, NOON + 6 * DAY, quick);
    const ids = asked(results);
    for (const sq of status.set.fresh) {
      const at = ids.flatMap((id, i) => (id === sq ? [i] : []));
      expect(at.length).toBeGreaterThanOrEqual(4);
      expect(at.at(-1)! - at.at(-2)!).toBeGreaterThan(at[1] - at[0]);
    }
  });

  it('repeats missed and slow review squares, and leaves room for the others', () => {
    const { results, status } = play(base, NOON + 6 * DAY, (sq) =>
      sq === 'a1' ? { correct: false, latencyMs: 2500 }
      : sq === 'h8' ? { correct: true, latencyMs: 3800 }
      : quick(sq, 0));
    const ids = asked(results);
    expect(count(ids, 'a1')).toBe(2);
    expect(count(ids, 'h8')).toBe(2);
    expect(status.set.review.every((sq) => ids.includes(sq))).toBe(true);
  });

  it('still reviews when everything is slow', () => {
    const { results, status } = play(base, NOON + 6 * DAY, () => ({ correct: true, latencyMs: 3500 }));
    const ids = asked(results);
    const reviewed = status.set.review.filter((sq) => ids.includes(sq));
    expect(reviewed.length).toBeGreaterThanOrEqual(12);
  });

  it('records only delayed recall: not today’s squares, and older ones once', () => {
    const { profile, results, status } = play(base, NOON + 6 * DAY, () => ({ correct: true, latencyMs: 3500 }));
    for (const sq of status.set.fresh) expect(profile.stats['find-white'][sq]).toBeUndefined();
    for (const sq of status.set.review) {
      const before = base.stats['find-white'][sq]?.attempts ?? 0;
      const seen = asked(results).includes(sq) ? 1 : 0;
      expect(profile.stats['find-white'][sq]?.attempts ?? 0).toBe(before + seen);
    }
  });
});

describe('order', () => {
  it('differs from round to round', () => {
    const orders = [1, 2, 3, 4, 5].map((seed) =>
      asked(play(emptyProfile(0), NOON, quick, seed).results).join(' '));
    expect(new Set(orders).size).toBe(5);
  });
});

describe('over weeks', () => {
  const days = (learner: Learner, max: number) => {
    let p = emptyProfile(0);
    let held = 0;
    for (let d = 0; d < max; d++) {
      const r = play(p, NOON + d * DAY, learner, d);
      p = r.profile;
      if (r.status.held) held++;
      if (Object.keys(p.taught!).length === 64) return { days: d + 1, held, p };
    }
    return { days: Infinity, held, p };
  };

  it('covers the board in 16 days, even at 3.5 seconds a square', () => {
    expect(days(quick, 40)).toMatchObject({ days: 16, held: 0 });
    expect(days(() => ({ correct: true, latencyMs: 3500 }), 40)).toMatchObject({ days: 16, held: 0 });
  });

  it('pauses new squares when too many are shaky, and resumes on improvement', () => {
    const stuck: Learner = (_, day) => ({ correct: true, latencyMs: day < 12 ? 6000 : 2500 });
    const r = days(stuck, 60);
    expect(r.held).toBeGreaterThan(0);
    expect(r.days).toBeLessThan(40);
    expect(MAX_SHAKY).toBeGreaterThan(NEW_PER_DAY);
  });

  it('goes on reviewing the weakest once all 64 are taught', () => {
    const { p } = days(quick, 40);
    const s = learnStatus(p, NOON + 30 * DAY);
    expect(s).toMatchObject({ toShow: [], learned: 64, held: false, trialCount: 60 });
  });
});
