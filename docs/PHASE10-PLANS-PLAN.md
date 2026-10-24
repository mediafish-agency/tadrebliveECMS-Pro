# Phase 10 — two plans and storage add-ons «باقتان ومساحة إضافية»

Status: **PLANNED — step 0 `p10-0` done** (branch `p10-0`, worktree `~/ecms-wt/s-p10-0`, from `p9b-int` 3be483d5 =
production + the Phase 9b LMS release being finished). The step-0 contract is `docs/CONTRACTS.md` «Phase 10 — step 0»;
the wire contract `docs/ODOO-ECMS-API.md` v1.4 §24; the shared code `@ecms/shared` `saas-plans.ts`; platform migration
`0018_plans_addons`. Where this plan and the contract differ, the contract wins.

## 1. Context

ECMS Pro sells ONE public plan today (`standard`, «الباقة الاحترافية», 1,140 EGP a month / 11,400 a year, VAT
included), plus the hidden free `founding` plan of the first centers. Phase 9 / 9b built «التعلّم» (the native LMS:
courses, lessons, quizzes, protected video) and offered it to EVERY center through the platform setting `learning`
(production: `allCenters: true`; protected video listed for none). Billing runs in `cart` mode: the owner pays an
mediafish ORDER of ONE product line; there is no proration, no add-on, and a plan change is a console action only.

What the code had and lacked (verified on p9b-int):
- `plans` / `plan_prices` exist; `plans.limits` is ENFORCED since Phase 9 (core/limits: center override ?? plan ?? default;
  `learningStorageBytes` defaults to 5 GiB); the public pricing block already renders several plans.
- No link between a plan and «التعلّم» (only the platform setting decides); no add-on, no line table: `billing_orders` /
  `billing_invoices` carry one plan / price / amount, `create_order` one `product_code`.
- The owner's checkout carries only `{period}`; `set-plan` (console) swaps plans without proration; renewal = the next
  price of the SAME plan only.
- A price with an empty `odoo_product_code` falls back to `ECMS-STD-*` (the standard plan's product): a second plan
  without its own codes would rename the standard product in mediafish.
- Learning storage counts every byte of a video's SOURCE (kept 30 days) and, at a transcode's completion, stores source
  + renditions with no limit check (the overshoot).

## 2. The owner's decisions (binding, 2026-10-23) and what step 0 decided

**The owner's decisions:**
1. **Two plans.** «الباقة الأساسية» / "Basic plan" = the existing code `standard` (protected; renamed only), WITHOUT
   «التعلّم»: 1,140 EGP a month, 11,400 a year. «باقة التعلّم» / "Learning plan" = a new plan (`learning`) WITH «التعلّم»
   and protected video: 1,640 / 16,400. VAT (14 %) included; yearly = 10 × monthly.
2. The Learning plan includes **5 GB of learning storage** = ALL learning files (converted videos in every quality, lesson
   PDFs / images / diagram SVGs). Website media and receipts do not count. A video's original upload (kept 30 days for
   re-processing) does not count.
3. Add-on **+5 GB of learning storage for 150 EGP a month (1,500 a year)**, recurring with the subscription and billed on
   its period; several packs per center; Learning plan only.
4. **Upgrade (Basic → Learning) or buying packs mid-period = at once, after paying the prorated difference for the
   remaining days of the current paid period; a downgrade and removing packs take effect at the renewal.** A trial or an
   expired center chooses the plan and the packs at checkout and a new period starts.
5. **The 14-day trial is the Learning plan**; at payment the owner picks Basic or Learning (+ packs).
6. **Existing centers:** founding centers keep «التعلّم» free (the founding plan includes it); a paying Basic center that
   has «التعلّم» today keeps it until its paid period ends, then needs the Learning plan. The platform setting `learning`
   stays the global kill switch and the exception list (the demo pilot etc.).
7. **Over the limit / after a downgrade nothing is ever deleted:** uploads are refused with a message that offers the
   upgrade or a pack; after a downgrade to Basic, «التعلّم» turns off for staff and learners (data kept; re-upgrading
   restores it).

**The owner's answers to step 0's open questions (2026-10-23, binding; §9 closed):**
8. /pricing highlights **«باقة التعلّم»** (step 0's default; the untouched Basic plan loses its highlight).
9. **A trial that pays early keeps today's rule:** the paid period, the plan and the packs start when the trial ends (the
   pending choice, D13); decision 4's «a new period starts at payment» applies to expired / lapsed centers only.
10. **Upgrades and packs are refused while the next period is already paid** (D12) — accepted for v1; the screen must
    say when they become possible («يمكنك الترقية أو إضافة مساحة بدءًا من {{date}}»: the new period's first day).
11. **At most 20 packs per center** (`addons.max_quantity` 20).
12. **Founding centers: 5 GB** of learning storage, raisable per center in the console's «الحدود».

**Step 0's decisions** (D1–D16; reasons in the contract's «Deviations» where they leave the brief):

