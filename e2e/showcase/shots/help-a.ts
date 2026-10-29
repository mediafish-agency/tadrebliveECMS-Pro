/**
 * The numbered steps of the «how to set up …» help articles 01–10 (docs/design/copy/help/*.md, cms/seed/content/help.ts
 * slugs). Keys `help.<slug>.step<n>`; the step's number is the one drawn on the red ring.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { request as pwRequest } from '@playwright/test';
import { ImportWizard } from '../../helpers/importer.js';
import { A, DESK, block, button, reveal, scrollTo, studentCode, tab, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { FAKES, OUT, PLATFORM_URL } from '../lib/world.js';
import { hostUrl } from '../lib/stage.js';
import { posCard } from './features.js';

/* ------------------------------------------------------------------ helpers of these articles */

const VIEW_NO: Record<string, number> = { 'ar-desk': 1, 'en-desk': 2, 'ar-phone': 3, 'en-phone': 4 };

/** The signup's first step, filled (a mobile of its own per view and step: 0100000 40<view><step>). */
async function signupDetails(k: ShotKit, n = 1): Promise<string> {
  const phone = `010000040${VIEW_NO[k.view]}${n}`;
  await k.tid('signup-owner-name').fill(k.t('محمد عبد الرحيم', 'Mohamed Abdelrahim'));
  await k.tid('signup-phone').fill(phone);
  await k.tid('signup-terms').check();
  await k.tid('signup-privacy').check();
  await k.page.locator('input:focus').blur().catch(() => undefined);
  return phone;
}

/** The OTP the API sent to `phone` (OTP_DELIVERY=log posts every code to the fake Odoo's /__otp). */
async function otpOf(phone: string, since: number): Promise<string> {
  const e164 = `+20${phone.slice(1)}`;
  const ctx = await pwRequest.newContext();
  try {
    for (let i = 0; i < 60; i++) {
      const all = (await (await ctx.get(`${FAKES.odoo}/__otp`)).json()) as { at: string; phone: string; code: string }[];
      const hit = all.filter((o) => o.phone === e164 && Date.parse(o.at) >= since - 2000).at(-1);
      if (hit) return hit.code;
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    await ctx.dispose();
  }
  throw new Error(`no OTP for ${phone}`);
}

/** Steps 1 → 2 of the signup: details sent, the code screen. */
async function signupToOtp(k: ShotKit, n: number): Promise<string> {
  const phone = await signupDetails(k, n);
  const since = Date.now();
  await k.tid('signup-start').click();
  await k.tid('signup-otp').waitFor({ timeout: 30_000 });
  await k.settle();
  return otpOf(phone, since);
}

/** A small, fictitious students workbook for the import wizard (its own rows per view: no duplicate on a rerun). */
async function studentsXlsx(k: ShotKit): Promise<string> {
  const n = VIEW_NO[k.view]!;
  const rows: [string, string, string, string][] = [
    ['ريم أحمد الشافعي', 'الصف الثالث الإعدادي', '010000060', 'مدرسة الحرية للغات'],
    ['أنس محمود السيد', 'الصف الثالث الإعدادي', '010000061', 'مدرسة الشهيد أحمد حمدي الإعدادية'],
    ['ملك وائل فرج', 'الصف الأول الثانوي', '010000062', 'مدرسة السعيدية الثانوية'],
    ['زياد هاني منصور', 'الصف الأول الثانوي', '010000063', 'مدرسة السعيدية الثانوية'],
    ['هنا شريف عثمان', 'الصف الثاني الثانوي', '010000064', 'مدرسة الأورمان التجريبية'],
    ['عمر طارق البنا', 'الصف الثاني الثانوي', '010000065', 'مدرسة النصر الثانوية'],
    ['سلمى أيمن حجازي', 'الصف الثالث الثانوي', '010000066', 'مدرسة الإبراهيمية الثانوية'],
    ['يوسف عادل زكي', 'الصف الثالث الثانوي', '010000067', 'مدرسة النصر الثانوية'],
  ];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('الطلاب', { views: [{ rightToLeft: true }] });
  ws.addRow(['اسم الطالب', 'الصف الدراسي', 'رقم محمول ولي الأمر', 'المدرسة']);
  for (const [name, grade, phone, school] of rows) ws.addRow([name, grade, `${phone}${n}${String(rows.length).padStart(1, '0')}`.slice(0, 11), school]);
  const dir = resolve(OUT, 'fixtures');
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `students-${k.view}.xlsx`);
  await wb.xlsx.writeFile(file);
  return file;
}

