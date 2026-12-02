import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EcoService, type EngineInfo } from '../core/ecogrid.ts';
import { MemoryStore } from '../core/memoryStore.ts';
import { GameError } from '../core/store.ts';
import {
  ENGINE_VERSION, GRAZING_SLACK, STABILITY_CAP, STABILITY_REDUCTION, STABILITY_SPECIES, TERRAINS,
} from '../../shared/engine/config.ts';
import { generateChallenge } from '../../shared/engine/daily.ts';
import { describeSpecies } from '../../shared/engine/explain.ts';
import { CELL_IDS } from '../../shared/engine/hex.ts';
import { legalMoves } from '../../shared/engine/bots.ts';
import {
  ENGINE_REGISTRY, currentRules, engineSupport, rulesFingerprint, validateChallenge, validateRules,
  type RuleTables,
} from '../../shared/engine/rules.ts';
import { analyzeTick, newGame, primaryKey, type Placed } from '../../shared/engine/sim.ts';
import {
  RELATIONS, SPECIES, SPECIES_IDS, hasTag, matches, relationPairs, relationText, speciesOf,
} from '../../shared/engine/species.ts';
import type { Challenge, Move, SpeciesId, Terrain } from '../../shared/engine/types.ts';

const T0 = Date.parse('2026-12-02T10:00:00Z');
const DAY = '2026-12-02';
const user = (n: number) => ({ uid: `t2_s${n}`, name: `stage${n}` });
const mkEngine = (version: number, registry: Record<number, { fingerprint: string }>, fingerprint = rulesFingerprint()): EngineInfo => ({ version, registry, fingerprint });
const FP = rulesFingerprint();

function setup(engine?: EngineInfo, store = new MemoryStore(), start = T0) {
  const clock = { t: start };
  const svc = new EcoService({ store, now: () => clock.t, ...(engine ? { engine } : {}) });
  return { store, clock, svc };
}

const clone = <T,>(x: T): T => structuredClone(x);
function mutated(fn: (r: RuleTables) => void): RuleTables {
  const r = clone(currentRules()) as RuleTables;
  fn(r);
  return r;
}

// ================= rule tables =================
test('the shipped rule tables validate cleanly', () => {
  assert.deepEqual(validateRules(), []);
  assert.equal(SPECIES.length, 12);
});

test('invalid or missing species configuration is detected', () => {
  const cases: [string, (r: RuleTables) => void, RegExp][] = [
    ['duplicate species id', (r) => { (r.species as SpeciesIdMut[])[1]!.id = r.species[0]!.id; }, /duplicate species/],
    ['missing description', (r) => { (r.species as SpeciesIdMut[])[0]!.description = ''; }, /missing name, description or role/],
    ['no habitats', (r) => { (r.species as SpeciesIdMut[])[0]!.habitats = []; }, /no habitats/],
    ['preferred outside habitats', (r) => { (r.species as SpeciesIdMut[])[0]!.preferred = ['ROCKY']; }, /preferred terrain outside habitats/],
    ['unknown terrain', (r) => { (r.species as SpeciesIdMut[])[0]!.habitats = ['LAVA' as Terrain]; }, /unknown terrain/],
    ['negative cost', (r) => { (r.species as SpeciesIdMut[])[0]!.cost.water = -1; }, /non-negative integers/],
    ['fractional produce', (r) => { (r.species as SpeciesIdMut[])[0]!.produce.energy = 1.5; }, /non-negative integers/],
    ['resilience out of range', (r) => { (r.species as SpeciesIdMut[])[0]!.resilience.drought = 9; }, /resilience drought/],
    ['need nothing can satisfy', (r) => { (r.species as SpeciesIdMut[])[4]!.needs = { tags: ['predator'], label: 'x' }; (r.species as SpeciesIdMut[]).forEach((s) => { s.tags = s.tags.filter((t) => t !== 'predator'); }); }, /nothing can satisfy/],
    ['relation with unknown selector', (r) => { (r.relations as RelMut[])[0]!.from = 'dragon' as never; }, /unknown species or tag/],
    ['relation matching no species', (r) => { (r.relations as RelMut[])[0]!.to = 'predator' as never; (r.species as SpeciesIdMut[]).forEach((s) => { s.tags = s.tags.filter((t) => t !== 'predator'); }); }, /matches no species/],
    ['text out of sync with gain', (r) => { (r.relations as RelMut[])[0]!.gain = { energy: 5 }; }, /does not match label \+ gain/],
    ['relation that only links a species to itself', (r) => { const rel = (r.relations as RelMut[])[0]!; rel.from = 'oak'; rel.to = 'oak'; rel.text = relationText(rel.label, rel.gain); }, /itself/],
    ['phases not adding up', (r) => { (r.phases as PhaseMut[])[0]!.turns = 9; }, /phase turns/],
    ['phase with unknown event', (r) => { (r.phases as PhaseMut[])[1]!.eventPool = ['METEOR' as never]; }, /unknown event/],
    ['stability species missing', (r) => { r.stabilitySpecies = 'ghost'; }, /stability species/],
  ];
  for (const [name, fn, re] of cases) {
    const problems = validateRules(mutated(fn));
    assert.ok(problems.some((p) => re.test(p)), `${name}: expected ${re}, got ${JSON.stringify(problems)}`);
  }
});
type SpeciesIdMut = { -readonly [K in keyof (typeof SPECIES)[number]]: (typeof SPECIES)[number][K] };
type RelMut = { -readonly [K in keyof (typeof RELATIONS)[number]]: (typeof RELATIONS)[number][K] };
type PhaseMut = { -readonly [K in keyof RuleTables['phases'][number]]: RuleTables['phases'][number][K] };

