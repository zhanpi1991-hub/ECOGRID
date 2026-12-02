// Golden replay vectors. See ./golden/README.md for exactly what these do and do not guarantee.
//
// The expected values in golden/vectors.json are FIXED, REVIEWED fixtures. This file never computes
// an expected value from the implementation under test: it only compares against stored literals
// (and a few hand-derived literals written below).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ENGINE_REGISTRY, validateChallenge } from '../../shared/engine/rules.ts';
import { applyPlacement, newGame, replay, type State } from '../../shared/engine/sim.ts';
import type { Challenge, Move } from '../../shared/engine/types.ts';
import { stateHash, triple } from './golden/canonical.ts';

type Triple = [number, number, number];
type Phase = {
  phase: string; event: string; survived: boolean; healthTotal: number; components: number[]; living: number; links: number;
  species: number; hit: Triple; mitigation: number; resourcesAfter: Triple;
};
type Vector = {
  id: string; description: string; covers: string[]; version: number; oracle: string; challenge: Challenge; moves: Move[];
  expect: {
    status: string; turn: number; finalResources: Triple; cellCount: number; stateHash: string; phases: Phase[];
    checkpoints: { turn: number; resourcesAfterGrowth: Triple; resourcesAfterPhaseCheck: Triple }[];
  };
};

const ROOT = new URL('../../../', import.meta.url);
const vectors: Vector[] = (JSON.parse(readFileSync(new URL('./golden/vectors.json', import.meta.url), 'utf8')) as { vectors: Vector[] }).vectors;
const byId = (id: string): Vector => {
  const v = vectors.find((x) => x.id === id);
  assert.ok(v, `missing vector ${id}`);
  return v;
};

/** Replays move by move, collecting resource checkpoints, using the given engine entry points. */
function run(
  ch: Challenge, moves: Move[],
  sim: { newGame: typeof newGame; applyPlacement: typeof applyPlacement } = { newGame, applyPlacement },
) {
  let s: State = sim.newGame(ch);
  const checkpoints: { turn: number; resourcesAfterGrowth: Triple; resourcesAfterPhaseCheck: Triple }[] = [];
  for (const m of moves) {
    s = sim.applyPlacement(ch, s, m);
    const last = s.log[s.log.length - 1]!;
    checkpoints.push({ turn: s.turn, resourcesAfterGrowth: triple(last.after), resourcesAfterPhaseCheck: triple(s.res) });
  }
  return { s, checkpoints };
}

function assertVector(v: Vector, sim?: Parameters<typeof run>[2]) {
  const { s, checkpoints } = run(v.challenge, v.moves, sim);
  assert.equal(s.status, v.expect.status, `${v.id} status`);
  assert.equal(s.turn, v.expect.turn, `${v.id} turn`);
  assert.deepEqual(triple(s.res), v.expect.finalResources, `${v.id} final resources`);
  assert.equal(Object.keys(s.cells).length, v.expect.cellCount, `${v.id} cells`);
  assert.deepEqual(checkpoints, v.expect.checkpoints, `${v.id} per-turn resources`);
  assert.deepEqual(
    s.phaseResults.map((p) => ({
      phase: p.phase, event: p.event, survived: p.survived, healthTotal: p.health.total,
      components: [p.health.resources, p.health.population, p.health.foodWeb, p.health.resilience, p.health.biodiversity],
      living: p.health.living, links: p.health.links, species: p.health.species, hit: triple(p.hit), mitigation: p.mitigation,
      resourcesAfter: triple(p.resourcesAfter),
    })),
    v.expect.phases, `${v.id} phase results`,
  );
  assert.equal(stateHash(s), v.expect.stateHash, `${v.id} full-state hash`);
}

// ---------------- the fixtures themselves ----------------
test('fixtures are well-formed, self-describing and use only valid challenge data', () => {
  assert.ok(vectors.length >= 10);
  assert.equal(new Set(vectors.map((v) => v.id)).size, vectors.length, 'unique ids');
  for (const v of vectors) {
    assert.deepEqual(validateChallenge(v.challenge), [], v.id);
    assert.equal(v.challenge.version, v.version, `${v.id}: vector version equals challenge version`);
    assert.ok(v.description.length > 20 && v.covers.length > 0 && v.oracle.length > 0, v.id);
    assert.match(v.expect.stateHash, /^[0-9a-f]{16}$/);
  }
});

test('every registered engine version has golden coverage including a completed game', () => {
  for (const version of Object.keys(ENGINE_REGISTRY).map(Number)) {
    const forVersion = vectors.filter((v) => v.version === version);
    assert.ok(forVersion.length >= 3, `engine v${version} needs golden vectors`);
    assert.ok(forVersion.some((v) => v.expect.status === 'complete'), `engine v${version} needs a completed game`);
    assert.ok(forVersion.some((v) => v.id.startsWith('oak-pair')), `engine v${version} needs the Ancient Oak case`);
  }
  for (const v of vectors) assert.ok(ENGINE_REGISTRY[v.version], `${v.id} uses an unregistered version`);
});

