/**
 * The showcase seed's Phase 10 parts (docs/SHOWCASE.md «The learning world», «The plans»): the platform's two plans and
 * cart payments, the owners' orders paid at a Fawry outlet of the fake mediafish, and «التعلّم» of «مركز النور التعليمي» —
 * courses with their units and lessons (text with formulas, a PDF, protected video lectures, quizzes), a question bank,
 * two lecture videos (one made ready by the REAL transcode worker, one held «قيد المعالجة»), the learners' codes and
 * PINs, and their progress — through the same HTTP API the console, the staff app, the learners and the worker use.
 * Every name, number and lesson is fictitious teaching material; the phones stay 0100000xxxx.
 *
 * Two setup-only steps are SQL on the stack's own databases, as e2e/helpers/plans-world.ts does (no API reaches them):
 * a paid period moved to its 19th day of 30 (the days-left quotes of the upgrade and the packs), and the learning storage
 * of the course videos recorded before the showcase's (rows of «ملفات التعلّم» with their sizes, no file behind them).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { request as pwRequest } from '@playwright/test';
import {
  API, LEARNING_PATHS, LEARNING_PRIVACY_NOTICE, LEARNING_PROCESSOR_NOTICE, LEARN_PATHS, LEARN_SIGN_IN_PATHS, PORTAL_PRIVACY_NOTICE, SAAS_BASIC_PLAN, SAAS_LEARNING_PLAN, SAAS_STORAGE_ADDON, addDays,
  type AttemptView, type L, type LrnCourseDto, type LrnCredentialIssued, type LrnDoc, type LrnLessonDto, type LrnMediaDto, type LrnQuestionSaveResponse, type LrnQuizDto,
  type LrnUnitDto, type LrnUploadStartResponse, type PortalAuthResponse, type SaasCenterBillingView, type SaasCreateOrderRequest, type SaasOrderView, type SaasPayStep,
} from '@ecms/shared';
import { PHASE10_LAUNCH_PRICES } from '../../apps/api/src/cms/seed/plans.js';
import { Api, setPlatformSetting } from '../../e2e/helpers/door.js';
import { CENTER_URL, FAKES, OUT, PLATFORM_DB, ROOT, WORKER_TOKEN, type LearningFacts } from '../../e2e/showcase/lib/world.js';
import { CIRCUIT_SVG, lectureMp4, type Slide } from './lib/lecture.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const l = (ar: string, en: string): L => ({ ar, en });

/* ------------------------------------------------------------------ SQL on the stack's own databases (setup only) */

function sqlOn(database: string, q: string): string {
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', database],
    { input: q, encoding: 'utf8', timeout: 30_000 }).trim();
}
const platformSql = (q: string) => sqlOn(PLATFORM_DB, q);
function tenantDb(tenantId: number): string {
  const db = platformSql(`select db_name from tenants where id = ${Number(tenantId)};`);
  if (!/^ecms_[a-z0-9_]+$/.test(db)) throw new Error(`a center database name, not «${db}»`);
  return db;
}

/**
 * A paid period moved so that the anchor is its 19th day of 30 ([anchor − 18, anchor + 11]): an upgrade or a pack bought
 * «today» costs 12 days of 30 (help 16's own example).
 */
export function midPeriod(tenantId: number, anchor: string): void {
  platformSql(`update subscriptions set current_period_start = '${addDays(anchor, -18)}', current_period_end = '${addDays(anchor, 11)}' where tenant_id = ${Number(tenantId)};`);
}

/* ------------------------------------------------------------------ the platform's plans */

/**
 * The two plans on sale with cart payments (production's shape since Phase 10): the Basic plan's prices (migration 0018
 * inserts only the Learning plan's and the pack's; production's Basic prices are 1,140 / 11,400 — PHASE10_LAUNCH_PRICES),
 * billing in cart mode with a v1.4 mediafish (order lines), «التعلّم» for every center whose plan includes it and
 * protected video for every learning center.
 */
