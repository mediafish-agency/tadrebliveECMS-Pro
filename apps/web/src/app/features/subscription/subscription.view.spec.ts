import { describe, expect, it } from 'vitest';
import type { CenterSubscriptionView, SubscriptionState } from '@ecms/shared';
import {
  arCountForm, cairoDateOf, canSubscribe, countForm, daysUntil, isSubscriptionPage, shownDate, subscriptionBanner, subscriptionFacts, subscriptionDaysLeft, trialEnded,
  trialLastDay, whatsappLink, type SubscriptionBannerInput,
} from './subscription.view';

const TODAY = '2026-10-08';

function view(patch: Partial<CenterSubscriptionView> = {}): CenterSubscriptionView {
  return {
    state: 'trialing', access: 'full', plan: { code: 'standard', name: { ar: 'الباقة الاحترافية', en: 'Professional' } }, billingMode: 'invoice', period: null,
    trialEndsAt: '2026-10-18', currentPeriodEnd: null, graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null, cancelAtPeriodEnd: false,
    daysLeft: 10, billingEnabled: false, contactWhatsApp: '201012345678', ...patch,
  };
}
const owner = (v: CenterSubscriptionView | null, patch: Partial<SubscriptionBannerInput> = {}): SubscriptionBannerInput => ({
  isPlatform: false, access: v?.access ?? 'full', isOwner: true, view: v, today: TODAY, whatsappText: 'مرحبًا', ...patch,
});

