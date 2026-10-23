/**
 * Pure rules of the console's «فواتير الاشتراكات» (docs/SAAS-DESIGN.md §4.6, §5.6; docs/BILLING.md §5): which invoice
 * actions a staff member is offered (and why one is not), the default credit, the revenue months, the aging tones,
 * the readiness rows and every refusal of B1's console endpoints in the console's words. The API checks everything
 * again; this only keeps the console from offering what would be refused. Unit-tested in billing-view.spec.ts.
 */
import {
  SAAS_ADMIN_INVOICE_ACTIONS, SAAS_ADMIN_ORDER_ACTIONS, SAAS_CLOSE_MISSING_REFUSALS, SAAS_LATE_APPLY_BLOCKS, SAAS_MODE_SWITCH_ERROR, SAAS_MODE_SWITCH_REFUSALS,
  SAAS_ORDER_RECONCILE_FINDINGS, SAAS_READINESS_KEYS, SAAS_READINESS_KEYS_P10, SAAS_RECONCILE_MISMATCHES, addDays, opt, saasLinesTotal,
  type ApiError, type SaasAdminInvoiceAction, type SaasAdminOrderAction, type SaasAgingBucket, type SaasBillingReadiness, type SaasInvoiceAdminDto,
  type SaasLateApplyBlock, type SaasLineDto, type SaasModeSwitchRefusal, type SaasOrderAdminDto, type SaasReadinessKey, type SaasReadinessKeyP10,
  type SaasRevenueRow, type SelectionOption,
} from '@ecms/shared';

export interface InvoiceActionOption {
  action: SaasAdminInvoiceAction;
  icon: string;
  /** a destructive action (the dialog's confirm is red) */
  danger: boolean;
  /** shown disabled with this reason (platform.billing.why.*), null = allowed */
  disabledWhy: string | null;
}

const ICONS: Record<SaasAdminInvoiceAction, string> = {
  resync: 'refresh-cw', 'refresh-link': 'link', 'cancel-reference': 'ticket-x', cancel: 'circle-x', credit: 'receipt-text', 'close-missing': 'file-x',
};

/**
 * The action buttons of an invoice for a member who may `saas-invoice:manage` (none otherwise), in display order:
 *  - resync («مزامنة»)            any time (a pull; ops that gave up run again under their keys)
 *  - refresh-link                 an open invoice
 *  - cancel-reference             an open invoice with a pending payment (Pay-at-Fawry reference, wallet, 3DS)
 *  - cancel                       pending / open without a pending payment (paid → credit instead; a reference first)
 *  - credit («إشعار دائن»)        posted in Odoo and open or paid (on a paid one the refund itself stays manual)
 *  - close-missing («إغلاق محليًا») shown for a live invoice only (pending / open): closes it in ECMS when Odoo no longer
 *                                 has it — the API asks Odoo first and refuses otherwise (SAAS_CLOSE_MISSING_REFUSALS)
 * A MIRROR invoice (cart payments: written paid for an order, `orderId` set) has no pay link and no reference of its
 * own: refresh-link and cancel-reference are not offered at all (B4 refuses them: `order_mirror`).
 */
export function invoiceActions(
  inv: Pick<SaasInvoiceAdminDto, 'state' | 'pendingReference' | 'odooMoveId'> & Partial<Pick<SaasInvoiceAdminDto, 'orderId'>>, can: (perm: string) => boolean,
): InvoiceActionOption[] {
  if (!can('saas-invoice:manage')) return [];
  const voided = inv.state === 'cancelled' || inv.state === 'credited' || inv.state === 'failed';
  const why: Record<SaasAdminInvoiceAction, string | null> = {
    resync: null,
    'refresh-link': inv.state === 'open' ? null : 'notOpen',
    'cancel-reference': inv.state !== 'open' ? 'notOpen' : inv.pendingReference ? null : 'noReference',
    cancel: inv.state === 'paid' ? 'paid' : voided ? 'void' : inv.pendingReference ? 'paymentPending' : null,
    credit: voided ? 'void' : inv.state === 'pending' || !inv.odooMoveId ? 'notPosted' : null,
    'close-missing': null,
  };
  const mirror = !!inv.orderId;
  const live = inv.state === 'pending' || inv.state === 'open';
  const order: SaasAdminInvoiceAction[] = mirror ? ['resync', 'cancel', 'credit'] : ['resync', 'refresh-link', 'cancel-reference', 'cancel', 'credit'];
  if (live) order.push('close-missing');
  return order.filter((a) => (SAAS_ADMIN_INVOICE_ACTIONS as readonly string[]).includes(a))
    .map((action) => ({ action, icon: ICONS[action], danger: DESTRUCTIVE.has(action), disabledWhy: why[action] }));
}

