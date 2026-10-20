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

## 3. Controls (ECMS) — as built by B2 (to be completed)

| # | Control | Where | Proven by |
|---|---|---|---|
| 1 | The card route has its own 4 KB JSON parser **without** `verify`: no `rawBody` is kept; a parse error never echoes the body | `core/http/app-setup.ts` | `billing-saas/pci/card-data.int.spec.ts` |
| 2 | Strict validation with fixed codes `card_number` / `card_expiry` / `card_cvv` (issues carry paths only); Luhn, 13–19 digits, a future expiry, a 3–4 digit CVV; Arabic-Indic / Persian digits converted, spaces and dashes stripped | `commerce/billing/orders/card-input.ts` | idem |
| 3 | The card is held in a `CardInput` wrapper whose `toJSON()` and `[inspect.custom]` answer `'[card]'`: a stray log line or serialization prints nothing | idem | idem |
| 4 | `Cache-Control: no-store` + `Pragma: no-cache` on every `/api/subscription/orders*` and saved-card response; fixed error texts (`PaymentPathError`) | `commerce/billing/orders/pci.ts` | idem |
| 5 | Nothing of an attempt goes to the outbox (`billing_ops.params`), the call log (`billing_calls`), `billing_events`, `subscription_events` (only `{method, n}`) or `platform_audit`; `billing_orders.attempt` refuses card / phone / display keys (a CHECK, migration 0012) | `order-payment.service.ts`, `0012_billing_orders.sql` | idem + `migration-0012.int.spec.ts` |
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

## 5. Evidence (to be completed by B2 / D1)

- The PCI spec's run (the paths covered: success, 422, an Odoo error, a transport error, an injected exception) and its
  zero-hit assertions (PAN, spaced PAN, last 12 digits, CVV) over the captured logs, every platform table and the
  responses.
- The e2e PCI scan over the API log and a `pg_dump`.

## 6. Owner items (SAQ-D)

- ASV scans of the public hosts; a yearly penetration test; script monitoring of the payment page (PCI DSS 6.4.3 /
  11.6.1); the Cloudflare scope (DNS only?); `LimitCORE=0` on Odoo too; Fawry's approval of server-side card charges and
  any attestation it requires (the fallback for cards only: Fawry's hosted page).

## 7. Incident response (to be completed)

- What to do if card data is ever found in a log, a table or a backup: rotate, purge, notify (Fawry, the acquirer).
