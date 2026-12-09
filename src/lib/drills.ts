/**
 * Drill definitions.
 *
 * PRESENTER/COLLECTOR SPLIT: a drill produces a `Trial` — a stimulus, an input
 * mode, and the expected answer — and knows nothing about the DOM. The session
 * UI decides how to render a stimulus and how to collect an answer. This is what
 * lets the later stages present the same underlying item as a text slot, a board
 * mark, or (eventually) audio, without rewriting the drill.
 */

import { ALL_SQUARES, knightMoves, onSameDiagonal, squareColor, type Square } from './board';
import {
  DIAG_END_ITEMS,
  DIAG_STEP_ITEMS,
  DIRECTION_ARROWS,
  SAME_DIAG_ITEMS,
  diagEnd,
  diagStep,
  parsePairItem,
  parseStepItem,
  stepItemAnchor,
} from './lines';

export type DrillId =
  | 'motor-cal'
  | 'find-white'
  | 'name-white'
  | 'find-black'
  | 'name-black'
  | 'colour'
  | 'diag-step'
  | 'same-diag'
  | 'diag-end'
  | 'knight-white'
  | 'knight-black';

export type Stimulus =
  /** A short string in a fixed-geometry slot, e.g. "f3". */
  | { kind: 'text'; text: string }
  /** A static mark on one board square. */
  | { kind: 'mark'; square: Square };

export type InputMode =
  | { kind: 'board-tap' }
  | { kind: 'coord-keypad' }
  | { kind: 'binary'; options: readonly [string, string] }
  /** Toggle any number of squares on the board, then submit. */
  | { kind: 'multi-board' };

export type Trial = {
  drillId: DrillId;
  /** Stable id for rating/statistics — usually the square. */
  itemId: string;
  stimulus: Stimulus;
  input: InputMode;
  /** For multi-board input: the sorted, comma-joined set of squares. */
  expected: string;
  orientation: 'white' | 'black';
  /** Whether a board is rendered at all. Colour drills must NOT show one. */
  showBoard: boolean;
  /**
   * A square marked as the piece's home while answering. Isolates the skill
   * being drilled: knight sight should measure knight geometry, not
   * find-the-square, so the origin is anchored visually.
   */
  origin?: Square;
};

export type Drill = {
  id: DrillId;
  name: string;
  /** Fits a progress tab on a phone. */
  shortName: string;
  /** Short imperative shown above the stimulus. Static — never changes mid-drill. */
  instruction: string;
  stage: number;
  /** Latency budget in ms; also the SRT deadline. */
  deadlineMs: number;
  /**
   * Latencies at or above this measure an interruption, not retrieval, and are
   * excluded from the latency profile. Defaults to the app-wide 10 s; set
   * drilling on multi-tap answers, where a legitimate slow trial runs longer.
   */
  interruptedMs?: number;
  /** Overrides the session's feedback flash durations, in ms. */
  feedback?: { correct: number; wrong: number };
  /** Overrides the default trials per session, for heavier trial formats. */
  trialsPerSession?: number;
  items: readonly string[];
  build(itemId: string): Trial;
  /**
   * Maps an item id to the square a heatmap cell should attribute it to, or
   * null when the drill's items have no single home square (e.g. pairs).
   * Absent means the item id IS a square.
   */
  anchorOf?: (itemId: string) => Square | null;
};

const SQUARES: readonly string[] = ALL_SQUARES;

/**
 * Tap the lit square. No thinking, no notation — this measures pure
 * perceive-and-tap motor latency so every later gate can be expressed relative
 * to *their* baseline rather than a constant from the literature.
 */
export const motorCal: Drill = {
  id: 'motor-cal',
  name: 'Tap speed',
  shortName: 'Tap',
  instruction: 'Tap the marked square as fast as you can.',
  stage: 0,
  deadlineMs: 3000,
  items: SQUARES,
  build: (itemId) => ({
    drillId: 'motor-cal',
    itemId,
    stimulus: { kind: 'mark', square: itemId },
    input: { kind: 'board-tap' },
    expected: itemId,
    orientation: 'white',
    showBoard: true,
  }),
};

