# Center accounting «الحسابات» — plan (owner-approved decisions, 2026-10-29)

The owner wants a full accounting module for each center:
- **Ledgers and balances:** revenues, expenses, receivables, payables, customer (student) balances and vendor balances.
- **At the reception screen (POS):** «إيرادات ومصروفات أخرى» — miscellaneous income, POS expenses, and cash in/out of
  the drawer. These sit beside the fee collection and study-material sales that already exist.

Today every pound a center receives is a student payment or a walk-in book sale. There are no expenses, supplier bills,
supplier payments, cash drawer, teacher payout, chart of accounts or journal. VAT, journals and credit notes exist only
in the platform's mediafish books, which are not affected.

## Owner decisions
1. **Full double-entry.**
   - A chart of accounts from an Egyptian template.
   - Journal entries posted automatically from every operation, plus manual entries for the accountant.
   - Reports: trial balance, income statement, balance sheet and account ledgers.
   - History is posted too: past payments, refunds, charges, book sales and stock.
2. **Cash drawer shifts «وردية الصندوق».**
   - Each shift: an opening float, cash in/out, expenses and other income, then a counted close with over/short.
   - A center setting decides whether a shift must be open before collecting cash. It defaults to **off**.
3. **Teacher settlements are included.**
   - Each teacher's due is calculated from the stored share (`teachers.share_type/share_value`: percent of
     collections, per session, monthly).
   - Dues show as payables «مستحقات المدرسين», paid with payout vouchers, with a statement per teacher.
4. **Expense control: limit + review.**
   - A cashier's expense is recorded at once up to a per-center limit; above it, it waits for the owner or accountant.
   - Every expense keeps its photo or receipt and is voidable with a reason, with an audit trail.

## Principles (non-negotiable)
- **Operations stay the source of truth.** The general ledger (GL) is posted from documents by one posting service and
  is never edited by hand. Manual journals are separate documents.
- **Every entry balances** (Σ debit = Σ credit, checked in code and by a deferred constraint trigger).
- **Posted entries are immutable** (append-only trigger, like `inv_moves`). Corrections are reversal entries.
- **Posting is idempotent:** unique (source_type, source_id, purpose). Each posting is in the same transaction as its
  document, or comes from a durable outbox drained by a job — the design decides which and proves it never drops or
  doubles.
- **Control accounts reconcile with their subledgers every day:**

  | Control account | Must equal |
  |---|---|
  | Students AR | Σ accrued, unpaid charges |
  | Student credit | Σ `unallocated_amount` |
  | Inventory | Σ stock value |
  | AP — vendors | Σ open vendor bills |
  | AP — teachers | Σ unpaid settlements |
  | Each drawer | its shift's expected cash |

  A mismatch raises an owner/accountant alert and appears on the trial balance page.
- **The existing money invariants are untouched:** CONTRACTS «Refunds», INVENTORY D1–D9, the student row lock, «ملخص
  اليوم».
- **Money** is `numeric(12,2)` with `round2`; Cairo dates (`cairoToday`); one date per operation.
- **Period lock «إقفال الفترة».**
  - Nothing posts on or before the lock date.
  - A later void of an older document posts its reversal on the first open date.
- **Access:** never for teacher-limited users. The money models are `money: true`. Cost and finance fields are
  `finance: true`.

## Posting rules (the design document `docs/ACCOUNTING.md` pins these with examples)

