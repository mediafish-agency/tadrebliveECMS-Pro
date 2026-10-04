/**
 * Review finding #36: random SNI floods on Caddy's on-demand TLS ask must not exhaust the 3-connection platform pool.
 */
import '../core/test-env.js';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { dbReachable } from '../core/test-env.js';
import { closePlatformDb, platformPool } from '../../src/db/platform-db.js';
import { TlsAskAnswers, TlsAskController, plausibleDomain, type TlsAskOptions } from '../../src/platform/tls-ask.controller.js';

const OPTS: TlsAskOptions = {
  platformHost: 'ecms.example.com', baseDomain: 'centers.example.com', denyTtlMs: 10 * 60_000, centerDenyTtlMs: 60_000,
  maxCached: 1000, concurrency: 1, queueMax: 3,
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('tls-ask answers', () => {
  it('refuses names that can never be ours without touching the DB', async () => {
    const lookup = vi.fn(async () => true);
    const a = new TlsAskAnswers(lookup, OPTS);
    for (const d of ['', 'localhost', '1.2.3.4', '10.0.0.1:443', 'a..b.com', '-x.com', `${'x'.repeat(64)}.com`, 'x.123',
      'deep.sub.centers.example.com', 'ab.centers.example.com', 'www.centers.example.com', 'bad_name.com']) {
      expect(await a.decide(d)).toBe('no');
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(await a.decide('ECMS.example.com.')).toBe('yes');
    expect(lookup).not.toHaveBeenCalled();
    expect(plausibleDomain('my-center.xn--wgbh1c')).toBe(true);
  });

  it('caches "no" answers, shares concurrent lookups of one name, and forgets on demand', async () => {
    const lookup = vi.fn(async (d: string) => d === 'good.example.org');
    const a = new TlsAskAnswers(lookup, OPTS);
    expect(await a.decide('random-1.example.net')).toBe('no');
    expect(await a.decide('random-1.example.net')).toBe('no');
    expect(lookup).toHaveBeenCalledTimes(1);

    const same = await Promise.all([1, 2, 3, 4, 5].map(() => a.decide('good.example.org')));
    expect(same).toEqual(['yes', 'yes', 'yes', 'yes', 'yes']);
    expect(lookup).toHaveBeenCalledTimes(2);

    a.forget('random-1.example.net');
    await a.decide('random-1.example.net');
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('center-shaped names under the base domain get a short negative TTL', async () => {
    const lookup = vi.fn(async (_domain: string) => false);
    const a = new TlsAskAnswers(lookup, { ...OPTS, denyTtlMs: 60_000, centerDenyTtlMs: 30 });
    await a.decide('new-center.centers.example.com');
    await a.decide('custom-domain.example.com');
    await new Promise((r) => setTimeout(r, 60));
    await a.decide('new-center.centers.example.com');
    await a.decide('custom-domain.example.com');
    expect(lookup.mock.calls.map((c) => c[0])).toEqual(['new-center.centers.example.com', 'custom-domain.example.com', 'new-center.centers.example.com']);
  });

  it('a flood of distinct names runs one lookup at a time and refuses the overflow immediately', async () => {
    const gates: ReturnType<typeof deferred<boolean>>[] = [];
    let maxRunning = 0;
    const a: TlsAskAnswers = new TlsAskAnswers(async () => {
      maxRunning = Math.max(maxRunning, a.running);
      const g = deferred<boolean>();
      gates.push(g);
      return g.promise;
    }, OPTS);
    const asks = Array.from({ length: 50 }, (_, i) => a.decide(`flood-${i}.example.com`));
    const early = await Promise.race([Promise.all(asks.slice(OPTS.queueMax + 1)), new Promise((r) => setTimeout(() => r('pending'), 50))]);
    expect(early).toEqual(Array(50 - OPTS.queueMax - 1).fill('busy'));
    while (gates.length < OPTS.queueMax + 1) {
      await new Promise((r) => setTimeout(r, 1));
      gates.at(-1)?.resolve(false);
    }
    gates.at(-1)?.resolve(false);
    const all = await Promise.all(asks);
    expect(all.filter((v) => v === 'no')).toHaveLength(OPTS.queueMax + 1);
    expect(maxRunning).toBe(1);
    expect(gates).toHaveLength(OPTS.queueMax + 1);
  });

  it('a failing lookup answers "busy" and is not cached', async () => {
    const lookup = vi.fn().mockRejectedValueOnce(new Error('timeout exceeded when trying to connect')).mockResolvedValue(true);
    const a = new TlsAskAnswers(lookup, OPTS);
    expect(await a.decide('shop.example.com')).toBe('busy');
    expect(await a.decide('shop.example.com')).toBe('yes');
  });
});

const ready = await dbReachable();

describe.skipIf(!ready)('tls-ask endpoint on the platform DB', () => {
  afterAll(async () => {
    await closePlatformDb();
  });

  it('a burst of random SNI asks never holds more than one platform connection', async () => {
    const pool = platformPool();
    let inUse = 0;
    let peak = 0;
    pool.on('acquire', () => (peak = Math.max(peak, ++inUse)));
    pool.on('release', () => inUse--);
    const ctl = new TlsAskController();
    const req = { socket: { remoteAddress: '127.0.0.1' } } as unknown as Request;
    const tag = Date.now().toString(36);
    const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => ctl.ask(req, `rnd-${tag}-${i}.attacker-example.com`)));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(peak).toBe(1);
    // repeated names are answered from the cache
    const before = peak;
    inUse = 0;
    peak = 0;
    await Promise.allSettled([0, 1, 2].map((i) => ctl.ask(req, `rnd-${tag}-${i}.attacker-example.com`)));
    expect(peak).toBe(0);
    expect(before).toBe(1);
    await expect(ctl.ask({ socket: { remoteAddress: '10.1.2.3' } } as unknown as Request, 'ecms.localhost')).rejects.toMatchObject({ status: 404 });
    await expect(ctl.ask(req, 'ecms.localhost')).resolves.toEqual({ ok: true });
  });
});
