import '@angular/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOCUMENT, Injector, runInInjectionContext, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { NotificationItem } from '@ecms/shared';
import { AppContext } from '../context/app-context';
import { Toast } from '../feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { UserPrefs } from '../prefs/user-prefs.service';
import { DESKTOP_ICON, DesktopNotifier, RateGate } from './desktop-notifier';
import { NotifPresenter } from './notif-presenter';
import { NotificationText } from '@ecms/client/notifications/notification-text';

/** A stand-in for the browser's Notification API that records every popup. */
function fakeNotificationApi(permission: NotificationPermission) {
  class FakeNotification {
    static permission: NotificationPermission = permission;
    static requestPermission = vi.fn(async () => {
      FakeNotification.permission = 'granted';
      return 'granted' as NotificationPermission;
    });
    onclick: (() => void) | null = null;
    close = vi.fn();
    constructor(
      readonly title: string,
      readonly options: NotificationOptions,
    ) {
      shown.push(this);
    }
  }
  const shown: FakeNotification[] = [];
  return { api: FakeNotification, shown };
}

const item = (id: number, extra: Partial<NotificationItem> = {}): NotificationItem => ({
  id, kind: 'payment.collected', category: 'money', severity: 'success', params: {}, link: `/m/payment/${id}`, createdAt: '2026-10-05T10:00:00Z',
  readAt: null, ...extra,
});

