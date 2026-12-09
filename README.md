# Blindfold

A chess board trainer that takes you from "I can't name a square" to playing a
game blindfold. Phone-first, works offline, no account, nothing leaves your
device.

**Try it: <https://vly1vly1.github.io/blindfold_chess/>**

The simplest exercise is one tap from the first screen: you are shown a square
name like **h1** and tap it on an empty board (bottom-right, from White's side).
From there the drills climb step by step — square names from both sides, square
colours without a board, diagonals, then the knight's moves.

Built for a specific learner: a ~1400-rated player who has real tactical ability
but never learned algebraic notation. See [DESIGN.md](DESIGN.md) for the research
behind the curriculum and the honest timeline.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 205 tests
npm run build      # production bundle + service worker
```

## Deploying

Pushing to `main` deploys to **GitHub Pages** through
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml): lint, test,
build, publish. Free for public repositories, and it needs no secrets — the
deploy authenticates with the short-lived token GitHub issues to the workflow.

A Pages project site lives under `/<repo>/`, so the workflow builds with
`BASE_PATH=/<repo>/`. Local builds leave it unset and get `/`.

The app is a plain static bundle (`dist/`), so any static host works. For a
root-domain host such as Cloudflare Workers static assets, build without
`BASE_PATH` and run `wrangler deploy` ([`wrangler.toml`](wrangler.toml) is
included; do not add `run_worker_first`, which turns free asset requests into
metered ones).

## After deploying: install it to your Home Screen

This matters more than it sounds. iOS Safari deletes all site data after ~7 days
without visiting, which would erase your entire latency history. Home-Screen
installed apps are exempt.

On iPhone: open the URL in Safari → Share → **Add to Home Screen**. The app also
requests persistent storage automatically and offers a JSON export from the
Progress screen as a backstop.

## How it works

The organising principle is that **latency is the signal, not accuracy**. You can
already work out that c6 is dark given four seconds; blindfold play only starts
working when it is automatic. So every mastery gate is `accuracy AND median
latency`, and the home screen's headline number is your median response time.

Day to day you press one button — **Today's session** — and the app composes
the DESIGN.md session for you: a short warm-up on something you have already
mastered (spaced retrieval plus a daily speed sample), a core block on the
least-mastered drill of your current stage, and a four-trial knight bridge so
every day ends on something that is unmistakably chess. Every latency gate is
shifted by your measured tap floor from calibration, per tap the answer costs,
so the app grades you against yourself.

- `src/lib/board.ts` — square algebra: colour, knight distances (precomputed BFS
  over all 4096 pairs), sliding-piece distances, diagonals.
- `src/lib/stats.ts` — per-item latency distributions and weakness scoring.
  Latency is only sampled from *correct* answers.
- `src/lib/elo.ts` — the adaptive scheduler. Elo with Signed Residual Time, so a
  fast wrong answer scores worse than a slow right one, which kills the guessing
  exploit on binary questions.
- `src/lib/drills.ts` — drills emit a stimulus and an expected answer; they never
  touch the DOM. This is what lets later stages present the same item as a text
  slot, a board mark, or audio without a rewrite.
- `src/lib/session.ts` — trial sequencing and the fatigue detector.
- `src/lib/composer.ts` — the daily session: mastery model, stage inference,
  baseline-calibrated gates, warm-up/core/bridge composition.
- `src/lib/durability.ts` — storage persistence and backup/restore.

## What's built

Stage 0 (anchors + motor calibration), Stage 1 (the 64 square names, both
orientations), Stage 2 (square colour), Stage 3 (diagonals: step, same
diagonal?, end of the diagonal — all board-free) and Stage 4 (knight sight:
tap the knight's exact move set, no misses, no extras, both orientations),
each with a from-zero walkthrough, on top of the full instrumentation spine.

Stages 5–9 — routes and intersections, position holding, move-stream
tracking, blindfold tactics, full blindfold play — are specified in
[DESIGN.md](DESIGN.md) but not yet implemented.

## Notes on the training

- Expect **4–6 weeks** on square names alone. Your rating barely helps here —
  square naming is an arbitrary paired-associate task. It starts paying off from
  Stage 5, where the drills involve real positions.
- Recognising squares from Black's side is a **separate skill** that does not
  transfer for free, so it gets its own rating vector.
- Sessions end themselves when your speed drops off, and still count. That is
  deliberate: the usual failure mode is quitting from fatigue, not difficulty.