| # | Decision | Why |
|---|---|---|
| D1 | `plans.entitlements` jsonb `{learning, video}` (a missing key = false; `video` only with `learning`); founding = both, Learning = both, Basic = none | the smallest link between a plan and «التعلّم»; the console edits it beside `limits` |
| D2 | The platform setting `learning` gains **`byPlan`** (default **false** = Phase 9's rule byte for byte): with it ON, `allCenters` means «every center whose plan (or grace) includes it»; `tenantIds` stay the exceptions (always on); the same for `video` | keeps the setting the kill switch + the exception list (decision 6) and gives the owner a no-deploy switch AND rollback lever; Phase 10 deploys with no center losing «التعلّم» until the owner flips it |
| D3 | A center's entitlements = the plan in force, or a paid pending plan whose first day has come, OR the grace (`subscriptions.learning_grace_until`, inclusive) — `centerEntitlements()`; resolved with the limits in ONE cached read (core/limits, 60 s, bumped on every subscription change) | one resolver, one cache, no new hot query |
| D4 | **The grace** = `current_period_end` of every invoiced `standard` subscription with a paid period ending today or later, of a center the setting lists on the day of the migration (production: allCenters → every paying Basic center); the console can set / clear it (override `learning-grace`) | decision 6; «has the LMS today» is read from the platform (a platform migration cannot read the centers' databases; generous by design) |
| D5 | **Existing trials move to the Learning plan** in the migration (invoiced, no paid period ever, no live or paid invoice / order — those keep the plan they are paying for) | decision 5 for the trials already running; a trial must not lose «التعلّم» when `byPlan` goes on |
| D6 | **The add-on catalog** `addons` + `addon_prices` (per unit, its OWN product code, required, no fallback); `subscription_addons` per subscription and add-on: `quantity` (in force), `next_quantity` (the owner's choice for the next renewal), `pending_quantity` (paid for a period that starts later) | decision 3 with the plan_prices pattern (immutable once referenced, one active price per period) |
| D7 | **The add-ons ADD to the base limit** (center override ?? plan ?? default) — source `addon` with the base beside it | a center override never cancels what the center paid for |
| D8 | **`billing_lines`**: 1–10 lines per Phase 10 order (cart mode) or invoice-mode invoice; a mirror invoice reads its order's lines; documents of earlier releases have none and read as ONE plan line (`saasLegacyPlanLine`) — **no backfill** | a rollback's rows would lack lines anyway: every reader must handle "no lines"; the migration writes nothing to the billing tables |
| D9 | **Odoo v1.4**: `create_order` takes `lines[]` (unit gross price × integer quantity, the line total rounded half up, Σ = `price_gross` exactly); sent only when `get_config.cart.lines` is true; v1.3 requests stay valid; a prorated line uses its item's own product | ODOO-ECMS-API §24; no new callname, event or error |
| D10 | **A mid-period change is its own order kind `change`** (period [today, current period end], prorated lines, never extends the period); a live unpaid renewal is voided (`plan_change`) first and re-offered after; an unpaid change order expires with its Cairo day (cancel reason `repriced`) | decision 4; the "one live order" rule of mediafish and ECMS stays |
| D11 | **Proration** (`saasProrate`, pure, piastre-exact): per unit round((target − paid full-period price) × remaining days ÷ period days) half up; today counts; packs: the pack's price per pack ADDED; a lower price / fewer packs = refused (`downgrade`: a renewal choice) | decision 4, testable to the piastre |
| D12 | **A change is refused while the next period is already paid** (`renewal_paid`: a renewal paid before its first day — the row then describes that period); the owner changes the renewal BEFORE paying it, or upgrades from the new period's first day — the screen names that day (the owner's answer 10) | keeps proration to ONE paid segment (the function takes several — a later phase may lift it) |
| D13 | **What a paid period buys applies on its first day**: a renewal / an initial paid before its start writes `subscriptions.pending_plan_id` + `pending_from` and `subscription_addons.pending_quantity`; the lifecycle tick rolls them over that day, and every resolver reads them as in force from that day. A trial paid before its end keeps the Learning trial until its end. **One period ahead at most** (integration, review #1): while a period is pending no document of a period after it is offered or issued (`renewal_paid`: the owner's checkout, the console's issue, the lifecycle's renewal), and a payment of one anyway is recorded, never applied (`billing_refund_manual`) | decision 4 «at renewal» without losing paid days; no gap before the tick; one pending slot is never overwritten |
| D14 | **Storage accounting** (`lrnCountedBytes`): counted = max(0, stored − (a video's source still kept ? src_bytes : 0)) + live reservations; a video's reservation is its renditions' UPPER BOUND (`lrnVideoReserveBytes`: the ladder's maxrate + audio × the duration the browser read, else the source size, re-reserved at the probe) and is kept until the transcode completes | decision 2 without a tenant migration (stored_bytes keeps its Phase 9 meaning, rows of every release count right) and the overshoot fixed |
| D15 | **Packs and mid-period changes are cart mode only** (`cart_required` in invoice mode); a plan alone is one line and works with a v1.3 mediafish | production runs `cart`; `create_invoice` stays v1.1 |
| D16 | **Learning plan texts** use only the claims allowed (docs/LEARNING.md §3): protected video IS offered since 2026-10-23 (the console's «الفيديو المحمي» = every learning center), so the Learning plan's features carry LEARNING_PLAN_VIDEO_FEATURE — two approved P2 lines verbatim, «فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو» (`cms/seed/plans.ts` = 0018's insert; C1 eb90e0ee); the Learning plan is highlighted, the untouched Basic plan is not | docs/LEARNING.md §3's claims rule (its evidence rows: §6) |

## 3. Design

### 3.1 Entities (platform migration 0018, expand-only)

| Table / column | What |
|---|---|
| `plans.entitlements` | `{learning, video}`; 0018: `standard` none, `learning` and `founding` both |
| `plans` row `learning` | «باقة التعلّم», public, billable, highlighted, the standard plan's trial days, sorted after it, `limits {learningStorageBytes: 5 GiB}`; prices 1,640 / 16,400 with ECMS-LRN-M / ECMS-LRN-Y |
| `plans` row `standard` | renamed «الباقة الأساسية» / "Basic plan" and un-highlighted only while 0002's name; tagline only while 0002's or the Phase 6 seed's; features and prices kept |
| `addons`, `addon_prices` | the catalog: `learning_storage_5gb` (+5 GiB of `learningStorageBytes`, requires `learning`, ≤ 20 per center); 150 / 1,500 with ECMS-STG5-M / ECMS-STG5-Y |
| `subscription_addons` | per subscription × add-on: `quantity`, `next_quantity`, `pending_quantity` (0–100) |
| `billing_lines` | per order (cart) or invoice-mode invoice: `line_no` 1–10, `kind` plan / addon (+ the plan & price or the add-on & its price), `product_code`, `period`, `quantity`, `unit_gross`, `amount_gross` = round(unit × qty, 2), `list_gross`, `prorated`, the days covered, `description` (both languages) |
| `subscriptions.learning_grace_until` | decision 6's grace |
| `subscriptions.pending_plan_id`, `pending_from` | a paid period of another plan starting later (D13) |
| `billing_orders.kind` / `billing_invoices.kind` | + `change` |
| `billing_orders.cancel_reason` | + `repriced` |
| `billing_orders_live_period_uq` | redefined (same name) without `change` orders |

### 3.2 Who has «التعلّم» (D2, D3)

`available = listed in learning.tenantIds OR (learning.allCenters AND (NOT learning.byPlan OR entitlements.learning))`;
`video = available AND (listed in video.tenantIds OR (video.allCenters AND (NOT byPlan OR entitlements.video)))`.
Entitlements = the plan in force (a pending paid plan from its first day) **while the subscription stands** OR the grace
(the second review, F2: `saasPlanInStanding` — trialing / active, past_due / read_only after a paid period, founding;
a lapsed never-paid trial, locked / ended get nothing by plan, and their packs do not count; cancelled with a paid
period stands through its export window — the re-review's #4).
**The switch gives notice (F2):** saving «حسب الباقة» on gives every center it would take «التعلّم» from (not ended, with a
subscription; a running grace shorter than the notice is extended — the re-review's #1) `learning_grace_until = max(its
grace, its trial's end, the day + 14)` in the same transaction — audited,
on the timeline, the T-14 / T-3 reminders then go out (a trial's too); nobody is cut at the switch.

| Center | byPlan off (deploy) | byPlan on |
|---|---|---|
| founding (demo, ibrahiemel-tatawy) | as today (all) | ✓ (founding includes it) |
| trial (Learning plan) | ✓ | ✓ |
| paying Learning | ✓ | ✓ |
| paying Basic within its grace | ✓ | ✓ until `learning_grace_until`, then ✗ |
| paying Basic (new, or after the grace) | ✓ | ✗ after the switch's notice (≥ 14 days; data kept; an upgrade restores it) |
| a trial kept on Basic (0018: a live order — production's aboelella), a Basic trial | ✓ | ✓ until max(trial end, switch + 14), then ✗ |
| a trial that lapsed without paying (past_due / read_only, no paid period) | ✓ (no packs) | ✗ after the switch's notice (F2) |
| listed in `tenantIds` | ✓ | ✓ whatever the plan |
| `allCenters` off and the list empty | ✗ everywhere (the kill switch) | ✗ everywhere |

When «التعلّم» turns off for a center the behaviour is Phase 9's «platform off» for it: the staff menu entry, the
settings and the learner area disappear (`learn_disabled` 404), nothing is deleted, the `/learn` catalog leaves the
center's site at its next refresh (B1 marks the site dirty on every entitlement edge: a plan change, a rollover, a grace
end).

### 3.3 Limits and the packs (D6, D7)

`learningStorageBytes` = (center override ?? plan ?? 5 GiB) + Σ packs in force × 5 GiB. The Basic plan has no LMS, so its
storage limit only matters during a grace (the default 5 GiB). Packs need the PLAN's `learning` entitlement and a
billable plan (a grace does not count; founding centers get an admin override in «الحدود» instead). After a downgrade
to Basic the packs end with the period (their `next_quantity` is set to 0 by the renewal choice).

### 3.4 Storage accounting (D14)

Counted per live `lrn_media` row (B2 implements it in SQL; every figure uses it: the upload check, «ملفات التعلّم», the
staff overview, the console's «استهلاك التعلّم», the daily snapshot):

| Row | stored_bytes (Phase 9 meaning) | counted |
|---|---|---|
| video uploading | 0 (reserved = the bound) | the reservation |
| video uploaded / queued / processing | the source (reservation KEPT) | the reservation |
| video uploaded / queued more than 7 days after its upload (never probed; F2 L1, ops alerted) | the source | the source + the reservation |
| video ready, source kept, ≤ 30 days since `ready_at` — or its deletion scheduled within 31 days of it and not 2 days overdue (F2 item 3) | source + renditions | renditions |
| video ready, source kept, > 30 days since `ready_at` (keep_source_days > 30; review #3) | source + renditions | source + renditions |
| video ready, source purged | renditions | renditions |
| video failed, source kept (≤ 7 days: `src_delete_after`; review #2) | the source | the source (its reservation released) |
| video failed, source purged (the sweep after 7 days — a quota failure `storage_full` too since F2) | 0 | 0 |
| PDF / image / diagram SVG / molecule SVG | the file | the file |

Review #2 / #3 (integration): the original is free only while the video waits for / is in its transcode and for 30
days after it is ready (decision 2's «kept 30 days»); a failed video's original counts until the R44 sweep deletes it
(`src_delete_after` = failure + 7 days; a row of an earlier release: its last change + 7 days; a quota failure at the
probe deletes it at once; the row stays `failed`, a retry is refused once it is gone); and until the probe the
duration the browser sent is never taken below the file's size read at 50 Mbit/s (`lrnVideoDurationFloorSec`,
LRN_SOURCE_MAX_KBPS — a phone's 4K recording; the probe's duration then decides).

The video reservation is an upper bound — `lrnVideoReserveBytes`: Σ (maxrate + audio) of the ladder (720p 1,800 + 96,
480p 900 + 64, 360p 500 + 64 kbit/s; + 1080p 3,500 + 128 when the center allows it) × the duration × 1.03, + every
rendition's encoder buffer (`-bufsize`) + 1 MiB (`lrnVideoReserveSlackBytes`, integration: a clip of a few seconds is
covered too) — so a completed transcode never passes the limit. The upload start takes the duration the browser read from the file (`durationSec`,
optional; without it the source's size) and the worker's probe re-reserves with ffprobe's duration (a re-check: a video
that no longer fits is refused there with the quota message — B2 chooses the failure path without a tenant migration).
Over the limit (packs removed at a renewal, a lower override) nothing is deleted: playback continues, uploads are refused
(409 `learn_quota_exceeded` with `upsell`).

**The second review (F2, item 5) — the bound no longer blocks a lecture that fits:** a video holds `lrnVideoFit` =
min(the bound, the room left) as long as the room holds the calibrated estimate `lrnVideoEstimateBytes` (OPS §16.7's
measured output per rendition — 720p 810, 480p 380, 360p 240, 1080p ≈ 1,550 kbit/s — × 1.5 ≈ 0.97 GB per lecture-hour
without 1080p, 2.0 GB with it), and is refused only below it — at the start, a retry and the probe alike. At completion
the real size counts; an output above the reservation completes (nothing deleted), raises `learning_storage_overshoot`
and uploads wait for space. A probe that finds no room fails `storage_full` (tenant 0020) and keeps the original 7 days;
every path to `failed` drops the reservation; a retry re-reserves under the lock (409 when it does not fit).

### 3.5 Orders, lines and mediafish v1.4 (D8, D9, D15)

Every Phase 10 order has lines: the plan line (the plan's price for the period, quantity 1) and one line per add-on with
a quantity. `expected_gross` = Σ lines. In cart mode with mediafish v1.4 ECMS sends `create_order` with `lines`; with a
v1.3 mediafish it sends a plan-only order as v1.3 and offers no packs / changes (`lines_unsupported`, readiness
`cart_lines`). At payment mediafish books one invoice line per order line; ECMS checks the total (as today) and the totals
per product. Product codes: ECMS-STD-M/Y (Basic), ECMS-LRN-M/Y (Learning), ECMS-STG5-M/Y (the pack); every price row has
its own (the hooks refuse a non-Basic plan price without one, and duplicates).

### 3.6 Flows

1. **Trial → pay.** A new center (signup or console) is a trial on the Learning plan (5 GB). The subscription page
   offers the plans (Basic / Learning) with their prices and, for Learning, the packs. «الاستمرار إلى الدفع» creates an
   `initial` order with the chosen lines; the period starts at the trial's end (paid during the trial — the existing
   R1-F6 rule) or today (a lapsed trial). If the period starts later (paid during the trial) the chosen plan and packs
   are PENDING until then (the trial stays the Learning trial with 5 GB until its end).
2. **Reactivation** (locked / ended / cancelled): the same choice, a new period from today, applied at payment.
3. **Upgrade mid-period** (Basic → Learning, active, a running paid period, nothing pending): «ترقية إلى باقة التعلّم»
   asks `change/quote` (the prorated lines: e.g. 12 days of a 30-day month = 200.00), the owner confirms with the quoted
   total (`change` — 409 `change_quote_changed` if the day or a price moved), a `change` order is created (a live unpaid
   renewal voided first, re-offered after), paid by any method; at payment: `plan_id` = Learning, `price_id` = its price
   for the period, `next_price_id` re-pointed to the Learning plan (keeping a scheduled period switch), packs as chosen —
   at once. «التعلّم» turns on (with byPlan); the site refreshes.
4. **Add packs** (Learning plan, running period): the same with only add-on lines (150 × days ÷ period days each).
5. **Remove packs at the renewal**: PUT `renewal` `{addons: {learning_storage_5gb: n}}` → `next_quantity`; an unpaid
   renewal of other lines is voided and re-offered; the renewal bills `next_quantity`; it applies from the renewal's first
   day (pending if paid before). The page warns when the files would exceed the new limit (nothing is deleted).
6. **Downgrade at the renewal** (Learning → Basic): PUT `renewal` `{planCode: 'standard'}` → `next_price_id` = Basic's
   price for the period (another plan's price is allowed from Phase 10; the issuer bills the price's plan), the packs'
   `next_quantity` → 0 (Basic sells none). From the renewal's first day: Basic, «التعلّم» off (byPlan), data kept.
7. **Monthly ↔ yearly at the renewal**: PUT `renewal` `{period}` (the owner's own route now; the console's `set-plan
   when=renewal` keeps working).
8. **A renewal paid early**: as today the period is extended at payment; the plan / packs of that period are pending
   until its first day (D13); changes are refused meanwhile (`renewal_paid`, D12).
9. **The grace ends**: the day after `learning_grace_until` a Basic center's «التعلّم» turns off (byPlan on). Reminders
   (B1 + C1): T-14 / T-3 «يستمر التعلّم في باقتك حتى {{date}}. اختر باقة التعلّم عند التجديد للاستمرار.» and the page's
   banner; choosing the Learning plan for the renewal (PUT renewal) keeps it on without a gap.
10. **Over the limit**: an upload is refused (409 `learn_quota_exceeded`, details `upsell: addon | upgrade | contact`,
    `owner`); the staff see «امتلأت مساحة التعلّم» with «زيادة المساحة» (the owner: the change dialog; others: «اطلب من
    مالك المركز»). F2 item 6: on Basic / in the grace the owner's way out is «ترقية إلى باقة التعلّم وزيادة المساحة» (the
    upgrade with one pack: the Learning plan's 5 GB alone free nothing); a trial's says that packs bought now start with
    its first paid period (D13).
11. **Founding**: never invoiced; «التعلّم» included; packs not sold (an admin override in «الحدود» instead).
12. **Console**: the plans page edits entitlements; «الإضافات» edits the catalog and its prices; the subscription panel
    shows the plan in force, pending / next plan, packs, grace (override `learning-grace`), lines of orders and invoices;
    create-center offers Basic / Learning / founding; `set-plan` can schedule another plan at the renewal; MRR counts the
    packs.

### 3.7 Proration (D11) — worked examples (pinned by `packages/shared/test/saas-plans.spec.ts`)

| Case | Charge |
|---|---|
| Basic → Learning, 2026-11-19 of [11-01, 11-30] | (1,640 − 1,140) × 12 ÷ 30 = **200.00** |
| + 2 packs, same day | 150 × 12 ÷ 30 = 60.00 × 2 = **120.00** (total 320.00) |
| Learning → Learning + 2 packs on the 1st | 150 × 30 ÷ 30 × 2 = **300.00** |
| Basic → Learning + 3 packs, 2026-12-25 of a 31-day month | 500 × 7 ÷ 31 = 112.90; 150 × 7 ÷ 31 = 33.87 × 3 = 101.61 → **214.51** |
| last day (1 day of 30) | 500 ÷ 30 = **16.67** |
| yearly Basic → Learning | 5,000 × days ÷ 365 (or 366) |
| Learning → Basic, fewer packs | refused (`downgrade`): a renewal choice |

### 3.8 Notifications and copy

- In-app / WhatsApp / SMS: «تمت ترقية باقة مركزك إلى باقة التعلّم», «أُضيفت مساحة تعلّم إضافية», the grace reminders, «سيتجدد
  اشتراك المركز على الباقة الأساسية — سيتوقف التعلّم في {{date}}». mediafish SMS templates for new kinds (if any) are
  `subscription_<kind>` defaults (`mf_ecms_billing_otp`, O1's note; the owner's `-u`).
- The marketing site: /pricing (two cards, the pack line under the Learning card, the FAQ «ما الفرق بين الباقتين؟»,
  «هل أستطيع الترقية في منتصف الشهر؟»), the landing and features lines that say «باقة واحدة / لا إضافات مدفوعة», the help
  center (plans, packs, upgrade / downgrade, storage accounting), the terms if they name one plan.

### 3.9 Review 2 fixes (F1, 2026-10-24: money and billing security; `docs/CONTRACTS.md` «Phase 10 — review 2, F1»)

- **Renewal choices.** Any applied period document (initial, renewal, reactivation, manual) consumes the renewal choice:
  `next_price_id` is cleared as the packs' `next_quantity` are (flow 8: a renewal paid with another plan than the one
  chosen bills, at the following renewal, what was paid). Undoing a downgrade (flow 6) restores the packs held
  (`next_quantity` null) when the chosen plan holds them again — the owner's dialog proposes the packs held when the
  plan switches back, the console's set-plan «at the renewal» undoes the forced 0. The owner's renewal dialog defaults to the pending plan
  during a period paid ahead; the checkout's preferred plan is the signup's choice only before the first paid period.
- **The console (flow 12).** set-founding and set-plan «now» are refused while a period is paid ahead (`renewal_paid`);
  a «now» move to Basic or founding takes the packs that plan cannot hold to 0 (`packsRemoved` on the event; any refund
  by hand); the tick never rolls a pending period over on a free subscription; the console's issue (initial,
  reactivation, manual) bills the renewal's plan and the packs held, and refuses a period overlapping a pending one;
  support extends a running trial only, up to 44 days in all (`trial_cap`). A live `change` order is voided by the
  overrides (a forced past due / read-only too) and by the lock / cancellation; every state move (the tick, an override,
  a payment) bumps the center's limits and marks its site for a refresh; one paid on a subscription no longer `active` is recorded, not applied
  (`change_not_active`, `billing_refund_manual`).
- **The catalog (§3.3).** An add-on, or the last active price of a period of it, is never archived while a center holds
  its packs (`price_immutable` `addon_held`); a refused renewal raises `billing_renewal_refused`. A non-public add-on is
  never sold to the owner by code (quote, checkout, renewal choice, the issuer's owner path); the packs held keep renewing.
- **mediafish (§3.5).** EGP only (readiness `currency_egp`; an order or a payment in another currency is never offered nor
  applied); create_order's echoed lines must be ECMS's before the payment is offered; an order sent with lines whose
  invoice has none is never applied; «تطبيق دفعة متأخرة» runs the same checks on mediafish's current answer;
  `get_config.cart.max_lines` (≤ 10) bounds an order. Every `/api/subscription*` answer is no-store.

## 4. Work packages and exclusive file ownership

Everything not listed is read-only for every group; a needed change to a p10-0 file goes to the lead with the diff. Each
group's report lists its hunks in files it does not own.

| Group | Owns |
|---|---|
| **p10-0 lead** | `packages/shared/**` (but the authorized hunks below), `apps/api/src/db/platform.schema.ts`, `apps/api/drizzle/**`, every `package.json` + the lockfile, `apps/api/src/cms/seed/plans.ts`, `apps/api/test/platform/migration-0018.int.spec.ts`, `packages/shared/test/saas-plans.spec.ts`, `scripts/dev/site-ro-grants.sql`, `docs/{CONTRACTS,PHASE10-PLANS-PLAN,ODOO-ECMS-API}.md`, the glossary rows of `docs/ARABIC-STYLE.md` |
| **B1 billing core** (API) | `apps/api/src/commerce/billing/**` (issuer, order issuer + lines, order apply + the per-product check, apply, products — names and codes —, readiness `product_codes` / `addon_prices_set` / `cart_lines`, the center billing view's plans / addons / linesSupported, center-orders controller: `change/quote`, `change`, create with `planCode` / `addons`; the `repriced` sweep; console order / invoice details with lines; `contracts.ts` — PaidInvoiceFacts lines / kind change, OfferOrderRequest lines), `apps/api/src/commerce/odoo/**` (create_order with lines, get_config.cart.lines), `apps/api/src/commerce/lifecycle/**` (renewals with lines and the price's plan, the rollover tick of pending plans / packs, the entitlement-edge site refresh, the grace reminders), `apps/api/src/commerce/subscriptions/**` (applyPaid for every kind incl. `change` and pending, the renewal-choice route, `centerView().planState`, the console's `planState`, override `learning-grace`, `set-plan` at the renewal for another plan, `createSubscription` default = SAAS_TRIAL_PLAN, set-founding false → a Learning trial), `apps/api/src/commerce/plans/**` (hooks: protected codes incl. `learning`, entitlements validation, prices' own codes + uniqueness, add-on / add-on price hooks; public plans with entitlements, includedStorageBytes and the add-ons), `apps/api/src/commerce/signup/**` (the trial plan; `?plan=` kept as the preference), the authorized shared hunks (SAAS_INVOICE_KINDS + `change`, SAAS_ORDER_CANCEL_REASONS + `repriced`, SUBSCRIPTION_OVERRIDES + `learning-grace`, SAAS_READINESS_KEYS + the three, SAAS_CHECKOUT_BLOCKS + what it needs, the narrow `$type`s of platform.schema.ts), their specs `apps/api/test/{billing-saas,commerce}/**` (new files; existing ones as needed) |
| **B2 entitlements + limits** (API) | `apps/api/src/core/limits/**` (stored limits + entitlements + add-ons + grace + pending in one cached read; `bumpTenantLimits` stays the bump), `apps/api/src/learning/learning-state.ts` (learningAvailability with entitlements), `apps/api/src/learning/learning-gate.guard.ts`, the readers: `cms/center/public-learn.ts` (the availability hunk), `learning/video/{play.service,video-jobs,worker.service}.ts` (availability / video lists by entitlement; the probe's re-reservation; the completion), `learning/settings/settings.service.ts` (the hunk), `platform/settings/platform-settings.service.ts` (the byPlan-aware site refresh), `portal/data/access.service.ts` (none expected: it calls learningAvailability), `cms/seed/gates.ts` (the `video` gate by plan), `apps/api/src/learning/media/**` (the storage accounting: storage-quota.ts SQL, the video reservation at start with `durationSec`, the settle keeping it, `quotaBytes`, the 409 details `upsell` / `owner`), `learning/video/video-jobs.ts` storageSnapshot, `learning/diagrams/svg-media.ts` (the usage call), the authorized shared hunk (`LearnQuotaExceededDetails` use in learning/errors.ts docs), specs `apps/api/test/learning/**` (new: entitlements, storage accounting, overshoot) |
| **W1 owner UI** (web) | `apps/web/src/app/features/subscription/**` (plan cards with what each includes, the checkout's plan + packs, «ترقية الباقة / إضافة مساحة» with the quote, renewal choices — downgrade, remove packs, period —, the grace banner and the over-limit warning, the lines of orders / invoices), `apps/web/src/app/core/layout/subscription-banner.ts`, the upsell hunks in `apps/web/src/app/features/learning/**` (`lrn-upload.ts` / `media.page.ts` on 409 `learn_quota_exceeded`, `overview.page.ts` storage meter with packs and «زيادة المساحة»), `apps/web/src/app/features/signup/**` (the trial = the Learning plan wording; `?plan=` kept), `apps/web/public/i18n/{subscription,learning,signup}/**`, `e2e/subscription-plans*.spec.ts` |
| **W2 console** (web + API metrics) | `apps/web/src/app/features/admin/{plans,centers,limits,billing,settings}/**` (entitlements editor, «الإضافات» page + prices, the subscription panel's plan state + `learning-grace`, create-center plan choice, the `addon` source, order / invoice lines, readiness labels, the learning section's «حسب الباقة» switch + `learning-availability.ts` by plan, and the wording of the «الفيديو المحمي» / «معالجة الفيديو» section (`learning-video.ts`, int 21708924): with byPlan on, «جميع مراكز التعلّم» means every center whose plan includes protected video), `apps/web/src/app/core/layout/menu.ts` (the «الإضافات» entry; regenerate its snapshots), `apps/web/src/app/features/views.ts` (the add-on views), `apps/web/public/i18n/platform/**`, `apps/api/src/commerce/metrics/**` (MRR with packs), the authorized shared hunks (register `saasAddonModel` / `saasAddonPriceModel` in `registry/index.ts` PLATFORM_MODELS, the plan model's `entitlements` field and the subscription model's `learningGraceUntil`, `platform-perms.ts` read/all of `saas-addon*` like `saas-plan*`), `e2e/admin-plans*.spec.ts` |
| **C1 copy** | `apps/api/src/cms/seed/pages/{pricing,landing,features}.ts`, `apps/api/src/site-kit/blocks/pricing.ts` (the pack line, the «التعلّم» marks per plan from `entitlements`), `apps/api/src/cms/seed/content/{help,blog,legal}.ts` (plans, packs, upgrade / downgrade, storage accounting; «باقة واحدة» claims), `docs/design/copy/**` (pricing deck), `scripts/campaign/**` (the ads' «الباقة الاحترافية بكل المزايا» lines → the two plans), `apps/api/src/site-kit/mocks/screens-p6.ts` (the product shot's plan name), the notification / reminder texts (`apps/web/public/i18n/**` notification keys of the new kinds — coordinate the key names with B1), `docs/LEARNING.md` (storage accounting, plans), mediafish SMS defaults text proposal for O1; their specs (`apps/api/test/cms-seed/**`, deck sync) |
| **O1 mediafish addons** (Odoo repo `/mnt/D/Dev27/odoo19/mediafish/mediafish_ecms_app`, branch `ecms-lines` from `19.0`, **commits only, never push**) | `mf_ecms_billing_cart` 19.0.1.2.0 (the order line model, create_order `lines` + natural key, the order object's lines, the booking with lines, `get_config.cart.lines` / `max_lines`, views, tests, `doc/API.md` §24 mirror, i18n ar), `mf_ecms_billing_api` 19.0.1.5.0 (`_ecms_build_invoice` with lines, the invoice object's `lines`, tests); a throw-away Odoo database only (never `finance199`, never a server) |
| **T1 fake + e2e** | `apps/api/test/fakes/fake-odoo-server.ts` + `fake-odoo-cart.spec.ts` (v1.4: lines, `/__env {lines, linesDrift}`), `e2e/helpers/billing-stack.sh` hunks, the cross-cutting flows `e2e/plans-*.spec.ts` (trial → pay Learning + packs; upgrade mid-period; add a pack; remove at renewal; downgrade; the grace end with byPlan on; over-limit upload refused with the upsell; v1.3 mediafish → packs not offered) — run after W1 / W2 merge into p10-int |
| **R review** | read-only: the money review (proration, lines, idempotency, applyPaid of every kind, the pending rollover, double payment / void races), the entitlement review (every reader, fail closed, the kill switch), the copy / claims audit |

## 5. Order, merges and gates

1. `p10-0` (this step) → `p10-int` is cut from it.
2. **In parallel:** T1's fake (first: small; B1 needs it), B2, C1, O1. **B1** starts at once on its own specs and merges
   T1's fake when it lands.
3. **W1 and W2** build against the shared DTOs at once (mock API answers); they rebase on B1 (W1) / B1 + B2 (W2: the
   limits' `addon` source) before their merge.
4. **Merge order into `p10-int`:** p10-0 → T1 → B2 → B1 → W2 → W1 → C1 → T1's e2e → R. After each: the full vitest, the
   OFF/zero-change specs (with byPlan false nothing about «التعلّم» changes: `learning/gate.int`, `site-off.int`,
   `menu.spec`, `zero-change.int`), the route inventory regenerated with `-u` (never hand-merged), the billing / cart
   suites, arabic-lint, no-odoo-strings.
5. **Gates (each group):** typechecks (shared, api + specs, site, web app + site, e2e); its own specs; the full vitest
   on its own DBs; for B1 the money specs: every kind × every billing mode × v1.3 / v1.4 mediafish, the proration
   examples of §3.7 end to end against the fake (Odoo's split per line), a double payment, a change racing a renewal, a
   repriced void with a live reference; for B2: every reader with byPlan off = Phase 9 byte for byte, on = by plan,
   the grace edges, the accounting table of §3.4 row by row, the overshoot (a 60-min video completes ≤ its reservation);
   for W1 / W2 axe 0 serious / critical at 390 and 1440 AR / EN; for O1 its Odoo tests + a real upgrade on a throw-away
   DB keeping v1.3 orders; for T1 the flows in Chromium + WebKit.
6. **Integration (`p10-int`):** migrations from production's state (git archive of production → platform 0016, p9b-int's
   0017, then 0018) with production-like data, a second migrate a no-op, the rollback rehearsal (the previous release on
   the migrated DB after Phase 10 rows were written: boot, the subscription page, the console, a renewal offer, a paid
   change order → `no_extension` alert, never a crash), the e2e flows, the production build budget.

## 6. Rollout

Production order (the lead, with the owner where marked):
1. **Before the deploy (owner, console):** confirm the Basic plan's prices are 1,140 / 11,400 (`/admin/plans`); note the
   paying Basic centers (the migration grants their grace: the lead lists them first, read-only).
2. **Deploy ECMS** (`scripts/deploy.sh`; platform 0018 after Phase 9b's 0017): two public plans, the Basic rename, trials
   on the Learning plan, the grace rows; `learning.byPlan` false → nobody loses «التعلّم»; mediafish still v1.3 → plans
   are sold one line each, packs and changes are not offered.
3. **`cms-sync --apply`** of the pricing / landing / features pages, the help articles and the new posts (it bumps the
   platform epoch and purges): the copy matches the two plans (OPS §cms-sync; the app-content gate unchanged).
4. **mediafish (owner):** install O1's addons — `-u mf_ecms_billing_api,mf_ecms_billing_cart` (19.0.1.5.0 / 19.0.1.2.0) + a
   restart; ECMS upserts the new products (ECMS-LRN-*, ECMS-STG5-*, the Basic names) on the first order; «جاهزية الفوترة»
   then shows `cart_lines` ✓ → packs and mid-period changes appear on the subscription page.
5. **One real check (owner + lead):** the internal test center buys the Learning plan + a pack and upgrades mid-period
   with small real payments (as Phase 2's step 2c), and the accountant checks the invoice lines, the products and the VAT.
6. **Switch «حسب الباقة» on (owner, console › الإعدادات › التعلّم):** `learning.byPlan = true`. Since the second review
   (F2) no center loses «التعلّم» at the switch: each one that would (a Basic center outside its grace, a trial on the
   Basic plan, a lapsed never-paid trial) gets a grace until the switch's day + 14 at least (a trial: its end when later),
   with the T-14 / T-3 reminders; the grace list ends on its dates. Production on 2026-10-24: aboelella (a trial kept on
   Basic, ending 2026-11-01) gets the switch's day + 14.
7. **Protected video is offered** (since 2026-10-23: the console's «الفيديو المحمي» = every learning center; the P2
   copy approved as written on 2026-10-22; the evidence rows in docs/LEARNING.md §6): the Learning plan's P2 line is in
   0018's insert, so a database migrated by this release gets it; a database where 0018 already ran (none in
   production) keeps its row — add LEARNING_PLAN_VIDEO_FEATURE in `/admin/plans` there. If protected video stops being
   offered, remove the line in `/admin/plans` (docs/LEARNING.md §8.3).

## 7. Rollback

- **Fastest (no deploy):** switch «حسب الباقة» off → every center has «التعلّم» as before Phase 10 (the setting
  rules alone).
- **Code rollback** (the symlink switch): 0018 is expand-only; the previous release ignores the new tables and columns,
  sells both plans as one-line orders (each price has its own product code), reads trials on the Learning plan as any
  billable plan, and treats a paid `change` order as a paid invoice that adds no day (`billing_refund_manual` alert: the
  owner refunds or the lead re-applies after the re-deploy). Before rolling back: no `change` order live (the console
  lists them), no pack purchase in flight. Packs paid stay recorded in `subscription_addons` and apply again after the
  re-deploy.
- **Two gaps of a code rollback (the integration's review #12)** — the previous release knows neither a pending period
  nor packs; no code change on it (no safe one-liner: its issuers' plan check is the gap itself), so the lead does this:
  1. *A pending plan never comes into force, and its renewal is refused.* A row whose `price_id` is another plan's — a
     trial that prepaid Basic, a renewal paid early with another plan (`pending_plan_id` set) — keeps its `plan_id` (the
     previous release has no rollover), and its issuers refuse a price of another plan (`no_price`): the renewal is
     never offered and the center lapses at its period's end. **Before rolling back**, list them (read-only):
     `select s.id, s.tenant_id, s.plan_id, pp.plan_id as price_plan, s.pending_plan_id, s.pending_from from subscriptions s
     left join plan_prices pp on pp.id = s.price_id where s.pending_from is not null or pp.plan_id <> s.plan_id;` — on (or
     after) each one's `pending_from`, the console's «تغيير الباقة» «الآن» with the price's plan and period (the previous
     release's set-plan «now» sets the plan and its price together). None listed: nothing to do.
  2. *Renewals paid during the rollback keep packs in force unbilled.* The previous release bills the plan alone and never
     writes `subscription_addons`: after the re-deploy the packs still in force were not billed for the period paid
     meanwhile. **After the re-deploy**, list them (`:back` = the rollback's start):
     `select a.subscription_id, a.tenant_id, a.quantity from subscription_addons a where a.quantity > 0 and exists (select 1
     from subscription_events e where e.subscription_id = a.subscription_id and e.kind = 'paid' and (e.details->>'applied')::boolean
     and e.at > :back and not (e.details ? 'addons'));` — the owner decides per center: bill the packs for that period
     (a manual order), or leave them free until the renewal (whose order bills them).
- **mediafish:** v1.4 accepts every v1.3 request; the addons need no downgrade.

## 8. Risks

| Risk | Mitigation |
|---|---|
| A reader of «التعلّم» bypasses the entitlements | fail closed with byPlan (no entitlements → false); B2's inventory of readers; R's review; byPlan default false |
| Proration off by a piastre against mediafish | piastre-exact shared function; Odoo never prorates; the fake computes Odoo's split; the total check stays |
| A renewal paid early hides the period's plan | pending plan / packs + the tick + the resolvers read them from their day (D13); changes refused meanwhile (D12) |
| The second plan's prices without product codes rename the Basic product | each price row carries its code (0018); hooks refuse empty / duplicate codes; readiness `product_codes` |
| A center over its limit after removing packs | nothing deleted; uploads refused with the upsell; the renewal page warns before |
| Claims about protected video before it is offered | D16; the claims audit (C1, R) |

## 9. Open questions for the owner — closed (2026-10-23)

All five were answered by the owner on 2026-10-23 (§2, items 8–12): the Learning plan highlighted; a trial that pays
early starts its period, plan and packs at the trial's end; changes refused while the next period is paid, with the
date they become possible on the screen; at most 20 packs; founding centers 5 GB, raisable per center. None is open.
