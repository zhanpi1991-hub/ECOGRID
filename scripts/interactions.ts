// Prints the species interaction table straight from the rule data:
//   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/interactions.ts
import { RELATIONS, relationPairs, speciesOf } from '../src/shared/engine/species.ts';

const names = (ids: string[]) => [...new Set(ids)].map((i) => speciesOf(i as never).name).join(', ');
console.log('| # | relation | source (provider) | target (receiver) | range | effect on receiver | direction | same-species |');
console.log('|---|---|---|---|---|---|---|---|');
RELATIONS.forEach((rel, i) => {
  const pairs = relationPairs(rel);
  const reverse = new Set<string>();
  for (const [p, q] of pairs) {
    for (const other of RELATIONS) if (relationPairs(other).some(([a, b]) => a === q && b === p)) reverse.add(other.id);
  }
  const gain = Object.entries(rel.gain).map(([k, v]) => `+${v} ${k}`).join(', ') || 'link only (no resource)';
  const dir = reverse.size > 0 ? `mutual for some pairs (reverse via ${[...reverse].join(', ')})` : 'one-way';
  console.log(`| ${i + 1} | ${rel.id} | ${names(pairs.map(([p]) => p))} | ${names(pairs.map(([, q]) => q))} | adjacent (distance 1) | ${gain} | ${dir} | ${rel.sameSpecies ? 'allowed' : 'never'} |`);
});
