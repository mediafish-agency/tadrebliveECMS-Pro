# Card data in ECMS Pro (PCI DSS) — skeleton

> Step 0 `C0` of `docs/CART-PAYMENTS-PLAN.md` (owner decision 3, 2026-10-20: the card form is inside ECMS, SAQ-D is
> accepted, exposure is minimized). This is the skeleton: B2 records the controls as built, D1 completes it after
> integration, R reviews it. The wire rules are `docs/ODOO-ECMS-API.md` §19.2 and §22.3.

## 1. Scope

- **What is card data here:** the card number (PAN), its expiry, the CVV and the holder name typed into
  `subscription/pay/:ref/card`; also, by our own rule, the mobile-wallet phone of an R2P payment.
- **Where it travels:** the browser → `POST /api/subscription/orders/:ref/pay/card` (ECMS API, Caddy TLS) → Odoo
  `/ecms/api/v1` `init_payment` (TLS) → Fawry (tokenize + `CARD_TOKEN` charge, 3DS). One synchronous request; nothing
  is queued.
- **Systems in scope:** the ECMS web app (the card page and its script), the ECMS API process and its host (the VPS),
  Caddy, Odoo (`mf_ecms_billing_api`, `mf_ecms_billing_cart`, `mf_payment_fawry`), Cloudflare (DNS only — to confirm,
  §6). Out of scope by design: the database servers, backups, logs, the outbox, the call log (nothing of a card reaches
  them; §3 proves it).

## 2. The rule

Card data is **never stored, logged, queued, hashed, echoed or traced** — by ECMS or by Odoo. It exists only in the
memory of the one request that carries it, and only for as long as that request runs.

## 3. Controls (ECMS) — as built by B2 (`cart-api`)

