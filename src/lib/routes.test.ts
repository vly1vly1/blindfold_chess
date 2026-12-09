import { describe, expect, it } from 'vitest';
import { kingDistance, knightDistance } from './board';
import { parsePairItem } from './lines';
import {
  BISHOP_ROUTE_ITEMS,
  BISHOP_ROUTE_OPTIONS,
  KNIGHT_ROUTE_ITEMS,
  KNIGHT_ROUTE_OPTIONS,
  bishopRoute,
  buildBishopRoutePool,
  buildKnightRoutePool,
} from './routes';

const unordered = (id: string) => {
  const { a, b } = parsePairItem(id);
  return [a, b].sort().join('|');
};

describe('bishopRoute', () => {
  it('is one move along a diagonal, two on the same colour, never across colours', () => {
    expect(bishopRoute('c1', 'h6')).toBe('1');
    expect(bishopRoute('c1', 'e1')).toBe('2');
    expect(bishopRoute('c1', 'd1')).toBe('never');
    expect(bishopRoute('a1', 'h8')).toBe('1');
    expect(bishopRoute('a1', 'b3')).toBe('never');
  });
});

describe('knight route pool', () => {
  it('is deterministic — item ids are persisted in profiles', () => {
    expect(buildKnightRoutePool()).toEqual([...KNIGHT_ROUTE_ITEMS]);
    // Pinned: a change here silently orphans every learner's ratings.
    expect(KNIGHT_ROUTE_ITEMS.slice(0, 4)).toEqual(['a3|c1', 'h4|h5', 'g3|g4', 'b6|a6']);
    expect(KNIGHT_ROUTE_ITEMS.length).toBe(122);
  });

  it('holds distinct pairs of distinct squares', () => {
    expect(new Set(KNIGHT_ROUTE_ITEMS.map(unordered)).size).toBe(KNIGHT_ROUTE_ITEMS.length);
    for (const id of KNIGHT_ROUTE_ITEMS) {
      const { a, b } = parsePairItem(id);
      expect(a).not.toBe(b);
    }
  });

  it('covers every answer from 1 to 6', () => {
    const answers = new Set(KNIGHT_ROUTE_ITEMS.map((id) => {
      const { a, b } = parsePairItem(id);
      return String(knightDistance(a, b));
    }));
    expect([...answers].sort()).toEqual([...KNIGHT_ROUTE_OPTIONS]);
  });

  it('reserves close-but-slow traps like a1→b2', () => {
    const traps = KNIGHT_ROUTE_ITEMS.filter((id) => {
      const { a, b } = parsePairItem(id);
      return kingDistance(a, b) <= 2 && knightDistance(a, b) >= 3;
    });
    expect(traps.length).toBeGreaterThanOrEqual(18);
  });

  it('presents pairs in both orders', () => {
    const lowFirst = KNIGHT_ROUTE_ITEMS.filter((id) => {
      const { a, b } = parsePairItem(id);
      return a < b;
    }).length;
    expect(lowFirst).toBeGreaterThan(KNIGHT_ROUTE_ITEMS.length * 0.3);
    expect(lowFirst).toBeLessThan(KNIGHT_ROUTE_ITEMS.length * 0.7);
  });
});

describe('bishop route pool', () => {
  it('is deterministic — item ids are persisted in profiles', () => {
    expect(buildBishopRoutePool()).toEqual([...BISHOP_ROUTE_ITEMS]);
    expect(BISHOP_ROUTE_ITEMS.slice(0, 4)).toEqual(['b4|a5', 'h1|g2', 'a2|b1', 'b5|c6']);
    expect(BISHOP_ROUTE_ITEMS.length).toBe(152);
  });

  it('holds distinct pairs', () => {
    expect(new Set(BISHOP_ROUTE_ITEMS.map(unordered)).size).toBe(BISHOP_ROUTE_ITEMS.length);
  });

  it('balances the three answers', () => {
    const counts = { '1': 0, '2': 0, never: 0 };
    for (const id of BISHOP_ROUTE_ITEMS) {
      const { a, b } = parsePairItem(id);
      counts[bishopRoute(a, b)]++;
    }
    expect(counts).toEqual({ '1': 52, '2': 52, never: 48 });
    expect(BISHOP_ROUTE_OPTIONS.map((o) => o.toLowerCase())).toEqual(['1', '2', 'never']);
  });

  it('never lets distance alone give the answer away', () => {
    // At every distance from 2 to 7, all three answers appear.
    for (let band = 2; band <= 7; band++) {
      const answers = new Set(
        BISHOP_ROUTE_ITEMS.filter((id) => {
          const { a, b } = parsePairItem(id);
          return kingDistance(a, b) === band;
        }).map((id) => {
          const { a, b } = parsePairItem(id);
          return bishopRoute(a, b);
        }),
      );
      expect(answers.size).toBe(3);
    }
  });
});
