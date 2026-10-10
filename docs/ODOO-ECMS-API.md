# ECMS ↔ Odoo billing channel: API contract v1

| | |
|---|---|
| Version | **v1**, wire `schema_version: "1.0"`; frozen at Phase 1 step 0 (`p1-0`, branch `saas-p1-0`, 2026-10-08) |
| Source | `docs/SAAS-DESIGN.md` §3.1–3.9 (decisions), this file (the wire contract) |
| Owner | the p1-0 lead. **Read-only** for O1 (the Odoo addons `mf_ecms_billing_api` + `mf_ecms_billing_otp`) and A1 (the ECMS client `apps/api/src/commerce/odoo/**`, the fake `apps/api/test/fakes/fake-odoo-server.ts`) |
| Frozen | §1–§9 (transport, authentication, envelope, errors, idempotency, environments, conventions, `ping`, `send_otp`) |
| Draft | §10–§11 (the Phase 2 callnames and callbacks): frozen as v1.1 at Phase 2 step 0 (`p2-0`) |

The addon's own `doc/API.md` (`$O/mediafish/mediafish_ecms_app/mf_ecms_billing_api/doc/API.md` (the modules live in their own repo `mediafish_ecms_app` since 2026-10-10; production Odoo = https://api.tadreb.live)) mirrors this file
and adds Odoo-internal detail (models, setup, deployment). Where the two differ, this file wins: the WP that finds a
difference reports it to the lead, who fixes one side. A change to a frozen section is a new version section here
(v1.1, v2…), never an in-place edit; additive response keys are allowed in a minor version and clients ignore unknown
keys.

ECMS-side shapes derived from it live in `@ecms/shared` `commerce.ts`: `OdooEnvironment`, `ODOO_OTP_REASONS`,
`OdooPingResult` / `odooBillingReady()` (the admin «اختبار الاتصال» answer), `OdooTestOtpRequest` / `Response`,
`otpSendKey()`, `OTP_PREFER`, `OTP_PURPOSES`.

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
| `schema_version` | string | `"1.0"` |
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
| 409 | `request_in_progress` | **reserved** (not emitted by v1) | transient: retry later with the same key |
| 400 | `invalid_request` | an Odoo validation error inside a call | no retry, alert |
| 500 | `internal_error` | unexpected; rolled back | transient: retry with the same key |
| 501 | `otp_not_installed` | `send_otp` without `mf_ecms_billing_otp` | OTP delivery unavailable: signup falls back to `assisted` |
| 501 | `not_implemented` | a Phase 2 callname before O2 is deployed | billing stays off |
| 502 / 503 | (Phase 2, §10) | provider or configuration | transient: retry with the same key |

Phase 2 adds `environment_not_configured`, `customer_not_found`, `customer_ref_conflict`, `product_not_found`,
`invoice_not_found`, `invalid_return_url`, `invoice_ref_conflict`, `invoice_paid`, `payment_pending`,
`invoice_cancelled`, `invoice_not_posted`, `no_pending_reference`, `invalid_amount`, `provider_error`,
`template_not_found` (draft, §10).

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
- Phase 2 natural keys: `create_invoice` also locks `ecms_invoice_ref` (`pg_advisory_xact_lock(hashtext(ref))`): the
  same ref under another key returns the existing move when `price_gross` matches, else `409 invoice_ref_conflict`.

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

## 7. Wire conventions

- Amounts: JSON numbers in the currency precision (EGP, 2 decimals), always with `currency`; unknown money is `null`.
- Dates `"YYYY-MM-DD"`; date-times ISO 8601 UTC with `Z`.
- Phones E.164 (`+201012345678`); languages `"ar"` | `"en"`; localized texts `{"ar": "…", "en": "…"}`.
- Odoo ids are integers of the environment's database (`0` in a dry run).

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
portal_payment_enabled.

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

## 10. Phase 2 callnames (DRAFT — frozen as v1.1 at `p2-0`; answered `501 not_implemented` until then)

