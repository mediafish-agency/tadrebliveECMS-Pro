/// <reference types="node" />
/**
 * A center's «منطقة الخطر» (wipe-view.ts; wipe-panel.ts, wipe.dialog.ts; center-wipe.ts): only `tenant:wipe` (the
 * platform owner) is offered «إعادة تهيئة» / «حذف المركز», and only what the status allows with no job running; the reason
 * is 2–500 characters (trimmed); the typed slug must be the center's exactly; a live payment reference blocks a delete;
 * the panel polls while the newest job runs and tells the page when it ends; the steps, counts and safety-copy line; the
 * API's refusals. Every text the panel and the dialog use exists in Arabic and English and none says «Odoo».
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PLATFORM_ROLE_PERMS, TENANT_WIPE_PLAN, TENANT_WIPE_REASON_MAX, hasPerm, type Lang, type TenantWipeDto, type TenantWipePreview,
} from '@ecms/shared';
import { WIPE_PERM, countRows, dumpLine, isLive, jobEnded, jobSteps, previewWarnings, shouldPoll, sizeText, slugMatches, wipeKinds, wipeReason, wipeRefusal } from './wipe-view';

const WEB = new URL('../../../../../', import.meta.url); // apps/web/
const json = (path: string) => JSON.parse(readFileSync(new URL(path, WEB), 'utf8')) as Record<string, unknown>;
const FILES: Record<Lang, Record<string, unknown>> = { ar: json('public/i18n/platform/ar.json'), en: json('public/i18n/platform/en.json') };
const lookup = (lang: Lang, key: string): unknown => key.replace(/^platform\./, '').split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], FILES[lang]);

const PREVIEW: TenantWipePreview = {
  tenantId: 5, slug: 'nour', status: 'active', counts: { students: 12, groups: 3, staff: 2, payments: 40, lessons: 0, videos: 1 },
  sitePublished: false, whatsappConnected: false,
  billing: { subscriptionState: 'active', billingMode: 'invoice', liveOffer: null, paymentPending: false, invoices: 4 },
  canReset: true, canDelete: true, live: null, archived: null,
};

const job = (o: Partial<TenantWipeDto> = {}): TenantWipeDto => ({
  id: 9, tenantId: 5, kind: 'reset', actor: 'admin:1', reason: 'تجربة', state: 'running', step: 'dump', steps: [], counts: {},
  dumpFile: null, dumpBytes: null, dumpExpiresAt: null, dumpDeletedAt: null, error: null, resumable: false,
  createdAt: '2026-10-27T10:00:00Z', updatedAt: '2026-10-27T10:00:05Z', finishedAt: null, ...o,
});

/** the console role's permission check (platform-perms.ts) */
const roleCan = (role: keyof typeof PLATFORM_ROLE_PERMS) => (perm: string) => hasPerm(PLATFORM_ROLE_PERMS[role], perm);

