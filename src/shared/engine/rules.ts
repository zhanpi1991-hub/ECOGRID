// Rules registry: validation of the rule tables, a fingerprint of everything that affects game
// outcomes, and the list of engine versions this build can replay.
//
// Versioning strategy (deliberately small):
//  * Every daily challenge is stamped with the rules version it was created under, and the day's
//    challenge is stored, so ALL players of that day play the same rules.
//  * A build can replay a stored challenge only if (a) its version is listed in ENGINE_REGISTRY and
//    (b) the registry fingerprint for that version still equals the fingerprint of the rule tables
//    in this build. Otherwise the server refuses with a controlled error. It never replays old
//    moves under new rules.
//  * Behaviour that differs between versions lives in code behind `version` checks (see
//    sameSpeciesAllowed in sim.ts). Data-table changes (costs, relations, thresholds...) change the
//    fingerprint and therefore make older versions unplayable, which is the safe outcome; to keep
//    old days playable after a table change, freeze the old tables as a new registry entry.
//
// WHAT THIS DOES NOT DO (read before relying on it):
//  * Configuration changes are detected by the canonical fingerprint below. ALGORITHM changes
//    (anything in sim.ts that is not data) are NOT detected. They require a deliberate
//    ENGINE_VERSION bump plus a version branch in the code, and a new golden replay vector.
//  * The golden replay vectors (src/server/tests/golden) catch known regression cases. They cannot
//    mathematically prove that all historical behaviour is preserved.
//  * Preserving old gameplay indefinitely requires keeping the old engine implementation available
//    and having the registry select it; today only one implementation exists, with a v1 branch.
import {
  COMPONENT_MAX, DRAFT_SIZE, ENGINE_VERSION, GRAZING_SLACK, PHASES, RESOURCE_CAP, RESOURCE_TARGET,
  STABILITY_CAP, STABILITY_REDUCTION, STABILITY_SPECIES, TERRAINS, TERRAIN_COUNTS, TOTAL_TURNS, EVENTS,
} from './config.ts';
import { CELLS, CELL_IDS, RADIUS } from './hex.ts';
import { hashString } from './rng.ts';
import { RELATIONS, SPECIES, isSpeciesId, relationText, type Relation } from './species.ts';
import {
  RESOURCE_KEYS, type EventDef, type PhaseDef, type SpeciesDef, type Tag, type Terrain,
} from './types.ts';

export type RuleTables = {
  species: readonly SpeciesDef[];
  relations: readonly Relation[];
  phases: readonly PhaseDef[];
  events: Record<string, EventDef>;
  terrains: Record<string, { preferredBonus: number; surcharge: Partial<Record<string, number>>; resilience: Partial<Record<string, number>>; plantPenalty: number }>;
  terrainCounts: Record<string, [number, number]>;
  stabilitySpecies: string;
  /** Board geometry: adjacency decides which organisms interact. */
  hex: { radius: number; cells: { id: string; neighbors: string[] }[] };
};

export const KNOWN_TAGS: readonly Tag[] = ['plant', 'flowering', 'herbivore', 'predator', 'animal', 'woodland', 'pollinator'];
export const KNOWN_TERRAINS: readonly Terrain[] = ['MEADOW', 'FOREST', 'WETLAND', 'ROCKY', 'MAGICAL_SOIL'];
const STRESS = ['drought', 'frost', 'flood', 'blight'];

