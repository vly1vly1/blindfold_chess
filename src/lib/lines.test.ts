import { describe, expect, it } from 'vitest';
import { isValidSquare, kingDistance, onSameDiagonal, sameColor } from './board';
import { DRILLS, formatItem } from './drills';
import {
  DIAG_END_ITEMS,
  DIAG_STEP_ITEMS,
  SAME_DIAG_ITEMS,
  buildSameDiagPool,
  diagEnd,
  diagStep,
  parsePairItem,
  parseStepItem,
} from './lines';

describe('diagStep', () => {
  it('steps one square along each direction', () => {
    expect(diagStep('e4', 'ne')).toBe('f5');
    expect(diagStep('e4', 'nw')).toBe('d5');
    expect(diagStep('e4', 'se')).toBe('f3');
    expect(diagStep('e4', 'sw')).toBe('d3');
  });

  it('returns null off every edge', () => {
    expect(diagStep('h8', 'ne')).toBeNull();
    expect(diagStep('a1', 'sw')).toBeNull();
    expect(diagStep('a8', 'nw')).toBeNull();
    expect(diagStep('h1', 'se')).toBeNull();
    // A file-edge square walks off even though its rank has room.
    expect(diagStep('a4', 'nw')).toBeNull();
    expect(diagStep('a4', 'ne')).toBe('b5');
  });
});

describe('diagEnd', () => {
  it('runs to the last on-board square', () => {
    expect(diagEnd('a1', 'ne')).toBe('h8');
    expect(diagEnd('b3', 'se')).toBe('d1');
    expect(diagEnd('e4', 'nw')).toBe('a8');
    expect(diagEnd('g7', 'ne')).toBe('h8');
  });

  it('is null when there is no step at all', () => {
    expect(diagEnd('h7', 'ne')).toBeNull();
    expect(diagEnd('a1', 'sw')).toBeNull();
  });
});

describe('DIAG_STEP_ITEMS', () => {
  it('has one item per (square, direction) with an on-board step', () => {
    // Interior squares contribute 4, edges 2, corners 1: 2 * 7 * 7 * 4 / 2 = 196.
    expect(DIAG_STEP_ITEMS).toHaveLength(196);
    expect(new Set(DIAG_STEP_ITEMS).size).toBe(196);
  });

  it('every item has a real answer', () => {
    for (const id of DIAG_STEP_ITEMS) {
      const { square, dir } = parseStepItem(id);
      expect(isValidSquare(square)).toBe(true);
      expect(diagStep(square, dir)).not.toBeNull();
    }
  });

  it('a corner only walks inward', () => {
    expect(DIAG_STEP_ITEMS.filter((id) => id.startsWith('a1>'))).toEqual(['a1>ne']);
  });
});

describe('DIAG_END_ITEMS', () => {
  it('only includes walks of at least two steps', () => {
    expect(DIAG_END_ITEMS).toHaveLength(144);
    for (const id of DIAG_END_ITEMS) {
      const { square, dir } = parseStepItem(id);
      const first = diagStep(square, dir);
      expect(first).not.toBeNull();
      // Two steps or more: the answer never coincides with the step drill's.
      expect(diagStep(first as string, dir)).not.toBeNull();
      expect(diagEnd(square, dir)).not.toBe(first);
    }
  });
});

