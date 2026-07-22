/**
 * Storage durability.
 *
 * ENGINEERING TICKET #1. Safari's Intelligent Tracking Prevention deletes all
 * script-writable storage — localStorage, IndexedDB, Cache API — after 7 days of
 * Safari use without interaction on the site. For an app whose entire value is a
 * months-long latency history, that is a silent, total data loss.
 *
 * Three mitigations, needed together:
 *   1. `navigator.storage.persist()` — exempts the origin where granted.
 *   2. Home-Screen install — installed web apps are outside Safari's counter.
 *   3. JSON export/import — the backstop when the first two fail.
 */

import { emptyProfile, loadProfile, saveProfile, type Profile } from './storage';

/**
 * Ask the browser to make storage persistent. Safe to call repeatedly: once
 * granted it resolves true without re-prompting, and browsers without the API
 * simply report false.
 */
export async function requestPersistence(): Promise<boolean> {
  try {
    const storage = navigator.storage;
    if (!storage?.persist) return false;
    if (await storage.persisted?.()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

export async function isPersisted(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    return false;
  }
}

/** True when running as an installed PWA rather than a Safari tab. */
export function isInstalled(): boolean {
  try {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      // iOS predates the standard and exposes its own flag.
      (navigator as unknown as { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

export function isIos(): boolean {
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    // iPadOS reports as a Mac; the touch-point check disambiguates.
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  );
}

/**
 * True when the profile is at real risk of being wiped: an iOS browser tab, not
 * installed, without persistence granted. This is the condition that should
 * surface a backup prompt rather than a generic "install our app" nag.
 */
export async function isAtRisk(): Promise<boolean> {
  if (!isIos()) return false;
  if (isInstalled()) return false;
  return !(await isPersisted());
}

export const EXPORT_VERSION = 1;

export type Backup = {
  kind: 'blindfold-chess-backup';
  exportVersion: number;
  exportedAt: number;
  profile: Profile;
};

export function exportBackup(profile: Profile, now: number): string {
  const backup: Backup = {
    kind: 'blindfold-chess-backup',
    exportVersion: EXPORT_VERSION,
    exportedAt: now,
    profile,
  };
  return JSON.stringify(backup, null, 1);
}

export type ImportOutcome =
  | { ok: true; profile: Profile }
  | { ok: false; reason: string };

/**
 * Parse a backup. Deliberately strict about the envelope but tolerant about the
 * profile inside, which goes through the same migration path as stored data.
 */
export function parseBackup(text: string, now: number): ImportOutcome {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not valid JSON.' };
  }

  if (typeof data !== 'object' || data === null) {
    return { ok: false, reason: 'That file is not a backup.' };
  }
  const backup = data as Partial<Backup>;
  if (backup.kind !== 'blindfold-chess-backup') {
    return { ok: false, reason: 'That file is not a Blindfold backup.' };
  }
  if (typeof backup.exportVersion !== 'number' || backup.exportVersion > EXPORT_VERSION) {
    return { ok: false, reason: 'That backup came from a newer version of the app.' };
  }
  if (typeof backup.profile !== 'object' || backup.profile === null) {
    return { ok: false, reason: 'That backup has no profile in it.' };
  }

  // Round-trip through storage's migrate() so an old or partial profile is
  // repaired rather than trusted verbatim.
  const restored = saveProfile(backup.profile as Profile)
    ? loadProfile(now)
    : { ...emptyProfile(now), ...(backup.profile as Profile) };
  return { ok: true, profile: restored };
}

export function downloadBackup(profile: Profile, now: number): void {
  const blob = new Blob([exportBackup(profile, now)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date(now).toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `blindfold-backup-${stamp}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
