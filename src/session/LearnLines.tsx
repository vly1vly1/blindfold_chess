import { useState } from 'react';
import Board from '../components/Board';
import { fallingDiagonal, risingDiagonal, type Square } from '../lib/board';
import './Learn.css';

export type LearnLinesProps = {
  /** Straight into the first diagonal drill. */
  onDone: () => void;
  onBack: () => void;
};

type Marks = Record<Square, { tone: 'target' | 'origin' | 'hint' }>;

/**
 * Rings, never fills: page 1's whole point is "every square on this diagonal
 * is dark", and a filled highlight would paint over the very colours being
 * pointed at. Gold rings on the end squares, blue on the ones between.
 */
function diagonalMarks(squares: Square[]): Marks {
  const first = squares[0];
  const last = squares[squares.length - 1];
  return Object.fromEntries(
    squares.map((sq) => [sq, { tone: sq === first || sq === last ? 'target' : 'origin' }]),
  );
}

type Page = {
  title: string;
  body: React.ReactNode;
  marks?: Marks;
};

const PAGES: Page[] = [
  {
    title: "Diagonals are the bishop's roads",
    body: (
      <>
        <p>
          A <strong>diagonal</strong> is a chain of squares touching corner to
          corner. Lit up here is the longest one on the board: it starts at{' '}
          <strong>a1</strong> and ends at <strong>h8</strong>.
        </p>
        <p>
          Notice that every square on it is dark. A diagonal <em>never</em>{' '}
          changes colour — which is exactly why a bishop stays on one colour for
          the whole game.
        </p>
      </>
    ),
    marks: diagonalMarks(risingDiagonal('a1')),
  },
  {
    title: 'A diagonal is named by its two ends',
    body: (
      <>
        <p>
          They come in every length from 2 squares up to 8, and each is named by
          its end squares — this one is <strong>g1–a7</strong>.
        </p>
        <p>
          Two squares <em>share a diagonal</em> when a bishop could slide from
          one to the other in a single move on an empty board.
        </p>
        <p className="learn__aside">
          A pruning rule you already half-own from the colour drill: different
          colours → <strong>never</strong> on the same diagonal. Same colour →
          maybe. You still have to check.
        </p>
      </>
    ),
    marks: diagonalMarks(fallingDiagonal('e3')),
  },
  {
    title: 'The four arrows',
    body: (
      <>
        <p>
          The drills point you along a diagonal with an arrow, drawn with White
          at the bottom — each one aims at a corner: <strong>↗ h8</strong>,{' '}
          <strong>↖ a8</strong>, <strong>↘ h1</strong>, <strong>↙ a1</strong>.
        </p>
        <p>
          One step <strong>↗</strong> from <strong>e4</strong> is{' '}
          <strong>f5</strong>: next letter, next number. That is the whole trick —
          ↗ and ↘ go up the alphabet, ↖ and ↙ go down it; up-arrows raise the
          number, down-arrows lower it.
        </p>
      </>
    ),
    marks: { e4: { tone: 'origin' }, f5: { tone: 'target' } },
  },
  {
    title: 'Three drills, no board',
    body: (
      <>
        <p>
          <strong>Diagonal step</strong> — shown "e3 ↗", answer f4. Walking a
          diagonal one square at a time is the core of this stage.
        </p>
        <p>
          <strong>Same diagonal?</strong> — two squares, yes or no. This is
          bishop sight as a snap judgment.
        </p>
        <p>
          <strong>End of the diagonal</strong> — follow the arrow to the edge of
          the board and name the last square. Long-range sight.
        </p>
        <p className="learn__aside">
          None of them show a board. With a board on screen this would be
          looking, not knowing — and looking is the habit you are here to lose.
        </p>
      </>
    ),
  },
];

export default function LearnLines({ onDone, onBack }: LearnLinesProps) {
  const [index, setIndex] = useState(0);
  const page = PAGES[index];
  const last = index === PAGES.length - 1;

  return (
    <div className="learn">
      <div className="learn__progress">
        {PAGES.map((_, i) => (
          <span key={i} className={`learn__dot ${i <= index ? 'learn__dot--on' : ''}`} />
        ))}
      </div>

      <h2 className="learn__title">{page.title}</h2>

      {page.marks && (
        <Board orientation="white" showCoordinates revealNames marks={page.marks} />
      )}

      <div className="learn__body">{page.body}</div>

      <div className="learn__nav">
        <button
          type="button"
          className="learn__back"
          onPointerDown={() => (index === 0 ? onBack() : setIndex(index - 1))}
        >
          Back
        </button>
        <button
          type="button"
          className="learn__next"
          onPointerDown={() => (last ? onDone() : setIndex(index + 1))}
        >
          {last ? 'Try a step' : 'Got it'}
        </button>
      </div>
    </div>
  );
}
