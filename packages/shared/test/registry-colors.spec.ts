import { describe, expect, it } from 'vitest';
import type { ModelDef } from '../src/model.js';
import { MODELS, PAYMENT_METHODS, PLAN_TYPES, PLATFORM_MODELS } from '../src/registry/index.js';

/**
 * Option colours are status signals (ok/warn/bad/info/muted → a coloured status dot). A selection that is a kind or a
 * category (plan type, payment method, grade stage, session kind, title, gender…) must not carry one: options without a
 * colour render as plain neutral chips (docs/DESIGN.md, status badge). A mark's rating «التقدير» (ممتاز … ضعيف) is a
 * signal too.
 */
const STATUS_FIELDS = new Set([
  'status', 'state', 'payStatus', 'effectiveStatus', 'rating', 'signupStage',
  // platform: a center's subscription state and access mode, an alert's severity (signals, not kinds)
  'subscriptionState', 'access', 'severity',
  // Phase 2: a subscription invoice's reconciliation with Odoo
  'reconcileStatus',
  // sales (sales.ts): a center's activation in its first days («بدأ العمل خلال 3 أيام» … «لم يبدأ العمل بعد»)
  'activation',
]);

const colouredFields = (models: Record<string, ModelDef>) =>
  Object.values(models).flatMap((m) =>
    Object.entries(m.fields)
      .filter(([, f]) => f.type === 'selection' && (f.options ?? []).some((o) => o.color))
      .map(([key]) => `${m.name}.${key}`),
  );

describe('registry selection colours', () => {
  it('only state/status fields carry option colours', () => {
    const coloured = [...colouredFields(MODELS), ...colouredFields(PLATFORM_MODELS)];
    expect(coloured.filter((k) => !STATUS_FIELDS.has(k.split('.')[1]!))).toEqual([]);
  });

  it('real states keep their colours', () => {
    const coloured = new Set([...colouredFields(MODELS), ...colouredFields(PLATFORM_MODELS)]);
    for (const k of ['student.status', 'group.state', 'enrollment.state', 'attendance.status', 'session.state', 'installment.payStatus', 'payment.state', 'tenant.status', 'saas-invoice.state']) {
      expect(coloured.has(k), k).toBe(true);
    }
  });

  it('plan types and payment methods are plain chips', () => {
    expect(PLAN_TYPES.filter((o) => o.color)).toEqual([]);
    expect(PAYMENT_METHODS.filter((o) => o.color)).toEqual([]);
  });

  it('a status field colours every option, so no state renders as a plain chip next to coloured ones', () => {
    for (const m of [...Object.values(MODELS), ...Object.values(PLATFORM_MODELS)]) {
      for (const [key, f] of Object.entries(m.fields)) {
        const opts = f.options ?? [];
        if (f.type !== 'selection' || !opts.some((o) => o.color)) continue;
        expect(opts.filter((o) => !o.color).map((o) => o.value), `${m.name}.${key}`).toEqual([]);
      }
    }
  });
});