describe('SAME_DIAG_ITEMS', () => {
  const pairs = SAME_DIAG_ITEMS.map(parsePairItem);

  it('has the frozen pool shape: 74 yes, 70 hard no, 23 colour no', () => {
    expect(SAME_DIAG_ITEMS).toHaveLength(167);

    const positives = pairs.filter((p) => onSameDiagonal(p.a, p.b));
    const hard = pairs.filter((p) => !onSameDiagonal(p.a, p.b) && sameColor(p.a, p.b));
    const easy = pairs.filter((p) => !sameColor(p.a, p.b));
    expect(positives).toHaveLength(74);
    expect(hard).toHaveLength(70);
    expect(easy).toHaveLength(23);
  });

  it('never pairs a square with itself, and never repeats a pair', () => {
    const canonical = new Set(
      pairs.map((p) => [p.a, p.b].sort().join('|')),
    );
    expect(canonical.size).toBe(167);
    for (const { a, b } of pairs) {
      expect(a).not.toBe(b);
      expect(isValidSquare(a)).toBe(true);
      expect(isValidSquare(b)).toBe(true);
    }
  });

  it('gives away nothing through distance: every band is near 50/50', () => {
    // Adversarial review caught the first draft answering 95% yes for
    // adjacent pairs and 100% yes beyond distance 5 — "how far apart do the
    // coordinates look" must never predict the answer.
    for (let d = 1; d <= 7; d++) {
      const band = pairs.filter((p) => kingDistance(p.a, p.b) === d);
      expect(band.length).toBeGreaterThan(0);
      const yesRate = band.filter((p) => onSameDiagonal(p.a, p.b)).length / band.length;
      expect(yesRate).toBeGreaterThanOrEqual(0.35);
      expect(yesRate).toBeLessThanOrEqual(0.65);
    }
  });

  it('gives away nothing through colour among same-colour pairs', () => {
    // Different-colour pairs are legitimately always "no" (a real player's
    // prune); among same-colour pairs parity must carry no information.
    const sameColourPairs = pairs.filter((p) => sameColor(p.a, p.b));
    const yesRate =
      sameColourPairs.filter((p) => onSameDiagonal(p.a, p.b)).length /
      sameColourPairs.length;
    expect(yesRate).toBeGreaterThanOrEqual(0.4);
    expect(yesRate).toBeLessThanOrEqual(0.6);
  });

  it('covers the far tail: both corner-to-corner long diagonals', () => {
    const d7 = pairs.filter((p) => onSameDiagonal(p.a, p.b) && kingDistance(p.a, p.b) === 7);
    expect(d7).toHaveLength(2);
  });

  it('is deterministic — item ids are persisted in user profiles', () => {
    expect(buildSameDiagPool()).toEqual([...SAME_DIAG_ITEMS]);
  });

  it('never changes across releases (frozen seed)', () => {
    // If this snapshot ever fails, the pool generation changed and every
    // existing profile's ratings for this drill would be orphaned. Migrate,
    // don't update the snapshot.
    expect(SAME_DIAG_ITEMS.slice(0, 8)).toMatchInlineSnapshot(`
      [
        "b6|a7",
        "b7|a6",
        "c4|d5",
        "d3|c2",
        "b8|d6",
        "b7|d5",
        "e3|g1",
        "e8|c6",
      ]
    `);
  });
});

describe('stage 3 drills', () => {
  it('diag-step asks for the next square, with no board', () => {
    const t = DRILLS['diag-step'].build('e3>ne');
    expect(t.expected).toBe('f4');
    expect(t.stimulus).toEqual({ kind: 'text', text: 'e3 ↗' });
    expect(t.input.kind).toBe('coord-keypad');
    expect(t.showBoard).toBe(false);
  });

  it('diag-end asks for the edge square', () => {
    const t = DRILLS['diag-end'].build('b3>se');
    expect(t.expected).toBe('d1');
    expect(t.stimulus).toEqual({ kind: 'text', text: 'b3 ↘' });
    expect(t.showBoard).toBe(false);
  });

  it('same-diag agrees with the geometry for every item in the pool', () => {
    for (const id of SAME_DIAG_ITEMS) {
      const t = DRILLS['same-diag'].build(id);
      const { a, b } = parsePairItem(id);
      expect(t.expected).toBe(onSameDiagonal(a, b) ? 'yes' : 'no');
      expect(t.showBoard).toBe(false);
      expect(t.input).toEqual({ kind: 'binary', options: ['Yes', 'No'] });
    }
  });

  it('anchors step and end items to their start square, pairs to nothing', () => {
    expect(DRILLS['diag-step'].anchorOf?.('e3>ne')).toBe('e3');
    expect(DRILLS['diag-end'].anchorOf?.('b3>se')).toBe('b3');
    expect(DRILLS['same-diag'].anchorOf?.('e3|h6')).toBeNull();
  });

  it('formats item ids for humans', () => {
    expect(formatItem('diag-step', 'e3>ne')).toBe('e3 ↗');
    expect(formatItem('diag-end', 'g7>sw')).toBe('g7 ↙');
    expect(formatItem('same-diag', 'e3|h6')).toBe('e3 · h6');
    expect(formatItem('find-white', 'e3')).toBe('e3');
  });
});
