/**
 * «الصورة الشخصية» and the staff's own name (@ecms/shared people.ts; docs/CONTRACTS.md «الصورة الشخصية»), end to end on a
 * fresh center (the real API; the files served by the door's Caddy from FILES_DIR):
 *  1. a secretary renames herself in «إعداداتي» (the pencil, inline) and the top bar follows at once;
 *  2. she picks a picture, crops it and saves: the top bar shows her `/u/…-64.webp`, a reload keeps it; «إزالة الصورة»
 *     (asked first) brings the initials back;
 *  3. the owner sets the teacher's photo from the users list («الملف الشخصي»: the row shows it) and records the
 *     teacher's consent «بموافقة المدرس»;
 *  4. in the portal, the guardian sees the teacher's photo in the schedule once consented, and the initials again once
 *     the consent is withdrawn.
 * No console error throughout. Run at the door (front-door project: Caddy serves the photos from FILES_DIR):
 *   E2E_PLATFORM_URL=… E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=front-door e2e/my-profile.spec.ts
 */
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { API, PEOPLE_TID, PORTAL_PROCESSOR_NOTICE, TID, cairoToday, type PortalLoginLinkResponse, type RecordData, type ScheduleSlot } from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, setPlatformSetting, signIn, target, uniqueMobile, type DoorCenter, type Target, type Watch } from './helpers/door.js';
import { png } from './helpers/png.js';

test.describe.configure({ mode: 'serial' });

/** the screens, for a look (as e2e/portal.spec.ts keeps its own) */
const SHOTS = '.tmp/qa/my-profile';
mkdirSync(SHOTS, { recursive: true });

const SECRETARY = { name: 'هالة سمير', phone: uniqueMobile().local, password: 'Staff#2026x' };
const TEACHER = { name: 'أ. أحمد سمير', phone: uniqueMobile().local, password: 'Teach#2026x' };
const GUARDIAN = uniqueMobile();
const STUDENT = 'يوسف أحمد سالم';
const WEEKLY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
/** a 64 px avatar file of this center's photos */
const SMALL = /\/files\/t\d+\/u\/[0-9a-f]{2}\/[0-9a-f]{64}-64\.webp$/;
/** a picture to crop: a red square on blue, 640 × 480 */
const PICTURE = { name: 'me.png', mimeType: 'image/png', buffer: png(640, 480, (x, y) => (x > 200 && x < 440 && y > 120 && y < 360 ? [220, 0, 34, 255] : [40, 60, 160, 255])) };

let t: Target;
let center: DoorCenter;
let owner: Api;
let teacherUserId = 0;
let studentId = 0;
let platform: Api;
const watches: Watch[] = [];

