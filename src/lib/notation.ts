/**
 * Reading move notation: turning "9… Nbd7" into "the knight on b8 goes to d7".
 *
 * The learner never learned algebraic notation, and every later stage (moves
 * read out one by one, blindfold games) arrives as notation. Square names
 * alone do not cover it: "Nbd7" needs the piece letter, the disambiguating
 * file, and the side to move (from the move number's dot or ellipsis) before
 * the destination square is any use.
 *
 * Positions come from real opening lines, not random boards, so the patterns
 * drilled (Nbd2, Ngf3, O-O-O, exd5, Bxc3+) are the ones games are made of.
 *
 * ITEM IDS ARE PERSISTED: ratings and stats are keyed by `${san}|${fen}`, so
 * the lines below must never be edited in place. Append new lines; never
 * reorder, shorten or correct an existing one without a profile migration.
 */

import { Chess } from 'chess.js';
import type { Square } from './board';

/** Frozen — see the file header. Moves in standard algebraic notation. */
const LINES: readonly string[] = [
  // Ruy Lopez, Breyer
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 Nbd2 Bb7 Bc2 Re8 Nf1 Bf8 Ng3 g6',
  // Italian, slow
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 a4 Ba7 Nbd2 Ne7 Nf1 Ng6 Ng3 h6 h3 Re8',
  // Sicilian Najdorf, English Attack
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5 g5 b4 Ne2 Ne8',
  // Sicilian Dragon, Yugoslav
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O Rc8 Bb3 Ne5 h4 h5',
  // French Winawer, poisoned pawn
  'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 Qc7 Qxg7 Rg8 Qxh7 cxd4 Ne2 Nbc6 f4 Bd7',
  // Caro-Kann, classical
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6 Bd2 Ngf6 O-O-O Be7',
  // Queen's Gambit Declined
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4 Nd5 Bxe7 Qxe7 O-O Nxc3 Rxc3 e5',
  // Slav
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O Nbd7 Qe2 Bg6 e4 O-O',
  // King's Indian, classical
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3 f5 Bd2 Nf6 f3 f4',
  // Nimzo-Indian, Classical
  'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7 f3 h6 Bh4 d5 e3 Nbd7 cxd5 exd5 Bd3 c5 Ne2 Re8 O-O',
  // English, reversed Sicilian
  'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 d3 O-O a3 Be6 b4 f6 Rb1 Qd7',
  // Scotch
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4 Nb6 Nd2 a5 b3 a4 Bb2 axb3 axb3 Rxa1+ Bxa1',
  // London System
  'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3 b6 Ne5 Bb7 f4 Ne7 Qf3 Nf5 Bf2 Ne4',
  // Scandinavian
  'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5 Bc4 e6 Bd2 c6 Qe2 Bb4 Ne5 Nbd7 Nxd7 Nxd7 a3 Bxc3 Bxc3 Qb6 O-O-O',
  // Grünfeld, exchange
  'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2 Nc6 Be3 O-O O-O Bg4 f3 Na5 Bxf7+ Rxf7 fxg4 Rxf1+ Kxf1',
  // Petrov
  'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7 c4 Nb4 Be2 O-O Nc3 Bf5 a3 Nxc3 bxc3 Nc6 Re1 Re8',
];

export type NotationItem = {
  /** The persisted id: `${san}|${fen}`. */
  id: string;
  san: string;
  /** Position before the move, as FEN. */
  fen: string;
  from: Square;
  to: Square;
  side: 'white' | 'black';
  moveNumber: number;
};

export function notationItemId(san: string, fen: string): string {
  return `${san}|${fen}`;
}

export function parseNotationItem(id: string): { san: string; fen: string } {
  const bar = id.indexOf('|');
  return { san: id.slice(0, bar), fen: id.slice(bar + 1) };
}

/** Every (position, move) pair in the lines, first occurrence kept, in line order. */
function buildPool(): NotationItem[] {
  const seen = new Set<string>();
  const out: NotationItem[] = [];
  for (const line of LINES) {
    const game = new Chess();
    for (const token of line.split(' ')) {
      const fen = game.fen();
      // Strict: a non-canonical SAN in a line is a typo, not a variant.
      const move = game.move(token, { strict: true });
      const id = notationItemId(move.san, fen);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(describe(move.san, fen, move.from, move.to));
    }
  }
  return out;
}

function describe(san: string, fen: string, from: string, to: string): NotationItem {
  const fields = fen.split(' ');
  return {
    id: notationItemId(san, fen),
    san,
    fen,
    from,
    to,
    side: fields[1] === 'w' ? 'white' : 'black',
    moveNumber: Number(fields[5]),
  };
}

export const NOTATION_POOL: readonly NotationItem[] = buildPool();
export const NOTATION_ITEMS: readonly string[] = NOTATION_POOL.map((i) => i.id);

const BY_ID = new Map(NOTATION_POOL.map((i) => [i.id, i]));

/**
 * The item for an id. Ids from an older pool still resolve, by replaying the
 * move on its stored position, so a stale stat never crashes a report.
 */
export function notationItem(id: string): NotationItem {
  const known = BY_ID.get(id);
  if (known) return known;
  const { san, fen } = parseNotationItem(id);
  const move = new Chess(fen).move(san, { strict: true });
  return describe(move.san, fen, move.from, move.to);
}

/** "5. Nf3" for White, "5… Nc6" for Black: the notation a game score uses. */
export function moveLabel(item: Pick<NotationItem, 'san' | 'side' | 'moveNumber'>): string {
  return `${item.moveNumber}${item.side === 'white' ? '.' : '…'} ${item.san}`;
}

const GLYPHS: Record<string, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};

/** The FEN's piece placement as board glyphs keyed by square. */
export function piecesFromFen(fen: string): Record<Square, string> {
  const out: Record<Square, string> = {};
  const ranks = fen.split(' ')[0].split('/');
  ranks.forEach((row, i) => {
    const rank = 8 - i;
    let file = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        file += Number(ch);
      } else {
        out[`${'abcdefgh'[file]}${rank}`] = GLYPHS[ch];
        file += 1;
      }
    }
  });
  return out;
}

/** The answer string for a from/to tap pair. */
export function moveAnswer(from: Square, to: Square): string {
  return `${from}-${to}`;
}
