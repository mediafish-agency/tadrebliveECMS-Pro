# ECMS ↔ Odoo billing channel: API contract v1.4

| | |
|---|---|
| Version | **v1.1**, wire `schema_version: "1.0"` (unchanged on purpose, §14 D1). **v1** (§1–§9: transport, authentication, envelope, errors, idempotency, environments, conventions, `ping`, `send_otp`) was frozen at Phase 1 step 0 (`p1-0`, 2026-10-08). **v1.1** (§10–§15, plus the paragraphs marked «v1.1» inside §3–§8) is frozen at Phase 2 step 0 (`p2-0`, branch `saas-p2-0`, 2026-10-10) |
| v1.2 | **cart payments** (§16–§22; step 0 `C0`, branch `cart-api`, 2026-10-20): an Odoo ORDER paid through every Fawry method hosted in ECMS — no invoice before payment, the card entered in ECMS. Additive: v1 / v1.1 (§1–§15) are unchanged and frozen; wire `schema_version` stays `"1.0"` (§16.1). Source: `docs/CART-PAYMENTS-PLAN.md` §A–§B; ECMS types `@ecms/shared` **`saas-orders.ts`**; the Odoo side is the new addon `mf_ecms_billing_cart` (O2) and the hardening of `mf_ecms_billing_api` 19.0.1.4.0 (O1) |
| v1.3 | **the card by Fawry's Web Client Card Tokenization plugin** (§23; owner decision 2026-10-20, branch `cart-plugin`): neither ECMS nor Odoo ever receives a card number, expiry or CVV — the card is typed on Fawry's plugin page, Odoo keeps Fawry's token, the last four digits and the brand, and a saved token is charged without a CVV (3DS on). New callname `start_card_tokenization`, Odoo's card return controller, `init_payment` card = `token_id` only (`400 card_data_not_accepted` otherwise), `get_config.cart.card_entry: "fawry_plugin"`. Additive on the wire; §23.0 lists the v1.2 paragraphs it supersedes. Odoo: `mf_ecms_billing_cart` 19.0.1.1.0 |
| v1.4 | **order lines** (§24; step 0 `p10-0`, 2026-10-23; docs/PHASE10-PLANS-PLAN.md — two plans and storage add-ons): `create_order` takes `lines[]` (1–10 products, an integer quantity, a gross unit price VAT included) instead of one `product_code`; the order object and the invoice object gain `lines`; `get_config.cart.lines: true` announces it. Additive: a v1.3 request (one `product_code`) is valid and answered as before; `schema_version` stays `"1.0"`; no new callname, event or error code. Odoo: `mf_ecms_billing_api` **19.0.1.5.0** (the invoice's lines) + `mf_ecms_billing_cart` **19.0.1.2.0** (the order's lines). ECMS types `@ecms/shared` `saas-orders.ts` (`OdooOrderLineRequest`, `OdooCreateOrderLinesRequest`, `OdooOrderLine`, `OdooCartConfig.lines`) and `saas-billing.ts` (`OdooInvoiceLine`) |
| Source | `docs/SAAS-DESIGN.md` §3 (decisions), the Odoo addon's `doc/API.md` v1.1 (its §14 lists every difference from the v1 draft; all of them are folded in here), this file (the wire contract) |
| Owner | the step-0 lead (`p1-0`, then `p2-0`). **Read-only** for O1 / O2 (the Odoo addons `mf_ecms_billing_api` + `mf_ecms_billing_otp`), B1 (the ECMS client `apps/api/src/commerce/odoo/**`, the billing worker, the fake `apps/api/test/fakes/fake-odoo-server.ts`) and R1 (the money review) |
| Frozen | everything. A change is a new version section (v1.2, v2…), never an in-place edit; additive response keys are allowed in a minor version and clients ignore unknown keys |
| ECMS types | `@ecms/shared` `commerce.ts` (v1: `OdooEnvironment`, `ODOO_OTP_REASONS`, `OdooPingResult`, `odooBillingReady()`, `OdooTestOtp*`, `otpSendKey()`, `OTP_PREFER`, `OTP_PURPOSES`) and **`saas-billing.ts`** (v1.1: every Phase 2 request / response as `Odoo<Call>Request` / `Odoo<Call>Data`, `OdooInvoice`, `OdooEvent`, `OdooCallbackBody`, `ODOO_PHASE2_CALLS`, `ODOO_EVENT_TYPES`, `ODOO_PAYMENT_STATES`, `ODOO_BILLING_ERRORS` + `ODOO_ERROR_ACTIONS`, `saasInvoiceStateFromOdoo()`, `saasEcmsRef()`, `saasBillingOpKey()`, `SAAS_PAYMENT_METHODS`) |

The addon's own `doc/API.md` (`$O/mediafish/mediafish_ecms_app/mf_ecms_billing_api/doc/API.md`; the modules live in their
own repository `mediafish_ecms_app` since 2026-10-10; production Odoo = https://api.tadreb.live, also the production LMS)
mirrors this file and adds Odoo-internal detail (models, menus, groups, setup, deployment). Where the two differ, this
file wins: the WP that finds a difference reports it to the lead, who fixes one side. At v1.1 the two agree word for
word on every name, code, message, shape and fixture (§14).

---

## 1. Transport

```
POST {ODOO_API_URL}                      e.g. https://erp.example.com/ecms/api/v1   (local: http://localhost:8018/ecms/api/v1)
Content-Type: application/json
Authorization: Bearer <secret>
```

```json
{ "jsonrpc": "2.0", "id": 17, "method": "call",
  "params": { "publickey": "pk_ecms_<32 hex>", "callname": "ping", "environment": "test", "data": {} } }
```

- Odoo route: `/ecms/api/v1`, `type='jsonrpc'`, `auth='public'`, `csrf=False`, `save_session=False` (no `Set-Cookie`),
  **no CORS** (server to server only).
- `params`: `publickey`, `callname` (`^[a-z0-9_]+$`), `environment` (`test` | `production`), `data` (an object; absent
  = `{}`). Unknown extra keys are ignored.
- The answer is **HTTP 200** with `result` = the envelope (§3) once the route is reached; the business outcome is
  `result.code`.
- **Transport failures are not envelopes:** an HTTP status ≠ 200 (proxy errors, 404 when the module is not installed),
  a body that is not JSON, a body over the size cap, or a JSON-RPC `error` member.
- **ECMS client rules** (`commerce/odoo/odoo-client.ts`, copied from `modules/lms/lms-client.ts`, not refactored):
  URL only from env `ODOO_API_URL` (https in production; `config/env.ts` enforces it), `redirect: 'error'`, 2 MB
  response cap, 15 s timeout for reads / 45 s for writes, zod wire schemas, the secret in a WeakMap and only in the
  header of one call (never logged, serialized or put in an error), typed transport errors with `inDoubt`.
- **In doubt:** a write that times out or fails at the transport level may have acted. **Unlike the LMS client, a
  JSON-RPC `error` on a write is also in doubt** (Odoo answers one when its own serialization-retry loop gives up after
  the call may have acted). The caller resends the **same** `idempotency_key` (§5 guarantees it never acts twice).

## 2. Authentication and validation order

- An API client in Odoo (`mf.ecms.billing.client`) holds the public key `pk_ecms_<32 hex>` and the salted hash of its
  secret (43 characters of URL-safe base64, shown once in Odoo, never stored in clear). ECMS keeps both sealed in
  `platform_secrets` (`cli/odoo-credentials.ts`, read over stdin).
- Comparison is constant time; an **unknown key and a wrong secret get the same answer** (`401 invalid_credentials`).
- The callback secret (§11) is a different value.

Every request is checked in this order; the first failure is answered:

| # | Check | Failure |
|---|---|---|
| 1 | `publickey` and the bearer secret are present | `401 missing_credentials` |
| 2 | `callname` matches `^[a-z0-9_]+$` | `400 invalid_call_name` |
| 3 | key + secret authenticate an active client | `401 invalid_credentials` / `403 client_suspended` |
| 4 | `environment` is `test` or `production` | `400 invalid_environment` (envelope `environment: null`) |
| 5 | `production` needs the client's production opt-in | `403 production_disabled` |
| 6 | the client's optional IP allowlist contains the caller | `403 ip_not_allowed` |
| 7 | `data` is an object (or absent) | `400 invalid_data` |
| 8 | `process_<callname>` exists | `404 unknown_call_name` (the name is never echoed) |

Then the call's own validation (`400 invalid_field` with `data.field`, `400 missing_idempotency_key`, …).

## 3. Envelope

`result` always carries every key:

| Key | Type | Meaning |
|---|---|---|
| `code` | integer | `200` success, otherwise §4 |
| `status` | `"success"` \| `"error"` | |
| `error` | string \| null | machine error key (§4); `null` on success. **Branch on `code` + `error`**, never on `message` |
| `message` | string | a fixed English sentence (never caller input or personal data); `""` on success |
| `data` | object | the call's result; `{}` on most errors; `{"field": "<name>"}` on `invalid_field` |
| `environment` | `"test"` \| `"production"` \| null | the validated environment |
| `schema_version` | string | `"1.0"` (v1.1 keeps it: §14 D1) |
| `replayed` | boolean | the stored reply of an earlier call with the same `idempotency_key` (§5); nothing ran again |
| `dry_run` | boolean | `test` without a sandbox company (§6): validated and answered from fixtures, nothing written or sent |

A result that breaks this shape is a transport error of kind `envelope` (in doubt for a write).

## 4. Error codes

| `code` | `error` | When | ECMS handling |
|---|---|---|---|
| 401 | `missing_credentials` | step 1 | pause billing and OTP delivery, `ops_alert` (critical) |
| 400 | `invalid_call_name` | step 2 | bug: alert, no retry |
| 401 | `invalid_credentials` | step 3 (unknown key **or** wrong secret) | pause, alert (critical) |
| 403 | `client_suspended` | step 3 | pause, alert (critical) |
| 400 | `invalid_environment` | step 4 | bug: alert |
| 403 | `production_disabled` | step 5 | pause, alert (critical) |
| 403 | `ip_not_allowed` | step 6 | pause, alert (critical) |
| 400 | `invalid_data` | step 7 | bug: alert |
| 404 | `unknown_call_name` | step 8 (e.g. an older addon) | alert, no retry |
| 400 | `invalid_field` | call validation (`data.field`) | bug or bad input: no retry |
| 400 | `missing_idempotency_key` | a write without a key of 1–128 characters | bug: no retry |
| 409 | `idempotency_key_conflict` | same key, different params hash (§5) | bug: alert; a new key only after investigation |
| 409 | `request_in_progress` | **reserved** (not emitted by v1 or v1.1) | transient: retry later with the same key |
| 400 | `invalid_request` | an Odoo validation error inside a call | no retry, alert |
| 500 | `internal_error` | unexpected; rolled back | transient: retry with the same key |
| 501 | `otp_not_installed` | `send_otp` without `mf_ecms_billing_otp` | OTP delivery unavailable: signup falls back to `assisted` |
| 501 | `not_implemented` | a Phase 2 callname on an Odoo that still runs the Phase 1 addon (**not emitted by v1.1**, §14 D2) | billing stays off: readiness item `billing_addon` fails, alert (critical) |

**v1.1 — the messages.** `message` is a fixed English sentence per code: `Missing API credentials.`, `Invalid call
name.`, `Invalid API credentials.`, `This API client is suspended.`, `Invalid environment. Use 'test' or 'production'.`,
`Production access is not enabled for this client.`, `This IP address is not allowed for this client.`, `data must be an
object.`, `Unknown call name.`, `idempotency_key is required and must be a string of 1 to 128 characters.`, `This
idempotency_key was already used with different parameters.`, `An identical request is still being processed. Please
retry in a few seconds.`, `Invalid request.`, `Internal server error.`, `OTP delivery is not installed on this server.`,
`This call is not available on this server yet.`; `invalid_field` carries the field's own message (§9, §10). ECMS never
branches on a message.

**v1.1 — the Phase 2 codes** (`ODOO_BILLING_ERRORS`; how ECMS treats each = `ODOO_ERROR_ACTIONS`, §15). Error envelopes
in a dry run carry `dry_run: true` like the successes.

