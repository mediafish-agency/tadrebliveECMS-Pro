/**
 * Phase 10 (docs/SHOWCASE.md «The learning world», «The plans»): the shots of «التعلّم» — the course with its units and
 * lessons, a text lesson with its formulas (the staff editor and the student's page), the quiz builder and a student
 * taking a quiz, the staff video lesson (held at the encoder, then ready), the student's protected player with its
 * moving watermark, the learning storage on «باقتك», the student's «التعلّم» — and of the owner's two plans: «باقتك»,
 * the upgrade's days-left quote, the storage packs, the renewal choice. Keys `feat.learning.*` and `feat.subscription.*`.
 *
 * A learner's shots (`role: 'learner'`) are the view's own student (seed.json learning.learners['learn.<view>']), each
 * view a device of their own: the device limit (2) is never reached, and a shot that starts a quiz attempt or a viewing
 * session acts on that student only.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator } from '@playwright/test';
import { FakeWorker, syntheticSource, type ClaimedJobLike } from '../../../apps/api/test/fakes/fake-worker.js';
import { A, ALL, DESK, PHONE, scrollMain, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { OUT, PORTS, WORKER_TOKEN } from '../lib/world.js';

const L = (k: ShotKit) => {
  const f = k.facts.learning;
  if (!f) throw new Error('seed.json has no learning facts: rerun the seed (scripts/showcase/seed.ts)');
  return f;
};
/** the view's learner */
const me = (k: ShotKit) => {
  const x = L(k).learners[`learn.${k.view}`];
  if (!x) throw new Error(`no learner for ${k.view}`);
  return x;
};
const portal = (k: ShotKit, p: string) => `/portal/learn/s/${me(k).studentId}${p}`;

/**
 * The second lecture «قيد المعالجة»: the worker protocol (e2e's FakeWorker on the console host) claims its job and reports
 * the encoder at 46 % of the 720p rendition — the state the staff see while the real worker converts a video. Claimed
 * once; later views heartbeat the same lease (claimed again if it expired).
 */
