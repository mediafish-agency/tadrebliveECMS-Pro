# ECMS Pro sales operations

How the platform team runs plans, center subscriptions «اشتراك المركز», founding centers, self-serve signup, leads,
OTP and the sales analytics. The design behind it is docs/SAAS-DESIGN.md §2.1, §3.6–3.7, §4, §5.4–5.6 and §1.6; the
privacy rules are docs/PRIVACY.md; the server code is `apps/api/src/commerce/**` (work package A1). Console screens
live under `/admin` on the platform host (W1); the CMS (pricing texts, signup texts, legal pages) is docs/SITE.md.

**Phase 1 runs with billing OFF.** No invoice is issued and nothing is ever restricted: a trial that ends moves to
«متأخر في السداد» (`past_due`) with full access, the center sees a banner with «التواصل معنا», and the team converts or
extends it by hand. Payments (Fawry through Odoo) arrive in Phase 2.

## 1. Plans and prices «الباقات»

| Plan | Code | What it is |
|---|---|---|
| «الباقة الاحترافية» | `standard` | The public plan: billable, a 14-day trial, shown on /pricing. Without an active price the site shows «تواصل معنا». |
| «باقة المراكز المؤسسة» | `founding` | Hidden and free: the centers that existed before the program. Never invoiced, no timers. |

- Edit plans at `/admin/plans` (engine models `saas-plan`, `saas-plan-price`). Names, taglines and features are
  bilingual; the API re-checks them (Arabic required, length limits, at most 12 features) because the site renders them
  straight from the database.
- `standard` and `founding` keep their code and their billable flag and cannot be archived (the code depends on
  them). A plan a center uses keeps its code and billable flag too.
- **Prices include the 14% VAT** (`amount_gross`, EGP). One active price per plan and period (month / year): adding an
  active price archives the previous one.
- **A price a center's subscription points at is immutable.** Editing its amount, plan or period archives it and
  inserts the edited copy as a new price; the centers keep the old price until an admin moves them (§4.4 of the
  design: with notice). An unused price is edited in place.
- Every plan or price change bumps the site epoch in the same transaction: /pricing and its JSON-LD show the change
  within 15 seconds (at once when the renderer purge is wired). `GET /api/public/saas-plans` answers the public plans
  with their active prices (cached 60 s).

## 2. Center subscriptions «اشتراكات المراكز»

Every center has exactly one subscription, created with the center in the same transaction:

- **From the console** («إنشاء مركز»): the admin chooses founding or a standard trial. With no choice the center gets a
  standard trial: a center is never founding by accident (the founding backfill of migration 0002 covered only the
  centers created before `founding_cutoff`).
- **From a signup:** always a standard trial (`source = signup`).

States (docs/ARABIC-STYLE.md wording) and what the center can do:

| State | Arabic | Access | How it is reached in Phase 1 |
|---|---|---|---|
| `trialing` | فترة تجريبية | full | creation; «تمديد الفترة التجريبية» |
| `active` | ساري | full | founding centers; an admin's forced state (Phase 2: a payment) |
| `past_due` | متأخر في السداد | full | the trial ended (grace 3 days, then it simply stays: billing is off) |
| `read_only` / `cancelled` | للقراءة فقط / ملغى | read only | never automatically while enforcement is `off` |
| `locked` / `ended` | مغلق / منتهٍ | billing page only | never automatically while enforcement is `off` |

Only the subscription service writes `tenants.access`, and the center sees a change on its next request.

**The lifecycle tick** runs every 15 minutes. With `enforcement` (`/admin/settings/lifecycle`):

- `off` (Phase 1): trials end in `past_due`; nothing is restricted. The «Trials ended» list (`past_due`) is where the
  team calls the owner, extends the trial or converts the center.
- `shadow`: what `on` would do is written as a `shadow_transition` event and an alert («shadow_transition»), and
  access stays as it is. Run it for 14 days before `on`.
- `on`: restrictions apply, but only when ALL hold: billing enabled, a successful «اختبار الاتصال» within 24 hours with
  portal payment enabled, a way to pay offered at least 3 days earlier, and no complimentary days running.

