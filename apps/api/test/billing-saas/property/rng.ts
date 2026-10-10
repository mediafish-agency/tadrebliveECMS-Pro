/**
 * R1's small seeded generator (no fast-check in the tree, and no new dependency for it): mulberry32 over a 32-bit seed,
 * with the few combinators the property suites need. A failing run prints its seed; re-run it with
 * `R1_SEEDS=<seed> npx vitest run …` (several: `R1_SEEDS=1,2,3`; more steps: `R1_STEPS=400`).
 */

export interface Rng {
  readonly seed: number;
  /** [0, 1) */
  next(): number;
  /** an integer in [lo, hi] */
  int(lo: number, hi: number): number;
  bool(p?: number): boolean;
  pick<T>(xs: readonly T[]): T;
  /** pick by weight: `[[w, value], …]` */
  weighted<T>(xs: readonly (readonly [number, T])[]): T;
  shuffle<T>(xs: readonly T[]): T[];
  /** a lowercase uuid v4 */
  uuid(): string;
  /** a fresh generator derived from this one (independent streams for sub-generators) */
  fork(): Rng;
}

export function rng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r: Rng = {
    seed,
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    bool: (p = 0.5) => next() < p,
    pick: (xs) => {
      if (!xs.length) throw new Error('pick from an empty list');
      return xs[Math.floor(next() * xs.length)]!;
    },
    weighted: (xs) => {
      const total = xs.reduce((s, [w]) => s + w, 0);
      let x = next() * total;
      for (const [w, v] of xs) {
        if (x < w) return v;
        x -= w;
      }
      return xs[xs.length - 1]![1];
    },
    shuffle: (xs) => {
      const out = [...xs];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    },
    uuid: () => {
      const h = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16)).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[Math.floor(next() * 4)]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
    },
    fork: () => rng(Math.floor(next() * 4294967296)),
  };
  return r;
}

/** The seeds of a run: `R1_SEEDS` (comma-separated) or the given defaults. */
export function seedsFromEnv(defaults: readonly number[]): number[] {
  const raw = process.env['R1_SEEDS']?.trim();
  if (!raw) return [...defaults];
  return raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0);
}

/** `R1_STEPS` or the default. */
export function stepsFromEnv(def: number): number {
  const n = Number(process.env['R1_STEPS']);
  return Number.isInteger(n) && n > 0 ? n : def;
}

/** Run `n` cases of a property with independent seeded generators; the failing case's seed and index are in the error. */
export function forAll(seed: number, n: number, prop: (r: Rng, i: number) => void): void {
  const root = rng(seed);
  for (let i = 0; i < n; i++) {
    const caseSeed = Math.floor(root.next() * 4294967296);
    try {
      prop(rng(caseSeed), i);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      err.message = `[seed ${seed} case ${i} (case seed ${caseSeed})] ${err.message}`;
      throw err;
    }
  }
}

/** A Cairo date `YYYY-MM-DD` between two dates (inclusive). */
export function randomDate(r: Rng, from = '2024-01-01', to = '2031-12-31'): string {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return new Date(a + r.int(0, Math.round((b - a) / 86_400_000)) * 86_400_000).toISOString().slice(0, 10);
}
