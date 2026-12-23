import { memo, useMemo } from 'react';
import { ALL_SQUARES, isLightSquare, type Square } from '../lib/board';
import './Board.css';

export type SquareMark = {
  /** Tailwind-free: a raw colour for the overlay dot/ring on this square. */
  tone: 'correct' | 'wrong' | 'missed' | 'target' | 'origin' | 'hint' | 'selected';
  label?: string;
};

/**
 * Outline glyphs (♔♕♖♗♘♙) are hairlines that vanish on a dark square. White
 * pieces are drawn as the solid glyph instead, filled white with a dark
 * outline, so both colours read on both square colours.
 */
function pieceGlyph(text: string): { glyph: string; white: boolean } {
  const code = text.codePointAt(0) ?? 0;
  if (text.length === 1 && code >= 0x2654 && code <= 0x2659) {
    return { glyph: String.fromCodePoint(code + 6), white: true };
  }
  return { glyph: text, white: false };
}

export type BoardProps = {
  /** false hides the piece/coordinate layer entirely — the blindfold state. */
  showCoordinates?: boolean;
  orientation?: 'white' | 'black';
  /** Squares to highlight, keyed by square name. */
  marks?: Record<Square, SquareMark>;
  /** Text to render inside a square (piece glyph, number, letter). */
  contents?: Record<Square, string>;
  /**
   * `timeStamp` comes straight from the pointer event. Latency must be measured
   * from that, never from a clock read inside the handler.
   */
  onSquareTap?: (square: Square, timeStamp: number) => void;
  /** Disables interaction and dims the board, e.g. while showing feedback. */
  disabled?: boolean;
  /** Renders the board with no square colours at all — hardest recall mode. */
  blankColours?: boolean;
  /**
   * Whether the accessibility tree may name squares. Defaults to whatever is
   * visually available: if coordinates are hidden, exposing `aria-label="e4"`
   * would hand the answer to any screen reader or accessibility inspector, which
   * is exactly the leak this app exists to train against. Opt in explicitly.
   */
  revealNames?: boolean;
};

function Board({
  showCoordinates = false,
  orientation = 'white',
  marks,
  contents,
  onSquareTap,
  disabled = false,
  blankColours = false,
  revealNames,
}: BoardProps) {
  const namesVisible = revealNames ?? showCoordinates;
  // Render order is top-left to bottom-right on screen: rank 8 down to rank 1,
  // a-file to h-file, for white's view. Black's view is the exact reverse.
  const squares = useMemo(() => {
    const whiteView: Square[] = [];
    for (let rank = 7; rank >= 0; rank--) {
      for (let file = 0; file < 8; file++) {
        whiteView.push(ALL_SQUARES[rank * 8 + file]);
      }
    }
    return orientation === 'white' ? whiteView : whiteView.reverse();
  }, [orientation]);

  return (
    <div
      className={`board ${disabled ? 'board--disabled' : ''}`}
      role="grid"
      aria-label="Chess board"
    >
      {squares.map((sq, i) => {
        const mark = marks?.[sq];
        const light = isLightSquare(sq);
        return (
          <button
            key={sq}
            type="button"
            role="gridcell"
            // Positional index only when names are hidden — never the square name.
            aria-label={namesVisible ? sq : `square ${i + 1}`}
            disabled={disabled}
            className={[
              'board__square',
              blankColours ? 'board__square--blank' : light ? 'board__square--light' : 'board__square--dark',
              mark ? `board__square--marked board__square--${mark.tone}` : '',
              contents?.[sq] ? 'board__square--occupied' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onPointerDown={onSquareTap ? (e) => onSquareTap(sq, e.timeStamp) : undefined}
          >
            {showCoordinates && <span className="board__coord">{sq}</span>}
            {contents?.[sq] && <PieceContent text={contents[sq]} />}
            {mark?.label && <span className="board__mark-label">{mark.label}</span>}
          </button>
        );
      })}
    </div>
  );
}

function PieceContent({ text }: { text: string }) {
  const { glyph, white } = pieceGlyph(text);
  return (
    <span className={`board__content ${white ? 'board__content--white' : ''}`}>{glyph}</span>
  );
}

export default memo(Board);