test('the fixtures cover the required behaviours', () => {
  const covers = new Set(vectors.flatMap((v) => v.covers));
  for (const need of ['production', 'consumption (upkeep)', 'Ancient Oak same-species interaction', 'complete game', 'failed survival check', 'cap clamp', 'zero clamp', 'starvation', 'overgrazing', 'maturity delay', 'magical soil surcharge']) {
    assert.ok(covers.has(need), `no vector covers "${need}"`);
  }
  assert.ok(vectors.some((v) => v.expect.phases.length === 3), 'a game with all three phase transitions');
  assert.ok(vectors.some((v) => v.expect.phases.some((p) => p.event === 'DROUGHT')) && vectors.some((v) => v.expect.phases.some((p) => p.event === 'BLIGHT')));
  assert.ok(vectors.some((v) => v.expect.phases.some((p) => p.event === 'FROST')) && vectors.some((v) => v.expect.phases.some((p) => p.event === 'FLOOD')));
  assert.ok(vectors.some((v) => v.expect.phases.some((p) => p.mitigation > 0)), 'silvergrass mitigation');
});

// ---------------- replay against fixed expectations ----------------
for (const v of vectors) {
  test(`golden replay: ${v.id} (engine v${v.version})`, () => assertVector(v));
}

test('golden replay through the public replay() entry point equals the step-by-step run', () => {
  for (const v of vectors) assert.equal(stateHash(replay(v.challenge, v.moves)), v.expect.stateHash, v.id);
});

// ---------------- hand-derived literals (written independently of the fixture file) ----------------
test('hand-derived: micro scenario resources and phase-1 health, worked out on paper', () => {
  // start 6/6/6.
  // T1 silvergrass (cost 0N) on Meadow: Water +1 base +1 Meadow bonus = +2 .................. -> 8/5/6
  // T2 moonflower (cost 1W 1N): Energy +1 +1 Meadow = +2, upkeep -1 Water; grass +2 Water ...... -> 8/4/8
  // T3 glowwing (cost 1N 1E), fed by the flower: nectar +1 Energy to glowwing; pollination +1 to
  //    the flower (2+1); flower upkeep -1 Water; grass +2 Water ............................... -> 9/3/11
  // Phase 1 check (Spring Surge, no hit): resources floor(20*min(3,6)/6)=10, population 3/3=20,
  // food web 2/2=20 (nectar + pollination), resilience 20 (no event), biodiversity 3/3=20 => 90.
  const v = byId('micro-hand-computed-v2');
  assert.deepEqual(v.expect.checkpoints.map((c) => c.resourcesAfterGrowth), [[8, 5, 6], [8, 4, 8], [9, 3, 11]]);
  const p = v.expect.phases[0]!;
  assert.deepEqual([p.healthTotal, p.components, p.living, p.links, p.species, p.survived], [90, [10, 20, 20, 20, 20], 3, 2, 3, true]);
  assert.equal(p.mitigation, 1, 'one living Silvergrass x reduction 1');
});

test('hand-derived: the v1/v2 Ancient Oak difference is exactly the oak-to-oak Energy', () => {
  // Oak #1 placed turn 1, Oak #2 turn 2; an Oak matures 1 turn after placement.
  //  turn 2: only Oak #1 is mature, so it receives +1 from Oak #2 under v1  -> v1 - v2 = 1
  //  turn 3: both mature, each receives +1 from the other                   -> 1 + 2 = 3
  const v1 = byId('oak-pair-v1').expect.checkpoints, v2 = byId('oak-pair-v2').expect.checkpoints;
  assert.deepEqual([0, 1, 2].map((i) => v1[i]!.resourcesAfterGrowth[2] - v2[i]!.resourcesAfterGrowth[2]), [0, 1, 3]);
  assert.notEqual(byId('oak-pair-v1').expect.stateHash, byId('oak-pair-v2').expect.stateHash);
});

test('Clamp vector: Energy is capped at 12 and Water floors at 0, never negative', () => {
  const v = byId('resource-clamps-v2');
  const all = v.expect.checkpoints.flatMap((c) => [...c.resourcesAfterGrowth, ...c.resourcesAfterPhaseCheck]);
  assert.ok(all.every((x) => x >= 0 && x <= 12));
  assert.ok(v.expect.checkpoints.some((c) => c.resourcesAfterGrowth[2] === 12), 'energy hit the cap');
  assert.ok(v.expect.checkpoints.some((c) => c.resourcesAfterGrowth[0] === 0), 'water hit zero');
});

