export type Terrain = 'MEADOW' | 'FOREST' | 'WETLAND' | 'ROCKY' | 'MAGICAL_SOIL';
export type ResourceKey = 'water' | 'nutrients' | 'energy';
export type Res = { water: number; nutrients: number; energy: number };
export const RESOURCE_KEYS: readonly ResourceKey[] = ['water', 'nutrients', 'energy'];

export type Role = 'producer' | 'pollinator' | 'consumer' | 'predator' | 'decomposer';
export type Tag = 'plant' | 'flowering' | 'herbivore' | 'predator' | 'animal' | 'woodland' | 'pollinator';
export type StressKey = 'drought' | 'frost' | 'flood' | 'blight';
export type Resilience = Record<StressKey, number>;

export type SpeciesId =
  | 'moonflower' | 'sunberry' | 'silvergrass' | 'oak'
  | 'glowwing' | 'dewbee'
  | 'mossrabbit' | 'ferndeer'
  | 'emberfox' | 'moonowl'
  | 'glowcap' | 'rootkeeper';

export type SpeciesDef = {
  id: SpeciesId;
  name: string;
  description: string;
  role: Role;
  tags: Tag[];
  habitats: Terrain[];
  preferred: Terrain[];
  cost: Res;
  produce: Res;
  upkeep: Res;
  /** Adjacent living-or-not neighbour requirement; unmet => the organism is "unfed" and produces nothing. */
  needs: { tags: Tag[]; label: string } | null;
  matureAfter: number;
  resilience: Resilience;
  /** Predators offset this many herbivore pressure points. */
  regulates: number;
  art: { primary: string; secondary: string };
  balance: { tier: 'core' | 'support' | 'specialist'; notes: string };
};

export type EventType = 'BLOOM_SURGE' | 'DROUGHT' | 'BLIGHT' | 'FROST' | 'FLOOD';
export type PhaseId = 'BLOOM' | 'WITHERING' | 'FROSTFALL';

export type EventDef = {
  type: EventType;
  name: string;
  description: string;
  /** Per-organism resource delta applied on every tick of the phase, unless exempt. */
  perTick: { perOrganism: Partial<Res>; exemptKey: StressKey | null; exemptMin: number; producersOnly?: boolean };
  /** One-off resource hit applied at the end of the phase (before evaluation). */
  hit: Partial<Res>;
  stressKey: StressKey | null;
  warning: string;
};

export type PhaseDef = {
  id: PhaseId;
  name: string;
  turns: number;
  threshold: number;
  minLiving: number;
  targets: { living: number; links: number; species: number; resilience: number };
  eventPool: EventType[];
};

export type Move = { species: SpeciesId; cell: string };

export type DailyObjective = { id: string; text: string; kind: 'links' | 'species' | 'roles' | 'resource' | 'terrain'; target: number; arg?: string };

export type Challenge = {
  version: number;
  dayId: string;
  terrain: Record<string, Terrain>;
  start: Res;
  events: [EventType, EventType, EventType];
  drafts: SpeciesId[][]; // 8 rounds x 3 distinct species
  objectives: DailyObjective[];
};
