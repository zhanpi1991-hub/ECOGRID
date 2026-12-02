import type { Store } from './game.ts';

/**
 * In-memory Store with the same semantics as Devvit Redis for the commands the
 * game uses. Every method is async but mutates synchronously, which mirrors
 * Redis's single-threaded atomicity, so concurrency tests are meaningful.
 */
export class MemoryStore implements Store {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, string>>();
  zsets = new Map<string, Map<string, number>>();
  /** Optional hook to inject latency / interleaving in tests. */
  yieldEvery = false;

  private async tick() {
    if (this.yieldEvery) await new Promise((r) => setTimeout(r, Math.random() * 2));
  }
  private h(key: string) {
    let m = this.hashes.get(key);
    if (!m) this.hashes.set(key, (m = new Map()));
    return m;
  }

  async get(key: string) {
    await this.tick();
    return this.strings.get(key);
  }
  async set(key: string, value: string, opts?: { nx?: boolean }) {
    await this.tick();
    if (opts?.nx && this.strings.has(key)) return false;
    this.strings.set(key, value);
    return true;
  }
  async hGet(key: string, field: string) {
    await this.tick();
    return this.hashes.get(key)?.get(field);
  }
  async hGetAll(key: string) {
    await this.tick();
    return Object.fromEntries(this.hashes.get(key) ?? []);
  }
  async hSet(key: string, fields: Record<string, string>) {
    await this.tick();
    const m = this.h(key);
    for (const [f, v] of Object.entries(fields)) m.set(f, v);
  }
  async hSetNX(key: string, field: string, value: string) {
    await this.tick();
    const m = this.h(key);
    if (m.has(field)) return 0;
    m.set(field, value);
    return 1;
  }
  async hIncrBy(key: string, field: string, by: number) {
    await this.tick();
    const m = this.h(key);
    const n = Number(m.get(field) ?? 0) + by;
    m.set(field, String(n));
    return n;
  }
  async incrBy(key: string, by: number) {
    await this.tick();
    const n = Number(this.strings.get(key) ?? 0) + by;
    this.strings.set(key, String(n));
    return n;
  }
  async zIncrBy(key: string, member: string, by: number) {
    await this.tick();
    let z = this.zsets.get(key);
    if (!z) this.zsets.set(key, (z = new Map()));
    const n = (z.get(member) ?? 0) + by;
    z.set(member, n);
    return n;
  }
  async zTop(key: string, n: number) {
    await this.tick();
    return [...(this.zsets.get(key) ?? [])]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => b.score - a.score || a.member.localeCompare(b.member))
      .slice(0, n);
  }
}
