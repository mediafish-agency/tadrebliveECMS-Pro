/**
 * «اشتراك المركز» as the center sees it (docs/SAAS-DESIGN.md §4.1–4.3, §4.5): what the shell banner says in each
 * state and what the subscription page shows (pure; subscription.view.spec.ts). The data is the owner's
 * `CenterSubscriptionView` (GET API.saas.subscription); everyone else has only `AppContext.access()`.
 *
 * Dates are Africa/Cairo calendar dates with the lifecycle's semantics (commerce/lifecycle/lifecycle.ts, B3): a trial,
 * a grace, a read-only and a locked window are OVER on their `*_ends_at` day, so their last day is the day before
 * (`windowLastDay`); a paid period's `current_period_end` IS its last day. What the page and the banner name is always
 * the last day («حتى نهاية يوم …»).
 *
 * Banner rules — billing OFF (Phase 1: nothing is ever restricted, trials end in `past_due` with full access):
 *  - founding (billing mode `free`) and `active`: nothing;
 *  - trialing: the days left, with a link to the subscription page (warning tone in the last 3 days);
 *  - past_due: «انتهت الفترة التجريبية» + «التواصل معنا» on WhatsApp (sales);
 *  - read_only / cancelled: read-only notice (the owner gets the link, others «تواصل مع مالك المركز»);
 *  - locked / ended belong to the paywall shell, not to a banner.
 * Billing ON (Phase 2) — every notice names the last day of the running window and leads to the page:
 *  - trialing: as above, «الاشتراك الآن» in the last days;
 *  - past_due: the grace's last day + «الاشتراك الآن» (after a trial) / «الدفع الآن» (an unpaid renewal); once the
 *    grace is over and the center is not restricted yet (enforcement may hold it), «انتهت مهلة السداد»;
 *  - read_only: «للقراءة فقط» + the last day before the lock + «الدفع الآن»;
 *  - cancelled (the owner's own cancellation): read-only for the export until its last day + «الاشتراك من جديد»;
 *  - locked / ended: «المركز مغلق» + «الدفع الآن» (normally the paywall shell takes over before any banner shows).
 * Phase 10 (`planState`): an active center whose «التعلّم» comes from the grace (a paying Basic center that had it)
 * sees «يستمر التعلّم في باقتك حتى {{date}}. اختر باقة التعلّم عند التجديد للاستمرار.» in the grace's last 14 days
 * (warning in the last 3), with «اختيار الباقة» → the renewal choice — unless the renewal (or a paid period to come) is
 * already on the Learning plan.
 */
import { addDays, cairoToday, type AccessMode, type CenterSubscriptionView, type SubscriptionState } from '@ecms/shared';

/** The last days of a trial that turn the banner to a warning. */
export const TRIAL_WARN_DAYS = 3;

export type SubscriptionBannerKind =
  | 'trial' | 'trialEnding' | 'trialLastDay' | 'trialEnded' | 'pastDue' | 'graceOver' | 'readOnly' | 'readOnlyMember' | 'cancelled' | 'locked' | 'learningGrace';

/** `plan` (Phase 10): «اختيار الباقة» → the subscription page's renewal choice (`?change=renewal`) */
export type BannerRouteLabel = 'open' | 'subscribe' | 'pay' | 'resubscribe' | 'plan';

/** Phase 10: the grace's last days that show «يستمر التعلّم في باقتك حتى …» (and its last days that warn). */
export const LEARNING_GRACE_BANNER_DAYS = 14;
const LEARNING_GRACE_WARN_DAYS = 3;

