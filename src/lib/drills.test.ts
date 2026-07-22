import { describe, expect, it } from 'vitest';
import { ALL_SQUARES, isLightSquare, type Square } from './board';
import { DRILLS, isCorrect, type Drill, type DrillId } from './drills';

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
