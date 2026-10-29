/**
 * «الحسابات» (2026-10-29, docs/ACCOUNTING.md; docs/design/copy/coverage.md rows 38–40): the pictures of
 *   /features/accounting, /p/accounting and the home   feat.accounting.* (desk; the cash panel and the income statement on
 *                                                       phones too)
 *   help 40 cash-shifts                  the shift chip, «فتح وردية», the shift report, «إغلاق الوردية», the setting, the shifts
 *   help 41 other-income-and-expenses    the «إيرادات ومصروفات أخرى» panel and its four forms, a voucher, a void
 *   help 42 expenses-and-approval        the daily limit, a category, «مصروف جديد», «اعتماد», a rejection, the report
 *   help 43 treasuries-and-transfers     the treasuries, the method map, «تحويل بين الخزائن», the shifts, «دفتر النقدية»,
 *                                        «بدء الحسابات» (the center put back to stage `opening` for this one picture)
 *   help 44 chart-of-accounts-and-journal  the chart, an automatic entry, the journal, «قيد يدوي جديد»
 *   help 45 financial-reports            every report tab, the reconciliation and the home page's two cards
 *   blog 13 / 14 covers                  «الخزائن والورديات», a closed shift's report
 *   «مسح بالكاميرا» (the camera concept)  feat.reception.camera, feat.reception.camera-scan (Chrome's fake camera:
 *                                        SHOWCASE_FAKE_CAMERA, e2e/showcase/showcase.config.ts)
 *   og.feat.accounting, og.help.accounting, og.landing.accounting
 * on the seed's accounting (scripts/showcase/accounting.ts). Nothing here records anything: every form and dialog is left
 * before its last button (no shift opened or closed, no document saved, approved or voided).
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { API, TID, and } from '@ecms/shared';
import { A, ALL, DESK, OG_SIZE, OG_VIEW, PHONE, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import { PLATFORM_DB, ROOT, type SeedFacts } from '../lib/world.js';
import { posCard } from './features.js';

const F = (k: ShotKit): NonNullable<SeedFacts['accounting']> => {
  if (!k.facts.accounting) throw new Error('no accounting in seed.json: run the showcase seed with its accounting step');
  return k.facts.accounting;
};
const acc = (k: ShotKit, key: keyof NonNullable<SeedFacts['accounting']>['accounts']): number => F(k).accounts[key];

/** A Taiga select («tuiSelect»): open it, then the option whose text holds `text`. */
async function pick(k: ShotKit, testid: string, text: string | RegExp): Promise<void> {
  await k.tid(testid).click();
  await k.page.getByRole('option').filter({ hasText: text }).first().click();
  await k.settle();
}

/** An account's name in the view's language (the chart's own). */
async function accountName(k: ShotKit, id: number): Promise<string> {
  const api = await k.owner();
  const all = await api.get<{ id: number; nameAr: string; nameEn: string | null; code: string }[]>(API.acc.accounts);
  const a = all.find((x) => x.id === id)!;
  return k.lang === 'en' && a.nameEn ? a.nameEn : a.nameAr;
}

/* ------------------------------------------------------------------ the reception screen */

/** the reception screen's shift report («تقرير الوردية», the open shift of the desk) */
async function shiftReport(k: ShotKit): Promise<void> {
  await k.tid(TID.pos.summary).click();
  await k.tid(TID.pos.shift.report).waitFor();
  await k.settle();
}

/** «إيرادات ومصروفات أخرى» open on one of its actions */
async function cashPanel(k: ShotKit, action?: 'income' | 'expense' | 'in' | 'out'): Promise<void> {
  await k.tid(TID.pos.cash.button).click();
  await k.tid(TID.pos.cash.dialog).waitFor();
  if (action) await k.tid(TID.pos.cash.action(action)).click();
  await k.settle();
}

/** «مصروف» filled: a utilities bill over the desk's daily limit (the approval notice shows) */
async function expenseForm(k: ShotKit): Promise<void> {
  await cashPanel(k, 'expense');
  await k.tid(TID.pos.cash.categoryOption(acc(k, 'utilitiesCategory'))).click();
  await k.tid(TID.pos.cash.amount).fill('380');
  await k.tid(TID.pos.cash.party).fill(k.t('شركة المياه', 'The water company'));
  await k.tid(TID.pos.cash.note).fill(k.t('فاتورة المياه عن أكتوبر', 'October’s water bill'));
  await k.tid(TID.pos.cash.approval).waitFor();
  await k.settle();
}

/** «إيراد متنوع» filled: photocopies */
async function incomeForm(k: ShotKit): Promise<void> {
  await cashPanel(k, 'income');
  await k.tid(TID.pos.cash.categoryOption(acc(k, 'copies'))).click();
  await k.tid(TID.pos.cash.amount).fill('20');
  await k.tid(TID.pos.cash.party).fill(k.t('ولي أمر', 'A parent'));
  await k.tid(TID.pos.cash.note).fill(k.t('تصوير شهادة الميلاد', 'A copy of a birth certificate'));
  await k.settle();
}

