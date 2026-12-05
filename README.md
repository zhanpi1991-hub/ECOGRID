# ECOGRID

*Survive the seasons. Build a world worth saving.*

**Status:** manually playtested inside Reddit by the developer; source committed to GitHub ([zhanpi1991-hub/ECOGRID](https://github.com/zhanpi1991-hub/ECOGRID)); **Reddit publication and review have not been completed.** ECOGRID has not been published or approved by Reddit. See [Verification](#verification) for exactly what has and has not been checked.

**Tech stack:** Devvit Web 0.15.4 · React 19 · Tailwind 4 · Vite 8 · Hono 4 on Node (Devvit serverless) · Devvit Redis · TypeScript 6. The gameplay engine is a single pure TypeScript module shared by client and server. Gameplay configuration: the shipped engine v2 rule set ("P11"); no experimental variants are included.

A daily turn-based ecosystem strategy game for Reddit (Devvit Web). Every day all players get the **same** 19-hex world,
the same starting resources, the same three announced seasonal events and the same eight draft rounds of three organisms.
Pick one organism per turn, place it, connect it to its neighbours, and keep Water, Nutrients and Energy healthy through
**Bloom → Withering → Frostfall**. The daily leaderboard ranks seasons survived, then ecosystem health, biodiversity and food-web links.

> **Naming.** The product name is **ECOGRID**. The Devvit technical slug is `aftersignal-game`, and it remains unchanged on purpose: it
> identifies the existing Devvit application (upload, playtest installation and playtest subreddit `r/aftersignal_game_dev`), so changing it would
> create a different app. It is an internal identifier, not the user-facing product name. The earlier AFTERSIGNAL project that used this slug is
> archived in `archive/aftersignal-src/`.

## Run it
```powershell
npm install
npm run test:unit          # 111 tests (engine, golden replay, versioning, server, security, concurrency, storage failure)
npm run test:types
npm run lint
npm run build
npx devvit login           # once
npm run dev                # devvit playtest on r/aftersignal_game_dev
```
Local UI preview without Reddit (in-memory store, NOT Redis): `npm run build`, then
`node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/mock-server.ts` and open `http://localhost:5199/?as=1`
(`?as=2` for another player, `?as=anon` for a logged-out visitor).
Balance simulation: `node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/balance.ts 14 25`.

In the playtest subreddit, a moderator can run **ECOGRID: run Redis self-test** from the subreddit menu; it exercises `hSetNX`, `hIncrBy`,
sorted sets and the placement race against real Devvit Redis in an isolated key prefix and shows the result in a toast and the logs.

## Architecture
```
src/shared/engine/   pure deterministic TypeScript, shared by server AND client (no duplicated simulation)
  hex.ts        radius-2 axial board, 19 cells, adjacency
  config.ts     ALL balance numbers: resources, caps, phases, thresholds, events, terrain rules
  species.ts    the 12 species + the pairwise food-web relation table (data-driven)
  daily.ts      date-seeded challenge generator; retries until a search proves the day winnable
  sim.ts        placement validation, tick, events, health evaluation, ranking
  explain.ts    guides and placement previews for the UI
  bots.ts       random / greedy / beam-search players for balance and solvability
src/server/core/ecogrid.ts   authoritative service: stores moves only, replays them through the engine
src/server/core/store.ts     Store interface (Devvit Redis in prod, MemoryStore in tests)
src/server/routes/           /api/run, /api/move, /api/leaderboard + menu, trigger, scheduler endpoints
src/client/                  React UI: HexBoard, SVG species art, panels, game + splash entrypoints
```
- **Daily reset: 00:00 UTC.** The server clock is the only clock; the client never sends a date or seed.
- **Authority:** the server stores only the ordered list of placements per player/day (`eg:run:<day>:<uid>`, fields `m1..m8` written with `hSetNX`).
  State, results and ranks are always recomputed by replaying those moves, so scores cannot be forged. Future draft rounds are not sent to the browser.
- **Leaderboard:** a sorted set `eg:lb:<day>` with a packed integer score that reproduces the documented ranking order exactly, plus a details hash.
  Writes are idempotent and re-done every time a finished run is read, which repairs a crash between steps.
- **Resolution order** of a turn is documented at the top of `sim.ts` and covered by tests.

## Rules in one minute
12 species, 5 roles, 5 terrains, 3 resources (integers, cap 12). Each placed organism ticks every turn: production − upkeep − event stress.
Neighbours that help each other form gold **links** (+resources). Organisms missing a required neighbour are *unfed* and produce nothing;
a resource at 0 starves organisms that pay upkeep in it. At the end of each season the announced event hits, then health (five parts of 20) must
reach the season threshold with enough thriving organisms. Fail and the ecosystem collapses; your rank depends first on how far you got.

See `DEVELOPMENT_LOG.md` for development history and known risks.

## Verification
The categories below are kept separate on purpose.

**Automated checks** (run locally; Stage C, 2026-12-04):
- Unit tests: `npm run test:unit`, 111 tests, all passing. They run the engine and the server service against an in-memory store, not real Redis.
- Type checking (`npm run test:types`): clean. Linting (`npm run lint`): 0 errors, 2 `react-refresh` warnings. Production build (`npm run build`): succeeds.

**Manual Reddit playtest** (performed by the developer in Reddit, not automated tests). All 9 checks were completed:
1. The game opens inside Reddit.
2. The daily challenge loads.
3. Species placement works.
4. Seasonal phases can be completed.
5. Results are calculated correctly.
6. Game progress is saved.
7. The leaderboard displays correctly.
8. Reloading preserves player data.
9. Mobile rendering works.

**Not independently verified:** a passing manual playtest does not cover every infrastructure path. In particular, high-concurrency Redis behaviour
(many players finishing at once against real Devvit Redis), the scheduler firing at 00:00 UTC on a live subreddit, and behaviour across a UTC day
rollover with real traffic have not been checked independently. The moderator self-test menu item exists to exercise Redis atomics, but its results are not recorded here.

**Publication status:** not published. The current source is committed to GitHub; Reddit publication/review (`devvit publish`) has not been done.

## Engine versioning and its limits
Every daily challenge is stamped with the rules version it was created under; the stored day and every run of it keep
that version. A build replays a stored day only if the version is listed in `ENGINE_REGISTRY` and the registered
fingerprint equals the fingerprint of the loaded rule tables; otherwise the API answers with a controlled 409/503 and never
re-interprets old moves. New challenges can only be created for a registered, consistent version.
- **Configuration changes** are detected by the canonical gameplay fingerprint (`rulesFingerprint`): it ignores names, descriptions, colours
  and the order of set-like data, and validates the tables before hashing.
- **Algorithm changes are NOT detected automatically.** They require a deliberate `ENGINE_VERSION` bump with the old behaviour kept behind a version check.
- **Golden replay vectors** (`src/server/tests/golden/`) catch known regression cases but cannot prove all historical behaviour is preserved.
- **Preserving old gameplay indefinitely** requires keeping the old engine implementation available; today only one implementation exists, with a single v1 branch.

## Deploying / playtesting
- `npm run deploy` runs typecheck + lint then `devvit upload` (uploads a new app version; does not publish).
- `npm run dev` starts `devvit playtest`, which installs the build on `r/aftersignal_game_dev` and prints a playtest URL; keep a single watcher running. Open the printed URL in Reddit to test.
- `npm run launch` runs `devvit publish` (submits for Reddit review). It has **not** been run.
- The daily post is created by the `daily-post` scheduler (00:00 UTC) and by the moderator menu item "Create a new post". The post claim is released if post creation fails, so a retry can still post that day.

## Known limitations
- Automated tests use an in-memory store that mimics Redis command atomicity; they are not a substitute for real Redis. Real-Redis concurrency and scheduler behaviour were not independently verified (see Verification).
- Not yet published or reviewed by Reddit.
- No Redis key expiry/cleanup of old days; usernames live in Redis hashes with no deletion trigger.
- Streak counters are read-modify-write (no transactions); balance was tuned with bots, not human play.
- Algorithm (not table) changes are not detected by the engine fingerprint; they require a manual `ENGINE_VERSION` bump.
- Client has no automated UI tests.

## Branding
- **Product name:** ECOGRID. **Tagline:** "Survive the seasons. Build a world worth saving." (used in the splash screen and daily post title).
- **Technical identifiers stay `aftersignal-game`** (`devvit.json` `name`, `package.json` name, playtest subreddit `r/aftersignal_game_dev`) and the Redis key prefix stays `eg:`. The slug identifies the existing Devvit app and is intentionally not renamed; the user-facing display name and description are managed in the Developer Portal, not by `devvit.json` `name`.
- **App icon:** `assets/icon.png` (1024x1024 PNG, under 500 KB), referenced by `marketingAssets.icon` in `devvit.json`.
- **Developer Portal (manual, owner account):** the display name and description are set in the Developer Portal page for the existing app (https://developers.reddit.com/apps/aftersignal-game); the CLI has no command for this. Whether they are already set is not recorded in this repository.
