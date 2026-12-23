/**
 * The daily session composer: turns "which of ten drills should I tap?" into
 * one button. Composes the DESIGN.md session — warm-up, core, bridge — from
 * the profile's mastery data, entirely on-device and deterministically for a
 * given (profile, now).
 *
 * - WARM-UP: a drill you have already mastered, rotating daily across all of
 *   them. Doubles as spaced retrieval, low-load dehabituation, and a daily
 *   speed sample for drift detection.
 * - CORE: the least-mastered drill of the current stage, while fresh.
 * - BRIDGE: a few trials of something unmistakably chess (the knight), so a
 *   week of coordinate grinding still ends every day on "this is chess".
 */

import { DRILLS, type Drill, type DrillId } from './drills';
import type { LearnSet } from './learnSquares';
import { DEFAULT_GATE, summarise, type MasteryGate, type ProgressSummary } from './stats';
import type { Profile } from './storage';

// ---------------------------------------------------------------------------
// Baseline-scaled gates
// ---------------------------------------------------------------------------

/**
 * The population reference for a perceive-and-tap on a phone. The drills'
 * deadlineMs values were tuned assuming roughly this motor floor; a user whose
 * measured floor differs gets every gate shifted by the difference, per tap.
 */
export const REFERENCE_TAP_MS = 450;

/** Per-tap adjustment bounds: never reward slowness without limit. */
const TAP_ADJUST_MIN = -150;
const TAP_ADJUST_MAX = 400;

/** Average expected knight-set size (5.25) plus the Done tap, rounded. */
const MULTI_BOARD_TAPS = 6;

/** How many motor actions one answer costs, by input mode. */
export function motorTaps(drill: Drill): number {
  if (drill.motorTaps !== undefined) return drill.motorTaps;
  const input = drill.build(drill.items[0]).input;
  switch (input.kind) {
    case 'coord-keypad':
      return 2;
    case 'multi-board':
      return MULTI_BOARD_TAPS;
    default:
      return 1;
  }
}

/**
 * The drill's latency gate calibrated to this person: the literature constant
 * plus (their tap floor − the reference floor) for every tap the answer costs.
 * Falls back to the raw deadline until calibration has run.
 */
export function effectiveDeadline(drill: Drill, motorBaselineMs: number | null): number {
  if (motorBaselineMs === null) return drill.deadlineMs;
  const perTap = Math.max(
    TAP_ADJUST_MIN,
    Math.min(TAP_ADJUST_MAX, motorBaselineMs - REFERENCE_TAP_MS),
  );
  return drill.deadlineMs + Math.round(perTap * motorTaps(drill));
}

export function effectiveGate(drill: Drill, motorBaselineMs: number | null): MasteryGate {
  return { ...DEFAULT_GATE, maxMedianMs: effectiveDeadline(drill, motorBaselineMs) };
}

// ---------------------------------------------------------------------------
// Mastery
// ---------------------------------------------------------------------------

/**
 * A drill counts as mastered when nearly all of it has been met, most of it is
 * fluent at the calibrated gate, and accuracy is high. Deliberately below the
 * DESIGN stage-exit bars (≥95%): mastery here decides what to PRACTISE next,
 * and practice should move on a little before perfection does.
 */
export const MASTERY = {
  minSeenFraction: 0.9,
  minFluentFraction: 0.7,
  minAccuracy: 0.92,
};

export function drillSummary(profile: Profile, drillId: DrillId): ProgressSummary {
  const drill = DRILLS[drillId];
  return summarise(
    profile.stats[drillId] ?? {},
    drill.items,
    effectiveGate(drill, profile.motorBaselineMs),
  );
}

export function isMastered(profile: Profile, drillId: DrillId): boolean {
  const s = drillSummary(profile, drillId);
  return (
    s.seen / s.total >= MASTERY.minSeenFraction &&
    s.fluent / s.total >= MASTERY.minFluentFraction &&
    s.accuracy >= MASTERY.minAccuracy
  );
}

/** Trainable drills of a stage, in registry order. Stage 0 is calibration. */
export function stageDrills(stage: number): Drill[] {
  return Object.values(DRILLS).filter((d) => d.stage === stage && d.id !== 'motor-cal');
}

const STAGES = [1, 2, 3, 4, 5, 6];

/**
 * The lowest stage with an unmastered drill — where practice belongs today.
 * One past the last built stage when everything is mastered.
 */
export function currentStage(profile: Profile): number {
  for (const stage of STAGES) {
    if (stageDrills(stage).some((d) => !isMastered(profile, d.id))) return stage;
  }
  return STAGES[STAGES.length - 1] + 1;
}

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

export type BlockRole = 'warm-up' | 'core' | 'bridge';

export type SessionBlock = {
  role: BlockRole;
  /** The drill that names the block — instruction, feedback timing, label. */
  drillId: DrillId;
  /**
   * Mixed practice: every trial is drawn at random from one of these drills
   * (White and Black versions of the same exercise). Each answer is credited
   * to the drill that produced it, so mixed practice moves the same ratings,
   * heatmaps and mastery as practising either side alone.
   */
  mix?: readonly DrillId[];
  trialCount: number;
  /**
   * Wall-clock budget for the block. The runner ends the block once this is
   * overrun by 25%, so a learner much slower than the trial count assumed
   * still gets a session near the intended length, not a multiple of it.
   */
  maxSeconds?: number;
  /** Set by "Learn the squares": trials come from its own scheduler. */
  learn?: LearnSet;
};

