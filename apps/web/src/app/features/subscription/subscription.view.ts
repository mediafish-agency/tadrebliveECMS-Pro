/**
 * «اشتراك المركز» as the center sees it (docs/SAAS-DESIGN.md §4.1–4.3, §4.5): what the shell banner says in each
 * state and what the subscription page shows (pure; subscription.view.spec.ts). The data is the owner's
 * `CenterSubscriptionView` (GET API.saas.subscription); everyone else has only `AppContext.access()`.
 *
 * Banner rules (billing is off in Phase 1: nothing is ever restricted, trials end in `past_due` with full access):
 *  - founding (billing mode `free`) and `active`: nothing;
 *  - trialing: the days left, with a link to the subscription page (warning tone in the last 3 days);
 *  - past_due with billing off: «انتهت الفترة التجريبية» + «التواصل معنا» on WhatsApp (sales); with billing on
 *    (Phase 2): overdue + «الاشتراك الآن»;
 *  - read_only / cancelled: read-only notice (the owner gets the link, others «تواصل مع مالك المركز»);
 *  - locked / ended belong to the paywall shell (Phase 2, p2-0), not to a banner.
 */
import { addDays, cairoToday, type AccessMode, type CenterSubscriptionView, type SubscriptionState } from '@ecms/shared';

/** The last days of a trial that turn the banner to a warning. */
export const TRIAL_WARN_DAYS = 3;

export type SubscriptionBannerKind = 'trial' | 'trialEnding' | 'trialLastDay' | 'trialEnded' | 'pastDue' | 'readOnly' | 'readOnlyMember';

export interface SubscriptionBannerModel {
  kind: SubscriptionBannerKind;
  tone: 'info' | 'warn' | 'bad';
  /** days left (trial kinds), for the `{{n}}` of the text */
  days: number | null;
  /** route = the subscription page; whatsapp = «التواصل معنا» (sales); none = text only */
  action: { kind: 'route'; label: 'open' | 'subscribe' } | { kind: 'whatsapp'; href: string } | null;
  /** only the plain trial notice can be hidden for the rest of the day */
  dismissible: boolean;
}

export interface SubscriptionBannerInput {
  isPlatform: boolean;
  access: AccessMode;
  isOwner: boolean;
  /** the owner's view (null for everyone else, or before it loads / when it failed) */
  view: CenterSubscriptionView | null;
  /** Africa/Cairo 'YYYY-MM-DD' (defaults to now) */
  today?: string;
  /** prefilled text of the WhatsApp message to sales */
  whatsappText?: string;
}

/** Whole days from `today` to `date` (both 'YYYY-MM-DD'); negative when it has passed. */
export function daysUntil(date: string, today: string): number {
  const at = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((at(date) - at(today)) / 86_400_000);
}

/** The Africa/Cairo calendar date of an API date ('YYYY-MM-DD' as is; a timestamp → its Cairo day). */
export function cairoDateOf(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : cairoToday(new Date(value));
}

/**
 * The trial's LAST day (Africa/Cairo). `trialEndsAt` is the day the trial is over (A1's lifecycle ends it once `today >=
 * trial_ends_at`: start + 14 days), so the last day of the trial is the day before; a timestamp ends at that moment, so
 * its last day is the Cairo day of the instant just before it.
 */
export function trialLastDay(trialEndsAt: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(trialEndsAt)) return addDays(trialEndsAt, -1);
  const t = new Date(trialEndsAt).getTime();
  return Number.isNaN(t) ? trialEndsAt : cairoToday(new Date(t - 1));
}

/**
 * The days left of the view's running timer: the API's `daysLeft`, else counted from the trial end — the days from today
 * up to that end, today included (1 = today is the last day; 0 = the end is today, the lifecycle job has not run yet).
 */
export function subscriptionDaysLeft(v: CenterSubscriptionView, today = cairoToday()): number | null {
  if (v.daysLeft !== null && v.daysLeft !== undefined) return Math.max(0, v.daysLeft);
  if (v.state === 'trialing' && v.trialEndsAt) return Math.max(0, daysUntil(cairoDateOf(v.trialEndsAt), today));
  return null;
}

/** The dates the subscription page lists, in this order (the empty ones are skipped). */
export const SUBSCRIPTION_DATE_KEYS = ['trialEndsAt', 'currentPeriodEnd', 'graceEndsAt', 'readOnlyEndsAt', 'lockedEndsAt'] as const;
export type SubscriptionDateKey = (typeof SUBSCRIPTION_DATE_KEYS)[number];

export interface SubscriptionFacts {
  /** the countdown line: the trial's days (or «اليوم هو آخر أيام الفترة التجريبية»), or a billing window's (Phase 2) */
  days: { kind: 'trial' | 'trialLastDay' | 'window'; n: number } | null;
  /** Cairo dates, 'YYYY-MM-DD' */
  dates: { key: SubscriptionDateKey; date: string }[];
}

/**
 * What the subscription page states besides the plan and the state badge. Founding centers: nothing (free, no end).
 * While billing is off (Phase 1) the grace / read-only / lock timers do not run (a trial ends in `past_due` with full
 * access), so only the trial end and a paid period's end are dates worth showing, and only the trial counts down.
 */
