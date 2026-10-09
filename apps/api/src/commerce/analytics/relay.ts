/**
 * The first-party analytics relay (docs/SAAS-DESIGN.md §1.6, docs/PRIVACY.md P8): no third-party script ever runs on an
 * ECMS origin; events reach GA4 (Measurement Protocol) and Meta (Conversions API) from the server, and only:
 *  - with analytics consent (the collect endpoint drops anything else), GA4 needing the `_ecms_cid`;
 *  - Meta additionally with marketing consent (fbc / fbp, the user agent and ip only then);
 *  - when configured: platform_settings.analytics (`ga4Enabled` + `ga4Id`, `metaEnabled` + `pixelId`) and the sealed
 *    platform_secrets `ga4.api_secret` / `meta.capi_token` (read every 60 s at most).
 * The queue is in memory and bounded (MAX_QUEUE; the newest are dropped when full, counted), drained one event at a
 * time with a short timeout: analytics never slow a request down and are lost — not retried — when a provider is down.
 * Server-side events: `sign_up` / StartTrial when a signup completes (the cid captured at /signup start). Nothing here
 * is stored.
 */
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { CollectEvent, SaasUtm } from '@ecms/shared';
import { env, isProd } from '../../config/env.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { platformDb } from '../../db/platform-db.js';
import { getSetting } from '../settings/platform-settings.js';
import { readPlatformSecret } from '../settings/secrets.js';

export type RelayEventName = CollectEvent | 'sign_up';

export interface RelayEvent {
  name: RelayEventName;
  /** `_ecms_cid` (GA4's client id) */
  cid: string | null;
  /** the page's path (never a query or fragment: intake.controller.ts) */
  page: string;
  referrer?: string | null;
  utm?: SaasUtm | null;
  /** marketing consent: Meta may receive it */
  marketing: boolean;
  fbc?: string | null;
  fbp?: string | null;
  userAgent?: string | null;
  ip?: string | null;
  /** dedupe id for Meta (e.g. `signup:<publicId>`) */
  eventId?: string;
  at: number;
}

interface RelayConfig {
  ga4: { id: string; secret: string } | null;
  meta: { pixelId: string; token: string } | null;
  loadedAt: number;
}

export const MAX_QUEUE = 500;
const CONFIG_TTL_MS = 60_000;
const SEND_TIMEOUT_MS = 5_000;
const META_EVENTS: Record<RelayEventName, string> = { page_view: 'PageView', generate_lead: 'Lead', sign_up: 'StartTrial' };
export const GA4_URL = 'https://www.google-analytics.com/mp/collect';
export const META_URL = (pixelId: string) => `https://graph.facebook.com/v21.0/${pixelId}/events`;

@Injectable()
export class AnalyticsRelay implements OnModuleDestroy {
  private readonly log = new Logger('AnalyticsRelay');
  private readonly queue: RelayEvent[] = [];
  private draining: Promise<void> | null = null;
  private config: RelayConfig | null = null;
  private stopped = false;
  /** events dropped because the queue was full (since boot) */
  dropped = 0;
  /** test seam */
  fetchImpl: typeof globalThis.fetch = (...a) => globalThis.fetch(...a);

  onModuleDestroy(): void {
    this.stopped = true;
    this.queue.length = 0;
  }

  get pending(): number {
    return this.queue.length;
  }

  /** Queue one event (false when the queue is full: dropped). */
  enqueue(e: RelayEvent): boolean {
    if (this.stopped) return false;
    if (this.queue.length >= MAX_QUEUE) {
      this.dropped++;
      return false;
    }
    this.queue.push(e);
    this.draining ??= this.drain().finally(() => {
      this.draining = null;
    });
    return true;
  }

  /** The server-side `sign_up` (GA4) when a signup is done; nothing without the cid captured at start. */
  signUp(cid: string | null, signupPublicId: string): void {
    if (!cid) return;
    this.enqueue({ name: 'sign_up', cid, page: '/signup', marketing: false, eventId: `signup:${signupPublicId}`, at: Date.now() });
  }