/** «سحب نقدية» to the main treasury, filled */
async function cashOutForm(k: ShotKit): Promise<void> {
  await cashPanel(k, 'out');
  await k.tid(TID.pos.cash.side('main')).click();
  await k.tid(TID.pos.cash.amount).fill('800');
  await k.tid(TID.pos.cash.note).fill(k.t('تسليم جزء من التحصيل', 'Part of the takings handed over'));
  await k.settle();
}

/** «إغلاق وردية الصندوق» with the counted cash 5 EGP under the expected, and its reason */
async function closeForm(k: ShotKit): Promise<void> {
  await k.tid(TID.pos.shift.chip).click();
  await k.tid(TID.pos.shift.closeDialog).waitFor();
  // the amount of «النقدية المتوقعة» («ج.م. 1,350» / «EGP 1,350»: the currency's dots are not the number's)
  const text = (await k.tid(TID.pos.shift.expected).innerText()).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[٬,]/g, '');
  const expected = Number(/\d+(?:\.\d+)?/.exec(text)?.[0] ?? NaN);
  if (!Number.isFinite(expected) || expected <= 0) throw new Error(`the shift's expected cash: «${text}»`);
  const counted = Math.round(expected) - 5;
  await k.tid(TID.pos.shift.counted).fill(String(counted));
  await k.tid(TID.pos.shift.reason).fill(k.t('فرق في الفكة', 'Short on change'));
  await k.tid(TID.pos.shift.handover).fill(String(Math.max(0, counted - 300)));
  await k.settle();
}

/** «فتح وردية» (the secretary, her morning shift closed): the second drawer, its suggested float */
async function openForm(k: ShotKit): Promise<void> {
  await k.tid(TID.pos.shift.chip).click();
  await k.tid(TID.pos.shift.openDialog).waitFor();
  await k.tid(TID.pos.shift.drawer(acc(k, 'drawer2'))).click();
  await k.tid(TID.pos.shift.floatExpected).waitFor();
  const float = (await k.tid(TID.pos.shift.floatExpected).innerText()).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).match(/\d[\d,]*/)?.[0]?.replace(/,/g, '') ?? '0';
  await k.tid(TID.pos.shift.float).fill(float);
  await k.settle();
}

/* ------------------------------------------------------------------ the back office */

const report = (kind: string, q = ''): string => A(`/accounting/reports?kind=${kind}${q}`);
const reportReady = async (k: ShotKit): Promise<void> => {
  await k.tid(TID.acc.reports).waitFor();
  await k.page.locator(`${tid(TID.acc.reportRow(0))}, ${tid(TID.acc.reportTotal)}, ${tid(TID.acc.reconcileCheck('balanced'))}, ${tid(TID.acc.reportNet)}`).first().waitFor({ timeout: 20_000 });
  await k.settle();
};
/** this month and the previous month (the income statement compares the period with the one before it) */
const month = (k: ShotKit) => `&from=${k.facts.anchor.slice(0, 8)}01&to=${k.facts.anchor}`;

/** «مصروف جديد» in the back office (the owner: the treasury and the date are his to choose), filled */
async function newExpense(k: ShotKit): Promise<void> {
  await pick(k, TID.acc.docCategory, await accountName(k, acc(k, 'utilitiesCategory')));
  await k.tid(TID.acc.docAmount).fill('1450');
  await pick(k, TID.acc.docTreasury, await accountName(k, acc(k, 'bank')));
  await k.tid(TID.acc.docParty).fill(k.t('شركة الكهرباء', 'The electricity company'));
  await k.tid(TID.acc.docNote).fill(k.t('فاتورة الكهرباء عن أكتوبر', 'October’s electricity bill'));
  await k.page.keyboard.press('Tab');
  await k.settle();
}

/** «تحويل بين الخزائن», filled: cash from the main treasury into the bank */
async function newTransfer(k: ShotKit): Promise<void> {
  await pick(k, TID.acc.transferFrom, await accountName(k, acc(k, 'main')));
  await pick(k, TID.acc.transferTo, await accountName(k, acc(k, 'bank')));
  await k.tid(TID.acc.transferAmount).fill('3000');
  await k.tid(TID.acc.transferNote).fill(k.t('إيداع نقدية الخزينة في البنك', 'Cash from the safe paid into the bank'));
  await k.page.keyboard.press('Tab');
  await k.settle();
}

/** «قيد يدوي جديد», filled: the owner took 2,000 from the safe (help 44's example) */
async function newJournal(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.manualMemo).fill(k.t('مسحوبات المالك', 'The owner’s drawings'));
  await k.tid(TID.acc.manualAccount(0)).click();
  await k.page.getByRole('option').filter({ hasText: '3102' }).first().click();
  await k.tid(TID.acc.manualDebit(0)).fill('2000');
  await k.tid(TID.acc.manualAccount(1)).click();
  await k.page.getByRole('option').filter({ hasText: '1101' }).first().click();
  await k.tid(TID.acc.manualCredit(1)).fill('2000');
  await k.page.keyboard.press('Tab');
  await k.settle();
}

