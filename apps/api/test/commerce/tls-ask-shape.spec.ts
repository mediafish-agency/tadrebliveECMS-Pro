/**
 * tls-ask checks a center name's SHAPE only (docs/SAAS-DESIGN.md §2.6, judges' finding "RESERVED_SLUGS feeds TLS"):
 * a reserved word that is, or was, a live center's slug keeps its certificate — the DB lookup decides. `www`, the
 * platform's own alias (certified with the platform host), is refused without a lookup.
 */
import '../core/test-env.js';
import { describe, expect, it, vi } from 'vitest';
import { RESERVED_SLUGS } from '@ecms/shared';
import { TlsAskAnswers, slugShaped, type TlsAskOptions } from '../../src/platform/tls-ask.controller.js';

const OPTS: TlsAskOptions = {
  platformHost: 'ecms.example.com', baseDomain: 'centers.example.com', denyTtlMs: 60_000, centerDenyTtlMs: 60_000, maxCached: 100, concurrency: 1, queueMax: 3,
};

describe('tls-ask: the slug shape, not the reserved list', () => {
  it('a reserved word that is a live center\'s slug gets its certificate (the DB decides)', async () => {
    const live = new Set(['pricing.centers.example.com', 'blog.centers.example.com']);
    const lookup = vi.fn(async (d: string) => live.has(d));
    const a = new TlsAskAnswers(lookup, OPTS);
    expect(RESERVED_SLUGS).toEqual(expect.arrayContaining(['pricing', 'blog']));
    expect(await a.decide('pricing.centers.example.com')).toBe('yes');
    expect(await a.decide('blog.centers.example.com')).toBe('yes');
    expect(await a.decide('signup.centers.example.com')).toBe('no'); // looked up: no such center
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('www and names that are not slug-shaped never reach the DB', async () => {
    const lookup = vi.fn(async () => true);
    const a = new TlsAskAnswers(lookup, OPTS);
    for (const d of ['www.centers.example.com', 'ab.centers.example.com', 'a--b.centers.example.com', 'abc-.centers.example.com', 'Abc_d.centers.example.com']) {
      expect(await a.decide(d), d).toBe('no');
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(slugShaped('al-nour')).toBe(true);
    expect(slugShaped('pricing')).toBe(true);
    expect(slugShaped('al--nour')).toBe(false);
  });
});
