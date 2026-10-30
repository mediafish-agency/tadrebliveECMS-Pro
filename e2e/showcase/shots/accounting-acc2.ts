/**
 * «الحسابات» ACC-2 (2026-10-30, docs/ACCOUNTING.md §16–§22): the pictures of /features/accounting's new rows and of
 *   help 46 vendors-and-bills                  the vendors, «إضافة مورد», a bill from receipts (the variance), on credit, a
 *                                              bill's page, its void, a vendor's page
 *   help 47 vendor-payments                    «سداد مورد», «جاري المالك», a manual allocation, the shift that counts it, an
 *                                              over-payment, a vendor's advance, a payment's void
 *   help 48 aging-and-balance-sheet            «ديون الموردين», «ديون الطلاب», «الميزانية», a comparison, the home page's tile
 *   help 50 period-lock-and-opening-balances   the lock's form, its confirmation, reopening, the wizard, unbilled receipts,
 *                                              the runs
 * on the seed's vendors (scripts/showcase/accounting.ts seedVendors). Nothing here records anything: every form and dialog
 * is left before its last button.
 */
import { TID } from '@ecms/shared';
import { A, ALL, DESK, scrollMain, tid, type Shot, type ShotKit } from '../lib/shot-kit.js';
import type { SeedFacts } from '../lib/world.js';