  /** Resolves once the queue is empty (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.draining) await this.draining;
  }

  /** Drop the cached configuration (tests; settings changed). */
  reloadConfig(): void {
    this.config = null;
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.stopped) {
      const e = this.queue.shift()!;
      try {
        const cfg = await this.configNow();
        if (cfg.ga4 && e.cid) await this.post(`${GA4_URL}?measurement_id=${encodeURIComponent(cfg.ga4.id)}&api_secret=${encodeURIComponent(cfg.ga4.secret)}`, ga4Body(e), 'ga4');
        if (cfg.meta && e.marketing) await this.post(`${META_URL(cfg.meta.pixelId)}?access_token=${encodeURIComponent(cfg.meta.token)}`, metaBody(e), 'meta');
      } catch (err) {
        this.log.warn({ msg: 'analytics relay failed', err: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  private async configNow(): Promise<RelayConfig> {
    if (this.config && Date.now() - this.config.loadedAt < CONFIG_TTL_MS) return this.config;
    // the pool, never a caller's transaction: the drain outlives the request that started it
    const a = await getSetting('analytics', platformDb());
    const ga4Secret = a.ga4Enabled && a.ga4Id ? await readPlatformSecret('ga4.api_secret', platformDb()) : null;
    const metaToken = a.metaEnabled && a.pixelId ? await readPlatformSecret('meta.capi_token', platformDb()) : null;
    this.config = {
      ga4: a.ga4Id && ga4Secret ? { id: a.ga4Id, secret: ga4Secret } : null,
      meta: a.pixelId && metaToken ? { pixelId: a.pixelId, token: metaToken } : null,
      loadedAt: Date.now(),
    };
    return this.config;
  }

  private async post(url: string, body: unknown, provider: 'ga4' | 'meta'): Promise<void> {
    const res = await this.fetchImpl(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => undefined);
    // never log the url: it carries the api secret / access token
    if (res.status >= 300) this.log.warn({ msg: 'analytics provider refused an event', provider, status: res.status });
  }
}

const pageUrl = (page: string): string => `${publicUrl(env().PLATFORM_HOST, isProd(), env().DEV_WEB_PORT)}${page.startsWith('/') ? page : `/${page}`}`;

/** GA4 Measurement Protocol body. */
export function ga4Body(e: RelayEvent): Record<string, unknown> {
  const params: Record<string, unknown> = { page_location: pageUrl(e.page), engagement_time_msec: 1 };
  if (e.referrer) params['page_referrer'] = e.referrer;
  if (e.utm?.source) params['campaign_source'] = e.utm.source;
  if (e.utm?.medium) params['campaign_medium'] = e.utm.medium;
  if (e.utm?.campaign) params['campaign_name'] = e.utm.campaign;
  if (e.utm?.term) params['campaign_term'] = e.utm.term;
  if (e.utm?.content) params['campaign_content'] = e.utm.content;
  if (e.name === 'sign_up') params['method'] = 'signup_wizard';
  return { client_id: e.cid, timestamp_micros: e.at * 1000, non_personalized_ads: !e.marketing, events: [{ name: e.name, params }] };
}

/** Meta Conversions API body (marketing consent only). */
export function metaBody(e: RelayEvent): Record<string, unknown> {
  const userData: Record<string, unknown> = {};
  if (e.ip) userData['client_ip_address'] = e.ip;
  if (e.userAgent) userData['client_user_agent'] = e.userAgent;
  if (e.fbc) userData['fbc'] = e.fbc;
  if (e.fbp) userData['fbp'] = e.fbp;
  return {
    data: [{
      event_name: META_EVENTS[e.name], event_time: Math.floor(e.at / 1000), action_source: 'website', event_source_url: pageUrl(e.page),
      ...(e.eventId ? { event_id: e.eventId } : {}), user_data: userData,
    }],
  };
}