export async function platformPlans(platform: Api): Promise<void> {
  const basic = (await platform.search('saas-plan', { domain: ['code', '=', SAAS_BASIC_PLAN], fields: ['id'], limit: 1 })).records[0]!;
  const prices = await platform.search<{ period: string }>('saas-plan-price', { domain: { and: [['planId', '=', basic.id], ['active', '=', true]] }, fields: ['period'], limit: 5 });
  for (const period of ['month', 'year'] as const) {
    if (!prices.records.some((r) => r.period === period)) {
      await platform.post(API.m('saas-plan-price'), { planId: basic.id, period, amountGross: PHASE10_LAUNCH_PRICES[SAAS_BASIC_PLAN][period], active: true });
    }
  }
  await setPlatformSetting<Record<string, unknown>>(platform, 'billing', (v) => ({ ...v, enabled: true, mode: 'cart' }));
  const ctl = await pwRequest.newContext();
  await ctl.post(`${FAKES.odoo}/__env`, { data: { lines: true, linesDrift: null } });
  await ctl.post(`${FAKES.odoo}/__callbacks`, { data: { hold: false } });
  await ctl.dispose();
  await platform.post(API.platform.integrations.odooPing, {});
  // the worker's day duty at its full (production's 0.5 halves the daytime throughput; the seed waits for its lecture)
  await setPlatformSetting<{ worker: Record<string, unknown> } & Record<string, unknown>>(platform, 'learning', (v) => ({
    ...v, allCenters: true, byPlan: true, video: { allCenters: true, tenantIds: [] }, worker: { ...v.worker, dayDuty: 1 },
  }));
}

/** The center locked by the console, so that the owner's next order is a reactivation: a new paid period from today. */
export async function lockForReactivation(platform: Api, tenantId: number): Promise<void> {
  await platform.post(API.platform.subscriptions.action(tenantId, 'force-state'), { state: 'locked', reason: 'تجهيز المركز التجريبي' });
}

/** An owner's order, paid at a Fawry outlet: its reference, the fake mediafish's kiosk, then polled until applied. */
export async function payOrder(owner: Api, body: SaasCreateOrderRequest): Promise<SaasOrderView> {
  const v = await createOrder(owner, body);
  await payRef(owner, v.order.ref);
  return v;
}

/**
 * «الاستمرار إلى الدفع»: the order created now — or, when the mediafish did not answer within the request (503
 * billing_unavailable: the worker goes on in the background), the open order once the worker has created it.
 */
async function createOrder(owner: Api, body: SaasCreateOrderRequest): Promise<SaasOrderView> {
  const res = await owner.raw('POST', API.saas.subscriptionOrders.create, body);
  if (res.ok()) return (await res.json()) as SaasOrderView;
  if (res.status() !== 503) throw new Error(`POST ${API.saas.subscriptionOrders.create} → ${res.status()} ${await res.text()}`);
  for (let t = 0; t < 40; t++) {
    await sleep(1500);
    const open = (await owner.get<SaasCenterBillingView>(API.saas.subscriptionBilling.view)).openOrder;
    if (open && open.state !== 'draft') return owner.get<SaasOrderView>(API.saas.subscriptionOrders.order(open.ref));
  }
  throw new Error('the order was never created on the mediafish');
}

/** Pays an order (create or change) at the fake kiosk and waits until ECMS applied it. */
export async function payRef(owner: Api, ref: string): Promise<void> {
  const step = await owner.post<SaasPayStep>(API.saas.subscriptionOrders.payReference(ref), {});
  if (step.step !== 'reference') throw new Error(`pay reference: ${JSON.stringify(step).slice(0, 200)}`);
  const ctl = await pwRequest.newContext();
  const r = await ctl.post(`${FAKES.odoo}/__fawry/kiosk`, { data: { reference: (step as Extract<SaasPayStep, { step: 'reference' }>).reference } });
  if (!r.ok()) throw new Error(`fake kiosk ${r.status()} ${await r.text()}`);
  await ctl.dispose();
  for (let t = 0; ; t++) {
    const o = await owner.post<SaasOrderView>(API.saas.subscriptionOrders.poll(ref), {});
    if (o.order.state === 'paid') return;
    if (t > 40) throw new Error(`order ${ref} not paid: ${o.order.state}`);
    await sleep(3000);
  }
}

/** An order left waiting at a Fawry outlet (its reference issued, never paid). */
export async function pendingReference(owner: Api, body: SaasCreateOrderRequest): Promise<string> {
  const v = await createOrder(owner, body);
  await owner.post<SaasPayStep>(API.saas.subscriptionOrders.payReference(v.order.ref), {});
  return v.order.ref;
}

/* ------------------------------------------------------------------ the lessons' documents */

type Inline = Record<string, unknown>;
const t = (text: string): Inline => ({ type: 'text', text });
const m = (latex: string): Inline => ({ type: 'inlineMath', attrs: { latex } });
const b = (text: string): Inline => ({ type: 'text', text, marks: [{ type: 'bold' }] });
const para = (...c: (Inline | string)[]) => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? t(x) : x)) });
const h = (level: 2 | 3, text: string) => ({ type: 'heading', attrs: { level }, content: [t(text)] });
const math = (latex: string) => ({ type: 'blockMath', attrs: { latex } });
const bullets = (...items: (Inline | string)[][]) => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [para(...c)] })) });
const callout = (tone: 'note' | 'tip' | 'warning', ...blocks: unknown[]) => ({ type: 'callout', attrs: { tone }, content: blocks });
const doc = (...content: unknown[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content } as unknown as LrnDoc);
const plain = (...paras: string[]): LrnDoc => doc(...paras.map((x) => para(x)));

