/**
 * How the console's generic `ops-alert` list and record read (engine/display/display-formats.ts; registered in
 * features/display-formats.ts): the same words as the dashboard's «يحتاج إلى متابعة» card and «الحالة» —
 * the kind (platform.alerts.kinds.*), the subject (dashboard-figures.ts alertSubjectText: a finding and its number, a
 * center, an OTP purpose, a billing code in words) — and the details as labelled rows (alert-details.ts). A code without
 * words still shows as it is. Pure (no Angular); tested in ops-alert-format.spec.ts.
 */
import type { DisplayFormat } from '../../../engine/display/display-text';
import { KNOWN_ALERT_KINDS, alertSubjectText } from '../dashboard/dashboard-figures';
import { alertDetailRows } from './alert-details';

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const detailsOf = (r: Readonly<Record<string, unknown>>) =>
  (r['details'] && typeof r['details'] === 'object' ? (r['details'] as Record<string, unknown>) : null);

export const OPS_ALERT_FORMAT: DisplayFormat = {
  model: 'ops-alert',
  scope: 'platform',
  text: {
    kind: (v) => (KNOWN_ALERT_KINDS.has(str(v)) ? { key: `platform.alerts.kinds.${str(v)}` } : null),
    subject: (v, r) => alertSubjectText(str(v), str(r['kind']), detailsOf(r)),
  },
  rows: {
    details: (v, r) => alertDetailRows(v, str(r['kind']), str(r['subject'])),
  },
};