export function currentRules(): RuleTables {
  return {
    species: SPECIES, relations: RELATIONS, phases: PHASES, events: EVENTS, terrains: TERRAINS,
    terrainCounts: TERRAIN_COUNTS, stabilitySpecies: STABILITY_SPECIES,
    hex: { radius: RADIUS, cells: CELLS.map((c) => ({ id: c.id, neighbors: [...c.neighbors] })) },
  };
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Returns a list of problems; an empty list means the tables are internally consistent. */
export function validateRules(r: RuleTables = currentRules()): string[] {
  const p: string[] = [];
  const ids = r.species.map((s) => s.id);
  if (r.species.length !== 12) p.push(`expected 12 species, found ${r.species.length}`);
  if (new Set(ids).size !== ids.length) p.push('duplicate species ids');
  for (const s of r.species) {
    const at = `species ${s.id}`;
    if (!s.name || !s.description || !s.role) p.push(`${at}: missing name, description or role`);
    if (s.habitats.length === 0) p.push(`${at}: no habitats`);
    for (const t of [...s.habitats, ...s.preferred]) if (!KNOWN_TERRAINS.includes(t)) p.push(`${at}: unknown terrain ${t}`);
    if (s.preferred.some((t) => !s.habitats.includes(t))) p.push(`${at}: preferred terrain outside habitats`);
    for (const t of s.tags) if (!KNOWN_TAGS.includes(t)) p.push(`${at}: unknown tag ${t}`);
    for (const group of [s.cost, s.produce, s.upkeep]) {
      for (const k of RESOURCE_KEYS) if (!isInt(group[k]) || group[k] < 0) p.push(`${at}: resource values must be non-negative integers`);
    }
    for (const k of STRESS) {
      const v = (s.resilience as Record<string, number>)[k];
      if (!isInt(v) || v < 0 || v > 3) p.push(`${at}: resilience ${k} must be an integer 0-3`);
    }
    if (!isInt(s.matureAfter) || s.matureAfter < 0) p.push(`${at}: bad matureAfter`);
    if (!isInt(s.regulates) || s.regulates < 0) p.push(`${at}: bad regulates`);
    if (s.needs) {
      if (s.needs.tags.length === 0) p.push(`${at}: empty needs`);
      for (const t of s.needs.tags) if (!KNOWN_TAGS.includes(t)) p.push(`${at}: needs unknown tag ${t}`);
      if (!r.species.some((o) => o.tags.some((t) => s.needs!.tags.includes(t)))) p.push(`${at}: nothing can satisfy its need`);
    }
  }
  const relIds = r.relations.map((x) => x.id);
  if (new Set(relIds).size !== relIds.length) p.push('duplicate relation ids');
  const valid = (sel: string) => ids.includes(sel as never) || KNOWN_TAGS.includes(sel as Tag);
  for (const rel of r.relations) {
    const at = `relation ${rel.id}`;
    if (!valid(rel.from) || !valid(rel.to)) p.push(`${at}: unknown species or tag`);
    else {
      // Match against the tables being validated, not the global ones.
      const hit = (s: SpeciesDef, sel: string) => s.id === sel || s.tags.includes(sel as Tag);
      const fromSp = r.species.filter((s) => hit(s, rel.from));
      const toSp = r.species.filter((s) => hit(s, rel.to));
      if (fromSp.length === 0 || toSp.length === 0) p.push(`${at}: matches no species`);
      if (!rel.sameSpecies && fromSp.length === 1 && toSp.length === 1 && fromSp[0]!.id === toSp[0]!.id) {
        p.push(`${at}: can only ever link a species to itself but sameSpecies is false`);
      }
    }
    for (const k of RESOURCE_KEYS) if (rel.gain[k] !== undefined && !isInt(rel.gain[k])) p.push(`${at}: gain must be integers`);
    if (rel.text !== relationText(rel.label, rel.gain)) p.push(`${at}: text does not match label + gain`);
  }
  if (r.phases.reduce((n, ph) => n + ph.turns, 0) !== TOTAL_TURNS) p.push('phase turns must add up to the total turns');
  for (const ph of r.phases) {
    if (ph.threshold < 0 || ph.threshold > 5 * COMPONENT_MAX) p.push(`phase ${ph.id}: threshold out of range`);
    if (ph.eventPool.length === 0) p.push(`phase ${ph.id}: no events`);
    for (const e of ph.eventPool) if (!r.events[e]) p.push(`phase ${ph.id}: unknown event ${e}`);
    for (const v of Object.values(ph.targets)) if (!isInt(v) || v <= 0) p.push(`phase ${ph.id}: targets must be positive integers`);
  }
  for (const e of Object.values(r.events)) {
    if (!e.name || !e.description || !e.warning) p.push(`event ${e.type}: missing text`);
    if (e.stressKey !== null && !STRESS.includes(e.stressKey)) p.push(`event ${e.type}: bad stress key`);
  }
  for (const t of KNOWN_TERRAINS) if (!r.terrains[t]) p.push(`terrain ${t} missing`);
  if (!ids.includes(r.stabilitySpecies as never)) p.push('stability species is not a species');
  if (r.terrainCounts && Object.values(r.terrainCounts).reduce((n, [lo]) => n + lo, 0) > 19) p.push('terrain minimums exceed 19 cells');
  // numeric fields that the canonical fingerprint serialises must be well-formed integers
  const intRes = (what: string, v: Partial<Record<string, number>> | undefined, allowNegative: boolean) => {
    for (const k of RESOURCE_KEYS) {
      const x = v?.[k];
      if (x !== undefined && (!isInt(x) || (!allowNegative && x < 0))) p.push(`${what}: ${k} must be an integer${allowNegative ? '' : ' >= 0'}`);
    }
  };
  for (const rel of r.relations) intRes(`relation ${rel.id} gain`, rel.gain, true);
  for (const e of Object.values(r.events)) {
    intRes(`event ${e.type} hit`, e.hit, true);
    intRes(`event ${e.type} perOrganism`, e.perTick?.perOrganism, true);
    if (!isInt(e.perTick?.exemptMin)) p.push(`event ${e.type}: exemptMin must be an integer`);
    if (e.perTick?.exemptKey !== null && !STRESS.includes(e.perTick?.exemptKey as string)) p.push(`event ${e.type}: bad exemptKey`);
  }
  for (const [k, t] of Object.entries(r.terrains)) {
    if (!isInt(t.preferredBonus) || t.preferredBonus < 0) p.push(`terrain ${k}: preferredBonus must be an integer >= 0`);
    if (!isInt(t.plantPenalty) || t.plantPenalty < 0) p.push(`terrain ${k}: plantPenalty must be an integer >= 0`);
    intRes(`terrain ${k} surcharge`, t.surcharge, false);
    for (const sk of STRESS) {
      const v = t.resilience?.[sk];
      if (v !== undefined && !isInt(v)) p.push(`terrain ${k}: resilience ${sk} must be an integer`);
    }
  }
  for (const ph of r.phases) {
    for (const f of ['turns', 'threshold', 'minLiving'] as const) if (!isInt(ph[f]) || ph[f] < 0) p.push(`phase ${ph.id}: ${f} must be an integer >= 0`);
    if (!isInt(ph.turns) || ph.turns < 1) p.push(`phase ${ph.id}: needs at least one turn`);
  }
  for (const [n, v] of Object.entries({ COMPONENT_MAX, GRAZING_SLACK, RESOURCE_CAP, RESOURCE_TARGET, STABILITY_CAP, STABILITY_REDUCTION, TOTAL_TURNS })) {
    if (!isInt(v) || v < 0) p.push(`constant ${n} must be an integer >= 0`);
  }
  if (r.hex) {
    const hexIds = r.hex.cells.map((c) => c.id);
    if (!isInt(r.hex.radius) || r.hex.radius < 1) p.push('hex radius invalid');
    if (hexIds.length !== 3 * r.hex.radius * (r.hex.radius + 1) + 1) p.push('hex cell count does not match its radius');
    if (new Set(hexIds).size !== hexIds.length) p.push('duplicate hex cell ids');
    for (const c of r.hex.cells) {
      for (const n of c.neighbors) {
        const other = r.hex.cells.find((o) => o.id === n);
        if (!other) p.push(`hex ${c.id}: unknown neighbour ${n}`);
        else if (!other.neighbors.includes(c.id)) p.push(`hex ${c.id}: adjacency to ${n} is not symmetric`);
      }
    }
  }
  return p;
}

export class RulesInvalidError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(`rule tables are invalid: ${problems.slice(0, 3).join('; ')}`);
    this.problems = problems;
  }
}

