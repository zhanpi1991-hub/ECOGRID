// Stage A final hardening: canonical gameplay fingerprint and registered-version enforcement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EcoService, type EngineInfo } from '../core/ecogrid.ts';
import { MemoryStore } from '../core/memoryStore.ts';
import { GameError } from '../core/store.ts';
import { ENGINE_VERSION } from '../../shared/engine/config.ts';
import { generateChallenge, isDayId } from '../../shared/engine/daily.ts';
import {
  ENGINE_REGISTRY, EngineVersionError, RulesInvalidError, assertGeneratableVersion, canonicalRules, currentRules, engineSupport,
  fingerprintOf, rulesFingerprint, validateChallenge, validateRules, type RuleTables,
} from '../../shared/engine/rules.ts';
import { RELATIONS, SPECIES, relationText } from '../../shared/engine/species.ts';

const DAY = '2026-12-02';
const T0 = Date.parse('2026-12-02T10:00:00Z');
const PINNED = 'd10a9ad3a991dbb95f1ea9e79db8016a';
const FP = rulesFingerprint();
const user = (n: number) => ({ uid: `t2_h${n}`, name: `hard${n}` });

type SpeciesMut = { -readonly [K in keyof (typeof SPECIES)[number]]: (typeof SPECIES)[number][K] };
type RelMut = { -readonly [K in keyof (typeof RELATIONS)[number]]: (typeof RELATIONS)[number][K] };
type PhaseMut = { -readonly [K in keyof RuleTables['phases'][number]]: RuleTables['phases'][number][K] };
type Edit = [string, (r: RuleTables) => void];

function mutated(fn: (r: RuleTables) => void): RuleTables {
  const r = structuredClone(currentRules()) as RuleTables;
  fn(r);
  return r;
}
const sp = (r: RuleTables) => r.species as SpeciesMut[];
const rels = (r: RuleTables) => r.relations as RelMut[];
const phs = (r: RuleTables) => r.phases as PhaseMut[];
const firstNeedy = (r: RuleTables) => sp(r).find((s) => s.needs)!;

function setup(engine?: EngineInfo, store = new MemoryStore()) {
  const clock = { t: T0 };
  const svc = new EcoService({ store, now: () => clock.t, ...(engine ? { engine } : {}) });
  return { store, clock, svc };
}
const mkEngine = (version: number, registry: Record<number, { fingerprint: string }>, fingerprint = FP): EngineInfo => ({ version, registry, fingerprint });

// ======================= canonical gameplay fingerprint =======================
test('fingerprint format and pinned value: 128-bit, stable, equal to the registered v1/v2 value', () => {
  assert.match(rulesFingerprint(), /^[0-9a-f]{32}$/);
  assert.equal(rulesFingerprint(), PINNED, 'rule tables changed: bump ENGINE_VERSION and register a new fingerprint');
  assert.equal(ENGINE_REGISTRY[1]?.fingerprint, PINNED);
  assert.equal(ENGINE_REGISTRY[2]?.fingerprint, PINNED);
  assert.equal(fingerprintOf(canonicalRules()), rulesFingerprint());
  assert.equal(rulesFingerprint(), rulesFingerprint());
});

