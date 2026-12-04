# ECOGRID — Development Log

Branch: `ecogrid-development`. Commits: `c202929` baseline, `d8947fa` Stage A, plus the Stage C commit.
Previous project (AFTERSIGNAL) archived untouched in `archive/aftersignal-src/` (including its log).

## Migration plan (done)
| Area | Decision |
|---|---|
| Devvit config, `name: aftersignal-game`, `dev.subreddit`, scheduler cron, menu, onAppInstall, `_direct_launch` | **Kept** (only menu labels changed) so the existing upload and playtest still apply |
| `Store` interface, `MemoryStore`, `devvitStore` adapter, `GameError`, UTC day-id helpers, identity-from-context pattern, self-test menu action, scheduler pre-generation, mock server harness | **Reused / adapted** (store gained `zSet`, `zCard`, `zRank`) |
| Puzzle generator, AFTERSIGNAL game service, API types, UI, tests | **Replaced** by the ECOGRID engine, service, UI, tests |

## Status legend
Implemented · **Auto** = covered by automated tests that were run · **Local** = exercised by hand in the browser pane against the in-memory mock server · **Reddit** = verified inside Reddit · **Unverified**

| Feature | Status |
|---|---|
| 19-hex axial board, adjacency, terrain generation (5 terrains) | Implemented, **Auto** |
| 12 species, data-driven relations, resolution order, no cascades/duplicates | Implemented, **Auto** |
| Resource model (integers, caps, no negative spend, explains rejections) | Implemented, **Auto** (incl. randomized runs) |
| Phases, 4 events + Spring Surge, mitigation, health model, collapse, ranking | Implemented, **Auto** |
| Deterministic daily challenge, solvable proof (beam search) over 40 days | Implemented, **Auto** |
| Server authority: replay validation, idempotent moves, concurrent submit handling, leaderboard, streaks, rollover | Implemented, **Auto** (on MemoryStore) |
| Hex UI, cards, placement preview, phase report, results, leaderboard, help, guided first placement, share + textarea fallback | Implemented, **Local** (one mobile-size playthrough to a collapse result) |
| Logged-out play (first placement only, login prompt) | Implemented, not exercised in browser |
| Redis persistence, atomics, scheduler, identity, Reddit rendering, WebView clipboard, mobile Reddit layout | **Unverified** — needs playtest + self-test menu action |

## Test results (run 2026-12-02 on this machine)
- `npm run test:unit`: **43 pass / 0 fail** (engine 25, server 18). `tsc --build` clean. `eslint`: 0 errors, 2 warnings. `vite build`: succeeds.
- Balance simulation (14 days × 25 runs per policy): random play wins 0.0%, a one-step-lookahead bot wins ~59%, a width-60 beam search wins ~93%
  (every day is guaranteed winnable by the width-24 search used at generation). Bot average final health ~80. Bloom is deliberately forgiving.
  No species is dead weight in the guard-rail test; Ember Fox is picked least by the greedy bot (~8% of offers) — see risks.

## Known issues / risks
1. Everything Redis/Reddit related is unverified in the real runtime (see table). MemoryStore executes each command atomically like Redis but is not Redis.
2. Crash safety is *idempotent recovery*, not transactions: moves use `hSetNX`; leaderboard and streak writes are repeated on every read of a finished run.
   Streak counters are read-modify-write; two simultaneous finalisations of one player compute identical values.
3. Daily generation takes ~0.5–1 s per day (up to a few seconds worst case). The scheduler and install trigger pre-generate it; if the cron does not fire the first player pays this.
4. (Resolved in Stage A) Stored runs are pinned to a registered engine version/fingerprint. Algorithm changes still need a manual version bump.
5. A balance-only measure was used (heuristic bots, not human play). Greedy win rate may over/under-state human difficulty. Predators are the weakest picks.
6. Mobile layout was checked only at 375×812 in the local harness, not inside Reddit's WebView. Species art is original SVG, functional but not final-quality.
7. Leaderboard shows top 25 and the player's own row; usernames are stored in Redis hashes (no deletion trigger implemented).
8. Not done: share-to-comment via Reddit API, push notifications, flair, archive of past days, accessibility audit beyond labels/contrast choices.
9. The playtest watcher (`devvit playtest`) redeploys on every saved file; the installed version may have changed while this work was in progress.

