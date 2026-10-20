# Card data in ECMS Pro (PCI DSS)

> **Since v1.3** (the owner's decision of 2026-10-20, `docs/CART-PAYMENTS-PLAN.md` «Addendum — the card by Fawry's
> plugin»; the wire `docs/ODOO-ECMS-API.md` §23): **neither ECMS nor Odoo ever receives a card number, expiry or CVV.**
> The card is typed only on Fawry's Web Client Card Tokenization plugin page. History, short: the cart's first design
> (v1.2, decision 3) put the card form inside ECMS and accepted SAQ-D; Fawry answered that collecting raw card data
> needs full PCI compliance and pointed to its plugin, so v1.3 removed every card input and the server-side card
> path before cart payments went live (`billing.mode` was still `invoice`).

## 1. Scope

- **Where a card is typed:** Fawry's plugin page (`https://www.atfawry.com/atfawry/plugin/card-token`, staging
  `https://atfawry.fawrystaging.com/…`), opened by the owner's browser as a **top-level navigation** from the card page
  («إضافة بطاقة جديدة»). Fawry posts the result to Odoo (`/ecms/fawry/card/return/<nonce>`), which verifies the token
  with Fawry server to server, saves it (`payment.token`: Fawry's token, the brand, the last four digits) and sends the
  browser back to ECMS's card page with `?card=added&token_id=<id>` or `?card=failed&reason=…`.
- **How a card pays:** ECMS sends Odoo the saved card's **token id** (`init_payment {method: "card", token_id}`); Odoo
  charges Fawry's token with no CVV and 3DS on; the 3DS page is again Fawry's, a top-level navigation.
- **What ECMS ever holds of a card:** the Odoo token id, the brand and the last four digits (`list_saved_cards`), the
  plugin URL for one answer (never stored), and the return query `card` / `token_id` / `reason`. Fawry's token, the
  first six digits and Fawry's texts never leave Odoo.
- **The resulting scope is SAQ A-type:** the pages that start a card payment only redirect the browser to Fawry, the
  PCI DSS-compliant processor that receives the card. ECMS's API, its host, the databases, the backups, the logs, the
  outbox, Spaces / the CDN and ecms-site hold no card data and are out of the card data environment. What still applies
  is §3 below.
- **Still a secret (by our own rule):** the mobile-wallet phone of an R2P payment — it travels browser → ECMS → Odoo
  `init_payment` once and is never stored or logged (§2 controls 1–4 cover it).

## 2. Controls (ECMS; defence in depth — no card is meant to reach ECMS at all)

| # | Control | Where | Proven by |
|---|---|---|---|
| 1 | **No card input exists in ECMS.** The card page lists saved cards (brand + «•••• 0002») with «إزالة», «إضافة بطاقة جديدة» and «دفع»; no `cc-*` field, no form, no iframe anywhere in `cart/*` | `apps/web/src/app/features/subscription/cart/pay-card.page.ts` | `cart/cart-pci.spec.ts` (static: every cart file), `e2e/subscription-cart.spec.ts` (`expectNoCardInput`) |
| 2 | **Card data sent anyway is refused and kept nowhere:** `pay/card` is `{tokenId}` only and `pay/card/add` `{}`; a card-like key (card*, number, pan, cvv / cvc / csc, exp* / expiry*, holder…, any case, any depth), a key or value of 12+ digits → `400 card_data_not_accepted`, a FIXED answer with no path and no value, nothing logged; another shape → `400 card_invalid` (paths only) | `commerce/billing/orders/card-input.ts`, `center-orders.controller.ts` | `billing-saas/pci/card-data.int.spec.ts`, `pci/card-input.spec.ts` |
| 3 | The card / card-add / wallet routes keep their **own 4 KB strict JSON parser without `verify`** (no `rawBody` copy; registered before the global parser, which keeps one for the Odoo doorbell's HMAC); another content type, a malformed or oversized body → `400 card_invalid` / `wallet_phone` / `413` with a fixed text, the parser's error (which quotes the body) dropped unlogged; the match is case-insensitive on a path with repeated slashes collapsed | `core/http/app-setup.ts`, `commerce/billing/orders/pci.ts` | `pci/card-data.int.spec.ts` (a spy after the parsers), `pci/card-path-variants.int.spec.ts` |
| 4 | `Cache-Control: no-store` + `Pragma: no-cache` on every `/api/subscription/orders*` and `/api/subscription/saved-cards*` answer, errors included; an unexpected failure on the payment routes becomes a `PaymentPathError` (503 `billing_unavailable`) and only the error's CLASS is logged; the wallet phone lives in a `WalletPhone` (private field, `toJSON` / `inspect` answer `'[card]'`), the body is wiped once read | `pci.ts`, `center-orders.controller.ts`, `card-input.ts` | idem (an injected exception carrying a PAN and a CVV) |
| 5 | **Where the browser may be sent:** Fawry's plugin page only as https on `www.atfawry.com` / `*.atfawry.com` / `atfawry.fawrystaging.com` with exactly the path `/atfawry/plugin/card-token` (no userinfo, no fragment, port 443; checked by the API — else 503 + `ops_alert billing_card_setup` — and again by the browser's own URL parser); a 3DS page only https on those hosts; a deep link only `myfawry://` / `fawry://`; a QR only a base64 `data:image/…`; the fake's loopback pages only outside production | `@ecms/shared` `isFawryPluginUrl` / `isFawryRedirectUrl` / `MYFAWRY_DEEP_LINK_RE`, `order-payment.service.ts`, `cart/fawry-urls.ts` | `packages/shared/test/saas-orders.spec.ts`, `cart/fawry-urls.spec.ts`, `orders/card-plugin.int.spec.ts` |
| 6 | **Nothing of a payment attempt is stored but fixed codes:** `billing_orders.attempt` = `{key, n, method, state, reference, expires_at, error, token_id, started_at}` (CHECK `billing_orders_attempt_chk` refuses card / phone / display keys); `billing_calls` = callname, code, ms, op key; `billing_events` / `subscription_events` carry `<method>:<n>`; the plugin URL (it carries the session's nonce) is answered once and never stored or logged | `order-payment.service.ts`, `odoo-client.ts`, `0012_billing_orders.sql` | `pci/card-data.int.spec.ts` (every platform and center table, the nonces included), `migration-0012.int.spec.ts`, the order property suite |
| 7 | **The return query is read once and removed** (`history.replaceState`): `card` / `token_id` / `reason` never stay in the address bar, the history or a reload | `pay-card.page.ts` | `cart/cart-pci.spec.ts`, the e2e |
| 8 | Throttles: 5/min per host + client IP on `pay/card` and `pay/card/add`; per tenant ≤ 10 card attempts and ≤ 5 declines per hour → `429 too_many_attempts` + `ops_alert billing_card_abuse` | `center-orders.controller.ts`, `order-payment.service.ts` | `orders/card-plugin.int.spec.ts`, `orders/money-review.int.spec.ts` |
| 9 | No core dumps: `LimitCORE=0` for `ecms-api` (kept from v1.2: the wallet phone) | `deploy/systemd/ecms-api.service` | `scripts/test/deploy.spec.ts` |

## 3. What still applies (SAQ A-type)

1. **TLS everywhere:** the center hosts, the console and `api.tadreb.live` (Caddy's certificates); Cloudflare DNS only.
2. **The pages that start the redirect** (the card page and the bundles it loads) must not be tampered with — the
   PCI DSS 6.4.3 / 11.6.1 concern for redirecting merchants: every script is the SPA's own bundle, served under
   `script-src 'self'` (the production CSP is unchanged by v1.3: the plugin and 3DS pages are top-level navigations,
   no frame, no third-party script); a change of the deployed card page's chunks or of its CSP is noticed (the
   post-deploy check of `docs/OPS.md`, and a monitored hash of the card page's chunks and headers — owner item).
3. **No-store** on every payment answer (§2 row 4).
4. **Access control:** only the center's OWNER may add, remove or pay with a card (`owner_only` otherwise); the console's
   owner / accounting accounts use TOTP; unique accounts and MFA for administrative access to the VPS and to
   api.tadreb.live; SSH keys only.
5. **Odoo** keeps Fawry's tokens (`payment.token`) and makes every server call to Fawry; its own controls are
   `mf_ecms_billing_cart/doc/API.md` §8 (the card return verifies the token with Fawry, never keeps the first six
   digits, and its access log line loses the nonce and the query; init_payment refuses card fields before anything
   else; the log guard and the audit allowlist stay).
6. **Fawry** is the PCI DSS-compliant processor that receives the card; the owner keeps its attestation on file
   (owner item, §5).

## 4. Evidence

- **ECMS, unit + integration:**
  - `apps/api/test/billing-saas/pci/card-data.int.spec.ts` (the real HTTP stack): a card added through the fake Fawry
    plugin and paid by its token (3DS, declined, frictionless; init_payment carried exactly `{idempotency_key,
    ecms_order_ref, method, token_id}`); 16 ways of sending a card anyway, on `pay/card` and `pay/card/add` —
    `card_data_not_accepted`, a fixed answer; malformed / form-encoded / oversized bodies; a transport error; an
    injected exception carrying a PAN and a CVV; an R2P wallet phone — then ZERO hits for every PAN (plain, spaced,
    dashed, last 12 digits), the CVV, the wallet phone and the plugin sessions' nonces in everything the process wrote
    (every log level on), in every row of every platform table and of the center's database, and in every response;
    no rawBody on the card / card-add / wallet routes; every cart answer no-store; the fake Odoo never saw a card
    (`/__card_seen` empty, no init_payment with a card field).
  - `pci/card-input.spec.ts` (the body rules), `pci/card-path-variants.int.spec.ts` (every spelling of the paths),
    `orders/card-plugin.int.spec.ts` (the add endpoint: owner / host / no-store / 5 a minute, the plugin URL allowlist,
    the setup alert, the round trip back to the card page).
- **ECMS, end to end:** `e2e/subscription-cart.spec.ts` (desktop + 390 px, Arabic + English): no card input on the card
  page; the plugin and 3DS pages as top-level navigations; the return query removed; then `e2e/helpers/pci-scan.ts`
  over the API's whole log and a data-only `pg_dump` of every `ecms_*` database of the stack for every card typed on
  the fake Fawry page — 0 hits.
- **Odoo:** `mf_ecms_billing_cart/tests/test_pci.py` (card data sent anyway, every token charge, the plugin round trip;
  every log record, table, hash input and reply searched).
- **Production, after go-live** (`docs/OPS.md` §2.8 step 5): `journalctl -u ecms-api -o cat | sed -E 's/"timestamp":[0-9]{13}//' | grep -cE "[0-9]{13,19}"`
  → 0 (an order number is not a card: review any hit by hand).

## 5. Owner items

1. **Fawry:** enable the **Web Client Card Tokenization plugin** on the merchant account and **token charges without
   a CVV, with 3DS**; keep Fawry's PCI DSS attestation (AOC) on file; complete the SAQ A that Fawry or its acquirer asks
   for (a redirect merchant's questionnaire).
2. **Script integrity of the card page:** an inventory of the scripts the card page loads (the SPA's own bundles only)
   and a weekly check of the deployed card page's chunks and CSP (PCI DSS 6.4.3 / 11.6.1).
3. **TLS and access:** the certificates of every public host; MFA and unique accounts for the VPS and api.tadreb.live;
   quarterly access reviews.
4. **Confirm Cloudflare is DNS only** for `*.ecms.tadreb.live` and `api.tadreb.live`.

The v1.2 SAQ-D items (written approval of server-side card charges, ASV scans and a penetration test for a card data
environment, segmentation of the VPS, encrypted swap for card memory pages) are dropped: no card data reaches ECMS or
Odoo any more.

## 6. Incident response

If card data is ever found in a log, a table, a backup or a screenshot (someone sent it to the API anyway, or a bug):
1. **Contain:** stop the leak (the mode switch back to invoice stops the card page: OPS §2.8 step 7), keep the evidence
   (a copy of the offending record, its location, the time range).
2. **Purge:** the log files / journal (`journalctl --rotate && journalctl --vacuum-time=…` for the affected range, or the
   file itself), the database rows (and their backups' copies: the off-site bucket and the local dumps of the range),
   any export or ticket that quoted it.
3. **Notify:** Fawry (the acquirer) at once, with the scope (how many cards, which period); the owner decides with
   Fawry on the cardholders' notification.
4. **Fix and prove:** a regression test that fails with the leak (the PCI specs' pattern), then a mutation check;
   record it in docs/CONTRACTS.md.