test('fingerprint ignores every presentation-only field', () => {
  const edits: Edit[] = [
    ['species name', (r) => { sp(r)[0]!.name = 'Renamed'; }],
    ['species description', (r) => { sp(r)[0]!.description = 'New flavour text.'; }],
    ['species art', (r) => { sp(r)[0]!.art = { primary: '#000000', secondary: '#ffffff' }; }],
    ['species balance notes', (r) => { sp(r)[0]!.balance = { tier: 'specialist', notes: 'changed' }; }],
    ['needs label', (r) => { firstNeedy(r).needs!.label = 'a different label'; }],
    ['relation label and text', (r) => { const x = rels(r)[3]!; x.label = 'New label'; x.text = relationText(x.label, x.gain); }],
    ['relation id', (r) => { rels(r)[3]!.id = 'renamed-relation'; }],
    ['event name, description, warning', (r) => { const e = r.events.DROUGHT!; e.name = 'Dry spell'; e.description = 'x'; e.warning = 'y'; }],
    ['terrain name', (r) => { (r.terrains.MEADOW as unknown as { name: string }).name = 'Grassland'; }],
    ['terrain description', (r) => { (r.terrains.MEADOW as unknown as { description: string }).description = 'x'; }],
    ['terrain colour', (r) => { (r.terrains.MEADOW as unknown as { color: string }).color = '#123456'; }],
    ['phase display name', (r) => { phs(r)[0]!.name = 'Spring'; }],
    ['terrain counts (generation only)', (r) => { r.terrainCounts.MEADOW = [4, 8]; }],
  ];
  for (const [name, fn] of edits) assert.equal(rulesFingerprint(mutated(fn)), PINNED, `${name} must not change the fingerprint`);
});

test('fingerprint ignores ordering of set-like data', () => {
  const edits: Edit[] = [
    ['tags order', (r) => { for (const s of sp(r)) s.tags = [...s.tags].reverse(); }],
    ['habitats order', (r) => { for (const s of sp(r)) s.habitats = [...s.habitats].reverse(); }],
    ['preferred order', (r) => { for (const s of sp(r)) s.preferred = [...s.preferred].reverse(); }],
    ['species list order', (r) => { (r as unknown as { species: unknown[] }).species = [...r.species].reverse(); }],
    ['relation list order', (r) => { (r as unknown as { relations: unknown[] }).relations = [...r.relations].reverse(); }],
    ['event table key order', (r) => { r.events = Object.fromEntries(Object.entries(r.events).reverse()); }],
    ['terrain table key order', (r) => { r.terrains = Object.fromEntries(Object.entries(r.terrains).reverse()); }],
    ['event pool order', (r) => { for (const p of phs(r)) p.eventPool = [...p.eventPool].reverse(); }],
    ['hex cell order', (r) => { r.hex.cells.reverse(); }],
    ['hex neighbour order', (r) => { for (const c of r.hex.cells) c.neighbors.reverse(); }],
    ['explicit zero equals a missing key', (r) => { rels(r).find((x) => Object.keys(x.gain).length === 0)!.gain = { energy: 0 }; }],
  ];
  for (const [name, fn] of edits) assert.equal(rulesFingerprint(mutated(fn)), PINNED, `${name} must not change the fingerprint`);
  // needs tags are a set too (no current species has two, so compare two synthetic tables)
  const a = mutated((r) => { firstNeedy(r).needs!.tags = ['plant', 'flowering']; });
  const b = mutated((r) => { firstNeedy(r).needs!.tags = ['flowering', 'plant']; });
  assert.equal(rulesFingerprint(a), rulesFingerprint(b));
  assert.notEqual(rulesFingerprint(a), PINNED);
});

test('fingerprint preserves ordering where it matters: the sequence of phases', () => {
  const swapped = mutated((r) => {
    const p = phs(r);
    [p[1], p[2]] = [p[2]!, p[1]!];
  });
  assert.deepEqual(validateRules(swapped), []);
  assert.notEqual(rulesFingerprint(swapped), PINNED);
});

