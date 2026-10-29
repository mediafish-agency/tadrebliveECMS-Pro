# «الحسابات» — the center's double-entry accounting (design, ACC-1)

The owner-approved plan is `docs/ACCOUNTING-PLAN.md` (decisions, principles, phases). This document pins **how** ACC-1
does it: the posting rules with worked examples, when a charge becomes revenue, how a posting can never be lost or
doubled, the period lock, the reconciliation checks and the history backfill. ACC-2 (vendors, balance sheet, the lock
screen, opening wizard) and ACC-3 (teacher settlements) build on the tables and the posting service described here.

- **Contracts:** `packages/shared/src/accounting.ts` (DTOs, `ACC_ERRORS`, `ACC_LIMITS`, the chart template, the system
  keys, report kinds), `registry/accounting.ts` (the `acc-*`, `expense`, `other-income`, `cash-transfer`,
  `cash-session` models), `perms.ts` (the new permissions and defaults).
- **API:** `apps/api/src/accounting/**` (`AccountingModule`); CLI `apps/api/src/cli/acc-backfill.ts`.
- **Migration:** tenant `drizzle/tenant/0025_accounting.sql`.
- **Web:** `apps/web/src/app/features/accounting/**` (back office), `features/pos/` (shift + «إيرادات ومصروفات أخرى»).

## 1. The ledger