Common rules: writes take `idempotency_key` (§5); a client only sees its own customers, invoices and events of the
call's environment.

| Callname | Kind | Input → output |
|---|---|---|
| `get_config` | read | → payment methods, pay page base URL, journal / tax names, `portal_payment_enabled` |
| `upsert_customer` | write | `{ecms_ref: 'ecms:<instance>:<env>:<tenantId>', name, name_en?, phone_e164, email?, vat?, national_id?, address?, lang}` → `{partner_id, created}`; matches on `ecms_ref` only (never by phone), globally unique |
| `upsert_product` | write | `{code: 'ECMS-STD-M' \| 'ECMS-STD-Y', name L, period}` → a service product with the VAT-included tax |
| `create_invoice` | write | `{idempotency_key, ecms_invoice_ref, customer_ref, product_code, description L, price_gross, period_start, period_end, invoice_date, due_date, return_url, lang, send_email?}` → `{move_id, name, amount_total, amount_untaxed, amount_tax, amount_residual, payment_state, pay_url}`; posted, portal token ensured; `return_url` must match the client's regex |
| `get_invoice` / `get_invoices` | read | `{ecms_invoice_ref}` / `{refs ≤ 100}` → state, payment_state, residual, `environment`, `payments[]`, `pending_transactions[]`, `overpaid_amount`, `pdf_url` |
| `list_events` | read | `{cursor, limit ≤ 200}` → `{events[{event_id, type, ecms_invoice_ref, occurred_at}], next_cursor}` (kept 30 days) |
| `refresh_pay_link` | read | `{ecms_invoice_ref}` → `{pay_url}` |
| `cancel_pending_reference` | write | `{idempotency_key, ecms_invoice_ref}` → cancels a pending Pay-at-Fawry charge |
| `cancel_invoice` | write | `{idempotency_key, ecms_invoice_ref, reason}`: unpaid → draft + cancel, or a full credit note when the journal is locked / sent to ETA; paid → `409 invoice_paid`; pending → `409 payment_pending` |
| `credit_invoice` | write | `{idempotency_key, ecms_invoice_ref, amount?, reason}` → a credit note (refunding the money stays manual) |
| `send_notification` | write (2b) | `{idempotency_key, phone_e164, template_code, lang, params}` through WhatsApp utility templates or SMS |

## 11. Callbacks Odoo → ECMS (DRAFT, Phase 2)

`POST https://ecms.tadreb.live/api/public/billing/odoo-events` (`API.saas.odooEvents`, any host, `@AnyHost()
@Public()`, raw body). Body `{event_id, type, occurred_at, environment, data: {ecms_invoice_ref}}` — **no amounts and
no states**; headers `X-ECMS-Event-Id`, `X-ECMS-Timestamp`, `X-ECMS-Signature: v1=hex(HMAC_SHA256(callback_secret, ts
+ "." + rawBody))`. ECMS checks the timestamp (±300 s), the HMAC (constant time), dedupes on `event_id`, enqueues a
`get_invoice` pull and answers 204; states change only from a pulled invoice of the current environment. Retries at
1 m, 5 m, 15 m, 1 h, 6 h, 24 h, then the event is dead; `list_events` polling every 5 minutes is the fallback.

## 12. The ECMS fake (`apps/api/test/fakes/fake-odoo-server.ts`, A1)

Built on Node built-ins like `test/lms/fake-lms-server.ts`, stateful, with the full §5 semantics (including one key per
`send_count`). Phase 1 needs `ping` and `send_otp`, the §2 validation order and the §4 codes, plus the control
endpoints `/__reset`, `/__calls`, `/__faults {callname, kind: timeout|drop_response|http500|rpc_error|envelope,
times}`, `/__otp` (the deliveries with their codes, for e2e: the only place a code may be readable, and only in the
fake), `/__clock`, `/__env`. Phase 2 adds `/__pay`, `/__pending`, `/__callbacks`.
