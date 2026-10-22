import type { WritableSignal, Signal } from '@angular/core';
import type { PortalMe } from '@ecms/shared';
import { errorCode } from './portal-errors';

/**
 * OWNER: P8-C (Phase 8, docs/PHASE8-APPS-PLAN.md §3). The portal session as PortalApi and PortalData see it — each app
 * provides its own: the web's cookie session (apps/web features/portal/portal-session.ts `PortalSession`: the access
 * token in memory, the refresh token in the HttpOnly cookie) and the app's `MobilePortalSession` (body tokens in secure
 * storage). The web binds it on the portal's lazy route (`{ provide: PortalSessionPort, useExisting: PortalSession }` in
 * features/portal/portal.routes.ts, with PortalApi and PortalData), so nothing of the portal joins the staff app's
 * initial code; the app binds it at its root.
 */
export abstract class PortalSessionPort {
  /** `unknown` until the session is restored (or a sign-in decided it) */
  abstract readonly state: Signal<PortalSessionState>;
  /** the signed-in number (PortalApi writes it back when the privacy notice must be accepted again) */
  abstract readonly me: WritableSignal<PortalMe | null>;
  /** bumped on every sign-in / sign-out: caches keyed on it (PortalData) start over */
  abstract readonly epoch: Signal<number>;
  /** The current access token, refreshed first when missing or about to expire. Rejects with NoPortalSession. */
  abstract accessToken(): Promise<string>;
  /** One refresh in flight, shared by every caller; rejects with NoPortalSession when the session is over. */
  abstract refresh(): Promise<string>;
  /** The session is over (nothing is sent): token, `me` and the cached data go; the login page says why. */
  abstract end(reason: PortalEndReason): void;
}

/** Whether the portal knows its session yet: `unknown` until the shell restored it (or a sign-in decided it). */
export type PortalSessionState = 'unknown' | 'out' | 'in';

/** Why a session ended — the login page says so: the center unlinked / revoked the number, the session ran out, or a sign-out. */
export type PortalEndReason = 'portal_no_access' | 'portal_revoked' | 'expired' | 'logged_out';

/** No portal session in this browser (refresh answered 204, or the session ended). */
export class NoPortalSession extends Error {
  constructor(readonly reason: PortalEndReason) {
    super(`no portal session (${reason})`);
  }
}

/** The X-ECMS header the cookie endpoints require (with the Origin: assertSameOriginApiCall). */
export const X_ECMS = { 'X-ECMS': '1' } as const;

/** The reason of a refused session call: the center unlinked / revoked the number, else the session simply ended. */
export function endReason(e: unknown): PortalEndReason {
  const code = errorCode(e);
  return code === 'portal_no_access' || code === 'portal_revoked' ? code : 'expired';
}
