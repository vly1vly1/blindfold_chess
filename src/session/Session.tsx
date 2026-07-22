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
  const [feedback, setFeedback] = useState<{ correct: boolean; expected: string } | null>(
    null,
  );
  const [done, setDone] = useState(0);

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

      setFeedback({ correct, expected: trial.expected });
      const nextCount = results.current.length;
      setDone(nextCount);

      const fatigued = isFatigued(results.current);
      window.setTimeout(
        () => {
          if (nextCount >= trialCount || fatigued) {
            onFinish(working.current, results.current, fatigued);
            return;
          }
          setFeedback(null);
          setTrial(nextTrial(working.current, drillId, rng, trial.itemId));
        },
        correct ? FEEDBACK_MS.correct : FEEDBACK_MS.wrong,
      );
    },
    [trial, feedback, drillId, rng, trialCount, onFinish],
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
          onSquareTap={trial.input.kind === 'board-tap' ? answer : undefined}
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
      </div>

      {/* Reserved height so the verdict appearing never moves anything. */}
      <div className={`session__verdict ${feedback ? 'session__verdict--shown' : ''}`}>
        {feedback
          ? feedback.correct
            ? 'Correct'
            : `${trial.expected}`
          : ' '}
      </div>
    </div>
  );
}
