/**
 * Session logic, kept free of React so it can be tested directly.
 *
 * Two rules from the research drive the shape of this file:
 *
 * 1. Never write to storage synchronously during a timed drill — a main-thread
 *    write mid-trial corrupts the latency measurements the whole app rests on.
 *    Trials accumulate in memory and flush once, at the end.
 * 2. Stop on fatigue, and credit the session anyway. The dominant real-world
 *    failure mode is disuse-abandonment, not difficulty, so the app ends the
 *    session when speed degrades rather than letting them grind through a bad
 *    tail and feel worse about it.
 */

import { DRILLS, type DrillId, type Trial } from './drills';
import {
  SCORING_VERSION,
  difficultyFor,
  expectedOutcome,
  newAbility,
  newDifficulty,
  selectByTargetP,
  updateRatings,
  type Candidate,
} from './elo';
import { pick, type Rng } from './rng';
import type { SessionBlock } from './composer';
import { nextLearnSquare } from './learnSquares';
import { accuracy, getStat, medianLatency, recordAttempt, type StatMap } from './stats';
import type { DrillRatings, Profile } from './storage';

export type TrialResult = {
  /** The drill that produced the trial — in a mixed block, White or Black. */
  drillId: DrillId;
  /** Index of the plan block it was answered in, for per-block reporting. */
  block?: number;
  itemId: string;
  expected: string;
  answer: string;
  correct: boolean;
  latencyMs: number;
  at: number;
};

/**
 * Latencies above this are treated as an interruption (phone rang, put it in a
 * pocket) rather than a slow answer: they still count for accuracy, but they are
 * excluded from the latency distribution so one interruption cannot poison a
 * square's median.
 */
export const INTERRUPTED_MS = 10_000;

/**
 * Multi-tap drills override the threshold (a legitimate knight-sight trial can
 * run past 10 s while learning), so callers pass the drill's own bar.
 */
export function isInterrupted(latencyMs: number, thresholdMs = INTERRUPTED_MS): boolean {
  return latencyMs >= thresholdMs;
}

export function interruptedThreshold(drillId: DrillId): number {
  return DRILLS[drillId].interruptedMs ?? INTERRUPTED_MS;
}

/**
 * A drill's ratings. Ones built with an older outcome rule are rebuilt from the
 * item stats, which kept the raw accuracy and latencies: under the old rule a
 * slow learner's ratings carry no information, and by now they are too settled
 * to recover on their own.
 */
export function getRatings(profile: Profile, drillId: DrillId): DrillRatings {
  const stored = profile.ratings[drillId];
  if (stored?.scoring === SCORING_VERSION) return stored;
  const items: DrillRatings['items'] = {};
  for (const stat of Object.values(profile.stats[drillId] ?? {})) {
    if (!stat.attempts) continue;
    const { deadlineMs } = DRILLS[drillId];
    // Never answered correctly: no latency on file, so assume at the deadline.
    const latency = medianLatency(stat) ?? deadlineMs;
    // Capped so that a long history can still move at a useful rate.
    const n = Math.min(stat.attempts, 10);
    items[stat.id] = difficultyFor(expectedOutcome(accuracy(stat), latency, deadlineMs), n);
  }
  return { ability: newAbility(), items, scoring: SCORING_VERSION };
}

export function nextItem(
  profile: Profile,
  drillId: DrillId,
  rng: Rng,
  previousId?: string,
): string | null {
  const drill = DRILLS[drillId];
  const ratings = getRatings(profile, drillId);
  const candidates: Candidate[] = drill.items.map((id) => ({
    id,
    difficulty: ratings.items[id] ?? newDifficulty(),
  }));
  return selectByTargetP(ratings.ability, candidates, rng, { previousId });
}

export function nextTrial(
  profile: Profile,
  drillId: DrillId,
  rng: Rng,
  previousId?: string,
): Trial | null {
  const itemId = nextItem(profile, drillId, rng, previousId);
  return itemId === null ? null : DRILLS[drillId].build(itemId);
}

/** The drills a block draws its trials from. */
export function blockDrills(block: Pick<SessionBlock, 'drillId' | 'mix'>): readonly DrillId[] {
  return block.mix?.length ? block.mix : [block.drillId];
}

/**
 * The next trial of a block. A mixed block first picks a side at random, then
 * lets that side's own scheduler choose the item; `previousId` still stops the
 * same square appearing twice running, whichever side it came from.
 */