/** «شدة التيار الكهربي» */
const CURRENT_DOC = doc(
  para('التيار الكهربي هو سيل من الشحنات الكهربية يمر في موصل. وتُقاس ', b('شدة التيار'), ' بكمية الشحنة التي تعبر مقطع الموصل في الثانية الواحدة:'),
  math('I = \\frac{Q}{t}'),
  bullets([m('I'), ' شدة التيار، ووحدتها الأمبير ', m('(A)')], [m('Q'), ' كمية الشحنة، ووحدتها الكولوم ', m('(C)')], [m('t'), ' الزمن بالثانية ', m('(s)')]),
  h(3, 'مثال محلول'),
  para('مرت شحنة مقدارها ', m('30\\,C'), ' خلال مقطع موصل في ', m('10\\,s'), '. احسب شدة التيار.'),
  math('I = \\frac{Q}{t} = \\frac{30}{10} = 3\\,A'),
  callout('tip', para('الأمبير الواحد يعني مرور كولوم واحد من الشحنة في كل ثانية.')),
);

/** «قانون أوم والمقاومة الكهربية» */
const OHM_DOC = doc(
  para('عند ثبوت درجة الحرارة، تتناسب شدة التيار المار في موصل طرديًا مع فرق الجهد بين طرفيه. وهذا هو ', b('قانون أوم'), ':'),
  math('V = I\\,R'),
  para('حيث ', m('V'), ' فرق الجهد بالفولت، و', m('R'), ' مقاومة الموصل بالأوم ', m('(\\Omega)'), '.'),
  h(3, 'العوامل التي تتوقف عليها المقاومة'),
  math('R = \\rho_e\\,\\frac{L}{A}'),
  bullets(['طول الموصل ', m('L'), ': تزداد المقاومة بزيادته.'], ['مساحة مقطعه ', m('A'), ': تقل المقاومة بزيادتها.'], ['نوع مادته، وتعبّر عنه المقاومة النوعية ', m('\\rho_e'), '.']),
  callout('warning', para('لا ينطبق قانون أوم إلا عند ثبوت درجة حرارة الموصل.')),
);

/** «التوصيل على التوالي والتوازي» */
const SERIES_DOC = doc(
  h(3, 'التوصيل على التوالي'),
  para('يمر في المقاومات التيار نفسه، والمقاومة المكافئة مجموع المقاومات:'),
  math('R_{eq} = R_1 + R_2 + R_3'),
  h(3, 'التوصيل على التوازي'),
  para('يتساوى فرق الجهد على المقاومات، ومقلوب المقاومة المكافئة مجموع مقلوباتها:'),
  math('\\frac{1}{R_{eq}} = \\frac{1}{R_1} + \\frac{1}{R_2} + \\frac{1}{R_3}'),
  callout('note', para('المقاومة المكافئة على التوازي أصغر دائمًا من أصغر مقاومة في المجموعة.')),
);

/** «النهايات» (mathematics) */
const LIMITS_DOC = doc(
  para('نقول إن نهاية الدالة ', m('f(x)'), ' عندما تقترب ', m('x'), ' من ', m('a'), ' تساوي ', m('L'), ' إذا اقتربت قيم الدالة من ', m('L'), ':'),
  math('\\lim_{x \\to a} f(x) = L'),
  h(3, 'مثال'),
  math('\\lim_{x \\to 2} \\frac{x^2 - 4}{x - 2} = \\lim_{x \\to 2} (x + 2) = 4'),
);

/* ------------------------------------------------------------------ the question bank */

interface Q { type: 'mcq_single' | 'true_false' | 'numeric'; stem: LrnDoc; choices?: [string, LrnDoc][]; correct?: string; value?: boolean; numeric?: number; points: number; explanation?: LrnDoc }

