/**
 * An ops alert's `details` (jsonb, no personal data: apps/api/src/platform/ops-alerts.ts raiseOpsAlert) as labelled rows
 * (platform.alerts.details.*): every key the API writes has its label; a value from a known vocabulary reads in words
 * (yes / no, a billing environment, an OTP purpose, a billing op, an error code, a subscription / invoice / order
 * state); anything else shows as it is, left to right. Nested values are flattened with dotted keys. Pure; tested.
 */
import {
  SAAS_INVOICE_STATE_OPTIONS, SAAS_ORDER_NUMBER_RE, SAAS_ORDER_STATE_OPTIONS, SUBSCRIPTION_STATE_OPTIONS, type SelectionOption,
} from '@ecms/shared';
import type { DisplayRow, DisplayText } from '../../../engine/display/display-text';
import { billingEnvText, billingOpText } from '../dashboard/dashboard-figures';
import { odooCodeKey } from '../settings/odoo-checklist';

/**
 * The keys the API writes (every raiseOpsAlert call) → their label's key under platform.alerts.details (a nested key's
 * dots become camel case: `waiting.courses` → waitingCourses).
 */
export const ALERT_DETAIL_KEYS: readonly string[] = [
  'slug', 'consoleHost', 'epoch', 'error', 'reason', 'writesOnly', 'environment', 'op', 'call', 'invoiceId', 'amount', 'other', 'ecmsState',
  'order', 'opId', 'attempts', 'from', 'to', 'code', 'purpose', 'waiting.courses', 'waiting.teachers', 'day', 'share', 'used', 'budget',
  'exhausted', 'alertAtPct', 'failed', 'total', 'window', 'lastHour', 'cancelledInvoices', 'cancelledOrders', 'failedOps', 'odooState',
  'odooPaymentState', 'expectedGross', 'priceGross', 'amountTotal', 'ecms', 'odoo', 'overpaid', 'fixed', 'why', 'received', 'credited', 'at',
  'dryRun', 'paymentState', 'booked', 'cancelReason', 'invoice', 'paidAfterCancel', 'declines', 'forged', 'kind', 'periodStart', 'periodEnd',
  'mediaId', 'bytes', 'reserved', 'limit', 'since', 'newest',
];
const KNOWN = new Set(ALERT_DETAIL_KEYS);
/** the label's key name of a detail key */
export const detailLabelName = (key: string): string => key.replace(/\.([a-z])/g, (_, c: string) => c.toUpperCase());

const MAX_ROWS = 40;
const OTP_PURPOSES: ReadonlySet<string> = new Set(['signup', 'find_center', 'portal_login', 'password_reset', 'app_find_center', 'center_reset']);

const optionText = (options: readonly SelectionOption[], v: unknown): DisplayText | null => {
  const o = typeof v === 'string' ? options.find((x) => x.value === v) : undefined;
  return o ? { label: o.label } : null;
};

/** A value's words, by its key (and, for a state, by what the alert is about: an order or an invoice). */
function valueWords(key: string, v: unknown, kind: string, order: boolean): DisplayText | null {
  if (typeof v === 'boolean') return { key: v ? 'common.yes' : 'common.no' };
  switch (key) {
    case 'environment': case 'ecms': case 'odoo': return billingEnvText(v);
    case 'purpose': return typeof v === 'string' && OTP_PURPOSES.has(v) ? { key: `platform.alerts.purposes.${v}` } : null;
    case 'op': return billingOpText(v);
    case 'error': case 'reason': case 'code': {
      const k = typeof v === 'string' ? odooCodeKey(v) : null;
      return k ? { key: k } : null;
    }
    // a lifecycle move (shadow_transition): subscription states
    case 'from': case 'to': return kind === 'shadow_transition' ? optionText(SUBSCRIPTION_STATE_OPTIONS, v) : null;
    case 'ecmsState': return optionText(order ? SAAS_ORDER_STATE_OPTIONS : SAAS_INVOICE_STATE_OPTIONS, v);
  }
  return null;
}

const asText = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** The rows of an alert's details (`kind` and `subject` say what the alert is about). */
export function alertDetailRows(details: unknown, kind = '', subject = ''): DisplayRow[] {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];
  const d = details as Record<string, unknown>;
  // an order's states read in the orders' words (`order: true`, or an ORD-… subject / number)
  const order = d['order'] === true || SAAS_ORDER_NUMBER_RE.test(subject.split(':').at(-1) ?? '') || (typeof d['order'] === 'string' && SAAS_ORDER_NUMBER_RE.test(d['order']));
  const out: DisplayRow[] = [];
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (out.length >= MAX_ROWS) return;
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) {
        walk(v as Record<string, unknown>, key);
        continue;
      }
      // `order: true` says the document is an order; a string `order` is its number
      const name = key === 'order' && typeof v === 'boolean' ? 'isOrder' : detailLabelName(key);
      out.push({
        key, value: asText(v),
        label: KNOWN.has(key) ? { key: `platform.alerts.details.${name}` } : null,
        words: v === null || v === undefined ? null : valueWords(key, v, kind, order),
      });
    }
  };
  walk(d, '');
  return out;
}
