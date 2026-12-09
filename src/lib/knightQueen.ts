/**
 * Knight vs queen — a classic board-vision exercise.
 *
 * A black queen sits on d5. A white knight starts on h8 and must visit every
 * square the queen does NOT attack, in reading order from the top right
 * (h8, g8, f8 … a8, then h7 … and so on down to a1), by the shortest route it
 * can find, without ever landing on an attacked square or on the queen.
 *
 * The queen attacks along open lines on an otherwise empty board. Nothing
 * here touches the DOM; the screen is in session/KnightQueen.tsx.
 */

import { ALL_SQUARES, fileOf, knightMoves, queenMoves, rankOf, type Square } from './board';

export const KQ_QUEEN: Square = 'd5';
export const KQ_START: Square = 'h8';

/** Squares the knight may never land on: every queen line, plus the queen herself. */
export function forbiddenSquares(queen: Square): ReadonlySet<Square> {
  return new Set([queen, ...queenMoves(queen)]);
}

/** Shortest knight route over safe squares only; Infinity when cut off. */
export function safeKnightDistance(
  from: Square,
  to: Square,
  forbidden: ReadonlySet<Square>,
): number {
  if (from === to) return 0;
  if (forbidden.has(to)) return Infinity;
  const seen = new Set([from]);
  let frontier = [from];
  for (let depth = 1; frontier.length; depth++) {
    const next: Square[] = [];
    for (const sq of frontier) {
      for (const m of knightMoves(sq)) {
        if (forbidden.has(m) || seen.has(m)) continue;
        if (m === to) return depth;
        seen.add(m);
        next.push(m);
      }
    }
    frontier = next;
  }
  return Infinity;
}

/** Top-right to bottom-left, rank by rank: h8, g8 … a8, h7 … a1. */
function readingOrder(): Square[] {
  return [...ALL_SQUARES].sort((a, b) => rankOf(b) - rankOf(a) || fileOf(b) - fileOf(a));
}

export type Tour = {
  queen: Square;
  start: Square;
  /** The squares to visit, in order. Never includes the start square. */
  targets: Square[];
  /** Sum of the shortest safe routes between consecutive targets. */
  optimalMoves: number;
};

export function buildTour(queen: Square = KQ_QUEEN, start: Square = KQ_START): Tour {
  const forbidden = forbiddenSquares(queen);
  const targets: Square[] = [];
  let optimalMoves = 0;
  let at = start;
  for (const sq of readingOrder()) {
    if (sq === start || forbidden.has(sq)) continue;
    const d = safeKnightDistance(at, sq, forbidden);
    // A square the knight cannot reach without crossing a queen line is
    // dropped rather than leaving the exercise unwinnable.
    if (!Number.isFinite(d)) continue;
    targets.push(sq);
    optimalMoves += d;
    at = sq;
  }
  return { queen, start, targets, optimalMoves };
}

export type TapOutcome =
  /** Not a knight move from the current square. */
  | 'not-a-knight-move'
  /** A knight move onto a square the queen attacks (or onto the queen). */
  | 'attacked'
  /** A safe move that does not finish the current target. */
  | 'moved'
  /** A safe move onto the current target. */
  | 'reached';

export function judgeTap(
  knight: Square,
  tapped: Square,
  target: Square,
  forbidden: ReadonlySet<Square>,
): TapOutcome {
  if (!knightMoves(knight).includes(tapped)) return 'not-a-knight-move';
  if (forbidden.has(tapped)) return 'attacked';
  return tapped === target ? 'reached' : 'moved';
}