const PHYSICS_QUESTIONS: Q[] = [
  { type: 'mcq_single', points: 1, stem: plain('وحدة قياس شدة التيار الكهربي هي:'),
    choices: [['c1', plain('الأمبير')], ['c2', plain('الفولت')], ['c3', plain('الأوم')], ['c4', plain('الكولوم')]], correct: 'c1' },
  { type: 'mcq_single', points: 2, stem: plain('مرت شحنة مقدارها 30 كولوم خلال مقطع موصل في 10 ثوانٍ. شدة التيار تساوي:'),
    choices: [['c1', doc(para(m('3\\,A')))], ['c2', doc(para(m('0.3\\,A')))], ['c3', doc(para(m('300\\,A')))], ['c4', doc(para(m('20\\,A')))]], correct: 'c1',
    explanation: doc(math('I = \\frac{Q}{t} = \\frac{30}{10} = 3\\,A')) },
  { type: 'true_false', points: 1, stem: plain('تزداد مقاومة الموصل بزيادة طوله عند ثبوت درجة الحرارة.'), value: true },
  { type: 'numeric', points: 2, stem: plain('موصل مقاومته 5 أوم يمر به تيار شدته 2 أمبير. احسب فرق الجهد بين طرفيه بالفولت.'), numeric: 10,
    explanation: doc(math('V = I\\,R = 2 \\times 5 = 10\\,V')) },
  { type: 'mcq_single', points: 2, stem: plain('المقاومة المكافئة لمقاومتين كل منهما 4 أوم متصلتين على التوازي:'),
    choices: [['c1', doc(para(m('2\\,\\Omega')))], ['c2', doc(para(m('8\\,\\Omega')))], ['c3', doc(para(m('16\\,\\Omega')))], ['c4', doc(para(m('1\\,\\Omega')))]], correct: 'c1' },
  { type: 'true_false', points: 1, stem: plain('في التوصيل على التوالي يتساوى فرق الجهد على كل المقاومات.'), value: false },
  { type: 'mcq_single', points: 1, stem: plain('العلاقة التي تعبّر عن قانون أوم هي:'),
    choices: [['c1', doc(para(m('V = I\\,R')))], ['c2', doc(para(m('V = \\frac{I}{R}')))], ['c3', doc(para(m('I = V\\,R')))], ['c4', doc(para(m('R = I\\,V')))]], correct: 'c1' },
  { type: 'numeric', points: 2, stem: plain('ثلاث مقاومات 2 أوم و3 أوم و5 أوم متصلة على التوالي. احسب المقاومة المكافئة بالأوم.'), numeric: 10 },
];

/* ------------------------------------------------------------------ the lectures */

const KICK = 'الفيزياء — الثالث الثانوي · الوحدة الأولى';
const LECTURE_OHM: Slide[] = [
  { kicker: KICK, title: 'المحاضرة الثانية: قانون أوم', lines: ['العلاقة بين شدة التيار وفرق الجهد في موصل', 'المقاومة الكهربية ووحدة قياسها', 'مثال محلول'], seconds: 9 },
  { kicker: KICK, title: 'نص القانون', lines: ['تتناسب شدة التيار المار في موصل طرديًا مع فرق الجهد بين طرفيه، عند ثبوت درجة الحرارة.'], formula: 'V = I R', seconds: 11 },
  { kicker: KICK, title: 'قياس المقاومة عمليًا', lines: ['نصل الأميتر على التوالي مع المقاومة.', 'ونصل الفولتميتر على التوازي معها.', 'ثم نقسم قراءة الفولتميتر على قراءة الأميتر.'], svg: CIRCUIT_SVG, formula: 'R = V / I', seconds: 12 },
  { kicker: KICK, title: 'مثال محلول', lines: ['موصل مقاومته 10 أوم يمر به تيار شدته 0.5 أمبير. احسب فرق الجهد بين طرفيه.'], formula: 'V = I R = 0.5 × 10 = 5 V', seconds: 12 },
];
const KICK2 = 'الفيزياء — الثالث الثانوي · الوحدة الثانية';
const LECTURE_SERIES: Slide[] = [
  { kicker: KICK2, title: 'المحاضرة الأولى: توصيل المقاومات', lines: ['التوصيل على التوالي', 'التوصيل على التوازي', 'حل مسائل على المقاومة المكافئة'], seconds: 10 },
  { kicker: KICK2, title: 'التوصيل على التوالي', lines: ['يمر في المقاومات التيار نفسه.'], formula: 'Req = R1 + R2 + R3', seconds: 12 },
  { kicker: KICK2, title: 'التوصيل على التوازي', lines: ['يتساوى فرق الجهد على المقاومات.'], formula: '1/Req = 1/R1 + 1/R2 + 1/R3', seconds: 12 },
];

/* ------------------------------------------------------------------ uploads */

