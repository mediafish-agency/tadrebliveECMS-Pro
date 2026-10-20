# ECMS Pro: subscription payments through an Odoo cart, with every Fawry method hosted in ECMS

> Approved by the owner on 2026-10-20. This is the file-level design every work package builds against. Where it and the
> code disagree, verify against the code and record the decision in `docs/CONTRACTS.md` under «Cart payments».

## Owner decisions (binding)

1. **Cart / order flow. No Odoo invoice exists before the center pays.** When Fawry confirms the money, Odoo creates the
   tax invoice and registers the payment against it in one step:
   - journal «اشتراكات ECMS»;
   - tax: VAT 14% included in the price (production: tax 33);
   - the ECMS `out_invoice` fields, so that the existing ECMS reads and events recognize it.
2. **Every Fawry method is hosted in ECMS, one page per method,** modelled on the tadreb.live mobile app
   (`/mnt/D/Dev27/MobileApps/tadreblive/moodleapp/src/core/features/cart/pages`). The owner is never redirected to Odoo.
   Methods: card · Pay at Fawry reference · mobile wallet (R2P approve-on-phone, or QR) · myFawry (deep link + QR).
3. **The card form is inside ECMS (the owner's choice).** *Superseded on 2026-10-20 by the addendum at the end of
   this file: the card is typed on Fawry's tokenization plugin page; no card data reaches ECMS or Odoo.*
   - Data path: browser → ECMS API → Odoo `/ecms/api/v1` → Fawry tokenize + `CARD_TOKEN` charge with 3DS
     (`mf_payment_fawry`, `server_side`).
   - Saved cards are paid with the CVV only.
   - **PCI DSS (SAQ-D) is accepted, but exposure must be minimized.** Card data is never stored, logged, queued, hashed,
     echoed or traced anywhere. Tests prove it.
4. **Standing rules:**
   - Egyptian MSA for all Arabic (`docs/ARABIC-STYLE.md`).
   - Back up before every deploy; deploy with `scripts/deploy.sh`; never build on the VPS; never restart the shared DB.
   - `mediafish_ecms_app` (Odoo): commits only, never pushed; the owner installs on api.tadreb.live.
   - `mediafish_mobile_apps`, `mediafish_accounting`, `mediafish_lms`: **read-only, no git writes**.

## Findings that shape the design (verified)

- **F1 — A new card needs two steps in production.** Production Fawry forces 3DS when it tokenizes a new card
  (`mf_payment_fawry` `_fawry_create_card_token` 1137–1162). `_fawry_finalize_tokenize` (1336–1351) then saves the card
  but sets the tx to **error** with `fawry_card_saved_needs_cvv=True`, because the CVV is lost across the redirect. The
  owner then pays with the saved card plus its CVV, like the mobile app's `pay-card.ts recoverAfterCardSaved()`.
- **F2 — Every successful card is saved.** It becomes a `payment.token`; there is no opt-out, so the page must say so.
- **F3 — `fawry_mwallet` and `fawry_myfawry` come from `mf_lms_cart`.** Our addon `selection_add`s them itself. `image`
  is required on `mf.mobile_app_payment_method`.
- **F4 — The Odoo billing log keeps sensitive data today.**
  - `billing_log.py` drops only `code` and `sms_text`; `PHONE_KEYS` has no `wallet_phone`.
  - `billing_api._scrub_values` scrubs only `data['code']`.
  - So card data would be logged and its traceback kept. Must be fixed.
- **F5 — The idempotency hash covers all of `data`** (`_params_hash`, an HMAC). Card fields must be excluded from the
  hash too.
- **F6 — Callbacks need `data.ecms_invoice_ref`.** ECMS `callback.ts` requires it as a UUID, so every order event carries
  the order's pre-chosen invoice ref.
- **F7 — Card bodies must not stay in memory.** ECMS uses one global JSON parser with `rawBody: true`. The card route gets
  its own parser that keeps no rawBody; the WhatsApp webhook already shows the pattern.
- **F8 — Card calls need their own slot pool.** `billingSlot` allows 2 in flight with a 45 s write timeout, but a new-card
  init can take 30 s + 35 s. Card calls get `paymentSlot` (4 in flight) and a 90 s timeout.
- **F9 — Odoo books the payment late by itself.** Odoo 19 `_set_done` does not post-process; the core cron does.
  `account_payment._create_payment` books on `provider.journal_id`, guarded by `not tx.payment_id`.
- **F10 — Don't force post-processing.** Never set `is_post_processed=True` ourselves (`mf_mobile_app_cart` does); it
  would skip the core booking.
- **F11 — No ready card widget.** `@taiga-ui/addon-commerce` is not installed, so the card fields are our own. `lean-qr`
  is already installed.
- **F12 — Unknown production mode.** Whether the production Fawry provider runs `server_side` or `express_checkout`
  lives in the database. Owner item.
- **The Fawry return is fixed to Odoo.** The Fawry `returnUrl` is hard-coded to `<odoo>/payment/fawry/return`, and the
  signature covers it. `/payment/status` cannot find server-started txs. → Override the controller in our addon.
- **Known `mf_payment_fawry` bugs we work around (that repo can't be edited):**
  - `_process` overwrites `payment_method_id` → we record the method on our order at init;
  - it reads `sale_order_ids` → our addon overrides `_fawry_charge_item_lines` and `_fawry_charge_description` for order
    txs;
  - the Fawry cron skips draft txs → we add our own reconcile cron.

## Decisions beyond the binding ones

1. **New bridge addon `mf_ecms_billing_cart`** in `mediafish_ecms_app`.
   - It depends on `mf_ecms_billing_api`, `mf_mobile_app_payable`, `mf_payment_fawry`, `account_payment` and `mail`.
   - The base addon gets only the hardening (O1) and stays installable without these dependencies.
2. **ECMS chooses `invoice_ref` when it creates the order.** The invoice that Odoo creates at payment uses it as its
   `ecms_invoice_ref`. As a result:
   - `get_invoice(s)` and the nightly invoice reconciliation work unchanged;
   - the `invoice.paid` doorbell maps back to the order;
   - order events always carry an invoice ref (F6).
3. **`billing_invoices` becomes a mirror written after payment.**
   - It is inserted directly in state `paid`, with `ref = order.invoice_ref` and the `SUB-` number taken at payment time,
     so there are no number gaps.
   - `billing_payments.invoice_id` stays NOT NULL; `order_id` is added.
   - The sink still keys on `invoiceId`, with `orderId` added.
4. **`init_payment` is two-phase on Odoo:** claim the key and create the draft tx → **commit** → call Fawry → commit the
   outcome. A Fawry charge never loses its tx row to a rollback.

---

## A. Odoo (contract v1.2, additive; v1.1 unchanged; wire `schema_version` stays "1.0")

### A.1 O1: harden `mf_ecms_billing_api` (19.0.1.4.0)

**`models/billing_log.py`:**
- Drop `card`, `cvv`, `cvc`, `pan`, `card_number`, `expiry_month`, `expiry_year` at any depth.
- Mask `wallet_phone` (and a phone inside `wallet`).
- `SENSITIVE_CALLS={'init_payment'}`: for these, the audit row stores only the allowlisted request data
  (`idempotency_key`, `ecms_order_ref`, `method`, `token_id`, `wallet.subtype`), through
  `_audit_request_data(callname, data)`.
- Their responses mask `redirect_url` and `deep_link` and drop `wallet_qr` and `qr`.

**`controllers/billing_api.py`:**
- `_scrub_values` → `_sensitive_values(callname, data)`: the OTP code, the PAN (including 4-digit groups), the CVV and the
  wallet phone.
- For `init_payment` and `delete_saved_card`, `carries_secret` sets `exc_info` off; on `UserError` /
  `ValidationError`, only the exception class is logged.

**`models/billing_idempotency.py`:**
- New `_with_idempotency_committed(client, callname, env, data, key, prepare, act, *, exclude, replay_builder)`:
  1. claim the row and run `prepare` (the draft tx), then `cr.commit()`;
  2. `SELECT … FOR UPDATE` on the order, then `act` (Fawry);
  3. store the outcome, then `cr.commit()`.
- A retry while the call is `processing` and under 5 min old answers `409 request_in_progress`.
- A retry of a succeeded, failed or stale call gets a replay rebuilt from the tx found by its attempt key. A draft tx is
  first checked with `_fawry_poll_status`; status 9938 means it never reached Fawry, so it is cancelled.
- Always `store_body=False` and `exclude=('card','cvv','wallet')`.

**Tests:** `tests/test_billing_http.py` and `tests/test_security.py` gain redaction cases.

### A.2 Model `mf.ecms.billing.order` (`mf_ecms_billing_cart/models/ecms_order.py`; `_inherit=['mail.thread','mf.payable.mixin']`)

**Fields:**
- `name` (`ORD-2026-000012`, read-only).
- `ecms_order_ref`, `ecms_invoice_ref`: lowercase UUIDs, unique where not null.
- `client_id` (restrict, indexed), `environment`, `company_id`, `partner_id`, `customer_ref`.
- Snapshot taken at `create_order`: `product_id`, `product_code`, `tax_id`.
- `description`, `lang`, `period`, `period_start`, `period_end`, `due_date`.
- Amounts from `tax.compute_all` at create: `price_gross`, `currency_id`, `amount_untaxed`, `amount_tax`.
- `state`: `open` → `pending` → `paid` · `cancelled` · `expired`.
- Recorded at init: `method_type` (`card|pay_at_fawry|wallet|myfawry`) and `payment_method_id` (the rail record).
- `transaction_ids` (inverse `ecms_order_id`), `current_tx_id`, `paid_tx_id`, `attempt_count`.
- `invoice_id`, `paid_at`, `paid_after_cancel`, `booking_error`.
- `return_url`, checked both at create and at redirect.
- `expires_at` (backstop), `ecms_notified_state`.

**Constraints:**
- unique `(client_id, ecms_order_ref)`;
- partial unique `(client_id, environment, partner_id) WHERE state IN ('open','pending')`;
- a multi-company record rule.

### A.3 Payable, transactions, booking

**`models/order_payable.py`:**
- `_payable_amount` = `price_gross`; `_payable_currency` = `currency_id`.
- `_payable_partner` = `partner_id`: saved cards are per center and environment.
- `_payable_company` = `company_id`.
- `_payable_init_transaction(method, metadata)`:
  - only from state `open`;
  - method via `_payable_resolve_framework_method`;
  - reference `_compute_reference('fawry', prefix='ECMS%d-%s' % (client.id, name))`;
  - the tx gets `ecms_order_id`, `ecms_attempt_key=metadata['attempt_key']` and `ecms_method`;
  - the order moves to `pending`, with `current_tx_id`, `method_type` and `attempt_count+1`.
- `_payable_serialize` = `_ecms_order_object()`; `_payable_response_key` = `'order'`.
- `_payable_offerable_methods` = `client.cart_method_ids` whose provider company matches and whose provider is enabled
  (or in `test` outside production).

**`models/payment_transaction.py`:**
- New fields: `ecms_order_id` (index, set null), `ecms_attempt_key` (index), `ecms_method`, `ecms_last_status_poll`.
- `_set_done`, `_set_pending`, `_set_canceled`, `_set_error`: call `super()`, then `_ecms_dispatch()` per order tx inside
  a savepoint. Do **not** force `is_post_processed`. On done, call `tx._post_process()`.
- `_post_process()`: for an order's done tx (not a refund):
  1. `order._ecms_ensure_invoice(tx)`;
  2. `super()` — `account_payment` posts the payment and reconciles it, only `if not tx.payment_id`;
  3. `order._ecms_after_tx(tx)`.

  If the sync path failed, the core `_cron_post_process` retries it.
- `_ecms_ensure_invoice(tx)`, under `_ecms_lock('ecms_order', ref)`:
  - **Invoice already exists:** link it with `tx.invoice_ids |= invoice`. The second payment becomes a credit, so
    `get_invoice` shows `overpaid_amount` and ECMS raises `billing_overpaid`.
  - **Otherwise:** build the invoice with `_ecms_build_invoice()`, refactored out of `_ecms_create_invoice`:
    - the ECMS fields (`ecms_invoice_ref`, `ecms_client_id`, `ecms_environment`, period, `ecms_return_url`);
    - the «اشتراكات ECMS» journal and the snapshot tax;
    - `invoice_date` = due date = the payment date in Cairo;
    - then `action_post()` and `_portal_ensure_token()`.
  - **Total ≠ `price_gross`:** book it anyway, with `order.booking_error='amount_mismatch'`; ECMS alerts and never
    applies it.
- `_ecms_after_tx(tx)`:

  | Tx outcome | Order | Event |
  |---|---|---|
  | done, invoice paid / in_payment | `paid`, `paid_at`; `paid_after_cancel=True` if the order was cancelled or expired | `order.paid` |
  | pending | `pending` | `order.pending` |
  | cancel / error on the current tx | back to `open`, unless cancelled or expired; the attempt keeps its error code | `order.failed` |

- `_ecms_method()` prefers `ecms_method`.
- `_fawry_charge_item_lines()` and `_fawry_charge_description()` are overridden for order txs (one item, `ORD-…`), so
  `sale_order_ids` is never read.

**`models/payment_method.py`:**
- `_inherit='mf.mobile_app_payment_method'`.
- `selection_add=[('fawry_mwallet',…),('fawry_myfawry',…)]`, `ondelete` cascade.

**`models/billing_client.py`:**
- `cart_method_ids` (M2m).
- «Setup cart methods» action, manager only: 4 records per `server_side` Fawry provider of the client — `creditcard`,
  `refcode`, `fawry_mwallet`, `fawry_myfawry`, code `ecms_<type>_<provider id>`, images from `static/img/`.

### A.4 Callnames (`models/billing_api_orders.py`, `models/billing_api_payments.py`; scoped to client + environment)

**The `OdooOrder` object:**

```json
{"ecms_order_ref":"6f1c…","ecms_invoice_ref":"0a9e…","order_id":57,"name":"ORD-2026-000012","environment":"production",
 "state":"open|pending|paid|cancelled|expired","currency":"EGP","price_gross":1140.0,"amount_untaxed":1000.0,"amount_tax":140.0,
 "period":"month","period_start":"2026-11-01","period_end":"2026-11-30","due_date":"2026-11-01","expires_at":"2027-01-30T21:59:59Z",
 "method":"pay_at_fawry","attempts":2,
 "attempt":{"attempt_key":"ecms-production-init_payment-6f1c…-2","method":"pay_at_fawry","state":"draft|pending|done|cancel|error",
            "reference":"9876543210","expires_at":"2026-10-22T10:00:00Z","error":null,"card_saved_needs_cvv":false,"token_id":null,
            "booked":true,"started_at":"2026-10-20T10:00:00Z"},
 "paid_at":null,"paid_after_cancel":false,"booking_error":null,"invoice":null}
```

- `invoice` is the v1.1 `OdooInvoice` once the order is paid.
- `attempt.error` is one of `declined|card_rejected|three_ds_failed|card_saved_needs_cvv|expired|cancelled|provider_error|unknown`.
- Fawry's own text never leaves Odoo, and the 3DS `redirect_url` is never in this object.

**`create_order`** (write, through the ECMS outbox):
- **Request:**
  - `idempotency_key`, `ecms_order_ref`, `ecms_invoice_ref`;
  - `order_name` `^ORD-\d{4}-\d{6,}$`;
  - `customer_ref`, `product_code`, `description{ar,en}`, `price_gross`;
  - `period`, `period_start`, `period_end`, `due_date`, `expires_at`;
  - `return_url`, `lang`.
- **Reply:** `order` + `created`. A repeat with the same ref, client, environment, customer, price and period answers
  `created: false`.
- **Errors:**
  - `404 customer_not_found` / `product_not_found`;
  - `409 order_ref_conflict` / `invoice_ref_conflict` / `order_open {ecms_order_ref}`;
  - `400 invalid_return_url`;
  - `503 environment_not_configured`: `_tax_ok` fails, or `compute_all(price).total_included ≠ price_gross`.
- **Dry run:** a fixture with `order_id: 0`.

**`get_order` / `get_orders`** (read): `{ecms_order_ref}` / `{refs[1..100]}` → `order` / `{orders, missing}`.
404 `order_not_found`.

**`list_payment_methods`** (read): `{ecms_order_ref}` →

```json
{"methods":[{"code":"card","rail":"creditcard","provider":"fawry","provider_state":"enabled","mode":"server_side","saved_cards":true},
            {"code":"pay_at_fawry","reference_hours":48},
            {"code":"wallet","subtypes":["r2p","qr"]},
            {"code":"myfawry"}]}
```

**`init_payment`** (write; **synchronous, two-phase, never stored**):
- **Request:** `idempotency_key`, `ecms_order_ref`, `method`, plus one of:
  - `card{number, expiry_month "MM", expiry_year "YY", cvv, holder?}`;
  - `token_id` + `cvv`;
  - `wallet{subtype:"r2p", phone:"01…"}` or `{subtype:"qr"}`;
  - nothing (pay_at_fawry, myfawry).
- **Reply:** `{status, order, …}`:

  | Status | Extra fields |
  |---|---|
  | `redirect_3ds` | `redirect_url` |
  | `paid` | — |
  | `awaiting_offline_payment` | `reference`, `expires_at`, `amount` |
  | `awaiting_wallet_approval` | — |
  | `awaiting_wallet_scan` | `wallet_qr` (`data:` URI), `reference` |
  | `awaiting_myfawry` | `deep_link`, `qr` (`data:` URI), `reference` |

- **Errors:**
  - `404 order_not_found` / `token_not_found`;
  - `409 order_paid` / `order_closed` / `payment_in_progress` / `request_in_progress`;
  - `400 method_unavailable` / `invalid_card {field:number|expiry|cvv|wallet}` (never the value);
  - `402 payment_declined {reason}`;
  - `502 provider_error`;
  - `503 environment_not_configured`.
- **How it works:**
  - `_payable_dispatch(order, method, {'attempt_key': key}, payload)`;
  - the rail's error envelope (`str(exc)`, `state_message`) is **rewritten** to fixed codes;
  - an https QR is fetched by Odoo (5 s, 256 KB, image/png) and returned as a `data:` URI.

**`poll_payment`** (read with a side effect; no key): `{ecms_order_ref, display?}` → `order` (+
`display{wallet_qr, deep_link, qr}` when asked). It re-queries Fawry when the current tx is draft or pending and was last
polled more than 15 s ago. It never raises.

**`reset_payment`** (write; outbox, run now; `external=True`): `{idempotency_key, ecms_order_ref}` →
`{outcome: reset|paid_not_reset|nothing_to_reset, order}`.
1. Forced poll; if paid, stop.
2. If there is a Fawry reference, `_fawry_cancel_charge()`, then poll again.
3. If Fawry refused and the order is still open → `502 provider_error`, and **nothing is cancelled locally**.
4. A card attempt is cancelled locally after the forced poll.
5. The order goes back to `open`.

**`cancel_order`** (write; outbox; `external=True`): `{idempotency_key, ecms_order_ref, reason}` →
`{outcome: cancelled|paid_not_cancelled|already_cancelled, order}`. Same steps as `reset_payment`, then the order becomes
`cancelled`.

**`list_saved_cards`** (read): `{customer_ref}` → `{saved_cards:[{token_id, brand, last_four, label}]}`.

**`delete_saved_card`** (write, P2): `{idempotency_key, customer_ref, token_id}` → `{deleted:true}`. It archives the
token locally only.

**`get_config`** (additive): `cart:{available, card_entry:"native", saved_cards, methods:[codes], reference_hours}`.

**`ODOO_ERROR_ACTIONS`:**
- `pull`: `order_not_found`, `order_open`, `order_paid`, `order_closed`, `payment_in_progress`, `request_in_progress`;
- `fail`: `order_ref_conflict`;
- user errors (never retried): `method_unavailable`, `invalid_card`, `payment_declined`, `token_not_found`.

### A.5 Events and crons

**Events:**
- `selection_add`s the types `order.paid`, `order.pending`, `order.failed`, `order.cancelled`, `order.expired`.
- New fields `ecms_order_ref` and `order_id`. `ecms_invoice_ref` stays required (it holds the order's pre-chosen ref).
- Body: `data:{"ecms_order_ref","ecms_invoice_ref"}`, signed and retried as today; `_feed_item()` adds `ecms_order_ref`;
  `_ecms_emit_order(orders, type)`.

**Crons:**
- **Order safety, every 2 min:** compares the state token with `ecms_notified_state` and emits any missed event.
- **Order reconcile, every 5 min:**
  - polls the current tx of pending orders older than 2 min, throttled — the Fawry cron skips drafts;
  - re-runs `_post_process` on done txs whose order isn't booked;
  - expires orders past `expires_at` with no live attempt: Fawry cancel first, then `order.expired`.

The invoice created at payment fires the existing `invoice.paid` event.

### A.6 The return route (`controllers/fawry_return.py`)

```python
class EcmsFawryController(FawryController):
    @http.route()
    def fawry_return_from_checkout(self, **data):
        tx = self._ecms_tx_of_return(data)   # tokenize_ref, else _search_by_reference('fawry', data); never raises
        response = super().fawry_return_from_checkout(**data)
        url = tx and tx.ecms_order_id and tx.ecms_order_id._ecms_checked_return_url()
        return request.redirect(url, code=303, local=False) if url else response
```

- `fawry_return_from_canceled_checkout` is overridden the same way.
- `_ecms_checked_return_url` re-checks with `client._ecms_return_url_ok` and returns nothing on failure: no open redirect.
- Fawry's query parameters are never forwarded.

### A.7 Data, access, views, tests

- **Manifest:** version 19.0.1.0.0.
- **Access:** `group_ecms_user` reads orders; `group_ecms_manager` reads and writes (no create or delete). Plus a
  multi-company rule.
- **Views:** menu «ECMS Pro › الطلبات», with list and form (txs, events, chatter) and manager buttons «إعادة التحقق من
  فوري» and «إلغاء الطلب».
- **Assets and docs:** `static/img/{card,fawry,wallet,myfawry}.png`, `i18n/ar.po`, `doc/API.md` (v1.2).
- **Tests** (Fawry HTTP patched by `tests/fake_fawry.py`):

  | File | Covers |
  |---|---|
  | `test_create_order.py` | create_order |
  | `test_init_payment.py` | each method's response; saved-card ownership; error mapping; two-phase commit; replay; 409 |
  | `test_settlement.py` | webhook, poll and return → an invoice with the ECMS fields, VAT 1000 + 140 on the ECMS journal, the payment reconciled on the provider journal, `invoice.paid` + `order.paid`; cron fallback; a double payment → overpaid; paid after cancel |
  | `test_reset_cancel.py` | reset and cancel |
  | `test_return_controller.py` | non-ECMS txs unchanged; ECMS → 303; tokenize → `needs_cvv`; open-redirect attempts |
  | `test_pci.py` | log rows, ledger and hash input free of PAN, CVV and phone; `assertLogs` over all loggers; no tracebacks |
  | `test_events_crons.py` | events and crons |

---

## B. ECMS API

### B.1 Migration `apps/api/drizzle/platform/0012_billing_orders.sql` (expand-only; the 0005 pattern: NOWAIT locks retried, IF NOT EXISTS, REVOKE from ecms_site_ro)

```sql
CREATE SEQUENCE IF NOT EXISTS billing_order_no_seq;
CREATE TABLE IF NOT EXISTS billing_orders (
  id integer PK identity, ref uuid UNIQUE DEFAULT gen_random_uuid(), invoice_ref uuid UNIQUE DEFAULT gen_random_uuid(),
  number text UNIQUE NOT NULL,                         -- ORD-2026-000012
  tenant_id → tenants, subscription_id → subscriptions, environment, kind (initial|renewal|reactivation|manual),
  plan_id → plans, price_id → plan_prices, period, period_start, period_end, due_date, expected_gross numeric(12,2) > 0, currency 'EGP',
  state text DEFAULT 'draft' CHECK (draft|awaiting_payment|pending|paid|failed|cancelled|expired),
  cancel_reason CHECK (lock|plan_change|env_switch|admin|owner|odoo|mode_switch|expired),
  method CHECK (card|pay_at_fawry|wallet|myfawry), attempt_no int DEFAULT 0,
  attempt jsonb,          -- {key,n,method,state,reference,expires_at,error,needs_cvv,token_id,started_at}: NEVER card data or a phone
  odoo_order_id int, odoo_state text, amount_total, amount_untaxed, amount_tax numeric(12,2),
  invoice_id int → billing_invoices UNIQUE, expires_at, offered_at, pay_started_at, paid_at, last_pulled_at timestamptz,
  paid_after_void bool DEFAULT false, reconcile_status, created_by, created_at, updated_at,
  CHECK (period_end >= period_start), CHECK (state <> 'paid' OR invoice_id IS NOT NULL));
CREATE UNIQUE INDEX billing_orders_one_live_uq ON billing_orders(environment, subscription_id) WHERE state IN ('draft','awaiting_payment','pending');
CREATE UNIQUE INDEX billing_orders_live_period_uq ON billing_orders(environment, subscription_id, period_start) WHERE state NOT IN ('cancelled','expired','failed');
-- + tenant/open/odoo-id indexes
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS order_id int REFERENCES billing_orders(id);
CREATE UNIQUE INDEX billing_invoices_order_uq ON billing_invoices(order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX billing_invoices_live_period_inv_uq ON billing_invoices(environment, subscription_id, period_start)
  WHERE state NOT IN ('cancelled','credited','failed') AND order_id IS NULL;   -- then DROP INDEX billing_invoices_live_period_uq
-- widen billing_invoices_cancel_reason_chk with mode_switch
ALTER TABLE billing_payments ADD COLUMN order_id int REFERENCES billing_orders(id);
ALTER TABLE billing_ops ADD COLUMN order_id int REFERENCES billing_orders(id);
-- widen billing_ops_kind_chk: + create_order, cancel_order, reset_payment, pull_order
CREATE UNIQUE INDEX billing_ops_pull_order_pending_uq ON billing_ops(environment, subject_ref) WHERE kind='pull_order' AND state='pending';
ALTER TABLE billing_events ADD COLUMN order_ref text;  -- + index
```

**The live-period index swap is safe:**
- rows written by the previous release all keep `order_id` NULL;
- the issuer catches error 23505 by its code, not by the index name;
- the per-period uniqueness of paid orders now lives on `billing_orders`.

**Also:** `platform.schema.ts` (`saasOrders`, `saasOrderNoSeq`, the new columns), `meta/0012_snapshot.json` and the
journal.

### B.2 Step-0 shared contract

**`packages/shared/src/saas-orders.ts`** (new):
- **Wire types:** `OdooCreateOrderRequest/Data`, `OdooOrder`, `OdooOrderAttempt`, `OdooInitPaymentRequest` (union by
  method), `OdooInitPaymentData` (union by status), `OdooPollPaymentData`, `OdooResetPaymentData`, `OdooCancelOrderData`,
  `OdooListPaymentMethodsData`, `OdooSavedCard`, `OdooGetOrdersData`.
- **Constants:**
  - `ODOO_V12_CALLS`, `ODOO_ORDER_STATES`, `ODOO_ORDER_EVENT_TYPES`, `ODOO_CART_ERRORS` and their actions;
  - `SAAS_ORDER_STATES`, `SAAS_CART_METHODS`, `SAAS_PAY_ERRORS`;
  - `SAAS_ORDER_LIMITS`: poll throttles, `initTimeoutMs: 90000`, `cardAttemptsPerHour: 10`, `declinesPerHour: 5`;
  - `saasOrderNumber()`;
  - `FAWRY_REDIRECT_HOSTS`: `atfawry.com`, `*.atfawry.com`, `atfawry.fawrystaging.com`.
- **ECMS DTOs:** `SaasOrderDto`, `SaasOrderAttemptDto`, `SaasPayStep`
  (`redirect_3ds|paid|reference|wallet_approval|wallet_scan|myfawry|checking`, each with the order), `SaasCardPayRequest`,
  `SaasWalletPayRequest`, `SaasSavedCardDto`, `SaasOrderView`.

**Edits to existing shared files:**

| File | Change |
|---|---|
| `saas-billing.ts` | op kinds; `mode_switch`; block `order_open`; readiness `cart_api` / `cart_methods`; new errors; `SaasCenterBillingView` gains `mode`, `openOrder`, `cart` |
| `platform-settings.ts` | `billing.mode: z.enum(['invoice','cart']).default('invoice')` |
| `routes.ts` | `API.saas.subscriptionOrders.*`, `API.platform.billing.orders*` |
| `testids.ts` | test ids for the new pages |
| `notifications.ts` | `subscription.renewal_due` |
| `registry/platform.ts` | read-only engine model `saas-order` |

**`commerce/billing/contracts.ts`:**
- `SAAS_ORDER_ISSUER` / `SaasOrderIssuer {offer(r, tx), void(orderId, reason, actor, tx)}`;
- `PaidInvoiceFacts.orderId` / `orderRef`;
- `VoidedInvoiceFacts.orderId`, with `invoiceId` now nullable.

### B.3 Order core: `apps/api/src/commerce/billing/orders/`

- **`order-rows.ts`:** `orderById` / `ByRef`, `ordersWhere`, and `lockOrder()` (locks the subscription, then the order).
- **`order-keys.ts`:** `ecms-<env>-create_order-<ref>-1`, `cancel_order-<ref>-1`, `reset_payment-<ref>-<n>`,
  `init_payment-<ref>-<n>`, `pull_order-<ref>-<counter>`.
- **`order-issuer.ts`:**
  - `offer()`: the same refusals as `issue()`; inserts a **draft**, so renewals make no Odoo call.
  - `void()`:
    - a draft is cancelled locally and its unsent `create_order` op is withdrawn;
    - a live attempt with an unexpired reference → `payment_pending`, and the sweep retries;
    - otherwise a `cancel_order` op, with the local state taken from Odoo's reply.
- **`order-apply.ts`** (the only writer of order state from Odoo):
  - `applyOrderCreated`: draft → `awaiting_payment`; Odoo's total must equal `expected_gross`, else a
    `billing_amount_mismatch` alert and the order is not payable.
  - `applyOrderPulled`:
    - **Paid in Odoo, invoice paid or in_payment:**
      1. `UPDATE billing_orders SET state='paid' WHERE id=$1 AND state IN ('awaiting_payment','pending') AND environment=$env RETURNING id`;
      2. insert the mirror `billing_invoices` row: `ref=invoice_ref`, `nextval('billing_invoice_no_seq')`, state `paid`,
         `order_id`, Odoo's amounts, `pdf_url`;
      3. mirror the payments with `order_id`;
      4. check total = expected and Σ payments ≥ total;
      5. `sink.onInvoicePaid({invoiceId, orderId,…})`.
    - **Paid after an ECMS void:** mirror the invoice with reconcile `mismatch`, set `paid_after_void`, raise the
      critical alert `billing_reconcile paid_after_void`, **no sink**.
    - **Paid but the invoice is missing or unpaid:** `unbooked`; pull again in 60 s; alert after 30 min.
    - **Odoo `open` / `pending`:** ECMS `awaiting_payment` / `pending`.
    - **Odoo `cancelled` / `expired`:** voided → `onInvoiceVoided({orderId})`.
    - **ECMS paid but Odoo not:** critical alert; never move backwards.
  - `applyOrderVoided`: local voids, env switch, mode switch.
- **`billing-worker.ts`:**
  - `CALLNAME` gains `create_order`, `cancel_order`, `reset_payment`, and `pull_order` → `get_order`.
  - Prechecks:
    - `create_order` waits for the customer and product upserts and for an unfinished `cancel_order` of the
      subscription; the kill switch defers it;
    - cancel and reset wait while the order's create is unresolved, and are withdrawn if the create was never sent;
    - `pull_order` of a draft is done at once.
  - `onOk` / `onError` per action: errors whose action is `pull` queue a `pull_order`.
- **`ops.ts`:** `enqueueOrderPull()`, `NewOp.orderId`.
- **`odoo/odoo-client.ts`:**
  - v1.2 zod schemas and methods;
  - timeouts: `init_payment` 90 s; `reset_payment` and `cancel_order` 75 s; `poll_payment` 30 s;
  - `onCall` logs only the callname, code, ms and op key.
- **`odoo/odoo.service.ts`:** `paymentSlot()` (4 in flight); `cachedConfig().cart`.

### B.4 Payment endpoints (synchronous, never through the outbox)

`orders/center-orders.controller.ts`: `@BillingAccess()`, owner only, center host, every response `Cache-Control: no-store`.

| Route | Purpose | Throttle |
|---|---|---|
| `POST /api/subscription/orders {period}` | `offer()` + `create_order`, run now (25 s) → `SaasOrderView` | 10/min |
| `GET /api/subscription/orders/:ref` | resume | 60/min |
| `GET …/:ref/saved-cards` | `list_saved_cards` | 30/min |
| `POST …/:ref/pay/card` | `{card:{number,expMonth,expYear,cvv,holder?}}` or `{tokenId,cvv}` | **5/min; per tenant ≤ 10 attempts and ≤ 5 declines per hour → 429 `too_many_attempts` + `ops_alert billing_card_abuse`** |
| `POST …/pay/reference` · `…/pay/wallet {subtype, phone?}` · `…/pay/myfawry` | the other methods | 10/min |
| `POST …/:ref/poll` | poll + apply (a live pull at most every 10 s per order) | 30/min |
| `POST …/:ref/reset` | `reset_payment`, run now | 10/min |
| `DELETE /api/subscription/saved-cards/:tokenId` | P2 | 10/min |

**`order-payment.service.ts` `pay()`:**
1. **Checks:** the order is this center's; mode is `cart`; billing is usable; no kill switch. A draft is first sent with
   `create_order`. With a live attempt → `409 payment_in_progress`.
2. **Intent:** a short transaction records `attempt_no+1`, `attempt{key,n,method,state:'starting'}`, `pay_started_at`
   and the event `init_payment:start` — **with no input data**.
3. **Call:** `paymentSlot(() => client.initPayment(...))`.
   - A network error before the request was sent → one retry with the same key.
   - A timeout or `409 request_in_progress` → `{status:'checking'}`; the result page settles it through `get_order`.
4. **Reply:** `applyOrderPulled` on the reply's `order`, store the attempt display, return the `SaasPayStep`.
   `redirectUrl` must be https on a `FAWRY_REDIRECT_HOSTS` host. Event `init_payment:<method>:<status>`.

### B.5 Doorbell, pulls, reconciliation, switches

- **`callback.ts`:** `data: {ecms_invoice_ref?, ecms_order_ref?}`, at least one.
- **`doorbell.ts`:** an order ref, or an invoice ref matching a `billing_orders.invoice_ref` → `pull_order`; records
  `order_ref`.
- **`poll.ts`:**
  - `list_events` items may carry `ecms_order_ref`;
  - `pullWatched()` pulls orders with `pay_started_at` in the last 2 h every 60 s, and orders with a live reference
    every 5 min.
- **`orders/order-reconcile.ts`** (run nightly by `reconcile.ts`): `get_orders` over orders that are live or changed in
  the last 35 days.
  - Fixed automatically: `order_paid_ecms_open`, and Odoo cancelled or expired while live in ECMS.
  - Critical alerts: `ecms_paid_odoo_unpaid`, `amount_mismatch`, `missing_in_odoo`, `paid_after_void`, `unbooked`.
- **`env-switch.ts`:** live orders of the old environment are cancelled locally (`env_switch`), and their ops are failed.
- **Kill switch:** no new offers, no `create_order` sent, `pay/*` answers 503. Polls, resets, cancels and pulls continue.
- **`billing/mode-switch.ts`** (new; run by `platform/settings/billing-rule.ts`):
  - **invoice → cart:** needs readiness `cart_api` and `cart_methods`; voids open invoices with `mode_switch`; refused
    while a reference is live.
  - **cart → invoice:** cancels drafts locally and Odoo-side orders with `cancel_order` (Fawry first); refused while an
    attempt is live, unless forced.
- **`readiness.ts`:**
  - `cart_api` comes from `get_config.cart`;
  - `cart_methods` needs at least one method — in production, enabled and `server_side`;
  - `portal_payment` is required only in invoice mode.

### B.6 Lifecycle (`commerce/lifecycle/**`)

- **`lifecycle.ts`:**
  - `InvoiceOfferFacts` becomes `OfferFacts{state, reconcileStatus, offerable, offeredAt, payStartedAt, attempt}`;
  - an order is offerable when it is draft, `awaiting_payment` or pending and not mismatched;
  - `paymentInProgress` = a pending attempt whose `expires_at` is in the future, or a starting or pending attempt with
    `pay_started_at` under 2 h.
- **`subscription-billing.ts`:**
  - `liveOffer()` reads the current mode;
  - `renew()` → `orderIssuer.offer(kind:'renewal')` at T-7 / T-14, as a local draft;
  - `renewalCandidates` and `REISSUABLE_VOIDS` also look at orders;
  - `voidLive` and `voidSweep` go through the order issuer;
  - `forgetUnusableOffers` also clears `billing_orders.offered_at`.
- **`reminder-plan.ts` / `reminders.ts`:**
  - offers are keyed on orders: `renewal_due:o<id>`, `payment_due:o<id>:before|due`,
    `reference_issued:o<id>:<expiry>`;
  - the new kind `subscription.renewal_due` replaces `invoice_issued` in cart mode;
  - `offered_at` is set on the order.
- **`payment-sink.ts` / `subscriptions.service.ts`:**
  - `applyPaid` still dedupes on `invoiceId` (the mirror is unique per order), with `orderId` in the details;
  - order voids run `invoiceVoided`;
  - a re-offer goes through `kicks.renew`.

### B.7 Console, reports, metrics

- **Orders:** the engine model `saas-order` and `GET /api/platform/billing/orders/:id` (Odoo mirror, attempts, events,
  ops).
- **Order actions** (audited, with a reason): resync, cancel, reset-payment, apply-late-payment. The last is refused
  while a sibling order for the same period is paid or live.
- **Invoices:** `issue` creates a manual or reactivation order in cart mode; for mirror rows, the invoice actions
  refresh-link and cancel-reference are hidden.
- **Reports:**
  - invoiced = mirror invoices by invoice date (= the payment date), and collected = payments, both unchanged;
  - aging (cart mode) = live orders past `due_date`, rows tagged order or invoice;
  - reconciliation includes orders.
- **`metrics.service.ts`, `dashboard.service.ts`:** outstanding = open invoices' residual + Σ `expected_gross` of live
  orders.

### B.8 PCI hardening on ECMS

1. **`core/http/app-setup.ts`:** `express.json({limit:'4kb'})` **without** `verify`, on
   `^/api/subscription/orders/[^/]+/pay/card$`, before the global parser. No `rawBody`; a parse error never echoes the
   body.
2. **`orders/card-input.ts`:**
   - strict zod with fixed codes `card_number`, `card_expiry`, `card_cvv`; issues carry paths only;
   - Arabic-Indic and Persian digits converted; spaces and dashes stripped;
   - Luhn, 13–19 digits, expiry later than the current month, CVV of 3–4 digits;
   - a `CardInput` wrapper whose `toJSON()` and `[inspect.custom]` return `'[card]'`.
3. **`orders/pci.ts`:**
   - a no-store + `Pragma: no-cache` middleware on `/api/subscription/orders*` and the saved-cards routes;
   - `PaymentPathError` with fixed messages.
4. **Nothing about an attempt goes to the outbox:** not `billing_ops.params`, `billing_calls`, `subscription_events`
   (only `{method, n}`), nor `platform_audit`.
5. **systemd:** `LimitCORE=0` for ecms-api.

---

## C. Web (Angular + Taiga, Egyptian MSA)

**Routes:** `features/subscription/subscription.routes.ts` (`SUBSCRIPTION_ROUTES`), lazy-loaded in **both** the full
Shell and the PaywallShell, before the `**` redirect.

| Path | Page | Contents |
|---|---|---|
| `subscription` | existing | Cart mode: `checkout.card.ts` «الاستمرار إلى الدفع» → `POST orders` → checkout. New `open-order.card.ts`: «لديك عملية دفع قيد الانتظار» · «متابعة» · «تغيير طريقة الدفع». |
| `subscription/checkout/:ref` | `cart/checkout.page.ts` | Period, amount «شامل ضريبة القيمة المضافة 14%», `TuiBlock` radio list of methods with self-hosted logos (`public/img/pay/*.svg`) and one line each: «البطاقة البنكية», «الدفع في منافذ فوري», «المحفظة الإلكترونية», «تطبيق myFawry». |
| `subscription/pay/:ref/card` | `cart/pay-card.page.ts` | Own `tui-textfield` inputs (see the card form below). |
| `subscription/pay/:ref/reference` | `cart/pay-reference.page.ts` | «إصدار الرقم المرجعي». The reference large, `dir=ltr`, grouped, with copy. «صالح حتى …» plus a countdown (warns under 2 h). Steps. «البدء من جديد» with a confirm. |
| `subscription/pay/:ref/wallet` | `cart/pay-wallet.page.ts` | `TuiSegmented`: R2P (default on phones; «رقم المحفظة» through `normalizeEgMobile`) or QR (default on desktop; data: URI). «افتح تطبيق المحفظة ووافق على طلب الدفع». |
| `subscription/pay/:ref/myfawry` | `cart/pay-myfawry.page.ts` | «فتح تطبيق myFawry» (scheme allowlisted) plus a QR (Odoo's data: URI, or `lean-qr` from the deep link). |
| `subscription/result/:ref` | `cart/result.page.ts` | The return target. See the outcomes below. |

**The card page** (`cart/pay-card.page.ts`):
- inputs are `dir="ltr"`, `inputmode="numeric"`, with `autocomplete` `cc-number` / `cc-exp` / `cc-csc` / `cc-name` and
  `spellcheck=false`;
- the number in groups of 4 with the brand logo; MM/YY;
- inline errors on blur;
- saved cards as rows «•••• 1234», plus «استخدام بطاقة جديدة»;
- the notice «تُحفظ البطاقة بأمان لدى فوري لاستخدامها لاحقًا»;
- the pay button «دفع 1٬140٫00 ج.م»;
- `redirect_3ds` → check the allowlist, then `document.location.assign`;
- `?token=` preselects a saved card (`needs_cvv`);
- a live attempt shows «عملية دفع بالبطاقة قيد التحقق», with «تحديث الحالة» and «إلغاء المحاولة والبدء من جديد».

**The result page** (`cart/result.page.ts`):

| Outcome | What it does |
|---|---|
| paid | `SubscriptionActions.paid()` (reload the boot, leave the paywall), plus the invoice PDF once mirrored |
| pending | «جارٍ تأكيد الدفع…» |
| `needs_cvv` | back to the card page with `?token=` |
| failed | the reason, with «إعادة المحاولة» or «اختيار طريقة دفع أخرى» |
| cancelled / expired | back to `/subscription` |

**Polling** (`cart/order-poller.ts`): every 5 s for 2 min, then every 10 s up to 10 min, then every 30 s up to 30 min,
then a manual button. The reference page polls every 30 s until it expires. Polling pauses while `document.hidden`.

**Card data in the browser:**
- held in component signals only — never in a store, router state, storage or Transloco params;
- cleared on submit, on destroy and on `pagehide`;
- no `console.*` in `cart/*` (a spec checks this); the form has no `action`.

**Other files:**
- `cart/card-input.ts`: Luhn, digit normalization, brand detection, expiry; mirrors the mobile `pay-card.ts`.
- `cart/fawry-urls.ts`, `billing.store.ts`.
- `core/layout/subscription-banner.ts`: «الدفع الآن» → the open order's checkout.
- `public/i18n/subscription/{ar,en}.json`.

**CSP: unchanged.** QR codes are data: URIs, logos are self-hosted, the browser never calls Fawry, and 3DS is a
top-level navigation.

## D. Tests

**`apps/api/test/fakes/fake-odoo-server.ts`:**
- all v1.2 callnames, including the two-phase 409;
- `/__orders`;
- `/__fawry/3ds/:tx`: an HTML Approve / Decline page → the fake's `/payment/fawry/return` → 303 to `return_url`;
- `/__fawry/kiosk {reference}`, `/__fawry/wallet {ref,approve}`, `/__fawry/myfawry {ref}`, `/__fawry/expire {ref}`,
  `/__order_pay {ref, late?}`;
- test cards:

  | Card number | Behaviour |
  |---|---|
  | `4000000000000002` | 3DS approved |
  | `…0010` | declined |
  | `…3063` | tokenize-3DS → `needs_cvv` |
  | `4111111111111111` | frictionless |

- `/__calls` stores card and cvv as `[dropped]`; `/__card_seen` keeps only the last 4 digits;
- `init_payment` faults with an `applied` flag.

**`apps/api/test/billing-saas/orders/`:**
- `money-flow-orders.int.spec.ts`: every method, exactly once — duplicated or reordered callbacks + poll + return → 1
  invoice, 1 sink call, 1 paid event;
- `faults-orders.int.spec.ts`: lost responses, init timeout with `applied` → checking → settled, in-progress, Odoo
  paused, expiry, a cancel racing a payment, paid after void, amount drift, the env / mode / kill switches, unbooked;
- `property/orders-model.int.spec.ts`:
  - at most 1 applied paid order per (subscription, period);
  - sink calls = applied orders;
  - no state ever moves backwards;
- the lifecycle cart variants.

**`billing-saas/pci/card-data.int.spec.ts`:**
- runs every card path, including 422, an Odoo error, a transport error and an injected exception;
- asserts zero hits for the PAN, the spaced PAN, its last 12 digits and the CVV in captured logs, across every
  platform table (`select t::text`) and in the responses;
- `rawBody` is undefined, responses are `no-store`, and the fake saw the card.

**`e2e/subscription-cart.spec.ts`** (desktop + 390 px, AR + EN, 0 console errors):
- a new card with 3DS; a saved card with CVV; `needs_cvv`;
- a reference: copy, kiosk pay, polled to paid;
- wallet R2P and QR; myFawry;
- start over; the paywall reactivation; console orders;
- a PCI scan (`e2e/helpers/pci-scan.ts` over the API log + `pg_dump`); the `autocomplete` attributes;
- the old `subscription-billing.spec` still green in invoice mode.

**`scripts/test/odoo-cart-smoke.mjs`:** a throwaway Odoo plus Fawry **staging**.

## E. Work packages (exclusive ownership)

| WP | Owns | Depends | Gate |
|---|---|---|---|
| **C0** | `docs/ODOO-ECMS-API.md` §16–22 (v1.2), `docs/PCI.md` skeleton, CONTRACTS row; `packages/shared/src/{saas-orders.ts, saas-billing.ts, routes.ts, testids.ts, platform-settings.ts, notifications.ts, registry/platform.ts, index.ts}`; migration 0012 + meta; `platform.schema.ts`; `commerce/billing/contracts.ts`; `mf_ecms_billing_cart/doc/API.md` | – | G0: builds; typechecks; 0012 on a fresh DB and on a copy of production; old suites pass |
| **O1** | `mf_ecms_billing_api` hardening + tests | C0 | Odoo v1.1 suite + redaction |
| **O2** | `mediafish_ecms_app/mf_ecms_billing_cart/**` | C0, O1 | G3: `--test-tags /mf_ecms_billing_api,/mf_ecms_billing_cart` |
| **T1** | fake-odoo-server (+ spec), `e2e/subscription-cart.spec.ts`, `e2e/helpers/{billing-stack.sh,pci-scan.ts}`, `scripts/test/odoo-cart-smoke.mjs`, `scripts/dev/odoo-ecms.sh` | C0 | G1: fake spec |
| **B1** | `commerce/billing/orders/{order-rows,order-keys,order-issuer,order-apply,order-dto,order-reconcile}.ts`; billing worker/ops/keys/doorbell/callback/poll/env-switch/reconcile/apply/module; odoo client/service; their specs | C0, T1 | money-flow, faults, property |
| **B2** | `orders/{order-payment.service,center-orders.controller,card-input,pci}.ts`, `core/http/app-setup.ts`, center billing service/controller, readiness, errors, PCI specs | B1 | PCI spec |
| **B3** | `commerce/lifecycle/**`, `subscriptions.service.ts`, the lifecycle cart specs | B1 | lifecycle cart specs |
| **B4** | console billing service/controller, reports, issuer, `mode-switch.ts`, `billing-rule.ts`, metrics, dashboard | B1 | reports + mode-switch specs |
| **W1** | `features/subscription/**` (`cart/*`), `app.routes.ts`, `subscription-banner.ts`, i18n subscription, `public/img/pay/*` | C0, T1 (B2 for e2e) | unit + e2e G5 |
| **W2** | `features/admin/billing/**`, platform i18n billing keys | B4 | specs + console e2e |
| **D1** | `docs/{BILLING,OPS,PCI}.md` | all | – |
| **R** | money review + PCI review (read-only) | all | G6 |

## F. Rollout

1. **Owner, test company first:**
   - back up Odoo;
   - upgrade `mf_ecms_billing_api` to 1.4.0 and install `mf_ecms_billing_cart`;
   - sandbox company: a Fawry provider (state `test`, `server_side`, staging credentials, 3DS on), its journal, and an
     outstanding-receipts account on the method line;
   - API client: add the provider, run «Setup cart methods»;
   - smoke-test from a dev ECMS with its own API client.
2. **ECMS deploy:** backup, `scripts/deploy.sh`, migration 0012. `billing.mode` stays `invoice` — no change.
3. **Owner, production company:** a dedicated ECMS Fawry provider (`server_side`, enabled, unpublished), journal +
   outstanding account, webhook `https://api.tadreb.live/payment/fawry/webhook`, «Setup cart methods»,
   `limit_time_real` ≥ 120 s.
4. **Go live:**
   1. readiness green, then `billing.mode=cart`;
   2. QA payments on an internal center at a small price, one per method;
   3. the accountant checks the result.
5. **Rollback:** `billing.mode=invoice`, which cancels live orders at Fawry first. Only then roll the code back.
6. **`aboelella`:** its trial ends 2026-11-02. If the cart flow isn't live before its grace ends, extend its trial from
   the console (default). The invoice flow is the fallback.

## G. Owner items

1. **Fawry:**
   - the production integration mode;
   - a dedicated ECMS provider and its journal;
   - **approval for server-side card charges + any PCI attestation** (fallback for cards only: Fawry's hosted page);
   - staging credentials.
2. **SAQ-D ownership:** ASV scans, a yearly pentest, script monitoring (PCI 6.4.3 / 11.6.1), the Cloudflare scope,
   `LimitCORE=0` on Odoo.
3. **Installed modules:** `mf_mobile_app_payable` installed on api.tadreb.live? The deployed `mf_payment_fawry` = the
   repo HEAD?
4. **Defaults to confirm:**
   - 13–19 digit cards;
   - saved cards always kept, with «إزالة» archiving locally;
   - money paid after a cancel → a human decision;
   - invoice date = payment date in Cairo (accountant: ETA timing, refunds).
5. The renewal reminder wording and its WhatsApp template.
6. The QA payment: amount, center, payer.

---

## Addendum — the card by Fawry's Web Client Card Tokenization plugin (owner decision, 2026-10-20)

**The decision.** Fawry answered the owner: «In order to collect raw card payments details, your application has to be
fully PCI compliant. Otherwise … You will need to create card tokens using our Web Client Card Tokenization plugin»,
and «all requests to Fawry made from Odoo, not from the ECMS server». The owner chose the plugin. It **replaces owner
decision 3** (the card form inside ECMS, SAQ-D) and findings F1 / F11 (the tokenize-3DS «needs CVV» step and our own
card fields). Contract: `docs/ODOO-ECMS-API.md` **v1.3 §23**; Odoo `mf_ecms_billing_cart` **19.0.1.1.0**; ECMS branch
`cart-plugin`. Cart payments had not gone live (`billing.mode` = `invoice`), so no live order or card was affected.

**The result: neither ECMS nor Odoo ever receives a card number, expiry or CVV.**
- The card is typed only on Fawry's plugin page (`https://www.atfawry.com/atfawry/plugin/card-token`; staging
  `https://atfawry.fawrystaging.com/…`), a **top-level navigation** from ECMS's card page — no frame, the CSP unchanged.
- Odoo opens a one-time session (`start_card_tokenization`, 15 min), receives Fawry's post on
  `/ecms/fawry/card/return/<nonce>`, verifies the token with Fawry (List Card Tokens), keeps only the token, the last
  four digits and the brand (`payment.token`), and sends the browser back to ECMS's card page with
  `?card=added&token_id=…` or `?card=failed&reason=declined|cancelled|unverified|provider_error|session_expired`.
- **Payment:** `init_payment {method: "card", token_id}` only — Fawry's «Pay with Card Token» with no CVV, 3DS on;
  any card field in `init_payment` → `400 card_data_not_accepted`. Every server-to-server call to Fawry is Odoo's; ECMS
  holds no Fawry key or host apart from the redirect allowlist `FAWRY_REDIRECT_HOSTS`.
- `card_saved_needs_cvv` can no longer happen (kept on the wire, always false); `get_config.cart.card_entry` =
  `fawry_plugin`; `list_saved_cards` / `delete_saved_card` unchanged.

**ECMS (what changed against §B / §C):**

| Area | v1.2 (superseded) | v1.3 |
|---|---|---|
| API | `pay/card` with a card or a saved card + CVV; `card-input.ts` Luhn / expiry / CVV, `CardInput` / `CvvInput` | `POST …/pay/card/add` `{}` → `{pluginUrl, expiresAt}` (owner, center host, no-store, 5/min; the order created in Odoo first; the URL accepted only as Fawry's plugin page); `pay/card` = `{tokenId}` only, card data → `400 card_data_not_accepted`; the own parser without rawBody kept as defence in depth |
| Web | own card fields, the card preview, «استخدام بطاقة جديدة», the CVV of a saved card, `?token=` for needs_cvv | the saved cards as a radio list with «إزالة», «إضافة بطاقة جديدة» → Fawry's page, «دفع» with the chosen card; the return query read once and removed; the notice «تُكتب بيانات بطاقتك في صفحة فوري الآمنة، ولا تمر على ECMS ولا تُحفظ لدينا؛ تحفظ فوري البطاقة لتدفع بها لاحقًا.» |
| PCI | SAQ-D accepted, exposure minimized | SAQ A-type (`docs/PCI.md`): TLS, no-store, the integrity of the pages that start the redirect, access control |
| Owner items (§G.1–2) | Fawry's approval of server-side card charges + attestation; SAQ-D ownership | Fawry enables the plugin and token charges without CVV (3DS) on the merchant account; the SAQ A and Fawry's AOC on file |
| Rollout (§F) | install `mf_ecms_billing_cart` | upgrade `mf_ecms_billing_cart` to 19.0.1.1.0; the staging smoke adds the plugin add-card and the token payment (`docs/OPS.md` §2.8) |

**Unchanged:** Pay at Fawry, wallet, myFawry, the order flow, the money apply, the mode switch, invoice mode.
