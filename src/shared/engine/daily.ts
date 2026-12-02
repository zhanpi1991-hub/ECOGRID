// Deterministic daily challenge generation. A pure function of the UTC date string.
import { beamSearch } from './bots.ts';
import { DRAFT_SIZE, ENGINE_VERSION, GENERATOR_VERSION, PHASES, START_RESOURCES, TERRAIN_COUNTS, TOTAL_TURNS } from './config.ts';
import { CELL_IDS } from './hex.ts';
import { ENGINE_REGISTRY, assertGeneratableVersion } from './rules.ts';
import { seededRng, shuffle, type Rng } from './rng.ts';
import { SPECIES, speciesOf } from './species.ts';
import type { Challenge, DailyObjective, EventType, Res, SpeciesId, Terrain } from './types.ts';
import type { State } from './sim.ts';

const TERRAINS_LIST = Object.keys(TERRAIN_COUNTS) as Terrain[];

export function isDayId(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

function buildTerrain(rng: Rng): Record<string, Terrain> {
  const counts = {} as Record<Terrain, number>;
  let total = 0;
  for (const t of TERRAINS_LIST) {
    counts[t] = TERRAIN_COUNTS[t][0];
    total += counts[t];
  }
  while (total < CELL_IDS.length) {
    const open = TERRAINS_LIST.filter((t) => counts[t] < TERRAIN_COUNTS[t][1]);
    const t = open[Math.floor(rng() * open.length)]!;
    counts[t] += 1;
    total += 1;
  }
  const labels: Terrain[] = [];
  for (const t of TERRAINS_LIST) for (let i = 0; i < counts[t]; i++) labels.push(t);
  const shuffled = shuffle(labels, rng);
  const out: Record<string, Terrain> = {};
  CELL_IDS.forEach((id, i) => (out[id] = shuffled[i]!));
  return out;
}

const OPENERS: SpeciesId[] = ['moonflower', 'sunberry', 'silvergrass'];

function buildDrafts(rng: Rng): SpeciesId[][] {
  const ids = SPECIES.map((s) => s.id);
  for (let attempt = 0; attempt < 500; attempt++) {
    const rounds: SpeciesId[][] = [];
    const uses = new Map<SpeciesId, number>();
    let ok = true;
    for (let r = 0; r < TOTAL_TURNS && ok; r++) {
      let pick: SpeciesId[] | null = null;
      for (let tries = 0; tries < 50 && !pick; tries++) {
        const cand = shuffle(ids, rng).slice(0, DRAFT_SIZE);
        const roles = new Set(cand.map((c) => speciesOf(c).role));
        if (roles.size < 2) continue;
        if (cand.some((c) => (uses.get(c) ?? 0) >= 3)) continue;
        if (r === 0 && !cand.some((c) => OPENERS.includes(c))) continue;
        pick = cand;
      }
      if (!pick) ok = false;
      else {
        rounds.push(pick);
        for (const c of pick) uses.set(c, (uses.get(c) ?? 0) + 1);
      }
    }
    if (ok && uses.size >= 9) return rounds;
  }
  throw new Error('could not build a draft');
}

function buildObjectives(rng: Rng): DailyObjective[] {
  const pool: DailyObjective[] = [
    { id: 'links', kind: 'links', target: 4 + Math.floor(rng() * 4), text: '' },
    { id: 'species', kind: 'species', target: 5 + Math.floor(rng() * 2), text: '' },
    { id: 'roles', kind: 'roles', target: 4, text: '' },
    { id: 'energy', kind: 'resource', target: 5 + Math.floor(rng() * 3), arg: 'energy', text: '' },
    { id: 'magic', kind: 'terrain', target: 1, arg: 'MAGICAL_SOIL', text: '' },
  ];
  const chosen = shuffle(pool, rng).slice(0, 3);
  for (const o of chosen) {
    if (o.kind === 'links') o.text = `Form ${o.target} food-web links`;
    if (o.kind === 'species') o.text = `Keep ${o.target} different species thriving`;
    if (o.kind === 'roles') o.text = 'Keep 4 ecological roles alive';
    if (o.kind === 'resource') o.text = `Finish with ${o.target}+ Energy`;
    if (o.kind === 'terrain') o.text = 'Plant something on Magical Soil';
  }
  return chosen;
}

export function objectiveDone(o: DailyObjective, ch: Challenge, s: State): boolean {
  const living = Object.values(s.cells);
  switch (o.kind) {
    case 'links':
      return (s.phaseResults[s.phaseResults.length - 1]?.health.links ?? 0) >= o.target;
    case 'species':
      return new Set(living.map((c) => c.species)).size >= o.target;
    case 'roles':
      return new Set(living.map((c) => speciesOf(c.species).role)).size >= o.target;
    case 'resource':
      return s.status === 'complete' && s.res[(o.arg ?? 'energy') as keyof Res] >= o.target;
    case 'terrain':
      return Object.keys(s.cells).some((id) => ch.terrain[id] === o.arg);
  }
}

function build(dayId: string, attempt: number, version: number): Challenge {
  // The seed uses GENERATOR_VERSION, not the rules version, so a rules fix never reshuffles days.
  const rng = seededRng(`ecogrid:v${GENERATOR_VERSION}:${dayId}:${attempt}`);
  const terrain = buildTerrain(rng);
  const vals = shuffle([5, 6, 7], rng);
  const start: Res = { water: vals[0]!, nutrients: vals[1]!, energy: vals[2]! };
  void START_RESOURCES;
  const events = PHASES.map((p) => p.eventPool[Math.floor(rng() * p.eventPool.length)]!) as [EventType, EventType, EventType];
  return { version, dayId, terrain, start, events, drafts: buildDrafts(rng), objectives: buildObjectives(rng) };
}

export const SOLVE_BEAM_WIDTH = 24;

/** Is there any line of play that survives all three phases? */
export function isWinnable(ch: Challenge, width = SOLVE_BEAM_WIDTH): boolean {
  return beamSearch(ch, width).state.status === 'complete';
}

/**
 * The daily challenge for a UTC date. Deterministic; retries internal attempt numbers until the
 * challenge is provably winnable by search, so no day is ever unwinnable.
 */
export function generateChallenge(
  dayId: string,
  version: number = ENGINE_VERSION,
  support: { registry: Readonly<Record<number, { fingerprint: string }>>; fingerprint?: string } = { registry: ENGINE_REGISTRY },
): Challenge {
  if (!isDayId(dayId)) throw new Error('invalid day id');
  // Only an explicitly registered, still-consistent engine version may create challenges. There is
  // no fallback to another version: an unknown version fails with an EngineVersionError.
  assertGeneratableVersion(version, support.registry, support.fingerprint);
  for (let attempt = 0; attempt < 40; attempt++) {
    const ch = build(dayId, attempt, version);
    if (isWinnable(ch)) return ch;
  }
  throw new Error(`no winnable challenge found for ${dayId}`);
}
