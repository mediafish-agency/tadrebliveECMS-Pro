import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, type PortalAuthResponse, type PortalMe } from '@ecms/shared';
import { errorCode, isOffline } from './portal-errors';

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

/** A refresh within this many ms of the token's expiry is done before the call rather than after its 401. */
const EARLY_REFRESH_MS = 30_000;

/** The X-ECMS header the cookie endpoints require (with the Origin: assertSameOriginApiCall). */
export const X_ECMS = { 'X-ECMS': '1' } as const;

/**
 * OWNER: W6 (Phase 4). The portal's own session — never the staff's (the app's interceptor sends no staff token to
 * `/api/portal`, and SESSION_FREE_PATH keeps the staff session from being restored on /portal):
 *  - the access token (15 minutes, audience `p:<tenantId>`) lives in memory only; the refresh token only in the
 *    HttpOnly cookie `__Host-ecms_prt` the API sets;
 *  - `restore()` (the shell, once the config says the portal is open) and every expired token go through ONE refresh
 *    in flight (POST API.portal.auth.refresh with X-ECMS: 1): 200 → a fresh token, 204 → no session in this browser;
 *  - a session that ends (a revoked / unlinked number, a refused refresh, sign-out) clears everything and records why.
 */
@Injectable({ providedIn: 'root' })
export class PortalSession {
  private http = inject(HttpClient);

  readonly state = signal<PortalSessionState>('unknown');
  readonly me = signal<PortalMe | null>(null);
  /** why the last session ended (the login page's notice); cleared by the next sign-in */
  readonly ended = signal<PortalEndReason | null>(null);
  /** a login link's token taken from the address bar (portal-link.ts), waiting for the login page */
  readonly pendingLink = signal<string | null>(null);
  /** where a signed-out visitor was going (a portal URL): the sign-in continues there */
  readonly returnTo = signal<string | null>(null);
  /** bumped on every sign-in / sign-out: caches keyed on it (PortalData) start over */
  readonly epoch = signal(0);

  /** the privacy notice must be accepted (again) before any data is shown */
  readonly noticeRequired = computed(() => {
    const m = this.me();
    return !!m && m.notice.accepted !== m.notice.required;
  });

  private token: string | null = null;
  private expiresAt = 0;
  private inflight: Promise<string> | null = null;
  /** the clock (tests move it) */
  now = (): number => Date.now();

  /**
   * At startup: a silent refresh through the cookie. true = signed in. A 204 / 401 → signed out (false); a network
   * failure throws the HttpErrorResponse (the shell offers «إعادة المحاولة» rather than the login form).
   */
  async restore(): Promise<boolean> {
    try {
      await this.refresh();
      return true;
    } catch (e) {
      if (e instanceof NoPortalSession) return false;
      if (isOffline(e)) throw e;
      return false;
    }
  }

  /**
   * A verify / link / refresh answer: the token in memory, `me`, signed in. A NEW sign-in (verify, link — perhaps another
   * number) starts the cached data over; a refresh (`renewal`) of the same session keeps it.
   */
  signIn(r: PortalAuthResponse, renewal = false): void {
    this.token = r.accessToken;
    this.expiresAt = this.now() + Math.max(0, r.expiresIn) * 1000;
    const wasIn = this.state() === 'in';
    this.me.set(r.me);
    this.ended.set(null);
    this.state.set('in');
    if (!wasIn || !renewal) this.epoch.update((n) => n + 1);
  }

  /** The current token, refreshed first when it is missing or about to expire. Throws NoPortalSession. */
  async accessToken(): Promise<string> {
    if (this.token && this.now() < this.expiresAt - EARLY_REFRESH_MS) return this.token;
    return this.refresh();
  }

  /**
   * One refresh in flight, shared by every caller. Resolves with the new token; rejects with NoPortalSession (and the
   * session ends) when the API answers 204 or 401, or with the HttpErrorResponse of a network / server failure
   * (the session stays: the next call tries again).
   */
  refresh(): Promise<string> {
    this.inflight ??= (async () => {
      try {
        const res = await firstValueFrom(this.http.post<PortalAuthResponse>(API.portal.auth.refresh, {}, { headers: X_ECMS, observe: 'response' }));
        if (res.status === 204 || !res.body?.accessToken) throw new NoPortalSession(this.state() === 'in' ? 'expired' : 'logged_out');
        this.signIn(res.body, true);
        return res.body.accessToken;
      } catch (e) {
        if (e instanceof NoPortalSession) {
          this.end(e.reason);
          throw e;
        }
        if (e instanceof HttpErrorResponse && (e.status === 401 || e.status === 403)) {
          const reason = endReason(e);
          this.end(reason);
          throw new NoPortalSession(reason);
        }
        throw e;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** The session is over (nothing is sent): token, `me` and the cached data go; the login page says why. */
  end(reason: PortalEndReason): void {
    const wasIn = this.state() === 'in';
    this.token = null;
    this.expiresAt = 0;
    this.me.set(null);
    this.state.set('out');
    // a visitor who simply has no session yet sees no notice; one whose session ended does — and keeps seeing why when
    // something asks again afterwards (the refused refresh cleared the cookie: the next one answers 204)
    const why = wasIn || reason === 'portal_no_access' || reason === 'portal_revoked' ? reason : null;
    this.ended.set(why ?? this.ended());
    if (wasIn) this.epoch.update((n) => n + 1);
  }

  /**
   * Forget the session in memory without a word (a login link is about to sign in, perhaps as another number): signed
   * out, no notice on the login page. The cookie's session is the link's to replace.
   */
  reset(): void {
    this.end('logged_out');
    this.ended.set(null);
  }

  /** «تسجيل الخروج»: ends this device's session on the server (best effort: offline still signs out here). */
  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post(API.portal.auth.logout, {}, { headers: X_ECMS }));
    } catch {
      /* the cookie stays until it expires or the next sign-in replaces it; nothing in memory survives */
    }
    this.end('logged_out');
  }
}

/** The reason of a refused session call: the center unlinked / revoked the number, else the session simply ended. */
export function endReason(e: unknown): PortalEndReason {
  const code = errorCode(e);
  return code === 'portal_no_access' || code === 'portal_revoked' ? code : 'expired';
}
