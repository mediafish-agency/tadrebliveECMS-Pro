/**
 * Student cards «بطاقة الطالب», the self check-in setting, and the money fields kept away from teachers. On a fresh center:
 *   1. «الدراسة»: «الحضور الذاتي: قبل بدء الحصة بـ» shows 30 and saves 45;
 *   2. the owner opens a student's «طباعة بطاقة الطالب» (a new tab): one card, its QR decodes (jsQR) to the bare student
 *      code, the Code 128 barcode image is drawn (and decodes to the code where zbar is installed), the long name fits;
 *   3. the group's «طباعة بطاقات الطلاب»: one card per member (the student outside the group is not there); «ورقة A4
 *      (10 بطاقات)»: one sheet with crop marks, one A4 PDF page; «بطاقة في كل صفحة»: one 85.6 × 54 mm page per card;
 *      nothing prints by itself, «طباعة» opens the dialog once;
 *   4. a teacher (the server never sends them «المستحق» / «المتأخرات» / «الرصيد»: dropped from a `fields` list, 403
 *      field_forbidden in a filter or a sort): the students list —
 *      even with an old saved column / sort preference and a center-wide default favorite on «لديه مستحقات» — the group
 *      page and the home page never ask for them and get no 403; the student header shows no dues stat and no
 *      «خطة الدفع والمدفوعات» request; «طباعة بطاقة الطالب» works for a student of their group;
 *   5. no console errors.
 *   E2E_PLATFORM_URL=… E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/cards.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, cairoToday, type CenterSettings, type RecordData, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { decodeBarcode, decodeQr, hasZbar } from './helpers/qr.js';
import { fillIn, pathIs } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const GROUP = 'فيزياء الثالث الثانوي';
const STUDENTS = ['يوسف أحمد سالم', 'مريم خالد عبد الله', 'عبد الرحمن محمد عبد العزيز أبو بكر عبد الله السيد'];
const OUTSIDER = 'هدى سمير فؤاد';
const TEACHER = { name: 'أحمد فتحي يونس', phone: '01123456782', password: 'Teach#2026x' };
/** the student header's dues stat (no TID in shared yet; written in student-header.ts) */
const HEADER_DUE = 'student-header-due';
const MONEY = /balanceDue|overdueAmount|"credit"|\bcredit\b|"owing"|"overdue"/;

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** Pages of a PDF: its /Type /Page objects (not /Pages), and the first page's MediaBox in mm. */
const pdfPages = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
const pdfFirstBoxMm = (pdf: Buffer): [number, number] | null => {
  const m = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString('latin1'));
  return m ? [(Number(m[1]) * 25.4) / 72, (Number(m[2]) * 25.4) / 72] : null;
};

/** Clicks a link that opens in a new tab and returns that tab, loaded. */
async function openTab(page: Page, link: ReturnType<Page['getByTestId']>): Promise<Page> {
  await expect(link).toHaveAttribute('target', '_blank');
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
  await tab.waitForLoadState();
  return tab;
}

