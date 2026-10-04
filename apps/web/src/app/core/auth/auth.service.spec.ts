import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { Subject, firstValueFrom } from 'rxjs';
import { API, type AuthResponse } from '@ecms/shared';
import { AuthService, NoSessionError } from './auth.service';

const AUTH: AuthResponse = {
  accessToken: 'at-1',
  expiresIn: 900,
  user: { id: 7, name: 'Owner', kind: 'tenant', isOwner: true, perms: ['*'] } as unknown as AuthResponse['user'],
};

/** AuthService over a hand-answered HttpClient: every POST waits for `answer()` / `fail()`. */
function authHarness() {
  const calls: { url: string; options: Record<string, unknown>; res: Subject<unknown> }[] = [];
  const http = {
    post: vi.fn((url: string, _body: unknown, options: Record<string, unknown>) => {
      const res = new Subject<unknown>();
      calls.push({ url, options, res });
      return res;
    }),
  };
  const router = { url: '/students', navigate: vi.fn(async () => true), navigateByUrl: vi.fn(async () => true) };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, { provide: Router, useValue: router }] });
  const auth = runInInjectionContext(injector, () => new AuthService());
  const answer = (i: number, status: 200 | 204, body: AuthResponse | null = status === 200 ? AUTH : null) => {
    calls[i]!.res.next(new HttpResponse({ status, body }));
    calls[i]!.res.complete();
  };
  const fail = (i: number, status = 401) => calls[i]!.res.error(new HttpErrorResponse({ status, url: calls[i]!.url }));
  return { auth, http, router, calls, answer, fail };
}

const settle = () => new Promise((r) => setTimeout(r));

describe('AuthService session restore', () => {
  it('204 (no refresh cookie) is «no session»: tryRestore resolves false and nothing is stored', async () => {
    const { auth, calls, answer } = authHarness();
    const restored = auth.tryRestore();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(API.auth.refresh);
    expect(calls[0]!.options).toMatchObject({ headers: { 'X-ECMS': '1' }, observe: 'response' });
    answer(0, 204);
    await expect(restored).resolves.toBe(false);
    expect(auth.isLoggedIn()).toBe(false);
    expect(auth.accessToken()).toBeNull();
  });

  it('401 (the session ended) resolves false too, without throwing', async () => {
    const { auth, fail } = authHarness();
    const restored = auth.tryRestore();
    fail(0, 401);
    await expect(restored).resolves.toBe(false);
    expect(auth.isLoggedIn()).toBe(false);
  });

  it('200 restores the user and the access token', async () => {
    const { auth, answer } = authHarness();
    const restored = auth.tryRestore();
    answer(0, 200);
    await expect(restored).resolves.toBe(true);
    expect(auth.accessToken()).toBe('at-1');
    expect(auth.user()?.id).toBe(7);
  });

  it('no session neither logs out nor navigates (no logout loop)', async () => {
    const { auth, http, router, answer } = authHarness();
    const restored = auth.tryRestore();
    answer(0, 204);
    await restored;
    await settle();
    expect(http.post).toHaveBeenCalledTimes(1); // no /logout call
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
});

describe('AuthService.refreshOnce', () => {
  it('204 errors with NoSessionError (not an HTTP error)', async () => {
    const { auth, answer } = authHarness();
    const token = firstValueFrom(auth.refreshOnce());
    answer(0, 204);
    await expect(token).rejects.toBeInstanceOf(NoSessionError);
  });

  it('a 200 without a body is treated as no session as well', async () => {
    const { auth, answer } = authHarness();
    const token = firstValueFrom(auth.refreshOnce());
    answer(0, 200, null);
    await expect(token).rejects.toBeInstanceOf(NoSessionError);
    expect(auth.isLoggedIn()).toBe(false);
  });

  it('is single-flight, and a finished refresh (any outcome) lets the next one go out', async () => {
    const { auth, calls, answer } = authHarness();
    const a = firstValueFrom(auth.refreshOnce());
    const b = firstValueFrom(auth.refreshOnce());
    expect(calls).toHaveLength(1);
    answer(0, 204);
    await expect(a).rejects.toBeInstanceOf(NoSessionError);
    await expect(b).rejects.toBeInstanceOf(NoSessionError);

    const c = firstValueFrom(auth.refreshOnce());
    expect(calls).toHaveLength(2);
    answer(1, 200);
    await expect(c).resolves.toBe('at-1');
  });
});
