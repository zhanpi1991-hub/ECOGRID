// Simple deterministic players used by the balance simulator and the daily solvability check.
import { TOTAL_TURNS } from './config.ts';
import { CELL_IDS } from './hex.ts';
import { analyzeBoard, applyPlacement, newGame, resultOf, validatePlacement, type State } from './sim.ts';
import { type Rng } from './rng.ts';
import type { Challenge, Move } from './types.ts';

export function legalMoves(ch: Challenge, state: State): Move[] {
  const offered = ch.drafts[state.turn];
  if (!offered || state.status !== 'playing') return [];
  const out: Move[] = [];
  for (const species of offered) {
    for (const cell of CELL_IDS) {
      if (validatePlacement(ch, state, { species, cell }).ok) out.push({ species, cell });
    }
  }
  return out;
}

/** Cheap heuristic of how healthy a position looks (higher is better). */
export function potential(ch: Challenge, state: State): number {
  if (state.status === 'collapsed') return -1000;
  const a = analyzeBoard(ch, state);
  const living = a.cells.filter((c) => c.living).length;
  const species = new Set(a.cells.filter((c) => c.living).map((c) => c.species)).size;
  const r = state.res;
  const minR = Math.min(r.water, r.nutrients, r.energy);
  const phases = state.phaseResults.filter((p) => p.survived).length;
  return phases * 1000 + living * 4 + a.links.length * 3 + species * 2 + minR * 3 + r.water + r.nutrients + r.energy;
}

export type Policy = (ch: Challenge, state: State, moves: Move[], rng: Rng) => Move;

export const randomPolicy: Policy = (_ch, _s, moves, rng) => moves[Math.floor(rng() * moves.length)]!;

/** One-step lookahead on `potential`, random among exact ties. */
export const greedyPolicy: Policy = (ch, s, moves, rng) => {
  let best: Move[] = [];
  let bestV = -Infinity;
  for (const m of moves) {
    const v = potential(ch, applyPlacement(ch, s, m));
    if (v > bestV) {
      bestV = v;
      best = [m];
    } else if (v === bestV) best.push(m);
  }
  return best[Math.floor(rng() * best.length)]!;
};

export function playOut(ch: Challenge, policy: Policy, rng: Rng): { state: State; moves: Move[] } {
  let s = newGame(ch);
  const moves: Move[] = [];
  for (let t = 0; t < TOTAL_TURNS && s.status === 'playing'; t++) {
    const legal = legalMoves(ch, s);
    if (legal.length === 0) break;
    const m = policy(ch, s, legal, rng);
    moves.push(m);
    s = applyPlacement(ch, s, m);
  }
  return { state: s, moves };
}

/** Beam search for the best reachable outcome. Used to prove a daily challenge is winnable. */
export function beamSearch(ch: Challenge, width: number): { state: State; moves: Move[] } {
  let beam: { state: State; moves: Move[]; v: number }[] = [{ state: newGame(ch), moves: [], v: 0 }];
  let best = beam[0]!;
  for (let t = 0; t < TOTAL_TURNS; t++) {
    const next: typeof beam = [];
    for (const node of beam) {
      for (const m of legalMoves(ch, node.state)) {
        const st = applyPlacement(ch, node.state, m);
        const entry = { state: st, moves: [...node.moves, m], v: potential(ch, st) };
        if (st.status !== 'playing') {
          if (resultOf(st).phasesSurvived > resultOf(best.state).phasesSurvived || best.state.status === 'playing') best = entry;
          else if (st.status === 'complete' && best.state.status !== 'complete') best = entry;
          else if (st.status === best.state.status && resultOf(st).finalHealth > resultOf(best.state).finalHealth) best = entry;
        }
        if (st.status === 'playing') next.push(entry);
      }
    }
    next.sort((a, b) => b.v - a.v);
    beam = next.slice(0, width);
    if (beam.length === 0) break;
  }
  return best.state.status === 'playing' && beam[0] ? beam[0] : best;
}