describe('subscriptionBanner: what the shell says per state (billing off in Phase 1)', () => {
  it('nothing on the platform host, nothing for founding or active centers', () => {
    expect(subscriptionBanner(owner(view(), { isPlatform: true }))).toBeNull();
    expect(subscriptionBanner(owner(view({ billingMode: 'free', state: 'active', trialEndsAt: null, daysLeft: null })))).toBeNull();
    // founding wins even if a state were odd
    expect(subscriptionBanner(owner(view({ billingMode: 'free', state: 'past_due' })))).toBeNull();
    expect(subscriptionBanner(owner(view({ state: 'active', trialEndsAt: null, currentPeriodEnd: '2026-11-01', daysLeft: null })))).toBeNull();
  });

  it('trialing: the days left with a link to «اشتراك المركز»; dismissible until the last days', () => {
    expect(subscriptionBanner(owner(view()))).toEqual({
      kind: 'trial', text: 'trial', tone: 'info', days: 10, date: null, action: { kind: 'route', label: 'open' }, dismissible: true,
    });
    expect(subscriptionBanner(owner(view({ daysLeft: 3 })))).toMatchObject({ kind: 'trialEnding', tone: 'warn', days: 3, dismissible: false });
    expect(subscriptionBanner(owner(view({ daysLeft: 2 })))).toMatchObject({ kind: 'trialEnding', days: 2 });
    // daysLeft counts today: 1 = today is the trial's last day (the lifecycle ends it once today >= trial_ends_at)
    expect(subscriptionBanner(owner(view({ daysLeft: 1 })))).toMatchObject({ kind: 'trialLastDay', tone: 'warn', days: 1, dismissible: false });
    expect(subscriptionBanner(owner(view({ daysLeft: 0 })))).toMatchObject({ kind: 'trialLastDay', tone: 'warn', days: 0, dismissible: false });
  });

  it('trialing without daysLeft from the API: counted from the trial end', () => {
    expect(subscriptionBanner(owner(view({ daysLeft: null, trialEndsAt: '2026-10-20' })))?.days).toBe(12);
    // a timestamp counts by its Cairo day: 23:00 Cairo is still today, midnight is tomorrow
    expect(subscriptionBanner(owner(view({ daysLeft: null, trialEndsAt: '2026-10-08T20:00:00Z' })))?.kind).toBe('trialLastDay');
    expect(subscriptionBanner(owner(view({ daysLeft: null, trialEndsAt: '2026-10-08T21:00:00Z' })))).toMatchObject({ kind: 'trialLastDay', days: 1 });
    expect(subscriptionBanner(owner(view({ daysLeft: null, trialEndsAt: '2026-10-11' })))).toMatchObject({ kind: 'trialEnding', days: 3 });
    expect(subscriptionBanner(owner(view({ daysLeft: null, trialEndsAt: '2026-10-09' })))).toMatchObject({ kind: 'trialLastDay', days: 1 });
  });

  it('past_due with billing off: «انتهت الفترة التجريبية» + «التواصل معنا» on WhatsApp (sales), never dismissible', () => {
    const b = subscriptionBanner(owner(view({ state: 'past_due', daysLeft: 3, graceEndsAt: '2026-10-11' })));
    expect(b).toMatchObject({ kind: 'trialEnded', tone: 'warn', dismissible: false });
    expect(b?.action).toEqual({ kind: 'whatsapp', href: `https://wa.me/201012345678?text=${encodeURIComponent('مرحبًا')}` });
  });

  it('past_due with billing off and no sales number: the subscription page instead', () => {
    expect(subscriptionBanner(owner(view({ state: 'past_due', contactWhatsApp: null })))?.action).toEqual({ kind: 'route', label: 'open' });
  });

  it('past_due after a paid period, and past_due with billing on (Phase 2): «الاشتراك الآن»', () => {
    expect(subscriptionBanner(owner(view({ state: 'past_due', trialEndsAt: null, currentPeriodEnd: '2026-10-01' })))?.kind).toBe('pastDue');
    expect(subscriptionBanner(owner(view({ state: 'past_due', billingEnabled: true })))).toMatchObject({
      kind: 'trialEnded', text: 'trialEnded', date: null, action: { kind: 'route', label: 'subscribe' },
    });
  });

  it('read_only / cancelled: the read-only notice; locked / ended are the paywall shell’s (no banner)', () => {
    for (const state of ['read_only', 'cancelled'] as SubscriptionState[]) {
      expect(subscriptionBanner(owner(view({ state, access: 'read_only' }))), state).toMatchObject({ kind: 'readOnly', tone: 'bad', action: { kind: 'route', label: 'subscribe' } });
    }
    for (const state of ['locked', 'ended'] as SubscriptionState[]) {
      expect(subscriptionBanner(owner(view({ state, access: 'billing_only' }))), state).toBeNull();
    }
  });

  it('staff (no details): only a read-only center shows anything, and it points to the owner', () => {
    expect(subscriptionBanner({ isPlatform: false, access: 'full', isOwner: false, view: null })).toBeNull();
    expect(subscriptionBanner({ isPlatform: false, access: 'read_only', isOwner: false, view: null })).toMatchObject({ kind: 'readOnlyMember', action: null });
    // a staff member never sees the owner's details even if some were passed
    expect(subscriptionBanner({ isPlatform: false, access: 'full', isOwner: false, view: view() })).toBeNull();
    // the owner whose details failed to load: what /api/boot says
    expect(subscriptionBanner({ isPlatform: false, access: 'read_only', isOwner: true, view: null })).toMatchObject({ kind: 'readOnly', action: { kind: 'route' } });
  });
});

