/// <reference types="node" />
/**
 * The console's `ops-alert` display format (ops-alert-format.ts, alert-details.ts, dashboard-figures.ts alertSubjectText)
 * read with the real translation files (apps/web/public/i18n/{,platform/}<lang>.json): every kind the API raises has its
 * words; the subjects the API writes read as the dashboard card reads them (a finding and its number, a center, the
 * card plugin's setup, the environment switch, a billing op); the details are labelled rows, a known vocabulary in words;
 * every key the format can answer exists in both languages, and none says «Odoo».
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SAAS_BILLING_OP_KINDS, type L, type Lang } from '@ecms/shared';
import { displayWords, type DisplayRow, type DisplayText } from '../../../engine/display/display-text';
import { DISPLAY_FORMAT_LIST } from '../../display-formats';
import { KNOWN_ALERT_KINDS, alertSubjectLink } from '../dashboard/dashboard-figures';
import { ALERT_DETAIL_KEYS, alertDetailRows, detailLabelName } from './alert-details';
import { OPS_ALERT_FORMAT } from './ops-alert-format';

const WEB = new URL('../../../../../', import.meta.url); // apps/web/
const API_SRC = new URL('../api/src/', WEB);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, WEB), 'utf8')) as Record<string, unknown>;
const FILES: Record<Lang, Record<string, unknown>> = {
  ar: { ...json('public/i18n/ar.json'), platform: json('public/i18n/platform/ar.json') },
  en: { ...json('public/i18n/en.json'), platform: json('public/i18n/platform/en.json') },
};
const lookup = (lang: Lang, key: string): unknown => key.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], FILES[lang]);
const tr = (lang: Lang) => (key: string, params: Record<string, unknown> = {}) => {
  const v = lookup(lang, key);
  return typeof v === 'string' ? v.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, p: string) => String(params[p] ?? '')) : key;
};
/** what a cell shows: the words, then the reference; null = the raw value */
const shown = (t: DisplayText | null, lang: Lang = 'ar'): string | null => {
  const w = t ? displayWords(t, tr(lang), (l: L) => l[lang]) : null;
  return w === null ? null : t!.ref ? `${w} · ${t!.ref}` : w;
};
const kind = (k: string, lang: Lang = 'ar') => shown(OPS_ALERT_FORMAT.text!['kind']!(k, {}), lang);
const subject = (s: string, k: string, details: Record<string, unknown> = {}, lang: Lang = 'ar') =>
  shown(OPS_ALERT_FORMAT.text!['subject']!(s, { kind: k, subject: s, details }), lang);
const rows = (details: Record<string, unknown>, k: string, s = '', lang: Lang = 'ar') =>
  (OPS_ALERT_FORMAT.rows!['details']!(details, { kind: k, subject: s, details }) as DisplayRow[])
    .map((r) => [r.label ? shown(r.label, lang) : r.key, (r.words && shown(r.words, lang)) ?? r.value]);

/** OPS_ALERT_KINDS of apps/api/src/platform/ops-alerts.ts (the kinds the API raises). */
function apiKinds(): string[] {
  const src = readFileSync(new URL('platform/ops-alerts.ts', API_SRC), 'utf8');
  const list = /export const OPS_ALERT_KINDS = \[([\s\S]*?)\] as const;/.exec(src)![1]!;
  return [...list.replace(/\/\/.*$/gm, '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

/** Every key of a `details: { … }` object literal of a raiseOpsAlert({ … }) call in apps/api/src (nested keys dotted). */
function apiDetailKeys(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) {
        const sf = ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true);
        const keys = (o: ts.ObjectLiteralExpression, prefix: string) => {
          for (const prop of o.properties) {
            const n = (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) && ts.isIdentifier(prop.name) ? prop.name.text : null;
            if (!n) continue;
            const init = ts.isPropertyAssignment(prop) ? prop.initializer : null;
            if (init && ts.isObjectLiteralExpression(init)) keys(init, `${prefix}${n}.`);
            else out.add(`${prefix}${n}`);
          }
        };
        const visit = (n: ts.Node): void => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'raiseOpsAlert' && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
            for (const prop of n.arguments[0].properties) {
              if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'details' && ts.isObjectLiteralExpression(prop.initializer)) keys(prop.initializer, '');
            }
          }
          ts.forEachChild(n, visit);
        };
        visit(sf);
      }
    }
  };
  walk(new URL('.', API_SRC).pathname);
  return out;
}

