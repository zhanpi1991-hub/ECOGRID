# Golden replay vectors

`vectors.json` holds fixed, reviewed fixtures: a complete challenge, an ordered list of player moves, and the
expected result of replaying them (final status, per-turn resources, every phase result, and a 64-bit hash of the
full final state). `../golden.test.ts` replays each vector through the real engine and compares against those stored
values. **Expected values are never computed from the implementation under test.**

## How the expected values were obtained
- **Independent oracle.** Every vector except the hand-computed one was authored by running the *baseline commit's*
  engine (`c202929`, before any Stage A change), which is a separate implementation from the current one. The current
  engine was then required to reproduce those results exactly (11 of 11 agree).
- **Hand-derived.** `micro-hand-computed-v2` was worked out on paper (the arithmetic is in `golden.test.ts`), and the
  v1/v2 Ancient Oak difference is derived by hand (Energy differs by 0, 1, 3 after turns 1–3).
- The hash function is FNV-1a 64 implemented in `canonical.ts`, not the engine's own hash.

## Vectors
| id | version | what it pins down |
|---|---|---|
| micro-hand-computed-v2 | 2 | production, upkeep, preferred-terrain bonus, pollination links, phase-1 health (all hand-derived) |
| oak-pair-v1 / oak-pair-v2 | 1 / 2 | two adjacent Ancient Oaks: legacy self-feeding vs fixed behaviour; maturity; Bloom→Withering transition; drought stress |
| full-win-drought-frost-v1/v2 | 1 / 2 | a completed 8-placement game, three phase transitions, Drought then Frost, Silvergrass mitigation |
| full-win-blight-flood-v1/v2 | 1 / 2 | a completed game with Blight then Flood |
| collapse-withering-v1/v2 | 1 / 2 | surviving Bloom, failing the Withering check, run ends after turn 6 |
| resource-clamps-v2 | 2 | Energy clamped at the cap of 12, Water floored at 0, starvation, a Bloom collapse |
| overgrazing-rootkeeper-magical-v2 | 2 | overgrazing, Rootkeeper maturity delay, Magical Soil surcharge and Blight resilience, Blight then Flood, a Frostfall failure by 1 point |

`full-win-*` and `collapse-*` have identical v1 and v2 hashes on purpose: those boards contain no adjacent same-species
pairs, so the rules versions agree. The test asserts this.

## What the tests check
1. Every vector replays to exactly the stored values (status, turn, resources after each turn, phase results, state hash).
2. Every registered engine version has at least three vectors, a completed game and an Ancient Oak case.
3. Sensitivity: changing a vector's inputs (or its rules version) changes the hash.
4. **Mutation check:** the test copies the engine into `dist/.golden-mutations/` (git-ignored, removed afterwards),
   applies nine deliberate bugs (overgrazing doubled, terrain bonus removed, maturity off by one, resource cap removed,
   upkeep ignored, starvation rule broken, same-species interaction restored in v2, event mitigation ignored, a
   threshold lowered by one) and requires that at least one vector fails for each. If the code a mutation targets is
   refactored, the test fails loudly so the mutation can be updated.

## What these fixtures guarantee
- The behaviours listed above produce *exactly* these numbers under rules v1 and v2 today.
- An accidental change to those behaviours (formulas, clamps, ordering, event handling, thresholds, the v1 Oak quirk)
  fails the build.

## What they do NOT guarantee
- They are a finite set of known cases. They **cannot mathematically prove** that every historical run replays the same.
  A behaviour change that none of these vectors exercises will not be noticed.
- They do not detect *configuration* changes by themselves; the canonical rules fingerprint (`rules.ts`) does that.
- They do not detect algorithm changes automatically in the sense of forcing a version bump: a developer who changes
  the algorithm must deliberately bump `ENGINE_VERSION`, add a version branch, and add a vector for it.
- They do not preserve old gameplay by themselves. Keeping v1 playable relies on a code branch
  (`sameSpeciesAllowed` in `sim.ts`) that exists only while someone keeps it.

## When you change the engine
1. Configuration only (a number or relation): the fingerprint changes. Bump `ENGINE_VERSION`, register the new
   fingerprint in `ENGINE_REGISTRY`, and add vectors for the new version. Older versions become unplayable until their
   old tables are frozen as separate registry data.
2. Algorithm change: bump `ENGINE_VERSION`, keep the old behaviour behind a version check, register the version, add vectors.
3. Presentation only (names, descriptions, colours): nothing to do; the fingerprint ignores them.
4. Never regenerate `vectors.json` from the new code to make a failing test pass. A failing vector means behaviour changed.
