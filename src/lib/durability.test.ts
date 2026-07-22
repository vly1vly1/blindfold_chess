import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXPORT_VERSION,
  exportBackup,
  isInstalled,
  isIos,
  parseBackup,
  requestPersistence,
} from './durability';
import { appendSession, emptyProfile, type Profile } from './storage';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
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
    this.map.set(k, v);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

function populated(): Profile {
  let p = emptyProfile(1000);
  p = { ...p, motorBaselineMs: 340, stage: 1 };
  p = appendSession(p, {
    at: 2000,
    drillId: 'find-white',
    answered: 40,
    correct: 37,
    medianMs: 1180,
  });
  p.stats['find-white'] = {
    e4: { id: 'e4', attempts: 9, correct: 8, recentLatencies: [900, 1100], streak: 3, lastSeenAt: 2000 },
  };
  return p;
}

describe('backup round-trip', () => {
  it('restores a populated profile exactly', () => {
    const original = populated();
    const outcome = parseBackup(exportBackup(original, 5000), 6000);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.profile.motorBaselineMs).toBe(340);
    expect(outcome.profile.stats['find-white'].e4.recentLatencies).toEqual([900, 1100]);
    expect(outcome.profile.history).toHaveLength(1);
  });

  it('writes a self-describing envelope', () => {
    const parsed = JSON.parse(exportBackup(emptyProfile(1), 5000));
    expect(parsed.kind).toBe('blindfold-chess-backup');
    expect(parsed.exportVersion).toBe(EXPORT_VERSION);
    expect(parsed.exportedAt).toBe(5000);
  });
});

describe('backup rejection', () => {
  const cases: Array<[string, string]> = [
    ['not json at all', '{{{'],
    ['a bare array', '[1,2,3]'],
    ['null', 'null'],
    ['some other app’s export', JSON.stringify({ kind: 'anki-deck', profile: {} })],
    ['an envelope with no profile', JSON.stringify({ kind: 'blindfold-chess-backup', exportVersion: 1 })],
  ];

  for (const [label, text] of cases) {
    it(`rejects ${label} with a readable reason`, () => {
      const outcome = parseBackup(text, 1);
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.reason.length).toBeGreaterThan(10);
    });
  }

  it('refuses a backup from a newer app version', () => {
    const text = JSON.stringify({
      kind: 'blindfold-chess-backup',
      exportVersion: EXPORT_VERSION + 1,
      profile: emptyProfile(1),
    });
    const outcome = parseBackup(text, 1);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toMatch(/newer/i);
  });
});

describe('requestPersistence', () => {
  it('returns false when the API is missing', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestPersistence()).toBe(false);
  });

  it('does not re-prompt when already persisted', async () => {
    const persist = vi.fn();
    vi.stubGlobal('navigator', {
      storage: { persisted: async () => true, persist },
    });
    expect(await requestPersistence()).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it('requests persistence when not yet granted', async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', {
      storage: { persisted: async () => false, persist },
    });
    expect(await requestPersistence()).toBe(true);
    expect(persist).toHaveBeenCalledOnce();
  });

  it('swallows a throwing implementation', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        persisted: async () => false,
        persist: async () => {
          throw new Error('denied');
        },
      },
    });
    expect(await requestPersistence()).toBe(false);
  });
});

describe('platform detection', () => {
  it('detects iPhone', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', maxTouchPoints: 5 });
    expect(isIos()).toBe(true);
  });

  it('detects iPadOS masquerading as a Mac', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 });
    expect(isIos()).toBe(true);
  });

  it('does not mistake a real Mac for iOS', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 });
    expect(isIos()).toBe(false);
  });

  it('reads the iOS standalone flag', () => {
    vi.stubGlobal('navigator', { userAgent: 'iPhone', standalone: true });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(isInstalled()).toBe(true);
  });

  it('reads the display-mode media query', () => {
    vi.stubGlobal('navigator', { userAgent: 'Android' });
    vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q.includes('standalone') }) });
    expect(isInstalled()).toBe(true);
  });
});
