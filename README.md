# ECOGRID

*Survive the seasons. Build a world worth saving.*

**Status: ready for Reddit playtest, not yet verified inside Reddit's UI or published.** See `DEVELOPMENT_LOG.md` (Stage C) for exactly what was and was not verified.

**Tech stack:** Devvit Web 0.15.4 · React 19 · Tailwind 4 · Vite 8 · Hono 4 on Node (Devvit serverless) · Devvit Redis · TypeScript 6. The gameplay engine is a single pure TypeScript module shared by client and server. Gameplay configuration: the shipped engine v2 rule set ("P11"); no experimental variants are included.

A daily turn-based ecosystem strategy game for Reddit (Devvit Web). Every day all players get the **same** 19-hex world,
the same starting resources, the same three announced seasonal events and the same eight draft rounds of three organisms.
Pick one organism per turn, place it, connect it to its neighbours, and keep Water, Nutrients and Energy healthy through
**Bloom → Withering → Frostfall**. The daily leaderboard ranks seasons survived, then ecosystem health, biodiversity and food-web links.

> The Devvit app slug is still `aftersignal-game` (the previous project in this workspace). It was kept on purpose so the existing
> upload and playtest installation keep working. The old AFTERSIGNAL source is archived in `archive/aftersignal-src/`.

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

See `DEVELOPMENT_LOG.md` for verification status and known risks.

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
- `npm run dev` starts `devvit playtest`, which installs the build on `r/aftersignal_game_dev` and prints a playtest URL; keep a single watcher running.
- `npm run launch` runs `devvit publish` (public review/release). It is intentionally **not** part of the verified process.
- The daily post is created by the `daily-post` scheduler (00:00 UTC) and by the moderator menu item "Create a new post". The post claim is released if post creation fails, so a retry can still post that day.

## Known limitations
- Redis/Reddit behaviour was verified only on `MemoryStore` unit tests and by uploading a playtest build; in-Reddit gameplay was not driven in this environment.
- No Redis key expiry/cleanup of old days; usernames live in Redis hashes with no deletion trigger.
- Streak counters are read-modify-write (no transactions); balance was tuned with bots, not human play.
- Algorithm (not table) changes are not detected by the engine fingerprint; they require a manual `ENGINE_VERSION` bump.
- Client has no automated UI tests.

## Branding
- **Display name:** ECOGRID. **Tagline:** "Survive the seasons. Build a world worth saving." (used in the splash screen and daily post title).
- **Technical identifiers stay `aftersignal-game`** (`devvit.json` `name`, `package.json` name, playtest subreddit `r/aftersignal_game_dev`, Redis key prefix `eg:`). Changing them would create a different Devvit app; the display name and description are changed in the Developer Portal instead.
- **App icon:** `assets/icon.png` (1024x1024 PNG, under 500 KB), referenced by `marketingAssets.icon` in `devvit.json`.
- **Developer Portal (manual, owner account):** open https://developers.reddit.com/apps/aftersignal-game, set the display name to "ECOGRID" and the description to the tagline plus a one-line summary, and upload the icon if offered there.
