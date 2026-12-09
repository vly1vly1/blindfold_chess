/**
 * Stage 5 — routes. "How many moves from here to there?" for the two pieces
 * whose routes a blindfold player has to compute rather than see: the knight
 * (no lines to trace) and the bishop (colour-bound, one or two moves or never).
 *
 * ITEM IDS ARE PERSISTED, exactly as in lines.ts: ratings and stats are keyed
 * by the pair ids generated here, so pool generation must stay deterministic
 * forever. Never change the seeds, the enumeration order or the quotas
 * without writing a profile migration.
 */

import {
  ALL_SQUARES,
  bishopDistance,
  kingDistance,
  knightDistance,
  type Square,
} from './board';
import { pairItemId } from './lines';
import { makeRng, shuffle, type Rng } from './rng';

type Pair = [Square, Square];

/** Every unordered pair of distinct squares, in a fixed order. */
function allPairs(): Pair[] {
  const out: Pair[] = [];
  for (let i = 0; i < 64; i++) {
    for (let j = i + 1; j < 64; j++) out.push([ALL_SQUARES[i], ALL_SQUARES[j]]);
  }
  return out;
}

/** Shown in either order: the lower-indexed square first is a regularity with no value. */
function present(pairs: Pair[], rng: Rng): string[] {
  return pairs.map(([a, b]) => (rng() < 0.5 ? pairItemId(a, b) : pairItemId(b, a)));
}

// ---------------------------------------------------------------------------
// Knight route
// ---------------------------------------------------------------------------

/** Frozen — see the file header. */
const KNIGHT_POOL_SEED = 0x6b1e;

/** The answer buttons: on an empty board no two squares are more than 6 knight moves apart. */
export const KNIGHT_ROUTE_OPTIONS = ['1', '2', '3', '4', '5', '6'] as const;

/**
 * Close-but-slow pairs: at most two squares apart, yet three or more knight
 * moves. These are where intuition fails (a1 to b2 takes four), so they get a
 * reserved slice instead of being left to chance.
 */
const KNIGHT_TRAP_QUOTA = 18;

/**
 * Per-distance quotas, index = knight distance - 1, after the traps are
 * taken. Spread across all answers so "it looks far, say 3" cannot pass.
 * Distance 6 has exactly two pairs on the board (the long diagonals'
 * corners) and both are kept.
 */
const KNIGHT_QUOTAS = [14, 24, 26, 22, 16, 2]; // 104 + 18 traps = 122

export function buildKnightRoutePool(): string[] {
  const rng = makeRng(KNIGHT_POOL_SEED);
  const traps: Pair[] = [];
  const bands: Pair[][] = Array.from({ length: 6 }, () => []);
  for (const [a, b] of allPairs()) {
    const d = knightDistance(a, b);
    if (kingDistance(a, b) <= 2 && d >= 3) traps.push([a, b]);
    else bands[d - 1].push([a, b]);
  }
  const chosen = [
    ...shuffle(traps, rng).slice(0, KNIGHT_TRAP_QUOTA),
    ...bands.flatMap((band, i) => shuffle(band, rng).slice(0, KNIGHT_QUOTAS[i])),
  ];
  return present(chosen, rng);
}

export const KNIGHT_ROUTE_ITEMS: readonly string[] = buildKnightRoutePool();

// ---------------------------------------------------------------------------
// Bishop route
// ---------------------------------------------------------------------------

/** Frozen — see the file header. */
const BISHOP_POOL_SEED = 0xb15b;

export const BISHOP_ROUTE_OPTIONS = ['1', '2', 'Never'] as const;

export type BishopRoute = '1' | '2' | 'never';

/** The answer string for a bishop route — 'never' across colours. */
export function bishopRoute(a: Square, b: Square): BishopRoute {
  const d = bishopDistance(a, b);
  return d === 1 ? '1' : d === 2 ? '2' : 'never';
}

/**
 * Quotas per king-distance band (index = band - 1), per answer. Stratifying
 * by distance keeps every answer present at every distance, so how far apart
 * the squares look never answers the question. Two-move pairs cannot exist at
 * distance 1 (adjacent same-colour squares are always diagonal).
 */
const BISHOP_QUOTAS: Record<BishopRoute, number[]> = {
  '1': [6, 10, 10, 10, 8, 6, 2], //      52 — distance 7 has exactly 2 pairs
  '2': [0, 10, 10, 10, 10, 8, 4], //     52
  never: [6, 8, 8, 8, 8, 6, 4], //       48
};

export function buildBishopRoutePool(): string[] {
  const rng = makeRng(BISHOP_POOL_SEED);
  const buckets: Record<BishopRoute, Pair[][]> = {
    '1': Array.from({ length: 7 }, () => []),
    '2': Array.from({ length: 7 }, () => []),
    never: Array.from({ length: 7 }, () => []),
  };
  for (const [a, b] of allPairs()) {
    buckets[bishopRoute(a, b)][kingDistance(a, b) - 1].push([a, b]);
  }
  const chosen = (['1', '2', 'never'] as const).flatMap((answer) =>
    buckets[answer].flatMap((band, i) => shuffle(band, rng).slice(0, BISHOP_QUOTAS[answer][i])),
  );
  return present(chosen, rng);
}

export const BISHOP_ROUTE_ITEMS: readonly string[] = buildBishopRoutePool();
