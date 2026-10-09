/**
 * A small in-memory fixed-window limiter per client for ecms-site's two dynamic answers (`/signin?center=` lookups and
 * `/help?q=` searches). ecms-site is read-only, so these limits cannot be counted in the DB; they protect the DB from a
 * flood, not a security boundary (the API's own limits are counted in the DB). Bounded: at most `maxKeys` clients.
 */
export class WindowLimiter {
  private readonly hits = new Map<string, { start: number; n: number }>();

  constructor(private readonly limit: number, private readonly windowMs: number, private readonly maxKeys = 10_000) {}

  /** true when the request is allowed (and counted). */
  take(key: string, now = Date.now()): boolean {
    const cur = this.hits.get(key);
    if (!cur || now - cur.start >= this.windowMs) {
      if (!cur && this.hits.size >= this.maxKeys) this.sweep(now);
      this.hits.set(key, { start: now, n: 1 });
      return true;
    }
    cur.n++;
    return cur.n <= this.limit;
  }

  private sweep(now: number): void {
    for (const [k, v] of this.hits) if (now - v.start >= this.windowMs) this.hits.delete(k);
    // still full: drop the oldest windows (Map keeps insertion order)
    for (const k of this.hits.keys()) {
      if (this.hits.size < this.maxKeys) break;
      this.hits.delete(k);
    }
  }
}
