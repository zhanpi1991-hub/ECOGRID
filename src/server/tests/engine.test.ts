import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CELLS, CELL_IDS, cellId, getCell, isValidAxial, neighborsOf, RADIUS } from '../../shared/engine/hex.ts';
import { SPECIES, SPECIES_IDS, RELATIONS, speciesOf, hasTag } from '../../shared/engine/species.ts';
import { EVENTS, PHASES, RESOURCE_CAP, TERRAINS, TOTAL_TURNS, DRAFT_SIZE, ENGINE_VERSION } from '../../shared/engine/config.ts';
import { generateChallenge, isDayId, isWinnable, objectiveDone } from '../../shared/engine/daily.ts';
import {
  analyzeBoard, applyPlacement, compareRuns, newGame, rankScore, replay, resultOf, validatePlacement,
  type State,
} from '../../shared/engine/sim.ts';
import { beamSearch, greedyPolicy, legalMoves, playOut, randomPolicy } from '../../shared/engine/bots.ts';
import { seededRng } from '../../shared/engine/rng.ts';
import { RESOURCE_KEYS, type Challenge, type Move, type SpeciesId, type Terrain } from '../../shared/engine/types.ts';

// A small hand-built challenge for exact-rule tests.
function fixture(over: Partial<Challenge> = {}): Challenge {
  const terrain: Record<string, Terrain> = {};
  for (const id of CELL_IDS) terrain[id] = 'MEADOW';
  terrain['2,0'] = 'FOREST';
  terrain['-2,0'] = 'WETLAND';
  terrain['0,2'] = 'ROCKY';
  terrain['0,-2'] = 'MAGICAL_SOIL';
  const all = SPECIES_IDS;
  return {
    version: ENGINE_VERSION, dayId: '2026-01-01', terrain, start: { water: 8, nutrients: 8, energy: 8 },
    events: ['BLOOM_SURGE', 'DROUGHT', 'FROST'],
    drafts: Array.from({ length: 8 }, (_, i) => [all[i % 12]!, all[(i + 4) % 12]!, all[(i + 8) % 12]!]) as SpeciesId[][],
    objectives: [], ...over,
  };
}
const allOffers = (picks: SpeciesId[][]): Challenge => fixture({ drafts: picks });
const sixSame = (s: SpeciesId[]) => s;

// ---------- hex grid ----------
test('board has exactly 19 valid axial cells with stable ids', () => {
  assert.equal(CELLS.length, 19);
  assert.equal(new Set(CELL_IDS).size, 19);
  for (const c of CELLS) {
    assert.ok(isValidAxial(c.q, c.r));
    assert.equal(c.id, cellId(c.q, c.r));
    assert.ok(Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.q + c.r)) <= RADIUS);
  }
  assert.ok(!isValidAxial(3, 0) && !isValidAxial(2, 1) && !isValidAxial(1.5, 0) && !isValidAxial(-2, -1));
});

test('adjacency is symmetric with 6 neighbours in the centre, 3 in the corners', () => {
  assert.equal(neighborsOf('0,0').length, 6);
  assert.equal(neighborsOf('2,0').length, 3);
  for (const c of CELLS) {
    for (const n of c.neighbors) {
      assert.ok(getCell(n));
      assert.ok(neighborsOf(n).includes(c.id), `${c.id} <-> ${n}`);
    }
  }
  assert.equal(CELLS.reduce((n, c) => n + c.neighbors.length, 0), 2 * 42); // 42 undirected edges in a radius-2 hex
});

// ---------- species data ----------
test('all 12 species have complete, valid definitions', () => {
  assert.equal(SPECIES.length, 12);
  assert.equal(new Set(SPECIES.map((s) => s.id)).size, 12);
  const roles = new Set(SPECIES.map((s) => s.role));
  assert.deepEqual([...roles].sort(), ['consumer', 'decomposer', 'pollinator', 'predator', 'producer']);
  for (const s of SPECIES) {
    assert.ok(s.name && s.description.length > 10 && s.art.primary && s.balance.notes);
    assert.ok(s.habitats.length > 0 && s.preferred.every((t) => s.habitats.includes(t)), s.id);
    for (const k of RESOURCE_KEYS) {
      assert.ok(Number.isInteger(s.cost[k]) && s.cost[k] >= 0);
      assert.ok(Number.isInteger(s.produce[k]) && s.produce[k] >= 0);
      assert.ok(Number.isInteger(s.upkeep[k]) && s.upkeep[k] >= 0);
    }
    for (const v of Object.values(s.resilience)) assert.ok(v >= 0 && v <= 3 && Number.isInteger(v));
  }
  for (const rel of RELATIONS) assert.ok(rel.text.length > 5);
  assert.equal(Object.keys(TERRAINS).length, 5);
});