test('rules fingerprint: stable, outcome-sensitive, wording-insensitive, and registered for the current version', () => {
  assert.equal(rulesFingerprint(), rulesFingerprint());
  assert.equal(ENGINE_REGISTRY[ENGINE_VERSION]?.fingerprint, rulesFingerprint(), 'bump ENGINE_VERSION / re-register when rule tables change');
  const cost = mutated((r) => { (r.species as SpeciesIdMut[])[0]!.cost.water += 1; });
  assert.notEqual(rulesFingerprint(cost), FP);
  const gain = mutated((r) => { const x = (r.relations as RelMut[])[0]!; x.gain = { energy: 2 }; x.text = relationText(x.label, x.gain); });
  assert.notEqual(rulesFingerprint(gain), FP);
  const threshold = mutated((r) => { (r.phases as PhaseMut[])[1]!.threshold += 1; });
  assert.notEqual(rulesFingerprint(threshold), FP);
  const words = mutated((r) => { (r.species as SpeciesIdMut[])[0]!.description = 'Completely new wording.'; const rel = (r.relations as RelMut[])[0]!; rel.label = 'new label'; rel.text = relationText(rel.label, rel.gain); });
  assert.equal(rulesFingerprint(words), FP, 'description edits must not invalidate stored runs');
});

// ================= same-species interactions =================
function pair(version: number, a: SpeciesId, b: SpeciesId) {
  const terrain: Record<string, Terrain> = {};
  for (const id of CELL_IDS) terrain[id] = 'MEADOW';
  const ch: Challenge = { version, dayId: DAY, terrain, start: { water: 9, nutrients: 9, energy: 9 }, events: ['BLOOM_SURGE', 'DROUGHT', 'FROST'], drafts: [], objectives: [] };
  const cells: Record<string, Placed> = { '0,0': { species: a, placedTurn: 1 }, '1,0': { species: b, placedTurn: 1 } };
  return analyzeTick(ch, cells, 3, 'BLOOM_SURGE');
}

test('regression: two adjacent Ancient Oaks no longer feed each other (rules v2)', () => {
  assert.equal(pair(2, 'oak', 'oak').links.length, 0);
  assert.equal(pair(2, 'oak', 'oak').delta.energy, 0);
});

test('legacy rules v1 still replay the old Oak behaviour exactly (so stored v1 runs never change)', () => {
  const links = pair(1, 'oak', 'oak').links;
  assert.deepEqual(links.map((l) => l.relation), ['oak-habitat', 'oak-habitat']);
});

test('no species interacts with its own kind in v2, and the set of accidental matches is exactly the known Oak case', () => {
  for (const s of SPECIES_IDS) assert.equal(pair(2, s, s).links.length, 0, `${s} must not link to another ${s}`);
  const accidental: string[] = [];
  for (const rel of RELATIONS) for (const s of SPECIES_IDS) if (matches(s, rel.from) && matches(s, rel.to)) accidental.push(`${rel.id}:${s}`);
  assert.deepEqual(accidental, ['oak-habitat:oak'], 'any new same-species match must be handled explicitly (sameSpecies flag or a narrower selector)');
  for (const rel of RELATIONS) assert.equal(rel.sameSpecies, false, `${rel.id} must not allow same-species`);
  for (const rel of RELATIONS) for (const [p, q] of relationPairs(rel)) assert.notEqual(p, q);
});

