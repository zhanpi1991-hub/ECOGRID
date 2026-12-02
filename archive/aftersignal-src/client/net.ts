import type { ApiError, ClaimResult, GameState } from '../shared/api.ts';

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

export const fetchState = (peek = false) => call<GameState>(`/api/state${peek ? '?peek=1' : ''}`);

const post = <T>(path: string, body: unknown) =>
  call<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const claimLink = (a: number, b: number) => post<ClaimResult>('/api/claim-link', { a, b });
export const claimSource = (node: number) => post<ClaimResult>('/api/claim-source', { node });
export const buyClue = () => post<ClaimResult>('/api/buy-clue', {});
