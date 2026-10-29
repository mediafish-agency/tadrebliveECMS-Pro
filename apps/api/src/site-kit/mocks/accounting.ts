/**
 * «الحسابات» (2026-10-29, docs/ACCOUNTING.md): the site's INTERACTIVE mock screen `accounting` — four screens of the live
 * app the visitor switches between with tabs (index.ts accountingFigure: a native radio group, CSS only):
 *   shift    the reception screen's «إغلاق وردية الصندوق»: the shift's cash rows, the expected and counted cash, the
 *            difference «عجز» and its reason, the handover (apps/web/public/i18n/pos `shift.*`, `header.shiftExpected`)
 *   cash     «إيرادات ومصروفات أخرى»: its four actions, an expense with its category, amount and payee, the daily limit's
 *            approval notice, beside a printed «إذن صرف نقدية» (pos `cash.*`, `voucher.*`)
 *   income   «قائمة الدخل»: this month against the previous one, account by account, and the net profit
 *            (i18n/accounting `reports.*`)
 *   trial    «ميزان المراجعة»: the period's debit and credit movements per account, the totals equal, «الميزان متوازن»
 * Same rules as screens.ts: the `.ui` element of each screen, drawn `--w` × `--h` em (1em = 10px, scaled to its frame by
 * the CSS; `--h` measured, `--h-narrow` its height under the narrow rules of _mock-acc.scss), static markup authored
 * here, never data (index.ts wraps it with trusted()). Labels are the app's own; every name and amount is FICTITIOUS and
 * consistent: the shift's expected cash adds up, the income statement's totals and net, the trial balance's equal sides.
 */
import type { L } from '@ecms/shared';

export type AccTab = 'shift' | 'cash' | 'income' | 'trial';

export interface AccPanel {
  key: AccTab;
  /** the tab's site icon (icons.ts) */
  icon: string;
  label: L;
  /** the browser bar's path */
  path: string;
  ui: L;
  /** what the drawing shows, for screen readers (the drawing itself is `aria-hidden`) */
  summary: L;
}

/* ------------------------------------------------------------------ 1. «إغلاق وردية الصندوق» */