test('cards: a student card and a group sheet with QR / Code 128, the self check-in setting, no money for a teacher', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  // nothing may print by itself: count the print() calls
  await page.context().addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => { w.__prints++; };
  });

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a group of three, a student outside it, a teacher user (API setup)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence desc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الفيزياء' });
    const teacher = await create('teacher', { nameAr: TEACHER.name, title: 'mr' });
    const group = await create('group', {
      name: GROUP, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: cairoToday(), schedule: DAILY,
    });
    const students = [];
    for (const nameAr of STUDENTS) students.push(await create('student', { nameAr, gradeId: grade.id }));
    const outsider = await create('student', { nameAr: OUTSIDER, gradeId: grade.id });
    await owner.post(API.groups.enroll(group.id), { studentIds: students.map((s) => s.id) });
    const roles = await owner.search<{ key: string }>('role', { fields: ['key'] });
    const role = (key: string) => roles.records.find((r) => r.key === key)!.id;
    await owner.post('/api/users', { name: TEACHER.name, phone: TEACHER.phone, password: TEACHER.password, roleIds: [role('teacher')], teacherId: teacher.id });
    const codes = new Map<number, string>();
    for (const s of [...students, outsider]) codes.set(s.id, String((await owner.get<{ code: string }>('student', s.id)).code));
    return { group: group.id, students: students.map((s) => s.id), outsider: outsider.id, codes };
  });

  await test.step('«الدراسة»: «الحضور الذاتي: قبل بدء الحصة بـ» shows 30 and saves 45', async () => {
    await page.goto(`${center.url}/settings/center/academic`);
    const box = page.getByTestId(TID.settings.selfCheckinBefore);
    await expect(box).toBeVisible();
    await expect(box).toHaveValue(/30/);
    await fillIn(box, '45');
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && pathIs(r.url(), API.settings.center));
    await page.getByTestId(TID.settings.save).click();
    const res = await saved;
    expect(res.status(), await res.text()).toBe(200);
    expect((res.request().postDataJSON() as Partial<CenterSettings>).selfCheckinBeforeMin).toBe(45);
    expect((await owner.getJson<CenterSettings>(API.settings.center)).selfCheckinBeforeMin).toBe(45);
  });

  await test.step('the student page: «طباعة بطاقة الطالب» → one card, its QR is the bare code, the barcode is drawn', async () => {
    const id = setup.students[2]!; // the long name
    const code = setup.codes.get(id)!;
    await page.goto(`${center.url}/m/student/${id}`);
    const link = page.getByTestId(TID.cards.printStudent);
    await expect(link).toHaveAttribute('href', `/print/cards?ids=${id}`);
    const tab = await openTab(page, link);
    await expect(tab.getByTestId(TID.cards.page)).toBeVisible();
    await expect(tab.locator('ecms-student-card')).toHaveCount(1);
    const card = tab.getByTestId(TID.cards.card(id));
    await expect(card).toContainText(STUDENTS[2]!);
    await expect(card).toContainText(code);
    // CR80: 85.6 × 54 mm at 96 dpi
    const box = await card.boundingBox();
    expect(Math.abs(box!.width - (85.6 * 96) / 25.4)).toBeLessThan(2);
    expect(Math.abs(box!.height - (54 * 96) / 25.4)).toBeLessThan(2);
    // the long name shrank until two lines hold it
    const name = card.locator('.name');
    expect(await name.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    expect(await decodeQr(tab, tab.getByTestId(TID.cards.qr(id)))).toBe(code);
    const barcode = tab.getByTestId(TID.cards.barcode(id));
    await expect.poll(() => barcode.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
    const mm = await barcode.evaluate((img) => img.getBoundingClientRect().width / (96 / 25.4));
    expect(mm).toBeGreaterThanOrEqual(54);
    if (hasZbar()) expect(await decodeBarcode(barcode)).toBe(code);
    // it never printed by itself
    expect(await tab.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(0);
    await tab.close();
  });

  await test.step('the group page: «طباعة بطاقات الطلاب» → its members only; A4 sheet with crop marks; one card per page', async () => {
    await page.goto(`${center.url}/m/group/${setup.group}`);
    const tab = await openTab(page, page.getByTestId(TID.cards.printGroup));
    await expect(tab.getByTestId(TID.cards.page)).toContainText(GROUP);
    await expect(tab.locator('ecms-student-card')).toHaveCount(STUDENTS.length);
    for (const id of setup.students) await expect(tab.getByTestId(TID.cards.card(id))).toBeVisible();
    await expect(tab.getByTestId(TID.cards.card(setup.outsider))).toHaveCount(0);
    for (const id of setup.students) expect(await decodeQr(tab, tab.getByTestId(TID.cards.qr(id)))).toBe(setup.codes.get(id));

    await tab.getByTestId(TID.cards.layout('a4')).click();
    await expect(tab.locator('.sheet')).toHaveCount(1);
    // 3 cards: 2 columns × 2 rows in use → 3 vertical cuts × 2 + 3 horizontal cuts × 2
    await expect(tab.locator('.sheet .crop')).toHaveCount(12);
    await tab.emulateMedia({ media: 'print' });
    await expect(tab.getByTestId(TID.cards.print)).toBeHidden();
    const a4 = await tab.pdf({ preferCSSPageSize: true, printBackground: true });
    expect(pdfPages(a4), 'A4 pages').toBe(1);
    const [w, h] = pdfFirstBoxMm(a4)!;
    expect(Math.round(w)).toBe(210);
    expect(Math.round(h)).toBe(297);

    await tab.emulateMedia({ media: 'screen' });
    await tab.getByTestId(TID.cards.layout('cr80')).click();
    await expect(tab.locator('.sheet')).toHaveCount(0);
    await tab.emulateMedia({ media: 'print' });
    const cr80 = await tab.pdf({ preferCSSPageSize: true, printBackground: true });
    expect(pdfPages(cr80), 'CR80 pages').toBe(STUDENTS.length);
    const [cw, ch] = pdfFirstBoxMm(cr80)!;
    expect(Math.abs(cw - 85.6)).toBeLessThan(0.6);
    expect(Math.abs(ch - 54)).toBeLessThan(0.6);
    await tab.emulateMedia({ media: 'screen' });

    expect(await tab.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(0);
    await tab.getByTestId(TID.cards.print).click();
    await expect.poll(() => tab.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(1);
    await tab.close();
  });

  await test.step('a teacher: the students list never asks for the money fields; no dues in the header; the card prints', async () => {
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    watchErrors(ctx, errors);
    const asked: string[] = [];
    const refused: string[] = [];
    ctx.on('request', (r) => {
      const u = new URL(r.url());
      if (!u.pathname.startsWith('/api/m/student')) return;
      const body = `${u.search} ${r.postData() ?? ''}`;
      if (MONEY.test(body)) asked.push(`${r.method()} ${u.pathname} ${body}`);
    });
    ctx.on('response', (r) => { if (r.status() === 403) refused.push(r.url()); });
    const t = await ctx.newPage();
    const auth = await loginAs(t, center.url, TEACHER.phone, TEACHER.password);
    // the server's rule this guards: a money field asked for in `fields` is left out (an old tab keeps loading); in a
    // filter it is 403 field_forbidden for a teacher
    const headers = { Authorization: `Bearer ${auth.accessToken}` };
    const probe = await t.request.fetch(center.url + API.search('student'), { method: 'POST', data: { fields: ['nameAr', 'balanceDue'], limit: 1 }, headers });
    expect(probe.status(), await probe.text()).toBe(200);
    expect(MONEY.test(JSON.stringify(((await probe.json()) as { records: RecordData[] }).records))).toBe(false);
    const filtered = await t.request.fetch(center.url + API.search('student'), { method: 'POST', data: { domain: ['balanceDue', '>', 0], limit: 1 }, headers });
    expect(filtered.status(), await filtered.text()).toBe(403);
    expect(((await filtered.json()) as { code?: string }).code).toBe('field_forbidden');
    // what an old session may have left: the teacher's saved columns / sort with money fields, and a center-wide default
    // favorite «المدينون» (owing + overdue + a custom «المستحق > 0», sorted by it)
    const prefs = await t.request.fetch(center.url + API.settings.me, {
      method: 'PATCH', headers: { Authorization: `Bearer ${auth.accessToken}` },
      data: { listPrefs: { student: { columns: ['code', 'nameAr', 'balanceDue', 'credit', 'status'], order: 'overdueAmount desc' } } },
    });
    expect(prefs.status(), await prefs.text()).toBe(200);
    await owner.post(API.m('saved-filter'), {
      model: 'student', name: 'المدينون', userId: null, isDefault: true, orderBy: 'balanceDue desc', groupBy: [],
      domain: { and: [['balanceDue', '>', 0], ['status', '=', 'active']] },
      facets: [
        { kind: 'filter', group: 'money', items: [{ key: 'owing' }, { key: 'overdue' }] },
        { kind: 'filter', group: 'status', items: [{ key: 'active' }] },
        { kind: 'filter', group: 'custom:1', items: [{ key: 'custom:1', label: { ar: 'مستحق', en: 'Due' }, domain: ['balanceDue', '>', 0] }] },
      ],
    });
    await t.goto(`${center.url}/m/student`);
    const table = t.getByTestId(TID.list.table);
    await expect(table).toContainText(STUDENTS[0]!);
    // no money column (the registry's default columns include «المستحق» for those who may see it), nor «الرصيد»
    await expect(table.locator('thead')).not.toContainText('المستحق');
    await expect(table.locator('thead')).not.toContainText('الرصيد');
    await expect(table.locator('thead')).toContainText('الحالة');
    // the group page (members) and the home page ask for nothing either
    await t.goto(`${center.url}/m/group/${setup.group}`);
    await expect(t.getByTestId(TID.cards.printGroup)).toBeVisible();
    await t.goto(`${center.url}/`);
    await expect(t.getByTestId(TID.shell.sidebar)).toBeVisible();
    await t.waitForTimeout(1_000);

    const id = setup.students[0]!;
    await t.goto(`${center.url}/m/student/${id}`);
    await expect(t.getByTestId(TID.cards.printStudent)).toBeVisible();
    await expect(t.getByTestId(HEADER_DUE)).toHaveCount(0);
    const tab = await openTab(t, t.getByTestId(TID.cards.printStudent));
    await expect(tab.getByTestId(TID.cards.card(id))).toBeVisible();
    await tab.close();

    await t.waitForTimeout(500);
    expect(asked, 'requests naming money fields').toEqual([]);
    expect(refused, '403 responses').toEqual([]);
    await ctx.close();
  });

  expect(errors, errors.join('\n')).toEqual([]);
});
