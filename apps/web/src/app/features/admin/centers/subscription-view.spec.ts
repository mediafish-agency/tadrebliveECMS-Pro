/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  NOTIF_KINDS, SAAS_INVOICE_KINDS, SUBSCRIPTION_EVENTS, platformPermsFor, type PlatformRole, type SaasConsolePlanState, type SaasSubscriptionDto, type SubscriptionState,
} from '@ecms/shared';
import {
  EVENT_REASONS, EVENT_REASON_KEYS, KNOWN_EVENT_KINDS, SYSTEM_NOTE_REASONS, actorOf, countdownTarget, daysLeft, eventIcon, eventReasonKey, forceStateTargets, graceStatus, overrideActions, overrideOfEvent, overridePerm,
  overrideRefusal, packRows, packsRemovedOf, storageMeter,
} from './subscription-view';

const sub = (over: Partial<SaasSubscriptionDto> = {}): SaasSubscriptionDto => ({
  id: 1, tenantId: 9, plan: { code: 'standard', name: { ar: 'الأساسية', en: 'Standard' }, billable: true }, billingMode: 'invoice', state: 'trialing',
  access: 'full', period: 'month', trialEndsAt: '2026-10-20', currentPeriodStart: null, currentPeriodEnd: null, graceEndsAt: null, readOnlyEndsAt: null,
  lockedEndsAt: null, cancelAtPeriodEnd: false, exemptUntil: null, payOfferedAt: null, version: 1, ...over,
});
const roleCan = (role: PlatformRole) => (perm: string) => {
  const perms = platformPermsFor(role);
  return perms.includes('*') || perms.includes(perm);
};
const actions = (s: SaasSubscriptionDto, role: PlatformRole) => overrideActions(s, roleCan(role)).map((a) => a.action);