/** «إضافة حساب فرعي» under «المصروفات»: a new expense category «ضيافة», offered on the reception screen (not saved) */
async function categoryDialog(k: ShotKit): Promise<void> {
  const api = await k.owner();
  const all = await api.get<{ id: number; systemKey: string | null }[]>(API.acc.accounts);
  const expenses = all.find((a) => a.systemKey === 'expenses')!.id;
  await k.tid(TID.acc.chartAdd(expenses)).click();
  await k.tid(TID.acc.accountDialog).waitFor();
  await k.tid(TID.acc.accountCode).fill('5210');
  await k.tid(TID.acc.accountNameAr).fill('ضيافة');
  await k.tid(TID.acc.accountNameEn).fill('Hospitality');
  const category = k.tid(TID.acc.accountCategory);
  if (!(await category.isChecked())) await category.check();
  const pos = k.tid(TID.acc.accountPos);
  await pos.waitFor();
  if (!(await pos.isChecked())) await pos.check();
  await k.settle();
}

/** a document's «إلغاء» dialog with its reason (a pending expense: «عادت النقدية إلى الخزينة» offered) */
async function voidDialog(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.docVoid).click();
  await k.tid(TID.acc.docVoidReason).waitFor();
  await k.tid(TID.acc.docVoidReason).fill(k.t('المصروف ليس من بنود المركز', 'Not one of the center’s expenses'));
  await k.settle();
}

/** the desk's latest receipt entry (an automatic entry: the shift's drawer / the student's credit) */
async function receiptEntry(k: ShotKit): Promise<number> {
  const api = await k.owner();
  const r = await api.search('acc-entry', { domain: and(['sourceType', '=', 'payment'], ['kind', '=', 'auto']), fields: ['id'], limit: 1, order: 'id desc' });
  return r.records[0]!.id;
}

/* ------------------------------------------------------------------ «بدء الحسابات»: stage `opening` for one picture */