| Table | What it holds |
|---|---|
| `acc_accounts` | the chart: code, names, type (asset / liability / equity / revenue / expense), parent, `is_group` (a heading: never posted to), `system_key` (the accounts the posting service uses; never deleted, type and parent fixed), `treasury_kind` (cash / drawer / bank / wallet: a «خزينة»), `category` (expense / income: offered on the expense and other-income forms), `pos_visible`, `active` |
| `acc_entries` | one journal entry «قيد»: date, kind (`auto` / `sync` / `manual` / `reversal`), its source (`source_type`, `source_id`, `purpose`, `source_ref` = the document's number), memo, `reversal_of`, total, `tx_id` (the creating transaction) |
| `acc_lines` | its lines: account, debit **or** credit (one of them > 0), the entry's date (copied, for the ledgers), and the dimensions: party (student / vendor / teacher / user), group, teacher, shift (`session_id`), item |
| `acc_charge_state` | per charge: the revenue recognised (`accrued`), the part of it settled from the student's money (`applied`), its revenue account |
| `acc_stock_state` | per item × location: the inventory value in the ledger and the last stock move posted |
| `acc_queue` | the posting outbox (§3) |
| `acc_settings` | singleton: require a shift (off), the POS expense limit, the method → treasury map, the lock date, `live`, the backfill's progress |
| `cash_sessions` | «وردية الصندوق» SH-…: drawer, cashier, opening float, close (counted, expected, variance + reason, handover) |
| `acc_expenses` EX-…, `acc_other_income` OI-…, `acc_cash_transfers` CT-… | the cash documents (§6) |

Database rules (migration 0025), each enforced by the database, not only by the code:
- **Balanced:** a deferred constraint trigger checks at commit that every entry touched has ≥ 2 lines and Σ debit =
  Σ credit (`acc_lines_balanced`, `acc_entries_has_lines`).
- **Append-only:** `acc_entries` and `acc_lines` refuse UPDATE and DELETE (`ecms_inv_append_only`, as `inv_moves`).
  A line can only be added by the transaction that created its entry (`tx_id = txid_current()`). Corrections are
  reversal entries.
- **Idempotent:** `unique (source_type, source_id, purpose)` for every entry except the diff-based `sync` entries (§3).
- **Lock date:** an entry dated on or before `acc_settings.lock_date` is refused (`acc_entries_lock`).
- Money is `numeric(12,2)`; every amount is `round2`ed in code; dates are Cairo dates (`cairoToday`).

## 2. The chart of accounts (seeded per center, editable)

Codes are text; sub-accounts take six digits. `system_key` accounts can be renamed but not deleted, moved or retyped.

| Code | Name | Key | Notes |
|---|---|---|---|
| 1 | الأصول | `assets` | heading |
| 1101 | الخزينة الرئيسية | `cash_main` | treasury: cash |
| 1102 | صناديق الاستقبال | `drawers` | heading; 110201 «صندوق الاستقبال» `drawer_main` (treasury: drawer) |
| 1103 | البنوك | `banks` | heading; 110301 «الحساب البنكي» `bank_main` |
| 1104 | المحافظ الإلكترونية | `wallets` | heading; 110401 «المحفظة الإلكترونية» `wallet_main` |
| 1105 | مدينون — الطلاب | `students_ar` | control: Σ accrued unpaid charges |
| 1106 | مخزون الكتب والمذكرات | `inventory` | control: Σ stock value |
| 1107 | عُهد وسلف | `advances` | |
| 12 | الأصول الثابتة | `fixed_assets` | heading |
| 2 | الخصوم | `liabilities` | heading |
| 2101 | دائنون — الموردون | `ap_vendors` | ACC-2 |
| 2102 | مستحقات المدرسين | `ap_teachers` | ACC-3 |
| 2103 | أرصدة دائنة للطلاب (مقدمات) | `student_credit` | control: the students' money not yet applied to a due charge |
| 2104 | مصروفات مستحقة | `accrued_expenses` | |
| 2105 | حساب وسيط استلام بضاعة | `grni` | goods received not billed (§7) |
| 3 | حقوق الملكية | `equity` | heading: 3101 رأس المال `capital`, 3102 جاري المالك `owner_current`, 3103 الأرباح المحتجزة `retained_earnings`, 3104 أرصدة افتتاحية `opening_balances` |
| 4 | الإيرادات | `revenue` | 4101 رسوم الدراسة `rev_tuition`, 4102 رسوم التسجيل `rev_registration`, 4103 رسوم الحصص `rev_sessions`, 4104 مبيعات الكتب والمذكرات `rev_books`, 4106 رسوم ومبالغ أخرى `rev_other` |
| 4105 | إيرادات متنوعة | `misc_income` | heading of the income categories; 410501 «إيرادات متنوعة أخرى» `misc_income_other` |
| 5 | المصروفات | `expenses` | 5101 تكلفة الكتب المباعة `cogs`, 5102 نسخ مجانية `free_copies`, 5103 عجز وتلف المخزون `shrinkage`, 5209 فروق الصندوق `cash_over_short` |
| 5201–5208 | أجور المدرسين، رواتب الموظفين، الإيجار، كهرباء ومياه وإنترنت، تسويق وإعلانات، أدوات ومستلزمات، صيانة، مصروفات متنوعة | `exp_*` | expense categories (POS-visible) |

Which revenue a charge earns (by `installments.kind`): `monthly` / `installment` / `full` → 4101, `registration` →
4102, `session` → 4103, an `extra` charge of a book line (`inv_order_lines.installment_id`) → 4104, any other `extra`
(e.g. the refund deduction «مبلغ مستقطع») → 4106, `opening` (the imported previous debt) → 3104 «أرصدة افتتاحية».

The method → treasury map (`acc_settings.method_accounts`, edited in «إعدادات الحسابات»): cash → 1101, vodafone_cash →
110401, instapay / bank_transfer / card / carrier_cod → 110301, other → 1101. **Cash collected by a user who has an open
shift goes to that shift's drawer instead** (§5).

## 3. Posting: same transaction, with a durable outbox as the safety net

**Decision.** Every posting is written **in the transaction of its document** when it can be, and an **outbox
(`acc_queue`) filled by database triggers in that same transaction** guarantees that whatever was not posted there is
posted later. Nothing the existing money services do changes; the hooks only add rows.

How it works:
1. **The triggers** (migration 0025) record what changed, in the business transaction itself, as `acc_queue (kind,
   ref_id, tx_id = txid_current())`:
   - `installments` insert / update / delete → (`student`, student_id);
   - `payment_allocations` insert / update / delete → (`student`, the payment's student);
   - `payments` insert / update of `state` → (`payment`, id); `refunds` likewise → (`refund`, id);
   - `inv_cash_sales` insert → (`cash_sale`, id); `inv_moves` insert → (`item`, item_id);
   - `inv_receipts` insert → (`receipt`, id) (a receipt paid from a treasury, §7).
2. **The flusher** (`registerBeforeCommit`, run by `runInTx` just before the outermost commit — every API write goes
   through it) runs **entirely inside the core's savepoint**, its probe included: one query looks for queue rows of
   *this* transaction (`tx_id = txid_current_if_assigned()`); when there are some and the center is `live`, it posts
   them (§3.1), deletes them, and makes the deferred balance check immediate (`SET CONSTRAINTS acc_entries_balanced
   IMMEDIATE`, then `DEFERRED`) before the savepoint is released. Whatever fails there rolls back to the savepoint — the
   business write commits and the queue rows stay. The core fails closed for a flusher **without** a savepoint: its error
   fails the request (nothing commits), so a printed receipt can never be silently rolled back.
3. **The sweep** (every minute, the centers whose pool is open) and **the daily pass** (after the monthly billing, every
   center) drain what is left (rows of other transactions: a failed flush, a job or script that wrote outside `runInTx`),
   oldest first, claiming rows with `FOR UPDATE SKIP LOCKED`, one savepoint per kind; a kind that fails is retried **row by
   row**, so one bad row (its `tries` and `last_error` recorded) never holds back the others. The daily pass also queues
   the students whose charges fell due today (the accrual, §4), stores the reconciliation (§9), deletes orphan
   attachments, and — for a center not live yet — runs its backfill with a time budget (§10).
4. **The accounting's own documents** (expenses, other income, transfers, shifts, manual journals) post directly inside
   their service's transaction: an error there is the user's error (e.g. the lock date) and refuses the document.

### 3.1 What a flush posts
- `payment` / `refund` / `cash_sale` / `receipt` rows: the **document entries** — keyed by (source, id, purpose), inserted
  `ON CONFLICT DO NOTHING`: a payment's `collect` entry when it exists, its `void` entry (the reversal of the collect
  entry's lines) once it is void; the same for refunds. A document posted twice is impossible by the index; a posting
  that meets a concurrent one's key re-reads it (`postOrFind`) so the void that follows is never skipped. The void's
  cash side (`voidCashSide`): back into the same drawer only while that shift is still open; otherwise into the voiding
  user's open shift when the void is done at the reception, else into the method's treasury — never into a closed
  shift. A method mapped to an account that is no longer an active treasury falls back to the main treasury, with an
  alert (`audit_log` model `acc-alert`, action `method_fallback`); the settings refuse to delete, archive or retype an
  account the map uses (409 `acc_method_account`).
- `student` rows: **`syncStudents`** — a diff, not an event log. For each charge of the student it compares what the
  ledger recognised (`acc_charge_state.accrued` / `applied`) with what the charge says now:
  - target accrued = `amount − discount_amount` when the charge is live (`open` / `paid`) and due (`due_date ≤ the date`),
    else 0;
  - target applied = Σ its allocations when it is accrued, else 0;
  - Δaccrued → Dr AR / Cr revenue (or the reverse); Δapplied → Dr student credit / Cr AR (or the reverse);
  - the state rows are updated in the same savepoint as the entries.
  It runs under the student's row lock (`FOR UPDATE SKIP LOCKED`: a student locked by another transaction is left
  queued for the sweep — the flusher never waits, so it can never deadlock).
- `item` rows: **`syncItems`** — under the stock rows' lock: every move after `acc_stock_state.last_move_id` is posted
  at `round2(qty × unit_cost)` against its counter-account (§7), then the item's ledger value is brought to
  `round2(on_hand × avg_cost)` (the moving average's rounding and the negative-stock case) against 5101.

### 3.2 Why nothing is ever lost or doubled
- **No drop.** A change to money writes its queue row in the same transaction (triggers can't be skipped by a code path
  that forgets a hook). The row is deleted only by a transaction that also wrote the postings it stood for (same
  savepoint / same transaction). A crash, a failed flush or a rolled-back savepoint leave the row → the sweep posts it.
- **No double.**
  - Document entries: the unique index on (source_type, source_id, purpose); a replay finds the entry and does nothing.
  - Charges and allocations: the posted amount is always *target − state* and the state moves in the same transaction
    as the entry; under the student lock, two syncs of one student run one after the other and the second sees the
    first's state (READ COMMITTED re-reads every statement). A second sync of an unchanged student posts nothing.
  - Stock: moves after `last_move_id` only, under the stock row lock — the same lock every stock change takes, so the
    moves of an item commit in id order and none is skipped or seen twice.
- **Not live yet.** A center that has money history when 0025 runs starts with `live = false`: the flusher and the
  sweep leave its queue alone; its backfill (§10) posts the history (stage `opening`) and the go-live step makes it live
  (§10.1). A new center (no history) starts live.
- The trial balance is balanced at every commit (the deferred trigger) whatever the state of the queue; the queue's
  length and age are shown on the reconciliation page.

Why not a pure outbox (always posted by a job)? The cashier's shift report and the drawer's balance must be right the
moment a receipt is printed. Why not hooks only? The money code mutates allocations in a dozen places (`postAllocations`,
`applyCredit`, `cancelCharges`, `reducePaid`, voids, refunds, plan edits, returns, the monthly job): a diff over the
state can't miss one, and the triggers make sure it runs.

## 4. Revenue on the due date (accrual)

A charge becomes revenue **on its due date**, not when it is created or paid:
- due today or earlier when it is created → recognised at once (by the flush), dated the later of its due date and its
  creation date (a charge created today for a past month is today's revenue; history keeps its own dates, §10);
- due later → recognised by the daily pass on the due date (dated the due date);
- cancelled, waived, discounted or re-dated after it was recognised → the difference is reversed on the day of the change.

**Paying a charge that is not due yet** (a month paid ahead, `FIFO` onto next month's charge): the money is the
student's advance. The receipt posts Dr treasury / Cr **2103 student credit**; the allocation exists but is not applied
in the ledger (the charge is not revenue yet). On the due date the daily pass recognises the charge **and** applies the
paid part: Dr AR / Cr revenue, then Dr 2103 / Cr AR — net, the advance becomes revenue. So:
- **1105 AR = Σ (net − paid) of the charges due** (accrued, unpaid);
- **2103 student credit = Σ `unallocated_amount` of posted payments + Σ the money allocated to charges not due yet.**
  The plan's line «student credit = Σ unallocated_amount» holds exactly when no charge is paid ahead; the reconciliation
  shows both parts.

## 5. Treasuries, shifts and the POS

- A treasury is an account with `treasury_kind`: cash (1101), drawer (1102xx), bank (1103xx), wallet (1104xx).
- **Only once the center is live** (§10.1): until then shifts and every cash document answer 422 `acc_not_live` and the
  screens say «لم تبدأ الحسابات بعد»; receipts and refunds work as before, without a shift.
- **Shift «وردية الصندوق»** (`cash_sessions`, SH-…; permission `cash:shift`): one open shift per drawer and one per
  user (partial unique indexes: two cashiers opening the same drawer → one gets 409 `acc_drawer_busy`).
  - **Open** with the counted float. What the drawer should hold is its ledger balance (its last close's counted −
    handover, plus anything posted to it since). A different float is an **over / short with a required reason** (422
    `acc_float_reason`): Dr drawer / Cr 5209 «فروق الصندوق» (or the reverse), the user as the party — never a transfer
    from the main treasury. Topping the drawer up is an explicit «إيداع نقدية» after opening.
  - **The station.** The reception screen sends `x-ecms-station: pos` with its money calls. Only those attach to the
    user's open shift; back-office cash goes to the method's treasury without a shift (owner decision 2026-10-29).
  - While the shift is open, every **cash-like** document the user records at the reception — receipts, refunds, walk-in
    sales and returns (method `cash`, or one whose treasury is a cash box: `other` by default), other income, expenses and
    cash in / out — carries `session_id` and posts to the drawer. Wallet / bank methods post to their mapped treasury and
    show in the report by method.
  - **Expected cash** = float + cash receipts − cash refunds + walk-in sales − walk-in returns + other income − expenses
    − **pending expenses** (their cash left the drawer when they were recorded, §6) + cash in − cash out + other movements
    of the drawer while the shift was open (entries not from this shift's own documents, e.g. an earlier shift's receipt
    voided at the desk now).
  - **Close** with the counted cash: variance = counted − expected, a reason required when it is not zero; the shift's
    queued documents are posted first. Posted: Dr 5209 / Cr drawer for a shortage (or the reverse). Optional
    **handover** to the main treasury: Dr 1101 / Cr drawer; the rest is the next shift's expected float.
  - The close locks the shift row (`FOR UPDATE`); a receipt locks it `FOR SHARE` before attaching: a receipt either
    commits before the close (and is counted) or sees the shift closed (and goes to the method's treasury, or is refused
    when shifts are required).
- **«تتطلب التحصيل النقدي وردية مفتوحة»** (`acc_settings.require_shift`, default **off**): when on, a cash-like receipt,
  refund or walk-in sale / return **at the reception** without an open shift is 409 `acc_shift_required` (`cashShiftFor`,
  called by collectPayment, refundCore and the walk-in sale before they take a number). The back office is never refused.
- A back-office document never touches a drawer that another user's open shift is counting (409 `acc_drawer_in_shift`,
  after taking that shift's row lock).
- «ملخص اليوم» becomes the **shift report** while the user has a shift today (open or closed today); otherwise it stays
  as it is.

## 6. Cash documents

| Document | Permission | Posted |
|---|---|---|
| «إيراد متنوع» OI-… | `income:create` | Dr treasury / Cr the income category (4105xx) |
| «مصروف» EX-… | `expense:create` | Dr the expense category / Cr treasury — at once within the limit; over it **pending**: Dr 1107 / Cr treasury at once, Dr category / Cr 1107 on approval |
| «إيداع نقدية» / «سحب نقدية» / «تحويل» CT-… | `cash:shift` at the POS (the user's drawer ↔ «الخزينة الرئيسية» or «جاري المالك» only), `cash:transfer` in the back office | Dr treasury to / Cr treasury from |

- **Who records where** (decided 2026-10-29, kept as built): a secretary — any user with neither `expense:approve` nor
  `cash:transfer` — records expenses and other income **only on her own open shift's drawer**, dated today (409
  `acc_no_shift` / 403 `acc_own_drawer_only` / 422 `acc_today_only`); she never records them in the back office on the
  main treasury without a shift. Approvers and treasurers (the accountant, the admin, the owner) may record them in the
  back office on «الخزينة الرئيسية» or any other treasury, on any open date. Receipts and refunds are not concerned:
  back-office cash goes to the method's treasury without a shift.
- **The expense limit** (`acc_settings.expense_limit`, default **1,000 EGP**, owner decision 2026-10-29) counts **per
  shift**: what the cashier's shift already auto-approved plus this expense; above it the expense is `pending`. Its cash
  leaves the drawer **at once** as the recorder's advance (Dr 1107 «عُهد وسلف», party = the recorder / Cr drawer, with the
  shift's id), so the shift's expected cash and the drawer's ledger are right at the close. **«اعتماد»**
  (`expense:approve`, never by the recorder: 403 `acc_self_approval`) moves it to its category (Dr category / Cr 1107),
  dated the expense's date. **Rejected**, it stays the recorder's advance (owner decision) — unless the cash came back
  («عادت النقدية إلى الخزينة»: the advance entry reversed, its cash side as for a void). A user with `expense:approve`
  records any amount at once.
- Every expense keeps its photo or receipt (an attachment bound to its uploader until an expense holds it, then readable
  by the expense's recorder, `acc:read` or `expense:approve`; a quota per center; orphans deleted by the daily pass) and
  its payee; voiding needs a reason (audit). A posted document's void reverses its entries on the void date (its cash
  side as in §3.1).
- The same Idempotency-Key replays the recorded document — also for two requests racing (the insert runs in a
  savepoint; the loser re-reads the winner's row); manual journals keep their keys in `acc_journal_keys`.
- Vouchers print on the POS printer (80 / 58 mm, A5) like the receipts.

## 7. Books: stock at average cost; goods receipts through an interim account

| Stock move (`inv_moves.kind`) | Debit | Credit |
|---|---|---|
| `receive` (a goods receipt) | 1106 inventory | 2105 «حساب وسيط استلام بضاعة» |
| `sale`, `ship` | 5101 cost of books sold | 1106 |
| `handover` (a free copy) | 5102 free copies | 1106 |
| `return`, `ship_return` (back to stock) | 1106 | 5101 (5102 when the returned line was free) |
| `adjust`, `count`, `write_off` | 5103 shrinkage | 1106 (the reverse for a gain) |
| the item's revaluation (rounding, negative stock) | 1106 / 5101 | |

Each move is valued `round2(qty × unit_cost)` (the move's cost: the receipt's unit cost, else the moving average).
**Goods receipt decision (ACC-1):** a receipt always credits **2105** at the stock's value (goods received, not billed);
when the receipt says it was paid from a treasury (`inv_receipts.paid_account_id`), a second entry Dr 2105 / Cr treasury
for its total cost. ACC-2's vendor bill clears 2105 against 2101 (the difference, e.g. a line received without a cost, is a
price variance). So 2105 = what was received and not paid or billed yet.

## 8. Period lock «إقفال الفترة»

- `acc_settings.lock_date` (null = nothing locked; ACC-2 adds the screen and `acc:close`). The database refuses any
  entry dated on or before it.
- Automatic postings dated in the locked period are **moved to the first open day** (lock date + 1): e.g. a receipt of
  last month voided today posts its reversal today anyway; a receipt back-dated into a locked month posts on the first
  open day.
- Documents the user dates (expenses, other income, transfers, manual journals) dated in the locked period are refused:
  422 `acc_period_locked`.

## 9. Reconciliation (daily and on demand)

`GET API.acc.reconcile` and the daily pass compare each control account with its subledger:

| Check | Ledger | Subledger |
|---|---|---|
| balanced | Σ debit | Σ credit (all entries) |
| students AR | 1105 | Σ (net − paid) of live charges due on or before today |
| student credit | 2103 | Σ `unallocated_amount` of posted payments + Σ allocations to live charges not due yet |
| inventory | 1106 | Σ `round2(on_hand × avg_cost)` |
| each open shift's drawer | the drawer's balance | the shift's expected cash |
| the queue | rows waiting / oldest | 0 |

A mismatch is reported per check (amounts and the students / items behind it) on «التقارير المالية» and in the
backfill's result — never "fixed" by a guess. (ACC-2 adds AP — vendors, ACC-3 AP — teachers.) The daily pass stores its
result in `acc_settings.reconcile`; the report page runs the day's accrual first (idempotent), so a charge that fell due
this morning is not reported as a difference. GET `report('reconciliation')` only reads the stored run; POST
`API.acc.reconcile` (`acc:journal`) runs it (the day's accrual first, then the checks in one transaction under a 60 s
statement timeout) and stores it.

What a mismatch means: the posting follows the money services' own invariants (CONTRACTS «Refunds»: a posted payment's
amount = Σ allocations + unallocated + refunded; a posted refund's amount = Σ its sources). Data written around those
services breaks them, and the reconciliation shows it — e.g. on the regression suites' database (902 students, 525
charges, 208 receipts, 36 refunds, 31 walk-ins, 157 stock moves), the backfill posted 755 entries and every check passed
except 2103 by −51.00: two refund rows a POS spec inserts directly, with no `refund_sources` (the credit they claim was
never drawn from a receipt).

## 10. The history backfill

The backfill posts what happened before accounting existed, **dated on the real dates**, in resumable steps; each
chunk commits with its progress (`acc_settings.backfill`), so a crash or a time budget resumes where it stopped, and a
second run posts nothing new. It runs **by itself** in the daily pass (5 minutes per center per day, resumed the next
day) and with the CLI right after the deploy (`acc-backfill --all --apply`). It ends with the queue (what was recorded
meanwhile, as history) and marks the center **backfilled** (stage `opening`); it never makes it live.

1. **Charges and their payments** (students in id order, 100 per transaction, each locked): `syncStudents` in backfill
   mode — a charge is recognised on the later of its due date and its creation date; an allocation is applied on the
   later of that and its payment's date (in live mode: the day of the change). Charges cancelled before the backfill
   are not replayed (their revenue and its reversal would cancel out): history posts each charge's **current** state.
   The imported opening debt (`opening`) goes to 3104.
2. **Receipts** (payments in id order): the `collect` entry on the payment date; a void one also its `void` entry on the
   day it was voided. Treasury: the method map (there were no shifts).
3. **Refunds**: their entries and voids on their dates.
4. **Walk-in sales** and their returns.
5. **Stock** (items in id order): every move on its date; the revaluation on the last move's date; paid receipts.
6. `live = true`, the queue is drained (operations recorded while the backfill ran post now, dated today).
7. **Verify** (§9): balanced; AR = Σ accrued residuals; credit = Σ unallocated (+ prepaid); inventory = Σ stock value.
   The result is stored with the backfill and printed; a mismatch is reported per center with what differs.

After the backfill the treasuries show every pound ever received (the owner's withdrawals were never recorded): the
accountant posts the real cash on hand with a manual journal (Dr 3102 جاري المالك / Cr 1101), or ACC-2's opening wizard.

The CLI (`apps/api/src/cli/acc-backfill.ts`):

    node --env-file=.env dist/cli/acc-backfill.js --tenant <slug> | --all | --db <database> [--dry-run (default) | --apply] [--chunk 100]

- `--dry-run` runs every step in one transaction, each chunk in a savepoint rolled back once its writes are counted, with
  no row lock on students or stock (live operations are never blocked); it prints the entries / lines it would write,
  any chunk that fails, and the broken subledger identities (§10.2). Its verdict leaves the queue out.
- `--apply` runs the resumable steps (the cursor and progress in `acc_settings.backfill_cursor` / `backfill`), prints the
  progress, the counts and the reconciliation per center (each check with its ledger, subledger and the students / items
  behind a difference; the queue left out of the verdict); exit 1 when a center fails or does not reconcile. Then the
  center waits for its go-live step (§10.1); until then its operations queue (nothing is lost) and its screens say
  «لم تبدأ الحسابات بعد».
- Not replayed: a charge's intermediate states (a cancelled charge is not revenue-then-reversal), and documents dated
  after today (a test fixture's future receipt posts on its own date).

### 10.1 The go-live step «بدء الحسابات» (owner decision 2026-10-29)

On /accounting/settings (stage `opening`, `acc:journal`), the owner or accountant enters the **real balance of every
treasury** (the cash box, the drawers, the bank, the wallets) on go-live day. In one transaction (`golive.ts`): what is
still queued is posted as history; each treasury's difference (real − ledger) posts against **3102 «جاري المالك»** (what
the owner took or added over the years and never recorded) in one entry «أرصدة الخزائن عند بدء الحسابات»; the center
becomes `live`. From then on every operation posts at once, shifts and the cash panel work. A second go-live is 409
`acc_already_live`; before the backfill finished, 409 `acc_not_ready`.

### 10.2 Before the deploy: the subledger identities (read-only SQL for production)

The reconciliation relies on the money services' own identities. Run this per center (read-only; any row is a
document the reconciliation will report as a mismatch — a receipt or refund written around the services):

```sql
-- a posted receipt: amount = Σ allocations + unallocated + refunded
select 'payment' as kind, p.id, p.receipt_no as no, p.amount,
  p.unallocated_amount + p.refunded_amount + coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0) as parts
from payments p
where p.state = 'posted'
  and p.amount <> p.unallocated_amount + p.refunded_amount + coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0)
union all
-- a posted refund: amount = Σ its sources
select 'refund', r.id, r.refund_no, r.amount, coalesce((select sum(s.amount) from refund_sources s where s.refund_id = r.id), 0)
from refunds r
where r.state = 'posted' and r.amount <> coalesce((select sum(s.amount) from refund_sources s where s.refund_id = r.id), 0)
union all
-- a posted receipt's refunded part = Σ the posted refunds drawn from it
select 'refunded', p.id, p.receipt_no, p.refunded_amount,
  coalesce((select sum(s.amount) from refund_sources s join refunds r on r.id = s.refund_id where s.payment_id = p.id and r.state = 'posted'), 0)
from payments p
where p.refunded_amount <> coalesce((select sum(s.amount) from refund_sources s join refunds r on r.id = s.refund_id where s.payment_id = p.id and r.state = 'posted'), 0)
union all
-- a charge's paid amount = Σ its allocations
select 'charge', i.id, i.kind, i.paid_amount, coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)
from installments i
where i.paid_amount <> coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)
order by 1, 2;
```

The backfill's dry run checks the first two (`INVARIANT_SQL` in `backfill.ts`) and reports them per center.

## 11. Worked examples

Center map: cash → 1101; vodafone_cash → 110401. Ahmed is a student; group G1 (teacher T1).

1. **Monthly charge 300 due Oct 1, recognised Oct 1** (daily pass): Dr 1105 300 (Ahmed, G1, T1) / Cr 4101 300 (G1, T1).
2. **Ahmed pays 500 cash on Oct 3** (no shift); FIFO puts 300 on October, 200 stays credit:
   - receipt entry: Dr 1101 500 / Cr 2103 500 (Ahmed);
   - sync: Dr 2103 300 / Cr 1105 300 (Ahmed).
   - Balances: 1105 = 0 (October paid), 2103 = 200 (= his unallocated 200).
3. **November's charge (due Nov 1) is created Oct 25 and applyCredit pays 200 of it:** nothing posts on Oct 25 (not
   due; 2103 stays 200: Σ unallocated 0 + prepaid 200). On **Nov 1**: Dr 1105 300 / Cr 4101 300; Dr 2103 200 / Cr 1105
   200 → 1105 = 100 (November's unpaid 100), 2103 = 0.
4. **Receipt voided on Oct 10** (the 500 of example 2): the reversal Dr 2103 500 / Cr 1101 500; the sync releases
   October (Δapplied −300): Dr 1105 300 / Cr 2103 300 → 1105 = 300, 2103 = 0.
5. **October cancelled after it was recognised** (a refund ticks it on Oct 12, paid 300 released to credit): Dr 4101 300
   / Cr 1105 300 (reversal) and Dr 1105 300 / Cr 2103 300 (release) → net Dr 4101 300 / Cr 2103 300.
6. **«استرداد» of 250 cash with a 50 deduction** from a credit of 300: the deduction charge (`extra`, due today) is
   recognised and paid from credit: Dr 1105 50 / Cr 4106 50; Dr 2103 50 / Cr 1105 50; the refund: Dr 2103 250 / Cr 1101
   250 → 2103 = 0. Voiding the refund: Dr 1101 250 / Cr 2103 250, and the deduction's cancellation reverses its 50.
7. **A book sold to Ahmed for 60 (avg cost 35)**: the book charge is due today: Dr 1105 60 / Cr 4104 60; the receipt Dr
   1101 60 / Cr 2103 60 and its application Dr 2103 60 / Cr 1105 60; the stock: Dr 5101 35 / Cr 1106 35.
8. **A free copy (avg 35)**: Dr 5102 35 / Cr 1106 35. **A walk-in sale of 60 cash**: Dr 1101 60 / Cr 4104 60 and
   Dr 5101 35 / Cr 1106 35; its return (restocked): Dr 4104 60 / Cr 1101 60 and Dr 1106 35 / Cr 5101 35.
9. **Goods receipt** 100 copies × 30 = 3,000, not paid: Dr 1106 3,000 / Cr 2105 3,000; paid from the main treasury:
   also Dr 2105 3,000 / Cr 1101 3,000.
10. **A shift** (limit 1,000): open with float 0 (the drawer's balance), «إيداع نقدية» 500 from the main treasury (Dr
    110201 500 / Cr 1101 500). Cash receipts 1,200 (Dr 110201 / Cr 2103 …), an expense of 150 (Dr 5204 150 / Cr 110201
    150), other income 50 (Dr 110201 50 / Cr 410501 50), «سحب نقدية» 400 (Dr 1101 400 / Cr 110201 400), an expense of 900
    (150 + 900 > 1,000: pending; its cash leaves now: Dr 1107 900 (the cashier) / Cr 110201 900). Expected = 0 + 500 +
    1,200 − 150 + 50 − 400 − 900 = 300; counted 290 → variance −10: Dr 5209 10 / Cr 110201 10 → the drawer = 290. The next
    shift opens with 290 (no gap). The approval then posts Dr 5207 900 / Cr 1107 900: the drawer stays 290; rejected, the
    900 stays in 1107 on the cashier.
11. **Manual journal** (accountant): the owner took 2,000 from the safe: Dr 3102 2,000 / Cr 1101 2,000.

## 12. Reports (ACC-1)

All from `acc_lines` (the ledger is the only source; Excel export and print on each):
trial balance (opening / period / closing per account, tree totals), account ledger (running balance, the source
document of each line), the journal (entries with their lines and documents), cash book per treasury, daily cash (all
shifts of a day: float, in/out, expected, counted, variance), income statement (a period vs the previous one of the same
length), expenses by category, revenue by source (fees by group / teacher / subject, books, other income), and the
reconciliation. The dashboard shows `acc:read` users this month's net profit and the cash position.

## 13. Permissions

| Permission | Default roles |
|---|---|
| `acc:read` (reports, journal, chart) | admin, accountant |
| `acc:journal` (manual journals, the chart, the settings) | admin, accountant |
| `acc:close` (the period lock, ACC-2) | admin |
| `cash:shift` (own shift, POS cash in/out) | admin, accountant, secretary |
| `cash:transfer` (back-office transfers) | admin, accountant |
| `expense:create` (up to the limit without approval) | admin, accountant, secretary |
| `expense:approve` | admin, accountant |
| `income:create` | admin, accountant, secretary |
| models `acc-account`, `acc-entry`, `acc-line`, `expense`, `other-income`, `cash-transfer`, `cash-session` | admin all; accountant all; secretary reads its own cash documents |

Teacher, assistant and kiosk get none. A teacher-limited user never gets any of it whatever the roles say (`canAcc*`
helpers; every model is `money: true`; the ledger's amounts are `finance: true`). Migration 0025 grants the defaults to
existing centers' system roles; new centers get them from `SEEDED_ROLES`.

## 14. What ACC-2 and ACC-3 build on

- ACC-2: `acc_settings.lock_date` and the lock trigger exist (the screen and `acc:close` come); vendors grow from
  `inv_suppliers`; vendor bills clear 2105 / post to 2101 through the same posting service (`postDocument`); the
  balance sheet reads the same ledger; the opening wizard is a manual journal against 3104.
- ACC-3: settlements post Dr 5201 / Cr 2102 with the teacher dimension; payouts Dr 2102 / Cr treasury through the shift
  logic; teacher statements are ledgers of 2102 filtered by `teacher_id`.

## 15. Tests

| Spec (apps/api/test/accounting/) | What it pins | Database |
|---|---|---|
| `posting.int.spec.ts` | each charge kind's revenue, receipts (applied / prepaid), the method map, voids, cancellations, refunds with a deduction, replays, append-only + balanced at commit | ECMS_DOMAIN_TEST_DB |
| `stock.int.spec.ts` | goods receipts (on account / paid), a student's book, a free copy, walk-in sale + return, write-off, the average's rounding | ECMS_DOMAIN_TEST_DB |
| `cash.int.spec.ts` | the shift fixture (expected = counted), handover, the expense limit, voids, the races (two cashiers / one drawer; a close vs a receipt, both orders), manual journals | ECMS_DOMAIN_TEST_DB |
| `reports.int.spec.ts` | every report and its Excel file, the trial balance vs the accounts, revenue by group / teacher / subject, the chart's rules | ECMS_DOMAIN_TEST_DB |
| `access-http.int.spec.ts` | every role over HTTP, teacher-limited never, the secretary's own documents | ECMS_DOMAIN_TEST_DB + PLATFORM_DB |
| `isolated.int.spec.ts` | the seeded-center backfill (dry run, apply, real dates, reconciled, rerun = nothing), the lock date, require-shift | ECMS_ACC_ISOLATED_DB (`acc_iso`) |
| `migration-0025.int.spec.ts` | 0025 on a center with history: tables, chart = ACC_CHART, not live, roles, triggers, reruns; a new center live | its own `ecms_t_acc_m0025_*` |

The specs never change a center-wide setting on the shared domain DB (another suite may be collecting cash); those
that do run on the isolated one. `e2e/accounting.spec.ts` drives the reception's shift and the reports in the browser.