/** The actions whose dialog confirms in red. */
const DESTRUCTIVE: ReadonlySet<SaasAdminInvoiceAction> = new Set<SaasAdminInvoiceAction>(['cancel', 'credit', 'close-missing']);
export const invoiceActionDanger = (a: SaasAdminInvoiceAction): boolean => DESTRUCTIVE.has(a);

/* ------------------------------------------------------------------ orders (cart payments, W2) */

export interface OrderActionOption {
  action: SaasAdminOrderAction;
  icon: string;
  danger: boolean;
  /** shown disabled with this reason (platform.billing.orders.why.*), null = allowed */
  disabledWhy: string | null;
}

const ORDER_ICONS: Record<SaasAdminOrderAction, string> = {
  resync: 'refresh-cw', 'reset-payment': 'rotate-ccw', cancel: 'circle-x', 'apply-late-payment': 'hand-coins',
};

/**
 * The action buttons of an order for a member who may `saas-invoice:manage` (none otherwise), in display order:
 *  - resync («مزامنة»)               any time (a pull; ops that gave up run again under their keys)
 *  - reset-payment («إلغاء محاولة الدفع») a live order whose current attempt is still open at Fawry (not the money-in one)
 *  - cancel («إلغاء الطلب»)          a live order with no payment under way (paid / void → nothing to cancel)
 *  - apply-late-payment              only on an order paid after ECMS voided it; disabled with the API's reason
 *                                    (`lateApplyBlockedBy`: a sibling order of the period paid or live, …)
 */
export function orderActions(
  o: Pick<SaasOrderAdminDto, 'state' | 'attempt' | 'paymentInProgress' | 'paidAfterVoid'>, lateApplyBlockedBy: SaasLateApplyBlock | null,
  can: (perm: string) => boolean,
): OrderActionOption[] {
  if (!can('saas-invoice:manage')) return [];
  const live = o.state === 'draft' || o.state === 'awaiting_payment' || o.state === 'pending';
  const voided = o.state === 'cancelled' || o.state === 'expired' || o.state === 'failed';
  const a = o.attempt;
  const why: Record<SaasAdminOrderAction, string | null> = {
    resync: null,
    'reset-payment': !live || o.state === 'draft' ? 'notLive' : !a || a.state === 'cancel' || a.state === 'error' ? 'noAttempt' : a.state === 'done' ? 'moneyIn' : null,
    cancel: o.state === 'paid' ? 'paid' : voided ? 'void' : o.paymentInProgress ? 'paymentInProgress' : null,
    'apply-late-payment': lateApplyBlockedBy ? `late.${lateApplyBlockedBy}` : null,
  };
  const shown: SaasAdminOrderAction[] = ['resync', 'reset-payment', 'cancel', ...(o.paidAfterVoid ? (['apply-late-payment'] as const) : [])];
  return shown.filter((x) => (SAAS_ADMIN_ORDER_ACTIONS as readonly string[]).includes(x))
    .map((action) => ({ action, icon: ORDER_ICONS[action], danger: action === 'cancel' || action === 'reset-payment', disabledWhy: why[action] }));
}

/** The late-apply refusals the console words (platform.billing.orders.why.late.*). */
export const isLateApplyBlock = (x: unknown): x is SaasLateApplyBlock => (SAAS_LATE_APPLY_BLOCKS as readonly unknown[]).includes(x);

/**
 * The attempt timeline's line (platform.billing.orders.steps.*): `start` «بدء محاولة الدفع رقم n», a `result` with
 * init_payment's status or error code, `checking` (no answer in time), `reset`.
 */
export const attemptStatusKey = (status: string | null): string | null =>
  status && /^[a-z0-9_]{1,40}$/.test(status) ? `platform.billing.orders.statuses.${status}` : null;

