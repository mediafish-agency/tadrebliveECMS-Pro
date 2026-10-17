/**
 * The staff side of the student and guardian portal (Phase 4, W7; docs/CONTRACTS.md «Phase 4 (portal) — step 0»), end
 * to end. Two parts:
 *
 *  A. the screens against a stand-in of API.portalAdmin.* (A6 / A7's contract through Playwright's routing; the boot's
 *     `portal.enabled` follows the stand-in), on any server — the console's availability uses the REAL platform API:
 *     1. the console: /admin/settings/portal lists the center (all centers / a list; the explanation), saved for real;
 *     2. the center owner: the processor notice gates the switch (locked until accepted), the switch on (asked, the
 *        boot reloaded: the student tab appears), dues and receipts off by default with the warning, the portal URL;
 *     3. the front desk (secretary): no settings section, the student's «البوابة» tab — numbers MASKED, «إرسال رابط
 *        الدخول» → the ABSOLUTE link in text, in the QR (decoded) and in the wa.me message; second guardian; block /
 *        unblock; sessions and «تسجيل الخروج»;
 *     4. a teacher: no tab, no section; 5. the website builder's «بوابة أولياء الأمور» switch (A5's real API);
 *     6. «حذف بيانات البوابة لهذا الرقم» (the owner, at 390): what goes, what stays, a reason first, then the counts —
 *        the front desk never has the item (test 3);
 *  B. against A6 / A7's real API (needs them: E2E_PORTAL_API=1; FOR THE INTEGRATOR): the owner accepts the notice and
 *     switches the portal on, a real login link signs a fresh browser in, the owner erases that number's portal data at
 *     390 (the guardian's browser is out at once), the site header shows the link once published (front door,
 *     center_site), and switching the portal off removes it again.
 *
 * Runs on the dev servers or the door (`target(info)`); screenshots of every screen at 390 / 1440 go to E2E_SHOTS when
 * set (the W7 review).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import {
  API, DEFAULT_PORTAL_SETTINGS, PORTAL_ERASE_PATH, PORTAL_LIMITS, PORTAL_PROCESSOR_NOTICE, TID, maskPortalPhone,
  type PortalAdminSessionDto, type PortalLinkedPhone, type PortalPlatformSetting, type PortalSettingsDto, type PortalStudentAccessDto,
} from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, runStamp, setPlatformSetting, signIn, target, uniqueMobile, type DoorCenter, type Target } from './helpers/door.js';
import { decodeQr } from './helpers/qr.js';
import { pickSuggestion } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env['E2E_SHOTS']?.trim() || null;
const REAL = process.env['E2E_PORTAL_API'] === '1';
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1440, height: 900 };

let t: Target;
let center: DoorCenter;
let centerApi: Api;
let studentId = 0;
const guardian = uniqueMobile();
const own = uniqueMobile();
const users: Record<'secretary' | 'teacher', { phone: string; password: string }> = { secretary: { phone: '', password: '' }, teacher: { phone: '', password: '' } };

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400); // the last fade-in
  // the app scrolls inside its shell: grow the window to the tallest scroller for the picture, then put it back
  const size = page.viewportSize()!;
  const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll<HTMLElement>('*')].map((e) => e.scrollHeight)));
  await page.setViewportSize({ width: size.width, height: Math.min(Math.max(size.height, tall + 40), 6000) });
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  await page.setViewportSize(size);
}

/**
 * The text of a QR <img>: its data: URL drawn on a blank page of the same browser (the door's CSP refuses the jsQR
 * script on the app's own page), read with helpers/qr.ts.
 */
async function qrText(page: Page, testId: string): Promise<string | null> {
  const src = await page.getByTestId(testId).getAttribute('src');
  const blank = await page.context().newPage();
  try {
    await blank.setContent(`<img src="${src}" width="216" height="216">`);
    return await decodeQr(blank, blank.locator('img'));
  } finally {
    await blank.close();
  }
}

/** Closes a context whose routes may still be answering (the boot's stand-in fetches the real one). */
async function done(ctx: BrowserContext): Promise<void> {
  await ctx.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}