const SHIFT_UI: L = {
  ar: `
    <div class="ui acc acc-shift" style="--w:var(--acc-w, 72);--h:58;--h-narrow:75">
      <div class="acc-top"><div class="acc-brand"><span class="m-chev"></span><b>شاشة الاستقبال</b></div>
        <span class="acc-chip"><svg class="i"><use href="#i-wallet"/></svg><b class="m-ltr">SH-2026-000214</b><small>المتوقع: <span class="m-ltr">1,745 ج.م</span></small></span></div>
      <div class="m-card acc-dlg">
        <div class="acc-h"><b>إغلاق وردية الصندوق</b><span class="m-chip">صندوق الاستقبال · نهى سعيد</span></div>
        <dl class="acc-rows">
          <div><dt>رصيد البداية</dt><dd class="m-ltr">300 ج.م</dd></div>
          <div><dt>إيصالات نقدية</dt><dd class="m-ltr">2,150 ج.م</dd></div>
          <div><dt>مبيعات البيع السريع</dt><dd class="m-ltr">120 ج.م</dd></div>
          <div><dt>إيرادات متنوعة</dt><dd class="m-ltr">45 ج.م</dd></div>
          <div><dt>مصروفات</dt><dd class="m-ltr neg">−150 ج.م</dd></div>
          <div class="adv"><dt>مصروفات في انتظار الاعتماد (عهدة)</dt><dd class="m-ltr neg">−220 ج.م</dd></div>
          <div><dt>إيداع نقدية</dt><dd class="m-ltr">500 ج.م</dd></div>
          <div><dt>سحب نقدية</dt><dd class="m-ltr neg">−1,000 ج.م</dd></div>
          <div class="tot"><dt>النقدية المتوقعة</dt><dd class="m-ltr">1,745 ج.م</dd></div>
        </dl>
        <div class="acc-form">
          <div class="m-field focus"><span class="k">النقدية المعدودة</span><b class="m-ltr">1,735</b></div>
          <p class="acc-var"><svg class="i"><use href="#i-circle-alert"/></svg><b>عجز:</b> <span class="m-ltr">10 ج.م</span></p>
          <div class="m-field"><span class="k">سبب الفرق</span><b>فرق في الفكة</b></div>
          <div class="m-field"><span class="k">تسليم للخزينة الرئيسية (اختياري)</span><b class="m-ltr">1,435</b></div>
          <span class="m-btn ink"><svg class="i"><use href="#i-printer"/></svg>إغلاق الوردية وطباعة التقرير</span>
        </div>
      </div>
    </div>
  `,
  en: `
    <div class="ui acc acc-shift" style="--w:var(--acc-w, 72);--h:58;--h-narrow:75">
      <div class="acc-top"><div class="acc-brand"><span class="m-chev"></span><b>Reception screen</b></div>
        <span class="acc-chip"><svg class="i"><use href="#i-wallet"/></svg><b class="m-ltr">SH-2026-000214</b><small>Expected: <span class="m-ltr">EGP 1,745</span></small></span></div>
      <div class="m-card acc-dlg">
        <div class="acc-h"><b>Close the cash shift</b><span class="m-chip">Reception drawer · Noha Saeed</span></div>
        <dl class="acc-rows">
          <div><dt>Opening float</dt><dd class="m-ltr">EGP 300</dd></div>
          <div><dt>Cash receipts</dt><dd class="m-ltr">EGP 2,150</dd></div>
          <div><dt>Walk-in sales</dt><dd class="m-ltr">EGP 120</dd></div>
          <div><dt>Other income</dt><dd class="m-ltr">EGP 45</dd></div>
          <div><dt>Expenses</dt><dd class="m-ltr neg">−EGP 150</dd></div>
          <div class="adv"><dt>Expenses awaiting approval (advances)</dt><dd class="m-ltr neg">−EGP 220</dd></div>
          <div><dt>Cash in</dt><dd class="m-ltr">EGP 500</dd></div>
          <div><dt>Cash out</dt><dd class="m-ltr neg">−EGP 1,000</dd></div>
          <div class="tot"><dt>Expected cash</dt><dd class="m-ltr">EGP 1,745</dd></div>
        </dl>
        <div class="acc-form">
          <div class="m-field focus"><span class="k">Counted cash</span><b class="m-ltr">1,735</b></div>
          <p class="acc-var"><svg class="i"><use href="#i-circle-alert"/></svg><b>Short:</b> <span class="m-ltr">EGP 10</span></p>
          <div class="m-field"><span class="k">Reason for the difference</span><b>Short on change</b></div>
          <div class="m-field"><span class="k">Hand over to the main treasury (optional)</span><b class="m-ltr">1,435</b></div>
          <span class="m-btn ink"><svg class="i"><use href="#i-printer"/></svg>Close the shift and print the report</span>
        </div>
      </div>
    </div>
  `,
};

/* ------------------------------------------------------------------ 2. «إيرادات ومصروفات أخرى» */

