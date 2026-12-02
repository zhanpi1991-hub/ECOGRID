// Human-readable explanations derived from the same data the simulation uses.
import { PHASES, TERRAINS } from './config.ts';
import { analyzeBoard, applyPlacement, cloneRes, validatePlacement, type State } from './sim.ts';
import { RELATIONS, hasTag, matches, speciesOf } from './species.ts';
import { RESOURCE_KEYS, type Challenge, type Move, type Res, type ResourceKey, type SpeciesId, type StressKey } from './types.ts';

export const RES_NAME: Record<ResourceKey, string> = { water: 'Water', nutrients: 'Nutrients', energy: 'Energy' };

const resText = (r: Partial<Res>, sign = ''): string[] =>
  RESOURCE_KEYS.filter((k) => (r[k] ?? 0) !== 0).map((k) => `${sign}${r[k]} ${RES_NAME[k]}`);

const name = (sel: string): string => {
  try {
    return speciesOf(sel as SpeciesId).name;
  } catch {
    return sel === 'flowering' ? 'flowering plants' : sel === 'plant' ? 'plants' : sel === 'herbivore' ? 'herbivores'
      : sel === 'predator' ? 'predators' : sel === 'animal' ? 'animals' : sel === 'woodland' ? 'woodland species' : sel;
  }
};

export type SpeciesGuide = {
  id: SpeciesId;
  name: string;
  role: string;
  description: string;
  cost: string[];
  needs: string | null;
  produces: string[];
  upkeep: string[];
  preferred: string[];
  habitats: string[];
  supports: string[];
  supportedBy: string[];
  resilience: { key: StressKey; level: number }[];
  maturity: string | null;
  regulates: string | null;
};

export function describeSpecies(id: SpeciesId): SpeciesGuide {
  const s = speciesOf(id);
  const supports = RELATIONS.filter((r) => matches(id, r.from)).map((r) => `${name(r.to)}: ${r.text}`);
  const supportedBy = RELATIONS.filter((r) => matches(id, r.to)).map((r) => `${name(r.from)}: ${r.text}`);
  return {
    id, name: s.name, role: s.role, description: s.description,
    cost: resText(s.cost), needs: s.needs ? s.needs.label : null,
    produces: resText(s.produce, '+'), upkeep: resText(s.upkeep, '-'),
    preferred: s.preferred.map((t) => TERRAINS[t].name), habitats: s.habitats.map((t) => TERRAINS[t].name),
    supports, supportedBy,
    resilience: (Object.keys(s.resilience) as StressKey[]).map((k) => ({ key: k, level: s.resilience[k] })).filter((r) => r.level > 0),
    maturity: s.matureAfter > 0 ? `Matures after ${s.matureAfter} turn${s.matureAfter === 1 ? '' : 's'}.` : null,
    regulates: s.regulates > 0 && hasTag(id, 'predator') ? `Keeps ${s.regulates} herbivores in check.` : null,
  };
}

export type PlacementPreview = {
  ok: boolean;
  reason: string | null;
  cost: Res;
  /** Net change from this turn's growth (production - upkeep - stress). */
  net: Res | null;
  resourcesAfter: Res | null;
  thriving: boolean | null;
  newLinks: string[];
  notes: string[];
  warnings: string[];
};

export function previewPlacement(ch: Challenge, state: State, move: Move): PlacementPreview {
  const v = validatePlacement(ch, state, move);
  const empty = { net: null, resourcesAfter: null, thriving: null, newLinks: [], notes: [], warnings: [] };
  if (!v.ok) return { ok: false, reason: v.message, cost: cloneRes(speciesOf(move.species && typeof move.species === 'string' ? move.species : 'sunberry').cost), ...empty };
  const next = applyPlacement(ch, state, move);
  const entry = next.log[next.log.length - 1]!;
  const paid: Res = { water: state.res.water - v.cost.water, nutrients: state.res.nutrients - v.cost.nutrients, energy: state.res.energy - v.cost.energy };
  const net: Res = { water: entry.after.water - paid.water, nutrients: entry.after.nutrients - paid.nutrients, energy: entry.after.energy - paid.energy };
  const a = analyzeBoard(ch, next);
  const mine = a.cells.find((c) => c.cell === move.cell);
  const warnings: string[] = [];
  if (mine && !mine.fed) warnings.push(...mine.notes.filter((n) => n.startsWith('Unfed')));
  for (const k of RESOURCE_KEYS) if (entry.after[k] <= 1) warnings.push(`${RES_NAME[k]} would drop to ${entry.after[k]}.`);
  warnings.push(...entry.notes);
  const last = next.phaseResults[next.phaseResults.length - 1];
  if (last && next.phaseResults.length > state.phaseResults.length && !last.survived) {
    warnings.push(`The ${PHASES[next.phaseResults.length - 1]?.name} check would FAIL: ${last.reasons.join(' ')}`);
  }
  return {
    ok: true, reason: null, cost: v.cost, net, resourcesAfter: cloneRes(next.res),
    thriving: mine ? mine.living : null,
    newLinks: a.links.filter((l) => l.provider === move.cell || l.receiver === move.cell).map((l) => l.text),
    notes: mine ? mine.notes : [], warnings,
  };
}

export const RESOURCE_HELP: Record<ResourceKey, string> = {
  water: 'Water keeps plants alive. Silvergrass, Ancient Oak and Dewbee make it.',
  nutrients: 'Nutrients come from animals, decomposers and trees. Droughts and blights drain them.',
  energy: 'Energy is food: flowers, berries and prey. Frost drains it.',
};