/** «label: n» as the app writes a count (NumPipe isolates the number left-to-right in Arabic: U+2066 … U+2069). */
const count = (label: string, n: number): RegExp => new RegExp(`${label}: \u2066?${n}\u2069?`);

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.beforeAll(async ({}, info) => {
  t = target(info);
  // a unique name: the console's center picker searches by name
  center = await provisionCenter(await ownerApi(t), { nameAr: `مركز النور ${runStamp().slice(-5)}`, platform: t.platformUrl });
  centerApi = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const roles = await centerApi.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
  for (const key of ['secretary', 'teacher'] as const) {
    const phone = uniqueMobile().local;
    users[key] = { phone, password: 'Staff-pw-2026' };
    await centerApi.post('/api/users', { name: `مستخدم ${key}`, phone, roleIds: [roles.records.find((r) => r.key === key)!.id], password: users[key].password });
  }
  const grade = (await centerApi.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  studentId = (await centerApi.post<{ id: number }>(API.m('student'), { nameAr: 'يوسف أحمد سامي', gradeId: grade.id, guardianPhone: guardian.local, phone: own.local })).id;
});

/* ================================================================ the stand-in of API.portalAdmin.* */

interface PortalMock {
  origin: string;
  settings: PortalSettingsDto;
  phones: PortalLinkedPhone[];
  sessions: PortalAdminSessionDto[];
  /** the center owner may accept the notice (the API's portal_owner_only otherwise); portal:manage (the panel's canManage) */
  owner: boolean;
  calls: string[];
  /** the bodies of POST PORTAL_ERASE_PATH */
  erased: Record<string, unknown>[];
  seq: number;
}

function createMock(): PortalMock {
  const s: PortalSettingsDto = {
    // this center lets students sign in with their own numbers (off by default): the panel's second row is one
    available: true, ...structuredClone(DEFAULT_PORTAL_SETTINGS), allowStudents: true, allowedStatuses: ['active'], platformOtpCap: 50, otpAvailable: false,
    processorNotice: { current: PORTAL_PROCESSOR_NOTICE.version, acceptedVersion: null, acceptedAt: null, acceptedBy: null },
    privacyNoticeVersion: 1, portalUrl: `${center.url}/portal`, updatedAt: null,
  } as PortalSettingsDto;
  return {
    origin: center.url, settings: s, owner: true, calls: [], erased: [], seq: 100,
    phones: [
      // A7 sends the guardian's relation as the record's raw guardian_relation key
      { phone: guardian.e164, via: 'guardian', contactId: null, relation: 'father', block: null, eligible: true, identity: { id: 31, status: 'active', lastLoginAt: '2026-10-11T18:20:00Z', sessions: 2 } },
      { phone: own.e164, via: 'student', contactId: null, relation: null, block: null, eligible: true, identity: null },
    ],
    sessions: [
      { identityId: 31, phone: guardian.e164, deviceLabel: 'Chrome على Android', createdAt: '2026-10-01T10:00:00Z', lastUsedAt: '2026-10-11T18:20:00Z' },
      { identityId: 31, phone: guardian.e164, deviceLabel: 'Safari على iPhone', createdAt: '2026-10-05T09:00:00Z', lastUsedAt: '2026-10-09T07:45:00Z' },
    ],
  };
}

/** The live rule, as A7 applies it: a block, the center's switch for the kind (contacts always), nothing else here. */
function accessOf(m: PortalMock): PortalStudentAccessDto {
  const phones = m.phones.map((p) => ({
    ...p,
    eligible: !p.block && (p.via === 'guardian' ? m.settings.allowGuardians : p.via === 'student' ? m.settings.allowStudents : true),
    identity: p.identity ? { ...p.identity, sessions: m.sessions.filter((x) => x.identityId === p.identity!.id).length } : null,
  }));
  return { studentId, enabled: m.settings.enabled, otpAvailable: m.settings.otpAvailable, phones, canManage: m.owner };
}

async function installPortalMock(ctx: BrowserContext, m: PortalMock): Promise<void> {
  // the boot: the real one, its portal flags the stand-in's (A7 would change them through portal_settings)
  await ctx.route((url) => url.pathname === API.boot, async (route) => {
    try {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      if (body['kind'] === 'tenant') body['portal'] = { available: m.settings.available, enabled: m.settings.available && m.settings.enabled };
      await route.fulfill({ response: res, json: body });
    } catch {
      // the page (or its context) went away meanwhile
      await route.continue().catch(() => undefined);
    }
  });
  await ctx.route((url) => url.pathname.startsWith('/api/portal-admin/'), (route) => handle(route, m));
}

async function handle(route: Route, m: PortalMock): Promise<void> {
  const req = route.request();
  const url = new URL(req.url());
  const p = url.pathname.replace('/api/portal-admin', '');
  const method = req.method();
  m.calls.push(`${method} ${url.pathname}`);
  const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const refuse = (status: number, code: string) => json(status, { statusCode: status, code, message: { ar: code, en: code } });
  const body = (): Record<string, unknown> => { try { return (req.postDataJSON() ?? {}) as Record<string, unknown>; } catch { return {}; } };
  const now = new Date().toISOString();
  let r: RegExpExecArray | null;

  if (p === '/settings' && method === 'GET') return json(200, m.settings);
  if (p === '/settings' && method === 'PUT') {
    const w = body();
    if (w['enabled'] === true && m.settings.processorNotice.acceptedVersion !== m.settings.processorNotice.current) return refuse(409, 'portal_processor_notice_required');
    m.settings = { ...m.settings, ...w, updatedAt: now } as PortalSettingsDto;
    return json(200, m.settings);
  }
  if (p === '/settings/accept-notice' && method === 'POST') {
    if (!m.owner) return refuse(403, 'portal_owner_only');
    m.settings = { ...m.settings, processorNotice: { ...m.settings.processorNotice, acceptedVersion: Number(body()['version']), acceptedAt: now, acceptedBy: 'أ. هالة سمير' } };
    return json(200, m.settings);
  }
  if ((r = /^\/students\/(\d+)$/.exec(p)) && method === 'GET') return json(200, accessOf(m));
  if (p === '/contacts' && method === 'POST') {
    const b = body();
    if (m.phones.some((x) => x.phone === b['phone'])) return refuse(409, 'portal_contact_exists');
    if (m.phones.filter((x) => x.via === 'contact').length >= PORTAL_LIMITS.maxContactsPerStudent) return refuse(422, 'portal_contacts_full');
    const id = ++m.seq;
    m.phones.push({ phone: String(b['phone']), via: 'contact', contactId: id, relation: (b['relation'] as string | null) ?? null, block: null, eligible: true, identity: null });
    return json(200, { id, studentId, phone: b['phone'], relation: b['relation'] ?? null, addedBy: 'السكرتير', createdAt: now });
  }
  if ((r = /^\/contacts\/(\d+)$/.exec(p)) && method === 'DELETE') {
    m.phones = m.phones.filter((x) => x.contactId !== Number(r![1]));
    return route.fulfill({ status: 204 });
  }
  if (p === '/blocks' && method === 'POST') {
    const b = body();
    const id = ++m.seq;
    const block = { id, reason: (b['reason'] as string | null) ?? null, at: now };
    for (const x of m.phones) if (x.phone === b['phone']) x.block = block;
    return json(200, { id, studentId, phone: b['phone'], reason: block.reason, by: 'السكرتير', at: now });
  }
  if ((r = /^\/blocks\/(\d+)$/.exec(p)) && method === 'DELETE') {
    for (const x of m.phones) if (x.block?.id === Number(r[1])) x.block = null;
    return route.fulfill({ status: 204 });
  }
  if (p === '/links' && method === 'POST') {
    const phone = String(body()['phone']);
    if (!accessOf(m).phones.some((x) => x.phone === phone && x.eligible)) return refuse(422, 'portal_phone_not_linked');
    const token = `${'T'.repeat(20)}${String(++m.seq).padStart(23, '0')}`.slice(0, 43);
    const link = `${m.origin}/portal/login#t=${token}`;
    return json(200, { url: link, expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(), message: `مرحبًا، هذا رابط الدخول إلى بوابة الطلاب وأولياء الأمور في ${center.nameAr}:\n${link}` });
  }
  if (url.pathname === PORTAL_ERASE_PATH && method === 'POST') {
    // A7's erase, as far as the panel sees it: the number's identity and devices go; a block on its rows; its extra numbers
    if (!m.owner) return refuse(403, 'forbidden');
    const b = body();
    m.erased.push(b);
    const rows = m.phones.filter((x) => x.phone === b['phone']);
    const ids = new Set(rows.map((x) => x.identity?.id).filter((x): x is number => x !== undefined));
    const devices = m.sessions.filter((x) => ids.has(x.identityId)).length;
    m.sessions = m.sessions.filter((x) => !ids.has(x.identityId));
    for (const x of rows) x.identity = null;
    let blocks = 0;
    if (b['block'] === true) for (const x of rows) if (!x.block) { x.block = { id: ++m.seq, reason: String(b['reason']), at: now }; blocks++; }
    const before = m.phones.length;
    if (b['contacts'] !== false) m.phones = m.phones.filter((x) => !(x.phone === b['phone'] && x.via === 'contact'));
    const linkedStudents = accessOf(m).phones.some((x) => x.phone === b['phone'] && x.eligible) ? 1 : 0;
    return json(200, { identities: ids.size, devices, sessions: devices * 3, accessLog: ids.size * 14, loginLinks: 1, attempts: 2, codes: 1, contacts: before - m.phones.length, blocks, linkedStudents });
  }
  if (p === '/sessions' && method === 'GET') return json(200, m.sessions);
  if (p === '/sessions' && method === 'DELETE') { m.sessions = []; return route.fulfill({ status: 204 }); }
  if ((r = /^\/sessions\/(\d+)$/.exec(p)) && method === 'DELETE') {
    m.sessions = m.sessions.filter((x) => x.identityId !== Number(r![1]));
    return route.fulfill({ status: 204 });
  }
  return refuse(404, 'not_found');
}

/**
 * The UI sign-in (helpers' signIn). Chromium sometimes drops the login response's body once the app has moved on to its
 * first page; the sign-in itself went through (the helper saw the side menu), so only that read is forgiven here.
 */
async function signInUi(page: Page, url: string, login: string, password: string): Promise<void> {
  await signIn(page, url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
}

/** A staff member signed in (wide: the sign-in waits for the side menu), with the stand-in installed. */
async function staffPage(browser: Browser, who: 'owner' | 'secretary' | 'teacher', m: PortalMock | null, viewport = WIDE) {
  const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl });
  if (m) await installPortalMock(ctx, m);
  const [login, password] = who === 'owner' ? [center.ownerPhone, center.ownerPassword] : [users[who].phone, users[who].password];
  await signInUi(page, center.url, login, password);
  await page.setViewportSize(viewport);
  return { page, ctx, w };
}

