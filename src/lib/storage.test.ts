import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_VERSION,
  appendSession,
  activeDays,
  clearProfile,
  currentStreak,
  emptyProfile,
  loadProfile,
  saveProfile,
  type Profile,
  type SessionRecord,
} from './storage';

const KEY = 'blindfold-chess/profile/v1';
const DAY = 86_400_000;

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  throwOnWrite = false;

  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  setItem(k: string, v: string) {
    if (this.throwOnWrite) throw new DOMException('QuotaExceededError');
    this.map.set(k, v);
  }
}

let mem: MemoryStorage;

beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('localStorage', mem);
});

function session(at: number, over: Partial<SessionRecord> = {}): SessionRecord {
  return { at, drillId: 'square-colour', answered: 10, correct: 9, medianMs: 1200, ...over };
}

describe('load / save', () => {
  it('returns an empty profile when nothing is stored', () => {
    expect(loadProfile(500)).toEqual(emptyProfile(500));
    expect(loadProfile(500).version).toBe(SCHEMA_VERSION);
  });

  it('round-trips a profile', () => {
    const p: Profile = {
      ...emptyProfile(1),
      stage: 3,
      stats: { 'square-colour': { e4: { id: 'e4', attempts: 5, correct: 4, recentLatencies: [900], streak: 2, lastSeenAt: 77 } } },
    };
    expect(saveProfile(p)).toBe(true);
    expect(loadProfile(999)).toEqual(p);
  });

  it('clears', () => {
    saveProfile(emptyProfile(1));
    clearProfile();
    expect(mem.getItem(KEY)).toBeNull();
  });
});

describe('resilience', () => {
  it('survives corrupt JSON', () => {
    mem.setItem(KEY, '{not json');
    expect(loadProfile(42).createdAt).toBe(42);
  });

  it('survives a non-object payload', () => {
    mem.setItem(KEY, '"a string"');
    expect(loadProfile(42).stats).toEqual({});
  });

  it('discards a profile from a newer schema version', () => {
    mem.setItem(KEY, JSON.stringify({ version: SCHEMA_VERSION + 5, stage: 9 }));
    expect(loadProfile(42).stage).toBe(0);
  });

  it('repairs missing and malformed fields', () => {
    mem.setItem(KEY, JSON.stringify({ version: 1, stage: -4, history: 'nope' }));
    const p = loadProfile(42);
    expect(p.stage).toBe(0);
    expect(p.history).toEqual([]);
    expect(p.createdAt).toBe(42);
  });

  it('reports failure instead of throwing when the quota is blown', () => {
    mem.throwOnWrite = true;
    expect(saveProfile(emptyProfile(1))).toBe(false);
  });

  it('falls back to memory when localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadProfile(7).createdAt).toBe(7);
    expect(saveProfile(emptyProfile(7))).toBe(false);
  });
});

describe('history', () => {
  it('appends newest last', () => {
    let p = emptyProfile(0);
    p = appendSession(p, session(1));
    p = appendSession(p, session(2));
    expect(p.history.map((h) => h.at)).toEqual([1, 2]);
  });

  it('caps history at 500 entries, keeping the newest', () => {
    let p = emptyProfile(0);
    for (let i = 0; i < 600; i++) p = appendSession(p, session(i));
    expect(p.history).toHaveLength(500);
    expect(p.history[0].at).toBe(100);
    expect(p.history[499].at).toBe(599);
  });
});

describe('streaks', () => {
  // Anchor mid-afternoon so day arithmetic never straddles a boundary.
  const now = new Date('2026-07-21T15:00:00').getTime();

  it('is zero with no history', () => {
    expect(currentStreak(emptyProfile(now), now)).toBe(0);
  });

  it('counts consecutive days ending today', () => {
    let p = emptyProfile(now);
    for (const d of [0, 1, 2]) p = appendSession(p, session(now - d * DAY));
    expect(currentStreak(p, now)).toBe(3);
  });

  it('does not break the streak before today is over', () => {
    // Practised yesterday and the day before, nothing yet today.
    let p = emptyProfile(now);
    for (const d of [1, 2]) p = appendSession(p, session(now - d * DAY));
    expect(currentStreak(p, now)).toBe(2);
  });

  it('breaks after a fully missed day', () => {
    let p = emptyProfile(now);
    for (const d of [2, 3, 4]) p = appendSession(p, session(now - d * DAY));
    expect(currentStreak(p, now)).toBe(0);
  });

  it('counts several sessions in one day once', () => {
    let p = emptyProfile(now);
    p = appendSession(p, session(now));
    p = appendSession(p, session(now - 3600_000));
    expect(currentStreak(p, now)).toBe(1);
    expect(activeDays(p)).toBe(1);
  });

  it('counts distinct active days', () => {
    let p = emptyProfile(now);
    for (const d of [0, 1, 5, 9]) p = appendSession(p, session(now - d * DAY));
    expect(activeDays(p)).toBe(4);
  });
});

describe('taught squares', () => {
  it('survive a round trip, and junk entries are dropped', () => {
    saveProfile({ ...emptyProfile(1), taught: { a1: 5, z9: 5, b2: 'x' } as never });
    expect(loadProfile(2).taught).toEqual({ a1: 5 });
  });

  it('are absent from a profile saved before the mode existed', () => {
    saveProfile(emptyProfile(1));
    expect(loadProfile(2)).toEqual(emptyProfile(1));
  });
});
