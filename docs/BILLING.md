# Operating billing «فواتير الاشتراكات» (Phase 2)

How ECMS Pro invoices its centers through Odoo and how to run it: switching it on, the test environment and its test
centers, the switch to production, the nightly reconciliation, alerts and what to do about them. The design is
`docs/SAAS-DESIGN.md` §3–§4 and §9 (Phase 2); the wire contract is `docs/ODOO-ECMS-API.md` v1.1; the code is
`apps/api/src/commerce/billing/**` and `apps/api/src/commerce/odoo/**`.

**Two payment modes** (`platform_settings.billing.mode`): `invoice` (the default; §1–§9 — Odoo issues the invoice, the
owner pays on Odoo's page) and `cart` (§10 — Odoo takes an ORDER, every Fawry method is paid inside ECMS, the card form
included, and the invoice is created only once the money is in). Only one is live at a time; the switch is §10.3.

## 1. How it works in one page

- **Odoo is the book of record.** ECMS issues an invoice by asking Odoo (`create_invoice`); Odoo posts it in the
  «اشتراكات ECMS» journal with VAT 14 % included, shows its branded pay page (Fawry card / Pay at Fawry / wallet /
  myFawry; Demo in test), takes the money and books it. ECMS keeps a mirror (`billing_invoices`, `billing_payments`).
- **Every Odoo call is an op first** (`billing_ops`, the outbox): the transaction that decides something stores the
  op with its idempotency key and the exact data, commits, and only then the worker sends it. A call that may have
  reached Odoo without an answer (timeout, network, a JSON-RPC error on a write) is **in doubt** and is resent with
  the **same key** — Odoo never acts twice for one key. No database transaction is ever open during an Odoo call.
- **Callbacks are doorbells.** Odoo POSTs `{event_id, type, environment, invoice ref}` signed with HMAC to
  `/api/public/billing/odoo-events`; ECMS checks the signature and the clock (±300 s), records the event once and
  queues a **pull** (`get_invoice`). The invoice changes state only from the pulled answer, in `apply.ts`, once:
  `UPDATE … SET state = 'paid' WHERE state = 'open'`, after checking Odoo's total equals the list price **and the money
  received covers it** (Σ payments ≥ total: Odoo also says `paid` when a credit note settled part of an invoice, and a
  credit note never pays a period). The paid invoice is then handed to the subscription lifecycle
  (`SubscriptionPaymentSink`, B3), which extends the period.
- **Fallbacks** for lost doorbells: `list_events` every 5 minutes; a pull when the owner lands back on
  `/admin/subscription?inv=…` or presses «تحديث حالة الدفع»; a pull every 60 s for 2 h after «الدفع الآن»; the
  nightly reconciliation at 03:00 Cairo.
- **One environment at a time.** `ODOO_ENV` (`test` | `production`) is the environment of every call; a state
  pulled from the other environment is never applied.

## 2. Configuration

| Where | What |
|---|---|
| `/etc/ecms/api.env` | `ODOO_API_URL` (https in production), `ODOO_ENV`, `ECMS_INSTANCE_ID` (part of every Odoo partner key — unique per deployment), `ECMS_SECRET_KEY` (seals the Odoo keys), `BILLING_KILL_SWITCH` (see §7) |
| `platform_secrets` | the Odoo API client keys (`odoo.secret`) and the callback secret (`odoo.callback_secret`) — written only by the CLI below, never shown |
| `platform_settings.billing` | `enabled`, `testTenantIds` — the console's settings page (owner only) |
| Odoo › ECMS Pro › API Clients | the client: company + sandbox company, Callback URL (`https://ecms.tadreb.live/api/public/billing/odoo-events`), Return URL Pattern (`^https://([a-z0-9-]+\.)?ecms\.tadreb\.live/`), Payment Providers, **Setup** |

### Storing the keys (stdin only, never argv)

```bash
# the note from Odoo («Generate Secret» + «Generate Callback Secret»): pk_ecms_…, «Secret: …», «Callback secret: …»
node --env-file=/etc/ecms/api.env dist/cli/odoo-credentials.js --stdin < odoo-keys.txt
# rotating only the callback secret (paste the same value in Odoo's client first)
node --env-file=/etc/ecms/api.env dist/cli/odoo-credentials.js --stdin --callback-only < callback.txt
```

The CLI pings Odoo first (nothing is saved when Odoo refuses the keys), asks `get_config` (is the billing addon
there?), prints the checklist and the providers, and stores the keys sealed. After an `ECMS_SECRET_KEY` rotation:
`node dist/cli/lms-reseal.js --platform` (add `--check` to only count) — the platform secrets and the staff's
two-step verification states.