describe('the danger zone: who and when', () => {
  it('only the platform owner (tenant:wipe, granted to no role) is offered anything', () => {
    expect(wipeKinds(PREVIEW, roleCan('owner'))).toEqual(['reset', 'delete']);
    for (const role of ['sales', 'support', 'accounting', 'content'] as const) expect(wipeKinds(PREVIEW, roleCan(role)), role).toEqual([]);
    expect(roleCan('support')('tenant:provision')).toBe(true); // support provisions, never wipes
    expect(roleCan('support')(WIPE_PERM)).toBe(false);
  });

  it('what the status allows (the preview decides), nothing while a job runs or before the preview', () => {
    const can = () => true;
    expect(wipeKinds({ ...PREVIEW, canReset: false }, can)).toEqual(['delete']);
    expect(wipeKinds({ ...PREVIEW, canDelete: false }, can)).toEqual(['reset']);
    expect(wipeKinds({ ...PREVIEW, live: job({ state: 'queued' }) }, can)).toEqual([]);
    expect(wipeKinds({ ...PREVIEW, live: job({ state: 'running' }) }, can)).toEqual([]);
    expect(wipeKinds({ ...PREVIEW, live: job({ state: 'failed', resumable: true }) }, can)).toEqual(['reset', 'delete']);
    expect(wipeKinds(null, can)).toEqual([]);
  });

  it('the reason: trimmed, 2 to 500 characters', () => {
    expect(wipeReason('  عميل طلب الحذف  ')).toBe('عميل طلب الحذف');
    expect(wipeReason('ok')).toBe('ok');
    for (const bad of ['', ' ', 'x', ' x ', null, undefined, 'x'.repeat(TENANT_WIPE_REASON_MAX + 1)]) expect(wipeReason(bad as string)).toBeNull();
    expect(wipeReason('x'.repeat(TENANT_WIPE_REASON_MAX))).toHaveLength(TENANT_WIPE_REASON_MAX);
  });

  it('the typed slug must be the center slug exactly (spaces around it ignored)', () => {
    expect(slugMatches('nour', 'nour')).toBe(true);
    expect(slugMatches('  nour ', 'nour')).toBe(true);
    for (const bad of ['Nour', 'nou', 'nour2', '', null]) expect(slugMatches(bad as string, 'nour')).toBe(false);
    expect(slugMatches('', '')).toBe(false);
  });

  it('the warnings: a published site, a connected WhatsApp; a delete names what it voids and what stays, and a live reference blocks it', () => {
    expect(previewWarnings(PREVIEW, 'reset')).toEqual([]);
    expect(previewWarnings({ ...PREVIEW, sitePublished: true, whatsappConnected: true, counts: null }, 'reset').map((w) => w.key)).toEqual(['noCounts', 'sitePublished', 'whatsapp']);
    expect(previewWarnings(PREVIEW, 'delete')).toEqual([{ key: 'billingKept' }]);
    expect(previewWarnings({ ...PREVIEW, billing: { ...PREVIEW.billing, liveOffer: { kind: 'invoice', number: 'INV-2026-000012' } } }, 'delete').map((w) => w.key)).toEqual(['voidInvoice', 'billingKept']);
    expect(previewWarnings({ ...PREVIEW, billing: { ...PREVIEW.billing, liveOffer: { kind: 'order', number: 'ORD-2026-000003' } } }, 'delete').map((w) => w.key)).toEqual(['voidOrder', 'billingKept']);
    const pending = previewWarnings({ ...PREVIEW, billing: { ...PREVIEW.billing, paymentPending: true, liveOffer: { kind: 'invoice', number: 'X' } } }, 'delete');
    expect(pending).toEqual([{ key: 'paymentPending', blocking: true }, { key: 'billingKept' }]);
    // a reset touches no billing at all
    expect(previewWarnings({ ...PREVIEW, billing: { ...PREVIEW.billing, paymentPending: true } }, 'reset')).toEqual([]);
  });

  it('the refusals the API explains (anything else is a toast)', () => {
    for (const code of ['wipe_confirm_mismatch', 'wipe_in_progress', 'tenant_bad_state', 'center_payment_pending', 'wipe_not_resumable', 'wipe_not_found']) {
      expect(wipeRefusal({ status: 409, error: { code } })).toBe(code);
    }
    expect(wipeRefusal({ status: 422, error: { code: 'validation' } })).toBeNull();
    expect(wipeRefusal(null)).toBeNull();
  });
});