/* ================================================================ A. the screens */

test.describe('A. the staff screens (the stand-in API)', () => {
  test('the console: «بوابة الطلاب وأولياء الأمور» lists the center (the real platform API); the explanation; the phone layout', async ({ browser }) => {
    const owner = await ownerApi(t);
    const before = await setPlatformSetting<PortalPlatformSetting>(owner, 'portal', (v) => ({ ...v, allCenters: false, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
    const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl });
    await signInUi(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!); // Phase 7: the console's host (t.consoleUrl)
    await page.goto(`${t.consoleUrl}/settings/portal`);
    const section = page.getByTestId(TID.portalAdmin.consoleSection);
    await expect(section).toBeVisible();
    await expect(section).toContainText('إتاحة البوابة لمركز لا تفعّلها');
    await expect(page.getByTestId(TID.portalAdmin.consoleAll)).not.toBeChecked();
    await pickSuggestion(page, page.getByTestId(TID.admin.settingsField('portal.addTenant')), center.nameAr);
    await expect(page.getByTestId(TID.portalAdmin.consoleTenants)).toContainText(center.nameAr);
    await shot(page, 'console-1440');
    await page.getByTestId(TID.admin.settingsSave).click();
    await expect.poll(async () => (await owner.get<{ value: PortalPlatformSetting }>(API.platform.settings('portal'))).value.tenantIds).toContain(center.tenantId);
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(page.getByTestId(TID.portalAdmin.consoleTenants)).toContainText(center.slug);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'console-390');
    // the boot of the center now says «available» (not enabled: the center has not switched it on)
    const boot = await (await page.request.get(`${center.url}${API.boot}`)).json() as { portal?: { available: boolean; enabled: boolean } };
    expect(boot.portal).toEqual({ available: true, enabled: false });
    expect(w.errors).toEqual([]);
    await done(ctx);
    void before;
  });

  test('the owner: the notice gates the switch; on → the boot reloads and the student tab appears; money off with its warning', async ({ browser }) => {
    const m = createMock();
    const { page, ctx, w } = await staffPage(browser, 'owner', m);
    await page.goto(`${center.url}/settings/center/portal`);
    const section = page.getByTestId(TID.portalAdmin.section);
    await expect(section).toBeVisible();
    // locked: the notice is not accepted
    const enable = page.getByTestId(TID.portalAdmin.enable);
    await expect(enable).toBeDisabled();
    await expect(page.getByTestId(TID.portalAdmin.notice)).toHaveAttribute('data-state', 'none');
    await expect(page.getByTestId(TID.portalAdmin.notice)).toContainText(PORTAL_PROCESSOR_NOTICE.body[0]!.ar.slice(0, 30));
    await expect(page.getByTestId(TID.portalAdmin.acceptNotice)).toBeDisabled();
    // the URL is absolute, opened in a new tab (another base)
    const link = page.getByTestId(TID.portalAdmin.portalUrl);
    await expect(link).toHaveAttribute('href', `${center.url}/portal`);
    await expect(link).toHaveAttribute('target', '_blank');
    // dues and receipts: off by default, the warning shown
    await expect(page.getByTestId(TID.portalAdmin.field('showMoney'))).not.toBeChecked();
    await expect(page.getByTestId(TID.portalAdmin.moneyWarning)).toBeVisible();
    await shot(page, 'section-locked-1440');

    await page.getByTestId(TID.portalAdmin.agree).check();
    await page.getByTestId(TID.portalAdmin.acceptNotice).click();
    await expect(page.getByTestId(TID.portalAdmin.notice)).toHaveAttribute('data-state', 'accepted');
    await expect(enable).toBeEnabled();
    expect(m.calls).toContain('POST /api/portal-admin/settings/accept-notice');

    await enable.check();
    await page.getByTestId(TID.portalAdmin.save).click();
    await page.getByTestId('portal-admin-confirm-enable').click();
    await expect(page.getByTestId(TID.portalAdmin.state)).toHaveText(/مفعّلة/);
    expect(m.settings.enabled).toBe(true);
    // the boot was read again: the student page has its «البوابة» tab now
    await page.goto(`${center.url}/m/student/${studentId}`);
    await expect(page.getByTestId(TID.form.tab('portal'))).toBeVisible();
    await page.goto(`${center.url}/settings/center/portal`);
    await expect(section).toBeVisible();
    await shot(page, 'section-on-1440');
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(section).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'section-on-390');
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('the front desk: no settings section; the student\'s tab — masked numbers, the absolute link (text, QR, wa.me), contacts, blocks, sign-outs', async ({ browser }) => {
    const m = createMock();
    m.owner = false;
    m.settings = { ...m.settings, enabled: true, processorNotice: { ...m.settings.processorNotice, acceptedVersion: 1, acceptedAt: '2026-10-12T08:00:00Z', acceptedBy: 'أ. هالة سمير' } };
    const { page, ctx, w } = await staffPage(browser, 'secretary', m);
    await page.goto(`${center.url}/settings/center`);
    await expect(page.getByTestId('settings-tab-portal')).toHaveCount(0);

    await page.goto(`${center.url}/m/student/${studentId}`);
    await page.getByTestId(TID.form.tab('portal')).click();
    const panel = page.getByTestId(TID.portalAdmin.panel);
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).toBeVisible();
    // masked: the full number never shows
    await expect(panel).toContainText(maskPortalPhone(guardian.e164));
    await expect(panel).not.toContainText(guardian.local.slice(3, 7));
    await expect(panel).toContainText('Chrome على Android');
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).toContainText('رقم محمول ولي الأمر (أب)');
    await shot(page, 'panel-1440');

    // «إرسال رابط الدخول»
    await panel.getByTestId(TID.portalAdmin.link(0)).click();
    const url = page.getByTestId(TID.portalAdmin.linkUrl);
    await expect(url).toHaveText(new RegExp(`^${center.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/portal/login#t=[A-Za-z0-9_-]{43}$`));
    const abs = (await url.textContent())!.trim();
    expect(await qrText(page, TID.portalAdmin.linkQr)).toBe(abs);
    const wa = await page.getByTestId(TID.portalAdmin.linkWhatsapp).getAttribute('href');
    expect(wa).toMatch(new RegExp(`^https://wa\\.me/${guardian.e164.slice(1)}\\?text=`));
    expect(decodeURIComponent(wa!.split('?text=')[1]!)).toContain(abs);
    await expect(page.getByTestId(TID.portalAdmin.linkWhatsapp)).toHaveAttribute('target', '_blank');
    await shot(page, 'link-dialog-1440');
    await page.keyboard.press('Escape');

    // a second guardian
    await panel.getByTestId(TID.portalAdmin.addContact).click();
    const mother = uniqueMobile();
    await page.getByTestId(TID.portalAdmin.contactPhone).fill(mother.local);
    await page.getByRole('button', { name: 'الأم' }).click();
    await page.getByTestId(TID.portalAdmin.contactSave).click();
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(2))).toContainText(maskPortalPhone(mother.e164));
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(2))).toContainText('الأم');

    // «منع الوصول» the student's own number, then «إلغاء المنع»
    await panel.getByTestId(TID.portalAdmin.phoneActions(1)).click();
    await expect(page.getByTestId(TID.portalAdmin.block(1))).toBeVisible();
    await expect(page.getByTestId(TID.portalAdmin.erase(1))).toHaveCount(0); // portal:manage only
    await page.getByTestId(TID.portalAdmin.block(1)).click();
    await page.getByTestId(TID.portalAdmin.blockReason).fill('بناءً على طلب ولي الأمر');
    await page.getByTestId(TID.portalAdmin.blockConfirm).click();
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(1))).toHaveAttribute('data-state', 'blocked');
    await expect(panel.getByTestId(TID.portalAdmin.link(1))).toHaveCount(0);
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(1))).toContainText('بناءً على طلب ولي الأمر');
    await shot(page, 'panel-blocked-1440');
    const blockId = m.phones[1]!.block!.id;
    await panel.getByTestId(TID.portalAdmin.unblock(blockId)).click();
    await page.getByTestId('confirm-ok').click();
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(1))).toHaveAttribute('data-state', 'eligible');

    // sign the guardian's number out of its devices
    await panel.getByTestId(TID.portalAdmin.endSessions(31)).click();
    await page.getByTestId('confirm-ok').click();
    await expect(panel).toContainText('لا توجد أجهزة مسجّل دخولها الآن.');
    expect(m.calls).toEqual(expect.arrayContaining([
      'POST /api/portal-admin/links', 'POST /api/portal-admin/contacts', 'POST /api/portal-admin/blocks', `DELETE /api/portal-admin/blocks/${blockId}`,
      'DELETE /api/portal-admin/sessions/31',
    ]));

    // the phone width
    await page.setViewportSize(PHONE);
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'panel-390');
    await panel.getByTestId(TID.portalAdmin.link(0)).click();
    await expect(page.getByTestId(TID.portalAdmin.linkQr)).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'link-dialog-390');
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('the owner: «حذف بيانات البوابة لهذا الرقم» at 390 — what goes, what stays, a reason first, then the counts', async ({ browser }) => {
    const m = createMock();
    m.settings = { ...m.settings, enabled: true, processorNotice: { ...m.settings.processorNotice, acceptedVersion: 1, acceptedAt: '2026-10-12T08:00:00Z', acceptedBy: 'أ. هالة سمير' } };
    const { page, ctx, w } = await staffPage(browser, 'owner', m, PHONE);
    await page.goto(`${center.url}/m/student/${studentId}`);
    await page.getByTestId(TID.form.tab('portal')).click();
    const panel = page.getByTestId(TID.portalAdmin.panel);
    await panel.getByTestId(TID.portalAdmin.phoneActions(0)).click();
    await page.getByTestId(TID.portalAdmin.erase(0)).click();
    const dialog = page.getByRole('dialog');
    for (const text of ['ما يُحذف:', 'سجل الاطلاع', 'ما لا يُحذف:', 'رقم المحمول المسجّل في بيانات الطالب', 'الدخول إلى البوابة من جديد', '«منع الوصول أيضًا»', 'لا يمكن التراجع عن ذلك.']) {
      await expect(dialog, text).toContainText(text);
    }
    await expect(dialog).toContainText(maskPortalPhone(guardian.e164));
    // the guardian's number is no extra number: no such box; «منع الوصول أيضًا» unticked
    await expect(page.getByTestId(TID.portalAdmin.eraseContacts)).toHaveCount(0);
    await expect(page.getByTestId(TID.portalAdmin.eraseBlock)).not.toBeChecked();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'erase-dialog-390');

    // a reason first
    await page.getByTestId(TID.portalAdmin.eraseConfirm).click();
    await expect(dialog).toContainText('اكتب سبب الحذف');
    expect(m.erased).toEqual([]);
    await page.getByTestId(TID.portalAdmin.eraseReason).fill('طلب ولي الأمر حذف بياناته من البوابة');
    await page.getByTestId(TID.portalAdmin.eraseBlock).check();
    await page.getByTestId(TID.portalAdmin.eraseConfirm).click();

    const result = page.getByTestId(TID.portalAdmin.eraseResult);
    await expect(result).toContainText(count('الأجهزة', 2));
    await expect(result).toContainText(count('حساب الرقم في البوابة', 1));
    await expect(result).toContainText('لا يرى الرقم الآن بيانات أي طالب في المركز');
    expect(m.erased).toEqual([{ phone: guardian.e164, reason: 'طلب ولي الأمر حذف بياناته من البوابة', block: true, contacts: false }]);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'erase-done-390');
    await page.getByTestId(TID.portalAdmin.eraseDone).click();
    await expect(result).toHaveCount(0);
    // the panel read again: the number blocked, never signed in, its devices gone
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).toHaveAttribute('data-state', 'blocked');
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).toContainText('لم يدخل إلى البوابة بعد');
    await expect(panel).toContainText('لا توجد أجهزة مسجّل دخولها الآن.');
    expect(w.errors).toEqual([]);
    await done(ctx);
  });

  test('a teacher sees nothing of the portal (no tab, no section)', async ({ browser }) => {
    const m = createMock();
    m.settings = { ...m.settings, enabled: true };
    const { page, ctx } = await staffPage(browser, 'teacher', m);
    await page.goto(`${center.url}/settings/center/portal`);
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await expect(page.getByTestId(TID.portalAdmin.section)).toHaveCount(0);
    await expect(page.getByTestId('settings-tab-portal')).toHaveCount(0);
    expect(m.calls).toEqual([]);
    await done(ctx);
  });

  test('the website builder: «بوابة أولياء الأمور» in the header (saved through A5\'s real API) once the portal is available', async ({ browser }) => {
    const m = createMock();
    const { page, ctx, w } = await staffPage(browser, 'owner', m);
    await page.goto(`${center.url}/settings/website/settings`);
    const sw = page.getByTestId(TID.website.settingsField('portalLogin'));
    await expect(sw).toBeVisible();
    await expect(sw).not.toBeChecked();
    await sw.check();
    await page.getByTestId(TID.website.settingsSave).click();
    await expect.poll(async () => (await centerApi.get<{ header: { portalLogin?: boolean } }>(API.website.settings)).header.portalLogin).toBe(true);
    await shot(page, 'website-switch-1440');
    // not available → no switch
    m.settings = { ...m.settings, available: false };
    await page.reload();
    await expect(page.getByTestId(TID.website.settingsField('staffLogin'))).toBeVisible();
    await expect(sw).toHaveCount(0);
    expect(w.errors).toEqual([]);
    await done(ctx);
  });
});

