/**
 * A stand-in for the portal's API (API.portal.*, docs/CONTRACTS.md «Phase 4 (portal) — step 0», DTOs in
 * @ecms/shared portal.ts) in the browser, through Playwright's request routing: W6's e2e (e2e/portal.spec.ts, part A)
 * and its screenshots run before A6 (auth) and A7 (data) land, against the same DTOs, statuses and error codes. It is
 * NOT the API: part B of the spec runs against the real one.
 *
 * It also answers GET /api/boot (a center host whose portal is open — or closed with `open: false`), so part A needs
 * only a server of the SPA (the dev server or the front door's production build with its CSP), no center and no DB.
 *
 * What it keeps to (the contract, as the skeleton controllers' header comments state it):
 *  - request: the SAME answer for every Egyptian mobile (a challenge, resend 60 s, expiry 300 s); 503
 *    `portal_otp_unavailable` while codes are off; 429 `portal_locked` once `lockAfter` failures were counted; a
 *    landline / garbage → 422 `validation`; a resend before its time → 429 `otp_resend_too_soon` {retryAfterSec};
 *  - verify: the code of a LINKED number signs in (PortalAuthResponse + the refresh "cookie"), anything else 400
 *    `otp_invalid` {attemptsLeft} (an unknown number never got a code); every POST must carry `X-ECMS: 1`;
 *  - link: a known unused token signs in once; anything else 400 `portal_link_invalid`;
 *  - refresh 200 with a fresh token while signed in, 204 (no body) otherwise, a 401 clears the cookie; logout 204;
 *  - me/notice: 409 `portal_notice_outdated` {current} for a stale version (A6 as built);
 *  - every session call needs the CURRENT portal Bearer (else 401 `token_invalid`), data calls the privacy notice
 *    (403 `portal_notice_required`), a student of the number (404 `portal_student_not_found`), the section on (404
 *    `portal_section_off`; money only with `showMoney`); `revoke()` makes the next call 401 `portal_no_access`.
 */
import type { BrowserContext, Page, Route } from '@playwright/test';
import {
  PORTAL_PRIVACY_NOTICE, resolveCenterTheme,
  type BootResponse, type PortalAttendanceResponse, type PortalAuthConfig, type PortalAuthResponse, type PortalBalanceResponse, type PortalChild,
  type PortalExamsResponse, type PortalLmsResponse, type PortalMarksResponse, type PortalMe, type PortalOverview, type PortalReceiptsResponse,
  type PortalResultsResponse, type PortalScheduleResponse, type PortalSectionsView, type PortalSessionDto, type PortalWebManifest, type SiteThemeChoice,
  type SiteThemeKey,
} from '@ecms/shared';

export interface PortalStudentFixture {
  child: PortalChild;
  overview: Omit<PortalOverview, 'student' | 'sections'>;
  attendance: PortalAttendanceResponse['rows'];
  marks: PortalMarksResponse;
  exams: PortalExamsResponse;
  results: Omit<PortalResultsResponse, 'center'>;
  schedule: PortalScheduleResponse;
  lms: PortalLmsResponse;
  balance: PortalBalanceResponse;
  receipts: PortalReceiptsResponse;
}

export interface PortalMockOptions {
  /** the center host's origin (`http://<slug>.ecms.localhost:<port>`) */
  origin: string;
  /** the boot says the portal is open (else the neutral page, and no portal call may happen) */
  open?: boolean;
  /** GET config answers 404 portal_disabled (switched off since the boot) */
  configDisabled?: boolean;
  otpAvailable?: boolean;
  smsFallback?: boolean;
  showMoney?: boolean;
  sections?: Partial<PortalSectionsView>;
  theme?: { key: SiteThemeKey; choice?: Partial<SiteThemeChoice> | null };
  center?: { nameAr: string; nameEn: string | null; logoUrl: string | null };
  /** E.164 numbers that see the students (a code is "delivered" only to them) */
  linkedPhones?: string[];
  /** the code a linked number receives */
  code?: string;
  /** login-link tokens that sign in (once each) as `linkedPhones[0]` */
  linkTokens?: string[];
  /** the privacy notice version the number already accepted (null = first sign-in) */
  noticeAccepted?: number | null;
  students?: PortalStudentFixture[];
  /** failed verifications after which the number is locked (429 portal_locked) */
  lockAfter?: number;
  /** answer every call this many ms late (skeletons) */
  delayMs?: number;
}

