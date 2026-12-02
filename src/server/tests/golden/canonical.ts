// Test helper for the golden replay vectors. It deliberately does NOT use any production hashing or
// serialisation code, so a change in production code cannot silently change how fixtures are checked.

type Res = { water: number; nutrients: number; energy: number };
type Triple = [number, number, number];

export const triple = (r: Res): Triple => [r.water, r.nutrients, r.energy];

/** Minimal structural view of a simulation state (the engine's State type satisfies it). */
export type StateLike = {
  turn: number;
  status: string;
  res: Res;
  cells: Record<string, { species: string; placedTurn: number }>;
  phaseResults: {
    phase: string;
    event: string;
    survived: boolean;
    threshold: number;
    minLiving: number;
    mitigation: number;
    hit: Res;
    resourcesBefore: Res;
    resourcesAfter: Res;
    reasons: string[];
    health: {
      resources: number; population: number; foodWeb: number; resilience: number; biodiversity: number; total: number;
      living: number; links: number; species: number; resilienceSum: number;
    };
  }[];
  log: { turn: number; phase: string; before: Res; after: Res; notes: string[] }[];
};

/** Fixed-order, array-only canonical form of a final state (no object-key-order dependence). */
export function canonicalState(s: StateLike): unknown[] {
  return [
    'ecogrid-golden-state', 1, s.turn, s.status, triple(s.res),
    Object.keys(s.cells).sort().map((id) => [id, s.cells[id]!.species, s.cells[id]!.placedTurn]),
    s.phaseResults.map((p) => [
      p.phase, p.event, p.survived, p.threshold, p.minLiving, p.mitigation, triple(p.hit), triple(p.resourcesBefore), triple(p.resourcesAfter), p.reasons,
      [p.health.resources, p.health.population, p.health.foodWeb, p.health.resilience, p.health.biodiversity, p.health.total, p.health.living, p.health.links, p.health.species, p.health.resilienceSum],
    ]),
    s.log.map((l) => [l.turn, l.phase, triple(l.before), triple(l.after), l.notes]),
  ];
}

/** 64-bit FNV-1a over UTF-8 bytes, hex encoded. Independent of the engine's own hashing. */
export function fnv1a64(text: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const b of new TextEncoder().encode(text)) {
    h ^= BigInt(b);
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

export const stateHash = (s: StateLike): string => fnv1a64(JSON.stringify(canonicalState(s)));
