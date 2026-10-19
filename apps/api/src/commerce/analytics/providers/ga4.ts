/**
 * GA4 Measurement Protocol (docs/PHASE7-PLAN.md §B.3): `POST <GA4_MP_URL>?measurement_id=<G-…>&api_secret=<secret>`
 * with one event. Only with analytics consent and a client id; `client_id` is GA4's own (`_ga`) when the page's gtag
 * set it — so a server conversion lands in the gtag session (`session_id`) — else the first-party `_ecms_cid`.
 * `non_personalized_ads` and the `consent` block follow the marketing consent. An event the page's gtag already sent
 * (`ga4: 'without-gtag'` with `gtag: true`) is never sent again: GA4 has no dedup.
 */
import { TRACKING_EVENT_MAP } from '@ecms/shared';
import type { RelayEvent } from '../types.js';
import { pageUrl, type ProviderRequest } from './request.js';

export const GA4_MP_DEFAULT_URL = 'https://www.google-analytics.com/mp/collect';

export interface Ga4Config {
  measurementId: string;
  apiSecret: string;
  /** GA4_MP_URL (a fake in tests) */
  url: string;
  /** the platform site's origin (page_location) */
  origin: string;
}

/** The GA4 event name of `e` for the server, or null when GA4 must not get it from the server. */
export function ga4EventName(e: Pick<RelayEvent, 'name' | 'gtag'>): string | null {
  const spec = TRACKING_EVENT_MAP[e.name];
  if (!spec.server.ga4 || spec.ga4 === 'never') return null;
  if (spec.ga4 === 'without-gtag' && e.gtag) return null;
  return spec.server.ga4;
}

export function ga4Body(e: RelayEvent, origin: string): Record<string, unknown> | null {
  const name = ga4EventName(e);
  if (!name || !e.consent.analytics || !e.gaClientId) return null;
  const params: Record<string, unknown> = { page_location: pageUrl(origin, e.page), engagement_time_msec: 1 };
  const sid = e.gaSessionId && /^\d{1,20}$/.test(e.gaSessionId) ? Number(e.gaSessionId) : null;
  if (sid !== null && Number.isSafeInteger(sid)) params['session_id'] = sid;
  if (e.referrer) params['page_referrer'] = e.referrer;
  if (e.utm?.source) params['campaign_source'] = e.utm.source;
  if (e.utm?.medium) params['campaign_medium'] = e.utm.medium;
  if (e.utm?.campaign) params['campaign_name'] = e.utm.campaign;
  if (e.utm?.term) params['campaign_term'] = e.utm.term;
  if (e.utm?.content) params['campaign_content'] = e.utm.content;
  if (e.name === 'sign_up') params['method'] = 'signup_wizard';
  if (e.name === 'trial_start' || e.name === 'purchase') {
    params['currency'] = e.currency ?? 'EGP';
    params['value'] = e.value ?? 0;
  }
  if (e.name === 'purchase') {
    if (e.transactionId) params['transaction_id'] = e.transactionId;
    params['items'] = [{ item_id: `ecms_pro_${e.period === 'year' ? 'year' : 'month'}`, item_name: 'ECMS Pro', price: e.value ?? 0, quantity: 1 }];
  }
  const granted = e.consent.marketing ? 'GRANTED' : 'DENIED';
  return {
    client_id: e.gaClientId, timestamp_micros: e.at * 1000, non_personalized_ads: !e.consent.marketing,
    consent: { ad_user_data: granted, ad_personalization: granted }, events: [{ name, params }],
  };
}

export function ga4Request(e: RelayEvent, cfg: Ga4Config): ProviderRequest | null {
  const body = ga4Body(e, cfg.origin);
  if (!body) return null;
  const url = `${cfg.url}?measurement_id=${encodeURIComponent(cfg.measurementId)}&api_secret=${encodeURIComponent(cfg.apiSecret)}`;
  return { provider: 'ga4', url, headers: { 'content-type': 'application/json' }, body, check: 'status' };
}