async function page(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const { page: p, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  watches.push(w);
  p.on('response', (r) => { if (r.status() === 403) forbidden.push(new URL(r.url()).pathname); });
  return p;
}

const topBarAvatar = (p: Page) => p.getByTestId(TID.shell.userMenu).getByTestId(PEOPLE_TID.avatar);

/** «تغيير الصورة» → the picture → the crop → «حفظ الصورة»; waits for the dialog to close. */
async function cropAndSave(p: Page): Promise<void> {
  await p.getByTestId(PEOPLE_TID.editor.change).click();
  const dialog = p.getByTestId(PEOPLE_TID.crop.dialog);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(PEOPLE_TID.crop.file).setInputFiles(PICTURE);
  await expect(dialog.locator('image-cropper img')).toBeVisible();
  await dialog.getByTestId(PEOPLE_TID.crop.rotate).click();
  const save = dialog.getByTestId(PEOPLE_TID.crop.save);
  await expect(save).toBeEnabled();
  await p.screenshot({ path: `${SHOTS}/crop-${p.viewportSize()!.width}.png` });
  const put = p.waitForResponse((r) => /\/api\/(me|users\/\d+)\/avatar$/.test(new URL(r.url()).pathname) && r.request().method() === 'PUT');
  await save.click();
  expect((await put).status()).toBe(200);
  await expect(dialog).toBeHidden();
}

test.beforeAll(async ({}, info) => {
  test.setTimeout(4 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  platform = await ownerApi(t);
  center = await provisionCenter(platform, { nameAr: 'مركز الصور الشخصية', platform: t.platformUrl });
  owner = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const roles = (await owner.search<{ key: string }>('role', { fields: ['key'], limit: 50 })).records;
  const role = (key: string) => roles.find((r) => r.key === key)!.id;
  const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
  const grade = (await owner.search('grade', { order: 'sequence desc', limit: 1, fields: ['id'] })).records[0]!;
  const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
  const subject = await create('subject', { nameAr: 'الفيزياء' });
  const teacher = await create('teacher', { nameAr: 'أحمد سمير', title: 'mr' });
  const group = await create('group', {
    name: 'فيزياء الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
    startDate: cairoToday(), schedule: WEEKLY,
  });
  studentId = (await create('student', { nameAr: STUDENT, gradeId: grade.id, guardianPhone: GUARDIAN.local })).id;
  await owner.post(API.groups.enroll(group.id), { studentIds: [studentId] });
  await owner.post('/api/users', { ...SECRETARY, roleIds: [role('secretary')] });
  teacherUserId = (await owner.post<{ id: number }>('/api/users', { ...TEACHER, roleIds: [role('teacher')], teacherId: teacher.id })).id;
  // the portal on for this center: listed by the platform, the processor notice, switched on
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(platform, 'portal', (v) => ({ ...v, tenantIds: [...v.tenantIds, center.tenantId] }));
  await owner.post(API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version });
  await owner.put(API.portalAdmin.settings, { enabled: true });
});

/**
 * The 403s the pages got. Only GET /api/center-reset may answer 403 — the center settings page asks for «إعادة تهيئة
 * بيانات المركز» while the platform setting `centerReset.owner` is off (403 center_reset_off: as on origin/main, not of
 * this feature); the browser's «Failed to load resource … 403» line of that one answer is not counted below.
 */
const forbidden: string[] = [];

test.afterAll(async () => {
  if (platform && center) await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(platform, 'portal', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
  await owner?.dispose();
  expect(forbidden.filter((path) => path !== '/api/center-reset'), 'unexpected 403 answers').toEqual([]);
  const expected403 = /: Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/;
  for (const w of watches) expect(w.errors.filter((e) => !expected403.test(e)), 'console errors').toEqual([]);
});

test('1–2. a secretary renames herself and sets, keeps and removes her photo; the top bar follows', async ({ browser }) => {
  const p = await page(browser);
  await signIn(p, center.url, SECRETARY.phone, SECRETARY.password);
  await p.goto(`${center.url}/settings/me`);
  await expect(p.getByTestId(PEOPLE_TID.me.name)).toHaveText(SECRETARY.name);
  // no teacher link: no consent switch
  await expect(p.getByTestId(PEOPLE_TID.editor.change)).toBeVisible();
  await expect(p.getByTestId(PEOPLE_TID.editor.consent)).toHaveCount(0);
  await expect(topBarAvatar(p)).toHaveAttribute('data-photo', 'no');

  await p.getByTestId(PEOPLE_TID.me.edit).click();
  await p.getByTestId(PEOPLE_TID.me.input).fill('  هالة   سمير علي ');
  await p.getByTestId(PEOPLE_TID.me.save).click();
  await expect(p.getByTestId(PEOPLE_TID.me.name)).toHaveText('هالة سمير علي');
  await expect(p.getByTestId(TID.shell.userMenu)).toContainText('هالة سمير علي');

  await cropAndSave(p);
  await expect(topBarAvatar(p)).toHaveAttribute('data-photo', 'yes');
  await expect(topBarAvatar(p).locator('img')).toHaveAttribute('src', SMALL);
  const src = await topBarAvatar(p).locator('img').getAttribute('src');
  // the file itself, served (immutable) from the center's photos
  const file = await p.request.get(new URL(src!, center.url).toString());
  expect(file.status()).toBe(200);
  expect(file.headers()['content-type']).toBe('image/webp');

  await p.reload();
  await expect(topBarAvatar(p).locator('img')).toHaveAttribute('src', src!);
  await expect(p.getByTestId(PEOPLE_TID.avatar).nth(1).locator('img')).toBeVisible();
  await p.screenshot({ path: `${SHOTS}/my-settings.png` });
  await expect(p.getByTestId(TID.shell.userMenu)).toContainText('هالة سمير علي');

  await p.getByTestId(PEOPLE_TID.editor.remove).click();
  await p.getByTestId('confirm-ok').click();
  await expect(p.getByTestId(PEOPLE_TID.editor.remove)).toHaveCount(0);
  await expect(topBarAvatar(p)).toHaveAttribute('data-photo', 'no');
  await expect(topBarAvatar(p).locator('img')).toHaveCount(0);
  await p.context().close();
});

test('3. the owner sets the teacher\'s photo from the users list and records the teacher\'s consent', async ({ browser }) => {
  const p = await page(browser);
  await signIn(p, center.url, center.ownerPhone, center.ownerPassword);
  await p.goto(`${center.url}/settings/center/users`);
  await p.getByTestId(`user-actions-${teacherUserId}`).click();
  await p.getByTestId(PEOPLE_TID.users.profile(teacherUserId)).click();
  const dialog = p.getByTestId(PEOPLE_TID.users.dialog);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId(PEOPLE_TID.users.name)).toHaveValue(TEACHER.name);
  await cropAndSave(p);
  // linked to a teacher, the portal on: «بموافقة المدرس»
  const consent = dialog.getByTestId(PEOPLE_TID.editor.consent);
  await expect(consent).toBeEnabled();
  const put = p.waitForResponse((r) => new URL(r.url()).pathname === API.users.avatarConsent(teacherUserId));
  await consent.click();
  expect((await put).status()).toBe(200);
  await expect(dialog.getByTestId(PEOPLE_TID.editor.stamp)).toBeVisible();
  await p.screenshot({ path: `${SHOTS}/user-profile.png` });
  await p.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const row = p.getByTestId('users-table').locator('tr', { hasText: TEACHER.name });
  await expect(row.getByTestId(PEOPLE_TID.avatar).locator('img')).toHaveAttribute('src', SMALL);
  await p.context().close();
});

test('4. the portal shows the teacher\'s photo once consented, and the initials again once withdrawn', async ({ browser }) => {
  const link = await owner.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId, phone: GUARDIAN.e164 });
  const p = await page(browser, { width: 390, height: 844 });
  await p.goto(link.url);
  // a new number: the privacy notice first, then the student's card
  await p.getByTestId(TID.portal.noticeAccept).click();
  await p.getByTestId(TID.portal.child(studentId)).click();
  await p.getByTestId(TID.portal.tab('schedule')).click();
  const schedule = p.getByTestId(TID.portal.section('schedule'));
  const teacher = schedule.getByTestId(PEOPLE_TID.avatar).first();
  await expect(teacher.locator('img')).toHaveAttribute('src', SMALL);
  await p.screenshot({ path: `${SHOTS}/portal-schedule.png` });

  await owner.put(API.users.avatarConsent(teacherUserId), { consent: false });
  await p.reload();
  await p.getByTestId(TID.portal.tab('schedule')).click();
  await expect(schedule.getByTestId(PEOPLE_TID.avatar).first()).toHaveAttribute('data-photo', 'no');
  await expect(schedule.getByTestId(PEOPLE_TID.avatar).first().locator('img')).toHaveCount(0);
  await p.context().close();
});
