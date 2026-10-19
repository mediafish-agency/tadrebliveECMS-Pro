/**
 * The server's own conversions (docs/PHASE7-PLAN.md §B.2–B.3): the events no browser tag may see, built from the rows
 * and queued on the relay (relay.ts) with only what the visitor's consent allowed.
 *  - generate_lead  POST leads: the request's `ecms_consent` cookie decides; the lead's random id (`ld.…`) is answered
 *                   to site.js, whose pixel sends the same; hashed ph / em with marketing consent;
 *  - sign_up        signup `complete` accepted (instant and assisted): `su.<hmac(signup)>`;
 *  - trial_start    `markDone` (the center is active): `tr.<hmac(signup)>`;
 *  - purchase       a paid invoice of a center that came from a signup, in the PRODUCTION Odoo environment only
 *                   (a test invoice never reaches an ad network): `pu.<hmac(invoice ref)>` and — the first paid invoice —
 *                   Meta's Subscribe `sb.<hmac(subscription)>`; the value is net of VAT.
 * A signup's events use the consent it recorded at start (`signups.ad_ctx`), honoured only within 180 days of the
 * signup (TRACKING_CONSENT_MAX_DAYS); a live request (complete) can only narrow it (its cookie must still agree).
 * The IP address goes along only from a live request, never from a stored row.
 */
import { Injectable } from '@nestjs/common';
import { TRACKING_CONSENT_MAX_DAYS, type ConsentState, type SaasUtm, type TrackingAdContext } from '@ecms/shared';
import type { Request } from 'express';
import type { signups } from '../../db/platform.schema.js';
import { storedConsent } from '../common/request.js';
import { vendorCookies, type VendorCookies } from './cookies.js';
import { serverEventId } from './event-ids.js';
import { hashedIds } from './hash.js';
import { AnalyticsRelay } from './relay.js';
import type { RelayEvent } from './types.js';

type SignupRow = typeof signups.$inferSelect;

/** What a live request tells the relay: the stored consent, the vendor cookies, the user agent and the IP. */
export interface LiveRequest {
  consent: ConsentState | null;
  cookies: VendorCookies;
  userAgent: string | null;
  ip: string | null;
}

export function liveRequest(req: Request, measurementId: string | null): LiveRequest {
  return {
    consent: storedConsent(req), cookies: vendorCookies(req.cookies as Record<string, unknown> | undefined, measurementId),
    userAgent: (req.header('user-agent') ?? '').slice(0, 400) || null, ip: req.ip ?? null,
  };
}

/**
 * A signup's ad context at /signup start: the consent cookie as it is, and only what it allows (never the IP).
 * Null without a consent cookie: the signup then sends nothing (but GA4 through the older `cid`, see consentOf).
 */
export function adContextOf(live: LiveRequest, page: string | null): TrackingAdContext | null {
  const c = live.consent;
  if (!c) return null;
  const ctx: TrackingAdContext = { consent: { v: c.version, a: c.analytics, m: c.marketing, at: c.at } };
  if (c.analytics) {
    if (live.cookies.gaCid) ctx.gaCid = live.cookies.gaCid;
    if (live.cookies.gaSid) ctx.gaSid = live.cookies.gaSid;
  }
  if (c.marketing) {
    if (live.cookies.fbp) ctx.fbp = live.cookies.fbp;
    if (live.cookies.fbc) ctx.fbc = live.cookies.fbc;
    if (live.cookies.ttp) ctx.ttp = live.cookies.ttp;
    if (live.userAgent) ctx.ua = live.userAgent;
  }
  if (page) ctx.page = page;
  return ctx;
}

/** The consent a signup's events may use now: its recorded one within 180 days, narrowed by a live request's cookie. */
export function signupConsent(s: Pick<SignupRow, 'adCtx' | 'cid' | 'createdAt'>, now: Date, live?: LiveRequest | null): { analytics: boolean; marketing: boolean } {
  const none = { analytics: false, marketing: false };
  if (now.getTime() - s.createdAt.getTime() > TRACKING_CONSENT_MAX_DAYS * 86_400_000) return none;
  // a signup started before 0011 (no ad_ctx): its cid was kept only with analytics consent
  const recorded = s.adCtx?.consent ? { analytics: !!s.adCtx.consent.a, marketing: !!s.adCtx.consent.m } : { analytics: !!s.cid, marketing: false };
  if (!live) return recorded;
  const c = live.consent;
  return { analytics: recorded.analytics && !!c?.analytics, marketing: recorded.marketing && !!c?.marketing };
}

