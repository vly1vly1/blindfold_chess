import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Board, { type SquareMark } from '../components/Board';
import type { Square } from '../lib/board';
import { buildTour, forbiddenSquares, judgeTap } from '../lib/knightQueen';
import './Session.css';
import './KnightQueen.css';

export type KnightQueenProps = { onBack: () => void };

/** Personal best, kept apart from the drill profile: it is a score, not a skill rating. */
const BEST_KEY = 'blindfold-chess/knight-queen/v1';

type Best = { ms: number; moves: number; mistakes: number };

function loadBest(): Best | null {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(BEST_KEY) ?? 'null');
    if (
      typeof data === 'object' &&
      data !== null &&
      typeof (data as Best).ms === 'number' &&
      typeof (data as Best).moves === 'number' &&
      typeof (data as Best).mistakes === 'number'
    ) {
      return data as Best;
    }
  } catch {
    // Unreadable storage just means no best yet.
  }
  return null;
}

function saveBest(best: Best): void {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // Private mode or quota: the run still counts on screen.
  }
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

type Flash = { square: Square; tone: 'wrong' | 'correct'; message: string };

type Phase =
  | { name: 'intro' }
  | { name: 'running' }
  | { name: 'done'; ms: number; moves: number; mistakes: number; newBest: boolean };

/**
 * Knight vs queen: visit every square the queen does not attack, in order,
 * by the shortest knight route. The board shows both pieces; what it never
 * shows is which squares are attacked — seeing the queen's lines is the
 * exercise.
 */
