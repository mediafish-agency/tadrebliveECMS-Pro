/**
 * The campaign kit's creative data (docs/CAMPAIGNS.md, docs/PHASE7-PLAN.md §F): the formats and their platform specs,
 * the concepts with their on-image text (Egyptian MSA, docs/ARABIC-STYLE.md, + English), the real screenshots each
 * one frames, and the video storyboards cut from the real clips and screenshots of the showcase (docs/SHOWCASE.md) —
 * Phase 11 (docs/PHASE11-PLAN.md «K»): twelve concepts, every one with Arabic AND English videos, each video with its
 * licensed music bed (music.ts; the owner's choice of 2026-10-24 replaced the silent videos).
 *
 * Every claim here is one of the owner's list (docs/PHASE7-PLAN.md «Owner decisions», docs/design/copy/*): the 14-day
 * trial without payment details, «الباقة الأساسية»'s price VAT included (Phase 10: the Basic plan of two — the pictures
 * sell its features; «باقة التعلّم» and its storage pack on the learning concept; every price from prices.ts, the shared
 * data), «التعلّم» with protected video in the approved P2 words only (docs/design/copy/learning/claims.md), WhatsApp from the
 * center's own number with delivered / read ticks, the WhatsApp inbox, center websites, the guardian portal, attendance
 * with cards and the self check-in device, the reception screen with thermal receipts, payments and installments, marks
 * and the results link. No testimonial, no customer count, no «#1», no invented figure.
 *
 * Coordinates are SOURCE pixels of the picture they point into: a desk shot is 2880 × 1800, a phone shot 1170 × 2532,
 * a desk clip 1280 × 800, a phone clip 592 × 1280. A camera is a centre and a zoom (1 = the picture's whole width); the
 * frame it fills keeps the device's own aspect, so the same camera works in every format. English pictures are the
 * Arabic ones mirrored (the UI is laid out the other way), unless an entry gives its own camera for `en`.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { featureLanding } from './pages.js';
import { PACK, PRICE } from './prices.js';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = resolve(ROOT, '.tmp/campaign');
export const KIT = resolve(OUT, 'kit');
export const WORK = resolve(OUT, 'work');

/**
 * The showcase's output (P7-D): `<repo>/.tmp/showcase` when it was run here, then the showcase worktree's (or
 * SHOWCASE_DIR first). Phase 10 (S6/S7): a showcase run of a few new shots (scripts/showcase/prepare.ts --merge) holds
 * only those, so a picture or a clip is looked up in each directory in turn, the first one that has it winning: this
 * run's new and refreshed shots, then the base generation's. 2026-10-29: SHOWCASE_DIR may list several directories
 * (`:` between them, the first wins), and a directory with `shots/` only (a run of a few shots, no clips) counts too.
 */
export function showcaseDirs(): string[] {
  const listed = (process.env.SHOWCASE_DIR ?? '').split(delimiter).filter(Boolean).map((d) => resolve(d));
  const candidates = [...listed, resolve(ROOT, '.tmp/showcase'), resolve(homedir(), 'ecms-wt/s-p7d/.tmp/showcase')];
  const found = [...new Set(candidates.filter((c) => existsSync(resolve(c, 'shots')) || existsSync(resolve(c, 'clips'))))];
  if (!found.length) throw new Error(`the showcase output was not found (tried ${candidates.filter(Boolean).join(', ')}); run scripts/showcase/run.sh or set SHOWCASE_DIR`);
  return found;
}

/** A file of the showcase output (`shots/<view>/<key>.png`, `clips/<name>.mp4`): the first directory that has it, else null. */
export function showcaseFile(rel: string, dirs = showcaseDirs()): string | null {
  for (const d of dirs) {
    const f = resolve(d, rel);
    if (existsSync(f)) return f;
  }
  return null;
}

export type Lang = 'ar' | 'en';
export const LANGS: Lang[] = ['ar', 'en'];
export type Bi = Record<Lang, string>;

/* ------------------------------------------------------------------------------------------------ formats & specs */

export type Platform = 'meta' | 'google' | 'tiktok';

export interface StaticFormat {
  id: string;            // '1080x1080'
  w: number;
  h: number;
  ratio: '1x1' | '4x5' | '9x16' | '191x1';
  /** the layout family the template uses (the 1200 square is the 1080 square zoomed) */
  layout: 'sq' | 'portrait' | 'story' | 'land';
  platforms: Platform[];
  /** where it is used, for the README and the manifest */
  use: string;
  /** the largest file the strictest platform takes for it */
  maxBytes: number;
  /** on-image text at most this share of the picture (Meta's and Google's 20% guidance) */
  maxText: number;
}

const MB = 1024 * 1024;

export const STATIC_FORMATS: StaticFormat[] = [
  { id: '1080x1080', w: 1080, h: 1080, ratio: '1x1', layout: 'sq', platforms: ['meta'], use: 'Meta feed (Facebook, Instagram) 1:1', maxBytes: 30 * MB, maxText: 0.2 },
  { id: '1080x1350', w: 1080, h: 1350, ratio: '4x5', layout: 'portrait', platforms: ['meta'], use: 'Meta feed 4:5 (the default feed asset)', maxBytes: 30 * MB, maxText: 0.2 },
  { id: '1080x1920', w: 1080, h: 1920, ratio: '9x16', layout: 'story', platforms: ['meta', 'tiktok'], use: 'Stories and Reels 9:16 (Meta), TikTok image ads', maxBytes: 30 * MB, maxText: 0.2 },
  { id: '1200x628', w: 1200, h: 628, ratio: '191x1', layout: 'land', platforms: ['google', 'meta'], use: 'Google Search image assets and display 1.91:1; Meta link ads in the right column', maxBytes: 5 * MB, maxText: 0.2 },
  { id: '1200x1200', w: 1200, h: 1200, ratio: '1x1', layout: 'sq', platforms: ['google'], use: 'Google Search image assets and display 1:1', maxBytes: 5 * MB, maxText: 0.2 },
];

export interface VideoFormat {
  id: string;            // '1080x1920_15s'
  w: number;
  h: number;
  ratio: '9x16' | '1x1' | '16x9';
  seconds: 15 | 30;
  stage: 'tall' | 'square' | 'wide';
  platforms: Platform[];
  use: string;
  maxBytes: number;
  /** the platform's accepted duration range */
  minS: number;
  maxS: number;
}

export const VIDEO_FORMATS: VideoFormat[] = [
  { id: '1080x1920_15s', w: 1080, h: 1920, ratio: '9x16', seconds: 15, stage: 'tall', platforms: ['meta', 'tiktok'], use: 'Reels and Stories (Meta), TikTok in-feed; YouTube Shorts later', maxBytes: 500 * MB, minS: 5, maxS: 60 },
  { id: '1080x1920_30s', w: 1080, h: 1920, ratio: '9x16', seconds: 30, stage: 'tall', platforms: ['tiktok', 'meta'], use: 'TikTok in-feed, Reels (the longer cut); YouTube Shorts later', maxBytes: 500 * MB, minS: 5, maxS: 60 },
  { id: '1080x1080_15s', w: 1080, h: 1080, ratio: '1x1', seconds: 15, stage: 'square', platforms: ['meta'], use: 'Meta feed video 1:1; Google Demand Gen later', maxBytes: 4096 * MB, minS: 1, maxS: 241 * 60 },
  { id: '1920x1080_30s', w: 1920, h: 1080, ratio: '16x9', seconds: 30, stage: 'wide', platforms: ['google', 'meta'], use: 'YouTube in-stream / Demand Gen later (upload to YouTube); Meta in-stream', maxBytes: 4096 * MB, minS: 1, maxS: 241 * 60 },
];

/**
 * H.264 High, 30 fps, yuv420p, faststart. The sound: the owner's choice of 2026-10-24 replaced the silent videos (with
 * burnt-in captions, PHASE7-PLAN.md:23) by a licensed music bed under the captions — ONE AAC track, 48 kHz stereo, mixed
 * by music.ts (two-pass loudnorm to −14 LUFS, true peak ≤ −1.5 dBTP) and muxed as the second input (render.ts `AUDIO`).
 */
export const FPS = 30;
export const X264 = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-maxrate', '10M', '-bufsize', '20M', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-g', '60', '-movflags', '+faststart', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact'];

/**
 * Safe zones of the 9:16 placements (the union of Meta Reels/Stories and TikTok's interface): no text, CTA or logo in
 * the top 270 px, the bottom 670 px, 64 px on the left and 140 px on the right (TikTok's buttons). Pictures may run
 * under them. The square and wide stages keep 48 px all round.
 */
export const SAFE = {
  tall: { top: 270, bottom: 670, left: 64, right: 140 },
  square: { top: 48, bottom: 48, left: 48, right: 48 },
  wide: { top: 48, bottom: 48, left: 64, right: 64 },
  story: { top: 270, bottom: 670, left: 64, right: 140 },
} as const;

/* ------------------------------------------------------------------------------------------------ pictures */

export type Device = 'browser' | 'phone' | 'paper';
export interface Cam { cx: number; cy: number; z: number }
export interface Rect { x: number; y: number; w: number; h: number }

export interface Pic {
  /** a showcase shot key (`feat.reminders.absences`) or a clip name (`clip:absence-send`) */
  src: string;
  view: 'desk' | 'phone';
  device: Device;
  cam?: Cam;
  /** a cut-out of the picture (the receipt without the page around it) */
  cut?: Rect;
  /** a red ring around a part of the picture */
  ring?: Rect;
  /** parts hidden under the picture's own flat background colour (never a change of what the product shows) */
  masks?: { x: number; y: number; w: number; h: number; color: string }[];
  /** the English picture's own camera / ring when mirroring the Arabic one is not right */
  en?: { cam?: Cam; ring?: Rect; cut?: Rect; src?: string };
}

export const SHOT_SIZE = { desk: { w: 2880, h: 1800 }, phone: { w: 1170, h: 2532 } } as const;
export const CLIP_SIZE = { desk: { w: 1280, h: 800 }, phone: { w: 592, h: 1280 } } as const;

/* ------------------------------------------------------------------------------------------------ the copy on the pictures */

