/**
 * A center's activity in the console (@ecms/shared sales.ts; API.platform.tenantActivity, the registry's
 * `tenant.activity` / `tenant.activation`) — the pure parts (no Angular), shared by the centers list's display format,
 * the center's «النشاط» card and their spec:
 *  - the list cell: the engine's «12 · 3 · 5» (students · groups · sessions with attendance) in words;
 *  - the card's rows: the counts, the first-* dates, and the activation badge (its words and colour are the registry's
 *    options, the same as the list's badge).
 */
import {
  TENANT_ACTIVATION_OPTIONS, TENANT_ACTIVITY_METRICS, type SelectionOption, type TenantActivationState, type TenantActivityDto, type TenantActivityMetrics,
} from '@ecms/shared';
import type { DisplayFormat, DisplayText } from '../../../engine/display/display-text';

const CELL_RE = /^(\d+) · (\d+) · (\d+)$/;

/** The list's `activity` value («students · groups · sessions») in words; null for anything else (shown as it is). */
export function activityCellText(value: unknown): DisplayText | null {
  const m = typeof value === 'string' ? CELL_RE.exec(value) : null;
  return m ? { key: 'platform.activity.cell', params: { students: Number(m[1]), groups: Number(m[2]), sessions: Number(m[3]) } } : null;
}

/** How the console's generic `tenant` list reads (features/display-formats.ts). */
export const TENANT_FORMAT: DisplayFormat = {
  model: 'tenant',
  scope: 'platform',
  text: { activity: (v) => activityCellText(v) },
};

export interface ActivityCountRow {
  key: keyof TenantActivityMetrics;
  /** i18n key of the label */
  label: string;
  value: number;
}

/** The card's counts, in the order of TENANT_ACTIVITY_METRICS (empty before the first read). */
export function activityCountRows(dto: Pick<TenantActivityDto, 'metrics'> | null): ActivityCountRow[] {
  const m = dto?.metrics;
  return m ? TENANT_ACTIVITY_METRICS.map((key) => ({ key, label: `platform.activity.counts.${key}`, value: Number(m[key] ?? 0) })) : [];
}

export const ACTIVITY_FIRSTS = ['firstStudentAt', 'firstGroupAt', 'firstAttendanceAt', 'firstPaymentAt'] as const;
export type ActivityFirstKey = (typeof ACTIVITY_FIRSTS)[number];

export interface ActivityFirstRow {
  key: ActivityFirstKey;
  label: string;
  /** ISO, or null («لم يحدث بعد») */
  at: string | null;
}

/** The card's first-* rows (empty before the first read). */
export function activityFirstRows(dto: TenantActivityDto | null): ActivityFirstRow[] {
  return dto?.metrics ? ACTIVITY_FIRSTS.map((key) => ({ key, label: `platform.activity.firsts.${key}`, at: dto[key] })) : [];
}

/** The activation badge's option (words + colour), the registry's — or null before the first read. */
export function activationOption(state: TenantActivationState | null | undefined): SelectionOption | null {
  return (state && TENANT_ACTIVATION_OPTIONS.find((o) => o.value === state)) || null;
}
