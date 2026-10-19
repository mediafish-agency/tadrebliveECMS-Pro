/**
 * The server relay of the ad tracking (docs/PHASE7-PLAN.md §B.3, docs/SAAS-DESIGN.md §1.6, docs/PRIVACY.md P8): every
 * event reaches the vendors from here, and only:
 *  - GA4 (Measurement Protocol, GA4_MP_URL) with analytics consent and a client id — never an event the page's gtag
 *    already sent (providers/ga4.ts);
 *  - Meta (Conversions API, WA_GRAPH_URL / WA_GRAPH_VERSION) and TikTok (Events API v1.3, TIKTOK_EVENTS_URL) with
 *    marketing consent — the same event id as the browser's pixel, so each network keeps one of the two;
 *  - when configured: platform_settings.analytics (the vendor's id and switch; `browserTags` is the browser's only)
 *    and its sealed platform secret (`ga4.api_secret`, `meta.capi_token`, `tiktok.events_token`), read every 60 s at
 *    most; `testCodes` go along while the owner tests.
 * The queue is in memory and bounded (MAX_QUEUE; the newest are dropped when full, counted), drained one event at a
 * time with a short timeout: tracking never slows a request down. A page event is lost — not retried — when a provider
 * is down; a signup or purchase event (`retry: true`) is retried twice per provider, after 30 s and after 5 min, when
 * the provider did not answer or answered 429 / 5xx. Nothing here is stored; the counters feed /admin/health (stats.ts).
 * The callers build the events (intake.controller.ts, server-events.ts) with only what consent allows.
 */
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { TAGS_MIN_CONSENT_VERSION } from '@ecms/shared';
import { env, isProd } from '../../config/env.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { platformDb } from '../../db/platform-db.js';
import { getSetting } from '../settings/platform-settings.js';
import { readPlatformSecret } from '../settings/secrets.js';
import { ga4Request, type Ga4Config } from './providers/ga4.js';
import { metaRequest, type MetaConfig } from './providers/meta.js';
import type { ProviderRequest } from './providers/request.js';
import { tiktokRequest, type TiktokConfig } from './providers/tiktok.js';
import { trackingStats } from './stats.js';
import type { RelayEvent } from './types.js';

export type { RelayEvent } from './types.js';

export interface RelayConfig {
  ga4: Ga4Config | null;
  meta: MetaConfig | null;
  tiktok: TiktokConfig | null;
  loadedAt: number;
}

export const MAX_QUEUE = 500;
const CONFIG_TTL_MS = 60_000;
const SEND_TIMEOUT_MS = 5_000;
/** the retries of a `retry: true` event, per provider */
export const RETRY_DELAYS_MS: readonly number[] = [30_000, 5 * 60_000];

/** The platform site's origin, as the vendors see the pages (https://ecms.tadreb.live; the dev web port locally). */
export const platformOrigin = (): string => publicUrl(env().PLATFORM_HOST, isProd(), env().DEV_WEB_PORT);

/**
 * The provider requests of one event under a configuration (pure; the relay specs read them). P7-Q: a consent given
 * under the Phase 6 texts (version < TAGS_MIN_CONSENT_VERSION: they name Google Analytics and Meta only, and no contact
 * data) never reaches TikTok and never carries the hashed identifiers — the server's twin of the browser tags' rule
 * (layout.ts tagsFor): the new recipients and data need the texts that name them.
 */
export function requestsFor(ev: RelayEvent, cfg: Omit<RelayConfig, 'loadedAt'>): ProviderRequest[] {
  const v2 = (ev.consentVersion ?? 1) >= TAGS_MIN_CONSENT_VERSION;
  const e: RelayEvent = v2 ? ev : { ...ev, hashed: undefined };
  const out: ProviderRequest[] = [];
  const ga4 = cfg.ga4 ? ga4Request(e, cfg.ga4) : null;
  if (ga4) out.push(ga4);
  const meta = cfg.meta ? metaRequest(e, cfg.meta) : null;
  if (meta) out.push(meta);
  const tiktok = cfg.tiktok && v2 ? tiktokRequest(e, cfg.tiktok) : null;
  if (tiktok) out.push(tiktok);
  return out;
}

/**
 * The console saved the `analytics` setting or a vendor's secret (P7-Q): every relay drops its cached configuration, so a
 * switch turned off (or a new id / token) holds for the very next event instead of up to CONFIG_TTL_MS later — one
 * process holds the console and the relay. A generation counter, not a DI link (the console module stays independent).
 */
let configGeneration = 0;
export function invalidateRelayConfig(): void {
  configGeneration++;
}

/** A failure worth another try: no answer, 429, or a 5xx. */
const transient = (status: number | null): boolean => status === null || status === 429 || status >= 500;

@Injectable()
export class AnalyticsRelay implements OnModuleDestroy {
  private readonly log = new Logger('AnalyticsRelay');
  private readonly queue: RelayEvent[] = [];
  private draining: Promise<void> | null = null;
  private config: RelayConfig | null = null;
  /** the generation the cached configuration was read under (invalidateRelayConfig) */
  private configGen = -1;
  private stopped = false;
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly inFlightRetries = new Set<Promise<void>>();
  /** test seams */
  fetchImpl: typeof globalThis.fetch = (...a) => globalThis.fetch(...a);
  retryDelaysMs: readonly number[] = RETRY_DELAYS_MS;

  constructor() {
    trackingStats.queueProbe = () => this.queue.length;
  }

