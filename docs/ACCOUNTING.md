# «الحسابات» — the center's double-entry accounting (design, ACC-1 and ACC-2)

The owner-approved plan is `docs/ACCOUNTING-PLAN.md` (decisions, principles, phases). This document pins **how** ACC-1
does it: the posting rules with worked examples, when a charge becomes revenue, how a posting can never be lost or
doubled, the period lock, the reconciliation checks and the history backfill. ACC-2 (§16–§22: vendors, their bills and payments, AP / AR aging, the
balance sheet, the lock screen, the opening wizard) and ACC-3 (teacher settlements) build on the tables and the posting
service described here.

- **Contracts:** `packages/shared/src/accounting.ts` (DTOs, `ACC_ERRORS`, `ACC_LIMITS`, the chart template, the system
  keys, report kinds), `registry/accounting.ts` (the `acc-*`, `expense`, `other-income`, `cash-transfer`,
  `cash-session` models), `perms.ts` (the new permissions and defaults).
- **API:** `apps/api/src/accounting/**` (`AccountingModule`); CLI `apps/api/src/cli/acc-backfill.ts`.
- **Migration:** tenant `drizzle/tenant/0025_accounting.sql` (ACC-1), `0026_acc2_vendors.sql` (ACC-2).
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
| `acc_settings` | singleton: require a shift (off), «حد المصروفات اليومي لكل كاشير», the method → treasury map, the lock date, `live`, the backfill's progress |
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
| 5104 | فروق أسعار المشتريات | `price_variance` | ACC-2 (migration 0026; the first free code of 5104…5199 when a center used 5104): a vendor bill's difference from the goods it clears (§16.2) |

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
2. **The flusher** (`registerBeforeCommit`, run by `runInTx` just before the outermost commit — every API transaction
   goes through it) costs **one statement** on a transaction that queued nothing: the queue triggers' `ecms_acc_mark`
   also sets the transaction-local flag `ecms.acc_dirty` (`set_config(…, true)`), and the flusher reads it
   (`current_setting('ecms.acc_dirty', true)`); no core savepoint, no probe of the queue. Measured on a read-only
   transaction (3,000 in a row, local stack): 6 statements → 4 (begin, the read, the flag, commit), 1.62 ms → 1.13–1.26
   ms each. When the flag is set, it opens a savepoint **of its own**, posts this transaction's rows (§3.1; `tx_id =
   txid_current_if_assigned()`, the center `live`), deletes them, and makes the deferred balance check immediate (`SET
   CONSTRAINTS acc_entries_balanced IMMEDIATE`, then `DEFERRED`) before releasing it. Whatever fails there rolls back to
   that savepoint and is logged — the business write commits and the queue rows stay. The flag's read itself is never
   caught: when it fails (the transaction already aborted by a statement the business code swallowed, or the statement
   cancelled) the error reaches the core, which fails closed for a flusher **without** a savepoint — the request fails
   loudly and nothing commits, never a COMMIT that quietly rolls back an aborted transaction while the request answers
   200 (a printed receipt can never be silently rolled back).
3. **The sweep** (every minute, the centers whose pool is open) and **the daily pass** (after the monthly billing, every
   center) drain what is left (rows of other transactions: a failed flush, a job or script that wrote outside `runInTx`),
   oldest first, claiming rows with `FOR UPDATE SKIP LOCKED`, one savepoint per kind; a kind that fails is retried **row by
   row**, so one bad row (its `tries` and `last_error` recorded) never holds back the others. The daily pass also queues
   the students whose charges fell due today (the accrual, §4), stores the reconciliation (§9) and deletes orphan
   attachments; for a center waiting for its go-live (stage `opening`) it posts the queue as history (bounded). It never
   backfills: the history is the **night job's** (`AccountingBackfillJob`, its own loop outside the billing's, §10).
4. **The accounting's own documents** (expenses, other income, transfers, shifts, manual journals) post directly inside
   their service's transaction: an error there is the user's error (e.g. the lock date) and refuses the document.

### 3.1 What a flush posts
- `payment` / `refund` / `cash_sale` / `receipt` rows: the **document entries** — keyed by (source, id, purpose), inserted
  `ON CONFLICT DO NOTHING`: a payment's `collect` entry when it exists, its `void` entry (the reversal of the collect
  entry's lines) once it is void; the same for refunds. A document posted twice is impossible by the index; a posting
  that meets a concurrent one's key re-reads it (`postOrFind`) so the void that follows is never skipped. The void's
  cash side is **decided by the voiding request itself** (`recordVoidTarget` → `voidTargetNow`, the shift rows read `FOR
  SHARE`) and kept on the document (`payments` / `refunds.void_session_id`, `void_account_id`): the same drawer while the
  document's shift is still open; otherwise the voiding user's open shift (whatever the screen), else the method's
  treasury — never a closed shift. The posting (the flusher, or the sweep later) only applies it (`voidCashSide`) to the
  lines on a drawer — any drawer, an archived one too (`PostingContext.kinds` covers every treasury). A shift's close
  posts first the queued voids whose cash went into it. A void recorded before the accounting existed has no target:
  its reversal mirrors the original lines. A method mapped to an account that is no longer an active treasury falls back to the main treasury, with an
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
  - **The station.** The reception screen sends `x-ecms-station: pos` with its money calls (the mobile app's CORS
    allow-list carries it too). It decides one thing: «تتطلب وردية» refuses cash without a shift **at the reception
    only** (owner decision 2026-10-29).
  - While the shift is open, every **cash-like** document the user records — receipts, refunds, walk-in sales and
    returns (method `cash`, or one whose treasury is a cash box: `other` by default), other income, expenses and cash in
    / out — carries `session_id` and posts to the drawer, **whatever the screen** (the cash is physically in that drawer;
    `cashShiftFor`). A user without an open shift takes back-office cash into the method's treasury. Wallet / bank
    methods post to their mapped treasury and show in the report by method.
  - **Expected cash** = float + cash receipts − cash refunds + walk-in sales − walk-in returns + other income − **the
    cash the shift's expenses took out** + cash in − cash out + other movements of the drawer while the shift was open
    (entries not from this shift's own documents, e.g. an earlier shift's receipt voided at the desk now). The expenses'
    cash is read from the drawer's own lines of this shift's expense documents (`shiftCash`): a posted expense, a pending
    one's advance (its cash left the drawer when it was recorded, §6) and a rejected one whose cash did not come back are
    all out of the drawer; a void that returned the cash brings it back. The report shows it in three rows: «مصروفات»
    (posted), «مصروفات في انتظار الاعتماد» (`pendingExpenses`) and «مصروفات مرفوضة لم تُرد نقديتها»
    (`rejectedExpenses`: the rest, the recorder's advance) — a rejection during the open shift never makes the close
    look short.
  - **Close** with the counted cash: variance = counted − expected, a reason required when it is not zero; the shift's
    queued documents — and the queued voids whose cash went into this shift — are posted first. Posted: Dr 5209 / Cr drawer for a shortage (or the reverse). Optional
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
  back office on «الخزينة الرئيسية» or any other treasury, on any open date (without a treasury chosen: their own open
  shift's drawer when they have one, else the main treasury). Receipts and refunds follow §5: a user's cash goes into
  their open shift on any screen; without one, to the method's treasury.
- **«حد المصروفات اليومي لكل كاشير»** (`acc_settings.expense_limit`, default **1,000 EGP**; the owner confirmed
  2026-10-29) is a **running total per cashier per Cairo day**: every expense the user recorded today whose cash is out —
  posted, pending, or rejected with the cash kept (its advance entry not reversed) — plus this one (`spentToday`). An
  expense that takes the day's total over the limit is `pending`; nothing else (no per-document rule). A reopened shift, a
  second shift the same day, or a second screen changes nothing: the total is read and the expense written under a
  per-user advisory lock (`pg_advisory_xact_lock(hashtext('acc-expense-cap'), user)`), so two expenses of one cashier at
  once are counted one after the other. Approvers have no limit. `GET API.acc.options` returns the user's `spentToday`
  (the cash panel shows what is left today). A pending expense's cash leaves the drawer **at once** as the recorder's advance (Dr 1107 «عُهد وسلف», party = the recorder / Cr drawer, with the
  shift's id), so the shift's expected cash and the drawer's ledger are right at the close. **«اعتماد»**
  (`expense:approve`, never by the recorder: 403 `acc_self_approval`) moves it to its category (Dr category / Cr 1107),
  dated the expense's date. **Rejected**, it stays the recorder's advance (owner decision) — unless the cash came back
  («عادت النقدية إلى الخزينة»: the advance entry reversed, its cash side as for a void). A user with `expense:approve`
  records any amount at once.
- Every expense keeps its photo or receipt (an attachment bound to its uploader until an expense holds it, then readable
  by the expense's recorder, `acc:read` or `expense:approve`; orphans deleted by the daily pass) and its payee; voiding
  needs a reason (audit). The database holds it too: `acc_expenses.attachment_id` is a foreign key `ON DELETE RESTRICT`
  (an attachment an expense holds is never deleted) with a unique partial index (one expense per attachment); the
  expense locks the attachment `FOR KEY SHARE` while it checks it, so the orphan cleanup cannot delete it under the
  expense. Quotas: 300 MB per center and **50 MB per user** (413 `acc_attachment_quota` / `acc_attachment_user_quota`),
  serialized by an advisory lock. A posted document's void reverses its entries on the void date (its cash side as in
  §3.1, decided in the voiding request).
- **«سحب نقدية» at the reception** goes to «الخزينة الرئيسية»; to «جاري المالك» only for the owner or a user with
  `expense:approve` (403 `acc_pos_owner_side`) — a cashier never hands cash «to the owner» on her own word.
- **Idempotency-Key.** The key is locked first (`pg_advisory_xact_lock(hashtext('acc-doc-key'), hashtext(table:key))`,
  held to the commit): a second request with the same key waits for the first, then replays its document — so only the
  request that writes the document takes its number (the gapless counters never skip one). Another body under the key
  is 409 `acc_idempotency_mismatch`. Manual journals do the same and keep the body's fingerprint in
  `acc_journal_keys.fingerprint`: the same body answers the same journal, another body is 409.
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
when the receipt says it was paid from a treasury (`inv_receipts.paid_account_id`), a second entry clears it: **Dr 2105
its received value / Cr treasury its total cost / ± 5104 the difference** (fix round 5, `postReceiptPaid`; ACC-1 debited
2105 by the total cost only, so a line received without a cost — written 0, valued at the moving average — left its value
in 2105 for good). A center that paid such receipts before this fix keeps those residuals in 2105 (the entry is keyed and
never posted again): it sees them in 2105's balance on the trial balance, and the `grni` check counts them as the
receipts' «فروق قديمة» (received value − what the payment cleared), so the check stays green; nothing posts them away. ACC-2's vendor bill clears 2105 against 2101 (the difference, e.g. a line received without a cost, is a
price variance: 5104, §16.2). So 2105 = what was received and not paid or billed yet.

## 8. Period lock «إقفال الفترة»

- `acc_settings.lock_date` (null = nothing locked; ACC-2's screen «إقفال الفترة» sets it: §18). The database refuses any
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
| AP — vendors (ACC-2) | 2101, credit balance | Σ (amount − paid_amount) of posted vendor bills − Σ unallocated_amount of posted vendor payments (§17.3) |
| goods received not billed (fix round 5) | 2105, credit balance | Σ received value of goods receipts neither billed nor paid at receipt + the old residual of receipts paid at receipt (§7); the receipts whose own 2105 differs are listed |
| each open shift's drawer | the drawer's balance | the shift's expected cash |
| the queue | rows waiting / oldest | 0 |

A mismatch is reported per check (amounts and the students / items behind it) on «التقارير المالية» and in the
backfill's result — never "fixed" by a guess. (ACC-2 adds AP — vendors, ACC-3 AP — teachers.) The daily pass stores its
result in `acc_settings.reconcile`; the report page runs the day's accrual first (idempotent), so a charge that fell due
this morning is not reported as a difference. A failed stored run is also said on the trial balance tab of «التقارير
المالية» (ACC-2), with a link to the reconciliation. GET `report('reconciliation')` only reads the stored run; POST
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
second run posts nothing new. It runs **by itself** in the night job `AccountingBackfillJob` (`jobs.ts`; its own loop,
never inside the monthly billing's): every 15 minutes **between 22:00 and 08:00 Cairo only**, one center at a time on a
short-lived pool of its own (2 connections), **4 minutes per center** — a budget that covers the chunks, the queue drain
and the verification (no chunk, drain round or verification starts after it; the verification itself runs under the
60 s statement timeout); the next tick or night resumes. The CLI runs it at any hour, without a budget (right after the
deploy: `acc-backfill --all --apply`). It ends with the queue (what was recorded meanwhile, as history) and marks the
center **backfilled** (stage `opening`); it never makes it live.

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

- `--dry-run` runs each chunk in **a short transaction of its own**, rolled back once its writes are counted (counted by
  id — the entries above the journal's highest id before the chunk and their lines — never a count of the whole
  journal), with no row lock on students or stock (live operations are never blocked, no transaction stays open for the
  whole center); it prints the entries / lines it would write, any chunk that fails, and the broken subledger identities
  (§10.2). On a center already backfilled it walks no chunk (its operations post as they happen) and checks only the
  identities. Its verdict leaves the queue out.
- `--apply` runs the resumable steps (the cursor and progress in `acc_settings.backfill_cursor` / `backfill`), prints the
  progress, the counts and the reconciliation per center (each check with its ledger, subledger and the students / items
  behind a difference; the queue left out of the verdict); exit 1 when a center fails or does not reconcile. Then the
  center waits for its go-live step (§10.1); until then its operations queue (nothing is lost) and its screens say
  «لم تبدأ الحسابات بعد».
- Not replayed: a charge's intermediate states (a cancelled charge is not revenue-then-reversal), and documents dated
  after today (a test fixture's future receipt posts on its own date).

### 10.1 The go-live step «بدء الحسابات» (owner decision 2026-10-29)

On /accounting/settings (stage `opening`, `acc:journal`), the owner or accountant **stops cash collection**, counts, and
enters the **real balance of every active treasury** (the cash box, the drawers, the bank, the wallets): one missing is
422 `acc_golive_incomplete` (`details.missing`: their codes). The form shows the last stored reconciliation (the
backfill's or a run's, with its time); when a check other than the queue failed (`reconcileBlocksGoLive`: what is
queued posts first), the step needs an explicit acknowledgement (`acknowledgeMismatch`, «أبدأ رغم الفروق»; 409
`acc_golive_mismatch` without it).

**As of when** (the cutoff — chosen over comparing with the ledger shown when the form loaded, because it is simpler and
exact): the user confirms «أوقفت التحصيل النقدي أثناء العد» (`cashStopped`, required: 422 `acc_golive_cash_not_stopped`),
so the counts are as of the go-live itself, and each difference is taken against the ledger **at that moment**, after
what is queued has posted. A comparison with the balances shown at form load would book any operation between the load
and the send twice (once in the ledger, once in the difference); with collection stopped there is none.

The posting (`golive.ts`):
0. before the go-live's transaction, the queue (operations recorded since the backfill) is drained as history in short
   transactions of their own, `FOR UPDATE SKIP LOCKED` (`goLiveDrain`; the daily pass does the same for a center in
   stage `opening`);
1. the go-live's transaction locks the settings row (`FOR UPDATE`, held only by this short transaction), posts what is
   still queued as history with **SKIP LOCKED everywhere** — the queue rows, the students, the items: a student a
   receipt's transaction holds stays queued, and the sweep posts it once live. It never waits for a business
   transaction, so it cannot deadlock with one (a receipt holds its student, then marks the queue; a go-live that
   waited for the student while holding the queue row did);
2. each treasury's difference (real − ledger) posts against **3102 «جاري المالك»** (what the owner took or added over
   the years and never recorded) in one entry «أرصدة الخزائن عند بدء الحسابات»;
3. the center becomes `live`. From then on every operation posts at once, shifts and the cash panel work.

A second go-live is 409 `acc_already_live`; before the backfill finished, 409 `acc_not_ready`.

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

### 10.3 Go-live runbook (for the operator, the owner and the accountant)

**1. At the deploy (nothing to do in the centers).** Migration 0025 sets every existing center that has money or stock
history to **not live**; a center with none is live at once.
- In a center that is not live, nothing changes for the staff: receipts, refunds and sales work as before (without a
  shift), and their postings wait in the queue, so nothing is lost.
- The accounting screens and the reception show «لم تبدأ الحسابات بعد». Shifts, «إيرادات ومصروفات أخرى», expenses
  and transfers are not open yet.
- The history is posted by itself **at night**: the night job runs between **22:00 and 08:00 Cairo**, one center at a
  time, 4 minutes per center per pass, every 15 minutes. It resumes where it stopped, so a large center takes several
  passes or nights. It never runs during working hours.
- The operator may instead run a center (or all of them) by hand at a quiet hour; the command does not wait for the
  night:
  `node --env-file=.env dist/cli/acc-backfill.js --tenant <slug> --apply`. Run the read-only `--dry-run` first: it
  lists any broken subledger identity (§10.2).

**2. Checking a center's backfill.**
- **On the screen:** «الحسابات» ← «إعدادات الحسابات» (`acc:journal`). The card «ترحيل البيانات السابقة» shows the state
  («في الانتظار» / «جارٍ الترحيل» / «اكتمل» / «تعذّر الترحيل»), the step and its progress (e.g. `payments 1,200/3,400`).
  Once the backfill is done, the card is replaced by the form «بدء الحسابات» (stage `opening`).
- **From the server:** `acc-backfill --tenant <slug> --dry-run` answers «backfilled already — … the subledger identities
  only» for a center that is done. Otherwise it says what would still be posted. `--apply` prints the progress, then the
  reconciliation per check (exit 1 when a check fails).
- **A failed backfill:** «تعذّر الترحيل», or a CLI error. It stays resumable: fix the cause, then run `--apply` (or wait
  for the night). The cursor keeps what is done.

**3. The go-live step** (the owner or the accountant, on «إعدادات الحسابات» → «بدء الحسابات»; choose a quiet moment —
before opening or after closing):
1. **Stop cash collection** at every reception for the few minutes of the count. Nobody collects, refunds or sells for
   cash until the step is confirmed.
2. **Read the last reconciliation** shown at the top of the form (its time and every check). When a check failed, see
   point 4 below before going on.
3. **Count and enter the real balance of every active treasury.** Count the cash in «الخزينة الرئيسية» and in each
   «صندوق الاستقبال». Take the bank and the e-wallet balances from their statements. Every active treasury must have a
   value; the form shows each one's difference from the books, and the total difference.
4. Tick «أوقفت التحصيل النقدي أثناء العد». If the last reconciliation failed (a check other than the queue), the form
   also asks for «أبدأ رغم الفروق» (acknowledging that its differences stay to be fixed after the start).
5. «بدء الحسابات», then confirm. The differences post to 3102 «جاري المالك» in one entry «أرصدة الخزائن عند بدء
   الحسابات». The center is live: shifts and «إيرادات ومصروفات أخرى» open at once, and the cashiers open their shifts
   with the counted floats.
6. Cash collection resumes.

The step cannot be repeated. A wrong count found later is corrected with a manual journal against «جاري المالك»
(«القيود» → «قيد يدوي جديد»), never by redoing the step.

**4. When the reconciliation fails.** It is shown on the go-live form and on «التقارير المالية» → «مطابقة الحسابات».
Each check lists its ledger and subledger amounts and the students or items behind the difference (§9).
1. **Run it again first:** «تشغيل المطابقة الآن» (`acc:journal`). The stored run may be older than the last posting.
   A failed `queue` check alone means postings were still waiting; they post before the go-live, so it is not a real
   difference and needs no acknowledgement.
2. **A broken subledger identity** (§10.2: a receipt or refund written around the money services) is reported per
   document. The operator corrects that document's data on the server with a reviewed script — never the ledger.
   A change to charges or allocations queues the student through the triggers, and the next posting brings the ledger
   along. Then run the reconciliation again.
3. **A small difference the owner accepts** (e.g. a test receipt from years ago): go live with «أبدأ رغم الفروق». Then
   correct it after the start: void the wrong document, or post a manual journal with a clear memo.
4. Never edit `acc_entries` / `acc_lines` by hand: they are append-only and the database refuses it.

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
| `acc:close` (the period lock forward, ACC-2; moving it back is the owner's only, §18) | admin (and the owner) |
| models `vendor-bill`, `vendor-payment` (ACC-2: `create` = record, `delete` = «إلغاء»; `read`, `export`) | admin all; accountant read / create / delete / export |
| `inv-supplier:create` / `update` (ACC-2: the vendors) | admin; accountant (added by 0026) |

Migration 0026 grants ACC-2's defaults only to the system admin / accountant roles that still hold `acc:read` (ACC-1's
default): a center whose owner took accounting away from a role keeps it away (review fix 6).
| `cash:shift` (own shift, POS cash in/out) | admin, accountant, secretary |
| `cash:transfer` (back-office transfers) | admin, accountant |
| `expense:create` (up to the limit without approval) | admin, accountant, secretary |
| `expense:approve` | admin, accountant |
| `income:create` | admin, accountant, secretary |
| models `acc-account`, `acc-entry`, `acc-line`, `expense`, `other-income`, `cash-transfer`, `cash-session` | admin all; accountant all; secretary reads its own cash documents |

**A read-only center** («اشتراك المركز» `read_only`, fix round 9): every accounting write answers 402
`subscription_read_only` except closing a shift (`POST shifts/:id/close`) and running the reconciliation (`POST
reconcile`) — `@AllowReadOnly` (lead decision): a counted drawer is closed and a check runs whatever the subscription.

Teacher, assistant and kiosk get none. A teacher-limited user never gets any of it whatever the roles say (`canAcc*`
helpers; every model is `money: true`; the ledger's amounts are `finance: true`). Migration 0025 grants the defaults to
existing centers' system roles; new centers get them from `SEEDED_ROLES`.

## 14. What ACC-2 and ACC-3 build on

- ACC-2: `acc_settings.lock_date` and the lock trigger exist (the screen and `acc:close` come); vendors grow from
  `inv_suppliers`; vendor bills clear 2105 / post to 2101 through the same posting service (`postDocument`); the
  balance sheet reads the same ledger; the opening wizard is a manual journal against 3104.
- ACC-3: settlements post Dr 5201 / Cr 2102 with the teacher dimension; payouts Dr 2102 / Cr treasury through the shift
  logic; teacher statements are ledgers of 2102 filtered by `teacher_id`.

## 15. Tests (ACC-1; ACC-2's in §21)

| Spec (apps/api/test/accounting/) | What it pins | Database |
|---|---|---|
| `posting.int.spec.ts` | each charge kind's revenue, receipts (applied / prepaid), the method map, voids, cancellations, refunds with a deduction, replays, append-only + balanced at commit | ECMS_DOMAIN_TEST_DB |
| `stock.int.spec.ts` | goods receipts (on account / paid), a student's book, a free copy, walk-in sale + return, write-off, the average's rounding | ECMS_DOMAIN_TEST_DB |
| `cash.int.spec.ts` | the shift fixture (expected = counted), handover, a pending expense rejected in its open shift (variance 0, 1107), «حد المصروفات اليومي لكل كاشير» (a running total, pending and kept rejections counted, a reopened shift, two at once), voids, cash on any screen in the user's open shift, POS «سحب نقدية» to the owner, the races (two cashiers / one drawer; a close vs a receipt, both orders), manual journals (same key at once → one journal; another body → 409) | ECMS_DOMAIN_TEST_DB |
| `reports.int.spec.ts` | every report and its Excel file, the trial balance vs the accounts, revenue by group / teacher / subject, the chart's rules | ECMS_DOMAIN_TEST_DB |
| `access-http.int.spec.ts` | every role over HTTP, teacher-limited never, the secretary's own documents, the attachment quotas (center, user) | ECMS_DOMAIN_TEST_DB + PLATFORM_DB |
| `isolated.int.spec.ts` | the seeded-center backfill (the daily pass never backfills; dry run one transaction per chunk, nothing walked once backfilled; apply, real dates, reconciled, rerun = nothing), the go-live (every treasury, cash stopped, a failed reconciliation acknowledged; no deadlock with receipts holding students, each posted once), the lock date, require-shift, the flusher (one statement when nothing queued; faults), a void's cash side decided by its request (an archived drawer, posted by the close), the attachment foreign key, the same key at once = one number | ECMS_ACC_ISOLATED_DB (`acc_iso`) |
| `migration-0025.int.spec.ts` | 0025 on a center with history: tables, chart = ACC_CHART, not live, roles, triggers, reruns; a new center live | its own `ecms_t_acc_m0025_*` |

The specs never change a center-wide setting on the shared domain DB (another suite may be collecting cash); those
that do run on the isolated one. `e2e/accounting.spec.ts` drives the reception's shift and the reports in the browser.

# ACC-2 — payables, receivables, the balance sheet, the period lock

## 16. Vendors and vendor bills «الموردون وفواتيرهم»

- **Vendors** are `inv_suppliers`, grown into general vendors (not only book suppliers): name, contact, phone, **tax id**
  (`tax_id`, migration 0026), notes, active / archived — the engine model `inv-supplier` («الموردون»), now also offered to
  the accountant (`inv-supplier:create` / `update`). A vendor's balance is 2101 «دائنون — الموردون» with the vendor as the
  party (`inv-supplier.balance`, `finance: true`). An archived vendor takes no new bill or payment (422
  `acc_vendor_inactive`).
- **Screens:** «الموردون وفواتيرهم» `/accounting/vendors` (every vendor: what is owed, open bills, overdue, advances,
  goods receipts not billed), a vendor's page `/accounting/vendors/:id` (its open bills, advances and «تسوية الدفعات
  المقدمة», unbilled receipts, its statement with Excel / print), «فاتورة مورد جديدة» `/accounting/vendor-bills/new`, the
  engine lists `/m/vendor-bill` and `/m/vendor-payment` with a «التفاصيل» panel on each record.

### 16.1 The data

| Table | What it holds |
|---|---|
| `acc_vendor_bills` | «فاتورة مورد» VB-YYYY-NNNNNN (sequence `acc_vendor_bill`): vendor, kind (`receipt` / `expense` / `opening`), date, due date, the vendor's invoice number, note, amount, `grni` (the received value it cleared), `paid_amount` (= Σ its allocations), state posted / void, the invoice's photo (`attachment_id`, one bill per attachment), `opening_id`, Idempotency-Key, void reason / by / at. Checks: amount > 0; 0 ≤ paid ≤ amount; due ≥ date. |
| `acc_vendor_bill_lines` | an `expense` bill's lines: account, amount, memo |
| `acc_vendor_bill_receipts` | the goods receipts a `receipt` bill covers, with each one's received value; `active` false once the bill is void. **One live bill per receipt**: a partial unique index on `receipt_id` WHERE `active`. |
| `acc_vendor_payments` | «سداد مورد» VP-YYYY-NNNNNN (sequence `acc_vendor_payment`): vendor, treasury, shift (`session_id`), date, amount, `unallocated_amount` (= amount − Σ its allocations: the vendor's advance), reference (cheque / transfer), note, state, Idempotency-Key, void fields. Check: 0 ≤ unallocated ≤ amount. |
| `acc_vendor_allocations` | a payment's part on a bill (unique per pair); deleted when either is voided |
| `acc_openings` | a run of «الأرصدة الافتتاحية»: date, memo, its entry, Idempotency-Key + the body's fingerprint (§19) |

### 16.2 Posting

| Document | Debit | Credit |
|---|---|---|
| bill from goods receipts | 2105 the receipts' received value; 5104 the difference when the bill is dearer | 2101 the bill's amount (vendor); 5104 the difference when it is cheaper |
| bill on credit (expenses, a fixed asset) | each line's account (an expense account, or an asset that is neither a treasury nor a system account) | 2101 (vendor) |
| opening bill (§19) | 3104 «أرصدة افتتاحية» | 2101 (vendor) |
| a bill's void | the reversal of its entry, dated today | |
| vendor payment | 2101 (vendor) | the treasury (a drawer with the shift) — or 3102 «جاري المالك» when the owner paid it himself |
| a payment's void | the reversal; its drawer cash into the same shift while open, else the voider's open shift, else 1101 (as a cash document's void, §6) | |

- **The received value** of a goods receipt = Σ `round2(qty × unit_cost)` of its `receive` moves — exactly what syncItems
  credited 2105 for it (a line received without a cost carries the moving average then). A bill clears that from 2105;
  `amount` defaults to it (no variance). **Price variance → 5104** «فروق أسعار المشتريات», an expense account: the
  inventory account must keep equalling Σ stock value (the reconciliation), so a later price does not revalue the stock
  (owner question Q1, §22).
- A bill may cover several receipts of the vendor and receipts received **without** a vendor. Refused: a receipt paid when
  it was received (409 `acc_receipt_paid`: its 2105 was settled from a treasury then), one a live bill covers (409
  `acc_receipt_billed`), another vendor's (422 `acc_receipt_vendor`). The receipts' rows are locked `FOR UPDATE` while
  the bill links them, and the partial unique index refuses a second live link anyway.
- Dates: the bill / payment date is never after today and never in a locked period (422 `acc_period_locked`); due date ≥
  date (422 `acc_due_before_date`), default the bill's date (owner question Q2). A void posts today (moved past the lock
  date when needed).
- Each write takes an `Idempotency-Key` (locked first: a second request with it waits and replays; another body is 409
  `acc_idempotency_mismatch`), like the cash documents. The invoice photo uses the expenses' attachments (the same
  quotas; the orphan cleanup keeps what a bill holds; readable through the bill by its recorder, `vendor-bill:read` or
  `acc:read`).
- Nothing before the go-live step (422 `acc_not_live`).

### 16.3 Voids

- **A bill's void** (`vendor-bill:delete`, a reason): its entry reversed today; the payments that had paid it get their
  parts back and those go at once to the vendor's other open bills, oldest payment and bill first — the rule a new bill
  follows (fix round 7); what is left is the vendor's advance (never refunded by a guess); its receipts' links go
  inactive (billable again).
- **A payment's void** (`vendor-payment:delete`, a reason): its entry reversed today (the cash side as above); its
  allocations are released, the bills reopen.

### 16.4 Existing goods receipts (the backfill concern)

Every goods receipt posted by ACC-1 on account (not paid from a treasury) sits in 2105 with its received value. **ACC-2
converts nothing by itself**: no migration and no job posts for them, so nothing is ever posted twice. A center turns them
into bills with the normal form — «فاتورة مورد جديدة» → «من أذون استلام» lists every unbilled, unpaid receipt of the
vendor (and those without a vendor), whatever its date; the bill (dated in an open period) clears exactly their received
value. A receipt the owner already paid **before** the accounting went live is billed the same way and then «سداد مورد»
from «جاري المالك» (the owner paid it himself): net Dr 2105 / Cr 3102, which offsets the cash that left before the
go-live count (the go-live put the missing cash on 3102). A receipt left alone stays in 2105 — visible as the vendor's
«أذون بلا فاتورة» on the vendors page. A receipt paid from a treasury when it was received (ACC-1's `paid_account_id`)
needs no bill.

**With the opening wizard** (fix round 2): a vendor's statement balance usually includes the goods already received on
account — their value is in 2105. Entering that balance in «الأرصدة الافتتاحية» and billing the receipts later would owe
them twice (2101 = statement + bills, while the AP check stays green: both are real bills). So the wizard refuses a
vendor's balance while the vendor has receipts on account, dated on or before the opening date, that no live bill covers
(422 `acc_opening_unbilled_receipts`, the receipts listed; the wizard shows them under the vendor's row with a link to
bill each). The order is: bill those receipts, then enter the statement balance **less** their bills.

## 17. Vendor payments «سداد الموردين» and allocation

### 17.1 Where the money comes from
The cash documents' rules (§6, `resolveTreasury`): a **cashier** (neither `cash:transfer` nor `expense:approve`) pays only
from her own open shift's drawer, today (409 `acc_no_shift`, 403 `acc_own_drawer_only`, 422 `acc_today_only`); others
choose any active treasury and an open date, default their open shift's drawer, else «الخزينة الرئيسية»; a drawer
another user's open shift counts is refused (409 `acc_drawer_in_shift`). «جاري المالك» (3102) — the owner paid it from
his pocket — only for the owner or an approver (403 `acc_owner_side`). A payment from a drawer carries the shift: the
shift's expected cash counts it in «سداد الموردين» (`ShiftCash.vendorPayments`, from the drawer's own lines of the
shift's payments, net of a void whose cash came back), and the shift report lists it.

### 17.2 Allocation
- **Default: oldest first** over the vendor's open bills by due date, date, id. **Manual:** `allocations` exactly as
  given — each at most the bill's open amount (422 `acc_allocation_exceeds`), only the vendor's posted open bills (422
  `acc_allocation_bill`), Σ at most the payment (422 `acc_allocation_total`).
- **Partial payments** leave the bill open for the rest.
- **Over-payment:** what no bill takes stays `unallocated_amount` on the payment: **the vendor's advance «دفعة مقدمة»** —
  a debit inside 2101 for that vendor (its balance goes negative). A new bill takes the vendor's advances at once, oldest
  payment first (`applyAdvances`, default on); «تسوية الدفعات المقدمة» on the vendor's page (`API.acc.vendorAllocate`)
  applies them to the open bills by hand. Allocation never posts: bills and payments both sit on 2101 with the vendor as
  the party.
- **Vendor payments and the cashier's daily expense limit** (owner decision 2026-10-29, confirmed): a vendor payment is not
  an expense — it settles a bill already in the books — so it never counts toward «حد المصروفات اليومي لكل كاشير». By
  default only the owner, the admin and the accountant pay vendors (`vendor-payment:create`; never the secretary); a role
  given it later pays from its own open shift's drawer, today, and the shift counts it in «سداد الموردين».
- **One live bill per vendor invoice number** (fix round 8): a second bill of the same vendor with the same `reference`
  (case and spaces ignored) is refused (422 `acc_vendor_ref_duplicate`, the first bill named); a voided bill and opening
  bills don't count.
- **Costs** (fix round 8): the goods receipts' written cost and received value, and a bill's received value and variance,
  are costs the center paid — the API sends them only to report:finance (`canSeeCosts`, like every cost); without it the
  vendor pages and the bill form show the receipts without their value, and the invoice amount is typed.
- **A payment from «جاري المالك»** (`VendorPaymentDto.ownerSide`): its void dialog says the amount goes back to «جاري
  المالك» (3102), never «to the treasury».
- **Concurrency:** every change of one vendor's bills, payments and allocations (create, void, allocate, apply advances,
  the opening wizard) takes the vendor's advisory lock first (`pg_advisory_xact_lock(hashtext('acc-vendor'), vendor)`,
  held to the commit): two payments on one bill run one after the other — the second sees what the first left open and
  keeps the rest as an advance; a void never deadlocks with them. The database's checks (paid ≤ amount, 0 ≤ unallocated ≤
  amount) are the last guard.

### 17.3 The reconciliation's AP check
`ap_vendors`: 2101's credit balance = Σ (amount − paid_amount) of posted bills − Σ `unallocated_amount` of posted
payments; the vendors behind a difference are listed. Every 2101 line comes from a vendor document (manual journals
refuse 2101: `CONTROL_KEYS` in journals.ts), so the identity holds by construction; a mismatch means data written around the service.

## 18. «إقفال الفترة» (the screen and `acc:close`)

- `/accounting/period-lock` (read: acc:read or acc:close): the lock date now; **forward** («إقفال حتى هذا التاريخ»,
  acc:close — the owner and the admin by default, never the accountant) to a day **before today** (422 `acc_lock_future`):
  today stays open, so the day's automatic postings are never pushed to tomorrow. Before saving the screen shows what the
  proposed date leaves behind: expenses awaiting approval dated in it (approved later, they post on the first open day),
  postings still queued (the controller drains the queue before it locks, in short transactions of its own), shifts open
  since then, the last reconciliation.
- **The history first** (fix round 1): locking forward is refused while the center is not live (422 `acc_not_live`: the
  backfill and the go-live drain post the queue as history on the documents' own dates, and a lock would push them past
  it), and refused while queue rows whose postings would be dated on or before the proposed date remain after the drain
  (409 `acc_lock_queue_pending` {count}; `queuedThrough`: receipts and refunds by their date or their void's, walk-in
  sales, goods receipts, stock moves not posted yet — a `student` row posts on the day it is drained). A lock never moves
  a document's own date; only a document recorded later, dated in the locked period, is moved (automatic) or refused (dated
  by the user).
- **Back / clear** «فتح فترة مغلقة»: the center's **owner only** (`isOwner`, never a role: 403 `acc_unlock_owner`), with a
  reason (422 `acc_unlock_reason`).
- Every change is audited (`audit_log` model `acc-period`, action lock / unlock, `{from, to, reason}`) and listed on the
  screen. The settings row is locked `FOR UPDATE` for the change.
- **Against postings in flight** (fix round 4): the trigger reads `lock_date` with a plain SELECT, so a transaction that
  checked an entry against the old date could commit after the lock. A forward move therefore first takes `LOCK TABLE
  acc_entries IN SHARE ROW EXCLUSIVE MODE` (then the settings row): it waits until every transaction writing entries has
  committed — their entries were open-period entries when written — and the entries written after it wait for it and meet
  the new date. Same order as every writer that posts and then stores into `acc_settings` (the reconciliation, the
  backfill); the go-live (settings row, then entries) never meets it, since a forward lock is refused before any lock
  while the center is not live. The wait is bounded (`lock_timeout` 5 s → 409 `acc_lock_busy`, try again).
- The rules of §8 hold: documents the user dates in the locked period → 422 `acc_period_locked` (expenses, other income,
  transfers, manual journals, vendor bills and payments, the opening wizard); automatic postings → the first open day; a
  void of an older document posts today. A posting that read the lock before it moved meets the trigger: `postEntry`
  maps that refusal to 422 `acc_period_locked` (an automatic posting's savepoint keeps its queue row for the sweep).

## 19. «الأرصدة الافتتاحية» (the opening-balances wizard)

`/accounting/opening` (acc:journal; the center live): what the center owed and owned before its accounting started that
the go-live step does not hold.
- **Vendors' balances:** each becomes an **opening bill** VB-… (kind `opening`, Dr 3104 / Cr 2101 with the vendor; its own
  due date) — paid, aged, voided and reconciled like any bill. Refused while the vendor has goods receipts on account up to
  the opening date that are not billed (§16.4): bill them first, then enter the balance less their value. Only what the center owes (> 0); an advance held by a
  vendor at the start is entered as an asset line (e.g. 1107) (owner question Q4).
- **Other accounts:** asset / liability / equity accounts that are not headings, treasuries (the go-live step counted
  them: never twice), control accounts (1105, 2103, 1106, 2105, 2101, 2102 — their balance is a subledger's) nor 3104
  itself (422 `acc_opening_account`); each line a debit or a credit; one entry «أرصدة افتتاحية» (source `opening`) with
  their difference on **3104**.
- Dated by the user (default: the day before the go-live), refused in a locked period; one Idempotency-Key per run (the
  body's fingerprint kept in `acc_openings`: the same body replays, another is 409). A run is never edited: a wrong line is
  corrected with a manual journal, a wrong vendor balance by voiding its opening bill. The earlier runs are listed.

## 20. Reports: the balance sheet, aging, the vendor statement

- **«الميزانية»** `/accounting/balance-sheet`, `report('balance-sheet') ?date&compare` (acc:read): every asset (debit −
  credit), liability and equity account (credit − debit) up to the date, headings summing their children; the revenue −
  expenses not closed yet show in equity as two rows: **«صافي ربح (خسارة) العام حتى التاريخ»** (from the fiscal year's
  start, `ACC_FISCAL_YEAR_START_MONTH` = January: owner question Q3) and **«أرباح (خسائر) سنوات سابقة لم تُرحَّل»**.
  Assets = liabilities + equity at every date (every entry balances) — `balanced` is shown. An optional comparison date
  adds a column. Excel and print.
- **«أعمار الديون»** `/accounting/aging?kind=ap|ar`, `report('ap-aging')` / `report('ar-aging') ?groupId&teacherId&gradeId`
  (acc:read) — today's open items aged by days past their due date: `current` (not due yet; AP only), 0–30, 31–60, 61–90,
  over 90 (`agingBucket`):
  - **AP:** each vendor's open bills; its unallocated payments as credit; net = 2101 for the vendor; Σ net = 2101.
  - **AR:** each student's due charges (live, due on or before today, amount − discount − Σ allocations); filters: the
    charge's group, the group's teacher, the student's grade; the student's credit (unallocated money + paid ahead: 2103's
    subledger) beside — the whole student's, listed without a group / teacher filter only for students with credit and no
    due charge; unfiltered, Σ net = 1105 − 2103.
  - The page says whether the total matches the ledger (`ledger`); Excel and print.
- **The vendor statement** `report('vendor-statement') ?vendorId&from&to` (acc:read or the vendor models): the vendor's
  2101 lines with a running balance (credit-normal: what is owed), its open bills and advance. Excel and print.
- The dashboard's `AccDashboard` gains `payables` (2101) and `payablesDue` (the open bills **due**).
- **Due and overdue — one definition** (fix round 7; `isDue` / `isOverdue` in `@ecms/shared`): a bill is **due** on its due
  date and after it (due date ≤ today: «مستحق حتى اليوم» on the dashboard and the vendors page); it is **overdue** once the
  due date has passed (due date < today: «المتأخر بعد الاستحقاق», the red dates). Aging counts the days from the due date
  itself (due today = 0 days, in 0–30).

## 21. Worked examples (ACC-2) and tests

Center: «مكتبة النور» is a vendor; 1101 the main treasury; a cashier's drawer 110201.

1. **Goods received on account** (ACC-1): 10 × 30 → Dr 1106 300 / Cr 2105 300. A second receipt, 5 × 20 received
   without a vendor → Dr 1106 100 / Cr 2105 100.
2. **The vendor's invoice for both is 410**: bill VB-… (receipt) → Dr 2105 400 / Dr 5104 10 / Cr 2101 410 (vendor). 2105
   for the two receipts is 0. An invoice of 95 for a receipt worth 100 → Dr 2105 100 / Cr 5104 5 / Cr 2101 95.
3. **Rent and a printer on credit**: bill (expense) 1,000 to 5203 and 4,000 to 1201 «أجهزة» → Dr 5203 1,000 / Dr 1201
   4,000 / Cr 2101 5,000.
4. **Bills 300 (due 20 days ago), 200 (due 5 days ago), 500 (due in 10 days); a payment of 400 from 1101**: Dr 2101 400 /
   Cr 1101 400; oldest first: 300 + 100. AP aging: 0–30 = 100, not due = 500. **A payment of 600**: 100 + 350 + an advance
   of 150 → 2101 for the vendor = −150 (debit). The next bill of 100 takes 100 of the advance at once.
5. **A cashier pays 120 from her drawer**: Dr 2101 120 / Cr 110201 120 (her shift) → the shift's «سداد الموردين» 120,
   expected cash −120. Voided while the shift is open: Dr 110201 120 / Cr 2101 120 in the same shift; the bill reopens.
6. **A receipt paid before the go-live**: bill it (Dr 2105 / Cr 2101), then pay it from «جاري المالك» (Dr 2101 / Cr
   3102): net Dr 2105 / Cr 3102.
7. **Opening balances** dated the day before the go-live: vendors 1,500 + 700 → two opening bills (Dr 3104 / Cr 2101);
   lines 1201 Dr 20,000, 2104 Cr 3,000, 3101 Cr 10,000 → Dr 1201 20,000 / Cr 2104 3,000 / Cr 3101 10,000 / Cr 3104 7,000.
8. **Locking October on November 3**: lock date 2026-10-31 (the owner or admin). An expense dated October 20 → 422
   `acc_period_locked`; a receipt back-dated to October 25 posts on November 1; a bill of October 15 voided today posts
   its reversal today. Reopening (the owner, «تصحيح فاتورة مورد») to October 15 is in the lock history.

| Spec (apps/api/test/accounting/) | What it pins | Database |
|---|---|---|
| `vendors.int.spec.ts` | bills from receipts (several, without a vendor, a line without a cost, variance both ways), the refusals, void + billed again, the key's replay at once, bills on credit and the accounts refused, payments (oldest first, partial, manual, over-payment → advance → applied to the next bill, «تسوية الدفعات المقدمة», voids reopen / release), the AP check, a cashier's payment from her shift (today only, her drawer, never «جاري المالك»; the expected cash; the void in the open shift; the close), two payments on one bill at once, aging buckets on fixed dates (AP, AR with the filters), the vendor statement, the balance sheet | ECMS_DOMAIN_TEST_DB |
| `acc2-isolated.int.spec.ts` | the period lock (forward / back / clear, the owner only, the reason, history; refused documents of every kind, moved automatic postings, today's reversal of an older bill, the trigger's refusal mapped to 422), the opening wizard (bills, the 3104 entry, refusals, replay, paid like any bill), the balance sheet (balanced, this year's result = the income statement, a bill moves liabilities and the result), the AP check | ECMS_ACC2_ISOLATED_DB (`acc2_iso`) |
| `migration-0026.int.spec.ts` | 0026 on a center with ACC-1 data (a receipt in 2105, an account on 5104): the tables, 5105 for `price_variance`, the sequences, the roles (admin, accountant), the ledger untouched, reruns; a new center gets 5104 | its own `ecms_t_acc2_m0026_*` |
| `access-http.int.spec.ts` | ACC-2's matrix per role (vendors, bills, payments, voids, aging, balance sheet, statement, period lock, opening) | ECMS_DOMAIN_TEST_DB + PLATFORM_DB |

`e2e/accounting-acc2.spec.ts` drives a goods receipt → its bill → a partial payment from a shift → aging → the balance
sheet → locking last month → a back-dated expense refused, in Arabic and English, at 390 px.

## 22. Owner questions (the defaults built) and the help to write

| # | Question | Built (default) | Alternative |
|---|---|---|---|
| Q1 | A vendor bill's price differs from the goods' received value | the difference to 5104 «فروق أسعار المشتريات» (expense); the stock's average cost is unchanged (1106 = Σ stock value keeps reconciling) | revalue the items still on hand (average cost) and expense only the part already sold |
| Q2 | A bill's default due date | the bill's date (due at once) | a per-vendor or center-wide credit term (e.g. 30 days) |
| Q3 | The fiscal year | January–December (`ACC_FISCAL_YEAR_START_MONTH = 1`) | July–June, or a center setting |
| Q4 | A vendor holding an advance at the start | entered as an asset line (e.g. 1107) in the wizard | an "opening advance" document on 2101 (a negative opening bill) |
| Q5 | Who may lock | `acc:close` (owner, admin); the accountant not | the accountant too (grant `acc:close`) |
| Q6 | Reopening a locked period | the owner only, with a reason | also `acc:close` holders, or nobody (an adjusting journal in the open period instead) |
| Q7 | A new bill takes the vendor's advances | yes, oldest payment first (`applyAdvances` default true) | never by itself: «تسوية الدفعات المقدمة» by hand only |
| Q8 | Existing goods receipts in 2105 | left as they are; billed with the normal form when the vendor's invoice arrives (§16.4) | a one-off "settle all old receipts" against 3102 / 3104 in the wizard |
| Q9 | Who may pay vendors from a drawer | whoever holds `vendor-payment:create` (admin, accountant); a secretary only when granted, then from her own shift | give the secretary `vendor-payment:create` by default |

**Help to write** (the content release; the tours point to the closest existing article until then — `ACC2_HELP` in
`core/tour/defs/accounting.ts`): «الموردون وفواتيرهم» (vendors, bills from goods receipts and on credit, the price
variance, the invoice photo, voids, existing receipts — §16), «سداد الموردين» (where from, the shift, oldest first, manual
allocation, advances, voids — §17), «أعمار الديون والميزانية» (the buckets, the filters, the credit column, the
balance sheet's result rows and comparison — §20), «إقفال الفترة والأرصدة الافتتاحية» (who locks, what is refused and
what moves, reopening; what the wizard takes and what it leaves to the go-live and the records — §18–§19). Pictures: the
vendors page, a bill from receipts, a payment's allocation, the aging tabs, the balance sheet, the lock screen, the wizard.