function findSquare(id: 'find-white' | 'find-black', orientation: 'white' | 'black'): Drill {
  return {
    id,
    name: orientation === 'white' ? 'Find the square' : 'Find the square (Black)',
    shortName: orientation === 'white' ? 'Find' : 'Find ·B',
    instruction: 'Tap this square on the board.',
    stage: 1,
    deadlineMs: 1500,
    items: SQUARES,
    build: (itemId) => ({
      drillId: id,
      itemId,
      stimulus: { kind: 'text', text: itemId },
      input: { kind: 'board-tap' },
      expected: itemId,
      orientation,
      showBoard: true,
    }),
  };
}

function nameSquare(id: 'name-white' | 'name-black', orientation: 'white' | 'black'): Drill {
  return {
    id,
    name: orientation === 'white' ? 'Name the square' : 'Name the square (Black)',
    shortName: orientation === 'white' ? 'Name' : 'Name ·B',
    instruction: 'What is this square called?',
    stage: 1,
    // Naming is slower than finding: it needs two keypad taps, not one.
    deadlineMs: 2000,
    items: SQUARES,
    build: (itemId) => ({
      drillId: id,
      itemId,
      stimulus: { kind: 'mark', square: itemId },
      input: { kind: 'coord-keypad' },
      expected: itemId,
      orientation,
      showBoard: true,
    }),
  };
}

export const findWhite = findSquare('find-white', 'white');
export const nameWhite = nameSquare('name-white', 'white');
export const findBlack = findSquare('find-black', 'black');
export const nameBlack = nameSquare('name-black', 'black');

/**
 * Light or dark, with NO board rendered — a visible board would turn this into a
 * perceptual lookup instead of a recall task, which is a total leak.
 *
 * Deliberately sequenced after square *names* (Stage 2, not Stage 1). Colour has
 * an arithmetic shortcut (file index + rank odd = light) that becomes a permanent
 * crutch if trained first; the goal here is retrieval, not computation, which is
 * why the gate includes a per-square latency spread check elsewhere.
 */
export const colour: Drill = {
  id: 'colour',
  name: 'Light or dark',
  shortName: 'Colour',
  instruction: 'Is this square light or dark?',
  stage: 2,
  deadlineMs: 2000,
  items: SQUARES,
  build: (itemId) => ({
    drillId: 'colour',
    itemId,
    stimulus: { kind: 'text', text: itemId },
    input: { kind: 'binary', options: ['Light', 'Dark'] },
    expected: squareColor(itemId as Square),
    orientation: 'white',
    showBoard: false,
  }),
};

/**
 * Stage 3 — diagonals, with NO board for the same reason the colour drill has
 * none: shown a board, "the next square up-right from e3" is a perceptual
 * lookup, not a retrieval.
 *
 * One step per trial rather than a chained walk: independent items keep the
 * per-square latency measurable (the DESIGN gate is ms *per square*) and let
 * the scheduler steer at every step instead of once per walk.
 */
export const diagStepDrill: Drill = {
  id: 'diag-step',
  name: 'Diagonal step',
  shortName: 'Step',
  instruction: 'Name the next square along the arrow.',
  stage: 3,
  // The DESIGN gate is 1200 ms/square for a spoken walk; the keypad needs two
  // taps, so the deadline matches the name drill's motor cost instead.
  deadlineMs: 2000,
  items: DIAG_STEP_ITEMS,
  anchorOf: stepItemAnchor,
  build: (itemId) => {
    const { square, dir } = parseStepItem(itemId);
    return {
      drillId: 'diag-step',
      itemId,
      stimulus: { kind: 'text', text: `${square} ${DIRECTION_ARROWS[dir]}` },
      input: { kind: 'coord-keypad' },
      expected: diagStep(square, dir) as string,
      orientation: 'white',
      showBoard: false,
    };
  },
};

/**
 * Bishop sight as a judgment: could a bishop slide between these in one move?
 * The pool's hard negatives are same-coloured, so the Stage 2 parity shortcut
 * alone cannot pass this drill.
 */
export const sameDiagDrill: Drill = {
  id: 'same-diag',
  name: 'Same diagonal?',
  shortName: 'Same diag',
  instruction: 'Do these two squares share a diagonal?',
  stage: 3,
  deadlineMs: 2500,
  items: SAME_DIAG_ITEMS,
  anchorOf: () => null,
  build: (itemId) => {
    const { a, b } = parsePairItem(itemId);
    return {
      drillId: 'same-diag',
      itemId,
      stimulus: { kind: 'text', text: `${a} · ${b}` },
      input: { kind: 'binary', options: ['Yes', 'No'] },
      expected: onSameDiagonal(a, b) ? 'yes' : 'no',
      orientation: 'white',
      showBoard: false,
    };
  },
};