describe('the ops-alert display format: the console list and record read like the dashboard card', () => {
  it('is registered for the ops-alert model, with the platform scope', () => {
    expect(DISPLAY_FORMAT_LIST.filter((f) => f.model === 'ops-alert')).toEqual([OPS_ALERT_FORMAT]);
    expect(OPS_ALERT_FORMAT.scope).toBe('platform');
  });

  it('every kind the API raises reads in words, in both languages', () => {
    const kinds = apiKinds();
    expect(kinds.length).toBeGreaterThan(15);
    for (const k of kinds) {
      expect(KNOWN_ALERT_KINDS.has(k), k).toBe(true);
      for (const lang of ['ar', 'en'] as const) expect(kind(k, lang), `${lang}: ${k}`).toMatch(/\S/);
    }
    expect(kind('billing_card_setup')).toBe('تعذّر بدء الدفع بالبطاقة');
    expect(kind('billing_reconcile', 'en')).toBe('A billing reconciliation finding');
    expect(kind('a_later_kind')).toBeNull(); // shown as it is
  });

  it('the subjects the API writes: before (the code) → after (the words)', () => {
    const cases: [string, string, Record<string, unknown>, string, string][] = [
      // [subject, kind, details, Arabic, English]
      ['missing_in_odoo:SUB-2026-000004', 'billing_reconcile', { ecmsState: 'open' }, 'غير موجودة في mediafish · SUB-2026-000004', 'Missing in mediafish · SUB-2026-000004'],
      ['missing_in_odoo:ORD-2026-000001', 'billing_reconcile', { ecmsState: 'awaiting_payment', order: true }, 'غير موجود في mediafish · ORD-2026-000001', 'Missing in mediafish · ORD-2026-000001'],
      ['order_open_unknown:ord_7f', 'billing_reconcile', { other: true }, 'طلب مفتوح آخر في mediafish لا يعرفه ECMS · ord_7f', 'Another open order in mediafish that ECMS does not know · ord_7f'],
      ['odoo:timeout', 'otp_failure_rate', {}, '', ''],
      ['odoo:brand_new_code', 'otp_failure_rate', {}, 'خطأ من mediafish · brand_new_code', 'A mediafish error · brand_new_code'],
      ['plugin_url', 'billing_card_setup', { order: 'ORD-2026-000001' }, 'رابط صفحة الدفع من mediafish خارج النطاقات المسموح بها', 'mediafish answered a payment page outside the allowed hosts'],
      ['return_url', 'billing_card_setup', {}, 'رفض mediafish رابط العودة إلى صفحة البطاقة', "mediafish refused the card page's return URL"],
      ['test->production', 'billing_env_switch', {}, 'من البيئة التجريبية إلى البيئة الفعلية', 'From the test to the production environment'],
      ['create_invoice:SUB-2026-000009', 'billing_op_dead', {}, 'إصدار الفاتورة · SUB-2026-000009', 'Invoice creation · SUB-2026-000009'],
      ['billing_addon', 'billing_paused', {}, 'وحدة الفوترة غير مثبتة في mediafish', 'The mediafish billing add-on is not installed'],
      ['invalid_credentials', 'billing_paused', {}, '', ''],
      ['invalid_signature', 'billing_callback_forged', {}, 'توقيع غير صحيح', 'Invalid signature'],
      ['tenant:12', 'billing_card_abuse', {}, 'المركز رقم 12', 'Center #12'],
      ['t:9', 'site_payload_full', {}, 'المركز رقم 9', 'Center #9'],
      ['invoice:31', 'billing_refund_manual', {}, 'الفاتورة رقم 31', 'Invoice #31'],
      ['portal_login:t5', 'otp_budget', {}, 'رموز دخول البوابة في المركز رقم 5', 'Portal sign-in codes, center #5'],
      ['signup:ip_share', 'otp_budget', {}, 'رموز التسجيل الذاتي: حصة عنوان IP واحد', '', ],
    ];
    for (const [s, k, d, ar, en] of cases) {
      const a = subject(s, k, d, 'ar');
      const e = subject(s, k, d, 'en');
      expect(a, `${k} ${s}`).not.toBeNull();
      expect(e, `${k} ${s} (en)`).not.toBeNull();
      if (ar) expect(a, `${k} ${s}`).toBe(ar);
      if (en) expect(e, `${k} ${s} (en)`).toBe(en);
      // never the code it came from
      expect(a!.includes(s) && !s.includes('-2026-'), `${k} ${s}: the code itself`).toBe(false);
    }
    // the billing system's own error codes read as the integrations page reads them
    expect(subject('odoo:timeout', 'otp_failure_rate')).toBe(shown({ key: 'platform.settings.odoo.errors.timeout' }));
    expect(subject('invalid_credentials', 'billing_paused')).toBe(shown({ key: 'platform.settings.odoo.errors.invalid_credentials' }));
    // a slug or a document number stays as it is (the engine shows it left to right)
    expect(subject('alpha-center', 'reserved_slug_collision')).toBeNull();
    expect(subject('SUB-2026-000004', 'billing_overpaid')).toBeNull();
  });

  it('a center the subject names links to its page', () => {
    expect(alertSubjectLink({ kind: 'billing_card_abuse', subject: 'tenant:12' })).toEqual({ link: '/m/tenant/12', query: null });
    expect(alertSubjectLink({ kind: 'otp_budget', subject: 'portal_login:t5:ip_share' })).toEqual({ link: '/m/tenant/5', query: null });
    expect(alertSubjectLink({ kind: 'billing_reconcile', subject: 'missing_in_odoo:SUB-2026-000004' })).toBeNull();
  });

  it('the details are labelled rows: before (the JSON keys) → after (labels; a known vocabulary in words)', () => {
    expect(rows({ ecmsState: 'open', odooState: null, odooPaymentState: 'not_paid', expectedGross: 1140, amountTotal: null }, 'billing_reconcile', 'missing_in_odoo:SUB-2026-000004')).toEqual([
      ['الحالة في ECMS', 'مستحقة'], ['الحالة في mediafish', '—'], ['حالة السداد في mediafish', 'not_paid'], ['المبلغ المتوقع', '1140'], ['الإجمالي في mediafish', '—'],
    ]);
    // an order's states, the order flag, an environment, a boolean
    expect(rows({ ecmsState: 'awaiting_payment', order: true, environment: 'production', fixed: false }, 'billing_reconcile', 'missing_in_odoo:ORD-2026-000001')).toEqual([
      ['الحالة في ECMS', 'بانتظار الدفع'], ['طلب اشتراك', 'نعم'], ['البيئة', 'الفعلية'], ['تم التصحيح', 'لا'],
    ]);
    expect(rows({ order: 'ORD-2026-000001' }, 'billing_card_setup', 'plugin_url', 'en')).toEqual([['Order', 'ORD-2026-000001']]);
    // a lifecycle move in the subscription's words; an OTP purpose; a billing op; an error code
    expect(rows({ from: 'trialing', to: 'read_only' }, 'shadow_transition', 't:9')).toEqual([['من', 'فترة تجريبية'], ['إلى', 'للقراءة فقط']]);
    expect(rows({ code: 504, error: 'timeout', purpose: 'signup' }, 'otp_failure_rate', 'odoo:timeout')).toEqual([
      ['رمز الخطأ', '504'], ['الخطأ', shown({ key: 'platform.settings.odoo.errors.timeout' })], ['الغرض', 'رموز التسجيل الذاتي'],
    ]);
    expect(rows({ op: 'pull_invoice', invoiceId: 41 }, 'billing_paused', 'payment_sink_missing', 'en')).toEqual([['Operation', 'Invoice refresh from mediafish'], ['Invoice ID', '41']]);
    // nested values flattened; a key without a label stays as it is (left to right)
    expect(rows({ slug: 'alpha', waiting: { courses: 3, teachers: 0 }, brandNew: 'x' }, 'site_payload_full', 't:9')).toEqual([
      ['المعرّف', 'alpha'], ['مجموعات لم تظهر بعد', '3'], ['مدرسون لم يظهروا بعد', '0'], ['brandNew', 'x'],
    ]);
    expect(alertDetailRows(null)).toEqual([]);
    expect(alertDetailRows(['x'])).toEqual([]);
  });

  it('every details key the API writes has its label', () => {
    const written = apiDetailKeys();
    expect(written.size).toBeGreaterThan(40);
    expect([...written].filter((k) => !ALERT_DETAIL_KEYS.includes(k)).sort()).toEqual([]);
  });

  it('every key the format can answer exists in both languages, and none says Odoo', () => {
    const keys = [
      ...[...KNOWN_ALERT_KINDS].map((k) => `platform.alerts.kinds.${k}`),
      ...['center', 'subjects.odoo', 'subjects.platform', 'subjects.page', 'subjects.post', 'subjects.invoiceId', 'subjects.orderOpenUnknown',
        'subjects.pause.billing_addon', 'subjects.pause.payment_sink_missing', 'subjects.cardSetup.return_url', 'subjects.cardSetup.plugin_url',
        'subjects.invalidSignature', 'subjects.envSwitch', 'subjects.ipShare', 'subjects.portalCenter', 'env.test', 'env.production',
        ...['signup', 'find_center', 'portal_login', 'password_reset', 'app_find_center'].map((p) => `purposes.${p}`),
        ...SAAS_BILLING_OP_KINDS.map((op) => `ops.${op}`),
        ...[...ALERT_DETAIL_KEYS.map(detailLabelName), 'isOrder'].map((k) => `details.${k}`)].map((k) => `platform.alerts.${k}`),
      'common.yes', 'common.no',
    ];
    for (const lang of ['ar', 'en'] as const) {
      for (const k of keys) {
        const v = lookup(lang, k);
        expect(v, `${lang}: ${k}`).toEqual(expect.stringMatching(/\S/));
        expect(String(v), `${lang}: ${k}`).not.toMatch(/odoo/i);
      }
    }
  });
});
