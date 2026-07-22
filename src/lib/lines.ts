/**
 * Stage 3 — lines. Diagonal directions, walks, and the drill item pools.
 *
 * ITEM IDS ARE PERSISTED: ratings and stats in the user's profile are keyed by
 * the ids generated here. Pool generation must therefore stay deterministic
 * forever — never change POOL_SEED, the enumeration order, or the sampling
 * quotas without writing a profile migration.
 */

import {
  ALL_SQUARES,
  fileOf,
  onSameDiagonal,
  rankOf,
  sameColor,
  kingDistance,
  squareFrom,
  type Square,
} from './board';
import { makeRng, shuffle } from './rng';

export type DiagDirection = 'ne' | 'nw' | 'se' | 'sw';

export const DIAG_DIRECTIONS: readonly DiagDirection[] = ['ne', 'nw', 'se', 'sw'];

const DELTAS: Record<DiagDirection, readonly [number, number]> = {
  ne: [1, 1],
  nw: [-1, 1],
  se: [1, -1],
  sw: [-1, -1],
};

/** Arrows are drawn relative to White's view — ↗ points at h8 on screen. */
export const DIRECTION_ARROWS: Record<DiagDirection, string> = {
  ne: '↗',
  nw: '↖',
  se: '↘',
  sw: '↙',
};

/** The corner each arrow aims at: 'walking ↗ means walking toward h8'. */
export const DIRECTION_CORNERS: Record<DiagDirection, Square> = {
  ne: 'h8',
  nw: 'a8',
  se: 'h1',
  sw: 'a1',
};

/** One diagonal step from `sq`, or null if it walks off the board. */
export function diagStep(sq: Square, dir: DiagDirection): Square | null {
  const [df, dr] = DELTAS[dir];
  const f = fileOf(sq) + df;
  const r = rankOf(sq) + dr;
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? squareFrom(f, r) : null;
}

/**
 * The last on-board square walking `dir` from `sq`, or null when the walk has
 * no steps at all (the square is already on that edge).
 */
export function diagEnd(sq: Square, dir: DiagDirection): Square | null {
  let cur = sq;
  let next = diagStep(cur, dir);
  while (next !== null) {
    cur = next;
    next = diagStep(cur, dir);
  }
  return cur === sq ? null : cur;
}

// ---------------------------------------------------------------------------
// Item ids
// ---------------------------------------------------------------------------

export function stepItemId(sq: Square, dir: DiagDirection): string {
  return `${sq}>${dir}`;
}

export function parseStepItem(id: string): { square: Square; dir: DiagDirection } {
  const [square, dir] = id.split('>');
  return { square, dir: dir as DiagDirection };
}

export function pairItemId(a: Square, b: Square): string {
  return `${a}|${b}`;
}

export function parsePairItem(id: string): { a: Square; b: Square } {
  const [a, b] = id.split('|');
  return { a, b };
}

/** The square a heatmap cell should attribute an item to. */
export function stepItemAnchor(id: string): Square {
  return parseStepItem(id).square;
}

// ---------------------------------------------------------------------------
// Pools
// ---------------------------------------------------------------------------

/** Every (square, direction) with at least one on-board step. 196 items. */
export const DIAG_STEP_ITEMS: readonly string[] = ALL_SQUARES.flatMap((sq) =>
  DIAG_DIRECTIONS.filter((dir) => diagStep(sq, dir) !== null).map((dir) =>
    stepItemId(sq, dir),
  ),
);

/**
 * Every (square, direction) whose walk is at least two steps — one-step walks
 * would duplicate the step drill. 144 items.
 */
export const DIAG_END_ITEMS: readonly string[] = ALL_SQUARES.flatMap((sq) =>
  DIAG_DIRECTIONS.filter((dir) => {
    const first = diagStep(sq, dir);
    return first !== null && diagStep(first, dir) !== null;
  }).map((dir) => stepItemId(sq, dir)),
);

/** Frozen — see the file header. */
const POOL_SEED = 0x1e57;

/**
 * Per-distance quotas, index = king distance - 1. The pool is stratified so
 * that WITHIN every distance band the yes-rate sits near 50% — otherwise the
 * perceived separation of the two coordinates answers the question and the
 * learner trains "do they touch / are they far apart" instead of bishop sight.
 * (An earlier draft had 95% yes at distance 1 and 100% at 6-7; adversarial
 * review caught it.)
 *
 * Distance 1 is nearly dropped: adjacent same-colour squares are ALWAYS
 * diagonal, so at that distance colour parity fully determines the answer and
 * no hard negative can exist. Adjacency belongs to the step drill anyway.
 *
 * Hard negatives are same-colour (the Stage 2 parity shortcut cannot reject
 * them); the smaller different-colour slice is kept because "different colour
 * → instantly no" is a real player's pruning and should stay rewarded.
 */
const POSITIVE_QUOTAS = [4, 18, 16, 14, 12, 8, 2]; // 74 — d7 has exactly 2 pairs on the board
const HARD_QUOTAS = [0, 18, 16, 14, 12, 8, 2]; //     70 — d1 is geometrically impossible
const COLOUR_QUOTAS = [4, 4, 4, 4, 4, 2, 1]; //       23

export function buildSameDiagPool(): string[] {
  const rng = makeRng(POOL_SEED);

  const byBand = () => Array.from({ length: 7 }, () => [] as [Square, Square][]);
  const positives = byBand();
  const hardNegatives = byBand();
  const colourNegatives = byBand();

  for (let i = 0; i < 64; i++) {
    for (let j = i + 1; j < 64; j++) {
      const a = ALL_SQUARES[i];
      const b = ALL_SQUARES[j];
      const band = kingDistance(a, b) - 1;
      const bucket = onSameDiagonal(a, b)
        ? positives
        : sameColor(a, b)
          ? hardNegatives
          : colourNegatives;
      bucket[band].push([a, b]);
    }
  }

  const take = (buckets: [Square, Square][][], quotas: number[]) =>
    buckets.flatMap((bucket, d) => shuffle(bucket, rng).slice(0, quotas[d]));

  const chosen: [Square, Square][] = [
    ...take(positives, POSITIVE_QUOTAS),
    ...take(hardNegatives, HARD_QUOTAS),
    ...take(colourNegatives, COLOUR_QUOTAS),
  ];

  // Flip presentation order for roughly half the pairs — otherwise the first
  // square shown is always the lower-indexed one, a regularity with no value.
  return chosen.map(([a, b]) => (rng() < 0.5 ? pairItemId(a, b) : pairItemId(b, a)));
}

export const SAME_DIAG_ITEMS: readonly string[] = buildSameDiagPool();