@Injectable()
export class ServerEvents {
  constructor(private readonly relay: AnalyticsRelay) {}

  /** The stream id of the GA4 session cookie (`_ga_<stream>`), for liveRequest(). */
  measurementId(): Promise<string | null> {
    return this.relay.ga4MeasurementId();
  }

  /** generate_lead of a stored public lead (its `ld.` id); nothing without a consent cookie. */
  lead(p: { eventId: string; email: string | null; phoneE164: string; sourcePath: string | null; utm: SaasUtm | null; live: LiveRequest; now?: Date }): boolean {
    const c = p.live.consent;
    const consent = { analytics: !!c?.analytics, marketing: !!c?.marketing };
    if (!consent.analytics && !consent.marketing) return false;
    const m = consent.marketing;
    const cid = consent.analytics ? p.live.cookies.ecmsCid : null;
    return this.relay.enqueue({
      name: 'generate_lead', eventId: p.eventId, at: (p.now ?? new Date()).getTime(), page: (p.sourcePath ?? '/').split(/[?#]/)[0] || '/',
      utm: p.utm, consent, consentVersion: c?.version ?? 1,
      gaClientId: consent.analytics ? (p.live.cookies.gaCid ?? cid) : null, gaSessionId: consent.analytics ? p.live.cookies.gaSid : null,
      ...(m ? {
        fbp: p.live.cookies.fbp, fbc: p.live.cookies.fbc, ttp: p.live.cookies.ttp, ttclid: p.utm?.ttclid ?? null, userAgent: p.live.userAgent, ip: p.live.ip,
        hashed: hashedIds({ email: p.email, phoneE164: p.phoneE164, cid }),
      } : {}),
    });
  }

  /** sign_up: the signup's `complete` was accepted (instant: the center is being created; assisted: awaiting approval). */
  signUp(s: SignupRow, live: LiveRequest | null, now: Date = new Date()): boolean {
    return this.signupEvent('sign_up', s, live, now);
  }

  /** trial_start: the signup's center is active (markDone). */
  trialStart(s: SignupRow, now: Date = new Date()): boolean {
    return this.signupEvent('trial_start', s, null, now, { value: 0, currency: 'EGP' });
  }

  /**
   * purchase (+ Meta Subscribe on the first paid invoice) of a center that came from signup `s`: the caller checked the
   * production environment; `net` = the invoice's amount without VAT.
   */
  purchase(s: SignupRow, p: { invoiceRef: string; subscriptionId: number; net: number; period: string; first: boolean; at: Date }): boolean {
    const eventId = serverEventId('pu', p.invoiceRef);
    return this.signupEvent('purchase', s, null, p.at, {
      value: p.net, currency: 'EGP', period: p.period, eventId, transactionId: eventId,
      ...(p.first ? { subscribeEventId: serverEventId('sb', String(p.subscriptionId)) } : {}),
    });
  }

  private signupEvent(name: 'sign_up' | 'trial_start' | 'purchase', s: SignupRow, live: LiveRequest | null, now: Date, extra: Partial<RelayEvent> = {}): boolean {
    const consent = signupConsent(s, now, live);
    if (!consent.analytics && !consent.marketing) return false;
    const ctx = s.adCtx ?? null;
    const m = consent.marketing;
    const eventId = extra.eventId ?? serverEventId(name === 'sign_up' ? 'su' : 'tr', s.publicId);
    const page = name === 'purchase' ? '/pricing' : '/signup';
    return this.relay.enqueue({
      // the texts the signup's consent was given under (a signup from before 0011 has none recorded: Phase 6's)
      name, at: now.getTime(), page, utm: s.utm ?? null, consent, consentVersion: ctx?.consent.v ?? 1, retry: true,
      gaClientId: consent.analytics ? (ctx?.gaCid ?? s.cid ?? null) : null, gaSessionId: consent.analytics ? (ctx?.gaSid ?? null) : null,
      ...(m ? {
        fbp: ctx?.fbp ?? null, fbc: ctx?.fbc ?? null, ttp: ctx?.ttp ?? null, ttclid: s.utm?.ttclid ?? null,
        // the live request's own agent and address (complete); a stored row has no address, ever
        userAgent: live?.userAgent ?? ctx?.ua ?? null, ip: live?.ip ?? null,
        hashed: hashedIds({ phoneE164: s.phoneE164, cid: s.cid }),
      } : {}),
      ...extra,
      eventId,
    });
  }
}
