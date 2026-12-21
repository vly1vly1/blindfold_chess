import { describe, expect, it } from 'vitest';
import {
  MASTERY,
  REFERENCE_TAP_MS,
  composeSession,
  currentStage,
  effectiveDeadline,
  isMastered,
  motorTaps,
  stageDrills,
} from './composer';
import { DRILLS, type DrillId } from './drills';
import type { ItemStat, StatMap } from './stats';
import { emptyProfile, type Profile } from './storage';

/** A stat that clears every gate: seen, accurate, and fast. */
function fluentStat(id: string, ms: number): ItemStat {
  return {
    id,
    attempts: 8,
    correct: 8,
    recentLatencies: Array.from({ length: 8 }, () => ms),
    streak: 8,
    lastSeenAt: 1,
  };
}

/** Profile calibrated at the reference floor with the given drills mastered. */
function profileWith(mastered: DrillId[], overrides: Partial<Profile> = {}): Profile {
  const profile: Profile = {
    ...emptyProfile(0),
    motorBaselineMs: REFERENCE_TAP_MS,
    ...overrides,
  };
  for (const id of mastered) {
    const drill = DRILLS[id];
    const fast = Math.round(effectiveDeadline(drill, profile.motorBaselineMs) * 0.5);
    const stats: StatMap = {};
    for (const item of drill.items) stats[item] = fluentStat(item, fast);
    profile.stats[id] = stats;
  }
  return profile;
}

const DAY = 86_400_000;

describe('motorTaps', () => {
  it('counts the motor cost of each input mode', () => {
    expect(motorTaps(DRILLS['find-white'])).toBe(1);
    expect(motorTaps(DRILLS.colour)).toBe(1);
    expect(motorTaps(DRILLS['name-white'])).toBe(2);
    expect(motorTaps(DRILLS['diag-step'])).toBe(2);
    expect(motorTaps(DRILLS['knight-white'])).toBe(6);
    expect(motorTaps(DRILLS['bishop-sight'])).toBe(10); // declared: bigger sets
    expect(motorTaps(DRILLS['knight-route'])).toBe(1); // one choice button
  });
});

describe('effectiveDeadline', () => {
  it('is the raw deadline before calibration and at the reference floor', () => {
    expect(effectiveDeadline(DRILLS['find-white'], null)).toBe(1500);
    expect(effectiveDeadline(DRILLS['find-white'], REFERENCE_TAP_MS)).toBe(1500);
  });

  it('shifts by the baseline difference, per tap', () => {
    expect(effectiveDeadline(DRILLS['find-white'], 650)).toBe(1700);
    expect(effectiveDeadline(DRILLS['name-white'], 650)).toBe(2400);
    expect(effectiveDeadline(DRILLS['knight-white'], 650)).toBe(9200);
  });

  it('clamps the per-tap adjustment both ways', () => {
    // A 250ms floor would earn -200/tap; clamped to -150.
    expect(effectiveDeadline(DRILLS['find-white'], 250)).toBe(1350);
    // A 2s floor would earn +1550/tap; clamped to +400.
    expect(effectiveDeadline(DRILLS['find-white'], 2000)).toBe(1900);
  });
});

describe('isMastered', () => {
  it('is false on an empty profile', () => {
    expect(isMastered(profileWith([]), 'find-white')).toBe(false);
  });

  it('is true once seen, fluent, and accurate', () => {
    expect(isMastered(profileWith(['find-white']), 'find-white')).toBe(true);
  });

  it('rejects accurate-but-slow', () => {
    const p = profileWith([]);
    const drill = DRILLS['find-white'];
    const slow = effectiveDeadline(drill, p.motorBaselineMs) * 2;
    const stats: StatMap = {};
    for (const item of drill.items) stats[item] = fluentStat(item, slow);
    p.stats['find-white'] = stats;
    expect(isMastered(p, 'find-white')).toBe(false);
  });

  it('publishes its thresholds', () => {
    expect(MASTERY.minSeenFraction).toBeGreaterThan(0.8);
    expect(MASTERY.minAccuracy).toBeGreaterThan(0.9);
  });
});

