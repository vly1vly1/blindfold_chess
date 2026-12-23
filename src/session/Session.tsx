import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import BinaryChoice from '../components/BinaryChoice';
import Board, { type SquareMark } from '../components/Board';
import CoordKeypad from '../components/CoordKeypad';
import type { Square } from '../lib/board';
import type { SessionBlock } from '../lib/composer';
import { DRILLS, isCorrect, type Trial } from '../lib/drills';
import { moveAnswer } from '../lib/notation';
import { countsTowardStats } from '../lib/learnSquares';
import { makeRng, randomSeed } from '../lib/rng';
import { applyResult, isFatigued, nextBlockTrial, type TrialResult } from '../lib/session';
import type { Profile } from '../lib/storage';
import './Session.css';

export type SessionProps = {
  /**
   * The blocks to run, in order. A plain drill session is a one-block plan;
   * the daily session is warm-up → core → bridge.
   */
  plan: readonly SessionBlock[];
  profile: Profile;
  onFinish: (profile: Profile, results: TrialResult[], fatigued: boolean) => void;
  onQuit: () => void;
};

const RIGHT: SquareMark = { tone: 'correct', label: '✓' };
const WRONG: SquareMark = { tone: 'wrong', label: '✕' };

/** How long the correct/incorrect flash stays up before the next trial. */
const FEEDBACK_MS = { correct: 350, wrong: 1100 };

/** While learning, a mistake is the lesson: leave time to look at the answer. */
const LEARN_FEEDBACK_MS = { correct: 350, wrong: 2000 };

const ROLE_LABELS: Record<SessionBlock['role'], string> = {
  'warm-up': 'Warm-up',
  core: 'Core',
  bridge: 'Bridge',
};