const CASH_UI: L = {
  ar: `
    <div class="ui acc acc-cash" style="--w:var(--acc-w, 72);--h:58;--h-narrow:75">
      <div class="m-card acc-dlg">
        <div class="acc-h"><b>إيرادات ومصروفات أخرى</b></div>
        <div class="acc-acts"><span>إيراد متنوع</span><span class="on">مصروف</span><span>إيداع نقدية</span><span>سحب نقدية</span></div>
        <span class="k acc-k">البند</span>
        <div class="acc-cats"><span>الإيجار</span><span class="on">كهرباء ومياه وإنترنت</span><span>صيانة</span><span>أدوات ومستلزمات</span><span>مصروفات متنوعة</span></div>
        <div class="acc-two">
          <div class="m-field"><span class="k">المبلغ</span><b class="m-ltr">380</b></div>
          <div class="m-field"><span class="k">المستفيد (اختياري)</span><b>شركة المياه</b></div>
        </div>
        <span class="m-btn line acc-photo"><svg class="i"><use href="#i-camera"/></svg>إرفاق صورة الإيصال</span>
        <p class="acc-where">يُسجَّل على صندوق ورديتك <span class="m-ltr">SH-2026-000214</span> (صندوق الاستقبال).</p>
        <p class="acc-warn"><svg class="i"><use href="#i-hourglass"/></svg><span>مصروفاتك اليوم حتى الآن <span class="m-ltr">900 ج.م</span>، وبهذا المصروف تتجاوز حد المصروفات اليومي (<span class="m-ltr">1,000 ج.م</span>)، لذلك يُسجَّل في انتظار اعتماد صاحب المركز أو المحاسب، وتخرج نقديته من الصندوق عهدةً باسمك.</span></p>
        <span class="m-btn ink acc-send"><svg class="i"><use href="#i-check"/></svg>تسجيل</span>
      </div>
      <div class="acc-voucher">
        <b class="c">إذن صرف نقدية</b>
        <span class="c m-ltr">EX-2026-000317</span>
        <div class="rule"></div>
        <div class="row"><span>البند</span><b>صيانة</b></div>
        <div class="row"><span>المستفيد</span><b>ورشة النجارة</b></div>
        <div class="row"><span>الوردية</span><b class="m-ltr">SH-2026-000214</b></div>
        <div class="row big"><span>المبلغ</span><b class="m-ltr">150 ج.م</b></div>
        <div class="rule"></div>
        <span class="sig">توقيع المستلم</span>
      </div>
    </div>
  `,
  en: `
    <div class="ui acc acc-cash" style="--w:var(--acc-w, 72);--h:58;--h-narrow:75">
      <div class="m-card acc-dlg">
        <div class="acc-h"><b>Other income and expenses</b></div>
        <div class="acc-acts"><span>Other income</span><span class="on">Expense</span><span>Cash in</span><span>Cash out</span></div>
        <span class="k acc-k">Category</span>
        <div class="acc-cats"><span>Rent</span><span class="on">Electricity, water and internet</span><span>Maintenance</span><span>Supplies</span><span>Miscellaneous expenses</span></div>
        <div class="acc-two">
          <div class="m-field"><span class="k">Amount</span><b class="m-ltr">380</b></div>
          <div class="m-field"><span class="k">Payee (optional)</span><b>The water company</b></div>
        </div>
        <span class="m-btn line acc-photo"><svg class="i"><use href="#i-camera"/></svg>Attach the receipt's photo</span>
        <p class="acc-where">Recorded on your shift <span class="m-ltr">SH-2026-000214</span>'s drawer (Reception drawer).</p>
        <p class="acc-warn"><svg class="i"><use href="#i-hourglass"/></svg><span>Your expenses so far today are <span class="m-ltr">EGP 900</span>; this one takes you past the daily expense limit (<span class="m-ltr">EGP 1,000</span>), so it waits for the owner's or the accountant's approval, and its cash leaves the drawer as an advance in your name.</span></p>
        <span class="m-btn ink acc-send"><svg class="i"><use href="#i-check"/></svg>Record</span>
      </div>
      <div class="acc-voucher">
        <b class="c">Cash payment voucher</b>
        <span class="c m-ltr">EX-2026-000317</span>
        <div class="rule"></div>
        <div class="row"><span>Category</span><b>Maintenance</b></div>
        <div class="row"><span>Payee</span><b>The carpentry workshop</b></div>
        <div class="row"><span>Shift</span><b class="m-ltr">SH-2026-000214</b></div>
        <div class="row big"><span>Amount</span><b class="m-ltr">EGP 150</b></div>
        <div class="rule"></div>
        <span class="sig">Receiver's signature</span>
      </div>
    </div>
  `,
};

/* ------------------------------------------------------------------ 3. «قائمة الدخل» */

/** [code, ar, en, this month, last month] — revenue 43,995 / 40,410, expenses 27,580 / 26,750, net 16,415 / 13,660 */
const REVENUE: [string, string, string, string, string][] = [
  ['4101', 'رسوم الدراسة', 'Tuition fees', '38,400', '35,250'],
  ['4103', 'رسوم الحصص', 'Session fees', '4,320', '3,960'],
  ['4105', 'إيرادات متنوعة', 'Other income', '1,275', '1,200'],
];
const EXPENSES: [string, string, string, string, string][] = [
  ['5201', 'أجور المدرسين', "Teachers' fees", '14,500', '13,200'],
  ['5203', 'الإيجار', 'Rent', '6,000', '6,000'],
  ['5202', 'رواتب الموظفين', 'Staff salaries', '4,500', '4,500'],
  ['5204', 'كهرباء ومياه وإنترنت', 'Electricity, water and internet', '1,380', '1,250'],
  ['5205', 'تسويق وإعلانات', 'Marketing and ads', '1,200', '1,800'],
];

