import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generatePuzzle, validatePuzzle, countSolutions, describeClue, pairIndex, pairKey, NODE_COUNT, PAIR_COUNT,
  EDGE_POINTS, SOURCE_POINTS, blindGuessOdds, seededRng, THEMES, solve, type Clue,
} from '../../shared/puzzle.ts';

function days(start: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

test('every generated puzzle in a 21-day window is valid, unique and solvable', () => {
  for (const day of days('2026-12-02', 21)) {
    const t = Date.now();
    const p = generatePuzzle(day);
    const v = validatePuzzle(p);
    assert.ok(v.ok, `${day}: ${v.problems.join('; ')}`);
    assert.equal(countSolutions(p.clues, 2), 1, `${day} must have exactly one solution`);
    assert.ok(p.clues.length >= 10 && p.clues.length <= 40, `${day} clue count ${p.clues.length}`);
    assert.equal(p.nodes.length, NODE_COUNT);
    assert.equal(p.maxScore, p.edges.length * EDGE_POINTS + SOURCE_POINTS);
    assert.equal(p.solutionPath.length, p.clues.length);
    assert.ok(p.roles.includes('public') && p.roles.includes('reserve') && p.roles.includes('dossier'));
    assert.ok(Date.now() - t < 30_000, `${day} generation too slow`);
  }
});

test('blind guessing is not viable: <= 40% of pairs are links, and 3 strikes cap luck', () => {
  let hits = 0;
  const sample = days('2026-12-02', 12);
  for (const day of sample) {
    const p = generatePuzzle(day);
    assert.ok(blindGuessOdds(p) <= 0.4, `${day} odds ${blindGuessOdds(p)}`);
    const real = new Set(p.edges.map(([a, b]) => pairKey(a, b)));
    const rng = seededRng(`guesser:${day}`);
    const order = Array.from({ length: PAIR_COUNT }, (_, i) => i).sort(() => rng() - 0.5);
    let strikes = 0;
    for (const idx of order) {
      if (strikes >= 3) break;
      let k = 0;
      outer: for (let a = 0; a < NODE_COUNT; a++) for (let b = a + 1; b < NODE_COUNT; b++) if (k++ === idx) {
        if (real.has(pairKey(a, b))) hits++; else strikes++;
        break outer;
      }
    }
  }
  const avg = hits / sample.length;
  assert.ok(avg < 2.2, `a blind guesser finds ${avg.toFixed(2)} of ~11 links on average`);
});

test('generation is deterministic and reproducible', () => {
  const a = JSON.stringify(generatePuzzle('2026-12-05'));
  assert.equal(a, JSON.stringify(generatePuzzle('2026-12-05')));
  assert.notEqual(a, JSON.stringify(generatePuzzle('2026-12-06')));
});

test('public and reserve clues never reveal single links or the hub degree', () => {
  for (const day of days('2026-12-02', 6)) {
    const p = generatePuzzle(day);
    p.clues.forEach((c, i) => {
      if (p.roles[i] === 'dossier') return;
      assert.ok(c.kind !== 'link' && c.kind !== 'nolink');
      assert.ok(!(c.kind === 'degree' && c.a === p.source), 'hub degree must stay classified');
    });
  }
});

test('difficulty follows the weekday; themes come from the library', () => {
  assert.equal(generatePuzzle('2026-12-07').difficulty, 1); // Monday
  assert.equal(generatePuzzle('2026-12-09').difficulty, 2); // Wednesday
  const p = generatePuzzle('2026-12-11'); // Friday
  assert.equal(p.difficulty, 3);
  assert.ok(THEMES.some((t) => t.id === p.theme.id));
});

test('the clue set is not padded away: removing clues eventually breaks uniqueness', () => {
  const p = generatePuzzle('2026-12-07');
  let clues: Clue[] = p.clues;
  let guard = 0;
  while (countSolutions(clues, 2) === 1 && clues.length > 0 && guard++ < 40) clues = clues.slice(1);
  assert.ok(clues.length > 0 && countSolutions(clues, 2) > 1, 'uniqueness must depend on the clues');
});

test('solver rejects contradictory clues and honours its budget', () => {
  const bad: Clue[] = [
    { id: 0, kind: 'degree', a: 0, k: 1 },
    { id: 1, kind: 'link', a: 0, b: 1 },
    { id: 2, kind: 'link', a: 0, b: 2 },
  ];
  assert.equal(solve(bad, 2).count, 0);
  assert.equal(solve([], 2, 50).count, 2, 'exhausted budget is reported as not proven unique');
});

test('pair helpers reject invalid input', () => {
  assert.equal(pairIndex(0, 0), -1);
  assert.equal(pairIndex(-1, 2), -1);
  assert.equal(pairIndex(0, NODE_COUNT), -1);
  assert.equal(pairIndex(1.5, 2), -1);
  assert.equal(pairKey(3, 1), pairKey(1, 3));
});

test('clue text names nodes', () => {
  const p = generatePuzzle('2026-12-03');
  for (const c of p.clues) assert.match(describeClue(c, p.nodes), /[A-Z]{2,}/);
});