export const COMMON = {
  cta: { ar: 'ابدأ تجربتك المجانية', en: 'Start your free trial' },
  assure: { ar: '14 يومًا مجانًا · دون بيانات دفع', en: '14 days free · No payment details' },
  url: 'ecms.tadreb.live',
  endTitle: { ar: 'جرّب ECMS Pro مجانًا 14 يومًا', en: 'Try ECMS Pro free for 14 days' },
  endSub: { ar: 'دون بيانات دفع · بالعربية والإنجليزية', en: 'No payment details · Arabic and English' },
  price: { ar: `الباقة الأساسية: ${PRICE.basic.month} ج.م شهريًا، شاملة الضريبة`, en: `Basic plan: EGP ${PRICE.basic.month} a month, VAT included` },
  tagline: { ar: 'إدارة المراكز التعليمية', en: 'Education center management' },
} satisfies Record<string, Bi | string>;

/**
 * Phase 10 (S7): «باقة التعلّم»'s price on its concept (the chip and the videos' end card, with the extra storage pack),
 * from the shared data (prices.ts).
 */
export const LEARN_PRICE = {
  chip: { ar: `باقة التعلّم: ${PRICE.learning.month} ج.م شهريًا، شاملة الضريبة`, en: `Learning plan: EGP ${PRICE.learning.month} a month, VAT included` },
  end: {
    ar: `باقة التعلّم: ${PRICE.learning.month} ج.م شهريًا، شاملة الضريبة\n${PACK.name.ar}: ${PRICE.pack.month} ج.م شهريًا`,
    en: `Learning plan: EGP ${PRICE.learning.month} a month, VAT included\n${PACK.name.en}: EGP ${PRICE.pack.month} a month`,
  },
} satisfies Record<string, Bi>;

export type ConceptId = 'wa' | 'attend' | 'fees' | 'site' | 'portal' | 'trial' | 'learn' | 'marks' | 'groups' | 'team' | 'chat' | 'allinone' | 'books'
  | 'accounting' | 'camera' | 'start';

export interface Concept {
  id: ConceptId;
  name: string;              // file names
  title: string;             // for the README
  /** the landing page path (UTM is added by the ad's URL, docs/campaigns/utm-urls.csv) */
  landing: string;
  theme: 'ink' | 'paper';
  headline: Bi;
  benefit: Bi;
  /** a sticker on the picture (the price) */
  chip?: Bi;
  /** the static picture: the main device and the one beside it */
  main: Pic;
  second: Pic;
}

export const CONCEPTS: Concept[] = [
  {
    id: 'wa', name: 'whatsapp', title: 'WhatsApp messages with delivered / read ticks', landing: '/p/whatsapp-messages', theme: 'ink',
    headline: { ar: 'رسائل أولياء الأمور من رقم مركزك', en: 'Parent messages from your center’s number' },
    benefit: { ar: 'الغياب والمستحقات والدرجات بضغطة واحدة، وتظهر حالة التسليم والقراءة.', en: 'Absences, fees and marks in one tap, with delivered and read ticks.' },
    main: { src: 'feat.reminders.absences', view: 'phone', device: 'phone', ring: { x: 556, y: 1952, w: 448, h: 80 }, en: { ring: { x: 164, y: 2009, w: 370, h: 80 } } },
    second: { src: 'feat.whatsapp-chat.thread-phone', view: 'phone', device: 'phone' },
  },
  {
    id: 'attend', name: 'attendance', title: 'Attendance with student cards and the self check-in device', landing: '/p/attendance-reception', theme: 'paper',
    headline: { ar: 'الحضور بمسح بطاقة الطالب', en: 'Attendance with a card scan' },
    benefit: { ar: 'كشف لكل حصة، وجهاز حضور ذاتي عند الباب، وبطاقات برمز QR.', en: 'A register for every session, self check-in at the door, and QR student cards.' },
    main: { src: 'feat.attendance.cards', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 900, z: 1.5 } },
    second: { src: 'feat.attendance.sheet', view: 'phone', device: 'phone' },
  },
  {
    id: 'fees', name: 'fees', title: 'Fees, installments and thermal receipts', landing: '/p/fees-receipts', theme: 'ink',
    headline: { ar: 'حصّل الرسوم واطبع الإيصال فورًا', en: 'Collect fees and print the receipt at once' },
    benefit: { ar: 'المستحق والأقساط والمتأخرات محسوبة لكل طالب، وإيصال حراري برمز QR.', en: 'Dues, installments and overdue amounts for every student, and a thermal receipt with a QR code.' },
    main: { src: 'feat.reception.card', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 900, z: 1.04 } },
    second: { src: 'feat.reception.receipt', view: 'desk', device: 'paper', cut: { x: 48, y: 45, w: 608, h: 1457 } },
  },
  {
    id: 'site', name: 'website', title: 'A website for the center', landing: '/p/center-website', theme: 'paper',
    headline: { ar: 'موقع لمركزك تحرره بنفسك', en: 'A website for your center, edited by you' },
    benefit: { ar: 'المجموعات ومواعيدها والمدرسون ونموذج تسجيل، مشمول في الباقة.', en: 'Courses, schedules, teachers and a sign-up form, included in the plan.' },
    main: { src: 'feat.center-website.public', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 900, z: 1.04 } },
    second: { src: 'feat.center-website.public', view: 'phone', device: 'phone' },
  },
  {
    // Phase 11: the portal's own feature page (it landed on the home page before it had videos)
    id: 'portal', name: 'portal', title: 'The student and guardian portal', landing: featureLanding('portal'), theme: 'paper',
    headline: { ar: 'بوابة لأولياء الأمور على الهاتف', en: 'A portal for parents, on their phone' },
    benefit: { ar: 'الحضور والدرجات والنتائج والمواعيد، يدخلها ولي الأمر برقم محموله.', en: 'Attendance, marks, results and the schedule, signed in with a mobile number.' },
    main: { src: 'feat.portal.student-phone', view: 'phone', device: 'phone' },
    second: { src: 'feat.marks.results-phone', view: 'phone', device: 'phone' },
  },
  {
    id: 'trial', name: 'trial', title: 'All in one system, 14 days free', landing: '/', theme: 'ink',
    headline: { ar: 'مركزك التعليمي في نظام واحد', en: 'Your whole center in one system' },
    benefit: { ar: 'الحضور والتحصيل والدرجات ورسائل واتساب، بالعربية والإنجليزية.', en: 'Attendance, fees, marks and WhatsApp messages, in Arabic and English.' },
    chip: COMMON.price,
    main: { src: 'feat.dashboard.home', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 900, z: 1.04 } },
    second: { src: 'feat.dashboard.home', view: 'phone', device: 'phone' },
  },
  // Phase 10 (S7): «التعلّم» of «باقة التعلّم» — the protected lecture with its moving watermark and a student's quiz;
  // the protection in the owner's approved P2 words only (docs/design/copy/learning/claims.md, docs/LEARNING.md §6)
  {
    id: 'learn', name: 'learning', title: 'Courses, quizzes and protected video (the Learning plan)', landing: '/p/learning-video', theme: 'ink',
    headline: { ar: 'مقررات وفيديو محمي لطلاب مركزك', en: 'Courses and protected video for your students' },
    benefit: { ar: 'فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو.', en: 'Encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video.' },
    chip: LEARN_PRICE.chip,
    main: { src: 'feat.learning.player', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 960, z: 1.45 } },
    second: { src: 'feat.learning.quiz-take', view: 'phone', device: 'phone' },
  },
  /*
   * Phase 11 (docs/PHASE11-PLAN.md «K»): five more concepts, each on its feature page (pages.ts reads the seed). Every
   * claim is the feature page's own (apps/api/src/cms/seed/pages/features.ts) or help 17's (groups). After W1's merge
   * (docs/CAMPAIGNS.md §3.3) the groups concept frames `feat.groups-schedules.*`, the all-in-one picture
   * `feat.dashboard.bell`, the team's phone `feat.students.profile`.
   */
  {
    id: 'marks', name: 'marks', title: 'Marks, exams and the results link', landing: featureLanding('marks'), theme: 'paper',
    headline: { ar: 'الدرجات والنتائج تصل إلى ولي الأمر', en: 'Marks and results that reach parents' },
    benefit: { ar: 'التسميع والواجب والاختبارات في كشف واحد، ورابط نتائج لكل طالب عبر واتساب.', en: 'Recitation, homework and exams in one register, and a results link for every student on WhatsApp.' },
    main: { src: 'feat.marks.scores', view: 'desk', device: 'browser', cam: { cx: 1250, cy: 900, z: 1.15 } },
    second: { src: 'feat.marks.results-phone', view: 'phone', device: 'phone' },
  },
  {
    id: 'groups', name: 'groups', title: 'Groups, schedules and master data', landing: featureLanding('groups-schedules'), theme: 'ink',
    headline: { ar: 'المجموعات ومواعيدها وحصصها', en: 'Groups, schedules and sessions' },
    benefit: { ar: 'أضف مواعيد المجموعة الأسبوعية، فتُنشأ حصصها تلقائيًا وتظهر في كشف الحضور.', en: 'Add a group’s weekly schedule, and its sessions are created for you, ready on the register.' },
    main: { src: 'feat.groups-schedules.group', view: 'desk', device: 'browser', cam: { cx: 1300, cy: 820, z: 1.2 } },
    second: { src: 'feat.groups-schedules.list', view: 'phone', device: 'phone' },
  },
  {
    id: 'team', name: 'team', title: 'Roles, permissions, Excel import and the center address', landing: featureLanding('roles'), theme: 'paper',
    headline: { ar: 'لكل مستخدم ما يحتاجه فقط', en: 'Every user gets just what they need' },
    benefit: { ar: 'أدوار وصلاحيات لكل شاشة، واستيراد من إكسل، على رابط مركزك الخاص.', en: 'Roles and permissions for every screen, Excel import, on your center’s own address.' },
    main: { src: 'feat.roles.roles', view: 'desk', device: 'browser', cam: { cx: 1150, cy: 900, z: 1.15 } },
    second: { src: 'feat.students.profile', view: 'phone', device: 'phone' },
  },
  {
    id: 'chat', name: 'chat', title: 'WhatsApp chats: every reply in one inbox', landing: featureLanding('whatsapp-chat'), theme: 'ink',
    headline: { ar: 'ردود أولياء الأمور في صندوق واحد', en: 'Parents’ replies in one inbox' },
    benefit: { ar: 'يرد فريقك برقم المركز، دون هواتف شخصية، ولا تظهر المحادثات للمدرسين.', en: 'Your team answers with the center’s number, with no personal phones, and teachers never see the chats.' },
    main: { src: 'feat.whatsapp-chat.inbox', view: 'desk', device: 'browser', cam: { cx: 1300, cy: 900, z: 1.1 } },
    second: { src: 'feat.whatsapp-chat.list-phone', view: 'phone', device: 'phone' },
  },
  {
    id: 'allinone', name: 'allinone', title: 'Every feature in one system, 14 days free', landing: '/', theme: 'ink',
    headline: { ar: 'من الحضور حتى رسالة ولي الأمر', en: 'From attendance to the parent’s message' },
    benefit: { ar: 'الحضور والتحصيل والدرجات وواتساب والموقع والبوابة، جرّبها كلها 14 يومًا مجانًا.', en: 'Attendance, fees, marks, WhatsApp, a website and a portal: try them all free for 14 days.' },
    chip: COMMON.price,
    main: { src: 'feat.dashboard.bell', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 900, z: 1.05 } },
    second: { src: 'feat.portal.home-phone', view: 'phone', device: 'phone' },
  },
  /*
   * 2026-10-29: «الكتب والمذكرات» (phase 1, docs/INVENTORY.md) → /p/books. Every claim is /features/books' own (the CMS
   * seed) and help 35–38's: nothing about shipping, the camera or a guardian notification. The pictures are the
   * showcase's feat.books.* (e2e/showcase/shots/books.ts): the reception screen's «الكتب» tab, the portal's «كتبي».
   */
  {
    id: 'books', name: 'books', title: 'Books and handouts: stock, sales and free copies at the reception', landing: '/p/books', theme: 'paper',
    headline: { ar: 'الكتب والمذكرات من شاشة الاستقبال', en: 'Books and handouts at your front desk' },
    benefit: { ar: 'بِع الكتب وسلّم النسخ المجانية بمسح بطاقة الطالب، والمخزون محسوب لكل صنف.', en: 'Sell books and hand over free copies with a card scan, with the stock kept for every item.' },
    main: { src: 'feat.books.pos', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 960, z: 1.06 } },
    second: { src: 'feat.books.portal', view: 'phone', device: 'phone' },
  },
  /*
   * 2026-10-29: three more concepts, each in both plans and in the free trial.
   *  - «الحسابات» (ACC-1, docs/ACCOUNTING.md, help 40–45) → /p/accounting: the ledger posted from every operation, the
   *    cash drawer shift at the reception, «إيرادات ومصروفات أخرى» with its printed vouchers, expenses with the daily
   *    limit per cashier and approval, treasuries, the reports (ACC-2 since 2026-10-30: supplier bills and payments, aging, the
   *    balance sheet, the period lock). Never: teacher settlements, VAT or tax filing, payroll, «replaces your accountant». No figure of the limit (the
   *    numbers rule of check.ts): «حد يومي». The pictures: the showcase's feat.accounting.* (scripts/showcase/accounting.ts).
   *  - «مسح بالكاميرا» (apps/web/src/app/shared/camera-scan, pos.page.ts, the `pos` scope's camera.*) → /features/reception:
   *    the student card's QR code or Code 128 barcode and the books' barcodes with the device's own camera (a phone, a
   *    tablet, a laptop's webcam), in the scan bar and the «الكتب» tab; switch cameras, the torch where there is one;
   *    over https in a current Chrome or Safari. The pictures: feat.reception.camera / camera-scan, feat.reception.card,
   *    feat.books.pos.
   *  - «الجولة الإرشادية» and «ابدأ مركزك خطوة بخطوة» (help 39, 01; the `dashboard` page's rows) → /features/dashboard: the
   *    welcome tour, each screen's tour the first time, «؟», the seven steps with «أرني كيف». The pictures: help 39's steps
   *    (the tours release, ~/ecms-wt/s-tour-int's showcase) and feat.dashboard.home.
   */
  {
    id: 'accounting', name: 'accounting', title: 'Accounting: the cash drawer shift, expenses with approval and the financial reports', landing: '/p/accounting', theme: 'ink',
    headline: { ar: 'حسابات مركزك تُسجَّل تلقائيًا', en: 'Your center’s accounts, posted for you' },
    benefit: { ar: 'وردية صندوق في الاستقبال، ومصروفات بحد يومي واعتماد، وقائمة الدخل في أي وقت.', en: 'A cash shift at the front desk, expenses with a daily limit and approval, and the income statement any time.' },
    main: { src: 'feat.accounting.income-statement', view: 'desk', device: 'browser', cam: { cx: 1200, cy: 1000, z: 1.25 } },
    second: { src: 'feat.accounting.cash-panel', view: 'phone', device: 'phone' },
  },
  {
    id: 'camera', name: 'camera', title: 'Scan with the camera: student cards and book barcodes without a scanner', landing: featureLanding('reception'), theme: 'paper',
    headline: { ar: 'امسح بطاقة الطالب بكاميرا جهازك', en: 'Scan student cards with your camera' },
    benefit: { ar: 'بطاقة الطالب ورموز الكتب الشريطية بكاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول، دون قارئ.', en: 'Student cards and book barcodes with a phone’s, a tablet’s or a laptop’s camera, with no scanner.' },
    main: { src: 'feat.reception.camera-scan', view: 'desk', device: 'browser', cam: { cx: 1440, cy: 900, z: 1.04 } },
    second: { src: 'feat.reception.camera-scan', view: 'phone', device: 'phone' },
  },
  {
    id: 'start', name: 'start', title: 'Guided tours and «Set up your center step by step»', landing: featureLanding('dashboard'), theme: 'ink',
    headline: { ar: 'ابدأ مركزك خطوة بخطوة', en: 'Set up your center step by step' },
    benefit: { ar: 'جولة إرشادية في كل شاشة، وسبع خطوات للبدء، وبجوار كل خطوة «أرني كيف».', en: 'A guided tour of every screen, seven steps to start, and “Show me how” beside each step.' },
    main: { src: 'help.guided-tours.step4', view: 'desk', device: 'browser', cam: { cx: 1300, cy: 840, z: 1.12 } },
    second: { src: 'help.guided-tours.step1', view: 'phone', device: 'phone' },
  },
];