async function uploadFile(staff: Api, kind: 'video' | 'pdf', name: string, file: string, mime: string, durationSec?: number): Promise<LrnMediaDto> {
  const bytes = readFileSync(file);
  const up = await staff.post<LrnUploadStartResponse>(LEARNING_PATHS.uploads, { kind, name, bytes: statSync(file).size, mime, ...(durationSec ? { durationSec } : {}) });
  const parts: { n: number; bytes: number }[] = [];
  if (up.mode === 'single') {
    const put = await staff.ctx.fetch(new URL(up.url, CENTER_URL).toString(), { method: 'PUT', data: bytes, headers: up.headers });
    if (!put.ok()) throw new Error(`PUT ${name} → ${put.status()} ${await put.text()}`);
  } else {
    let urls = up.parts;
    for (let n = 1; n <= up.partCount; n++) {
      let u = urls.find((x) => x.n === n);
      if (!u) {
        urls = (await staff.post<{ parts: typeof up.parts }>(LEARNING_PATHS.uploadParts(up.mediaId), { from: n, count: 20 })).parts;
        u = urls.find((x) => x.n === n)!;
      }
      const chunk = bytes.subarray((n - 1) * up.partSize, Math.min(bytes.length, n * up.partSize));
      const put = await staff.ctx.fetch(u.url, { method: 'PUT', data: chunk });
      if (!put.ok()) throw new Error(`PUT part ${n} of ${name} → ${put.status()} ${await put.text()}`);
      parts.push({ n, bytes: chunk.length });
    }
  }
  return staff.post<LrnMediaDto>(LEARNING_PATHS.uploadComplete(up.mediaId), { parts });
}

/** A small, valid one-page PDF of the unit's summary (Latin text only: a hand-written PDF has no Arabic shaping). */
function summaryPdf(): Buffer {
  const text = ['BT /F1 22 Tf 60 760 Td (Physics - Secondary 3 - Unit 1) Tj ET', 'BT /F1 16 Tf 60 720 Td (I = Q / t     V = I R     R = rho L / A) Tj ET',
    'BT /F1 16 Tf 60 690 Td (Series: Req = R1 + R2 + R3) Tj ET', 'BT /F1 16 Tf 60 660 Td (Parallel: 1/Req = 1/R1 + 1/R2 + 1/R3) Tj ET'].join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/* ------------------------------------------------------------------ the worker */

function stack(cmd: 'worker-start' | 'worker-stop'): void {
  const r = spawnSync('bash', [resolve(ROOT, 'scripts/showcase/stack.sh'), cmd], { encoding: 'utf8', env: process.env });
  if (r.status !== 0) throw new Error(`stack.sh ${cmd}: ${r.stdout}${r.stderr}`);
}

async function untilReady(staff: Api, mediaId: number, minutes = 15): Promise<void> {
  for (let i = 0; i < minutes * 30; i++) {
    const md = await staff.get<LrnMediaDto>(LEARNING_PATHS.mediaItem(mediaId));
    if (md.status === 'ready') return;
    if (md.status === 'failed') throw new Error(`video ${mediaId} failed: ${md.failure}`);
    await sleep(2000);
  }
  throw new Error(`video ${mediaId} not ready after ${minutes} minutes`);
}

/* ------------------------------------------------------------------ the world */


export interface LearningInput {
  owner: Api;
  tenantId: number;
  anchor: string;
  teachers: Record<string, number>;
  subjects: Record<string, number>;
  grades: Record<string, number>;
  groups: Record<string, number>;
  /** the learners, by role: their student ids and names (phys12 students) */
  learners: Record<string, { id: number; name: string }>;
}

async function lesson(staff: Api, unitId: number, body: Record<string, unknown>, patch: Record<string, unknown> = {}, publish = true): Promise<number> {
  const x = await staff.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unitId), body);
  if (Object.keys(patch).length) await staff.patch(LEARNING_PATHS.lesson(x.id), { rowVersion: x.rowVersion, ...patch });
  if (publish) await staff.post(LEARNING_PATHS.lessonPublish(x.id), {});
  return x.id;
}

const rule = (r: Partial<{ kind: string; groupId: number; gradeId: number }>) => ({
  unitId: null, kind: r.kind ?? 'group', scope: null, groupId: r.groupId ?? null, teacherId: null, subjectId: null, gradeId: r.gradeId ?? null,
  periodMonth: null, startsOn: null, endsOn: null, active: true,
});

/**
 * «التعلّم» of «مركز النور التعليمي»: on, with code + PIN and mobile sign-in; three courses (physics published with three
 * units, mathematics published, English a draft); the physics bank and two quizzes; a lecture made ready by the real
 * worker and a second one held at the encoder; the learners' credentials and progress.
 */
