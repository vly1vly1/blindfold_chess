import { describe, expect, it } from 'vitest';
import {
  ALL_SQUARES,
  bishopDistance,
  diagonalNames,
  fallingDiagonal,
  isLightSquare,
  kingDistance,
  knightDistance,
  knightMoves,
  knightPath,
  queenDistance,
  risingDiagonal,
  rookDistance,
  squareFromIndex,
  squareIndex,
} from './board';

describe('square indexing', () => {
  it('maps the corners', () => {
    expect(squareFromIndex(0)).toBe('a1');
    expect(squareFromIndex(7)).toBe('h1');
    expect(squareFromIndex(56)).toBe('a8');
    expect(squareFromIndex(63)).toBe('h8');
  });

  it('round-trips every square', () => {
    for (const sq of ALL_SQUARES) {
      expect(squareFromIndex(squareIndex(sq))).toBe(sq);
    }
  });

  it('enumerates 64 unique squares', () => {
    expect(new Set(ALL_SQUARES).size).toBe(64);
  });
});

describe('square colour', () => {
  it('knows the reference squares', () => {
    // a1 dark, h1 light, a8 light, h8 dark — the four corners every book cites.
    expect(isLightSquare('a1')).toBe(false);
    expect(isLightSquare('h1')).toBe(true);
    expect(isLightSquare('a8')).toBe(true);
    expect(isLightSquare('h8')).toBe(false);
    // The four centre squares: d1 is light (white queen on her own colour), so
    // d4 is dark, and the centre alternates from there.
    expect(isLightSquare('e4')).toBe(true);
    expect(isLightSquare('d4')).toBe(false);
    expect(isLightSquare('e5')).toBe(false);
    expect(isLightSquare('d5')).toBe(true);
    expect(isLightSquare('d1')).toBe(true);
    expect(isLightSquare('e1')).toBe(false);
  });

  it('splits the board evenly', () => {
    expect(ALL_SQUARES.filter(isLightSquare)).toHaveLength(32);
  });

  it('alternates along a rank', () => {
    for (let f = 0; f < 7; f++) {
      const a = ALL_SQUARES[f];
      const b = ALL_SQUARES[f + 1];
      expect(isLightSquare(a)).not.toBe(isLightSquare(b));
    }
  });
});

describe('knight geometry', () => {
  it('gives corner and centre move counts', () => {
    expect(knightMoves('a1')).toHaveLength(2);
    expect(knightMoves('b1')).toHaveLength(3);
    expect(knightMoves('e4')).toHaveLength(8);
    expect(knightMoves('a1').sort()).toEqual(['b3', 'c2']);
  });

  it('always changes square colour', () => {
    for (const sq of ALL_SQUARES) {
      for (const to of knightMoves(sq)) {
        expect(isLightSquare(to)).not.toBe(isLightSquare(sq));
      }
    }
  });

  it('matches the known distance facts', () => {
    expect(knightDistance('a1', 'a1')).toBe(0);
    expect(knightDistance('a1', 'b3')).toBe(1);
    expect(knightDistance('a1', 'h8')).toBe(6);
    // The famous exception: adjacent corner-ish squares cost 4, not 2.
    expect(knightDistance('a1', 'b2')).toBe(4);
    expect(knightDistance('a1', 'c3')).toBe(4);
    expect(knightDistance('b1', 'c3')).toBe(1);
  });

  it('never exceeds 6 moves anywhere on the board', () => {
    let max = 0;
    for (const from of ALL_SQUARES) {
      for (const to of ALL_SQUARES) {
        const d = knightDistance(from, to);
        expect(d).toBeLessThanOrEqual(6);
        max = Math.max(max, d);
      }
    }
    expect(max).toBe(6);
  });

  it('is symmetric', () => {
    for (const from of ALL_SQUARES) {
      for (const to of ALL_SQUARES) {
        expect(knightDistance(from, to)).toBe(knightDistance(to, from));
      }
    }
  });

  it('produces valid shortest paths for every pair', () => {
    for (const from of ALL_SQUARES) {
      for (const to of ALL_SQUARES) {
        const path = knightPath(from, to);
        expect(path[0]).toBe(from);
        expect(path[path.length - 1]).toBe(to);
        expect(path).toHaveLength(knightDistance(from, to) + 1);
        for (let i = 1; i < path.length; i++) {
          expect(knightMoves(path[i - 1])).toContain(path[i]);
        }
      }
    }
  });
});

describe('sliding piece distances', () => {
  it('bishops respect colour', () => {
    expect(bishopDistance('c1', 'c1')).toBe(0);
    expect(bishopDistance('c1', 'h6')).toBe(1);
    expect(bishopDistance('c1', 'a3')).toBe(1);
    expect(bishopDistance('c1', 'f8')).toBe(2);
    expect(bishopDistance('c1', 'e4')).toBe(Infinity); // opposite colours
  });

  it('rooks need at most two moves', () => {
    expect(rookDistance('a1', 'a1')).toBe(0);
    expect(rookDistance('a1', 'a8')).toBe(1);
    expect(rookDistance('a1', 'h1')).toBe(1);
    expect(rookDistance('a1', 'h8')).toBe(2);
  });

  it('queens need at most two moves', () => {
    expect(queenDistance('d1', 'd1')).toBe(0);
    expect(queenDistance('d1', 'h5')).toBe(1);
    expect(queenDistance('d1', 'd8')).toBe(1);
    expect(queenDistance('a1', 'b3')).toBe(2);
    for (const from of ALL_SQUARES) {
      for (const to of ALL_SQUARES) {
        expect(queenDistance(from, to)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('king distance is chebyshev', () => {
    expect(kingDistance('e1', 'e8')).toBe(7);
    expect(kingDistance('a1', 'h8')).toBe(7);
    expect(kingDistance('d4', 'e5')).toBe(1);
  });
});

describe('diagonals', () => {
  it('walks the long diagonals end to end', () => {
    expect(risingDiagonal('d4')).toEqual(['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8']);
    expect(fallingDiagonal('d5')).toEqual(['a8', 'b7', 'c6', 'd5', 'e4', 'f3', 'g2', 'h1']);
  });

  it('names both diagonals through a square', () => {
    expect(diagonalNames('d4')).toEqual(['a1-h8', 'a7-g1']);
    // Corners sit on only one real diagonal.
    expect(diagonalNames('a1')).toEqual(['a1-h8']);
    expect(diagonalNames('h8')).toEqual(['a1-h8']);
  });

  it('keeps every diagonal monochrome', () => {
    for (const sq of ALL_SQUARES) {
      for (const d of [risingDiagonal(sq), fallingDiagonal(sq)]) {
        expect(new Set(d.map(isLightSquare)).size).toBe(1);
      }
    }
  });
});