export function nextBlockTrial(
  profile: Profile,
  block: Pick<SessionBlock, 'drillId' | 'mix' | 'learn'>,
  rng: Rng,
  previousId?: string,
  /** This block's answers so far, which "Learn the squares" schedules from. */
  answered: readonly TrialResult[] = [],
): Trial | null {
  if (block.learn) {
    const square = nextLearnSquare(profile, block.learn, answered, rng);
    return square === null ? null : DRILLS[block.drillId].build(square);
  }
  return nextTrial(profile, pick(blockDrills(block), rng), rng, previousId);
}

/**
 * Fold one answered trial into the profile: Elo ratings, per-item stats.
 * Pure — returns a new profile rather than mutating.
 */
export function applyResult(profile: Profile, result: TrialResult): Profile {
  const drill = DRILLS[result.drillId];
  const ratings = getRatings(profile, result.drillId);
  const difficulty = ratings.items[result.itemId] ?? newDifficulty();

  const interrupted = isInterrupted(result.latencyMs, interruptedThreshold(result.drillId));

  // Right, but after an interruption: that says nothing about difficulty.
  const updated =
    interrupted && result.correct
      ? { ability: ratings.ability, difficulty }
      : updateRatings(ratings.ability, difficulty, {
          correct: result.correct,
          latencyMs: result.latencyMs,
          deadlineMs: drill.deadlineMs,
        });

  const drillStats: StatMap = profile.stats[result.drillId] ?? {};
  const stat = recordAttempt(getStat(drillStats, result.itemId), {
    correct: result.correct,
    // An interrupted trial still counts for accuracy, but its elapsed time
    // measures the interruption, not retrieval speed.
    latencyMs: interrupted ? null : result.latencyMs,
    now: result.at,
  });

  return {
    ...profile,
    ratings: {
      ...profile.ratings,
      [result.drillId]: {
        ability: updated.ability,
        items: { ...ratings.items, [result.itemId]: updated.difficulty },
        scoring: SCORING_VERSION,
      },
    },
    stats: {
      ...profile.stats,
      [result.drillId]: { ...drillStats, [result.itemId]: stat },
    },
  };
}

export function medianOf(values: readonly number[]): number | null {
  const xs = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
}

/** Trials at each end of the session used to detect slowing. */
export const FATIGUE_WINDOW = 10;
/** Slowdown ratio that ends the session. */
export const FATIGUE_RATIO = 1.25;

/**
 * True when the recent trials have slowed materially against the session's own
 * opening pace. Compares like with like — correct, non-interrupted trials only —
 * so a run of wrong answers does not masquerade as fatigue.
 */
export function isFatigued(results: readonly TrialResult[]): boolean {
  const usable = results.filter(
    (r) => r.correct && !isInterrupted(r.latencyMs, interruptedThreshold(r.drillId)),
  );
  if (usable.length < FATIGUE_WINDOW * 2) return false;

  const first = medianOf(usable.slice(0, FATIGUE_WINDOW).map((r) => r.latencyMs));
  const last = medianOf(usable.slice(-FATIGUE_WINDOW).map((r) => r.latencyMs));
  if (first === null || last === null || first <= 0) return false;

  return last / first >= FATIGUE_RATIO;
}

export type SessionSummary = {
  drillId: DrillId;
  answered: number;
  correct: number;
  accuracy: number;
  medianMs: number | null;
  fatigued: boolean;
};

export function summariseSession(
  drillId: DrillId,
  results: readonly TrialResult[],
): SessionSummary {
  const correct = results.filter((r) => r.correct);
  const threshold = interruptedThreshold(drillId);
  const medianMs = medianOf(
    correct.filter((r) => !isInterrupted(r.latencyMs, threshold)).map((r) => r.latencyMs),
  );
  return {
    drillId,
    answered: results.length,
    correct: correct.length,
    accuracy: results.length ? correct.length / results.length : 0,
    medianMs,
    fatigued: isFatigued(results),
  };
}

/**
 * Motor baseline from the calibration drill: the median of correct taps, which
 * is the floor below which no latency gate is meaningful for this person.
 */
export function motorBaselineFrom(results: readonly TrialResult[]): number | null {
  return medianOf(
    results
      .filter((r) => r.drillId === 'motor-cal' && r.correct && !isInterrupted(r.latencyMs))
      .map((r) => r.latencyMs),
  );
}
