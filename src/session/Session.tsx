import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import BinaryChoice from '../components/BinaryChoice';
import Board, { type SquareMark } from '../components/Board';
import CoordKeypad from '../components/CoordKeypad';
import type { Square } from '../lib/board';
import { DRILLS, isCorrect, type DrillId, type Trial } from '../lib/drills';
import { makeRng, randomSeed } from '../lib/rng';
import { applyResult, isFatigued, nextTrial, type TrialResult } from '../lib/session';
import type { Profile } from '../lib/storage';
import './Session.css';

export type SessionProps = {
  drillId: DrillId;
  /** Target number of trials; the session may end earlier on fatigue. */
  trialCount: number;
  profile: Profile;
  onFinish: (profile: Profile, results: TrialResult[], fatigued: boolean) => void;
  onQuit: () => void;
};

/** How long the correct/incorrect flash stays up before the next trial. */
const FEEDBACK_MS = { correct: 350, wrong: 1100 };

export default function Session({
  drillId,
  trialCount,
  profile,
  onFinish,
  onQuit,
}: SessionProps) {
  const drill = DRILLS[drillId];
  const rng = useMemo(() => makeRng(randomSeed()), []);

  // The profile is advanced locally through the session and flushed once at the
  // end — writing to storage mid-trial would corrupt the latency measurements.
  const working = useRef(profile);
  const results = useRef<TrialResult[]>([]);

  const [trial, setTrial] = useState<Trial | null>(() =>
    nextTrial(profile, drillId, rng),
  );
  const [feedback, setFeedback] = useState<{
    correct: boolean;
    expected: string;
    /** Short verdict line for answers too long to echo (multi-board sets). */
    detail?: string;
  } | null>(null);
  const [done, setDone] = useState(0);
  /** Squares toggled on for a multi-board answer, cleared every trial. */
  const [selection, setSelection] = useState<ReadonlySet<Square>>(new Set());

  // t0 is captured after React has actually painted the prompt, so the measured
  // latency excludes our own render time.
  const t0 = useRef(0);
  useLayoutEffect(() => {
    if (!trial || feedback) return;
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
  }, [trial, feedback]);

  const answer = useCallback(
    (value: string, timeStamp: number) => {
      if (!trial || feedback) return;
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
        drillId,
        itemId: trial.itemId,
        expected: trial.expected,
        answer: value,
        correct,
        latencyMs,
        at: Date.now(),
      };
      results.current = [...results.current, result];
      working.current = applyResult(working.current, result);

      setFeedback({ correct, expected: trial.expected, detail });
      const nextCount = results.current.length;
      setDone(nextCount);

      const fatigued = isFatigued(results.current);
      const flash = drill.feedback ?? FEEDBACK_MS;
      window.setTimeout(
        () => {
          if (nextCount >= trialCount || fatigued) {
            onFinish(working.current, results.current, fatigued);
            return;
          }
          setFeedback(null);
          setSelection(new Set());
          setTrial(nextTrial(working.current, drillId, rng, trial.itemId));
        },
        correct ? flash.correct : flash.wrong,
      );
    },
    [trial, feedback, drillId, drill.feedback, rng, trialCount, onFinish],
  );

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
   * Stopping early must never throw away work. Someone who answers 25 of 40 and
   * has to get off the train keeps those 25 — discarding them would also corrupt
   * the streak, which is the one number that has to stay trustworthy.
   */
  const stop = useCallback(() => {
    if (results.current.length) {
      onFinish(working.current, results.current, isFatigued(results.current));
    } else {
      onQuit();
    }
  }, [onFinish, onQuit]);

  if (!trial) return null;

  const marks: Record<Square, SquareMark> = {};
  if (trial.stimulus.kind === 'mark') {
    marks[trial.stimulus.square] = { tone: 'target' };
  }
  if (feedback && trial.input.kind === 'board-tap') {
    marks[trial.expected] = { tone: feedback.correct ? 'correct' : 'wrong' };
  }
  if (trial.input.kind === 'multi-board') {
    if (feedback) {
      // Green: chosen and right. Red: chosen and wrong. Gold ring: missed.
      const expected = new Set(trial.expected.split(','));
      for (const sq of expected) {
        marks[sq] = selection.has(sq) ? { tone: 'correct' } : { tone: 'target' };
      }
      for (const sq of selection) {
        if (!expected.has(sq)) marks[sq] = { tone: 'wrong' };
      }
    } else {
      for (const sq of selection) marks[sq] = { tone: 'selected' };
    }
  }
  // The piece's home square; painted last so nothing overwrites the anchor.
  if (trial.origin) marks[trial.origin] = { tone: 'origin' };

  return (
    <div className="session">
      <header className="session__bar">
        <button type="button" className="session__quit" onPointerDown={stop}>
          Stop
        </button>
        <span className="session__count">
          {done} / {trialCount}
        </span>
      </header>

      <p className="session__instruction">{drill.instruction}</p>

      {/* Fixed-geometry slot: it must never resize, or the layout shifts and the
          next trial's tap target moves. */}
      <div className="session__stimulus">
        {trial.stimulus.kind === 'text' ? trial.stimulus.text : ' '}
      </div>

      {trial.showBoard && (
        <Board
          orientation={trial.orientation}
          marks={marks}
          disabled={!!feedback}
          onSquareTap={
            trial.input.kind === 'board-tap'
              ? answer
              : trial.input.kind === 'multi-board'
                ? (sq) => toggle(sq)
                : undefined
          }
        />
      )}

      <div className="session__answer">
        {trial.input.kind === 'coord-keypad' && (
          <CoordKeypad onSubmit={answer} disabled={!!feedback} resetKey={trial} />
        )}
        {trial.input.kind === 'binary' && (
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
            : (feedback.detail ?? feedback.expected)
          : ' '}
      </div>
    </div>
  );
}
