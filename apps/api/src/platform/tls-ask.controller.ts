/**
 * Caddy on-demand TLS: GET /internal/tls-ask?domain=<host> → 200 issue a certificate, 404 refuse.
 * Only answers loopback callers (/internal is never proxied). Yes for the platform host, the console's own host
 * (CONSOLE_HOST, Phase 7) and for verified domains of centers that are active, suspended (they still show their notice
 * page) or provisioning.
 *
 * Caddy asks for EVERY handshake whose SNI has no certificate yet, and anyone can pick the SNI, so this endpoint
 * must stay cheap under a flood of random names without starving the 3-connection platform pool that tenancy
 * resolution and auth depend on:
 *   1. names that can never be ours are refused without a lookup (syntax, deeper names under the center base domain,
 *      a label under it that is not slug-SHAPED, and `www` — the platform's own alias, ACME-certified with it).
 *      Shape only, never RESERVED_SLUGS: a reserved word that is (or was) a live center's slug must keep its
 *      certificate, so the DB lookup decides (docs/SAAS-DESIGN.md §2.6; the startup check reports such collisions);
 *   2. "no" answers are cached (LRU) — 2 min, 1 min for center-shaped names under the base domain: a center
 *      being created, or a custom domain being verified, must not wait long for its certificate (the
 *      verification / provisioning code can also call forgetTlsDenial(domain) to drop a cached "no" at once);
 *   3. at most `concurrency` platform-DB lookups run at once (the pool keeps its other connections for
 *      tenancy / auth), with a short queue; beyond that the answer is "no" (not cached) and Caddy retries later;
 *   4. concurrent asks for the same name share one lookup.
 */
import { Controller, Get, HttpCode, NotFoundException, Query, Req } from '@nestjs/common';
import { SLUG_RE } from '@ecms/shared';
import { SkipThrottle } from '@nestjs/throttler';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Request } from 'express';
import { LRUCache } from 'lru-cache';
import { AnyHost, Public } from '../auth/decorators.js';
import { env } from '../config/env.js';
import { isLoopback, normalizeHost } from '../core/tenancy/host.js';
import { platformDb } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';

export interface TlsAskOptions {
  /** platform host (always yes) and center base domain (`<slug>.<base>`) */
  platformHost: string;
  /**
   * Phase 7: the console's own host (CONSOLE_HOST; always yes — production gives it a site block of its own with its own
   * ACME certificate, like www, so on-demand TLS never needs to ask; the yes keeps a wildcard or on-demand set working)
   */
  consoleHost?: string | null;
  baseDomain: string;
  denyTtlMs: number;
  /** shorter "no" for `<valid slug>.<base>`: the center may be in the middle of being created */
  centerDenyTtlMs: number;
  maxCached: number;
  /** platform-DB lookups in flight at once */
  concurrency: number;
  /** lookups allowed to wait for a slot; more are refused right away */
  queueMax: number;
}

export type TlsVerdict = 'yes' | 'no' | 'busy';

/** `www.<base>`: the platform's own alias (a 308 to the platform host), never a center. */
const PLATFORM_ALIAS = 'www';

/** The SHAPE of a center slug (SLUG_RE, no trailing or double dash) — deliberately not RESERVED_SLUGS. */
export const slugShaped = (label: string): boolean => SLUG_RE.test(label) && !label.endsWith('-') && !label.includes('--');

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Cheap syntax check of a normalized DNS name: ≥ 2 valid labels and an alphabetic/IDN TLD (so no IP literals). */
export function plausibleDomain(domain: string): boolean {
  if (domain.length > 253) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  return labels.every((l) => LABEL_RE.test(l)) && TLD_RE.test(labels[labels.length - 1]!);
}

