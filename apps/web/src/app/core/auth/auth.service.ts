import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, finalize, firstValueFrom, map, shareReplay } from 'rxjs';
import { API, hasPerm, type AuthResponse, type ChangePasswordRequest, type LoginRequest, type SessionUser } from '@ecms/shared';
import type { StaffSessionPort } from '@ecms/client/auth/staff-session.port';

/** /api/auth/refresh answered 204: this browser has no refresh cookie, so there is no session to restore. */
export class NoSessionError extends Error {
  override readonly name = 'NoSessionError';
  constructor() {
    super('no session');
  }
}

/**
 * OWNER: F1. Access token lives only in memory; the refresh token is an httpOnly host-only cookie
 * (so every center is isolated automatically). Public API below is a contract used by all features.
 */
@Injectable({ providedIn: 'root' })
export class AuthService implements StaffSessionPort {
  private http = inject(HttpClient);
  private router = inject(Router);
  readonly accessToken = signal<string | null>(null);
  readonly user = signal<SessionUser | null>(null);
  readonly isLoggedIn = computed(() => !!this.user());
  private inflight: Observable<string> | null = null;

  /** true if the current user has the permission (owner / '*' => always). */
  can(permission: string): boolean {
    const u = this.user();
    return !!u && (u.isOwner || hasPerm(u.perms, permission));
  }

  async login(body: LoginRequest): Promise<SessionUser> {
    const r = await firstValueFrom(this.http.post<AuthResponse>(API.auth.login, body, { headers: { 'X-ECMS': '1' } }));
    this.accept(r);
    return r.user;
  }

  /**
   * Try a silent refresh at startup. Resolves to false when there is no session (204: no refresh cookie, the usual
   * pre-login page load) or it ended (401); never throws.
   */
  async tryRestore(): Promise<boolean> {
    try {
      await firstValueFrom(this.refreshOnce());
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Single-flight refresh; emits the new access token. Errors with {@link NoSessionError} when the server has no
   * session for this browser (204: no refresh cookie at all), or with the HTTP error (401: the session ended).
   */
  refreshOnce(): Observable<string> {
    this.inflight ??= this.http.post<AuthResponse>(API.auth.refresh, {}, { headers: { 'X-ECMS': '1' }, observe: 'response' }).pipe(
      map((res) => {
        if (res.status === 204 || !res.body) throw new NoSessionError();
        this.accept(res.body);
        return res.body.accessToken;
      }),
      finalize(() => (this.inflight = null)),
      shareReplay(1),
    );
    return this.inflight;
  }

  /** true if the user has at least one of the permissions. */
  canAny(...permissions: string[]): boolean {
    return permissions.some((p) => this.can(p));
  }

  async changePassword(body: ChangePasswordRequest): Promise<void> {
    await firstValueFrom(this.http.post(API.auth.changePassword, body, { headers: { 'X-ECMS': '1' } }));
  }

  async logout(): Promise<void> {
    try { await firstValueFrom(this.http.post(API.auth.logout, {}, { headers: { 'X-ECMS': '1' } })); } catch { /* ignore */ }
    this.clear();
    await this.router.navigateByUrl('/login');
  }

  /**
   * Sign out in this browser only, without asking the server: the owner's «إعادة تهيئة بيانات المركز» ended every session
   * already, and the center answers 503 until the reset is done (center-wipe.ts). The refresh cookie left behind matches
   * nothing afterwards (401).
   */
  signOutLocally(): void {
    this.clear();
  }

  /** Session expired: clear and go to login keeping the return url. */
  expire(): void {
    this.clear();
    void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
  }

  patchUser(patch: Partial<SessionUser>) {
    const u = this.user();
    if (u) this.user.set({ ...u, ...patch });
  }

  private accept(r: AuthResponse) {
    this.accessToken.set(r.accessToken);
    this.user.set(r.user);
  }
  private clear() {
    this.accessToken.set(null);
    this.user.set(null);
  }
}