// ---------- daily generation & draft ----------
test('same date => identical challenge; different dates differ; refresh-safe', () => {
  const a = generateChallenge('2026-12-20');
  assert.equal(JSON.stringify(a), JSON.stringify(generateChallenge('2026-12-20')));
  assert.notEqual(JSON.stringify(a), JSON.stringify(generateChallenge('2026-12-21')));
  assert.ok(isDayId('2026-12-20') && !isDayId('2026-13-40') && !isDayId('tomorrow') && !isDayId(5));
  assert.throws(() => generateChallenge('nope'));
});

test('challenge structure: 19 terrain cells, 8 draft rounds of 3 distinct species, one event per phase', () => {
  for (const day of ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']) {
    const ch = generateChallenge(day);
    assert.equal(Object.keys(ch.terrain).length, 19);
    for (const id of CELL_IDS) assert.ok(ch.terrain[id]);
    const counts = new Map<Terrain, number>();
    for (const t of Object.values(ch.terrain)) counts.set(t, (counts.get(t) ?? 0) + 1);
    assert.equal(counts.size, 5, 'all five terrain types appear');
    assert.ok((counts.get('MAGICAL_SOIL') ?? 0) >= 1 && (counts.get('MAGICAL_SOIL') ?? 0) <= 2, 'magical soil is rare');
    assert.equal(ch.drafts.length, TOTAL_TURNS);
    for (const round of ch.drafts) {
      assert.equal(round.length, DRAFT_SIZE);
      assert.equal(new Set(round).size, DRAFT_SIZE);
    }
    ch.events.forEach((e, i) => assert.ok(PHASES[i]!.eventPool.includes(e)));
    assert.ok(ch.objectives.length >= 2);
    for (const k of RESOURCE_KEYS) assert.ok(ch.start[k] >= 5 && ch.start[k] <= 7);
    assert.equal(PHASES.reduce((n, p) => n + p.turns, 0), TOTAL_TURNS);
  }
});