**Overrides** (the «الاشتراك» panel of a center; every one needs a reason, and is written to the center's timeline
and to `platform_audit`):

| Action | Permission (roles) | Effect |
|---|---|---|
| Extend the trial | `subscription:extend_trial` (owner, accounting, support) | +1–90 days; a trial that already ended (past_due, no paid period) restarts as a trial |
| Complimentary days | `subscription:override` (owner, accounting) | `exempt_until`: no restriction before that date |
| Set / unset founding | same | founding = free and active, no timers; unset = a fresh standard trial |
| Change plan / period | same | now, or at the next renewal (needs an active price for that period) |
| Force a state | same | any state for an invoiced subscription; a founding one can only be `active`; while billing is off (Phase 1) a state that reduces access (read only, locked, cancelled, ended) is refused — use «إيقاف المركز» (suspension) for an abusive center |
| Note | same | a timeline entry only |

## 3. Founding centers

The centers live before the program (`demo`, `ibrahiemel-tatawy` in production) were stamped founding by migration
0002. A founding center is always `active`, has no banner and no timer, and is **never invoiced**: the Phase 2
checkout refuses a free plan (`assertInvoiceable`), the lifecycle tick never picks it up, and no override can move it
out of `active` except «unset founding», which turns it into a standard trial on purpose. If the boot check reports
`tenant_without_subscription` for a center (e.g. one created by an older release after a rollback), give it a
subscription by hand with the team owner's decision; the check never creates one.

## 4. Self-serve signup `/signup`

Settings: `/admin/settings/signup` (`platform_settings.signup`):

| Mode | What happens |
|---|---|
| `off` (default) | The site's CTAs go to /demo; the signup API answers «التسجيل من الموقع غير متاح الآن». |
| `assisted` | «بياناتك» → «بيانات مركزك», no OTP. The request waits as «بانتظار الاعتماد» with an `assisted_signup` lead. |
| `instant` | «بياناتك» → «تأكيد الرقم» (OTP) → «بيانات مركزك» → «تجهيز مركزك» → the owner lands signed in. |

- **Caps:** past `hourlyCap` (5) or `dailyCap` (25) signups, a new instant request falls back to assisted. It also
  falls back when OTP cannot be delivered (OTP delivery off, Odoo without the OTP addon, refused keys, the day's
  signup budget spent).
- **Assisted approval** (`signup:approve`: owner, sales): open the request from «طلبات التسجيل», call the owner, then
  «اعتماد» provisions the center with the password the owner chose (kept only as a scrypt hash, cleared once the center
  holds it) or «رفض» with a reason. After approval send «بيانات الدخول» by WhatsApp: the center's address and the login
  mobile number. **The password is never sent and nobody on the team ever sees it.** Undecided requests expire after
  30 days. The request shows «لغة المالك» — the language the owner used in the wizard: call in it; the new center opens
  in it for the owner (their own language setting; staff keep theirs).
- **First sign-in:** the owner's home page shows «ابدأ مركزك في خمس خطوات» (logo, students, a group with its sessions,
  student cards, the first attendance), ticked from the center's own data. Self-serve centers and new console trials
  get it; founding centers do not. The owner can hide it; it goes away for good once every step is done.
- **One trial per verified phone:** a phone that already completed a signup, or owns a center that came from a signup
  or had a trial, is refused a second trial («استُخدمت الفترة التجريبية لهذا الرقم من قبل»). Add a second center for
  that customer from the console.
- **The center address (slug):** checked live (format, reserved words, taken), held 30 minutes for the visitor who
  checked it; two visitors completing with the same address at once → one wins, the other is asked for another.
- **After signup:** the owner lands in the center through a single-use link valid 120 seconds, only within 10 minutes
  of the center's creation (otherwise the login page with the phone prefilled).
- **Housekeeping (every 15 minutes):** unverified requests expire after 24 hours; a verified request abandoned for 24
  hours expires and its lead becomes `signup_abandoned`; requests whose
  provisioning finished or failed follow their center.
- Bots: a hidden honeypot field, a signed time trap (`GET /api/public/form-token`), and limits counted in the database
  (10 starts an hour per network address, 5 a day per phone). Every answer to «بياناتك» is identical whatever the phone:
  that a phone owns a center is shown only after the phone is proven.