/** The decision logic (no HTTP), with the DB lookup injected for tests. */
export class TlsAskAnswers {
  private readonly denied: LRUCache<string, true>;
  private readonly inflight = new Map<string, Promise<boolean>>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly lookup: (domain: string) => Promise<boolean>, private readonly o: TlsAskOptions) {
    this.denied = new LRUCache<string, true>({ max: o.maxCached, ttl: o.denyTtlMs });
  }

  /** Lookups running right now (tests / metrics). */
  get running(): number {
    return this.active;
  }

  /** Forget a cached "no" (a domain was verified, a center was created). */
  forget(domain: string): void {
    const d = normalizeHost(domain);
    if (d) this.denied.delete(d);
  }

  async decide(raw: string | null | undefined): Promise<TlsVerdict> {
    const domain = normalizeHost(raw);
    if (!domain || !plausibleDomain(domain)) return 'no';
    if (domain === this.o.platformHost || (!!this.o.consoleHost && domain === this.o.consoleHost)) return 'yes';
    const center = this.centerShaped(domain);
    if (center === false) return 'no';
    if (this.denied.has(domain)) return 'no';

    let pending = this.inflight.get(domain);
    if (!pending) {
      if (this.active >= this.o.concurrency && this.waiting.length >= this.o.queueMax) return 'busy';
      pending = this.limited(() => this.lookup(domain)).finally(() => this.inflight.delete(domain));
      this.inflight.set(domain, pending);
    }
    let ok: boolean;
    try {
      ok = await pending;
    } catch {
      return 'busy'; // DB trouble: refuse without caching, Caddy asks again later
    }
    if (!ok) this.denied.set(domain, true, { ttl: center ? this.o.centerDenyTtlMs : this.o.denyTtlMs });
    return ok ? 'yes' : 'no';
  }

  /** true: `<slug-shaped label>.<base>`; false: any other name under the base domain (never ours); null: not under it. */
  private centerShaped(domain: string): boolean | null {
    const base = this.o.baseDomain;
    if (domain === base || !domain.endsWith(`.${base}`)) return null;
    const label = domain.slice(0, -(base.length + 1));
    return !label.includes('.') && slugShaped(label) && label !== PLATFORM_ALIAS;
  }

  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.o.concurrency) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

async function verifiedDomainExists(domain: string): Promise<boolean> {
  const rows = await platformDb().select({ id: tenantDomains.id }).from(tenantDomains)
    .innerJoin(tenants, eq(tenants.id, tenantDomains.tenantId))
    .where(and(eq(tenantDomains.domain, domain), isNotNull(tenantDomains.verifiedAt), inArray(tenants.status, ['active', 'suspended', 'provisioning', 'resetting'])))
    .limit(1);
  return rows.length > 0;
}

let shared: TlsAskAnswers | null = null;
/** Process-wide answers (one cache, one lookup gate). */
export function tlsAskAnswers(): TlsAskAnswers {
  const e = env();
  shared ??= new TlsAskAnswers(verifiedDomainExists, {
    platformHost: e.PLATFORM_HOST.toLowerCase(),
    consoleHost: e.CONSOLE_HOST ?? null,
    baseDomain: e.TENANT_BASE_DOMAIN.toLowerCase(),
    denyTtlMs: 2 * 60_000,
    centerDenyTtlMs: 60_000,
    maxCached: 20_000,
    // never more than one platform connection for this endpoint: tenancy resolution, auth and the platform services
    // keep the others (PLATFORM_POOL_MAX)
    concurrency: 1,
    queueMax: 20,
  });
  return shared;
}

/** Drop a cached "no" for `domain` (call when a domain is verified or a center is created). */
export function forgetTlsDenial(domain: string): void {
  shared?.forget(domain);
}

@Public()
@AnyHost()
@SkipThrottle()
@Controller('internal')
export class TlsAskController {
  @Get('tls-ask')
  @HttpCode(200)
  async ask(@Req() req: Request, @Query('domain') raw: unknown): Promise<{ ok: true }> {
    if (!isLoopback(req.socket.remoteAddress)) throw new NotFoundException({ code: 'not_found' });
    const verdict = await tlsAskAnswers().decide(typeof raw === 'string' ? raw : null);
    if (verdict !== 'yes') throw new NotFoundException({ code: 'not_found' });
    return { ok: true };
  }
}
