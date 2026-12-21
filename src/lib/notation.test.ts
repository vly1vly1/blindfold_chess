import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { DRILLS, SIDE_FAMILIES, formatItem, isCorrect } from './drills';
import {
  NOTATION_ITEMS,
  NOTATION_POOL,
  moveLabel,
  notationItem,
  notationItemId,
  piecesFromFen,
} from './notation';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('notation pool', () => {
  it('is large, unique and deterministic', () => {
    expect(NOTATION_ITEMS.length).toBeGreaterThan(300);
    expect(new Set(NOTATION_ITEMS).size).toBe(NOTATION_ITEMS.length);
    // Persisted ids: the first item is always 1. e4 from the start.
    expect(NOTATION_ITEMS[0]).toBe(notationItemId('e4', START));
  });

  it('every item replays to its own from/to', () => {
    for (const item of NOTATION_POOL) {
      const move = new Chess(item.fen).move(item.san, { strict: true });
      expect([move.from, move.to]).toEqual([item.from, item.to]);
    }
  });

  it('covers both sides and the hard notation cases', () => {
    const sans = NOTATION_POOL.map((i) => i.san);
    expect(NOTATION_POOL.some((i) => i.side === 'black')).toBe(true);
    expect(NOTATION_POOL.some((i) => i.side === 'white')).toBe(true);
    expect(sans).toContain('O-O');
    expect(sans).toContain('O-O-O');
    // Disambiguated knights, captures and checks.
    expect(sans.some((s) => /^N[a-h][a-h][1-8]$/.test(s))).toBe(true);
    expect(sans.some((s) => /^[a-h]x/.test(s))).toBe(true);
    expect(sans.some((s) => s.endsWith('+'))).toBe(true);
  });

  it('castling is the king move', () => {
    const castle = NOTATION_POOL.find((i) => i.san === 'O-O' && i.side === 'white')!;
    expect([castle.from, castle.to]).toEqual(['e1', 'g1']);
    const long = NOTATION_POOL.find((i) => i.san === 'O-O-O' && i.side === 'white')!;
    expect([long.from, long.to]).toEqual(['e1', 'c1']);
  });

  it('resolves an id that is no longer in the pool', () => {
    const fen = new Chess().fen();
    const item = notationItem(notationItemId('Nc3', fen));
    expect([item.from, item.to]).toEqual(['b1', 'c3']);
  });
});

describe('move labels', () => {
  it('uses a dot for White and an ellipsis for Black', () => {
    expect(moveLabel({ san: 'Nf3', side: 'white', moveNumber: 2 })).toBe('2. Nf3');
    expect(moveLabel({ san: 'Nbd7', side: 'black', moveNumber: 9 })).toBe('9… Nbd7');
  });
});

describe('piecesFromFen', () => {
  it('places the starting position', () => {
    const p = piecesFromFen(START);
    expect(Object.keys(p)).toHaveLength(32);
    expect(p.e1).toBe('♔');
    expect(p.d8).toBe('♛');
    expect(p.b1).toBe('♘');
    expect(p.h7).toBe('♟');
    expect(p.e4).toBeUndefined();
  });
});

describe('read-the-move drill', () => {
  it('has a White and a Black version on the same items', () => {
    const { white, black } = SIDE_FAMILIES.notation;
    expect(DRILLS[white].items).toBe(DRILLS[black].items);
    expect(DRILLS[white].build(NOTATION_ITEMS[0]).orientation).toBe('white');
    expect(DRILLS[black].build(NOTATION_ITEMS[0]).orientation).toBe('black');
  });

  it('builds a trial with the position, the label and a from-to answer', () => {
    const id = NOTATION_POOL.find((i) => i.san === 'Nbd7')!.id;
    const trial = DRILLS['notation-white'].build(id);
    expect(trial.input.kind).toBe('move-taps');
    expect(trial.stimulus).toEqual({ kind: 'text', text: expect.stringMatching(/^\d+… Nbd7$/) });
    expect(trial.expected).toBe('b8-d7');
    expect(trial.pieces?.b8).toBe('♞');
    expect(trial.showBoard).toBe(true);
    expect(isCorrect(trial, 'b8-d7')).toBe(true);
    expect(isCorrect(trial, 'f6-d7')).toBe(false);
  });

  it('anchors heatmaps on the destination and formats the move', () => {
    const item = NOTATION_POOL.find((i) => i.san === 'Nbd2')!;
    expect(DRILLS['notation-white'].anchorOf!(item.id)).toBe('d2');
    expect(formatItem('notation-black', item.id)).toBe(moveLabel(item));
  });
});