test('versions that should agree do agree: full-win and collapse vectors have no adjacent Oaks, so v1 == v2', () => {
  for (const base of ['full-win-drought-frost', 'full-win-blight-flood', 'collapse-withering']) {
    assert.equal(byId(`${base}-v1`).expect.stateHash, byId(`${base}-v2`).expect.stateHash, base);
  }
});

// ---------------- the checks can actually fail ----------------
test('sensitivity: changing any input of a fixture changes the state hash', () => {
  for (const v of vectors) {
    const richer: Challenge = { ...v.challenge, start: { ...v.challenge.start, energy: v.challenge.start.energy + 1, water: v.challenge.start.water + 1 } };
    // start resources are capped by the board at 12, so compare only when the +1 changes the replay at all
    const s = replay(richer, v.moves);
    const changed = stateHash(s) !== v.expect.stateHash;
    const capped = v.challenge.start.energy >= 12 && v.challenge.start.water >= 12;
    assert.ok(changed || capped, `${v.id}: +1 start resources should change the outcome`);
  }
  const oak = byId('oak-pair-v1');
  assert.notEqual(stateHash(replay({ ...oak.challenge, version: 2 }, oak.moves)), oak.expect.stateHash, 'same moves under another rules version');
});

// ---------------- mutation check: deliberately broken engines must be caught ----------------
const MUTATIONS: { name: string; file: string; from: string; to: string }[] = [
  { name: 'overgrazing penalty doubled', file: 'sim.ts', from: 'delta.energy -= grazingExcess;', to: 'delta.energy -= grazingExcess * 2;' },
  { name: 'terrain preference bonus removed', file: 'sim.ts', from: 'production[pk] += tdef.preferredBonus;', to: 'production[pk] += 0;' },
  { name: 'maturity off by one', file: 'sim.ts', from: 'turn - p.placedTurn >= def.matureAfter', to: 'turn - p.placedTurn > def.matureAfter' },
  { name: 'resource cap removed', file: 'sim.ts', from: 'for (const k of RESOURCE_KEYS) res[k] = clamp(res[k] + a.delta[k], 0, RESOURCE_CAP);', to: 'for (const k of RESOURCE_KEYS) res[k] = Math.max(0, res[k] + a.delta[k]);' },
  { name: 'upkeep ignored', file: 'sim.ts', from: 'addInto(delta, def.upkeep, -1);', to: '' },
  { name: 'starvation rule broken', file: 'sim.ts', from: 'c.upkeep[k] > 0 && res[k] === 0', to: 'c.upkeep[k] > 0 && res[k] < 0' },
  { name: 'same-species interaction restored in v2', file: 'sim.ts', from: 'return version < 2 ? rel.from !== rel.to : rel.sameSpecies;', to: 'return rel.from !== rel.to;' },
  { name: 'event mitigation ignored', file: 'sim.ts', from: 'raw < 0 ? Math.min(0, raw + mitigation) : raw', to: 'raw' },
  { name: 'Frostfall threshold lowered by 1', file: 'config.ts', from: 'threshold: 88', to: 'threshold: 87' },
];

test('mutation check: every deliberately broken engine is caught by at least one golden vector', async () => {
  const srcDir = new URL('src/shared/engine/', ROOT);
  const work = new URL('dist/.golden-mutations/', ROOT); // project-local and git-ignored (node refuses to strip types under node_modules)
  const results: string[] = [];
  try {
    for (const [i, m] of MUTATIONS.entries()) {
      const dir = new URL(`m${i}/`, work);
      mkdirSync(dir, { recursive: true });
      writeFileSync(new URL('package.json', dir), '{ "type": "module" }\n');
      for (const f of readdirSync(srcDir).filter((x) => x.endsWith('.ts'))) copyFileSync(new URL(f, srcDir), new URL(f, dir));
      const target = new URL(m.file, dir);
      const text = readFileSync(target, 'utf8');
      assert.ok(text.includes(m.from), `mutation target not found (code changed?): ${m.name}`);
      writeFileSync(target, text.replace(m.from, m.to));
      const mutated = (await import(`${pathToFileURL(new URL('sim.ts', dir).pathname.replace(/^\/([A-Za-z]:)/, '$1')).href}?m=${i}`)) as { newGame: typeof newGame; applyPlacement: typeof applyPlacement };
      let caught = 0;
      for (const v of vectors) {
        try {
          assertVector(v, mutated);
        } catch {
          caught++;
        }
      }
      results.push(`${m.name}: caught by ${caught}/${vectors.length}`);
      assert.ok(caught >= 1, `NOT CAUGHT: ${m.name}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`golden mutation results:\n  ${results.join('\n  ')}`);
  assert.equal(results.length, MUTATIONS.length);
});

test('control: the unmutated engine passes every vector (so mutation failures are real)', () => {
  for (const v of vectors) assertVector(v);
});
