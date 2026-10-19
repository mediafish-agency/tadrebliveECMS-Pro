/**
 * One event of the server relay (commerce/analytics/relay.ts), whatever started it: the collect beacon, a lead, a
 * signup or a paid invoice. Built by the callers with only what the visitor's consent allows (intake.controller.ts,
 * server-events.ts); the providers (providers/*.ts) still check the consent bits themselves and leave out what a
 * provider may not get. Nothing in it is stored: it lives in the bounded in-memory queue until it is sent.
 */
import type { SaasUtm, TrackingEvent } from '@ecms/shared';
import type { HashedIds } from './hash.js';

export interface RelayEvent {
  name: TrackingEvent;
  /** the event id the browser used too (tracking.ts PAGE_EVENT_ID_RE / LEAD_EVENT_ID_RE / SERVER_EVENT_ID_RE) */
  eventId: string;
  /** epoch ms */
  at: number;
  /** the page's path on the platform site (never a query or a fragment) */
  page: string;
  referrer?: string | null;
  utm?: SaasUtm | null;
  /** what the visitor allowed: GA4 needs `analytics`, Meta and TikTok `marketing` */
  consent: { analytics: boolean; marketing: boolean };
  /**
   * the version of the consent texts the visitor answered (the `ecms_consent` cookie's; a signup's recorded one). Under
   * texts older than TAGS_MIN_CONSENT_VERSION (Phase 6's, which name only Google Analytics and Meta, «from our servers»)
   * the relay keeps Phase 6's flows: no TikTok and no hashed identifiers (relay.ts requestsFor). Absent = such old texts.
   */
  consentVersion?: number;
  /** GA4's client id (`_ga`, else `_ecms_cid`) and session id (`_ga_<stream>`); analytics consent only */
  gaClientId?: string | null;
  gaSessionId?: string | null;
  /**
   * the page's gtag sends this event itself (page_view / contact): GA4 gets nothing from the server (tracking.ts
   * `ga4: 'without-gtag'`)
   */
  gtag?: boolean;
  /** marketing consent only: the networks' browser ids, the click id, the user agent */
  fbp?: string | null;
  fbc?: string | null;
  ttp?: string | null;
  ttclid?: string | null;
  userAgent?: string | null;
  /** marketing consent only, from a LIVE request (never stored) */
  ip?: string | null;
  /** marketing consent only: the hashed identifiers (hash.ts) */
  hashed?: HashedIds;
  /** money events (trial_start: 0; purchase: net of VAT) */
  value?: number;
  currency?: 'EGP';
  /** GA4 purchase `transaction_id` (the purchase's own event id: opaque, unique per invoice) */
  transactionId?: string;
  /** purchase: the period bought (`month` / `year`) for GA4's item */
  period?: string | null;
  /** view_content: the page type */
  contentName?: string;
  /** purchase of a center's FIRST paid invoice: Meta's Subscribe goes along with this id (`sb.…`) */
  subscribeEventId?: string;
  /** signup / purchase events: a provider's failure is retried twice (after 30 s and after 5 min) */
  retry?: boolean;
}