describe('currentStage', () => {
  const STAGE_1: DrillId[] = ['find-white', 'name-white', 'find-black', 'name-black'];

  it('starts at stage 1', () => {
    expect(currentStage(profileWith([]))).toBe(1);
  });

  it('stays at 1 until every stage-1 drill is mastered', () => {
    expect(currentStage(profileWith(['find-white', 'name-white']))).toBe(1);
  });

  it('advances stage by stage', () => {
    expect(currentStage(profileWith(STAGE_1))).toBe(2);
    expect(currentStage(profileWith([...STAGE_1, 'colour']))).toBe(3);
  });

  it('reaches the routes stage after single-piece geometry', () => {
    const upTo4 = [1, 2, 3, 4].flatMap((s) => stageDrills(s).map((d) => d.id));
    expect(currentStage(profileWith(upTo4))).toBe(5);
  });

  it('runs past the last built stage when everything is mastered', () => {
    const all = [1, 2, 3, 4, 5].flatMap((s) => stageDrills(s).map((d) => d.id));
    expect(currentStage(profileWith(all))).toBe(6);
  });
});

describe('composeSession', () => {
  const STAGE_1: DrillId[] = ['find-white', 'name-white', 'find-black', 'name-black'];

  it('gives a fresh learner motor warm-up, names core, knight bridge', () => {
    const plan = composeSession(profileWith([]), 0);
    expect(plan.blocks.map((b) => b.role)).toEqual(['warm-up', 'core', 'bridge']);
    expect(plan.blocks[0].drillId).toBe('motor-cal');
    expect(plan.blocks[0].trialCount).toBe(10);
    expect(DRILLS[plan.blocks[1].drillId].stage).toBe(1);
    expect(plan.blocks[2]).toEqual({ role: 'bridge', drillId: 'knight-white', trialCount: 4 });
    expect(plan.estimatedMinutes).toBeGreaterThanOrEqual(1);
  });

  it('sizes the core from the time budget, within sanity rails', () => {
    const plan = composeSession(profileWith([]), 0);
    expect(plan.blocks[1].trialCount).toBeLessThanOrEqual(150);
    expect(plan.blocks[1].trialCount).toBeGreaterThanOrEqual(12);
    // The budget must actually bind: the core carries its time cap so the
    // runner can end the block near 8 minutes whatever the trial count.
    expect(plan.blocks[1].maxSeconds).toBe(480);
    expect(plan.blocks[0].maxSeconds).toBeUndefined(); // fixed 10-trial motor warm-up
    expect(plan.blocks[2].maxSeconds).toBeUndefined();
  });

  it('warms up on a mastered drill once one exists', () => {
    const plan = composeSession(profileWith(['find-white']), 0);
    expect(plan.blocks[0].drillId).toBe('find-white');
    expect(plan.blocks[0].trialCount).toBeLessThanOrEqual(40);
    expect(plan.blocks[0].maxSeconds).toBe(120);
    // Core is still stage 1 — the other name drills are unmastered.
    expect(DRILLS[plan.blocks[1].drillId].stage).toBe(1);
    expect(plan.blocks[1].drillId).not.toBe('find-white');
  });

  it('rotates the warm-up drill daily', () => {
    const p = profileWith([...STAGE_1, 'colour']);
    const drills = new Set<DrillId>();
    for (let day = 0; day < 5; day++) {
      drills.add(composeSession(p, day * DAY).blocks[0].drillId);
    }
    expect(drills.size).toBeGreaterThan(1);
  });

  it('moves the core to stage 3 when stages 1-2 are mastered', () => {
    const plan = composeSession(profileWith([...STAGE_1, 'colour']), 0);
    expect(DRILLS[plan.blocks[1].drillId].stage).toBe(3);
    expect(plan.blocks[2].drillId).toBe('knight-white');
  });

  it('switches the bridge off the knight when the knight IS the core', () => {
    const stage123 = [...STAGE_1, 'colour', 'diag-step', 'same-diag', 'diag-end'] as DrillId[];
    const plan = composeSession(profileWith(stage123), 0);
    expect(DRILLS[plan.blocks[1].drillId].stage).toBe(4);
    expect(plan.blocks[2].drillId).toBe('same-diag');
  });

  it('respects a heavy drill trial cap in the core', () => {
    const stage123 = [...STAGE_1, 'colour', 'diag-step', 'same-diag', 'diag-end'] as DrillId[];
    const plan = composeSession(profileWith(stage123), 0);
    expect(plan.blocks[1].trialCount).toBeLessThanOrEqual(24);
  });

  it('puts the knight bridge back once routes are the core', () => {
    const upTo4 = [1, 2, 3, 4].flatMap((s) => stageDrills(s).map((d) => d.id));
    const plan = composeSession(profileWith(upTo4), 0);
    expect(DRILLS[plan.blocks[1].drillId].stage).toBe(5);
    expect(plan.blocks[2].drillId).toBe('knight-white');
  });

  it('keeps drilling the last stage after everything is mastered', () => {
    const all = [1, 2, 3, 4, 5, 6].flatMap((s) => stageDrills(s).map((d) => d.id));
    const plan = composeSession(profileWith(all), 0);
    expect(DRILLS[plan.blocks[1].drillId].stage).toBe(6);
  });

  it('moves on to reading moves once the board geometry is mastered', () => {
    const all = [1, 2, 3, 4, 5].flatMap((s) => stageDrills(s).map((d) => d.id));
    const plan = composeSession(profileWith(all), 0);
    expect(['notation-white', 'notation-black']).toContain(plan.blocks[1].drillId);
  });

  it('never repeats a drill within a session, on any day', () => {
    // The warm-up rotates daily, so a single day proves nothing: an earlier
    // version opened and closed on knight sight every 11-13 days.
    const up = (n: number) =>
      Array.from({ length: n }, (_, i) => i + 1).flatMap((s) => stageDrills(s).map((d) => d.id));
    const profiles: DrillId[][] = [
      up(3),
      [...up(3), 'knight-white'],
      [...up(3), 'knight-white', 'knight-black'],
      up(4),
      up(5),
      up(6),
    ];
    for (const mastered of profiles) {
      const p = profileWith(mastered);
      for (let day = 0; day < 60; day++) {
        const ids = composeSession(p, day * DAY).blocks.map((b) => b.drillId);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });

  it('breaks core ties toward the drill with fewest attempts', () => {
    // find-white heavily attempted but not fluent; its stage-1 siblings
    // untouched. The core must rotate to fresh material, not regrind.
    const p = profileWith([]);
    p.stats['find-white'] = Object.fromEntries(
      DRILLS['find-white'].items.map((sq) => [
        sq,
        { id: sq, attempts: 10, correct: 5, recentLatencies: [5000], streak: 0, lastSeenAt: 1 },
      ]),
    );
    const plan = composeSession(p, 0);
    expect(plan.blocks[1].drillId).toBe('name-white');
  });

  it('assumes a cold learner runs above the deadline when estimating', () => {
    // Fresh find-white: sized from 1.5x the deadline, not the deadline — the
    // early "~N min" card must not under-sell the session by half.
    const plan = composeSession(profileWith([]), 0);
    const spt = (1500 * 1.5 + 900) / 1000;
    expect(plan.blocks[1].trialCount).toBe(Math.min(150, Math.round(480 / spt)));
  });

  it('is deterministic for a given profile and day', () => {
    const p = profileWith(['find-white']);
    expect(composeSession(p, 1234)).toEqual(composeSession(p, 1234));
  });
});
