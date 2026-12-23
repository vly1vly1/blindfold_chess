/**
 * "Learn the squares": four new squares a day, drilled among ones already met.
 *
 * Incremental rehearsal, from DESIGN.md. Find the square quizzes all 64 from
 * the first visit, so a beginner meets each one about every other session,
 * which is too thin to memorise anything and is how counting files becomes a
 * habit. Here a new square comes back after 2, then 3, 5 and 8 questions, and
 * any square that is missed or slow comes back again within the round.
 *
 * Only honest recall reaches the statistics. A square shown a minute ago is
 * answered from short-term memory, so squares taught today are never recorded,
 * and an older square is recorded only the first time it comes up in a round.
 *
 * White's side only: Black's view is a separate skill, and learning both at
 * once would blur the names together.
 */

import type { Square } from './board';
import { DRILLS } from './drills';
import { expectedOutcome } from './elo';
import { pick, weightedSample, type Rng } from './rng';
import type { TrialResult } from './session';
import { accuracy, getStat, medianLatency, type ItemStat } from './stats';
import type { Profile } from './storage';

export const NEW_PER_DAY = 4;

/**
 * Four a day, reading along the rows: no two squares in a row share a file or
 * a rank or sit close together, so one can never be counted off from another.
 * Starts on the long diagonals, which give anchors in every region.
 */
export const TEACHING_ORDER: readonly Square[] = [
  'a1', 'd4', 'e5', 'h8',
  'a8', 'd5', 'e4', 'h1',
  'b2', 'c3', 'f6', 'g7',
  'b7', 'c6', 'f3', 'g2',
  'b4', 'd6', 'e2', 'f7',
  'a5', 'c1', 'f8', 'g3',
  'c8', 'e7', 'g4', 'h6',
  'a2', 'b5', 'd1', 'h3',
  'c7', 'd2', 'f4', 'g1',
  'a3', 'b8', 'e6', 'h5',
  'a7', 'c4', 'e8', 'f2',
  'b6', 'd3', 'g5', 'h2',
  'b3', 'c5', 'e1', 'h7',
  'a4', 'd8', 'f1', 'g6',
  'a6', 'c2', 'd7', 'g8',
  'b1', 'e3', 'f5', 'h4',
];

const DRILL_ID = 'find-white';
const DEADLINE_MS = DRILLS[DRILL_ID].deadlineMs;

/** The first milestone: answers slower than this are still being worked out. */
export const SLOW_MS = 2000;
/** A taught square slower than this, or often missed, is not holding yet. */
const SHAKY_MS = 4000;
/** With more shaky squares than this, a day goes to firming them up instead. */
export const MAX_SHAKY = 12;

const TRIALS = 40;
/** Once there is a lot to keep up, a longer round so review is not starved. */
const TRIALS_BIG_POOL = 60;
const BIG_REVIEW = 16;
/** With only today's four to ask, forty questions would be mindless. */
const TRIALS_SMALL_POOL = 20;
/** Enough company that today's four are not the only possible answers. */
const MIN_COMPANY = 8;

export type LearnSet = {
  /** Taught today, or about to be. */
  fresh: readonly Square[];
  /** Everything else worth asking: taught before, or known already. */
  review: readonly Square[];
};

export type LearnStatus = {
  set: LearnSet;
  /** Fresh squares not yet taught, to show before the round. */
  toShow: readonly Square[];
  /** Squares taught or already known, before this round. */
  learned: number;
  /** True when new squares are paused because too many are shaky. */
  held: boolean;
  trialCount: number;
};

function statOf(profile: Profile, sq: Square): ItemStat {
  return getStat(profile.stats[DRILL_ID] ?? {}, sq);
}

/** Already quick and reliable from other practice, so not worth teaching. */
function isKnown(stat: ItemStat): boolean {
  const ms = medianLatency(stat);
  return stat.attempts >= 4 && accuracy(stat) >= 0.9 && ms !== null && ms <= SLOW_MS;
}

function isShaky(stat: ItemStat): boolean {
  if (!stat.attempts) return true;
  // The last three recalls, not the usual ten: a square is recorded about once
  // a round, so ten would hold a learner back for days after they improved.
  const ms = medianLatency({ ...stat, recentLatencies: stat.recentLatencies.slice(-3) });
  // The latest answer being right outweighs old misses in the lifetime total.
  const unreliable = accuracy(stat) < 0.8 && stat.streak < 3;
  return unreliable || ms === null || ms > SHAKY_MS;
}

const sameDay = (a: number, b: number) =>
  new Date(a).toDateString() === new Date(b).toDateString();

export function learnStatus(profile: Profile, now: number): LearnStatus {
  const taught = profile.taught ?? {};
  const today = TEACHING_ORDER.filter((sq) => sq in taught && sameDay(taught[sq], now));
  const before = TEACHING_ORDER.filter((sq) => sq in taught && !sameDay(taught[sq], now));
  const untaught = TEACHING_ORDER.filter((sq) => !(sq in taught));
  const known = untaught.filter((sq) => isKnown(statOf(profile, sq)));
  const waiting = untaught.filter((sq) => !known.includes(sq));

  const shaky = before.filter((sq) => isShaky(statOf(profile, sq))).length;
  const held = waiting.length > 0 && shaky > MAX_SHAKY;
  const toShow = held ? [] : chooseNew(waiting, today, NEW_PER_DAY - today.length);

  const review = [...before, ...known];
  if (review.length < MIN_COMPANY) {
    // Early on, borrow the quickest squares met in Find the square.
    review.push(
      ...waiting
        .filter((sq) => !toShow.includes(sq))
        .map((sq) => statOf(profile, sq))
        .filter((s) => s.attempts >= 2 && accuracy(s) >= 0.8 && medianLatency(s) !== null)
        .sort((a, b) => medianLatency(a)! - medianLatency(b)!)
        .slice(0, MIN_COMPANY - review.length)
        .map((s) => s.id),
    );
  }

  const fresh = [...today, ...toShow];
  return {
    set: { fresh, review },
    toShow,
    learned: today.length + before.length + known.length,
    held,
    trialCount:
      review.length >= BIG_REVIEW
        ? TRIALS_BIG_POOL
        : fresh.length + review.length > NEW_PER_DAY
          ? TRIALS
          : TRIALS_SMALL_POOL,
  };
}

