# AFTERSIGNAL — Development Log

## Concept
Daily cooperative network deduction. Nine nodes, a hidden graph (10–13 links), one "Source" (the unique max-degree node).
Each player holds a private dossier of 4 clues; the community pools knowledge by *verifying links* onto a shared board.

## Phase 2 audit (2026-12-02)

### Critical issues found and fixed
1. **Blind guessing worked** (7 nodes → 38–52% of random pairs were real links). Rewrote the generator: 9 nodes, ~28–36% hit rate, backtracking solver proving a unique answer (budgeted so generation stays bounded, worst observed ≈6 s, scheduler pre-generates at 00:00 UTC). Test simulates a 3-strike blind guesser: < 2.2 of ~11 links on average.
2. **A correct claim could be lost to a crash/lock.** Correct claims no longer use the "tried" lock; credit is exactly-once via an `hSetNX` marker and a retry by the discoverer repairs a half-finished credit.
3. **Streak write was non-idempotent.** Now idempotent (concurrent writers compute identical values).
4. **MemoryStore ≠ Redis was an unverified assumption.** Added a moderator menu action "AFTERSIGNAL: run Redis self-test" that runs hSetNX/hIncrBy/NX/claim-race checks against REAL Devvit Redis in an isolated key prefix. **Not yet run — needs playtest.**
5. Logged-out viewers had no path forward → login prompt button (`showLoginPrompt`).

### Gameplay weaknesses (honest)
- Deduction depth is shallow: clue types are 6 simple predicates; "any/common" clues are weak individually.
- Only one daily format; variety is theme + difficulty + names. No mid-day events.
- Social layer is board + leaderboard + copy-paste share; no comments/flair integration yet.
- The Source is a bonus claim, not a twist. Rewards are points, not discovery.
- Single-player experience on a quiet day relies on decay clues (a clue leaks every 3 h).

### Improvements implemented
Theme library (5 themes, flavour blurb), 9 nodes, buy-a-clue (trade 1 strike for intel; always keeps 1 strike), badges (first contact, closer, Source hunter, sharp, streaks), reveal timeline + "closed by", direct-launch entrypoint, logged-out login prompt, scheduler pre-generation, self-test, in-process puzzle cache.

### Competitor research (limited)
Web search surfaced no pages on Syllo, Pocket Grids or Color Puzzle Game, only mentions that r/hotandcold, r/syllacrostic and r/ninigrams exist
and that Devvit docs cite Syllo for push notifications and logged-out play. **No claim of originality is made.** Judging per search snippets: judges play the public demo post;
"Delightful UX and Polish" listed; splash screens not judged. Official 2026 rules page was not retrieved — verify on Devpost.

## Reddit runtime audit
Verified (by docs + compile): `devvit.json` schema accepted keys (post entrypoints incl. `_direct_launch`, scheduler cron, menu); Hono server entry; Redis commands exist in the client types (hSetNX, hIncrBy, zIncrBy, zRange).
Assumed / unverified in a live Reddit install: `context.userId`/`username` population, cron firing and post creation as app account, `redis.set` NX return value (game does not depend on it), request timeouts on first-of-day generation if the scheduler misses, app/subreddit permissions, Interactive Post rendering, direct launch.
Known residual risk: a crash between the credit marker and the point increments loses that credit (would need a Redis transaction; API unverified).

## Tests (executed 2026-12-02)
- `npm run test:unit`: **36 pass / 0 fail** (puzzle validity over 21 days, blind-guess simulation, determinism, concurrency, retry/crash repair, rollover, streaks, auth, hidden-data exposure, decay, buy-clue, badges).
- `npx tsc --build`: clean. `eslint`: 0 errors, 5 warnings. `vite build`: succeeds.
- UI manually exercised in the browser pane against `scripts/mock-server.ts` (in-memory store, not Redis).

## Blockers
- `devvit login` (interactive) → nothing uploaded or playtested in Reddit yet.
- Run the self-test menu action in the playtest subreddit and record the result here.
- Screenshots, demo post, app listing, README polish for submission.
- A stray `/gen.ts` at the drive root may exist; safe to delete.