test('an explicit sameSpecies relation is the only way to allow a same-species pair', () => {
  const rel = { ...RELATIONS.find((r) => r.id === 'oak-habitat')!, sameSpecies: true };
  assert.equal(relationPairs(rel).some(([p, q]) => p === 'oak' && q === 'oak'), true);
  assert.equal(relationPairs(RELATIONS.find((r) => r.id === 'oak-habitat')!).some(([p, q]) => p === q), false);
});

// ================= interaction table == engine resolution =================
test('every one of the 144 ordered species pairs resolves exactly as the relation table declares', () => {
  const needProvider = (id: SpeciesId): SpeciesId | null => {
    const need = speciesOf(id).needs;
    if (!need) return null;
    return SPECIES_IDS.find((s) => need.tags.some((t) => hasTag(s, t))) ?? null;
  };
  const terrain: Record<string, Terrain> = {};
  for (const id of CELL_IDS) terrain[id] = 'MEADOW';
  const ch: Challenge = { version: ENGINE_VERSION, dayId: DAY, terrain, start: { water: 9, nutrients: 9, energy: 9 }, events: ['BLOOM_SURGE', 'DROUGHT', 'FROST'], drafts: [], objectives: [] };
  let checked = 0;
  for (const p of SPECIES_IDS) {
    for (const q of SPECIES_IDS) {
      const cells: Record<string, Placed> = { '0,0': { species: p, placedTurn: 1 }, '1,0': { species: q, placedTurn: 1 } };
      // Needs providers sit on the far side of each organism, adjacent to only that organism.
      const np = needProvider(p), nq = needProvider(q);
      if (np) cells['-1,0'] = { species: np, placedTurn: 1 };
      if (nq) cells['2,0'] = { species: nq, placedTurn: 1 };
      const links = analyzeTick(ch, cells, 3, 'BLOOM_SURGE').links.filter((l) => (l.provider === '0,0' && l.receiver === '1,0') || (l.provider === '1,0' && l.receiver === '0,0'));
      const actual = links.map((l) => `${l.provider === '0,0' ? p : q}>${l.receiver === '0,0' ? p : q}:${l.relation}`).sort();
      const expected: string[] = [];
      for (const rel of RELATIONS) {
        if (relationPairs(rel).some(([a, b]) => a === p && b === q)) expected.push(`${p}>${q}:${rel.id}`);
        if (relationPairs(rel).some(([a, b]) => a === q && b === p)) expected.push(`${q}>${p}:${rel.id}`);
      }
      assert.deepEqual(actual, [...new Set(expected)].sort(), `${p} next to ${q}`);
      checked++;
    }
  }
  assert.equal(checked, 144);
});

// ================= explanations vs configuration =================
const FORBIDDEN = /(water|nutrient|energy|wetland|meadow|forest|rocky|magical|need|require|pollinat|feed|produc|consum|regulat|starv|drought|frost|flood|blight|graze|prey|upkeep|cost|adjacent|beside|neighbo)/i;

test('species descriptions are flavour only: they cannot make mechanical claims that could contradict the engine', () => {
  for (const s of SPECIES) assert.doesNotMatch(s.description, FORBIDDEN, `${s.id}: "${s.description}"`);
});

test('relation text is generated from the gain, so the displayed number always matches the engine', () => {
  for (const rel of RELATIONS) {
    assert.equal(rel.text, relationText(rel.label, rel.gain));
    const total = Object.values(rel.gain).reduce((n, v) => n + (v ?? 0), 0);
    if (total === 0) assert.match(rel.text, /link only, no resource/);
    else for (const [k, v] of Object.entries(rel.gain)) assert.ok(rel.text.includes(`+${v} ${k[0]!.toUpperCase()}${k.slice(1)}`), `${rel.id}: ${rel.text}`);
  }
});