const HOLD = resolve(OUT, 'hold.json');
async function holdAtEncoder(): Promise<void> {
  const w = new FakeWorker({ api: `http://admin.ecms.localhost:${PORTS.api}`, token: WORKER_TOKEN, workerId: 'showcase-hold' } as ConstructorParameters<typeof FakeWorker>[0]);
  // the lease outlives one Playwright run (each view is a process of its own): kept in .tmp/showcase/hold.json
  const held = existsSync(HOLD) ? JSON.parse(readFileSync(HOLD, 'utf8')) as { id: number; leaseToken: string } : null;
  if (held && (await w.heartbeat(held, { stage: 'encode', rendition: '720p', progress: 0.46 })).status < 300) return;
  const c = await w.claim();
  const job = (c as { body?: ClaimedJobLike }).body;
  if (!job?.id || !job.leaseToken) throw new Error(`no job to hold: ${JSON.stringify(c).slice(0, 200)}`);
  writeFileSync(HOLD, JSON.stringify({ id: job.id, leaseToken: job.leaseToken }));
  // the worker's own steps up to the encoder (the download, the probe of the 34-s lecture, its keys), then 46 % of 720p
  await w.process(job, syntheticSource(34, { renditions: ['720p', '480p', '360p'] }), { stopAfter: 'keys' });
  const r = await w.heartbeat(job, { stage: 'encode', rendition: '720p', progress: 0.46 });
  if (r.status >= 300) throw new Error(`heartbeat: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
}

/** Presses «تشغيل الفيديو» and waits until the protected player plays past `sec` seconds with its watermark shown. */
export async function playLecture(k: ShotKit, sec: number): Promise<void> {
  const start = k.tid('learn-player-start');
  await start.click();
  await k.page.waitForFunction(() => document.querySelector('[data-testid="learn-player"]')?.getAttribute('data-status') === 'ready', undefined, { timeout: 30_000 });
  // a press the browser's autoplay rule swallowed is pressed again (the e2e's `press`)
  await k.page.waitForTimeout(1500);
  if (await start.isVisible()) await start.click();
  await k.page.waitForFunction((s) => {
    const v = document.querySelector<HTMLVideoElement>('[data-testid="learn-player"] video');
    return !!v && v.currentTime >= s && !v.paused && v.readyState >= 3;
  }, sec, { timeout: 60_000 });
  await k.tid('learn-player-watermark').first().waitFor({ state: 'visible' });
}

async function openDialog(k: ShotKit, trigger: Locator, dialog: string): Promise<void> {
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await k.tid(dialog).waitFor({ state: 'visible', timeout: 20_000 });
  await k.settle();
  await k.page.waitForTimeout(500);
}

export const LEARNING_SHOTS: Shot[] = [
  /* ---------------------------------------------------------------- the staff side */
  {
    key: 'feat.learning.course', role: 'owner', path: (k) => A(`/learning/courses/${L(k).courses.physics}`), views: DESK, wait: tid('lrn-course'),
    alt: { ar: 'مقرر الفيزياء للصف الثالث الثانوي بوحداته ودروسه: دروس نصية ومحاضرة فيديو وملف PDF واختبارات', en: 'The Secondary 3 physics course with its units and lessons: text lessons, a video lecture, a PDF and quizzes' },
  },
  {
    key: 'feat.learning.editor', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.ohm}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => { await scrollMain(k, '.lrn-editor', 200); },
    alt: { ar: 'محرر الدرس النصي «قانون أوم والمقاومة الكهربية» بمعادلاته', en: 'The text lesson editor: “Ohm’s law and resistance” with its formulas' },
  },
  {
    key: 'feat.learning.quiz-builder', role: 'owner', path: (k) => A(`/learning/quizzes/${L(k).quizzes.unit}`), views: DESK, wait: tid('lrn-quiz-item'),
    prepare: async (k) => { await scrollMain(k, tid('lrn-quiz-item'), 150); },
    alt: { ar: 'اختبار الوحدة الأولى: أسئلته من بنك الأسئلة بدرجاتها، ومدته وعدد المحاولات', en: 'The Unit 1 quiz: its questions from the question bank with their points, its duration and attempts' },
  },
  {
    key: 'feat.learning.video-processing', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.lecture2}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => {
      await holdAtEncoder();
      await k.go(A(`/learning/lessons/${L(k).lessons.lecture2}`));
      // the lesson's first read has no queue state; the page's poll (10 s) brings the stage and its percent
      await k.page.waitForFunction(() => /%/.test(document.querySelector('[data-testid="lrn-video-state"]')?.textContent ?? ''), undefined, { timeout: 40_000 });
      await k.settle();
    },
    alt: { ar: 'درس فيديو بعد رفعه: الفيديو قيد المعالجة على خوادم المنصة', en: 'A video lesson after its upload: the video being processed on the platform’s servers' },
  },
  {
    key: 'feat.learning.video-ready', role: 'owner', path: (k) => A(`/learning/lessons/${L(k).lessons.lecture}`), views: DESK, wait: tid('lrn-lesson'),
    prepare: async (k) => { await k.tid('lrn-video-status').first().waitFor(); },
    alt: { ar: 'درس الفيديو بعد المعالجة: الفيديو جاهز ومنشور للطلاب', en: 'The video lesson once processed: the video is ready and published to students' },
  },
  {
    key: 'feat.learning.storage', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-plan-card'),
    prepare: async (k) => { await scrollMain(k, tid('subscription-plan-card'), 24); },
    alt: { ar: '«باقتك»: باقة التعلّم ومساحة ملفات التعلّم المستخدمة مع حزمة مساحة إضافية', en: 'Your plan: the Learning plan and the learning storage used, with an extra storage pack' },
  },

  /* ---------------------------------------------------------------- the student's side */
  {
    key: 'feat.learning.portal', role: 'learner', path: (k) => portal(k, ''), views: PHONE, wait: tid('learn-courses'),
    alt: { ar: '«التعلّم» في بوابة الطالب: مقرراته ونسبة تقدمه في كل مقرر', en: '“Learning” in the student’s portal: their courses and their progress in each' },
  },
  {
    key: 'feat.learning.text-lesson', role: 'learner', path: (k) => portal(k, `/l/${L(k).lessons.ohm}`), views: ALL, wait: tid('learn-lesson'),
    alt: { ar: 'درس «قانون أوم والمقاومة الكهربية» كما يراه الطالب: الشرح والمعادلات', en: 'The lesson “Ohm’s law and resistance” as the student sees it: the explanation and the formulas' },
  },
  {
    // the countdown is the attempt's deadline minus the server's now (`serverNow`, never presented: lib/present.ts)
    key: 'feat.learning.quiz-take', role: 'learner', path: (k) => portal(k, `/q/${L(k).quizzes.unit}`), views: PHONE, wait: tid('learn-quiz-intro'),
    prepare: async (k) => {
      await k.tid('learn-quiz-start').click();
      await k.tid('learn-attempt').waitFor({ timeout: 20_000 });
      // the student picks the first answer (it saves by itself; a resumed attempt has it already)
      if (!(await k.tid('learn-choice').first().isChecked())) await k.tid('learn-choice').first().click();
      await k.settle();
      await k.page.waitForTimeout(1200);
    },
    alt: { ar: 'طالب يحل اختبار الوحدة الأولى على هاتفه، والوقت المتبقي ظاهر', en: 'A student taking the Unit 1 quiz on their phone, with the time left shown' },
  },
  {
    key: 'feat.learning.player', role: 'learner', path: (k) => portal(k, `/l/${L(k).lessons.lecture}`), views: ALL, wait: tid('learn-player-start'),
    prepare: async (k) => { await playLecture(k, 14); },
    alt: { ar: 'محاضرة فيديو محمية في بوابة الطالب، وعليها علامة مائية متحركة باسمه وكوده', en: 'A protected video lecture in the student’s portal, with a moving watermark of their name and code' },
  },

  {
    // the lecture alone (the player's frame, its moving watermark): the home bento's «التعلّم» tile — one picture for both
    // languages (the bento is one section), so the Arabic view only; the slides are the center's own content
    key: 'feat.learning.lecture', role: 'learner', path: (k) => portal(k, `/l/${L(k).lessons.lecture}`), views: ['ar-desk'], wait: tid('learn-player-start'),
    prepare: async (k) => { await playLecture(k, 24); },
    crop: { kind: 'selector', selector: tid('learn-player'), pad: 0 },
    alt: { ar: 'محاضرة فيديو محمية عن قانون أوم، وعليها علامة مائية متحركة باسم الطالب وكوده', en: 'A protected video lecture on Ohm’s law, with a moving watermark of the student’s name and code' },
  },

  /* ---------------------------------------------------------------- the owner's plans */
  {
    key: 'feat.subscription.active', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-page'),
    alt: { ar: '«اشتراك المركز» ساري: باقة التعلّم وفترة الاشتراك والفواتير المدفوعة', en: 'The center’s subscription, active: the Learning plan, the period and the paid invoices' },
  },
  {
    key: 'feat.subscription.checkout', role: 'trial-owner', path: '/subscription', views: DESK, wait: tid('subscription-checkout-card'),
    prepare: async (k) => { await scrollMain(k, tid('subscription-checkout-card'), 24); },
    alt: { ar: 'اختيار الباقة أثناء الفترة التجريبية: الباقة الأساسية أو باقة التعلّم، والمساحة الإضافية، ودورة الدفع', en: 'Choosing a plan during the trial: the Basic plan or the Learning plan, extra storage and the billing period' },
  },
  {
    key: 'feat.subscription.fawry', role: 'fawry-owner', path: (k) => `/subscription/pay/${k.facts.fawryOrderRef}/reference`, views: DESK, wait: tid('cart-reference-page'),
    alt: { ar: 'الدفع في منافذ فوري: الرقم المرجعي وصلاحيته', en: 'Paying at a Fawry outlet: the reference number and its validity' },
  },
  {
    key: 'feat.subscription.upgrade', role: 'basic-owner', path: '/subscription', views: DESK, wait: tid('subscription-plan-change'),
    prepare: async (k) => { await openDialog(k, k.tid('subscription-plan-change'), 'subscription-change-dialog'); await k.tid('subscription-change-total').waitFor(); },
    alt: { ar: 'الترقية إلى باقة التعلّم في منتصف الفترة: فرق السعر عن الأيام المتبقية فقط', en: 'Upgrading to the Learning plan mid-period: the price difference for the days left only' },
  },
  {
    key: 'feat.subscription.packs', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-plan-add-storage'),
    prepare: async (k) => { await openDialog(k, k.tid('subscription-plan-add-storage'), 'subscription-change-dialog'); await k.tid('subscription-change-total').waitFor(); },
    alt: { ar: 'زيادة مساحة التعلّم بحزمة إضافية: سعرها عن الأيام المتبقية من الفترة', en: 'Adding learning storage with an extra pack: its price for the days left in the period' },
  },
  {
    key: 'feat.subscription.renewal', role: 'owner', path: A('/subscription'), views: DESK, wait: tid('subscription-plan-renewal'),
    prepare: async (k) => { await openDialog(k, k.tid('subscription-plan-renewal'), 'subscription-renewal-dialog'); },
    alt: { ar: 'تغيير الباقة أو المساحة عند التجديد', en: 'Changing the plan or the storage at the renewal' },
  },
];

