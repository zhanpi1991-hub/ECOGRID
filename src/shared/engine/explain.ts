// Human-readable explanations derived from the same data the simulation uses.
import { GRAZING_SLACK, PHASES, STABILITY_CAP, STABILITY_REDUCTION, STABILITY_SPECIES, TERRAINS } from './config.ts';
import { analyzeBoard, applyPlacement, cloneRes, primaryKey, validatePlacement, type State } from './sim.ts';
import { RELATIONS, hasTag, relationPairs, speciesOf } from './species.ts';
import { RESOURCE_KEYS, type Challenge, type Move, type Res, type ResourceKey, type SpeciesId, type StressKey } from './types.ts';

export const RES_NAME: Record<ResourceKey, string> = { water: 'Water', nutrients: 'Nutrients', energy: 'Energy' };

const resText = (r: Partial<Res>, sign = ''): string[] =>
  RESOURCE_KEYS.filter((k) => (r[k] ?? 0) !== 0).map((k) => `${sign}${r[k]} ${RES_NAME[k]}`);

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
  /** Rule details derived from the same config the engine runs on. */
  notes: string[];
};

export function describeSpecies(id: SpeciesId): SpeciesGuide {
  const s = speciesOf(id);
  const supports: string[] = [];
  const supportedBy: string[] = [];
  for (const rel of RELATIONS) {
    const pairs = relationPairs(rel);
    const targets = [...new Set(pairs.filter(([p]) => p === id).map(([, q]) => speciesOf(q).name))];
    const sources = [...new Set(pairs.filter(([, q]) => q === id).map(([p]) => speciesOf(p).name))];
    if (targets.length > 0) supports.push(`${targets.join(', ')}: ${rel.text}`);
    if (sources.length > 0) supportedBy.push(`${sources.join(', ')}: ${rel.text}`);
  }
  const notes: string[] = [];
  const pk = primaryKey(s.produce);
  if (pk) {
    for (const t of s.preferred) notes.push(`On ${TERRAINS[t].name} it makes +${TERRAINS[t].preferredBonus} extra ${RES_NAME[pk]} (its main output).`);
  } else if (s.preferred.length > 0) {
    notes.push('It makes no resources of its own, so terrain gives it no production bonus.');
  }
  for (const t of Object.values(TERRAINS)) {
    if (t.plantPenalty > 0 && hasTag(id, 'plant') && id !== STABILITY_SPECIES && s.habitats.includes(t.id) && pk) {
      notes.push(`Grows poorly on ${t.name}: -${t.plantPenalty} ${RES_NAME[pk]}.`);
    }
  }
  if (id === STABILITY_SPECIES) {
    notes.push(`Each living ${s.name} reduces every end-of-season event hit by ${STABILITY_REDUCTION}; the total reduction for your whole ecosystem is capped at ${STABILITY_CAP}.`);
  }
  if (hasTag(id, 'herbivore')) {
    notes.push(`Counts as a herbivore: when herbivores outnumber what predators regulate by more than ${GRAZING_SLACK}, each extra herbivore costs 1 Energy every turn.`);
  }
  if (s.needs) notes.push(`Without ${s.needs.label} next to it, it is unfed: it makes nothing, gives and receives no help, and does not count as thriving.`);
  const upk = RESOURCE_KEYS.filter((k) => s.upkeep[k] > 0).map((k) => RES_NAME[k]);
  if (upk.length > 0) notes.push(`If ${upk.join(' or ')} runs out (reaches 0) it starves and does not count as thriving.`);
  notes.push('Help from neighbours only counts when both organisms are fed. Each pairing applies once.');
  return {
    id, name: s.name, role: s.role, description: s.description,
    cost: resText(s.cost), needs: s.needs ? s.needs.label : null,
    produces: resText(s.produce, '+'), upkeep: resText(s.upkeep, '-'),
    preferred: s.preferred.map((t) => TERRAINS[t].name), habitats: s.habitats.map((t) => TERRAINS[t].name),
    supports, supportedBy,
    resilience: (Object.keys(s.resilience) as StressKey[]).map((k) => ({ key: k, level: s.resilience[k] })).filter((r) => r.level > 0),
    maturity: s.matureAfter > 0 ? `Makes nothing until ${s.matureAfter} turn${s.matureAfter === 1 ? '' : 's'} after it is placed.` : null,
    regulates: s.regulates > 0 && hasTag(id, 'predator') ? `While fed, offsets ${s.regulates} herbivores of grazing pressure.` : null,
    notes,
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
