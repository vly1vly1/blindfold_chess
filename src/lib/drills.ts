/**
 * Drill definitions.
 *
 * PRESENTER/COLLECTOR SPLIT: a drill produces a `Trial` — a stimulus, an input
 * mode, and the expected answer — and knows nothing about the DOM. The session
 * UI decides how to render a stimulus and how to collect an answer. This is what
 * lets the later stages present the same underlying item as a text slot, a board
 * mark, or (eventually) audio, without rewriting the drill.
 */

import { ALL_SQUARES, squareColor, type Square } from './board';

export type DrillId =
  | 'motor-cal'
  | 'find-white'
  | 'name-white'
  | 'find-black'
  | 'name-black'
  | 'colour';

export type Stimulus =
  /** A short string in a fixed-geometry slot, e.g. "f3". */
  | { kind: 'text'; text: string }
  /** A static mark on one board square. */
  | { kind: 'mark'; square: Square };

export type InputMode =
  | { kind: 'board-tap' }
  | { kind: 'coord-keypad' }
  | { kind: 'binary'; options: readonly [string, string] };

export type Trial = {
  drillId: DrillId;
  /** Stable id for rating/statistics — usually the square. */
  itemId: string;
  stimulus: Stimulus;
  input: InputMode;
  expected: string;
  orientation: 'white' | 'black';
  /** Whether a board is rendered at all. Colour drills must NOT show one. */
  showBoard: boolean;
};

export type Drill = {
  id: DrillId;
  name: string;
  /** Short imperative shown above the stimulus. Static — never changes mid-drill. */
  instruction: string;
  stage: number;
  /** Latency budget in ms; also the SRT deadline. */
  deadlineMs: number;
  items: readonly string[];
  build(itemId: string): Trial;
};

const SQUARES: readonly string[] = ALL_SQUARES;

/**
 * Tap the lit square. No thinking, no notation — this measures pure
 * perceive-and-tap motor latency so every later gate can be expressed relative
 * to *his* baseline rather than a constant from the literature.
 */
export const motorCal: Drill = {
  id: 'motor-cal',
  name: 'Tap speed',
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

export const DRILLS: Record<DrillId, Drill> = {
  'motor-cal': motorCal,
  'find-white': findWhite,
  'name-white': nameWhite,
  'find-black': findBlack,
  'name-black': nameBlack,
  colour,
};

/** Normalises a submitted answer so 'Light' and 'light' both compare equal. */
export function isCorrect(trial: Trial, answer: string): boolean {
  return answer.trim().toLowerCase() === trial.expected.toLowerCase();
}
