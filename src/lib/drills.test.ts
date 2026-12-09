import { describe, expect, it } from 'vitest';
import { ALL_SQUARES, bishopMoves, isLightSquare, knightDistance, knightMoves, type Square } from './board';
import { DRILLS, SIDE_FAMILIES, formatItem, isCorrect, type Drill, type DrillId } from './drills';
import { parsePairItem } from './lines';

const ALL: Drill[] = Object.values(DRILLS);

describe('drill contract', () => {
  it('registers every drill under its own id', () => {
    for (const [id, drill] of Object.entries(DRILLS)) {
      expect(drill.id).toBe(id as DrillId);
    }
  });

  it('builds a trial whose itemId matches the requested item', () => {
    for (const drill of ALL) {
      for (const item of drill.items) {
        expect(drill.build(item).itemId).toBe(item);
        expect(drill.build(item).drillId).toBe(drill.id);
      }
    }
  });

  it('accepts its own expected answer and rejects a different square', () => {
    for (const drill of ALL) {
      for (const item of drill.items.slice(0, 12)) {
        const trial = drill.build(item);
        expect(isCorrect(trial, trial.expected)).toBe(true);
        expect(isCorrect(trial, 'zz')).toBe(false);
      }
    }
  });

  it('is case- and whitespace-insensitive', () => {
    const trial = DRILLS['find-white'].build('e4');
    expect(isCorrect(trial, ' E4 ')).toBe(true);
  });

  it('gives every drill a positive deadline', () => {
    for (const drill of ALL) expect(drill.deadlineMs).toBeGreaterThan(0);
  });

  it('covers all 64 squares in every square-based drill', () => {
    const squareBased = ALL.filter((d) => d.stage <= 2);
    expect(squareBased.length).toBe(6);
    for (const drill of squareBased) expect(new Set(drill.items).size).toBe(64);
  });

  it('never repeats an item id within a drill', () => {
    for (const drill of ALL) {
      expect(new Set(drill.items).size).toBe(drill.items.length);
    }
  });
});

describe('colour drill', () => {
  const drill = DRILLS.colour;

  it('never renders a board — that would leak the answer', () => {
    for (const item of drill.items) {
      expect(drill.build(item).showBoard).toBe(false);
    }
  });

  it('presents the square as text, not as a mark', () => {
    expect(drill.build('c6').stimulus).toEqual({ kind: 'text', text: 'c6' });
  });

  it('expects the true colour of every square', () => {
    for (const sq of ALL_SQUARES) {
      const trial = drill.build(sq);
      expect(trial.expected).toBe(isLightSquare(sq as Square) ? 'light' : 'dark');
      expect(isCorrect(trial, 'Light')).toBe(isLightSquare(sq as Square));
      expect(isCorrect(trial, 'Dark')).toBe(!isLightSquare(sq as Square));
    }
  });

  it('offers exactly two fixed options', () => {
    const input = drill.build('a1').input;
    expect(input).toEqual({ kind: 'binary', options: ['Light', 'Dark'] });
  });
});

describe('coordinate drills', () => {
  it('shows the name as text and expects a board tap when finding', () => {
    const trial = DRILLS['find-white'].build('f3');
    expect(trial.stimulus).toEqual({ kind: 'text', text: 'f3' });
    expect(trial.input).toEqual({ kind: 'board-tap' });
    expect(trial.showBoard).toBe(true);
  });

  it('marks the square and expects the keypad when naming', () => {
    const trial = DRILLS['name-white'].build('f3');
    expect(trial.stimulus).toEqual({ kind: 'mark', square: 'f3' });
    expect(trial.input).toEqual({ kind: 'coord-keypad' });
  });

  it('tracks the two orientations as separate item pools', () => {
    // Black-orientation performance runs ~0.845 of white and does not transfer
    // for free, so it must never share a rating vector with white.
    expect(DRILLS['find-white'].id).not.toBe(DRILLS['find-black'].id);
    expect(DRILLS['find-white'].build('a1').orientation).toBe('white');
    expect(DRILLS['find-black'].build('a1').orientation).toBe('black');
  });

  it('allows longer for naming than for finding', () => {
    // Naming costs two keypad taps; finding costs one board tap.
    expect(DRILLS['name-white'].deadlineMs).toBeGreaterThan(DRILLS['find-white'].deadlineMs);
  });
});

describe('stage ordering', () => {
  it('puts calibration before coordinates and colour after them', () => {
    expect(DRILLS['motor-cal'].stage).toBe(0);
    expect(DRILLS['find-white'].stage).toBe(1);
    expect(DRILLS['name-white'].stage).toBe(1);
    // Names before colours — colour has a parity shortcut that becomes a crutch.
    expect(DRILLS.colour.stage).toBeGreaterThan(DRILLS['name-white'].stage);
  });
});