## Stage A — integrity and correctness fixes (committed as d8947fa; baseline c202929)
- **Engine versioning** (`shared/engine/rules.ts`): every challenge is stamped with its rules version and stored; runs pin it (`v` field). A build replays a stored day only if the version is in `ENGINE_REGISTRY` and the registry fingerprint still equals the fingerprint of the rule tables; otherwise the API returns a controlled 409 (`engine_unsupported` / `engine_changed`), never a 500, and never re-interprets old moves. `ENGINE_VERSION` is now 2; version 1 stays replayable through a code flag (`sameSpeciesAllowed`). Rule-table changes require a version bump (a test enforces it).
- **Oak self-feeding fixed (v2).** Same-species interactions are allowed only when a relation sets `sameSpecies: true` (none do). Regression tests cover all 12 species, all 144 ordered pairs, and the legacy v1 behaviour.
- **Explanations**: descriptions are flavour-only (a test forbids mechanical words); mechanical text is derived from the same config the engine uses (guide `notes`, relation text generated from `gain`).
- **Controlled errors** for damaged challenge data, damaged/unreplayable runs, invalid rule tables (`validateRules`).
- Generator seed is now `GENERATOR_VERSION` (unchanged value), so the rules fix does not reshuffle days.
- Tests: 73 pass (43 previous + 30 new). Nothing verified inside Reddit.

### Stage A final hardening (committed)
- **Canonical fingerprint** (`rules.ts`): 128-bit, built from fixed-order arrays; excludes presentation fields (display names, descriptions, colours, art, labels, relation ids, terrain counts); set-like data (tags, habitats, species/relations lists, hex cell order) sorted; phase order preserved; includes board adjacency and engine constants; validates tables first (`RulesInvalidError`). Pinned value `d10a9ad3a991dbb95f1ea9e79db8016a`, verified equal to the canonical form of the baseline commit's tables, so v1 and v2 stay registered. Stored challenges/runs carry only a version number, so no stored data is affected by the fingerprint format change.
- **Registered-version enforcement**: `generateChallenge` and the service refuse unregistered or inconsistent versions (`EngineVersionError` -> controlled 503); no fallback; stored challenges are never regenerated. Fixed an unhandled-rejection path this exposed in the in-flight generation cache.
- **Golden replay vectors** (11 fixed fixtures, baseline-engine oracle plus hand-derived cases, nine-mutation detection check): see `src/server/tests/golden/README.md` for guarantees and limits.
- Known limits: algorithm changes need a manual version bump; golden vectors are finite; old gameplay is preserved only while old code branches are kept.

## Stage C — release readiness (this commit)
Baseline verified at `d8947fa`, clean tree. No gameplay, species, resources, events, scoring or difficulty changes; the shipped config is engine v2 ("P11"). Stage B experiments (including DUNG) were scratch-only and are not in the repository.

Findings and fixes
- **P2 fixed** `npm run lint` failed on Windows (single-quoted glob) and therefore blocked `npm run deploy`. Now double-quoted; verified.
- **P2 fixed** Leaderboard read threw (HTTP 500) if any stored detail record was corrupt. Corrupt/`null` rows are now skipped. Regression tests fail without the fix (checked by reverting it).
- **P2 fixed** `createDailyPostOnce` claimed the day before creating the post; a failed creation blocked any retry that day. The claim is now released on failure. Not unit-tested (uses live Devvit modules); verified by review only.
- **P2 fixed** No global error handler: unexpected errors and unknown routes now return controlled JSON; the self-test menu route no longer throws.
- **Checked, not a defect**: `devvit.json` has no `permissions` block; the installed CLI 0.15.4 config resolver enables Redis and Reddit API by default when `post`/`menu` are configured. (Official docs could not be fetched from this environment; this comes from the installed package source.)
- **P3 open**: no Redis TTL/cleanup; no client UI tests; two react-refresh lint warnings.

Tests added (`src/server/tests/stageC.test.ts`, 5): restart/restore on a fresh service, two players same day isolation, storage unavailable then recovered with no partial write, corrupt and null leaderboard details. Already covered by earlier tests: duplicate/out-of-order submissions, invalid placements, corrupted runs, concurrent finishers, unsupported engine versions.

Results (2026-12-04): `npm run test:unit` 111 pass / 0 fail; `tsc --build` clean; `npm run lint` 0 errors / 2 warnings; `npm run build` succeeds (`dist/server/index.cjs`, `dist/client`).

Reddit runtime
- Verified: `devvit whoami` authenticated; `npm run dev` built, uploaded and installed v0.0.1.75 on `r/aftersignal_game_dev` (playtest URL printed).
- **Not verified**: opening the post, rendering, playing a game, persistence/leaderboard in real Redis, reload behaviour, error handling inside Reddit. The in-app browser blocks reddit.com, so these remain to be done manually by the owner. The Redis self-test menu item can be used for the Redis part.