export type SessionPlan = {
  blocks: SessionBlock[];
  /** Rough wall-clock estimate for the home screen, in minutes. */
  estimatedMinutes: number;
};

/** Time budgets from DESIGN.md's 12-minute session. */
const WARMUP_SECONDS = 120;
const CORE_SECONDS = 480;

/** Feedback flash + inter-trial transition, averaged. */
const TRIAL_OVERHEAD_MS = 900;

/**
 * With no history yet, a learner runs well above the deadline, not at it —
 * sizing counts and estimates from the raw deadline under-sold both.
 */
const COLD_START_FACTOR = 1.5;

/**
 * Count bounds are sanity rails; the time budgets are what actually size the
 * session (the runner also cuts a block at 125% of its budget). An early
 * version capped the core at 32 trials, which silently shrank the "12-minute"
 * session to ~3 minutes — the budget must be allowed to bind.
 */
const WARMUP_TRIALS_MIN = 6;
const WARMUP_TRIALS_MAX = 40;
const CORE_TRIALS_MIN = 12;
const CORE_TRIALS_MAX = 150;
const BRIDGE_TRIALS = 4;
/** Warm-up fallback before anything is mastered: a daily motor re-sample. */
const CALIBRATION_WARMUP_TRIALS = 10;

function secondsPerTrial(profile: Profile, drill: Drill): number {
  const median = drillSummary(profile, drill.id).overallMedianMs;
  const perAnswer = median ?? drill.deadlineMs * COLD_START_FACTOR;
  return (perAnswer + TRIAL_OVERHEAD_MS) / 1000;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/**
 * Least-mastered drill of the stage: lowest fluent fraction, ties broken by
 * fewest total attempts (freshest first), then registry order.
 */
function coreDrill(profile: Profile, stage: number): Drill {
  const scored = stageDrills(stage).map((d) => {
    const s = drillSummary(profile, d.id);
    const attempts = Object.values(profile.stats[d.id] ?? {}).reduce(
      (n, stat) => n + stat.attempts,
      0,
    );
    return { d, fluent: s.fluent / s.total, attempts };
  });
  return scored.reduce((best, x) =>
    x.fluent < best.fluent || (x.fluent === best.fluent && x.attempts < best.attempts)
      ? x
      : best,
  ).d;
}

export function composeSession(profile: Profile, now: number): SessionPlan {
  const stage = Math.min(currentStage(profile), STAGES[STAGES.length - 1]);
  const core = coreDrill(profile, stage);

  // The most chess-like drill built so far; once real positions exist this
  // becomes a position or tactic. Off the knight only when knight sight IS
  // the core, so the bridge never repeats it. Chosen before the warm-up so
  // the warm-up rotation can leave it out — otherwise every week or two the
  // session would open and close on the same drill.
  const bridgeId: DrillId =
    core.id === 'knight-white' || core.id === 'knight-black' ? 'same-diag' : 'knight-white';

  const mastered = STAGES.flatMap(stageDrills).filter(
    (d) => d.id !== core.id && d.id !== bridgeId && isMastered(profile, d.id),
  );
  const dayIndex = Math.floor(now / 86_400_000);

  const blocks: SessionBlock[] = [];

  if (mastered.length) {
    const warm = mastered[dayIndex % mastered.length];
    blocks.push({
      role: 'warm-up',
      drillId: warm.id,
      trialCount: clamp(
        Math.round(WARMUP_SECONDS / secondsPerTrial(profile, warm)),
        WARMUP_TRIALS_MIN,
        WARMUP_TRIALS_MAX,
      ),
      maxSeconds: WARMUP_SECONDS,
    });
  } else {
    // Nothing mastered yet: re-sample the motor floor instead. Cheap, easy,
    // and it gives the history a daily drift signal from day one.
    blocks.push({
      role: 'warm-up',
      drillId: 'motor-cal',
      trialCount: CALIBRATION_WARMUP_TRIALS,
    });
  }

  blocks.push({
    role: 'core',
    drillId: core.id,
    trialCount: clamp(
      Math.round(CORE_SECONDS / secondsPerTrial(profile, core)),
      CORE_TRIALS_MIN,
      core.trialsPerSession ?? CORE_TRIALS_MAX,
    ),
    maxSeconds: CORE_SECONDS,
  });

  if (bridgeId !== core.id) {
    blocks.push({ role: 'bridge', drillId: bridgeId, trialCount: BRIDGE_TRIALS });
  }

  const estimatedSeconds = blocks.reduce((sum, b) => {
    const t = b.trialCount * secondsPerTrial(profile, DRILLS[b.drillId]);
    // A time-budgeted block cannot run past 125% of its budget.
    return sum + Math.min(t, (b.maxSeconds ?? Infinity) * 1.25);
  }, 0);

  return { blocks, estimatedMinutes: Math.max(1, Math.round(estimatedSeconds / 60)) };
}
