// The ECOGRID simulation. Pure, deterministic, integer-only.
//
// Order of resolution for every placement turn (documented contract, covered by tests):
//   1. VALIDATE the move against the current state (offer, cell, occupancy, terrain, resources).
//   2. PAY the cost (species cost + terrain surcharge) and place the organism.
//   3. TICK, in this order:
//      a. Needs: each organism is "fed" if an adjacent neighbour satisfies its need (static adjacency).
//      b. Relations: iterate cells in stable id order, neighbours in fixed direction order; a pair
//         relation applies once per (provider, receiver, relation) and only between fed organisms.
//      c. Production: base (if fed and mature) + terrain preference bonus + terrain plant penalty + relation gains.
//      d. Upkeep: every organism pays its upkeep (fed or not).
//      e. Environmental stress of the current phase: per organism without enough resilience.
//      f. Overgrazing: herbivore pressure beyond predator regulation + slack drains Energy.
//      g. Apply the net change, clamped to [0, RESOURCE_CAP].
//   4. If this was the last placement of a phase: apply the (mitigated) event hit, evaluate ecosystem
//      health, and decide survival. A failed check ends the run.
// Relations never depend on other relations' output, so no effect can cascade or repeat.
import {
  COMPONENT_MAX, GRAZING_SLACK, PHASES, RESOURCE_CAP, RESOURCE_TARGET, STABILITY_CAP, STABILITY_REDUCTION,
  EVENTS, STABILITY_SPECIES, TERRAINS, TOTAL_TURNS,
} from './config.ts';
import { getCell, neighborsOf } from './hex.ts';
import { CELL_IDS } from './hex.ts';
import { RELATIONS, hasTag, isSpeciesId, matches, speciesOf, type Relation } from './species.ts';
import {
  RESOURCE_KEYS,
  type Challenge, type EventType, type Move, type PhaseId, type Res, type ResourceKey, type SpeciesId, type StressKey,
} from './types.ts';

export type Placed = { species: SpeciesId; placedTurn: number };

export type HealthBreakdown = {
  resources: number;
  population: number;
  foodWeb: number;
  resilience: number;
  biodiversity: number;
  total: number;
  living: number;
  links: number;
  species: number;
  resilienceSum: number;
  targets: { living: number; links: number; species: number; resilience: number };
};

export type PhaseResult = {
  phase: PhaseId;
  event: EventType;
  survived: boolean;
  health: HealthBreakdown;
  resourcesBefore: Res;
  hit: Res;
  mitigation: number;
  resourcesAfter: Res;
  threshold: number;
  minLiving: number;
  reasons: string[];
};

export type TurnLog = { turn: number; phase: PhaseId; before: Res; after: Res; notes: string[] };

export type State = {
  turn: number; // placements completed
  cells: Record<string, Placed>;
  res: Res;
  phaseResults: PhaseResult[];
  status: 'playing' | 'collapsed' | 'complete';
  log: TurnLog[];
};

export type Link = { provider: string; receiver: string; relation: string; text: string };

export type CellAnalysis = {
  cell: string;
  species: SpeciesId;
  fed: boolean;
  mature: boolean;
  production: Res;
  upkeep: Res;
  stress: Res;
  starving: ResourceKey[];
  living: boolean;
  resilience: Record<StressKey, number>;
  notes: string[];
};

