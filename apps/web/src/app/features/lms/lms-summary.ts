/**
 * Pure helpers of «اشتراكات المنصة» and the student tab «المنصة»: the status summary chips and the list domain each
 * one sets, Taiga appearances of the status tones, and the account line of a student. No Angular here (unit-tested in
 * lms-summary.spec.ts).
 */
import {
  LMS_ATTENTION_STATUSES, LMS_LIVE_STATUSES, LMS_SYNC_STATUSES, LMS_SYNC_STATUS_KEYS, lmsCanRetry, lmsNeedsSync,
  type Domain, type L, type LmsStatus, type LmsStudentLms, type LmsSubscriptionRow, type LmsSyncStatus, type LmsTone,
} from '@ecms/shared';

/** A summary chip: everything, «تحتاج متابعة», «مشترك» (live: active + already subscribed), or one status. */
export type SummaryKey = 'all' | 'attention' | 'live' | LmsSyncStatus;

export interface SummaryChip {
  key: SummaryKey;
  /** null: the label is an i18n key of the lms scope (`lms.subs.summary.<key>`) */
  label: L | null;
  count: number;
  tone: LmsTone | null;
}

const ATTENTION = new Set<string>(LMS_ATTENTION_STATUSES);
const LIVE = new Set<string>(LMS_LIVE_STATUSES);

const count = (counts: LmsStatus['counts'], keys: Iterable<string>): number => {
  let n = 0;
  for (const k of keys) n += counts[k as LmsSyncStatus] ?? 0;
  return n;
};

/**
 * The chips above the list, in this order: «الكل», «تحتاج متابعة», «مشترك» (always shown, even at 0), then every other
 * status that has rows (display order), except the ones the first chips already cover alone. A status of a group chip
 * still gets its own chip when it has rows, so e.g. «لا يوجد حساب على المنصة» can be picked out of «تحتاج متابعة».
 */
export function summaryChips(counts: LmsStatus['counts']): SummaryChip[] {
  const total = count(counts, LMS_SYNC_STATUS_KEYS);
  const chips: SummaryChip[] = [
    { key: 'all', label: null, count: total, tone: null },
    { key: 'attention', label: null, count: count(counts, ATTENTION), tone: 'warning' },
    { key: 'live', label: null, count: count(counts, LIVE), tone: 'success' },
  ];
  for (const s of LMS_SYNC_STATUS_KEYS) {
    const n = counts[s] ?? 0;
    if (!n) continue;
    // «مشترك» alone is the live chip when nothing is «مشترك مسبقًا»
    if (s === 'active' && !(counts.conflict ?? 0)) continue;
    chips.push({ key: s, label: LMS_SYNC_STATUSES[s].label, count: n, tone: LMS_SYNC_STATUSES[s].tone });
  }
  return chips;
}

/** The status part of the list domain a chip sets (null = every status). */
export function summaryDomain(key: SummaryKey): Domain | null {
  switch (key) {
    case 'all': return null;
    case 'attention': return ['status', 'in', [...LMS_ATTENTION_STATUSES]];
    case 'live': return ['status', 'in', [...LMS_LIVE_STATUSES]];
    default: return ['status', '=', key];
  }
}

/** Rows of the integration's current (environment, instance): older scopes are frozen and not counted. */
export const CURRENT_SCOPE: Domain = ['isCurrent', '=', true];

/** The embedded list's fixed domain: the current scope AND the chip's statuses. */
export function listDomain(key: SummaryKey): Domain {
  const d = summaryDomain(key);
  return d ? { and: [CURRENT_SCOPE, d] } : CURRENT_SCOPE;
}

/** A summary key from a URL query value (`?status=`), else 'attention' when rows wait for staff, else 'all'. */
export function parseSummaryKey(v: string | null | undefined, counts?: LmsStatus['counts']): SummaryKey {
  if (v === 'all' || v === 'attention' || v === 'live') return v;
  if (v && (LMS_SYNC_STATUS_KEYS as readonly string[]).includes(v)) return v as LmsSyncStatus;
  return counts && count(counts, ATTENTION) > 0 ? 'attention' : 'all';
}

/** Taiga status appearance (tuiBadge + tuiStatus, notifications) of a tone. */
export const TONE_APPEARANCE: Readonly<Record<LmsTone, string>> = {
  success: 'positive', warning: 'warning', danger: 'negative', info: 'info', neutral: 'neutral',
};

/**
 * The account line of the student tab (an i18n key of the lms scope + its params):
 * - the manual number wins: `lms.student.account.manual`;
 * - else the cached automatic match: `lms.student.account.auto.<source>` («مطابَق تلقائيًا برقم محمول ولي الأمر»);
 * - else nothing known yet: `lms.student.account.unknown` (looked up when a paid month is processed).
 */
export function accountLine(s: Pick<LmsStudentLms, 'manualAccountNumber' | 'auto'>): { key: string; accountNumber: string | null; identifier: string | null } {
  if (s.manualAccountNumber) return { key: 'lms.student.account.manual', accountNumber: s.manualAccountNumber, identifier: null };
  if (s.auto) return { key: `lms.student.account.auto.${s.auto.source}`, accountNumber: s.auto.accountNumber, identifier: s.auto.identifier };
  return { key: 'lms.student.account.unknown', accountNumber: null, identifier: null };
}

/** «رقم حساب المنصة» as typed → the value to send (spaces and dashes removed, Arabic-Indic digits read), or null when empty. */
export function cleanAccountNumber(raw: string | null | undefined): string | null {
  const s = (raw ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s‎‏-]/g, '');
  return s || null;
}

/* ------------------------------------------------------------------ row actions */

export interface RowActions {
  /** «إعادة المحاولة»: lmsCanRetry (the retryable statuses, or the LMS side still differs from the month) */
  retry: boolean;
  /** «تخطي»: as the server allows it (never reached the LMS) */
  skip: boolean;
  /** the student's account is what is missing: «بحث في المنصة» is the main action, the retry secondary */
  accountFirst: boolean;
  /**
   * The month and the LMS disagree (lmsNeedsSync): 'off' = the month is no longer paid and the subscription is still
   * live (a remove / suspend to do), 'on' = the month is paid and the subscription is suspended / removed (an
   * unsuspend / create to do); null otherwise.
   */
  needsSync: 'off' | 'on' | null;
}

/** What a staff member with (or without) lms:sync may do on a row, and why it may still change. */
export function rowActions(
  r: Pick<LmsSubscriptionRow, 'status' | 'statusReason' | 'desired'> & Partial<Pick<LmsSubscriptionRow, 'canSkip'>>,
  canSync: boolean,
): RowActions {
  const needs = lmsNeedsSync(r);
  return {
    retry: canSync && lmsCanRetry(r),
    skip: canSync && !!r.canSkip,
    accountFirst: r.status === 'no_account' || r.status === 'ambiguous',
    needsSync: needs ? (r.desired ? 'on' : 'off') : null,
  };
}

/** The students already holding a number (ApiError.details.studentIds of an lms_account_in_use refusal), cleaned. */
export function inUseStudentIds(details: Record<string, unknown> | null | undefined): number[] {
  const ids = details?.['studentIds'];
  return Array.isArray(ids) ? [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
}
