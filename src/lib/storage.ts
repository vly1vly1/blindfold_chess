/**
 * Local-first persistence. Everything lives in localStorage: the whole profile is
 * a few KB even after months of drilling, there is no account system, and the app
 * must work offline on a phone. Nothing here throws — a browser in private mode
 * with storage disabled degrades to an in-memory session rather than a crash.
 */

import type { Ability, Difficulty } from './elo';
import type { StatMap } from './stats';

const STORAGE_KEY = 'blindfold-chess/profile/v1';
export const SCHEMA_VERSION = 1;

export type SessionRecord = {
  /** Epoch ms when the session ended. */
  at: number;
  drillId: string;
  answered: number;
  correct: number;
  medianMs: number | null;
};

export type DrillRatings = {
  ability: Ability;
  /** Per-item difficulty, keyed by itemId. */
  items: Record<string, Difficulty>;
  /** Outcome rule the ratings were built with; absent on the oldest ones. */
  scoring?: number;
};

export type Profile = {
  version: number;
  /** Per-drill item stats, keyed drillId -> itemId -> stat. */
  stats: Record<string, StatMap>;
  /** Per-drill Elo state, keyed by drillId. */
  ratings: Record<string, DrillRatings>;
  /** Highest stage unlocked, 0-indexed. */
  stage: number;
  /**
   * Motor baseline in ms from the Stage 0 calibration — the floor below which no
   * latency gate is meaningful for this person. Null until calibrated.
   */
  motorBaselineMs: number | null;
  /** Rolling history, newest last, capped. */
  history: SessionRecord[];
  createdAt: number;
  /**
   * "Learn the squares": when each square was first taught, in epoch ms.
   * Optional so a profile from before the mode existed is still valid.
   */
  taught?: Record<string, number>;
};

const HISTORY_CAP = 500;

export function emptyProfile(now: number): Profile {
  return {
    version: SCHEMA_VERSION,
    stats: {},
    ratings: {},
    stage: 0,
    motorBaselineMs: null,
    history: [],
    createdAt: now,
  };
}

function storage(): Storage | null {
  try {
    const s = globalThis.localStorage;
    // Safari in private mode exposes localStorage but throws on write.
    const probe = '__blindfold_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function loadProfile(now: number): Profile {
  const s = storage();
  if (!s) return emptyProfile(now);
  try {
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return emptyProfile(now);
    return migrate(JSON.parse(raw), now);
  } catch {
    // Corrupt payload — better to restart than to wedge the app forever.
    return emptyProfile(now);
  }
}

export function saveProfile(profile: Profile): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(STORAGE_KEY, JSON.stringify(profile));
    return true;
  } catch {
    return false; // Quota exceeded.
  }
}

export function clearProfile(): void {
  storage()?.removeItem(STORAGE_KEY);
}

/**
 * Coerce whatever came out of storage into a valid Profile. Future schema bumps
 * add cases here; unknown/newer versions fall back to a fresh profile rather than
 * risking corrupt state.
 */
function migrate(data: unknown, now: number): Profile {
  if (!isRecord(data)) return emptyProfile(now);

  const version = typeof data.version === 'number' ? data.version : 0;
  if (version > SCHEMA_VERSION) return emptyProfile(now);

  return {
    version: SCHEMA_VERSION,
    stats: isRecord(data.stats) ? (data.stats as Profile['stats']) : {},
    ratings: isRecord(data.ratings) ? (data.ratings as Profile['ratings']) : {},
    stage: typeof data.stage === 'number' && data.stage >= 0 ? Math.floor(data.stage) : 0,
    motorBaselineMs:
      typeof data.motorBaselineMs === 'number' && data.motorBaselineMs > 0
        ? data.motorBaselineMs
        : null,
    history: Array.isArray(data.history)
      ? (data.history as SessionRecord[]).slice(-HISTORY_CAP)
      : [],
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : now,
    ...(isRecord(data.taught) && {
      taught: Object.fromEntries(
        Object.entries(data.taught).filter(
          (e): e is [string, number] => /^[a-h][1-8]$/.test(e[0]) && typeof e[1] === 'number',
        ),
      ),
    }),
  };
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

export function appendSession(profile: Profile, record: SessionRecord): Profile {
  return { ...profile, history: [...profile.history, record].slice(-HISTORY_CAP) };
}

/** Distinct local calendar days on which at least one session was recorded. */
export function activeDays(profile: Profile): number {
  return new Set(profile.history.map((h) => new Date(h.at).toDateString())).size;
}

/**
 * Consecutive days ending today (or yesterday, so an unfinished today does not
 * read as a broken streak).
 */
export function currentStreak(profile: Profile, now: number): number {
  const days = new Set(profile.history.map((h) => new Date(h.at).toDateString()));
  if (!days.size) return 0;

  const DAY = 86_400_000;
  const today = new Date(now).toDateString();
  const yesterday = new Date(now - DAY).toDateString();
  if (!days.has(today) && !days.has(yesterday)) return 0;

  let streak = 0;
  let cursor = days.has(today) ? now : now - DAY;
  while (days.has(new Date(cursor).toDateString())) {
    streak++;
    cursor -= DAY;
  }
  return streak;
}
