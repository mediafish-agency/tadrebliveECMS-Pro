# «الكتب والمذكرات» — the inventory, the reception's book sales and free copies (phase 1)

The center's books and handouts: items with barcodes, paid or free, received into one stock location, sold or handed to
students at the reception (POS) and sold to walk-in buyers («بيع سريع»). Phase 2 adds shipping through carrier plugins
(Bosta first); its values are reserved in the data already and refused by the API until then.

- **Contracts:** `packages/shared/src/inventory.ts` (DTOs, `INV_ERRORS`, `INV_LIMITS`, the barcode helpers),
  `registry/inventory.ts` (the `inv-*` models).
- **API:** `apps/api/src/inventory/**`.
- **Migration:** tenant `drizzle/tenant/0022_inventory.sql`.
- **Web:**
  - `apps/web/src/app/features/inventory/**`;
  - the POS «الكتب» tab (`features/pos/pos-books.ts`, `packages/client/src/pos/books.state.ts`);
  - the portal «كتبي» (`features/portal/student/portal-books.tab.ts`).
- **Plan:** `/home/mohamed/.claude/plans/use-info-in-cereditional-txt-robust-nest.md` (D1–D10).

## 1. Who does what

| Permission | Default roles | What it opens |
|---|---|---|
| `book:sell` | admin, secretary, assistant | the POS «الكتب» tab, «تسليم», pre-orders, «بيع سريع» (with payment:collect) |
| `book:return` | admin, accountant | «إرجاع» on the order page (a walk-in's cash back also needs payment:refund) |
| `stock:manage` | admin | «استلام بضاعة», «تسوية» / «إعدام تالف», «الجرد» |
| `inv-*:read` | admin; secretary / accountant / assistant partly | the lists, the item's «المخزون», «التقارير» (cost columns with report:finance) |

- A paid line also needs `payment:collect` (`canSellPaidBooks`). The assistant (book:sell, no payment:collect) hands
  over free copies only.
- A teacher-limited user never gets anything of it, whatever the roles grant (`canSellBooks`, `canManageStock`,
  `canSeeInventory`; `inv-order` and `inv-order-line` are money models).
- Migration 0022 grants the defaults to existing centers' system roles; new centers get them from `SEEDED_ROLES`.

## 2. The money (D1–D9)

### D1 / D2: a paid line never stays open
Each paid line becomes an `extra` charge whose note is «اسم الصنف × n» (the receipt's line). It is paid **in the same
transaction** by `collectPayment()` with **manual allocations** equal to those charges, for exactly their total. The order
of work (`sales.ts` `checkout` / `deliverOrder`):

1. Lock the student.
2. `ensureMonthlyCharges`: a month that started since the daily run is billed now, and the student's credit pays it.
3. Insert the charges.
4. Collect.

FIFO and `applyCredit` can therefore never pay old dues with book money, nor book charges with credit. The receipt's
`unallocated` is 0, checked in code.

### D3 (phase 2): cash on delivery books nothing at order time
A Delivered re-read creates the charges and a `carrier_cod` payment (`receivedBy` null, key `ship:<id>:cod`).

### D4: `carrier_cod` is display only
- `carrier_cod` is in `PAYMENT_METHODS` for display only.
- `SYSTEM_PAYMENT_METHODS` / `STAFF_PAYMENT_METHODS` keep it out of the collect and refund schemas, the center's
  method picker, the POS and the dialogs.

### D5: book charges are never «استرداد» candidates
The rule lives in `refunds.ts` `candidateSql` and in `isRefundCandidate` (`InstallmentRow.bookOrderId`).

A book comes back through its order's «إرجاع»:
- the copy goes back to the stock (`return`, at its issue cost), or is written off (damaged: a `return` move and a
  `write_off` move, both kept);
- the charge is reduced (`reducePaid`) or cancelled (`cancelCharges`, note `book return`): its paid money becomes the
  student's credit;
- `applyCredit` lets that credit pay the student's open dues first, as a void or a refund does;
- «استرداد» pays out what is left.

Stock and money never disagree.

### D6: a free copy is a grant
An `inv_free_grants` row (state `given`, the eligible group recorded); partial unique (item, student) WHERE given, so a
concurrent second hand-over fails. A return voids it, and the student may take one again.

Eligibility:
- the item is `freeForEnrolled`;
- the student has an **active** enrollment in a group matching **all** of the item's links (group, subject, grade,
  teacher; at least one link, `inv_items_free_link_chk`).

A free item keeps at least one link. Deleting the group, subject, grade or teacher that is a free item's only link is
refused with 409 `inv_free_item_link`, and the message names the item(s). Link the item to another record, or clear
«نسخة مجانية للمشتركين», then delete. The guard is chained at application bootstrap onto those models' `beforeDelete`
hooks (`items.hooks.ts registerFreeLinkGuards`); the CHECK would refuse the delete anyway, without naming the item.

A free line is one copy at no price (`inv_order_lines_free_chk`).

### D7: stock
- Every change is a guarded `UPDATE inv_stock` after the rows are locked **in item-id order**.
- **The lock order** is student → order → the orders the operation may fill or requeue (id order) → every stock row it
  may touch, taken **at once** (`sales.ts lockOrdersThenStock`). For a goods receipt, these are the receipt's items and
  every item of the waiting orders. A receipt for item 3 that fills an order for items 2 and 3 therefore never holds row 3
  while a sale holding row 2 waits for it.
- `inv_moves` is append-only (trigger `inv_moves_append_only`). Invariant: `on_hand = Σ moves`; the item card shows
  `balanced`.
- Reservations (ready pre-orders) move `reserved` only.
- **`reserved ≤ on_hand`** for every item that does not allow negative stock:
  - «تسوية» / «إعدام تالف» cannot go below zero (409 `inv_negative_stock`), nor below what ready orders hold (409
    `inv_stock_reserved` {itemId, onHand, reserved}). Cancel or deliver the order first, or post a count.
  - «تسليم» needs the copies on hand as well as the reservation.
  - A damaged return's write-off is the exception: the copies came back in the same transaction, so they leave
    whatever other orders hold.
- **A count** sets the counted quantity, whatever is reserved. Where it lands below what ready orders hold, the
  **newest** of those orders go back to «في انتظار البضاعة» (their whole reservation is released, all lines or none)
  until the rest fit. «ترحيل الجرد» answers with these orders (`requeuedOrders`), and the count page lists them. The next
  receipt fills them again.
- **Waiting orders are filled whenever the stock rises:** after a goods receipt, a positive «تسوية», a count that raises
  the stock, and a restocked return. Each fill takes the orders oldest first and sends `book.ready`.
- The cost is a moving average: a receipt re-weights it, and each issued line keeps its cost (`unit_cost`).
- Below zero only for an item with «السماح بالبيع بدون رصيد».
- **The ledger «الحسابات» (docs/ACCOUNTING.md §7, ACC-1):** every move is posted at `round2(qty × unit_cost)` by
  `accounting/sync-items.ts` (from the posting queue: the triggers of tenant migration 0025 queue each `inv_moves` insert):
  a receipt Dr «مخزون الكتب والمذكرات» (1106) / Cr «حساب وسيط استلام بضاعة» (2105); a sale Dr «تكلفة الكتب المباعة»
  (5101); a hand-over Dr «نسخ مجانية» (5102); a return the opposite (5102 when the returned line was free); an adjustment,
  a count or a write-off «عجز وتلف المخزون» (5103). Then each item's 1106 is brought to `round2(on_hand × avg_cost)`
  against 5101 (the average's rounding, a negative stock re-costed), so 1106 always equals Σ the stock's value (the
  reconciliation checks it). A walk-in sale «بيع سريع» posts its cash against «مبيعات الكتب والمذكرات» (4104); a student's
  book charge is 4104 revenue when it falls due (at once: it is due today).
- **A goods receipt paid at once** (`GoodsReceiptRequest.paidFromId`, stored as `inv_receipts.paid_account_id`, a treasury
  account; 422 `acc_not_treasury` otherwise) also posts Dr 2105 / Cr that treasury for its total cost; without it the
  receipt stays on account in 2105 until ACC-2's vendor bill.

### D8: the internal barcode
The internal barcode is an EAN-13 in the GS1 in-store range `29` + the `inv_barcode` counter (ten digits) + the check
digit. It never collides with an ISBN (978 / 979), an Egyptian EAN (622), a student code or a phone.

The item hook normalizes what staff type:
- hyphens and spaces are dropped;
- a UPC-A gets its leading 0;
- an ISBN-10 becomes its ISBN-13;
- a wrong check digit is 422 `inv_barcode_invalid`;
- a code another item has is 409 `inv_barcode_taken`;
- a blank one gets an internal code.

Other printed codes (letters) are kept and printed as Code128. The POS scan router only treats EANs as items, so it
sends such a label to the student lookup first. When no student has the code, the screen tries it as an item's exact
barcode before «غير موجود»: the item goes to the student's basket, or, with no card on screen, to the
«امسح بطاقة الطالب أولًا» hint. While «بيع سريع» is open the label is tried first. The «الكتب» search box does the same:
a text that neither a name nor a code matches is looked up as the exact barcode (an ISBN-10 as its ISBN-13).

### D9: walk-in sale «بيع سريع»
- An `inv_cash_sales` row WS-YYYY-NNNNNN (no student, so outside every balance), in the cashier's «ملخص اليوم»
  (`kind = walk_in`).
- Its return pays the cash back as its own negative WS row (`walk_in_return`, counted like a refund) and needs
  payment:refund.
- No free copies and no shipping for walk-ins (`inv_orders_walk_in_chk`).
- The buyer's optional phone is masked on the order page (`010****5678`, `maskBuyerPhone`). It is printed in full only
  on that buyer's slip.

## 3. Orders

`inv_orders` BO-YYYY-NNNNNN; statuses `awaiting_stock → ready → delivered`, `cancelled`, `returned` (the shipping ones
are phase 2's).

- **A sale at the desk** (`POST checkout`) is delivered at once.
- **A pre-order** (`POST orders`, from the student page) reserves its stock when there is enough (ready), else it waits.
  Waiting orders are filled oldest first whenever the stock rises (D7). Each order made ready sends the portal push
  `book.ready` «طلبك جاهز للاستلام» (muted with the guardian's «المواعيد» switch). An order that a count sent back and
  that becomes ready again is told again. The order page also offers a wa.me «إبلاغ بجاهزية الطلب».
- **«تسليم»** issues from the reservation and takes the money at the order's prices.
- **One date per operation:** a sale or a «تسليم» takes Cairo's date once. The book charges' due date, the receipt's
  date and the month billing before them (`collectPayment(…, { asOf })`) all use it, so a sale started at 23:59 on the
  last day never bills the next month after midnight (the credit would then pay the books).
- **Idempotency:** the money writes (checkout, «تسليم», «إرجاع») need an `Idempotency-Key`. The same key replays the
  result; another body under it is 409 `inv_idempotency_mismatch`; another total is 409 `inv_price_changed` with the
  current prices.
  - A key belongs to **one order**: a «تسليم» or «إرجاع» key used for another order is 409 with `fields: ['orderId']`.
    The «تسليم» check runs before anything else.
  - Each write keeps its request's fingerprint in its audit row (`changes.request`):
    - checkout: the buyer, the lines, the method, the reference and the total;
    - «تسليم»: the method, the reference and the total;
    - «إرجاع»: the lines, restock and the method.
  - Without that audit row, the recorded order is compared instead: the buyer and the total for a checkout, the total
    for a «تسليم», the lines and restock for a return.

## 4. Reports and notifications

- `GET /api/inventory/reports/:kind`:
  - `stock` (with value);
  - `sales` (student and walk-in revenue less returns; cost and margin);
  - `free` (copies per group and its active members);
  - `low`;
  - `moves`.

  Cost columns only with report:finance (`canSeeCosts`). `sales` is revenue, so it needs report:finance, or
  inv-order:read together with the right to see balances (`canSeeBookSales`). Otherwise it is 403, and the page hides
  its tab (so not for the assistant). At most `INV_LIMITS.reportRowsMax` rows.
- A goods receipt's total cost (`inv-receipt.totalCost`) is `FieldDef.finance`. Without report:finance the generic
  engine leaves it out of every record, and using it in a filter, a sort, a group-by or a sum is 403 `field_forbidden`
  (as for `FieldDef.balances`).
- `stock.low` (staff, `stock:manage`): once when an item's available stock falls to its reorder level (> 0); cleared
  when it rises above it again (`inv_stock.low_notified_at`).

## 5. The portal «كتبي»

`GET /api/portal/student/:id/books` returns names, quantities, free or not, the status, and the free copies handed over.
`price` / `amount` come only with showMoney; never an address, a phone or a staff name (`forbiddenPortalKeys` spec).
`amount` is net of returns: the paid lines' kept quantity × price.

The section `books` is on by default: a stored `sections` without the key reads as on, and a settings PUT without `books`
saves it on.

## 6. Invariants checked by the specs

`apps/api/test/inventory/*.int.spec.ts`:
- **The book payment:** its allocations are exactly the book charges.
- **Old dues + credit + a month not billed:** the month is billed and paid by the credit before the books; nothing else
  is touched.
- **Idempotency:** a replay gives the same result; another body is 409; another total is 409.
- **A voided receipt** reopens the book charges.
- **A return:** credit → «استرداد»; book charges never candidates.
- **Concurrency:** 20 concurrent checkouts for 5 units → exactly 5; two concurrent free hand-overs → 1.
- **Stock:**
  - Σ moves = on hand after every test;
  - the moving average;
  - counts posted against on hand at posting;
  - the moves append-only.
- **Walk-in** sale and return in «ملخص اليوم».
- **The review fixes** (`hardening.int.spec.ts`), each one checked red before its fix and by mutation after it:
  - a receipt never deadlocks with a sale;
  - reserved never exceeds on hand (adjust, write-off, count requeue, «تسليم», damaged return);
  - keys bound to one order and one body;
  - one date per sale;
  - the sales report, a buyer's phone and the receipt cost are hidden from those without the right;
  - waiting orders are filled by every rise in stock;
  - a free item's last link is kept;
  - the checkout fallback works without its audit row;
  - the portal amount is net of returns.
- **Permissions:** book:sell without payment:collect = free copies only; a teacher-limited user never.
- **The portal leak check**, and the migration's role grants and checks.

## 7. Rollout and checks (phase 1)

1. Deploy as usual (`scripts/deploy.sh`): tenant migration 0022 runs for every center (expand-only; rollback = the
   symlink switch).
2. On a test center:
   - **Items and labels:** create items (one with a publisher's ISBN, one blank → `29…`) and print «طباعة الملصقات»
     (A4 and a thermal roll).
   - **Stock:** «استلام بضاعة» with costs; check the item's «المخزون» (balanced).
   - **The reception:**
     - scan a student's card → «الكتب»;
     - scan the book → «تحصيل وطباعة» (the receipt shows «اسم الصنف × n»);
     - hand over a free copy (the slip);
     - check that a second free copy is refused;
     - make a «بيع سريع» → WS-…;
     - check «ملخص اليوم».
   - **Returns:** a student's return → «استرداد» from the order page; a walk-in return (cash back).
   - **«الجرد»:** open, count and post.
   - **The portal:** «كتبي» as a guardian, with money off and on.