  onModuleDestroy(): void {
    this.stopped = true;
    this.queue.length = 0;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  get pending(): number {
    return this.queue.length;
  }

  /** events dropped because the queue was full (since boot) */
  get dropped(): number {
    return trackingStats.dropped;
  }

  /** Queue one event (false when the queue is full: dropped, counted). */
  enqueue(e: RelayEvent): boolean {
    if (this.stopped) return false;
    if (this.queue.length >= MAX_QUEUE) {
      trackingStats.dropped++;
      return false;
    }
    this.queue.push(e);
    this.draining ??= this.drain().finally(() => {
      this.draining = null;
    });
    return true;
  }

  /** Resolves once the queue is empty and no retry is running (tests, shutdown); scheduled retries are not awaited. */
  async idle(): Promise<void> {
    while (this.draining || this.inFlightRetries.size) {
      if (this.draining) await this.draining;
      if (this.inFlightRetries.size) await Promise.all([...this.inFlightRetries]);
    }
  }

  /** Retries still waiting for their timer (tests). */
  get scheduledRetries(): number {
    return this.timers.size;
  }

  /** Drop the cached configuration (tests; settings changed). */
  reloadConfig(): void {
    this.config = null;
  }

  /** Tests: use this configuration (no DB, no secrets) until reloadConfig(). */
  useConfigForTests(cfg: Omit<RelayConfig, 'loadedAt'>): void {
    this.config = { ...cfg, loadedAt: Number.POSITIVE_INFINITY };
    this.configGen = Number.POSITIVE_INFINITY;
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.stopped) {
      const e = this.queue.shift()!;
      try {
        const cfg = await this.configNow();
        for (const r of requestsFor(e, cfg)) {
          const status = await this.post(r);
          if (status.ok || !e.retry || !transient(status.status)) continue;
          this.scheduleRetry(r, 0);
        }
      } catch (err) {
        this.log.warn({ msg: 'analytics relay failed', err: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  private scheduleRetry(r: ProviderRequest, attempt: number): void {
    const delay = this.retryDelaysMs[attempt];
    if (delay === undefined || this.stopped) return;
    trackingStats.retried(r.provider);
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.stopped) return;
      const run = this.post(r).then((s) => {
        if (!s.ok && transient(s.status)) this.scheduleRetry(r, attempt + 1);
      }).catch(() => undefined).finally(() => this.inFlightRetries.delete(run));
      this.inFlightRetries.add(run);
    }, delay);
    t.unref();
    this.timers.add(t);
  }

  private async configNow(): Promise<RelayConfig> {
    const stale = this.configGen !== Number.POSITIVE_INFINITY && this.configGen !== configGeneration;
    if (this.config && !stale && Date.now() - this.config.loadedAt < CONFIG_TTL_MS) return this.config;
    // read before the loads: a save landing while they run invalidates what they return
    const gen = configGeneration;
    // the pool, never a caller's transaction: the drain outlives the request that started it
    const a = await getSetting('analytics', platformDb());
    const e = env();
    const origin = platformOrigin();
    const [ga4Secret, metaToken, tiktokToken] = await Promise.all([
      a.ga4Enabled && a.ga4Id ? readPlatformSecret('ga4.api_secret', platformDb()) : null,
      a.metaEnabled && a.pixelId ? readPlatformSecret('meta.capi_token', platformDb()) : null,
      a.tiktokEnabled && a.tiktokPixelId ? readPlatformSecret('tiktok.events_token', platformDb()) : null,
    ]);
    this.config = {
      ga4: a.ga4Id && ga4Secret ? { measurementId: a.ga4Id, apiSecret: ga4Secret, url: e.GA4_MP_URL, origin } : null,
      meta: a.pixelId && metaToken ? { pixelId: a.pixelId, token: metaToken, graphUrl: e.WA_GRAPH_URL, version: e.WA_GRAPH_VERSION, testCode: a.testCodes.meta, origin } : null,
      tiktok: a.tiktokPixelId && tiktokToken ? { pixelId: a.tiktokPixelId, token: tiktokToken, url: e.TIKTOK_EVENTS_URL, testCode: a.testCodes.tiktok, origin } : null,
      loadedAt: Date.now(),
    };
    this.configGen = gen;
    return this.config;
  }

  /** The measurement id the cookies' GA4 stream belongs to (intake: the `_ga_<stream>` session cookie). */
  async ga4MeasurementId(): Promise<string | null> {
    try {
      return (await this.configNow()).ga4?.measurementId ?? null;
    } catch {
      return null;
    }
  }

  private async post(r: ProviderRequest): Promise<{ ok: boolean; status: number | null }> {
    let status: number | null = null;
    let ok = false;
    try {
      const res = await this.fetchImpl(r.url, {
        method: 'POST', headers: r.headers, body: JSON.stringify(r.body), redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      status = res.status;
      if (r.check === 'tiktok' && res.status < 300) {
        const j = (await res.json().catch(() => null)) as { code?: unknown } | null;
        ok = !!j && j.code === 0;
      } else {
        await res.body?.cancel().catch(() => undefined);
        ok = res.status < 300;
      }
    } catch {
      status = null;
    }
    if (ok) trackingStats.sent(r.provider, status ?? 0);
    else {
      trackingStats.failed(r.provider, status);
      // never the url (GA4's carries the api secret) nor the body
      this.log.warn({ msg: 'analytics provider refused an event', provider: r.provider, status });
    }
    return { ok, status };
  }
}
