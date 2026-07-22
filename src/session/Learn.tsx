import { useState } from 'react';
import Board from '../components/Board';
import type { Square } from '../lib/board';
import './Learn.css';

export type LearnProps = { onDone: () => void };

type Page = {
  title: string;
  body: React.ReactNode;
  board?: {
    orientation: 'white' | 'black';
    showCoordinates: boolean;
    marks?: Record<Square, { tone: 'target' | 'origin' | 'hint' }>;
  };
};

const PAGES: Page[] = [
  {
    title: 'The board has an address system',
    body: (
      <>
        <p>
          You already know how the pieces move. What you have never needed is a way
          to <em>name</em> the squares — and that is the whole bottleneck between
          you and blindfold chess.
        </p>
        <p>
          The 8 columns are called <strong>files</strong>, lettered <strong>a</strong> to{' '}
          <strong>h</strong>, left to right from White's side. The 8 rows are called{' '}
          <strong>ranks</strong>, numbered <strong>1</strong> to <strong>8</strong>,
          bottom to top.
        </p>
      </>
    ),
    board: { orientation: 'white', showCoordinates: true },
  },
  {
    title: 'A square is its file, then its rank',
    body: (
      <>
        <p>
          File letter first, rank number second. Always. The square where White's
          king starts is <strong>e1</strong> — e file, 1st rank.
        </p>
        <p>
          That is the entire naming rule. Everything else is making it fast enough
          that you never have to think about it.
        </p>
      </>
    ),
    board: {
      orientation: 'white',
      showCoordinates: true,
      marks: { e1: { tone: 'target' }, e4: { tone: 'origin' } },
    },
  },
  {
    title: 'Four corners to anchor everything',
    body: (
      <>
        <p>
          You will not memorise 64 squares as 64 separate facts. You will anchor
          them to landmarks and count from there.
        </p>
        <ul>
          <li>
            <strong>a1</strong> — White's bottom-left corner, and it is{' '}
            <strong>dark</strong>.
          </li>
          <li>
            <strong>h1</strong> — bottom-right, <strong>light</strong>.
          </li>
          <li>
            <strong>a8</strong> — top-left, <strong>light</strong>.
          </li>
          <li>
            <strong>h8</strong> — top-right, <strong>dark</strong>.
          </li>
        </ul>
        <p className="learn__aside">
          A useful cross-check: the white queen starts on <strong>d1</strong>, a
          light square. "Queen on her own colour."
        </p>
      </>
    ),
    board: {
      orientation: 'white',
      showCoordinates: true,
      marks: {
        a1: { tone: 'target' },
        h1: { tone: 'target' },
        a8: { tone: 'target' },
        h8: { tone: 'target' },
      },
    },
  },
  {
    title: 'a1 is a1 from both sides',
    body: (
      <>
        <p>
          This is the one that catches players with your background. You have spent
          thousands of games thinking in relative terms — "the square in front of my
          bishop". Square names are <strong>absolute</strong>.
        </p>
        <p>
          When you play Black the board flips on screen, but the names do not move
          with it. a1 is still a1 — it is just now in the <em>top-right</em> from
          where you are sitting.
        </p>
        <p className="learn__aside">
          Recognising squares from Black's side is a separate skill that does not
          come free with the White version. It gets its own training later.
        </p>
      </>
    ),
    board: {
      orientation: 'black',
      showCoordinates: true,
      marks: { a1: { tone: 'target' } },
    },
  },
  {
    title: 'What comes next, honestly',
    body: (
      <>
        <p>
          First a quick tap-speed measurement, so every later target is calibrated
          to <em>you</em> rather than to a number from a textbook.
        </p>
        <p>
          Then the real work: the 64 square names, roughly 4 new ones per session.
          Expect about <strong>4 to 6 weeks</strong> before they are automatic. That
          is not slow — square naming is an arbitrary-label task, and your rating
          barely helps with it. Your chess strength starts paying off later, once
          the drills involve actual positions.
        </p>
        <p className="learn__aside">
          Full blindfold play is realistically 5–8 months away at 10–15 minutes a
          day. Anyone promising 8 weeks is selling something.
        </p>
      </>
    ),
  },
];

export default function Learn({ onDone }: LearnProps) {
  const [index, setIndex] = useState(0);
  const page = PAGES[index];
  const last = index === PAGES.length - 1;

  return (
    <div className="learn">
      <div className="learn__progress">
        {PAGES.map((_, i) => (
          <span
            key={i}
            className={`learn__dot ${i <= index ? 'learn__dot--on' : ''}`}
          />
        ))}
      </div>

      <h2 className="learn__title">{page.title}</h2>

      {page.board && (
        <Board
          orientation={page.board.orientation}
          showCoordinates={page.board.showCoordinates}
          revealNames
          marks={page.board.marks}
        />
      )}

      <div className="learn__body">{page.body}</div>

      <div className="learn__nav">
        {index > 0 && (
          <button
            type="button"
            className="learn__back"
            onPointerDown={() => setIndex(index - 1)}
          >
            Back
          </button>
        )}
        <button
          type="button"
          className="learn__next"
          onPointerDown={() => (last ? onDone() : setIndex(index + 1))}
        >
          {last ? 'Measure my tap speed' : 'Got it'}
        </button>
      </div>
    </div>
  );
}
