import { useEffect, useState } from 'react';
import { FILES, RANKS } from '../lib/board';
import './CoordKeypad.css';

export type CoordKeypadProps = {
  /** Called with the assembled square once both halves are chosen. */
  onSubmit: (square: string, timeStamp: number) => void;
  disabled?: boolean;
  /** Bumping this clears any half-entered answer. */
  resetKey: unknown;
};

/**
 * Two fixed rows — files a-h, ranks 1-8 — never a text field.
 *
 * The mobile keyboard is banned for answer entry: it costs roughly 800 ms of
 * motor latency, covers half the viewport and reflows the layout, which corrupts
 * the very measurement this app is built on. Button positions never move, so
 * muscle memory forms and the motor component of latency stays constant.
 */
export default function CoordKeypad({ onSubmit, disabled, resetKey }: CoordKeypadProps) {
  const [file, setFile] = useState<string | null>(null);

  useEffect(() => {
    setFile(null);
  }, [resetKey]);

  return (
    <div className="keypad">
      <div className="keypad__preview" aria-live="off">
        {file ?? ' '}
      </div>
      <div className="keypad__row">
        {FILES.map((f) => (
          <button
            key={f}
            type="button"
            className={`keypad__key ${file === f ? 'keypad__key--active' : ''}`}
            disabled={disabled}
            onPointerDown={() => setFile(f)}
          >
            {f}
          </button>
        ))}
      </div>
      <div className="keypad__row">
        {RANKS.map((r) => (
          <button
            key={r}
            type="button"
            className="keypad__key"
            // Ranks stay inert until a file is chosen, so a stray tap cannot
            // submit a half-formed answer.
            disabled={disabled || file === null}
            onPointerDown={(e) => {
              if (file) onSubmit(file + r, e.timeStamp);
            }}
          >
            {r}
          </button>
        ))}
      </div>
    </div>
  );
}
