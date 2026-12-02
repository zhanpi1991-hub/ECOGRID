import type { ClueView } from './puzzle.ts';

export const MAX_STRIKES = 3;
export const DOSSIER_SIZE = 4;
export const LEAK_EVERY_HOURS = 3;

export type BoardEdge = { a: number; b: number; by: string; t: number };

export type PlayerView = {
  signedIn: boolean;
  name: string | null;
  dossier: ClueView[];
  strikes: number;
  points: number;
  edgesFound: number;
  sourceSolved: boolean;
  streak: number;
  bestStreak: number;
  daysPlayed: number;
  totalEdges: number;
  extraClues: number;
  canBuyClue: boolean;
  badges: string[];
};

export type Milestone = { id: string; label: string; reached: boolean };

export type LeaderRow = { name: string; points: number };

export type Reveal = {
  edges: [number, number][];
  source: number;
  contributors: LeaderRow[];
  timeline: BoardEdge[];
  closedBy: string | null;
  headline: string;
};

export type YesterdaySummary = {
  dayId: string;
  complete: boolean;
  found: number;
  total: number;
  sourceName: string;
  players: number;
};

export type GameState = {
  dayId: string;
  difficulty: 1 | 2 | 3;
  theme: { id: string; title: string; blurb: string };
  nodes: string[];
  edgesTotal: number;
  maxScore: number;
  board: BoardEdge[];
  sourceKnown: { node: number; by: string } | null;
  firstBy: string | null;
  publicClues: ClueView[];
  leakedClues: ClueView[];
  nextLeakInMs: number | null;
  me: PlayerView;
  community: {
    players: number;
    verifiedEdges: number;
    claims: number;
    progressPct: number;
    milestones: Milestone[];
  };
  leaderboard: LeaderRow[];
  complete: boolean;
  reveal: Reveal | null;
  yesterday: YesterdaySummary | null;
  serverNow: number;
  rolloverInMs: number;
};

export type ClaimResult =
  | { result: 'verified'; points: number; state: GameState }
  | { result: 'known'; state: GameState }
  | { result: 'repeat'; state: GameState }
  | { result: 'miss'; state: GameState }
  | { result: 'locked'; state: GameState }
  | { result: 'bought'; state: GameState }
  | { result: 'denied'; state: GameState };

export type ApiError = { status: 'error'; code: string; message: string };

export type ClaimLinkBody = { a: number; b: number };
export type ClaimSourceBody = { node: number };