async function importTo(k: ShotKit, stop: 'upload' | 'map' | 'review' | 'done'): Promise<void> {
  const w = new ImportWizard(k.page, hostUrl('trial'), 'student');
  await w.open();
  await k.settle();
  if (stop === 'upload') return;
  await w.upload(await studentsXlsx(k));
  await k.settle();
  if (stop === 'map') return;
  await w.validate();
  await k.settle();
  if (stop === 'review') return;
  await w.commit();
  await k.settle();
}

/** The reception screen after the payment of `studentId` (the view's own student: the collection is real). */
async function posCollect(k: ShotKit, upTo: 'amount' | 'method' | 'done'): Promise<void> {
  await posCard(k, k.actor('collect'));
  await k.tid('pos-quick-0').click();
  await k.settle();
  if (upTo === 'amount') return;
  await k.tid('pos-method-cash').click();
  await k.settle();
  if (upTo === 'method') return;
  await k.tid('pos-collect').click();
  await k.tid('pos-collected').waitFor({ timeout: 30_000 });
  await k.settle();
}

/* ------------------------------------------------------------------ the steps */

export const HELP_SHOTS_A: Shot[] = [
  /* ================= 01 create-your-center «إنشاء حسابك وتجهيز مركزك» */
  {
    key: 'help.create-your-center.step1', role: 'public', host: 'platform', path: '/signup', views: DESK, wait: tid('signup-owner-name'),
    prepare: async (k) => { await signupDetails(k); },
    highlights: [{ target: tid('signup-start'), step: 1 }],
    alt: { ar: 'إنشاء حساب المركز: الاسم ورقم المحمول والموافقة على الشروط، ثم «إرسال رمز التأكيد»', en: 'Creating the center’s account: name, mobile number and accepting the terms, then Send confirmation code' },
  },
  {
    key: 'help.create-your-center.step2', role: 'public', host: 'platform', path: '/signup', views: DESK, wait: tid('signup-owner-name'),
    prepare: async (k) => { const code = await signupToOtp(k, 2); await k.tid('signup-otp').fill(code.slice(0, 5)); await k.settle(); },
    highlights: [{ target: tid('signup-otp'), step: 2 }],
    alt: { ar: 'إدخال الرمز المكوّن من 6 أرقام الذي وصل في رسالة نصية', en: 'Typing the 6-digit code that arrived by text message' },
  },
  {
    key: 'help.create-your-center.step3', role: 'public', host: 'platform', path: '/signup', views: DESK, wait: tid('signup-owner-name'),
    prepare: async (k) => {
      const code = await signupToOtp(k, 3);
      await k.tid('signup-otp').fill(code);
      await k.tid('signup-center-name-ar').waitFor({ timeout: 30_000 });
      await k.tid('signup-center-name-ar').fill('مركز الأمل التعليمي');
      await k.tid('signup-center-name-en').fill('Al-Amal Learning Center').catch(() => undefined);
      await k.tid('signup-slug').fill(`alamal${VIEW_NO[k.view]}`);
      await k.tid('signup-slug-status').waitFor();
      await k.settle();
    },
    highlights: [{ target: tid('signup-slug'), step: 3 }],
    alt: { ar: 'بيانات المركز: الاسم والرابط الخاص به على ecms.tadreb.live', en: 'The center’s details: its name and its own address on ecms.tadreb.live' },
  },
  {
    key: 'help.create-your-center.step4', role: 'trial-owner', path: '/', views: DESK, wait: tid('onboarding-card'),
    highlights: [{ target: tid('onboarding-card'), step: 4 }],
    // re-shot with the guided tours (tour-int): seven steps, «أرني كيف» beside each step left
    alt: { ar: '«ابدأ مركزك خطوة بخطوة» على الصفحة الرئيسية لمركز جديد: سبع خطوات، و«أرني كيف» بجوار كل خطوة باقية', en: 'Set up your center step by step on a new center’s home page: seven steps, and Show me how beside each step left' },
  },
  {
    key: 'help.create-your-center.step5', role: 'owner', path: A('/settings/center/identity'), views: DESK, wait: tid('settings-save'),
    highlights: [{ target: '#logo-label', step: 5, pad: 10 }],
    alt: { ar: '«إعدادات المركز» ← «الهوية»: اسم المركز وشعاره الذي يظهر على الإيصالات والبطاقات', en: 'Center settings → Identity: the center’s name and the logo printed on receipts and cards' },
  },
  {
    key: 'help.create-your-center.step6', role: 'owner', path: A('/m/group'), views: DESK, wait: tid('list-table'),
    highlights: [{ target: tid('cp-new'), step: 6 }],
    alt: { ar: 'المجموعات: «جديد» لإضافة مجموعة بمادتها ومدرسها ومواعيدها', en: 'Groups: New adds a group with its subject, teacher and schedule' },
  },

  /* ================= 02 import-students «استيراد الطلاب من ملف إكسل» (on the trial twin: an import adds students) */
  {
    key: 'help.import-students.step1', role: 'trial-owner', path: '/m/student/import', views: DESK, wait: tid('import-file'),
    highlights: [{ target: tid('import-file'), step: 1 }],
    alt: { ar: 'معالج الاستيراد: رفع ملف إكسل، أو تنزيل نموذج جاهز أولًا', en: 'The import wizard: upload an Excel file, or download a ready template first' },
  },
  {
    key: 'help.import-students.step2', role: 'trial-owner', path: '/m/student/import', views: DESK, wait: tid('import-file'),
    prepare: (k) => importTo(k, 'map'),
    highlights: [{ target: tid('import-map-0'), step: 2 }],
    alt: { ar: 'ربط أعمدة الملف بحقول الطالب: يقترحها النظام من عناوين الأعمدة', en: 'Mapping the file’s columns to the student fields: suggested from the column headers' },
  },
  {
    key: 'help.import-students.step3', role: 'trial-owner', path: '/m/student/import', views: DESK, wait: tid('import-file'),
    prepare: (k) => importTo(k, 'review'),
    highlights: [{ target: tid('import-valid-count'), step: 3 }],
    alt: { ar: 'المراجعة قبل الاستيراد: الصفوف الصالحة والصفوف التي تحتاج إلى تصحيح', en: 'The review before importing: the valid rows and the rows that need fixing' },
  },
  {
    key: 'help.import-students.step4', role: 'trial-owner', path: '/m/student/import', views: DESK, wait: tid('import-file'),
    prepare: (k) => importTo(k, 'done'),
    highlights: [{ target: tid('import-done'), step: 4 }],
    alt: { ar: 'تم الاستيراد: عدد الطلاب الذين أُضيفوا', en: 'Import done: how many students were added' },
  },

  /* ================= 03 take-attendance «تسجيل الحضور من كشف الحصة» */
  {
    key: 'help.take-attendance.step1', role: 'owner', path: A('/attendance'), views: DESK, wait: tid('att-card-0'),
    highlights: [{ target: tid('att-card-1'), step: 1 }],
    alt: { ar: '«تسجيل الحضور»: حصص اليوم بحالاتها، ومنها تُفتح الحصة', en: 'Take attendance: today’s sessions with their phase; open a session from here' },
  },
  {
    key: 'help.take-attendance.step2', role: 'owner', path: (k) => A(`/attendance/${k.facts.today['phys12']}`), views: DESK, wait: tid('att-scan'),
    highlights: [{ target: '.rows > li:nth-child(4) .seg', step: 2 }],
    alt: { ar: 'الحالات الأربع لكل طالب: حاضر، متأخر، بعذر، غائب (1، 2، 3، 4 من لوحة المفاتيح)', en: 'The four statuses of each student: present, late, excused, absent (keys 1–4)' },
  },
  {
    key: 'help.take-attendance.step3', role: 'owner', path: (k) => A(`/attendance/${k.facts.today['phys12']}`), views: DESK, wait: tid('att-scan'),
    highlights: [{ target: tid('att-scan'), step: 3 }, { target: tid('att-all-present'), step: 4 }],
    alt: { ar: 'خانة مسح البطاقة أو كتابة الكود، وزر «الكل حاضر»', en: 'The card-scan / code box and the All present button' },
  },
  {
    key: 'help.take-attendance.step4', role: 'owner', path: (k) => A(`/attendance/${k.facts.sessions['guest']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await k.tid('att-add-guest').click(); await k.settle(); },
    alt: { ar: '«طالب من مجموعة أخرى»: البحث عن طالب يحضر هذه الحصة من مجموعة أخرى', en: 'Student from another group: finding a student who joins this session from another group' },
  },
  {
    key: 'help.take-attendance.step5', role: 'owner', path: (k) => A(`/attendance/${k.facts.sessions['covered']}`), views: DESK, wait: tid('att-scan'),
    highlights: [{ target: '.lesson', step: 5 }],
    alt: { ar: '«رقم الحصة» و«عنوان الدرس» في رأس الكشف', en: 'The lesson number and the lesson title at the top of the register' },
  },
  {
    key: 'help.take-attendance.step6', role: 'owner', path: (k) => A(`/attendance/${k.facts.sessions['covered']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await reveal(k, tid(`att-row-${k.facts.students['coveredStudent']}`)); },
    highlights: (k) => [{ target: tid(`att-row-${k.facts.students['coveredStudent']}`), step: 6 }],
    alt: { ar: 'غاب عن حصته وحضر الدرس نفسه مع المجموعة (ب): لا يُحتسب غائبًا', en: 'Missed the session but attended the same lesson with group B: not counted absent' },
  },
  {
    key: 'help.take-attendance.step7', role: 'owner', path: (k) => A(`/attendance/${k.facts.lastSession['math12b']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await scrollTo(k, '.rows', 200); },
    highlights: (k) => [{ target: `.rows > li:first-child [data-testid^="att-score-recitation-"]`, step: 7 }],
    alt: { ar: 'خانتا «تسميع» و«واجب» في كل صف، وروابط رسائل واتساب لولي الأمر وللطالب', en: 'The Recitation and Homework boxes on each row, with the WhatsApp links to the parent and the student' },
  },
  {
    key: 'help.take-attendance.step8', role: 'owner', path: (k) => A(`/attendance/${k.facts.sessions['cancelled']}`), views: DESK, wait: '.head',
    highlights: [{ target: '.notice.bad', step: 8 }],
    alt: { ar: 'حصة ملغاة: لا يمكن تسجيل الحضور فيها', en: 'A cancelled session: attendance cannot be taken on it' },
  },

  /* ================= 04 self-check-in-and-cards «جهاز الحضور الذاتي وبطاقات الطلاب» */
  {
    key: 'help.self-check-in-and-cards.step1', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    highlights: (k) => [{ target: `text=${k.t('طباعة بطاقة الطالب', 'Print student card')}`, step: 1, pad: 8 }],
    alt: { ar: 'صفحة الطالب ← «طباعة بطاقة الطالب»', en: 'The student page → Print student card' },
  },
  {
    key: 'help.self-check-in-and-cards.step2', role: 'owner', path: (k) => `/print/cards?groupId=${k.facts.groups['phys12']}`, views: DESK, wait: tid('cards-page'),
    highlights: [{ target: '[data-testid^="cards-layout-"]', step: 2 }],
    alt: { ar: 'صفحة البطاقات: «ورقة A4 (10 بطاقات)» أو «بطاقة في كل صفحة»', en: 'The cards page: A4 sheet (10 cards) or one card per page' },
  },
  {
    key: 'help.self-check-in-and-cards.step3', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    prepare: async (k) => {
      await button(k, 'مستخدم جديد', 'New user');
      const dialog = k.page.locator('tui-dialog, [role="dialog"]').last();
      await dialog.locator('input').first().fill(k.t('جهاز الحضور الذاتي — الباب الرئيسي', 'Self check-in — main door'));
      await dialog.getByText(k.t('جهاز الحضور الذاتي', 'Self check-in kiosk'), { exact: true }).click();
      await k.settle();
    },
    alt: { ar: 'حساب لجهاز الحضور الذاتي: مستخدم جديد بدور «جهاز الحضور الذاتي» وحده', en: 'An account for the self check-in device: a new user with the Self check-in kiosk role only' },
  },
  {
    key: 'help.self-check-in-and-cards.step4', role: 'owner', path: A('/settings/center/academic'), views: DESK, wait: tid('settings-save'),
    prepare: async (k) => { await reveal(k, tid('settings-self-checkin-before')); },
    highlights: [{ target: tid('settings-self-checkin-before'), step: 4, pad: 10 }],
    alt: { ar: '«الحضور الذاتي: قبل بدء الحصة بـ» في «إعدادات المركز» ← «الدراسة»', en: 'Self check-in: minutes before the session starts, in Center settings → Academic' },
  },
  {
    key: 'help.self-check-in-and-cards.step5', role: 'kiosk', path: '/kiosk', views: DESK, wait: tid('kiosk-prompt'),
    highlights: [{ target: tid('kiosk-prompt'), step: 5 }],
    alt: { ar: 'الجهاز عند الباب ينتظر: «امسح بطاقتك»', en: 'The device at the door, waiting: «Scan your card»' },
  },

  /* ================= 05 set-up-reception-screen «تجهيز شاشة الاستقبال والطابعة الحرارية وقارئ الرموز» */
  {
    key: 'help.set-up-reception-screen.step1', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    highlights: [{ target: `${tid('users-table')} tbody tr:nth-child(2)`, step: 1 }],
    alt: { ar: 'حساب لكل جهاز: حساب «استقبال الدور الأرضي» لشاشة الاستقبال', en: 'One account per device: the «Ground floor reception» account of the reception screen' },
  },
  {
    key: 'help.set-up-reception-screen.step2', role: 'owner', path: A('/settings/center/finance'), views: DESK, wait: tid('settings-save'),
    highlights: [{ target: '#paper-label', step: 2, pad: 10 }],
    alt: { ar: '«إعدادات المركز» ← «المالية» ← «مقاس ورق الإيصال»: حراري 80 مم', en: 'Center settings → Finance → Receipt paper: Thermal 80 mm' },
  },
  {
    key: 'help.set-up-reception-screen.step3', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await k.tid('pos-settings').click(); await k.tid('pos-terminal').waitFor(); await k.settle(); },
    highlights: [{ target: tid('pos-terminal-paper'), step: 3 }],
    alt: { ar: '«إعدادات الجهاز» في شاشة الاستقبال: مقاس الورق والطباعة التلقائية', en: 'Device settings on the reception screen: paper size and automatic printing' },
  },
  {
    key: 'help.set-up-reception-screen.step4', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    highlights: [{ target: tid('pos-scan'), step: 4 }],
    alt: { ar: 'شاشة الاستقبال جاهزة: امسح البطاقة بقارئ الرموز أو اكتب الكود', en: 'The reception screen, ready: scan the card or type the code' },
  },

  /* ================= 06 collect-and-receipts «التحصيل والإيصالات وملخص اليوم» */
  {
    key: 'help.collect-and-receipts.step1', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await posCard(k, k.actor('collect')); },
    highlights: [{ target: tid('pos-card'), step: 1 }],
    alt: { ar: 'مسح بطاقة الطالب يعرض بطاقته: المستحق الآن والمتأخرات والرصيد', en: 'Scanning a card opens the student’s card: due now, overdue and credit' },
  },
  {
    key: 'help.collect-and-receipts.step2', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: (k) => posCollect(k, 'amount'),
    highlights: [{ target: tid('pos-quick-0'), step: 2 }],
    alt: { ar: 'مبلغ سريع: «المستحق»، أو اكتب المبلغ بلوحة الأرقام', en: 'A quick amount, Due, or type the amount on the keypad' },
  },
  {
    key: 'help.collect-and-receipts.step3', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: (k) => posCollect(k, 'method'),
    highlights: [{ target: tid('pos-method-cash'), step: 3 }, { target: tid('pos-collect'), step: 4 }],
    alt: { ar: 'طريقة الدفع، ثم «تحصيل وطباعة»', en: 'The payment method, then Collect & print' },
  },
  {
    key: 'help.collect-and-receipts.step4', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: (k) => posCollect(k, 'done'),
    highlights: [{ target: tid('pos-collected'), step: 5 }],
    alt: { ar: 'تم التحصيل: رقم الإيصال، وطُبع الإيصال على الطابعة الحرارية', en: 'Collected: the receipt number, and the receipt printed on the thermal printer' },
  },
  {
    key: 'help.collect-and-receipts.step5', role: 'owner', path: (k) => `/print/receipt/${k.facts.paymentIds['today2']}`, views: DESK, wait: tid('receipt-doc'),
    crop: { kind: 'selector', selector: tid('receipt-doc'), pad: 24 },
    highlights: [{ target: tid('receipt-qr'), step: 6 }],
    alt: { ar: 'الإيصال ورمز QR الذي يفتحه على الإنترنت', en: 'The receipt and the QR code that opens it online' },
  },
  {
    key: 'help.collect-and-receipts.step6', role: 'reception', path: '/pos', views: DESK, wait: tid('pos-page'),
    prepare: async (k) => { await k.tid('pos-summary').click(); await k.tid('pos-summary-dialog').waitFor(); await k.settle(); },
    highlights: [{ target: tid('pos-summary-net'), step: 7 }],
    alt: { ar: '«ملخص اليوم»: صافي التحصيل حسب طريقة الدفع، مع الطباعة', en: 'Today’s summary: net collected by payment method, ready to print' },
  },
  {
    key: 'help.collect-and-receipts.step7', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'خطة الدفع والمدفوعات', 'Plan & payments'); await k.tid('pay-collect').first().click(); await k.settle(); },
    alt: { ar: 'التحصيل من صفحة الطالب: «تحصيل دفعة»', en: 'Collecting from the student page: Receive payment' },
  },

  /* ================= 07 plans-credit-refunds «خطط الدفع والمستحقات والرصيد والاسترداد» */
  {
    key: 'help.plans-credit-refunds.step1', role: 'owner', path: A('/m/payment-plan'), views: DESK, wait: tid('list-table'),
    alt: { ar: 'خطط الدفع: شهري، وبالحصة، والدورة كاملة، والتقسيط', en: 'Payment plans: monthly, per session, full course and installments' },
  },
  {
    key: 'help.plans-credit-refunds.step2', role: 'owner', path: (k) => A(`/m/student/${k.actor('installments')}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'خطة الدفع والمدفوعات', 'Plan & payments'); },
    highlights: [{ target: '.billing .kpis', step: 2 }],
    alt: { ar: 'المستحقات: المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم', en: 'Dues: due today, overdue, credit and the next due date' },
  },
  {
    key: 'help.plans-credit-refunds.step3', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['sample']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'خطة الدفع والمدفوعات', 'Plan & payments'); await k.tid('refund-open').click(); await k.tid('refund-dialog').waitFor(); await k.tid('refund-max').waitFor({ timeout: 20_000 });
      await k.page.locator('[data-testid^="refund-charge-"]').first().click(); await k.settle(); },
    alt: { ar: 'الاسترداد: اختيار البنود المدفوعة، وسحب الطالب عند الحاجة، و«الحد الأقصى للاسترداد»', en: 'A refund: pick the paid items, withdraw the student if needed, and the most that can be refunded' },
  },
  {
    key: 'help.plans-credit-refunds.step4', role: 'owner', path: (k) => `/print/refund/${k.facts.refundId}`, views: DESK, wait: tid('refund-voucher'),
    crop: { kind: 'selector', selector: tid('refund-voucher'), pad: 24 },
    highlights: [{ target: tid('refund-voucher-no'), step: 5 }],
    alt: { ar: 'إيصال الاسترداد بعد الضغط على «طباعة إيصال الاسترداد»', en: 'The refund voucher, from Print refund voucher' },
  },
  {
    key: 'help.plans-credit-refunds.step5', role: 'owner', path: A('/m/refund'), views: DESK, wait: tid('list-table'),
    alt: { ar: '«عمليات الاسترداد»: كل استرداد بتاريخه ومبلغه وسببه', en: 'Refunds: each refund with its date, amount and reason' },
  },

  /* ================= 08 marks-exams-results «التسميع والواجب والاختبارات ورابط النتائج» */
  {
    key: 'help.marks-exams-results.step1', role: 'owner', path: A('/settings/center/marks'), views: DESK, wait: tid('marks-settings'),
    alt: { ar: '«إعدادات المركز» ← «الدرجات»: تفعيل التسميع والواجب والدرجة العظمى لكل منهما', en: 'Center settings → Marks: recitation and homework on, and their maximum marks' },
  },
  {
    key: 'help.marks-exams-results.step2', role: 'owner', path: (k) => A(`/m/group/${k.facts.groups['phys12']}`), views: DESK, wait: tid('form-tab-exams'),
    prepare: async (k) => { await k.tid('form-tab-exams').click(); await k.settle(); await k.tid('exam-create').click(); await k.tid('exam-dialog').waitFor(); await k.settle();
      await k.tid('exam-title').fill(k.t('اختبار الوحدة الثانية', 'Unit 2 test')); await k.tid('exam-max').fill('25'); await k.settle(); },
    highlights: [{ target: tid('exam-dialog'), step: 2 }],
    alt: { ar: '«اختبار جديد»: الاسم والتاريخ والدرجة العظمى، ومجموعات المادة نفسها والصف نفسه', en: 'New exam: name, date, maximum mark, and the groups of the same subject and grade' },
  },
  {
    key: 'help.marks-exams-results.step3', role: 'owner', path: (k) => A(`/m/exam/${k.facts.exams.find((e) => e.groupKey === 'phys12')!.id}`), views: DESK, wait: tid('exam-sheet'),
    highlights: (k) => [{ target: '[data-testid^="exam-score-"]', step: 3 }, { target: tid('exam-unpublish'), step: 4 }],
    alt: { ar: 'كشف الاختبار: درجة كل طالب أو «غائب»، ثم «نشر النتائج»', en: 'The exam sheet: each student’s score or Absent, then Publish results' },
  },
  {
    key: 'help.marks-exams-results.step4', role: 'owner', path: (k) => A(`/m/student/${k.facts.students['star']}`), views: DESK, wait: tid('form-root'),
    prepare: async (k) => { await tab(k, 'الدرجات', 'Marks'); },
    highlights: [{ target: tid('marks-link'), step: 5 }],
    alt: { ar: 'تبويب «الدرجات» في صفحة الطالب، ورابط النتائج الذي يُرسل إلى ولي الأمر', en: 'The student page’s Marks tab and the results link sent to the parent' },
  },
  {
    key: 'help.marks-exams-results.step5', role: 'public', path: (k) => `/s/${k.facts.resultsTokens[String(k.facts.students['star'])]}`, views: DESK, wait: tid('results-page'),
    highlights: [{ target: '[data-testid^="results-exam-0-"]', step: 6 }],
    alt: { ar: 'صفحة النتائج كما يراها ولي الأمر من الرابط', en: 'The results page as a parent sees it from the link' },
  },

  /* ================= 09 whatsapp-messages «رسائل واتساب لأولياء الأمور» */
  {
    key: 'help.whatsapp-messages.step1', role: 'owner', path: A('/reminders'), views: DESK, wait: '[data-testid^="rem-row-"]',
    highlights: [{ target: tid('rem-tab-absence'), step: 1 }, { target: tid('rem-tab-due'), step: 2 }],
    alt: { ar: 'صفحة «رسائل واتساب»: تبويبا الغياب والمستحقات', en: 'The WhatsApp reminders page: the Absences and Dues tabs' },
  },
  {
    key: 'help.whatsapp-messages.step2', role: 'owner', path: A('/reminders'), views: DESK, wait: '[data-testid^="rem-row-"]',
    highlights: [{ target: '[data-testid^="rem-sent-"], [data-testid^="wa-status-"]', step: 3 }],
    alt: { ar: 'الإرسال المباشر من رقم المركز وحالة الرسالة: تم التسليم، تمت القراءة', en: 'Sending straight from the center’s number, with the message status: delivered, read' },
  },
  {
    key: 'help.whatsapp-messages.step3', role: 'owner', path: (k) => A(`/attendance/${k.facts.today['math12a']}`), views: DESK, wait: tid('att-scan'),
    prepare: async (k) => { await reveal(k, tid(`att-row-${k.facts.students['absentToday']}`)); },
    highlights: (k) => [{ target: tid(`att-row-${k.facts.students['absentToday']}`), step: 4 }],
    alt: { ar: 'من كشف الحصة: رسالة الغياب للغائب بضغطة واحدة', en: 'From the register: the absence message in one click' },
  },
  {
    key: 'help.whatsapp-messages.step4', role: 'owner', path: A('/settings/center/whatsapp'), views: DESK, wait: tid('settings-save'),
    alt: { ar: 'نصوص الرسائل في «إعدادات المركز» ← «رسائل واتساب»', en: 'The message texts in Center settings → WhatsApp messages' },
  },
  {
    key: 'help.whatsapp-messages.step5', role: 'owner', path: A('/settings/center/whatsapp-business'), views: DESK, wait: tid('wa-section'),
    prepare: async (k) => { await scrollTo(k, '#wa-enable', 90); },
    highlights: [{ target: '#wa-enable', step: 5 }],
    alt: { ar: 'الإرسال التلقائي لرسائل الغياب والدرجات والاختبارات', en: 'Automatic sends of absence, marks and exam messages' },
  },

  /* ================= 10 users-and-roles «المستخدمون والأدوار والصلاحيات» */
  {
    key: 'help.users-and-roles.step1', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    highlights: (k) => [{ target: `button:has-text("${k.t('مستخدم جديد', 'New user')}")`, step: 1 }],
    alt: { ar: '«إعدادات المركز» ← «المستخدمون»: كل مستخدم ودوره وآخر دخول', en: 'Center settings → Users: each user, their role and last sign-in' },
  },
  {
    key: 'help.users-and-roles.step2', role: 'owner', path: A('/settings/center/users'), views: DESK, wait: tid('users-table'),
    prepare: async (k) => {
      await button(k, 'مستخدم جديد', 'New user');
      const dialog = k.page.locator('tui-dialog, [role="dialog"]').last();
      await dialog.locator('input').first().fill(k.t('منة الله طارق', 'Menna Tarek'));
      await k.settle();
    },
    alt: { ar: 'مستخدم جديد: الاسم واسم المستخدم ورقم المحمول والأدوار', en: 'A new user: name, username, mobile number and roles' },
  },
  {
    key: 'help.users-and-roles.step3', role: 'owner', path: A('/settings/center/roles'), views: DESK, wait: '.role-tabs',
    highlights: [{ target: '.role-tabs', step: 3 }],
    alt: { ar: 'الأدوار الجاهزة وصلاحيات كل دور على كل شاشة', en: 'The ready-made roles and each role’s permissions on every screen' },
  },
  {
    key: 'help.users-and-roles.step4', role: 'teacher', path: A('/'), views: DESK, wait: tid('shell-sidebar'),
    highlights: [{ target: tid('shell-sidebar'), step: 4 }],
    alt: { ar: 'المدرس لا يرى إلا مجموعاته وحصصه، ولا يرى أي مبالغ', en: 'A teacher sees only their own groups and sessions, and no money' },
  },
];

void PLATFORM_URL; void studentCode; void block;