const zero = (): Res => ({ water: 0, nutrients: 0, energy: 0 });
const addInto = (a: Res, b: Partial<Res>, sign = 1) => {
  for (const k of RESOURCE_KEYS) a[k] += sign * (b[k] ?? 0);
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const minRes = (r: Res) => Math.min(r.water, r.nutrients, r.energy);
export const cloneRes = (r: Res): Res => ({ water: r.water, nutrients: r.nutrients, energy: r.energy });

// ---------- phases ----------
export function phaseIndexForTurn(turn: number): number {
  // turn is 1-based placement number
  let acc = 0;
  for (let i = 0; i < PHASES.length; i++) {
    acc += PHASES[i]!.turns;
    if (turn <= acc) return i;
  }
  return PHASES.length - 1;
}
export const isPhaseEnd = (turn: number): boolean => {
  let acc = 0;
  for (const p of PHASES) {
    acc += p.turns;
    if (turn === acc) return true;
  }
  return false;
};

// ---------- state ----------
export function newGame(ch: Challenge): State {
  return { turn: 0, cells: {}, res: cloneRes(ch.start), phaseResults: [], status: 'playing', log: [] };
}

export function costOf(species: SpeciesId, terrain: keyof typeof TERRAINS): Res {
  const c = cloneRes(speciesOf(species).cost);
  addInto(c, TERRAINS[terrain].surcharge);
  return c;
}

export type Rejection = { ok: false; code: 'finished' | 'bad_species' | 'not_offered' | 'bad_cell' | 'occupied' | 'terrain' | 'resources'; message: string };
export type Accepted = { ok: true; cost: Res };

const RES_LABEL: Record<ResourceKey, string> = { water: 'Water', nutrients: 'Nutrients', energy: 'Energy' };

export function validatePlacement(ch: Challenge, state: State, move: unknown): Accepted | Rejection {
  if (state.status !== 'playing' || state.turn >= TOTAL_TURNS) {
    return { ok: false, code: 'finished', message: 'This run is already over.' };
  }
  const m = move as Partial<Move> | null;
  if (!m || !isSpeciesId(m.species)) return { ok: false, code: 'bad_species', message: 'Unknown species.' };
  const offered = ch.drafts[state.turn];
  if (!offered || !offered.includes(m.species)) {
    return { ok: false, code: 'not_offered', message: 'That species is not one of this turn’s three choices.' };
  }
  if (typeof m.cell !== 'string' || !getCell(m.cell)) return { ok: false, code: 'bad_cell', message: 'That hex is not on the board.' };
  if (state.cells[m.cell]) return { ok: false, code: 'occupied', message: 'That hex is already occupied.' };
  const terrain = ch.terrain[m.cell];
  if (!terrain) return { ok: false, code: 'bad_cell', message: 'That hex is not on the board.' };
  const def = speciesOf(m.species);
  if (!def.habitats.includes(terrain)) {
    return { ok: false, code: 'terrain', message: `${def.name} cannot live on ${TERRAINS[terrain].name}.` };
  }
  const cost = costOf(m.species, terrain);
  for (const k of RESOURCE_KEYS) {
    if (cost[k] > state.res[k]) {
      return { ok: false, code: 'resources', message: `Needs ${cost[k]} ${RES_LABEL[k]} but you only have ${state.res[k]}.` };
    }
  }
  return { ok: true, cost };
}

// ---------- analysis ----------
function effectiveResilience(species: SpeciesId, terrain: keyof typeof TERRAINS): Record<StressKey, number> {
  const base = speciesOf(species).resilience;
  const t = TERRAINS[terrain].resilience;
  return {
    drought: base.drought + (t.drought ?? 0),
    frost: base.frost + (t.frost ?? 0),
    flood: base.flood + (t.flood ?? 0),
    blight: base.blight + (t.blight ?? 0),
  };
}

export function primaryKey(p: Res): ResourceKey | null {
  let best: ResourceKey | null = null;
  let v = 0;
  for (const k of ['energy', 'nutrients', 'water'] as const) {
    if (p[k] > v) {
      v = p[k];
      best = k;
    }
  }
  return best;
}

/**
 * Version 1 (legacy) only blocked same-species pairs when a relation had identical from/to, which
 * let two adjacent Ancient Oaks feed each other. It is kept ONLY so stored v1 runs replay exactly as
 * they were played. From version 2 a same-species pair is allowed only if the relation says so.
 */
export function sameSpeciesAllowed(version: number, rel: Relation): boolean {
  return version < 2 ? rel.from !== rel.to : rel.sameSpecies;
}

export type TickAnalysis = {
  cells: CellAnalysis[];
  links: Link[];
  delta: Res;
  grazingExcess: number;
};

/** Pure analysis of one tick for the given board at tick-turn `turn` under `event`. */
export function analyzeTick(ch: Challenge, cells: Record<string, Placed>, turn: number, event: EventType): TickAnalysis {
  const ids = CELL_IDS.filter((id) => cells[id]);
  const evt = EVENTS[event];
  const fedOf = new Map<string, boolean>();
  // a. needs
  for (const id of ids) {
    const def = speciesOf(cells[id]!.species);
    if (!def.needs) {
      fedOf.set(id, true);
      continue;
    }
    const need = def.needs.tags;
    fedOf.set(id, neighborsOf(id).some((n) => cells[n] && need.some((t) => hasTag(cells[n]!.species, t))));
  }
  // b. relations (provider -> receiver)
  const gains = new Map<string, Res>();
  const links: Link[] = [];
  const noted = new Map<string, string[]>();
  for (const id of ids) {
    const receiver = cells[id]!.species;
    if (!fedOf.get(id)) continue;
    for (const n of neighborsOf(id)) {
      const prov = cells[n];
      if (!prov || !fedOf.get(n)) continue;
      for (const rel of RELATIONS) {
        if (!matches(prov.species, rel.from) || !matches(receiver, rel.to)) continue;
        if (prov.species === receiver && !sameSpeciesAllowed(ch.version, rel)) continue;
        const g = gains.get(id) ?? zero();
        addInto(g, rel.gain);
        gains.set(id, g);
        links.push({ provider: n, receiver: id, relation: rel.id, text: rel.text });
        const list = noted.get(id) ?? [];
        list.push(rel.text);
        noted.set(id, list);
      }
    }
  }
  // c-e. production, upkeep, stress
  const delta = zero();
  const out: CellAnalysis[] = [];
  let pressure = 0;
  let regulation = 0;
  for (const id of ids) {
    const p = cells[id]!;
    const def = speciesOf(p.species);
    const terrain = ch.terrain[id]!;
    const tdef = TERRAINS[terrain];
    const fed = fedOf.get(id) === true;
    const mature = turn - p.placedTurn >= def.matureAfter;
    const production = zero();
    const notes: string[] = [];
    if (!fed && def.needs) notes.push(`Unfed: needs ${def.needs.label} next to it.`);
    if (fed && !mature) notes.push('Still maturing: no production yet.');
    if (fed && mature) {
      addInto(production, def.produce);
      const pk = primaryKey(def.produce);
      if (pk && def.preferred.includes(terrain)) {
        production[pk] += tdef.preferredBonus;
        notes.push(`Thrives on ${tdef.name} (+${tdef.preferredBonus} ${RES_LABEL[pk]}).`);
      }
      if (tdef.plantPenalty && hasTag(p.species, 'plant') && p.species !== STABILITY_SPECIES && pk) {
        production[pk] = Math.max(0, production[pk] - tdef.plantPenalty);
        notes.push(`Grows poorly on ${tdef.name} (-${tdef.plantPenalty}).`);
      }
      const g = gains.get(id);
      if (g) addInto(production, g);
      if (hasTag(p.species, 'plant') && event === 'BLOOM_SURGE') {
        /* Spring Surge is flavour only; kept explicit so the event has no hidden effect. */
      }
    }
    const resilience = effectiveResilience(p.species, terrain);
    const stress = zero();
    if (evt.perTick.exemptKey !== null && resilience[evt.perTick.exemptKey] < evt.perTick.exemptMin) {
      addInto(stress, evt.perTick.perOrganism);
      notes.push(`${evt.name}: no ${evt.perTick.exemptKey} resilience.`);
    }
    addInto(delta, production);
    addInto(delta, def.upkeep, -1);
    addInto(delta, stress);
    if (hasTag(p.species, 'herbivore')) pressure += 1;
    if (fed) regulation += def.regulates;
    out.push({ cell: id, species: p.species, fed, mature, production, upkeep: cloneRes(def.upkeep), stress,
      starving: [], living: fed, resilience, notes: [...notes, ...(noted.get(id) ?? [])] });
  }
  // f. overgrazing
  const grazingExcess = Math.max(0, pressure - regulation - GRAZING_SLACK);
  delta.energy -= grazingExcess;
  return { cells: out, links, delta, grazingExcess };
}

/** Marks starvation given resource levels. A resource at 0 starves anyone who pays upkeep in it. */
function markLiving(cellsA: CellAnalysis[], res: Res): void {
  for (const c of cellsA) {
    c.starving = RESOURCE_KEYS.filter((k) => c.upkeep[k] > 0 && res[k] === 0);
    c.living = c.fed && c.starving.length === 0;
    if (c.starving.length > 0) c.notes.push(`Starving: out of ${c.starving.map((k) => RES_LABEL[k]).join(', ')}.`);
  }
}

// ---------- evaluation ----------
export function evaluate(ch: Challenge, cells: Record<string, Placed>, res: Res, turn: number, phaseIdx: number): HealthBreakdown {
  const phase = PHASES[phaseIdx]!;
  const event = ch.events[phaseIdx]!;
  const a = analyzeTick(ch, cells, turn, event);
  markLiving(a.cells, res);
  const livingSet = new Set(a.cells.filter((c) => c.living).map((c) => c.cell));
  const living = livingSet.size;
  const links = a.links.filter((l) => livingSet.has(l.provider) && livingSet.has(l.receiver)).length;
  const species = new Set(a.cells.filter((c) => c.living).map((c) => c.species)).size;
  const stressKey = EVENTS[event].stressKey;
  const resilienceSum = stressKey === null ? phase.targets.resilience
    : a.cells.filter((c) => c.living).reduce((n, c) => n + Math.min(3, c.resilience[stressKey]), 0);
  const frac = (v: number, t: number) => Math.floor((COMPONENT_MAX * Math.min(v, t)) / t);
  const resources = frac(minRes(res), RESOURCE_TARGET);
  const population = frac(living, phase.targets.living);
  const foodWeb = frac(links, phase.targets.links);
  const resilience = frac(resilienceSum, phase.targets.resilience);
  const biodiversity = frac(species, phase.targets.species);
  return {
    resources, population, foodWeb, resilience, biodiversity,
    total: resources + population + foodWeb + resilience + biodiversity,
    living, links, species, resilienceSum, targets: phase.targets,
  };
}

/** Public per-cell analysis of the board as it stands (for the UI explanation panel). */
export function analyzeBoard(ch: Challenge, state: State): TickAnalysis {
  const phaseIdx = phaseIndexForTurn(Math.max(1, Math.min(TOTAL_TURNS, state.turn + (state.status === 'playing' ? 1 : 0))));
  const a = analyzeTick(ch, state.cells, Math.max(state.turn, 1), ch.events[phaseIdx]!);
  markLiving(a.cells, state.res);
  return a;
}

// ---------- applying moves ----------
function resolvePhase(ch: Challenge, cells: Record<string, Placed>, res: Res, turn: number, phaseIdx: number): { result: PhaseResult; res: Res } {
  const phase = PHASES[phaseIdx]!;
  const event = ch.events[phaseIdx]!;
  const evt = EVENTS[event];
  const before = cloneRes(res);
  // stability from living Silvergrass
  const probe = analyzeTick(ch, cells, turn, event);
  markLiving(probe.cells, res);
  const grass = probe.cells.filter((c) => c.species === STABILITY_SPECIES && c.living).length;
  const mitigation = Math.min(STABILITY_CAP, grass * STABILITY_REDUCTION);
  const hit = zero();
  for (const k of RESOURCE_KEYS) {
    const raw = evt.hit[k] ?? 0;
    hit[k] = raw < 0 ? Math.min(0, raw + mitigation) : raw;
  }
  const after = cloneRes(res);
  for (const k of RESOURCE_KEYS) after[k] = clamp(after[k] + hit[k], 0, RESOURCE_CAP);
  const health = evaluate(ch, cells, after, turn, phaseIdx);
  const reasons: string[] = [];
  if (health.total < phase.threshold) reasons.push(`Ecosystem health ${health.total} is below the ${phase.threshold} needed.`);
  if (health.living < phase.minLiving) reasons.push(`Only ${health.living} organisms are thriving; ${phase.minLiving} are needed.`);
  return {
    res: after,
    result: {
      phase: phase.id, event, survived: reasons.length === 0, health, resourcesBefore: before, hit,
      mitigation, resourcesAfter: cloneRes(after), threshold: phase.threshold, minLiving: phase.minLiving, reasons,
    },
  };
}

export function applyPlacement(ch: Challenge, state: State, move: Move): State {
  const v = validatePlacement(ch, state, move);
  if (!v.ok) throw new Error(`invalid placement: ${v.message}`);
  const turn = state.turn + 1;
  const phaseIdx = phaseIndexForTurn(turn);
  const event = ch.events[phaseIdx]!;
  const cells: Record<string, Placed> = { ...state.cells, [move.cell]: { species: move.species, placedTurn: turn } };
  let res = cloneRes(state.res);
  addInto(res, v.cost, -1);
  const before = cloneRes(res);
  const a = analyzeTick(ch, cells, turn, event);
  for (const k of RESOURCE_KEYS) res[k] = clamp(res[k] + a.delta[k], 0, RESOURCE_CAP);
  const notes: string[] = [];
  if (a.grazingExcess > 0) notes.push(`Overgrazing: ${a.grazingExcess} too many herbivores (-${a.grazingExcess} Energy).`);
  const log = [...state.log, { turn, phase: PHASES[phaseIdx]!.id, before, after: cloneRes(res), notes }];
  let phaseResults = state.phaseResults;
  let status: State['status'] = 'playing';
  if (isPhaseEnd(turn)) {
    const r = resolvePhase(ch, cells, res, turn, phaseIdx);
    res = r.res;
    phaseResults = [...phaseResults, r.result];
    if (!r.result.survived) status = 'collapsed';
    else if (turn >= TOTAL_TURNS) status = 'complete';
  }
  return { turn, cells, res, phaseResults, status, log };
}

export function replay(ch: Challenge, moves: readonly Move[]): State {
  let s = newGame(ch);
  for (const m of moves) s = applyPlacement(ch, s, m);
  return s;
}

// ---------- results & ranking ----------
export type RunResult = {
  phasesSurvived: number;
  finalHealth: number;
  biodiversity: number;
  links: number;
  completed: boolean;
  breakdown: HealthBreakdown | null;
};

export function resultOf(state: State): RunResult {
  const last = state.phaseResults[state.phaseResults.length - 1] ?? null;
  const survived = state.phaseResults.filter((p) => p.survived).length;
  return {
    phasesSurvived: survived,
    finalHealth: last?.health.total ?? 0,
    biodiversity: last?.health.species ?? 0,
    links: last?.health.links ?? 0,
    completed: state.status !== 'playing',
    breakdown: last?.health ?? null,
  };
}

/** Negative if a ranks above b. Order: phases survived, health, biodiversity, links, stable tie-break. */
export function compareRuns(a: RunResult & { tie: number }, b: RunResult & { tie: number }): number {
  return (
    b.phasesSurvived - a.phasesSurvived ||
    b.finalHealth - a.finalHealth ||
    b.biodiversity - a.biodiversity ||
    b.links - a.links ||
    a.tie - b.tie
  );
}

/**
 * Single sortable number for the Redis leaderboard (higher is better). Fields are packed so that
 * integer comparison reproduces compareRuns exactly. Max ~3.1e9 < 2^53.
 */
export function rankScore(r: RunResult, tie: number): number {
  const t = 999 - (tie % 1000);
  return (((r.phasesSurvived * 101 + r.finalHealth) * 13 + Math.min(12, r.biodiversity)) * 100 + Math.min(99, r.links)) * 1000 + t;
}

export const phaseName = (i: number): string => PHASES[i]?.name ?? '?';
