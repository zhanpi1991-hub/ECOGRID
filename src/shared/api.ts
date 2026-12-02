import type { Challenge, Move } from './engine/types.ts';
import type { RunResult } from './engine/sim.ts';

/** What the browser may know about today's challenge: future draft rounds stay on the server. */
export type PublicChallenge = Omit<Challenge, 'drafts'> & { drafts: Challenge['drafts'] };

export type LeaderRow = {
  rank: number;
  name: string;
  phasesSurvived: number;
  finalHealth: number;
  biodiversity: number;
  links: number;
  mine: boolean;
};

export type UserStats = { streak: number; best: number; played: number; wins: number };

export type RunView = {
  dayId: string;
  /** Rules version the day's challenge (and therefore every run of the day) was created under. */
  engineVersion: number;
  signedIn: boolean;
  name: string | null;
  challenge: PublicChallenge;
  moves: Move[];
  status: 'playing' | 'collapsed' | 'complete';
  result: RunResult | null;
  objectives: boolean[];
  rank: { position: number; total: number } | null;
  stats: UserStats;
  serverNow: number;
  rolloverInMs: number;
};

export type LeaderboardView = {
  dayId: string;
  total: number;
  rows: LeaderRow[];
  me: LeaderRow | null;
};

export type ApiError = { status: 'error'; code: string; message: string };
export type MoveBody = { turn: number; species: string; cell: string };