export async function seedLearning(x: LearningInput): Promise<LearningFacts> {
  const { owner } = x;
  await owner.post(LEARNING_PATHS.acceptNotice, { version: LEARNING_PROCESSOR_NOTICE.version });
  await owner.put(LEARNING_PATHS.settings, { enabled: true, studentSignIn: 'phone_code' });
  // «إعدادات التعلّم»: the watermark's default fields, its opacity raised within the setting's range (0.12–0.35)
  await owner.put(LEARNING_PATHS.settings, { watermark: { fields: ['first_name', 'code', 'session', 'time'], opacity: 0.3 } });

  /* courses */
  const physics = await owner.post<LrnCourseDto>(LEARNING_PATHS.courses, {
    title: l('الفيزياء — الثالث الثانوي: الكهربية', 'Physics, Secondary 3: Electricity'), slug: 'physics-sec3',
    summary: l('شرح الكهربية التيارية بالدروس والمحاضرات المسجلة والاختبارات القصيرة.', 'Current electricity in lessons, recorded lectures and short quizzes.'),
    teacherId: x.teachers['physics'], subjectId: x.subjects['physics'], gradeId: x.grades['sec3'], visibility: 'portal',
  });
  const mathCourse = await owner.post<LrnCourseDto>(LEARNING_PATHS.courses, {
    title: l('الرياضيات — الثالث الثانوي: التفاضل', 'Mathematics, Secondary 3: Calculus'), slug: 'math-sec3',
    summary: l('النهايات وقواعد الاشتقاق بالأمثلة المحلولة.', 'Limits and the rules of differentiation, with worked examples.'),
    teacherId: x.teachers['math'], subjectId: x.subjects['math'], gradeId: x.grades['sec3'], visibility: 'portal',
  });
  const english = await owner.post<LrnCourseDto>(LEARNING_PATHS.courses, {
    title: l('اللغة الإنجليزية — الثالث الإعدادي', 'English, Preparatory 3'), slug: 'english-prep3',
    summary: l('القواعد والمفردات لكل وحدة.', 'Grammar and vocabulary for every unit.'),
    teacherId: x.teachers['english'], subjectId: x.subjects['english'], gradeId: x.grades['prep3'], visibility: 'portal',
  });

  /* the physics bank and quizzes */
  const bank = await owner.post<{ id: number }>(LEARNING_PATHS.banks, { title: l('الفيزياء: الكهربية التيارية', 'Physics: current electricity') });
  const qIds: number[] = [];
  for (const q of PHYSICS_QUESTIONS) {
    const answer = q.type === 'mcq_single' ? { correct: [q.correct!] } : q.type === 'true_false' ? { value: q.value! }
      : { numeric: [{ value: q.numeric!, tolerance: 0, mode: 'abs' }], unit: null };
    const r = await owner.post<LrnQuestionSaveResponse>(LEARNING_PATHS.questions, {
      bankId: bank.id, type: q.type, stem: q.stem, points: q.points, choices: (q.choices ?? []).map(([id, d]) => ({ id, doc: d })), answer,
      explanation: q.explanation ?? null, gradeId: x.grades['sec3'], subjectId: x.subjects['physics'], unitLabel: 'الوحدة الأولى', difficulty: 2,
    });
    qIds.push(r.question.id);
  }
  const items = (ids: number[]) => ids.map((questionId) => ({ kind: 'question', questionId }));
  const quick = await owner.post<LrnQuizDto>(LEARNING_PATHS.quizzes, {
    title: l('اختبار قصير: شدة التيار', 'Short quiz: electric current'), courseId: physics.id, instructions: plain('أجب عن الأسئلة الثلاثة.'),
    items: items(qIds.slice(0, 3)), settings: { attempts: 2, review: 'answers_after_submit', shuffleItems: false, shuffleChoices: false, timeLimitSec: 600 },
  });
  await owner.post(LEARNING_PATHS.quizPublish(quick.id), {});
  const unitQuiz = await owner.post<LrnQuizDto>(LEARNING_PATHS.quizzes, {
    title: l('اختبار الوحدة الأولى: قانون أوم', 'Unit 1 quiz: Ohm’s law'), courseId: physics.id,
    instructions: plain('اقرأ كل سؤال جيدًا. يُصحَّح الاختبار تلقائيًا بعد التسليم، وتظهر لك الإجابات الصحيحة.'),
    items: items(qIds), settings: { attempts: 3, review: 'answers_after_submit', shuffleItems: false, shuffleChoices: false, timeLimitSec: 1200, onePerPage: true, allowBack: true },
  });
  await owner.post(LEARNING_PATHS.quizPublish(unitQuiz.id), {});

  /* the uploads: the unit summary, the two lectures */
  const work = resolve(OUT, 'learning');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(work, { recursive: true });
  writeFileSync(resolve(work, 'summary.pdf'), summaryPdf());
  const summary = await uploadFile(owner, 'pdf', 'ملخص الوحدة الأولى.pdf', resolve(work, 'summary.pdf'), 'application/pdf');
  const ohm = await lectureMp4(LECTURE_OHM, resolve(work, 'lecture-ohm.mp4'));
  const series = await lectureMp4(LECTURE_SERIES, resolve(work, 'lecture-series.mp4'));
  const lecture = await uploadFile(owner, 'video', 'محاضرة قانون أوم.mp4', ohm.file, 'video/mp4', ohm.seconds);
  // the real transcode worker makes it ready (then stops: the second lecture stays in the queue for the capture)
  stack('worker-start');
  try {
    await untilReady(owner, lecture.id);
  } finally {
    stack('worker-stop');
  }
  const lecture2 = await uploadFile(owner, 'video', 'محاضرة توصيل المقاومات.mp4', series.file, 'video/mp4', series.seconds);

  /* the physics outline */
  const unit = async (courseId: number, ar: string, en: string) => (await owner.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(courseId), { title: l(ar, en) })).id;
  const u1 = await unit(physics.id, 'الوحدة الأولى: التيار الكهربي وقانون أوم', 'Unit 1: Electric current and Ohm’s law');
  const u2 = await unit(physics.id, 'الوحدة الثانية: توصيل المقاومات', 'Unit 2: Connecting resistors');
  const u3 = await unit(physics.id, 'الوحدة الثالثة: التأثير المغناطيسي للتيار', 'Unit 3: The magnetic effect of a current');
  const lessons = {
    current: await lesson(owner, u1, { kind: 'text', title: l('شدة التيار الكهربي', 'Electric current') }, { body: CURRENT_DOC, durationSec: 600 }),
    lecture: await lesson(owner, u1, { kind: 'video', title: l('محاضرة: قانون أوم', 'Lecture: Ohm’s law'), mediaId: lecture.id }, { body: plain('شاهد المحاضرة، ثم حل الاختبار القصير.') }),
    ohm: await lesson(owner, u1, { kind: 'text', title: l('قانون أوم والمقاومة الكهربية', 'Ohm’s law and resistance') }, { body: OHM_DOC, durationSec: 900 }),
    summary: await lesson(owner, u1, { kind: 'pdf', title: l('ملخص الوحدة الأولى', 'Unit 1 summary'), mediaId: summary.id }, { allowDownload: false }),
    quickQuiz: await lesson(owner, u1, { kind: 'quiz', title: l('اختبار قصير: شدة التيار', 'Short quiz: electric current'), quizId: quick.id }),
    unitQuiz: await lesson(owner, u1, { kind: 'quiz', title: l('اختبار الوحدة الأولى', 'Unit 1 quiz'), quizId: unitQuiz.id }),
    series: await lesson(owner, u2, { kind: 'text', title: l('التوصيل على التوالي والتوازي', 'Series and parallel') }, { body: SERIES_DOC, durationSec: 900 }),
    lecture2: await lesson(owner, u2, { kind: 'video', title: l('محاضرة: توصيل المقاومات', 'Lecture: connecting resistors'), mediaId: lecture2.id }, {}, false),
    limits: 0,
  };
  await lesson(owner, u3, { kind: 'text', title: l('المجال المغناطيسي لسلك مستقيم', 'The magnetic field of a straight wire') }, {}, false);
  await owner.put(LEARNING_PATHS.courseAccess(physics.id), { rules: [rule({ kind: 'group', groupId: x.groups['phys12'] })] });
  await owner.post(LEARNING_PATHS.coursePublish(physics.id), {});

  /* mathematics: published for both 12 groups; English: a draft */
  const m1 = await unit(mathCourse.id, 'الوحدة الأولى: النهايات', 'Unit 1: Limits');
  lessons.limits = await lesson(owner, m1, { kind: 'text', title: l('مفهوم النهاية', 'What a limit is') }, { body: LIMITS_DOC, durationSec: 900 });
  const m2 = await unit(mathCourse.id, 'الوحدة الثانية: قواعد الاشتقاق', 'Unit 2: Differentiation rules');
  await lesson(owner, m2, { kind: 'text', title: l('مشتقة دالة القوة', 'The power rule') }, { body: doc(para('إذا كانت ', m('f(x) = x^n'), ' فإن:'), math('f\'(x) = n\\,x^{n-1}')), durationSec: 600 });
  await owner.put(LEARNING_PATHS.courseAccess(mathCourse.id), { rules: [rule({ groupId: x.groups['math12a'] }), rule({ groupId: x.groups['math12b'] })] });
  await owner.post(LEARNING_PATHS.coursePublish(mathCourse.id), {});
  await unit(english.id, 'Unit 1: Free time', 'Unit 1: Free time');

  /* the learning storage of the lectures recorded before (their converted videos; no file behind these rows) */
  const db = tenantDb(x.tenantId);
  const before: [string, number, number][] = [
    ['محاضرة التأثير المغناطيسي للتيار.mp4', 3_420_000, 612], ['محاضرة الحث الكهرومغناطيسي.mp4', 3_610_000, 655], ['محاضرة المولد الكهربي.mp4', 3_180_000, 571],
    ['محاضرة المحول الكهربي.mp4', 2_940_000, 528], ['مراجعة الفصل الدراسي الأول.mp4', 4_850_000, 871], ['حل امتحان العام الماضي.mp4', 4_120_000, 744],
  ];
  sqlOn(db, before.map(([title, ms, mb], i) => `insert into lrn_media (kind, status, title, mime, stored_bytes, duration_ms, width, height, cdn_prefix, attempt, ready_at)
    values ('video', 'ready', '${title}', 'video/mp4', ${mb} * 1048576, ${ms}, 1280, 720, 'lrn/v/showcase${String(i).padStart(26, '0')}/a1', 1, now() - interval '${20 + i * 6} days');`).join('\n'));

  /* the learners: a code and PIN each, their notices, their progress */
  const learners: LearningFacts['learners'] = {};
  for (const [role, s] of Object.entries(x.learners)) {
    const cred = await owner.post<LrnCredentialIssued>(LEARNING_PATHS.studentCredential(s.id), {});
    learners[role] = { studentId: s.id, code: cred.code, pin: cred.pin, name: s.name };
    await learnerProgress(learners[role], { current: lessons.current, ohm: lessons.ohm, quick: quick.id, quickAnswers: qIds.slice(0, 3) });
  }

  return {
    courses: { physics: physics.id, math: mathCourse.id, english: english.id }, units: { u1, u2, u3, m1, m2 }, lessons,
    quizzes: { quick: quick.id, unit: unitQuiz.id }, bankId: bank.id, media: { lecture: lecture.id, lecture2: lecture2.id, summary: summary.id }, learners,
  };
}