describe('subscriptionBanner with billing ON (Phase 2): the last day of the running window and the way to pay', () => {
  const on = (patch: Partial<CenterSubscriptionView>) => view({ billingEnabled: true, ...patch });

  it('trialing: the days as before; «الاشتراك الآن» in the last days', () => {
    expect(subscriptionBanner(owner(on({ daysLeft: 10 })))).toMatchObject({ kind: 'trial', action: { kind: 'route', label: 'open' }, dismissible: true });
    expect(subscriptionBanner(owner(on({ daysLeft: 3 })))).toMatchObject({ kind: 'trialEnding', action: { kind: 'route', label: 'subscribe' } });
    expect(subscriptionBanner(owner(on({ daysLeft: 1 })))).toMatchObject({ kind: 'trialLastDay', action: { kind: 'route', label: 'subscribe' } });
  });

  it('past_due: the grace\'s last day; «الاشتراك الآن» after a trial, «الدفع الآن» for an unpaid renewal', () => {
    expect(subscriptionBanner(owner(on({ state: 'past_due', trialEndsAt: '2026-10-05', graceEndsAt: '2026-10-11' })))).toEqual({
      kind: 'trialEnded', text: 'trialEndedUntil', tone: 'warn', days: null, date: '2026-10-10', action: { kind: 'route', label: 'subscribe' }, dismissible: false,
    });
    expect(subscriptionBanner(owner(on({ state: 'past_due', trialEndsAt: null, currentPeriodEnd: '2026-10-05', graceEndsAt: '2026-10-13' })))).toMatchObject({
      kind: 'pastDue', text: 'pastDueUntil', date: '2026-10-12', action: { kind: 'route', label: 'pay' },
    });
    // the grace is over (TODAY = Oct 8) but the enforcement holds the restriction
    expect(subscriptionBanner(owner(on({ state: 'past_due', graceEndsAt: '2026-10-08' })))).toMatchObject({ kind: 'graceOver', text: 'graceOver', date: null, tone: 'warn' });
  });

  it('cart mode: no invoice exists before the payment — the unpaid renewal is worded as an order, with its number and amount', () => {
    const pastDue = { state: 'past_due' as const, trialEndsAt: null, currentPeriodEnd: '2026-10-05', graceEndsAt: '2026-10-13' };
    const order = { number: 'ORD-2026-000012', amountGross: 1140, dueDate: '2026-10-06' };
    expect(subscriptionBanner(owner(on({ ...pastDue, mode: 'cart', cartOrder: order })))).toEqual({
      kind: 'pastDue', text: 'pastDueOrderUntil', tone: 'warn', days: null, date: '2026-10-12', action: { kind: 'route', label: 'pay' }, dismissible: false,
      order: { number: 'ORD-2026-000012', amountGross: 1140 },
    });
    // no live order yet (the renewal draft not offered, or voided): the renewal itself, never «فاتورة»
    expect(subscriptionBanner(owner(on({ ...pastDue, mode: 'cart', cartOrder: null })))).toMatchObject({ kind: 'pastDue', text: 'pastDueCartUntil', date: '2026-10-12' });
    expect(subscriptionBanner(owner(on({ ...pastDue, mode: 'cart' })))?.order).toBeUndefined();
    // invoice mode (or an API without `mode`): the invoice wording as before
    expect(subscriptionBanner(owner(on({ ...pastDue, mode: 'invoice', cartOrder: order })))).toMatchObject({ text: 'pastDueUntil' });
    expect(subscriptionBanner(owner(on(pastDue)))?.text).toBe('pastDueUntil');
    // the other texts carry no invoice wording: unchanged in cart mode
    expect(subscriptionBanner(owner(on({ state: 'past_due', trialEndsAt: '2026-10-05', graceEndsAt: '2026-10-11', mode: 'cart', cartOrder: order })))).toMatchObject({ text: 'trialEndedUntil' });
    expect(subscriptionBanner(owner(on({ state: 'past_due', graceEndsAt: '2026-10-08', mode: 'cart', cartOrder: order })))).toMatchObject({ text: 'graceOver' });
    expect(subscriptionBanner(owner(on({ state: 'read_only', access: 'read_only', readOnlyEndsAt: '2026-10-15', mode: 'cart', cartOrder: order })))).toMatchObject({ text: 'readOnlyUntil' });
  });

  it('the banner texts: «فاتورة» only in the invoice-mode wording; the cart texts name the order and its amount (ar / en)', async () => {
    const { readFileSync } = await import('node:fs');
    for (const lang of ['ar', 'en']) {
      const t = JSON.parse(readFileSync(new URL(`../../../../public/i18n/subscription/${lang}.json`, import.meta.url), 'utf8')).banner as Record<string, string>;
      expect(t['pastDueOrderUntil'], lang).toMatch(/\{\{number\}\}.*\{\{amount\}\}.*\{\{date\}\}/);
      expect(t['pastDueCartUntil'], lang).toContain('{{date}}');
      for (const k of ['pastDueOrderUntil', 'pastDueCartUntil']) expect(t[k], `${lang} ${k}`).not.toMatch(/فاتور|invoice/i);
    }
  });

  it('read_only: «الدفع الآن» and the last day before the lock; cancelled: the export window and «الاشتراك من جديد»', () => {
    expect(subscriptionBanner(owner(on({ state: 'read_only', access: 'read_only', readOnlyEndsAt: '2026-10-15' })))).toMatchObject({
      kind: 'readOnly', text: 'readOnlyUntil', tone: 'bad', date: '2026-10-14', action: { kind: 'route', label: 'pay' },
    });
    expect(subscriptionBanner(owner(on({ state: 'cancelled', access: 'read_only', readOnlyEndsAt: '2026-11-07' })))).toMatchObject({
      kind: 'cancelled', text: 'cancelledUntil', date: '2026-11-06', action: { kind: 'route', label: 'resubscribe' },
    });
    expect(subscriptionBanner(owner(on({ state: 'cancelled', access: 'read_only', readOnlyEndsAt: null })))).toMatchObject({ kind: 'cancelled', text: 'cancelled' });
  });

  it('locked / ended: «الدفع الآن» (the paywall normally takes over first); staff still only get the read-only notice', () => {
    for (const state of ['locked', 'ended'] as SubscriptionState[]) {
      expect(subscriptionBanner(owner(on({ state, access: 'billing_only' }))), state).toMatchObject({ kind: 'locked', tone: 'bad', action: { kind: 'route', label: 'pay' } });
    }
    expect(subscriptionBanner({ isPlatform: false, access: 'read_only', isOwner: false, view: on({ state: 'read_only' }) })).toMatchObject({ kind: 'readOnlyMember' });
  });

  it('active and founding: nothing, as with billing off', () => {
    expect(subscriptionBanner(owner(on({ state: 'active', trialEndsAt: null, currentPeriodEnd: '2026-11-01', daysLeft: null })))).toBeNull();
    expect(subscriptionBanner(owner(on({ billingMode: 'free', state: 'active' })))).toBeNull();
  });
});