| `code` | `error` | `message` | When (exact triggers) | ECMS (`ODOO_ERROR_ACTIONS`) |
|---|---|---|---|---|
| 503 | `environment_not_configured` | `The environment is not configured on this server.` | the environment's journal or tax is missing or not a 14 % sales tax included in the price (run «Setup»); **also `create_invoice` when the computed total differs from `price_gross`** (nothing is booked) | `pause`: billing calls stop, critical alert; the op stays pending and is resent with the same key once ping is healthy |
| 404 | `customer_not_found` | `Customer not found.` | `create_invoice` with an unknown `customer_ref` (or one of another API client) | `retry`: upsert the customer first, then resend the same key |
| 409 | `customer_ref_conflict` | `This ecms_ref belongs to another API client.` | `upsert_customer` | `pause`: two deployments share `ECMS_INSTANCE_ID`; critical alert |
| 404 | `product_not_found` | `Product not found.` | `create_invoice` with a `product_code` that has no product in the environment's company | `retry`: upsert the product first, then resend the same key |
| 404 | `invoice_not_found` | `Invoice not found.` | an unknown `ecms_invoice_ref` **for this client and environment** (always in a dry run) | `pull`: a pending invoice resends `create_invoice`; an open one is a reconciliation mismatch (`missing_in_odoo`) |
| 400 | `invalid_return_url` | `return_url does not match the allowed pattern.` | `create_invoice` | `fail`: the invoice is `failed`; critical alert (the client's Return URL Pattern) |
| 409 | `invoice_ref_conflict` | `This ecms_invoice_ref already exists with different data.` | `create_invoice`: the ref exists for another client, environment **or customer**, or with another `price_gross` | `fail`: the invoice is `failed`; critical alert; the ref is never reused |
| 409 | `invoice_paid` | `The invoice is already paid.` | `cancel_invoice` (paid, **in payment, or partially paid with money received**), `refresh_pay_link` and `cancel_pending_reference` (paid or in payment) | `pull`: apply the pulled state |
| 409 | `payment_pending` | `A payment is pending on this invoice.` | `cancel_invoice` while an online transaction is pending or authorized | `pull`: cancel and credit are refused while a payment is pending; retried after the reference expires or is cancelled |
| 409 | `invoice_cancelled` | `The invoice is cancelled.` | `refresh_pay_link` on a cancelled **or fully credited (reversed)** invoice | `pull` |
| 409 | `invoice_not_posted` | `The invoice is not posted.` | `credit_invoice` on a draft or cancelled invoice | `pull` |
| 409 | `no_pending_reference` | `There is no pending payment reference on this invoice.` | `cancel_pending_reference` (always in a dry run) | `pull`: clears `pending_reference` |
| 400 | `invalid_amount` | `amount must be positive and at most the invoice total.` | `credit_invoice`: `amount` not a positive number with at most 2 decimals, more than what is not credited yet, **or nothing left to credit** | `fail` (the admin's input: 422 to the console) |
| 502 | `provider_error` | `The payment provider refused the operation.` | `cancel_pending_reference`: Fawry refused **and** its status says the order is still open or paid | `retry`: the same key later; pull meanwhile |
| 404 | `template_not_found` | `Notification template not found.` | `send_notification`: no active «ECMS Notification Template» with that code | `unavailable`: that reminder stays in-app only; alert (warning) |

## 5. Idempotency

- Every **write** (`send_otp`; Phase 2: `upsert_customer`, `upsert_product`, `create_invoice`,
  `cancel_pending_reference`, `cancel_invoice`, `credit_invoice`, `send_notification`) carries
  `data.idempotency_key`: 1–128 characters, unique per API client (not per callname). Reads take none.
- The params hash covers `{callname, environment, data without idempotency_key}`; for `send_otp` it also leaves out
  `code` and `sms_text`, so it never covers the code. ECMS never computes it.

| Same key and … | Answer |
|---|---|
| same params hash, the first call succeeded | the first call's reply with `replayed: true`; **nothing runs again** |
| different params hash (other data, callname or environment) | `409 idempotency_key_conflict` |
| the first call still running | the second waits for it, then gets its reply |
| the first call ended with an error envelope or crashed | the call runs again under the same key (an error envelope leaves no write behind) |

- Keys are kept 30 days. ECMS persists the intent and its key **before** the call (the `lms-worker.ts` pattern) and
  resends an in-doubt call with the same key; it never holds a database transaction across the HTTP call.
- **`send_otp` key = `otp:<challengeId>:<send_count>`** (`otpSendKey()`; `^otp:[A-Za-z0-9_-]{1,100}:[0-9]{1,6}$`):
  every resend increments `send_count`, so it is a new operation that **really sends**; a network retry of the same
  send is deduplicated. Odoo stores no request or response body for it.
- **v1.1 — natural keys** (each serialized with `pg_advisory_xact_lock(hashtext(…))` and backed by a unique index):
  `create_invoice` locks `ecms_invoice_ref`: a second `create_invoice` with **another** key but the same ref returns the
  existing move (`created: false`) when the client, the environment, the customer (`customer_ref`) and `price_gross`
  **all** match, else `409 invoice_ref_conflict`; `upsert_customer` locks `ecms_ref` (unique on `res.partner`);
  `upsert_product` locks the code per company; `cancel_pending_reference`, `cancel_invoice` and `credit_invoice` lock
  the invoice and rewrite its row first, so two writers of one invoice never both act on a stale view (the second is
  retried by Odoo on a fresh snapshot, then answers from the new state). A twin that committed while a call waited is
  refused by the unique index and the request is retried the same way: never a duplicate, never an error.
- **v1.1 — calls that act outside Odoo** (`send_otp`, `send_notification`, `cancel_pending_reference`) commit their
  outcome right after acting: a retry of the request (by ECMS, or by Odoo after a serialization failure later in the
  same request) replays it instead of sending or calling the provider again. Only a crash between the action and that
  commit leaves no trace, and the next retry then acts again.
- **v1.1 — replays of a redacted reply.** The ledger keeps the reply redacted (masked phones, `access_token=***`); a
  redacted reply is served as a replay only when the redaction changed nothing, otherwise it is rebuilt from the
  database (`create_invoice`: the move, read again by `ecms_invoice_ref`, so a replay carries a **working** `pay_url`)
  or the call runs again on its natural key.

## 6. Environments

| `environment` | Odoo client configuration | Effect |
|---|---|---|
| `production` | production opt-in (else `403 production_disabled`) | the real company, journal and tax; live providers; real OTP delivery |
| `test` | a sandbox company ("ECMS Sandbox") | its own journal, tax and Fawry staging or `payment_demo`; the live books and VAT stay untouched; real OTP delivery |
| `test` | **no** sandbox company | **dry run** (`dry_run: true`): validated, answered from fixtures, nothing written or sent |

- ECMS: `ODOO_ENV` (`test` | `production`) is the environment of every call. Local development and CI use `test`
  (`finance199`, http 8018). In a production deployment with `ODOO_ENV=test`, invoices are issued only for
  `platform_settings.billing.testTenantIds` (§3.6 of the design).
- A state pulled from Odoo is applied only when its `environment` equals the current one.
- **v1.1 — the dry run of the Phase 2 calls:** writes are validated and answered with the fixtures of §10, invoice reads
  answer `404 invoice_not_found` (nothing is stored), `list_events` has no events. The audit log and the idempotency
  ledger are still written, so idempotency behaves exactly as elsewhere.
- **v1.1 — switching `ODOO_ENV`:** at boot, when `billing_cursor.environment` differs from `ODOO_ENV`, ECMS cancels every
  `pending` / `open` invoice of the old environment locally (`cancel_reason = 'env_switch'`, an event, an `ops_alert`),
  resets the `list_events` cursor and never blocks issuing in the new environment (B1 `env-switch.ts`).

## 7. Wire conventions

- Amounts: JSON numbers in the currency precision (EGP, 2 decimals), always with `currency`; unknown money is `null`.
- Dates `"YYYY-MM-DD"`; date-times ISO 8601 UTC with `Z`.
- Phones E.164 (`+201012345678`); languages `"ar"` | `"en"`; localized texts `{"ar": "…", "en": "…"}`.
- Odoo ids are integers of the environment's database (`0` in a dry run).
- **v1.1:** invoice references are lowercase UUIDs; money in requests (`price_gross`, `amount`) has at most 2 decimals;
  the API answers in the `en_US` context whatever `Accept-Language` says.

## 8. `ping` (Phase 1, read)

Readiness of the environment the call targets: the admin «اختبار الاتصال» checklist, and the billing gate (billing
stays blocked until `portal_payment_enabled` is true and a ping succeeded within 24 h).

Request `data`: `{}`. Response `data`:

```json
{
  "environment": "production",
  "company": {"id": 1, "name": "Mediafish", "vat": "100200300"},
  "currency": "EGP",
  "journal_ok": true,
  "journal": {"id": 31, "name": "اشتراكات ECMS", "code": "ECMS"},
  "tax": {"id": 55, "name": "VAT 14% (incl.)", "amount": 14.0, "price_include": true},
  "tax_ok": true,
  "outstanding_account_ok": true,
  "portal_payment_enabled": true,
  "providers": [{"code": "fawry", "name": "Fawry", "state": "enabled"}],
  "otp": {"installed": true, "sms": true, "whatsapp_ar": true, "whatsapp_en": true},
  "schema_version": "1.0",
  "server_time": "2026-10-08T10:15:30Z"
}
```

| Field | Meaning |
|---|---|
| `company` | `{id, name, vat}` of the environment's company (`vat` null when unset) |
| `currency` | the company currency |
| `journal_ok` / `journal` | the environment's sales journal is set and active / `{id, name, code}` or null |
| `tax` / `tax_ok` | the environment's tax `{id, name, amount, price_include}` or null / an active 14 % sales tax **included in the price** |
| `outstanding_account_ok` | every enabled / test provider's payment method carries an outstanding-receipts account (the Odoo 19 reconciliation pitfall, `mf_mobile_app_cart/models/cart.py:845-905`) |
| `portal_payment_enabled` | `ir.config_parameter` `account_payment.enable_portal_payment` |
| `providers` | the client's providers of that company: `{code, name, state}`, `state` ∈ `disabled` \| `enabled` \| `test` |
| `otp` | `installed`: the OTP bridge is installed; `sms`: a usable SMS provider; `whatsapp_ar` / `whatsapp_en`: an approved, usable authentication template for that language on an active account **without** debug logging. All channels `false` in a dry run |
| `server_time` | Odoo's clock (callbacks are signed with it; ECMS allows ±300 s) |

Dry-run fixture (`test` without a sandbox company): `company {id: 0, name: "ECMS Dry Run", vat: null}`, `currency
"EGP"`, `journal_ok`/`tax_ok`/`outstanding_account_ok`/`portal_payment_enabled` true, `journal {id: 0, name:
"اشتراكات ECMS", code: "ECMS"}`, `tax {id: 0, name: "VAT 14% (incl.)", amount: 14.0, price_include: true}`, `providers
[{code: "demo", name: "Demo", state: "test"}]`, `otp {installed: <real>, sms/whatsapp_*: false}`.

ECMS maps it to `OdooPingResult` (camelCase, plus `ok`, `error`, `dryRun`, `clockSkewSec`, `billingReady`,
`checkedAt`); `billingReady = odooBillingReady()` = ok ∧ journal_ok ∧ tax_ok ∧ outstanding_account_ok ∧
portal_payment_enabled; **v1.1 (§14 D4): for `environment: "production"` also at least one provider and every
`providers[].state === "enabled"`** (a `test` provider of the production company would accept sandbox payments).

## 9. `send_otp` (Phase 1, write; needs `mf_ecms_billing_otp`)

ECMS generates the code (`crypto.randomInt(0, 1e6)`, 6 digits), keeps only its HMAC and verifies it locally. Odoo only
**delivers** it, synchronously, through the client's OTP app (`mf.mobile_app` + `mf_mobile_app_otp`). **The code is
never persisted, hashed into storage or logged** on either side; Odoo's only record is `mf.ecms.otp.delivery`
(masked phone `+2010****5678`, channel, status, reason, WhatsApp message id). It never creates `mf.lms.messages`.

Request `data`:

| Field | Required | Rule |
|---|---|---|
| `idempotency_key` | yes | `otp:<challengeId>:<send_count>` (§5) |
| `phone_e164` | yes | `^\+[1-9][0-9]{7,14}$` |
| `code` | yes | a **string** of 4–8 digits (a JSON number is refused: leading zeros) |
| `lang` | yes | `ar` \| `en` |
| `purpose` | yes | `^[a-z][a-z0-9_]{0,31}$`: ECMS sends `signup`, `find_center`, `portal_login` (`OTP_PURPOSES`) and `admin_test` («إرسال رمز تجريبي») |
| `brand` | no | ≤ 64 characters (fallback SMS text and the audit row) |
| `sms_text` | no | ≤ 640 characters and **contains the code**: the exact SMS body (`platform_settings.otp.smsTemplate` rendered). Absent → Odoo's fixed bilingual fallback |
| `prefer` | no | `sms_first` (default) \| `whatsapp_first` \| `whatsapp_only` (`OTP_PREFER`): signup sends `sms_first`, its resends `whatsapp_only`; the portal `whatsapp_first` |
| `is_resend` | no | boolean, default false (recorded only) |

Validation failures: `400 invalid_field` with `data.field` (a missing or over-long key is `400
missing_idempotency_key`); an invalid request claims no key.

Response `data` — always `200` once validated, even when nothing could be delivered:

```json
{"sent": true, "channel": "sms", "reason_code": null}
```

| Field | Meaning |
|---|---|
| `sent` | a channel accepted the message |
| `channel` | `"sms"` \| `"whatsapp"` \| null |
| `reason_code` | why the **first** channel tried did not deliver (null when it did; also set when a later channel delivered): `dry_run`, `otp_app_not_configured`, `sms_not_configured`, `sms_failed`, `whatsapp_not_configured`, `whatsapp_debug_logging`, `whatsapp_template_unusable`, `whatsapp_failed` (`ODOO_OTP_REASONS`) |

ECMS: `sent: false` → `otp_delivery_failed` for the user (the challenge stays, «إعادة الإرسال» after the cooldown) and
an `otp_failure_rate` alert when failures pile up; `501 otp_not_installed`, `401`/`403` → OTP delivery is treated as
off (signup falls back to `assisted`, `otp_not_configured`) and an alert is raised. The client never logs `code`,
`sms_text` or the full phone.


---

## 10. Phase 2 callnames (v1.1, implemented by O2)

### 10.0 Common rules

- Writes (`upsert_customer`, `upsert_product`, `create_invoice`, `cancel_pending_reference`, `cancel_invoice`,
  `credit_invoice`, `send_notification`) take `idempotency_key` (§5). Every write **validates the shape of its input
  before claiming the key** (an invalid request leaves no ledger row) and answers `400 invalid_field` with
  `data.field`; checks against the stored state (unknown invoice, nothing left to credit…) run under the key and leave a
  `failed` ledger row, so the **same key may be resent**.
- Reads (`get_config`, `get_invoice`, `get_invoices`, `list_events`, `refresh_pay_link`) take no key.
- **Client scoping.** Every customer, invoice and event call only sees the documents of the **calling API client** and of
  the **call's environment** (Odoo records the client on what it creates: `res.partner.ecms_client_id`,
  `account.move.ecms_client_id`). An invoice of another client or of the other environment is `404 invoice_not_found`;
  events are per client and environment.
- **Environment.** `production` books into the client's company, journal and tax; `test` into the sandbox company's (§6).
  A missing journal or tax → `503 environment_not_configured`.
- **Dry run** (`test` without a sandbox company): writes are validated and answered with the fixtures given per call,
  invoice reads answer `404 invoice_not_found` (nothing is stored), `list_events` answers no events; every envelope —
  errors included — carries `dry_run: true`.
- **Invoice references** (`ecms_invoice_ref`, `refs[]`) are **lowercase** UUIDs
  (`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, `SAAS_INVOICE_REF_RE`), else `400 invalid_field`.
  ECMS uses `billing_invoices.ref` (a PostgreSQL uuid, printed lowercase) as the ref; the table's `id` is the engine's
  integer key (like `signups.id` / `public_id`).
- `lang` is `ar` or `en` (`ar_EG`, `en-US`… are accepted and reduced).
- The API runs in the `en_US` context whatever `Accept-Language` the caller sends: `message` is always the fixed English
  sentence.

### 10.1 `get_config` (read)

Request `data`: `{}`. Response `data` (`OdooGetConfigData`):

```json
{
  "environment": "production",
  "company": {"id": 1, "name": "Mediafish", "vat": "100200300"},
  "currency": "EGP",
  "journal": {"id": 31, "name": "اشتراكات ECMS", "code": "ECMS"},
  "tax": {"id": 55, "name": "VAT 14% (incl.)", "amount": 14.0, "price_include": true},
  "pay_page_base_url": "https://erp.example.com/ecms/pay/",
  "portal_payment_enabled": true,
  "payment_methods": [
    {"code": "card", "provider": "fawry", "provider_state": "enabled"},
    {"code": "pay_at_fawry", "provider": "fawry", "provider_state": "enabled"},
    {"code": "wallet", "provider": "fawry", "provider_state": "enabled"},
    {"code": "myfawry", "provider": "fawry", "provider_state": "enabled"}
  ]
}
```

- `journal` / `tax`: `null` when not configured (no `_ok` flags here: `ping` reports readiness).
- `pay_page_base_url`: `<odoo>/ecms/pay/`, or `<odoo>/my/invoices/` when the client uses the standard portal page (§12).
- `payment_methods`: one entry per ECMS method code of each of the client's providers of the environment's company in
  state `enabled` or `test` (active payment methods only), providers by id, codes in this order: `card`,
  `pay_at_fawry`, `wallet`, `myfawry`, `bank`, `manual`, `other` (= `SAAS_PAYMENT_METHODS`, `billing_payments.method`).
  Odoo `payment.method` codes map as: `card` → `card`, `kiosk` → `pay_at_fawry`, `mobile_wallet_eg` and its brands
  (Vodafone Cash…) → `wallet`, `my_fawry` → `myfawry`, `demo` (payment_demo) → `card`; a `custom` (wire transfer)
  provider → `bank`; anything else → `other`.
- Dry run: `company`, `currency`, `journal`, `tax`, `portal_payment_enabled` from the `ping` fixture (§8), plus
  `"environment": "test"`, `"pay_page_base_url": null` and
  `"payment_methods": [{"code": "card", "provider": "demo", "provider_state": "test"}]`.
- An Odoo without the Phase 2 addon answers `404 unknown_call_name` (older than v1) or `501 not_implemented` (the Phase 1
  addon): ECMS's readiness checklist reports «billing addon missing» and billing stays off (§14 D1, D2).

### 10.2 `upsert_customer` (write)

Request `data` (`OdooUpsertCustomerRequest`):

```json
{
  "idempotency_key": "ecms-test-upsert_customer-42-9c1e5b7a2f10",
  "ecms_ref": "ecms:dev-mo:test:42",
  "name": "مركز النور التعليمي",
  "name_en": "Al Nour Learning Center",
  "phone_e164": "+201012345678",
  "email": "owner@example.com",
  "vat": null,
  "national_id": null,
  "address": {"governorate": "القاهرة", "city": "مدينة نصر", "street": "15 شارع مكرم عبيد"},
  "lang": "ar"
}
```

Response `data` (`OdooUpsertCustomerData`): `{"partner_id": 812, "created": true}` (`created: false` when the partner
existed and was updated).

- `ecms_ref` = `ecms:<instance>:<env>:<tenantId>` (`saasEcmsRef()`), `^ecms:[a-z0-9-]{1,40}:(test|production):[0-9]{1,12}$`;
  its `<env>` must equal the call's `environment` (else `400 invalid_field`, field `ecms_ref`). **Globally unique** in
  Odoo (`res.partner.ecms_ref`, a unique index), so each environment has its own partner.
- Matching is on `ecms_ref` **only** — never on the phone or the email — so a center never merges with an LMS partner.
  An `ecms_ref` that belongs to another API client → `409 customer_ref_conflict` (two ECMS deployments sharing one
  `ECMS_INSTANCE_ID`). An archived partner is reactivated.
- New partner: a company-type contact without a company (shared by both environment companies), country Egypt, customer
  language = the installed Odoo language of `lang`.
- `name` (required, ≤ 128) and `phone_e164` (required, E.164) are written on every call. `name_en` (≤ 128), `email`
  (≤ 254), `vat` (≤ 32, the center's tax id; refused with `invalid_field` `vat` when Odoo's VAT check rejects it),
  `national_id` (≤ 32 letters, digits or dashes) and `address` are optional: **absent or `null` leaves the stored value
  unchanged** (so ECMS cannot clear a field through this call).
- `address`: an object with only the keys `governorate`, `city`, `street` (each a string ≤ 128 or null). `governorate`
  becomes the Egyptian state it names (English or Arabic name, or code), else it is kept as the second street line.
- `invalid_field` messages: `ecms_ref must look like ecms:<instance>:<environment>:<tenantId> and name the call's
  environment.`, `name must be a non-empty string of at most 128 characters.`, `name_en must be a string of at most 128
  characters.`, `phone_e164 must be a phone number in E.164 format, e.g. +201012345678.`, `email must be an email address
  of at most 254 characters.`, `vat must be a string of at most 32 characters.` / `vat is not a valid tax id.`,
  `national_id must be at most 32 letters, digits or dashes.`, `address must be an object with governorate, city and
  street strings of at most 128 characters.`, `lang must be 'ar' or 'en'.`
- Natural key: `ecms_ref` (advisory lock + the unique index): two concurrent upserts never create two partners.
- Dry run: `{"partner_id": 0, "created": true}`.
- ECMS: `billing_customers` (PK `(tenant_id, environment)`) keeps what was sent, `sync_hash` (of the sent fields) and the
  partner id; a changed hash is a new op key (§15).

### 10.3 `upsert_product` (write)

Request `data` (`OdooUpsertProductRequest`):

```json
{
  "idempotency_key": "ecms-test-upsert_product-ECMS-STD-M-1a2b3c4d5e6f",
  "code": "ECMS-STD-M",
  "name": {"ar": "اشتراك ECMS Pro الشهري", "en": "ECMS Pro monthly subscription"},
  "period": "month"
}
```

Response `data` (`OdooUpsertProductData`): `{"product_id": 77, "created": true}` (`product_id` = the `product.product` id).

- One service product **per environment company** and code (`ecms_product_code`, unique per company): sale only,
  customer taxes = the environment's tax (VAT 14 % included), `ecms_period`, list price 0 (the price comes with each
  `create_invoice`). An existing product is updated (and reactivated).
- `code` `^[A-Z0-9-]{1,32}$` (`SAAS_ODOO_PRODUCT_CODE_RE`; ECMS uses `plan_prices.odoo_product_code`, default `ECMS-STD-M`
  / `ECMS-STD-Y`); `name` needs both texts (≤ 128): English is the product name, Arabic its translation (when Arabic is
  installed); `period` ∈ `month`, `year`.
- `503 environment_not_configured` when the environment's tax is not usable (the journal is not needed).
- `invalid_field` messages: `code must be 1 to 32 uppercase letters, digits or dashes.`, `name must be {"ar": …, "en": …}
  with non-empty texts of at most 128 characters.`, `period must be 'month' or 'year'.`
- Natural key: (company, code).
- Dry run: `{"product_id": 0, "created": true}`.

### 10.4 `create_invoice` (write)

Request `data` (`OdooCreateInvoiceRequest`):

```json
{
  "idempotency_key": "ecms-test-create_invoice-7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11-1",
  "ecms_invoice_ref": "7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11",
  "customer_ref": "ecms:dev-mo:test:42",
  "product_code": "ECMS-STD-M",
  "description": {"ar": "اشتراك ECMS Pro من 2026-11-01 إلى 2026-11-30",
                  "en": "ECMS Pro subscription 2026-11-01 to 2026-11-30"},
  "price_gross": 1140.0,
  "period_start": "2026-11-01",
  "period_end": "2026-11-30",
  "invoice_date": "2026-10-25",
  "due_date": "2026-11-01",
  "return_url": "https://nour.ecms.tadreb.live/admin/subscription?inv=7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11",
  "lang": "ar",
  "send_email": false
}
```

Response `data` (`OdooCreateInvoiceData`):

```json
{
  "move_id": 1201,
  "name": "ECMS/2026/00017",
  "ecms_invoice_ref": "7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11",
  "state": "posted",
  "currency": "EGP",
  "amount_total": 1140.0,
  "amount_untaxed": 1000.0,
  "amount_tax": 140.0,
  "amount_residual": 1140.0,
  "payment_state": "not_paid",
  "pay_url": "https://erp.example.com/ecms/pay/1201?access_token=0f2c…",
  "created": true
}
```

- One customer invoice (`out_invoice`) in the environment's ECMS journal, for the partner of `customer_ref` **of the
  calling client**, one line: the environment company's product of `product_code`, `description[lang]` (or the other
  language when that one is empty), quantity 1, `price_unit = price_gross`, the VAT 14 % **included** tax (1140.00 →
  1000.00 + 140.00; 999.00 → 876.32 + 122.68), no payment terms (`due_date` is the due date). Posted with
  `action_post()` (a future `invoice_date` is posted too); the portal token is created (`_portal_ensure_token()`); the
  move stores `ecms_invoice_ref`, `ecms_period_start/end`, `ecms_return_url`, `ecms_environment` and `ecms_client_id`.
- **Amount check on both sides.** Odoo compares the computed `amount_total` with `price_gross` before posting and answers
  `503 environment_not_configured` (nothing booked) when they differ. ECMS asserts `amount_total == expected_gross`
  again: a mismatch raises a critical `ops_alert` (`billing_amount_mismatch`) and the invoice is never offered or applied.
- **Natural key.** `ecms_invoice_ref` is globally unique (`account.move.ecms_invoice_ref`). An existing ref of the same
  client, environment and customer with the same `price_gross` returns that move with `created: false` (even under
  another key); anything else → `409 invoice_ref_conflict`. A pay link is therefore never handed to another center.
- A **replay** (same key, same params) returns the first reply with `replayed: true` and a **valid** `pay_url` (the move
  is read again by `ecms_invoice_ref` and the link re-derived; the token is kept, so it is the same URL); every other
  field is the first answer's.
- `return_url`: an absolute http(s) URL of at most 2048 characters without whitespace or control characters (else `400
  invalid_field`) that matches the client's Return URL Pattern (default `^https://([a-z0-9-]+\.)?ecms\.tadreb\.live/`;
  matched from the **start** of the URL even if the pattern lacks its `^`, so `https://evil.example/?next=https://x.ecms.
  tadreb.live/` never passes; an empty pattern refuses everything) → else `400 invalid_return_url`. It is checked **again**
  when `/ecms/pay/return/<ref>` redirects (§12). ECMS sends `https://<center host>/admin/subscription?inv=<ref>`
  (development: `http://<slug>.ecms.localhost:4400/admin/subscription?inv=<ref>`).
- `pay_url` is `<odoo>/ecms/pay/<move_id>?access_token=<token>`, or `<odoo>/my/invoices/<move_id>?access_token=<token>`
  in portal-fallback mode. It is a **secret-bearing link**: ECMS stores it only in `billing_invoices.pay_url`, never in a
  log, an op's `result`, an event, an audit row or an engine model.
- Errors: `404 customer_not_found`, `404 product_not_found`, `409 invoice_ref_conflict`, `503
  environment_not_configured`, `400 invalid_field` / `invalid_return_url`.
- `invalid_field` messages: `ecms_invoice_ref must be a lowercase UUID.`, `customer_ref must look like
  ecms:<instance>:<environment>:<tenantId> and name the call's environment.`, `product_code must be 1 to 32 uppercase
  letters, digits or dashes.`, `lang must be 'ar' or 'en'.`, `description must be {"ar": …, "en": …} with a non-empty
  text of at most 512 characters.`, `price_gross must be a positive number with at most 2 decimals.` (and at most
  1,000,000,000), `<field> must be a date (YYYY-MM-DD).` for `period_start`, `period_end`, `invoice_date`, `due_date`,
  `period_end must not be before period_start.`, `due_date must not be before invoice_date.`, `return_url must be an
  absolute http(s) URL.`, `send_email must be a boolean.`
- `send_email: true` sends Odoo's invoice email (with its PDF) when the partner has an email — best effort: a failure is
  logged and never undoes the invoice. ECMS sends `false` (it sends its own notices) unless the owner asked for it.
- Dry run: amounts computed locally (`amount_untaxed = round(price_gross / 1.14, 2)`, `amount_tax = price_gross −
  amount_untaxed`), `move_id: 0`, `name: "DRYRUN/<first 8 chars of the ref>"`, `state: "posted"`, `currency: "EGP"`,
  `payment_state: "not_paid"`, `amount_residual = price_gross`, `pay_url: null`, `created: true`.

### 10.5 `get_invoice` / `get_invoices` (read)

`get_invoice` request `{"ecms_invoice_ref": "7d0f…"}` (`OdooInvoiceRefRequest`); response `data` is one **invoice
object** (`OdooInvoice`):

```json
{
  "ecms_invoice_ref": "7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11",
  "move_id": 1201,
  "name": "ECMS/2026/00017",
  "environment": "production",
  "state": "posted",
  "payment_state": "paid",
  "currency": "EGP",
  "amount_total": 1140.0,
  "amount_untaxed": 1000.0,
  "amount_tax": 140.0,
  "amount_residual": 0.0,
  "overpaid_amount": 0.0,
  "invoice_date": "2026-10-25",
  "due_date": "2026-11-01",
  "period_start": "2026-11-01",
  "period_end": "2026-11-30",
  "payments": [
    {"ref": "PBNK1/2026/00031", "date": "2026-10-26", "amount": 1140.0, "method": "card", "provider_reference": "9990001234"}
  ],
  "pending_transactions": [],
  "credit_notes": [],
  "pdf_url": "https://erp.example.com/my/invoices/1201?access_token=0f2c…&report_type=pdf&download=true"
}
```

- `state` ∈ `draft`, `posted`, `cancel` (`ODOO_MOVE_STATES`); `payment_state` is Odoo's: `not_paid`, `in_payment`,
  `paid`, `partial`, `reversed` (fully credited), `blocked` (an accountant blocked it; treat as unpaid)
  (`ODOO_PAYMENT_STATES`). **ECMS applies a payment only on `paid` or `in_payment` of its current environment**
  (`ODOO_PAID_PAYMENT_STATES`; Enterprise's `accountant` keeps reconciled-but-unmatched payments `in_payment`).
- `payments`: what paid the invoice — reconciled payments (one entry per payment, with the reconciled amount), bank
  statement lines (`method: "bank"`), other reconciled entries (`method: "manual"`), and payments matched to the invoice
  without being reconciled (e.g. a double payment). `method` as in §10.1 (from the payment's transaction; `manual`
  without one); `provider_reference` = Fawry's own order number when known (`fawry_ref_number`), else the provider
  reference, else `null`. Credit notes are not payments. The same `ref` may appear on two invoices when one payment
  settled both (ECMS: `billing_payments` is unique per `(invoice_id, odoo_payment_ref)`).
- `pending_transactions`: every online transaction that blocks a new payment (state `pending` or `authorized`, provider
  not manual): `[{"method": "pay_at_fawry", "reference": "9876543210", "expires_at": "2026-10-28T10:15:30Z"}]`
  (`expires_at` from Fawry's expiry, `null` when unknown). While one exists Odoo refuses a new online payment (§10.8).
  ECMS keeps the last entry in `billing_invoices.pending_reference` `{method, reference, expires_at}` (null when empty).
- `credit_notes`: draft or posted credit notes reversing the invoice: `[{"move_id": 1250, "name": "RECMS/2026/00002",
  "amount_total": 1140.0, "state": "posted"}]` (`name` null while draft).
- `overpaid_amount`: money received (payments + applied credit notes) above the total; > 0 only after a double
  payment. Refunding it stays manual (ECMS: an `ops_alert` `billing_overpaid`).
- `pdf_url`: the portal PDF link (secret-bearing like `pay_url`).

`get_invoices` (1–100 refs, duplicates ignored; unknown refs, and refs of another client or of the other environment, are
listed in `missing`; both lists keep the request order):

```json
// request data (OdooGetInvoicesRequest)
{"refs": ["7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11", "aa11c2d3-0000-4000-8000-000000000009"]}
// response data (OdooGetInvoicesData)
{"invoices": [{"ecms_invoice_ref": "7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11", "move_id": 1201, "...": "the get_invoice object"}],
 "missing": ["aa11c2d3-0000-4000-8000-000000000009"]}
```

Not a list of 1–100 lowercase UUIDs → `400 invalid_field` (field `refs`, `refs must be a list of 1 to 100 lowercase
UUIDs.`). Dry run: `get_invoice` → `404 invoice_not_found`; `get_invoices` → `{"invoices": [], "missing": [<all refs>]}`.

**ECMS state mapping** (`saasInvoiceStateFromOdoo()`, the only one): `payment_state` `paid` | `in_payment` → `paid`;
else `state` `cancel` → `cancelled`; else `payment_state` `reversed` → `credited`; else (`not_paid`, `partial`,
`blocked`, a `draft` move) → `open`.

### 10.6 `list_events` (read)

The same feed as the callbacks (§11), kept 30 days; ECMS polls it every 5 minutes as the fallback.

Request (`OdooListEventsRequest`): `{"cursor": null, "limit": 100}` — `cursor`: `null` / absent (from the oldest retained
event) or the opaque string returned last time; `limit` 1–200, default 100.

Response `data` (`OdooListEventsData`):

```json
{
  "events": [
    {"event_id": "0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10", "type": "invoice.paid",
     "ecms_invoice_ref": "7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11", "occurred_at": "2026-10-26T09:01:12Z"}
  ],
  "next_cursor": "eyJpZCI6MTIzfQ",
  "has_more": false
}
```

- Events of the calling client and of the call's environment only, oldest first (by the outbox id).
- `next_cursor` is always returned: the cursor after the last event served, or the input cursor when there is nothing new
  (`null` stays `null`). ECMS stores it in `billing_cursor.list_events_cursor` and passes it next time. `has_more: true`
  → call again right away.
- An event is served once the transaction that wrote it began **at least 60 seconds ago**, and the page stops at the
  first younger one (outbox ids are allocated before their transaction commits, so a cursor must never move past an id
  that may still appear). A transaction running longer than that can still be overtaken; its callback and the nightly
  reconciliation cover it.
- A cursor older than the retention simply continues from the oldest retained event.
- `invalid_field`: `cursor must be null or a cursor returned by list_events.`, `limit must be an integer from 1 to 200.`
- Dry run: `{"events": [], "next_cursor": <the input cursor>, "has_more": false}`.
- ECMS: each event is deduped on `billing_events.event_id` (source `poll`) and enqueues one `pull_invoice` op, exactly
  like a callback.

### 10.7 `refresh_pay_link` (read)

Request `{"ecms_invoice_ref": "7d0f…"}` → `{"pay_url": "https://erp.example.com/ecms/pay/1201?access_token=…"}`
(`OdooRefreshPayLinkData`) — the same link as `create_invoice` (the token is kept). Errors: `404 invoice_not_found`,
`409 invoice_paid` (paid or in payment), `409 invoice_cancelled` (cancelled or fully credited). Dry run: `404
invoice_not_found`.

### 10.8 `cancel_pending_reference` (write)

Request `{"idempotency_key": "ecms-test-cancel_pending_reference-7d0f…-1", "ecms_invoice_ref": "7d0f…"}`. Cancels
**every** online transaction that blocks a new payment of the invoice (a Pay-at-Fawry reference, a wallet request, an
unfinished 3DS card payment…) so that a card payment becomes possible. Response `data`
(`OdooCancelPendingReferenceData`): `{"cancelled": true, "method": "pay_at_fawry", "reference": "9876543210"}` (of the
last one cancelled).

- A transaction with a Fawry order (`fawry_ref_number`; `mf_payment_fawry` is a soft dependency) is cancelled **at Fawry
  first** (`_fawry_cancel_charge`), only then locally. When Fawry refuses, its authoritative status is asked once
  (`_fawry_poll_status`; an inquiry that fails counts as the refusal): an order Fawry already cancelled or expired no
  longer blocks the invoice and counts as cancelled; a paid or still open order → `502 provider_error` and nothing is
  cancelled locally (ECMS retries with the same key; once the payment settles the answer becomes `409 invoice_paid`).
  A transaction without a remote order is cancelled locally.
- The call acts outside Odoo, so its outcome is committed at once (§5 v1.1 note).
- Errors: `404 invoice_not_found`, `409 no_pending_reference`, `409 invoice_paid`, `502 provider_error`.
- Dry run: `409 no_pending_reference`.
- The pay page's «إلغاء الرقم المرجعي والدفع بالبطاقة» button does the same for the payer (§12).
- ECMS: the part of the op key is the n-th cancellation of that invoice (a reference issued after a cancellation needs a
  new key: the first key's reply would be replayed).

### 10.9 `cancel_invoice` (write)

Request `{"idempotency_key": "ecms-test-cancel_invoice-7d0f…-1", "ecms_invoice_ref": "7d0f…", "reason": "plan_change"}`
(`OdooCancelInvoiceRequest`; `reason` optional, ≤ 128, written in the chatter; ECMS sends `billing_invoices.cancel_reason`).

- Paid, in payment, or partially paid **with money received** → `409 invoice_paid`; an online transaction pending or
  authorized → `409 payment_pending` (cancel it first, §10.8); unknown → `404 invoice_not_found`.
- Partially credited only (`partial` because of an earlier `credit_invoice`, no money received) → a credit note of what
  is left (never a reset to draft, which would unreconcile the posted credit note): the second shape below,
  `payment_state: "reversed"`.
- Otherwise, when the entry is not hash-locked (journal without inalterability hash, no hash on the entry) and was not
  sent to the tax authority (no cancel request needed, no ETA submission number) → `button_cancel` (Odoo resets the
  posted invoice to draft, then cancels it): `{"state": "cancel", "method": "cancelled", "credit_note": null}`.
- Else (or when Odoo refuses to reset it to draft) → a full credit note (`_reverse_moves(cancel=True)`, posted and
  reconciled): `{"state": "posted", "payment_state": "reversed", "method": "credit_note", "credit_note": {"move_id":
  1250, "name": "RECMS/2026/00002"}}`.
- Idempotent on the state as well: an invoice already cancelled answers the first shape, one already fully credited the
  second (with its last posted credit note).
- Response `data` = `OdooCancelInvoiceData` (one of the two shapes). Emits `invoice.cancelled` or `invoice.credited`.
- Dry run: the first shape.
- ECMS: `method: "cancelled"` → `billing_invoices.state = 'cancelled'`; `"credit_note"` → `'credited'` (the pulled state
  decides in the end, §10.5).

### 10.10 `credit_invoice` (write)

Request `{"idempotency_key": "ecms-test-credit_invoice-7d0f…-1", "ecms_invoice_ref": "7d0f…", "amount": 570.0,
"reason": "refund half"}` (`OdooCreditInvoiceRequest`; `amount` gross, optional; `reason` optional ≤ 128). Response
`data` (`OdooCreditInvoiceData`):

```json
{"credit_note": {"move_id": 1251, "name": "RECMS/2026/00003", "amount_total": 570.0, "state": "posted"},
 "invoice": {"payment_state": "partial", "amount_residual": 570.0}}
```

- A posted credit note of `amount` (default: everything **not credited yet**), with the invoice's tax (VAT included),
  reconciled with the invoice while the invoice is still open. On a paid invoice it stays an open customer credit:
  **refunding the money is a manual Odoo / Fawry action** (ECMS raises an `ops_alert` `billing_refund_manual`).
- `amount` must be a positive number with at most 2 decimals and at most what is not credited yet (earlier posted credit
  notes count) → else `400 invalid_amount`; nothing left to credit → `400 invalid_amount`. Draft or cancelled invoice →
  `409 invoice_not_posted`; unknown → `404 invoice_not_found`.
- Emits `invoice.credited`.
- Dry run: `{"credit_note": {"move_id": 0, "name": "DRYRUN/RECMS", "amount_total": <amount or null>, "state": "posted"},
  "invoice": {"payment_state": "not_paid", "amount_residual": null}}`.

### 10.11 `send_notification` (write, Phase 2b; needs `mf_ecms_billing_otp`)

Request (`OdooSendNotificationRequest`):

```json
{"idempotency_key": "ecms-production-send_notification-42.payment_due.2026-11-01-1", "phone_e164": "+201012345678",
 "template_code": "invoice_due", "lang": "ar",
 "params": {"center": "مركز النور", "amount": "1,140.00", "due_date": "2026-11-01"}, "prefer": "whatsapp_first"}
```

- `template_code` names an «ECMS Notification Template» (`mf.ecms.notification.template`, ECMS Pro › Configuration ›
  Notification Templates): its parameter names (in the order of the WhatsApp body variables `{{1}}`, `{{2}}`…), an
  approved WhatsApp **utility** template per language (Meta approval required) on the OTP app's WhatsApp account, and an
  SMS text per language with `{{name}}` placeholders. Unknown or archived code → `404 template_not_found`.
- `params`: an object of at most 20 entries; names `^[a-z][a-z0-9_]{0,31}$`; values strings or numbers of 1–200
  characters; **every** parameter of the template is required (`400 invalid_field` `params`); extra ones are ignored.
- `prefer` (optional): `whatsapp_first` (default), `sms_first`, `whatsapp_only` — the channel order, as for `send_otp`.
  WhatsApp is refused when the account has debug logging on, and the template is re-validated at send time (utility,
  approved, quality not red, same account).
- Response `data` (`OdooSendNotificationData`): `{"sent": true, "channel": "whatsapp", "reason_code": null}` — the
  semantics and `reason_code` values of `send_otp` (§9). Always `200` once validated.
- Delivered synchronously through the client's OTP app; the outcome is committed at once (§5 v1.1 note). The only record
  is an `mf.ecms.otp.delivery` row of kind `notification` (masked phone, template code, channel, status); `params` are
  never stored (masked in the audit log, left out of the ledger body).
- `invalid_field`: `phone_e164 must be a phone number in E.164 format, e.g. +201012345678.`, `template_code must be a
  short lowercase identifier, e.g. invoice_due.` (`^[a-z][a-z0-9_]{0,63}$`), `lang must be 'ar' or 'en'.`, `params must
  be an object of at most 20 parameters whose values are texts or numbers of 1 to 200 characters.` / `params must contain
  every parameter of the template.`, `prefer must be 'sms_first', 'whatsapp_first' or 'whatsapp_only'.`
- Without the bridge: `501 otp_not_installed`. Dry run: `{"sent": false, "channel": null, "reason_code": "dry_run"}`.

## 11. Callbacks Odoo → ECMS (v1.1)

A callback is a **doorbell**: it says *something happened to this invoice*; ECMS then pulls `get_invoice` and acts only
on the pulled state. Callbacks carry **no amounts and no states**. Each event belongs to the API client that issued the
invoice and is sent to **that client's Callback URL** (§14 D3), signed with that client's callback secret.

```
POST <client.callback_url>            production: https://ecms.tadreb.live/api/public/billing/odoo-events
Content-Type: application/json        development: http://127.0.0.1:<API port>/api/public/billing/odoo-events
X-ECMS-Event-Id: 0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10
X-ECMS-Timestamp: 1791454530
X-ECMS-Signature: v1=<hex>
```

Body (`OdooCallbackBody`; compact JSON, UTF-8, exactly the bytes that were signed):

```json
{"event_id":"0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10","type":"invoice.paid","occurred_at":"2026-10-08T10:15:30Z","environment":"test","data":{"ecms_invoice_ref":"7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11"}}
```

- `event_id`: a UUID, unique per event (the dedupe key); `occurred_at`: when the event was recorded (ISO 8601 UTC);
  `environment`: the invoice's.
- `X-ECMS-Timestamp`: Unix time in seconds (a decimal string) **at sending time** — every attempt is signed again with a
  fresh timestamp.
- `X-ECMS-Signature`: `v1=` + lowercase hex of `HMAC_SHA256(key, timestamp + "." + rawBody)`, where **`key` is the
  callback secret as text** (its UTF-8 bytes, i.e. the 64 hex characters as shown in Odoo — not hex-decoded),
  `timestamp` the header value and `rawBody` the exact request body bytes.
- **Worked example** (pinned in `apps/api/test/fakes/fake-odoo-server.spec.ts`): secret `test-callback-secret`,
  timestamp `1791454530`, the 198-byte body above → `X-ECMS-Signature:
  v1=44f68e73ccfeb8abc8068d26deff627fc8c23f5a0600f793d185adca634d1d18`.
- **Event types** (`ODOO_EVENT_TYPES`):

  | `type` | Emitted when |
  |---|---|
  | `invoice.paid` | the invoice becomes `paid` (Odoo `_invoice_paid_hook`: provider, manual and bank-reconciled payments alike, also `in_payment` → `paid`) |
  | `invoice.in_payment` | the invoice becomes `in_payment` (a payment not yet matched with the bank) |
  | `payment.pending` | a transaction on the invoice becomes pending (`payment.transaction._set_pending`): a Pay-at-Fawry reference was issued, a wallet request or a 3DS challenge started. The reference and expiry are never in the callback: ECMS reads them from `get_invoice` |
  | `invoice.cancelled` | the invoice is cancelled (`button_cancel`, `cancel_invoice`) |
  | `invoice.credited` | a credit note reversing the invoice is posted (`credit_invoice`, the credit note of `cancel_invoice`, or one made in Odoo) |

  Issuing an invoice is not an event (ECMS has the `create_invoice` reply). A 2-minute Odoo safety cron emits the events
  a hook missed, so **the same type can repeat for one invoice** (e.g. paid → unreconciled → paid): an event is a
  doorbell, never a state.
- **Delivery.** First POST within seconds (every new event wakes the sender cron, which also runs every minute). Any
  `2xx` marks it sent. Anything else — another status, a redirect (never followed), a network error, or no answer within
  15 s — is retried after 1 min, 5 min, 15 min, 1 h, 6 h and 24 h (`ODOO_CALLBACK_RETRY_SEC`; 7 attempts in about
  31.5 hours), then the event is **dead** (Odoo's «Callback Events» screen can «Send Again»; `list_events` still serves
  it). A client without a Callback URL or a callback secret counts as a failed attempt (`callback_not_configured`).
  **At-least-once delivery**: a crash right after a POST resends it, so ECMS dedupes on `event_id`.
- Events are kept 30 days and are also served by `list_events` (§10.6).

**The ECMS receiver** (`API.saas.odooEvents` = `POST /api/public/billing/odoo-events`; B1 implements the p2-0 skeleton
`apps/api/src/commerce/billing/odoo-events.controller.ts`):

- Any host, no tenant lookup: the path is in `isPublicPath()` (`core/tenancy/host.ts`), the controller is `@AnyHost()
  @Public()`. It reads the **raw body** (`req.rawBody`: `main.ts` creates the app with `rawBody: true`; every HTTP spec
  passes `{ rawBody: true }` to `createNestApplication()` itself) — never a re-serialized JSON.
- Order: the three headers present and the timestamp within **±300 s** of ECMS's clock (`ODOO_CALLBACK_SKEW_SEC`) → the
  constant-time HMAC check against `platform_secrets` `odoo.callback_secret` → the body parses as `OdooCallbackBody` and
  its `event_id` equals the header → insert into `billing_events` (source `callback`, `signature_ok`, `ON CONFLICT
  (event_id) DO NOTHING`) → enqueue one `pull_invoice` op (coalesced with a pending one) → **204**.
- Answers: `204` accepted, a duplicate included; `204` with outcome `env_mismatch` recorded when `environment` ≠
  `ODOO_ENV` (nothing is pulled; Odoo must not retry it); `400 invalid_body` for a body that does not parse; `401
  invalid_signature` for a missing / bad signature or a timestamp outside the window (a critical `ops_alert`
  `billing_callback_forged` after repeats; nothing is enqueued); `503 billing_unavailable` while no callback secret is
  stored (Odoo retries; polling covers the gap). Until B1 lands the skeleton answers `501 not_implemented`.
- **State changes only from a pulled `get_invoice` of the current environment**, applied exactly once (§15).

## 12. Pay page (v1.1, Odoo side)

`pay_url` opens a minimal bilingual, mobile-first page on Odoo (QWeb, `web.frontend_layout` without the portal or website
header and footer, styles inline and scoped, nothing added to the shared frontend bundle):

- **`GET /ecms/pay/<move_id>?access_token=<token>`** — `404` unless the token matches (constant time) the portal token of
  an invoice issued through `create_invoice`. Headers `Cache-Control: no-store`, `Referrer-Policy: no-referrer`,
  `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` (never
  framed: ECMS opens it as a top-level navigation, never in an iframe). It shows the ECMS Pro logo, «دفع اشتراك المركز»,
  the invoice number, the period, «الإجمالي شامل ضريبة القيمة المضافة 14%» (and the amount due when it differs), a PDF
  link, and by state:
  - **payable**: Odoo's **standard payment form** (`payment.form`, the values of account_payment's portal invoice page)
    limited to the providers that are both compatible with the invoice and in the client's Payment Providers;
    transaction route `/invoice/transaction/<move_id>` (with the page's access token), landing route
    `/ecms/pay/return/<ecms_invoice_ref>`;
  - **pending**: each pending reference with its method text («ادفع هذا الرقم المرجعي في أي منفذ من منافذ فوري.» for Pay
    at Fawry), the number, «صالح حتى» + the expiry in Cairo time, and «إلغاء الرقم المرجعي والدفع بالبطاقة» (`POST
    /ecms/pay/<move_id>/cancel_reference` with the CSRF token and the access token: the cancellation of §10.8, then `303`
    back to the page with `&reference=cancelled|failed|none` and a matching note);
  - **paid** (paid or in payment): «تم دفع الفاتورة.» and «العودة إلى ECMS Pro»;
  - **cancelled** (cancelled or fully credited): «تم إلغاء هذه الفاتورة.»;
  - **unavailable** (portal payment disabled, nothing due…): «لا يمكن دفع هذه الفاتورة عبر الإنترنت الآن.»
- **`GET /ecms/pay/return/<ecms_invoice_ref>`** — `302` to the invoice's stored `return_url`, **anchored and checked again**
  against the client's current Return URL Pattern (`404` when it no longer matches, for an unknown ref or one that is not
  a UUID). Every transaction of an ECMS invoice gets this landing route, whichever page started it (`/ecms/pay` or the
  standard `/my/invoices`), so the payer always comes back to ECMS (`?inv=<ref>`: the center page pulls at once).
- **Provider guard: only the client's providers settle an ECMS invoice.** A transaction on an ECMS invoice must use one
  of the API client's Payment Providers of the invoice's company (state `enabled` or `test`), whatever route creates it
  (the pay page, `/my/invoices`, a crafted `/invoice/transaction/<id>` call, the portal's overdue-invoices route or a
  payment link). Any other provider is refused (a `ValidationError` → JSON-RPC error; nothing is created). Refund
  transactions are not checked; plain (non-ECMS) invoices are not affected.
- **Portal fallback** (client option «Use the Standard Portal Pay Page»): `pay_url` becomes
  `/my/invoices/<move_id>?access_token=<token>` and `/ecms/pay/<move_id>` redirects there; the landing route still
  applies. **Spike O2-0** proved the branded page in Odoo 19 (the standard form renders and a Demo payment runs to
  `invoice.paid`), so the fallback is not needed.
- Paths (`ODOO_PAY_PATHS`): `/ecms/pay/`, `/ecms/pay/return/`, `/my/invoices/`.

## 13. The ECMS fake (`apps/api/test/fakes/fake-odoo-server.ts`; p2-0, then B1)

Built on Node built-ins like `test/lms/fake-lms-server.ts`, stateful, with the full §5 semantics (including one key per
`send_count`), every v1.1 callname, the dry-run fixtures, the §2 validation order and the exact §4 / §10 messages. Its
wire answers are typed with the `@ecms/shared` `Odoo*Data` types, so a contract change breaks its compilation.
`apps/api/test/fakes/fake-odoo-server.spec.ts` pins it (the worked HMAC example, the natural key, replays, the
`cancel_invoice` shapes, `list_events` paging, callbacks with duplicates / reordering / bad signatures).

| Control endpoint | Effect |
|---|---|
| `POST /__reset` | everything back to the start (calls, deliveries, keys, faults, env, clock, customers, products, invoices, events, callbacks) |
| `GET /__calls[?callname=]` | every call: `{at, callname, environment, data (code / sms_text / params redacted, pay links masked), code, error, replayed}` |
| `GET\|POST /__otp` | the OTP deliveries WITH their codes (the only place a code is readable) / record one made elsewhere (`OTP_DELIVERY=log`) |
| `GET /__notifications` | the `send_notification` deliveries (template, channel, params) |
| `POST /__faults {callname?, kind, times?, applied?, delayMs?}` | `kind`: `timeout`, `drop_response`, `http500`, `rpc_error`, `envelope`, `in_progress` (`409 request_in_progress`, never applied), `not_sent` (a `send_otp` / `send_notification` answered `200 sent: false`, reason `sms_failed`); `applied: true` runs the call first (Odoo acted, the answer is lost — the in-doubt path); `drop_response` always runs it |
| `POST /__clock {advanceSec}` | moves the fake clock (`server_time`, key expiry after 30 days, callback timestamps) |
| `GET\|POST /__env {…}` | v1 flags plus `callbackUrl`, `callbackSecret`, `providers: [{code, name, state}]`, `paymentMethods`, `portalFallback`, `returnUrlPattern` (default: `ecms.tadreb.live` and `ecms.localhost` with a port), `templates: {code: [required params]}` (null = every code), `amountDrift` (Odoo computes `amount_total = price_gross + amountDrift`: a misconfigured tax, answered `503 environment_not_configured` like Odoo), `hashLocked` (cancel_invoice credits), `foreignRefs` (refs of another API client: the `*_ref_conflict` answers), `phase2: false` (an Odoo on the Phase 1 addon: `501 not_implemented`) |
| `POST /__pay {ref, method?, amount?, inPayment?, providerReference?, settle?}` | the invoice becomes `paid` (or `partial` when `amount` < residual; `in_payment` when `inPayment`), with a payment entry; clears its pending transactions; emits `invoice.paid` / `invoice.in_payment`; `settle` turns `in_payment` into `paid`; a payment on a paid invoice is a double payment (`overpaid_amount`) |
| `POST /__pending {ref, method?, reference?, expiresAt?, refuse?}` | adds a `pending_transactions` entry and emits `payment.pending`; `refuse`: Fawry refuses to cancel it (`502 provider_error`) |
| `POST /__cancel {ref}` / `POST /__credit {ref, amount?}` | an accountant's action in Odoo: emits `invoice.cancelled` / `invoice.credited` |
| `POST /__callbacks {duplicate?, reorder?, badSignature?, delayMs?, hold?}` + `POST /__callbacks/flush` | callback delivery: each event is POSTed to `callbackUrl`, signed like Odoo (§11); `duplicate` sends each twice, `reorder` sends a held batch newest first, `badSignature` signs with a wrong key, `delayMs` waits, `hold` queues until `flush`. `GET /__callbacks` = the attempts `{eventId, type, status, at}` |
| `GET /__invoices` / `GET /__events` | the fake's invoices (refs, states, payments; no tokens) / its outbox, for assertions |
| `GET /__health` | `{ok: true}` |

The 60-second `list_events` visibility lag is an Odoo detail the fake skips (events are visible at once).

## 14. v1.1: decisions and the changes folded in

**Decisions (lead, p2-0):**

- **D1 — `schema_version` stays `"1.0"` on the wire.** v1.1 only adds callnames and response keys, which §3 allows in a
  minor version. ECMS detects a Phase 2 Odoo by the answer of `get_config` (200, versus `404 unknown_call_name` /
  `501 not_implemented`), which the readiness checklist calls; the fake and every fixture keep `"1.0"`.
- **D2 — `501 not_implemented` is not emitted by v1.1** (every Phase 2 callname is served). ECMS keeps handling it for an
  Odoo that still runs the Phase 1 addon: billing stays off, readiness item `billing_addon` fails, a critical alert.
- **D3 — the callback URL is per Odoo API client** (one client per ECMS deployment: production, staging, a developer's
  machine). Production sets `https://ecms.tadreb.live/api/public/billing/odoo-events`; the route answers on any host.
- **D4 — production readiness also requires every provider to be `enabled`.** Adopted from the addon's proposal:
  `odooBillingReady()` (`commerce.ts`) for `environment: 'production'` also requires `providers.length > 0` and every
  `ping.providers[].state === 'enabled'` (a `test` provider of the production company would accept sandbox payments,
  and Odoo does not refuse it). `test` keeps accepting `test` providers.
- **D5 — ECMS idempotency keys** (§15) carry the environment: Odoo keys are unique per API client across environments,
  and a key reused under the other environment would answer `409 idempotency_key_conflict`.

**Folded in from the addon's §14** (all additive or stricter; nothing of v1 changed):

- §4: the 15 Phase 2 codes with their exact messages and triggers (§4 «v1.1» table); error envelopes in a dry run carry
  `dry_run: true`.
- §5: the stricter natural key of `create_invoice` (client + environment + customer + price); natural keys of
  `upsert_customer` (`ecms_ref`) and `upsert_product` (company, code); the invoice writers serialized per invoice;
  `send_notification` and `cancel_pending_reference` commit their outcome at once (like `send_otp`).
- §10: every shape above: validation before claiming the key; lowercase UUID refs; `get_config`'s concrete shape and
  method mapping; `upsert_customer` / `upsert_product` replies `{…_id, created}`; `create_invoice` adds
  `ecms_invoice_ref`, `state`, `currency`, `created`, the anchored `return_url` (≤ 2048, re-checked at redirect), the
  portal link in fallback mode; `get_invoice`'s `amount_residual`, `move_id`, `name`, `currency`, amounts, dates,
  `credit_notes[]`, `payment_state: blocked`, the item shapes; `get_invoices` → `{invoices, missing}`; `list_events`'
  `has_more`, default limit 100, the echoed cursor, the 60 s lag, per client and environment; `refresh_pay_link`'s
  errors and stable link; `cancel_pending_reference` cancels every blocking transaction, Fawry first, reply `{cancelled,
  method, reference}`; `cancel_invoice`'s optional reason, two reply shapes, `invoice_paid` for in-payment / partial
  with money, the partial-credit rule, idempotent on the state; `credit_invoice`'s reply and default amount;
  `send_notification`'s `prefer`, template rules and `501 otp_not_installed`.
- §11: the five event types, the HMAC key = the secret's text, re-signing per attempt, any 2xx = delivered, redirects not
  followed, 15 s timeout, at-least-once delivery.
- New: the pay page routes and the provider guard (§12); the `en_US` API context (§10.0).

## 15. ECMS side of the contract (shared names, keys, storage)

- **Op keys** (`saasBillingOpKey(env, kind, subject, part)`; `ecms-<env>-<kind>-<subject>-<part>`, ≤ 128 characters,
  `SAAS_BILLING_OP_KEY_RE`; stored UNIQUE in `billing_ops.op_key` and sent as `idempotency_key` for the writes):

  | `kind` (`billing_ops.kind`) | `subject` | `part` |
  |---|---|---|
  | `upsert_customer` | the tenant id | the first 12 hex of `billing_customers.sync_hash` (same data → same key → replay) |
  | `upsert_product` | the product code | the first 12 hex of a hash of `{name, period}` |
  | `create_invoice` | the invoice ref (uuid) | `1` (a re-issue is a new invoice, never a new key) |
  | `cancel_pending_reference` | the invoice ref (uuid) | the n-th cancellation of that invoice |
  | `cancel_invoice` | the invoice ref (uuid) | `1` |
  | `credit_invoice` | the invoice ref (uuid) | the n-th credit of that invoice |
  | `send_notification` | `<tenantId>.<notification kind>.<Cairo date>` | `1` |
  | `pull_invoice` (a read: no key is sent) | the invoice ref (uuid) | a counter (one pending pull per invoice is coalesced) |

- **Storage** (platform migration `0005_odoo_billing.sql`, docs/CONTRACTS.md «Phase 2 step 0»): `billing_customers`
  (PK `(tenant_id, environment)`), `billing_invoices` (`ref` = `ecms_invoice_ref`, `id` = the engine's integer; `pay_url` / `pdf_url`
  secret-bearing),
  `billing_payments`, `billing_ops` (the outbox / intent store), `billing_events` (`event_id` UNIQUE), `billing_calls`
  (one row per call: never a phone, a code, params or a pay link), `billing_cursor` (singleton: environment, the
  `list_events` cursor, the last ping). `ecms_site_ro` reads none of them.
- **Applying a pull** (B1's `apply.ts`, the only writer of a pulled state): refused unless the invoice's environment is
  the current `ODOO_ENV` (and, for `test` in a production deployment, the tenant is in `billing.testTenantIds`);
  `UPDATE billing_invoices SET state = 'paid' … WHERE id = $1 AND state = 'open' AND environment = $env` applies once;
  `amount_total == expected_gross` is asserted; the subscription moves through the lifecycle seam
  (`commerce/billing/contracts.ts` `SubscriptionPaymentSink`, B3) with a monotonic `greatest()` period end.
- **Error handling** by code: `ODOO_ERROR_ACTIONS` (`pause` = stop billing calls and raise a critical alert, `retry` =
  transient: the same key later, `pull` = a state answer: pull `get_invoice` and act on it, `fail` = the op is `failed`
  and an alert is raised, `unavailable` = the feature is off on that Odoo).

---

# v1.2 — cart payments (§16–§22)

> Step 0 `C0` of `docs/CART-PAYMENTS-PLAN.md` (owner decisions 2026-10-20). Everything below is ADDITIVE: the v1 / v1.1
> callnames, codes, shapes and rules of §1–§15 are unchanged. Where §16–§22 and the plan differ, this file wins; the
> addon's `mf_ecms_billing_cart/doc/API.md` mirrors it word for word (O2).

## 16. What v1.2 adds, and its common rules

### 16.1 Scope

- **An order instead of an invoice before payment.** ECMS creates an Odoo **order** (`mf.ecms.billing.order`, addon
  `mf_ecms_billing_cart`) for a period; the owner pays it with a Fawry method **hosted in ECMS** (card · Pay at Fawry
  reference · mobile wallet R2P / QR · myFawry); only when Fawry confirms the money does Odoo create the tax invoice
  (the ECMS journal, VAT 14 % included, the ECMS `out_invoice` fields) and register the payment against it, in one
  step. **No invoice exists in Odoo before the payment.**
- **ECMS chooses the invoice ref.** `create_order` carries `ecms_invoice_ref`; the invoice Odoo creates at payment
  stores it as its `ecms_invoice_ref`, so `get_invoice(s)` (§10.5), the invoice events (§11) and the nightly invoice
  reconciliation work unchanged, and every order event carries an invoice ref (§21).
- **The card is entered in ECMS.** Its data travels browser → ECMS → `init_payment` → Fawry (tokenize + `CARD_TOKEN`
  charge with 3DS, `mf_payment_fawry` `server_side`) in ONE synchronous call and is never stored, logged, hashed into
  the idempotency ledger, queued or echoed on either side (§19.2, §22.3; `docs/PCI.md`).
- **`schema_version` stays `"1.0"`** (§14 D1): a v1.2 Odoo is detected by `get_config.cart` (§19.6); a v1.1 Odoo answers
  the v1.2 callnames `404 unknown_call_name`.

### 16.2 Common rules (in addition to §10.0)

- **Callnames:** writes `create_order`, `init_payment`, `reset_payment`, `cancel_order`, `delete_saved_card` (they take
  `idempotency_key`, §5); reads `get_order`, `get_orders`, `list_payment_methods`, `poll_payment` (a read with a side
  effect: it may re-query Fawry), `list_saved_cards`. (`ODOO_V12_CALLS`, `ODOO_V12_WRITE_CALLS`.)
- **Client and environment scoping** as §10.0: an order of another API client or of the other environment is
  `404 order_not_found`; saved cards are per customer (partner) and so per center and environment.
- **Order references** (`ecms_order_ref`, `ecms_invoice_ref`, `refs[]`) are lowercase UUIDs (`SAAS_INVOICE_REF_RE`), else
  `400 invalid_field`. `order_name` is ECMS's number `^ORD-\d{4}-\d{6,}$` (`saasOrderNumber()`; Odoo shows it).
- **Validation before the key** (§10.0): a write validates its shape first (`400 invalid_field` with `data.field`, an
  invalid request claims no key); checks against the stored state run under the key.
- **Two-phase writes that act outside Odoo** (`init_payment`, `reset_payment`, `cancel_order`): Odoo claims the key and
  creates the draft transaction (or marks the cancellation), **commits**, calls Fawry, then commits the outcome. A
  retry of the same key while the first call is still `processing` and less than 5 minutes old answers
  **`409 request_in_progress`** (reserved in v1.1, emitted from v1.2 on); after that, a retry answers a reply REBUILT from
  the transaction found by its attempt key (never a stored body: init_payment stores none, §19.2).
- **Dry run** (`test` without a sandbox company): `create_order` answers its fixture (§18.1), every other v1.2 call
  `404 order_not_found` (nothing is stored), `list_saved_cards` `{"saved_cards": []}`, `get_config.cart`
  `{"available": false, …}`. Every envelope carries `dry_run: true`.
- **ECMS timeouts** (`SAAS_ORDER_LIMITS`): `init_payment` 90 s (a new card: tokenize ≤ 30 s + charge ≤ 35 s, F8);
  `reset_payment` / `cancel_order` 75 s; `poll_payment` 30 s; the other reads 15 s, `create_order` 45 s (§1). Odoo must
  run with `limit_time_real` ≥ 120 s.
- **Order states** (`ODOO_ORDER_STATES`): `open` (created, no live attempt) → `pending` (a transaction is pending:
  a reference to pay, a wallet request, a 3DS challenge) → `paid` (the transaction is done AND the invoice exists and is
  paid / in payment); `cancelled` (by `cancel_order` or in Odoo); `expired` (past `expires_at` with no live attempt, the
  reconcile cron, §21.2). A failed attempt puts a `pending` order back to `open`. `paid`, `cancelled` and `expired` are
  final, except money arriving after a cancel / expiry: the order becomes `paid` with `paid_after_cancel: true`
  (ECMS never applies it, a human decides).

## 17. The order object (`OdooOrder`)

Every v1.2 answer carries the order as one object (under the key `order`, the `mf.payable` mixin's response key):

```json
{"ecms_order_ref": "6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11", "ecms_invoice_ref": "0a9e5b11-3b0e-4c38-9a51-2f7a1c0e7d0f",
 "order_id": 57, "name": "ORD-2026-000012", "environment": "production",
 "state": "pending", "currency": "EGP", "price_gross": 1140.0, "amount_untaxed": 1000.0, "amount_tax": 140.0,
 "period": "month", "period_start": "2026-11-01", "period_end": "2026-11-30", "due_date": "2026-11-01",
 "expires_at": "2027-01-30T21:59:59Z",
 "method": "pay_at_fawry", "attempts": 2,
 "attempt": {"attempt_key": "ecms-production-init_payment-6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11-2", "method": "pay_at_fawry",
             "state": "pending", "reference": "9876543210", "expires_at": "2026-10-22T10:00:00Z", "error": null,
             "card_saved_needs_cvv": false, "token_id": null, "booked": false, "started_at": "2026-10-20T10:00:00Z"},
 "paid_at": null, "paid_after_cancel": false, "booking_error": null, "invoice": null}
```

| Field | Meaning |
|---|---|
| `ecms_order_ref`, `ecms_invoice_ref` | ECMS's uuids (create_order); the invoice created at payment carries `ecms_invoice_ref` |
| `order_id` | the Odoo record id (`0` in a dry run) |
| `name` | ECMS's order number (`order_name` of create_order) |
| `state` | §16.2 |
| `price_gross`, `amount_untaxed`, `amount_tax` | from the snapshot tax's `compute_all(price_gross)` at create (1140.00 → 1000.00 + 140.00; 999.00 → 876.32 + 122.68) |
| `period`, `period_start`, `period_end`, `due_date` | as sent (Cairo dates) |
| `expires_at` | as sent: ECMS sends the end of the Cairo day of `due_date + 90` days (`SAAS_ORDER_LIMITS.orderExpiryDays`) |
| `method`, `attempts` | the method of the current / last attempt (`card`, `pay_at_fawry`, `wallet`, `myfawry`); attempts started so far |
| `attempt` | the CURRENT attempt (`OdooOrderAttempt`) or null before the first one |
| `attempt.attempt_key` | the init_payment `idempotency_key` that started it (ECMS: `ecms-<env>-init_payment-<order ref>-<n>`) |
| `attempt.state` | the transaction's state: `draft` (created, not yet answered by Fawry), `pending` (`authorized` folded in — also a card waiting on its 3DS page: after `redirect_3ds` the attempt AND the order are `pending`), `done`, `cancel`, `error` (`ODOO_ATTEMPT_STATES`). ECMS never relies on `draft` |
| `attempt.reference` | Fawry's reference number (Pay at Fawry, wallet, myFawry); null for a card |
| `attempt.expires_at` | the reference's expiry (ISO UTC), null when unknown or for a card |
| `attempt.error` | null, or one of `declined`, `card_rejected`, `three_ds_failed`, `card_saved_needs_cvv`, `expired`, `cancelled`, `provider_error`, `unknown` (`ODOO_PAYMENT_ATTEMPT_ERRORS`). **Fawry's own text never leaves Odoo** |
| `attempt.card_saved_needs_cvv` | F1: a new card went through 3DS at tokenization; the card is SAVED (`token_id`) but the charge needs the saved card + its CVV (a new init_payment) |
| `attempt.token_id` | the saved card (`payment.token`) the attempt used or saved |
| `attempt.booked` | the done transaction was booked (invoice + payment); false until Odoo's post-processing ran (F9; the core cron retries it) |
| `paid_at`, `paid_after_cancel` | when the order became paid; money arrived after it was cancelled / expired |
| `booking_error` | `amount_mismatch` or null — nothing else: `amount_mismatch` = the invoice Odoo built totals ≠ `price_gross` (booked anyway; ECMS alerts and never applies it). A booking that FAILED shows as `attempt.booked: false` (the order stays `pending`); Odoo's reconcile cron retries it (§21.2) |
| `invoice` | the v1.1 invoice object (§10.5, `OdooInvoice`) once Odoo created it at payment, else null |

**Never in the object:** card data, a wallet phone, the 3DS `redirect_url`, a QR image or a deep link (those are
answered once by init_payment / poll_payment, §19), Fawry's messages.

## 18. Order calls

### 18.1 `create_order` (write; ECMS sends it through its outbox)

Request `data` (`OdooCreateOrderRequest`):

```json
{"idempotency_key": "ecms-production-create_order-6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11-1",
 "ecms_order_ref": "6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11", "ecms_invoice_ref": "0a9e5b11-3b0e-4c38-9a51-2f7a1c0e7d0f",
 "order_name": "ORD-2026-000012", "customer_ref": "ecms:prod-1:production:42", "product_code": "ECMS-STD-M",
 "description": {"ar": "اشتراك ECMS Pro من 2026-11-01 إلى 2026-11-30", "en": "ECMS Pro subscription 2026-11-01 to 2026-11-30"},
 "price_gross": 1140.0, "period": "month", "period_start": "2026-11-01", "period_end": "2026-11-30", "due_date": "2026-11-01",
 "expires_at": "2027-01-30T21:59:59Z",
 "return_url": "https://nour.ecms.tadreb.live/admin/subscription/result/6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11", "lang": "ar"}
```

Response `data` (`OdooCreateOrderData`): `{"order": <§17, state "open", attempt null>, "created": true}`.

- **Natural key** (advisory lock on `ecms_order_ref`, unique `(client_id, ecms_order_ref)`): a repeat with ANOTHER key but
  the same ref, client, environment, customer, `price_gross` and period answers the existing order with
  `created: false`; anything else → `409 order_ref_conflict`. `ecms_invoice_ref` must be unused (an order or an
  invoice of any client may not hold it) → else `409 invoice_ref_conflict`.
- **One open order per customer and environment:** another `open` / `pending` order of the same partner →
  `409 order_open` with `data: {"ecms_order_ref": "<the open one>"}` (ECMS pulls it).
- Snapshot at create: the product of `product_code` in the environment's company, its tax (the environment's ECMS tax,
  VAT 14 % included), `compute_all(price_gross)`. **`503 environment_not_configured`** when the tax is not usable
  (`_tax_ok`) or `compute_all(price_gross).total_included ≠ price_gross` (nothing is stored).
- `return_url`: the rules of §10.4 (absolute http(s), ≤ 2048, anchored to the client's Return URL Pattern) → else
  `400 invalid_field` / `400 invalid_return_url`; checked **again** when the Fawry return redirects (§22.1). ECMS sends
  its result page `https://<center host>/admin/subscription/result/<order ref>` (development:
  `http://<slug>.ecms.localhost:<web port>/admin/subscription/result/<order ref>`).
- `expires_at`: ISO 8601 UTC, after `due_date`.
- Errors: `404 customer_not_found`, `404 product_not_found`, `409 order_ref_conflict`, `409 invoice_ref_conflict`,
  `409 order_open`, `400 invalid_return_url`, `400 invalid_field`, `503 environment_not_configured`.
- `invalid_field` messages: `ecms_order_ref must be a lowercase UUID.`, `ecms_invoice_ref must be a lowercase UUID.`,
  `order_name must look like ORD-<year>-<6 digits>.`, `customer_ref must look like ecms:<instance>:<environment>:<tenantId>
  and name the call's environment.`, `product_code must be 1 to 32 uppercase letters, digits or dashes.`,
  `description must be {"ar": …, "en": …} with a non-empty text of at most 512 characters.`, `price_gross must be a
  positive number with at most 2 decimals.`, `period must be 'month' or 'year'.`, `<field> must be a date (YYYY-MM-DD).`,
  `period_end must not be before period_start.`, `expires_at must be an ISO 8601 UTC date-time after due_date.`,
  `return_url must be an absolute http(s) URL.`, `lang must be 'ar' or 'en'.`
- **Dry run:** `{"order": {…the request's refs, name, period, dates, "order_id": 0, "environment": "test", "state": "open",
  "currency": "EGP", "price_gross": <p>, "amount_untaxed": round(p / 1.14, 2), "amount_tax": p − untaxed, "method": null,
  "attempts": 0, "attempt": null, "paid_at": null, "paid_after_cancel": false, "booking_error": null, "invoice": null},
  "created": true}`.

### 18.2 `get_order` / `get_orders` (read)

`get_order` request `{"ecms_order_ref": "6f1c…"}` (`OdooOrderRefRequest`) → `{"order": <§17>}` (`OdooGetOrderData`);
unknown (or another client's / environment's) → `404 order_not_found`.

`get_orders` request `{"refs": ["6f1c…", "aa11…"]}` (1–100 lowercase UUIDs, duplicates ignored; else `400 invalid_field`
field `refs`, `refs must be a list of 1 to 100 lowercase UUIDs.`) → `{"orders": [<§17>…], "missing": ["aa11…"]}`
(`OdooGetOrdersData`; both lists in request order). Neither re-queries Fawry (that is `poll_payment`).

### 18.3 `cancel_order` (write; ECMS sends it through its outbox; acts outside Odoo)

Request `{"idempotency_key": "ecms-production-cancel_order-6f1c…-1", "ecms_order_ref": "6f1c…", "reason": "lock"}`
(`OdooCancelOrderRequest`; `reason` ≤ 128, a `SaasOrderCancelReason`, written in the chatter) →
`{"outcome": "cancelled" | "paid_not_cancelled" | "already_cancelled", "order": <§17>}` (`OdooCancelOrderData`).

1. A **forced poll** of the current transaction (Fawry's status); paid → `paid_not_cancelled` (the order is `paid`). An
   order that is ALREADY paid at call time also answers `paid_not_cancelled` with the paid order — never a 409. ECMS
   applies the paid order either way.
2. A live transaction with a Fawry reference → `_fawry_cancel_charge()`, then a poll again. Fawry refused and the order
   is still payable at Fawry → **`502 provider_error`, nothing is cancelled locally** (ECMS retries with the same key).
3. A card attempt (no reference) is cancelled locally after the forced poll.
4. The order becomes `cancelled` (`order.cancelled`). An order already `cancelled` / `expired` → `already_cancelled`.

Errors: `404 order_not_found`, `502 provider_error`, `409 request_in_progress` (§16.2). Dry run: `404 order_not_found`.

### 18.4 `reset_payment` (write; ECMS sends it through its outbox and runs it at once; acts outside Odoo)

«البدء من جديد» on a live attempt. Request `{"idempotency_key": "ecms-production-reset_payment-6f1c…-<n>",
"ecms_order_ref": "6f1c…"}` (`n` = the n-th reset of the order) → `{"outcome": "reset" | "paid_not_reset" |
"nothing_to_reset", "order": <§17>}` (`OdooResetPaymentData`). The steps 1–3 of §18.3, then the order goes back to
`open` (`order.failed` with `attempt.error: "cancelled"`); no live attempt → `nothing_to_reset`. **An order already
paid at call time → `409 order_paid`; one the forced poll finds paid → `outcome: "paid_not_reset"`** (ECMS applies the
paid order in both cases: the 409 is a `pull`). Errors as §18.3 plus `409 order_paid` and `409 order_closed`
(cancelled / expired). Dry run: `404 order_not_found`.

## 19. Payment calls

### 19.1 `list_payment_methods` (read)

Request `{"ecms_order_ref": "6f1c…"}` → `OdooListPaymentMethodsData`, the methods this order may be paid with (the
client's `cart_method_ids` whose provider is of the order's company and `enabled` — or `test` outside production —, in
the order `card`, `pay_at_fawry`, `wallet`, `myfawry`):

```json
{"methods": [{"code": "card", "rail": "creditcard", "provider": "fawry", "provider_state": "enabled", "mode": "server_side", "saved_cards": true},
             {"code": "pay_at_fawry", "reference_hours": 48},
             {"code": "wallet", "subtypes": ["r2p", "qr"]},
             {"code": "myfawry"}]}
```

`mode` is always `server_side`: **an `express_checkout` Fawry provider is never a cart method** — «Setup cart methods»
creates methods only for `server_side` providers, `list_payment_methods` leaves any other out, and `init_payment` on one
answers `400 method_unavailable` (F12). Errors: `404 order_not_found`; a closed order answers `{"methods": []}`.

### 19.2 `init_payment` (write; synchronous; two-phase; never stored)

Request `data` (`OdooInitPaymentRequest`) — `idempotency_key`, `ecms_order_ref`, `method` and the method's input:

```json
{"idempotency_key": "ecms-production-init_payment-6f1c…-3", "ecms_order_ref": "6f1c…", "method": "card",
 "card": {"number": "4000000000000002", "expiry_month": "09", "expiry_year": "28", "cvv": "123", "holder": "MOHAMED SDEEK"}}
{"idempotency_key": "…-4", "ecms_order_ref": "6f1c…", "method": "card", "token_id": 31, "cvv": "123"}
{"idempotency_key": "…-5", "ecms_order_ref": "6f1c…", "method": "wallet", "wallet": {"subtype": "r2p", "phone": "01012345678"}}
{"idempotency_key": "…-6", "ecms_order_ref": "6f1c…", "method": "wallet", "wallet": {"subtype": "qr"}}
{"idempotency_key": "…-7", "ecms_order_ref": "6f1c…", "method": "pay_at_fawry"}
{"idempotency_key": "…-8", "ecms_order_ref": "6f1c…", "method": "myfawry"}
```

- `card.number` 13–19 digits (no spaces), `expiry_month` `MM`, `expiry_year` `YY`, `cvv` 3–4 digits, `holder` optional
  (≤ 64); a saved card: `token_id` of THIS customer + `cvv`. `wallet.phone` an Egyptian mobile `01[0125]\d{8}`.
- **Shape errors of the card input** (before the key is claimed): `method: "card"` with neither `card` nor `token_id`, or
  with both → `400 invalid_card {"field": "number"}`; a bad number / expiry / CVV → `{"field": "number" | "expiry" |
  "cvv"}` (a saved card's bad CVV → `"cvv"`); a `token_id` that is not an integer → `404 token_not_found`; a bad wallet
  input → `{"field": "wallet"}`; any other shape error (the refs, `method`) → `400 invalid_field`.
- **Answer `data` (`OdooInitPaymentData`), by `status` (`ODOO_INIT_STATUSES`):**

| `status` | Extra keys | Meaning |
|---|---|---|
| `redirect_3ds` | `redirect_url` | open Fawry's 3DS page as a top-level navigation (https on an `FAWRY_REDIRECT_HOSTS` host); Fawry returns to `<odoo>/payment/fawry/return`, which redirects to the order's `return_url` (§22.1) |
| `paid` | — | a frictionless card charge (or a saved card + CVV) succeeded; the order is `paid` |
| `awaiting_offline_payment` | `reference`, `expires_at`, `amount` | Pay at Fawry: pay `reference` at any Fawry outlet before `expires_at` |
| `awaiting_wallet_approval` | — | R2P: a payment request was sent to the wallet; approve it in the wallet app |
| `awaiting_wallet_scan` | `wallet_qr` (`data:image/png;base64,…`), `reference` | scan the QR with the wallet app |
| `awaiting_myfawry` | `deep_link` (`myfawry://…`), `qr` (`data:` URI or null), `reference` | open myFawry, or scan the QR |

```json
{"status": "redirect_3ds", "order": <§17, state "pending", attempt.state "pending">, "redirect_url": "https://atfawry.com/ECommercePlugin/3ds/…"}
{"status": "paid", "order": <§17, state "paid", invoice <§10.5>>}
{"status": "awaiting_offline_payment", "order": <§17, state "pending">, "reference": "9876543210", "expires_at": "2026-10-22T10:00:00Z", "amount": 1140.0}
{"status": "awaiting_wallet_approval", "order": <§17, state "pending">}
{"status": "awaiting_wallet_scan", "order": <§17>, "wallet_qr": "data:image/png;base64,iVBORw0…", "reference": "9876543211"}
{"status": "awaiting_myfawry", "order": <§17>, "deep_link": "myfawry://pay?ref=9876543212", "qr": "data:image/png;base64,iVBORw0…", "reference": "9876543212"}
```

- **How it works:** under the key (`_with_idempotency_committed`): claim the key and create the draft transaction
  (reference `ECMS<client id>-<order name>`, `ecms_order_id`, `ecms_attempt_key`, `ecms_method`), **commit**; then lock
  the order, call Fawry (`_payable_dispatch(order, method, {'attempt_key': key}, payload)`), commit the outcome. An https
  QR that Fawry returns is fetched by Odoo (5 s, ≤ 256 KB, `image/png`) and answered as a `data:` URI. The rail's error
  envelope (`str(exc)`, `state_message`) is **rewritten to the fixed codes** below.
- **Errors:** `404 order_not_found` / `token_not_found` (another customer's token included); `400 method_unavailable`
  also for a card on an `express_checkout` provider (§19.1); `409 order_paid`,
  `409 order_closed` (cancelled / expired), `409 payment_in_progress` (a live attempt: reset it first, §18.4),
  `409 request_in_progress` (§16.2); `400 method_unavailable` (not a method of §19.1, or its provider is off);
  `400 invalid_card` with `data: {"field": "number" | "expiry" | "cvv" | "wallet"}` (the field's NAME, never its value;
  `wallet` = the wallet phone); `402 payment_declined` with `data: {"reason": "declined" | "card_rejected" |
  "three_ds_failed"}` (a replay answers the attempt's own `error` as the reason, `card_saved_needs_cvv` included); `502 provider_error` (Fawry unreachable or refused for another reason); `503
  environment_not_configured`.
- **Replays:** nothing of the request or the reply is stored (`store_body=False`; the params hash leaves out `card`,
  `cvv` and `wallet`, F5). A retry of a finished key is answered from its transaction (found by `ecms_attempt_key`), with
  `replayed: true`: `redirect_3ds` again while the 3DS challenge is still open; else the status its transaction has
  now (`paid`, the same reference, …). A draft transaction that never reached Fawry (Fawry status 9938) is cancelled and
  the retry answers `502 provider_error` (ECMS starts a new attempt with a new key).
- **Never logged, never kept** (O1, `docs/PCI.md`): the audit row of `init_payment` holds only `idempotency_key`,
  `ecms_order_ref`, `method`, `token_id`, `wallet.subtype`; its reply masks `redirect_url` / `deep_link` and drops the
  QR images; a `UserError` / `ValidationError` logs only its class (no traceback).
- Dry run: `404 order_not_found`.

### 19.3 `poll_payment` (read with a side effect; no key)

Request `{"ecms_order_ref": "6f1c…", "display": true}` (`display` optional) → `{"order": <§17>, "display":
{"wallet_qr": "data:…" | null, "deep_link": "myfawry://…" | null, "qr": "data:…" | null}}` (`OdooPollPaymentData`;
`display` is null unless asked AND the live attempt is a wallet-QR or myFawry one). When the current
transaction is `draft` or `pending` and was last polled more than 15 s ago (`SAAS_ORDER_LIMITS.odooFawryPollSec`), Odoo
asks Fawry first (and books a payment it learns of). It never raises for Fawry: a failed inquiry answers the stored
state. Errors: `404 order_not_found`. Dry run: `404 order_not_found`.

### 19.4 `list_saved_cards` (read)

Request `{"customer_ref": "ecms:prod-1:production:42"}` → `{"saved_cards": [{"token_id": 31, "brand": "visa",
"last_four": "0002", "label": "•••• 0002"}]}` (`OdooListSavedCardsData`; active tokens of this partner on the client's
Fawry providers; F2: every card that went through a successful tokenization is saved). `brand` is normalized to
`visa` | `mastercard` | `meeza` | `amex`, else Fawry's brand lowercased, or null; `label` is `•••• <last four>`. Errors:
`404 customer_not_found`.

### 19.5 `delete_saved_card` (write, P2)

Request `{"idempotency_key": "ecms-production-delete_saved_card-42-31", "customer_ref": "ecms:…:42", "token_id": 31}` →
`{"deleted": true}`. It archives the token in Odoo only (Fawry keeps it). Errors: `404 token_not_found` — an unknown
`customer_ref` included.

### 19.6 `get_config.cart` (additive key of §10.1)

```json
"cart": {"available": true, "card_entry": "native", "saved_cards": true, "methods": ["card", "pay_at_fawry", "wallet", "myfawry"],
         "reference_hours": 48, "card_mode": "server_side"}
```

`available`: `mf_ecms_billing_cart` is installed and at least one cart method is set up for the environment;
`methods`: exactly what §19.1 offers the client's next order (`server_side` providers only; production: `enabled`
providers only); `card_mode`: informative, `server_side` when a card method exists, else null. A v1.1 Odoo leaves the
key out. ECMS readiness: `cart_api` = `cart.available`; `cart_methods` = at least one method in `cart.methods` (what
`list_payment_methods` returns). Dry run: `{"available": false,
"card_entry": "native", "saved_cards": false, "methods": [], "reference_hours": 48, "card_mode": null}`.

### 19.7 Money in, booking pending (O2, `ecms-cart` ec84e52)

- When Fawry confirmed the money but Odoo has not booked it yet (its post-processing failed or runs late, F9), the order
  stays `pending` with `attempt: {state: "done", booked: false}` and Odoo emits `order.pending` (state token
  `pending:<tx>:done`). Meanwhile a new `init_payment` → `409 order_paid`, `cancel_order` → `paid_not_cancelled`,
  `reset_payment` → `paid_not_reset`. The reconcile cron books it (then `invoice.paid` and `order.paid`). ECMS treats it as
  «paid, booking pending»: never offers another payment, never applies it before the invoice is paid / in payment, pulls
  again (60 s) and alerts after 30 minutes (`billing_reconcile unbooked:<order number>`).
- A second payment of the same order (an old reference paid late) emits a SECOND `order.paid`; the invoice shows the
  overpaid amount. ECMS applies the order once; the second raises `billing_overpaid`.
- When an order becomes paid, Odoo also cancels its other live Fawry attempts (best effort; a payment that still lands
  becomes an overpayment).
- `poll_payment` never re-queries Fawry for a draft attempt younger than 2 minutes or for an order locked by a running
  `init_payment`; the reconcile cron asks Fawry at most every 4 minutes per attempt. ECMS's polling tolerates an unchanged
  state.

## 20. v1.2 error codes and how ECMS treats them

The v1 / v1.1 codes keep their meaning (§4). New codes (`ODOO_CART_ERRORS`, messages `ODOO_CART_ERROR_MESSAGES`):

| `code` | `error` | `message` | When | ECMS (`ODOO_CART_ERROR_ACTIONS`) |
|---|---|---|---|---|
| 404 | `order_not_found` | `Order not found.` | an unknown order of this client and environment (always in a dry run, except create_order) | `pull` — a draft is (re)created; a live one is a reconciliation finding `missing_in_odoo` |
| 409 | `order_ref_conflict` | `This ecms_order_ref already exists with different data.` | create_order (§18.1) | `fail` — the order is `failed`, critical alert |
| 409 | `order_open` | `Another order of this customer is open.` | create_order; `data.ecms_order_ref` names it | `pull` |
| 409 | `order_paid` | `The order is already paid.` | init_payment (also while the money is in and its booking pending, §19.7); reset_payment on an order already paid at call time (cancel_order answers `paid_not_cancelled` instead) | `pull` — apply the paid order |
| 409 | `order_closed` | `The order is cancelled or expired.` | init_payment, reset_payment | `pull` |
| 409 | `payment_in_progress` | `A payment is in progress on this order.` | init_payment while an attempt is live | `pull` |
| 409 | `request_in_progress` | (§4) | §16.2 | `pull` (v1.2 calls only; v1.1 keeps `retry`) |
| 400 | `method_unavailable` | `This payment method is not available.` | init_payment (also a card on an `express_checkout` provider) | `user` — answered to the page, never retried |
| 400 | `invalid_card` | `The card details are not valid.` | init_payment; `data.field` = `number` (also: neither or both of `card` / `token_id`), `expiry`, `cvv` or `wallet` | `user` |
| 402 | `payment_declined` | `The payment was declined.` | init_payment; `data.reason` | `user` (counts toward ECMS's decline limit) |
| 404 | `token_not_found` | `Saved card not found.` | init_payment (also a non-integer `token_id`), delete_saved_card (also an unknown `customer_ref`) | `user` |

`invoice_ref_conflict` (§4) is also answered by create_order (`fail`), `customer_not_found` / `product_not_found`
(`retry`: upsert first), `invalid_return_url` (`fail`), `provider_error` (`retry` for cancel / reset; `user`-visible
503 for init_payment), `environment_not_configured` (`pause`: writes only).

## 21. Events (order doorbells) and the Odoo crons

### 21.1 Events

New types (`ODOO_ORDER_EVENT_TYPES`), doorbells like §11 — no amounts, no states, the same signing, retries and
at-least-once delivery:

| `type` | Emitted when |
|---|---|
| `order.paid` | the order became `paid` (its transaction done, its invoice created and paid / in payment) — also after a cancel (`paid_after_cancel`) |
| `order.pending` | a transaction of the order became pending (a reference issued, a wallet request, a 3DS challenge) |
| `order.failed` | the current transaction was cancelled or failed (declined, 3DS failed, a reset); the order is `open` again |
| `order.cancelled` | the order was cancelled (cancel_order, or in Odoo) |
| `order.expired` | the reconcile cron expired the order (§21.2) |

The invoice Odoo creates at payment ALSO fires the v1.1 `invoice.paid` (its `ecms_invoice_ref` = the order's): ECMS maps
it to the order. Callback body (§11; `data` gains `ecms_order_ref`, `ecms_invoice_ref` stays required — it holds the
order's pre-chosen invoice ref, F6):

```json
{"event_id":"0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10","type":"order.paid","occurred_at":"2026-10-20T10:15:30Z","environment":"test","data":{"ecms_invoice_ref":"0a9e5b11-3b0e-4c38-9a51-2f7a1c0e7d0f","ecms_order_ref":"6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11"}}
```

`list_events` items gain `ecms_order_ref` (absent / null on invoice events):
`{"event_id": "…", "type": "order.pending", "ecms_invoice_ref": "0a9e…", "ecms_order_ref": "6f1c…", "occurred_at": "…"}`.

**ECMS** (`callback.ts`, `doorbell.ts`): `data` must carry at least one ref; an order ref — or an invoice ref equal to a
`billing_orders.invoice_ref` — queues ONE coalesced `pull_order` (`get_order`); `billing_events.order_ref` records it.
The order's state changes only from a pulled `get_order` / `get_orders` / the init_payment reply's `order` (§22.4).

### 21.2 Crons (Odoo)

- **Order safety, every 2 min:** compares each order's state token with the last one notified and emits a missed event.
- **Order reconcile, every 5 min:** polls the current transaction of `pending` orders older than 2 min (throttled; the
  Fawry cron skips draft transactions); re-runs `_post_process` on done transactions whose order is not booked; expires
  orders past `expires_at` without a live attempt — Fawry cancel first, then `order.expired`.

## 22. The Fawry return, PCI on the wire, the ECMS side, the fake

### 22.1 The return route (Odoo `controllers/fawry_return.py`)

Fawry's `returnUrl` is fixed to `<odoo>/payment/fawry/return` (its signature covers it). The cart addon overrides
`fawry_return_from_checkout` and `fawry_return_from_canceled_checkout`: Fawry's own handling runs first; then, for a
transaction of an ECMS order (found by its tokenize reference or `_search_by_reference('fawry', data)`, never raising),
it answers **`303` to the order's `return_url`**, re-checked against the client's CURRENT Return URL Pattern
(`_ecms_return_url_ok`); a URL that no longer matches → Fawry's normal response (no open redirect). **Fawry's query
parameters are never forwarded.** A non-ECMS transaction is unchanged.

ECMS's result page `…/admin/subscription/result/<order ref>` then pulls the order (`POST
API.saas.subscriptionOrders.poll`) until it is paid, failed (`needs_cvv` → the card page with the saved card) or closed.

### 22.2 What ECMS sends and keeps (op keys, `docs/ODOO-ECMS-API.md` §15 continued)

| Key kind | `subject` | `part` | Storage |
|---|---|---|---|
| `create_order` | the order ref | `1` | `billing_ops` (params = the exact data) |
| `cancel_order` | the order ref | `1` | `billing_ops` |
| `reset_payment` | the order ref | the n-th reset | `billing_ops` |
| `pull_order` (a read: no key is sent) | the order ref | a counter | `billing_ops` (one pending pull per order is coalesced) |
| `init_payment` | the order ref | the attempt number (`billing_orders.attempt_no`) | **never an op**: sent synchronously; `billing_orders.attempt` keeps `{key, n, method, state, reference, expires_at, error, needs_cvv, token_id, started_at}` only |
| `delete_saved_card` | the tenant id | the token id | never an op |

Storage: platform migration `0012_billing_orders.sql` — `billing_orders` (`ref` = ecms_order_ref, `invoice_ref` =
ecms_invoice_ref, `number` ORD-…), and `order_id` on `billing_invoices` (the MIRROR: written once, directly `paid`, at
payment), `billing_payments`, `billing_ops`, plus `billing_events.order_ref`.

### 22.3 PCI on the wire (both sides)

- Card data (number, expiry, CVV, holder) and the wallet phone exist ONLY in the body of one `init_payment` request:
  never in a log line, an audit row, the idempotency ledger (body or hash input), an op, an event, a call log row, an
  error message or a traceback. ECMS's call log row is `{callname, code, error, ms, op key}` (`billing_calls`).
- Errors name a FIELD (`data.field`), never a value. Fawry's texts never leave Odoo.
- QR images and deep links are answered (init_payment, poll_payment with `display`) and never stored by ECMS.

### 22.4 Applying an order (ECMS, `commerce/billing/orders/order-apply.ts`)

The ONE writer of an order's state from Odoo: the `order` of a create_order / init_payment / poll_payment / reset /
cancel reply or of a pull. Refused unless the order is of the current environment (and the test allowlist, §6).
`open` → `awaiting_payment`; `pending` → `pending`; `paid` with `invoice.payment_state` paid / in_payment →
`UPDATE billing_orders SET state = 'paid' WHERE id = $1 AND state IN ('awaiting_payment', 'pending') AND environment = $env`
(exactly once), the mirror `billing_invoices` row (`ref` = `ecms_invoice_ref`, a fresh `SUB-` number, Odoo's amounts and
dates, `order_id`), its payments, then `invoice.amount_total == expected_gross` and Σ payments ≥ total are asserted and
the lifecycle's `SubscriptionPaymentSink.onInvoicePaid({invoiceId, orderId, …})` runs in the same transaction; `paid`
after an ECMS void → mirrored, `paid_after_void`, a critical alert, never applied; `paid` without its invoice paid →
`unbooked` (pulled again in 60 s, alerted after 30 min); `cancelled` / `expired` → voided (`onInvoiceVoided({orderId})`);
an order ECMS holds `paid` that Odoo does not → a critical alert, never moved back.

### 22.5 The fake (`apps/api/test/fakes/fake-odoo-server.ts`, T1)

Every v1.2 callname with the rules above (two-phase `409 request_in_progress` included), its own Fawry, and:

| Control endpoint | Effect |
|---|---|
| `GET /__orders` | the fake's orders (refs, states, attempts; never card data) |
| `GET /__fawry/3ds/:tx` | an HTML page «Approve» / «Decline» (Fawry's 3DS) → POSTs back to the fake's `/payment/fawry/return` → `303` to the order's `return_url` |
| `POST /__fawry/kiosk {reference}` | the reference is paid at an outlet |
| `POST /__fawry/wallet {ref, approve}` | the wallet request / QR of order `ref` is approved (or refused) |
| `POST /__fawry/myfawry {ref}` | the myFawry payment of order `ref` is made |
| `POST /__fawry/expire {ref}` | the live reference of order `ref` expires |
| `POST /__order_pay {ref, late?}` | order `ref` is paid by its current method (`late`: Odoo books it on the next poll / cron, F9) |
| `GET /__card_seen` | the last 4 digits of every card init_payment received (never more) |
| `POST /__fawry/refuse {ref}` | Fawry refuses to cancel the live reference of order `ref` (reset / cancel → `502 provider_error`) |
| `POST /__order_cancel {ref}` | the accountant cancels order `ref` in Odoo (`order.cancelled`) |
| `POST /__cron` | the order reconcile cron (§21.2): books late payments, expires references and orders past their expiry |
| `POST /__order_pay {ref, unbooked: true}` | the order says `paid` while its invoice does not exist yet (`attempt.booked: false`; the cron books it) |
| `/__env` v1.2 flags | `cart` (false = no cart addon: the v1.2 names answer `404 unknown_call_name`), `cartMethods`, `cardMode` (`express_checkout` = no card method), `cardProviderState`, `referenceHours`, `bookingDrift` (≠ 0 → `booking_error: amount_mismatch`) |
| `/__faults {…, processing: true}` | with `kind: timeout, applied: true`: the key stays `processing` for 5 minutes of the fake clock (a retry → `409 request_in_progress`) |

Test cards: `4000000000000002` 3DS approved · `4000000000000010` declined · `4000000000003063` 3DS at tokenization →
`card_saved_needs_cvv` · `4111111111111111` frictionless · `4000000000000069` refused at tokenization (`402
payment_declined`, reason `card_rejected`); any other valid card goes through the 3DS page; a saved card with CVV `000`
is declined. Spec: `apps/api/test/fakes/fake-odoo-cart.spec.ts`. `/__calls` stores `card`, `cvv` and `wallet` as
`"[dropped]"`. `/__faults` applies to the v1.2 callnames too (`applied` = Odoo acted and the answer was lost).

---

# v1.3 — the card by Fawry's Web Client Card Tokenization plugin (§23)

> Owner decision 2026-10-20 (`docs/CART-PAYMENTS-PLAN.md` «Addendum — v1.3»). Fawry's words: "In order to collect raw
> card payments details, your application has to be fully PCI compliant. Otherwise … You will need to create card
> tokens using our Web Client Card Tokenization plugin", and "all requests to Fawry made from Odoo, not from the ECMS
> server". Everything below is additive on the wire; `schema_version` stays `"1.0"`. The addon's
> `mf_ecms_billing_cart/doc/API.md` mirrors it (19.0.1.1.0).

## 23. The card by Fawry's plugin

### 23.0 Scope, and what it supersedes

- **Neither ECMS nor Odoo ever receives a card number, expiry or CVV.** The card is typed only on Fawry's plugin page,
  opened by the browser as a **top-level navigation** (never a frame). Odoo keeps only Fawry's token, the last four
  digits and the brand (`payment.token`). Every server-to-server call to Fawry is made by Odoo; ECMS talks only to
  Odoo and holds no Fawry key or host apart from the redirect allowlist `FAWRY_REDIRECT_HOSTS`.
- **Payment:** a saved token is charged with **no CVV** (Fawry: `cvv` is optional on «Pay with Card Token»), with 3DS
  on. The raw-card path — `init_payment` with `card`, Fawry's server Create-Card-Token API with a PAN — is removed for
  ECMS orders.
- **Superseded v1.2 text:** §16.1's «The card is entered in ECMS»; §19.2's card shapes (`card`, and `token_id` +
  `cvv`), the `invalid_card` fields `number` / `expiry` / `cvv` of a card and the `card_saved_needs_cvv` flow (F1 — it
  can no longer happen; the attempt keeps the key, always `false`); §19.6's `card_entry: "native"`; the card part of
  §22.3; §22.5's test cards. Everything else of v1.2 stands (Pay at Fawry, wallet, myFawry, the order flow, the money
  apply, the mode switch, invoice mode).
- **Detection:** a v1.3 Odoo answers `get_config.cart.card_entry: "fawry_plugin"` (§23.4). ECMS offers the card method
  only then: against a v1.2 Odoo (`native`) the card is left out of the methods (the other methods are unchanged).
- ECMS shared names (`@ecms/shared` `saas-orders.ts`): `ODOO_V13_CALLS`, `OdooStartCardTokenizationRequest` /
  `…Data`, `ODOO_CARD_ENTRIES`, `card_data_not_accepted` (in `ODOO_CART_ERRORS` and `SAAS_PAY_ERRORS`),
  `FAWRY_PLUGIN_PATH` + `isFawryPluginUrl()`, `SAAS_CARD_RETURN_REASONS` + `parseCardReturn()`, `SaasCardAddResponse`,
  `SaasCardPayRequest = {tokenId}`, `SaasCartView.cardEntry`.

**Fawry's plugin** (Fawry docs «Create & Use Card Token» › Web Client Card Tokenization Plugin; «Manage Card Tokens»):

| | |
|---|---|
| Staging page | `https://atfawry.fawrystaging.com/atfawry/plugin/card-token` |
| Production page | `https://www.atfawry.com/atfawry/plugin/card-token` |
| Query | `accNo` = the merchant code (URL-encoded), `customerProfileId`, `returnUrl`, `locale=ar\|en` |
| After the card is added | Fawry sends the browser to `returnUrl`: a **form-data POST** carrying `card{token, creationDate, lastFourDigits, firstSixDigits, brand}`, `statusCode` and `statusDescription`, or a **GET** with `statusCode` / `statusDescription` on the query |
| `customerProfileId` | `str(partner.id)` of the order's customer, exactly as `mf_payment_fawry` uses it |
| Token charge signature | `merchantCode + merchantRefNum + customerProfileId + paymentMethod + amount(2dp) + cardToken + cvv + returnUrl + secureKey`, `cvv` = `""` |

### 23.1 `start_card_tokenization` (synchronous; no idempotency key)

Its only side effect is a one-time session. Request `data` (`OdooStartCardTokenizationRequest`):

```json
{"ecms_order_ref": "6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11",
 "return_url": "https://nour.ecms.tadreb.live/admin/subscription/pay/6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11/card", "lang": "ar"}
```

`lang` is optional (`ar` | `en`, also `ar-EG`, `en-GB`…; without it, the order's language). Checks, in order (as
built by O2, `mf_ecms_billing_cart` 19.0.1.1.0, `doc/API.md` §4.7):
1. `ecms_order_ref` a lowercase UUID, `return_url` a non-empty string, `lang` when given → else `400 invalid_field`;
2. the order of this client and environment exists → else `404 order_not_found` (always in a dry run);
3. it can still be paid → else `409 order_paid` (also while money is in and its booking pending, §19.7) or `409
   order_closed` (cancelled, expired, past `expires_at`). **A running attempt does not prevent it** (adding a card
   charges nothing; ECMS itself refuses while one is live, §23.6);
4. the card cart method is offered for it (§19.1) → else `400 method_unavailable`;
5. `return_url` passes §10.4's rules (absolute http(s), ≤ 2048, no whitespace, anchored to the client's Return URL
   Pattern) → else `400 invalid_return_url`;
6. the provider has its merchant code and security key → else `503 environment_not_configured`.

Answer `data` (`OdooStartCardTokenizationData`):

```json
{"plugin_url": "https://www.atfawry.com/atfawry/plugin/card-token?accNo=is0N%2BYQzlE4%3D&customerProfileId=812&returnUrl=https%3A%2F%2Fapi.tadreb.live%2Fecms%2Ffawry%2Fcard%2Freturn%2F<nonce>&locale=ar",
 "expires_at": "2026-10-20T10:15:00Z"}
```

- **The session** (`mf.ecms.card.session`): the order, the partner, the provider of the card method, `return_url`,
  the **hash** of a nonce (32 random bytes, urlsafe; the nonce itself is never stored), created / expires (now +
  15 min, `SAAS_ORDER_LIMITS.cardSessionMin`) and `state` `open | used | expired`; a cron (or the order cron) cleans
  them up.
- **The plugin's host** is the provider's: `https://www.atfawry.com` when the provider is `enabled`,
  `https://atfawry.fawrystaging.com` otherwise; the path `/atfawry/plugin/card-token`; the query URL-encoded.
- **The plugin's `returnUrl`** = `<odoo base>/ecms/fawry/card/return/<nonce>` (§23.2). ECMS's `return_url` is never
  given to Fawry. Each call opens a new session; nothing is asked of Fawry and no event is emitted; Odoo's audit row
  keeps `plugin_url` cut to its scheme and host (it carries the nonce).
- Dry run: `404 order_not_found`. ECMS's timeout: 20 s (`SAAS_ORDER_LIMITS.cardTokenizationTimeoutMs`).

### 23.2 The card return controller `/ecms/fawry/card/return/<nonce>` (Odoo; `auth='public'`, `csrf=False`, GET and POST)

| Case | Answer |
|---|---|
| unknown or malformed nonce | a plain `404` page — **never a redirect**, nothing changes |
| expired or used session | `303` to the session's `return_url` + `?card=failed&reason=session_expired` |
| otherwise | the session is marked **used** (single use, under a lock), then the steps below |

1. Read the token from the form-data: `card` as a JSON string, or `card[token]` / `card.token` keys; `statusCode` from
   the form or the query.
2. A `statusCode` ≠ 200 → `reason=declined`. A cancel, or no data at all → `reason=cancelled`.
3. **Verify server-side:** list the tokens at Fawry for the `customerProfileId` (Manage Card Tokens API, signed). The
   posted token must be on that list. When no token was posted (the GET case), take the newest token created after the
   session started. Not found → `reason=unverified`; Fawry unreachable → `reason=provider_error`.
4. Create the `payment.token` (the provider of the card method, the partner, `provider_ref` = Fawry's token,
   `payment_details` = the last four digits and the brand, in the fields `mf_payment_fawry`'s token model uses); one that
   already exists by provider + `provider_ref` is reused.
5. `303` to `return_url` + `?card=added&token_id=<payment.token id>`, `return_url` **re-validated** against the
   client's CURRENT Return URL Pattern: a URL that no longer passes → a plain `410` page, no redirect — the session's
   outcome stands (a verified card stays saved, and `list_saved_cards` shows it). `return_url`'s own `card`,
   `token_id` and `reason` keys are replaced; its other query keys and its fragment are kept.

As built (O2): the token is also read from `cardToken` / `token` keys or a JSON body; a token that is not plausible →
`reason=unverified` without asking Fawry; the newest listed card of the GET case is one created since the session
began (minus 2 minutes of clock skew); the card is saved from Fawry's list, never from the posted data (the first six
digits are never kept); a token already saved for this provider is reused (re-activated after `delete_saved_card`),
one saved for another customer → `reason=unverified`.

**The redirect query** (`SaasCardReturnQuery`): `card=added&token_id=<id>` or `card=failed&reason=<reason>` with reason
`declined` · `cancelled` · `unverified` · `provider_error` · `session_expired` (`SAAS_CARD_RETURN_REASONS`). Fawry's
parameters are **never forwarded**. Fawry's token, the first six digits and Fawry's texts never appear in any URL, log
line, audit row or event (O1's redaction helpers). The new card shows up in `list_saved_cards` (§19.4, unchanged).

### 23.3 `init_payment` with `method: "card"`: a saved token only

```json
{"idempotency_key": "ecms-production-init_payment-6f1c…-3", "ecms_order_ref": "6f1c…", "method": "card", "token_id": 31}
```

- The body is exactly `{"idempotency_key", "ecms_order_ref", "method": "card", "token_id": <int>}`. A body with any of
  the keys **`card`, `cvv`, `cvc`, `pan`, `card_number`, `number`, `expiry`, `expiry_month`, `expiry_year`** —
  whatever the method and the values (`null` included) — is answered **`400 card_data_not_accepted`** with `data: {}`
  **before anything else**, before the idempotency key is even read; the values are never logged, hashed or stored.
  A missing or invalid `token_id`, another customer's token or an archived one → `404 token_not_found`; ECMS always
  sends an integer `token_id`.
- **The charge** is the bridge's own token charge for ECMS-order transactions: no CVV, `enable3DS` true, `returnUrl` =
  Odoo's `/payment/fawry/return` (which §22.1's override 303s to the order's `return_url`), the signature with
  `cvv` = `""`. It reuses `mf_payment_fawry`'s helpers through an override in the bridge for ECMS-order card
  transactions only; **`mf_payment_fawry` is not edited**, and the website's own Fawry flows are unchanged.
- **The reply** is §19.2's: `redirect_3ds` with `redirect_url` (Fawry's 3DS page), `paid` (frictionless), or the errors:
  `402 payment_declined` with `reason` `declined` | `three_ds_failed` (`card_rejected` is no longer answered);
  **`502 provider_error` while the attempt stays `pending`** when Fawry answered the charge without `PAID` and without
  a 3DS page (Odoo asks Fawry again at once; the poll / the webhook settle it). ECMS therefore pulls the order on a
  `provider_error` and answers `checking` while Odoo's attempt of that key is pending (the result page polls it),
  `paid` when it already is, `503 billing_unavailable` otherwise. `attempt.card_saved_needs_cvv` is always `false`.

New error code (`ODOO_CART_ERRORS`, `ODOO_CART_ERROR_MESSAGES`, `ODOO_CART_ERROR_ACTIONS`):

| `code` | `error` | `message` | When | ECMS |
|---|---|---|---|---|
| 400 | `card_data_not_accepted` | `Card data is not accepted: the card is added on Fawry's page.` | `init_payment` with any card field (any method, before the key; `data: {}`) | `user` — ECMS never sends one; answered `503 billing_unavailable` to the page |

### 23.4 `get_config.cart` (v1.3)

```json
"cart": {"available": true, "card_entry": "fawry_plugin", "saved_cards": true, "methods": ["card", "pay_at_fawry", "wallet", "myfawry"],
         "reference_hours": 48, "card_mode": "server_side"}
```

`card_entry` is `"fawry_plugin"` (`ODOO_CARD_ENTRIES`; was `"native"`); `saved_cards` is true when the card method is
offered; `card_mode` is `server_side`, `express_checkout` (one of the client's card methods is not Server Side: the card
is not offered) or null. Dry run: `{"available": false, "card_entry": "fawry_plugin", "saved_cards": false, "methods":
[], …}`. `list_saved_cards` and `delete_saved_card` are unchanged.

**ECMS reads `card_entry` strictly** (`OdooCardEntryRead`, `cardEntryOffersCard()`): `fawry_plugin` offers the card;
`native` (a v1.2 cart addon) or any other value — read as `unknown`, never coerced to a supported one — leaves the card
out of the methods (get_config's, list_payment_methods', the checkout's), the other methods unchanged. The center's
cart view says why (`SaasCartView.cardEntry`: Odoo's value as read), and so does the readiness item `cart_methods`
(detail `… · card: card_entry native`).

### 23.5 PCI on the wire (replaces §22.3's card part)

- **No card number, expiry or CVV reaches ECMS or Odoo.** They are typed only on Fawry's plugin page (Fawry's PCI DSS
  environment). ECMS refuses any card-like key on its card routes (`400 card_data_not_accepted`, nothing of it
  logged); Odoo refuses `card` / `cvv` on `init_payment` (§23.3) and reads only the token, the last four digits and the
  brand on its return controller, verified against Fawry's own list (§23.2).
- What crosses Odoo ↔ ECMS about a card: the Odoo token id, the brand, the last four digits (`list_saved_cards`), the
  plugin URL (answered once, never stored by ECMS) and the return query `card` / `token_id` / `reason`.
- Fawry's token, the first six digits and Fawry's texts never leave Odoo, and never appear in a URL, a log line, an
  audit row or an event on either side. The wallet phone keeps §22.3's rule.
- **Scope:** the pages that start a card payment only redirect to Fawry — an SAQ A-type scope (`docs/PCI.md`).

### 23.6 The ECMS side (routes, keys, storage; §22.2 continued)

- **`POST /api/subscription/orders/:ref/pay/card/add`** `{}` → `{pluginUrl, expiresAt}` (`SaasCardAddResponse`): the
  owner only, the center host, `no-store`, 5/min; the order is created in Odoo first when it is still a draft (as
  `pay/card`); a live attempt → `409 payment_in_progress` (ECMS's own rule — Odoo would open the session — since no
  payment could follow it); `start_card_tokenization` is sent synchronously under `paymentSlot` (never an op, nothing of its reply
  stored); `return_url` = the center's card page of the order, `https://<center host>/admin/subscription/pay/<order
  ref>/card` (development `http://<slug>.ecms.localhost:<web port>/admin/…`) — the same host as the result page, so the
  client's Return URL Pattern already matches it. `pluginUrl` is accepted only as https on a `FAWRY_REDIRECT_HOSTS`
  host with the path `/atfawry/plugin/card-token` (`isFawryPluginUrl`; the fake's loopback page outside production
  only), else `503 billing_unavailable`.
- **`POST …/pay/card`** `{tokenId}` only (`SaasCardPayRequest`): any `card` / `number` / `pan` / `cvv` / `cvc` /
  `expiry*` / `exp*` / `holder` key (any case, at any depth) → `400 card_data_not_accepted`, nothing logged; any other
  shape → `400 card_invalid`; then `init_payment` `{idempotency_key, ecms_order_ref, method: "card", token_id}`. The card
  routes keep their own small JSON parser with no raw body (defence in depth).
- **The card page** reads the return query once, preselects the added card (`token_id`) or shows the reason, and removes
  the query (`history.replaceState`). No card input exists anywhere in ECMS.
- **Storage:** `billing_orders.attempt` no longer writes `needs_cvv` (older rows may still hold `false`; nothing reads
  it). The call log (`billing_calls`) records `start_card_tokenization` like every call: `{callname, code, error, ms}`.

### 23.7 The fake (`apps/api/test/fakes/fake-odoo-server.ts`, v1.3)

| Endpoint | Effect |
|---|---|
| `start_card_tokenization` | §23.1's checks; the plugin URL is the fake's own `<fake>/atfawry/plugin/card-token?accNo=…&customerProfileId=<partner id>&returnUrl=<fake>/ecms/fawry/card/return/<nonce>&locale=…`; sessions keyed by the nonce's SHA-256, 15 min of the fake clock |
| `GET /atfawry/plugin/card-token` | the fake plugin page (Fawry's): a card number field, «Add card» and «Cancel» |
| `POST /atfawry/plugin/card-token` | the fake Fawry tokenizes the test card and sends the browser on with an auto-submitted **multipart form-data POST** (`card` as a JSON string, `statusCode`, `statusDescription`) to the plugin's `returnUrl`; «Cancel» → a GET of `returnUrl` with no data |
| `GET\|POST /ecms/fawry/card/return/<nonce>` | §23.2 (multipart or urlencoded; `card` JSON, `card[token]` or `card.token`), verified against the fake Fawry's token list → `303` to the session's `return_url` with `card=added&token_id=…` / `card=failed&reason=…`; an unknown nonce → `404`, a Return URL Pattern tightened during the session → `410` (the card saved) |
| `GET /__card_sessions` | the sessions (state, order ref, expiry; never the nonce) |
| `/__env` v1.3 flags | `cardEntry` (`native` = a v1.2 Odoo), `pluginUrl` (start_card_tokenization answers this URL instead: the API's allowlist test), `pluginVerify` (`ok` · `unlisted` → `unverified` · `down` → `provider_error`), `pluginConfigured` (false → `503 environment_not_configured`) |

Test cards (on the fake plugin page; the charges as Odoo's own `tests/fake_fawry.py`): `4000000000000002` added (Visa
•••• 0002; its charge goes through the 3DS page) · `5123450000000008` added (Mastercard •••• 0008; 3DS) ·
`4111111111111111` added (its charge is frictionless → `paid`) · `4000000000000010` added (its charge is declined:
`402 payment_declined`, reason `declined`) · `4000000000000101` added (Fawry answers its charge without `PAID`: `502
provider_error`, the attempt pending until `/__order_pay`) · `4000000000000069` refused by the plugin (`statusCode`
9946 → `reason=declined`) · «Cancel» → `reason=cancelled`. `init_payment` takes a `token_id` only for a card (any card
field → `400 card_data_not_accepted` before anything else; the call log drops those keys); a running attempt does not
prevent `start_card_tokenization`; the 3DS page (Approve / Decline → paid / `three_ds_failed`) is §22.5's. `/__card_seen` stays empty (no card ever reaches the fake Odoo); the
fake Fawry's own page is the only place a test card number is typed.

---

# v1.4 — order lines (§24)

> Step 0 `p10-0` of `docs/PHASE10-PLANS-PLAN.md` (owner decisions 2026-10-23: «الباقة الأساسية» and «باقة التعلّم», the
> storage pack «مساحة تعلّم إضافية 5 جيجابايت», upgrades and packs mid-period prorated). Everything below is ADDITIVE:
> §1–§23 are unchanged and frozen. Where §24 and the plan differ, this file wins; the addons' `doc/API.md` mirror it word
> for word (O1).

## 24. Order lines

### 24.0 Scope, compatibility, detection

- **Why.** From Phase 10 one payment may hold several products: a plan for a period AND storage packs for the same
  period, or — mid-period — a plan's prorated difference and / or packs for the remaining days. ECMS sends them as lines
  of ONE order (Odoo's rule «one open order per customer and environment», §18.1, is unchanged), and Odoo books them as
  lines of ONE invoice at payment.
- **What changes:** `create_order` accepts `lines[]` (§24.1) in place of `product_code`; the order object (§17) and the
  invoice object (§10.5) gain `lines` (§24.3, §24.5); `get_config.cart` gains `lines` and `max_lines` (§24.4). Nothing
  else: no callname, no event type, no error code, no change to payments, cancels, resets, polls, the card plugin, the
  pay page, the crons or the reconciliation. `create_invoice` (invoice mode, §10.4) stays ONE line: Phase 10's packs and
  mid-period changes are cart mode only (ECMS refuses them in invoice mode: `cart_required`).
- **v1.3 callers keep working:** a `create_order` with `product_code` and no `lines` is exactly §18.1 (one line, quantity
  1, `price_unit = price_gross`), and its order object carries one line in `lines`.
- **Detection:** ECMS sends `lines` ONLY when the last `get_config` answered `cart.lines: true` (a v1.4 cart addon). It
  then ALWAYS sends `lines` (also for a single plan line) and never `product_code`. Against a v1.3 Odoo ECMS sends a
  plan-only order as v1.3 (`product_code`) and offers no packs and no mid-period change (`lines_unsupported`). A
  request with `lines` that reaches a v1.3 Odoo is refused there (`400 invalid_field` `product_code`, its required
  field): it can never be booked as one product at the total.
- **Odoo:** `mf_ecms_billing_api` 19.0.1.5.0 (`_ecms_build_invoice` takes lines; the invoice object's `lines`) and
  `mf_ecms_billing_cart` 19.0.1.2.0 (the model `mf.ecms.billing.order.line`, `create_order` with `lines`, the order
  object's `lines`, the booking at payment with one invoice line per order line, `get_config.cart.lines`). Both are
  installed by the owner (`docs/OPS.md` §2.8, `-u mf_ecms_billing_api,mf_ecms_billing_cart` + restart).

### 24.1 `create_order` with `lines` (write; ECMS sends it through its outbox)

Request `data` (`OdooCreateOrderLinesRequest`) — §18.1's fields WITHOUT `product_code`, plus `lines`:

```json
{"idempotency_key": "ecms-production-create_order-6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11-1",
 "ecms_order_ref": "6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11", "ecms_invoice_ref": "0a9e5b11-3b0e-4c38-9a51-2f7a1c0e7d0f",
 "order_name": "ORD-2026-000031", "customer_ref": "ecms:prod-1:production:42",
 "description": {"ar": "اشتراك ECMS Pro من 2026-11-01 إلى 2026-11-30", "en": "ECMS Pro subscription 2026-11-01 to 2026-11-30"},
 "lines": [
   {"product_code": "ECMS-LRN-M", "quantity": 1, "price_unit_gross": 1640.0,
    "description": {"ar": "باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30", "en": "Learning plan — monthly subscription, 2026-11-01 to 2026-11-30"}},
   {"product_code": "ECMS-STG5-M", "quantity": 2, "price_unit_gross": 150.0,
    "description": {"ar": "مساحة تعلّم إضافية 5 جيجابايت × 2 — اشتراك شهري من 2026-11-01 إلى 2026-11-30", "en": "Extra learning storage 5 GB × 2 — monthly subscription, 2026-11-01 to 2026-11-30"}}
 ],
 "price_gross": 1940.0, "period": "month", "period_start": "2026-11-01", "period_end": "2026-11-30", "due_date": "2026-11-01",
 "expires_at": "2027-01-30T21:59:59Z",
 "return_url": "https://nour.ecms.tadreb.live/admin/subscription/result/6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11", "lang": "ar"}
```

A mid-period change (ECMS's order kind `change`: the days charged are [today, the current period end]) — its lines are
already prorated by ECMS (§24.6); Odoo never prorates:

```json
{"…": "§18.1's fields", "order_name": "ORD-2026-000032", "period": "month", "period_start": "2026-11-19", "period_end": "2026-11-30",
 "due_date": "2026-11-19", "expires_at": "2026-11-21T21:59:59Z",
 "lines": [
   {"product_code": "ECMS-LRN-M", "quantity": 1, "price_unit_gross": 200.0,
    "description": {"ar": "ترقية إلى باقة التعلّم — 12 يومًا من 2026-11-19 إلى 2026-11-30", "en": "Upgrade to the Learning plan — 12 days, 2026-11-19 to 2026-11-30"}},
   {"product_code": "ECMS-STG5-M", "quantity": 2, "price_unit_gross": 60.0,
    "description": {"ar": "مساحة تعلّم إضافية 5 جيجابايت × 2 — 12 يومًا من 2026-11-19 إلى 2026-11-30", "en": "Extra learning storage 5 GB × 2 — 12 days, 2026-11-19 to 2026-11-30"}}
 ],
 "price_gross": 320.0}
```

Response `data` (`OdooCreateOrderData`, unchanged): `{"order": <§17 + lines, state "open">, "created": true}`.

Rules (in addition to §18.1, which all still apply):
- **Exactly one of `product_code` and `lines`.** Both, or neither → `400 invalid_field` (field `lines`).
- `lines`: a list of **1 to 10** objects (`max_lines`, §24.4) with exactly the keys `product_code`, `description`,
  `quantity`, `price_unit_gross`, in the order they are to appear on the invoice. The same product may appear on two lines.
  - `product_code`: `^[A-Z0-9-]{1,32}$`; a product of the environment's company (as §18.1: `ecms_product_code`), else
    **`404 product_not_found`** with `data: {"product_code": "<the first unknown one>"}` (ECMS upserts it first, §10.3:
    `retry`). Nothing is stored.
  - `quantity`: an integer, 1–100.
  - `price_unit_gross`: VAT included, positive, at most 2 decimals, ≤ 1,000,000,000.
  - `description`: `{"ar": …, "en": …}`, each ≤ 512, at least one non-empty (the invoice line's name in the partner's
    language, else the other).
  - **The line total** = `price_unit_gross × quantity` rounded to the currency (2 decimals, half up — §24.6). **Σ line
    totals must equal `price_gross` exactly** → else `400 invalid_field` (field `lines`, `the line totals must add up to
    price_gross.`).
- **Snapshot at create** (§18.1's): the environment's ECMS tax applied to EACH line, `compute_all(price_unit_gross,
  quantity=quantity)` price included; **Σ `total_included` must equal `price_gross`**, else `503
  environment_not_configured` (nothing stored, as v1.2). The order stores its lines with Odoo's split per line.
- **Natural key** (§18.1): a repeat with ANOTHER key but the same ref, client, environment, customer, `price_gross`,
  period AND the same lines (product, quantity, unit price, in order) answers the existing order with `created: false`;
  different lines → `409 order_ref_conflict`. A replay (same key) answers the first reply. Since cart 19.0.1.2.1 (the
  second Phase 10 review) a v1.3 request (`product_code`) compares the same way, as its one line `[(product_code, 1,
  price_gross)]`: another product, or an order of several lines → `409 order_ref_conflict`.
- **EGP only** (api 19.0.1.5.1): an environment whose company does not keep its books in EGP is not configured — every
  booking write answers `503 environment_not_configured` and `get_config.cart.available` is false. ECMS refuses any
  order / invoice whose `currency` is not `EGP` too (never offered, never applied; readiness `currency_egp`).
- `description` (the order's own, §18.1) stays required: the order's title in «ECMS Pro › الطلبات» and the invoice's
  narration.
- `invalid_field` messages (new): `lines must be a list of 1 to 10 lines with product_code, description, quantity and
  price_unit_gross.`, `give either product_code or lines, not both.`, `lines[<i>].product_code must be 1 to 32
  uppercase letters, digits or dashes.`, `lines[<i>].quantity must be an integer from 1 to 100.`,
  `lines[<i>].price_unit_gross must be a positive number with at most 2 decimals.`, `lines[<i>].description must be
  {"ar": …, "en": …} with a non-empty text of at most 512 characters.`, `the line totals must add up to price_gross.`
  (`data.field` = `lines`, or `lines[<i>].<key>`).
- **Dry run:** §18.1's fixture with `lines` echoed and each line's split computed locally (`amount_untaxed =
  round(amount_gross / 1.14, 2)`, `amount_tax = amount_gross − amount_untaxed`); the order's amounts are the sums.

### 24.2 The products (ECMS upserts them with §10.3, unchanged)

| Code | Name (en / ar) | `period` | What |
|---|---|---|---|
| `ECMS-STD-M` / `ECMS-STD-Y` | ECMS Pro (Basic plan) monthly / yearly subscription — «اشتراك ECMS Pro (الباقة الأساسية) الشهري / السنوي» | month / year | «الباقة الأساسية» (the existing products; the name gains the plan from Phase 10: one new `upsert_product` op key, Odoo renames them) |
| `ECMS-LRN-M` / `ECMS-LRN-Y` | ECMS Pro (Learning plan) monthly / yearly subscription — «اشتراك ECMS Pro (باقة التعلّم) الشهري / السنوي» | month / year | «باقة التعلّم» |
| `ECMS-STG5-M` / `ECMS-STG5-Y` | Extra learning storage 5 GB — monthly / yearly — «مساحة تعلّم إضافية 5 جيجابايت — شهري / سنوي» | month / year | the storage pack (per pack) |

- The codes come from the price rows (`plan_prices.odoo_product_code`, `addon_prices.odoo_product_code`); **every price
  carries its own code from Phase 10** (an empty plan code still falls back to `ECMS-STD-*` for the Basic plan only;
  ECMS refuses another plan's price without its own code, and two active prices sharing a code).
- **A prorated line uses its item's own product** — the upgrade's line is the target plan's product, a pack bought
  mid-period is the pack's product — with a description that names the days (§24.1's second example). There is no
  separate "upgrade" product: revenue by product stays meaningful (the upgrade is Learning-plan revenue).
- Odoo's product price stays 0 (the price travels with each line, §10.3); taxes are the environment's VAT 14 % included.

### 24.3 The order object (§17) — `lines`

From v1.4 every order object carries `lines` (an order created by a v1.3 request: one line of its product, quantity 1,
at `price_gross`):

```json
"lines": [
  {"product_code": "ECMS-LRN-M", "description": {"ar": "باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30", "en": "Learning plan — monthly subscription, 2026-11-01 to 2026-11-30"},
   "quantity": 1, "price_unit_gross": 1640.0, "amount_gross": 1640.0, "amount_untaxed": 1438.6, "amount_tax": 201.4},
  {"product_code": "ECMS-STG5-M", "description": {"ar": "…", "en": "…"},
   "quantity": 2, "price_unit_gross": 150.0, "amount_gross": 300.0, "amount_untaxed": 263.16, "amount_tax": 36.84}
]
```

`amount_gross` = the line total (§24.1); `amount_untaxed` / `amount_tax` = Odoo's split of that line. The order's
`amount_untaxed` / `amount_tax` are the sums of its lines' (so they may differ by 0.01 from `round(price_gross / 1.14,
2)` — §24.6). Never card data, never a display (§17).

### 24.4 `get_config.cart` (v1.4)

```json
"cart": {"available": true, "card_entry": "fawry_plugin", "saved_cards": true, "methods": ["card", "pay_at_fawry", "wallet", "myfawry"],
         "reference_hours": 48, "card_mode": "server_side", "lines": true, "max_lines": 10}
```

`lines: true` = `create_order` takes `lines[]`; `max_lines` = the most lines one order takes (10; ECMS never sends more
than min(`max_lines`, 10) — the second Phase 10 review). Absent (a v1.3 cart addon) = false. Dry run: `"lines": true, "max_lines": 10` (validation only). ECMS's readiness item `cart_lines`
(informative) shows it; without it packs and mid-period changes are not offered.

### 24.5 The invoice at payment and the invoice object (§10.5) — `lines`

- **Booking** (§19.7 / §21.2 unchanged otherwise): the invoice Odoo creates at payment has ONE product line per order
  line, in the order's sequence: the line's product, its description (`description[lang]`, else the other), its
  `quantity`, `price_unit = price_unit_gross`, the environment's VAT 14 % included. `booking_error: amount_mismatch` when
  the invoice's total ≠ `price_gross` (§17, unchanged).
- **The invoice object** of `get_invoice(s)` gains `lines` (for every ECMS invoice — a v1.1 `create_invoice` one has one
  line), the `display_type = 'product'` move lines in sequence order (`OdooInvoiceLine`):

```json
"lines": [{"product_code": "ECMS-LRN-M", "description": "باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30", "quantity": 1,
           "price_unit_gross": 1640.0, "amount_total": 1640.0, "amount_untaxed": 1438.6, "amount_tax": 201.4}]
```

  `product_code` is the product's `ecms_product_code` (empty string for a line an accountant added without one).
- **ECMS's checks at payment** (`order-apply.ts`, B1): unchanged — the invoice total equals `expected_gross`, Σ payments ≥
  total — PLUS, when `invoice.lines` is present, Σ `amount_total` per `product_code` equals Σ of the order's lines of that
  product: else `billing_amount_mismatch` (`at: lines`), never applied (the money is mirrored for a human).

### 24.6 Rounding (both sides)

- Amounts are EGP with 2 decimals; every rounding is **half up to the piastre** (Odoo: `currency.round` with the EGP
  rounding 0.01; ECMS: `@ecms/shared` `toPiastres` / `saasLineAmount`).
- A line's total = round(`price_unit_gross` × `quantity`, 2); since `price_unit_gross` has at most 2 decimals and
  `quantity` is an integer, this is exact.
- VAT is included: per line, `amount_untaxed = round(amount_gross / 1.14, 2)`, `amount_tax = amount_gross −
  amount_untaxed` (Odoo's default `round_per_line`; a company on `round_globally` may split a cent differently — totals
  are never affected). ECMS asserts only gross totals and `amount_untaxed + amount_tax = amount_gross`, never the split.
- **Proration is ECMS's** (`saasProrate`): per unit, round((full-period list delta) × days ÷ period days) half up to the
  piastre, then × quantity. Odoo receives the prorated unit price as `price_unit_gross` and never recomputes it.

### 24.7 The ECMS side (§22.2 continued)

- Op keys unchanged: `create_order-<order ref>-1` (`params` = the exact data with `lines`, so an in-doubt resend matches);
  `upsert_product` per product code before the create (one op per distinct code, §15).
- `billing_lines` (platform migration 0018) holds the lines ECMS decided (the order's); the mirror invoice reads its
  order's lines. Documents of earlier releases have none: read as one plan line (`saasLegacyPlanLine`).
- A `change` order is valid for its Cairo day (its proration counts that day): `expires_at` = the end of the Cairo day
  of `due_date` + 2 days (a Pay-at-Fawry reference may complete), and ECMS voids an unpaid one with no live attempt after
  its day (`cancel_order`, reason `repriced`).
- The second Phase 10 review: the answer to `create_order` is checked BEFORE the payment is offered — its `currency`
  is `EGP` and its `lines` equal ECMS's per product (quantity × unit price; an order sent with `lines` whose answer has
  none counts as different); otherwise the order is marked `mismatch` (never payable) and `billing_amount_mismatch`
  `at: create` / `currency` is raised. At payment an order sent with `lines` whose invoice has no `lines` is never
  applied (`at: lines`, `missing`), nor one whose order / invoice currency is not `EGP`.

### 24.8 The fake (`apps/api/test/fakes/fake-odoo-server.ts`, v1.4; T1)

Every rule above, and:

| Control | Effect |
|---|---|
| `/__env {lines: false}` | a v1.3 cart addon: `get_config.cart` without `lines` / `max_lines`; a `create_order` with `lines` answers `400 invalid_field` (field `product_code`) |
| `/__env {linesDrift: {product_code, delta}}` | the invoice booked at payment books that product's line `delta` EGP off (the per-line mismatch; the total drifts too unless `compensate: true` moves the delta to another line) |
| `GET /__orders` | also the lines of each order |
| `/__env {currency}` | the currency of get_config / ping / every order and invoice (`EGP`); another one = not configured (§24.1 «EGP only») |
| `/__env {linesEchoDrift: {product_code, quantity?, price_unit_gross?}}` | the order objects echo that product's line with another quantity / unit price (ECMS compares create_order's echo with its own lines before offering the payment) |

`bookingDrift` (§22.5) keeps acting on the total. Spec: `apps/api/test/fakes/fake-odoo-cart.spec.ts` (+ a lines
section).

### 24.9 Odoo's side (O1: what the addons store)

- `mf.ecms.billing.order.line` (`mf_ecms_billing_cart`): `order_id` (cascade), `sequence`, `product_id`, `description`
  (the JSON of both texts, or two fields), `quantity`, `price_unit_gross`, `amount_gross`, `amount_untaxed`, `amount_tax`;
  read-only in the UI, shown on the order's form. The order keeps `product_id` = its FIRST line's product (views and
  reports of v1.3 keep working); an order created before 19.0.1.2.0 has no line rows: it reads as one line of its
  `product_id` at `price_gross` (no data migration needed; a post-migration MAY create them).
- The booking (`_ecms_book` → `mf_ecms_billing_api._ecms_build_invoice`) takes the lines (`[(product, description,
  quantity, price_unit)]`); a v1.3 order passes its one line. The amount checks of §24.1 / §24.5 run on the sums.
- The natural-key comparison of §24.1 includes the lines; the idempotency ledger stores the request as before (no card
  data exists in it).
