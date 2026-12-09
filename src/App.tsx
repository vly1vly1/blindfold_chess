import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Heatmap from './components/Heatmap';
import {
  downloadBackup,
  isAtRisk,
  parseBackup,
  requestPersistence,
} from './lib/durability';
import {
  composeSession,
  effectiveDeadline,
  type SessionBlock,
  type SessionPlan,
} from './lib/composer';
import { DRILLS, formatItem, type DrillId } from './lib/drills';
import { motorBaselineFrom, summariseSession, type TrialResult } from './lib/session';
import { DEFAULT_GATE, medianLatency, summarise, worstByAnchor } from './lib/stats';
import {
  appendSession,
  currentStreak,
  loadProfile,
  saveProfile,
  type Profile,
} from './lib/storage';
import Learn from './session/Learn';
import LearnKnight from './session/LearnKnight';
import LearnLines from './session/LearnLines';
import Session from './session/Session';
import './App.css';

/** Walkthroughs reachable from a home-screen section header. */
type LearnView = 'learn-lines' | 'learn-knight';

type View =
  | { name: 'home' }
  | { name: 'learn' }
  | { name: LearnView }
  | { name: 'drill'; plan: SessionBlock[] }
  | { name: 'report'; results: TrialResult[]; fatigued: boolean; calibrated: boolean }
  | { name: 'progress' };

/** A plain drill session is a one-block plan. */
function soloPlan(drillId: DrillId, trialCount: number): SessionBlock[] {
  return [{ role: 'core', drillId, trialCount }];
}

type ResultGroup = { drillId: DrillId; results: TrialResult[] };

/** Split a session's results into contiguous per-drill groups, in order. */
function groupByDrill(results: readonly TrialResult[]): ResultGroup[] {
  const groups: ResultGroup[] = [];
  for (const r of results) {
    const last = groups[groups.length - 1];
    if (last && last.drillId === r.drillId) last.results.push(r);
    else groups.push({ drillId: r.drillId, results: [r] });
  }
  return groups;
}

/** Trials per session, sized to land inside the 10-15 minute budget. */
const SESSION_TRIALS = 40;
const CALIBRATION_TRIALS = 20;

/** Heavier trial formats (multi-tap sets) declare a smaller session. */
function trialsFor(drillId: DrillId): number {
  return DRILLS[drillId].trialsPerSession ?? SESSION_TRIALS;
}

