import { useState } from 'react';
import Board from '../components/Board';
import { knightMoves, type Square } from '../lib/board';
import './Learn.css';

export type LearnKnightProps = {
  /** Straight into the first knight-sight drill. */
  onDone: () => void;
  onBack: () => void;
};

type Marks = Record<Square, { tone: 'target' | 'origin' | 'hint' }>;

function knightMarks(sq: Square): Marks {
  const marks: Marks = { [sq]: { tone: 'origin' } };
  for (const to of knightMoves(sq)) marks[to] = { tone: 'target' };
  return marks;
}

type Page = {
  title: string;
  body: React.ReactNode;
  board?: { marks: Marks; contents: Record<Square, string> };
};

const PAGES: Page[] = [
  {
    title: 'The knight is the blindfold bottleneck',
    body: (
      <>
        <p>
          Every other piece moves along lines you have already trained — files,
          ranks, diagonals. You can <em>trace</em> a bishop. The knight follows
          no line, so its landing squares cannot be traced; they have to be{' '}
          <strong>known</strong>.
        </p>
        <p>
          That is why blindfold games are lost to knights more than to any other
          piece. From f3 it reaches these eight squares — the goal is that
          "f3" lights all eight up in your head at once.
        </p>
      </>
    ),
    board: { marks: knightMarks('f3'), contents: { f3: '♞' } },
  },
  {
    title: 'Two checks you get for free',
    body: (
      <>
        <p>
          <strong>Colour:</strong> a knight always lands on the opposite colour.
          f3 is light, so all eight of its squares are dark. If a square you are
          about to pick is the same colour as the knight, it is wrong — no
          thinking required.
        </p>
        <p>
          <strong>Count:</strong> corners have exactly 2 and edge squares 3 or
          4. One step in from the edge still loses squares — 4 or 6: this d2
          looks central but reaches only 6. A knight has all 8 only in the
          middle 4×4 block. Know your number before you start tapping.
        </p>
      </>
    ),
    board: { marks: knightMarks('d2'), contents: { d2: '♞' } },
  },
  {
    title: 'The drill is all-or-nothing',
    body: (
      <>
        <p>
          You are shown something like <strong>♞ f3</strong>. The knight's home
          square is ringed in blue on the board. Tap every square it can reach —
          tap again to remove one — then hit <strong>Done</strong>.
        </p>
        <p>
          A missed square and an extra square are the same mistake, and one of
          either fails the whole trial. That is deliberate: in a game, "almost
          all of the knight's squares" is exactly how pieces get lost.
        </p>
        <p className="learn__aside">
          Recognising the pattern from Black's side is, as always, a separate
          skill with its own drill.
        </p>
      </>
    ),
  },
];

export default function LearnKnight({ onDone, onBack }: LearnKnightProps) {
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

      {page.board && (
        <Board
          orientation="white"
          showCoordinates
          revealNames
          marks={page.board.marks}
          contents={page.board.contents}
        />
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
          {last ? 'Try the knight' : 'Got it'}
        </button>
      </div>
    </div>
  );
}