describe('overrideActions: the override buttons of the «اشتراك المركز» panel (§4.6)', () => {
  it('owner and accounting get every override; support only extends trials; sales and content none', () => {
    const all = ['extend-trial', 'exempt', 'set-plan', 'set-founding', 'force-state', 'note'];
    expect(actions(sub(), 'owner')).toEqual(all);
    expect(actions(sub(), 'accounting')).toEqual(all);
    expect(actions(sub(), 'support')).toEqual(['extend-trial']);
    expect(actions(sub(), 'sales')).toEqual([]);
    expect(actions(sub(), 'content')).toEqual([]);
  });

  it('the permission of each action: extending a trial is subscription:extend_trial, the rest subscription:override', () => {
    expect(overridePerm('extend-trial')).toBe('subscription:extend_trial');
    for (const a of ['exempt', 'set-founding', 'set-plan', 'force-state', 'note'] as const) expect(overridePerm(a)).toBe('subscription:override');
  });

  it('a trial can be extended while it runs or after it ended unpaid (A1 restarts it); not once a paid period exists', () => {
    const why = (s: SaasSubscriptionDto) => overrideActions(s, () => true).find((a) => a.action === 'extend-trial')!.disabledWhy;
    expect(why(sub({ state: 'trialing' }))).toBeNull();
    expect(why(sub({ state: 'trialing', currentPeriodEnd: '2026-09-30' }))).toBeNull();
    // a trial that ended unpaid, whatever the restriction it reached (no paid period: no currentPeriodEnd)
    for (const state of ['past_due', 'read_only', 'locked', 'ended'] as const) expect(why(sub({ state }))).toBeNull();
    // a paid period exists, or the center is active / cancelled: A1 answers 409 not_a_trial
    expect(why(sub({ state: 'past_due', currentPeriodStart: '2026-09-01', currentPeriodEnd: '2026-09-30' }))).toBe('notTrial');
    expect(why(sub({ state: 'read_only', currentPeriodEnd: '2026-09-30' }))).toBe('notTrial');
    expect(why(sub({ state: 'active' }))).toBe('notTrial');
    expect(why(sub({ state: 'cancelled' }))).toBe('notTrial');
  });

  it('a founding (free) subscription: no trial, complimentary days, plan change or forced state — only founding off and notes', () => {
    const free = overrideActions(sub({ billingMode: 'free', state: 'active' }), () => true);
    const disabled = Object.fromEntries(free.map((a) => [a.action, a.disabledWhy]));
    expect(disabled).toEqual({ 'extend-trial': 'founding', exempt: 'founding', 'set-plan': 'founding', 'set-founding': null, 'force-state': 'founding', note: null });
  });

  it('every action has a Lucide icon', () => {
    for (const a of overrideActions(sub(), () => true)) expect(a.icon).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('forceStateTargets', () => {
  it('every other state; never the current one', () => {
    expect(forceStateTargets('trialing')).toEqual(['active', 'past_due', 'read_only', 'locked', 'cancelled', 'ended']);
    expect(forceStateTargets('locked')).not.toContain('locked');
  });
});

describe('daysLeft / countdownTarget', () => {
  it('whole Cairo days to the end date (inclusive end); negative once past; null without a date', () => {
    expect(daysLeft('2026-10-14', '2026-10-09')).toBe(5);
    expect(daysLeft('2026-10-09', '2026-10-09')).toBe(0);
    expect(daysLeft('2026-10-01', '2026-10-09')).toBe(-8);
    expect(daysLeft('2026-10-14T00:00:00+03:00', '2026-10-09')).toBe(5);
    expect(daysLeft(null, '2026-10-09')).toBeNull();
    expect(daysLeft('soon', '2026-10-09')).toBeNull();
  });

  it('the date each state counts down to; founding has no timer', () => {
    expect(countdownTarget(sub({ state: 'trialing' }))).toEqual({ key: 'trial', date: '2026-10-20' });
    expect(countdownTarget(sub({ state: 'past_due', graceEndsAt: '2026-10-23' }))).toEqual({ key: 'grace', date: '2026-10-23' });
    expect(countdownTarget(sub({ state: 'read_only', readOnlyEndsAt: '2026-10-30' }))).toEqual({ key: 'readOnly', date: '2026-10-30' });
    expect(countdownTarget(sub({ state: 'cancelled', readOnlyEndsAt: '2026-11-08' }))).toEqual({ key: 'readOnly', date: '2026-11-08' });
    expect(countdownTarget(sub({ state: 'locked', lockedEndsAt: '2026-12-01' }))).toEqual({ key: 'locked', date: '2026-12-01' });
    expect(countdownTarget(sub({ state: 'active', currentPeriodEnd: '2026-11-08' }))).toEqual({ key: 'period', date: '2026-11-08' });
    expect(countdownTarget(sub({ state: 'ended' }))).toBeNull();
    expect(countdownTarget(sub({ state: 'active', billingMode: 'free', currentPeriodEnd: '2026-11-08' }))).toBeNull();
    expect(countdownTarget(sub({ state: 'past_due', graceEndsAt: null }))).toBeNull();
  });
});

describe('the timeline', () => {
  it('actors: system, odoo, admin:<id>, owner:<id>; anything else is «other»', () => {
    expect(actorOf('system')).toEqual({ kind: 'system', id: null });
    expect(actorOf('odoo')).toEqual({ kind: 'odoo', id: null });
    expect(actorOf('admin:5')).toEqual({ kind: 'admin', id: 5 });
    expect(actorOf('owner:12')).toEqual({ kind: 'owner', id: 12 });
    expect(actorOf('admin:x')).toEqual({ kind: 'other', id: null });
    expect(actorOf('cron')).toEqual({ kind: 'other', id: null });
  });

  it('an admin_override event names its override; other kinds have their own icon or a dot', () => {
    expect(overrideOfEvent({ kind: 'admin_override', details: { action: 'extend-trial' } })).toBe('extend-trial');
    expect(overrideOfEvent({ kind: 'admin_override', details: { action: 'delete-everything' } })).toBeNull();
    expect(overrideOfEvent({ kind: 'note', details: { action: 'note' } })).toBeNull();
    expect(eventIcon({ kind: 'paid' })).toBe('banknote');
    expect(eventIcon({ kind: 'something_new' })).toBe('circle-dot');
  });
});

describe('overrideRefusal', () => {
  const refusal = (why: unknown, code = 'subscription_override_invalid') => ({ status: 409, error: { statusCode: 409, code, details: { action: 'force-state', why } } });

  it('reads the explained reason of a refused override (billing off first of all)', () => {
    expect(overrideRefusal(refusal('billing_off'))).toBe('billing_off');
    expect(overrideRefusal(refusal('same_state'))).toBe('same_state');
    expect(overrideRefusal(refusal('renewal_needs_price'))).toBe('renewal_needs_price');
  });

  it('billing ON (B3): a payment pending on the invoice the override would void; a plan change «at the renewal» to another plan', () => {
    expect(overrideRefusal(refusal('payment_pending'))).toBe('payment_pending');
    expect(overrideRefusal(refusal('renewal_same_plan'))).toBe('renewal_same_plan');
    expect(overrideRefusal(refusal('period_at_renewal'))).toBe('period_at_renewal');
  });

  it('Phase 10 review 2: a «now» move while the next period is paid; support past its trial cap', () => {
    expect(overrideRefusal(refusal('renewal_paid'))).toBe('renewal_paid');
    expect(overrideRefusal(refusal('trial_cap'))).toBe('trial_cap');
  });

  it('Phase 10 review 2: the packs a «now» move took to 0 (the timeline names how many; their words in both languages)', async () => {
    expect(packsRemovedOf({ action: 'set-plan', packsRemoved: { learning_storage_5gb: 2, promo: 1 } })).toBe(3);
    expect(packsRemovedOf({ action: 'set-plan' })).toBe(0);
    expect(packsRemovedOf({ packsRemoved: { a: 0, b: 'x', c: -1 } })).toBe(0);
    expect(packsRemovedOf(null)).toBe(0);
    const { readFileSync } = await import('node:fs');
    for (const lang of ['ar', 'en']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8')) as { subscription: { detail: Record<string, string> } };
      expect(texts.subscription.detail['packsRemoved'], lang).toContain('{{n}}');
    }
  });

  it('every explained refusal has its words in both languages (platform.subscription.refused.*)', async () => {
    const { OVERRIDE_REFUSALS } = await import('./subscription-view');
    const { readFileSync } = await import('node:fs');
    for (const lang of ['ar', 'en']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8')) as { subscription: { refused: Record<string, string> } };
      for (const why of OVERRIDE_REFUSALS) expect(texts.subscription.refused[why], `${lang} ${why}`).toBeTruthy();
    }
  });

  it('leaves other errors to the API message', () => {
    expect(overrideRefusal(refusal('something_new'))).toBeNull();
    expect(overrideRefusal(refusal('billing_off', 'plan_not_found'))).toBeNull();
    expect(overrideRefusal({ status: 500, error: null })).toBeNull();
    expect(overrideRefusal(null)).toBeNull();
  });
});

describe('eventReasonKey: the reasons the API writes itself read in the console\'s words', () => {
  const R = (r: string) => `platform.subscription.reasons.${r}`;
  const ev = (kind: string, actor: string, reason: string | null, fromState: SubscriptionState | null = null, details?: Record<string, unknown>) => ({ kind, actor, reason, fromState, details });
  it('the first event (whoever created the center), a lifecycle step and the 0002 founding backfill; anything else as written', () => {
    expect(eventReasonKey(ev('trial_started', 'admin:1', 'created'))).toBe(R('created'));
    expect(eventReasonKey(ev('state_changed', 'system', 'created'))).toBe(R('created'));
    expect(eventReasonKey(ev('state_changed', 'system', 'trial_end', 'trialing'))).toBe(R('trial_end'));
    expect(eventReasonKey(ev('shadow_transition', 'system', 'grace_end', 'past_due'))).toBe(R('grace_end'));
    expect(eventReasonKey(ev('backfill_founding', 'system', 'platform migration 0002: center created before the founding cutoff'))).toBe(R('backfill'));
    // a staff member's own words are never replaced, even when they look like a key
    expect(eventReasonKey(ev('admin_override', 'admin:3', 'created'))).toBeNull();
    expect(eventReasonKey(ev('note', 'admin:3', 'trial_end'))).toBeNull();
    expect(eventReasonKey(ev('note', 'admin:3', 'learning_grace', 'active', { action: 'note' }))).toBeNull();
    expect(eventReasonKey(ev('state_changed', 'system', 'something new', 'trialing'))).toBeNull();
    expect(eventReasonKey(ev('state_changed', 'system', null))).toBeNull();
    expect(eventReasonKey(ev('trial_started', 'system', 'created', 'trialing'))).toBeNull();
  });

  it('before → after: the codes the timeline showed as they are now read in words (paid, a document\'s kind, the owner\'s and the platform\'s notes, a reminder)', () => {
    expect(eventReasonKey(ev('state_changed', 'odoo', 'paid', 'past_due'))).toBe(R('paid'));
    for (const k of ['paid', 'period_extended', 'invoice_issued']) for (const d of SAAS_INVOICE_KINDS) expect(eventReasonKey(ev(k, 'odoo', d, 'active'))).toBe(R(d));
    for (const r of ['payment_started', 'renewal_choice', 'cancel_at_period_end', 'cancel_withdrawn', 'order_offered']) expect(eventReasonKey(ev('note', 'owner:7', r, 'active'))).toBe(R(r));
    expect(eventReasonKey(ev('note', 'admin:2', 'order_offered', 'active', { orderId: 4 }))).toBe(R('order_offered'));
    for (const r of ['plan_changed', 'addons_changed']) expect(eventReasonKey(ev('note', 'odoo', r, 'active'))).toBe(R(r));
    for (const r of ['learning_grace_ended', 'pay_offer_forgotten']) expect(eventReasonKey(ev('note', 'system', r, 'active'))).toBe(R(r));
    expect(eventReasonKey(ev('env_switch_cancel', 'system', 'env_switch', 'active'))).toBe(R('env_switch'));
    expect(eventReasonKey(ev('reminder_sent', 'system', 'subscription.paid', 'active'))).toBe('notif.k.subscription.paid.title');
    expect(eventReasonKey(ev('reminder_sent', 'system', 'subscription.not_a_kind', 'active'))).toBeNull();
  });
});

/* ------------------------------------------------------------------ every reason and kind the timeline can show has words */

const WEB = new URL('../../../../../', import.meta.url); // apps/web/
const API_SRC = new URL('../api/src/', WEB);
const texts = (lang: 'ar' | 'en') => ({
  ...(JSON.parse(readFileSync(new URL(`public/i18n/${lang}.json`, WEB), 'utf8')) as Record<string, unknown>),
  platform: JSON.parse(readFileSync(new URL(`public/i18n/platform/${lang}.json`, WEB), 'utf8')) as unknown,
});
const word = (o: unknown, key: string): unknown => key.split('.').reduce<unknown>((x, p) => (x as Record<string, unknown> | undefined)?.[p], o);

/**
 * Every `writeEvent(tx, s, { kind, reason, … })` of apps/api/src: the kinds and reasons as written (string literals, both
 * sides of a conditional) or, for a value computed there, its expression's text.
 */
function apiEvents(): { file: string; kinds: string[]; reasons: string[]; reasonExpr: string | null }[] {
  const out: { file: string; kinds: string[]; reasons: string[]; reasonExpr: string | null }[] = [];
  const lits = (n: ts.Expression): string[] | null => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [n.text];
    if (ts.isParenthesizedExpression(n)) return lits(n.expression);
    if (ts.isConditionalExpression(n)) {
      const a = lits(n.whenTrue);
      const b = lits(n.whenFalse);
      return a && b ? [...a, ...b] : null;
    }
    return null;
  };
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) {
        const sf = ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true);
        const visit = (n: ts.Node): void => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'writeEvent' && n.arguments[2] && ts.isObjectLiteralExpression(n.arguments[2])) {
            let kinds: string[] = [];
            let reasons: string[] = [];
            let reasonExpr: string | null = null;
            for (const prop of n.arguments[2].properties) {
              if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
              if (prop.name.text === 'kind') kinds = lits(prop.initializer) ?? [`<${prop.initializer.getText(sf)}>`];
              if (prop.name.text === 'reason') {
                const l = lits(prop.initializer);
                if (l) reasons = l;
                else reasonExpr = prop.initializer.getText(sf);
              }
            }
            out.push({ file: p.slice(p.indexOf('apps/api/src/')), kinds, reasons, reasonExpr });
          }
          ts.forEachChild(n, visit);
        };
        visit(sf);
      }
    }
  };
  walk(API_SRC.pathname);
  return out;
}