describe('subscription page helpers', () => {
  it('daysUntil / subscriptionDaysLeft', () => {
    expect(daysUntil('2026-10-18', TODAY)).toBe(10);
    expect(daysUntil('2026-10-01', TODAY)).toBe(-7);
    expect(daysUntil('2027-03-01', '2027-02-27')).toBe(2);
    expect(subscriptionDaysLeft(view({ daysLeft: -2 }), TODAY)).toBe(0);
    expect(subscriptionDaysLeft(view({ state: 'active', daysLeft: null }), TODAY)).toBeNull();
  });

  it('trialEnded and canSubscribe', () => {
    expect(trialEnded(view({ state: 'past_due' }))).toBe(true);
    expect(trialEnded(view({ state: 'past_due', currentPeriodEnd: '2026-10-01' }))).toBe(false);
    expect(canSubscribe(view())).toBe(true);
    expect(canSubscribe(view({ state: 'active' }))).toBe(false);
    expect(canSubscribe(view({ billingMode: 'free', state: 'active' }))).toBe(false);
  });

  it('whatsappLink: digits only, a sane length, the text encoded', () => {
    expect(whatsappLink('+20 101 234 5678')).toBe('https://wa.me/201012345678');
    expect(whatsappLink('201012345678', 'أهلًا & مرحبًا')).toBe(`https://wa.me/201012345678?text=${encodeURIComponent('أهلًا & مرحبًا')}`);
    expect(whatsappLink(null)).toBeNull();
    expect(whatsappLink('12345')).toBeNull();
  });

  it('the Arabic counted noun (docs/ARABIC-STYLE.md rule 10)', () => {
    expect([1, 2, 3, 10, 11, 14, 99, 100, 103, 111].map(arCountForm)).toEqual(['one', 'two', 'few', 'few', 'many', 'many', 'many', 'other', 'few', 'many']);
    expect(countForm(1, 'en')).toBe('one');
    expect(countForm(14, 'en')).toBe('other');
  });
});

