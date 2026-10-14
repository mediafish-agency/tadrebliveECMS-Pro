/**
 * OWNER: W7 (Phase 4). The student page's «البوابة» panel, pure: who can sign in (the phones of PortalStudentAccessDto,
 * MASKED on screen), why one cannot, which actions each row offers, the login link as an ABSOLUTE URL with its wa.me
 * message (the cross-base rule: staff never route to /portal — it is another base, a full page load on the center's
 * host), and the live sessions grouped by phone.
 */
import {
  PORTAL_LIMITS, PORTAL_LINK_FRAGMENT_PARAM, PORTAL_LINK_TOKEN_RE, PORTAL_PATHS, maskPortalPhone, studentModel, toArabicDigits, whatsappLink,
  type L, type PortalAdminSessionDto, type PortalLinkKind, type PortalLinkedPhone, type PortalLoginLinkResponse, type PortalSettingsDto,
  type PortalStudentAccessDto,
} from '@ecms/shared';

/** A phone shown masked (`010****5678`), with Arabic-Indic digits when the user reads them. */
export function maskedPhone(e164: string, numerals: 'latn' | 'arab' = 'latn'): string {
  const m = maskPortalPhone(e164);
  return numerals === 'arab' ? toArabicDigits(m) : m;
}

/** Why a phone cannot sign in now (i18n `portalAdmin.panel.reason.<key>`). */
export type IneligibleReason = 'blocked' | 'guardians_off' | 'students_off' | 'status';

export interface PhoneRow {
  /** the row's index (test ids `portal-phone-<i>`, `portal-link-<i>`, `portal-block-<i>`) */
  index: number;
  phone: string;
  via: PortalLinkKind;
  contactId: number | null;
  relation: string | null;
  block: PortalLinkedPhone['block'];
  identity: PortalLinkedPhone['identity'];
  eligible: boolean;
  reason: IneligibleReason | null;
  /** «إرسال رابط الدخول»: only a phone that sees the student now */
  canLink: boolean;
  canBlock: boolean;
  canUnblock: boolean;
  /** a second guardian «رقم محمول إضافي» can be removed */
  canRemove: boolean;
  /** «تسجيل الخروج من جميع أجهزته»: the phone has live sessions */
  canEndSessions: boolean;
}

/**
 * The reason a phone does not see the student: its block; else the center's rule for its kind (guardians' / students'
 * own numbers switched off); else the student's status (the only other part of the live rule). `settings` may be
 * missing (not loaded): the status is then the explanation.
 */
export function ineligibleReason(p: PortalLinkedPhone, settings: Pick<PortalSettingsDto, 'allowGuardians' | 'allowStudents'> | null): IneligibleReason | null {
  if (p.eligible) return null;
  if (p.block) return 'blocked';
  if (settings && p.via === 'guardian' && !settings.allowGuardians) return 'guardians_off';
  if (settings && p.via === 'student' && !settings.allowStudents) return 'students_off';
  return 'status';
}

export function phoneRows(dto: PortalStudentAccessDto, settings: Pick<PortalSettingsDto, 'allowGuardians' | 'allowStudents'> | null): PhoneRow[] {
  return dto.phones.map((p, index) => ({
    index, phone: p.phone, via: p.via, contactId: p.contactId, relation: p.relation, block: p.block, identity: p.identity,
    eligible: p.eligible && !p.block,
    reason: ineligibleReason(p, settings),
    canLink: p.eligible && !p.block,
    canBlock: !p.block,
    canUnblock: !!p.block,
    canRemove: p.via === 'contact' && p.contactId !== null,
    canEndSessions: !!p.identity && p.identity.sessions > 0,
  }));
}

/**
 * A number's relation as the panel shows it: the guardian's is the record's raw `guardian_relation` key (A7: `father`,
 * `mother`…) → its label (the student model's options); a second guardian's is the staff's own text, shown as typed.
 */
export function relationLabel(relation: string | null): L | null {
  if (!relation?.trim()) return null;
  const o = GUARDIAN_RELATIONS.find((x) => x.value === relation);
  return o ? o.label : { ar: relation, en: relation };
}
const GUARDIAN_RELATIONS = studentModel.fields['guardianRelation']?.options ?? [];

/** Second guardians already at PORTAL_LIMITS.maxContactsPerStudent (the add button turns off). */
export const contactsFull = (dto: PortalStudentAccessDto): boolean =>
  dto.phones.filter((p) => p.via === 'contact').length >= PORTAL_LIMITS.maxContactsPerStudent;

