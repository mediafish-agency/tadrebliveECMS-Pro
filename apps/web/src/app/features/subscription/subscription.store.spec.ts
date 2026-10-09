import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Subject } from 'rxjs';
import { API, type CenterSubscriptionView, type SessionUser } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { CenterSubscriptionStore } from './subscription.store';

const VIEW = { state: 'trialing', access: 'full', billingMode: 'invoice', daysLeft: 9 } as CenterSubscriptionView;
const user = (id: number, isOwner: boolean) => ({ id, isOwner }) as SessionUser;

/** The store over a hand-answered HttpClient: every GET waits for `answer()` / `fail()`. */
function harness(opts: { platform?: boolean; user?: SessionUser | null } = {}) {
  const calls: { url: string; res: Subject<unknown> }[] = [];
  const http = {
    get: vi.fn((url: string) => {
      const res = new Subject<unknown>();
      calls.push({ url, res });
      return res;
    }),
  };
  const me = signal<SessionUser | null>(opts.user === undefined ? user(1, true) : opts.user);
  const isPlatform = signal(!!opts.platform);
  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: AuthService, useValue: { user: me } },
      { provide: AppContext, useValue: { isPlatform } },
    ],
  });
  const store = runInInjectionContext(injector, () => new CenterSubscriptionStore());
  const answer = (i: number, body: unknown = VIEW) => {
    calls[i]!.res.next(body);
    calls[i]!.res.complete();
  };
  const fail = (i: number, status: number) => calls[i]!.res.error(new HttpErrorResponse({ status }));
  return { store, http, calls, me, answer, fail };
}

describe('CenterSubscriptionStore: GET /api/subscription, the owner only, once per sign-in', () => {
  it('the owner of a center loads it once; a second ensure() does not ask again', async () => {
    const { store, calls, answer } = harness();
    const p = store.ensure();
    expect(store.load()).toBe('loading');
    expect(calls.map((c) => c.url)).toEqual([API.saas.subscription]);
    void store.ensure(); // the page and the banner both ask
    answer(0);
    await p;
    expect(store.load()).toBe('ready');
    expect(store.view()).toEqual(VIEW);
    await store.ensure();
    expect(calls).toHaveLength(1);
  });

  it('never asks for a staff member, nor on the platform host, nor signed out', async () => {
    for (const h of [harness({ user: user(2, false) }), harness({ platform: true }), harness({ user: null })]) {
      await h.store.ensure();
      expect(h.http.get).not.toHaveBeenCalled();
      expect(h.store.load()).toBe('idle');
    }
  });

  it('a new owner session starts over; signing out clears the view', async () => {
    const { store, calls, me, answer } = harness();
    const first = store.ensure();
    answer(0);
    await first;
    me.set(user(5, true));
    const second = store.ensure();
    expect(calls).toHaveLength(2);
    answer(1, { ...VIEW, daysLeft: 1 });
    await second;
    expect(store.view()?.daysLeft).toBe(1);
    me.set(null);
    await store.ensure();
    expect(store.view()).toBeNull();
    expect(store.load()).toBe('idle');
  });

  it('404 → missing, 403 → forbidden, anything else → failed (retried by the next ensure)', async () => {
    for (const [status, load] of [[404, 'missing'], [403, 'forbidden'], [500, 'failed'], [0, 'failed']] as const) {
      const h = harness();
      const p = h.store.ensure();
      h.fail(0, status);
      await p;
      expect(h.store.load(), String(status)).toBe(load);
      expect(h.store.view()).toBeNull();
    }
    const h = harness();
    const p = h.store.ensure();
    h.fail(0, 500);
    await p;
    void h.store.ensure();
    expect(h.calls).toHaveLength(2);
  });

  it('an answer for a user who signed out meanwhile is dropped', async () => {
    const { store, me, answer } = harness();
    const p = store.ensure();
    me.set(user(9, true));
    void store.reload();
    answer(0, { ...VIEW, daysLeft: 99 });
    await p;
    expect(store.view()?.daysLeft).not.toBe(99);
  });
});