## 5. OTP «رمز التحقق»

- ECMS makes and checks the 6-digit code (valid 5 minutes, 5 tries, a resend after 60 s, by WhatsApp); Odoo only
  delivers it. Only an HMAC of the code and of the phone is stored; the code is never logged (except with
  `OTP_DELIVERY=log`, which production refuses).
- Limits, all counted in the database (they survive a restart): 3 codes per phone in 15 minutes and 6 a day; 20 an
  hour per network address (signup and find-center together); daily budgets per purpose (`/admin/settings/otp`:
  signup 300, find-center 300). At 80% of a budget an `otp_budget` alert opens; at 100% sending stops for that
  purpose (signups fall back to assisted).
- **Delivery** (`OTP_DELIVERY` in the API env): `off` (signup is assisted only, find-center unavailable), `log`
  (development: the code is written to the API log and to the fake Odoo's `/__otp`), `odoo` (`send_otp` through the
  Odoo addon `mf_ecms_billing_otp`, docs/ODOO-ECMS-API.md).
- **Odoo keys** never pass through the console. On the VPS:

  ```bash
  sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/odoo-credentials.js --stdin < odoo-keys.txt
  ```

  The note holds the `pk_ecms_…` public key and the secret after «Secret:» (optionally «Callback secret:» for Phase 2).
  The CLI tests them with `ping` first and saves nothing when Odoo refuses them; it prints the checklist, never a
  secret. `ODOO_API_URL`, `ODOO_ENV` and `ECMS_INSTANCE_ID` come from the env file.
- `/admin/settings/integrations` (`integrations:test`: owner, accounting): «اختبار الاتصال» shows the readiness
  checklist (company, journal, tax, portal payment, OTP channels, clock) and clears an "OTP unavailable" state after
  the addon is fixed; «إرسال رمز تجريبي» sends one code to a team phone (the code is never shown or stored).
- Alerts: `otp_failure_rate` (half of the last hour's deliveries failed, at least 5; or Odoo refused the call:
  addon missing, keys refused), `otp_budget`.

## 6. «نسيت رابط مركزك؟» (find my center)

`/signin?find=1` on the site: the visitor enters a mobile number; a code is sent only when it is a center owner's
number, and the answer is identical either way. After the code, the page lists that owner's centers (links are never
put in the message itself). It uses the find-center OTP budget and limits.

## 7. Leads «العملاء المحتملون»

- **One customer, one lead, by mobile number.** Every source lands here: /demo, /contact and the pricing forms (`demo`,
  `contact`, `pricing`) and every signup from its first step (`signup`, then `assisted_signup` or `signup_abandoned`).
  A number already in the list is never created twice: its lead goes back to «جديد» (a closed one reopens) and moves to the
  top, the new details replace the old, the same person keeps following it, and the earlier message stays in its
  history as «تواصل جديد من العميل». The console refuses a second lead with the same number.
- «مرحلة التسجيل» on the lead shows how far its latest signup got, and «المركز» its center. «سجل التسجيل» remains the
  technical log of signup attempts and where assisted requests are approved; sales work from the leads.
- Each lead records its page, UTM, language and consents (privacy required; marketing optional). A signup that did not
  accept marketing contact is still a lead: check its consents before any marketing message.
- Work them at `/admin/m/lead` and the board `/admin/leads/board` (owner, sales; content can read): statuses «جديد»
  → «تم التواصل» → «تم تحديد عرض توضيحي» → «مؤهل» → «تم التعاقد» / «لم يتم التعاقد» / «غير جاد». A closing status
  stamps the closing date; reopening clears it; every status change is logged as an activity. An activity with a due
  date sets the lead's next follow-up.
- Limits, counted in the database: 5 form submissions an hour per network address, 3 a day per phone; a honeypot submission is
  answered normally and dropped.
- Retention (docs/PRIVACY.md R1): leads marked lost or spam are deleted with their activities 24 months after closing.
  A person who asks to stop being contacted: set the lead to «لم يتم التعاقد» and note it (docs/PRIVACY.md §6.3).

## 8. Analytics and Web Vitals