export default function Session({ plan, profile, onFinish, onQuit }: SessionProps) {
  const rng = useMemo(() => makeRng(randomSeed()), []);
  const totalTrials = useMemo(
    () => plan.reduce((sum, b) => sum + b.trialCount, 0),
    [plan],
  );

  // The profile is advanced locally through the session and flushed once at the
  // end — writing to storage mid-trial would corrupt the latency measurements.
  const working = useRef(profile);
  const results = useRef<TrialResult[]>([]);
  /** Index into `results` where the current block began — fatigue and block
      completion are judged within a block, never across drills whose
      latencies are not comparable. */
  const blockStart = useRef(0);

  const [blockIdx, setBlockIdx] = useState(0);
  /** Between blocks the session pauses on an interstitial; t0 for the next
      block's first trial is only captured after the learner taps Continue. */
  const [resting, setResting] = useState(false);
  const [trial, setTrial] = useState<Trial | null>(() =>
    nextBlockTrial(profile, plan[0], rng),
  );
  const [feedback, setFeedback] = useState<{
    correct: boolean;
    expected: string;
    /** What was actually given, so a wrong board tap can show where it landed. */
    answer: string;
    /** Short verdict line for answers too long to echo (multi-board sets). */
    detail?: string;
  } | null>(null);
  const [done, setDone] = useState(0);
  /** Squares toggled on for a multi-board answer, cleared every trial. */
  const [selection, setSelection] = useState<ReadonlySet<Square>>(new Set());

  const block = plan[blockIdx];
  const drill = DRILLS[block.drillId];
  const blockResults = () => results.current.slice(blockStart.current);

  /** Wall-clock start of the current block, for time-budgeted blocks. */
  const blockStartedAt = useRef(Date.now());

  /** The pending feedback-flash timer — it MUST be cancelled on stop/unmount,
      or its end-of-session branch fires after Stop already finished the
      session and appends every history record a second time. */
  const flashTimer = useRef(0);
  const finished = useRef(false);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  /** The only way a session ends. Idempotent: Stop during the final flash and
      the flash timer itself can both reach here; the profile is flushed once. */
  const complete = useCallback(
    (fatigued: boolean) => {
      if (finished.current) return;
      finished.current = true;
      window.clearTimeout(flashTimer.current);
      onFinish(working.current, results.current, fatigued);
    },
    [onFinish],
  );

  // t0 is captured after React has actually painted the prompt, so the measured
  // latency excludes our own render time.
  const t0 = useRef(0);
  useLayoutEffect(() => {
    if (!trial || feedback || resting) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        t0.current = performance.now();
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [trial, feedback, resting]);

  const answer = useCallback(
    (value: string, timeStamp: number) => {
      if (!trial || feedback || resting) return;
      // Pointer events share performance.now()'s timebase in every browser we
      // target; fall back if a synthetic event lacks a usable stamp.
      const end = Number.isFinite(timeStamp) && timeStamp > 0 ? timeStamp : performance.now();
      // Round at the source so every stored latency is an integer millisecond —
      // sub-millisecond precision is meaningless here and float noise leaks into
      // the UI as "100.90000000037253 ms".
      const latencyMs = Math.round(Math.max(0, end - t0.current));
      const correct = isCorrect(trial, value);

      // For set answers the expected string is too long for the verdict line;
      // summarise the damage instead — the board feedback shows the detail.
      let detail: string | undefined;
      if (trial.input.kind === 'move-taps' && !correct) {
        detail = trial.expected.replace('-', ' → ');
      }
      if (trial.input.kind === 'multi-board' && !correct) {
        const expected = new Set(trial.expected.split(','));
        const chosen = value ? value.split(',') : [];
        const extra = chosen.filter((sq) => !expected.has(sq)).length;
        const missed = expected.size - (chosen.length - extra);
        detail = [
          missed ? `${missed} missed` : '',
          extra ? `${extra} extra` : '',
        ]
          .filter(Boolean)
          .join(' · ');
      }

      const result: TrialResult = {
        // Credited to the drill that produced the trial: in a mixed block
        // that is the White or Black version, never the block's label.
        drillId: trial.drillId,
        block: blockIdx,
        itemId: trial.itemId,
        expected: trial.expected,
        answer: value,
        correct,
        latencyMs,
        at: Date.now(),
      };
      if (!block.learn || countsTowardStats(block.learn, blockResults(), result.itemId)) {
        working.current = applyResult(working.current, result);
      }
      results.current = [...results.current, result];

      setFeedback({ correct, expected: trial.expected, answer: value, detail });
      setDone(results.current.length);

      const blockDone = results.current.length - blockStart.current;
      // A learning round opens on squares just shown, so it always slows down
      // as older ones come in. That is not fatigue.
      const fatigued = !block.learn && isFatigued(blockResults());
      // A block ends on its trial count or, for time-budgeted blocks, when it
      // has overrun its budget by 25% — a slow learner's block must not grow
      // without bound just because the trial count was sized for a fast one.
      const overTime =
        block.maxSeconds !== undefined &&
        Date.now() - blockStartedAt.current >= block.maxSeconds * 1250;
      const blockOver = blockDone >= block.trialCount || overTime;
      const lastBlock = blockIdx === plan.length - 1;
      const flash = block.learn
        ? LEARN_FEEDBACK_MS
        : (DRILLS[trial.drillId].feedback ?? FEEDBACK_MS);

      flashTimer.current = window.setTimeout(
        () => {
          // Fatigue ends the whole session, not just the block — pushing a
          // tired learner into the next block is how sessions turn sour.
          if (fatigued || (blockOver && lastBlock)) {
            complete(fatigued);
            return;
          }
          setFeedback(null);
          setSelection(new Set());
          if (blockOver) {
            blockStart.current = results.current.length;
            setBlockIdx(blockIdx + 1);
            setResting(true);
            setTrial(null);
          } else {
            setTrial(
              nextBlockTrial(working.current, block, rng, trial.itemId, blockResults()),
            );
          }
        },
        correct ? flash.correct : flash.wrong,
      );
    },
    [trial, feedback, resting, block, blockIdx, plan.length, rng, complete],
  );

  const startBlock = useCallback(() => {
    setResting(false);
    blockStartedAt.current = Date.now();
    setTrial(nextBlockTrial(working.current, plan[blockIdx], rng));
  }, [plan, blockIdx, rng]);

  /** Multi-board input: taps build the answer set instead of submitting. */
  const toggle = useCallback(
    (sq: Square) => {
      if (!trial || feedback || sq === trial.origin) return;
      setSelection((prev) => {
        const next = new Set(prev);
        if (next.has(sq)) next.delete(sq);
        else next.add(sq);
        return next;
      });
    },
    [trial, feedback],
  );

  /**
   * Move input: the first tap picks the piece, the second submits. Tapping
   * the picked square again drops it, and tapping another piece of the same
   * colour switches to it, as in any chess app — so a mis-pick costs time,
   * not a wrong answer.
   */
  const tapMove = useCallback(
    (sq: Square, timeStamp: number) => {
      if (!trial || feedback) return;
      const [from] = selection;
      if (from === undefined) {
        setSelection(new Set([sq]));
        return;
      }
      if (from === sq) {
        setSelection(new Set());
        return;
      }
      const side = (s: Square) => pieceSide(trial.pieces?.[s]);
      if (side(sq) !== null && side(sq) === side(from)) {
        setSelection(new Set([sq]));
        return;
      }
      answer(moveAnswer(from, sq), timeStamp);
    },
    [trial, feedback, selection, answer],
  );

  /**
   * Stopping early must never throw away work. Someone who answers 25 of 40 and
   * has to get off the train keeps those 25 — discarding them would also corrupt
   * the streak, which is the one number that has to stay trustworthy.
   */
  const stop = useCallback(() => {
    if (results.current.length) {
      complete(!block.learn && isFatigued(blockResults()));
    } else {
      onQuit();
    }
  }, [complete, onQuit, block.learn]);

  const header = (
    <header className="session__bar">
      <button type="button" className="session__quit" onPointerDown={stop}>
        Stop
      </button>
      {plan.length > 1 && (
        <span className="session__block">{ROLE_LABELS[block.role]}</span>
      )}
      <span className="session__count">
        {done} / {totalTrials}
      </span>
    </header>
  );

  if (resting) {
    return (
      <div className="session">
        {header}
        <div className="session__rest">
          <p className="session__restRole">{ROLE_LABELS[block.role]}</p>
          <h2 className="session__restTitle">{drill.name}</h2>
          <p className="session__restNote">{drill.instruction}</p>
          <button type="button" className="session__submit" onPointerDown={startBlock}>
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (!trial) return null;

  const marks: Record<Square, SquareMark> = {};
  if (trial.stimulus.kind === 'mark') {
    marks[trial.stimulus.square] = { tone: 'target' };
  }
  if (feedback && trial.input.kind === 'board-tap') {
    // Red cross where the tap landed, green tick where the square really is.
    // The right answer is never red: that read as "this square is wrong".
    if (!feedback.correct) marks[feedback.answer] = WRONG;
    marks[trial.expected] = RIGHT;
  }
  if (trial.input.kind === 'multi-board') {
    if (feedback) {
      // Green tick: chosen and right. Red cross: chosen and wrong. Red ring: missed.
      const expected = new Set(trial.expected.split(','));
      for (const sq of expected) {
        marks[sq] = selection.has(sq) ? RIGHT : { tone: 'missed' };
      }
      for (const sq of selection) {
        if (!expected.has(sq)) marks[sq] = WRONG;
      }
    } else {
      for (const sq of selection) marks[sq] = { tone: 'selected' };
    }
  }
  if (trial.input.kind === 'move-taps') {
    if (feedback) {
      // Red where a tap went wrong, green on both squares of the real move.
      for (const sq of feedback.answer.split('-')) marks[sq] = WRONG;
      for (const sq of trial.expected.split('-')) marks[sq] = RIGHT;
    } else {
      for (const sq of selection) marks[sq] = { tone: 'selected' };
    }
  }
  // A wrong answer shows its worked solution, numbered in order.
  if (feedback && !feedback.correct && trial.reveal) {
    trial.reveal.forEach((sq, i) => {
      marks[sq] = { tone: 'hint', label: String(i + 1) };
    });
  }
  // The piece's home square; painted last so nothing overwrites the anchor.
  if (trial.origin) marks[trial.origin] = { tone: 'origin' };

  // Within an unmixed block the orientation never changes, so this is
  // constant for the whole block.
  const sideLabelled =
    trial.showBoard && ((block.mix?.length ?? 0) > 1 || trial.orientation === 'black');

  return (
    <div className="session">
      {header}

      <p className="session__instruction">{drill.instruction}</p>

      {/* Fixed-geometry slot: it must never resize, or the layout shifts and the
          next trial's tap target moves. Whether it exists depends only on the
          drill and the block (text stimulus, side label), never on the trial,
          so it is there for every trial of a block or for none.

          The side label lives here, beside the square name, so it costs no
          height: an empty board looks identical from both sides, so a mixed
          block MUST say which side you are on, and a Black block says it too. */}
      {(trial.stimulus.kind === 'text' || sideLabelled) && (
        <div
          className={`session__stimulus ${
            trial.showBoard ? `session__stimulus--${trial.orientation}` : ''
          }`}
        >
          {trial.stimulus.kind === 'text' && (
            <span className="session__name">{trial.stimulus.text}</span>
          )}
          {sideLabelled && (
            <span className={`session__side session__side--${trial.orientation}`}>
              {trial.orientation === 'white' ? 'as White' : 'as Black'}
            </span>
          )}
        </div>
      )}

      {trial.showBoard && (
        <Board
          orientation={trial.orientation}
          blankColours={trial.blankBoard}
          contents={trial.pieces}
          marks={marks}
          disabled={!!feedback}
          onSquareTap={
            trial.input.kind === 'board-tap'
              ? answer
              : trial.input.kind === 'multi-board'
                ? (sq) => toggle(sq)
                : trial.input.kind === 'move-taps'
                  ? tapMove
                  : undefined
          }
        />
      )}


      <div className="session__answer">
        {trial.input.kind === 'coord-keypad' && (
          <CoordKeypad onSubmit={answer} disabled={!!feedback} resetKey={trial} />
        )}
        {(trial.input.kind === 'binary' || trial.input.kind === 'choice') && (
          <BinaryChoice
            options={trial.input.options}
            onChoose={answer}
            disabled={!!feedback}
          />
        )}
        {trial.input.kind === 'multi-board' && (
          <button
            type="button"
            className="session__submit"
            disabled={!!feedback || selection.size === 0}
            onPointerDown={(e) =>
              answer([...selection].sort().join(','), e.timeStamp)
            }
          >
            Done
          </button>
        )}
      </div>

      {/* Reserved height so the verdict appearing never moves anything. */}
      <div className={`session__verdict ${feedback ? 'session__verdict--shown' : ''}`}>
        {feedback
          ? feedback.correct
            ? 'Correct'
            : `Not quite — ${feedback.detail ?? feedback.expected}`
          : ' '}
      </div>
    </div>
  );
}

/** Which side a board glyph belongs to, or null for an empty square. */
function pieceSide(glyph: string | undefined): 'white' | 'black' | null {
  if (!glyph) return null;
  const code = glyph.codePointAt(0) ?? 0;
  if (code >= 0x2654 && code <= 0x2659) return 'white';
  if (code >= 0x265a && code <= 0x265f) return 'black';
  return null;
}