test('fingerprint changes for every kind of gameplay change', () => {
  const edits: Edit[] = [
    ['species id', (r) => { sp(r)[11]!.id = 'rootkeeper2' as never; for (const x of rels(r)) if (x.from === 'rootkeeper') x.from = 'rootkeeper2' as never; }],
    ['role', (r) => { sp(r)[0]!.role = 'consumer'; }],
    ['tags', (r) => { sp(r)[0]!.tags = [...r.species[0]!.tags, 'woodland']; }],
    ['habitats', (r) => { sp(r)[0]!.habitats = [...r.species[0]!.habitats, 'FOREST']; }],
    ['preferred', (r) => { sp(r)[0]!.preferred = ['WETLAND']; }],
    ['cost', (r) => { sp(r)[3]!.cost.water += 1; }],
    ['produce', (r) => { sp(r)[0]!.produce.energy += 1; }],
    ['upkeep', (r) => { sp(r)[0]!.upkeep.water = 0; }],
    ['needs tags', (r) => { firstNeedy(r).needs!.tags = ['predator']; }],
    ['matureAfter', (r) => { sp(r)[3]!.matureAfter = 2; }],
    ['resilience', (r) => { sp(r)[0]!.resilience.frost = 3; }],
    ['regulates', (r) => { sp(r)[8]!.regulates = 3; }],
    ['relation from', (r) => { rels(r)[4]!.from = 'oak'; }],
    ['relation to', (r) => { rels(r)[4]!.to = 'predator'; }],
    ['relation gain', (r) => { const x = rels(r)[4]!; x.gain = { energy: 2 }; x.text = relationText(x.label, x.gain); }],
    ['relation sameSpecies', (r) => { rels(r)[7]!.sameSpecies = true; }],
    ['threshold', (r) => { phs(r)[2]!.threshold += 1; }],
    ['minLiving', (r) => { phs(r)[2]!.minLiving += 1; }],
    ['phase targets', (r) => { phs(r)[1]!.targets = { ...r.phases[1]!.targets, links: 9 }; }],
    ['phase event pool', (r) => { phs(r)[1]!.eventPool = ['DROUGHT']; }],
    ['event hit', (r) => { r.events.FROST!.hit = { energy: -6 }; }],
    ['event per-organism stress', (r) => { r.events.FROST!.perTick = { ...r.events.FROST!.perTick, perOrganism: { energy: -2 } }; }],
    ['event exemption threshold', (r) => { r.events.FROST!.perTick = { ...r.events.FROST!.perTick, exemptMin: 2 }; }],
    ['event stress key', (r) => { r.events.FROST!.stressKey = 'flood'; }],
    ['terrain preferred bonus', (r) => { r.terrains.MEADOW!.preferredBonus = 2; }],
    ['terrain surcharge', (r) => { r.terrains.FOREST!.surcharge = { water: 1 }; }],
    ['terrain resilience', (r) => { r.terrains.ROCKY!.resilience = { frost: 2 }; }],
    ['terrain plant penalty', (r) => { r.terrains.ROCKY!.plantPenalty = 2; }],
    ['stability species', (r) => { r.stabilitySpecies = 'oak'; }],
    ['board adjacency', (r) => {
      const a = r.hex.cells.find((c) => c.id === '0,0')!, b = r.hex.cells.find((c) => c.id === '1,0')!;
      a.neighbors = a.neighbors.filter((n) => n !== '1,0');
      b.neighbors = b.neighbors.filter((n) => n !== '0,0');
    }],
  ];
  for (const [name, fn] of edits) {
    const t = mutated(fn);
    assert.deepEqual(validateRules(t), [], `${name}: the test mutation must itself be valid`);
    assert.notEqual(rulesFingerprint(t), PINNED, `${name} must change the fingerprint`);
  }
});

test('the fingerprint is validated first: malformed configuration throws instead of producing a value', () => {
  const bad: Edit[] = [
    ['NaN cost', (r) => { sp(r)[0]!.cost.water = NaN; }],
    ['fractional gain', (r) => { rels(r)[0]!.gain = { energy: 1.5 }; }],
    ['unknown tag', (r) => { sp(r)[0]!.tags = ['dragon' as never]; }],
    ['non-integer event hit', (r) => { r.events.DROUGHT!.hit = { water: -2.5 }; }],
    ['negative terrain bonus', (r) => { r.terrains.MEADOW!.preferredBonus = -1; }],
    ['asymmetric hex adjacency', (r) => { const c = r.hex.cells.find((x) => x.id === '0,0')!; c.neighbors = c.neighbors.filter((n) => n !== '1,0'); }],
    ['wrong hex cell count', (r) => { r.hex.cells.pop(); }],
  ];
  for (const [name, fn] of bad) {
    assert.throws(() => rulesFingerprint(mutated(fn)), (e: unknown) => e instanceof RulesInvalidError && e.problems.length > 0, name);
  }
  assert.equal(engineSupport(ENGINE_VERSION, ENGINE_REGISTRY).ok, true);
});