const V = (k: ShotKit): NonNullable<SeedFacts['accounting']>['vendors'] => {
  if (!k.facts.accounting?.vendors) throw new Error('no vendors in seed.json: run the showcase seed with its accounting step');
  return k.facts.accounting.vendors;
};
const dmy = (iso: string): string => iso.split('-').reverse().join('/');
const anchor = (k: ShotKit, days: number): string => {
  const d = new Date(`${k.facts.anchor}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** A Taiga select: open it, then the option whose text holds `text`. */
async function pick(k: ShotKit, testid: string, text: string | RegExp): Promise<void> {
  await k.tid(testid).click();
  await k.page.getByRole('option').filter({ hasText: text }).first().click();
  await k.settle();
}
/** A select with no test id of its own, inside a row that has one */
async function pickIn(k: ShotKit, row: string, text: string | RegExp): Promise<void> {
  await k.tid(row).locator('input').first().click();
  await k.page.getByRole('option').filter({ hasText: text }).first().click();
  await k.settle();
}
const settleForm = async (k: ShotKit): Promise<void> => { await k.page.keyboard.press('Tab'); await k.settle(); };

/* ------------------------------------------------------------------ forms, filled and left unsaved */

async function vendorForm(k: ShotKit): Promise<void> {
  const fill = (name: string, value: string) => k.tid(TID.form.field(name)).locator('input, textarea').first().fill(value);
  await fill('name', 'شركة النور لخدمات النظافة');
  await fill('contactName', k.t('أ. هشام', 'Mr. Hesham'));
  await fill('phone', '01000003021');
  await fill('taxId', '238-406-771');
  await settleForm(k);
}

/** «من أذون استلام»: the receipt not billed, the invoice 35 more than its 1,900: the variance shows */
async function billFromReceipt(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.billReceipt(V(k).unbilledReceipt)).waitFor();
  const check = k.tid(TID.acc.billReceipt(V(k).unbilledReceipt)).locator('input');
  if (!(await check.isChecked())) await check.check();
  await k.tid(TID.acc.billAmount).fill('1935');
  await k.tid(TID.acc.billVariance).waitFor();
  await k.tid(TID.acc.billReference).fill('INV-2026-0503');
  await k.tid(TID.acc.billDue).fill(dmy(anchor(k, 14)));
  await settleForm(k);
}

/** «مصروفات بالآجل»: two lines (an expense and a fixed asset) */
async function billOnCredit(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.billKind('expense')).click();
  await pick(k, TID.acc.billLineAccount(0), '5206');
  await k.tid(TID.acc.billLineAmount(0)).fill('1200');
  await k.tid(TID.acc.billLine(0)).locator('.memo input').fill(k.t('أحبار طابعة الإيصالات', 'Receipt printer ink'));
  await k.tid(TID.acc.billAddLine).click();
  await pick(k, TID.acc.billLineAccount(1), '1201');
  await k.tid(TID.acc.billLineAmount(1)).fill('4800');
  await k.tid(TID.acc.billLine(1)).locator('.memo input').fill(k.t('طابعة مستندات للإدارة', 'An office printer'));
  await k.tid(TID.acc.billReference).fill('AML-5688');
  await k.tid(TID.acc.billDue).fill(dmy(anchor(k, 30)));
  await settleForm(k);
}

const billRows = (k: ShotKit) => k.page.locator('[data-testid^="acc-pay-bill-"]').first().waitFor({ timeout: 20_000 });

/** «سداد مورد»: from the bank, oldest first */
async function payForm(k: ShotKit): Promise<void> {
  await billRows(k);
  await k.tid(TID.acc.payAmount).fill('3500');
  await pick(k, TID.acc.payTreasury, k.t('الحساب البنكي', 'Bank account'));
  await k.tid(TID.acc.payReference).fill('TR-90417');
  await k.tid(TID.acc.payUnallocated).waitFor();
  await settleForm(k);
}

/** the same, from the owner's pocket */
async function payOwner(k: ShotKit): Promise<void> {
  await billRows(k);
  await k.tid(TID.acc.payAmount).fill('500');
  await pick(k, TID.acc.payTreasury, k.t('جاري المالك', 'Owner'));
  await k.tid(TID.acc.payNote).fill(k.t('سدّده المالك من حسابه', 'The owner paid it himself'));
  await settleForm(k);
}

/** a manual allocation over the vendor's two bills: the newer one first */
async function payManual(k: ShotKit): Promise<void> {
  await billRows(k);
  await k.tid(TID.acc.payAmount).fill('1000');
  await k.tid(TID.acc.payAuto).click();
  await k.tid(TID.acc.payBill(V(k).bills.credit)).locator('input').fill('400');
  await k.tid(TID.acc.payBill(V(k).bills.credit2)).locator('input').fill('600');
  await settleForm(k);
}

/** over-payment: 350 left as the vendor's advance */
async function payOver(k: ShotKit): Promise<void> {
  await billRows(k);
  await k.tid(TID.acc.payAmount).fill('2000');
  await pick(k, TID.acc.payTreasury, k.t('الخزينة الرئيسية', 'Main treasury'));
  await k.tid(TID.acc.payUnallocated).waitFor();
  await settleForm(k);
}

async function voidBill(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.vendorDocVoid).click();
  await k.tid(TID.acc.docVoidReason).waitFor();
  await k.tid(TID.acc.docVoidReason).fill(k.t('الفاتورة مسجلة بمبلغ خطأ', 'The bill was recorded with a wrong amount'));
  await k.settle();
}

/** the sheet's lower half: liabilities, equity and the two result rows */
async function toResult(k: ShotKit): Promise<void> {
  await scrollMain(k, tid(TID.acc.bsTotal('assets')), 60);
  await k.settle();
}

async function compare(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.bsCompare).fill(dmy(V(k).lockDate));
  await k.page.keyboard.press('Tab');
  await k.tid(TID.acc.bsApply).click();
  await k.page.locator(`${tid(TID.acc.balanceSheet)} thead th`).nth(2).waitFor({ timeout: 20_000 });
  await k.settle();
}

/** «إقفال حتى تاريخ»: a later date than last month's lock, its checks */
async function lockDate(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.lockDate).fill(dmy(anchor(k, -1)));
  await k.page.keyboard.press('Tab');
  await k.settle();
}
async function lockConfirm(k: ShotKit): Promise<void> {
  await lockDate(k);
  await k.tid(TID.acc.lockSave).click();
  await k.tid(TID.acc.lockConfirm).waitFor();
  await k.settle();
}
/** «فتح فترة مغلقة», the owner's */
async function unlockForm(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.lockReason).fill(k.t('تصحيح فاتورة مورد سُجلت بمبلغ خطأ', 'Correcting a vendor bill recorded with a wrong amount'));
  await k.page.locator('input[name="back"]').fill(dmy(anchor(k, -60)));
  await k.page.keyboard.press('Tab');
  await scrollMain(k, tid(TID.acc.lockReason), 170);
  await k.settle();
}

/** the wizard: a vendor's balance and two accounts */
async function openingForm(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.openingDate).fill(dmy(anchor(k, -1)));
  await k.tid(TID.acc.openingMemo).fill(k.t('أرصدة أول استخدام النظام', 'Balances when we started using the system'));
  await k.tid(TID.acc.openingAddVendor).click();
  await pickIn(k, TID.acc.openingVendor(0), 'ورشة التبريد');
  await k.tid(TID.acc.openingVendorAmount(0)).fill('800');
  await k.tid(TID.acc.openingAddLine).click();
  await pick(k, TID.acc.openingLineAccount(0), '1201');
  await k.tid(TID.acc.openingLineDebit(0)).fill('12000');
  await k.tid(TID.acc.openingAddLine).click();
  await pick(k, TID.acc.openingLineAccount(1), '3101');
  await k.tid(TID.acc.openingLineCredit(1)).fill('10000');
  await settleForm(k);
}

/** the wizard refuses a vendor with goods receipts not billed: it says so under the vendor's row */
async function openingUnbilled(k: ShotKit): Promise<void> {
  await k.tid(TID.acc.openingAddVendor).click();
  await pickIn(k, TID.acc.openingVendor(0), 'مكتبة الأمل');
  await k.tid(TID.acc.openingVendorAmount(0)).fill('1900');
  await k.tid(TID.acc.openingUnbilled(0)).waitFor();
  await settleForm(k);
}

const owner = { role: 'owner' as const };
const vendorsPage = { ...owner, path: A('/accounting/vendors'), wait: tid(TID.acc.vendorsTotal) };
const billNew = (q: (k: ShotKit) => string) => ({ ...owner, path: (k: ShotKit) => A(`/accounting/vendor-bills/new?${q(k)}`), wait: tid(TID.acc.billNew) });
const payNew = (id: (k: ShotKit) => number) => ({ ...owner, path: (k: ShotKit) => A(`/accounting/vendor-payments/new?vendorId=${id(k)}`), wait: tid(TID.acc.payNew) });
const fromReceipt = billNew((k) => `vendorId=${V(k).ids.books}&receiptId=${V(k).unbilledReceipt}`);
const onCredit = billNew((k) => `vendorId=${V(k).ids.office}`);
const aging = { ...owner, path: A('/accounting/aging'), wait: tid(TID.acc.agingLedger) };
const sheet = { ...owner, path: A('/accounting/balance-sheet'), wait: tid(TID.acc.bsBalanced) };
const lock = { ...owner, path: A('/accounting/period-lock'), wait: tid(TID.acc.lockCurrent) };
const opening = { ...owner, path: A('/accounting/opening'), wait: tid(TID.acc.openingDate) };

const ALT = {
  vendors: { ar: '«الموردون وفواتيرهم»: المستحق للموردين والمستحق حتى اليوم والمتأخر والدفعات المقدمة وأذون بلا فاتورة، ثم كل مورد برصيده وفواتيره المفتوحة', en: 'Vendors and bills: owed to vendors, due by today, overdue, advances and receipts not billed, then every vendor with its balance and open bills' },
  bill: { ar: '«فاتورة مورد جديدة» من إذن استلام: قيمة البضاعة المستلمة 1,900، ومبلغ فاتورة المورد 1,935، وفرق سعر بالزيادة 35', en: 'A new vendor bill from a goods receipt: value received 1,900, the vendor invoice 1,935, a price variance up of 35' },
  pay: { ar: '«سداد مورد»: المبلغ والخزينة ورقم التحويل، وتوزيعه تلقائيًا على فواتير المورد بدءًا بالأقدم', en: 'Pay a vendor: the amount, the treasury and the transfer number, allocated automatically to the vendor’s bills oldest first' },
  aging: { ar: '«أعمار الديون»، «ديون الموردين»: لكل مورد ما لم يُستحق بعد وما تأخر 0–30 و31–60 و61–90 وأكثر من 90 يومًا، والإجمالي مطابق لرصيد الحساب', en: 'Aging, payables: each vendor’s amounts not due yet and 0–30, 31–60, 61–90 and over 90 days late, the total matching the account’s balance' },
  sheet: { ar: '«الميزانية»: الأصول والخصوم وحقوق الملكية في تاريخ، وصافي ربح العام حتى التاريخ، و«الميزانية متوازنة»', en: 'The balance sheet: assets, liabilities and equity at a date, this year’s result, and the note that it balances' },
  lock: { ar: '«إقفال الفترة»: الفترة مغلقة حتى آخر الشهر الماضي، و«تاريخ الإقفال»، وما يتركه خلفه من مصروفات منتظرة وورديات مفتوحة، و«سجل الإقفال»', en: 'The period lock: locked until the end of last month, the lock date, what it leaves behind (expenses waiting, open shifts), and the lock history' },
  opening: { ar: '«الأرصدة الافتتاحية»: رصيد مورد يصبح فاتورة افتتاحية، وأصل ثابت ورأس مال، والفرق على «أرصدة افتتاحية»', en: 'Opening balances: a vendor’s balance that becomes an opening bill, a fixed asset and capital, the difference on “Opening balances”' },
} as const;

export const ACC2_SHOTS: Shot[] = [
  /* ================= /features/accounting */
  { key: 'feat.accounting.vendors', ...vendorsPage, views: DESK, alt: ALT.vendors },
  { key: 'feat.accounting.vendor-bill', ...fromReceipt, views: DESK, prepare: billFromReceipt, highlights: [{ target: tid(TID.acc.billVariance) }], alt: ALT.bill },
  { key: 'feat.accounting.vendor-pay', ...payNew((k) => V(k).ids.office), views: DESK, prepare: payForm, alt: ALT.pay },
  { key: 'feat.accounting.aging', ...aging, views: DESK, alt: ALT.aging },
  { key: 'feat.accounting.balance-sheet', ...sheet, views: ALL, prepare: toResult, alt: ALT.sheet },
  { key: 'feat.accounting.period-lock', ...lock, views: DESK, prepare: lockDate, alt: ALT.lock },
  { key: 'feat.accounting.opening', ...opening, views: DESK, prepare: openingForm, alt: ALT.opening },

  /* ================= help 46 «الموردون وفواتيرهم» */
  { key: 'help.vendors-and-bills.step1', ...vendorsPage, views: DESK, highlights: [{ target: tid(TID.acc.vendorsTotal), step: 1 }], alt: ALT.vendors },
  {
    key: 'help.vendors-and-bills.step2', ...owner, path: A('/m/inv-supplier/new'), views: DESK, wait: tid(TID.form.root), prepare: vendorForm,
    alt: { ar: '«إضافة مورد»: اسم المورد واسم المسؤول ورقم الهاتف ورقم التسجيل الضريبي', en: 'Add a vendor: the name, the contact person, the phone and the tax ID' },
  },
  { key: 'help.vendors-and-bills.step3', ...fromReceipt, views: DESK, prepare: billFromReceipt, highlights: [{ target: tid(TID.acc.billVariance), step: 3 }], alt: ALT.bill },
  {
    key: 'help.vendors-and-bills.step4', ...onCredit, views: DESK, prepare: billOnCredit,
    alt: { ar: '«مصروفات بالآجل»: بند على «أدوات ومستلزمات» وبند على أصل ثابت، ورقم فاتورة المورد وتاريخ الاستحقاق', en: 'Expenses on credit: a line on Supplies and one on a fixed asset, the vendor invoice number and the due date' },
  },
  {
    key: 'help.vendors-and-bills.step5', ...owner, path: (k) => A(`/m/vendor-bill/${V(k).bills.receipt}`), views: DESK, wait: tid(TID.acc.vendorDocPanel),
    alt: { ar: 'صفحة الفاتورة: المتبقي عليها، وإذن الاستلام وفرق السعر، والمبالغ المسددة منها', en: 'A bill’s page: what is left to pay, the goods receipt and the price variance, and the payments on it' },
  },
  {
    key: 'help.vendors-and-bills.step6', ...owner, path: (k) => A(`/m/vendor-bill/${V(k).bills.decor}`), views: DESK, wait: tid(TID.acc.vendorDocVoid), prepare: voidBill,
    alt: { ar: 'إلغاء فاتورة مورد: السبب، وقيد عكسي بتاريخ اليوم، وما سُدد منها يعود دفعة مقدمة', en: 'Voiding a vendor bill: the reason, a reversal dated today, and what was paid on it back as an advance' },
  },
  {
    key: 'help.vendors-and-bills.step7', ...owner, path: (k) => A(`/accounting/vendors/${V(k).ids.books}`), views: DESK, wait: tid(TID.acc.vendorOpenBills),
    prepare: async (k) => { await scrollMain(k, tid(TID.acc.vendorOpenBills), 60); await k.settle(); },
    alt: { ar: 'صفحة المورد: الفواتير المفتوحة، وأذون استلام بلا فاتورة مع «تسجيل فاتورتها»، وكشف الحساب', en: 'A vendor’s page: open bills, goods receipts not billed with “Record its bill”, and the statement' },
  },

  /* ================= help 47 «سداد الموردين» */
  { key: 'help.vendor-payments.step1', ...payNew((k) => V(k).ids.office), views: DESK, prepare: payForm, highlights: [{ target: tid(TID.acc.payTreasury), step: 1 }], alt: ALT.pay },
  {
    key: 'help.vendor-payments.step2', ...payNew((k) => V(k).ids.office), views: DESK, prepare: payOwner, highlights: [{ target: tid(TID.acc.payTreasury), step: 2 }],
    alt: { ar: '«سداد مورد» من «جاري المالك»: سدّده المالك بنفسه فلا تخرج نقدية من أي خزينة', en: 'A vendor payment from the owner’s current account: the owner paid it himself, so no treasury’s cash leaves' },
  },
  {
    key: 'help.vendor-payments.step3', ...payNew((k) => V(k).ids.office), views: DESK, prepare: payManual, highlights: [{ target: tid(TID.acc.payAuto), step: 3 }],
    alt: { ar: 'التوزيع يدويًا: «تلقائي (الأقدم أولًا)» مغلق، ومبلغ لكل فاتورة', en: 'A manual allocation: “Automatic (oldest first)” off, an amount for each bill' },
  },
  {
    key: 'help.vendor-payments.step4', ...owner, path: (k) => A(`/accounting/shifts/${V(k).shift}`), views: DESK, wait: tid(TID.acc.shiftExpected),
    alt: { ar: 'تقرير الوردية: «سداد الموردين» بين بنود النقدية حتى النقدية المتوقعة', en: 'The shift report: vendor payments among the cash lines up to the expected cash' },
  },
  {
    key: 'help.vendor-payments.step5', ...payNew((k) => V(k).ids.workshop), views: DESK, prepare: payOver, highlights: [{ target: tid(TID.acc.payUnallocated), step: 5 }],
    alt: { ar: 'مبلغ أكبر من المتبقي: «يبقى دفعة مقدمة للمورد»', en: 'More than is left to pay: “Left as an advance to the vendor”' },
  },
  {
    key: 'help.vendor-payments.step6', ...owner, path: (k) => A(`/accounting/vendors/${V(k).ids.decor}`), views: DESK, wait: tid(TID.acc.vendorApplyAdvance), highlights: [{ target: tid(TID.acc.vendorApplyAdvance), step: 6 }],
    alt: { ar: 'صفحة مورد لديه دفعة مقدمة وفاتورة مفتوحة: «خصمها من الفواتير المفتوحة»', en: 'A vendor holding an advance with an open bill: “Apply it to the open bills”' },
  },
  {
    key: 'help.vendor-payments.step7', ...owner, path: (k) => A(`/m/vendor-payment/${V(k).payments.owner}`), views: DESK, wait: tid(TID.acc.vendorDocVoid), prepare: voidBill,
    alt: { ar: 'إلغاء سداد من «جاري المالك»: يعود المبلغ إلى «جاري المالك»، وتعود الفواتير التي سددها مفتوحة', en: 'Voiding a payment from the owner’s current account: the amount goes back there and the bills it paid reopen' },
  },

  /* ================= help 48 «أعمار الديون والميزانية» */
  { key: 'help.aging-and-balance-sheet.step1', ...aging, views: DESK, highlights: [{ target: tid(TID.acc.agingLedger), step: 1 }], alt: ALT.aging },
  {
    key: 'help.aging-and-balance-sheet.step2', ...owner, path: A('/accounting/aging?kind=ar'), views: DESK, wait: tid(TID.acc.agingGroup),
    prepare: async (k) => { await k.tid(TID.acc.agingRow(0)).waitFor({ timeout: 20_000 }); await k.settle(); },
    highlights: [{ target: tid(TID.acc.agingGroup), step: 2 }, { target: tid(TID.acc.agingTeacher), step: 2 }, { target: tid(TID.acc.agingGrade), step: 2 }],
    alt: { ar: '«ديون الطلاب»: تصفية بالمجموعة والمدرس والصف الدراسي، ولكل طالب مستحقاته حسب أيام التأخير ورصيده الدائن والصافي', en: 'Receivables: filters by group, teacher and grade, and each student’s dues by days late, their credit and the net' },
  },
  { key: 'help.aging-and-balance-sheet.step3', ...sheet, views: DESK, prepare: toResult, highlights: [{ target: tid(TID.acc.bsResult), step: 3 }], alt: ALT.sheet },
  {
    key: 'help.aging-and-balance-sheet.step4', ...sheet, views: DESK, prepare: compare,
    alt: { ar: '«الميزانية» بعمود مقارنة بتاريخ آخر الشهر الماضي', en: 'The balance sheet with a column comparing the end of last month' },
  },
  {
    key: 'help.aging-and-balance-sheet.step5', ...owner, path: A('/'), views: DESK, wait: tid('kpi-activeStudents'), highlights: [{ target: tid('kpi-payables'), step: 5 }],
    alt: { ar: 'الصفحة الرئيسية: بطاقة «المستحق للموردين» وتحتها «مستحق حتى اليوم»', en: 'The home page: the “Owed to vendors” card with what is due by today under it' },
  },

  /* ================= help 50 «إقفال الفترة والأرصدة الافتتاحية» */
  { key: 'help.period-lock-and-opening-balances.step1', ...lock, views: DESK, prepare: lockDate, highlights: [{ target: tid(TID.acc.lockChecks), step: 1 }], alt: ALT.lock },
  {
    key: 'help.period-lock-and-opening-balances.step2', ...lock, views: DESK, prepare: lockConfirm,
    alt: { ar: 'تأكيد إغلاق الفترة: لن يُسجَّل بعد ذلك أي مستند بتاريخ في هذه الفترة', en: 'Confirming the lock: no document dated in this period can be recorded afterwards' },
  },
  {
    key: 'help.period-lock-and-opening-balances.step3', ...lock, views: DESK, prepare: unlockForm,
    alt: { ar: '«فتح فترة مغلقة» لصاحب المركز: تاريخ أقدم أو تركه فارغًا، والسبب، و«سجل الإقفال»', en: 'Reopening a locked period, for the owner: an earlier date or none, the reason, and the lock history' },
  },
  { key: 'help.period-lock-and-opening-balances.step4', ...opening, views: DESK, prepare: openingForm, highlights: [{ target: tid(TID.acc.openingBalance), step: 4 }], alt: ALT.opening },
  {
    key: 'help.period-lock-and-opening-balances.step5', ...opening, views: DESK, prepare: openingUnbilled, highlights: [{ target: tid(TID.acc.openingUnbilled(0)), step: 5 }],
    alt: { ar: 'مورد له أذون استلام بلا فاتورة: يطلب النظام تسجيل فواتيرها أولًا، ثم رصيده بعد خصم قيمتها', en: 'A vendor with goods receipts not billed: the system asks for their bills first, then its balance less their value' },
  },
  {
    key: 'help.period-lock-and-opening-balances.step6', ...opening, views: DESK, prepare: async (k) => { await scrollMain(k, tid(TID.acc.openingRuns), 60); await k.settle(); },
    alt: { ar: '«الأرصدة المسجلة من قبل»: كل تسجيل بتاريخه وبيانه وفواتير الموردين', en: 'Balances recorded before: each run with its date, memo and vendor bills' },
  },
];