const triple = (r: Partial<Record<string, number>> | undefined): number[] => RESOURCE_KEYS.map((k) => r?.[k] ?? 0);
const stressVec = (r: Partial<Record<string, number>> | undefined): number[] => STRESS.map((k) => r?.[k] ?? 0);
const sortedStrings = (a: readonly string[]): string[] => [...a].sort();
const byJson = (a: unknown, b: unknown): number => {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * Canonical, presentation-free form of everything that decides game OUTCOMES when replaying a
 * stored run. Built only from arrays/tuples in a FIXED field order, so object-key order can never
 * change it. Rules for what is in and out:
 *  - OUT (presentation): species/terrain/phase/event display names, descriptions, warnings, colours,
 *    art, balance notes, relation labels and generated text, relation ids.
 *  - OUT (do not affect replaying a stored challenge): terrain counts, START_RESOURCES and DRAFT_SIZE
 *    (generation inputs; a stored challenge carries its own terrain/start/drafts).
 *  - SET-LIKE (sorted so order alone changes nothing): species list, tags, habitats, preferred,
 *    needs tags, relations, event/terrain tables, event pools, hex cell list and neighbour lists.
 *  - ORDERED (order is meaningful and preserved): the sequence of phases.
 *  - Missing resource/stress keys count as 0, so {} equals {energy: 0}.
 * Does NOT validate; use rulesFingerprint for the checked entry point.
 */
export function canonicalRules(r: RuleTables = currentRules()): unknown[] {
  return [
    'ecogrid-rules-fingerprint', 2,
    r.species.map((s) => [
      s.id, s.role, sortedStrings(s.tags), sortedStrings(s.habitats), sortedStrings(s.preferred),
      triple(s.cost), triple(s.produce), triple(s.upkeep), s.needs ? sortedStrings(s.needs.tags) : null,
      s.matureAfter, stressVec(s.resilience as Record<string, number>), s.regulates,
    ]).sort(byJson),
    r.relations.map((x) => [x.from, x.to, triple(x.gain), x.sameSpecies === true]).sort(byJson),
    r.phases.map((p) => [
      p.id, p.turns, p.threshold, p.minLiving, [p.targets.living, p.targets.links, p.targets.species, p.targets.resilience],
      sortedStrings(p.eventPool),
    ]),
    Object.entries(r.events).map(([k, e]) => [
      k, triple(e.perTick.perOrganism), e.perTick.exemptKey, e.perTick.exemptMin, e.perTick.producersOnly === true, triple(e.hit), e.stressKey,
    ]).sort(byJson),
    Object.entries(r.terrains).map(([k, t]) => [k, t.preferredBonus, triple(t.surcharge), stressVec(t.resilience), t.plantPenalty]).sort(byJson),
    r.stabilitySpecies,
    [COMPONENT_MAX, GRAZING_SLACK, RESOURCE_CAP, RESOURCE_TARGET, STABILITY_CAP, STABILITY_REDUCTION, TOTAL_TURNS],
    [r.hex.radius, r.hex.cells.map((c) => [c.id, sortedStrings(c.neighbors)]).sort(byJson)],
  ];
}

/** 128-bit non-cryptographic fingerprint (4 independently salted 32-bit hashes) of canonicalRules. */
export function fingerprintOf(canonical: unknown[]): string {
  const text = JSON.stringify(canonical);
  return ['a', 'b', 'c', 'd'].map((salt) => hashString(`${salt}:${text}`).toString(16).padStart(8, '0')).join('');
}

/**
 * The checked entry point: validates the tables first and throws RulesInvalidError if they are not
 * internally consistent, so a fingerprint is never computed from malformed configuration.
 */
export function rulesFingerprint(r: RuleTables = currentRules()): string {
  const problems = validateRules(r);
  if (problems.length > 0) throw new RulesInvalidError(problems);
  return fingerprintOf(canonicalRules(r));
}

/**
 * Versions this build can replay, with the rule-table fingerprint each was frozen against.
 * Version 1 and 2 share the same tables; they differ only in code (sameSpeciesAllowed).
 */
export const ENGINE_REGISTRY: Readonly<Record<number, { fingerprint: string; note: string }>> = {
  1: { fingerprint: 'd10a9ad3a991dbb95f1ea9e79db8016a', note: 'legacy: adjacent Ancient Oaks feed each other' },
  2: { fingerprint: 'd10a9ad3a991dbb95f1ea9e79db8016a', note: 'same-species interactions only when explicit' },
};

export type EngineSupportCode = 'engine_unsupported' | 'engine_changed' | 'rules_invalid';
export type EngineSupport = { ok: true } | { ok: false; code: EngineSupportCode; message: string };

export class EngineVersionError extends Error {
  code: EngineSupportCode;
  constructor(code: EngineSupportCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Can this build replay a challenge stamped with `version`? */
export function engineSupport(
  version: unknown,
  registry: Readonly<Record<number, { fingerprint: string }>> = ENGINE_REGISTRY,
  fingerprint?: string,
): EngineSupport {
  let fp: string;
  try {
    fp = fingerprint ?? rulesFingerprint();
  } catch {
    return { ok: false, code: 'rules_invalid', message: 'The game rules failed validation, so play is paused.' };
  }
  if (!isInt(version) || !registry[version]) {
    return { ok: false, code: 'engine_unsupported', message: 'Today’s challenge was created with a game version this build can no longer play. A new challenge arrives at 00:00 UTC.' };
  }
  if (registry[version]!.fingerprint !== fp) {
    return { ok: false, code: 'engine_changed', message: 'The game rules changed after today’s challenge was created, so saved runs cannot be replayed safely. A new challenge arrives at 00:00 UTC.' };
  }
  return { ok: true };
}

/**
 * Creating a NEW challenge is allowed only for a version that is explicitly registered AND still
 * consistent with the loaded rule tables. There is no fallback to another version.
 */
export function assertGeneratableVersion(
  version: unknown,
  registry: Readonly<Record<number, { fingerprint: string }>> = ENGINE_REGISTRY,
  fingerprint?: string,
): asserts version is number {
  const s = engineSupport(version, registry, fingerprint);
  if (!s.ok) {
    const why = s.code === 'engine_unsupported' ? `engine version ${String(version)} is not registered`
      : s.code === 'engine_changed' ? `engine version ${String(version)} no longer matches the loaded rule tables`
      : 'the rule tables are invalid';
    throw new EngineVersionError(s.code, `Cannot create a new daily challenge: ${why}.`);
  }
}

export const CURRENT_ENGINE_VERSION = ENGINE_VERSION;

/** Structural validation of a stored/received challenge. Returns problems; empty means well-formed. */
export function validateChallenge(x: unknown): string[] {
  const p: string[] = [];
  if (typeof x !== 'object' || x === null) return ['not an object'];
  const c = x as Record<string, unknown>;
  if (!isInt(c.version)) p.push('version missing');
  if (typeof c.dayId !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.dayId)) p.push('dayId invalid');
  const terrain = c.terrain as Record<string, unknown> | undefined;
  if (!terrain || typeof terrain !== 'object') p.push('terrain missing');
  else {
    for (const id of CELL_IDS) if (!KNOWN_TERRAINS.includes(terrain[id] as Terrain)) p.push(`terrain missing for ${id}`);
    if (Object.keys(terrain).length !== CELL_IDS.length) p.push('terrain has the wrong number of cells');
  }
  const s = c.start as Record<string, unknown> | undefined;
  if (!s || RESOURCE_KEYS.some((k) => !isInt(s[k]) || (s[k] as number) < 0)) p.push('start resources invalid');
  const ev = c.events;
  if (!Array.isArray(ev) || ev.length !== PHASES.length || ev.some((e, i) => !PHASES[i]!.eventPool.includes(e as never))) p.push('events invalid');
  const d = c.drafts;
  if (!Array.isArray(d) || d.length !== TOTAL_TURNS) p.push('drafts must have one round per turn');
  else for (const round of d) {
    if (!Array.isArray(round) || round.length !== DRAFT_SIZE || new Set(round).size !== DRAFT_SIZE || round.some((id) => !isSpeciesId(id))) p.push('draft round invalid');
  }
  if (!Array.isArray(c.objectives)) p.push('objectives missing');
  return p;
}
