import type { Res, Resilience, SpeciesDef, SpeciesId, Tag } from './types.ts';

const r = (water = 0, nutrients = 0, energy = 0): Res => ({ water, nutrients, energy });
const res = (drought = 0, frost = 0, flood = 0, blight = 0): Resilience => ({ drought, frost, flood, blight });

export const SPECIES: readonly SpeciesDef[] = [
  { id: 'moonflower', name: 'Moonflower', role: 'producer', tags: ['plant', 'flowering'],
    description: 'A flower that opens only under moonlight and glows faintly in the dark.',
    habitats: ['MEADOW', 'MAGICAL_SOIL', 'WETLAND'], preferred: ['MEADOW', 'MAGICAL_SOIL'],
    cost: r(1, 1, 0), produce: r(0, 0, 1), upkeep: r(1, 0, 0), needs: null, matureAfter: 0,
    resilience: res(0, 0, 0, 1), regulates: 0, art: { primary: '#c58bff', secondary: '#ffe36b' },
    balance: { tier: 'core', notes: 'Cheap Energy; thirsty.' } },
  { id: 'sunberry', name: 'Sunberry Bush', role: 'producer', tags: ['plant', 'flowering'],
    description: 'A round, cheerful bush heavy with bright red berries.',
    habitats: ['MEADOW', 'FOREST', 'MAGICAL_SOIL', 'WETLAND'], preferred: ['MEADOW'],
    cost: r(1, 1, 0), produce: r(0, 0, 2), upkeep: r(1, 0, 0), needs: null, matureAfter: 0,
    resilience: res(0, 0, 1, 0), regulates: 0, art: { primary: '#e0475b', secondary: '#4f9d3a' },
    balance: { tier: 'core', notes: 'Best raw Energy; thirsty.' } },
  { id: 'silvergrass', name: 'Silvergrass', role: 'producer', tags: ['plant'],
    description: 'Silvery blades that ripple like a stream in the wind.',
    habitats: ['MEADOW', 'ROCKY', 'WETLAND'], preferred: ['MEADOW'],
    cost: r(0, 1, 0), produce: r(1, 0, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 0,
    resilience: res(1, 1, 1, 0), regulates: 0, art: { primary: '#c9d6df', secondary: '#7fa2b8' },
    balance: { tier: 'support', notes: 'Water source and stability.' } },
  { id: 'oak', name: 'Ancient Oak', role: 'producer', tags: ['plant', 'woodland'],
    description: 'A towering tree older than anyone remembers, hung with lanterns of dew.',
    habitats: ['FOREST', 'MEADOW', 'MAGICAL_SOIL'], preferred: ['FOREST'],
    cost: r(2, 2, 1), produce: r(1, 1, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 1,
    resilience: res(1, 2, 0, 0), regulates: 0, art: { primary: '#2f7d4a', secondary: '#7a5230' },
    balance: { tier: 'specialist', notes: 'Expensive; matures slowly.' } },
  { id: 'glowwing', name: 'Glowwing', role: 'pollinator', tags: ['animal', 'pollinator'],
    description: 'A luminous moth that drifts from bloom to bloom after dusk.',
    habitats: ['MEADOW', 'FOREST', 'WETLAND', 'MAGICAL_SOIL'], preferred: ['MEADOW'],
    cost: r(0, 1, 1), produce: r(0, 0, 0), upkeep: r(0, 0, 0), needs: { tags: ['flowering'], label: 'a flowering plant' }, matureAfter: 0,
    resilience: res(0, 0, 0, 1), regulates: 0, art: { primary: '#d9f27a', secondary: '#8be8d0' },
    balance: { tier: 'support', notes: 'Powers flowers.' } },
  { id: 'dewbee', name: 'Dewbee', role: 'pollinator', tags: ['animal', 'pollinator'],
    description: 'A tiny bee whose wings shimmer like morning dew.',
    habitats: ['WETLAND', 'MEADOW', 'MAGICAL_SOIL'], preferred: ['WETLAND'],
    cost: r(1, 0, 1), produce: r(1, 0, 0), upkeep: r(0, 0, 0), needs: { tags: ['flowering'], label: 'a flowering plant' }, matureAfter: 0,
    resilience: res(1, 0, 0, 0), regulates: 0, art: { primary: '#5fb4ff', secondary: '#ffd54a' },
    balance: { tier: 'support', notes: 'Water from pollination.' } },
  { id: 'mossrabbit', name: 'Moss Rabbit', role: 'consumer', tags: ['animal', 'herbivore'],
    description: 'A quick, soft-footed rabbit with a coat of living moss.',
    habitats: ['MEADOW', 'FOREST', 'ROCKY'], preferred: ['MEADOW'],
    cost: r(0, 1, 1), produce: r(0, 1, 0), upkeep: r(0, 0, 1), needs: { tags: ['plant'], label: 'a plant to graze' }, matureAfter: 0,
    resilience: res(0, 1, 0, 0), regulates: 0, art: { primary: '#8fb58a', secondary: '#f2eadd' },
    balance: { tier: 'core', notes: 'Cheap Nutrients; adds grazing pressure.' } },
  { id: 'ferndeer', name: 'Fern Deer', role: 'consumer', tags: ['animal', 'herbivore', 'woodland'],
    description: 'A graceful deer with antlers of unfurling ferns.',
    habitats: ['FOREST', 'MEADOW', 'WETLAND'], preferred: ['FOREST'],
    cost: r(1, 1, 2), produce: r(0, 2, 0), upkeep: r(0, 0, 1), needs: { tags: ['plant'], label: 'a plant to graze' }, matureAfter: 0,
    resilience: res(0, 1, 0, 0), regulates: 0, art: { primary: '#c98c4a', secondary: '#5fbf6a' },
    balance: { tier: 'core', notes: 'Strong Nutrients; costly.' } },
  { id: 'emberfox', name: 'Ember Fox', role: 'predator', tags: ['animal', 'predator'],
    description: 'A sleek fox whose tail smoulders like a banked fire.',
    habitats: ['FOREST', 'MEADOW', 'ROCKY'], preferred: ['ROCKY'],
    cost: r(0, 1, 1), produce: r(0, 0, 1), upkeep: r(0, 0, 1), needs: { tags: ['herbivore'], label: 'prey (rabbit or deer)' }, matureAfter: 0,
    resilience: res(0, 1, 0, 0), regulates: 2, art: { primary: '#ff7a3c', secondary: '#ffd38a' },
    balance: { tier: 'specialist', notes: 'Regulates 2 herbivores.' } },
  { id: 'moonowl', name: 'Moon Owl', role: 'predator', tags: ['animal', 'predator', 'woodland'],
    description: 'A silent owl that glides beneath the moon.',
    habitats: ['FOREST', 'ROCKY', 'MAGICAL_SOIL'], preferred: ['FOREST'],
    cost: r(0, 1, 1), produce: r(0, 0, 1), upkeep: r(0, 0, 1), needs: { tags: ['herbivore'], label: 'prey (rabbit or deer)' }, matureAfter: 0,
    resilience: res(0, 2, 0, 1), regulates: 2, art: { primary: '#8d8ce8', secondary: '#f3e9a8' },
    balance: { tier: 'specialist', notes: 'Cold-hardy hunter.' } },
  { id: 'glowcap', name: 'Glowcap', role: 'decomposer', tags: ['woodland'],
    description: 'A mushroom that glows teal in the undergrowth.',
    habitats: ['FOREST', 'MAGICAL_SOIL', 'WETLAND'], preferred: ['FOREST', 'MAGICAL_SOIL'],
    cost: r(1, 0, 1), produce: r(0, 1, 0), upkeep: r(0, 0, 0), needs: null, matureAfter: 0,
    resilience: res(0, 0, 1, 1), regulates: 0, art: { primary: '#5ce0c0', secondary: '#2d6f8f' },
    balance: { tier: 'core', notes: 'Recycles animal waste.' } },
  { id: 'rootkeeper', name: 'Rootkeeper', role: 'decomposer', tags: [],
    description: 'A patient root spirit who has watched the woods for ages.',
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
 * Pairwise food-web relations. For every ADJACENT pair of cells, if the PROVIDER matches `from` and
 * the RECEIVER matches `to`, and both are "fed", the receiver gains `gain` each tick and one
 * food-web link is recorded. A relation applies at most once per (provider cell, receiver cell).
 * Relations are directional. They never apply between two organisms of the SAME species unless the
 * relation sets `sameSpecies: true` (none do): this is enforced by the engine from rules version 2.
 */
export type Relation = {
  id: string;
  from: SpeciesId | Tag;
  to: SpeciesId | Tag;
  gain: Partial<Res>;
  sameSpecies: boolean;
  /** Player-facing description WITHOUT numbers; the numeric suffix is generated from `gain`. */
  label: string;
  /** label + generated suffix, so the displayed text can never disagree with the gain. */
  text: string;
};

const RES_WORD: Record<keyof Res, string> = { water: 'Water', nutrients: 'Nutrients', energy: 'Energy' };

export function relationText(label: string, gain: Partial<Res>): string {
  const parts = (Object.keys(RES_WORD) as (keyof Res)[])
    .filter((k) => (gain[k] ?? 0) !== 0)
    .map((k) => `${(gain[k] ?? 0) > 0 ? '+' : ''}${gain[k]} ${RES_WORD[k]}`);
  return `${label} (${parts.length > 0 ? parts.join(', ') : 'link only, no resource'})`;
}

const rel = (id: string, from: SpeciesId | Tag, to: SpeciesId | Tag, gain: Partial<Res>, label: string): Relation => ({
  id, from, to, gain, sameSpecies: false, label, text: relationText(label, gain),
});

export const RELATIONS: readonly Relation[] = [
  rel('nectar', 'moonflower', 'glowwing', { energy: 1 }, 'Moonflower nectar feeds an adjacent Glowwing'),
  rel('pollinate-g', 'glowwing', 'flowering', { energy: 1 }, 'Glowwing pollinates adjacent flowering plants'),
  rel('pollinate-d', 'dewbee', 'flowering', { energy: 1 }, 'Dewbee pollinates adjacent flowering plants'),
  rel('bloom-feed', 'flowering', 'dewbee', {}, 'Flowering plants give an adjacent Dewbee a place to feed'),
  rel('berries', 'sunberry', 'herbivore', { energy: 1 }, 'Sunberries feed adjacent herbivores'),
  rel('graze', 'silvergrass', 'herbivore', {}, 'Silvergrass gives adjacent herbivores a meal'),
  rel('prey', 'herbivore', 'predator', { energy: 1 }, 'Adjacent herbivores are prey for a predator'),
  rel('oak-habitat', 'oak', 'woodland', { energy: 1 }, 'Ancient Oak shelters adjacent woodland species (not other Oaks)'),
  rel('recycle', 'animal', 'glowcap', { nutrients: 1 }, 'Glowcap recycles waste from adjacent animals'),
  rel('enrich', 'rootkeeper', 'plant', { nutrients: 1 }, 'Rootkeeper enriches the soil of adjacent plants'),
  rel('compost', 'glowcap', 'plant', { nutrients: 1 }, 'Glowcap compost feeds adjacent plants'),
];

export const matches = (id: SpeciesId, sel: SpeciesId | Tag): boolean => id === sel || hasTag(id, sel as Tag);

/**
 * Concrete (provider, receiver) species pairs a relation can ever apply to. Same-species pairs are
 * excluded unless the relation explicitly allows them. Used by the explanations, tests and audits.
 */
export function relationPairs(rel: Relation): [SpeciesId, SpeciesId][] {
  const out: [SpeciesId, SpeciesId][] = [];
  for (const p of SPECIES) {
    if (!matches(p.id, rel.from)) continue;
    for (const q of SPECIES) {
      if (!matches(q.id, rel.to)) continue;
      if (p.id === q.id && !rel.sameSpecies) continue;
      out.push([p.id, q.id]);
    }
  }
  return out;
}