function sqlOn(database: string, q: string): string {
  if (!/^ecms_t_[a-z0-9_]+$/.test(database)) throw new Error(`refusing to touch database ${database}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', database],
    { input: q, encoding: 'utf8', timeout: 30_000 }).trim();
}
function centerDb(k: ShotKit): string {
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-qAt', '-U', 'ecms_app', '-d', PLATFORM_DB],
    { input: `select db_name from tenants where id = ${Number(k.facts.tenantId)};`, encoding: 'utf8', timeout: 30_000 }).trim();
}
/** the center as it looked before its go-live (live off, the history posted): the form «بدء الحسابات» */
async function beforeGoLive(k: ShotKit): Promise<void> {
  sqlOn(centerDb(k), 'update acc_settings set live = false where id = 1;');
  await k.page.reload();
  await k.tid(TID.acc.goLive).waitFor({ timeout: 20_000 });
  const api = await k.owner();
  const state = await api.get<{ treasuries: { id: number; kind: string; ledger: number }[] }>(API.acc.goLive);
  for (const t of state.treasuries) {
    const real = t.kind === 'cash' ? Math.max(0, Math.round(t.ledger) - 1200) : Math.round(t.ledger);
    await k.tid(TID.acc.goLiveBalance(t.id)).fill(String(real));
  }
  await k.tid(TID.acc.goLiveNote).fill(k.t('عددنا الخزينة الرئيسية والصناديق قبل فتح المركز', 'The safe and the drawers counted before opening'));
  await k.tid(TID.acc.goLiveCashStopped).check();
  await k.page.keyboard.press('Tab');
  await k.settle();
}
async function backLive(k: ShotKit): Promise<void> {
  sqlOn(centerDb(k), 'update acc_settings set live = true where id = 1;');
}

/* ------------------------------------------------------------------ «مسح بالكاميرا» */

/** the scanner open on Chrome's fake camera (a student card on a desk, its codes out of focus: nothing is read) */
async function cameraOpen(k: ShotKit): Promise<void> {
  if (!process.env['SHOWCASE_FAKE_CAMERA']) throw new Error('feat.reception.camera-scan needs SHOWCASE_FAKE_CAMERA (a .y4m file: e2e/showcase/showcase.config.ts)');
  await k.tid(TID.pos.camera).click();
  await k.tid(TID.pos.cameraScan.dialog).waitFor();
  await k.page.waitForFunction((id) => {
    const v = document.querySelector<HTMLVideoElement>(`[data-testid="${id}"]`);
    return !!v && v.readyState >= 2 && v.videoWidth > 0;
  }, TID.pos.cameraScan.video, { timeout: 20_000 });
  await k.page.waitForTimeout(600);
}
async function cameraClose(k: ShotKit): Promise<void> {
  if (await k.page.getByTestId(TID.pos.cameraScan.cancel).isVisible().catch(() => false)) await k.tid(TID.pos.cameraScan.cancel).click();
}

const og = (key: string, s: Omit<Shot, 'key' | 'views' | 'viewport'>): Shot => ({ key, views: OG_VIEW, viewport: OG_SIZE, ...s });
const POS = { role: 'reception' as const, path: '/pos', wait: tid(TID.pos.page) };

export const ACCOUNTING_SHOTS: Shot[] = [
  /* ================= /features/accounting, /p/accounting, the home page */
  {
    key: 'feat.accounting.pos-shift', ...POS, views: DESK, prepare: shiftReport,
    alt: { ar: '«تقرير الوردية» في شاشة الاستقبال: رصيد البداية والتحصيل النقدي والمصروفات والإيداع والنقدية المتوقعة', en: 'The shift report at the reception screen: the opening float, cash collected, expenses, cash in and the expected cash' },
  },
  {
    key: 'feat.accounting.cash-panel', ...POS, views: ALL, prepare: expenseForm,
    alt: { ar: '«إيرادات ومصروفات أخرى»: «مصروف» ببنده ومبلغه ومستفيده، وتنبيه بأنه يتجاوز حد المصروفات اليومي فينتظر الاعتماد', en: 'Other income and expenses: an expense with its category, amount and payee, and the notice that it passes the daily limit and waits for approval' },
  },
  {
    key: 'feat.accounting.close', ...POS, views: DESK, prepare: closeForm,
    alt: { ar: '«إغلاق وردية الصندوق»: النقدية المتوقعة والمعدودة والفرق وسببه، والمسلَّم للخزينة الرئيسية', en: 'Closing the cash shift: the expected and counted cash, the difference and its reason, and the handover to the main treasury' },
  },
  {
    key: 'feat.accounting.expenses', role: 'owner', path: A('/m/expense'), views: DESK, wait: tid(TID.list.table),
    alt: { ar: 'قائمة «المصروفات»: كل مصروف برقمه وتاريخه وبنده ومبلغه وحالته، ومنها ما ينتظر الاعتماد', en: 'The Expenses list: each expense with its number, date, category, amount and status, some awaiting approval' },
  },
  {
    key: 'feat.accounting.income-statement', role: 'owner', path: (k) => report('income-statement', month(k)), views: DESK, wait: tid(TID.acc.reports),
    prepare: reportReady,
    alt: { ar: '«قائمة الدخل»: إيرادات هذا الشهر ومصروفاته حسابًا حسابًا بجوار الشهر السابق، وصافي الربح', en: 'The income statement: this month’s revenue and expenses account by account beside the previous month, and the net profit' },
  },
  {
    key: 'feat.accounting.trial-balance', role: 'owner', path: (k) => report('trial-balance', month(k)), views: DESK, wait: tid(TID.acc.reports),
    prepare: reportReady,
    alt: { ar: '«ميزان المراجعة»: رصيد أول المدة وحركة المدين والدائن ورصيد آخر المدة لكل حساب، والميزان متوازن', en: 'The trial balance: each account’s opening balance, debit and credit movements and closing balance, in balance' },
  },
  {
    key: 'feat.accounting.dashboard', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    prepare: async (k) => { await k.tid('kpi-netProfitMonth').waitFor(); await k.settle(); },
    alt: { ar: 'الصفحة الرئيسية لصاحب المركز: صافي ربح هذا الشهر والنقدية في الخزائن بجوار مؤشرات اليوم', en: 'The owner’s home page: this month’s net profit and the cash in the treasuries beside today’s figures' },
  },

  /* ================= «مسح بالكاميرا» (/features/reception, the camera concept) */
  {
    key: 'feat.reception.camera', ...POS, views: DESK, highlights: [{ target: tid(TID.pos.camera) }],
    alt: { ar: 'شاشة الاستقبال وفي خانة البحث زر «مسح بالكاميرا»', en: 'The reception screen with the Scan with camera button in its search box' },
  },
  {
    key: 'feat.reception.camera-scan', ...POS, views: ALL, prepare: cameraOpen, after: cameraClose, now: true,
    alt: { ar: '«مسح بالكاميرا»: بطاقة الطالب أمام كاميرا الجهاز، و«تبديل الكاميرا» و«إلغاء»', en: 'Scan with camera: the student’s card in front of the device’s camera, with Switch camera and Cancel' },
  },

  /* ================= 40 cash-shifts */
  {
    key: 'help.cash-shifts.step1', role: 'secretary', path: '/pos', views: DESK, wait: tid(TID.pos.page), prepare: openForm,
    highlights: (k) => [{ target: tid(TID.pos.shift.drawer(acc(k, 'drawer2'))), step: 1 }, { target: tid(TID.pos.shift.float), step: 1 }],
    alt: { ar: '«فتح وردية الصندوق»: اختيار الصندوق، والمفروض وجوده فيه، و«رصيد البداية»', en: 'Opening a cash shift: the drawer, what it should hold, and the opening float' },
  },
  {
    key: 'help.cash-shifts.step2', ...POS, views: DESK, prepare: async (k) => { await posCard(k, k.facts.students['sample']!); },
    highlights: [{ target: tid(TID.pos.shift.chip), step: 2 }, { target: tid(TID.pos.method('cash')), step: 2 }],
    alt: { ar: 'شاشة الاستقبال وفي أعلاها الوردية المفتوحة ورقمها والنقدية المتوقعة، والتحصيل «نقدًا» يُحسب عليها', en: 'The reception screen with the open shift, its number and the expected cash at the top; cash collected counts on it' },
  },
  {
    key: 'help.cash-shifts.step3', ...POS, views: DESK, prepare: shiftReport,
    highlights: [{ target: tid(TID.pos.summary), step: 3 }, { target: tid(TID.pos.shift.expected), step: 3 }],
    alt: { ar: '«تقرير الوردية» من زر «تقرير الوردية»: كل بند من بنود النقدية حتى النقدية المتوقعة، وعمليات الوردية', en: 'The shift report from its button: every cash line up to the expected cash, and the shift’s operations' },
  },
  {
    key: 'help.cash-shifts.step4', ...POS, views: DESK, prepare: closeForm,
    highlights: [{ target: tid(TID.pos.shift.counted), step: 4 }, { target: tid(TID.pos.shift.variance), step: 4 }],
    alt: { ar: '«إغلاق وردية الصندوق»: النقدية المعدودة، والفرق «عجز» وسببه، والتسليم للخزينة الرئيسية', en: 'Closing the cash shift: the counted cash, the difference (short) and its reason, and the handover to the main treasury' },
  },
  {
    key: 'help.cash-shifts.step5', role: 'owner', path: A('/accounting/settings'), views: DESK, wait: tid(TID.acc.settings),
    prepare: async (k) => { await k.tid(TID.acc.settingsRequireShift).scrollIntoViewIfNeeded(); await k.settle(); },
    highlights: [{ target: tid(TID.acc.settingsRequireShift), step: 5 }],
    alt: { ar: '«إعدادات الحسابات»: «يشترط فتح وردية لتحصيل النقدية في شاشة الاستقبال»', en: 'Accounting settings: A shift must be open to take cash at the reception screen' },
  },
  {
    key: 'help.cash-shifts.step6', role: 'owner', path: A('/accounting/treasuries'), views: DESK, wait: tid(TID.acc.treasuries),
    highlights: (k) => [{ target: tid(TID.acc.openShift(F(k).shifts.open)), step: 6 }],
    alt: { ar: '«الخزائن والورديات»: أرصدة الخزائن، وورديات اليوم المفتوحة والمغلقة بفروقها', en: 'Treasuries and shifts: the treasury balances and today’s open and closed shifts with their differences' },
  },

  /* ================= 41 other-income-and-expenses */
  {
    key: 'help.other-income-and-expenses.step1', ...POS, views: DESK, prepare: (k) => cashPanel(k),
    highlights: [{ target: tid(TID.pos.cash.button), step: 1 }, { target: tid(TID.pos.cash.action('income')), step: 1 }],
    alt: { ar: 'لوحة «إيرادات ومصروفات أخرى» بعملياتها الأربع: «إيراد متنوع» و«مصروف» و«إيداع نقدية» و«سحب نقدية»', en: 'The Other income and expenses panel and its four actions: other income, expense, cash in and cash out' },
  },
  {
    key: 'help.other-income-and-expenses.step2', ...POS, views: DESK, prepare: incomeForm,
    highlights: [{ target: tid(TID.pos.cash.submit), step: 2 }],
    alt: { ar: '«إيراد متنوع»: البند «تصوير مستندات» والمبلغ ومن دفعه وملاحظة، ثم «تسجيل»', en: 'Other income: the Photocopying category, the amount, who paid it and a note, then Record' },
  },
  {
    key: 'help.other-income-and-expenses.step3', ...POS, views: DESK, prepare: expenseForm,
    highlights: [{ target: tid(TID.pos.cash.category), step: 3 }, { target: tid(TID.pos.cash.approval), step: 3 }],
    alt: { ar: '«مصروف» فوق حد المصروفات اليومي: البند والمبلغ والمستفيد، وتنبيه الانتظار للاعتماد', en: 'An expense over the daily limit: the category, amount and payee, and the awaiting-approval notice' },
  },
  {
    key: 'help.other-income-and-expenses.step4', ...POS, views: DESK, prepare: cashOutForm,
    highlights: [{ target: tid(TID.pos.cash.side('main')), step: 4 }],
    alt: { ar: '«سحب نقدية» من صندوق الوردية إلى «الخزينة الرئيسية»', en: 'Cash out of the shift’s drawer to the Main treasury' },
  },
  {
    key: 'help.other-income-and-expenses.step5', role: 'owner', path: (k) => `/print/acc-voucher/expense/${F(k).expenses.posted}`, views: DESK, wait: tid(TID.acc.voucher),
    prepare: async (k) => { await k.tid(TID.acc.voucherNo).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.acc.voucherPrint), step: 5 }],
    alt: { ar: '«إذن صرف» مطبوع برقمه وتاريخه وبنده ومبلغه والوردية ومن سجّله، وزر الطباعة', en: 'A printed payment voucher with its number, date, category, amount, shift and who recorded it, and the print button' },
  },
  {
    key: 'help.other-income-and-expenses.step6', role: 'owner', path: (k) => A(`/m/expense/${F(k).expenses.posted}`), views: DESK, wait: tid(TID.acc.docPanel),
    highlights: [{ target: tid(TID.acc.docVoid), step: 6 }],
    alt: { ar: 'صفحة مصروف مُرحّل وقيده، وزر «إلغاء» للمحاسب', en: 'A posted expense’s page and its entry, with the accountant’s Void button' },
  },

  /* ================= 42 expenses-and-approval */
  {
    key: 'help.expenses-and-approval.step1', role: 'owner', path: A('/accounting/settings'), views: DESK, wait: tid(TID.acc.settings),
    prepare: async (k) => { await k.tid(TID.acc.settingsLimit).scrollIntoViewIfNeeded(); await k.settle(); },
    highlights: [{ target: tid(TID.acc.settingsLimit), step: 1 }],
    alt: { ar: '«حد المصروفات اليومي لكل كاشير» في «إعدادات الحسابات»: 1,000 جنيه', en: 'The daily expense limit per cashier in Accounting settings: 1,000 EGP' },
  },
  {
    key: 'help.expenses-and-approval.step2', role: 'owner', path: A('/accounting/chart'), views: DESK, wait: tid(TID.acc.chart), prepare: categoryDialog,
    highlights: [{ target: tid(TID.acc.accountCategory), step: 2 }, { target: tid(TID.acc.accountPos), step: 2 }],
    alt: { ar: '«إضافة حساب فرعي» تحت «المصروفات»: بند جديد «ضيافة»، بند من بنود المصروفات يظهر في شاشة الاستقبال', en: 'Add sub-account under Expenses: a new Hospitality category, an expense category shown on the reception screen' },
  },
  {
    key: 'help.expenses-and-approval.step3', role: 'owner', path: A('/accounting/expenses/new'), views: DESK, wait: tid(TID.acc.docCategory), prepare: newExpense,
    highlights: [{ target: tid(TID.acc.docTreasury), step: 3 }, { target: tid(TID.acc.docSave), step: 3 }],
    alt: { ar: '«مصروف جديد» في «الحسابات»: البند والمبلغ والتاريخ والخزينة التي صُرف منها والمستفيد والمرفق', en: 'A new expense in Finance: the category, amount, date, the treasury it was paid from, the payee and the attachment' },
  },
  {
    key: 'help.expenses-and-approval.step4', role: 'owner', path: (k) => A(`/m/expense/${F(k).expenses.pending}`), views: DESK, wait: tid(TID.acc.docPanel),
    highlights: [{ target: tid(TID.acc.docApprove), step: 4 }],
    alt: { ar: 'مصروف «في انتظار الاعتماد»: نقديته خرجت من الصندوق عهدةً باسم من سجّله، وزر «اعتماد»', en: 'An expense awaiting approval: its cash left the drawer as an advance on whoever recorded it, and the Approve button' },
  },
  {
    key: 'help.expenses-and-approval.step5', role: 'owner', path: (k) => A(`/m/expense/${F(k).expenses.pending}`), views: DESK, wait: tid(TID.acc.docPanel), prepare: voidDialog,
    highlights: [{ target: tid(TID.acc.docVoidCashReturned), step: 5 }],
    alt: { ar: 'رفض مصروف منتظر: السبب، و«عادت النقدية إلى الخزينة» إن رُدّت نقديته', en: 'Rejecting a waiting expense: the reason, and The cash came back to the treasury when it was returned' },
  },
  {
    key: 'help.expenses-and-approval.step6', role: 'owner', path: (k) => report('expenses-by-category', month(k)), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportTab('expenses-by-category')), step: 6 }],
    alt: { ar: '«المصروفات حسب البند»: مجموع كل بند في الشهر، والمصروفات المنتظرة', en: 'Expenses by category: each category’s total for the month, and the expenses awaiting approval' },
  },

  /* ================= 43 treasuries-and-transfers */
  {
    key: 'help.treasuries-and-transfers.step1', role: 'owner', path: A('/accounting/chart'), views: DESK, wait: tid(TID.acc.chart),
    highlights: (k) => [{ target: tid(TID.acc.chartRow(acc(k, 'main'))), step: 1 }, { target: tid(TID.acc.chartRow(acc(k, 'drawer2'))), step: 1 }],
    alt: { ar: 'الخزائن في «شجرة الحسابات»: الخزينة الرئيسية وصناديق الاستقبال والحساب البنكي والمحفظة الإلكترونية وأرصدتها', en: 'The treasuries in the chart of accounts: the main treasury, the reception drawers, the bank account and the e-wallet, with their balances' },
  },
  {
    key: 'help.treasuries-and-transfers.step2', role: 'owner', path: A('/accounting/settings'), views: DESK, wait: tid(TID.acc.settings),
    highlights: [{ target: tid(TID.acc.settingsMethod('cash')), step: 2 }, { target: tid(TID.acc.settingsMethod('vodafone_cash')), step: 2 }],
    alt: { ar: '«خزينة كل طريقة دفع» في «إعدادات الحسابات»: نقدًا إلى الخزينة الرئيسية، وفودافون كاش إلى المحفظة', en: 'A treasury for each payment method in Accounting settings: cash to the main treasury, Vodafone Cash to the e-wallet' },
  },
  {
    key: 'help.treasuries-and-transfers.step3', role: 'owner', path: A('/accounting/transfers/new'), views: DESK, wait: tid(TID.acc.transferFrom), prepare: newTransfer,
    highlights: [{ target: tid(TID.acc.transferSave), step: 3 }],
    alt: { ar: '«تحويل بين الخزائن»: من الخزينة الرئيسية إلى الحساب البنكي، والمبلغ والتاريخ وملاحظة', en: 'A transfer between treasuries: from the main treasury to the bank account, with the amount, date and a note' },
  },
  {
    key: 'help.treasuries-and-transfers.step4', role: 'owner', path: A('/m/cash-session'), views: DESK, wait: tid(TID.list.table),
    highlights: [{ target: tid(TID.list.row(0)), step: 4 }],
    alt: { ar: 'قائمة الورديات: الوردية المفتوحة الآن، والمغلقة بنقديتها المتوقعة والمعدودة وفرقها', en: 'The shifts list: the shift open now, and the closed one with its expected and counted cash and its difference' },
  },
  {
    key: 'help.treasuries-and-transfers.step5', role: 'owner', path: (k) => report('cash-book', `&accountId=${acc(k, 'main')}${month(k)}`), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportAccount), step: 5 }],
    alt: { ar: '«دفتر النقدية» للخزينة الرئيسية: كل حركة بتاريخها ومستندها، والرصيد بعدها', en: 'The cash book of the main treasury: every movement with its date and document, and the balance after it' },
  },
  {
    key: 'help.treasuries-and-transfers.step6', role: 'owner', path: A('/accounting/settings'), views: DESK, wait: tid(TID.acc.settings), prepare: beforeGoLive, after: backLive,
    highlights: [{ target: tid(TID.acc.goLiveTotal), step: 6 }, { target: tid(TID.acc.goLiveCashStopped), step: 6 }],
    alt: { ar: '«بدء الحسابات»: الرصيد الفعلي لكل خزينة بجوار رصيد الدفاتر، والفرق إلى «جاري المالك»', en: 'Start accounting: each treasury’s real balance beside its book balance, the difference to the owner’s current account' },
  },

  /* ================= 44 chart-of-accounts-and-journal */
  {
    key: 'help.chart-of-accounts-and-journal.step1', role: 'owner', path: A('/accounting/chart'), views: DESK, wait: tid(TID.acc.chart),
    highlights: (k) => [{ target: tid(TID.acc.chartRow(acc(k, 'studentsAr'))), step: 1 }, { target: tid(TID.acc.chartRow(acc(k, 'studentCredit'))), step: 1 }],
    alt: { ar: '«شجرة الحسابات»: الحسابات الرئيسية وفروعها بأرقامها وأرصدتها، ومنها «مدينون — الطلاب» و«أرصدة دائنة للطلاب»', en: 'The chart of accounts: headings and accounts with codes and balances, including students’ receivables and students’ credit' },
  },
  {
    key: 'help.chart-of-accounts-and-journal.step2', role: 'owner', path: A('/accounting/journal'), views: DESK, wait: tid(TID.acc.journal),
    prepare: async (k) => { await k.go(A(`/accounting/entries/${await receiptEntry(k)}`)); await k.tid(TID.acc.entryLine(0)).waitFor(); await k.settle(); },
    highlights: [{ target: tid(TID.acc.entryLine(0)), step: 2 }, { target: tid(TID.acc.entrySource), step: 2 }],
    alt: { ar: 'قيد آلي لإيصال تحصيل: مدين صندوق الوردية، دائن أرصدة الطالب الدائنة، ورقم الإيصال', en: 'The automatic entry of a receipt: debit the shift’s drawer, credit the student’s credit, and the receipt number' },
  },
  {
    key: 'help.chart-of-accounts-and-journal.step4', role: 'owner', path: A('/accounting/journal'), views: DESK, wait: tid(TID.acc.journal),
    prepare: async (k) => { await k.page.locator(`[data-testid^="acc-journal-entry-"]`).first().waitFor(); await k.settle(); },
    highlights: [{ target: '[data-testid^="acc-journal-entry-"] >> nth=0', step: 4 }],
    alt: { ar: '«القيود»: كل قيد بتاريخه ونوعه ومستنده ومبلغه', en: 'The journal: every entry with its date, kind, document and amount' },
  },
  {
    key: 'help.chart-of-accounts-and-journal.step5', role: 'owner', path: A('/accounting/journal/new'), views: DESK, wait: tid(TID.acc.manual), prepare: newJournal,
    highlights: [{ target: tid(TID.acc.manualTotals), step: 5 }, { target: tid(TID.acc.manualSave), step: 5 }],
    alt: { ar: '«قيد يدوي جديد»: مدين «جاري المالك» 2,000 ودائن «الخزينة الرئيسية» 2,000، والقيد متوازن', en: 'A new manual journal: debit the owner’s current account 2,000, credit the main treasury 2,000, in balance' },
  },

  /* ================= 45 financial-reports */
  {
    key: 'help.financial-reports.step1', role: 'owner', path: (k) => report('trial-balance', month(k)), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportBalanced), step: 1 }],
    alt: { ar: '«ميزان المراجعة» لهذا الشهر: لكل حساب رصيد أول المدة والحركة ورصيد آخر المدة، و«الميزان متوازن»', en: 'This month’s trial balance: each account’s opening balance, movement and closing balance, and “The trial balance balances”' },
  },
  {
    key: 'help.financial-reports.step2', role: 'owner', path: (k) => report('ledger', `&accountId=${acc(k, 'studentCredit')}${month(k)}`), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportAccount), step: 2 }],
    alt: { ar: '«دفتر الأستاذ» لحساب «أرصدة دائنة للطلاب»: كل سطر بتاريخه وقيده ومستنده وطرفه، والرصيد بعده', en: 'The account ledger of students’ credit: every line with its date, entry, document and party, and the balance after it' },
  },
  {
    key: 'help.financial-reports.step3', role: 'owner', path: (k) => report('cash-book', `&accountId=${acc(k, 'drawer1')}${month(k)}`), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportTab('cash-book')), step: 3 }],
    alt: { ar: '«دفتر النقدية» لصندوق الاستقبال: إيداع النقدية والإيصالات والمصروفات بأرقامها، والرصيد بعد كل حركة', en: 'The cash book of the reception drawer: cash in, receipts and expenses with their numbers, and the balance after each one' },
  },
  {
    key: 'help.financial-reports.step4', role: 'owner', path: report('daily-cash'), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportTab('daily-cash')), step: 4 }],
    alt: { ar: '«تقرير النقدية اليومي»: ورديات اليوم بالكاشير ورصيد البداية والمتوقع والمعدود والفرق، ثم أرصدة الخزائن', en: 'The daily cash report: the day’s shifts with the cashier, opening float, expected, counted and difference, then the treasury balances' },
  },
  {
    key: 'help.financial-reports.step5', role: 'owner', path: (k) => report('income-statement', month(k)), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportTab('income-statement')), step: 5 }, { target: tid(TID.acc.reportRow(0)), step: 5 }],
    alt: { ar: '«قائمة الدخل»: الإيرادات والمصروفات بجوار الفترة السابقة، وصافي الربح', en: 'The income statement: revenue and expenses beside the previous period, and the net profit' },
  },
  {
    key: 'help.financial-reports.step6', role: 'owner', path: (k) => report('revenue-by-source', month(k)), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reportBy), step: 6 }],
    alt: { ar: '«الإيرادات حسب المصدر»: الرسوم لكل مجموعة، ثم مبيعات الكتب والمذكرات، ثم الإيرادات المتنوعة', en: 'Revenue by source: fees for each group, then book and handout sales, then other income' },
  },
  {
    key: 'help.financial-reports.step7', role: 'owner', path: report('reconciliation'), views: DESK, wait: tid(TID.acc.reports), prepare: reportReady,
    highlights: [{ target: tid(TID.acc.reconcileRun), step: 7 }],
    alt: { ar: '«مطابقة الحسابات»: كل حساب رقابة بجوار سجله والفرق، و«تشغيل المطابقة الآن»', en: 'The reconciliation: each control account beside its records and the difference, and Run the reconciliation now' },
  },
  {
    key: 'help.financial-reports.step8', role: 'owner', path: A('/'), views: DESK, wait: tid('kpi-activeStudents'),
    prepare: async (k) => { await k.tid('kpi-netProfitMonth').waitFor(); await k.settle(); },
    highlights: [{ target: tid('kpi-netProfitMonth'), step: 8 }, { target: tid('kpi-cashPosition'), step: 8 }],
    alt: { ar: 'الصفحة الرئيسية: بطاقتا «صافي ربح هذا الشهر» و«النقدية في الخزائن»', en: 'The home page: the two cards of this month’s net profit and the cash in the treasuries' },
  },

  /* ================= the blog's covers (13, 14) */
  {
    key: 'blog.accounting-for-education-centers.cover', role: 'owner', path: A('/accounting/treasuries'), views: DESK, wait: tid(TID.acc.treasuries),
    alt: { ar: '«الخزائن والورديات»: رصيد كل خزينة الآن وإجمالي النقدية، وورديات اليوم', en: 'Treasuries and shifts: each treasury’s balance now, the total cash, and today’s shifts' },
  },
  {
    key: 'blog.cash-drawer-shift.cover', role: 'owner', path: (k) => A(`/accounting/shifts/${F(k).shifts.closed}`), views: DESK, wait: tid(TID.acc.shift),
    prepare: async (k) => { await k.tid(TID.acc.shiftExpected).waitFor(); await k.settle(); },
    alt: { ar: 'تقرير وردية مغلقة: النقدية المتوقعة والمعدودة، وعجز 10 ج.م وسببه، والمسلَّم للخزينة الرئيسية', en: 'A closed shift’s report: the expected and counted cash, a 10 EGP shortage and its reason, and the handover to the main treasury' },
  },

  /* ================= Open Graph */
  og('og.feat.accounting', { ...POS, prepare: shiftReport,
    alt: { ar: 'الحسابات: تقرير وردية الصندوق في شاشة الاستقبال', en: 'Accounting: the cash shift report at the reception screen' } }),
  og('og.help.accounting', { role: 'owner', path: A('/accounting/treasuries'), wait: tid(TID.acc.treasuries),
    alt: { ar: 'الحسابات: الخزائن والورديات', en: 'Accounting: treasuries and shifts' } }),
  og('og.landing.accounting', { ...POS, prepare: expenseForm,
    alt: { ar: 'إيرادات ومصروفات أخرى في شاشة الاستقبال: مصروف ينتظر الاعتماد', en: 'Other income and expenses at the reception: an expense awaiting approval' } }),
];

void PHONE;