export default function KnightQueen({ onBack }: KnightQueenProps) {
  const tour = useMemo(() => buildTour(), []);
  const forbidden = useMemo(() => forbiddenSquares(tour.queen), [tour]);

  const [phase, setPhase] = useState<Phase>({ name: 'intro' });
  const [showTarget, setShowTarget] = useState(true);
  const [knight, setKnight] = useState<Square>(tour.start);
  const [targetIdx, setTargetIdx] = useState(0);
  const [moves, setMoves] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [best, setBest] = useState<Best | null>(loadBest);

  const startedAt = useRef(0);
  const flashTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const showFlash = (f: Flash, ms: number) => {
    window.clearTimeout(flashTimer.current);
    setFlash(f);
    flashTimer.current = window.setTimeout(() => setFlash(null), ms);
  };

  const start = () => {
    window.clearTimeout(flashTimer.current);
    setKnight(tour.start);
    setTargetIdx(0);
    setMoves(0);
    setMistakes(0);
    setFlash(null);
    setPhase({ name: 'running' });
    startedAt.current = performance.now();
  };

  const tap = useCallback(
    (sq: Square, timeStamp: number) => {
      if (phase.name !== 'running' || sq === knight) return;
      const target = tour.targets[targetIdx];
      const outcome = judgeTap(knight, sq, target, forbidden);

      if (outcome === 'not-a-knight-move' || outcome === 'attacked') {
        setMistakes((m) => m + 1);
        showFlash(
          {
            square: sq,
            tone: 'wrong',
            message: outcome === 'attacked' ? 'The queen covers that square' : 'Not a knight move',
          },
          700,
        );
        return;
      }

      const nextMoves = moves + 1;
      setMoves(nextMoves);
      setKnight(sq);
      if (outcome !== 'reached') return;

      if (targetIdx + 1 < tour.targets.length) {
        setTargetIdx(targetIdx + 1);
        showFlash({ square: sq, tone: 'correct', message: '' }, 250);
        return;
      }

      // Tour complete. Pointer timestamps share performance.now()'s timebase.
      const end = Number.isFinite(timeStamp) && timeStamp > 0 ? timeStamp : performance.now();
      const ms = Math.max(0, Math.round(end - startedAt.current));
      const run: Best = { ms, moves: nextMoves, mistakes };
      const newBest = best === null || ms < best.ms;
      if (newBest) {
        saveBest(run);
        setBest(run);
      }
      window.clearTimeout(flashTimer.current);
      setFlash(null);
      setPhase({ name: 'done', ms, moves: nextMoves, mistakes, newBest });
    },
    [phase.name, knight, tour, targetIdx, forbidden, moves, mistakes, best],
  );

  if (phase.name === 'intro') {
    return (
      <div className="kq">
        <button type="button" className="kq__back" onClick={onBack}>
          ← Back
        </button>
        <h2 className="kq__title">Knight vs queen</h2>
        <Board
          contents={{ [tour.queen]: '♛', [tour.start]: '♘' }}
          marks={{ [tour.start]: { tone: 'origin' } }}
          disabled
        />
        <div className="kq__body">
          <p>
            A classic board-vision workout. The black queen sits on{' '}
            <strong>{tour.queen}</strong>; your knight starts on{' '}
            <strong>{tour.start}</strong>.
          </p>
          <p>
            Visit every square the queen does <strong>not</strong> attack, one at
            a time, in reading order: along the top rank from right to left, then
            the next rank down, and so on. Find the shortest route each time, and
            never land on a square the queen covers.
          </p>
          <p className="kq__aside">
            {tour.targets.length} squares. The shortest possible tour is{' '}
            {tour.optimalMoves} moves.
            {best && (
              <>
                {' '}
                Your best: {seconds(best.ms)}, {best.moves} moves.
              </>
            )}
          </p>
          <label className="kq__toggle">
            <input
              type="checkbox"
              checked={showTarget}
              onChange={(e) => setShowTarget(e.target.checked)}
            />
            Ring the next square on the board
            <span className="kq__hint">Off: you get its name only. Harder, and better coordinate practice.</span>
          </label>
        </div>
        <button type="button" className="session__submit" onClick={start}>
          Start
        </button>
      </div>
    );
  }

  if (phase.name === 'done') {
    const extra = phase.moves - tour.optimalMoves;
    return (
      <div className="kq">
        <h2 className="kq__title">{phase.newBest ? 'New best!' : 'Tour complete'}</h2>
        <ul className="kq__results">
          <li>
            <strong>{seconds(phase.ms)}</strong> total
          </li>
          <li>
            <strong>{phase.moves}</strong> moves —{' '}
            {extra === 0 ? 'the shortest possible tour' : `${extra} more than the shortest (${tour.optimalMoves})`}
          </li>
          <li>
            <strong>{phase.mistakes}</strong>{' '}
            {phase.mistakes === 1 ? 'mistake' : 'mistakes'} (attacked squares or non-knight moves)
          </li>
          {best && !phase.newBest && <li>Best: {seconds(best.ms)}</li>}
        </ul>
        <button type="button" className="session__submit" onClick={start}>
          Again
        </button>
        <button type="button" className="kq__back kq__back--center" onClick={onBack}>
          Done
        </button>
      </div>
    );
  }

  const target = tour.targets[targetIdx];
  const marks: Record<Square, SquareMark> = {};
  if (showTarget) marks[target] = { tone: 'target' };
  marks[knight] = { tone: 'origin' };
  if (flash) marks[flash.square] = { tone: flash.tone };

  return (
    <div className="session">
      <header className="session__bar">
        <button type="button" className="session__quit" onClick={() => setPhase({ name: 'intro' })}>
          Stop
        </button>
        <span className="session__count">
          {targetIdx + 1} / {tour.targets.length}
        </span>
      </header>

      <p className="session__instruction">Next safe square — take the shortest route.</p>
      <div className="session__stimulus">→ {target}</div>

      <Board
        contents={{ [tour.queen]: '♛', [knight]: '♘' }}
        marks={marks}
        onSquareTap={tap}
      />

      <div className={`session__verdict ${flash?.message ? 'session__verdict--shown' : ''}`}>
        {flash?.message || ' '}
      </div>
    </div>
  );
}