test('every species guide is derived from, and consistent with, the configuration', () => {
  const res = (r: { water: number; nutrients: number; energy: number }, sign = '') =>
    (['water', 'nutrients', 'energy'] as const).filter((k) => r[k] !== 0).map((k) => `${sign}${r[k]} ${k[0]!.toUpperCase()}${k.slice(1)}`);
  for (const s of SPECIES) {
    const g = describeSpecies(s.id);
    assert.deepEqual(g.cost, res(s.cost), `${s.id} cost`);
    assert.deepEqual(g.produces, res(s.produce, '+'), `${s.id} produces`);
    assert.deepEqual(g.upkeep, res(s.upkeep, '-'), `${s.id} upkeep`);
    assert.equal(g.needs, s.needs ? s.needs.label : null);
    assert.deepEqual(g.habitats, s.habitats.map((t) => TERRAINS[t].name));
    assert.deepEqual(g.preferred, s.preferred.map((t) => TERRAINS[t].name));
    // relations: every relation the species takes part in is listed, and nothing else
    const expectSupports = RELATIONS.filter((r) => relationPairs(r).some(([p]) => p === s.id)).length;
    const expectSupportedBy = RELATIONS.filter((r) => relationPairs(r).some(([, q]) => q === s.id)).length;
    assert.equal(g.supports.length, expectSupports, `${s.id} supports`);
    assert.equal(g.supportedBy.length, expectSupportedBy, `${s.id} supportedBy`);
    assert.ok(g.notes.length >= 1);
    if (s.matureAfter > 0) assert.match(g.maturity ?? '', new RegExp(String(s.matureAfter)));
    else assert.equal(g.maturity, null);
  }
});

test('Ancient Oak is not listed as supporting or being supported by other Oaks', () => {
  const g = describeSpecies('oak');
  assert.ok(g.supports.some((t) => /not other Oaks/.test(t)));
  assert.ok(!g.supports.some((t) => t.split(':')[0]!.includes('Ancient Oak')), 'oak must not list itself as a target');
  assert.ok(!g.supportedBy.some((t) => /oak shelters/i.test(t)), 'oak must not list itself as a source');
});

test('Silvergrass guide states the event-damage reduction and its cap from the real constants', () => {
  const notes = describeSpecies(STABILITY_SPECIES as SpeciesId).notes.join(' ');
  assert.ok(notes.includes(`by ${STABILITY_REDUCTION}`) && notes.includes(`capped at ${STABILITY_CAP}`), notes);
});

test('Glowwing: fed by either flowering plant, but only Moonflower gives it Energy (no Sunberry bonus exists)', () => {
  const g = describeSpecies('glowwing');
  assert.equal(g.needs, 'a flowering plant');
  assert.ok(g.supportedBy.some((t) => t.startsWith('Moonflower') && t.includes('+1 Energy')));
  assert.ok(!g.supportedBy.some((t) => t.includes('Sunberry')), 'Sunberry gives Glowwing nothing in the engine');
  // engine confirmation: Glowwing beside only a Sunberry gains no Energy from it
  const a = pair(ENGINE_VERSION, 'sunberry', 'glowwing');
  assert.equal(a.cells.find((c) => c.species === 'glowwing')!.production.energy, 0);
  const b = pair(ENGINE_VERSION, 'moonflower', 'glowwing');
  assert.equal(b.cells.find((c) => c.species === 'glowwing')!.production.energy, 1);
});

test('Dewbee: the Wetland bonus is for its OWN tile (not neighbouring Wetland), and the guide says so', () => {
  const g = describeSpecies('dewbee');
  assert.ok(g.notes.some((n) => /On Wetland it makes \+1 extra Water/.test(n)), g.notes.join(' | '));
  const terrain: Record<string, Terrain> = {};
  for (const id of CELL_IDS) terrain[id] = 'MEADOW';
  const base = (t: Record<string, Terrain>): Challenge => ({ version: ENGINE_VERSION, dayId: DAY, terrain: t, start: { water: 9, nutrients: 9, energy: 9 }, events: ['BLOOM_SURGE', 'DROUGHT', 'FROST'], drafts: [], objectives: [] });
  const cells: Record<string, Placed> = { '0,0': { species: 'sunberry', placedTurn: 1 }, '1,0': { species: 'dewbee', placedTurn: 1 } };
  const dewWater = (t: Record<string, Terrain>) => analyzeTick(base(t), cells, 3, 'BLOOM_SURGE').cells.find((c) => c.species === 'dewbee')!.production.water;
  assert.equal(dewWater(terrain), 1, 'meadow tile');
  assert.equal(dewWater({ ...terrain, '2,0': 'WETLAND', '1,-1': 'WETLAND' }), 1, 'neighbouring wetland gives nothing');
  assert.equal(dewWater({ ...terrain, '1,0': 'WETLAND' }), 2, 'own wetland tile gives +1');
});