function incomeUi(lang: 'ar' | 'en'): string {
  const ar = lang === 'ar';
  const cur = ar ? 'ج.م' : 'EGP';
  const money = (v: string) => (ar ? `${v} ${cur}` : `${cur} ${v}`);
  const row = (r: [string, string, string, string, string]) =>
    `<tr><td><span class="code m-ltr">${r[0]}</span> ${ar ? r[1] : r[2]}</td><td class="n m-ltr">${money(r[3])}</td><td class="n m-ltr">${money(r[4])}</td></tr>`;
  return `
    <div class="ui acc acc-report" style="--w:var(--acc-w, 72);--h:58;--h-narrow:75">
      <div class="acc-top"><div class="acc-brand"><span class="m-chev"></span><b>${ar ? 'التقارير المالية' : 'Financial reports'}</b></div></div>
      <div class="acc-tabs-ui"><span>${ar ? 'ميزان المراجعة' : 'Trial balance'}</span><span>${ar ? 'دفتر الأستاذ' : 'Account ledger'}</span><span>${ar ? 'دفتر النقدية' : 'Cash book'}</span><span class="on">${ar ? 'قائمة الدخل' : 'Income statement'}</span><span>${ar ? 'المصروفات حسب البند' : 'Expenses by category'}</span></div>
      <div class="m-card acc-table">
        <table>
          <thead><tr><th>${ar ? 'الحساب' : 'Account'}</th><th class="n"><span class="m-ltr">01/10/2026 – 29/10/2026</span></th><th class="n"><span class="m-ltr">02/09/2026 – 30/09/2026</span></th></tr></thead>
          <tbody>
            <tr class="head"><td colspan="3">${ar ? 'الإيرادات' : 'Revenue'}</td></tr>
            ${REVENUE.map(row).join('')}
            <tr class="total"><th>${ar ? 'إجمالي الإيرادات' : 'Total revenue'}</th><td class="n m-ltr">${money('43,995')}</td><td class="n m-ltr">${money('40,410')}</td></tr>
            <tr class="head"><td colspan="3">${ar ? 'المصروفات' : 'Expenses'}</td></tr>
            ${EXPENSES.map(row).join('')}
            <tr class="total"><th>${ar ? 'إجمالي المصروفات' : 'Total expenses'}</th><td class="n m-ltr">${money('27,580')}</td><td class="n m-ltr">${money('26,750')}</td></tr>
          </tbody>
          <tfoot><tr><th>${ar ? 'صافي الربح' : 'Net profit'}</th><th class="n m-ltr">${money('16,415')}</th><th class="n m-ltr">${money('13,660')}</th></tr></tfoot>
        </table>
      </div>
    </div>
  `;
}

/* ------------------------------------------------------------------ 4. «ميزان المراجعة» */

/** [code, ar, en, debit, credit] — the period's movements; both sides total 156,265 */
const TRIAL: [string, string, string, string, string][] = [
  ['1101', 'الخزينة الرئيسية', 'Main treasury', '39,295', '19,500'],
  ['110201', 'صندوق الاستقبال', 'Reception drawer', '9,840', '8,095'],
  ['110301', 'الحساب البنكي', 'Bank account', '15,000', '6,000'],
  ['1105', 'مدينون — الطلاب', 'Receivables — students', '42,720', '38,910'],
  ['2103', 'أرصدة دائنة للطلاب (مقدمات)', 'Student credit (advances)', '38,910', '41,040'],
  ['4101', 'رسوم الدراسة', 'Tuition fees', '0', '38,400'],
  ['4103', 'رسوم الحصص', 'Session fees', '0', '4,320'],
  ['5202', 'رواتب الموظفين', 'Staff salaries', '4,500', '0'],
  ['5203', 'الإيجار', 'Rent', '6,000', '0'],
];

function trialUi(lang: 'ar' | 'en'): string {
  const ar = lang === 'ar';
  const row = (r: [string, string, string, string, string]) =>
    `<tr><td><span class="code m-ltr">${r[0]}</span> ${ar ? r[1] : r[2]}</td><td class="n m-ltr">${r[3]}</td><td class="n m-ltr">${r[4]}</td></tr>`;
  return `
    <div class="ui acc acc-report" style="--w:var(--acc-w, 72);--h:58;--h-narrow:75">
      <div class="acc-top"><div class="acc-brand"><span class="m-chev"></span><b>${ar ? 'التقارير المالية' : 'Financial reports'}</b></div>
        <span class="m-chip ok acc-ok"><svg class="i"><use href="#i-circle-check"/></svg>${ar ? 'الميزان متوازن' : 'The trial balance balances'}</span></div>
      <div class="acc-tabs-ui"><span class="on">${ar ? 'ميزان المراجعة' : 'Trial balance'}</span><span>${ar ? 'دفتر الأستاذ' : 'Account ledger'}</span><span>${ar ? 'دفتر النقدية' : 'Cash book'}</span><span>${ar ? 'قائمة الدخل' : 'Income statement'}</span><span>${ar ? 'المصروفات حسب البند' : 'Expenses by category'}</span></div>
      <div class="m-card acc-table">
        <table>
          <thead>
            <tr><th rowspan="2">${ar ? 'الحساب' : 'Account'}</th><th colspan="2" class="n">${ar ? 'الحركة' : 'Movement'}</th></tr>
            <tr><th class="n">${ar ? 'مدين' : 'Debit'}</th><th class="n">${ar ? 'دائن' : 'Credit'}</th></tr>
          </thead>
          <tbody>${TRIAL.map(row).join('')}</tbody>
          <tfoot><tr><th>${ar ? 'الإجمالي' : 'Total'}</th><th class="n m-ltr">156,265</th><th class="n m-ltr">156,265</th></tr></tfoot>
        </table>
      </div>
    </div>
  `;
}