describe('knight sight drills', () => {
  const drill = DRILLS['knight-white'];

  it('expects the exact sorted move set', () => {
    expect(drill.build('f3').expected).toBe('d2,d4,e1,e5,g1,g5,h2,h4');
    expect(drill.build('a1').expected).toBe('b3,c2');
    expect(drill.build('h8').expected).toBe('f7,g6');
    expect(drill.build('d4').expected).toBe('b3,b5,c2,c6,e2,e6,f3,f5');
  });

  it('anchors the origin square and shows the board as the answer canvas', () => {
    const t = drill.build('f3');
    expect(t.origin).toBe('f3');
    expect(t.showBoard).toBe(true);
    expect(t.input.kind).toBe('multi-board');
    expect(t.stimulus).toEqual({ kind: 'text', text: '♞ f3' });
  });

  it('judges the answer as a set: order-insensitive, exact membership', () => {
    const t = drill.build('a1');
    expect(isCorrect(t, 'b3,c2')).toBe(true);
    expect(isCorrect(t, 'c2,b3')).toBe(true);
    expect(isCorrect(t, ' C2 , B3 ')).toBe(true);
    // One missing, one extra, empty: all the same failure.
    expect(isCorrect(t, 'b3')).toBe(false);
    expect(isCorrect(t, 'b3,c2,d3')).toBe(false);
    expect(isCorrect(t, '')).toBe(false);
  });

  it('declares the heavier trial format', () => {
    expect(drill.interruptedMs).toBe(25_000);
    expect(drill.trialsPerSession).toBe(24);
    expect(drill.feedback).toEqual({ correct: 600, wrong: 2500 });
  });

  it('is a separate skill from Black orientation', () => {
    const black = DRILLS['knight-black'];
    expect(black.build('f3').orientation).toBe('black');
    // Same geometry — square names are absolute.
    expect(black.build('f3').expected).toBe(drill.build('f3').expected);
  });

  it('matches the move-count facts the walkthrough teaches', () => {
    // Corners 2, edge 3-4, one step in 4-6, central 4x4 all 8 — the full
    // distribution, so the "know your number" check can never mislead.
    const byCount = new Map();
    for (const sq of ALL_SQUARES) {
      const n = knightMoves(sq).length;
      byCount.set(n, (byCount.get(n) ?? 0) + 1);
    }
    expect(Object.fromEntries(byCount)).toEqual({ 2: 4, 3: 8, 4: 20, 6: 16, 8: 16 });
    // The walkthrough's example square: d2 looks central, reaches only 6.
    expect(knightMoves('d2').sort()).toEqual(['b1', 'b3', 'c4', 'e4', 'f1', 'f3']);
  });

  it('never lists the origin among the answers', () => {
    for (const sq of drill.items) {
      expect(drill.build(sq).expected.split(',')).not.toContain(sq);
    }
  });
});

describe('answer buttons', () => {
  it('always offer the expected answer', () => {
    for (const drill of ALL) {
      for (const item of drill.items) {
        const trial = drill.build(item);
        if (trial.input.kind !== 'binary' && trial.input.kind !== 'choice') continue;
        const offered = trial.input.options.map((o) => o.toLowerCase());
        expect(offered).toContain(trial.expected.toLowerCase());
      }
    }
  });
});

describe('bishop sight', () => {
  const drill = DRILLS['bishop-sight'];

  it('expects exactly the bishop squares, on a board with no colours', () => {
    for (const sq of ['a1', 'd4', 'h8', 'c1'] as Square[]) {
      const trial = drill.build(sq);
      expect(trial.expected.split(',').sort()).toEqual([...bishopMoves(sq)].sort());
      expect(trial.blankBoard).toBe(true);
      expect(trial.origin).toBe(sq);
      expect(trial.input.kind).toBe('multi-board');
    }
  });

  it('rejects a set with one square missing', () => {
    const trial = drill.build('d4');
    const missing = trial.expected.split(',').slice(1).join(',');
    expect(isCorrect(trial, missing)).toBe(false);
  });
});

describe('route drills', () => {
  it('knight route counts the fewest knight moves', () => {
    for (const id of ['knight-route', 'knight-route-board'] as DrillId[]) {
      const drill = DRILLS[id];
      for (const item of drill.items) {
        const { a, b } = parsePairItem(item);
        expect(drill.build(item).expected).toBe(String(knightDistance(a, b)));
      }
    }
  });

  it('shows a board only in the seen version', () => {
    const item = DRILLS['knight-route'].items[0];
    const { a, b } = parsePairItem(item);
    const seen = DRILLS['knight-route-board'].build(item);
    expect(seen.showBoard).toBe(true);
    expect(seen.origin).toBe(a);
    expect(seen.pieces).toEqual({ [a]: '♞' });
    expect(seen.stimulus).toEqual({ kind: 'mark', square: b });
    // The blind version must not show the board, and the seen version must
    // not print the square names — each would leak the other's skill.
    expect(DRILLS['knight-route'].build(item).showBoard).toBe(false);
    expect(DRILLS['bishop-route'].build(DRILLS['bishop-route'].items[0]).showBoard).toBe(false);
  });

  it('reveals one shortest knight route, only for the board version', () => {
    const drill = DRILLS['knight-route-board'];
    for (const item of drill.items) {
      const { a, b } = parsePairItem(item);
      const trial = drill.build(item);
      const steps = [a, ...(trial.reveal ?? []), b];
      expect(steps.length - 1).toBe(knightDistance(a, b));
      for (let i = 1; i < steps.length; i++) {
        expect(knightMoves(steps[i - 1])).toContain(steps[i]);
      }
    }
    expect(DRILLS['knight-route'].build(DRILLS['knight-route'].items[0]).reveal).toBeUndefined();
  });

  it('formats pairs as from → to', () => {
    expect(formatItem('knight-route', 'b1|f5')).toBe('b1 → f5');
    expect(formatItem('bishop-route', 'c1|h6')).toBe('c1 → h6');
  });
});

describe('side families', () => {
  it('pair a White drill with its Black twin', () => {
    for (const { white, black } of Object.values(SIDE_FAMILIES)) {
      const w = DRILLS[white];
      const b = DRILLS[black];
      expect(w.build(w.items[0]).orientation).toBe('white');
      expect(b.build(b.items[0]).orientation).toBe('black');
      expect(w.items).toEqual(b.items);
      expect(w.instruction).toBe(b.instruction);
    }
  });
});