export default function App() {
  const [profile, setProfile] = useState<Profile>(() => loadProfile(Date.now()));
  const [view, setView] = useState<View>({ name: 'home' });
  const [atRisk, setAtRisk] = useState(false);

  const calibrated = profile.motorBaselineMs !== null;

  // Ask for durable storage as early as possible, and find out whether this
  // browser is one that will quietly delete months of progress.
  useEffect(() => {
    void requestPersistence().then(() => isAtRisk().then(setAtRisk));
  }, []);

  const finish = useCallback(
    (next: Profile, results: TrialResult[], fatigued: boolean, plan: SessionBlock[]) => {
      // One history record per block, so warm-up speed stays visible as its
      // own drift signal instead of blending into the core numbers.
      let updated = next;
      for (const group of groupByDrill(results)) {
        const summary = summariseSession(group.drillId, group.results);
        updated = appendSession(updated, {
          at: Date.now(),
          drillId: group.drillId,
          answered: summary.answered,
          correct: summary.correct,
          medianMs: summary.medianMs,
        });
      }

      // Only a deliberate calibration session moves the baseline that anchors
      // every gate — the daily warm-up's short motor-cal block is a drift
      // signal in history, never a gate change. A stopped-early calibration
      // still counts from 5 taps, so quitting at tap 12 cannot strand the
      // learner in an onboarding loop.
      const calibrating = plan.some((b) => b.drillId === 'motor-cal' && b.role === 'core');
      const calTrials = results.filter((r) => r.drillId === 'motor-cal').length;
      let calibrated = false;
      if (calibrating && calTrials >= 5) {
        const baseline = motorBaselineFrom(results);
        if (baseline !== null) {
          updated = { ...updated, motorBaselineMs: baseline, stage: Math.max(updated.stage, 1) };
          calibrated = true;
        }
      }

      // The single storage write for the whole session.
      saveProfile(updated);
      setProfile(updated);
      setView({ name: 'report', results, fatigued, calibrated });
    },
    [],
  );

  if (view.name === 'learn') {
    return (
      <Learn
        onDone={() =>
          setView({ name: 'drill', plan: soloPlan('motor-cal', CALIBRATION_TRIALS) })
        }
      />
    );
  }

  if (view.name === 'learn-lines') {
    return (
      <LearnLines
        onDone={() =>
          setView({ name: 'drill', plan: soloPlan('diag-step', trialsFor('diag-step')) })
        }
        onBack={() => setView({ name: 'home' })}
      />
    );
  }

  if (view.name === 'learn-knight') {
    return (
      <LearnKnight
        onDone={() =>
          setView({
            name: 'drill',
            plan: soloPlan('knight-white', trialsFor('knight-white')),
          })
        }
        onBack={() => setView({ name: 'home' })}
      />
    );
  }

  if (view.name === 'drill') {
    const plan = view.plan;
    return (
      <Session
        key={plan.map((b) => b.drillId).join('+')}
        plan={plan}
        profile={profile}
        onFinish={(next, results, fatigued) => finish(next, results, fatigued, plan)}
        onQuit={() => setView({ name: 'home' })}
      />
    );
  }

  if (view.name === 'report') {
    return (
      <Report
        results={view.results}
        fatigued={view.fatigued}
        calibrated={view.calibrated}
        onDone={() => setView({ name: 'home' })}
      />
    );
  }

  if (view.name === 'progress') {
    return (
      <Progress
        profile={profile}
        atRisk={atRisk}
        onRestore={(p) => {
          saveProfile(p);
          setProfile(p);
        }}
        onBack={() => setView({ name: 'home' })}
      />
    );
  }

  return (
    <Home
      profile={profile}
      calibrated={calibrated}
      onLearn={() => setView({ name: 'learn' })}
      onLearnView={(name) => setView({ name })}
      onDaily={(plan) => setView({ name: 'drill', plan: [...plan.blocks] })}
      onDrill={(drillId) =>
        setView({ name: 'drill', plan: soloPlan(drillId, trialsFor(drillId)) })
      }
      onProgress={() => setView({ name: 'progress' })}
    />
  );
}

const DAILY_LABELS: Record<SessionBlock['role'], string> = {
  'warm-up': 'Warm-up',
  core: 'Core',
  bridge: 'Bridge',
};

type DrillGroup = {
  title: string;
  /** Home-screen link to a walkthrough, shown beside the group title. */
  learn?: { label: string; view: LearnView };
  drills: { id: DrillId; title: string; subtitle: string }[];
};

const DRILL_GROUPS: DrillGroup[] = [
  {
    title: 'The squares',
    drills: [
      { id: 'find-white', title: 'Find the square', subtitle: "You're shown a name — tap it" },
      { id: 'name-white', title: 'Name the square', subtitle: 'A square is marked — name it' },
      { id: 'find-black', title: 'Find the square (Black)', subtitle: 'Same, from the other side' },
      { id: 'name-black', title: 'Name the square (Black)', subtitle: 'Name it from the other side' },
    ],
  },
  {
    title: 'Colour',
    drills: [
      { id: 'colour', title: 'Light or dark', subtitle: 'No board. Pure recall.' },
    ],
  },
  {
    title: 'Diagonals',
    learn: { label: "What's a diagonal?", view: 'learn-lines' },
    drills: [
      { id: 'diag-step', title: 'Diagonal step', subtitle: '"e3 ↗" — name the next square' },
      { id: 'same-diag', title: 'Same diagonal?', subtitle: 'Two squares — could a bishop slide between them?' },
      { id: 'diag-end', title: 'End of the diagonal', subtitle: 'Run the arrow off the board' },
    ],
  },
  {
    title: 'The knight',
    learn: { label: 'Why the knight?', view: 'learn-knight' },
    drills: [
      { id: 'knight-white', title: 'Knight sight', subtitle: 'Tap all its squares — no misses, no extras' },
      { id: 'knight-black', title: 'Knight sight (Black)', subtitle: 'Same, from the other side' },
    ],
  },
];