/**
 * A billing event's outcome in words when it names a reconciliation finding (`missing_in_odoo` after a pull,
 * `<finding>` / `<finding>:fixed` from the nightly reconciliation): the reconciliation page's own words
 * (platform.billing.reconcile.kinds / orderKinds), the document's kind first. Other outcomes are technical codes, shown
 * as they are.
 */
export function eventOutcomeText(outcome: string, doc: 'invoice' | 'order'): { key: string; fixed: boolean } | null {
  const m = /^([a-z_]+)(:fixed)?$/.exec(outcome);
  const code = m?.[1] ?? '';
  const inInvoice = (SAAS_RECONCILE_MISMATCHES as readonly string[]).includes(code);
  const inOrder = (SAAS_ORDER_RECONCILE_FINDINGS as readonly string[]).includes(code);
  if (!inInvoice && !inOrder) return null;
  const group = inOrder && (doc === 'order' || !inInvoice) ? 'orderKinds' : 'kinds';
  return { key: `platform.billing.reconcile.${group}.${code}`, fixed: !!m?.[2] };
}

/* ------------------------------------------------------------------ the billing.mode switch (cart payments, W2) */

/** Readiness for invoice → cart: `cart_api` and `cart_methods` (B4 refuses the switch while either fails). */
export function cartReadiness(r: SaasBillingReadiness | null): { known: boolean; ready: boolean; failed: ('cart_api' | 'cart_methods')[] } {
  if (!r) return { known: false, ready: false, failed: [] };
  const failed = (['cart_api', 'cart_methods'] as const).filter((k) => !r.items.find((i) => i.key === k)?.ok);
  return { known: true, ready: failed.length === 0, failed };
}

/**
 * Why a mode switch is refused: A1/B4's reasons and Phase 10's `addons` (cart → invoice while any subscription has
 * packs in force, paid ahead or chosen for its renewal — invoice mode could not bill them; `details.count`).
 */
export const MODE_SWITCH_REFUSALS = [...SAAS_MODE_SWITCH_REFUSALS, 'addons'] as const;
export type ModeSwitchRefusal = SaasModeSwitchRefusal | 'addons';

/** A refused mode switch (422 mode_switch_refused): why, the readiness items it names, how many it counted. */
export function modeSwitchRefusal(err: unknown): { why: ModeSwitchRefusal; failed: ReadinessKey[]; count: number | null } | null {
  const body = ((err as { error?: unknown } | null)?.error ?? null) as Partial<ApiError> | null;
  if (body?.code !== SAAS_MODE_SWITCH_ERROR) return null;
  const why = body.details?.['why'];
  if (!(MODE_SWITCH_REFUSALS as readonly unknown[]).includes(why)) return null;
  const f = body.details?.['failed'];
  const c = body.details?.['count'];
  return { why: why as ModeSwitchRefusal, failed: Array.isArray(f) ? f.filter(isReadinessKey) : [], count: typeof c === 'number' ? c : null };
}

/**
 * The most a credit note may take (gross): Odoo's total, else the list price — on an OPEN invoice with money received
 * (`received` = Σ its payments), only the residual (B1 refuses more and credits the residual by default, R1-F7: a
 * credit beyond it would settle the invoice with the money and the credit note together).
 */
export const creditCeiling = (inv: Pick<SaasInvoiceAdminDto, 'amountTotal' | 'amountGross'> & Partial<Pick<SaasInvoiceAdminDto, 'state' | 'amountResidual'>>, received = 0): number =>
  creditCapped(inv, received) ? Math.max(0, inv.amountResidual ?? (inv.amountTotal ?? inv.amountGross) - received) : inv.amountTotal ?? inv.amountGross;

/** The credit is capped at the residual: an open invoice with money received. */
export const creditCapped = (inv: Partial<Pick<SaasInvoiceAdminDto, 'state'>>, received: number): boolean => inv.state === 'open' && received > 0;

/** A credit amount typed in the dialog: positive, at most two decimals, at most the ceiling; null = the default (all). */
export function creditAmountError(amount: number | null, ceiling: number): 'positive' | 'decimals' | 'ceiling' | null {
  if (amount === null) return null;
  if (!(amount > 0)) return 'positive';
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return 'decimals';
  if (amount > ceiling + 1e-9) return 'ceiling';
  return null;
}

