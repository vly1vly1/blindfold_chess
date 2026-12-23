# Blindfold Chess Trainer — design

Merged from three independently-generated specifications (habit-optimised,
pedagogy-optimised, engineering-optimised) grounded in a 405-finding research
dossier with 20 claims refuted on adversarial verification.

## The learner

~1400 Elo, plays regularly, real tactical pattern recognition — but has never
learned algebraic notation and cannot name a square. Phone-first. No audio in v1.
10–15 min/day. Goal: play a full game blindfold.

This profile is unusual and it drives everything below.

### What the rating does and doesn't buy

Square naming is an **arbitrary paired-associate task**. The measured expert
advantage on trivial board tasks is small (check detection: 747–879 ms expert vs
994–1363 ms novice), but on chess-*meaningful* tasks it is enormous (mate
detection: 788–885 ms vs 1618–1827 ms). So Stage 1 runs at roughly normal
acquisition speed — expect ~4 new squares per session (Burns et al., M=4.05,
SD=0.71) — and the rating pays off from Stage 5 onward, where the binding
constraint is LTM chunks rather than raw imagery.

**Design consequence: do not let the learner skip Stage 1. Do let them move fast through
chess-meaningful content that would be impossible for a true beginner.**

### The retrofit hazard

Thousands of games played in a *relative* frame ("the square in front of my
bishop"). Algebraic is *absolute*. And as a mouse player they have seen the board
from Black's side constantly, so **"a1 is a1 from both sides" must be drilled
explicitly**. Every paired white/black measurement found black scoring ~0.845 of
white; Lichess itself stores white/black/whiteNameSquare/blackNameSquare as four
independent vectors. Orientation is a separate skill that does not transfer free.

### Honest feasibility

5–8 months at this dose, with month one entirely notation. The only published
beginner program at this dose (Say Chess "Invisible Chess", 10 weeks, 5–10
min/day) did **not** end with students playing a blindfold game — week 8 was
still 3–6 move opening sequences.

Caveats that must appear in product copy:

1. **Never promise "anyone can".** Multiple 1900–2200 players, including an IM,
   report permanent inability to play blindfold at all.
2. **Never say "see the board" — say "track the position".** ~10% of surveyed
   players see nothing when asked to visualise the start position, and that is
   not disqualifying (IM David Pruess is aphantasic and plays blindfold).
3. **Pre-warn that blindfold strength runs ~500 Elo below sighted.** First
   blindfold games will play at ~900 level and be full of illegal moves. Framing
   this in advance is the single highest-leverage anti-churn intervention.
4. **Claim near transfer only.** Sala & Gobet's meta-analyses show far transfer
   is essentially absent once placebo is controlled. No memory/IQ/focus claims.

## Curriculum

Names before colours — this inverts common advice, and two of three independent
designs reached it separately. Colour has a parity shortcut (file+rank odd =
light) that becomes a permanent crutch if trained first. Names first; colour
arrives at Stage 2 and then becomes the daily warm-up forever.

| Stage | Name | Duration | Gate |
|---|---|---|---|
| 0 | Anchors & calibration | 1–2 sessions | Untimed. 16/16 home squares twice; anchor quiz 3/3 |
| 1 | The 64 squares, both orientations | 4–6 weeks | ≥95% acc, median ≤1500 ms find / ≤2000 ms name, **white and black** |
| 2 | Square colour (→ permanent warm-up) | 2–3 weeks | ≥95%, median ≤ personalCapMs, per-square CV <0.35 |
| 3 | Lines — files, ranks, diagonals | 4–6 weeks | ≥95%, diagonal walk ≤1200 ms/square |
|   | *As built: diagonals only (step / same-diagonal? / end). File and rank structure is already trained by the Stage 1 keypad, and every rank/file relation reduces to letter/number arithmetic — drilling it separately would train the notation, not the board. The 1200 ms/square walk gate assumed speech; with the two-tap keypad the step deadline is 2000 ms.* | | |
| 4 | Single-piece geometry | 3–4 weeks | Knight sight ≥95% exact set (no misses, no extras) |
|   | *As built: knight sight in both orientations plus bishop sight. Bishop sight runs on a board with no square colours, because the colour pattern draws the diagonals and turns the drill into eyesight. One orientation only: the origin is marked and diagonals look the same from either side.* | | |
| 5 | Routes & intersections | 3–4 weeks | Min-moves ≥95% median ≤2500 ms |
|   | *As built: knight route seen (knight and ringed target on a board, no coordinates; a wrong answer numbers one shortest route), knight route blind (names only, answers 1–6), bishop route blind (1, 2 or never). Pools are stratified by distance so separation never gives the answer away, and the knight pool reserves close-but-slow traps (a1→b2 is four moves). Intersections are not built yet. The knight-vs-queen tour (queen d5, knight from h8, visit every safe square in reading order) sits beside the stages as a board-vision workout.* | | |
| 6 | Position holding | 4–6 weeks | 3×3 block recall 100%, quadrant ≥95% |
|   | *As built so far: reading notation comes first. A real opening position and the next move in SAN ("9… Nbd7", "O-O-O", "Bxc3+"); tap the piece that moves, then its square, White, Black or mixed. Every later stage arrives as notation and the learner has never read it, so this is the on-ramp to Stage 7. 354 positions from 16 frozen opening lines (`src/lib/notation.ts`). Position holding itself is not built yet.* | | |
| 7 | **Move-stream tracking (ply lag)** | 6–10 weeks | Survive 20 ply at fixed tempo, ≥90% checkpoints, 3 consecutive games |
| 8 | Blindfold tactics | 8–12 weeks | ≥70% on 800–1000 rated blindfold puzzles |
| 9 | Full blindfold game | open-ended | Legal 30-move game, ≤3 illegal attempts, 0 reveals |

**Stage 7 is the bridge nobody builds.** Chess.com Vision and Lichess Coordinates
are 30-second arcade sprints that stop at Stage 1. Nothing on the market connects
static square knowledge to a position that *updates across moves*. The primary
progress metric for two months is simply: at what ply do you lose the position?

## Measurement

**Latency, not accuracy, is the signal.** The learner can already work out that c6 is dark
given four seconds; blindfold play requires it automatic. Every gate is
`accuracy AND median latency`.

- Measure RT with `onPointerDown` + `event.timeStamp`. Never `onClick` (fires
  100–300 ms late on touch), never `Date.now()`.
- Capture `t0` in a double-rAF after React commits the prompt.
- Only correct answers contribute latency samples — the time to produce a *wrong*
  answer says nothing about how fast the right one is.
- Winsorize/flag trials >10 s as interrupted.
- `personalCapMs` comes from a Stage 0 motor-calibration baseline, so gates are
  calibrated to the learner rather than to a literature constant.

## Scheduling — two schedulers, kept visibly separate

Conflating these is the standard mistake.

**(A) Fluency queue (Stages 1–5).** No forgetting model. The objective is
*speeding up* retrieval of facts already known, not avoiding forgetting. Elo with
a speed-aware outcome:

```
P(correct) = σ(θ − δ)
u = min(t / 4D, 1)                        D = deadline
w = 1 − u/2  if correct,  u/4  if wrong
θ += K_u(w − P);  δ −= K_i(w − P)
K_i = 0.6 / (1 + 0.05·n_i)                # item difficulty is stable, decay it
```

A fast correct answer scores w=1; a fast *wrong* answer scores w=0 (this kills
the 50% guessing exploit on binary colour questions), and right always beats
wrong. The first version used Signed Residual Time, which scored every answer
past the deadline 0.5 whether right or wrong: a beginner at 3–4 s against a 1.5 s
deadline gave it no signal at all, so practice was spread at random. Ratings
from that version are rebuilt from the item stats on first use. Items are sampled
around P = 0.70 with a wider kernel on the hard side, so slow squares come up
more than fluent ones without the session becoming mostly failure. Never repeat
the immediately previous item.

**Mixed orientation.** Find, name and knight sight can run White, Black or
mixed. A mixed block draws each trial from either side at random and credits
it to that side's own drill, so orientation stays the separate skill the
measurements say it is (separate ratings, separate gates) while the learner
also practises switching. An empty board looks the same from both sides, so a
mixed or Black block always labels the side beside the square name. The
colour carries it too: on a board drill the square name and the label are
written in white letters when you play White and black letters when you play
Black, so the side registers before the label is read.

Acquisition uses **Incremental Rehearsal**: 4 new squares a day, reinserted among
known ones, batched so no two new squares share a file or rank.
*As built ("Learn the squares", `src/lib/learnSquares.ts`): each new square is
shown once, then returns after 2, 3, 5 and 8 questions (at most 7 showings, not
the ~20 of the literature, which would fill a session with four answers). Missed
or slow review squares return once more. Squares taught today never reach the
statistics and older ones count once per round, so the numbers measure delayed
recall and not an echo. New squares pause while more than 12 are shaky. White's
side only.*

**(B) Declarative review (Stages 6+).** FSRS via `ts-fsrs` for things that are
genuinely forget-able facts (solved puzzles re-presented ~20 days later).

## Session format — 12 minutes, exactly

- **Warm-up 2 min** — previous stage's drill at criterion speed. Doubles as the
  Incremental Rehearsal known-item pool, as spaced retrieval, and as low-load
  dehabituation. Also captures today's baseline latency for drift detection.
- **Core 8 min** — current stage, high load, while fresh.
- **Bridge 2 min** — one real-chess item, so the framing stays "this is chess",
  not "this is a memory game".

**Fatigue detector:** if median RT of the last 10 trials exceeds 1.25× the median
of the first 10, surface "your speed is dropping — good place to stop", end the
session, and **credit the streak**. Selling the cap as a feature is a deliberate
anti-pattern to infinite-engagement design; it aligns the retention metric (days
practised) with the learning metric (latency) rather than with time-on-app.

**Streak unit = the warm-up block only (~2 min)** — small enough to survive a bad
day. Show "days practised in the last 30" alongside the streak so a break costs
1/30 rather than everything. Repair by doing 2× today, never a purchasable
freeze. The headline number on the home screen is **median latency**, not the
streak.

## Architecture

| Concern | Decision |
|---|---|
| Stack | Vite 8 + React 19 + TypeScript, pure static SPA, zero server code |
| Hosting | **GitHub Pages**, deployed by a GitHub Actions workflow on every push to `main`. Cloudflare Workers Static Assets remains a drop-in alternative |
| Persistence | Local-first. localStorage profile + IndexedDB append-only trial log (`idb`) |
| Fluency scheduler | Elo + speed-aware outcome, ~40 lines, client-side |
| Declarative scheduler | `ts-fsrs` (MIT), Stage 6+ only |
| Offline | `vite-plugin-pwa`, `registerType: 'autoUpdate'`, `navigateFallback: '/index.html'` |
| Rules engine | `chess.js` 1.4.0 (BSD-2, zero deps, 11.7 KB gz) — **Stage 5+ only** |
| Audio | None. Kalakoski found *no* effect of presentation modality (on-screen SAN vs dictated audio) on recall at 30 and 50 ply |

**Hosting rationale.** The project is open source, which makes GitHub Pages
the simplest free host: the code and the site live in one place, a push
deploys, and no extra account or secret is involved. The app is a pure static
bundle with no server code, so the host is interchangeable. The original
analysis still holds for anyone self-hosting: Netlify is disqualified — the free tier is now 300
credits/month. Vercel Hobby works but carries a non-commercial restriction and
meters function invocations. Cloudflare serves unlimited static traffic free
forever. Deploy with `wrangler deploy` and
`assets = { directory = './dist', not_found_handling = 'single-page-application' }`.
**Never set `run_worker_first`** — it silently converts free unlimited asset
requests into metered Worker requests.

**Rejected libraries:** `chessground` and `chessops` are GPL-3.0-or-later.
`cm-chessboard`'s Staunty piece set is CC BY-NC-SA (non-commercial).

## Traps

1. **iOS ITP wipes IndexedDB *and* localStorage after 7 days** of Safari use
   without interaction on the site, unless the app is Home-Screen-installed or
   `storage.persist()` was granted. Mitigation: install nudge + `persist()` +
   JSON export/import. **This is engineering ticket #1 — it is a silent failure
   that destroys months of progress.**

2. **Motion is the interference, not clutter.** Campitelli & Gobet Exp 1 found a
   full 32-piece *irrelevant* position on the board cost literally nothing (F<1;
   cluttered conditions were nominally *better*), while Exp 2 found changing
   backgrounds cost 14.5–17.3 percentage points of recall. And there is **no
   gentle change budget** — 5 background changes over 50 ply impaired recall as
   much as 50 did. So: no live timer, no ticking score, no per-move progress bar
   during a drill. Static frames, legends and labels are free. *Strip the motion,
   not the UI.*

3. **Never write to localStorage synchronously during a timed drill** — it
   corrupts the latency measurements the whole app is built on. Buffer in memory,
   flush at session end.

4. **The mobile keyboard is banned for answer entry.** ~800 ms of motor latency,
   covers half the viewport, reflows the layout. Use a 16-button file/rank picker.

5. **Leak audit for any blindfold mode.** Last-move highlight, check indicator,
   legal-destination dots, drag ghost, piece-count display, promotion dialog,
   auto-submit on syntactic completeness, `aria-label` carrying square names —
   and **illegal-move rejection itself**, which is a legality oracle. Listudy's
   Blind Tactics leaks the hidden position by painting legal-destination markers
   computed from the true FEN; do not copy that.

6. **Never auto-commit a move the instant it becomes syntactically complete.**
   Chabris & Hearst flag a blindfold-specific failure with no analogue in sighted
   play: accidentally entering an unintended but *legal* move, silently accepted.
   Preview-and-confirm is mandatory.

7. **Self-pacing collapses the skill gradient.** Medium players reached
   near-master performance when allowed to click for the next ply; masters beat
   them decisively at fixed tempo. Self-paced runs may be logged but must never
   count toward a gate.

8. `chess.js` v1 **throws** instead of returning null from `move()`, `load()`,
   `loadPgn()`. Wrap every call.

## MVP

Stage 0 + Stage 1, plus the session shell and the full instrumentation spine.

What must be in v1 even though it looks deferrable, because omitting it forces a
rewrite rather than an addition:

1. **The presenter/collector split.** A drill emits a `Stimulus` and awaits an
   `Answer`; it never touches the DOM. Wiring the board directly into drills
   would make Stage 7's text-slot presentation — and any future audio — a rewrite.
2. **The append-only trial log with the full schema**, including fields no MVP
   screen reads yet. Every threshold here is re-derivable from the raw log and
   none is re-derivable from aggregates, so a field omitted on day one is data
   permanently lost.
3. **The Elo scheduler and the mastery state machine.**

Explicitly out: all of Stages 2–9, `chess.js`, any engine, audio, accounts, sync,
leaderboards.
