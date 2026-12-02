// Storage abstraction: Devvit Redis in production, MemoryStore in unit tests.
export type Store = {
  get(key: string): Promise<string | undefined>;
  /** Returns true if written. With nx, only writes when absent. */
  set(key: string, value: string, opts?: { nx?: boolean }): Promise<boolean>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSet(key: string, fields: Record<string, string>): Promise<void>;
  /** Returns 1 if the field was created, 0 if it already existed. */
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hIncrBy(key: string, field: string, by: number): Promise<number>;
  incrBy(key: string, by: number): Promise<number>;
  /** Sets the member's score (idempotent for the same score). */
  zSet(key: string, member: string, score: number): Promise<void>;
  /** Top members by score, descending. */
  zTop(key: string, n: number): Promise<{ member: string; score: number }[]>;
  zCard(key: string): Promise<number>;
  /** Ascending rank (0 = lowest score), undefined if absent. */
  zRank(key: string, member: string): Promise<number | undefined>;
};

export class GameError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
