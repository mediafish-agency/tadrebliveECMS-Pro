/**
 * Meta Conversions API (docs/PHASE7-PLAN.md §B.3): `POST <WA_GRAPH_URL>/<WA_GRAPH_VERSION>/<pixel>/events` with the
 * access token in the JSON body (never in a URL), `test_event_code` while the owner tests (`analytics.testCodes.meta`).
 * Only with marketing consent. `user_data`: the hashed em / ph / external_id (hash.ts), `fbp` / `fbc`, the user agent
 * and — from a live request only — the IP address. The event id is the browser pixel's `eventID` (dedup). A center's
 * first paid invoice also sends `Subscribe` with its own id.
 */
import { META_SUBSCRIBE_EVENT, TRACKING_EVENT_MAP } from '@ecms/shared';
import type { RelayEvent } from '../types.js';
import { pageUrl, type ProviderRequest } from './request.js';

export interface MetaConfig {
  pixelId: string;
  token: string;
  /** WA_GRAPH_URL (https://graph.facebook.com; the fake Meta Graph in tests) */
  graphUrl: string;
  /** WA_GRAPH_VERSION (v26.0) */
  version: string;
  testCode: string | null;
  origin: string;
}

function userData(e: RelayEvent): Record<string, unknown> {
  const u: Record<string, unknown> = {};
  if (e.hashed?.em) u['em'] = [e.hashed.em];
  if (e.hashed?.phMeta) u['ph'] = [e.hashed.phMeta];
  if (e.hashed?.externalId) u['external_id'] = [e.hashed.externalId];
  if (e.fbp) u['fbp'] = e.fbp;
  if (e.fbc) u['fbc'] = e.fbc;
  if (e.userAgent) u['client_user_agent'] = e.userAgent;
  if (e.ip) u['client_ip_address'] = e.ip;
  return u;
}

function customData(e: RelayEvent): Record<string, unknown> | null {
  if (e.name === 'purchase' || e.name === 'trial_start') return { currency: e.currency ?? 'EGP', value: e.value ?? 0 };
  if (e.name === 'view_content' && e.contentName) return { content_name: e.contentName };
  return null;
}

export function metaBody(e: RelayEvent, cfg: Pick<MetaConfig, 'origin' | 'testCode'>): Record<string, unknown> | null {
  const name = TRACKING_EVENT_MAP[e.name].server.meta;
  if (!name || !e.consent.marketing) return null;
  const base = { event_time: Math.floor(e.at / 1000), action_source: 'website', event_source_url: pageUrl(cfg.origin, e.page), user_data: userData(e) };
  const custom = customData(e);
  const data: Record<string, unknown>[] = [{ event_name: name, event_id: e.eventId, ...base, ...(custom ? { custom_data: custom } : {}) }];
  if (e.name === 'purchase' && e.subscribeEventId) {
    data.push({ event_name: META_SUBSCRIBE_EVENT, event_id: e.subscribeEventId, ...base, custom_data: { currency: e.currency ?? 'EGP', value: e.value ?? 0 } });
  }
  return { data, ...(cfg.testCode ? { test_event_code: cfg.testCode } : {}) };
}

export function metaRequest(e: RelayEvent, cfg: MetaConfig): ProviderRequest | null {
  const body = metaBody(e, cfg);
  if (!body) return null;
  const url = `${cfg.graphUrl.replace(/\/+$/, '')}/${cfg.version}/${encodeURIComponent(cfg.pixelId)}/events`;
  return { provider: 'meta', url, headers: { 'content-type': 'application/json' }, body: { ...body, access_token: cfg.token }, check: 'status' };
}
