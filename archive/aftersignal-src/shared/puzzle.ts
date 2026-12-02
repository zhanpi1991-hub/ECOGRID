// AFTERSIGNAL puzzle engine v2: deterministic generation, clue evaluation and a
// backtracking solver that PROVES each daily network is uniquely identified by
// its clues. Pure functions only (no I/O).

export const NODE_COUNT = 9;
export const PAIR_COUNT = (NODE_COUNT * (NODE_COUNT - 1)) / 2; // 36

export type Theme = { id: string; title: string; blurb: string; names: string[] };

export const THEMES: Theme[] = [
  {
    id: 'pirate-radio',
    title: 'Pirate radio relays',
    blurb: 'Unlicensed transmitters pass one coded broadcast along. Which relay feeds them all?',
    names: ['VESPER', 'KITE', 'LATCH', 'MOTH', 'ORBIT', 'QUILL', 'SABLE', 'UMBRA', 'VANE', 'WREN', 'ZENITH', 'HALO'],
  },
  {
    id: 'harbor',
    title: 'Harbor smuggling ring',
    blurb: 'Crates move quietly between dockside contacts. One broker touches the most hands.',
    names: ['ANCHOR', 'BRINE', 'COG', 'DREDGE', 'EEL', 'FATHOM', 'GULL', 'HAWSER', 'JETTY', 'KELP', 'LANTERN', 'MAST'],
  },
  {
    id: 'orchard',
    title: 'Orchard rumor mill',
    blurb: 'A rumor is whispered across the valley. Somebody started it by talking to everyone.',
    names: ['APPLE', 'BRAMBLE', 'CIDER', 'DAMSON', 'ELDER', 'FIG', 'GRAFT', 'HONEY', 'IVY', 'JUNIPER', 'MEDLAR', 'PIPPIN'],
  },
  {
    id: 'metro',
    title: 'Night metro blackout',
    blurb: 'Stations lose power in sequence. Trace the interchange that carries the most lines.',
    names: ['ARCADE', 'BELFRY', 'CANAL', 'DEPOT', 'EMBANK', 'FOUNDRY', 'GATE', 'HOLLOW', 'INLET', 'JUNCTION', 'KILN', 'LOCK'],
  },
  {
    id: 'archive',
    title: 'Sealed archive leak',
    blurb: 'Documents leak between clerks. One clerk handled copies for nearly everyone.',
    names: ['ASH', 'BINDER', 'CODEX', 'DOSSIER', 'ERRATA', 'FOLIO', 'GLOSS', 'INDEX', 'LEDGER', 'MEMO', 'NOTARY', 'PARCEL'],
  },
];

export type ClueKind = 'link' | 'nolink' | 'degree' | 'common' | 'any' | 'more';

/**
 * link:   a — b directly linked.      nolink: a — b NOT linked.
 * degree: a has exactly k links.      common: a and b share a contact.
 * any:    a links to b or c (≥1).     more:   a has strictly more links than b.
 */
export type Clue = { id: number; kind: ClueKind; a: number; b?: number; c?: number; k?: number };
export type ClueRole = 'public' | 'reserve' | 'dossier';

export type Puzzle = {
  version: 2;
  dayId: string;
  difficulty: 1 | 2 | 3;
  theme: { id: string; title: string; blurb: string };
  nodes: string[];
  /** SECRET, server only. */
  edges: [number, number][];
  source: number;
  clues: Clue[];
  roles: ClueRole[];
  maxScore: number;
  solutionPath: number[];
};

export const EDGE_POINTS = 10;
export const SOURCE_POINTS = 25;

// ---------- seeded RNG ----------
function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

export function seededRng(seed: string): () => number {
  let a = xmur3(seed)();
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  return xmur3(s)();
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

// ---------- pair indexing ----------
const PAIR_INDEX: number[][] = [];
const PAIRS: [number, number][] = [];
(() => {
  for (let i = 0; i < NODE_COUNT; i++) PAIR_INDEX.push(new Array<number>(NODE_COUNT).fill(-1));
  let idx = 0;
  for (let i = 0; i < NODE_COUNT; i++) {
    for (let j = i + 1; j < NODE_COUNT; j++) {
      (PAIR_INDEX[i] as number[])[j] = idx;
      (PAIR_INDEX[j] as number[])[i] = idx;
      PAIRS.push([i, j]);
      idx++;
    }
  }
})();

export function pairIndex(a: number, b: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(b)) return -1;
  if (a < 0 || b < 0 || a >= NODE_COUNT || b >= NODE_COUNT || a === b) return -1;
  return (PAIR_INDEX[a] as number[])[b] as number;
}