test('Fern Deer: no hidden "diverse vegetation" bonus exists, and the guide does not claim one', () => {
  const g = describeSpecies('ferndeer');
  assert.doesNotMatch(JSON.stringify(g), /divers|varied/i);
  const one = analyzeTick(chOf(), { '0,0': { species: 'ferndeer', placedTurn: 1 }, '1,0': { species: 'silvergrass', placedTurn: 1 } }, 3, 'BLOOM_SURGE');
  const two = analyzeTick(chOf(), { '0,0': { species: 'ferndeer', placedTurn: 1 }, '1,0': { species: 'silvergrass', placedTurn: 1 }, '-1,0': { species: 'moonflower', placedTurn: 1 } }, 3, 'BLOOM_SURGE');
  const prod = (a: typeof one) => JSON.stringify(a.cells.find((c) => c.cell === '0,0')!.production);
  assert.equal(prod(one), prod(two), 'a second kind of plant changes nothing for Fern Deer');
});
function chOf(): Challenge {
  const terrain: Record<string, Terrain> = {};
  for (const id of CELL_IDS) terrain[id] = 'MEADOW';
  return { version: ENGINE_VERSION, dayId: DAY, terrain, start: { water: 9, nutrients: 9, energy: 9 }, events: ['BLOOM_SURGE', 'DROUGHT', 'FROST'], drafts: [], objectives: [] };
}

test('terrain-bonus notes match the engine for every species that produces something', () => {
  for (const s of SPECIES) {
    const pk = primaryKey(s.produce);
    if (!pk) continue;
    const g = describeSpecies(s.id);
    for (const t of s.preferred) {
      assert.ok(g.notes.some((n) => n.includes(`On ${TERRAINS[t].name} it makes +${TERRAINS[t].preferredBonus} extra`)), `${s.id} ${t}`);
    }
    // engine: a lone organism on a preferred vs a non-preferred terrain
    const prefT = s.preferred[0]!;
    const otherT = s.habitats.find((t) => !s.preferred.includes(t));
    if (!otherT || s.needs) continue;
    const mk = (t: Terrain): Challenge => ({ ...chOf(), terrain: { ...chOf().terrain, '0,0': t } });
    const at = (t: Terrain) => analyzeTick(mk(t), { '0,0': { species: s.id, placedTurn: 1 } }, 4, 'BLOOM_SURGE').cells[0]!.production[pk];
    const pen = (t: Terrain) => (hasTag(s.id, 'plant') && s.id !== STABILITY_SPECIES ? TERRAINS[t].plantPenalty : 0);
    assert.equal(at(prefT), Math.max(0, s.produce[pk] + TERRAINS[prefT].preferredBonus - pen(prefT)), `${s.id} on preferred ${prefT}`);
    assert.equal(at(otherT), Math.max(0, s.produce[pk] - pen(otherT)), `${s.id} on non-preferred ${otherT}`);
  }
});

test('grazing note quotes the real slack constant', () => {
  assert.ok(describeSpecies('mossrabbit').notes.some((n) => n.includes(`more than ${GRAZING_SLACK}`)));
  assert.ok(!describeSpecies('sunberry').notes.some((n) => /herbivore/.test(n)));
});

// ================= engine versioning (service level) =================
const dayKey = (uid: number) => `eg:run:${DAY}:${user(uid).uid}`;

test('new runs are created under the current engine version and pin it', async () => {
  const { svc, store } = setup();
  const v0 = await svc.getRun(user(1));
  assert.equal(v0.engineVersion, ENGINE_VERSION);
  const ch = await svc.getChallenge(DAY);
  assert.equal(ch.version, ENGINE_VERSION);
  const m = legalMoves(ch, newGame(ch))[0]!;
  const v1 = await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  assert.equal(v1.engineVersion, ENGINE_VERSION);
  assert.equal(store.hashes.get(dayKey(1))?.get('v'), String(ENGINE_VERSION));
});

