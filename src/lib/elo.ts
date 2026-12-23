/**
 * Fluency scheduler: Elo with a speed-aware outcome.
 *
 * This is deliberately NOT a spaced-repetition/forgetting model. For Stages 1-5
 * the objective is *speeding up* retrieval of facts already known, not avoiding
 * forgetting — so items are re-presented well before any forgetting threshold,
 * chosen by success probability rather than by a due date.
 *
 * The scoring rule is the important part. Raw accuracy is useless on binary
 * questions ("light or dark?") because guessing scores 50%, so speed is folded
 * into the outcome, with t = latency, D = deadline and u = min(t / 4D, 1):
 *
 *   correct: w = 1 - u / 2     from 1 (instant) down to 0.5 (four deadlines)
 *   wrong:   w = u / 4         from 0 (instant) up to 0.25 (four deadlines)
 *
 * A fast wrong answer is the worst outcome, which kills the guessing exploit,
 * and a correct answer always beats a wrong one.
 *
 * The rule this replaced (Signed Residual Time) scored EVERY answer past the
 * deadline 0.5, right or wrong. A beginner taking 3-4 s against a 1.5 s
 * deadline therefore taught the scheduler nothing at all, and practice was
 * spread at random. Hence the horizon of four deadlines, and the gap between
 * right and wrong that never closes.
 */

export type Ability = {
  /** User skill on this drill family, in logits. */
  theta: number;
};

export type Difficulty = {
  /** Item difficulty in logits. */
  delta: number;
  /** Times this item has been rated — drives uncertainty decay. */
  n: number;
};

/**
 * Target success probability for item selection.
 *
 * NOTE ON CALIBRATION: the outcome `w` is speed-compressed rather than a raw
 * 0/1, so the Elo fixed point for an item is `P = E[w]` (see
 * `expectedOutcome`), not `P = accuracy`. A perfect learner answering right at
 * the deadline settles at 0.875, and 0.70 is a perfect one at 2.4 deadlines or
 * a prompt one who misses about a quarter: the squares worth practising.
 * (At 0.80 the selector preferred squares that were already nearly fluent.)
 * P is a tuning knob, NOT a literal probability of a correct answer. Do not
 * read it as one in the UI.
 */
export const TARGET_P = 0.7;

/** User learning rate. Constant: ability genuinely moves. */
const K_USER = 0.08;

export function newAbility(theta = 0): Ability {
  return { theta };
}

export function newDifficulty(delta = 0): Difficulty {
  return { delta, n: 0 };
}

export function pCorrect(theta: number, delta: number): number {
  return 1 / (1 + Math.exp(-(theta - delta)));
}

/** Latency, in deadlines, past which slower stops counting as worse. */
export const SLOW_HORIZON = 4;

/** Marks ratings built with this outcome rule; see `getRatings`. */
export const SCORING_VERSION = 2;

/** The [0, 1] outcome the Elo update expects. See the file header. */
export function outcomeScore(correct: boolean, latencyMs: number, deadlineMs: number): number {
  const u =
    deadlineMs > 0
      ? Math.max(0, Math.min(latencyMs / (SLOW_HORIZON * deadlineMs), 1))
      : 0;
  return correct ? 1 - u / 2 : u / 4;
}

/** Mean outcome for an item answered with this accuracy at this latency. */
export function expectedOutcome(accuracy: number, latencyMs: number, deadlineMs: number): number {
  return (
    accuracy * outcomeScore(true, latencyMs, deadlineMs) +
    (1 - accuracy) * outcomeScore(false, latencyMs, deadlineMs)
  );
}

/** The difficulty at which a learner of ability 0 scores `p` on average. */
export function difficultyFor(p: number, n: number): Difficulty {
  const q = Math.max(0.02, Math.min(0.98, p));
  return { delta: Math.log((1 - q) / q), n };
}

/**
 * Item difficulty is a stable property, so its learning rate decays with
 * observations (Pelanek): K_i = 0.6 / (1 + 0.05 n). User ability is not stable
 * and keeps a constant rate.
 */
export function itemLearningRate(n: number): number {
  return 0.6 / (1 + 0.05 * n);
}

export type RatingUpdate = { ability: Ability; difficulty: Difficulty };

export function updateRatings(
  ability: Ability,
  difficulty: Difficulty,
  outcome: { correct: boolean; latencyMs: number; deadlineMs: number },
): RatingUpdate {
  const w = outcomeScore(outcome.correct, outcome.latencyMs, outcome.deadlineMs);
  const p = pCorrect(ability.theta, difficulty.delta);
  const err = w - p;
  const ki = itemLearningRate(difficulty.n);

  return {
    ability: { theta: ability.theta + K_USER * err },
    // An item the user beats is easier than we thought: delta moves down.
    difficulty: { delta: difficulty.delta - ki * err, n: difficulty.n + 1 },
  };
}

export type Candidate = { id: string; difficulty: Difficulty };

/**
 * How tolerant selection is of items away from the target, in probability units.
 * Strict argmin selection is a trap: with ratings even slightly converged it
 * ping-pongs between the same two items for a whole session. Sampling from a
 * Gaussian kernel around the target keeps difficulty on point while spreading
 * practice across the pool.
 */
export const DEFAULT_SPREAD = 0.12;

/**
 * The kernel is wider on the hard side: items below the target are the slow
 * and shaky ones, and they are what practice is for. Items the learner has no
 * grip on still fade, so a session is never mostly failure.
 */
const HARD_SIDE_SPREAD = 3;

/**
 * Choose an item whose success probability sits near `targetP`, never repeating
 * the immediately preceding item.
 *
 * `spread` is the standard deviation of the selection kernel. Pass `spread: 0`
 * for deterministic argmin (ties broken by rng) — useful in tests, wrong in
 * production for the reason above.
 */
export function selectByTargetP(
  ability: Ability,
  candidates: readonly Candidate[],
  rng: () => number,
  options: { previousId?: string; targetP?: number; spread?: number } = {},
): string | null {
  const target = options.targetP ?? TARGET_P;
  const spread = options.spread ?? DEFAULT_SPREAD;
  const pool = candidates.filter((c) => c.id !== options.previousId);
  const usable = pool.length ? pool : candidates;
  if (!usable.length) return null;

  const offset = (c: Candidate) => pCorrect(ability.theta, c.difficulty.delta) - target;
  const distance = (c: Candidate) => Math.abs(offset(c));

  if (spread <= 0) {
    let best = Infinity;
    let ties: string[] = [];
    for (const c of usable) {
      const d = distance(c);
      // Group near-identical distances so convergent ratings still shuffle.
      if (d < best - 1e-9) {
        best = d;
        ties = [c.id];
      } else if (d <= best + 1e-9) {
        ties.push(c.id);
      }
    }
    return ties[Math.floor(rng() * ties.length)];
  }

  const weights = usable.map((c) => {
    const d = offset(c);
    return Math.exp(-((d / (d < 0 ? spread * HARD_SIDE_SPREAD : spread)) ** 2) / 2);
  });
  const total = weights.reduce((a, b) => a + b, 0);
  // Every weight underflowed (all items absurdly far from target) — fall back to
  // uniform rather than returning nothing.
  if (!(total > 0)) return usable[Math.floor(rng() * usable.length)].id;

  let target_ = rng() * total;
  for (let i = 0; i < usable.length; i++) {
    target_ -= weights[i];
    if (target_ <= 0) return usable[i].id;
  }
  return usable[usable.length - 1].id;
}
