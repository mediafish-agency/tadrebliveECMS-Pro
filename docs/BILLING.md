# Operating billing «فواتير الاشتراكات» (Phase 2)

How ECMS Pro invoices its centers through Odoo and how to run it: switching it on, the test environment and its test
centers, the switch to production, the nightly reconciliation, alerts and what to do about them. The design is
`docs/SAAS-DESIGN.md` §3–§4 and §9 (Phase 2); the wire contract is `docs/ODOO-ECMS-API.md` v1.1; the code is
`apps/api/src/commerce/billing/**` and `apps/api/src/commerce/odoo/**`.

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
Odoo and lists: Odoo configured, credentials, callback secret, ping now, billing addon (`get_config`), journal, tax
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
| missing in Odoo | critical alert | wrong Odoo database / client? |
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
