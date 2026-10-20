# Card data in ECMS Pro (PCI DSS)

> Cart payments (`docs/CART-PAYMENTS-PLAN.md`, owner decision 3, 2026-10-20): the card form is inside ECMS, **SAQ-D is
> accepted, exposure is minimized**. C0 wrote the skeleton, B2 the ECMS controls, O1 / O2 the Odoo ones; the integration
> QA (docs/CONTRACTS.md «Cart payments — integration QA») reviewed them adversarially, fixed what it found (§3 rows 1
> and 7) and completed this file. The wire rules are `docs/ODOO-ECMS-API.md` §19.2 and §22.3.

## 1. Scope

- **What is card data here:** the card number (PAN), its expiry, the CVV and the holder name typed into
  `subscription/pay/:ref/card`; also, by our own rule, the mobile-wallet phone of an R2P payment.
- **Where it travels:** the browser → `POST /api/subscription/orders/:ref/pay/card` (ECMS API behind Caddy, TLS) → Odoo
  `/ecms/api/v1` `init_payment` (TLS) → Fawry (tokenize + `CARD_TOKEN` charge, 3DS). One synchronous request; nothing
  is queued. A saved card travels as its Odoo token id plus the CVV.
- **Systems in scope:** the ECMS web app (the card page and its scripts), the ECMS API process and its host (the VPS
  162.243.84.124), Caddy, Cloudflare (DNS only — to confirm, §6), Odoo api.tadreb.live (`mf_ecms_billing_api`,
  `mf_ecms_billing_cart`, `mf_payment_fawry`, the mobile payable rails) and its host. **Out of scope by design** (no card
  data reaches them, §5 proves it): the shared database server, the backups (local and off-site), the logs, the
  outbox, the call log, Spaces / the CDN, ecms-site.

## 2. The rule

Card data is **never stored, logged, queued, hashed, echoed or traced** — by ECMS or by Odoo. It exists only in the
memory of the one request that carries it, and only for as long as that request runs.

## 3. Controls (ECMS)

| # | Control | Where | Proven by |
|---|---|---|---|
| 1 | The card route — and the wallet route (an R2P phone) — has its own 4 KB strict JSON parser **without** `verify` (`cardBodyParser`, registered before the global parser, which then skips the finished request): no `rawBody` is kept; another content type, a malformed or an oversized body is answered `400 card_invalid` / `wallet_phone` / `413` with a fixed text, the parser's error (which quotes the body) dropped unlogged. **The match is case-insensitive on a path with repeated slashes collapsed** (integration fix: Express routes `…/PAY/CARD` to the card route, which used to reach it through the global parser — rawBody kept) | `core/http/app-setup.ts`, `commerce/billing/orders/pci.ts` | `billing-saas/pci/card-data.int.spec.ts` (a spy after the parsers: no rawBody on 10+ card / wallet requests), `card-path-variants.int.spec.ts` (upper / mixed case, trailing slash) |
| 2 | Strict validation with fixed codes `card_number` / `card_expiry` / `card_cvv` (issues carry paths only); Luhn, 13–19 digits, a future expiry, a 3–4 digit CVV; a holder with a digit refused (a number typed there never travels); Arabic-Indic / Persian digits converted, spaces and dashes stripped | `commerce/billing/orders/card-input.ts` | idem |
| 3 | The card is held in a `CardInput` (a saved card's CVV in a `CvvInput`, an R2P phone in a `WalletPhone`) whose fields are private (`#`) and whose `toJSON()`, `toString()` and `[inspect.custom]` answer `'[card]'`; `wire()` builds the object of the ONE init_payment request inside the call, `wipe()` blanks it afterwards, and the request body is wiped right after it was read (`wipeBody`) | `commerce/billing/orders/card-input.ts` | idem |
| 4 | `Cache-Control: no-store` + `Pragma: no-cache` on every `/api/subscription/orders*` and `/api/subscription/saved-cards*` answer, errors included (`cartNoStore`, case-insensitive too); fixed error texts — the card errors name the FIELD, never its value; an unexpected failure on the card / wallet route becomes a `PaymentPathError` (503 `billing_unavailable`) and only the error's CLASS is logged | `commerce/billing/orders/pci.ts`, `center-orders.controller.ts`, `errors.ts` | idem (an injected exception carrying the number) |
| 5 | Nothing of an attempt goes to the outbox (`init_payment` is never an op), the call log (`billing_calls`: callname, code, ms, op key), `billing_events` (`init_payment:start` with `<method>:<n>`, then `init_payment:<method>:<status>`), `subscription_events` (a `note` `payment_started` with `{method, n}`) or `platform_audit`; `billing_orders.attempt` holds only `{key, n, method, state, reference, expires_at, error, needs_cvv, token_id, started_at}` and refuses card / phone / display keys (CHECK `billing_orders_attempt_chk`, migration 0012); the Odoo client keeps no request body and its errors carry no data | `order-payment.service.ts`, `odoo-client.ts`, `0012_billing_orders.sql` | idem (every platform and center table scanned) + `migration-0012.int.spec.ts` + the order property suite (P4) |
| 6 | Throttles: 5/min per host + client IP on the card route (10/min the other methods); per tenant ≤ 10 card attempts and ≤ 5 declines per hour → `429 too_many_attempts` for an hour + `ops_alert billing_card_abuse` | `center-orders.controller.ts`, `order-payment.service.ts` | idem; `money-flow-orders.int.spec.ts` |
| 7 | No core dumps: `LimitCORE=0` for `ecms-api` (integration fix: the unit never had it) | `deploy/systemd/ecms-api.service`; the live unit's drop-in `docs/OPS.md` §2.8 step 3.3 | `scripts/test/deploy.spec.ts`; `systemctl show ecms-api -p LimitCORE` on the VPS |
| 8 | The browser: the card lives in component signals only (never a store, router state, storage or Transloco params), is cleared on submit / destroy / `pagehide`; no `console.*` in `cart/*`; the form has no `action`; the inputs carry no `name`; the CSP is unchanged (QR = `data:` URIs, logos self-hosted, 3DS = a top-level navigation) | `apps/web/src/app/features/subscription/cart/**` (W1) | `cart/cart-pci.spec.ts`, `e2e/subscription-cart.spec.ts` (+ `e2e/helpers/pci-scan.ts` over the API log and a `pg_dump`) |
| 9 | Where the browser may be sent: a 3DS URL only https on `atfawry.com` / `*.atfawry.com` / `atfawry.fawrystaging.com` (no userinfo, no backslash, no whitespace, port 443; checked by the API and again by the browser's own URL parser; the fake's loopback page only outside production); a deep link only `myfawry://` / `fawry://`; a QR only a base64 `data:image/…` | `@ecms/shared` `isFawryRedirectUrl` / `MYFAWRY_DEEP_LINK_RE`, `order-payment.service.ts`, `cart/fawry-urls.ts` | `packages/shared/test/saas-orders.spec.ts`, `cart/fawry-urls.spec.ts` |

## 4. Controls (Odoo; `mediafish_ecms_app` branch `ecms-cart`, `mf_ecms_billing_api` 19.0.1.4.0 + `mf_ecms_billing_cart`)

- **The audit row** (`billing_log.py`): card fields (`card`, `cvv`, `cvc`, `pan`, `card_number`, `expiry_*`) dropped at
  any depth, the wallet phone masked; `init_payment`'s request keeps only the allowlist (`idempotency_key`,
  `ecms_order_ref`, `method`, `token_id`, `wallet.subtype`); its reply cuts `redirect_url` / `deep_link` to scheme and
  host and drops the QR images.
