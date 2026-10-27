/**
 * Pure pieces of a center's «منطقة الخطر» (center-wipe.ts; wipe-panel.ts, wipe.dialog.ts; wipe-view.spec.ts): who may
 * reset or delete a center and when, the reason and the typed slug the dialog asks for, the dialog's warnings, the job
 * panel's steps, counts and safety-dump line, when the panel polls, and the refusals the API explains.
 */
import { ltrNumber } from '@ecms/client/i18n/ltr-number';
import {
  TENANT_WIPE_ERRORS, TENANT_WIPE_PLAN, TENANT_WIPE_REASON_MAX, TENANT_WIPE_REASON_MIN, TENANT_WIPE_STEP_LABELS,
  type L, type Lang, type TenantWipeDto, type TenantWipeErrorCode, type TenantWipeKind, type TenantWipePreview, type TenantWipeStep, type TenantWipeStepState,
} from '@ecms/shared';

/** The console permission of «إعادة تهيئة» / «حذف المركز» / «استكمال» (granted to no role: the platform owner only). */
export const WIPE_PERM = 'tenant:wipe';

/** The reason as sent (trimmed), or null when it is outside TENANT_WIPE_REASON_MIN…MAX characters. */
export function wipeReason(raw: string | null | undefined): string | null {
  const r = (raw ?? '').trim();
  return r.length >= TENANT_WIPE_REASON_MIN && r.length <= TENANT_WIPE_REASON_MAX ? r : null;
}

/** The typed slug matches the center's exactly (ConfirmService's typeToConfirm rule: surrounding spaces ignored). */
export const slugMatches = (typed: string | null | undefined, slug: string): boolean => !!slug && (typed ?? '').trim() === slug;

/**
 * The actions the danger zone offers: none without `tenant:wipe` or while a job is live; else what the center's status
 * allows now (TenantWipePreview.canReset / canDelete, decided by the API).
 */
export function wipeKinds(preview: Pick<TenantWipePreview, 'canReset' | 'canDelete' | 'live'> | null, can: (perm: string) => boolean): TenantWipeKind[] {
  if (!preview || !can(WIPE_PERM) || isLive(preview.live)) return [];
  const out: TenantWipeKind[] = [];
  if (preview.canReset) out.push('reset');
  if (preview.canDelete) out.push('delete');
  return out;
}

/** A job that is still running (queued or running). */
export const isLive = (job: Pick<TenantWipeDto, 'state'> | null | undefined): boolean => job?.state === 'queued' || job?.state === 'running';

/** The panel keeps polling (every 2 s) while the newest job is live. */
export const shouldPoll = (jobs: readonly Pick<TenantWipeDto, 'state'>[]): boolean => isLive(jobs[0]);

/** A job that was live before and is not any more: the center page reloads (its status changed). */
export const jobEnded = (before: Pick<TenantWipeDto, 'id' | 'state'> | null | undefined, after: Pick<TenantWipeDto, 'id' | 'state'> | null | undefined): boolean =>
  !!before && isLive(before) && !!after && after.id === before.id && !isLive(after);

export interface WipeStepRow {
  step: TenantWipeStep;
  state: TenantWipeStepState;
  label: L;
  at: string | null;
}

/** The job's steps in order (the plan of its kind when the API sent none yet), each with its label. */
export function jobSteps(job: Pick<TenantWipeDto, 'kind' | 'steps'>): WipeStepRow[] {
  const known = new Map(job.steps.map((s) => [s.step, s]));
  const order = job.steps.length ? job.steps.map((s) => s.step) : TENANT_WIPE_PLAN[job.kind];
  return order.map((step) => ({ step, state: known.get(step)?.state ?? 'pending', at: known.get(step)?.at ?? null, label: TENANT_WIPE_STEP_LABELS[step] }));
}

/** The order the counts are listed in (the preview's and a job's; `files` = what the storage purge deleted). */
export const WIPE_COUNT_KEYS = ['students', 'groups', 'staff', 'payments', 'lessons', 'videos', 'files'] as const;
export type WipeCountKey = (typeof WIPE_COUNT_KEYS)[number];

/** `{key, n}` of the counts that are present (a job's counts are partial until the facts are read). */
export function countRows(counts: Partial<Record<WipeCountKey, number>> | null | undefined): { key: WipeCountKey; n: number }[] {
  if (!counts) return [];
  return WIPE_COUNT_KEYS.filter((k) => typeof counts[k] === 'number').map((k) => ({ key: k, n: counts[k]! }));
}

/** The safety dump's line: kept until a date, deleted, or nothing (no dump yet). */
export function dumpLine(job: Pick<TenantWipeDto, 'dumpFile' | 'dumpExpiresAt' | 'dumpDeletedAt'>): { kind: 'kept'; until: string } | { kind: 'deleted' } | null {
  if (!job.dumpFile) return null;
  if (job.dumpDeletedAt) return { kind: 'deleted' };
  return job.dumpExpiresAt ? { kind: 'kept', until: job.dumpExpiresAt } : null;
}

/** What the dialog warns about (i18n keys under platform.wipe.warn.*), in the order shown; `blocking` disables the action. */
export function previewWarnings(p: Pick<TenantWipePreview, 'sitePublished' | 'whatsappConnected' | 'billing' | 'counts'>, kind: TenantWipeKind): { key: string; blocking?: true }[] {
  const out: { key: string; blocking?: true }[] = [];
  if (!p.counts) out.push({ key: 'noCounts' });
  if (p.sitePublished) out.push({ key: 'sitePublished' });
  if (p.whatsappConnected) out.push({ key: 'whatsapp' });
  if (kind === 'delete') {
    if (p.billing.paymentPending) out.push({ key: 'paymentPending', blocking: true });
    else if (p.billing.liveOffer) out.push({ key: p.billing.liveOffer.kind === 'order' ? 'voidOrder' : 'voidInvoice' });
    out.push({ key: 'billingKept' });
  }
  return out;
}

/** The console's wipe refusal of a failed call (TENANT_WIPE_ERRORS), or null for anything else. */
export function wipeRefusal(e: unknown): TenantWipeErrorCode | null {
  const code = (e as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'string' && code in TENANT_WIPE_ERRORS ? (code as TenantWipeErrorCode) : null;
}

/** The safety copies' size for people (/admin/health): «1.2 جيجابايت» / «340 MB»; left to right in Arabic. */
export function sizeText(bytes: number, lang: Lang): string {
  const gb = Math.max(0, bytes) / 1024 ** 3;
  const mb = Math.max(0, bytes) / 1024 ** 2;
  const [n, unit] = gb >= 1 ? [gb, lang === 'ar' ? 'جيجابايت' : 'GB'] : [mb, lang === 'ar' ? 'ميجابايت' : 'MB'];
  const text = n >= 10 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1);
  return lang === 'ar' ? `${ltrNumber(text)} ${unit}` : `${text} ${unit}`;
}
