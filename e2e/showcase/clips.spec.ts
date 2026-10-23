/**
 * The product clips (docs/SHOWCASE.md «Clips», docs/PHASE7-PLAN.md §D): short silent loops of the real app doing one
 * thing, recorded with Chrome's screencast (lib/screencast.ts) and encoded by scripts/showcase/encode.ts into 6–12 s
 * H.264 loops at 1280 px. Each clip changes the center for good (a payment, a message, a publish): they run LAST, on
 * data the shots have finished with — a rerun needs a fresh seed.
 *
 *   npx playwright test -c e2e/showcase/showcase.config.ts --project=clips          every clip
 *   SHOWCASE_ONLY=clip.kiosk-scan npx playwright test -c … --project=clips          one
 *
 * Frames land in .tmp/showcase/clips/<name>/ with frames.json; .tmp/showcase/clips/index.json lists the clips with
 * their alt text, for encode.ts and prepare.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, request as pwRequest, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, type CenterSitePageDto } from '@ecms/shared';
import { Api, signInSlot } from '../helpers/door.js';
import { ImportWizard } from '../helpers/importer.js';
import { present } from './lib/present.js';
import { pointAndClick, Screencast, typeSlowly } from './lib/screencast.js';
import { sceneInstant } from './lib/stage.js';
import { CENTER_URL, FAKES, OUT, STAFF_PASSWORD, TWINS, readFacts, twinUrl, type SeedFacts } from './lib/world.js';

test.describe.configure({ mode: 'serial' });

type Device = 'desk' | 'phone';
interface Clip {
  name: string;
  device: Device;
  /** who is signed in first (none: a public page) */
  as?: { url: string; login: string };
  /** 'real': the page's clock is the real time (the kiosk: the server decides by its own clock) */
  clock?: 'scene' | 'real';
  /** Phase 10: a learner of «التعلّم» signed in with their code and PIN (seed.json learning.learners[<role>]) */
  learner?: string;
  /** the page before the recording starts */
  open: (c: ClipKit) => Promise<void>;
  /** what the recording shows */
  play: (c: ClipKit) => Promise<void>;
  alt: { ar: string; en: string };
}
interface ClipKit { page: Page; ctx: BrowserContext; facts: SeedFacts; owner: () => Promise<Api>; poster: () => Promise<void> }

