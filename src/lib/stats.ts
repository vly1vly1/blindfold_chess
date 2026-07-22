/**
 * Per-item performance tracking.
 *
 * The organising principle of this app: for blindfold work, *accuracy is not the
 * signal — latency is*. A 1400-rated player can already work out that c6 is dark
 * given four seconds; blindfold play only becomes possible once that answer is
 * automatic. So every item carries a latency distribution, and mastery gates are
 * defined on median latency as well as accuracy.
 *
 * An "item" is whatever the drill is quizzing — usually a square name, but the
 * same machinery serves knight-path pairs, diagonals, and so on.
 */

import { weightedSample, type Rng } from './rng';

/** How many recent latency samples to keep per item. */
const LATENCY_WINDOW = 10;

export type ItemStat = {
  id: string;
  attempts: number;
  correct: number;
  /** Most recent latencies in ms, oldest first, capped at LATENCY_WINDOW. */
  recentLatencies: number[];
  /** Consecutive correct answers; reset to 0 on a miss. */
  streak: number;
  /** Epoch ms of the last attempt, or 0 if never seen. */
  lastSeenAt: number;
};

export type MasteryGate = {
  /** Attempts required before an item can count as fluent. */
  minAttempts: number;
  /** Median latency must be at or below this, in ms. */
  maxMedianMs: number;
  /** Accuracy over recent history must be at or above this, 0-1. */
  minAccuracy: number;
};

/**
 * Default fluency bar. 2000ms is the commonly cited threshold for "automatic"
 * square recall; we hold accuracy high because a wrong square name in a blindfold
 * game is catastrophic rather than merely slow.
 */
export const DEFAULT_GATE: MasteryGate = {
  minAttempts: 6,
  maxMedianMs: 2000,
  minAccuracy: 0.9,
};

export function emptyStat(id: string): ItemStat {
  return { id, attempts: 0, correct: 0, recentLatencies: [], streak: 0, lastSeenAt: 0 };
}

export function recordAttempt(
  stat: ItemStat,
  outcome: {
    correct: boolean;
    /**
     * Pass null to count the attempt without sampling its latency — used for
     * interrupted trials, where the elapsed time reflects a phone call rather
     * than retrieval speed.
     */
    latencyMs: number | null;
    now: number;
  },
): ItemStat {
  // Only correct answers contribute to the latency profile — the time taken to
  // produce a wrong answer says nothing about how fast the right one is.
  const sample =
    outcome.correct && outcome.latencyMs !== null && Number.isFinite(outcome.latencyMs);
  const recentLatencies = sample
    ? [...stat.recentLatencies, outcome.latencyMs as number].slice(-LATENCY_WINDOW)
    : stat.recentLatencies;

  return {
    id: stat.id,
    attempts: stat.attempts + 1,
    correct: stat.correct + (outcome.correct ? 1 : 0),
    recentLatencies,
    streak: outcome.correct ? stat.streak + 1 : 0,
    lastSeenAt: outcome.now,
  };
}

export function medianLatency(stat: ItemStat): number | null {
  const xs = [...stat.recentLatencies].sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
}

export function accuracy(stat: ItemStat): number {
  return stat.attempts ? stat.correct / stat.attempts : 0;
}

export function isFluent(stat: ItemStat, gate: MasteryGate = DEFAULT_GATE): boolean {
  if (stat.attempts < gate.minAttempts) return false;
  if (accuracy(stat) < gate.minAccuracy) return false;
  const median = medianLatency(stat);
  return median !== null && median <= gate.maxMedianMs;
}

/**
 * 0 = fully fluent, 1 = maximally in need of practice.
 * Blends three pressures: never-seen items, inaccuracy, and slowness. Unseen
 * items dominate so the first pass covers the whole board before drilling deep.
 */
