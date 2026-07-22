import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Heatmap from './components/Heatmap';
import {
  downloadBackup,
  isAtRisk,
  parseBackup,
  requestPersistence,
} from './lib/durability';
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
  | { name: 'drill'; drillId: DrillId; trialCount: number }
  | { name: 'report'; results: TrialResult[]; drillId: DrillId; fatigued: boolean }
  | { name: 'progress' };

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
    (next: Profile, results: TrialResult[], fatigued: boolean) => {
      const drillId = results[0]?.drillId ?? 'find-white';
      const summary = summariseSession(drillId, results);

      let updated = appendSession(next, {
        at: Date.now(),
        drillId,
        answered: summary.answered,
        correct: summary.correct,
        medianMs: summary.medianMs,
      });

      if (drillId === 'motor-cal') {
        const baseline = motorBaselineFrom(results);
        if (baseline !== null) {
          updated = { ...updated, motorBaselineMs: baseline, stage: Math.max(updated.stage, 1) };
        }
      }

      // The single storage write for the whole session.
      saveProfile(updated);
      setProfile(updated);
      setView({ name: 'report', results, drillId, fatigued });
    },
    [],
  );

  if (view.name === 'learn') {
    return (
      <Learn
        onDone={() =>
          setView({ name: 'drill', drillId: 'motor-cal', trialCount: CALIBRATION_TRIALS })
        }
      />
    );
  }

  if (view.name === 'learn-lines') {
    return (
      <LearnLines
        onDone={() =>
          setView({ name: 'drill', drillId: 'diag-step', trialCount: trialsFor('diag-step') })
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
            drillId: 'knight-white',
            trialCount: trialsFor('knight-white'),
          })
        }
        onBack={() => setView({ name: 'home' })}
      />
    );
  }

  if (view.name === 'drill') {
    return (
      <Session
        key={view.drillId}
        drillId={view.drillId}
        trialCount={view.trialCount}
        profile={profile}
        onFinish={finish}
        onQuit={() => setView({ name: 'home' })}
      />
    );
  }

  if (view.name === 'report') {
    return (
      <Report
        drillId={view.drillId}
        results={view.results}
        fatigued={view.fatigued}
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
      onDrill={(drillId) =>
        setView({ name: 'drill', drillId, trialCount: trialsFor(drillId) })
      }
      onProgress={() => setView({ name: 'progress' })}
    />
  );
}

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

function Home({
  profile,
  calibrated,
  onLearn,
  onLearnView,
  onDrill,
  onProgress,
}: {
  profile: Profile;
  calibrated: boolean;
  onLearn: () => void;
  onLearnView: (view: LearnView) => void;
  onDrill: (id: DrillId) => void;
  onProgress: () => void;
}) {
  const streak = useMemo(() => currentStreak(profile, Date.now()), [profile]);
  const find = summarise(profile.stats['find-white'] ?? {}, DRILLS['find-white'].items, {
    ...DEFAULT_GATE,
    maxMedianMs: DRILLS['find-white'].deadlineMs,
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
  drillId,
  results,
  fatigued,
  onDone,
}: {
  drillId: DrillId;
  results: TrialResult[];
  fatigued: boolean;
  onDone: () => void;
}) {
  const summary = summariseSession(drillId, results);
  const worst = useMemo(() => {
    const byItem = new Map<string, number[]>();
    for (const r of results) {
      if (!r.correct) continue;
      byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r.latencyMs]);
    }
    return [...byItem.entries()]
      .map(([id, xs]) => ({ id, ms: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5);
  }, [results]);

  return (
    <div className="report">
      <h2 className="report__title">
        {drillId === 'motor-cal' ? 'Calibrated' : 'Session done'}
      </h2>

      {fatigued && (
        <p className="report__fatigue">
          Your speed dropped off toward the end — that is the right moment to stop.
          The session still counts.
        </p>
      )}

      <div className="home__stats">
        <Stat label="Answered" value={`${summary.answered}`} />
        <Stat label="Accuracy" value={`${Math.round(summary.accuracy * 100)}%`} />
        <Stat
          label="Median"
          value={summary.medianMs === null ? '—' : `${summary.medianMs} ms`}
        />
      </div>

      {drillId === 'motor-cal' ? (
        <p className="report__note">
          That is your tap-and-react floor. Every speed target from here is measured
          against it, so the app grades you against yourself rather than against a
          number from a textbook.
        </p>
      ) : (
        worst.length > 0 && (
          <>
            <h3 className="report__subtitle">Slowest this session</h3>
            <ul className="report__list">
              {worst.map((w) => (
                <li key={w.id}>
                  <strong>{formatItem(drillId, w.id)}</strong> — {w.ms} ms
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
  const target = drill.deadlineMs;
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