export interface SubscriptionBannerModel {
  kind: SubscriptionBannerKind;
  /** the text key under `subscription.banner.` (a kind has a second text when it names a date) */
  text: string;
  tone: 'info' | 'warn' | 'bad';
  /** days left (trial kinds), for the `{{n}}` of the text */
  days: number | null;
  /** the Cairo date the text names (`{{date}}`: the last day of the running window); billing on only */
  date: string | null;
  /** cart mode: the live order the text names (`{{number}}`, `{{amount}}` VAT included); absent otherwise */
  order?: { number: string; amountGross: number };
  /** route = the subscription page; whatsapp = «التواصل معنا» (sales); none = text only */
  action: { kind: 'route'; label: BannerRouteLabel } | { kind: 'whatsapp'; href: string } | null;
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

/** The last day of a window that is over ON `end` (trial, grace, read-only, locked): the day before. */
export const windowLastDay = trialLastDay;

/**
 * The days left of the view's running timer: the API's `daysLeft`, else counted from the trial end — the days from today
 * up to that end, today included (1 = today is the last day; 0 = the end is today, the lifecycle job has not run yet).
 */
export function subscriptionDaysLeft(v: CenterSubscriptionView, today = cairoToday()): number | null {
  if (v.daysLeft !== null && v.daysLeft !== undefined) return Math.max(0, v.daysLeft);
  if (v.state === 'trialing' && v.trialEndsAt) return Math.max(0, daysUntil(cairoDateOf(v.trialEndsAt), today));
  return null;
}

/** The dates the subscription page can list (the empty ones are skipped). */
export const SUBSCRIPTION_DATE_KEYS = ['trialEndsAt', 'currentPeriodStart', 'currentPeriodEnd', 'graceEndsAt', 'readOnlyEndsAt', 'lockedEndsAt'] as const;
export type SubscriptionDateKey = (typeof SUBSCRIPTION_DATE_KEYS)[number];

/** The windows that are over ON their date (their last day is the day before); the paid period's dates are inclusive. */
const EXCLUSIVE_END: ReadonlySet<SubscriptionDateKey> = new Set(['trialEndsAt', 'graceEndsAt', 'readOnlyEndsAt', 'lockedEndsAt']);

/** The Cairo day the page shows for a date of the view: the LAST day of a window, a paid period's own dates. */
export function shownDate(key: SubscriptionDateKey, value: string): string {
  return EXCLUSIVE_END.has(key) ? windowLastDay(value) : cairoDateOf(value);
}

/** `past_due` after a trial (never paid) rather than after a paid period. */
export const trialEnded = (v: CenterSubscriptionView): boolean => v.state === 'past_due' && !!v.trialEndsAt && !v.currentPeriodEnd;

/** Billing on: the dates that matter in each state, in this order (a timer of an earlier state is not repeated). */
function billingDateKeys(v: CenterSubscriptionView): SubscriptionDateKey[] {
  switch (v.state) {
    case 'trialing': return ['trialEndsAt'];
    case 'active': return ['currentPeriodStart', 'currentPeriodEnd'];
    case 'past_due': return [trialEnded(v) ? 'trialEndsAt' : 'currentPeriodEnd', 'graceEndsAt'];
    case 'read_only': return ['readOnlyEndsAt'];
    case 'cancelled': return ['currentPeriodEnd', 'readOnlyEndsAt'];
    case 'locked': return ['lockedEndsAt'];
    case 'ended': return [];
  }
}

export type CountdownKind = 'trial' | 'trialLastDay' | 'grace' | 'graceLastDay' | 'readOnly' | 'readOnlyLastDay' | 'cancelled' | 'cancelledLastDay' | 'locked' | 'lockedLastDay';

export interface SubscriptionFacts {
  /** the countdown line: the trial's days (or «اليوم هو آخر أيام الفترة التجريبية»), or a billing window's (Phase 2) */
  days: { kind: CountdownKind; n: number } | null;
  /** Cairo dates, 'YYYY-MM-DD' (the last day of a window) */
  dates: { key: SubscriptionDateKey; date: string }[];
}

const WINDOW_OF: Partial<Record<SubscriptionState, 'grace' | 'readOnly' | 'cancelled' | 'locked'>> = {
  past_due: 'grace', read_only: 'readOnly', cancelled: 'cancelled', locked: 'locked',
};

/**
 * What the subscription page states besides the plan and the state badge. Founding centers: nothing (free, no end).
 * While billing is off (Phase 1) the grace / read-only / lock timers do not run (a trial ends in `past_due` with full
 * access), so only the trial end and a paid period's end are dates worth showing, and only the trial counts down. With
 * billing on, the dates of the current state and the running window's countdown (from its first day left; a window
 * whose end has passed — held by the enforcement — counts nothing).
 */
export function subscriptionFacts(v: CenterSubscriptionView, today = cairoToday()): SubscriptionFacts {
  if (v.billingMode === 'free') return { days: null, dates: [] };
  const keys: readonly SubscriptionDateKey[] = v.billingEnabled ? billingDateKeys(v) : ['trialEndsAt', 'currentPeriodEnd'];
  const dates = keys.flatMap((key) => (v[key] ? [{ key, date: shownDate(key, v[key]!) }] : []));
  const n = subscriptionDaysLeft(v, today);
  let days: SubscriptionFacts['days'] = null;
  if (v.state === 'trialing') days = { kind: n !== null && n > 1 ? 'trial' : 'trialLastDay', n: n ?? 0 };
  else if (v.billingEnabled && n !== null && n >= 1 && WINDOW_OF[v.state]) {
    const w = WINDOW_OF[v.state]!;
    days = { kind: n > 1 ? w : (`${w}LastDay` as CountdownKind), n };
  }
  return { days, dates };
}

/** `https://wa.me/<digits>` with an optional prefilled text; null without a usable number. */
export function whatsappLink(digits: string | null | undefined, text?: string): string | null {
  const n = (digits ?? '').replace(/\D/g, '');
  if (n.length < 10 || n.length > 15) return null;
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** The last day of `end` (a window that is over on it) when it is still to come; null when absent or passed. */
function upcomingLastDay(end: string | null, today: string): string | null {
  if (!end) return null;
  return daysUntil(cairoDateOf(end), today) >= 1 ? windowLastDay(end) : null;
}

const banner = (
  kind: SubscriptionBannerKind, tone: SubscriptionBannerModel['tone'], action: SubscriptionBannerModel['action'],
  extra: Partial<Pick<SubscriptionBannerModel, 'days' | 'date' | 'dismissible' | 'text' | 'order'>> = {},
): SubscriptionBannerModel => ({
  kind, text: extra.text ?? (extra.date ? `${kind}Until` : kind), tone, days: extra.days ?? null, date: extra.date ?? null, action,
  dismissible: extra.dismissible ?? false, ...(extra.order ? { order: extra.order } : {}),
});

/** What the shell banner shows, or null for nothing. */
export function subscriptionBanner(i: SubscriptionBannerInput): SubscriptionBannerModel | null {
  if (i.isPlatform) return null;
  const v = i.isOwner ? i.view : null;
  const today = i.today ?? cairoToday();
  if (!v) {
    // no details (a staff member, or the owner's view did not load): only what /api/boot says
    if (i.access !== 'read_only') return null;
    return i.isOwner ? banner('readOnly', 'bad', { kind: 'route', label: 'open' }) : banner('readOnlyMember', 'bad', null);
  }
  if (v.billingMode === 'free') return null; // founding centers: always active, never a banner
  const on = v.billingEnabled;
  switch (v.state) {
    case 'trialing': {
      const days = subscriptionDaysLeft(v, today) ?? 0;
      // 1 day left = today is the last one (subscriptionDaysLeft counts today)
      const late: BannerRouteLabel = on ? 'subscribe' : 'open';
      if (days <= 1) return banner('trialLastDay', 'warn', { kind: 'route', label: late }, { days });
      if (days <= TRIAL_WARN_DAYS) return banner('trialEnding', 'warn', { kind: 'route', label: late }, { days });
      return banner('trial', 'info', { kind: 'route', label: 'open' }, { days, dismissible: true });
    }
    case 'past_due': {
      const kind = trialEnded(v) ? 'trialEnded' : 'pastDue';
      if (!on) {
        const wa = whatsappLink(v.contactWhatsApp, i.whatsappText);
        return banner(kind, 'warn', wa ? { kind: 'whatsapp', href: wa } : { kind: 'route', label: 'open' });
      }
      const label: BannerRouteLabel = kind === 'trialEnded' ? 'subscribe' : 'pay';
      if (v.graceEndsAt && !upcomingLastDay(v.graceEndsAt, today)) return banner('graceOver', 'warn', { kind: 'route', label });
      const date = upcomingLastDay(v.graceEndsAt, today);
      // cart mode: no invoice exists before the payment — the renewal is an order (named with its amount when live)
      if (kind === 'pastDue' && date && v.mode === 'cart') {
        const o = v.cartOrder ?? null;
        return banner(kind, 'warn', { kind: 'route', label }, {
          date, text: o ? 'pastDueOrderUntil' : 'pastDueCartUntil', ...(o ? { order: { number: o.number, amountGross: o.amountGross } } : {}),
        });
      }
      return banner(kind, 'warn', { kind: 'route', label }, { date });
    }
    case 'read_only':
      return on
        ? banner('readOnly', 'bad', { kind: 'route', label: 'pay' }, { date: upcomingLastDay(v.readOnlyEndsAt, today) })
        : banner('readOnly', 'bad', { kind: 'route', label: 'subscribe' });
    case 'cancelled':
      return on
        ? banner('cancelled', 'bad', { kind: 'route', label: 'resubscribe' }, { date: upcomingLastDay(v.readOnlyEndsAt, today) })
        : banner('readOnly', 'bad', { kind: 'route', label: 'subscribe' });
    case 'locked':
    case 'ended':
      // normally the paywall shell's; shown only while the boot still says otherwise
      return on ? banner('locked', 'bad', { kind: 'route', label: 'pay' }) : null;
    default:
      return learningGraceBanner(v, today); // active: nothing, but Phase 10's grace notice
  }
}

/** Phase 10: «يستمر التعلّم في باقتك حتى {{date}}» in the grace's last days, unless the Learning plan is already chosen. */
function learningGraceBanner(v: CenterSubscriptionView, today: string): SubscriptionBannerModel | null {
  const ps = v.planState;
  const until = ps?.entitlements.source.learning === 'grace' ? ps.entitlements.graceUntil : null;
  if (!ps || !until || v.cancelAtPeriodEnd) return null;
  if (ps.nextPlan?.code === 'learning' || ps.pendingPlan?.code === 'learning') return null;
  const left = daysUntil(until, today);
  if (left < 0 || left >= LEARNING_GRACE_BANNER_DAYS) return null;
  const warn = left < LEARNING_GRACE_WARN_DAYS;
  return banner('learningGrace', warn ? 'warn' : 'info', { kind: 'route', label: 'plan' }, { date: until, text: 'learningGraceUntil', dismissible: !warn });
}

/** The subscription page and its payment pages (router URL, base-relative: `/subscription`, `/subscription/pay/…`), where the banner is not shown: the page says it all. */
export const isSubscriptionPage = (url: string): boolean => /^\/subscription(\/|$)/.test(url.split(/[?#]/)[0] ?? '');

/** The status-badge appearance of a state (docs/DESIGN.md §4: always with its word). */
export const SUBSCRIPTION_STATE_TONE: Record<SubscriptionState, 'info' | 'positive' | 'warning' | 'negative' | 'neutral'> = {
  trialing: 'info', active: 'positive', past_due: 'warning', read_only: 'warning', locked: 'negative', cancelled: 'neutral', ended: 'neutral',
};

/** States in which «الاشتراك الآن» is offered (not founding, not already paid up). */
export const canSubscribe = (v: CenterSubscriptionView): boolean => v.billingMode !== 'free' && v.state !== 'active';

/** The Arabic counted-noun forms (docs/ARABIC-STYLE.md rule 10) now live in @ecms/shared i18n.ts, shared with site-kit. */
export { arCountForm, countForm, type CountForm } from '@ecms/shared';