| Event | Debit | Credit |
|---|---|---|
| A charge becomes due (accrual on its due date: immediately if due ≤ today, otherwise by the daily job) | Students AR | Revenue by kind: fees / registration / sessions / books / opening → «أرصدة افتتاحية» |
| Payment (cash/wallet/bank via the method → treasury mapping; cash at the POS → the open shift's drawer) | Treasury | Students AR (allocated part) + Student credit (unallocated part) |
| Credit applied to a charge | Student credit | Students AR |
| Allocation released (a charge cancelled or reduced; a return) | Students AR | Student credit |
| Charge cancelled after accrual | Revenue | Students AR |
| «استرداد» refund | Student credit | Treasury |
| Refund deduction (`extra` charge paid from credit) | Students AR / Student credit | Revenue / Students AR |
| Payment void | the reversal of its entry | |
| Walk-in sale (return = reversal) | Treasury | Book sales |
| Book issued (sale, hand-over, shipment) at average cost | COGS (sale) / free-copies expense (hand-over) | Inventory |
| Goods receipt | Inventory | AP — vendor (bill) or Treasury (paid cash) |
| Stock adjustment / write-off / count | Shrinkage expense | Inventory (or the reverse) |
| Other income | Treasury | Misc income (category account) |
| Expense | Expense category | Treasury, or AP — vendor (on credit) |
| Cash in / out, transfer | Treasury to | Treasury from |
| Shift close variance | Cash over/short | Drawer (or the reverse) |
| Teacher settlement posted | Teachers' fees expense | AP — teachers |
| Teacher payout | AP — teachers | Treasury |
| Vendor payment | AP — vendor | Treasury |
| Manual journal | as entered (balanced, accountant only) | |

Dimensions on lines: party (student / vendor / teacher), group, teacher, and treasury. They drive the revenue-by-group
and revenue-by-teacher reports and the statements.

## Chart of accounts (seeded per center, editable; `system_key` accounts can't be deleted)
- **1 الأصول**
  - 1101 الخزينة الرئيسية
  - 1102 صناديق الاستقبال (one per drawer)
  - 1103 البنوك
  - 1104 المحافظ الإلكترونية
  - 1105 مدينون — الطلاب
  - 1106 مخزون الكتب والمذكرات
  - 1107 عُهد وسلف
  - 12xx أصول ثابتة
- **2 الخصوم**
  - 2101 دائنون — الموردون
  - 2102 مستحقات المدرسين
  - 2103 أرصدة دائنة للطلاب (مقدمات)
  - 2104 مصروفات مستحقة
- **3 حقوق الملكية**
  - 3101 رأس المال
  - 3102 جاري المالك
  - 3103 الأرباح المحتجزة
  - 3104 أرصدة افتتاحية
- **4 الإيرادات**
  - 4101 رسوم الدراسة
  - 4102 رسوم التسجيل
  - 4103 رسوم الحصص
  - 4104 مبيعات الكتب والمذكرات
  - 4105 إيرادات متنوعة (categories as sub-accounts)
- **5 المصروفات**
  - 5101 تكلفة الكتب المباعة
  - 5102 نسخ مجانية
  - 5103 عجز وتلف المخزون
  - 5201 أجور المدرسين
  - 5202 رواتب الموظفين
  - 5203 الإيجار
  - 5204 كهرباء ومياه وإنترنت
  - 5205 تسويق وإعلانات
  - 5206 أدوات ومستلزمات
  - 5207 صيانة
  - 5208 مصروفات متنوعة
  - 5209 فروق الصندوق

## Phases (each: build → independent money review → fixes → owner OK → deploy → test-center check)
- **ACC-1: foundations + the reception screen**
  - The chart of accounts, the journal engine, treasuries, and the method → treasury mapping (center settings).
  - Shifts: open with a float, close with a count; «ملخص اليوم» becomes the shift report.
  - The POS «إيرادات ومصروفات أخرى» panel: «إيراد متنوع», «مصروف», «إيداع نقدية», «سحب نقدية», printed vouchers
    (OI- / EX- / CT-).
  - Back-office expenses and other income, categories, the expense limit with approval, attachments, transfers.
  - Posting of every NEW operation, plus a resumable backfill job for history with a balanced-trial-balance and
    subledger reconciliation check per center.
  - Reports: trial balance, account ledger, journal, cash book per treasury, daily cash (all shifts), income statement
    (period vs previous), expenses by category, revenue by source (fees by group/teacher/subject, books, other).
  - Manual journals.
- **ACC-2: payables, receivables, balance sheet**
  - Vendors: `inv_suppliers` grows into general vendors.
  - Vendor bills (from goods receipts and expenses on credit) and vendor payments.
  - Vendor balances and statements, AP aging.
  - AR aging and customer balances, by group / teacher / grade.
  - The balance sheet, an opening-balances wizard, and the period lock.
- **ACC-3: teacher settlements**
  - Per-period dues by share type: percent of net collections on the teacher's groups, per held session, or monthly.
  - Owner review and adjustments, then posting.
  - Payout vouchers (TP-), teacher statements, AP aging for teachers.

## Permissions (`packages/shared/src/perms.ts`; system roles updated by migration)
- **New permissions:**
  - `acc:read` (reports), `acc:journal` (manual entries), `acc:close` (period lock);
  - `cash:shift` (own shift), `cash:transfer`;
  - `expense:create`, `expense:approve`, `income:create`;
  - models for vendor bills, vendor payments, settlements and payouts.
- **Defaults:**

  | Role | Gets |
  |---|---|
  | Secretary | `cash:shift`, `expense:create` (up to the limit), `income:create` |
  | Accountant | everything except `acc:close` |
  | Admin | everything |
  | Owner | everything |
  | Teacher, assistant, kiosk | none |

## Web
- **The «الحسابات» menu section grows:**
  - existing: المدفوعات، المستحقات، الاستردادات، خطط الدفع;
  - new: المصروفات، الإيرادات المتنوعة، الخزائن والورديات، الموردون وفواتيرهم، مستحقات المدرسين، القيود، شجرة الحسابات،
    التقارير المالية (ميزان المراجعة، قائمة الدخل، الميزانية، الأستاذ، أعمار الديون).
- **Reception screen:**
  - shift open/close in the header;
  - a «إيرادات ومصروفات أخرى» panel;
  - the shift report replaces «ملخص اليوم» when shifts are on.
- **Dashboard:** net profit this month, cash position, payables due (`acc:read`).
- **Everything:** AR/EN, phone layouts, Excel export, print.

## Verification (each phase)
- **Integration specs:**
  - each posting rule (debits = credits; the amounts per account);
  - idempotent replays;
  - reversals on void;
  - the period lock;
  - concurrency (two cashiers, one drawer);
  - the backfill on a seeded center (trial balance balanced; every control account = its subledger);
  - shift expected cash = the counted fixtures;
  - the approval limit;
  - access for every role, including teacher-limited users.
- **End-to-end:**
  1. open a shift;
  2. collect;
  3. an expense under the limit;
  4. one over the limit, then approval;
  5. other income;
  6. cash out;
  7. close with a variance;
  8. check the reports.
- **An independent money review before every deploy,** as for inventory.

## Owner decisions on ACC-1 (2026-10-29, after the first build)
- **«حد المصروفات اليومي لكل كاشير»: 1,000 EGP by default.** Each center can change it in «إعدادات الحسابات».
  - The owner confirmed (2026-10-29) that it is a **running total per cashier per Cairo day**. Any expense that takes the
    day's total over the limit goes to pending. There is no separate per-document rule.
  - The total counts pending expenses and rejected ones whose cash was not returned. A reopened shift does not reset it.
  - Two expenses from one cashier at the same moment are counted one after the other (a per-user lock).
- **A pending expense rejected after its cash left the drawer** becomes the cashier's advance (1107 «عُهد وسلف»), with the cashier as the party. It shows on their statement until it is returned or the owner settles it.
- **Go-live balances.** History is backfilled, then the owner or accountant enters the real balance of every treasury
  (cash box, bank, wallet) on go-live day. The difference posts to 3102 «جاري المالك» (owner withdrawals), so the books
  start from reality.
  - A center stays "not live" (queued) until this step is done, and its screens say so.
  - This step is moved from ACC-2 into ACC-1.
- **«يجب فتح وردية قبل التحصيل» applies to the reception screen only.** A user with no open shift takes back-office cash into «الخزينة الرئيسية».
  - Re-review (N7): while a user has an open shift, their cash goes into that shift on any screen, because that is where the cash physically is.
- **Teachers' pay stays a POS/back-office expense category until ACC-3.** The lead decided this.
- **4106 «رسوم ومبالغ أخرى» is accepted** for refund deductions and other `extra` charges. The lead decided this.
- **The limit is a daily running total per cashier** (owner, 2026-10-29): up to 1,000 EGP of expenses per cashier per Cairo day go through; any expense that takes the day's total over the limit waits for approval, so splitting doesn't get around it.

## Owner decisions on ACC-2 (2026-10-29, after the build; the built defaults confirmed)
- **Paying suppliers:** owner, admin and accountant by default; the secretary does not (a center can grant it in its roles).
- **A supplier bill's due date** defaults to the bill date; the user can pick another date on the bill.
- **«إقفال الفترة»:** owner and admin can lock; reopening (moving the date back or clearing it) is the owner's only, with a reason, audited.
- Lead's defaults, unchanged: an invoice price that differs from the goods received goes to 5104 «فروق أسعار المشتريات»;
  fiscal year January–December; a vendor's advance at opening is an asset line (e.g. 1107); a new bill takes the vendor's
  advances automatically; old goods receipts stay in 2105 until a bill is recorded for them.
