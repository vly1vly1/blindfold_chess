import { useState } from 'react';
import Board from '../components/Board';
import type { Square } from '../lib/board';
import './Session.css';

/**
 * Shows the day's new squares one at a time, name and place together, before
 * the round asks for them. Tapping the lit square moves on; there is nothing
 * to get wrong and nothing is timed.
 */
export default function ShowSquares({
  squares,
  onDone,
  onQuit,
}: {
  squares: readonly Square[];
  onDone: () => void;
  onQuit: () => void;
}) {
  const [index, setIndex] = useState(0);
  const square = squares[index];

  return (
    <div className="session">
      <header className="session__bar">
        <button type="button" className="session__quit" onClick={onQuit}>
          Stop
        </button>
        <span className="session__block">New square</span>
        <span className="session__count">
          {index + 1} / {squares.length}
        </span>
      </header>
      <p className="session__instruction">Say its name out loud, then tap it.</p>
      <div className="session__stimulus session__stimulus--white">
        <span className="session__name">{square}</span>
      </div>
      <Board
        marks={{ [square]: { tone: 'selected' } }}
        onSquareTap={(sq) => {
          if (sq !== square) return;
          if (index + 1 < squares.length) setIndex(index + 1);
          else onDone();
        }}
      />
      <p className="session__instruction">
        Look at where it sits: which edge or corner is close?
      </p>
    </div>
  );
}
