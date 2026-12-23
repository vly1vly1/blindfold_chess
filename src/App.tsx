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
import {
  DRILLS,
  SIDE_FAMILIES,
  formatItem,
  type DrillId,
  type Side,
  type SideFamily,
} from './lib/drills';
import { learnStatus, recordTaught, type LearnStatus } from './lib/learnSquares';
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
import ShowSquares from './session/ShowSquares';
import LearnKnight from './session/LearnKnight';
import LearnLines from './session/LearnLines';
import KnightQueen from './session/KnightQueen';
import Session from './session/Session';
import { setReloadSafe } from './pwa';
import './App.css';

/** Walkthroughs reachable from a home-screen section header. */
type LearnView = 'learn-lines' | 'learn-knight';

type View =
  | { name: 'home' }
  | { name: 'knight-queen' }
  | { name: 'learn' }
  | { name: LearnView }
  /** The day's new squares, shown one by one before the round. */
  | { name: 'show-squares'; status: LearnStatus }
  | { name: 'drill'; plan: SessionBlock[] }
  | { name: 'report'; results: TrialResult[]; fatigued: boolean; calibrated: boolean }
  | { name: 'progress' };

/** A plain drill session is a one-block plan. */
function soloPlan(drillId: DrillId, trialCount: number): SessionBlock[] {
  return [{ role: 'core', drillId, trialCount }];
}

type ResultGroup = { drillId: DrillId; results: TrialResult[] };

/**
 * Split a session's results into one group per (block, drill), in first-seen
 * order. A plain block is one group; a mixed block is one group per side, so
 * White and Black each get their own history record and report line.
 */