export function weakness(stat: ItemStat, gate: MasteryGate = DEFAULT_GATE): number {
  if (stat.attempts === 0) return 1;

  const inaccuracy = 1 - accuracy(stat);
  const median = medianLatency(stat);
  // No successful answer yet: treat as maximally slow.
  const slowness =
    median === null ? 1 : clamp01((median - gate.maxMedianMs / 2) / gate.maxMedianMs);

  // Weight accuracy above speed — a wrong square is worse than a slow one.
  const score = 0.6 * inaccuracy + 0.4 * slowness;

  // Items with a long correct streak get actively suppressed so practice time
  // flows to the squares that actually need it.
  const streakDamping = Math.min(stat.streak, 5) / 5;
  return clamp01(score * (1 - 0.5 * streakDamping));
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

export type StatMap = Record<string, ItemStat>;

export function getStat(stats: StatMap, id: string): ItemStat {
  return stats[id] ?? emptyStat(id);
}

/**
 * Choose the next batch of items to drill, biased toward weak ones but never
 * fully starving the strong ones (spaced retrieval keeps mastered items alive).
 */
export function selectItems(
  stats: StatMap,
  candidates: readonly string[],
  count: number,
  rng: Rng,
  options: { gate?: MasteryGate; exclude?: readonly string[] } = {},
): string[] {
  const gate = options.gate ?? DEFAULT_GATE;
  const exclude = new Set(options.exclude ?? []);
  // Only exclude if doing so still leaves enough to choose from — otherwise the
  // avoid-immediate-repeat rule would make small pools unusable.
  const pool = candidates.filter((id) => !exclude.has(id));
  const usable = pool.length >= count ? pool : [...candidates];

  const weights = usable.map((id) => {
    // The floor keeps mastered items in rotation at a low rate.
    return 0.08 + weakness(getStat(stats, id), gate);
  });

  return weightedSample(usable, weights, count, rng);
}

/**
 * Collapse per-item stats onto board squares for heatmap display: several
 * items can share an anchor square (e.g. the four diagonal directions out of
 * e3). Items whose anchor is null are dropped.
 *
 * The latency profile kept for each square is its SLOWEST item's, not a blend —
 * a square that is fast up-right but slow down-left must not render green on
 * the strength of the fast direction. Attempts and correct are summed (they
 * express coverage). Display-only — streak has no meaning here and is zeroed.
 */
export function worstByAnchor(
  stats: StatMap,
  anchorOf: (itemId: string) => string | null,
): StatMap {
  const out: StatMap = {};
  for (const stat of Object.values(stats)) {
    const anchor = anchorOf(stat.id);
    if (!anchor) continue;
    const cur = out[anchor] ?? emptyStat(anchor);
    const curMedian = medianLatency(cur);
    const statMedian = medianLatency(stat);
    const slower =
      statMedian !== null && (curMedian === null || statMedian > curMedian)
        ? stat.recentLatencies
        : cur.recentLatencies;
    out[anchor] = {
      id: anchor,
      attempts: cur.attempts + stat.attempts,
      correct: cur.correct + stat.correct,
      recentLatencies: slower,
      streak: 0,
      lastSeenAt: Math.max(cur.lastSeenAt, stat.lastSeenAt),
    };
  }
  return out;
}

export type ProgressSummary = {
  total: number;
  fluent: number;
  seen: number;
  /** Median latency across all items with samples, or null if none. */
  overallMedianMs: number | null;
  accuracy: number;
};

export function summarise(
  stats: StatMap,
  candidates: readonly string[],
  gate: MasteryGate = DEFAULT_GATE,
): ProgressSummary {
  let fluent = 0;
  let seen = 0;
  let attempts = 0;
  let correct = 0;
  const latencies: number[] = [];

  for (const id of candidates) {
    const stat = getStat(stats, id);
    if (stat.attempts > 0) seen++;
    if (isFluent(stat, gate)) fluent++;
    attempts += stat.attempts;
    correct += stat.correct;
    latencies.push(...stat.recentLatencies);
  }

  latencies.sort((a, b) => a - b);
  const overallMedianMs = latencies.length
    ? Math.round(latencies[Math.floor(latencies.length / 2)])
    : null;

  return {
    total: candidates.length,
    fluent,
    seen,
    overallMedianMs,
    accuracy: attempts ? correct / attempts : 0,
  };
}