/* ------------------------------------------------------------------ reports */

/** `YYYY-MM` shifted by n months. */
export function shiftMonth(m: string, n: number): string {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const t = y * 12 + (mo - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** The revenue report's default: the 12 Cairo months ending with this one (B1's default too). */
export function defaultRevenueRange(today: string): { from: string; to: string } {
  const to = today.slice(0, 7);
  return { from: shiftMonth(to, -11), to };
}

/** The share of a month's collected money in the period's best month (the row's bar), 0–100. */
export function barPct(row: Pick<SaasRevenueRow, 'collectedGross'>, rows: readonly Pick<SaasRevenueRow, 'collectedGross'>[]): number {
  const max = Math.max(0, ...rows.map((r) => r.collectedGross));
  return max > 0 ? Math.round((row.collectedGross / max) * 100) : 0;
}

/** AR aging buckets: older money owed is a stronger signal. */
export const AGING_TONE: Record<SaasAgingBucket, 'ok' | 'info' | 'warn' | 'bad'> = {
  current: 'ok', '1_30': 'info', '31_60': 'warn', '61_90': 'bad', '90_plus': 'bad',
};

/** The day before `asOf` and so on: an aging as of a past day (the date input's max is today). */
export const yesterday = (today: string): string => addDays(today, -1);

/* ------------------------------------------------------------------ readiness «جاهزية الفوترة» */

/** A readiness item's key: Phase 2's and the cart's, and Phase 10's three (B1 appends them in its merge). */
export type ReadinessKey = SaasReadinessKey | SaasReadinessKeyP10;
/** Every readiness key in display order (Phase 10's after the others; a key B1 already appended is not repeated). */
export const READINESS_KEYS: readonly ReadinessKey[] = [...new Set<ReadinessKey>([...SAAS_READINESS_KEYS, ...SAAS_READINESS_KEYS_P10])];

export interface ReadinessRow {
  key: ReadinessKey;
  /** ok = passes; fail = a required item that does not; info = an informative item that does not yet */
  status: 'ok' | 'fail' | 'info';
  required: boolean;
  detail: string | null;
  /** a console page that fixes it (TOTP → «التحقق بخطوتين», prices → «الباقات والأسعار») */
  link: string | null;
  /** the detail is a timestamp (the ping, the last callback): shown as a date and time */
  detailAt: string | null;
}

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Where an item is fixed in the console (A4's /security; the plans page — Phase 10: every price's own product code,
 * the add-ons' prices, both on «الباقات والأسعار»); the rest is Odoo's or the server's.
 */
export const READINESS_LINKS: Partial<Record<ReadinessKey, string>> = { totp_enrolled: '/security', prices_set: '/plans', product_codes: '/plans', addon_prices_set: '/plans' };

/** The checklist in the shared key order (unknown keys from a newer API at the end). */
export function readinessRows(r: SaasBillingReadiness): ReadinessRow[] {
  const rank = (k: string) => {
    const i = (READINESS_KEYS as readonly string[]).indexOf(k);
    return i < 0 ? READINESS_KEYS.length : i;
  };
  return [...r.items].sort((a, b) => rank(a.key) - rank(b.key)).map((i) => ({
    key: i.key, required: i.required, link: i.ok ? null : (READINESS_LINKS[i.key] ?? null),
    detail: i.detail && ISO_TS.test(i.detail) ? null : i.detail, detailAt: i.detail && ISO_TS.test(i.detail) ? i.detail : null,
    status: i.ok ? 'ok' : i.required ? 'fail' : 'info',
  }));
}

/** The required items that fail (what keeps billing from being switched on in production). */
export const readinessBlockers = (r: SaasBillingReadiness): SaasReadinessKey[] => r.items.filter((i) => i.required && !i.ok).map((i) => i.key);

/** Known readiness keys (a 422 readiness_failed lists them in details.failed). */
export const isReadinessKey = (k: unknown): k is ReadinessKey => (READINESS_KEYS as readonly unknown[]).includes(k);

/* ------------------------------------------------------------------ refusals */

const KNOWN: ReadonlySet<string> = new Set([
  'billing_reason_required', 'credit_amount_invalid', 'payment_pending', 'invoice_state_conflict', 'invoice_not_payable', 'no_pending_reference',
  'invoice_not_found', 'billing_unavailable', 'checkout_blocked', 'readiness_failed', 'owner_only', 'details_required', 'forbidden',
  // cart payments (W2): the order actions and the mode switch
  'order_not_found', 'order_state_conflict', 'payment_in_progress', SAAS_MODE_SWITCH_ERROR,
  // «إغلاق محليًا» refused (details.why)
  'invoice_close_refused',
]);

/**
 * The console's own text for a refusal of API.platform.billing.* / the `billing` setting (platform.billing.errors.*),
 * or null (the API's message is shown). `checkout_blocked` of an «إصدار فاتورة» names its block.
 */
export function billingAdminErrorKey(err: unknown): string | null {
  const body = ((err as { error?: unknown } | null)?.error ?? null) as Partial<ApiError> | null;
  const code = typeof body?.code === 'string' ? body.code : null;
  if (!code || !KNOWN.has(code)) return (err as { status?: number } | null)?.status === 0 ? 'platform.billing.errors.network' : null;
  if (code === 'checkout_blocked') {
    const b = body?.details?.['blockedBy'];
    return typeof b === 'string' ? `platform.billing.errors.blocked.${b}` : 'platform.billing.errors.checkout_blocked';
  }
  const why = body?.details?.['why'];
  if (code === 'invoice_state_conflict' && why === 'order_mirror') return 'platform.billing.errors.order_mirror';
  if (code === 'order_state_conflict' && isLateApplyBlock(why)) return `platform.billing.orders.why.late.${why}`;
  if (code === 'order_state_conflict' && why === 'no_attempt') return 'platform.billing.orders.why.noAttempt';
  if (code === 'invoice_close_refused') {
    return (SAAS_CLOSE_MISSING_REFUSALS as readonly unknown[]).includes(why) ? `platform.billing.errors.closeMissing.${why as string}` : 'platform.billing.errors.invoice_close_refused';
  }
  if (code === SAAS_MODE_SWITCH_ERROR) {
    return (SAAS_MODE_SWITCH_REFUSALS as readonly unknown[]).includes(why) ? `platform.settings.billing.mode.refused.${why as string}` : 'platform.billing.errors.billing_unavailable';
  }
  return `platform.billing.errors.${code}`;
}

/** The failing readiness items of a 422 readiness_failed (enabling billing in production), known keys only. */
export function readinessFailed(err: unknown): ReadinessKey[] {
  const body = ((err as { error?: unknown } | null)?.error ?? null) as Partial<ApiError> | null;
  if (body?.code !== 'readiness_failed') return [];
  const f = body.details?.['failed'];
  return Array.isArray(f) ? f.filter(isReadinessKey) : [];
}

/* ------------------------------------------------------------------ Phase 10: lines, kinds, cancel reasons */

/** A selection option list with `extra` appended where the shared list does not have it yet (B1 adds them in its merge). */
export const withOptions = (list: readonly SelectionOption[], extra: readonly SelectionOption[]): SelectionOption[] =>
  [...list, ...extra.filter((e) => !list.some((o) => o.value === e.value))];

/** The order / invoice kinds with Phase 10's `change` «تغيير الباقة» (a mid-period upgrade or packs added). */
export const KIND_OPTIONS_P10: readonly SelectionOption[] = [opt('change', 'ترقية أو إضافة مساحة', 'Upgrade or extra storage', 'info')];
/** The order cancel reasons with Phase 10's `repriced` (an unpaid change order whose day passed: its amount is stale). */
export const ORDER_CANCEL_OPTIONS_P10: readonly SelectionOption[] = [opt('repriced', 'تغيّر المبلغ بمرور اليوم', 'Repriced after its day', 'muted')];

/** What the lines table shows: the lines and whether they add up to the document's amount (they must: B1's invariant). */
export function linesView(lines: readonly SaasLineDto[] | null | undefined, amountGross: number): { lines: SaasLineDto[]; total: number; matches: boolean } | null {
  if (!lines?.length) return null;
  const sorted = [...lines].sort((a, b) => a.lineNo - b.lineNo);
  const total = saasLinesTotal(sorted);
  return { lines: sorted, total, matches: Math.round(total * 100) === Math.round(amountGross * 100) };
}