- No third-party script runs on any ECMS origin. After the visitor's consent the site sends events to
  `/api/public/collect`, and the API forwards them to GA4 (Measurement Protocol) and, with marketing consent, to the
  Meta Conversions API. Center hosts are never forwarded. The API checks the consent itself (the `ecms_consent`
  cookie must hold what the event claims) and forwards a page as its path only and a referrer as its origin and path:
  a query string never reaches Google or Meta.
- Configure at `/admin/content/consent-analytics`: the GA4 measurement id and the Meta pixel id in
  `platform_settings.analytics`, the GA4 API secret and the Meta access token as write-only secrets (owner only).
- The server sends `sign_up` to GA4 when a signup completes (with the visitor's analytics id captured at the start of
  /signup). Meta `StartTrial` needs the visitor's marketing-cookie consent and Meta ids at signup start, which the
  signup contract does not carry yet: not sent in Phase 1.
- Web Vitals (LCP, CLS, INP) from 20% of page views, without a cookie or an identifier, are stored as the daily p75 per
  page type (`web_vitals_daily`, 24 months) for the dashboard.
- **Phase 7 (P7-B, docs/PHASE7-PLAN.md §B).** The relay also serves TikTok's Events API, sends `view_content` and
  `contact` (a wa.me click), the lead's `generate_lead` (its id answered to the browser), `sign_up` at signup complete,
  `trial_start` when the center is active and `purchase` (+ Meta Subscribe on the first paid invoice) for a PRODUCTION
  invoice of a center that came from a signup, net of VAT. GA4 needs analytics consent, Meta and TikTok marketing
  consent (with the sha256 of the phone / email only). The **browser tags** (Google tag, Meta Pixel, TikTok Pixel) load
  only while `analytics.browserTags` is on, after consent, on the marketing pages only, once the console has its own
  host and consent texts v2 are published — until the owner turns that switch on, the paragraph above stays true.
  Settings: the same page, one section per vendor (id, switch, write-only key, test code, checklist); the leads and
  signups lists gain «المصدر» and the campaign fields; the dashboard shows «حسب المصدر — آخر 30 يومًا»; /admin/health
  counts what each provider took or refused and the tag pages' CSP reports.

## 9. Jobs and metrics

| Job | When | What |
|---|---|---|
| Lifecycle tick | every 15 min | due trial / grace / window ends (§2) |
| Signup housekeeping | every 15 min | expiry, abandoned-signup leads, provisioning follow-up |
| Web Vitals flush | every 5 min and at shutdown | the in-memory samples → `web_vitals_daily` |
| Metrics rollup | hourly | `platform_metrics_daily`: MRR gross / net (÷ 1.14), ARR, paying, trialing, past due, read only, locked, cancelled, ended, founding, signups, conversions, churn, collected (0 in Phase 1). Yearly prices count ÷ 12. |
| Retention | daily | PRIVACY.md R1 (lost / spam leads, 24 months), R4 (closed signups, 90 days), R7 (OTP challenges, 7 days), R9 (handoffs, 1 day), R13 (Web Vitals, 24 months). Network addresses are stored only as a hash salted per day. |

## 10. Local development

- `OTP_DELIVERY=log`: codes appear in the API log (and in the in-process outbox the specs read).
- The fake Odoo (`node apps/api/test/fakes/fake-odoo-server.ts --port 3419`) speaks `ping` and `send_otp` with the
  real idempotency rules; `GET /__otp` lists the codes it delivered (and the codes `OTP_DELIVERY=log` posts to it when
  `ODOO_API_URL` points at it), `POST /__env` switches channels, the sandbox company or the OTP addon off,
  `POST /__faults` simulates timeouts and lost answers. Point the API at it with
  `ODOO_API_URL=http://127.0.0.1:3419/ecms/api/v1 ODOO_ENV=test ECMS_INSTANCE_ID=dev-<name> OTP_DELIVERY=odoo` and store
  any `pk_ecms_<32 hex>` key with any secret through the CLI.
- The specs: `apps/api/test/commerce/**` (unit, and integration on throw-away platform databases with real center
  databases named `ecms_t_a1…`, dropped afterwards).
