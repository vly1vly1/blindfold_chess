import { describe, expect, it } from 'vitest';
import { knightDistance, queenMoves } from './board';
import {
  KQ_QUEEN,
  KQ_START,
  buildTour,
  forbiddenSquares,
  judgeTap,
  safeKnightDistance,
} from './knightQueen';

describe('forbiddenSquares', () => {
  it('is every queen line plus the queen herself', () => {
    const f = forbiddenSquares('d5');
    expect(f.size).toBe(28); // a queen in the centre sees 27 squares
    expect(f.has('d5')).toBe(true);
    expect(f.has('g8')).toBe(true); // d5-e6-f7-g8
    expect(f.has('a2')).toBe(true); // d5-c4-b3-a2
    expect(f.has('e7')).toBe(false); // a knight's jump away, not a line
  });
});

describe('safeKnightDistance', () => {
  const forbidden = forbiddenSquares('d5');

  it('matches the plain distance when nothing is in the way', () => {
    expect(safeKnightDistance('h8', 'f8', forbidden)).toBe(knightDistance('h8', 'f8'));
  });

  it('is never shorter than the open-board distance, and longer where the queen blocks', () => {
    const tour = buildTour();
    let detours = 0;
    let at = tour.start;
    for (const sq of tour.targets) {
      const safe = safeKnightDistance(at, sq, forbidden);
      expect(safe).toBeGreaterThanOrEqual(knightDistance(at, sq));
      if (safe > knightDistance(at, sq)) detours++;
      at = sq;
    }
    expect(detours).toBeGreaterThan(0);
  });

  it('is Infinity for an attacked target and 0 for staying put', () => {
    expect(safeKnightDistance('h8', 'g8', forbidden)).toBe(Infinity);
    expect(safeKnightDistance('h8', 'h8', forbidden)).toBe(0);
  });
});

describe('buildTour', () => {
  const tour = buildTour();

  it('starts the queen on d5 and the knight on h8', () => {
    expect(tour.queen).toBe(KQ_QUEEN);
    expect(tour.start).toBe(KQ_START);
  });

  it('visits every safe square once, in reading order', () => {
    // 64 squares - queen - 27 attacked - the start square.
    expect(tour.targets.length).toBe(64 - 1 - queenMoves('d5').length - 1);
    expect(new Set(tour.targets).size).toBe(tour.targets.length);
    expect(tour.targets.slice(0, 5)).toEqual(['f8', 'e8', 'c8', 'b8', 'h7']);
    expect(tour.targets[tour.targets.length - 1]).toBe('a1'); // a1 is on no queen line
    const forbidden = forbiddenSquares('d5');
    for (const sq of tour.targets) expect(forbidden.has(sq)).toBe(false);
  });

  it('prices the tour as the sum of the shortest safe legs', () => {
    const forbidden = forbiddenSquares(tour.queen);
    let at = tour.start;
    let sum = 0;
    for (const sq of tour.targets) {
      sum += safeKnightDistance(at, sq, forbidden);
      at = sq;
    }
    expect(tour.optimalMoves).toBe(sum);
    expect(tour.optimalMoves).toBe(158);
  });
});

describe('judgeTap', () => {
  const forbidden = forbiddenSquares('d5');

  it('rejects non-knight moves', () => {
    expect(judgeTap('h8', 'h7', 'f8', forbidden)).toBe('not-a-knight-move');
  });

  it('rejects knight moves onto attacked squares', () => {
    // From h8 the knight reaches f7 (attacked) and g6 (safe).
    expect(judgeTap('h8', 'f7', 'f8', forbidden)).toBe('attacked');
  });

  it('accepts safe moves and spots arrival', () => {
    expect(judgeTap('h8', 'g6', 'f8', forbidden)).toBe('moved');
    expect(judgeTap('g6', 'f8', 'f8', forbidden)).toBe('reached');
  });
});
