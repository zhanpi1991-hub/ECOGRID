import type { Res, Resilience, SpeciesDef, SpeciesId, Tag } from './types.ts';

const r = (water = 0, nutrients = 0, energy = 0): Res => ({ water, nutrients, energy });
const res = (drought = 0, frost = 0, flood = 0, blight = 0): Resilience => ({ drought, frost, flood, blight });

export const SPECIES: readonly SpeciesDef[] = [
  { id: 'moonflower', name: 'Moonflower', role: 'producer', tags: ['plant', 'flowering'],
    description: 'A night-blooming flower whose nectar feeds Glowwings.',
    habitats: ['MEADOW', 'MAGICAL_SOIL', 'WETLAND'], preferred: ['MEADOW', 'MAGICAL_SOIL'],
    cost: r(1, 1, 0), produce: r(0, 0, 1), upkeep: r(1, 0, 0), needs: null, matureAfter: 0,
    resilience: res(0, 0, 0, 1), regulates: 0, art: { primary: '#c58bff', secondary: '#ffe36b' },
    balance: { tier: 'core', notes: 'Cheap Energy; thirsty.' } },
  { id: 'sunberry', name: 'Sunberry Bush', role: 'producer', tags: ['plant', 'flowering'],
    description: 'A berry bush that feeds herbivores and loves pollination.',
    habitats: ['MEADOW', 'FOREST', 'MAGICAL_SOIL', 'WETLAND'], preferred: ['MEADOW'],
    cost: r(1, 1, 0), produce: r(0, 0, 2), upkeep: r(1, 0, 0), needs: null, matureAfter: 0,
    resilience: res(0, 0, 1, 0), regulates: 0, art: { primary: '#e0475b', secondary: '#4f9d3a' },
    balance: { tier: 'core', notes: 'Best raw Energy; thirsty.' } },
  { id: 'silvergrass', name: 'Silvergrass', role: 'producer', tags: ['plant'],
    description: 'Hardy grass that holds the soil together and softens every environmental blow.',
    habitats: ['MEADOW', 'ROCKY', 'WETLAND'], preferred: ['MEADOW'],
    cost: r(0, 1, 0), produce: r(1, 0, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 0,
    resilience: res(1, 1, 1, 0), regulates: 0, art: { primary: '#c9d6df', secondary: '#7fa2b8' },
    balance: { tier: 'support', notes: 'Water source and stability.' } },
  { id: 'oak', name: 'Ancient Oak', role: 'producer', tags: ['plant', 'woodland'],
    description: 'A towering tree: habitat for woodland creatures and a steady source of Water and Nutrients.',
    habitats: ['FOREST', 'MEADOW', 'MAGICAL_SOIL'], preferred: ['FOREST'],
    cost: r(2, 2, 1), produce: r(1, 1, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 1,
    resilience: res(1, 2, 0, 0), regulates: 0, art: { primary: '#2f7d4a', secondary: '#7a5230' },
    balance: { tier: 'specialist', notes: 'Expensive; matures slowly.' } },
  { id: 'glowwing', name: 'Glowwing', role: 'pollinator', tags: ['animal', 'pollinator'],
    description: 'A luminous moth that pollinates nearby flowers. It needs a flowering plant beside it.',
    habitats: ['MEADOW', 'FOREST', 'WETLAND', 'MAGICAL_SOIL'], preferred: ['MEADOW'],
    cost: r(0, 1, 1), produce: r(0, 0, 0), upkeep: r(0, 0, 0), needs: { tags: ['flowering'], label: 'a flowering plant' }, matureAfter: 0,
    resilience: res(0, 0, 0, 1), regulates: 0, art: { primary: '#d9f27a', secondary: '#8be8d0' },
    balance: { tier: 'support', notes: 'Powers flowers.' } },
  { id: 'dewbee', name: 'Dewbee', role: 'pollinator', tags: ['animal', 'pollinator'],
    description: 'A tiny bee that drinks morning dew, pollinating flowers and sipping Water beside Wetland.',
    habitats: ['WETLAND', 'MEADOW', 'MAGICAL_SOIL'], preferred: ['WETLAND'],
    cost: r(1, 0, 1), produce: r(1, 0, 0), upkeep: r(0, 0, 0), needs: { tags: ['flowering'], label: 'a flowering plant' }, matureAfter: 0,
    resilience: res(1, 0, 0, 0), regulates: 0, art: { primary: '#5fb4ff', secondary: '#ffd54a' },
    balance: { tier: 'support', notes: 'Water from pollination.' } },
  { id: 'mossrabbit', name: 'Moss Rabbit', role: 'consumer', tags: ['animal', 'herbivore'],
    description: 'A quick herbivore. Great prey, but too many rabbits strip the land bare.',
    habitats: ['MEADOW', 'FOREST', 'ROCKY'], preferred: ['MEADOW'],
    cost: r(0, 1, 1), produce: r(0, 1, 0), upkeep: r(0, 0, 1), needs: { tags: ['plant'], label: 'a plant to graze' }, matureAfter: 0,
    resilience: res(0, 1, 0, 0), regulates: 0, art: { primary: '#8fb58a', secondary: '#f2eadd' },
    balance: { tier: 'core', notes: 'Cheap Nutrients; adds grazing pressure.' } },
  { id: 'ferndeer', name: 'Fern Deer', role: 'consumer', tags: ['animal', 'herbivore', 'woodland'],
    description: 'A graceful grazer that thrives among varied plants.',
    habitats: ['FOREST', 'MEADOW', 'WETLAND'], preferred: ['FOREST'],
    cost: r(1, 1, 2), produce: r(0, 2, 0), upkeep: r(0, 0, 1), needs: { tags: ['plant'], label: 'a plant to graze' }, matureAfter: 0,
    resilience: res(0, 1, 0, 0), regulates: 0, art: { primary: '#c98c4a', secondary: '#5fbf6a' },
    balance: { tier: 'core', notes: 'Strong Nutrients; costly.' } },
  { id: 'emberfox', name: 'Ember Fox', role: 'predator', tags: ['animal', 'predator'],
    description: 'A fiery hunter that keeps herbivores in check. It starves without nearby prey.',
    habitats: ['FOREST', 'MEADOW', 'ROCKY'], preferred: ['ROCKY'],
    cost: r(0, 1, 1), produce: r(0, 0, 1), upkeep: r(0, 0, 1), needs: { tags: ['herbivore'], label: 'prey (rabbit or deer)' }, matureAfter: 0,
    resilience: res(0, 1, 0, 0), regulates: 2, art: { primary: '#ff7a3c', secondary: '#ffd38a' },
    balance: { tier: 'specialist', notes: 'Regulates 2 herbivores.' } },
  { id: 'moonowl', name: 'Moon Owl', role: 'predator', tags: ['animal', 'predator', 'woodland'],
    description: 'A silent night hunter of the forest. It needs prey nearby.',
    habitats: ['FOREST', 'ROCKY', 'MAGICAL_SOIL'], preferred: ['FOREST'],
    cost: r(0, 1, 1), produce: r(0, 0, 1), upkeep: r(0, 0, 1), needs: { tags: ['herbivore'], label: 'prey (rabbit or deer)' }, matureAfter: 0,
    resilience: res(0, 2, 0, 1), regulates: 2, art: { primary: '#8d8ce8', secondary: '#f3e9a8' },
    balance: { tier: 'specialist', notes: 'Cold-hardy hunter.' } },
  { id: 'glowcap', name: 'Glowcap', role: 'decomposer', tags: ['woodland'],
    description: 'A glowing mushroom that recycles everything around it into Nutrients.',
    habitats: ['FOREST', 'MAGICAL_SOIL', 'WETLAND'], preferred: ['FOREST', 'MAGICAL_SOIL'],
    cost: r(1, 0, 1), produce: r(0, 1, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 0,
    resilience: res(0, 0, 1, 1), regulates: 0, art: { primary: '#5ce0c0', secondary: '#2d6f8f' },
    balance: { tier: 'core', notes: 'Recycles animal waste.' } },
  { id: 'rootkeeper', name: 'Rootkeeper', role: 'decomposer', tags: [],
    description: 'A patient root spirit. It pays off slowly, then enriches the soil for neighbouring plants.',
    habitats: ['MEADOW', 'FOREST', 'ROCKY', 'WETLAND', 'MAGICAL_SOIL'], preferred: ['ROCKY'],
    cost: r(1, 2, 0), produce: r(0, 2, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 2,
    resilience: res(1, 1, 1, 1), regulates: 0, art: { primary: '#a8794a', secondary: '#d9b27c' },
    balance: { tier: 'specialist', notes: 'Slow but hardy.' } },
];

const BY_ID = new Map<SpeciesId, SpeciesDef>(SPECIES.map((s) => [s.id, s]));
export const SPECIES_IDS: readonly SpeciesId[] = SPECIES.map((s) => s.id);
export const isSpeciesId = (v: unknown): v is SpeciesId => typeof v === 'string' && BY_ID.has(v as SpeciesId);

export function speciesOf(id: SpeciesId): SpeciesDef {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`unknown species ${id}`);
  return s;
}

export const hasTag = (id: SpeciesId, tag: Tag): boolean => speciesOf(id).tags.includes(tag);

/**
 * Pairwise food-web relations. For every adjacent pair, if the PROVIDER matches `from` and the
 * RECEIVER matches `to`, and both are "fed", the receiver gains `gain` each tick and one
 * food-web link is recorded. Each (provider cell, receiver cell, relation id) applies once.
 */
export type Relation = {
  id: string;
  from: SpeciesId | Tag;
  to: SpeciesId | Tag;
  gain: Partial<Res>;
  text: string;
};

export const RELATIONS: readonly Relation[] = [
  { id: 'nectar', from: 'moonflower', to: 'glowwing', gain: { energy: 1 }, text: 'Moonflower nectar feeds Glowwing (+1 Energy)' },
  { id: 'pollinate-g', from: 'glowwing', to: 'flowering', gain: { energy: 1 }, text: 'Glowwing pollinates flowers (+1 Energy)' },
  { id: 'pollinate-d', from: 'dewbee', to: 'flowering', gain: { energy: 1 }, text: 'Dewbee pollinates flowers (+1 Energy)' },
  { id: 'bloom-feed', from: 'flowering', to: 'dewbee', gain: {}, text: 'Flowers give Dewbee a place to feed' },
  { id: 'berries', from: 'sunberry', to: 'herbivore', gain: { energy: 1 }, text: 'Sunberries feed herbivores (+1 Energy)' },
  { id: 'graze', from: 'silvergrass', to: 'herbivore', gain: {}, text: 'Silvergrass gives herbivores a meal' },
  { id: 'prey', from: 'herbivore', to: 'predator', gain: { energy: 1 }, text: 'Herbivores are prey for predators (+1 Energy)' },
  { id: 'oak-habitat', from: 'oak', to: 'woodland', gain: { energy: 1 }, text: 'Ancient Oak shelters woodland creatures (+1 Energy)' },
  { id: 'recycle', from: 'animal', to: 'glowcap', gain: { nutrients: 1 }, text: 'Glowcap recycles animal waste (+1 Nutrients)' },
  { id: 'enrich', from: 'rootkeeper', to: 'plant', gain: { nutrients: 1 }, text: 'Rootkeeper enriches plant soil (+1 Nutrients)' },
  { id: 'compost', from: 'glowcap', to: 'plant', gain: { nutrients: 1 }, text: 'Glowcap compost feeds plants (+1 Nutrients)' },
];

export const matches = (id: SpeciesId, sel: SpeciesId | Tag): boolean => id === sel || hasTag(id, sel as Tag);
