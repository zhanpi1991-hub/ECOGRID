import type { ApiError, LeaderboardView, RunView } from '../shared/api.ts';

export class ApiFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiFailure('network', 'Connection lost. Check your signal and try again.');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data as Partial<ApiError> | null;
    throw new ApiFailure(e?.code ?? 'server', e?.message ?? 'Something went wrong.');
  }
  return data as T;
}

export const fetchRun = () => call<RunView>('/api/run');
export const fetchLeaderboard = () => call<LeaderboardView>('/api/leaderboard');
export const postMove = (turn: number, species: string, cell: string) =>
  call<RunView>('/api/move', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ turn, species, cell }),
  });