/** The phone is already one this student is reached by (a second guardian would add nothing). */
export const alreadyLinked = (dto: PortalStudentAccessDto, e164: string): boolean => dto.phones.some((p) => p.phone === e164);

/* ------------------------------------------------------------------ the login link */

/**
 * The login link as an ABSOLUTE URL on the center's host — the API's own (A6 builds it absolute on the request's host),
 * or, should it ever come back relative, resolved on `origin` (the page's own: the center's host the staff member is
 * on). null when it is not a portal login link (`/portal/login#t=<43 base64url>`): nothing is sent then.
 */
export function absoluteLoginUrl(url: string, origin: string): string | null {
  let u: URL;
  try {
    u = new URL(url, origin);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.pathname !== PORTAL_PATHS.login || u.search) return null;
  const token = new URLSearchParams(u.hash.slice(1)).get(PORTAL_LINK_FRAGMENT_PARAM);
  if (!token || !PORTAL_LINK_TOKEN_RE.test(token)) return null;
  return u.toString();
}

/**
 * The guardian's WhatsApp text when the API's own message does not carry the absolute link (Egyptian MSA; `{{center}}`,
 * `{{url}}`, `{{hours}}`). Arabic: the reader is the guardian / student, whatever language the staff member uses.
 */
export const LOGIN_LINK_MESSAGE: L = {
  ar: 'مرحبًا، هذا رابط الدخول إلى بوابة الطلاب وأولياء الأمور في {{center}}:\n{{url}}\nالرابط صالح لمدة {{hours}} ساعة ولمرة واحدة فقط، فلا تشاركه مع أي شخص.',
  en: 'Hello, here is your sign-in link to the {{center}} student and guardian portal:\n{{url}}\nIt works once, for {{hours}} hours. Please do not share it with anyone.',
};

export const fillMessage = (template: string, vars: Record<string, string | number>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

export interface LoginLinkView {
  /** absolute https://<center host>/portal/login#t=… */
  url: string;
  expiresAt: string;
  /** the WhatsApp text: always holds `url` */
  message: string;
  /** https://wa.me/<digits>?text=… (the existing wa.me flow) */
  waHref: string | null;
  /** the phone the link is for (E.164) */
  phone: string;
}

/**
 * What the link dialog shows and sends: the absolute URL, the API's message when it carries that URL (else the Arabic
 * fallback above), and the wa.me link to the phone it was made for. null when the answer holds no usable link.
 */
export function loginLinkView(res: PortalLoginLinkResponse, phone: string, origin: string, centerName: string): LoginLinkView | null {
  const url = absoluteLoginUrl(res.url, origin);
  if (!url) return null;
  const message = res.message?.includes(url)
    ? res.message
    : fillMessage(LOGIN_LINK_MESSAGE.ar, { center: centerName, url, hours: PORTAL_LIMITS.loginLinkTtlHours });
  return { url, expiresAt: res.expiresAt, message, waHref: whatsappLink(phone, message), phone };
}

/* ------------------------------------------------------------------ sessions */

export interface SessionGroup {
  identityId: number;
  phone: string;
  sessions: PortalAdminSessionDto[];
  /** the newest use of any of its devices */
  lastUsedAt: string | null;
}

const newest = (s: PortalAdminSessionDto): string => s.lastUsedAt ?? s.createdAt;

/** The live sessions by phone (identity), the most recently used first; each phone's devices newest first. */
export function sessionGroups(list: readonly PortalAdminSessionDto[]): SessionGroup[] {
  const by = new Map<number, SessionGroup>();
  for (const s of list) {
    const g = by.get(s.identityId) ?? { identityId: s.identityId, phone: s.phone, sessions: [], lastUsedAt: null };
    g.sessions.push(s);
    by.set(s.identityId, g);
  }
  const groups = [...by.values()];
  for (const g of groups) {
    g.sessions.sort((a, b) => newest(b).localeCompare(newest(a)));
    g.lastUsedAt = g.sessions[0] ? newest(g.sessions[0]) : null;
  }
  return groups.sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''));
}

/** The identities to sign out for «تسجيل الخروج من جميع الأجهزة» of this student: every phone with a live session. */
export function identitiesToEnd(dto: PortalStudentAccessDto | null, sessions: readonly PortalAdminSessionDto[]): number[] {
  const ids = new Set<number>(sessions.map((s) => s.identityId));
  for (const p of dto?.phones ?? []) if (p.identity && p.identity.sessions > 0) ids.add(p.identity.id);
  return [...ids].sort((a, b) => a - b);
}