## 3. Readiness «جاهزية الفوترة» and switching billing on

`/admin` › Settings › Integrations › «جاهزية الفوترة» (`GET /api/platform/billing/readiness`, `integrations:test`) pings
Odoo and lists: Odoo configured, credentials, callback secret, ping now, billing addon (`get_config`), its currency is
EGP (`currency_egp`, required since Phase 10 review 2: an order or a payment in another currency is never offered nor
applied), journal, tax
(14 % included), outstanding-receipts accounts, portal payment, providers (production: at least one and every one
`enabled` — a `test` provider would accept sandbox payments), prices set, products synced (informative), **TOTP
enrolled** for every active `owner` / `accounting` account, clock skew ≤ 120 s, a callback seen (informative).

In a production deployment the settings page **refuses `billing.enabled = true` until every required item is green**
(422 `readiness_failed` with the failing items). `testTenantIds` can be changed by the platform owner only.

Billing off (the Phase 1 state) means: no checkout («الاشتراك الآن» shows «التواصل معنا»), nothing is issued, trials end
in `past_due` with full access. Pulls and payments already in flight are still applied.

**No restriction while a center cannot pay** (RESTRICT_OK, `docs/SAAS-DESIGN.md` §4.2): billing must be ready — enabled,
no kill switch, a successful ping within 24 h, **and the billing worker not paused** (no unacknowledged
`billing_paused` alert bumped in the last 10 minutes) —, the center allowed in this environment, and a way to pay
offered ≥ 3 days earlier. **An offer never ages while billing is unusable for the center**: while billing is off, the
kill switch is on, or (production on `ODOO_ENV=test`) the center is outside `testTenantIds`, every lifecycle tick
forgets its offers (`offered_at`, a trial's `pay_offered_at`); back on, the 3 days start over from the next delivered
reminder or page view.

## 4. Rollout (§9 of the design)

Enforcement (`platform_settings.enforcement`) is `off` until 2c and **stays `shadow` until the reconciliation report
shows at least 7 clean nights in a row in production** (`cleanDays` ≥ 7, and no less than 14 days of shadow); only then
`on`.

1. **2a — deploy with billing off.** Nothing visible changes: migrations none new (0005 / 0006 are live), billing
   disabled, enforcement `off`, `ODOO_API_URL` unset or the Phase 1 value, env keys unchanged.
2. **2b — test environment on the live Odoo, one internal test center.** Install the addon on the live Odoo (runbook
   `docs/OPS.md`), configure the sandbox company, run Setup, store the keys with `ODOO_ENV=test`. Put the internal test
   center's id in `billing.testTenantIds`, enforcement `shadow`, then enable billing. **Only the centers in `testTenantIds` can be invoiced** while a
   production deployment runs `ODOO_ENV=test`; every other center's checkout says `test_tenant_only`, and a
   test-environment payment is never applied to a center outside the list (`not_test_tenant` in the invoice's events).
3. **2c — production.** Set `ODOO_ENV=production` and restart. At boot the **environment switch** cancels every
   `pending` / `open` invoice of the old environment **locally** (`cancel_reason = env_switch`; Odoo is not called),
   fails the old environment's unfinished ops, resets the `list_events` cursor and the last ping, and raises a
   `billing_env_switch` alert with the count. Issuing in the new environment is never blocked (a renewal or checkout
   right after the switch works; the billing details are copied over to the new environment's partner). Store the
   production keys if they differ, check «جاهزية الفوترة», pay one small real invoice for the internal center, and
   have the accountant check the VAT lines, the journal and the reconciliation. Then open invoicing.
4. **Enforcement** stays `shadow` (moves are only logged as `shadow_transition` events and alerts) until at least 7
   clean reconciliation nights in production (the reconciliation report's `cleanDays`, never fewer than 14 days of
   shadow), then `on` (B3's lifecycle; not this module).

## 5. Day to day

- **The owner's page** `/admin/subscription`: billing details «بيانات الفاتورة» (sent to Odoo as the invoice's customer),
  «الاشتراك الآن» (choose month / year → the pay page), «الدفع الآن» for an open invoice, a Pay-at-Fawry reference with
  its expiry and «إلغاء الرقم المرجعي» (to pay by card instead), the invoices with their PDF. Owner only
  (`users.is_owner`); it works in every access mode, the paywall included.
- **The console** `/admin` › الفواتير: the invoices and payments (engine lists), an invoice's detail with its Odoo
  mirror, payments, events and ops, «فتح في Odoo», and the actions (each needs a reason; audited in `platform_audit` and
  on the subscription's timeline):
  - **مزامنة (resync)** — pull now; ops that gave up (`dead`) run again under their keys. Safe any time.
  - **إلغاء (cancel)** — Odoo cancels the invoice (or posts a credit note when the journal is hash-locked / sent to ETA).
    Refused while a payment is pending (cancel the reference first) or after payment.
  - **إشعار دائن (credit)** — a credit note of an amount (default: everything not credited yet). On an **open invoice
    with money received** (a partial payment; the action pulls the invoice first) at most — and by default — the
    **residual**: more would settle the invoice with the money and the credit note together. Such an invoice is never
    paid by ECMS anyway (§6). On a paid invoice the money stays a customer credit in Odoo: **refund it by hand** in
    Odoo / Fawry (alert `billing_refund_manual`).
  - **تحديث رابط الدفع (refresh-link)**, **إلغاء الرقم المرجعي (cancel-reference)**.
  - **إغلاق محليًا (close-missing)** — for a live invoice (pending / open) that **Odoo no longer has** (the move was
    deleted by hand, alert `billing_reconcile` `missing_in_odoo:<number>`; «إلغاء الفاتورة» then fails with
    `invoice_not_found`). The API first asks Odoo (`get_invoice`, a read) and closes **only** on exactly `404
    invoice_not_found` from the invoice's environment, not a dry run, while none of its writes is in flight; anything else
    (Odoo has it, does not answer, another error, a paid / void invoice) is `409 invoice_close_refused` with `why` and
    changes nothing. Closing = the confirmed-void path in ECMS only: `cancelled`, cancel reason `missing_in_odoo`, every
    unfinished op of the invoice withdrawn (`failed`, `missing_in_odoo` — never sent again), the alert resolved,
    `platform_audit` `billing.invoice_close_missing`. Nothing is sent to Odoo; the center can then pay the same period
    again (a new invoice, or an order in cart mode). Like an admin's cancel, a renewal closed this way is not re-issued
    automatically.
  - **إصدار فاتورة** (`POST /api/platform/billing/subscriptions/:tenantId/issue`): founding → paid after «set
    founding: no», a reactivation, a manual invoice. Founding (free) centers are **never** invoiced.
- **Reports:** revenue by Cairo month (invoiced, collected with its VAT split — net = gross ÷ 1.14 —, credited, paid
  count), AR aging (current, 1–30, 31–60, 61–90, 90+), reconciliation (last run, clean nights, findings). All of the
  current environment only.

## 6. The nightly reconciliation (03:00 Cairo)

`get_invoices` over every invoice of the current environment that is open or changed in the last 35 days:

| Finding | What ECMS does | What you do |
|---|---|---|
| Odoo paid, ECMS open | **applied automatically** (the only fix; the amount and money checks still hold) | nothing |
| Odoo paid by money **and a credit note**, ECMS open | `odoo_paid_ecms_open`, critical alert, never applied, `reconcile_status` mismatch | decide: refund the money, or extend by hand (the console's overrides) |
| Odoo paid, ECMS voided it | `odoo_paid_ecms_open`, critical alert, never applied | refund, or issue and settle a new invoice |
| ECMS paid, Odoo not paid | critical alert | check the payment in Odoo (unreconciled? reversed?) |
| amount mismatch | critical alert, never applied | fix the invoice in Odoo, or cancel it and issue a new one |
| missing in Odoo | critical alert | wrong Odoo database / client? If the move was deleted by hand there: «إغلاق محليًا» (§5) |
| cancelled / credited in Odoo | critical alert (a «مزامنة» applies it) | confirm it was intended |
| overpaid | critical alert | refund the difference by hand |
| environment mismatch | critical alert | configuration error |

Alerts are `ops_alerts` kind `billing_reconcile`, subject `<finding>:<invoice number>`, on the dashboard's «تحتاج
متابعة». Acknowledge them once handled. One invoice that cannot be compared (a database error) never ends the night for
the others: it is logged and the run counts as not clean (`failed:invoices_failed:<n>`); an invoice ECMS changed while
the run was reading Odoo is compared the next night instead of being reported from a stale pair.

## 7. Alerts and what to do

| Alert | Meaning | Action |
|---|---|---|
| `billing_paused` (critical) | Odoo refused the credentials / production / IP, the environment is not configured (tax, journal, or Odoo's total ≠ the price), the addon is missing, or the payment sink is missing. **Every billing call stops** — except when a WRITE's own answer paused it (`environment_not_configured`, `customer_ref_conflict`): then only the writes stop and pulls, the poll and the reconciliation go on (money received is still applied). A ping every 5 minutes resumes it when healthy; queued ops keep their keys; the op that paused it counts an attempt each time and goes `dead` after 8 cycles instead of pausing forever. **No center is restricted while the alert is fresh (< 10 min) and unacknowledged** | fix Odoo or the keys; «اختبار الاتصال»; acknowledge once fixed |
| `billing_amount_mismatch` (critical) | Odoo's total ≠ the list price: the invoice is never offered or applied | the tax / price setup in Odoo |
| `billing_callback_forged` (warning, critical from the 5th in an hour) | a callback with a bad signature or an old timestamp (nothing is recorded under its event id); a flood keeps a bounded count and bumps the alert every 100th after the first 200 an hour | wrong callback secret? clock? an attack? |
| `billing_op_dead` | an op gave up after 8 attempts (≈ 4 h of backoff), or a cancel / credit was waiting for a `create_invoice` that gave up (`create_invoice_dead`) | «مزامنة» on the invoice once Odoo is reachable (it re-queues both) |
| `billing_invoice_failed` (critical) | Odoo refused an invoice for good (return URL pattern, ref conflict) | fix the client's Return URL Pattern; issue again |
| `billing_overpaid`, `billing_refund_manual` | money to give back — also a void (lock, cancellation, admin) Odoo refused because money was received on a still-open invoice (`why: void_refused_money_received`; the hourly sweep keeps trying) | refund by hand in Odoo / Fawry, or collect the rest |
| `billing_env_switch` | the environment changed at boot (count of voided invoices) | expected at rollout 2c |
| `billing_reconcile` | a reconciliation finding (§6) | per §6 |

**Kill switch:** `BILLING_KILL_SWITCH=true` (restart) stops issuing at once — no checkout, no new invoice is sent to
Odoo — while payments already made are still pulled and applied. Use it if invoices go out wrong.

## 8. Retention

Daily: the call log (`billing_calls`) after 90 days; finished ops after 400 days, and the personal data of finished
`upsert_customer` / `send_notification` ops — done, failed **and dead** — after 30 days (a re-queued upsert is rebuilt
from the center's current billing details; a scrubbed op is never sent); billing events after 400 days. Invoices and payments are
accounting records and are never purged.

## 9. Local development and the smoke test

Fake Odoo (no Odoo needed): `node apps/api/test/fakes/fake-odoo-server.ts --port 3419`, then
`ODOO_API_URL=http://127.0.0.1:3419/ecms/api/v1 ODOO_ENV=test ECMS_INSTANCE_ID=dev-<you>` and the CLI with any
`pk_ecms_<32 hex>` key; POST the fake's `/__env {callbackUrl, callbackSecret}` for callbacks (control endpoints:
`docs/ODOO-ECMS-API.md` §13).

A real Odoo (never the developer's `finance199` / port 8018 for automated runs): a throw-away database with
`mf_ecms_billing_api,payment_demo,l10n_eg` through `scripts/dev/odoo-ecms.sh` (port 8017), configured as in
`mf_ecms_billing_api/doc/API.md` §12 (live + «ECMS Sandbox» companies with the Egyptian chart, Demo provider in test
and published, the client with its Callback URL `http://127.0.0.1:<API port>/api/public/billing/odoo-events` and
Return URL Pattern `^http://[a-z0-9-]+\.ecms\.localhost:<web port>/`, Setup, Generate Secret / Callback Secret,
`web.base.url` = the server's URL). Then, with the API on its own platform database:

```bash
SMOKE_ADMIN_PASSWORD=… node scripts/test/odoo-billing-smoke.mjs --admin-email <console admin> --owner-phone 010…
```

It checks the ping and readiness, turns billing on, creates a center, enters its billing details, checks out, pays
with Demo on Odoo's branded page in Chromium, waits for Odoo's signed callback (no refresh) and checks the paid
invoice, the payment and the extended subscription. `--otp <phone>` also sends a real OTP and one resend.
While B3's lifecycle is not merged, run the API with `apps/api/test/billing-saas/smoke-api.mjs` (the built app plus a
stub `SubscriptionPaymentSink`).

## 10. Cart payments (`billing.mode = cart`)

The design is `docs/CART-PAYMENTS-PLAN.md` (owner decisions 2026-10-20, and its addendum: the card by Fawry's plugin),
the wire contract `docs/ODOO-ECMS-API.md` v1.2 §16–§22 + v1.3 §23, card data `docs/PCI.md`, the go-live runbook
`docs/OPS.md` §2.8. The code is
`apps/api/src/commerce/billing/orders/**`, `billing/mode-switch.ts` and `apps/web/src/app/features/subscription/cart/**`.

### 10.1 How it works in one page

- **An order, not an invoice, before the payment.** «الاستمرار إلى الدفع» creates a `billing_orders` row (a **draft**:
  number `ORD-<year>-<6 digits>`, the period, `expected_gross` = the list price VAT included) and sends `create_order`
  through the outbox (the customer and product upserts first). Odoo stores the order (`mf.ecms.billing.order`, «ECMS Pro
  › الطلبات») with the invoice ref ECMS chose; **no invoice exists in Odoo yet.** A renewal at T-7 / T-14 is a local draft
  only (no Odoo call) until the owner opens it.
- **Every method is started from ECMS** (`/admin/subscription/checkout/<ref>` then `pay/<ref>/<method>`): card, Pay at
  Fawry (a reference, 48 h), mobile wallet (R2P approve on the phone, or a QR), myFawry (deep link + QR).
  `init_payment` is **synchronous** (never an op, never stored).
- **The card (v1.3): no card data ever reaches ECMS or Odoo.** «إضافة بطاقة جديدة» asks Odoo for a card session
  (`start_card_tokenization`) and sends the browser to **Fawry's tokenization plugin page** (a top-level navigation);
  the card is typed there; Fawry posts the result to Odoo, which verifies the token with Fawry, saves it (brand + last
  four) and sends the browser back to the card page (`?card=added&token_id=…`, or `?card=failed&reason=…`). «دفع» then
  charges the SAVED card by its token (`init_payment {method: card, token_id}`), no CVV, 3DS on (Fawry's 3DS page, then
  the result page). «إزالة» archives a saved card in Odoo (Fawry keeps it; adding it again re-activates it).
- **The money in → Odoo books it in one step:** the tax invoice (journal «اشتراكات ECMS», VAT 14 % included, the ECMS
  fields, invoice date = the payment's Cairo date) and the payment reconciled against it. Then `order.paid` (and the
  invoice's own `invoice.paid`) ring ECMS's doorbell.
- **ECMS applies the paid order exactly once** (`order-apply.ts`, under the subscription + order lock): the MIRROR
  `billing_invoices` row (ref = the order's invoice ref, a fresh `SUB-` number, directly `paid`, Odoo's amounts), its
  payments, `state = 'paid' WHERE state IN (live states)`, then the lifecycle's sink in the same transaction. Refused —
  alerted, never applied — when Odoo's total ≠ `expected_gross`, when Odoo booked a mismatch, when a credit note
  settled part of it, for another environment, and **for money that arrived after the order was voided** (by ECMS, or by
  Odoo itself: `paid_after_cancel`). An Odoo answer older than ECMS's final state is ignored (`stale`, pulled again).
- **The same fallbacks as invoices:** callbacks + `list_events` every 5 min; the result page (`…/result/<ref>`, Odoo's
  return target after 3DS) polls `poll_payment`; `pullWatched()` pulls orders whose payment started in the last 2 h every
  60 s and live references every 5 min; the nightly order reconciliation (§10.5).
- **«paid, booking pending»:** Fawry confirmed but Odoo has not booked yet (its post-processing runs late): the order
  stays `pending` with `attempt {state: done, booked: false}`; no new payment, no void; pulled every 60 s; alert
  `billing_reconcile unbooked:<number>` after 30 min. Odoo's reconcile cron books it.

### 10.2 Configuration and readiness

Nothing new in `/etc/ecms/api.env`. Odoo needs `mf_ecms_billing_api` 19.0.1.4.0 and `mf_ecms_billing_cart`
**19.0.1.1.0** (v1.3: the card by Fawry's plugin; the owner installs them: `docs/OPS.md` §2.8), a **dedicated** Fawry
provider per company (`server_side`, unpublished, 3DS, its merchant code and security key, its methods card / Pay at
Fawry / wallet / myFawry, a bank journal with an outstanding-receipts account), the provider added to the API client
and «Setup Cart Methods» run, and **Fawry's Web Client Card Tokenization plugin and token charges without a CVV (3DS on)
enabled on the merchant account** (Fawry does that). The card is offered only against a v1.3 Odoo
(`get_config.cart.card_entry: fawry_plugin`): a v1.2 cart addon (`native`) leaves the card out of the methods, the
others work. The client's Return URL Pattern already matches the card page (`…/admin/subscription/pay/<ref>/card`: the
result page's host). «جاهزية الفوترة» then shows two more items:

| Item | Invoice mode | Cart mode |
|---|---|---|
| `portal_payment` | required | informative (the owner never pays on Odoo's page) |
| `cart_api` (`get_config.cart.available`) | informative | **required** |
| `cart_methods` (≥ 1 in `get_config.cart.methods`: `server_side` providers, in production only `enabled` ones) | informative | **required** |

**The billing gate follows the mode** (the checkout's `billing_not_ready`, RESTRICT_OK, the reminders, the worker's
probe): every ping records both checklists — `billing_cursor.last_ping_ok` (invoice) and `last_ping_cart_ok` (cart:
the cart items instead of the portal payment) — and the gate reads the current mode's. A cart-mode ping reads
`get_config` fresh; the readiness page always does (so the invoice → cart switch, which runs it first, never waits for
the hourly ping).

### 10.3 The mode switch (Settings › الفوترة › «طريقة دفع المراكز»: «الدفع بالفاتورة» / «الدفع عبر سلة Odoo»)

The `billing` settings PUT with `mode` (owner only; audited `billing.mode_switch` with the summary; a PUT without
`mode` keeps the stored one):
- **invoice → cart:** refused (`mode_switch_refused`) unless `cart_api` and `cart_methods` are green, or while an open
  invoice has a live Pay-at-Fawry reference (the count is named: wait for it to be paid or expire, or cancel it in the
  invoice's detail). Every `pending` / `open` invoice is then voided with `mode_switch` (never sent → locally; else
  `cancel_invoice` at Odoo). A renewal voided this way is offered again as an ORDER after the commit.
- **cart → invoice:** refused while an attempt is live (a payment starting, a 3DS page, a live reference, money in not
  booked) unless **forced** (a second confirmation). Drafts are cancelled locally; created orders through
  `cancel_order` (Fawry cancels the reference first; a payment that raced it is still applied, once). This is the
  **rollback** of cart payments: switch back, wait for the cancels (the orders' ops `done`), only then roll the code back.
- A switch never touches money already in: a paid order stays paid; its mirror invoice stays.

### 10.4 Day to day

- **The owner** `/admin/subscription`: «الاستمرار إلى الدفع» → the methods Odoo offers → the method's page. A live attempt
  shows «لديك عملية دفع قيد الانتظار» with «متابعة» / «تغيير طريقة الدفع» (reset: Fawry cancels the reference first;
  refused while it is being paid). The card page lists the saved cards (brand + «•••• 0002») with «إزالة», offers
  «إضافة بطاقة جديدة» (Fawry's page) and «دفع» for the chosen card; nothing of a card is typed in ECMS.
  The shell banner names the order and its amount («لم يُسدَّد تجديد اشتراك المركز بعد: الطلب ORD-… بمبلغ …»).
- **The console** `/admin` › الفواتير › «طلبات الاشتراكات» (`saas-order:read`; also the billing area's «الطلبات» tab): the
  engine list; an order's detail (the current attempt and the attempts' timeline — fixed codes only —, the Odoo mirror
  and «فتح في Odoo», the mirror invoice, payments, events, ops). Actions (`saas-invoice:manage`, a reason, audited
  `billing.order.<action>`):
  - **مزامنة (resync)** — dead ops requeued + a pull. Safe any time.
  - **إلغاء الطلب (cancel)** — `cancel_order` (Fawry first). Refused for a paid / void order and while a reference is live.
  - **إلغاء محاولة الدفع (reset-payment)** — the attempt ended at Fawry (as the owner's «تغيير طريقة الدفع»).
  - **تطبيق دفعة متأخرة (apply-late-payment)** — money Odoo took for an order ECMS (or Odoo) had voided
    (`paid_after_void`): applied to the subscription once — refused while another order or invoice of the same period
    start is paid or live, for a founding center, or without the mirror. When it adds no day (`no_extension`) the order
    is still marked paid and `billing_refund_manual` is raised: refund by hand. Phase 10 review 2: it reads the order
    from mediafish first and runs a payment's checks on its invoice — EGP, the total, the money per product against the
    order's lines — else 409 `order_state_conflict` `amount_mismatch` (nothing applied; mediafish unreachable → 503).
  - **إصدار فاتورة** in cart mode issues an initial / reactivation / manual ORDER (its `create_order` run now). Phase 10
    review 2: every kind bills the renewal's plan (the next price's, else the price in force's, else the pending plan)
    and the packs the center holds for its renewal — as the lifecycle's renewal does —, and a period that overlaps (or
    follows) a period already paid ahead is refused (`checkout_blocked` `renewal_paid`). The invoice mode's issue takes
    the same plan (one line).
  - A mirror invoice has no «تحديث رابط الدفع» / «إلغاء الرقم المرجعي» (it was paid when it was created).
- **Reports** (current environment):
  - *Revenue:* unchanged — a mirror invoice is invoiced on its invoice date (= the payment day), its payment collected.
  - *AR aging* (cart mode): the open invoices (every bucket, «لم تستحق بعد» included) **plus the live orders strictly past
    their due date** (`due_date < asOf`, amount `expected_gross`), rows tagged «فاتورة» / «طلب». An order is not a
    receivable before its due date (no invoice exists), so no order is ever «لم تستحق بعد».
  - *Outstanding* (the dashboard's KPI, `metrics.service.ts`): the open invoices' residual **plus `expected_gross` of every
    live order** (draft, awaiting payment, pending) — a T-7 renewal draft included, past due or not. So in cart mode
    **Σ aging ≤ outstanding**; the difference is the live orders not yet due.
  - *Reconciliation:* the order findings (§10.5) tagged «طلب», never repeated among the invoice rows.

### 10.5 The nightly order reconciliation (after the invoices', same night)

`get_orders` over every order of the current environment Odoo knows (not a draft, not failed) that is live or changed
in the last 35 days:

| Finding | What ECMS does | What you do |
|---|---|---|
| `order_paid_ecms_open` | **applied automatically** (the amount and money checks still hold) | nothing |
| `order_void_in_odoo` | voided automatically | confirm it was intended |
| `ecms_paid_odoo_unpaid` | critical alert, never moved back | the payment in Odoo (reversed? refunded? unreconciled?) |
| `amount_mismatch` | critical alert, never applied | the tax / price setup; cancel and offer a new order |
| `missing_in_odoo` | critical alert | wrong Odoo database / client? |
| `paid_after_void` | mirrored (reconcile mismatch), critical alert, never applied | refund, or «تطبيق دفعة متأخرة» |
| `unbooked` | a pull every 60 s, critical alert | «إعادة التحقق من فوري» on the order in Odoo; check its journal / outstanding account |

### 10.6 Alerts (in addition to §7)

| Alert | Meaning | Action |
|---|---|---|
| `billing_card_abuse` (critical, `tenant:<id>`) | a center hit 10 card attempts or 5 declines in an hour: `429 too_many_attempts` for an hour | card testing? Contact the owner; check Fawry's portal |
| `billing_card_setup` (critical, `return_url` / `plugin_url`) | «إضافة بطاقة جديدة» cannot start: Odoo refused the card page as its return URL (`invalid_return_url`: the client's Return URL Pattern), or answered a plugin URL that is not Fawry's plugin page (never opened) | the API client's Return URL Pattern in Odoo; the card provider's state (enabled → www.atfawry.com, else staging) |
| `billing_reconcile unbooked:<number>` | money in at Fawry, not booked in Odoo for 30 min | the order in Odoo («إعادة التحقق من فوري»); the provider's journal |
| `billing_reconcile paid_after_void:<number>` | money for an order ECMS or Odoo had voided (an old reference paid late, an order the accountant cancelled) | refund in Odoo / Fawry, or «تطبيق دفعة متأخرة» |
| `billing_overpaid <number>` | a second payment of a paid order (Odoo cancels the other live attempts when one is paid — best effort) | refund the second payment by hand |
| `billing_amount_mismatch <number>` | Odoo's order / invoice total ≠ `expected_gross` | as §7 |
| `billing_reconcile odoo_open_ecms_void:<number>` (warning) | ECMS voided an order Odoo still keeps payable | «إلغاء الطلب» in Odoo (the next create_order of that center answers `order_open` until then) |
| `billing_reconcile order_open_unknown:<ref>` | Odoo names an open order ECMS does not know | the order in Odoo (another deployment with the same client?) |
| `billing_invoice_failed <number>` (`order: true`) | Odoo refused `create_order` for good | the client's Return URL Pattern; issue again |
| `billing_amount_mismatch <number>` `at: currency` / `create` / `lines` (Phase 10 review 2) | mediafish answered another currency than EGP; create_order's echoed lines (product, quantity, unit) differ from ECMS's (the order is never offered for payment); an order sent with lines whose invoice has none | the company / journal currency in mediafish; the cart addon's version; cancel the order and offer a new one |
| `billing_renewal_refused t:<id>` (critical; Phase 10 review 2) | the lifecycle could not issue a center's renewal (no active price for the plan or a pack held, an add-on refused…) — once per center and day; the center would lapse without a way to pay. No billing details (`details_required`) is a **warning, once per subscription**; a center outside the test allowlist is never alerted (skipped by design) | the price / add-on in «الباقات والأسعار» / «الإضافات»; the center's billing details |

**Kill switch** (`BILLING_KILL_SWITCH=true`): no new order, no `create_order` sent, every `pay/*` answers 503; polls,
resets, cancels and pulls go on, so money already moving is still applied. **Environment switch** (`ODOO_ENV`): live
orders of the old environment are cancelled locally (`env_switch`; Odoo and Fawry are not told) — never change
`ODOO_ENV` while an order has a live attempt (§10.3: switch to invoice first).

### 10.7 Local development

`e2e/helpers/billing-stack.sh up --cart` (the fake Odoo **v1.4** with its own Fawry and Fawry's plugin page: order lines
on — `create_order` takes `lines[]`, one invoice line per order line, `get_config.cart.lines` true; `up --cart --v13` or
`… lines off` on a running stack makes it a v1.3 Odoo for the plan-only path, `… lines on` back; ping after a switch), or
`… mode cart|invoice` on a running stack. A card is added on the fake plugin page (`<fake>/atfawry/plugin/card-token`, opened by
«إضافة بطاقة جديدة»); its test cards: `4000000000000002` / `5123450000000008` added, their charge through the 3DS page
(Approve / Decline) · `4111111111111111` added, frictionless · `4000000000000010` added, declined at the charge ·
`4000000000000101` added, its charge answered without PAID (502, the attempt pending until `POST /__order_pay`) ·
`4000000000000069` refused by the plugin · «Cancel» → cancelled. Control endpoints: `docs/ODOO-ECMS-API.md` §22.5,
§23.7, §24.8 (`/__env {lines, maxLines, linesDrift, invoiceProduct, currency, linesEchoDrift}`, `GET /__orders` with each order's lines, `GET
/__products`). After restarting the fake, `up --fresh`
(it numbers its orders from 1 again). A cart-mode stack needs a ping in cart mode before the first checkout
(«اختبار الاتصال», or the e2e specs' `odooPing`): a direct `mode cart` in SQL does not re-ping.

### 10.8 Plans and packs: what the console refuses (Phase 10 review 2)

- **«الإضافات»:** an add-on, or the last active price of a period of it, is never archived while a center holds packs of
  it — in force, paid for a later period, or chosen for its renewal (409 `price_immutable` `addon_held`): its renewals
  bill them. A new price for the same period replaces the old one as usual. A non-public add-on (`is_public` off) is
  never sold to an owner by code; a center the team gave it to keeps renewing the packs it holds.
- **The subscription panel:** «تعيين كمركز مؤسس» and «تغيير الباقة أو المدة» «الآن» are refused while the center's next
  period is already paid (`renewal_paid`: «عند التجديد التالي» still works); a «now» move to the Basic plan or to founding takes the
  packs that plan cannot hold to 0 — the override's event names them (`packsRemoved`; the panel's timeline says how many):
  refund their unused days by hand if due. A `change` order still live is voided by these overrides and by a forced
  lock / end / cancellation / past due / read-only. «عند التجديد التالي» back to a plan that holds the packs renews the
  packs held again (the 0 the earlier plan forced is undone), as the owner's renewal dialog proposes them.
- **Trials:** the Support role extends a running trial only, up to 44 days in all from its start, and never reopens a
  trial that ended (`trial_cap`); Accounting and the Owner may (both audited).

## Appendix — the centers' own student money: the books (docs/INVENTORY.md)

This document is about the platform's invoices to centers. The centers' student billing gained two rules with
«الكتب والمذكرات» (tenant migration 0022):
- **`carrier_cod`** «تحصيل شركة الشحن» is in `PAYMENT_METHODS` for display only. `SYSTEM_PAYMENT_METHODS` keeps it out
  of the collect / refund schemas (`modules/billing/billing.schemas.ts` `STAFF_METHODS`), the center's method picker
  (`settings.schemas.ts`) and every staff dialog (`STAFF_PAYMENT_METHODS`). Phase 2's cash on delivery records it, with
  no cashier (outside every «ملخص اليوم»).
- **Book charges are never «استرداد» candidates** (`refunds.ts` `candidateSql`, `isRefundCandidate` with
  `InstallmentRow.bookOrderId`). A book comes back through its order's «إرجاع» (restock or write off; the charge's money
  becomes credit), then «استرداد» pays that credit out. A paid book line is an `extra` charge paid at once by its own
  receipt with manual allocations (never FIFO, never the student's credit).