/** Long-range projection: run the diagonal all the way off the board. */
export const diagEndDrill: Drill = {
  id: 'diag-end',
  name: 'End of the diagonal',
  shortName: 'Ends',
  instruction: 'Follow the arrow to the edge. Name the last square.',
  stage: 3,
  deadlineMs: 3000,
  items: DIAG_END_ITEMS,
  anchorOf: stepItemAnchor,
  build: (itemId) => {
    const { square, dir } = parseStepItem(itemId);
    return {
      drillId: 'diag-end',
      itemId,
      stimulus: { kind: 'text', text: `${square} ${DIRECTION_ARROWS[dir]}` },
      input: { kind: 'coord-keypad' },
      expected: diagEnd(square, dir) as string,
      orientation: 'white',
      showBoard: false,
    };
  },
};

/** The sorted, comma-joined squares a knight on `sq` touches. */
export function knightSet(sq: Square): string {
  return [...knightMoves(sq)].sort().join(',');
}

/**
 * Stage 4 — knight sight as an EXACT set: tap every square the knight
 * touches, and nothing else. A missed square and an extra square are the same
 * failure, because in a game "almost all of the knight's squares" is how
 * pieces get lost.
 *
 * The knight is the one piece whose move follows no line: sliding pieces are
 * covered by the file/rank/diagonal training, but knight squares must be
 * KNOWN, not traced. The board is the answer canvas (colours visible, no
 * coordinates, origin anchored), and the latency measured is time to complete
 * the whole set.
 */
function knightSight(id: 'knight-white' | 'knight-black', orientation: 'white' | 'black'): Drill {
  return {
    id,
    name: orientation === 'white' ? 'Knight sight' : 'Knight sight (Black)',
    shortName: orientation === 'white' ? 'Knight' : 'Knight ·B',
    instruction: 'Tap every square the knight can reach, then Done.',
    stage: 4,
    // Up to eight taps plus a submit: the budget and the interruption bar are
    // both far above the single-tap drills'.
    deadlineMs: 8000,
    interruptedMs: 25_000,
    feedback: { correct: 600, wrong: 2500 },
    trialsPerSession: 24,
    items: SQUARES,
    build: (itemId) => ({
      drillId: id,
      itemId,
      stimulus: { kind: 'text', text: `♞ ${itemId}` },
      input: { kind: 'multi-board' },
      expected: knightSet(itemId),
      orientation,
      showBoard: true,
      origin: itemId,
    }),
  };
}

export const knightWhite = knightSight('knight-white', 'white');
export const knightBlack = knightSight('knight-black', 'black');

export const DRILLS: Record<DrillId, Drill> = {
  'motor-cal': motorCal,
  'find-white': findWhite,
  'name-white': nameWhite,
  'find-black': findBlack,
  'name-black': nameBlack,
  colour,
  'diag-step': diagStepDrill,
  'same-diag': sameDiagDrill,
  'diag-end': diagEndDrill,
  'knight-white': knightWhite,
  'knight-black': knightBlack,
};

/** Normalises a submitted answer so 'Light' and 'light' both compare equal. */
export function isCorrect(trial: Trial, answer: string): boolean {
  if (trial.input.kind === 'multi-board') {
    // Set semantics: order-insensitive, exact membership.
    const canon = (s: string) =>
      s
        .split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join(',');
    return canon(answer) === canon(trial.expected);
  }
  return answer.trim().toLowerCase() === trial.expected.toLowerCase();
}

/** Human-readable form of an item id, for reports and worst-item lists. */
export function formatItem(drillId: DrillId, itemId: string): string {
  if (drillId === 'diag-step' || drillId === 'diag-end') {
    const { square, dir } = parseStepItem(itemId);
    return `${square} ${DIRECTION_ARROWS[dir]}`;
  }
  if (drillId === 'same-diag') {
    const { a, b } = parsePairItem(itemId);
    return `${a} · ${b}`;
  }
  return itemId;
}