/* ------------------------------------------------------------------------------------------------ the videos */

export interface Caption { at: number; to?: number; text: Bi }

export type Scene =
  | { kind: 'hook'; dur: number; title: Bi; sub?: Bi }
  /** `price`: the Basic plan's (COMMON.price), or a concept's own lines (`\n` between them) */
  | { kind: 'end'; dur: number; price?: boolean | Bi }
  | {
      kind: 'pic';
      dur: number;
      pic: Pic;
      /** for a clip: where it starts (s) and its speed */
      from?: number;
      rate?: number;
      /** the camera at the scene's start and end (eased); `pic.cam` when absent */
      cam?: [Cam, Cam];
      /** the ring shows from this second of the scene */
      ringAt?: number;
      caps: Caption[];
    };

export interface Cut {
  concept: ConceptId;
  seconds: 15 | 30;
  /** the languages this storyboard is for */
  langs: Lang[];
  scenes: Scene[];
}

const clip = (name: string, view: 'desk' | 'phone'): Pic => ({ src: `clip:${name}`, view, device: view === 'desk' ? 'browser' : 'phone' });
const shot = (key: string, view: 'desk' | 'phone', device: Device = view === 'desk' ? 'browser' : 'phone', extra: Partial<Pic> = {}): Pic => ({ src: key, view, device, ...extra });

/**
 * The self check-in clip runs on the real clock (docs/SHOWCASE.md §4): the capture's hour (late evening) shows in its
 * top bar and in the greeting's line. Both are hidden under the screen's own flat background (#f6f5f1): what remains
 * is the card prompt, the check mark and the name.
 */
export const KIOSK_MASKS: NonNullable<Pic['masks']> = [
  { x: 0, y: 20, w: 330, h: 92, color: '#f6f5f1' },
  { x: 0, y: 598, w: 1280, h: 120, color: '#f6f5f1' },
];