/** A learner's own steps through the portal API: the code sign-in, the notices, two lessons done, the short quiz submitted. */
async function learnerProgress(who: { studentId: number; code: string; pin: string }, p: { current: number; ohm: number; quick: number; quickAnswers: number[] }): Promise<void> {
  const ctx = await pwRequest.newContext({ baseURL: CENTER_URL, extraHTTPHeaders: { 'X-ECMS': '1', Origin: CENTER_URL, 'Accept-Language': 'ar' } });
  try {
    const res = await ctx.post(LEARN_SIGN_IN_PATHS.code, { data: { code: who.code, pin: who.pin, lang: 'ar' } });
    if (!res.ok()) throw new Error(`learner sign-in ${who.code}: ${res.status()} ${await res.text()}`);
    const auth = (await res.json()) as PortalAuthResponse;
    const headers = { Authorization: `Bearer ${auth.accessToken}` };
    const call = async <T>(method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown): Promise<T> => {
      const r = await ctx.fetch(path, { method, data, headers });
      if (!r.ok()) throw new Error(`${method} ${path} → ${r.status()} ${await r.text()}`);
      return (r.status() === 204 ? null : await r.json()) as T;
    };
    await call('POST', API.portal.notice, { version: PORTAL_PRIVACY_NOTICE.version });
    await call('POST', LEARN_PATHS.notice, { version: LEARNING_PRIVACY_NOTICE.version });
    const s = LEARN_PATHS.student(who.studentId);
    for (const lessonId of [p.current, p.ohm]) await call('POST', s.progress(lessonId), { position: 0, watched: [], completed: true });
    // the short quiz, answered and submitted: the first answer wrong, the other two right (3 of 4)
    const a = await call<AttemptView>('POST', s.attempts(p.quick), {});
    const responses = [{ choice: 'c4' }, { choice: 'c1' }, { value: true }];
    await call('PUT', s.answers(a.attemptId), { answers: a.items.map((it, i) => ({ item: it.itemNo, response: responses[i] ?? null })) });
    await call('POST', s.submit(a.attemptId), {});
  } finally {
    await ctx.dispose();
  }
}

export { WORKER_TOKEN, type LearningFacts };