describe('the job panel', () => {
  it('polls while the newest job is queued or running; tells the page once it ends', () => {
    expect(shouldPoll([job({ state: 'queued' })])).toBe(true);
    expect(shouldPoll([job({ state: 'running' }), job({ id: 1, state: 'done' })])).toBe(true);
    expect(shouldPoll([job({ state: 'done' })])).toBe(false);
    expect(shouldPoll([job({ state: 'failed' })])).toBe(false);
    expect(shouldPoll([])).toBe(false);
    expect(isLive(null)).toBe(false);
    expect(jobEnded(job({ state: 'running' }), job({ state: 'done' }))).toBe(true);
    expect(jobEnded(job({ state: 'running' }), job({ state: 'failed' }))).toBe(true);
    expect(jobEnded(job({ state: 'running' }), job({ state: 'running' }))).toBe(false);
    expect(jobEnded(job({ state: 'done' }), job({ state: 'done' }))).toBe(false);
    expect(jobEnded(null, job({ state: 'done' }))).toBe(false);
    expect(jobEnded(job({ id: 1, state: 'running' }), job({ id: 2, state: 'done' }))).toBe(false);
  });

  it('the steps: the API’s, else the plan of the kind, each labelled in both languages', () => {
    const planned = jobSteps(job({ kind: 'delete' }));
    expect(planned.map((s) => s.step)).toEqual([...TENANT_WIPE_PLAN.delete]);
    expect(planned.every((s) => s.state === 'pending' && s.label.ar && s.label.en)).toBe(true);
    const steps = jobSteps(job({ steps: [{ step: 'collect', state: 'done', at: '2026-10-27T10:00:01Z' }, { step: 'dump', state: 'running', at: null }] }));
    expect(steps.map((s) => [s.step, s.state])).toEqual([['collect', 'done'], ['dump', 'running']]);
    expect(steps[0]!.at).toBe('2026-10-27T10:00:01Z');
  });

  it('the counts in order, only those present; the safety copy kept until, deleted, or nothing yet', () => {
    expect(countRows({ files: 1200, students: 12, videos: 0 })).toEqual([{ key: 'students', n: 12 }, { key: 'videos', n: 0 }, { key: 'files', n: 1200 }]);
    expect(countRows(null)).toEqual([]);
    expect(dumpLine(job())).toBeNull();
    expect(dumpLine(job({ dumpFile: 'ecms_t_nour.w9.20261027T100000Z.dump', dumpExpiresAt: '2026-11-03T10:00:00Z' }))).toEqual({ kind: 'kept', until: '2026-11-03T10:00:00Z' });
    expect(dumpLine(job({ dumpFile: 'ecms_t_nour.w9.20261027T100000Z.dump', dumpExpiresAt: '2026-11-03T10:00:00Z', dumpDeletedAt: '2026-11-03T11:00:00Z' }))).toEqual({ kind: 'deleted' });
  });

  it('the safety copies’ size for /admin/health', () => {
    expect(sizeText(5 * 1024 ** 2, 'en')).toBe('5 MB');
    expect(sizeText(1.5 * 1024 ** 3, 'en')).toBe('1.5 GB');
    expect(sizeText(0, 'en')).toBe('0 MB');
    expect(sizeText(12 * 1024 ** 3, 'ar')).toContain('جيجابايت');
  });
});

describe('the texts', () => {
  const KEYS = [
    'wipe.title', 'wipe.hint', 'wipe.countsTitle', 'wipe.goesTitle', 'wipe.staysTitle', 'wipe.dump', 'wipe.reason', 'wipe.reasonHint', 'wipe.reasonRequired',
    'wipe.reasonLabel', 'wipe.irreversible', 'wipe.dumpUntil', 'wipe.dumpDeleted', 'wipe.failedAfterDrop', 'wipe.failedRestored', 'wipe.resume', 'wipe.resumed',
    'wipe.archived.title', 'wipe.archived.at', 'wipe.archived.kept', 'wipe.job.started',
    ...['reset', 'delete'].flatMap((k) => ['action', 'summary', 'title', 'lead', 'goes', 'stays', 'confirm', 'started'].map((f) => `wipe.${k}.${f}`)),
    ...['reset', 'delete'].flatMap((k) => [`wipe.job.${k}`, `wipe.kind.${k}`]),
    ...['queued', 'running', 'done', 'failed'].map((s) => `wipe.state.${s}`),
    ...['students', 'groups', 'staff', 'payments', 'lessons', 'videos', 'files'].map((c) => `wipe.counts.${c}`),
    ...['noCounts', 'sitePublished', 'whatsapp', 'paymentPending', 'voidInvoice', 'voidOrder', 'billingKept'].map((w) => `wipe.warn.${w}`),
    ...['title', 'hint', 'owner', 'on', 'off', 'console'].map((k) => `settings.centerReset.${k}`),
    ...['title', 'hint', 'none', 'kind', 'step', 'updated', 'stuck', 'dumps', 'noDumps'].map((k) => `health.wipes.${k}`),
  ];

  it('every text exists in Arabic and English; none says «Odoo»; the questions are questions', () => {
    for (const lang of ['ar', 'en'] as const) {
      for (const key of KEYS) {
        const v = lookup(lang, key);
        expect(typeof v === 'string' && v.length > 1, `${lang} ${key}`).toBe(true);
        expect(String(v), `${lang} ${key}`).not.toMatch(/odoo/i);
      }
    }
    expect(lookup('ar', 'wipe.reset.title')).toMatch(/^هل .*؟$/);
    expect(lookup('ar', 'wipe.delete.title')).toMatch(/^هل .*؟$/);
    expect(lookup('ar', 'wipe.title')).toBe('منطقة الخطر');
  });
});