function groupByDrill(results: readonly TrialResult[]): ResultGroup[] {
  const groups: ResultGroup[] = [];
  const byKey = new Map<string, ResultGroup>();
  for (const r of results) {
    const key = `${r.block ?? 0}:${r.drillId}`;
    let group = byKey.get(key);
    if (!group) {
      group = { drillId: r.drillId, results: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.results.push(r);
  }
  return groups;
}

/** Trials per session, sized to land inside the 10-15 minute budget. */
const SESSION_TRIALS = 40;
const CALIBRATION_TRIALS = 20;

/** A round of "Learn the squares". */
function learnPlan(status: LearnStatus): SessionBlock[] {
  const { set, trialCount } = status;
  return [{ role: 'core', drillId: 'find-white', learn: set, trialCount }];
}

/** Heavier trial formats (multi-tap sets) declare a smaller session. */
function trialsFor(drillId: DrillId): number {
  return DRILLS[drillId].trialsPerSession ?? SESSION_TRIALS;
}

export default function App() {
  const [profile, setProfile] = useState<Profile>(() => loadProfile(Date.now()));
  const [view, setView] = useState<View>({ name: 'home' });
  const [atRisk, setAtRisk] = useState(false);

  const calibrated = profile.motorBaselineMs !== null;

  // Every screen opens at the top. Without this a screen inherits the home
  // page's scroll offset, and a long one opens with its Back link off-screen.
  // A waiting app update may reload the page only from the home screen, so a
  // drill in progress is never cut short.
  useEffect(() => {
    window.scrollTo(0, 0);
    setReloadSafe(view.name === 'home');
  }, [view]);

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

      // Squares count as taught once answered, not merely shown, so quitting
      // early leaves the rest of today's four still to come.
      const learned = plan.find((b) => b.learn)?.learn;
      if (learned) updated = recordTaught(updated, learned, results, Date.now());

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

  if (view.name === 'show-squares') {
    const { status } = view;
    return (
      <ShowSquares
        squares={status.toShow}
        onDone={() => setView({ name: 'drill', plan: learnPlan(status) })}
        onQuit={() => setView({ name: 'home' })}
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
        key={plan.map((b) => [b.drillId, ...(b.mix ?? [])].join('/')).join('+')}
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

  if (view.name === 'knight-queen') {
    return <KnightQueen onBack={() => setView({ name: 'home' })} />;
  }

  return (
    <Home
      profile={profile}
      calibrated={calibrated}
      onLearn={() => setView({ name: 'learn' })}
      onLearnView={(name) => setView({ name })}
      onLearnSquares={() => {
        const status = learnStatus(profile, Date.now());
        setView(
          status.toShow.length
            ? { name: 'show-squares', status }
            : { name: 'drill', plan: learnPlan(status) },
        );
      }}
      onDaily={(plan) => setView({ name: 'drill', plan: [...plan.blocks] })}
      onDrill={(drillId) =>
        setView({ name: 'drill', plan: soloPlan(drillId, trialsFor(drillId)) })
      }
      onSided={(family, side) => setView({ name: 'drill', plan: sidedPlan(family, side) })}
      onKnightQueen={() => setView({ name: 'knight-queen' })}
      onProgress={() => setView({ name: 'progress' })}
    />
  );
}

/**
 * A White, Black or mixed plan for an exercise that has both versions. Mixed
 * draws every trial from either side at random; each answer still lands in
 * that side's own ratings and heatmap.
 */
function sidedPlan(family: SideFamily, side: Side): SessionBlock[] {
  const ids = SIDE_FAMILIES[family];
  if (side !== 'mixed') return soloPlan(ids[side], trialsFor(ids[side]));
  return [
    {
      role: 'core',
      drillId: ids.white,
      mix: [ids.white, ids.black],
      trialCount: trialsFor(ids.white),
    },
  ];
}

/** The side picked per exercise, remembered between visits. Written only from the home screen. */
const SIDES_KEY = 'blindfold-chess/sides/v1';
const SIDE_DEFAULTS: Record<SideFamily, Side> = {
  find: 'white',
  name: 'white',
  knight: 'white',
  notation: 'white',
};
const SIDES: readonly Side[] = ['white', 'black', 'mixed'];

function loadSides(): Record<SideFamily, Side> {
  const out = { ...SIDE_DEFAULTS };
  try {
    const data: unknown = JSON.parse(localStorage.getItem(SIDES_KEY) ?? '{}');
    if (typeof data === 'object' && data !== null) {
      for (const family of Object.keys(SIDE_DEFAULTS) as SideFamily[]) {
        const value = (data as Record<string, unknown>)[family];
        if (SIDES.includes(value as Side)) out[family] = value as Side;
      }
    }
  } catch {
    // Unreadable storage: everything starts on White.
  }
  return out;
}

function saveSides(sides: Record<SideFamily, Side>): void {
  try {
    localStorage.setItem(SIDES_KEY, JSON.stringify(sides));
  } catch {
    // Private mode: the choice lasts until the tab closes.
  }
}

const DAILY_LABELS: Record<SessionBlock['role'], string> = {
  'warm-up': 'Warm-up',
  core: 'Core',
  bridge: 'Bridge',
};

type HomeEntry =
  | { kind: 'drill'; id: DrillId; title: string; subtitle: string }
  /** An exercise with White, Black and mixed versions, and a side picker. */
  | { kind: 'sided'; family: SideFamily; title: string; subtitle: string }
  | { kind: 'knight-queen'; title: string; subtitle: string };

type DrillGroup = {
  title: string;
  /** Home-screen link to a walkthrough, shown beside the group title. */
  learn?: { label: string; view: LearnView };
  entries: HomeEntry[];
};

/** The first exercise, shown above everything else. */
const FEATURED = {
  family: 'find',
  title: 'Find the square',
  subtitle: 'You see "h1" — tap it on an empty board',
} as const;

const DRILL_GROUPS: DrillGroup[] = [
  {
    title: 'The squares',
    entries: [
      {
        kind: 'sided',
        family: 'name',
        title: 'Name the square',
        subtitle: 'A square is marked — name it',
      },
    ],
  },
  {
    title: 'Colour',
    entries: [
      { kind: 'drill', id: 'colour', title: 'Light or dark', subtitle: 'No board. Pure recall.' },
    ],
  },
  {
    title: 'Diagonals',
    learn: { label: "What's a diagonal?", view: 'learn-lines' },
    entries: [
      { kind: 'drill', id: 'diag-step', title: 'Diagonal step', subtitle: '"e3 ↗" — name the next square' },
      {
        kind: 'drill',
        id: 'same-diag',
        title: 'Same diagonal?',
        subtitle: 'Two squares — could a bishop slide between them?',
      },
      { kind: 'drill', id: 'diag-end', title: 'End of the diagonal', subtitle: 'Run the arrow off the board' },
    ],
  },
  {
    title: 'The bishop',
    entries: [
      {
        kind: 'drill',
        id: 'bishop-sight',
        title: 'Bishop sight',
        subtitle: 'Tap all its squares on a board with no colours',
      },
      {
        kind: 'drill',
        id: 'bishop-route',
        title: 'Bishop route, blind',
        subtitle: '"c1 → h6" — one move, two, or never?',
      },
    ],
  },
  {
    title: 'The knight',
    learn: { label: 'Why the knight?', view: 'learn-knight' },
    entries: [
      {
        kind: 'sided',
        family: 'knight',
        title: 'Knight sight',
        subtitle: 'Tap all its squares — no misses, no extras',
      },
      {
        kind: 'drill',
        id: 'knight-route-board',
        title: 'Knight route',
        subtitle: 'Knight and target on the board — how many moves?',
      },
      {
        kind: 'drill',
        id: 'knight-route',
        title: 'Knight route, blind',
        subtitle: '"b1 → f5" with no board — how many moves?',
      },
      {
        kind: 'knight-queen',
        title: 'Knight vs queen',
        subtitle: 'Tour every square the queen does not attack',
      },
    ],
  },
  {
    title: 'Reading moves',
    entries: [
      {
        kind: 'sided',
        family: 'notation',
        title: 'Read the move',
        subtitle: '"9… Nbd7" in a real opening — tap the piece, then its square',
      },
    ],
  },
];

function Home({
  profile,
  calibrated,
  onLearn,
  onLearnView,
  onLearnSquares,
  onDaily,
  onDrill,
  onSided,
  onKnightQueen,
  onProgress,
}: {
  profile: Profile;
  calibrated: boolean;
  onLearn: () => void;
  onLearnView: (view: LearnView) => void;
  onLearnSquares: () => void;
  onDaily: (plan: SessionPlan) => void;
  onDrill: (id: DrillId) => void;
  onSided: (family: SideFamily, side: Side) => void;
  onKnightQueen: () => void;
  onProgress: () => void;
}) {
  const [sides, setSides] = useState(loadSides);
  const chooseSide = (family: SideFamily, side: Side) => {
    const next = { ...sides, [family]: side };
    setSides(next);
    saveSides(next);
  };

  const streak = useMemo(() => currentStreak(profile, Date.now()), [profile]);
  const plan = useMemo(
    () => (calibrated ? composeSession(profile, Date.now()) : null),
    [profile, calibrated],
  );
  const learn = learnStatus(profile, Date.now());
  const find = summarise(profile.stats['find-white'] ?? {}, DRILLS['find-white'].items, {
    ...DEFAULT_GATE,
    maxMedianMs: effectiveDeadline(DRILLS['find-white'], profile.motorBaselineMs),
  });

  return (
    <div className="home">
      <h1 className="home__title">Blindfold</h1>

      {calibrated ? (
        <div className="home__stats">
          <Stat
            label="Median"
            value={find.overallMedianMs === null ? '—' : `${find.overallMedianMs} ms`}
          />
          <Stat label="Fluent" value={`${find.fluent} / 64`} />
          <Stat label="Streak" value={`${streak}d`} />
        </div>
      ) : (
        <p className="home__lede">
          You know how the pieces move. Now you need to know where they are.
        </p>
      )}

      <SidedDrill
        featured
        title={FEATURED.title}
        subtitle={FEATURED.subtitle}
        side={sides[FEATURED.family]}
        onSide={(side) => chooseSide(FEATURED.family, side)}
        onStart={() => onSided(FEATURED.family, sides[FEATURED.family])}
      />

      <DrillButton
        title="Learn the squares"
        subtitle={learnSubtitle(learn)}
        onStart={onLearnSquares}
      />

      {/* Every exercise is open from the first visit; the intro and tap-speed
          check only unlock the composed daily session. */}
      {plan ? (
        <DrillButton
          title="Today's session"
          subtitle={`~${plan.estimatedMinutes} min · ${plan.blocks
            .map((b) => `${DAILY_LABELS[b.role]}: ${DRILLS[b.drillId].shortName}`)
            .join(' · ')}`}
          onStart={() => onDaily(plan)}
        />
      ) : (
        <DrillButton
          title="New to square names? Two-minute intro"
          subtitle="How squares get their names, then a tap-speed check that unlocks a daily 12-minute session."
          onStart={onLearn}
        />
      )}

      {DRILL_GROUPS.map((group) => (
        <section key={group.title} className="home__section">
          <div className="home__sectionHead">
            <h2 className="home__sectionTitle">{group.title}</h2>
            {group.learn && (
              <button
                type="button"
                className="home__sectionLink"
                onClick={() => onLearnView(group.learn!.view)}
              >
                {group.learn.label}
              </button>
            )}
          </div>
          <div className="home__drills">
            {group.entries.map((e) =>
              e.kind === 'sided' ? (
                <SidedDrill
                  key={e.family}
                  title={e.title}
                  subtitle={e.subtitle}
                  side={sides[e.family]}
                  onSide={(side) => chooseSide(e.family, side)}
                  onStart={() => onSided(e.family, sides[e.family])}
                />
              ) : (
                <DrillButton
                  key={e.kind === 'drill' ? e.id : e.kind}
                  title={e.title}
                  subtitle={e.subtitle}
                  onStart={e.kind === 'drill' ? () => onDrill(e.id) : onKnightQueen}
                />
              ),
            )}
          </div>
        </section>
      ))}

      <div className="home__links">
        <button type="button" className="home__link" onClick={onProgress}>
          Progress
        </button>
        {calibrated && (
          <button type="button" className="home__link" onClick={onLearn}>
            Review the basics
          </button>
        )}
      </div>

      <p className="home__version">Version {__APP_VERSION__}</p>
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

function learnSubtitle({ toShow, learned, held, set }: LearnStatus): string {
  const progress = `${learned} of 64 so far`;
  if (toShow.length) return `${toShow.length} new today, then practice · ${progress}`;
  if (set.fresh.length) return `Today’s new squares again · ${progress}`;
  if (held) return `No new squares today: firm up the shaky ones · ${progress}`;
  return 'All 64 taught · your slowest squares first';
}

/**
 * Looks like a button but is only a label: the whole card around it is the
 * real button, so a tap anywhere on the card starts the exercise.
 */
function StartPill() {
  return (
    <span className="drill__go" aria-hidden="true">
      Start
    </span>
  );
}

function DrillButton({
  title,
  subtitle,
  onStart,
}: {
  title: string;
  subtitle: string;
  onStart: () => void;
}) {
  return (
    <button type="button" className="drill" onClick={onStart}>
      <span className="drill__text">
        <span className="drill__title">{title}</span>
        <span className="drill__subtitle">{subtitle}</span>
      </span>
      <StartPill />
    </button>
  );
}

const SIDE_LABELS: Record<Side, string> = { white: 'White', black: 'Black', mixed: 'Mixed' };

/** A drill card with a White / Black / Mixed picker under its start button. */
function SidedDrill({
  title,
  subtitle,
  side,
  onSide,
  onStart,
  featured = false,
}: {
  title: string;
  subtitle: string;
  side: Side;
  onSide: (side: Side) => void;
  onStart: () => void;
  /** The large card at the top of the home screen. */
  featured?: boolean;
}) {
  return (
    <div className={`drill drill--sided ${featured ? 'drill--featured' : ''}`}>
      <button type="button" className="drill__start" onClick={onStart}>
        <span className="drill__text">
          <span className="drill__title">{title}</span>
          <span className="drill__subtitle">
            {subtitle}
            {side === 'black' && ' · from Black’s side'}
            {side === 'mixed' && ' · the board flips at random'}
          </span>
        </span>
        {/* The side buttons below only choose; this says where to tap to go. */}
        <StartPill />
      </button>
      <div className="sides" role="radiogroup" aria-label={`${title}: which side`}>
        {SIDES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={s === side}
            className={`sides__option ${s === side ? 'sides__option--on' : ''}`}
            onClick={() => onSide(s)}
          >
            {SIDE_LABELS[s]}
          </button>
        ))}
      </div>
    </div>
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
          {groups.map((g, i) => {
            const s = summariseSession(g.drillId, g.results);
            return (
              <li key={i}>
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

      <button type="button" className="home__cta" onClick={onDone}>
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
          onClick={() => downloadBackup(profile, Date.now())}
        >
          Export backup
        </button>
        <button
          type="button"
          className="progress__tab"
          onClick={() => fileInput.current?.click()}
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
      <button type="button" className="home__link" onClick={onBack}>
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
              onClick={() => setDrillId(id)}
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
