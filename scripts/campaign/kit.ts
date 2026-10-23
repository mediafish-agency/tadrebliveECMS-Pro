/**
 * The campaign kit's creative data (docs/CAMPAIGNS.md, docs/PHASE7-PLAN.md §F): the formats and their platform specs,
 * the six concepts with their on-image text (Egyptian MSA, docs/ARABIC-STYLE.md, + English), the real screenshots each
 * one frames, and the video storyboards cut from the real clips of the showcase (docs/SHOWCASE.md).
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
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACK, PRICE } from './prices.js';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = resolve(ROOT, '.tmp/campaign');
export const KIT = resolve(OUT, 'kit');
export const WORK = resolve(OUT, 'work');

/**
 * The showcase's output (P7-D): `<repo>/.tmp/showcase` when it was run here, then the showcase worktree's (or
 * SHOWCASE_DIR first). Phase 10 (S6/S7): a showcase run of a few new shots (scripts/showcase/prepare.ts --merge) holds
 * only those, so a picture or a clip is looked up in each directory in turn, the first one that has it winning: this
 * run's new and refreshed shots, then the base generation's.
 */
export function showcaseDirs(): string[] {
  const candidates = [process.env.SHOWCASE_DIR, resolve(ROOT, '.tmp/showcase'), resolve(homedir(), 'ecms-wt/s-p7d/.tmp/showcase')];
  const found = [...new Set(candidates.filter((c): c is string => !!c && existsSync(resolve(c, 'shots')) && existsSync(resolve(c, 'clips'))))];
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

/** H.264 High, 30 fps, yuv420p, no audio track (owner: silent with burnt-in captions), faststart. */
export const FPS = 30;
export const X264 = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-maxrate', '10M', '-bufsize', '20M', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-g', '60', '-movflags', '+faststart', '-an', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact'];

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

export type ConceptId = 'wa' | 'attend' | 'fees' | 'site' | 'portal' | 'trial' | 'learn';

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
    id: 'portal', name: 'portal', title: 'The student and guardian portal', landing: '/', theme: 'paper',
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
const KIOSK_MASKS: NonNullable<Pic['masks']> = [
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
];

/** The two concepts with English videos (owner: «EN for the top 2»). */
export const EN_VIDEO_CONCEPTS: ConceptId[] = ['wa', 'trial'];

export function cutFor(concept: ConceptId, seconds: 15 | 30, lang: Lang): Cut | undefined {
  return CUTS.find((c) => c.concept === concept && c.seconds === seconds && c.langs.includes(lang));
}

export function conceptOf(id: ConceptId): Concept {
  const c = CONCEPTS.find((x) => x.id === id);
  if (!c) throw new Error(`unknown concept ${id}`);
  return c;
}

/** The concepts that have videos: every concept a storyboard exists for. */
export function videoConcepts(lang: Lang): ConceptId[] {
  return [...new Set(CUTS.filter((c) => c.langs.includes(lang)).map((c) => c.concept))];
}

/** File names: `<concept>_<lang>_<WxH>.png`, `<concept>_<lang>_<WxH>_<n>s.mp4`. */
export const staticName = (c: Concept, lang: Lang, f: StaticFormat) => `${c.name}_${lang}_${f.id}.png`;
export const videoName = (c: Concept, lang: Lang, f: VideoFormat) => `${c.name}_${lang}_${f.id}.mp4`;