describe('the timeline reads every event the API writes in words, in both languages', () => {
  /**
   * The reasons computed where the event is written, and what they are drawn from: a document's kind, the lifecycle's
   * event, a reminder's notification kind, the rollover's notes (plan-state.ts rolloverPending), the generic writer's
   * pass-through and a staff member's own words (an override's reason, never replaced).
   */
  const DRAWN: Record<string, readonly string[] | 'free' | 'reminder' | 'pass'> = {
    'f.kind': SAAS_INVOICE_KINDS, 'r.kind': SAAS_INVOICE_KINDS, event: SUBSCRIPTION_EVENTS, 'spec.kind': 'reminder',
    'e.reason': ['plan_changed', 'addons_changed'], 'e.reason ?? null': 'pass', 'body.reason': 'free',
  };

  it('every kind and every reason the API writes itself has its words (a new one fails here until it has them)', () => {
    const events = apiEvents();
    expect(events.length).toBeGreaterThan(20);
    for (const e of events) {
      // an override's reason is the staff member's own words (the console asks for it)
      if (e.kinds.length && e.kinds.every((k) => k === 'admin_override')) {
        expect(KNOWN_EVENT_KINDS.has('admin_override')).toBe(true);
        continue;
      }
      for (const k of e.kinds) {
        if (k.startsWith('<')) {
          expect(['<e.kind>'], `${e.file}: the kind ${k}`).toContain(k); // the generic writer passes an event through
          continue;
        }
        expect(KNOWN_EVENT_KINDS.has(k), `${e.file}: the kind ${k} has no icon / label`).toBe(true);
        for (const r of e.reasons) if (k !== 'admin_override' && !(k === 'note' && r === 'note')) expect(EVENT_REASONS[k] ?? [], `${e.file}: ${k} · ${r}`).toContain(r);
        if (e.reasonExpr) {
          const d = DRAWN[e.reasonExpr];
          expect(d, `${e.file}: ${k} · the reason «${e.reasonExpr}» is not mapped here`).toBeDefined();
          if (Array.isArray(d)) for (const r of d) expect(EVENT_REASONS[k] ?? [], `${e.file}: ${k} · ${r} (${e.reasonExpr})`).toContain(r);
          if (d === 'reminder') expect(k).toBe('reminder_sent');
        }
      }
    }
    // the migrations' own notes and the 0002 backfill (SQL, not writeEvent)
    expect(SYSTEM_NOTE_REASONS).toEqual(expect.arrayContaining(['plan_migrated', 'learning_grace']));
    expect(EVENT_REASON_KEYS).toContain('backfill');
  });

  it('every label exists in Arabic and English: the kinds, the reasons, each subscription reminder\'s notification title', () => {
    const reminders = Object.keys(NOTIF_KINDS).filter((k) => k.startsWith('subscription.'));
    expect(reminders.length).toBeGreaterThan(10);
    for (const lang of ['ar', 'en'] as const) {
      const t = texts(lang);
      for (const k of KNOWN_EVENT_KINDS) expect(word(t, `platform.subscription.events.${k}`), `${lang}: events.${k}`).toEqual(expect.stringMatching(/\S/));
      for (const r of EVENT_REASON_KEYS) expect(word(t, `platform.subscription.reasons.${r}`), `${lang}: reasons.${r}`).toEqual(expect.stringMatching(/\S/));
      for (const r of reminders) expect(word(t, `notif.k.${r}.title`), `${lang}: notif.k.${r}.title`).toEqual(expect.stringMatching(/\S/));
    }
  });
});