/** The next squares to teach, avoiding a shared file or rank where possible. */
function chooseNew(waiting: Square[], today: Square[], count: number): Square[] {
  const out: Square[] = [];
  const clashes = (sq: Square) =>
    [...today, ...out].some((x) => x[0] === sq[0] || x[1] === sq[1]);
  while (out.length < count) {
    const left = waiting.filter((sq) => !out.includes(sq));
    const next = left.find((sq) => !clashes(sq)) ?? left[0];
    if (next === undefined) break;
    out.push(next);
  }
  return out;
}

/** Questions until a new square returns, by how often it has gone well. */
const LADDER = [2, 3, 5, 8];
/** Questions until a missed or a slow review square returns. */
const RETRY_WRONG = 3;
const RETRY_SLOW = 6;
/** After this many showings a square stops jumping the queue. */
const MAX_FRESH_SHOWINGS = 7;
const MAX_REVIEW_SHOWINGS = 2;

/**
 * The next square, worked out from the round's answers so far: whichever is
 * among the most overdue to return, otherwise a review square, weakest favoured.
 */
export function nextLearnSquare(
  profile: Profile,
  set: LearnSet,
  answered: readonly TrialResult[],
  rng: Rng,
): Square | null {
  const now = answered.length;
  const previous = answered[now - 1]?.itemId;
  const askable = [...set.fresh, ...set.review];
  const pool = askable.length > 1 ? askable.filter((sq) => sq !== previous) : askable;
  if (!pool.length) return null;

  const seen = new Map<Square, { count: number; rung: number; dueAt: number }>();
  const isFresh = new Set(set.fresh);
  answered.forEach((r, i) => {
    const old = seen.get(r.itemId) ?? { count: 0, rung: 0, dueAt: Infinity };
    const quick = r.correct && r.latencyMs <= SLOW_MS;
    const count = old.count + 1;
    let { rung } = old;
    let gap: number;
    if (isFresh.has(r.itemId)) {
      // Right but slow repeats the same gap; a miss starts the ladder again.
      if (!r.correct) rung = 0;
      const finished = rung >= LADDER.length || count >= MAX_FRESH_SHOWINGS;
      gap = finished ? Infinity : LADDER[rung];
      if (quick) rung++;
    } else if (count >= MAX_REVIEW_SHOWINGS || quick) {
      gap = Infinity;
    } else {
      gap = r.correct ? RETRY_SLOW : RETRY_WRONG;
    }
    seen.set(r.itemId, { count, rung, dueAt: i + 1 + gap });
  });

  // New squares not asked yet come in every other question, never in one lump.
  const unasked = pool.filter((sq) => isFresh.has(sq) && !seen.has(sq));
  const due = pool
    .filter((sq) => (seen.get(sq)?.dueAt ?? Infinity) <= now)
    .sort((a, b) => seen.get(a)!.dueAt - seen.get(b)!.dueAt);
  // Picks are shuffled a little, or the four settle into a cycle and the
  // rhythm gives the answer away.
  if (unasked.length && (now % 2 === 0 || !due.length)) return pick(unasked, rng);
  if (due.length) return pick(due.slice(0, 2), rng);

  const reviews = pool.filter((sq) => !isFresh.has(sq));
  const fill = reviews.length ? reviews : pool;
  const fewest = Math.min(...fill.map((sq) => seen.get(sq)?.count ?? 0));
  const next = fill.filter((sq) => (seen.get(sq)?.count ?? 0) === fewest);
  return weightedSample(
    next,
    next.map((sq) => need(statOf(profile, sq))),
    1,
    rng,
  )[0];
}

/** How much a square needs practice: 0 when instant and certain. */
function need(stat: ItemStat): number {
  if (!stat.attempts) return 1;
  const ms = medianLatency(stat) ?? SHAKY_MS;
  return 0.05 + 1 - expectedOutcome(accuracy(stat), ms, DEADLINE_MS);
}

/** Whether an answer is real recall rather than an echo; see the file header. */
export function countsTowardStats(
  set: LearnSet,
  answeredBefore: readonly TrialResult[],
  sq: Square,
): boolean {
  return !set.fresh.includes(sq) && !answeredBefore.some((r) => r.itemId === sq);
}

/** Mark the round's new squares as taught. */
export function recordTaught(
  profile: Profile,
  set: LearnSet,
  results: readonly TrialResult[],
  now: number,
): Profile {
  const taught = { ...profile.taught };
  for (const sq of set.fresh) {
    if (!(sq in taught) && results.some((r) => r.itemId === sq)) taught[sq] = now;
  }
  return { ...profile, taught };
}