export function pairKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function popcount(n: number): number {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function edgesToAdj(edges: [number, number][]): number[] {
  const adj = new Array<number>(NODE_COUNT).fill(0);
  for (const [a, b] of edges) {
    adj[a] = (adj[a] as number) | (1 << b);
    adj[b] = (adj[b] as number) | (1 << a);
  }
  return adj;
}

function isConnected(adj: number[]): boolean {
  let seen = 1;
  let frontier = 1;
  const full = (1 << NODE_COUNT) - 1;
  while (frontier) {
    let next = 0;
    for (let i = 0; i < NODE_COUNT; i++) if ((frontier >> i) & 1) next |= adj[i] as number;
    next &= ~seen;
    seen |= next;
    frontier = next;
  }
  return seen === full;
}

/** The Source: the unique node with the most links, or -1 if tied. */
export function uniqueSource(adj: number[]): number {
  let best = -1;
  let bestDeg = -1;
  let ties = 0;
  for (let i = 0; i < NODE_COUNT; i++) {
    const d = popcount(adj[i] as number);
    if (d > bestDeg) {
      bestDeg = d;
      best = i;
      ties = 1;
    } else if (d === bestDeg) ties++;
  }
  return ties === 1 ? best : -1;
}

export function clueHolds(clue: Clue, adj: ArrayLike<number>): boolean {
  const A = adj[clue.a] as number;
  switch (clue.kind) {
    case 'link':
      return ((A >> (clue.b as number)) & 1) === 1;
    case 'nolink':
      return ((A >> (clue.b as number)) & 1) === 0;
    case 'degree':
      return popcount(A) === clue.k;
    case 'common':
      return (A & (adj[clue.b as number] as number)) !== 0;
    case 'any':
      return (A & ((1 << (clue.b as number)) | (1 << (clue.c as number)))) !== 0;
    case 'more':
      return popcount(A) > popcount(adj[clue.b as number] as number);
  }
}

// ---------- backtracking solver ----------
// Decides pairs in lexicographic order. A clue is checked at the first depth
// where every pair it depends on is decided; degree clues also prune early.
const LAST_PAIR_OF_NODE: number[] = (() => {
  const out = new Array<number>(NODE_COUNT).fill(-1);
  PAIRS.forEach(([i, j], idx) => {
    out[i] = idx;
    out[j] = idx;
  });
  return out;
})();
// remaining[n][d] = number of undecided pairs of node n after deciding pair d
const REMAINING: number[][] = Array.from({ length: NODE_COUNT }, (_, n) => {
  const row: number[] = [];
  for (let d = 0; d < PAIR_COUNT; d++) {
    let r = 0;
    for (let q = d + 1; q < PAIR_COUNT; q++) {
      const [x, y] = PAIRS[q] as [number, number];
      if (x === n || y === n) r++;
    }
    row.push(r);
  }
  return row;
});

function readyDepth(c: Clue): number {
  const last = (n: number) => LAST_PAIR_OF_NODE[n] as number;
  switch (c.kind) {
    case 'link':
    case 'nolink':
      return pairIndex(c.a, c.b as number);
    case 'degree':
      return last(c.a);
    case 'common':
    case 'more':
      return Math.max(last(c.a), last(c.b as number));
    case 'any':
      return Math.max(pairIndex(c.a, c.b as number), pairIndex(c.a, c.c as number));
  }
}

export type SolveResult = { count: number; first: [number, number][] | null };

/** Count graphs (connected, unique Source) satisfying all clues, stopping at `cap`. */
export function solve(clues: Clue[], cap = 2, budget = Infinity): SolveResult {
  const buckets: Clue[][] = Array.from({ length: PAIR_COUNT }, () => []);
  const degByNode: Clue[][] = Array.from({ length: NODE_COUNT }, () => []);
  for (const c of clues) {
    (buckets[readyDepth(c)] as Clue[]).push(c);
    if (c.kind === 'degree') (degByNode[c.a] as Clue[]).push(c);
  }
  const adj = new Array<number>(NODE_COUNT).fill(0);
  const deg = new Array<number>(NODE_COUNT).fill(0);
  const chosen: [number, number][] = [];
  let count = 0;
  let steps = 0;
  let first: [number, number][] | null = null;

  const degOk = (n: number, d: number): boolean => {
    for (const c of degByNode[n] as Clue[]) {
      const k = c.k as number;
      if ((deg[n] as number) > k || (deg[n] as number) + ((REMAINING[n] as number[])[d] as number) < k) return false;
    }
    return true;
  };

  const rec = (d: number): void => {
    if (count >= cap) return;
    if (++steps > budget) {
      count = cap; // out of budget: treat as NOT proven unique
      return;
    }
    if (d === PAIR_COUNT) {
      if (!isConnected(adj) || uniqueSource(adj) < 0) return;
      count++;
      if (!first) first = chosen.slice();
      return;
    }
    const [i, j] = PAIRS[d] as [number, number];
    for (const v of [1, 0]) {
      if (v === 1) {
        adj[i] = (adj[i] as number) | (1 << j);
        adj[j] = (adj[j] as number) | (1 << i);
        deg[i] = (deg[i] as number) + 1;
        deg[j] = (deg[j] as number) + 1;
        chosen.push([i, j]);
      }
      let ok = degOk(i, d) && degOk(j, d);
      if (ok) {
        for (const c of buckets[d] as Clue[]) {
          if (!clueHolds(c, adj)) {
            ok = false;
            break;
          }
        }
      }
      if (ok) rec(d + 1);
      if (v === 1) {
        adj[i] = (adj[i] as number) & ~(1 << j);
        adj[j] = (adj[j] as number) & ~(1 << i);
        deg[i] = (deg[i] as number) - 1;
        deg[j] = (deg[j] as number) - 1;
        chosen.pop();
      }
      if (count >= cap) return;
    }
  };
  rec(0);
  return { count, first };
}

export const countSolutions = (clues: Clue[], cap = 2): number => solve(clues, cap).count;

// ---------- generation ----------
export function difficultyFor(dayId: string): 1 | 2 | 3 {
  const dow = new Date(`${dayId}T00:00:00Z`).getUTCDay(); // 0 Sun
  if (dow === 1 || dow === 2) return 1;
  if (dow === 3 || dow === 4) return 2;
  return 3;
}

function buildTruth(rng: () => number, edgeCount: number): [number, number][] {
  for (let attempt = 0; attempt < 500; attempt++) {
    const order = shuffle(Array.from({ length: NODE_COUNT }, (_, i) => i), rng);
    const set = new Set<string>();
    const edges: [number, number][] = [];
    const add = (a: number, b: number) => {
      const k = pairKey(a, b);
      if (a === b || set.has(k)) return false;
      set.add(k);
      edges.push(a < b ? [a, b] : [b, a]);
      return true;
    };
    for (let i = 1; i < order.length; i++) add(order[i] as number, order[Math.floor(rng() * i)] as number);
    let guard = 0;
    while (edges.length < edgeCount && guard++ < 500) {
      add(Math.floor(rng() * NODE_COUNT), Math.floor(rng() * NODE_COUNT));
    }
    const adj = edgesToAdj(edges);
    const src = uniqueSource(adj);
    if (src >= 0 && popcount(adj[src] as number) >= 4) {
      return edges.sort((x, y) => pairIndex(x[0], x[1]) - pairIndex(y[0], y[1]));
    }
  }
  throw new Error('no truth graph found');
}

const BUDGET = 300_000; // solver steps per uniqueness proof during generation

type RawClue = Omit<Clue, 'id'>;

function candidateClues(adj: number[]): RawClue[] {
  const out: RawClue[] = [];
  for (let a = 0; a < NODE_COUNT; a++) {
    const da = popcount(adj[a] as number);
    for (let b = 0; b < NODE_COUNT; b++) {
      if (a === b) continue;
      if (a < b) {
        out.push({ kind: (adj[a] as number) & (1 << b) ? 'link' : 'nolink', a, b });
        if ((adj[a] as number) & (adj[b] as number)) out.push({ kind: 'common', a, b });
      }
      if (da > popcount(adj[b] as number)) out.push({ kind: 'more', a, b });
      for (let c = b + 1; c < NODE_COUNT; c++) {
        if (c !== a && (adj[a] as number) & ((1 << b) | (1 << c))) out.push({ kind: 'any', a, b, c });
      }
    }
  }
  return out;
}

const withIds = (raw: RawClue[]): Clue[] => raw.map((c, i) => ({ ...c, id: i }) as Clue);

export function generatePuzzle(dayId: string): Puzzle {
  const rng = seededRng(`aftersignal:v2:${dayId}`);
  const difficulty = difficultyFor(dayId);
  const theme = THEMES[Math.floor(rng() * THEMES.length)] as Theme;
  const [minE, maxE] = difficulty === 1 ? [10, 11] : difficulty === 2 ? [11, 12] : [12, 13];
  const edges = buildTruth(rng, minE + Math.floor(rng() * (maxE - minE + 1)));
  const adj = edgesToAdj(edges);
  const source = uniqueSource(adj);

  const degrees: RawClue[] = shuffle(
    Array.from({ length: NODE_COUNT }, (_, a) => ({ kind: 'degree', a, k: popcount(adj[a] as number) }) as RawClue),
    rng,
  ).slice(0, difficulty === 1 ? 9 : difficulty === 2 ? 7 : 5);
  const rest = shuffle(candidateClues(adj), rng);

  // 1. grow until the solution is unique (batches of 4 keep solver calls low)
  let working: RawClue[] = degrees.slice();
  let cursor = 0;
  while (solve(withIds(working), 2, BUDGET).count > 1) {
    if (cursor >= rest.length) throw new Error('clue pool exhausted before uniqueness');
    working = working.concat(rest.slice(cursor, cursor + 4));
    cursor += 4;
  }
  // 2. prune clues that are not needed
  for (const victim of shuffle(working.slice(), rng)) {
    if (working.length <= 10) break;
    const trial = working.filter((c) => c !== victim);
    if (solve(withIds(trial), 2, BUDGET).count === 1) working = trial;
  }
  // 3. pad with more true clues so there are several routes to the answer
  const minClues = 16;
  for (; working.length < minClues && cursor < rest.length; cursor++) {
    const c = rest[cursor] as RawClue;
    if (!working.includes(c)) working.push(c);
  }

  const clues = withIds(working);
  const roles: ClueRole[] = clues.map(() => 'dossier');
  const maxDeg = popcount(adj[source] as number);
  const soft = clues
    .map((c, i) => ({ c, i }))
    .filter(
      (x) =>
        x.c.kind !== 'link' &&
        x.c.kind !== 'nolink' &&
        !(x.c.kind === 'degree' && x.c.k === maxDeg) &&
        !(x.c.kind === 'more' && x.c.a === source),
    );
  const publicN = Math.min(3, Math.floor(soft.length / 4));
  const reserveN = Math.min(3, Math.floor(soft.length / 4));
  soft.slice(0, publicN).forEach((x) => (roles[x.i] = 'public'));
  soft.slice(publicN, publicN + reserveN).forEach((x) => (roles[x.i] = 'reserve'));

  const names = shuffle(theme.names, rng).slice(0, NODE_COUNT);
  return {
    version: 2,
    dayId,
    difficulty,
    theme: { id: theme.id, title: theme.title, blurb: theme.blurb },
    nodes: names,
    edges,
    source,
    clues,
    roles,
    maxScore: edges.length * EDGE_POINTS + SOURCE_POINTS,
    solutionPath: clues.map((c) => c.id),
  };
}

// ---------- validation ----------
export type ValidationReport = { ok: boolean; problems: string[] };

export function validatePuzzle(p: Puzzle): ValidationReport {
  const problems: string[] = [];
  const adj = edgesToAdj(p.edges);
  for (const c of p.clues) if (!clueHolds(c, adj)) problems.push(`clue ${c.id} (${c.kind}) is false for the truth`);
  const res = solve(p.clues, 2);
  if (res.count !== 1) problems.push(`clues admit ${res.count >= 2 ? 'multiple' : 'no'} networks`);
  else if (JSON.stringify(res.first) !== JSON.stringify(p.edges)) problems.push('unique solution differs from truth');
  if (new Set(p.nodes).size !== NODE_COUNT) problems.push('bad node names');
  if (uniqueSource(adj) !== p.source) problems.push('source mismatch');
  if (!isConnected(adj)) problems.push('network not connected');
  if (p.maxScore !== p.edges.length * EDGE_POINTS + SOURCE_POINTS) problems.push('maxScore mismatch');
  if (!p.roles.includes('public')) problems.push('no public clue');
  return { ok: problems.length === 0, problems };
}

/** Fraction of node pairs that are real links: the odds a blind guess is right. */
export const blindGuessOdds = (p: Puzzle): number => p.edges.length / PAIR_COUNT;

// ---------- presentation ----------
export function describeClue(c: Clue, nodes: string[]): string {
  const n = (i: number | undefined) => nodes[i as number] ?? '?';
  switch (c.kind) {
    case 'link':
      return `${n(c.a)} and ${n(c.b)} are directly linked.`;
    case 'nolink':
      return `${n(c.a)} and ${n(c.b)} are NOT directly linked.`;
    case 'degree':
      return `${n(c.a)} has exactly ${c.k} link${c.k === 1 ? '' : 's'}.`;
    case 'common':
      return `${n(c.a)} and ${n(c.b)} share a contact.`;
    case 'any':
      return `${n(c.a)} links to ${n(c.b)} or ${n(c.c)} (at least one).`;
    case 'more':
      return `${n(c.a)} has more links than ${n(c.b)}.`;
  }
}

export type ClueView = { id: number; text: string; kind: ClueKind; nodes: number[] };
export function viewClue(c: Clue, nodes: string[]): ClueView {
  return {
    id: c.id,
    text: describeClue(c, nodes),
    kind: c.kind,
    nodes: [c.a, c.b, c.c].filter((x): x is number => typeof x === 'number'),
  };
}