/* ------------------------------------------------------------------ Phase 10 (W2): the plan state and «استمرار التعلّم» */

const GiB = 1024 ** 3;
const planState = (p: Partial<SaasConsolePlanState> = {}): SaasConsolePlanState => ({
  entitlements: { learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null },
  learningGraceUntil: null, pendingPlan: null, nextPlan: null, addons: [], learningStorage: null, ...p,
});
const pack = (p: Partial<SaasConsolePlanState['addons'][number]> = {}): SaasConsolePlanState['addons'][number] => ({
  code: 'learning_storage_5gb', name: { ar: 'مساحة تعلّم إضافية 5 جيجابايت', en: 'Extra learning storage 5 GB' }, limitKey: 'learningStorageBytes', unitValue: 5 * GiB,
  quantity: 0, nextQuantity: null, pendingQuantity: null, pendingFrom: null, ...p,
});

describe('Phase 10: «استمرار التعلّم» (learning-grace) among the overrides', () => {
  it('offered (after «تغيير الباقة أو المدة») once the API answers the plan state; not before (an API without it has no route)', () => {
    expect(actions(sub({ planState: planState() }), 'owner')).toEqual(['extend-trial', 'exempt', 'set-plan', 'learning-grace', 'set-founding', 'force-state', 'note']);
    expect(actions(sub({ planState: planState() }), 'accounting')).toContain('learning-grace');
    expect(actions(sub({ planState: planState() }), 'support')).toEqual(['extend-trial']);
    expect(actions(sub(), 'owner')).not.toContain('learning-grace');
    expect(overridePerm('learning-grace')).toBe('subscription:override');
  });

  it('a founding center needs none (its plan includes «التعلّم»); a paying one may set or clear it whatever its plan', () => {
    const why = (s: SaasSubscriptionDto) => overrideActions(s, () => true).find((a) => a.action === 'learning-grace')!.disabledWhy;
    expect(why(sub({ billingMode: 'free', state: 'active', planState: planState() }))).toBe('founding');
    expect(why(sub({ state: 'active', planState: planState({ learningGraceUntil: '2026-11-30' }) }))).toBeNull();
    expect(why(sub({ state: 'active', planState: planState({ entitlements: { learning: true, video: true, source: { learning: 'plan', video: 'plan' }, graceUntil: null } }) }))).toBeNull();
  });

  it('its timeline event and the platform\'s own notes (migration 0018, the rollover) read in words; staff notes as written', () => {
    expect(overrideOfEvent({ kind: 'admin_override', details: { action: 'learning-grace', learningGraceUntil: '2026-12-31' } })).toBe('learning-grace');
    expect(eventIcon({ kind: 'note' })).toBe('sticky-note');
    for (const r of SYSTEM_NOTE_REASONS) expect(eventReasonKey({ kind: 'note', actor: 'system', reason: r, fromState: 'active' })).toBe(`platform.subscription.reasons.${r}`);
    expect(eventReasonKey({ kind: 'note', actor: 'admin:2', reason: 'learning_grace', fromState: 'active', details: { action: 'note' } })).toBeNull();
    expect(eventReasonKey({ kind: 'note', actor: 'system', reason: 'something_else', fromState: 'active' })).toBeNull();
  });
});

