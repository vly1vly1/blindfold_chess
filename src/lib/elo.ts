/**
 * Fluency scheduler: Elo + Signed Residual Time.
 *
 * This is deliberately NOT a spaced-repetition/forgetting model. For Stages 1-5
 * the objective is *speeding up* retrieval of facts already known, not avoiding
 * forgetting — so items are re-presented well before any forgetting threshold,
 * chosen to sit at a target success probability rather than at a due date.
 *
 * The scoring rule is the important part. Raw accuracy is useless on binary
 * questions ("light or dark?") because guessing scores 50%. Signed Residual Time
 * folds speed into the outcome:
 *
 *   S = (2x - 1) * (D - min(t, D)) / D      x in {0,1}, t = latency, D = deadline
 *   w = (S + 1) / 2                          in [0, 1]
 *
 * A fast correct answer scores w=1. A fast WRONG answer scores w=0 — maximally
 * punished, which is what kills the guessing exploit. Any slow answer of either
 * kind converges to w=0.5, i.e. uninformative, which is the honest reading of
 * "they got there eventually".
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
 * NOTE ON CALIBRATION: because the outcome `w` is speed-compressed rather than a
 * raw 0/1, the Elo fixed point for an item is `P = E[w]`, not `P = accuracy`.
 * For an item answered with true accuracy `a` at latency `t` with deadline `D`:
 *
 *   u    = (2D - t) / 2D
 *   E[w] = a*u + (1 - a)*(1 - u)
 *
 * So a perfect, fast learner converges to P ~= 0.925 rather than 1.0, and
 * targeting P = 0.80 selects items whose true accuracy is ~0.85 at typical
 * speed. P remains strictly monotone in true accuracy, so selection still orders
 * items correctly — but P is a tuning knob in SRT units, NOT a literal
 * probability of a correct answer. Do not read it as one in the UI.
 */
export const TARGET_P = 0.8;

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

/**
 * Signed Residual Time in [-1, 1]. Latency is clamped to the deadline, so an
 * answer that arrives after the deadline scores 0 regardless of correctness.
 */
export function srt(correct: boolean, latencyMs: number, deadlineMs: number): number {
  if (deadlineMs <= 0) return correct ? 1 : -1;
  const t = Math.max(0, Math.min(latencyMs, deadlineMs));
  return (correct ? 1 : -1) * ((deadlineMs - t) / deadlineMs);
}

/** SRT mapped to the [0, 1] outcome the Elo update expects. */
export function srtWeight(correct: boolean, latencyMs: number, deadlineMs: number): number {
  return (srt(correct, latencyMs, deadlineMs) + 1) / 2;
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
  const w = srtWeight(outcome.correct, outcome.latencyMs, outcome.deadlineMs);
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

  const distance = (c: Candidate) =>
    Math.abs(pCorrect(ability.theta, c.difficulty.delta) - target);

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

  const weights = usable.map((c) => Math.exp(-((distance(c) / spread) ** 2) / 2));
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