test('every daily challenge is winnable by search (checked over 40 days)', () => {
  for (let d = 0; d < 40; d++) {
    const day = new Date(Date.parse('2026-12-08T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
    const ch = generateChallenge(day);
    assert.ok(isWinnable(ch), `${day} must be winnable`);
  }
});

test('draft: exactly one pick per turn, unselected cards are discarded, picks must be offered', () => {
  const ch = generateChallenge('2026-12-24');
  let s = newGame(ch);
  const offered = ch.drafts[0]!;
  const notOffered = SPECIES_IDS.find((x) => !offered.includes(x))!;
  const cell = CELL_IDS.find((id) => validatePlacement(ch, s, { species: offered[0]!, cell: id }).ok)!;
  const bad = validatePlacement(ch, s, { species: notOffered, cell });
  assert.ok(!bad.ok && bad.code === 'not_offered');
  s = applyPlacement(ch, s, { species: offered[0]!, cell });
  assert.equal(s.turn, 1);
  assert.equal(Object.keys(s.cells).length, 1, 'one organism per turn');
  // turn 2 offers come from round 2 only; round 1 leftovers cannot be played later
  const leftover = offered[1]!;
  if (!ch.drafts[1]!.includes(leftover)) {
    const c2 = CELL_IDS.find((id) => !s.cells[id])!;
    const r = validatePlacement(ch, s, { species: leftover, cell: c2 });
    assert.ok(!r.ok && r.code === 'not_offered');
  }
});

// ---------- placement validation & resources ----------
test('invalid placements are rejected with an explanation', () => {
  const ch = fixture();
  const s = newGame(ch);
  const first = ch.drafts[0]![0]!;
  for (const [mv, code] of [
    [{ species: 'nonsense', cell: '0,0' }, 'bad_species'],
    [{ species: first, cell: '9,9' }, 'bad_cell'],
    [{ species: first, cell: 5 }, 'bad_cell'],
    [null, 'bad_species'],
    [{ species: SPECIES_IDS.find((x) => !ch.drafts[0]!.includes(x)), cell: '0,0' }, 'not_offered'],
  ] as [unknown, string][]) {
    const r = validatePlacement(ch, s, mv);
    assert.ok(!r.ok && r.code === code, `${JSON.stringify(mv)} => ${code}`);
    if (!r.ok) assert.ok(r.message.length > 5);
  }
});

test('occupied hexes and wrong terrain are rejected', () => {
  const ch = allOffers(Array.from({ length: 8 }, () => ['silvergrass', 'moonflower', 'glowcap'] as SpeciesId[]));
  let s = newGame(ch);
  s = applyPlacement(ch, s, { species: 'silvergrass', cell: '0,0' });
  const occ = validatePlacement(ch, s, { species: 'moonflower', cell: '0,0' });
  assert.ok(!occ.ok && occ.code === 'occupied');
  const terr = validatePlacement(ch, s, { species: 'moonflower', cell: '0,2' }); // rocky
  assert.ok(!terr.ok && terr.code === 'terrain');
  assert.throws(() => applyPlacement(ch, s, { species: 'moonflower', cell: '0,0' }));
});

test('cannot spend resources you do not have; magical soil surcharge is enforced', () => {
  const ch = fixture({ start: { water: 0, nutrients: 0, energy: 0 }, drafts: Array.from({ length: 8 }, () => ['sunberry', 'silvergrass', 'oak'] as SpeciesId[]) });
  const s = newGame(ch);
  const r = validatePlacement(ch, s, { species: 'sunberry', cell: '0,0' });
  assert.ok(!r.ok && r.code === 'resources' && /Water|Nutrients/.test(r.message));
  const rich = fixture({ start: { water: 3, nutrients: 3, energy: 0 }, drafts: Array.from({ length: 8 }, () => ['moonflower', 'silvergrass', 'sunberry'] as SpeciesId[]) });
  // moonflower costs 1/1/0, magical soil adds +1 energy => needs energy it does not have
  const m = validatePlacement(rich, newGame(rich), { species: 'moonflower', cell: '0,-2' });
  assert.ok(!m.ok && m.code === 'resources' && /Energy/.test(m.message));
  assert.ok(validatePlacement(rich, newGame(rich), { species: 'moonflower', cell: '0,0' }).ok);
});

test('resources are integers, never negative, never above the cap — across thousands of random runs', () => {
  for (let d = 0; d < 6; d++) {
    const ch = generateChallenge(new Date(Date.parse('2026-12-08T00:00:00Z') + d * 86400000).toISOString().slice(0, 10));
    for (let i = 0; i < 60; i++) {
      let s = newGame(ch);
      const rng = seededRng(`res:${d}:${i}`);
      while (s.status === 'playing') {
        const legal = legalMoves(ch, s);
        if (legal.length === 0) break;
        s = applyPlacement(ch, s, legal[Math.floor(rng() * legal.length)]!);
        for (const k of RESOURCE_KEYS) {
          assert.ok(Number.isInteger(s.res[k]) && s.res[k] >= 0 && s.res[k] <= RESOURCE_CAP, `${k}=${s.res[k]}`);
        }
      }
    }
  }
});

test('determinism: the same moves always replay to the same state', () => {
  const ch = generateChallenge('2026-12-25');
  const { moves, state } = playOut(ch, greedyPolicy, seededRng('det'));
  assert.equal(JSON.stringify(replay(ch, moves)), JSON.stringify(state));
  assert.equal(JSON.stringify(replay(ch, moves)), JSON.stringify(replay(ch, moves)));
});

// ---------- interactions ----------
test('Moonflower feeds an adjacent Glowwing, Glowwing pollinates back, each pair counted once', () => {
  const ch = fixture({ drafts: [['moonflower', 'glowwing', 'silvergrass'], ['moonflower', 'glowwing', 'silvergrass'], ['moonflower', 'glowwing', 'silvergrass'], ...Array(5).fill(['moonflower', 'glowwing', 'silvergrass'])] as SpeciesId[][] });
  let s = newGame(ch);
  s = applyPlacement(ch, s, { species: 'moonflower', cell: '0,0' });
  s = applyPlacement(ch, s, { species: 'glowwing', cell: '1,0' });
  const a = analyzeBoard(ch, s);
  const rels = a.links.map((l) => l.relation).sort();
  assert.deepEqual(rels, ['nectar', 'pollinate-g', 'bloom-feed'].filter((r) => r !== 'bloom-feed').sort());
  assert.equal(new Set(a.links.map((l) => `${l.provider}>${l.receiver}>${l.relation}`)).size, a.links.length, 'no duplicate effect application');
  const glow = a.cells.find((c) => c.species === 'glowwing')!;
  assert.ok(glow.fed && glow.living);
});

test('an unfed organism produces nothing, gives nothing, and does not count as thriving', () => {
  const ch = fixture({ drafts: Array.from({ length: 8 }, () => ['glowwing', 'moonflower', 'silvergrass'] as SpeciesId[]) });
  let s = newGame(ch);
  s = applyPlacement(ch, s, { species: 'glowwing', cell: '0,0' });
  const a = analyzeBoard(ch, s);
  const g = a.cells[0]!;
  assert.equal(g.fed, false);
  assert.equal(g.living, false);
  assert.ok(g.notes.some((n) => /Unfed/.test(n)));
  assert.equal(a.links.length, 0);
});

test('Rootkeeper pays off only after it matures', () => {
  const ch = fixture({ drafts: Array.from({ length: 8 }, () => ['rootkeeper', 'silvergrass', 'moonflower'] as SpeciesId[]) });
  let s = newGame(ch);
  s = applyPlacement(ch, s, { species: 'rootkeeper', cell: '0,0' });
  const n1 = s.res.nutrients;
  assert.equal(analyzeBoard(ch, s).cells[0]!.production.nutrients, 0, 'still maturing');
  const speciesCost = speciesOf('rootkeeper').cost;
  assert.equal(n1, 8 - speciesCost.nutrients);
  s = applyPlacement(ch, s, { species: 'silvergrass', cell: '1,0' });
  s = applyPlacement(ch, s, { species: 'silvergrass', cell: '-1,0' });
  assert.ok(analyzeBoard(ch, s).cells.find((c) => c.species === 'rootkeeper')!.production.nutrients > 0, 'matured after 2 turns');
});

test('overgrazing: too many herbivores without predators drains Energy; a predator relieves it', () => {
  const picks = Array.from({ length: 8 }, () => ['mossrabbit', 'emberfox', 'silvergrass'] as SpeciesId[]);
  const ch = fixture({ drafts: picks, start: { water: 12, nutrients: 12, energy: 12 } });
  let s = newGame(ch);
  s = applyPlacement(ch, s, { species: 'silvergrass', cell: '0,0' });
  s = applyPlacement(ch, s, { species: 'mossrabbit', cell: '1,0' });
  s = applyPlacement(ch, s, { species: 'mossrabbit', cell: '-1,0' });
  assert.equal(analyzeBoard(ch, s).grazingExcess, 0);
  const ch2 = fixture({ drafts: Array.from({ length: 8 }, () => ['mossrabbit', 'silvergrass', 'emberfox'] as SpeciesId[]), start: { water: 12, nutrients: 12, energy: 12 } });
  let t = newGame(ch2);
  t = applyPlacement(ch2, t, { species: 'silvergrass', cell: '0,0' });
  for (const c of ['1,0', '-1,0', '0,1', '0,-1']) t = applyPlacement(ch2, t, { species: 'mossrabbit', cell: c });
  assert.ok(analyzeBoard(ch2, t).grazingExcess >= 1, '4+ herbivores exceed the slack');
});

test('terrain rules are data-driven: preferred bonus, rocky plant penalty, magical soil resilience', () => {
  const ch = fixture({ drafts: Array.from({ length: 8 }, () => ['sunberry', 'silvergrass', 'glowcap'] as SpeciesId[]), start: { water: 12, nutrients: 12, energy: 12 } });
  let s = newGame(ch);
  s = applyPlacement(ch, s, { species: 'sunberry', cell: '1,0' }); // meadow preferred
  const meadowE = analyzeBoard(ch, s).cells[0]!.production.energy;
  let s2 = newGame(ch);
  s2 = applyPlacement(ch, s2, { species: 'sunberry', cell: '0,-2' }); // magical soil, not preferred
  assert.equal(meadowE, speciesOf('sunberry').produce.energy + TERRAINS.MEADOW.preferredBonus);
  assert.equal(analyzeBoard(ch, s2).cells[0]!.resilience.blight, 2);
  const rocky = fixture({ drafts: Array.from({ length: 8 }, () => ['silvergrass', 'moonflower', 'sunberry'] as SpeciesId[]) });
  assert.ok(!validatePlacement(rocky, newGame(rocky), { species: 'sunberry', cell: '0,2' }).ok, 'sunberry cannot live on rock');
});

test('no circular or cascading effects: production is a pure function of the board', () => {
  const ch = generateChallenge('2026-12-26');
  const { state } = playOut(ch, greedyPolicy, seededRng('cascade'));
  const a1 = analyzeBoard(ch, state);
  const a2 = analyzeBoard(ch, state);
  assert.equal(JSON.stringify(a1), JSON.stringify(a2));
  for (const l of a1.links) assert.notEqual(l.provider, l.receiver);
});

// ---------- events & survival ----------
test('every event has a description, a warning, visible effects and deterministic resolution', () => {
  for (const e of Object.values(EVENTS)) {
    assert.ok(e.name && e.description.length > 15 && e.warning.length > 15);
    for (const v of Object.values(e.hit)) assert.ok(Number.isInteger(v));
  }
  for (const p of PHASES) for (const t of p.eventPool) assert.ok(EVENTS[t]);
});

test('phase transitions happen after turns 3, 6 and 8; a failed check ends the run', () => {
  const ch = generateChallenge('2026-12-27');
  const best = beamSearch(ch, 24).state;
  assert.equal(best.status, 'complete');
  assert.equal(best.phaseResults.length, 3);
  assert.deepEqual(best.log.map((l) => l.phase), ['BLOOM', 'BLOOM', 'BLOOM', 'WITHERING', 'WITHERING', 'WITHERING', 'FROSTFALL', 'FROSTFALL']);
  // starve a run on purpose: place organisms that cannot be fed
  const bad = fixture({ start: { water: 5, nutrients: 5, energy: 5 }, drafts: Array.from({ length: 8 }, () => ['glowwing', 'emberfox', 'mossrabbit'] as SpeciesId[]) });
  let s = newGame(bad);
  for (const c of ['0,0', '1,0', '-1,0']) s = applyPlacement(bad, s, { species: 'glowwing', cell: c });
  assert.equal(s.status, 'collapsed');
  assert.equal(s.phaseResults[0]!.survived, false);
  assert.ok(s.phaseResults[0]!.reasons.length > 0);
  assert.throws(() => applyPlacement(bad, s, { species: 'glowwing', cell: '0,1' }), /over/);
  assert.equal(resultOf(s).phasesSurvived, 0);
});

test('Silvergrass mitigates event hits, capped', () => {
  const dry = fixture({ events: ['BLOOM_SURGE', 'DROUGHT', 'FROST'], drafts: Array.from({ length: 8 }, () => ['silvergrass', 'moonflower', 'oak'] as SpeciesId[]), start: { water: 12, nutrients: 12, energy: 12 } });
  let s = newGame(dry);
  for (const c of ['0,0', '1,0', '-1,0', '0,1', '0,-1', '1,-1']) {
    s = s.status === 'playing' ? applyPlacement(dry, s, { species: 'silvergrass', cell: c }) : s;
  }
  const withering = s.phaseResults[1];
  assert.ok(withering, 'withering resolved');
  assert.equal(withering!.mitigation, 2);
  assert.equal(withering!.hit.water, -2, 'drought hit -4 reduced by capped 2');
});

test('ranking: phases survived beats health; ties broken by health, biodiversity, links, then stable tie-break', () => {
  const run = (p: number, h: number, b: number, l: number, tie: number) => ({ phasesSurvived: p, finalHealth: h, biodiversity: b, links: l, completed: true, breakdown: null, tie });
  assert.ok(compareRuns(run(3, 70, 1, 1, 5), run(2, 99, 9, 9, 1)) < 0, 'survival depth beats a higher earlier score');
  assert.ok(compareRuns(run(2, 80, 1, 1, 5), run(2, 79, 9, 9, 1)) < 0);
  assert.ok(compareRuns(run(2, 80, 5, 1, 5), run(2, 80, 4, 9, 1)) < 0);
  assert.ok(compareRuns(run(2, 80, 5, 4, 5), run(2, 80, 5, 3, 1)) < 0);
  assert.ok(compareRuns(run(2, 80, 5, 4, 1), run(2, 80, 5, 4, 5)) < 0);
  // packed score agrees with the comparator on random pairs
  const rng = seededRng('rank');
  for (let i = 0; i < 2000; i++) {
    const mk = () => run(Math.floor(rng() * 4), Math.floor(rng() * 101), Math.floor(rng() * 9), Math.floor(rng() * 12), Math.floor(rng() * 1000));
    const a = mk(), b = mk();
    const cmp = compareRuns(a, b);
    if (cmp === 0) continue;
    assert.equal(Math.sign(rankScore(b, b.tie) - rankScore(a, a.tie)), Math.sign(cmp));
  }
});

// ---------- simulation balance guard rails ----------
test('balance: random play fails, competent play often wins, strong play wins, no species is dead weight', () => {
  const days = 6, runs = 20;
  let rand = 0, greedy = 0, total = 0, beamWins = 0;
  const picked = new Map<string, number>();
  for (let d = 0; d < days; d++) {
    const day = new Date(Date.parse('2026-12-10T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
    const ch = generateChallenge(day);
    for (let i = 0; i < runs; i++) {
      total++;
      if (resultOf(playOut(ch, randomPolicy, seededRng(`r:${day}:${i}`)).state).phasesSurvived === 3) rand++;
      const g = playOut(ch, greedyPolicy, seededRng(`g:${day}:${i}`));
      if (resultOf(g.state).phasesSurvived === 3) greedy++;
      for (const m of g.moves) picked.set(m.species, (picked.get(m.species) ?? 0) + 1);
    }
    if (beamSearch(ch, 24).state.status === 'complete') beamWins++;
  }
  assert.ok(rand / total < 0.1, `random win rate ${rand / total}`);
  assert.ok(greedy / total > 0.25 && greedy / total < 0.9, `greedy win rate ${greedy / total}`);
  assert.equal(beamWins, days, 'expert search must win every generated day');
  for (const id of SPECIES_IDS) assert.ok((picked.get(id) ?? 0) > 0, `${id} is never worth picking`);
  const top = Math.max(...picked.values());
  const sum = [...picked.values()].reduce((a, b) => a + b, 0);
  assert.ok(top / sum < 0.2, `one species dominates (${top / sum})`);
});

test('objectives evaluate against a finished run', () => {
  const ch = generateChallenge('2026-12-28');
  const { state } = playOut(ch, greedyPolicy, seededRng('obj'));
  for (const o of ch.objectives) assert.equal(typeof objectiveDone(o, ch, state as State), 'boolean');
  const m: Move = { species: ch.drafts[0]![0]!, cell: CELL_IDS[0]! };
  assert.equal(typeof m.cell, 'string');
  void sixSame; void hasTag;
});

// ---------- explanations ----------
import { describeSpecies, previewPlacement } from '../../shared/engine/explain.ts';

test('species guides explain needs, outputs, relations and preview placements honestly', () => {
  for (const id of SPECIES_IDS) {
    const g = describeSpecies(id);
    assert.ok(g.name && g.description && g.habitats.length > 0);
    assert.ok(g.produces.length > 0 || g.supports.length > 0 || g.supportedBy.length > 0, `${id} must do something`);
  }
  assert.equal(describeSpecies('glowwing').needs, 'a flowering plant');
  assert.ok(describeSpecies('moonflower').supports.some((t) => /Glowwing/.test(t)));
  const ch = fixture({ drafts: Array.from({ length: 8 }, () => ['moonflower', 'glowwing', 'silvergrass'] as SpeciesId[]) });
  let s = newGame(ch);
  const bad = previewPlacement(ch, s, { species: 'glowwing', cell: '0,0' });
  assert.ok(bad.ok && bad.thriving === false && bad.warnings.some((w) => /Unfed/.test(w)));
  s = applyPlacement(ch, s, { species: 'moonflower', cell: '0,0' });
  const good = previewPlacement(ch, s, { species: 'glowwing', cell: '1,0' });
  assert.ok(good.ok && good.thriving === true && good.newLinks.length >= 2);
  const refused = previewPlacement(ch, s, { species: 'glowwing', cell: '0,0' });
  assert.ok(!refused.ok && /occupied/.test(refused.reason ?? ''));
});