describe('Phase 10: the plan state of the panel', () => {
  it('the packs: in force, what the renewal bills (next ?? pending ?? quantity), paid ahead; empty rows are history', () => {
    const ps = planState({ addons: [
      pack({ quantity: 2 }),
      pack({ code: 'b', quantity: 2, nextQuantity: 0 }),
      pack({ code: 'c', quantity: 1, pendingQuantity: 3, pendingFrom: '2026-12-01' }),
      pack({ code: 'gone', quantity: 0, nextQuantity: null, pendingQuantity: 0 }),
    ] });
    expect(packRows(ps).map((r) => [r.code, r.quantity, r.renewal, r.pending, r.pendingFrom])).toEqual([
      ['learning_storage_5gb', 2, 2, null, null], ['b', 2, 0, null, null], ['c', 1, 3, 3, '2026-12-01'],
    ]);
    expect(packRows(null)).toEqual([]);
  });

  it('«يستمر التعلّم حتى»: running through its last day (inclusive), then ended; none without a date', () => {
    expect(graceStatus(planState({ learningGraceUntil: '2026-11-30' }), '2026-11-30')).toEqual({ key: 'running', date: '2026-11-30' });
    expect(graceStatus(planState({ learningGraceUntil: '2026-11-30' }), '2026-12-01')).toEqual({ key: 'ended', date: '2026-11-30' });
    expect(graceStatus(planState(), '2026-11-30')).toBeNull();
  });

  it('the learning storage meter: used of the limit (capped at 100 %), over when the packs left (nothing is deleted)', () => {
    const st = (usedBytes: number, limitBytes: number) => planState({ learningStorage: { usedBytes, limitBytes, baseBytes: 5 * GiB, addonBytes: limitBytes - 5 * GiB } });
    expect(storageMeter(st(2.5 * GiB, 10 * GiB))).toEqual({ pct: 25, over: false });
    expect(storageMeter(st(12 * GiB, 10 * GiB))).toEqual({ pct: 100, over: true });
    expect(storageMeter(planState())).toBeNull();
  });

  it('every text of the plan state and the grace dialog exists in both languages', async () => {
    const { readFileSync } = await import('node:fs');
    const get = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
    const keys = new Set<string>();
    for (const f of ['plan-state.ts', 'override.dialog.ts', 'subscription-panel.ts', 'create-center.page.html', 'create-center.page.ts']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      for (const m of src.matchAll(/'platform\.((?:subscription|create)\.[a-zA-Z0-9_.-]+)'/g)) if (!m[1]!.endsWith('.')) keys.add(m[1]!);
    }
    for (const k of ['plan', 'pending', 'grace', 'none']) keys.add(`subscription.planState.source.${k}`);
    for (const k of ['learning', 'video']) keys.add(`subscription.planState.ent.${k}`);
    for (const r of SYSTEM_NOTE_REASONS) keys.add(`subscription.reasons.${r}`);
    keys.add('subscription.actions.learning-grace').add('subscription.actions.learning-graceHint').add('subscription.refused.learning_grace_invalid')
      .add('subscription.refused.learning_grace_too_far').add('subscription.fields.graceTooFar');
    expect(keys.size).toBeGreaterThan(30);
    for (const lang of ['ar', 'en']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8')) as unknown;
      for (const k of keys) expect(typeof get(texts, k) === 'string' && (get(texts, k) as string).length > 0, `${lang}: platform.${k}`).toBe(true);
    }
  });
});
