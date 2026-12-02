// Balance simulator: node --experimental-strip-types scripts/balance.ts [days] [runsPerDay]
import { greedyPolicy, playOut, randomPolicy, beamSearch } from '../src/shared/engine/bots.ts';
import { generateChallenge } from '../src/shared/engine/daily.ts';
import { seededRng } from '../src/shared/engine/rng.ts';
import { resultOf } from '../src/shared/engine/sim.ts';
import { SPECIES_IDS } from '../src/shared/engine/species.ts';

const days = Number(process.argv[2] ?? 20);
const runs = Number(process.argv[3] ?? 30);
const start = Date.parse('2026-12-10T00:00:00Z');

const agg = { random: [0, 0, 0, 0], greedy: [0, 0, 0, 0], beam: [0, 0, 0, 0] };
const picks: Record<string, number> = {};
const winPicks: Record<string, number> = {};
const offers: Record<string, number> = {};
let genMs = 0;
let total = 0;
let healthSum = 0;
const events: Record<string, number> = {};
for (let d = 0; d < days; d++) {
  const dayId = new Date(start + d * 86400000).toISOString().slice(0, 10);
  const t = Date.now();
  const ch = generateChallenge(dayId);
  genMs += Date.now() - t;
  for (const round of ch.drafts) for (const id of round) offers[id] = (offers[id] ?? 0) + runs;
  for (const e of ch.events) events[e] = (events[e] ?? 0) + 1;
  for (const [name, pol] of [['random', randomPolicy], ['greedy', greedyPolicy]] as const) {
    for (let i = 0; i < runs; i++) {
      const { state, moves } = playOut(ch, pol, seededRng(`${name}:${dayId}:${i}`));
      const r = resultOf(state);
      agg[name][r.phasesSurvived]!++;
      if (name === 'greedy') {
        total++;
        healthSum += r.finalHealth;
        for (const m of moves) {
          picks[m.species] = (picks[m.species] ?? 0) + 1;
          if (r.phasesSurvived === 3) winPicks[m.species] = (winPicks[m.species] ?? 0) + 1;
        }
      }
    }
  }
  const b = beamSearch(ch, 60);
  agg.beam[resultOf(b.state).phasesSurvived]!++;
}
const pct = (a: number[]) => a.map((n) => n).join('/');
console.log(`days=${days} runs/day=${runs} gen avg ${(genMs / days).toFixed(0)}ms`);
console.log('phases survived histogram (0/1/2/3):');
console.log(' random', pct(agg.random), ` win%=${((100 * agg.random[3]!) / (days * runs)).toFixed(1)}`);
console.log(' greedy', pct(agg.greedy), ` win%=${((100 * agg.greedy[3]!) / (days * runs)).toFixed(1)}`);
console.log(' beam60', pct(agg.beam), ` win%=${((100 * agg.beam[3]!) / days).toFixed(0)}`);
console.log('greedy avg final health', (healthSum / total).toFixed(1));
console.log('events', events);
console.log('species: pick rate (greedy) / share of picks in winning runs');
for (const id of SPECIES_IDS) console.log(` ${id.padEnd(12)} pickRate=${(((picks[id] ?? 0) / (offers[id] ?? 1)) * 100).toFixed(0)}%  inWins=${(((winPicks[id] ?? 0) / Math.max(1, picks[id] ?? 0)) * 100).toFixed(0)}%`);