| # | Control | Where | Proven by |
|---|---|---|---|
| 1 | The card route — and the wallet route (an R2P phone) — has its own 4 KB strict JSON parser **without** `verify` (`cardBodyParser`, registered before the global parser, which then skips the finished request): no `rawBody` is kept; another content type, a malformed or an oversized body is answered `400 card_invalid` / `413` with a fixed text, the parser's error (which quotes the body) dropped unlogged | `core/http/app-setup.ts`, `commerce/billing/orders/pci.ts` | `billing-saas/pci/card-data.int.spec.ts` (a spy after the parsers: no rawBody on 10+ card / wallet requests) |
| 2 | Strict validation with fixed codes `card_number` / `card_expiry` / `card_cvv` (issues carry paths only); Luhn, 13–19 digits, a future expiry, a 3–4 digit CVV; Arabic-Indic / Persian digits converted, spaces and dashes stripped | `commerce/billing/orders/card-input.ts` | idem |
| 3 | The card is held in a `CardInput` (a saved card's CVV in a `CvvInput`, an R2P phone in a `WalletPhone`) whose fields are private (`#`) and whose `toJSON()`, `toString()` and `[inspect.custom]` answer `'[card]'`; `wire()` builds the object of the ONE init_payment request inside the call, `wipe()` blanks it afterwards, and the request body is wiped right after it was read (`wipeBody`) | `commerce/billing/orders/card-input.ts` | idem |
| 4 | `Cache-Control: no-store` + `Pragma: no-cache` on every `/api/subscription/orders*` and `/api/subscription/saved-cards*` answer, errors included (`cartNoStore`); fixed error texts — the card errors name the FIELD, never its value; an unexpected failure on the card / wallet route becomes a `PaymentPathError` (503 `billing_unavailable`) and only the error's CLASS is logged | `commerce/billing/orders/pci.ts`, `center-orders.controller.ts`, `errors.ts` | idem (an injected exception carrying the number) |
| 5 | Nothing of an attempt goes to the outbox (`init_payment` is never an op), the call log (`billing_calls`: callname, code, ms, op key), `billing_events` (`init_payment:start` with `<method>:<n>`, then `init_payment:<method>:<status>`), `subscription_events` (a `note` `payment_started` with `{method, n}`) or `platform_audit`; `billing_orders.attempt` holds only `{key, n, method, state, reference, expires_at, error, needs_cvv, token_id, started_at}` and refuses card / phone / display keys (CHECK `billing_orders_attempt_chk`, migration 0012); the Odoo client keeps no request body and its errors carry no data | `order-payment.service.ts`, `odoo-client.ts`, `0012_billing_orders.sql` | idem (every platform and center table scanned) + `migration-0012.int.spec.ts` + the order property suite (P4) |
| 6 | Throttles: 5/min per client on the card route; per tenant ≤ 10 card attempts and ≤ 5 declines per hour → `429 too_many_attempts` + `ops_alert billing_card_abuse` | `center-orders.controller.ts`, `order-payment.service.ts` | idem |
| 7 | No core dumps: `LimitCORE=0` for `ecms-api` (systemd) | `deploy/` | OPS checklist |
| 8 | The browser: the card lives in component signals only (never a store, router state, storage or Transloco params), is cleared on submit / destroy / `pagehide`; no `console.*` in `cart/*`; the form has no `action`; the CSP is unchanged (QR = `data:` URIs, logos self-hosted, 3DS = a top-level navigation) | `apps/web/src/app/features/subscription/cart/**` (W1) | web specs + `e2e/subscription-cart.spec.ts` (+ `e2e/helpers/pci-scan.ts` over the API log and a `pg_dump`) |

## 4. Controls (Odoo) — O1 / O2 (to be completed)

- `billing_log.py`: card fields dropped at any depth, the wallet phone masked; `init_payment`'s audit row keeps only the
  allowlisted keys; its reply masks `redirect_url` / `deep_link` and drops the QR images.
- `billing_api.py`: `_sensitive_values()` (OTP code, PAN incl. 4-digit groups, CVV, wallet phone); no traceback for
  `init_payment` / `delete_saved_card` user errors.
- The idempotency ledger: `store_body=False`, the hash input excludes `card`, `cvv`, `wallet`.
- Tests: `mf_ecms_billing_cart/tests/test_pci.py` (log rows, ledger and hash input free of PAN / CVV / phone;
  `assertLogs` over every logger; no tracebacks).

## 5. Evidence (B2; D1 completes it)

- `apps/api/test/billing-saas/pci/card-data.int.spec.ts` (6 cases, the real HTTP stack): a 3DS card typed with spaces,
  the 422s (number, expiry, CVV, a number typed into the holder, an unknown key, a number sent as a JSON number), a
  decline, a frictionless card, a saved card + CVV, a timeout, an injected exception carrying the number and the CVV, a
  malformed / form-encoded / oversized body, an R2P wallet phone — then ZERO hits for each PAN (plain, spaced, dashed,
  last 12 digits), the CVV (as a value) and the wallet phone in everything the process wrote (every log level on), in
  every row of every platform table and of the center's database, and in every response; no rawBody on the card /
  wallet routes; every cart answer no-store; the fake Odoo saw the last 4 digits (and only those).
- A mutation check (2026-10-20): logging init_payment's data in the payment service makes the spec fail with six hits
  (the PAN, its last 12, the two other cards, the CVV, the wallet phone).
- To come (T1 / W1): the e2e PCI scan over the API log and a `pg_dump` (`e2e/helpers/pci-scan.ts`).

## 6. Owner items (SAQ-D)

- ASV scans of the public hosts; a yearly penetration test; script monitoring of the payment page (PCI DSS 6.4.3 /
  11.6.1); the Cloudflare scope (DNS only?); `LimitCORE=0` on Odoo too; Fawry's approval of server-side card charges and
  any attestation it requires (the fallback for cards only: Fawry's hosted page).

## 7. Incident response (to be completed)

- What to do if card data is ever found in a log, a table or a backup: rotate, purge, notify (Fawry, the acquirer).