export function subscriptionFacts(v: CenterSubscriptionView, today = cairoToday()): SubscriptionFacts {
  if (v.billingMode === 'free') return { days: null, dates: [] };
  const keys = v.billingEnabled ? SUBSCRIPTION_DATE_KEYS : SUBSCRIPTION_DATE_KEYS.filter((k) => k === 'trialEndsAt' || k === 'currentPeriodEnd');
  // the trial row shows its last day («آخر يوم في الفترة التجريبية»), not the day it is over
  const dates = keys.flatMap((key) => (v[key] ? [{ key, date: key === 'trialEndsAt' ? trialLastDay(v[key]!) : cairoDateOf(v[key]!) }] : []));
  const n = subscriptionDaysLeft(v, today);
  let days: SubscriptionFacts['days'] = null;
  if (v.state === 'trialing') days = { kind: n !== null && n > 1 ? 'trial' : 'trialLastDay', n: n ?? 0 };
  else if (v.billingEnabled && n !== null && (v.state === 'past_due' || v.state === 'read_only')) days = { kind: 'window', n };
  return { days, dates };
}

/** `past_due` after a trial (never paid) rather than after a paid period. */
export const trialEnded = (v: CenterSubscriptionView): boolean => v.state === 'past_due' && !!v.trialEndsAt && !v.currentPeriodEnd;

/** `https://wa.me/<digits>` with an optional prefilled text; null without a usable number. */
export function whatsappLink(digits: string | null | undefined, text?: string): string | null {
  const n = (digits ?? '').replace(/\D/g, '');
  if (n.length < 10 || n.length > 15) return null;
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** What the shell banner shows, or null for nothing. */
export function subscriptionBanner(i: SubscriptionBannerInput): SubscriptionBannerModel | null {
  if (i.isPlatform) return null;
  const v = i.isOwner ? i.view : null;
  if (!v) {
    // no details (a staff member, or the owner's view did not load): only what /api/boot says
    if (i.access !== 'read_only') return null;
    return i.isOwner
      ? { kind: 'readOnly', tone: 'bad', days: null, action: { kind: 'route', label: 'open' }, dismissible: false }
      : { kind: 'readOnlyMember', tone: 'bad', days: null, action: null, dismissible: false };
  }
  if (v.billingMode === 'free') return null; // founding centers: always active, never a banner
  switch (v.state) {
    case 'trialing': {
      const days = subscriptionDaysLeft(v, i.today) ?? 0;
      // 1 day left = today is the last one (subscriptionDaysLeft counts today)
      if (days <= 1) return { kind: 'trialLastDay', tone: 'warn', days, action: { kind: 'route', label: 'open' }, dismissible: false };
      if (days <= TRIAL_WARN_DAYS) return { kind: 'trialEnding', tone: 'warn', days, action: { kind: 'route', label: 'open' }, dismissible: false };
      return { kind: 'trial', tone: 'info', days, action: { kind: 'route', label: 'open' }, dismissible: true };
    }
    case 'past_due': {
      if (!v.billingEnabled) {
        const wa = whatsappLink(v.contactWhatsApp, i.whatsappText);
        return {
          kind: trialEnded(v) ? 'trialEnded' : 'pastDue', tone: 'warn', days: null,
          action: wa ? { kind: 'whatsapp', href: wa } : { kind: 'route', label: 'open' }, dismissible: false,
        };
      }
      return { kind: trialEnded(v) ? 'trialEnded' : 'pastDue', tone: 'warn', days: null, action: { kind: 'route', label: 'subscribe' }, dismissible: false };
    }
    case 'read_only':
    case 'cancelled':
      return { kind: 'readOnly', tone: 'bad', days: null, action: { kind: 'route', label: 'subscribe' }, dismissible: false };
    default:
      return null; // active; locked / ended are the paywall shell's (Phase 2)
  }
}

/** The subscription page (router URL, base-relative: `/subscription`), where the banner is not shown: the page says it all. */
export const isSubscriptionPage = (url: string): boolean => url.split(/[?#]/)[0] === '/subscription';

/** The status-badge appearance of a state (docs/DESIGN.md §4: always with its word). */
export const SUBSCRIPTION_STATE_TONE: Record<SubscriptionState, 'info' | 'positive' | 'warning' | 'negative' | 'neutral'> = {
  trialing: 'info', active: 'positive', past_due: 'warning', read_only: 'warning', locked: 'negative', cancelled: 'neutral', ended: 'neutral',
};

/** States in which «الاشتراك الآن» is offered (not founding, not already paid up). */
export const canSubscribe = (v: CenterSubscriptionView): boolean => v.billingMode !== 'free' && v.state !== 'active';

/**
 * The Arabic counted-noun form of n (rule 10 of docs/ARABIC-STYLE.md when a sentence has to count): 1 «يوم واحد»,
 * 2 «يومان», 3–10 «أيام», 11–99 «يومًا», 100+ by its last two digits. The i18n key `<base>.<form>` holds each wording;
 * English uses `one` / `other` only.
 */
export type CountForm = 'one' | 'two' | 'few' | 'many' | 'other';
export function arCountForm(n: number): CountForm {
  const k = Math.abs(Math.trunc(n));
  if (k === 1) return 'one';
  if (k === 2) return 'two';
  const r = k % 100;
  if (k >= 100) return r >= 3 && r <= 10 ? 'few' : r >= 11 ? 'many' : 'other';
  if (k >= 3 && k <= 10) return 'few';
  if (k >= 11) return 'many';
  return 'other';
}
export const countForm = (n: number, lang: 'ar' | 'en'): CountForm => (lang === 'ar' ? arCountForm(n) : Math.abs(n) === 1 ? 'one' : 'other');
