import type { Signal } from '@angular/core';
import type { Observable } from 'rxjs';
import type { SessionUser } from '@ecms/shared';

/**
 * OWNER: P8-C (Phase 8, docs/PHASE8-APPS-PLAN.md §3). The staff session as the shared code sees it, so nothing in
 * `@ecms/client` imports an app's singleton. The web binds it to its AuthService (`{ provide: StaffSessionPort,
 * useExisting: AuthService }` in app.config.ts: the cookie refresh); the app to its `StaffSession` (the slot's body
 * tokens in secure storage).
 */
export abstract class StaffSessionPort {
  /** the signed-in user (null when signed out) */
  abstract readonly user: Signal<SessionUser | null>;
  /** the access token in memory (null when signed out) */
  abstract readonly accessToken: Signal<string | null>;
  /** whether the signed-in user holds a permission */
  abstract can(permission: string): boolean;
  /** One refresh in flight, shared by every caller: the new access token, or an error when the session is over. */
  abstract refreshOnce(): Observable<string>;
  /** The session is over: forget it locally (the guard sends the user to sign in). */
  abstract expire(): void;
}