/** Arabic cuts: the real clips (Arabic UI). English cuts: the real English screenshots, moved by the camera. */
export const CUTS: Cut[] = [
  /* -------------------------------- WhatsApp */
  {
    concept: 'wa', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'ولي الأمر يعرف بالغياب في يومه', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: { ...clip('absence-send', 'desk'), ring: { x: 900, y: 556, w: 80, h: 42 } }, from: 0.9, ringAt: 7.3,
        cam: [{ cx: 600, cy: 420, z: 1.15 }, { cx: 740, cy: 520, z: 2.1 }],
        caps: [
          { at: 0, to: 3.6, text: { ar: 'سجّل الغائب في كشف الحصة', en: '' } },
          { at: 3.6, to: 6.6, text: { ar: 'فتُرسل الرسالة من رقم مركزك', en: '' } },
          { at: 6.6, text: { ar: 'وتظهر حالة التسليم والقراءة', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'wa', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'ولي الأمر يعرف بالغياب في يومه', en: '' }, sub: { ar: 'من رقم مركزك على واتساب', en: '' } },
      {
        kind: 'pic', dur: 9, pic: { ...clip('absence-send', 'desk'), ring: { x: 900, y: 556, w: 80, h: 42 } }, from: 0.5, ringAt: 7.8,
        cam: [{ cx: 600, cy: 420, z: 1.15 }, { cx: 740, cy: 520, z: 2.1 }],
        caps: [
          { at: 0, to: 4, text: { ar: 'سجّل الغائب في كشف الحصة', en: '' } },
          { at: 4, to: 7, text: { ar: 'فتُرسل الرسالة من رقم مركزك', en: '' } },
          { at: 7, text: { ar: 'وتظهر حالة التسليم والقراءة', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 5.5, pic: shot('feat.reminders.absences', 'desk', 'browser', { ring: { x: 352, y: 664, w: 316, h: 62 }, en: { ring: { x: 2280, y: 664, w: 256, h: 62 } } }), ringAt: 2.2,
        cam: [{ cx: 1500, cy: 900, z: 1.3 }, { cx: 1060, cy: 1000, z: 1.9 }],
        caps: [
          { at: 0, to: 2.6, text: { ar: 'رسائل الغياب والمستحقات بضغطة', en: '' } },
          { at: 2.6, text: { ar: 'تم التسليم، تمت القراءة', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 8.5, pic: clip('chat-reply', 'desk'), from: 0.3,
        cam: [{ cx: 640, cy: 420, z: 1.1 }, { cx: 470, cy: 470, z: 1.6 }],
        caps: [
          { at: 0, to: 4.2, text: { ar: 'ردود أولياء الأمور في «محادثات واتساب»', en: '' } },
          { at: 4.2, text: { ar: 'ويرد فريقك برقم المركز', en: '' } },
        ],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  {
    concept: 'wa', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'Parents hear about an absence the same day' } },
      {
        kind: 'pic', dur: 4.4, pic: shot('feat.reminders.absences', 'desk', 'browser', { ring: { x: 352, y: 664, w: 316, h: 62 }, en: { ring: { x: 2280, y: 664, w: 256, h: 62 } } }), ringAt: 2.0,
        cam: [{ cx: 1500, cy: 900, z: 1.3 }, { cx: 1060, cy: 1000, z: 1.9 }],
        caps: [{ at: 0, text: { ar: '', en: 'Absence messages from your center’s number' } }],
      },
      {
        kind: 'pic', dur: 4.2, pic: shot('feat.whatsapp-chat.thread-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.08 }],
        caps: [{ at: 0, text: { ar: '', en: 'Delivered and read ticks on every message' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'wa', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Parents hear about an absence the same day' }, sub: { ar: '', en: 'From your center’s own WhatsApp number' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.reminders.absences', 'desk', 'browser', { ring: { x: 352, y: 664, w: 316, h: 62 }, en: { ring: { x: 2280, y: 664, w: 256, h: 62 } } }), ringAt: 3.2,
        cam: [{ cx: 1500, cy: 900, z: 1.25 }, { cx: 1060, cy: 1000, z: 1.9 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Absence and fee messages in one tap' } },
          { at: 3, text: { ar: '', en: 'Delivered, then read' } },
        ],
      },
      {
        kind: 'pic', dur: 5.5, pic: shot('feat.whatsapp-business.ticks', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.1 }, { cx: 1300, cy: 900, z: 1.4 }],
        caps: [{ at: 0, text: { ar: '', en: 'Sent straight from the attendance register' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.whatsapp-chat.thread-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.08 }],
        caps: [{ at: 0, text: { ar: '', en: 'Parents reply to your center’s number' } }],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.whatsapp-chat.inbox', 'desk'),
        cam: [{ cx: 1180, cy: 900, z: 1.25 }, { cx: 1000, cy: 900, z: 1.6 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Every reply in one WhatsApp inbox' } },
          { at: 3, text: { ar: '', en: 'Your team answers with the center’s number' } },
        ],
      },
      { kind: 'end', dur: 5 },
    ],
  },
  /* -------------------------------- Attendance */
  {
    concept: 'attend', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'الحضور بمسح بطاقة الطالب', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: { ...clip('kiosk-scan', 'desk'), masks: KIOSK_MASKS }, from: 0.2,
        cam: [{ cx: 640, cy: 465, z: 1.72 }, { cx: 640, cy: 465, z: 1.85 }],
        caps: [
          { at: 0, to: 4.2, text: { ar: 'عند الباب، يمسح الطالب بطاقته', en: '' } },
          { at: 4.2, text: { ar: 'فيُسجَّل حضوره في حصته', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'attend', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'الحضور بمسح بطاقة الطالب', en: '' }, sub: { ar: 'عند الباب، وفي كشف كل حصة', en: '' } },
      {
        kind: 'pic', dur: 8, pic: { ...clip('kiosk-scan', 'desk'), masks: KIOSK_MASKS }, from: 0.2,
        cam: [{ cx: 640, cy: 465, z: 1.72 }, { cx: 640, cy: 465, z: 1.85 }],
        caps: [
          { at: 0, to: 4, text: { ar: 'جهاز حضور ذاتي عند الباب', en: '' } },
          { at: 4, text: { ar: 'يمسح الطالب بطاقته فيُسجَّل حضوره', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.attendance.cards', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.4 }, { cx: 1600, cy: 900, z: 2.0 }],
        caps: [{ at: 0, text: { ar: 'بطاقات بشعار مركزك ورمز QR', en: '' } }],
      },
      {
        kind: 'pic', dur: 7, pic: clip('dashboard', 'desk'), from: 0,
        cam: [{ cx: 640, cy: 400, z: 1.1 }, { cx: 520, cy: 480, z: 1.45 }],
        caps: [
          { at: 0, to: 3.2, text: { ar: 'من الرئيسية إلى الحصة الجارية', en: '' } },
          { at: 3.2, text: { ar: 'حاضر، متأخر، بعذر، غائب', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 3, pic: shot('feat.attendance.sheet', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'ومن الهاتف أيضًا', en: '' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Fees and receipts */
  {
    concept: 'fees', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'التحصيل وطباعة الإيصال من شاشة واحدة', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: clip('reception-collect', 'desk'), from: 1.2,
        cam: [{ cx: 640, cy: 400, z: 1.05 }, { cx: 560, cy: 470, z: 1.5 }],
        caps: [
          { at: 0, to: 4.4, text: { ar: 'امسح البطاقة فيظهر المستحق', en: '' } },
          { at: 4.4, text: { ar: 'ثم «تحصيل وطباعة»', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'fees', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'التحصيل وطباعة الإيصال من شاشة واحدة', en: '' }, sub: { ar: 'شاشة الاستقبال في ECMS Pro', en: '' } },
      {
        kind: 'pic', dur: 10, pic: clip('reception-collect', 'desk'), from: 0.3,
        cam: [{ cx: 640, cy: 400, z: 1.05 }, { cx: 560, cy: 470, z: 1.5 }],
        caps: [
          { at: 0, to: 4.5, text: { ar: 'امسح البطاقة فيظهر المستحق', en: '' } },
          { at: 4.5, text: { ar: 'ثم «تحصيل وطباعة»', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.reception.receipt', 'desk', 'paper', { cut: { x: 48, y: 45, w: 608, h: 1457 } }),
        caps: [{ at: 0, text: { ar: 'إيصال حراري مرقّم برمز QR', en: '' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.payments.student', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.25 }, { cx: 1250, cy: 1000, z: 1.6 }],
        caps: [{ at: 0, text: { ar: 'خطة دفع لكل طالب: شهري أو أقساط', en: '' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.payments.overdue', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.25 }, { cx: 1250, cy: 850, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'والمتأخرات أمامك دائمًا', en: '' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Website */
  {
    concept: 'site', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'موقع لمركزك، مشمول في الباقة', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: clip('website-publish', 'desk'), from: 0.3, rate: 1.35,
        cam: [{ cx: 640, cy: 400, z: 1.05 }, { cx: 600, cy: 380, z: 1.25 }],
        caps: [
          { at: 0, to: 4.4, text: { ar: 'عدّل صفحات موقعك بنفسك', en: '' } },
          { at: 4.4, text: { ar: 'ثم «نشر»، فيراه الزوار مباشرة', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'site', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'موقع لمركزك، مشمول في الباقة', en: '' }, sub: { ar: 'بالعربية والإنجليزية', en: '' } },
      {
        kind: 'pic', dur: 11.5, pic: clip('website-publish', 'desk'), from: 0.3,
        cam: [{ cx: 640, cy: 400, z: 1.05 }, { cx: 600, cy: 380, z: 1.25 }],
        caps: [
          { at: 0, to: 5.5, text: { ar: 'عدّل صفحات موقعك بنفسك', en: '' } },
          { at: 5.5, text: { ar: 'ثم «نشر»، فيراه الزوار مباشرة', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.center-website.public', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.04 }, { cx: 1440, cy: 1100, z: 1.2 }],
        caps: [{ at: 0, text: { ar: 'المجموعات ومواعيدها والمدرسون', en: '' } }],
      },
      {
        kind: 'pic', dur: 3.5, pic: shot('feat.center-website.public', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'ونموذج تسجيل يصل إليك', en: '' } }],
      },
      {
        kind: 'pic', dur: 3.5, pic: shot('feat.center-website.theme', 'desk'),
        cam: [{ cx: 1100, cy: 520, z: 1.7 }, { cx: 1000, cy: 520, z: 1.85 }],
        caps: [{ at: 0, text: { ar: 'أربعة تصميمات جاهزة', en: '' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- All in one / free trial */
  {
    concept: 'trial', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.2, title: { ar: 'مركزك التعليمي في نظام واحد', en: '' } },
      {
        kind: 'pic', dur: 4.8, pic: clip('dashboard', 'desk'), from: 0, rate: 1.4,
        cam: [{ cx: 640, cy: 400, z: 1.05 }, { cx: 600, cy: 420, z: 1.3 }],
        caps: [{ at: 0, text: { ar: 'الحضور والتحصيل والمتأخرات أمامك', en: '' } }],
      },
      {
        kind: 'pic', dur: 4.0, pic: clip('marks-results', 'phone'), from: 4.2, rate: 1.0,
        caps: [{ at: 0, text: { ar: 'والدرجات تصل إلى ولي الأمر', en: '' } }],
      },
      { kind: 'end', dur: 4, price: true },
    ],
  },
  {
    concept: 'trial', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'مركزك التعليمي في نظام واحد', en: '' }, sub: { ar: 'جرّبه مجانًا 14 يومًا', en: '' } },
      {
        kind: 'pic', dur: 6.8, pic: clip('dashboard', 'desk'), from: 0,
        cam: [{ cx: 640, cy: 400, z: 1.05 }, { cx: 600, cy: 420, z: 1.3 }],
        caps: [
          { at: 0, to: 3.4, text: { ar: 'صورة مركزك اليوم في نظرة واحدة', en: '' } },
          { at: 3.4, text: { ar: 'وكشف الحضور بضغطة', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 5.5, pic: clip('reception-collect', 'desk'), from: 4.6,
        cam: [{ cx: 600, cy: 450, z: 1.3 }, { cx: 560, cy: 470, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'التحصيل وطباعة الإيصال', en: '' } }],
      },
      {
        kind: 'pic', dur: 6, pic: clip('marks-results', 'phone'), from: 2.2,
        caps: [{ at: 0, text: { ar: 'الدرجات والنتائج لولي الأمر', en: '' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.portal.student-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'وبوابة لولي الأمر برقم محموله', en: '' } }],
      },
      { kind: 'end', dur: 5.2, price: true },
    ],
  },
  {
    concept: 'trial', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.2, title: { ar: '', en: 'Your whole center in one system' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.dashboard.home', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1250, cy: 800, z: 1.4 }],
        caps: [{ at: 0, text: { ar: '', en: 'Attendance, payments and overdue fees at a glance' } }],
      },
      {
        kind: 'pic', dur: 4.2, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Marks and results on the parent’s phone' } }],
      },
      { kind: 'end', dur: 4, price: true },
    ],
  },
  {
    concept: 'trial', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Your whole center in one system' }, sub: { ar: '', en: 'Try it free for 14 days' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.dashboard.home', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1250, cy: 800, z: 1.4 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Your center today at a glance' } },
          { at: 3, text: { ar: '', en: 'Collected this month and overdue fees' } },
        ],
      },
      {
        kind: 'pic', dur: 5.5, pic: shot('feat.reception.card', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1250, cy: 950, z: 1.35 }],
        caps: [{ at: 0, text: { ar: '', en: 'Scan a card, collect, print the receipt' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Marks and results for parents' } }],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.portal.student-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'And a portal they sign in to with their mobile' } }],
      },
      { kind: 'end', dur: 5, price: true },
    ],
  },
  /* -------------------------------- «التعلّم» (Phase 10, S7): the protected lecture, the course, a quiz, the student's courses */
  {
    concept: 'learn', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'دروس فيديو محمية لطلاب مركزك', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: clip('learn-player', 'phone'), from: 0.6,
        // the camera closes in on the player, so the moving watermark reads
        cam: [{ cx: 296, cy: 640, z: 1 }, { cx: 296, cy: 500, z: 1.55 }],
        caps: [
          { at: 0, to: 4.3, text: { ar: 'فيديوهات مشفّرة لا تعمل خارج حساب الطالب', en: '' } },
          { at: 4.3, text: { ar: 'وعلامة مائية متحركة تكشف من سرّب الفيديو', en: '' } },
        ],
      },
      { kind: 'end', dur: 4, price: LEARN_PRICE.end },
    ],
  },
  {
    concept: 'learn', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'مقررات واختبارات وفيديو محمي', en: '' }, sub: { ar: 'لطلاب مركزك، في بوابة المركز', en: '' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.learning.course', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1150, cy: 1000, z: 1.5 }],
        caps: [
          { at: 0, to: 3, text: { ar: 'مقرر بوحداته ودروسه', en: '' } },
          { at: 3, text: { ar: 'دروس نصية بمعادلات، وملفات PDF، واختبارات', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.learning.quiz-take', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'اختبارات إلكترونية بتصحيح تلقائي', en: '' } }],
      },
      {
        kind: 'pic', dur: 9, pic: clip('learn-player', 'phone'), from: 0.6,
        cam: [{ cx: 296, cy: 640, z: 1 }, { cx: 296, cy: 500, z: 1.55 }],
        caps: [
          { at: 0, to: 4.5, text: { ar: 'فيديوهات مشفّرة لا تعمل خارج حساب الطالب', en: '' } },
          { at: 4.5, text: { ar: 'وعلامة مائية متحركة تكشف من سرّب الفيديو', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 3, pic: shot('feat.learning.portal', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'ويتابع الطالب تقدّمه في كل مقرر', en: '' } }],
      },
      { kind: 'end', dur: 4.5, price: LEARN_PRICE.end },
    ],
  },
  /* ================================ Phase 11 (K): English for every concept, five new concepts, the portal's videos
   * Arabic cuts keep the real clips where one exists (Arabic UI); English cuts, and the cuts both languages share
   * (`langs: ['ar', 'en']`), move the camera over the real screenshots of each language (the clips are Arabic only). */
  /* -------------------------------- Attendance (English) */
  {
    concept: 'attend', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'Attendance with a card scan' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.attendance.kiosk', 'desk'),
        cam: [{ cx: 1440, cy: 820, z: 1.25 }, { cx: 1440, cy: 800, z: 1.5 }],
        caps: [{ at: 0, text: { ar: '', en: 'Students scan their card at the door' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.attendance.sheet', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Four statuses on every register' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'attend', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Attendance with a card scan' }, sub: { ar: '', en: 'At the door, and on every register' } },
      {
        kind: 'pic', dur: 7, pic: shot('feat.attendance.kiosk', 'desk'),
        cam: [{ cx: 1440, cy: 820, z: 1.2 }, { cx: 1440, cy: 800, z: 1.5 }],
        caps: [
          { at: 0, to: 3.5, text: { ar: '', en: 'A self check-in device at the door' } },
          { at: 3.5, text: { ar: '', en: 'Students scan their card to check in' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.attendance.cards', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.4 }, { cx: 1600, cy: 900, z: 2.0 }],
        caps: [{ at: 0, text: { ar: '', en: 'Cards with your logo and a QR code' } }],
      },
      {
        kind: 'pic', dur: 7, pic: shot('feat.attendance.day', 'desk'),
        cam: [{ cx: 1300, cy: 800, z: 1.15 }, { cx: 900, cy: 650, z: 1.6 }],
        caps: [
          { at: 0, to: 3.5, text: { ar: '', en: 'Today’s sessions at a glance' } },
          { at: 3.5, text: { ar: '', en: 'Present, late, excused, absent' } },
        ],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.attendance.sheet', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'On a phone too' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Fees and receipts (English) */
  {
    concept: 'fees', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'Collect fees and print the receipt' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.reception.card', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1250, cy: 950, z: 1.35 }],
        caps: [{ at: 0, text: { ar: '', en: 'Scan the card to see what is due' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.reception.receipt', 'desk', 'paper', { cut: { x: 48, y: 45, w: 608, h: 1457 }, en: { cut: { x: 46, y: 45, w: 610, h: 1490 } } }),
        caps: [{ at: 0, text: { ar: '', en: 'A numbered thermal receipt with a QR code' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'fees', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Collect fees and print the receipt' }, sub: { ar: '', en: 'The reception screen of ECMS Pro' } },
      {
        kind: 'pic', dur: 7, pic: shot('feat.reception.card', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1250, cy: 950, z: 1.4 }],
        caps: [
          { at: 0, to: 3.5, text: { ar: '', en: 'Scan the card to see what is due' } },
          { at: 3.5, text: { ar: '', en: 'Then “Collect & print”' } },
        ],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.reception.receipt', 'desk', 'paper', { cut: { x: 48, y: 45, w: 608, h: 1457 }, en: { cut: { x: 46, y: 45, w: 610, h: 1490 } } }),
        caps: [{ at: 0, text: { ar: '', en: 'A numbered thermal receipt with a QR code' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.payments.student', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.25 }, { cx: 1250, cy: 1000, z: 1.6 }],
        caps: [{ at: 0, text: { ar: '', en: 'A payment plan for every student' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.payments.overdue', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.25 }, { cx: 1250, cy: 850, z: 1.5 }],
        caps: [{ at: 0, text: { ar: '', en: 'Overdue amounts always in view' } }],
      },
      {
        kind: 'pic', dur: 3, pic: shot('feat.reception.summary', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.1 }, { cx: 1440, cy: 900, z: 1.25 }],
        caps: [{ at: 0, text: { ar: '', en: 'The day’s summary for every user' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Website (English) */
  {
    concept: 'site', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'A website for your center, included' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.center-website.editor', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1300, cy: 850, z: 1.3 }],
        caps: [{ at: 0, text: { ar: '', en: 'Edit your website’s pages yourself' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.center-website.public', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Publish, and visitors see it at once' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'site', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'A website for your center, included' }, sub: { ar: '', en: 'In Arabic and English' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.center-website.editor', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1300, cy: 850, z: 1.35 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Edit your website’s pages yourself' } },
          { at: 3, text: { ar: '', en: 'Then publish: visitors see it at once' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.center-website.public', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.04 }, { cx: 1440, cy: 1100, z: 1.2 }],
        caps: [{ at: 0, text: { ar: '', en: 'Groups, schedules and teachers' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.center-website.public', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'And a sign-up form that reaches you' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.center-website.theme', 'desk'),
        cam: [{ cx: 1100, cy: 520, z: 1.7 }, { cx: 1000, cy: 520, z: 1.85 }],
        caps: [{ at: 0, text: { ar: '', en: 'Four ready designs' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.center-website.inquiries', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1250, cy: 900, z: 1.35 }],
        caps: [{ at: 0, text: { ar: '', en: 'Inquiries in one place' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- «التعلّم» (English): the P2 words only (claims.md) */
  {
    concept: 'learn', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'Protected video lessons for your students' } },
      {
        kind: 'pic', dur: 8.6, pic: shot('feat.learning.player', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1000, z: 1.5 }],
        caps: [
          { at: 0, to: 4.3, text: { ar: '', en: 'Encrypted videos that do not play outside the student’s account' } },
          { at: 4.3, text: { ar: '', en: 'A moving watermark that reveals who leaked the video' } },
        ],
      },
      { kind: 'end', dur: 4, price: LEARN_PRICE.end },
    ],
  },
  {
    concept: 'learn', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Courses, quizzes and protected video' }, sub: { ar: '', en: 'For your students, in your center’s portal' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.learning.course', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1150, cy: 1000, z: 1.5 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'A course with its units and lessons' } },
          { at: 3, text: { ar: '', en: 'Text lessons with formulas, PDFs and quizzes' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.learning.quiz-take', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Online quizzes, graded automatically' } }],
      },
      {
        kind: 'pic', dur: 9, pic: shot('feat.learning.player', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1000, z: 1.5 }],
        caps: [
          { at: 0, to: 4.5, text: { ar: '', en: 'Encrypted videos that do not play outside the student’s account' } },
          { at: 4.5, text: { ar: '', en: 'A moving watermark that reveals who leaked the video' } },
        ],
      },
      {
        kind: 'pic', dur: 3, pic: shot('feat.learning.portal', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Students follow their progress in every course' } }],
      },
      { kind: 'end', dur: 4.5, price: LEARN_PRICE.end },
    ],
  },
  /* -------------------------------- The portal (Phase 11: its videos) */
  {
    concept: 'portal', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'بوابة لأولياء الأمور على الهاتف', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: clip('portal-signin', 'phone'), from: 0.6, rate: 1.3,
        caps: [
          { at: 0, to: 4.3, text: { ar: 'يدخل ولي الأمر برقم محموله', en: '' } },
          { at: 4.3, text: { ar: 'ويتابع الحضور والدرجات والمواعيد', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'portal', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'بوابة لأولياء الأمور على الهاتف', en: '' }, sub: { ar: 'برقم المحمول ورمز عبر واتساب', en: '' } },
      {
        kind: 'pic', dur: 10, pic: clip('portal-signin', 'phone'), from: 0.3, rate: 1.15,
        caps: [
          { at: 0, to: 3.4, text: { ar: 'يدخل ولي الأمر برقم محموله', en: '' } },
          { at: 3.4, to: 6.8, text: { ar: 'ورمز تحقق يصله عبر واتساب', en: '' } },
          { at: 6.8, text: { ar: 'فيرى أبناءه المرتبطين برقمه', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.portal.student-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'نسبة الحضور والحصة القادمة', en: '' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'والدرجات والنتائج بعد نشرها', en: '' } }],
      },
      {
        kind: 'pic', dur: 3.5, pic: shot('feat.portal.home-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'ويختار المركز ما يظهر فيها', en: '' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  {
    concept: 'portal', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'A portal for parents, on their phone' } },
      {
        kind: 'pic', dur: 4.4, pic: shot('help.portal.step4', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Parents sign in with their mobile number' } }],
      },
      {
        kind: 'pic', dur: 4.2, pic: shot('feat.portal.student-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Attendance, marks and the schedule' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'portal', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'A portal for parents, on their phone' }, sub: { ar: '', en: 'A mobile number and a WhatsApp code' } },
      {
        kind: 'pic', dur: 6, pic: shot('help.portal.step4', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1100, z: 1.2 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Parents sign in with their mobile number' } },
          { at: 3, text: { ar: '', en: 'And a code sent on WhatsApp' } },
        ],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.portal.home-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'They see only their own children' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.portal.student-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'The attendance rate and the next session' } }],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Marks and results, once published' } },
          { at: 3, text: { ar: '', en: 'Your center chooses what shows' } },
        ],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Marks, exams and the results link */
  {
    concept: 'marks', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'درجات طلابك تصل إلى ولي الأمر', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: clip('marks-results', 'phone'), from: 0, rate: 0.97,
        caps: [
          { at: 0, to: 4.3, text: { ar: 'سجّل التسميع والواجب في كشف الحصة', en: '' } },
          { at: 4.3, text: { ar: 'ورابط نتائج لكل طالب على هاتف ولي الأمر', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'marks', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'درجات طلابك تصل إلى ولي الأمر', en: '' }, sub: { ar: 'التسميع والواجب والاختبارات', en: '' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.marks.scores', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.15 }, { cx: 1250, cy: 1000, z: 1.6 }],
        caps: [
          { at: 0, to: 3, text: { ar: 'التسميع والواجب في كشف الحضور', en: '' } },
          { at: 3, text: { ar: 'وتقدير تلقائي لكل درجة', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.marks.exam-sheet', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.15 }, { cx: 1200, cy: 1000, z: 1.5 }],
        caps: [
          { at: 0, to: 3, text: { ar: 'اختبار واحد لمجموعات المدرس', en: '' } },
          { at: 3, text: { ar: 'ولا تظهر النتائج حتى تنشرها', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 8, pic: clip('marks-results', 'phone'), from: 0.2,
        caps: [
          { at: 0, to: 4, text: { ar: 'ومن الهاتف: الكشف بدرجاته', en: '' } },
          { at: 4, text: { ar: 'ورابط نتائج خاص لكل طالب', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 3, pic: shot('feat.marks.results-desk', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1440, cy: 1000, z: 1.3 }],
        caps: [{ at: 0, text: { ar: 'يصل إلى ولي الأمر عبر واتساب', en: '' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  {
    concept: 'marks', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'Marks that reach parents' } },
      {
        kind: 'pic', dur: 4.4, pic: shot('feat.marks.scores', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.2 }, { cx: 1250, cy: 1000, z: 1.6 }],
        caps: [{ at: 0, text: { ar: '', en: 'Recitation and homework on the register' } }],
      },
      {
        kind: 'pic', dur: 4.2, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'A results link for every student' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'marks', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Marks that reach parents' }, sub: { ar: '', en: 'Recitation, homework and exams' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.marks.scores', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.15 }, { cx: 1250, cy: 1000, z: 1.6 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Recitation and homework on the register' } },
          { at: 3, text: { ar: '', en: 'With an automatic rating' } },
        ],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.marks.exam-sheet', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.15 }, { cx: 1200, cy: 1000, z: 1.5 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'One exam for a teacher’s groups' } },
          { at: 3, text: { ar: '', en: 'Results stay hidden until you publish' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'A private results link for every student' } }],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.marks.results-desk', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1440, cy: 1000, z: 1.3 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Attendance, recitation, homework and exams' } },
          { at: 3, text: { ar: '', en: 'Sent to the parent on WhatsApp' } },
        ],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Groups, schedules, master data (W1's feat.groups-schedules.*) */
  {
    concept: 'groups', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'المجموعات ومواعيدها وحصصها', en: 'Groups, schedules and sessions' } },
      {
        kind: 'pic', dur: 4.4, pic: shot('feat.groups-schedules.group', 'desk'),
        cam: [{ cx: 1300, cy: 800, z: 1.15 }, { cx: 1250, cy: 1250, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'مواعيد أسبوعية لكل مجموعة', en: 'A weekly schedule for every group' } }],
      },
      {
        kind: 'pic', dur: 4.2, pic: shot('feat.groups-schedules.sessions', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1250, cy: 800, z: 1.45 }],
        caps: [{ at: 0, text: { ar: 'فتُنشأ حصصها تلقائيًا', en: 'Its sessions are created for you' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'groups', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'المجموعات ومواعيدها وحصصها', en: 'Groups, schedules and sessions' }, sub: { ar: 'من البيانات الأساسية حتى كشف الحضور', en: 'From master data to the register' } },
      {
        kind: 'pic', dur: 5.5, pic: shot('feat.groups-schedules.list', 'desk'),
        cam: [{ cx: 1300, cy: 700, z: 1.15 }, { cx: 1150, cy: 600, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'كل مجموعة بمادتها ومدرسها وصفها', en: 'Every group with its subject, teacher and grade' } }],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.groups-schedules.schedule', 'desk'),
        cam: [{ cx: 1300, cy: 850, z: 1.3 }, { cx: 1250, cy: 850, z: 1.75 }],
        caps: [
          { at: 0, to: 3, text: { ar: 'أضف المواعيد الأسبوعية', en: 'Add the weekly schedule' } },
          { at: 3, text: { ar: 'فتُنشأ الحصص تلقائيًا', en: 'Its sessions are created for you' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.groups-schedules.sessions', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1250, cy: 800, z: 1.45 }],
        caps: [{ at: 0, text: { ar: 'الحصص بتاريخها ووقتها', en: 'Sessions with their dates and times' } }],
      },
      {
        kind: 'pic', dur: 3.5, pic: shot('feat.attendance.day', 'desk'),
        cam: [{ cx: 1200, cy: 700, z: 1.3 }, { cx: 900, cy: 620, z: 1.6 }],
        caps: [{ at: 0, text: { ar: 'حصص اليوم في «تسجيل الحضور»', en: 'Today’s sessions under “Take attendance”' } }],
      },
      {
        kind: 'pic', dur: 3, pic: shot('feat.groups-schedules.teachers', 'desk'),
        cam: [{ cx: 1300, cy: 700, z: 1.2 }, { cx: 1250, cy: 650, z: 1.4 }],
        caps: [{ at: 0, text: { ar: 'والمدرسون والمواد والصفوف في «البيانات الأساسية»', en: 'Teachers, subjects and grades in the master data' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Roles, permissions, import, the center address */
  {
    concept: 'team', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'لكل مستخدم ما يحتاجه فقط', en: 'Every user gets just what they need' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.roles.roles', 'desk'),
        cam: [{ cx: 1150, cy: 900, z: 1.2 }, { cx: 800, cy: 1000, z: 1.75 }],
        caps: [{ at: 0, text: { ar: 'أدوار وصلاحيات لكل شاشة', en: 'Roles and permissions for every screen' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('help.import-students.step2', 'desk'),
        cam: [{ cx: 1300, cy: 950, z: 1.2 }, { cx: 1250, cy: 1050, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'واستيراد طلابك من ملف إكسل', en: 'And your students imported from Excel' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'team', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'لكل مستخدم ما يحتاجه فقط', en: 'Every user gets just what they need' }, sub: { ar: 'من المالك حتى جهاز الحضور الذاتي', en: 'From the owner to the self check-in device' } },
      {
        kind: 'pic', dur: 5, pic: shot('feat.roles.users', 'desk'),
        cam: [{ cx: 1100, cy: 900, z: 1.2 }, { cx: 900, cy: 900, z: 1.55 }],
        caps: [{ at: 0, text: { ar: 'حساب لكل موظف ولكل جهاز', en: 'An account for every user and device' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.roles.roles', 'desk'),
        cam: [{ cx: 1150, cy: 900, z: 1.2 }, { cx: 800, cy: 1000, z: 1.75 }],
        caps: [{ at: 0, text: { ar: 'العرض والإضافة والتعديل والحذف لكل شاشة', en: 'View, add, edit and delete, screen by screen' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.roles.teacher-view', 'desk'),
        cam: [{ cx: 1440, cy: 700, z: 1.3 }, { cx: 1440, cy: 650, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'والمدرس لا يرى المبالغ', en: 'Teachers never see the money' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('help.import-students.step2', 'desk'),
        cam: [{ cx: 1300, cy: 950, z: 1.2 }, { cx: 1250, cy: 1050, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'انقل بياناتك من إكسل وراجعها قبل الحفظ', en: 'Bring your data from Excel, review it first' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.center-address.domain', 'desk'),
        cam: [{ cx: 1300, cy: 800, z: 1.2 }, { cx: 1250, cy: 760, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'على رابط مركزك أو نطاقك الخاص', en: 'On your center’s address or your own domain' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- WhatsApp chats */
  {
    concept: 'chat', seconds: 15, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'ردود أولياء الأمور في صندوق واحد', en: '' } },
      {
        kind: 'pic', dur: 8.6, pic: clip('chat-reply', 'desk'), from: 0.3,
        cam: [{ cx: 640, cy: 420, z: 1.1 }, { cx: 470, cy: 470, z: 1.6 }],
        caps: [
          { at: 0, to: 4.3, text: { ar: 'تصل الردود على رقم مركزك', en: '' } },
          { at: 4.3, text: { ar: 'ويرد فريقك برقم المركز', en: '' } },
        ],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'chat', seconds: 30, langs: ['ar'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'ردود أولياء الأمور في صندوق واحد', en: '' }, sub: { ar: '«محادثات واتساب» داخل النظام', en: '' } },
      {
        kind: 'pic', dur: 9, pic: clip('chat-reply', 'desk'), from: 0,
        cam: [{ cx: 640, cy: 420, z: 1.1 }, { cx: 470, cy: 470, z: 1.6 }],
        caps: [
          { at: 0, to: 4.5, text: { ar: 'كل الردود في مكان واحد', en: '' } },
          { at: 4.5, text: { ar: 'ويرد فريقك برقم المركز', en: '' } },
        ],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.whatsapp-chat.absence-reply', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1100, cy: 900, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'ويظهر مع كل رقم الطالب المرتبط به', en: '' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.whatsapp-chat.list-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'أسند المحادثة إلى زميل ثم أغلقها', en: '' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.whatsapp-chat.thread-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: 'ولا تظهر المحادثات للمدرسين', en: '' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  {
    concept: 'chat', seconds: 15, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: '', en: 'Parents’ replies in one inbox' } },
      {
        kind: 'pic', dur: 4.4, pic: shot('feat.whatsapp-chat.inbox', 'desk'),
        cam: [{ cx: 1180, cy: 900, z: 1.25 }, { cx: 1000, cy: 900, z: 1.6 }],
        caps: [{ at: 0, text: { ar: '', en: 'Replies to your center’s number, in one place' } }],
      },
      {
        kind: 'pic', dur: 4.2, pic: shot('feat.whatsapp-chat.thread-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Your team answers with the center’s number' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'chat', seconds: 30, langs: ['en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: '', en: 'Parents’ replies in one inbox' }, sub: { ar: '', en: 'WhatsApp chats inside the system' } },
      {
        kind: 'pic', dur: 6, pic: shot('feat.whatsapp-chat.inbox', 'desk'),
        cam: [{ cx: 1180, cy: 900, z: 1.25 }, { cx: 1000, cy: 900, z: 1.6 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Every reply in one place' } },
          { at: 3, text: { ar: '', en: 'Your team answers with the center’s number' } },
        ],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.whatsapp-chat.absence-reply', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.15 }, { cx: 1100, cy: 900, z: 1.5 }],
        caps: [{ at: 0, text: { ar: '', en: 'With the student linked to each number' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.whatsapp-chat.list-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [{ at: 0, text: { ar: '', en: 'Assign a chat to a colleague, then close it' } }],
      },
      {
        kind: 'pic', dur: 6, pic: shot('feat.whatsapp-chat.thread-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.06 }],
        caps: [
          { at: 0, to: 3, text: { ar: '', en: 'Photos, documents and voice messages' } },
          { at: 3, text: { ar: '', en: 'Teachers never see the chats' } },
        ],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- Every feature, a montage (the Basic plan's price; «التعلّم» is not in it) */
  {
    concept: 'allinone', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2, title: { ar: 'من الحضور حتى رسالة ولي الأمر', en: 'From attendance to the parent’s message' } },
      {
        kind: 'pic', dur: 2.2, pic: shot('feat.attendance.cards', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.3 }, { cx: 1550, cy: 900, z: 1.6 }],
        caps: [{ at: 0, text: { ar: 'الحضور بالبطاقة', en: 'Card attendance' } }],
      },
      {
        kind: 'pic', dur: 2.2, pic: shot('feat.reception.card', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1300, cy: 950, z: 1.3 }],
        caps: [{ at: 0, text: { ar: 'التحصيل والإيصال', en: 'Fees and receipts' } }],
      },
      {
        kind: 'pic', dur: 2.2, pic: shot('feat.marks.results-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.05 }],
        caps: [{ at: 0, text: { ar: 'الدرجات والنتائج', en: 'Marks and results' } }],
      },
      {
        kind: 'pic', dur: 2.2, pic: shot('feat.whatsapp-chat.inbox', 'desk'),
        cam: [{ cx: 1180, cy: 900, z: 1.2 }, { cx: 1050, cy: 900, z: 1.45 }],
        caps: [{ at: 0, text: { ar: 'واتساب من رقم مركزك', en: 'WhatsApp from your number' } }],
      },
      { kind: 'end', dur: 4.2, price: true },
    ],
  },
  {
    concept: 'allinone', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'من الحضور حتى رسالة ولي الأمر', en: 'From attendance to the parent’s message' }, sub: { ar: 'كل المزايا 14 يومًا مجانًا', en: 'Every feature, 14 days free' } },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.attendance.cards', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.3 }, { cx: 1550, cy: 900, z: 1.6 }],
        caps: [{ at: 0, text: { ar: 'بطاقات الطلاب والحضور الذاتي', en: 'Student cards and self check-in' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.reception.card', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1300, cy: 950, z: 1.3 }],
        caps: [{ at: 0, text: { ar: 'التحصيل وطباعة الإيصال', en: 'Collect and print the receipt' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.payments.student', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.2 }, { cx: 1250, cy: 1000, z: 1.45 }],
        caps: [{ at: 0, text: { ar: 'خطط الدفع والأقساط', en: 'Payment plans and installments' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.marks.scores', 'desk'),
        cam: [{ cx: 1250, cy: 900, z: 1.15 }, { cx: 1250, cy: 1000, z: 1.4 }],
        caps: [{ at: 0, text: { ar: 'التسميع والواجب والاختبارات', en: 'Recitation, homework and exams' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.whatsapp-business.ticks', 'desk'),
        cam: [{ cx: 1300, cy: 900, z: 1.1 }, { cx: 1300, cy: 900, z: 1.35 }],
        caps: [{ at: 0, text: { ar: 'رسائل واتساب من رقم مركزك', en: 'WhatsApp from your center’s number' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.center-website.public', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.04 }, { cx: 1440, cy: 1000, z: 1.15 }],
        caps: [{ at: 0, text: { ar: 'موقع لمركزك', en: 'A website for your center' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.portal.student-phone', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.05 }],
        caps: [{ at: 0, text: { ar: 'بوابة لأولياء الأمور', en: 'A portal for parents' } }],
      },
      {
        kind: 'pic', dur: 2.8, pic: shot('feat.roles.roles', 'desk'),
        cam: [{ cx: 1150, cy: 900, z: 1.2 }, { cx: 950, cy: 950, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'الأدوار والصلاحيات', en: 'Roles and permissions' } }],
      },
      { kind: 'end', dur: 5.1, price: true },
    ],
  },
  /* -------------------------------- «الكتب والمذكرات» (2026-10-29): the showcase's feat.books.* in both languages */
  {
    concept: 'books', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'الكتب والمذكرات من شاشة الاستقبال', en: 'Books and handouts at your front desk' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.books.pos', 'desk'),
        cam: [{ cx: 1440, cy: 960, z: 1.1 }, { cx: 1440, cy: 1050, z: 1.35 }],
        caps: [{ at: 0, text: { ar: 'امسح بطاقة الطالب فتظهر نسخه المجانية', en: 'Scan the card: their free copies show' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.books.items', 'desk'),
        cam: [{ cx: 1300, cy: 700, z: 1.15 }, { cx: 1300, cy: 650, z: 1.4 }],
        caps: [{ at: 0, text: { ar: 'والمخزون محسوب لكل صنف', en: 'And the stock is kept for every item' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'books', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'الكتب والمذكرات من شاشة الاستقبال', en: 'Books and handouts at your front desk' }, sub: { ar: 'من المخزن إلى يد الطالب', en: 'From the shelf to the student’s hands' } },
      {
        kind: 'pic', dur: 5, pic: shot('feat.books.items', 'desk'),
        cam: [{ cx: 1300, cy: 700, z: 1.15 }, { cx: 1300, cy: 650, z: 1.45 }],
        caps: [{ at: 0, text: { ar: 'أصناف برموزها الشريطية', en: 'Items with their barcodes' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.books.labels', 'desk'),
        cam: [{ cx: 1440, cy: 1000, z: 1.15 }, { cx: 1440, cy: 1100, z: 1.4 }],
        caps: [{ at: 0, text: { ar: 'وملصقات تطبعها بنفسك', en: 'And labels you print yourself' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.books.receive', 'desk'),
        cam: [{ cx: 1300, cy: 800, z: 1.15 }, { cx: 1300, cy: 750, z: 1.4 }],
        caps: [{ at: 0, text: { ar: 'استلام البضاعة بتكلفتها', en: 'Receive goods with their cost' } }],
      },
      {
        kind: 'pic', dur: 5.5, pic: shot('feat.books.pos', 'desk'),
        cam: [{ cx: 1440, cy: 960, z: 1.1 }, { cx: 1440, cy: 1050, z: 1.35 }],
        caps: [
          { at: 0, to: 3, text: { ar: 'النسخ المجانية والبيع من شاشة الاستقبال', en: 'Free copies and sales at the front desk' } },
          { at: 3, text: { ar: 'ثم «تحصيل وطباعة»', en: 'Then “Collect and print”' } },
        ],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.books.reports', 'desk'),
        cam: [{ cx: 1300, cy: 800, z: 1.15 }, { cx: 1300, cy: 750, z: 1.4 }],
        caps: [{ at: 0, text: { ar: 'وتقارير المخزون والمبيعات', en: 'And stock and sales reports' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- «الحسابات» (2026-10-29): the showcase's feat.accounting.* in both languages (the
   * «إغلاق وردية الصندوق» shot counts 0 in the drawer, a 1,350 shortfall: left out of the ads) */
  {
    concept: 'accounting', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'حسابات مركزك تُسجَّل تلقائيًا', en: 'Your center’s accounts, posted for you' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.accounting.pos-shift', 'desk'),
        cam: [{ cx: 1440, cy: 760, z: 1.15 }, { cx: 1700, cy: 700, z: 1.7 }],
        caps: [{ at: 0, text: { ar: 'وردية صندوق لكل موظف استقبال', en: 'A cash shift for every front-desk user' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.accounting.dashboard', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1500, cy: 650, z: 1.7 }],
        caps: [{ at: 0, text: { ar: 'وصافي ربح الشهر على الصفحة الرئيسية', en: 'And this month’s net profit on your home page' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'accounting', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'حسابات مركزك تُسجَّل تلقائيًا', en: 'Your center’s accounts, posted for you' }, sub: { ar: 'من شاشة الاستقبال إلى قائمة الدخل', en: 'From the front desk to the income statement' } },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.accounting.pos-shift', 'desk'),
        cam: [{ cx: 1440, cy: 760, z: 1.15 }, { cx: 1700, cy: 700, z: 1.7 }],
        caps: [{ at: 0, text: { ar: 'وردية الصندوق وتقريرها في الاستقبال', en: 'The cash shift and its report at the desk' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.accounting.cash-panel', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.3 }, { cx: 1440, cy: 1150, z: 1.75 }],
        caps: [
          { at: 0, to: 2.5, text: { ar: '«إيرادات ومصروفات أخرى» بإذن مطبوع', en: '“Other income and expenses”, with a voucher' } },
          { at: 2.5, text: { ar: 'وما يتجاوز الحد اليومي ينتظر الاعتماد', en: 'Over the daily limit, it waits for approval' } },
        ],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.accounting.expenses', 'desk'),
        cam: [{ cx: 1180, cy: 900, z: 1.2 }, { cx: 1180, cy: 560, z: 1.6 }],
        caps: [{ at: 0, text: { ar: 'وكل مصروف ببنده وحالته', en: 'Every expense with its category and status' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.accounting.income-statement', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.04 }, { cx: 1180, cy: 1000, z: 1.3 }],
        caps: [{ at: 0, text: { ar: 'قائمة الدخل مقارنةً بالشهر السابق', en: 'The income statement against last month' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.accounting.dashboard', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1500, cy: 650, z: 1.7 }],
        caps: [{ at: 0, text: { ar: 'وصافي ربح الشهر والنقدية في الخزائن', en: 'And this month’s net profit and the cash on hand' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- «مسح بالكاميرا» (2026-10-29): the reception screen's camera, both languages */
  {
    concept: 'camera', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'لا يوجد قارئ؟ امسح بالكاميرا', en: 'No scanner? Scan with the camera' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('feat.reception.camera', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 2100, cy: 500, z: 2 }],
        caps: [{ at: 0, text: { ar: 'اضغط «مسح بالكاميرا» في شاشة الاستقبال', en: 'Press “Scan with camera” at the front desk' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('feat.reception.camera-scan', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.08 }],
        caps: [{ at: 0, text: { ar: 'ووجّه الكاميرا إلى بطاقة الطالب', en: 'And point it at the student’s card' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'camera', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'لا يوجد قارئ؟ امسح بالكاميرا', en: 'No scanner? Scan with the camera' }, sub: { ar: 'بالهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول', en: 'On a phone, a tablet or a laptop' } },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.reception.camera', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 2100, cy: 500, z: 2 }],
        caps: [{ at: 0, text: { ar: '«مسح بالكاميرا» في شاشة الاستقبال', en: '“Scan with camera” on the reception screen' } }],
      },
      {
        kind: 'pic', dur: 5, pic: shot('feat.reception.camera-scan', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1440, cy: 850, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'رمز QR أو الرمز الشريطي على البطاقة', en: 'The card’s QR code or its barcode' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.reception.camera-scan', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.08 }],
        caps: [{ at: 0, text: { ar: 'وبكاميرا الهاتف أو الجهاز اللوحي', en: 'With a phone’s or a tablet’s camera too' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.reception.card', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.04 }, { cx: 1440, cy: 900, z: 1.25 }],
        caps: [{ at: 0, text: { ar: 'ثم التحصيل والحضور من بطاقة الطالب', en: 'Then collect and check in from the card' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('feat.books.pos', 'desk'),
        cam: [{ cx: 1440, cy: 960, z: 1.1 }, { cx: 1440, cy: 1050, z: 1.35 }],
        caps: [{ at: 0, text: { ar: 'ورموز الكتب الشريطية في تبويب «الكتب»', en: 'And book barcodes in the “Books” tab' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
  /* -------------------------------- «ابدأ مركزك خطوة بخطوة» (2026-10-29): help 39's steps in both languages */
  {
    concept: 'start', seconds: 15, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.4, title: { ar: 'ابدأ مركزك خطوة بخطوة', en: 'Set up your center step by step' } },
      {
        kind: 'pic', dur: 4.6, pic: shot('help.guided-tours.step4', 'desk'),
        cam: [{ cx: 1300, cy: 840, z: 1.12 }, { cx: 1200, cy: 800, z: 1.28 }],
        caps: [{ at: 0, text: { ar: 'سبع خطوات على الصفحة الرئيسية', en: 'Seven steps on your home page' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('help.guided-tours.step5', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1100, cy: 1130, z: 1.35 }],
        caps: [{ at: 0, text: { ar: 'و«أرني كيف» ترشدك وأنت تنفذ', en: 'And “Show me how” guides you through' } }],
      },
      { kind: 'end', dur: 4 },
    ],
  },
  {
    concept: 'start', seconds: 30, langs: ['ar', 'en'], scenes: [
      { kind: 'hook', dur: 2.5, title: { ar: 'ابدأ مركزك خطوة بخطوة', en: 'Set up your center step by step' }, sub: { ar: 'جولة إرشادية في كل شاشة', en: 'A guided tour of every screen' } },
      {
        kind: 'pic', dur: 4.5, pic: shot('help.guided-tours.step1', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1440, cy: 900, z: 1.6 }],
        caps: [{ at: 0, text: { ar: '«الجولة الترحيبية» عند أول دخول', en: 'The “Welcome tour” at your first sign-in' } }],
      },
      {
        kind: 'pic', dur: 4, pic: shot('help.guided-tours.step2', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1300, cy: 650, z: 1.5 }],
        caps: [{ at: 0, text: { ar: 'وجولة قصيرة في كل شاشة أول مرة', en: 'And a short tour of each new screen' } }],
      },
      {
        kind: 'pic', dur: 5.5, pic: shot('help.guided-tours.step4', 'desk'),
        cam: [{ cx: 1300, cy: 840, z: 1.12 }, { cx: 1200, cy: 800, z: 1.28 }],
        caps: [
          { at: 0, to: 2.8, text: { ar: 'سبع خطوات لتجهيز مركزك', en: 'Seven steps to set up your center' } },
          { at: 2.8, text: { ar: 'والتقدم يُحدَّث تلقائيًا', en: 'Progress updates on its own' } },
        ],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('help.guided-tours.step5', 'desk'),
        cam: [{ cx: 1440, cy: 900, z: 1.05 }, { cx: 1100, cy: 1130, z: 1.35 }],
        caps: [{ at: 0, text: { ar: '«أرني كيف» ترشدك وأنت تنفذ بنفسك', en: '“Show me how” guides you as you do it' } }],
      },
      {
        kind: 'pic', dur: 4.5, pic: shot('help.guided-tours.step6', 'phone'),
        cam: [{ cx: 585, cy: 1266, z: 1 }, { cx: 585, cy: 1266, z: 1.08 }],
        caps: [{ at: 0, text: { ar: 'وللبوابة جولاتها على هاتف ولي الأمر', en: 'And the portal has tours of its own' } }],
      },
      { kind: 'end', dur: 4.5 },
    ],
  },
];

export function cutFor(concept: ConceptId, seconds: 15 | 30, lang: Lang): Cut | undefined {
  return CUTS.find((c) => c.concept === concept && c.seconds === seconds && c.langs.includes(lang));
}

export function conceptOf(id: ConceptId): Concept {
  const c = CONCEPTS.find((x) => x.id === id);
  if (!c) throw new Error(`unknown concept ${id}`);
  return c;
}

/**
 * The concepts that have videos in a language: every concept a storyboard exists for. Phase 11: every concept has its
 * Arabic AND English videos (the owner's «EN for the top 2» of Phase 7 grew to all of them); check.ts
 * `storyboardProblems` holds every concept to a 15 s and a 30 s cut in both languages.
 */
export function videoConcepts(lang: Lang): ConceptId[] {
  return CONCEPTS.map((c) => c.id).filter((id) => CUTS.some((c) => c.concept === id && c.langs.includes(lang)));
}

/** File names: `<concept>_<lang>_<WxH>.png`, `<concept>_<lang>_<WxH>_<n>s.mp4`. */
export const staticName = (c: Concept, lang: Lang, f: StaticFormat) => `${c.name}_${lang}_${f.id}.png`;
export const videoName = (c: Concept, lang: Lang, f: VideoFormat) => `${c.name}_${lang}_${f.id}.mp4`;