const SIZE: Record<Device, { width: number; height: number }> = { desk: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const tid = (id: string) => `[data-testid="${id}"]`;
const beat = (page: Page, ms = 700) => page.waitForTimeout(ms);

/** The guardian's code from the fake Odoo (OTP_DELIVERY=log) or, when the portal sent it on WhatsApp, the fake Meta. */
async function portalCode(e164: string, since: number): Promise<string> {
  const ctx = await pwRequest.newContext();
  try {
    for (let i = 0; i < 80; i++) {
      const otp = (await (await ctx.get(`${FAKES.odoo}/__otp`)).json()) as { at: string; phone: string; code: string }[];
      const hit = otp.filter((o) => o.phone === e164 && Date.parse(o.at) >= since - 2000).at(-1);
      if (hit) return hit.code;
      const wa = (await (await ctx.get(`${FAKES.meta}/__messages`)).json()) as { to: string; at: string; body: unknown }[];
      const m = wa.filter((x) => x.to === e164.slice(1) && Date.parse(x.at) >= since - 2000).at(-1);
      const code = m ? /\b(\d{6})\b/.exec(JSON.stringify(m.body))?.[1] : undefined;
      if (code) return code;
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    await ctx.dispose();
  }
  throw new Error(`no portal code for ${e164}`);
}

async function studentCode(c: ClipKit, id: number): Promise<string> {
  return (await (await c.owner()).get<{ code: string }>(`/api/m/student/${id}`)).code;
}

const CLIPS: Clip[] = [
  {
    name: 'absence-send', device: 'desk',
    open: async (c) => { await c.page.goto(`${CENTER_URL}/admin/attendance/${c.facts.today['phys12']}`); await c.page.locator(tid('att-scan')).waitFor(); },
    play: async (c) => {
      const id = c.facts.students['absence.clip']!;
      const row = c.page.locator(tid(`att-row-${id}`));
      await row.scrollIntoViewIfNeeded();
      await beat(c.page, 900);
      await pointAndClick(c.page, c.page.locator(tid(`att-${id}-absent`)));
      const send = c.page.locator(tid(`att-wa-${id}`)).first();
      await send.waitFor({ timeout: 20_000 });
      await beat(c.page, 900);
      await pointAndClick(c.page, send);
      await c.page.locator(`${tid(`att-row-${id}`)} [data-wa-state="delivered"], ${tid(`att-row-${id}`)} [data-wa-state="read"]`).first().waitFor({ timeout: 30_000 });
      await beat(c.page, 1200);
      // Meta's «read» webhook: the guardian opened the message
      const meta = await pwRequest.newContext();
      const all = (await (await meta.get(`${FAKES.meta}/__messages`)).json()) as { wamid: string; type: string }[];
      const last = all.filter((m) => m.type === 'template').at(-1);
      if (last) await meta.post(`${FAKES.meta}/__status`, { data: { wamid: last.wamid, status: 'read' } });
      await meta.dispose();
      await c.page.locator(`${tid(`att-row-${id}`)} [data-wa-state="read"]`).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
      await beat(c.page, 300);
      await c.poster();
    },
    alt: { ar: 'غائب في كشف الحصة: رسالة الغياب تُرسل إلى ولي الأمر بضغطة واحدة، ثم تُسلَّم وتُقرأ', en: 'An absence on the register: the message goes to the parent in one click, then is delivered and read' },
  },
  {
    name: 'chat-reply', device: 'desk',
    open: async (c) => { await c.page.goto(`${CENTER_URL}/admin/chat/${c.facts.conversations['c4']}`); await c.page.locator(tid('chat-thread')).waitFor(); },
    play: async (c) => {
      await beat(c.page, 900);
      await typeSlowly(c.page.locator(tid('chat-text')), 'وصلت الشهادة، شكرًا لحضرتك. نتمنى له الشفاء العاجل.', 45);
      await beat(c.page, 400);
      await pointAndClick(c.page, c.page.locator(tid('chat-send')));
      await c.page.locator(tid('chat-thread')).getByText('وصلت الشهادة، شكرًا لحضرتك').waitFor({ timeout: 20_000 });
      await beat(c.page, 2200);
    },
    alt: { ar: 'الرد على ولي أمر من «محادثات واتساب»: الرسالة تخرج من رقم المركز وتُسلَّم', en: 'Answering a parent from WhatsApp chats: the message leaves from the center’s number and is delivered' },
  },
  {
    name: 'kiosk-scan', device: 'desk', clock: 'real',
    as: { url: CENTER_URL, login: 'kiosk1' },
    open: async (c) => {
      const api = await c.owner();
      const now = new Date();
      const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);
      const end = hm(new Date(now.getTime() + 4_800_000)) < hm(now) ? '23:59' : hm(new Date(now.getTime() + 4_800_000));
      await api.post('/api/m/session', { groupId: c.facts.groups['phys12'], date: today, startTime: hm(new Date(now.getTime() - 300_000)), endTime: end, kind: 'makeup' });
      await c.page.goto(`${CENTER_URL}/kiosk`);
      await c.page.locator(tid('kiosk-prompt')).waitFor();
    },
    play: async (c) => {
      await beat(c.page, 1500);
      await c.page.keyboard.type(await studentCode(c, c.facts.students['kiosk.clip']!), { delay: 25 });
      await c.page.keyboard.press('Enter');
      await c.page.locator(tid('kiosk-greeting')).waitFor({ timeout: 20_000 });
      await beat(c.page, 300);
      await c.poster();
      await beat(c.page, 3600);
    },
    alt: { ar: 'الطالب يمسح بطاقته عند الباب فيرحب به جهاز الحضور الذاتي ويسجل حضوره', en: 'A student scans the card at the door: the self check-in device greets them and checks them in' },
  },
  {
    name: 'reception-collect', device: 'desk',
    as: { url: CENTER_URL, login: 'reception1' },
    open: async (c) => { await c.page.goto(`${CENTER_URL}/pos`); await c.page.locator(tid('pos-page')).waitFor(); },
    play: async (c) => {
      await beat(c.page, 800);
      await typeSlowly(c.page.locator(tid('pos-scan')), await studentCode(c, c.facts.students['collect.clip']!), 70);
      await c.page.locator(tid('pos-scan')).press('Enter');
      await c.page.locator(tid('pos-card')).waitFor();
      await beat(c.page, 1100);
      await pointAndClick(c.page, c.page.locator(tid('pos-quick-0')));
      await beat(c.page, 500);
      await pointAndClick(c.page, c.page.locator(tid('pos-method-cash')));
      await beat(c.page, 500);
      await pointAndClick(c.page, c.page.locator(tid('pos-collect')));
      await c.page.locator(tid('pos-collected')).waitFor({ timeout: 30_000 });
      await beat(c.page, 1500);
    },
    alt: { ar: 'شاشة الاستقبال: مسح البطاقة، ثم المستحق، ثم «تحصيل وطباعة» في ثوانٍ', en: 'The reception screen: scan the card, take what is due, Collect & print — in seconds' },
  },
  {
    name: 'marks-results', device: 'phone',
    open: async (c) => {
      await c.page.goto(`${CENTER_URL}/admin/attendance/${c.facts.lastSession['phys12']}`);
      await c.page.locator(tid('att-scan')).waitFor();
    },
    play: async (c) => {
      const star = c.facts.students['star']!;
      const box = c.page.locator(tid(`att-score-recitation-${star}`));
      await box.scrollIntoViewIfNeeded();
      await beat(c.page, 800);
      await box.click();
      await box.fill('');
      await box.pressSequentially('9', { delay: 120 });
      const hw = c.page.locator(tid(`att-score-homework-${star}`));
      await hw.click();
      await hw.fill('');
      await hw.pressSequentially('10', { delay: 120 });
      await c.page.keyboard.press('Tab');
      await c.page.locator(tid('att-saved')).waitFor({ timeout: 15_000 }).catch(() => undefined);
      await beat(c.page, 1000);
      await c.page.goto(`${CENTER_URL}/s/${c.facts.resultsTokens[String(c.facts.students['star'])]}`);
      await c.page.locator(tid('results-page')).waitFor();
      await beat(c.page, 900);
      await c.page.mouse.wheel(0, 500);
      await beat(c.page, 1200);
    },
    alt: { ar: 'درجات التسميع والواجب تُرصد في الكشف من الهاتف، وتظهر في صفحة نتائج الطالب', en: 'Recitation and homework scores entered on the register from a phone, then seen on the student’s results page' },
  },
  {
    name: 'website-publish', device: 'desk',
    open: async (c) => {
      const home = c.facts.site.pages.find((p) => p.kind === 'home')!.id;
      await c.page.goto(`${CENTER_URL}/admin/settings/website/pages/${home}`);
      await c.page.locator(tid('cms-outline')).waitFor();
    },
    play: async (c) => {
      const home = c.facts.site.pages.find((p) => p.kind === 'home')!.id;
      const draft = await (await c.owner()).get<CenterSitePageDto>(API.website.pageDraft(home));
      const hero = draft.draft.sections[0]!;
      await beat(c.page, 900);
      await pointAndClick(c.page, c.page.locator(tid(`cms-section-${hero.id}`)));
      const field = c.page.locator(tid('cms-field-subtitle-ar')).first();
      await field.waitFor({ timeout: 15_000 });
      await field.click();
      await field.press('End');
      await field.pressSequentially(' — التسجيل مفتوح للعام الدراسي الجديد.', { delay: 40 });
      await c.page.locator(tid('cms-saved')).waitFor({ timeout: 15_000 }).catch(() => undefined);
      await beat(c.page, 700);
      await pointAndClick(c.page, c.page.locator(tid('cms-publish')));
      const now = c.page.locator(tid('cms-publish-now'));
      await now.waitFor({ timeout: 15_000 });
      await beat(c.page, 700);
      await pointAndClick(c.page, now);
      await now.waitFor({ state: 'hidden', timeout: 20_000 });
      await beat(c.page, 1800);
    },
    alt: { ar: 'تعديل نص في صفحة الموقع الرئيسية ثم «نشر»: يظهر التعديل للزوار مباشرة', en: 'Editing a line of the site’s home page, then Publish: visitors see it at once' },
  },
  {
    name: 'portal-signin', device: 'phone',
    open: async (c) => { await c.page.goto(`${CENTER_URL}/portal/login`); await c.page.locator(tid('portal-phone')).waitFor(); },
    play: async (c) => {
      const id = c.facts.students['portal.clip']!;
      const stored = (await (await c.owner()).get<{ guardianPhone: string }>(`/api/m/student/${id}`)).guardianPhone;
      const guardian = stored.startsWith('+20') ? `0${stored.slice(3)}` : stored;
      await beat(c.page, 700);
      await typeSlowly(c.page.locator(tid('portal-phone')), guardian, 60);
      const since = Date.now();
      await pointAndClick(c.page, c.page.locator(tid('portal-request-code')));
      const code = await portalCode(`+20${guardian.slice(1)}`, since);
      const box = c.page.locator(`${tid('portal-code')} input, input${tid('portal-code')}`).first();
      await box.waitFor({ timeout: 20_000 });
      await beat(c.page, 700);
      await box.pressSequentially(code, { delay: 110 });
      const verify = c.page.locator(tid('portal-verify'));
      if (await verify.isVisible().catch(() => false) && await verify.isEnabled().catch(() => false)) await pointAndClick(c.page, verify).catch(() => undefined);
      await c.page.locator(`${tid('portal-notice')}, ${tid(`portal-child-${id}`)}`).first().waitFor({ timeout: 30_000 });
      if (await c.page.locator(tid('portal-notice')).isVisible().catch(() => false)) {
        await beat(c.page, 900);
        await pointAndClick(c.page, c.page.locator(tid('portal-notice-accept')));
      }
      await c.page.locator(tid(`portal-child-${id}`)).waitFor({ timeout: 30_000 });
      await beat(c.page, 900);
      await pointAndClick(c.page, c.page.locator(tid(`portal-child-${id}`)));
      await c.page.waitForURL(/\/portal\/s\//);
      await beat(c.page, 1600);
    },
    alt: { ar: 'ولي الأمر يدخل البوابة برقم محموله ورمز التحقق، ويفتح صفحة ابنه', en: 'A parent signs in to the portal with their mobile and a code, and opens their child’s page' },
  },
  {
    name: 'subscription-pay', device: 'desk',
    as: { url: twinUrl(TWINS.trial.slug), login: TWINS.trial.owner },
    open: async (c) => {
      // Odoo's pay page is not ours to show: the payment is made at the fake Odoo, and the payer comes straight back
      await c.ctx.route(`${FAKES.odoo}/ecms/pay/**`, async (route) => {
        const moveId = Number(/\/ecms\/pay\/(\d+)/.exec(route.request().url())?.[1]);
        const ctl = await pwRequest.newContext();
        const inv = ((await (await ctl.get(`${FAKES.odoo}/__invoices`)).json()) as { move_id: number; ecms_invoice_ref: string }[]).find((i) => i.move_id === moveId)!;
        await ctl.post(`${FAKES.odoo}/__pay`, { data: { ref: inv.ecms_invoice_ref, method: 'card' } });
        await ctl.dispose();
        await route.fulfill({ status: 302, headers: { location: `${twinUrl(TWINS.trial.slug)}/subscription?inv=${inv.ecms_invoice_ref}` } });
      });
      await c.page.goto(`${twinUrl(TWINS.trial.slug)}/subscription`);
      await c.page.locator(tid('subscription-checkout')).waitFor();
    },
    play: async (c) => {
      await beat(c.page, 900);
      await pointAndClick(c.page, c.page.locator(tid('subscription-period-year')));
      await beat(c.page, 700);
      await c.page.locator(tid('subscription-checkout')).scrollIntoViewIfNeeded();
      await beat(c.page, 500);
      await pointAndClick(c.page, c.page.locator(tid('subscription-checkout')));
      await c.page.locator(tid('subscription-paid')).waitFor({ timeout: 45_000 });
      await beat(c.page, 1800);
    },
    alt: { ar: '«الاشتراك الآن»: الدفع على صفحة الدفع الآمنة، ثم العودة وقد صار اشتراك المركز ساريًا', en: 'Subscribe now: paying on the secure payment page, then back with the center’s subscription active' },
  },
  {
    name: 'import', device: 'desk',
    as: { url: twinUrl(TWINS.trial.slug), login: TWINS.trial.owner },
    open: async (c) => { await c.page.goto(`${twinUrl(TWINS.trial.slug)}/m/student/import`); await c.page.locator(tid('import-file')).waitFor(); },
    play: async (c) => {
      const w = new ImportWizard(c.page, twinUrl(TWINS.trial.slug), 'student');
      const file = resolve(OUT, 'fixtures', 'students-ar-desk.xlsx');
      await beat(c.page, 800);
      // a workbook of its own (the help shots imported theirs): the same rows with other mobiles
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(file);
      wb.worksheets[0]!.eachRow((row, n) => { if (n > 1) row.getCell(3).value = `0100000700${n}`.slice(0, 11); });
      const clipFile = resolve(OUT, 'fixtures', 'students-clip.xlsx');
      await wb.xlsx.writeFile(clipFile);
      await w.upload(clipFile);
      await beat(c.page, 1500);
      await w.validate();
      await beat(c.page, 1200);
      await w.commit();
      await beat(c.page, 1600);
    },
    alt: { ar: 'استيراد الطلاب من ملف إكسل: رفع الملف وربط الأعمدة والمراجعة ثم الاستيراد', en: 'Importing students from Excel: upload, map the columns, review, import' },
  },
  {
    name: 'dashboard', device: 'desk',
    open: async (c) => { await c.page.goto(`${CENTER_URL}/admin/`); await c.page.locator(tid('kpi-activeStudents')).waitFor(); },
    play: async (c) => {
      await beat(c.page, 1500);
      const phys = c.page.locator('section.panel.sessions .tl-card').nth(1);
      await pointAndClick(c.page, phys.locator('a, button').last());
      await c.page.locator(tid('att-scan')).waitFor({ timeout: 20_000 });
      await beat(c.page, 2200);
    },
    alt: { ar: 'من الصفحة الرئيسية إلى كشف الحصة الجارية الآن بضغطة واحدة', en: 'From the home page to the register of the session running now, in one click' },
  },
  {
    // Phase 10: the student presses play on a protected lecture; the moving watermark rides over the picture
    name: 'learn-player', device: 'phone', learner: 'learn.clip',
    open: async (c) => {
      const me = c.facts.learning!.learners['learn.clip']!;
      await c.page.goto(`${CENTER_URL}/portal/learn/s/${me.studentId}/l/${c.facts.learning!.lessons.lecture}`);
      await c.page.locator(tid('learn-player-start')).waitFor();
    },
    play: async (c) => {
      await beat(c.page, 900);
      await pointAndClick(c.page, c.page.locator(tid('learn-player-start')));
      await c.page.waitForFunction(() => {
        const v = document.querySelector<HTMLVideoElement>('[data-testid="learn-player"] video');
        return !!v && v.currentTime > 0.5 && !v.paused;
      }, undefined, { timeout: 30_000 });
      // the pointer leaves the picture once the lecture plays (the watermark is what the clip shows)
      await c.page.evaluate(() => document.querySelector('[data-showcase="pointer"]')?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }));
      await beat(c.page, 4500);
      await c.poster();
      await beat(c.page, 5000);
    },
    alt: { ar: 'الطالب يشغّل محاضرة فيديو محمية، وعليها علامة مائية متحركة باسمه وكوده', en: 'A student plays a protected video lecture, with a moving watermark of their name and code' },
  },
];

