/**
 * Core board geometry. Everything here is pure, synchronous, and dependency-free —
 * every drill in the app is built on top of these primitives.
 *
 * Coordinate convention: file 0-7 = a-h, rank 0-7 = 1-8. Index = rank * 8 + file,
 * so index 0 is a1 and index 63 is h8.
 */

export type Square = string; // 'a1' .. 'h8'
export type File = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type Rank = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
export const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

/** All 64 squares, a1 first, h8 last. */
export const ALL_SQUARES: Square[] = Array.from({ length: 64 }, (_, i) =>
  squareFromIndex(i),
);

export function squareFromIndex(index: number): Square {
  return FILES[index % 8] + RANKS[Math.floor(index / 8)];
}

export function squareIndex(sq: Square): number {
  return rankOf(sq) * 8 + fileOf(sq);
}

export function fileOf(sq: Square): number {
  return sq.charCodeAt(0) - 97; // 'a'
}

export function rankOf(sq: Square): number {
  return sq.charCodeAt(1) - 49; // '1'
}

export function squareFrom(file: number, rank: number): Square {
  return FILES[file] + RANKS[rank];
}

export function isValidSquare(sq: string): sq is Square {
  return /^[a-h][1-8]$/.test(sq);
}

function onBoard(file: number, rank: number): boolean {
  return file >= 0 && file < 8 && rank >= 0 && rank < 8;
}

/**
 * a1 is dark, h1 is light. A square is light when file + rank is odd.
 * This is the single most-drilled fact in blindfold training, so it gets the
 * cheapest possible implementation.
 */
export function isLightSquare(sq: Square): boolean {
  return (fileOf(sq) + rankOf(sq)) % 2 === 1;
}

export function squareColor(sq: Square): 'light' | 'dark' {
  return isLightSquare(sq) ? 'light' : 'dark';
}

export function sameColor(a: Square, b: Square): boolean {
  return isLightSquare(a) === isLightSquare(b);
}

// ---------------------------------------------------------------------------
// Piece movement on an empty board
// ---------------------------------------------------------------------------

const KNIGHT_DELTAS = [
  [1, 2], [2, 1], [2, -1], [1, -2],
  [-1, -2], [-2, -1], [-2, 1], [-1, 2],
] as const;

export function knightMoves(sq: Square): Square[] {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const out: Square[] = [];
  for (const [df, dr] of KNIGHT_DELTAS) {
    if (onBoard(f + df, r + dr)) out.push(squareFrom(f + df, r + dr));
  }
  return out;
}

export function kingMoves(sq: Square): Square[] {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const out: Square[] = [];
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      if ((df || dr) && onBoard(f + df, r + dr)) out.push(squareFrom(f + df, r + dr));
    }
  }
  return out;
}

/** Squares a bishop on `sq` attacks along both diagonals (empty board). */
export function bishopMoves(sq: Square): Square[] {
  return slidingMoves(sq, [[1, 1], [1, -1], [-1, 1], [-1, -1]]);
}

export function rookMoves(sq: Square): Square[] {
  return slidingMoves(sq, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
}

export function queenMoves(sq: Square): Square[] {
  return [...bishopMoves(sq), ...rookMoves(sq)];
}

function slidingMoves(sq: Square, dirs: readonly (readonly [number, number])[]): Square[] {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const out: Square[] = [];
  for (const [df, dr] of dirs) {
    let nf = f + df;
    let nr = r + dr;
    while (onBoard(nf, nr)) {
      out.push(squareFrom(nf, nr));
      nf += df;
      nr += dr;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Distances on an empty board
// ---------------------------------------------------------------------------

/**
 * Minimum knight moves between two squares, precomputed for all 4096 pairs.
 * The known maximum on an empty board is 6 (a1-h8 is 6; the a1-b2 family is 4).
 */
const KNIGHT_DISTANCES: Uint8Array = buildKnightDistances();

function buildKnightDistances(): Uint8Array {
  const table = new Uint8Array(64 * 64).fill(255);
  for (let from = 0; from < 64; from++) {
    table[from * 64 + from] = 0;
    let frontier = [from];
    let depth = 0;
    while (frontier.length) {
      depth++;
      const next: number[] = [];
      for (const cur of frontier) {
        for (const to of knightMoves(squareFromIndex(cur))) {
          const ti = squareIndex(to);
          if (table[from * 64 + ti] === 255) {
            table[from * 64 + ti] = depth;
            next.push(ti);
          }
        }
      }
      frontier = next;
    }
  }
  return table;
}

export function knightDistance(from: Square, to: Square): number {
  return KNIGHT_DISTANCES[squareIndex(from) * 64 + squareIndex(to)];
}

/** One shortest knight path, inclusive of both endpoints. */
export function knightPath(from: Square, to: Square): Square[] {
  const path = [from];
  let cur = from;
  let remaining = knightDistance(from, to);
  while (remaining > 0) {
    // Step to any neighbour that is strictly closer to the target.
    const next = knightMoves(cur).find((m) => knightDistance(m, to) === remaining - 1)!;
    path.push(next);
    cur = next;
    remaining--;
  }
  return path;
}

/** Minimum bishop moves; Infinity when the squares are opposite colours. */
export function bishopDistance(from: Square, to: Square): number {
  if (from === to) return 0;
  if (!sameColor(from, to)) return Infinity;
  return onSameDiagonal(from, to) ? 1 : 2;
}

export function onSameDiagonal(a: Square, b: Square): boolean {
  return Math.abs(fileOf(a) - fileOf(b)) === Math.abs(rankOf(a) - rankOf(b));
}

export function rookDistance(from: Square, to: Square): number {
  if (from === to) return 0;
  return fileOf(from) === fileOf(to) || rankOf(from) === rankOf(to) ? 1 : 2;
}

export function queenDistance(from: Square, to: Square): number {
  if (from === to) return 0;
  if (rookDistance(from, to) === 1 || onSameDiagonal(from, to)) return 1;
  return 2;
}

export function kingDistance(from: Square, to: Square): number {
  return Math.max(
    Math.abs(fileOf(from) - fileOf(to)),
    Math.abs(rankOf(from) - rankOf(to)),
  );
}

// ---------------------------------------------------------------------------
// Lines: files, ranks, diagonals
// ---------------------------------------------------------------------------

export function fileName(sq: Square): string {
  return FILES[fileOf(sq)];
}

export function rankName(sq: Square): string {
  return RANKS[rankOf(sq)];
}

/** Squares sharing the a1-h8 direction (rising) diagonal, ordered a-file first. */
export function risingDiagonal(sq: Square): Square[] {
  return diagonalThrough(sq, 1);
}

/** Squares sharing the h1-a8 direction (falling) diagonal, ordered a-file first. */
export function fallingDiagonal(sq: Square): Square[] {
  return diagonalThrough(sq, -1);
}

function diagonalThrough(sq: Square, dr: number): Square[] {
  const out: Square[] = [];
  let f = fileOf(sq);
  let r = rankOf(sq);
  while (onBoard(f - 1, r - dr)) {
    f -= 1;
    r -= dr;
  }
  while (onBoard(f, r)) {
    out.push(squareFrom(f, r));
    f += 1;
    r += dr;
  }
  return out;
}

/** The two diagonals through a square, named by their endpoints (e.g. 'a1-h8'). */
export function diagonalNames(sq: Square): string[] {
  return [risingDiagonal(sq), fallingDiagonal(sq)]
    .filter((d) => d.length > 1)
    .map((d) => `${d[0]}-${d[d.length - 1]}`);
}