/** The four tabs, in order (the first is the one shown before any click, and the static picture elsewhere). */
export const ACC_PANELS: readonly AccPanel[] = [
  {
    key: 'shift', icon: 'wallet', label: { ar: 'الوردية', en: 'The shift' }, path: '/pos', ui: SHIFT_UI,
    summary: {
      ar: 'إغلاق وردية الصندوق في شاشة الاستقبال: رصيد البداية 300 ج.م، وإيصالات نقدية 2,150، ومبيعات البيع السريع 120، وإيرادات متنوعة 45، ومصروفات 150، ومصروفات في انتظار الاعتماد 220، وإيداع 500، وسحب 1,000؛ النقدية المتوقعة 1,745 ج.م والمعدودة 1,735، والفرق عجز 10 ج.م وسببه «فرق في الفكة».',
      en: 'Closing a cash shift at the reception screen: opening float EGP 300, cash receipts 2,150, walk-in sales 120, other income 45, expenses 150, expenses awaiting approval 220, cash in 500 and cash out 1,000; expected cash EGP 1,745, counted 1,735, a shortage of EGP 10 with its reason.',
    },
  },
  {
    key: 'cash', icon: 'receipt-text', label: { ar: 'إيرادات ومصروفات أخرى', en: 'Other income and expenses' }, path: '/pos', ui: CASH_UI,
    summary: {
      ar: 'لوحة «إيرادات ومصروفات أخرى» بعملياتها الأربع: إيراد متنوع ومصروف وإيداع نقدية وسحب نقدية؛ مصروف كهرباء ومياه وإنترنت بـ 380 ج.م يتجاوز حد المصروفات اليومي فينتظر الاعتماد، وبجوارها إذن صرف نقدية مطبوع.',
      en: 'The Other income and expenses panel and its four actions: other income, expense, cash in and cash out; a 380 EGP utilities expense passes the daily limit and waits for approval, beside a printed cash payment voucher.',
    },
  },
  {
    key: 'income', icon: 'chart-line', label: { ar: 'قائمة الدخل', en: 'Income statement' }, path: '/accounting/reports?kind=income-statement',
    ui: { ar: incomeUi('ar'), en: incomeUi('en') },
    summary: {
      ar: 'قائمة الدخل: إيرادات هذا الشهر 43,995 ج.م مقابل 40,410 في الشهر السابق، والمصروفات 27,580 مقابل 26,750، وصافي الربح 16,415 ج.م مقابل 13,660.',
      en: 'The income statement: revenue EGP 43,995 this month against 40,410 the month before, expenses 27,580 against 26,750, net profit EGP 16,415 against 13,660.',
    },
  },
  {
    key: 'trial', icon: 'list-checks', label: { ar: 'ميزان المراجعة', en: 'Trial balance' }, path: '/accounting/reports?kind=trial-balance',
    ui: { ar: trialUi('ar'), en: trialUi('en') },
    summary: {
      ar: 'ميزان المراجعة: حركة كل حساب مدينًا ودائنًا في الفترة، والإجمالي 156,265 ج.م في الجانبين: الميزان متوازن.',
      en: 'The trial balance: each account’s debit and credit movements for the period, both sides totalling EGP 156,265: it balances.',
    },
  },
];

export const ACC_LABELS = {
  /** the figure's accessible name */
  figure: { ar: 'جرّب شاشات الحسابات في ECMS Pro', en: 'Try the accounting screens of ECMS Pro' },
  /** the visible hint over the tabs */
  hint: { ar: 'اختر شاشة', en: 'Pick a screen' },
  /** the static picture's name (a bento tile, the hero stage) */
  still: { ar: 'إغلاق وردية الصندوق في شاشة الاستقبال: النقدية المتوقعة والمعدودة والفرق', en: 'Closing a cash shift at the reception screen: the expected and counted cash and the difference' },
} as const satisfies Record<string, L>;