function harness(o: { permission?: NotificationPermission; desktop?: boolean; hidden?: boolean; noApi?: boolean } = {}) {
  const fake = fakeNotificationApi(o.permission ?? 'granted');
  const win = { focus: vi.fn(), navigator: {}, ...(o.noApi ? {} : { Notification: fake.api }) };
  const doc = { visibilityState: o.hidden === false ? 'visible' : 'hidden', defaultView: win };
  const settings = signal({ notificationPrefs: { muted: [], desktop: o.desktop ?? true } });
  const router = { navigateByUrl: vi.fn(async () => true) };
  const toast = { live: vi.fn() };
  const injector = Injector.create({
    providers: [
      { provide: DOCUMENT, useValue: doc },
      { provide: AppContext, useValue: { tenant: () => ({ slug: 'demo' }) } },
      { provide: UserPrefs, useValue: { settings } },
      { provide: I18nService, useValue: { t: (k: string, p?: { count?: number }) => (p?.count ? `${k}:${p.count}` : k), lang: () => 'ar', dir: () => 'rtl' } },
      { provide: NotificationText, useValue: { render: (i: NotificationItem) => ({ title: `title ${i.id}`, body: `body ${i.id}`, icon: '@tui.banknote', severity: 'success', category: 'money' }) } },
      { provide: Router, useValue: router },
      { provide: Toast, useValue: toast },
    ],
  });
  const notifier = runInInjectionContext(injector, () => new DesktopNotifier());
  const presenter = runInInjectionContext(
    Injector.create({ providers: [{ provide: DesktopNotifier, useValue: notifier }], parent: injector }),
    () => new NotifPresenter(),
  );
  return { notifier, presenter, shown: fake.shown, api: fake.api, win, doc, settings, router, toast };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-05T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('DesktopNotifier', () => {
  it('pops up when the tab is hidden, the switch is on and permission is granted: tag, icon, text', () => {
    const h = harness();
    expect(h.notifier.show(item(7), vi.fn())).toBe(true);
    expect(h.shown).toHaveLength(1);
    expect(h.shown[0]!.title).toBe('title 7');
    expect(h.shown[0]!.options).toMatchObject({ body: 'body 7', tag: 'ecms:demo:7', icon: DESKTOP_ICON, lang: 'ar-EG', dir: 'rtl' });
  });

  it('nothing while the tab is visible, the switch is off or permission is not granted', () => {
    expect(harness({ hidden: false }).notifier.show(item(1), vi.fn())).toBe(false);
    expect(harness({ desktop: false }).notifier.show(item(1), vi.fn())).toBe(false);
    expect(harness({ permission: 'default' }).notifier.show(item(1), vi.fn())).toBe(false);
    expect(harness({ permission: 'denied' }).notifier.show(item(1), vi.fn())).toBe(false);
    for (const o of [{ hidden: false }, { desktop: false }, { permission: 'denied' as const }]) expect(harness(o).shown).toHaveLength(0);
  });

  it('a click focuses the window, opens the item and closes the popup', () => {
    const h = harness();
    const open = vi.fn();
    h.notifier.show(item(9), open);
    h.shown[0]!.onclick!();
    expect(h.win.focus).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
    expect(h.shown[0]!.close).toHaveBeenCalled();
  });

  it('at most 3 per 10 s, then one summary popup for the rest', () => {
    const h = harness();
    for (let i = 1; i <= 6; i++) h.notifier.show(item(i), vi.fn());
    expect(h.shown.map((s) => s.options.tag)).toEqual(['ecms:demo:1', 'ecms:demo:2', 'ecms:demo:3']);
    vi.advanceTimersByTime(10_000);
    expect(h.shown).toHaveLength(4);
    expect(h.shown[3]!.title).toBe('notif.desktop.summary:3');
    expect(h.shown[3]!.options.tag).toBe('ecms:demo:summary');
    h.shown[3]!.onclick!();
    expect(h.router.navigateByUrl).toHaveBeenCalledWith('/notifications');
  });

  it('asks for permission only when asked (from a click) and remembers the answer', async () => {
    const h = harness({ permission: 'default' });
    expect(h.api.requestPermission).not.toHaveBeenCalled();
    expect(h.notifier.enabled()).toBe(false);
    await expect(h.notifier.request()).resolves.toBe('granted');
    expect(h.api.requestPermission).toHaveBeenCalledTimes(1);
    expect(h.notifier.permission()).toBe('granted');
    expect(h.notifier.enabled()).toBe(true);
    // already decided: the browser is not asked again
    await h.notifier.request();
    expect(h.api.requestPermission).toHaveBeenCalledTimes(1);
  });

  it('without the Notification API: unsupported, never shows, never asks', async () => {
    const h = harness({ noApi: true });
    expect(h.notifier.supported).toBe(false);
    expect(h.notifier.show(item(1), vi.fn())).toBe(false);
    await expect(h.notifier.request()).resolves.toBe('denied');
  });
});

describe('NotifPresenter', () => {
  it('a visible tab with the panel closed gets a toast (at most 3 per 10 s); with the panel open nothing', () => {
    const h = harness({ hidden: false });
    const open = vi.fn();
    expect(h.presenter.present(item(1), { panelOpen: true, open })).toBe('none');
    for (let i = 1; i <= 5; i++) h.presenter.present(item(i), { panelOpen: false, open });
    expect(h.toast.live).toHaveBeenCalledTimes(3);
    // «عرض» on the toast opens the item
    h.toast.live.mock.calls[0]![1]();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    vi.advanceTimersByTime(10_000);
    h.presenter.present(item(6), { panelOpen: false, open });
    expect(h.toast.live).toHaveBeenCalledTimes(4);
    expect(h.shown).toHaveLength(0);
  });

  it('a hidden tab gets a desktop popup, never a toast', () => {
    const h = harness({ hidden: true });
    expect(h.presenter.present(item(1), { panelOpen: false, open: vi.fn() })).toBe('popup');
    expect(h.toast.live).not.toHaveBeenCalled();
    expect(h.shown).toHaveLength(1);
  });
});

describe('RateGate', () => {
  it('slides its window', () => {
    let t = 0;
    const g = new RateGate(2, 1000, () => t);
    expect([g.take(), g.take(), g.take()]).toEqual([true, true, false]);
    expect(g.freeIn()).toBe(1000);
    t = 999;
    expect(g.take()).toBe(false);
    t = 1000;
    expect(g.take()).toBe(true);
  });
});