test('an engine update does not change an active day: the stored challenge and existing runs keep working', async () => {
  const store = new MemoryStore();
  const old = setup(mkEngine(2, { 2: { fingerprint: FP } }), store);
  const ch = await old.svc.getChallenge(DAY);
  const m = legalMoves(ch, newGame(ch))[0]!;
  await old.svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  const raw = store.strings.get(`eg:ch:${DAY}`);
  // "deploy" a newer build (version 3) that still has v2 rules registered with the same tables
  const next = setup(mkEngine(3, { 2: { fingerprint: FP }, 3: { fingerprint: FP } }), store);
  const same = await next.svc.getChallenge(DAY);
  assert.equal(same.version, 2, 'today stays on the rules it was created under');
  assert.equal(store.strings.get(`eg:ch:${DAY}`), raw, 'the stored challenge was not regenerated or rewritten');
  const view = await next.svc.getRun(user(1));
  assert.deepEqual(view.moves, [m], 'existing run replays under compatible rules');
  assert.equal(view.engineVersion, 2);
  // new players today are still on version 2, so everyone on the day plays identical rules
  const m2 = legalMoves(same, newGame(same))[1]!;
  const v2 = await next.svc.placeMove(user(2), { turn: 1, species: m2.species, cell: m2.cell });
  assert.equal(v2.engineVersion, 2);
  assert.equal(store.hashes.get(dayKey(2))?.get('v'), '2');
});

test('the next day under a newer engine is created with the new version', async () => {
  const store = new MemoryStore();
  const next = setup(mkEngine(3, { 2: { fingerprint: FP }, 3: { fingerprint: FP } }), store, Date.parse('2026-12-03T01:00:00Z'));
  const ch = await next.svc.getChallenge('2026-12-03');
  assert.equal(ch.version, 3);
  const m = legalMoves(ch, newGame(ch))[0]!;
  await next.svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  assert.equal(store.hashes.get('eg:run:2026-12-03:t2_s1')?.get('v'), '3');
});

test('a challenge from an unsupported historical version gives a controlled error, never a 500, and is left untouched', async () => {
  for (const bad of [0, 99, -1]) {
    const store = new MemoryStore();
    const { svc } = setup(undefined, store);
    const real = await svc.getChallenge(DAY);
    const stamped = { ...real, version: bad };
    store.strings.set(`eg:ch:${DAY}`, JSON.stringify(stamped));
    await assert.rejects(() => svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === 'engine_unsupported' && e.status === 409 && /00:00 UTC/.test(e.message));
    await assert.rejects(() => svc.placeMove(user(1), { turn: 1, species: real.drafts[0]![0], cell: '0,0' }), (e: unknown) => e instanceof GameError && e.code === 'engine_unsupported');
    assert.equal(store.strings.get(`eg:ch:${DAY}`), JSON.stringify(stamped), 'the stored challenge is never rewritten');
    assert.equal(store.hashes.has(dayKey(1)), false, 'nothing was written for the player');
    assert.equal((await svc.leaderboard(user(1))).total, 0, 'the leaderboard stays readable');
  }
});

test('if the rule tables change without a version bump, runs are refused (engine_changed) instead of silently re-interpreted', async () => {
  const store = new MemoryStore();
  const a = setup(undefined, store);
  const ch = await a.svc.getChallenge(DAY);
  const m = legalMoves(ch, newGame(ch))[0]!;
  await a.svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  const changed = setup(mkEngine(ENGINE_VERSION, ENGINE_REGISTRY, 'ffffffffffffffff'), store);
  await assert.rejects(() => changed.svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === 'engine_changed' && e.status === 409);
  const before = JSON.stringify([...store.hashes.get(dayKey(1))!]);
  await assert.rejects(() => changed.svc.placeMove(user(1), { turn: 2, species: ch.drafts[1]![0], cell: '0,1' }), (e: unknown) => e instanceof GameError && e.code === 'engine_changed');
  assert.equal(JSON.stringify([...store.hashes.get(dayKey(1))!]), before, 'no move was written under the changed rules');
});

test('a run pinned to a different version than the day refuses to replay', async () => {
  const { svc, store } = setup();
  const ch = await svc.getChallenge(DAY);
  const m = legalMoves(ch, newGame(ch))[0]!;
  await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  store.hashes.get(dayKey(1))!.set('v', '1');
  await assert.rejects(() => svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === 'engine_changed');
});

test('engineSupport covers unsupported, mismatched and supported versions', () => {
  assert.equal(engineSupport(ENGINE_VERSION).ok, true);
  assert.equal(engineSupport(1).ok, true);
  for (const v of [0, 3, 1.5, '2', null, undefined, NaN]) {
    const r = engineSupport(v);
    assert.ok(!r.ok && r.code === 'engine_unsupported', String(v));
  }
  const r = engineSupport(ENGINE_VERSION, ENGINE_REGISTRY, 'deadbeefdeadbeef');
  assert.ok(!r.ok && r.code === 'engine_changed');
});