export interface PortalMock {
  opts: Required<Omit<PortalMockOptions, 'delayMs' | 'theme' | 'center'>> & Pick<PortalMockOptions, 'delayMs'>;
  config: PortalAuthConfig;
  /** every API request the mock answered: `METHOD path` (+ the headers that matter) */
  calls: { method: string; path: string; auth: string | null; xEcms: string | null; lang: string | null; body: unknown }[];
  /** the refresh cookie is set (a signed-in device) */
  cookie: boolean;
  token: string | null;
  phone: string | null;
  noticeAccepted: number | null;
  failures: number;
  /** the number lost its students (the next session call answers 401 portal_no_access) */
  revoked: boolean;
  /** the devices of the identity (`current` follows the session) */
  sessions: PortalSessionDto[];
  seq: number;
  challenges: Map<string, { phone: string; resendAt: number }>;
}

const l = (ar: string) => ar;
const today = () => new Date().toISOString().slice(0, 10);
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Two students of one guardian, with a few weeks of data (dates relative to today). */
export function demoStudents(origin: string): PortalStudentFixture[] {
  const statuses = ['present', 'present', 'late', 'present', 'absent', 'present', 'excused', 'present', 'covered', 'present'] as const;
  const attendance = (group: string, subject: string) => Array.from({ length: 64 }, (_, i) => ({
    date: day(-2 - i * 2), startTime: i % 2 ? '16:00' : '18:30', group, subject, teacher: 'أ. أحمد سمير', lessonNo: 64 - i,
    status: statuses[i % statuses.length]!, otherGroup: statuses[i % statuses.length] === 'covered',
  }));
  const ahmed: PortalStudentFixture = {
    child: { id: 101, code: 'S-1042', name: l('أحمد محمد عبد الله'), grade: l('الثالث الثانوي'), via: 'guardian' },
    overview: {
      attendanceRate: 91.6, attended: 22, marked: 24,
      nextSession: { date: day(1), startTime: '16:00', endTime: '18:00', group: l('رياضيات الثالث الثانوي (أ)'), subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'), teacherAvatar: null, lessonNo: 25, room: l('القاعة 2') },
    },
    attendance: attendance(l('رياضيات الثالث الثانوي (أ)'), l('الرياضيات')),
    marks: {
      rows: Array.from({ length: 8 }, (_, i) => ({
        date: day(-2 - i * 3), lessonNo: 24 - i, subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'),
        recitation: i === 3 ? null : { score: 7 + (i % 4), max: 10 }, homework: { score: 6 + (i % 5), max: 10 },
      })),
    },
    exams: {
      rows: [
        { title: l('اختبار الشهر الأول'), date: day(-20), subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'), max: 50, score: 46, absent: false, percent: 92, rating: 'excellent' },
        { title: l('اختبار التفاضل'), date: day(-12), subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'), max: 20, score: 13, absent: false, percent: 65, rating: 'good' },
        { title: l('اختبار قصير'), date: day(-5), subject: l('الفيزياء'), teacher: l('أ. منى عبد الله'), max: 10, score: null, absent: true, percent: null, rating: null },
      ],
    },
    results: {
      student: { code: 'S-1042', name: l('أحمد محمد عبد الله'), grade: l('الثالث الثانوي') },
      period: { from: day(-120), to: today(), academicYear: false },
      subjects: [
        {
          subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'), attendanceRate: 91.6, attended: 22, marked: 24,
          recitation: { score: 168, max: 200, percent: 84, rating: 'very_good', count: 20 },
          homework: { score: 150, max: 200, percent: 75, rating: 'very_good', count: 20 },
          exams: { score: 59, max: 70, percent: 84.2, rating: 'very_good', count: 2 },
          sessions: [],
          examResults: [
            { title: l('اختبار الشهر الأول'), date: day(-20), max: 50, score: 46, absent: false, percent: 92, rating: 'excellent' },
            { title: l('اختبار التفاضل'), date: day(-12), max: 20, score: 13, absent: false, percent: 65, rating: 'good' },
          ],
        },
        {
          subject: l('الفيزياء'), teacher: l('أ. منى عبد الله'), attendanceRate: 75, attended: 6, marked: 8,
          recitation: { score: 24, max: 50, percent: 48, rating: 'weak', count: 5 }, homework: null, exams: null, sessions: [],
          examResults: [{ title: l('اختبار قصير'), date: day(-5), max: 10, score: null, absent: true, percent: null, rating: null }],
        },
      ],
    },
    schedule: {
      groups: [
        { group: l('رياضيات الثالث الثانوي (أ)'), subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'), teacherAvatar: null, startDate: day(-60),
          slots: [{ day: 6, start: '16:00', end: '18:00', room: l('القاعة 2') }, { day: 2, start: '16:00', end: '18:00', room: l('القاعة 2') }] },
        { group: l('فيزياء الثالث الثانوي'), subject: l('الفيزياء'), teacher: l('أ. منى عبد الله'), teacherAvatar: null, startDate: day(-40),
          slots: [{ day: 1, start: '18:30', end: '20:00', room: null }] },
      ],
      upcoming: [
        { date: day(1), startTime: '16:00', endTime: '18:00', group: l('رياضيات الثالث الثانوي (أ)'), subject: l('الرياضيات'), teacher: l('أ. أحمد سمير'), teacherAvatar: null, lessonNo: 25, room: l('القاعة 2') },
        { date: day(3), startTime: '18:30', endTime: '20:00', group: l('فيزياء الثالث الثانوي'), subject: l('الفيزياء'), teacher: l('أ. منى عبد الله'), teacherAvatar: null, lessonNo: 9, room: null },
      ],
    },
    lms: {
      rows: [
        { month: today().slice(0, 7), course: l('رياضيات الثالث الثانوي — الترم الأول'), status: 'active' },
        { month: day(-31).slice(0, 7), course: l('رياضيات الثالث الثانوي — الترم الأول'), status: 'removed' },
        { month: today().slice(0, 7), course: null, status: 'no_mapping' },
      ],
    },
    balance: { dueNow: 350, overdue: 0, totalOpen: 700, nextDue: day(9), credit: 0 },
    receipts: {
      rows: [
        { receiptNo: 'R-2026-00418', date: day(-6), amount: 350, method: 'vodafone_cash', state: 'posted', receiptUrl: `${origin}/r/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde` },
        { receiptNo: 'R-2026-00302', date: day(-36), amount: 350, method: 'cash', state: 'void', receiptUrl: `${origin}/r/ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210_-edcba` },
      ],
    },
  };
  const mariam: PortalStudentFixture = {
    child: { id: 102, code: 'S-1188', name: l('مريم محمد عبد الله'), grade: l('الثاني الإعدادي'), via: 'guardian' },
    overview: { attendanceRate: null, attended: 0, marked: 0, nextSession: null },
    attendance: [],
    marks: { rows: [] },
    exams: { rows: [] },
    results: { student: { code: 'S-1188', name: l('مريم محمد عبد الله'), grade: l('الثاني الإعدادي') }, period: { from: day(-120), to: today(), academicYear: false }, subjects: [] },
    schedule: { groups: [], upcoming: [] },
    lms: { rows: [] },
    balance: { dueNow: 0, overdue: 0, totalOpen: 0, nextDue: null, credit: 120 },
    receipts: { rows: [] },
  };
  return [ahmed, mariam];
}

export function createPortalMock(o: PortalMockOptions): PortalMock {
  const opts = {
    origin: o.origin, open: o.open ?? true, configDisabled: o.configDisabled ?? false, otpAvailable: o.otpAvailable ?? true, smsFallback: o.smsFallback ?? false,
    showMoney: o.showMoney ?? false, sections: o.sections ?? {}, linkedPhones: o.linkedPhones ?? ['+201012345678'], code: o.code ?? '246810',
    linkTokens: o.linkTokens ?? [], noticeAccepted: o.noticeAccepted === undefined ? null : o.noticeAccepted, students: o.students ?? demoStudents(o.origin),
    lockAfter: o.lockAfter ?? 10, delayMs: o.delayMs,
  };
  const center = o.center ?? { nameAr: 'مركز النور التعليمي', nameEn: 'Al Nour Education Center', logoUrl: null };
  const config: PortalAuthConfig = {
    center,
    theme: resolveCenterTheme(o.theme?.key ?? 'signal', o.theme?.choice ?? null),
    otp: { available: opts.otpAvailable, smsFallback: opts.smsFallback, codeLength: 6, resendAfterSec: 60, expiresInSec: 300 },
    allowStudents: true,
    allowGuardians: true,
    privacyNoticeVersion: PORTAL_PRIVACY_NOTICE.version,
    manifestUrl: '/api/portal/auth/manifest',
  };
  return {
    opts, config, calls: [], cookie: false, token: null, phone: null, noticeAccepted: opts.noticeAccepted, failures: 0, revoked: false, seq: 0,
    challenges: new Map(),
    sessions: [
      { id: 7, deviceLabel: 'Chrome على Android', createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), lastUsedAt: new Date(Date.now() - 3600_000).toISOString(), current: false },
      { id: 5, deviceLabel: 'Safari على iPhone', createdAt: new Date(Date.now() - 20 * 86_400_000).toISOString(), lastUsedAt: new Date(Date.now() - 5 * 86_400_000).toISOString(), current: false },
    ],
  };
}

/** The sections the center shows (all on by default; money only with showMoney). */
export function mockSections(m: PortalMock): PortalSectionsView {
  const on = { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, ...m.opts.sections };
  // A7 as built: money off = no `balance` / `receipts` keys at all
  return (m.opts.showMoney ? { ...on, balance: true, receipts: true } : on) as PortalSectionsView;
}

/** Signs in on the mock's side (a new device). */
function signIn(m: PortalMock, phone: string): PortalAuthResponse {
  m.cookie = true;
  m.phone = phone;
  m.token = `portal-token-${++m.seq}`;
  m.revoked = false;
  m.sessions = [
    { id: 100 + m.seq, deviceLabel: 'Chrome على Linux', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), current: true },
    ...m.sessions.filter((s) => !s.current),
  ];
  return { accessToken: m.token, expiresIn: 900, me: me(m) };
}

function me(m: PortalMock): PortalMe {
  const p = m.phone ?? '';
  const local = p.startsWith('+20') ? `0${p.slice(3)}` : p;
  return {
    phoneMasked: local.length >= 8 ? `${local.slice(0, 3)}****${local.slice(-4)}` : '****',
    lang: 'ar',
    notice: { required: PORTAL_PRIVACY_NOTICE.version, accepted: m.noticeAccepted },
    studentCount: m.opts.students.length,
  };
}

const err = (status: number, code: string, details?: Record<string, unknown>) => ({ status, body: { statusCode: status, code, message: code, ...(details ? { details } : {}) } });

/** The answer of one API call (status + JSON body; 204 = no body). Also used by e2e/portal-mock-server.ts. */
export function answer(m: PortalMock, method: string, path: string, headers: Record<string, string>, body: unknown): { status: number; body?: unknown; type?: string } {
  const bootFlags = { available: true, enabled: m.opts.open };
  if (path === '/api/boot') {
    const boot: BootResponse = {
      kind: 'tenant', platformHost: new URL(m.opts.origin).hostname.split('.').slice(1).join('.'), version: 'e2e', access: 'full', siteEnabled: false,
      tenant: { id: 6, slug: new URL(m.opts.origin).hostname.split('.')[0]!, nameAr: m.config.center.nameAr, nameEn: m.config.center.nameEn, logoUrl: null, brand: null, status: 'active' },
      portal: bootFlags,
    };
    // `/api/boot?portal=1` (a /portal page's boot) brings the config while the portal is open (the API as built)
    const withConfig = new URLSearchParams(headers['x-query'] ?? '').get('portal') === '1' && m.opts.open && !m.opts.configDisabled;
    return { status: 200, body: withConfig ? { ...boot, portalConfig: m.config } : boot };
  }
  if (!path.startsWith('/api/portal')) return { status: 404, body: { statusCode: 404, code: 'not_found' } };
  // a closed portal: every portal call is 404 portal_disabled (the SPA must not even ask)
  if (!m.opts.open) return err(404, 'portal_disabled');
  if (path === '/api/portal/auth/config') return m.opts.configDisabled ? err(404, 'portal_disabled') : { status: 200, body: m.config };
  if (path === '/api/portal/auth/manifest') {
    const t = m.config.theme;
    const manifest: PortalWebManifest = {
      name: `${m.config.center.nameAr} — بوابة الطلاب وأولياء الأمور`, short_name: m.config.center.nameAr, lang: 'ar', dir: 'rtl', start_url: '/portal', scope: '/portal',
      display: 'standalone', theme_color: t.primary, background_color: t.surface,
      icons: [{ src: '/brand/mark-192.png', sizes: '192x192', type: 'image/png' }, { src: '/brand/mark-512.png', sizes: '512x512', type: 'image/png' }],
    };
    return { status: 200, body: manifest, type: 'application/manifest+json' };
  }

  if (path.startsWith('/api/portal/auth/') && method === 'POST' && headers['x-ecms'] !== '1') return err(403, 'csrf_failed');
  const b = (body ?? {}) as Record<string, unknown>;
  switch (`${method} ${path}`) {
    case 'POST /api/portal/auth/request': {
      if (!m.config.otp.available) return err(503, 'portal_otp_unavailable');
      const phone = String(b['phone'] ?? '');
      if (!/^\+201[0125]\d{8}$/.test(phone)) return err(422, 'validation');
      if (m.failures >= m.opts.lockAfter) return err(429, 'portal_locked');
      const resendOf = b['resendOf'] as string | undefined;
      if (resendOf) {
        const c = m.challenges.get(resendOf);
        const wait = c ? Math.ceil((c.resendAt - Date.now()) / 1000) : 0;
        if (wait > 0) return err(429, 'otp_resend_too_soon', { retryAfterSec: wait });
      }
      const id = resendOf ?? `00000000-0000-4000-8000-${String(++m.seq).padStart(12, '0')}`;
      m.challenges.set(id, { phone, resendAt: Date.now() + 60_000 });
      return { status: 200, body: { challengeId: id, resendAfterSec: 60, expiresInSec: 300 } };
    }
    case 'POST /api/portal/auth/verify': {
      const c = m.challenges.get(String(b['challengeId']));
      if (m.failures >= m.opts.lockAfter) return err(429, 'portal_locked');
      const ok = !!c && c.phone === b['phone'] && b['code'] === m.opts.code && m.opts.linkedPhones.includes(c.phone);
      if (!ok) {
        m.failures++;
        return err(400, 'otp_invalid', { attemptsLeft: Math.max(0, 5 - m.failures) });
      }
      m.challenges.delete(String(b['challengeId']));
      return { status: 200, body: signIn(m, c!.phone) };
    }
    case 'POST /api/portal/auth/link': {
      const token = String(b['token'] ?? '');
      const i = m.opts.linkTokens.indexOf(token);
      if (i < 0) return err(400, 'portal_link_invalid');
      m.opts.linkTokens.splice(i, 1); // one use
      return { status: 200, body: signIn(m, m.opts.linkedPhones[0]!) };
    }
    case 'POST /api/portal/auth/refresh': {
      if (!m.cookie || !m.phone) return { status: 204 };
      if (m.revoked) {
        m.cookie = false; // A6 clears the cookie on any 401
        return err(401, 'portal_no_access');
      }
      m.token = `portal-token-${++m.seq}`;
      return { status: 200, body: { accessToken: m.token, expiresIn: 900, me: me(m) } satisfies PortalAuthResponse };
    }
    case 'POST /api/portal/auth/logout': {
      m.cookie = false;
      m.token = null;
      return { status: 204 };
    }
  }

  // the session's calls
  const bearer = headers['authorization'] ?? '';
  if (!m.token || bearer !== `Bearer ${m.token}`) return err(401, bearer ? 'token_invalid' : 'unauthenticated');
  if (m.revoked) return err(401, 'portal_no_access');
  if (method === 'GET' && path === '/api/portal/me') return { status: 200, body: me(m) };
  if (method === 'POST' && path === '/api/portal/me/notice') {
    if (b['version'] !== PORTAL_PRIVACY_NOTICE.version) return err(409, 'portal_notice_outdated', { current: PORTAL_PRIVACY_NOTICE.version });
    m.noticeAccepted = PORTAL_PRIVACY_NOTICE.version;
    return { status: 200, body: me(m) };
  }
  if (path === '/api/portal/sessions') {
    if (method === 'GET') return { status: 200, body: m.sessions };
    if (method === 'DELETE') {
      m.sessions = m.sessions.filter((s) => s.current);
      return { status: 204 };
    }
  }
  const one = /^\/api\/portal\/sessions\/(\d+)$/.exec(path);
  if (one && method === 'DELETE') {
    const id = Number(one[1]);
    if (!m.sessions.some((s) => s.id === id && !s.current)) return err(404, 'not_found');
    m.sessions = m.sessions.filter((s) => s.id !== id);
    return { status: 204 };
  }
  if (m.noticeAccepted !== PORTAL_PRIVACY_NOTICE.version) return err(403, 'portal_notice_required');
  const sections = mockSections(m);
  if (method === 'GET' && path === '/api/portal/children') {
    return { status: 200, body: { children: m.opts.students.map((s) => s.child), sections, center: m.config.center } };
  }
  const data = /^\/api\/portal\/student\/(\d+)\/([a-z]+)$/.exec(path);
  if (data && method === 'GET') {
    const st = m.opts.students.find((s) => s.child.id === Number(data[1]));
    if (!st) return err(404, 'portal_student_not_found');
    const section = data[2]!;
    if (section !== 'overview' && (sections as unknown as Record<string, boolean>)[section] !== true) return err(404, 'portal_section_off');
    switch (section) {
      case 'overview': {
        // A7 as built: a figure whose section is off is left out
        const o: Partial<PortalOverview> = { student: st.child, sections, ...st.overview };
        if (!sections.attendance) delete o.attendanceRate;
        if (!sections.schedule) delete o.nextSession;
        return { status: 200, body: o };
      }
      case 'attendance': {
        const page = Number(new URLSearchParams(headers['x-query'] ?? '').get('page') ?? 1) || 1;
        return { status: 200, body: { rows: st.attendance.slice((page - 1) * 50, page * 50), page, total: st.attendance.length } satisfies PortalAttendanceResponse };
      }
      case 'marks': return { status: 200, body: st.marks };
      case 'exams': return { status: 200, body: st.exams };
      case 'results': return { status: 200, body: { center: m.config.center, ...st.results } satisfies PortalResultsResponse };
      case 'schedule': return { status: 200, body: st.schedule };
      case 'lms': return { status: 200, body: st.lms };
      case 'balance': return { status: 200, body: st.balance };
      case 'receipts': return { status: 200, body: st.receipts };
    }
  }
  return err(404, 'not_found');
}

/** Routes the boot and every /api/portal call of a context (or one page) through the mock. */
export async function installPortalMock(target: BrowserContext | Page, m: PortalMock): Promise<void> {
  await target.route((url) => url.pathname === '/api/boot' || url.pathname.startsWith('/api/portal'), async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const headers: Record<string, string> = { ...req.headers(), 'x-query': url.search.slice(1) };
    let body: unknown = null;
    try {
      body = req.postData() ? req.postDataJSON() : null;
    } catch {
      body = req.postData();
    }
    m.calls.push({ method: req.method(), path: url.pathname, auth: headers['authorization'] ?? null, xEcms: headers['x-ecms'] ?? null, lang: headers['accept-language'] ?? null, body });
    if (m.opts.delayMs) await new Promise((r) => setTimeout(r, m.opts.delayMs));
    const a = answer(m, req.method(), url.pathname, headers, body);
    await route.fulfill({
      status: a.status,
      headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' },
      contentType: a.type ?? 'application/json',
      body: a.status === 204 ? '' : JSON.stringify(a.body),
    });
  });
}

/** A valid-looking login-link token (43 base64url characters). */
export function linkToken(seed: string): string {
  return (seed.replace(/[^A-Za-z0-9_-]/g, '') + 'x'.repeat(43)).slice(0, 43);
}