- **The server log** (`billing_log_guard.py`): while the gateway answers a request carrying an OTP code, a card or a
  wallet number, EVERY log record created in that request — any logger (mf_payment_fawry's charge payloads, the rails'
  tracebacks, Odoo's own) — has the literal secrets (`_sensitive_values`: the PAN in all its spellings incl. 4-digit
  groups, the CVV standing alone, the wallet number) replaced by `***` and its traceback withheld (the class only).
  Installed in the log record factory, so every handler sees the rewritten record.
- **The idempotency ledger:** `init_payment` stores no body (`store_body=False`) and its params hash leaves out
  `card`, `cvv`, `wallet` (F5); a replay is rebuilt from the attempt's transaction.
- **Fawry's texts never leave Odoo:** every outcome is rewritten to the fixed codes of §19.2 / §20; errors name a FIELD.
- **The card context** (`fawry_*` keys through which the rails hand the card to `mf_payment_fawry`) is dropped before
  the order's own work (invoice, payment, chatter, events).
- **Saved cards:** `payment.token` holds Fawry's token, the brand and the last four digits only; a token is usable only
  by its own partner on its own provider.
- **Tests:** `mf_ecms_billing_cart/tests/test_pci.py` (every log record of every logger at DEBUG via `assertLogs`, the
  replies, the HMAC inputs, every table — no PAN, CVV or wallet number; no traceback), `mf_ecms_billing_api/tests/
  test_security.py` (the guard, the redaction). 236 tests green on `ecms-cart` 7e18c1b.

## 5. Evidence

- **ECMS, unit + integration** (integration QA HEAD; numbers in docs/CONTRACTS.md «Cart payments — integration QA»):
  - `apps/api/test/billing-saas/pci/card-data.int.spec.ts` (6 cases, the real HTTP stack): a 3DS card typed with spaces,
    the 422s (number, expiry, CVV, a number typed into the holder, an unknown key, a number sent as a JSON number), a
    decline, a frictionless card, a saved card + CVV, a timeout, an injected exception carrying the number and the CVV,
    a malformed / form-encoded / oversized body, an R2P wallet phone — then ZERO hits for each PAN (plain, spaced,
    dashed, last 12 digits), the CVV (as a value) and the wallet phone in everything the process wrote (every log level
    on), in every row of every platform table and of the center's database, and in every response; no rawBody on the
    card / wallet routes; every cart answer no-store; the fake Odoo saw the last 4 digits (and only those).
  - **Mutation check** (2026-10-20 by B2, again by the integration QA): logging init_payment's data in the payment
    service makes the spec fail (the PAN, its last 12, the other cards, the CVV, the wallet phone found).
  - `apps/api/test/billing-saas/pci/card-path-variants.int.spec.ts` (2): the card / wallet routes under every spelling
    Express routes to them; a malformed JSON body on another route never logged or echoed.