/** The first-run shortcuts: the two exercises that need no explanation. */
const QUICK_START: DrillGroup['drills'] = [
  {
    id: 'find-white',
    title: 'Find the square',
    subtitle: 'You see "h1" — tap it on an empty board',
  },
  { id: 'colour', title: 'Light or dark', subtitle: 'Name a square\'s colour without a board' },
];

function Home({
  profile,
  calibrated,
  onLearn,
  onLearnView,
  onDaily,
  onDrill,
  onProgress,
}: {
  profile: Profile;
  calibrated: boolean;
  onLearn: () => void;
  onLearnView: (view: LearnView) => void;
  onDaily: (plan: SessionPlan) => void;
  onDrill: (id: DrillId) => void;
  onProgress: () => void;
}) {
  const streak = useMemo(() => currentStreak(profile, Date.now()), [profile]);
  const plan = useMemo(
    () => (calibrated ? composeSession(profile, Date.now()) : null),
    [profile, calibrated],
  );
  const find = summarise(profile.stats['find-white'] ?? {}, DRILLS['find-white'].items, {
    ...DEFAULT_GATE,
    maxMedianMs: effectiveDeadline(DRILLS['find-white'], profile.motorBaselineMs),
  });

  if (!calibrated) {
    return (
      <div className="home">
        <h1 className="home__title">Blindfold</h1>
        <p className="home__lede">
          You know how the pieces move. Now you need to know where they are.
        </p>
        <button type="button" className="home__cta" onPointerDown={onLearn}>
          Start here
        </button>
        <p className="home__lede">
          A two-minute intro to square names, then a tap-speed check that unlocks
          the daily session.
        </p>

        {/* For someone who already knows the coordinates, or just wants to try
            the core exercise first: no intro, no calibration. Speed targets
            fall back to the uncalibrated defaults until they calibrate. */}
        <section className="home__section">
          <h2 className="home__sectionTitle">Or jump straight in</h2>
          <div className="home__drills">
            {QUICK_START.map((d) => (
              <DrillButton
                key={d.id}
                id={d.id}
                title={d.title}
                subtitle={d.subtitle}
                onDrill={onDrill}
              />
            ))}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="home">
      <h1 className="home__title">Blindfold</h1>

      <div className="home__stats">
        <Stat
          label="Median"
          value={find.overallMedianMs === null ? '—' : `${find.overallMedianMs} ms`}
        />
        <Stat label="Fluent" value={`${find.fluent} / 64`} />
        <Stat label="Streak" value={`${streak}d`} />
      </div>

      {plan && (
        <button type="button" className="home__daily" onPointerDown={() => onDaily(plan)}>
          <span className="home__dailyTitle">Today's session</span>
          <span className="home__dailySubtitle">
            ~{plan.estimatedMinutes} min ·{' '}
            {plan.blocks
              .map((b) => `${DAILY_LABELS[b.role]}: ${DRILLS[b.drillId].shortName}`)
              .join(' · ')}
          </span>
        </button>
      )}

      {DRILL_GROUPS.map((group) => (
        <section key={group.title} className="home__section">
          <div className="home__sectionHead">
            <h2 className="home__sectionTitle">{group.title}</h2>
            {group.learn && (
              <button
                type="button"
                className="home__sectionLink"
                onPointerDown={() => onLearnView(group.learn!.view)}
              >
                {group.learn.label}
              </button>
            )}
          </div>
          <div className="home__drills">
            {group.drills.map((d) => (
              <DrillButton
                key={d.id}
                id={d.id}
                title={d.title}
                subtitle={d.subtitle}
                onDrill={onDrill}
              />
            ))}
          </div>
        </section>
      ))}

      <div className="home__links">
        <button type="button" className="home__link" onPointerDown={onProgress}>
          Progress
        </button>
        <button type="button" className="home__link" onPointerDown={onLearn}>
          Review the basics
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="stat__value">{value}</div>
      <div className="stat__label">{label}</div>
    </div>
  );
}

function DrillButton({
  id,
  title,
  subtitle,
  onDrill,
}: {
  id: DrillId;
  title: string;
  subtitle: string;
  onDrill: (id: DrillId) => void;
}) {
  return (
    <button type="button" className="drill" onPointerDown={() => onDrill(id)}>
      <span className="drill__title">{title}</span>
      <span className="drill__subtitle">{subtitle}</span>
    </button>
  );
}

function Report({
  results,
  fatigued,
  calibrated,
  onDone,
}: {
  results: TrialResult[];
  fatigued: boolean;
  /** True only when this session actually set the motor baseline. */
  calibrated: boolean;
  onDone: () => void;
}) {
  const groups = useMemo(() => groupByDrill(results), [results]);
  // A daily session reports each block; the slowest-items list comes from the
  // largest block, which is the core.
  const main = groups.reduce(
    (best, g) => (g.results.length > best.results.length ? g : best),
    groups[0],
  );
  const summary = summariseSession(main.drillId, main.results);

  const worst = useMemo(() => {
    const byItem = new Map<string, number[]>();
    for (const r of main.results) {
      if (!r.correct) continue;
      byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r.latencyMs]);
    }
    return [...byItem.entries()]
      .map(([id, xs]) => ({ id, ms: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5);
  }, [main]);

  return (
    <div className="report">
      <h2 className="report__title">{calibrated ? 'Calibrated' : 'Session done'}</h2>

      {fatigued && (
        <p className="report__fatigue">
          Your speed dropped off toward the end — that is the right moment to stop.
          The session still counts.
        </p>
      )}

      {groups.length > 1 ? (
        <ul className="report__list">
          {groups.map((g) => {
            const s = summariseSession(g.drillId, g.results);
            return (
              <li key={g.drillId}>
                <strong>{DRILLS[g.drillId].name}</strong> — {s.answered} answered ·{' '}
                {Math.round(s.accuracy * 100)}%
                {s.medianMs !== null && <> · {s.medianMs} ms</>}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="home__stats">
          <Stat label="Answered" value={`${summary.answered}`} />
          <Stat label="Accuracy" value={`${Math.round(summary.accuracy * 100)}%`} />
          <Stat
            label="Median"
            value={summary.medianMs === null ? '—' : `${summary.medianMs} ms`}
          />
        </div>
      )}

      {calibrated ? (
        <p className="report__note">
          That is your tap-and-react floor. Every speed target from here is measured
          against it, so the app grades you against yourself rather than against a
          number from a textbook.
        </p>
      ) : (
        worst.length > 0 && (
          <>
            <h3 className="report__subtitle">
              {groups.length > 1
                ? `Slowest — ${DRILLS[main.drillId].name}`
                : 'Slowest this session'}
            </h3>
            <ul className="report__list">
              {worst.map((w) => (
                <li key={w.id}>
                  <strong>{formatItem(main.drillId, w.id)}</strong> — {w.ms} ms
                </li>
              ))}
            </ul>
          </>
        )
      )}

      <button type="button" className="home__cta" onPointerDown={onDone}>
        Done
      </button>
    </div>
  );
}

function Backup({
  profile,
  atRisk,
  onRestore,
}: {
  profile: Profile;
  atRisk: boolean;
  onRestore: (p: Profile) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  const restore = async (file: File) => {
    const outcome = parseBackup(await file.text(), Date.now());
    if (outcome.ok) {
      onRestore(outcome.profile);
      setMessage('Progress restored.');
    } else {
      setMessage(outcome.reason);
    }
  };

  return (
    <section className="backup">
      <h3 className="report__subtitle">Your data</h3>
      {atRisk && (
        <p className="backup__warn">
          You are running this in a Safari tab. iOS deletes site data after about
          a week of not opening it, which would wipe your history. Add this to
          your Home Screen — Share, then <strong>Add to Home Screen</strong> — and
          keep a backup file.
        </p>
      )}
      <p className="progress__note">
        Everything is stored on this device only. There is no account, and nothing
        is uploaded anywhere.
      </p>
      <div className="backup__row">
        <button
          type="button"
          className="progress__tab"
          onPointerDown={() => downloadBackup(profile, Date.now())}
        >
          Export backup
        </button>
        <button
          type="button"
          className="progress__tab"
          onPointerDown={() => fileInput.current?.click()}
        >
          Restore
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void restore(file);
          e.target.value = '';
        }}
      />
      {message && <p className="progress__note">{message}</p>}
    </section>
  );
}

function Progress({
  profile,
  atRisk,
  onRestore,
  onBack,
}: {
  profile: Profile;
  atRisk: boolean;
  onRestore: (p: Profile) => void;
  onBack: () => void;
}) {
  const [drillId, setDrillId] = useState<DrillId>('find-white');
  const drill = DRILLS[drillId];
  const stats = profile.stats[drillId] ?? {};
  // Calibrated to this person's measured tap floor, not the raw constant.
  const target = effectiveDeadline(drill, profile.motorBaselineMs);
  // Fluency is judged against this drill's own latency budget. Seen/Fluent
  // count ITEMS (square-and-direction pairs for the diagonal drills), while
  // the heatmap has 64 square cells — the legend spells that out.
  const summary = summarise(stats, drill.items, { ...DEFAULT_GATE, maxMedianMs: target });
  // Derived from the drill itself so every Black-orientation drill reviews in
  // the orientation it was trained in — a hardcoded id list rotted once.
  const black = drill.build(drill.items[0]).orientation === 'black';

  // Square-anchored drills render as a board heatmap. Pair drills have no
  // single home square, so they get a slowest-items list instead.
  const anchorOf = drill.anchorOf;
  const hasHeatmap = !anchorOf || drill.items.some((id) => anchorOf(id) !== null);
  // Several items can share a square (four directions out of e3); the cell
  // shows the slowest of them, so green always means "all of it is fast".
  const anchored = hasHeatmap && !!anchorOf;
  const heatStats = anchorOf ? worstByAnchor(stats, anchorOf) : stats;
  const slowest = hasHeatmap
    ? []
    : Object.values(stats)
        .map((s) => ({ id: s.id, ms: medianLatency(s) }))
        .filter((x): x is { id: string; ms: number } => x.ms !== null)
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 6);

  return (
    <div className="progress">
      <button type="button" className="home__link" onPointerDown={onBack}>
        ← Back
      </button>

      <div className="progress__tabs">
        {(Object.keys(DRILLS) as DrillId[])
          .filter((id) => id !== 'motor-cal')
          .map((id) => (
            <button
              key={id}
              type="button"
              className={`progress__tab ${id === drillId ? 'progress__tab--on' : ''}`}
              onPointerDown={() => setDrillId(id)}
            >
              {DRILLS[id].shortName}
            </button>
          ))}
      </div>

      {hasHeatmap ? (
        <>
          <Heatmap
            stats={heatStats}
            targetMs={target}
            orientation={black ? 'black' : 'white'}
          />
          <p className="progress__legend">
            {anchored
              ? `Each drill item is a square plus a direction — ${drill.items.length} in ` +
                `all, up to four per square. A cell shows the square's slowest ` +
                `direction: green is at or under ${target} ms, grey means untried.`
              : `Green is at or under ${target} ms. Grey is a square you have not met yet.`}
          </p>
        </>
      ) : (
        <>
          <h3 className="report__subtitle">Slowest pairs</h3>
          {slowest.length ? (
            <ul className="report__list">
              {slowest.map((w) => (
                <li key={w.id}>
                  <strong>{formatItem(drillId, w.id)}</strong> — {w.ms} ms
                </li>
              ))}
            </ul>
          ) : (
            <p className="progress__note">Nothing practised here yet.</p>
          )}
        </>
      )}

      <div className="home__stats">
        <Stat label="Seen" value={`${summary.seen} / ${summary.total}`} />
        <Stat label="Fluent" value={`${summary.fluent} / ${summary.total}`} />
        <Stat
          label="Median"
          value={summary.overallMedianMs === null ? '—' : `${summary.overallMedianMs} ms`}
        />
      </div>

      <p className="progress__note">
        Fluent means {Math.round(DEFAULT_GATE.minAccuracy * 100)}% accurate over at
        least {DEFAULT_GATE.minAttempts} attempts, with a median at or under {target}{' '}
        ms. Accuracy alone is not the goal — a square you can work out in four
        seconds is not a square you can use blindfold.
      </p>

      <Backup profile={profile} atRisk={atRisk} onRestore={onRestore} />
    </div>
  );
}