const only = (process.env['SHOWCASE_ONLY'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

async function openClipContext(browser: Browser, facts: SeedFacts, clip: Clip): Promise<{ ctx: BrowserContext; page: Page }> {
  const phone = clip.device === 'phone';
  const ctx = await browser.newContext({
    viewport: SIZE[clip.device], deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, locale: 'ar-EG', timezoneId: 'Africa/Cairo',
    reducedMotion: 'no-preference', colorScheme: 'light',
    ...(phone ? { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36' } : {}),
  });
  await present(ctx, facts, 'ar');
  await ctx.clock.install({ time: clip.clock === 'real' ? new Date() : sceneInstant(facts) });
  await ctx.addInitScript(() => { window.print = () => undefined; });
  const page = await ctx.newPage();
  if (clip.learner) {
    const me = facts.learning?.learners[clip.learner];
    if (!me) throw new Error(`no learner ${clip.learner} in seed.json`);
    await signInSlot(CENTER_URL);
    await page.goto(`${CENTER_URL}/portal/login?code=${encodeURIComponent(me.code)}`);
    await page.getByTestId('learn-pin').fill(me.pin);
    await page.getByTestId('learn-code-submit').click();
    for (const accept of ['portal-notice-accept', 'learn-notice-accept']) {
      const b = page.getByTestId(accept);
      await b.or(page.getByTestId('learn-courses')).first().waitFor({ timeout: 30_000 });
      if (await b.isVisible()) await b.click();
    }
    await page.getByTestId('learn-courses').waitFor({ timeout: 30_000 });
    return { ctx, page };
  }
  const who = clip.as ?? { url: CENTER_URL, login: facts.users.owner.login };
  if (clip.as !== undefined || !['portal-signin'].includes(clip.name)) {
    await signInSlot(who.url);
    const base = who.url === CENTER_URL ? '/admin' : '';
    await page.goto(`${who.url}${base}/login`);
    await page.getByTestId('login-input').fill(who.login);
    await page.getByTestId('password-input').fill(STAFF_PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 30_000 });
  }
  return { ctx, page };
}

test('clips', async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  const facts = readFacts();
  const dir = resolve(OUT, 'clips');
  mkdirSync(dir, { recursive: true });
  let ownerApi: Api | null = null;
  const owner = async () => (ownerApi ??= await Api.login(CENTER_URL, facts.users.owner.login, STAFF_PASSWORD));
  const failures: string[] = [];
  const done: { name: string; device: Device; alt: Clip['alt'] }[] = [];
  for (const clip of CLIPS.filter((c) => !only.length || only.some((p) => `clip.${c.name}`.startsWith(p)))) {
    await test.step(clip.name, async () => {
      const { ctx, page } = await openClipContext(browser, facts, clip);
      let cast: Screencast | null = null;
      const kit: ClipKit = { page, ctx, facts, owner, poster: async () => { await cast?.markPoster(); } };
      try {
        await clip.open(kit);
        await page.waitForTimeout(600);
        cast = new Screencast(page, resolve(dir, clip.name));
        await cast.start();
        await clip.play(kit);
        await cast.stop(1000);
        done.push({ name: clip.name, device: clip.device, alt: clip.alt });
      } catch (e) {
        failures.push(`${clip.name}: ${String(e).split('\n')[0]}`);
        await page.screenshot({ path: resolve(OUT, 'failed', 'clips', `${clip.name}.png`) }).catch(() => undefined);
      } finally {
        await ctx.close();
      }
    });
  }
  await (ownerApi as Api | null)?.dispose();
  const index = resolve(dir, 'index.json');
  let previous: typeof done = [];
  try { previous = JSON.parse(readFileSync(index, 'utf8')) as typeof done; } catch { /* first run */ }
  const merged = new Map(previous.map((c) => [c.name, c]));
  for (const c of done) merged.set(c.name, c);
  writeFileSync(index, JSON.stringify([...merged.values()].sort((a, b) => a.name.localeCompare(b.name)), null, 2));
  expect(failures, failures.join('\n')).toEqual([]);
});

