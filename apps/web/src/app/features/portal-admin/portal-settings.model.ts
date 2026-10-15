/**
 * OWNER: W7 (Phase 4). «بوابة الطلاب وأولياء الأمور» in center settings, pure: the form of PortalSettingsDto, what changed
 * (PortalSettingsWrite is any subset), the processor-notice gate of the switch and the form's own checks (the API's
 * PortalSettingsWriteSchema checks them again).
 */
import {
  PORTAL_LIMITS, PORTAL_SECTIONS, PORTAL_STUDENT_STATUSES,
  type PortalSections, type PortalSettingsDto, type PortalSettingsWrite, type PortalStudentStatus,
} from '@ecms/shared';

export interface PortalSettingsForm {
  enabled: boolean;
  allowGuardians: boolean;
  allowStudents: boolean;
  allowedStatuses: PortalStudentStatus[];
  sections: PortalSections;
  showMoney: boolean;
  smsFallback: boolean;
  dailyOtpCap: number | null;
}

export function settingsForm(s: PortalSettingsDto): PortalSettingsForm {
  return {
    enabled: s.enabled, allowGuardians: s.allowGuardians, allowStudents: s.allowStudents,
    allowedStatuses: PORTAL_STUDENT_STATUSES.filter((k) => s.allowedStatuses.includes(k)),
    sections: Object.fromEntries(PORTAL_SECTIONS.map((k) => [k, s.sections[k] !== false])) as PortalSections,
    showMoney: s.showMoney, smsFallback: s.smsFallback, dailyOtpCap: s.dailyOtpCap,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The keys of `f` that differ from the saved settings (the PUT body); statuses in the shared order. */
export function settingsWrite(f: PortalSettingsForm, s: PortalSettingsDto): PortalSettingsWrite {
  const saved = settingsForm(s);
  const out: PortalSettingsWrite = {};
  if (f.enabled !== saved.enabled) out.enabled = f.enabled;
  if (f.allowGuardians !== saved.allowGuardians) out.allowGuardians = f.allowGuardians;
  if (f.allowStudents !== saved.allowStudents) out.allowStudents = f.allowStudents;
  const statuses = PORTAL_STUDENT_STATUSES.filter((k) => f.allowedStatuses.includes(k));
  if (!same(statuses, saved.allowedStatuses)) out.allowedStatuses = statuses;
  if (!same(f.sections, saved.sections)) out.sections = { ...f.sections };
  if (f.showMoney !== saved.showMoney) out.showMoney = f.showMoney;
  if (f.smsFallback !== saved.smsFallback) out.smsFallback = f.smsFallback;
  if (f.dailyOtpCap !== null && Number(f.dailyOtpCap) !== saved.dailyOtpCap) out.dailyOtpCap = Number(f.dailyOtpCap);
  return out;
}

/**
 * The processor notice «إشعار معالجة البيانات»: `accepted` = the CURRENT version is accepted (the switch may be turned
 * on); `outdated` = an older version was accepted (a new one must be accepted first); `none` = never accepted.
 */
export type NoticeState = 'accepted' | 'outdated' | 'none';
export function noticeState(s: Pick<PortalSettingsDto, 'processorNotice'>): NoticeState {
  const n = s.processorNotice;
  if (n.acceptedVersion === null) return 'none';
  return n.acceptedVersion >= n.current ? 'accepted' : 'outdated';
}

/** The switch «تفعيل البوابة» may be turned on only once the current processor notice is accepted. */
export const canEnable = (s: Pick<PortalSettingsDto, 'processorNotice'>): boolean => noticeState(s) === 'accepted';

export type PortalSettingsProblem = 'statuses' | 'cap';

/** What keeps the form from being saved (each shown at its field). */
export function settingsProblems(f: PortalSettingsForm): PortalSettingsProblem[] {
  const out: PortalSettingsProblem[] = [];
  if (!f.allowedStatuses.length) out.push('statuses');
  const cap = f.dailyOtpCap;
  if (cap === null || !Number.isInteger(Number(cap)) || Number(cap) < 0 || Number(cap) > PORTAL_LIMITS.dailyOtpCapMax) out.push('cap');
  return out;
}

/** The codes a day the center can really send: the smaller of its own cap and the platform's per-center budget. */
export const effectiveOtpCap = (f: Pick<PortalSettingsForm, 'dailyOtpCap'>, s: Pick<PortalSettingsDto, 'platformOtpCap'>): number =>
  Math.max(0, Math.min(Number(f.dailyOtpCap ?? 0), s.platformOtpCap));

/** Nobody can sign in with the record's own numbers (only second guardians «رقم محمول إضافي» still can). */
export const noOwnNumbers = (f: Pick<PortalSettingsForm, 'allowGuardians' | 'allowStudents'>): boolean => !f.allowGuardians && !f.allowStudents;