describe('isSubscriptionPage: where the banner steps aside', () => {
  it('the subscription route, with or without a query or fragment; nothing else', () => {
    for (const u of ['/subscription', '/subscription?x=1', '/subscription#top']) expect(isSubscriptionPage(u), u).toBe(true);
    // the payment pages of cart mode (checkout, the method pages, the result) are the subscription's too
    for (const u of ['/subscription/checkout/r1', '/subscription/pay/r1/card?token=3', '/subscription/result/r1']) expect(isSubscriptionPage(u), u).toBe(true);
    for (const u of ['/', '/subscriptions', '/settings/center/subscription', '/m/saas-subscription']) expect(isSubscriptionPage(u), u).toBe(false);
  });
});

describe('subscriptionFacts: the countdown and the dates of the subscription page', () => {
  it('trialing: the trial days, then its last day; the date is the trial\'s LAST day (the day before trial_ends_at)', () => {
    // started 2026-10-04, trial_ends_at = +14 = 2026-10-18: the trial runs 04…17, so 10 days are left on the 8th
    expect(subscriptionFacts(view(), TODAY)).toEqual({ days: { kind: 'trial', n: 10 }, dates: [{ key: 'trialEndsAt', date: '2026-10-17' }] });
    expect(subscriptionFacts(view({ daysLeft: 1, trialEndsAt: '2026-10-09' }), TODAY).days).toEqual({ kind: 'trialLastDay', n: 1 });
    expect(subscriptionFacts(view({ daysLeft: 0, trialEndsAt: '2026-10-08' }), TODAY).days).toEqual({ kind: 'trialLastDay', n: 0 });
    expect(subscriptionFacts(view({ daysLeft: 2, trialEndsAt: '2026-10-10' }), TODAY).days).toEqual({ kind: 'trial', n: 2 });
  });

  it('trialLastDay: the day before a date; for a timestamp the Cairo day just before that moment', () => {
    expect(trialLastDay('2026-10-23')).toBe('2026-10-22');
    expect(trialLastDay('2026-03-01')).toBe('2026-02-28');
    expect(trialLastDay('2026-10-08T21:00:00Z')).toBe('2026-10-08'); // midnight in Cairo: the 8th was the last day
    expect(trialLastDay('2026-10-08T20:00:00Z')).toBe('2026-10-08'); // 23:00 in Cairo
  });

  it('billing off: past_due shows no countdown and no grace / read-only / lock dates (those timers do not run)', () => {
    const v = view({ state: 'past_due', daysLeft: 0, trialEndsAt: '2026-10-05', graceEndsAt: '2026-10-08', readOnlyEndsAt: '2026-10-20' });
    expect(subscriptionFacts(v, TODAY)).toEqual({ days: null, dates: [{ key: 'trialEndsAt', date: '2026-10-04' }] });
  });

  it('billing on (Phase 2): the running window\'s countdown and the dates of the state, every window by its LAST day', () => {
    // past_due after a trial that was over on Oct 5 (last day Oct 4); the grace is over on Oct 10 (last day Oct 9)
    const v = view({ state: 'past_due', billingEnabled: true, daysLeft: 2, trialEndsAt: '2026-10-05', graceEndsAt: '2026-10-10', readOnlyEndsAt: '2026-10-20' });
    expect(subscriptionFacts(v, TODAY)).toEqual({
      days: { kind: 'grace', n: 2 },
      dates: [{ key: 'trialEndsAt', date: '2026-10-04' }, { key: 'graceEndsAt', date: '2026-10-09' }],
    });
    expect(subscriptionFacts({ ...v, daysLeft: 1 }, TODAY).days).toEqual({ kind: 'graceLastDay', n: 1 });
    // held past its end (the enforcement): no countdown
    expect(subscriptionFacts({ ...v, daysLeft: 0 }, TODAY).days).toBeNull();
  });

  it('billing on: a paid period shows its own dates (inclusive), the other states their window', () => {
    const on = { billingEnabled: true, trialEndsAt: '2026-09-20' };
    expect(subscriptionFacts(view({ ...on, state: 'active', daysLeft: null, currentPeriodStart: '2026-10-01', currentPeriodEnd: '2026-10-31' }), TODAY)).toEqual({
      days: null, dates: [{ key: 'currentPeriodStart', date: '2026-10-01' }, { key: 'currentPeriodEnd', date: '2026-10-31' }],
    });
    expect(subscriptionFacts(view({ ...on, state: 'past_due', daysLeft: 5, currentPeriodEnd: '2026-10-05', graceEndsAt: '2026-10-13' }), TODAY)).toEqual({
      days: { kind: 'grace', n: 5 }, dates: [{ key: 'currentPeriodEnd', date: '2026-10-05' }, { key: 'graceEndsAt', date: '2026-10-12' }],
    });
    expect(subscriptionFacts(view({ ...on, state: 'read_only', daysLeft: 7, readOnlyEndsAt: '2026-10-15' }), TODAY)).toEqual({
      days: { kind: 'readOnly', n: 7 }, dates: [{ key: 'readOnlyEndsAt', date: '2026-10-14' }],
    });
    expect(subscriptionFacts(view({ ...on, state: 'cancelled', daysLeft: 30, currentPeriodEnd: '2026-10-07', readOnlyEndsAt: '2026-11-07' }), TODAY)).toEqual({
      days: { kind: 'cancelled', n: 30 }, dates: [{ key: 'currentPeriodEnd', date: '2026-10-07' }, { key: 'readOnlyEndsAt', date: '2026-11-06' }],
    });
    expect(subscriptionFacts(view({ ...on, state: 'locked', daysLeft: 1, lockedEndsAt: '2026-10-09' }), TODAY)).toEqual({
      days: { kind: 'lockedLastDay', n: 1 }, dates: [{ key: 'lockedEndsAt', date: '2026-10-08' }],
    });
    expect(subscriptionFacts(view({ ...on, state: 'ended', daysLeft: null }), TODAY)).toEqual({ days: null, dates: [] });
  });

  it('founding: nothing to count, no dates', () => {
    expect(subscriptionFacts(view({ billingMode: 'free', state: 'active', trialEndsAt: null, daysLeft: null }), TODAY)).toEqual({ days: null, dates: [] });
  });

  it('shownDate: a window by its last day, a paid period\'s dates as they are', () => {
    expect(shownDate('graceEndsAt', '2026-10-11')).toBe('2026-10-10');
    expect(shownDate('lockedEndsAt', '2026-11-01')).toBe('2026-10-31');
    expect(shownDate('currentPeriodEnd', '2026-10-31')).toBe('2026-10-31');
    expect(shownDate('currentPeriodStart', '2026-10-01')).toBe('2026-10-01');
  });

  it('cairoDateOf: a date stays, a timestamp becomes its Cairo day', () => {
    expect(cairoDateOf('2026-10-18')).toBe('2026-10-18');
    // 22:30 UTC on Oct 8 is already Oct 9 in Cairo (UTC+3 in October 2026)
    expect(cairoDateOf('2026-10-08T22:30:00Z')).toBe('2026-10-09');
  });
});
