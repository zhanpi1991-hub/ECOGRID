// Central balance configuration. Tune numbers here; no other module hardcodes them.
import type { EventDef, EventType, PhaseDef, Res, Resilience, StressKey, Terrain } from './types.ts';

/**
 * Rules version stamped on every new daily challenge. Bump it whenever rule BEHAVIOUR changes
 * (and register it in rules.ts). Version 1: two adjacent Ancient Oaks fed each other (unintended).
 * Version 2: same-species interactions only happen when a relation says so explicitly.
 */
export const ENGINE_VERSION = 2;
/** Seed namespace of the challenge generator. Independent of ENGINE_VERSION so rule fixes do not reshuffle days. */
export const GENERATOR_VERSION = 1;
export const TOTAL_TURNS = 8;
export const DRAFT_SIZE = 3;
export const RESOURCE_CAP = 12;
export const START_RESOURCES: Res = { water: 6, nutrients: 6, energy: 6 };
/** Resource level treated as "fully healthy" by the resource component. */
export const RESOURCE_TARGET = 6;
/** Max points per health component (5 components => 100). */
export const COMPONENT_MAX = 20;
/** Each living Silvergrass shrinks every event hit by this much (stacking, capped). */
/** The species whose living copies soften event hits. */
export const STABILITY_SPECIES = 'silvergrass';
export const STABILITY_REDUCTION = 1;
export const STABILITY_CAP = 2;
/** Herbivore pressure above predator regulation + slack drains Energy. */
export const GRAZING_SLACK = 2;

export const PHASES: readonly PhaseDef[] = [
  { id: 'BLOOM', name: 'Bloom', turns: 3, threshold: 45, minLiving: 2,
    targets: { living: 3, links: 2, species: 3, resilience: 2 }, eventPool: ['BLOOM_SURGE'] },
  { id: 'WITHERING', name: 'Withering', turns: 3, threshold: 75, minLiving: 5,
    targets: { living: 5, links: 4, species: 5, resilience: 6 }, eventPool: ['DROUGHT', 'BLIGHT'] },
  { id: 'FROSTFALL', name: 'Frostfall', turns: 2, threshold: 88, minLiving: 6,
    targets: { living: 8, links: 7, species: 7, resilience: 10 }, eventPool: ['FROST', 'FLOOD'] },
];

export const EVENTS: Record<EventType, EventDef> = {
  BLOOM_SURGE: {
    type: 'BLOOM_SURGE', name: 'Spring Surge',
    description: 'Mild weather. Your ecosystem establishes with no environmental pressure.',
    perTick: { perOrganism: {}, exemptKey: null, exemptMin: 0 },
    hit: {}, stressKey: null,
    warning: 'No danger. Build a foundation: producers, habitat and your first food-web links.',
  },
  DROUGHT: {
    type: 'DROUGHT', name: 'Drought',
    description: 'Rain fails. Every organism loses 1 Water each turn unless it has Drought resilience, and the phase ends with a Water crisis.',
    perTick: { perOrganism: { water: -1 }, exemptKey: 'drought', exemptMin: 1 },
    hit: { water: -4 }, stressKey: 'drought',
    warning: 'Stock Water now: Silvergrass, Ancient Oak and Dewbee make Water; Wetland and hardy species resist Drought.',
  },
  BLIGHT: {
    type: 'BLIGHT', name: 'Magical Blight',
    description: 'A creeping blight poisons the soil. Every organism loses 1 Nutrient each turn unless it resists Blight. Magical Soil resists it well.',
    perTick: { perOrganism: { nutrients: -1 }, exemptKey: 'blight', exemptMin: 1 },
    hit: { nutrients: -4 }, stressKey: 'blight',
    warning: 'Stock Nutrients now: decomposers and Rootkeeper restore them; Magical Soil shields what grows on it.',
  },
  FROST: {
    type: 'FROST', name: 'Frostfall Chill',
    description: 'Bitter cold. Every organism loses 1 Energy each turn unless it has Frost resilience, and the phase ends with an Energy crisis.',
    perTick: { perOrganism: { energy: -1 }, exemptKey: 'frost', exemptMin: 1 },
    hit: { energy: -5 }, stressKey: 'frost',
    warning: 'Stock Energy now: Forest and Rocky ground and Ancient Oak keep creatures warm.',
  },
  FLOOD: {
    type: 'FLOOD', name: 'Meltwater Flood',
    description: 'Meltwater floods the lowlands. Every organism loses 1 Nutrient each turn unless it resists Flooding, and the phase ends with washed-out soil.',
    perTick: { perOrganism: { nutrients: -1 }, exemptKey: 'flood', exemptMin: 1 },
    hit: { nutrients: -4, energy: -2 }, stressKey: 'flood',
    warning: 'Stock Nutrients now: Rocky ground drains floods, and sturdy species cope better.',
  },
};

export type TerrainDef = {
  id: Terrain;
  name: string;
  description: string;
  /** Primary-output bonus for species that prefer this terrain. */
  preferredBonus: number;
  /** Extra placement cost. */
  surcharge: Partial<Res>;
  /** Added to the organism's own resilience while it stands here. */
  resilience: Partial<Resilience>;
  /** Energy penalty for ordinary plants (not Silvergrass) on this terrain. */
  plantPenalty: number;
  color: string;
};

export const TERRAINS: Record<Terrain, TerrainDef> = {
  MEADOW: { id: 'MEADOW', name: 'Meadow', description: 'Balanced habitat for flowers and grasses.', preferredBonus: 1, surcharge: {}, resilience: {}, plantPenalty: 0, color: '#9bd36a' },
  FOREST: { id: 'FOREST', name: 'Forest', description: 'Woodland habitat. Shelters creatures from Frost.', preferredBonus: 1, surcharge: {}, resilience: { frost: 1 }, plantPenalty: 0, color: '#3f9b5f' },
  WETLAND: { id: 'WETLAND', name: 'Wetland', description: 'Waterlogged ground. Resists Drought.', preferredBonus: 1, surcharge: {}, resilience: { drought: 1 }, plantPenalty: 0, color: '#4fb7c9' },
  ROCKY: { id: 'ROCKY', name: 'Rocky', description: 'Hard ground. Resists Frost and Floods, but ordinary plants grow poorly here.', preferredBonus: 1, surcharge: {}, resilience: { frost: 1, flood: 1 }, plantPenalty: 1, color: '#b7aaa0' },
  MAGICAL_SOIL: { id: 'MAGICAL_SOIL', name: 'Magical Soil', description: 'Rare. Preferred species thrive double and it shields against Blight, but planting here costs 1 extra Energy.', preferredBonus: 2, surcharge: { energy: 1 }, resilience: { blight: 2 }, plantPenalty: 0, color: '#b678f0' },
};

/** Min/max terrain counts for generated maps; the generator fills to exactly 19 cells. */
export const TERRAIN_COUNTS: Record<Terrain, [number, number]> = {
  MEADOW: [5, 7], FOREST: [4, 5], WETLAND: [3, 4], ROCKY: [2, 3], MAGICAL_SOIL: [1, 2],
};

export const ALL_STRESS: readonly StressKey[] = ['drought', 'frost', 'flood', 'blight'];