/* ================================================================ B. against A6 / A7 (FOR THE INTEGRATOR: E2E_PORTAL_API=1) */

test.describe('B. the real portal-admin API (A6 + A7)', () => {
  test.skip(!REAL, 'needs A6 / A7 (set E2E_PORTAL_API=1 once /api/portal-admin answers)');

  test('the owner accepts the notice and switches the portal on; the secretary\'s real login link signs a fresh browser in', async ({ browser }) => {
    const { page, ctx, w } = await staffPage(browser, 'owner', null);
    await page.goto(`${center.url}/settings/center/portal`);
    await page.getByTestId(TID.portalAdmin.agree).check();
    await page.getByTestId(TID.portalAdmin.acceptNotice).click();
    await page.getByTestId(TID.portalAdmin.enable).check();
    await page.getByTestId(TID.portalAdmin.save).click();
    await page.getByTestId('portal-admin-confirm-enable').click();
    await expect(page.getByTestId(TID.portalAdmin.state)).toHaveText(/مفعّلة/);
    expect(w.errors).toEqual([]);
    await done(ctx);

    const desk = await staffPage(browser, 'secretary', null);
    await desk.page.goto(`${center.url}/m/student/${studentId}`);
    await desk.page.getByTestId(TID.form.tab('portal')).click();
    await desk.page.getByTestId(TID.portalAdmin.link(0)).click();
    const abs = (await desk.page.getByTestId(TID.portalAdmin.linkUrl).textContent())!.trim();
    expect(abs.startsWith(`${center.url}/portal/login#t=`)).toBe(true);
    expect(await qrText(desk.page, TID.portalAdmin.linkQr)).toBe(abs);
    await done(desk.ctx);

    const guest = await freshPage(browser, { platform: t.platformUrl, viewport: PHONE });
    await guest.page.goto(abs);
    await expect(guest.page).toHaveURL(new RegExp(`^${center.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/portal`));
    await expect(guest.page.getByTestId(TID.portal.disabled)).toHaveCount(0);
    await done(guest.ctx);
  });

  test('the owner erases the guardian\'s portal data at 390: the guardian\'s browser is out at once; the counts; the number may sign in again', async ({ browser }) => {
    // the guardian, signed in with a real login link, the privacy notice accepted
    const link = await centerApi.post<{ url: string }>(API.portalAdmin.links, { studentId, phone: guardian.e164 });
    const guest = await freshPage(browser, { platform: t.platformUrl, viewport: PHONE });
    await guest.page.goto(link.url);
    await guest.page.getByTestId(TID.portal.noticeAccept).click();
    await expect(guest.page.getByTestId(TID.portal.notice)).toHaveCount(0);
    await expect(guest.page).not.toHaveURL(/\/portal\/login/);

    const { page, ctx, w } = await staffPage(browser, 'owner', null, PHONE);
    await page.goto(`${center.url}/m/student/${studentId}`);
    await page.getByTestId(TID.form.tab('portal')).click();
    const panel = page.getByTestId(TID.portalAdmin.panel);
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).not.toContainText('لم يدخل إلى البوابة بعد');
    await panel.getByTestId(TID.portalAdmin.phoneActions(0)).click();
    await page.getByTestId(TID.portalAdmin.erase(0)).click();
    await page.getByTestId(TID.portalAdmin.eraseReason).fill('طلب ولي الأمر حذف بياناته من البوابة');
    await page.getByTestId(TID.portalAdmin.eraseConfirm).click();
    const result = page.getByTestId(TID.portalAdmin.eraseResult);
    await expect(result).toContainText(count('حساب الرقم في البوابة', 1));
    await expect(result).toContainText('ما زال الرقم مرتبطًا بطلاب');
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'erase-real-390');
    await page.getByTestId(TID.portalAdmin.eraseDone).click();
    await expect(panel.getByTestId(TID.portalAdmin.phoneRow(0))).toContainText('لم يدخل إلى البوابة بعد');
    expect(w.errors).toEqual([]);
    await done(ctx);

    // the guardian's browser: signed out — its next load is the sign-in page
    await guest.page.reload();
    await expect(guest.page).toHaveURL(/\/portal\/login/);
    await done(guest.ctx);
    // still the guardian on the record: a new login link works (a new identity, the notice again)
    const again = await centerApi.post<{ url: string }>(API.portalAdmin.links, { studentId, phone: guardian.e164 });
    const back = await freshPage(browser, { platform: t.platformUrl, viewport: PHONE });
    await back.page.goto(again.url);
    await expect(back.page.getByTestId(TID.portal.noticeAccept)).toBeVisible();
    await done(back.ctx);
  });

  test('the site header shows «بوابة أولياء الأمور» once published while the portal is open, and not after switching it off', async ({ browser }) => {
    test.skip(!t.platformUrl.includes(':4'), 'the front door (center_site) only');
    const s = await centerApi.get<{ draftRev: number }>(API.website.settings);
    await centerApi.put(API.website.settings, { enabled: true, header: { ...(await centerApi.get<{ header: object }>(API.website.settings)).header, portalLogin: true } }, { 'If-Match': `"${s.draftRev}"` });
    const home = (await centerApi.get<{ id: number; kind: string }[]>(API.website.pages)).find((p) => p.kind === 'home')!;
    await centerApi.post(API.website.pagePublish(home.id), { draftRev: (await centerApi.get<{ draftRev: number }>(API.website.pageDraft(home.id))).draftRev });
    await centerApi.post(API.website.publish, {});
    const { page, ctx } = await freshPage(browser, { platform: t.platformUrl });
    await expect.poll(async () => { await page.goto(`${center.url}/`); return page.locator('a[data-portal-login]').count(); }, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.locator('a[data-portal-login]').first()).toHaveAttribute('href', '/portal/login');
    // off → the refresher takes the link away
    await centerApi.put(API.portalAdmin.settings, { enabled: false });
    await expect.poll(async () => { await page.goto(`${center.url}/`); return page.locator('a[data-portal-login]').count(); }, { timeout: 90_000, intervals: [2000] }).toBe(0);
    await done(ctx);
  });
});
