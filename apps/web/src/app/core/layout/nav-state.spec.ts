import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DestroyRef, Injector, runInInjectionContext, signal, type EnvironmentInjector } from '@angular/core';
import { NavigationEnd, NavigationStart, Router, type Event } from '@angular/router';
import { Subject } from 'rxjs';
import { DEFAULT_USER_SETTINGS, mergeUserSettings, type UserSettings, type UserSettingsPatch } from '@ecms/shared';
import { Toast } from '../feedback/toast.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { NAV_SAVE_DEBOUNCE_MS, NavState } from './nav-state';

/** NavState over a fake UserPrefs (records each save) and a router whose events we push. */
function harness(open: Record<string, boolean> = {}, url = '/m/student') {
  const settings = signal<UserSettings>({ ...DEFAULT_USER_SETTINGS, nav: { open, pins: [] } });
  const saves: UserSettingsPatch[] = [];
  const prefs = {
    settings,
    save: vi.fn(async (patch: UserSettingsPatch) => {
      saves.push(patch);
      settings.set(mergeUserSettings(settings(), patch));
    }),
  };
  const toast = { error: vi.fn() };
  const events = new Subject<Event>();
  const router = { url, events };
  const injector = Injector.create({
    providers: [
      { provide: UserPrefs, useValue: prefs },
      { provide: Toast, useValue: toast },
      { provide: Router, useValue: router },
    ],
  }) as unknown as EnvironmentInjector;
  const nav = runInInjectionContext(injector, () => new NavState());
  return { nav, prefs, saves, toast, events, destroy: () => (injector.get(DestroyRef) as unknown as { destroy(): void }).destroy() };
}

describe('NavState (side-menu accordion)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is seeded from the saved UserSettings.nav.open', () => {
    const { nav } = harness({ finance: true, master: false });
    expect(nav.isOpen('finance')).toBe(true);
    expect(nav.isOpen('master')).toBe(false);
    expect(nav.isOpen('students')).toBe(false);
  });

  it('reveal() opens the current page group locally and never saves it', () => {
    const { nav, saves } = harness();
    nav.reveal('students');
    nav.reveal(null);
    expect(nav.isOpen('students')).toBe(true);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS * 2);
    expect(saves).toEqual([]);
  });

  it('a user toggle shows at once and is saved after the debounce, a burst as one PATCH', () => {
    const { nav, saves } = harness({ master: true });
    nav.set('finance', true);
    nav.set('students', true);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS - 1);
    nav.set('master', false);
    expect(nav.isOpen('finance')).toBe(true);
    expect(nav.isOpen('master')).toBe(false);
    expect(saves).toEqual([]);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS);
    expect(saves).toEqual([{ nav: { open: { finance: true, students: true, master: false } } }]);
  });

  it('the last toggle of a key wins; toggling to the current state saves nothing', () => {
    const { nav, saves } = harness();
    nav.set('admin', false);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS);
    expect(saves).toEqual([]);
    nav.set('admin', true);
    nav.set('admin', false);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS);
    expect(saves).toEqual([{ nav: { open: { admin: false } } }]);
  });

  it('closing a revealed group is a user toggle (saved closed)', () => {
    const { nav, saves } = harness();
    nav.reveal('groups');
    nav.set('groups', false);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS);
    expect(nav.isOpen('groups')).toBe(false);
    expect(saves).toEqual([{ nav: { open: { groups: false } } }]);
  });

  it('pending toggles are saved when the shell goes away (sign-out)', () => {
    const { nav, saves, destroy } = harness();
    nav.set('finance', true);
    destroy();
    expect(saves).toEqual([{ nav: { open: { finance: true } } }]);
  });

  it('a failed save is reported, the local state stays', async () => {
    const { nav, prefs, toast } = harness();
    prefs.save.mockRejectedValueOnce(new Error('offline'));
    nav.set('finance', true);
    vi.advanceTimersByTime(NAV_SAVE_DEBOUNCE_MS);
    await vi.runAllTimersAsync();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(nav.isOpen('finance')).toBe(true);
  });

  it('url follows NavigationEnd (after redirects), starting from router.url', () => {
    const { nav, events } = harness({}, '/attendance');
    expect(nav.url()).toBe('/attendance');
    events.next(new NavigationStart(1, '/m/payment'));
    expect(nav.url()).toBe('/attendance');
    events.next(new NavigationEnd(1, '/settings/center', '/settings/center/identity'));
    expect(nav.url()).toBe('/settings/center/identity');
  });
});