// ======================= registered-version enforcement =======================
test('generation refuses unregistered engine versions with a controlled error and never falls back', () => {
  for (const v of [0, 3, 99, -1, 1.5, NaN, '2', null]) { // (undefined selects the default version, by design)
    assert.throws(
      () => generateChallenge(DAY, v as number),
      (e: unknown) => e instanceof EngineVersionError && e.code === 'engine_unsupported' && /not registered/.test(e.message),
      String(v),
    );
  }
  assert.throws(() => assertGeneratableVersion(5), EngineVersionError);
});

test('generation works for each registered version and stamps exactly that version', () => {
  for (const v of Object.keys(ENGINE_REGISTRY).map(Number)) {
    const ch = generateChallenge(DAY, v);
    assert.equal(ch.version, v);
    assert.deepEqual(validateChallenge(ch), []);
  }
  assert.equal(generateChallenge(DAY).version, ENGINE_VERSION, 'the default is the current version');
  assert.ok(ENGINE_REGISTRY[ENGINE_VERSION], 'the current version is registered');
  assert.ok(isDayId(DAY));
});

test('a registered version whose fingerprint no longer matches the loaded rules cannot create challenges', () => {
  assert.throws(
    () => generateChallenge(DAY, 2, { registry: ENGINE_REGISTRY, fingerprint: 'ffffffffffffffffffffffffffffffff' }),
    (e: unknown) => e instanceof EngineVersionError && e.code === 'engine_changed',
  );
  // a new version becomes usable only by registering it explicitly
  const ch = generateChallenge(DAY, 3, { registry: { ...ENGINE_REGISTRY, 3: { fingerprint: FP } } });
  assert.equal(ch.version, 3);
});

test('service: an unregistered current engine version cannot create a new day and stores nothing', async () => {
  const store = new MemoryStore();
  const { svc } = setup(mkEngine(7, { 2: { fingerprint: FP } }), store);
  await assert.rejects(() => svc.getChallenge(DAY), (e: unknown) => e instanceof GameError && e.code === 'engine_unsupported' && e.status === 503);
  await assert.rejects(() => svc.getRun(user(1)), (e: unknown) => e instanceof GameError && e.code === 'engine_unsupported');
  assert.equal(store.strings.size, 0, 'nothing was stored');
  assert.equal(store.hashes.size, 0);
});

test('service: a stored challenge is never regenerated, even if the running engine version is unregistered or newer', async () => {
  const store = new MemoryStore();
  const first = setup(undefined, store);
  const created = await first.svc.getChallenge(DAY);
  assert.equal(created.version, ENGINE_VERSION);
  const raw = store.strings.get(`eg:ch:${DAY}`);
  // (a) a build whose own version is NOT registered still serves the existing day, unchanged
  const orphan = setup(mkEngine(9, { 2: { fingerprint: FP } }), store);
  assert.equal(JSON.stringify(await orphan.svc.getChallenge(DAY)), JSON.stringify(created));
  assert.equal(store.strings.get(`eg:ch:${DAY}`), raw);
  assert.equal((await orphan.svc.getRun(user(1))).engineVersion, ENGINE_VERSION, 'players keep the rules the day was created under');
  // (b) a build with a newer registered version also keeps serving the stored challenge
  const newer = setup(mkEngine(3, { 2: { fingerprint: FP }, 3: { fingerprint: FP } }), store);
  assert.equal(JSON.stringify(await newer.svc.getChallenge(DAY)), JSON.stringify(created));
  assert.equal(store.strings.get(`eg:ch:${DAY}`), raw, 'bytes in the store are untouched');
  // (c) only a NEW day is created with the new version
  assert.equal((await newer.svc.getChallenge('2026-12-03')).version, 3);
});