- **ECMS, end to end:** `e2e/subscription-cart.spec.ts` (every method, desktop + 390 px, Arabic + English) ends with
  `e2e/helpers/pci-scan.ts`: the PAN (plain, spaced, dashed, last 12) and the CVV over the API's whole log and a
  data-only `pg_dump` of every `ecms_*` database of the stack — 0 hits; the card inputs' `autocomplete` / `inputmode` /
  `dir`, no form `action`.
- **Odoo:** `test_pci.py` (above).
- **Production, at go-live** (`docs/OPS.md` §2.8 step 5): `journalctl -u ecms-api -o cat | sed -E 's/"timestamp":[0-9]{13}//' | grep -cE "[0-9]{13,19}"`
  after the QA card payments → 0 card numbers (reviewed by hand; the `sed` drops the JSON logger's 13-digit epoch-ms
  timestamp, which every line carries).

## 6. Owner items (SAQ-D)

What the code cannot do and an SAQ-D self-assessment needs — the owner's list:

1. **Fawry:** written approval of server-side card charges (direct card entry on ECMS, `CARD_TOKEN` + 3DS) and any
   attestation Fawry or its acquirer requires (an AOC, the SAQ itself); the fallback for cards only is Fawry's hosted
   page. Confirm the production provider is Server Side (plan F12).
2. **Scope and segmentation:** the card data environment = the VPS (ECMS API + Caddy) and the Odoo host. Document the
   network diagram and the data flow (§1). Confirm Cloudflare is **DNS only** for `*.ecms.tadreb.live` and
   `api.tadreb.live` (a proxied zone would put Cloudflare in scope).
3. **Vulnerability management:** quarterly **ASV scans** of the public hosts (`ecms.tadreb.live`, `*.ecms.tadreb.live`,
   `admin.ecms.tadreb.live`, `api.tadreb.live`); internal vulnerability scans; OS and Node / Odoo patching on a
   schedule (critical within 30 days).
4. **A yearly penetration test** (and after a significant change), application and network layers, segmentation
   included.
5. **Payment-page scripts (PCI DSS 6.4.3 / 11.6.1):** an inventory of every script the card page loads with its
   justification, an integrity mechanism (the SPA's own bundles, served under `script-src 'self'`), and change /
   tamper detection of the payment page's scripts and headers (weekly at least) — e.g. a monitored hash of the
   deployed card page's chunks and its CSP.
6. **Access control:** the console's owner / accounting accounts with TOTP (enforced); unique accounts on the VPS and
   on Odoo (no shared root); MFA for every administrative access to the VPS and to api.tadreb.live; quarterly access
   reviews; SSH keys only.
7. **Logging and monitoring:** central log retention ≥ 12 months (3 months immediately available) for the VPS and
   Odoo, daily log review (or alerting) of security events; time synchronization (NTP) on both hosts.
8. **Odoo host hardening:** `LimitCORE=0` (or `ulimit -c 0`) for the Odoo workers; Odoo's log level never `debug*` in
   production while cart payments run; `limit_time_real` ≥ 120 s; the database and filestore backups encrypted.
9. **The VPS:** the `ecms-api` core-dump drop-in (OPS §2.8 step 3.3); swap encrypted or off (memory pages could hold a
   card for one request); disk encryption where the provider allows it.
10. **Policies:** an information security policy, an incident response plan (§7), a risk assessment, security
    awareness for whoever operates the systems, a service-provider list (Fawry, DigitalOcean, Cloudflare) with their
    PCI responsibilities.
11. **Defaults to confirm:** 13–19 digit cards; every successful card is saved by Fawry (F2, said on the page) and
    «إزالة» archives it in Odoo only; money paid after a cancel goes to a human; the invoice date is the payment day in
    Cairo.

## 7. Incident response

If card data is ever found in a log, a table, a backup or a screenshot:
1. **Contain:** stop the leak (the mode switch back to invoice stops new card entries: OPS §2.8 step 7), keep the
   evidence (a copy of the offending record, its location, the time range).
2. **Purge:** the log files / journal (`journalctl --rotate && journalctl --vacuum-time=…` for the affected range, or
   the file itself), the database rows (and their backups' copies: the off-site bucket and the local dumps of the
   range), any export or ticket that quoted it.
3. **Notify:** Fawry (the acquirer) at once, with the scope (how many cards, which period); the owner decides with
   Fawry on the cardholders' notification.
4. **Fix and prove:** a regression test that fails with the leak (the PCI specs' pattern), then the mutation check;
   record it in docs/CONTRACTS.md.
