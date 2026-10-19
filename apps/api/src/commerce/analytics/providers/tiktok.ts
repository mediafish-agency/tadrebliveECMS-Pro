/**
 * TikTok Events API v1.3 (docs/PHASE7-PLAN.md §B.3): `POST <TIKTOK_EVENTS_URL>` (business-api.tiktok.com
 * /open_api/v1.3/event/track/) with the `Access-Token` header; `{event_source: 'web', event_source_id: <pixel>, data:
 * [{event, event_time, event_id, user, page, properties}]}`, `test_event_code` while the owner tests. Only with marketing
 * consent. `user`: the hashed email / phone / external_id (hash.ts), `ttp` (the pixel's cookie), `ttclid` (the click id
 * of the landing), the user agent and — from a live request only — the IP. TikTok answers 200 with `code: 0` on success;
 * any other code is a failure.
 */
import { TRACKING_EVENT_MAP } from '@ecms/shared';
import type { RelayEvent } from '../types.js';
import { pageUrl, type ProviderRequest } from './request.js';

export const TIKTOK_EVENTS_DEFAULT_URL = 'https://business-api.tiktok.com/open_api/v1.3/event/track/';

export interface TiktokConfig {
  pixelId: string;
  token: string;
  /** TIKTOK_EVENTS_URL (a fake in tests) */
  url: string;
  testCode: string | null;
  origin: string;
}

export function tiktokBody(e: RelayEvent, cfg: Pick<TiktokConfig, 'pixelId' | 'origin' | 'testCode'>): Record<string, unknown> | null {
  const name = TRACKING_EVENT_MAP[e.name].server.tiktok;
  if (!name || !e.consent.marketing) return null;
  const user: Record<string, unknown> = {};
  if (e.hashed?.em) user['email'] = e.hashed.em;
  if (e.hashed?.phTiktok) user['phone'] = e.hashed.phTiktok;
  if (e.hashed?.externalId) user['external_id'] = e.hashed.externalId;
  if (e.ttp) user['ttp'] = e.ttp;
  if (e.ttclid) user['ttclid'] = e.ttclid;
  if (e.ip) user['ip'] = e.ip;
  if (e.userAgent) user['user_agent'] = e.userAgent;
  const page: Record<string, unknown> = { url: pageUrl(cfg.origin, e.page) };
  if (e.referrer) page['referrer'] = e.referrer;
  const properties: Record<string, unknown> = {};
  if (e.name === 'purchase') Object.assign(properties, { currency: e.currency ?? 'EGP', value: e.value ?? 0, content_type: 'product', content_name: 'ECMS Pro' });
  if (e.name === 'trial_start') Object.assign(properties, { currency: e.currency ?? 'EGP', value: e.value ?? 0 });
  if (e.name === 'view_content' && e.contentName) properties['content_name'] = e.contentName;
  return {
    event_source: 'web', event_source_id: cfg.pixelId, ...(cfg.testCode ? { test_event_code: cfg.testCode } : {}),
    data: [{ event: name, event_time: Math.floor(e.at / 1000), event_id: e.eventId, user, page, properties }],
  };
}

export function tiktokRequest(e: RelayEvent, cfg: TiktokConfig): ProviderRequest | null {
  const body = tiktokBody(e, cfg);
  if (!body) return null;
  return { provider: 'tiktok', url: cfg.url, headers: { 'content-type': 'application/json', 'Access-Token': cfg.token }, body, check: 'tiktok' };
}