test('legacy v1 days remain playable end to end under the v1 behaviour', async () => {
  const store = new MemoryStore();
  const { svc } = setup(undefined, store);
  const legacy = generateChallenge(DAY, 1);
  assert.equal(legacy.version, 1);
  store.strings.set(`eg:ch:${DAY}`, JSON.stringify(legacy));
  const m = legalMoves(legacy, newGame(legacy))[0]!;
  const v = await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  assert.equal(v.engineVersion, 1);
  assert.equal(store.hashes.get(dayKey(1))?.get('v'), '1');
});

// ================= replay failures & damaged data =================
test('stored moves that cannot be replayed produce controlled errors, never unhandled exceptions', async () => {
  const bads: [string, Record<string, string>, string][] = [
    ['invalid JSON', { m1: '{oops' }, 'corrupt_run'],
    ['unknown species', { m1: JSON.stringify({ s: 'dragon', c: '0,0' }) }, 'corrupt_run'],
    ['missing cell', { m1: JSON.stringify({ s: 'sunberry' }) }, 'corrupt_run'],
    ['gap in turns', { m2: JSON.stringify({ s: 'sunberry', c: '0,0' }) }, 'corrupt_run'],
    ['off-board cell', { m1: JSON.stringify({ s: 'sunberry', c: '9,9' }) }, 'replay_failed'],
  ];
  for (const [name, fields, code] of bads) {
    const { svc, store } = setup();
    store.hashes.set(dayKey(1), new Map(Object.entries(fields)));
    await assert.rejects(() => svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === code && e.status === 409, name);
    await assert.rejects(() => svc.placeMove(user(1), { turn: 1, species: 'sunberry', cell: '0,0' }), (e: unknown) => e instanceof GameError, name);
  }
});

test('a stored move that became unaffordable or occupied reports replay_failed', async () => {
  const { svc, store } = setup();
  const ch = await svc.getChallenge(DAY);
  const m = legalMoves(ch, newGame(ch))[0]!;
  // the same hex twice: valid JSON, invalid history
  store.hashes.set(dayKey(1), new Map([['m1', JSON.stringify({ s: m.species, c: m.cell })], ['m2', JSON.stringify({ s: m.species, c: m.cell })]]));
  await assert.rejects(() => svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === 'replay_failed');
});

test('missing or damaged stored challenge data is rejected with a controlled error and never overwritten', async () => {
  const mk = async (patch: (c: Challenge) => unknown) => {
    const store = new MemoryStore();
    const { svc } = setup(undefined, store);
    const real = await svc.getChallenge(DAY);
    const broken = JSON.stringify(patch(clone(real)));
    store.strings.set(`eg:ch:${DAY}`, broken);
    await assert.rejects(() => svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === 'challenge_invalid' && e.status === 503);
    assert.equal(store.strings.get(`eg:ch:${DAY}`), broken, 'not regenerated over');
  };
  await mk((c) => ({ ...c, drafts: c.drafts.slice(0, 3) }));
  await mk((c) => ({ ...c, drafts: c.drafts.map((r) => [r[0], r[0], r[1]]) }));
  await mk((c) => ({ ...c, terrain: { '0,0': 'MEADOW' } }));
  await mk((c) => ({ ...c, events: ['DROUGHT', 'DROUGHT', 'DROUGHT'] }));
  await mk((c) => ({ ...c, start: { water: -1, nutrients: 1, energy: 1 } }));
  await mk((c) => { const { version, ...rest } = c; void version; return rest; });
  const store = new MemoryStore();
  store.strings.set(`eg:ch:${DAY}`, '{not json');
  const { svc } = setup(undefined, store);
  await assert.rejects(() => svc.getRun(null), (e: unknown) => e instanceof GameError && e.code === 'challenge_invalid');
  assert.deepEqual(validateChallenge(null), ['not an object']);
  assert.deepEqual(validateChallenge(generateChallenge(DAY)), []);
});

test('existing behaviour is unchanged for healthy data (stage A smoke)', async () => {
  const { svc } = setup();
  const v = await svc.getRun(user(9));
  assert.equal(v.status, 'playing');
  assert.equal(v.challenge.drafts.length, 1);
  void ({} as Move);
});
