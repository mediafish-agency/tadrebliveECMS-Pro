# The student and guardian portal: DPIA, retention and requests

> **Draft for a lawyer's review.** This is the data protection impact assessment of «بوابة الطلاب وأولياء الأمور»
> (Phase 4). It was written by the engineering team from the code as built; it is **not legal advice** and must be
> reviewed by a lawyer licensed in Egypt before the portal is opened to any center other than the pilot. Statements
> marked **[legal]** need the lawyer; **[owner]** needs an owner decision. §13 lists them all.

It **extends `docs/PRIVACY.md`** (the platform DPIA): the law, the definitions, the platform's own processing, the
backup and log rules, the breach procedure and the sub-processor list there apply here unchanged; this file adds what
the portal changes. Sources: `docs/SAAS-DESIGN.md` §7, `docs/CONTRACTS.md` «Phase 4 (portal) — step 0» (names and paths
as built), `packages/shared/src/portal.ts` (the limits and the whitelisted DTOs), `packages/shared/src/portal-notices.ts`
(the two notices, whose wording follows this file), `apps/api/src/portal/retention.ts` (the purge). Phase 5 (a center's
own WhatsApp Business number, `docs/WHATSAPP.md`) adds one delivery path for the codes and the login links (§6) and
version 2 of both notices (§11).

**What the portal is.** A read-only web app (Phase 9: except «التعلّم» where a center runs it — learners then write
their progress and quiz answers, and students may sign in by their own number or a code: §14) on the center's own host
(`https://<center>/portal`) where a guardian, or a student when the center allows it, signs in with the mobile number the center recorded and sees that student's
attendance, marks, published results, exams, schedule and learning-platform status — and, only when the center turns it
on, dues and receipts. Nothing about a student can be entered or changed there: a user only accepts the privacy
notice and manages their own devices.

**When it runs.** The portal is **closed by default** for every center. It is open only when (1) the platform made it
available to that center (platform setting `portal`, default: no center — the pilot first), (2) the center's owner
accepted the processor notice (§11) and switched it on, and (3) the center is not locked (`billing_only`). Closed, every
portal call answers 404 and nothing is processed. A `read_only` center (an unpaid subscription before the lock) keeps its
portal open — guardians only read — and keeps every way to take access away: «منع الوصول», removing an extra number,
signing numbers out, switching the portal off or narrowing its settings; what gives access (an extra number, removing a
stop, a login link, switching on or widening the settings) waits for the subscription.

## 1. Roles

| Party | Role for the portal's data | What it does |
|---|---|---|
| **The center** (each education center that switches the portal on) | **Controller** | Decides whether the portal runs, who can sign in (guardians, students, extra numbers, blocks), what is shown (sections, money), and answers data subjects' requests. It records the underlying data (students, numbers, attendance, marks…) in its own ECMS database. |
| **ECMS Pro** (the platform on `ecms.tadreb.live`, operated by [Company legal name] **[owner]**) | **Processor** on the center's instructions | Hosts the center's database, runs the portal, signs people in, purges the portal data on schedule, helps the center with requests and breaches. It uses the data for no other purpose. |
| **The hosting provider** (DigitalOcean today: the app server, the shared database server, the encrypted backups) | Sub-processor | Stores everything (§8). |
| **The Odoo operator** (the live Odoo that runs the OTP bridge, `send_otp`; operated by mediafish **[owner]: same legal entity as the ECMS operator or not**) | Sub-processor for **code delivery only**, under the Odoo DPA (`docs/SAAS-DESIGN.md` §10 Q6) **[legal]** | Receives a mobile number, the 6-digit code, the language and the purpose `portal_login` **in memory**, passes them to WhatsApp or SMS, keeps a masked delivery record (§9, R8). Never receives any student data or the center's name. |
| **Meta** (WhatsApp Business, through Odoo) and **e& Egypt** (SMS, through Odoo, only when the center allows SMS) | Sub-processors of the Odoo operator | Carry the message that holds the code, under their own retention. |
| **Meta through the center's own WhatsApp Business number** (Phase 5: only when the platform made WhatsApp Business available, the center connected its number, accepted that notice and turned «إرسال رموز التحقق إلى البوابة من رقم المركز» on, and the code template is approved) | **The center's own provider**, under the center's contract with Meta (not a sub-processor of the platform **[legal]**; `docs/WHATSAPP.md` §1) | Receives the number and the code (Meta's authentication template, Arabic or English), delivers it from the center's number, keeps it under its own retention. A send refused before Meta accepted it falls back, in the same request, to the Odoo bridge with the **same code**. ECMS keeps only `wa_otp_sends` (no code, no number; R28). |

The center's acceptance of the processor notice (§11) is recorded in its database (version, time, the owner's user id)
and the database refuses to switch the portal on without it. The notice summarizes the **data processing annex** of the
terms of service, which is still to be drafted **[legal]** (`docs/PRIVACY.md` §1).

The platform's own `otp_challenges` table (platform database) holds the portal's code challenges (purpose
`portal_login` + the center's id): for those rows the platform acts as the center's processor too.

## 2. The processing inventory

Every row is the center's data processed on its behalf. The legal basis is the **center's** to establish; the column
gives the basis we expect it to rely on **[legal]**.

| # | Activity | Data subjects | Data | Where | Purpose | Expected basis (center) | Who sees it | Retention (§9) |
|---|---|---|---|---|---|---|---|---|
| PT1 | Showing a student's data | Students (mostly minors); teachers by display name (and photo, with their consent) | Only the whitelisted DTOs of `portal.ts`: the student's name, code and grade; attendance (date, time, group, subject, teacher's display name, status); session marks; published exam results; schedule; learning-platform statuses (never an account number); dues and receipt links **only with `showMoney`**; the teacher's photo `teacherAvatar` only with the teacher's consent (§5) | Read **live** from the center's database at each request; nothing is copied | Keep guardians (and students) informed of attendance and progress | The education service contract with the guardian; guardian consent for minors where the law requires it **[legal]** | The holders of the numbers linked to the student (§3) | Not stored by the portal |
| PT2 | Portal identities | Whoever signs in (guardians, students, extra guardians) | Mobile number (E.164), status, `token_version`, the privacy notice version accepted and when, language, last sign-in, created / updated | `portal_identities` | Sign-in; proof that the notice was shown and accepted | Contract; legitimate interest (security); legal obligation (transparency) | The person (own number masked: `010****5678`); the center's staff with `portal:access` on the student's panel (numbers they already hold) | R23 |
| PT3 | Devices (sessions) | Same | Identity id; the refresh token's sha256; the refresh family id; expiry, revocation; a coarse device label («Chrome على Android»: browser family and OS only; stored in the sign-in's language, read in the reader's — Q1, `localizeDeviceLabel`); HMACs of the user agent and of the IP (daily salt); created / last used | `portal_sessions` | Keep a device signed in (60 days sliding), «الأجهزة», stolen-token detection | Contract; legitimate interest (security) | The person («الأجهزة»); staff (count and last use per number) | R22 |
| PT4 | Code challenges | Anyone requesting a code | Phone HMAC (never the number), code HMAC, attempts, channel, delivery status, IP HMAC, center id, the route (`central` / `center`, Phase 5) | Platform `otp_challenges` | Verify that the person holds the number | Legitimate interest (security); contract | — | R7 (7 days) |
| PT5 | Code delivery | Same | Number + code + language + purpose, **in memory**; Odoo keeps a masked number, channel, status, message id. **Center route** (Phase 5): number + code to Meta through the center's own account; ECMS keeps `wa_otp_sends` — the challenge id and try, language, Meta's message id, status — **no code, no number** | Odoo bridge; WhatsApp / SMS; or the center's WhatsApp Business number | Deliver the code | Contract; legitimate interest | Odoo operator, Meta, e&; or Meta under the center's contract | R8; R28 (7 days) |
| PT6 | Sign-in attempts | Anyone trying to sign in | Kind (`otp_request`, `otp_verify`, `link`), phone HMAC (only on a failure that counts toward a phone, and on a success), IP HMAC, success, time | `portal_auth_attempts` | Lock brute force and abuse; counted in the database so limits survive restarts | Legitimate interest (security) | — | R20 |
| PT7 | Login links «رابط الدخول إلى البوابة» | Guardians / students the staff invite | The token's sha256 (the token itself only in the link), the number, the issuing student page's id, the staff member, created / expires (24 h) / used; an audit entry. Sent from the center's own WhatsApp Business number when it is active (Phase 5, `send`): the stored message text masks the token (`#t=…`); only the send queue's request body holds it, masked 24 hours later | `portal_login_links`, the center's `audit_log`; Phase 5: `wa_messages` (masked), `wa_outbox` | Sign in without a code (no OTP, a locked-out guardian) | Contract | Staff who issue them | R21; R25 / R27 (`docs/WHATSAPP.md` §6) |
| PT8 | The access log «سجل الاطلاع» | Whoever signs in; the students viewed | Identity id, student id, the page (`children`, `overview`, `attendance`, `marks`, `results`, `exams`, `schedule`, `lms`, `balance`, `receipts`), time — **never a number, an IP or a query** | `portal_access_log` | Accountability: who viewed which student's data and when (breach assessment, disputes, access requests) | Legitimate interest (security); the controller's accountability duty | Platform support on the center's instruction (no screen shows it) | R18 (180 days) |
| PT9 | Extra numbers «رقم محمول إضافي» | Second guardians | Student id, number, relation («الأم»، «الأب»…), staff member, time (≤ 4 per student) | `portal_contacts` | Let another guardian sign in | The center's instruction (the guardians' request) | Staff with `portal:access` | R24 |
| PT10 | Access stops «منع الوصول» | Numbers stopped from a student | Number, student id, reason, staff member, time | `portal_blocks` | Stop a number from seeing a student (custody, a wrong number, a guardian's request) | Legal obligation / legitimate interest (protecting the child) | Staff with `portal:access` | R24 |
| PT11 | Portal settings and the processor notice | The center's owner | Settings; the accepted notice version, time and owner's user id | `portal_settings` | The center's instructions; proof of acceptance | Contract | The center's managers | R24 |
| PT12 | Server logs | Anyone | Path (a login token travels in the URL **fragment**, which never reaches a server; `redactPath` removes any `t=` anyway), status, IP, user agent — **no number, no code, no token** (tested in production mode) | journald, Caddy | Security, debugging | Legitimate interest | Platform operators | `docs/PRIVACY.md` R15 |
| PT13 | Staff actions | Staff | Links issued, revocations, blocks, extra numbers, settings changes, erasures of a number's portal data (`portal-erase`: the number masked, the reason, the counts — §10.1) | The center's `audit_log` | Accountability | Legitimate interest | The center's managers | The center's audit log (no purge) |

Backups (`docs/PRIVACY.md` P15 / R16) hold all of the above in encrypted form; deleted rows leave them within 12 months.

## 3. Who sees a student's data

The rule is computed **live on every request** (nothing cached), for the verified number P:

- the students whose `guardian_phone` is P (while the center allows guardians), plus
- the students whose own `phone` is P (only while the center allows students — §4), plus
- the students to whom the center added P as an extra number (`portal_contacts`);
- minus the students the center stopped P from (`portal_blocks`);
- limited to the student statuses the center chose (default: «مستمر» only);
- only while the portal is open. The student's `whatsapp` number is never used.

Consequences: one guardian sign-in shows every child linked to that number; **correcting a number on the student's
record cuts the old number's access at its next call** (401); a blocked number loses that student at once. Staff see
the portal's numbers of a student on its page (`portal:access`: the center's admins and front desk; teachers never);
settings need `portal:manage` (admins), and only the **owner** accepts the processor notice. Platform staff have no
screen over a center's portal data; operators reach the database only for support and operations.

## 4. Minors

Most students are under 18; the PDPL treats children's data as **sensitive data** (`docs/PRIVACY.md` §1).

- **Guardian-mediated by design.** Access follows the numbers the center recorded for the child; the guardian's number is
  the default door, and a guardian can ask the center to stop any number — including the student's own — from seeing
  the student («منع الوصول»).
- **The student's own number** opens the portal only while the center allows students (`allow_students`). **Its 0014
  default is OFF** (decided by the owner at the Phase 4 integration, before 0014 reached production): a center opens it
  deliberately, for older students, in its portal settings; once open, what covers it is the center's confirmation, in
  the processor notice, that a student under 18 signs in with their own number only with their guardian's knowledge.
  The platform does not check ages (birth dates are optional).
- **Nothing more about the child** than the whitelist: no photo, no national ID, no birth date, no address, no notes,
  no guardian name, no other student; results are exactly the `/s/<token>` page's whitelist.
- **Plain language.** The privacy notice is written for parents in plain Egyptian MSA (and English), short sentences,
  shown before any data. The same text is shown to a student who signs in.
- **Custody and family disputes.** The center handles them as controller: a court order or a guardian's documented
  request is carried out with «منع الوصول» on the other number (immediate), and by removing an extra number.

## 5. Data minimisation

- **Whitelisted answers.** Every portal answer is a DTO of `portal.ts`; `forbiddenPortalKeys()` is run over every answer
  in the data specs and fails on any phone, WhatsApp, guardian name, national ID, birth date, address, note, token,
  hash, IP, user agent, staff id, teacher id or phone, share, salary, account number or other students' data.
- **Money off by default.** Dues and receipts (`balance`, `receipts`) exist only with `showMoney`, which the center
  turns on; otherwise those calls answer 404 and money keys are refused by the same check.
- **Sections are switchable** (attendance, marks, results, exams, schedule, learning platform).
- **Numbers.** A user sees only their own number, masked. The access log and the attempts never hold a number; the
  attempts and the sessions hold HMACs only; the IP HMAC's salt changes every Cairo day, so it cannot link days.
- **No copies.** Student data is read live; the portal stores only what sign-in and accountability need.
- **No analytics, no third parties** on the portal (the platform's CSP allows no third-party script or image).
- **Short-lived artefacts.** Codes: 5 minutes, single use, never stored in clear. Links: 24 hours, single use, one live
  link per number (a new one ends the previous).
- **The teacher's photo `teacherAvatar`** («الصورة الشخصية», tenant 0021; `portal/data/teacher-avatar.ts`): on
  `PortalSessionRef` (the next session, the upcoming sessions), `PortalScheduleGroup`, `LearnCourseCard` and
  `LearnCourseView.course` — the 256 px path of the photo of the **active** staff user linked to that teacher, only
  while that user has a photo **and** the portal consent (given by the teacher, or attested by an admin «بموافقة
  المدرس»; the latest consent wins when two accounts are linked); otherwise null and the portal shows the teacher's
  initials. Nothing else of the account (no id, login or phone). **Never** in the results (`PublicResultsData`: the
  results tab and `/s/<token>`). Accepted residual exposure: the files are public-read under unguessable names;
  revoking the consent stops new views, changing or removing the photo kills the URL (the CDN may keep it up to 1 day;
  docs/PRIVACY.md R47).

## 6. Sign-in, code delivery and security measures

- **Token isolation.** Portal access tokens have the audience `p:<centerId>`, 15 minutes, held in memory only; staff
  (`t:<id>`) and console (`platform`) tokens are refused on portal routes and portal tokens on every staff route —
  tested in both directions. The refresh token lives only in the `__Host-ecms_prt` cookie (HttpOnly, Secure,
  SameSite=Strict, host-only), 60 days sliding, rotated at every refresh with **family reuse detection** (presenting a
  rotated token ends that device's sign-in). CSRF: `X-ECMS: 1` + Origin on cookie calls.
- **Devices.** At most 5 per identity (a 6th sign-in ends the least recently used); «الأجهزة» lets the user sign out of
  the others; staff can end every device of one number (`portal:access`) or of the whole center (`portal:manage`).
  One identity's session changes run one at a time (a sign-out racing a refresh also ends the session that refresh just
  issued). **Switching the portal off ends every session** of the center (every number's `token_version` + 1, every
  device revoked): switched on again, everyone signs in again. The platform taking the portal away from a center, or
  the center being locked (`billing_only`), only **pauses** it: every page is closed meanwhile, and the devices go on
  when it is back — to end them, the center switches the portal off (or staff end the sessions) first.
- **No enumeration.** Asking for a code answers the same, in the same time, for every number; the code is **delivered
  only when the number is linked to a student now**.
- **Limits, counted in the database** (they survive restarts), all **per center** (a portal's requests never use up a
  number's codes on another center or for the platform's signup):
  - per number **and network address**: 3 codes per 15 minutes and 6 per day; per number from any address: 12 a day.
    So someone asking for codes for a stranger's number from their own network does not stop that guardian's codes,
    and a number still gets at most 12 codes a day × 5 checks each — at most 60 guesses a day at a 6-digit code;
  - 10 wrong codes in an hour lock the number **on that address** for 60 minutes (a stranger's wrong codes do not lock
    the guardian out); 60 failed checks an hour lock an address; 30 link redemptions an hour per address;
  - per address: 60 codes an hour, and at most **10 a day of the center's budget** — delivered or not, refused exactly
    like an exhausted budget (one network cannot spend a center's whole day; the answer tells nothing about the number);
  - per center a daily code budget (`daily_otp_cap`, 50 by default, never above the platform's per-center budget), with
    alerts (and a warning when one address used its share).
  A shared network (one Wi-Fi, carrier NAT) shares an address's limits: staff login links are the way in that never
  needs a code.
- **Hashing.** Code and phone HMACs; sha256 of link and refresh tokens; HMACs of user agent and IP. Nothing that could
  sign someone in is stored in clear (Phase 5: a login link sent from the center's number is masked in the stored
  message; the send queue's copy is masked once the link is dead, 24 hours).
- **Code delivery (Phase 5).** The code goes by ONE route per request, chosen before any budget is spent: the center's
  own WhatsApp Business number when it is ready (active, codes turned on, the code template approved; readiness cached
  60 seconds), else the platform's Odoo bridge (WhatsApp, SMS when allowed). A center-route send refused before Meta
  accepted it falls back in the same request to the bridge with the **same code**; an ambiguous one is not resent
  blindly, and one Meta reports failed after accepting it is sent again through the bridge (M2). The
  center route is exempt from the platform's per-center budget but keeps the center's `daily_otp_cap` and every
  per-number and per-address limit. `otp_challenges.route` records which route carried it; no code is stored anywhere.
- **Logs.** No number in any format, no code, no token in any log line (A6's production-mode spec); `redactPath` covers
  `t=`; `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` on every portal answer; the pages set
  `noindex` and `no-referrer`.
- **Live authorization** (§3), and **fail-closed state**: a portal whose state cannot be read is closed.
- **Infrastructure** (`docs/PRIVACY.md` §8): one database per center; TLS to the database server (`DB_SSL=require` with
  the CA); encrypted off-site backups; strict CSP; staff permissions with `@Can` on every route; an audit trail.

## 7. Risks and controls

| Risk | Before controls (likelihood / impact) | Controls | Residual |
|---|---|---|---|
| **A wrong or recycled number** on a student record (typing error; Egyptian operators reassign numbers after long inactivity) lets a stranger see a child's data | Medium / high | Only Egyptian mobile numbers sign in; the center confirms its numbers are correct (processor notice); live rule — a correction cuts access at the next call; «منع الوصول»; staff see each number's last sign-in on the student's page; the access log shows who viewed what | **Medium** — the main residual risk. Recommend [owner]: a reminder in the staff panel to confirm numbers at enrollment and each new academic year |
| Account takeover through a forwarded code or link, a SIM swap or a shared phone | Medium / high | Codes 5 min, single use; links 24 h, single use, superseded by a newer one, token in the fragment; the notice warns not to share them; «الأجهزة» and staff revocation; reuse detection | Low–medium |
| A stolen phone or browser with a live session | Medium / medium | 60-day sliding expiry; sign out of other devices; staff revocation (`token_version`); revoking a number ends its sessions at once | Low–medium |
| Phone enumeration (is this number a parent at this center?) | Medium / medium | Identical answers and timing; delivery only to linked numbers; DB-counted limits | Low |
| SMS / WhatsApp cost abuse | High / medium | Per-number, per-IP, per-center caps; platform budgets with alerts | Low |
| Cross-center leakage | Low / critical | Audience per center; one database per center; tenant resolved by host | Low |
| A guardian sees data a separated parent should not | Low / high | Blocks, extra numbers under the center's control; the center's documented process (§4) | Low |
| A student sees data the guardian wanted to keep from them | Low / low | The student's own number only when the center allows; blocks | Low |
| Over-retention | Medium / medium | The daily purge (§9), bounded and tested | Low |
| Staff over-access | Medium / medium | `portal:access` / `portal:manage`, never teachers; the audit log | Low |
| Hosting outside Egypt without a valid transfer basis | Medium / high | §8 | **Open** until §8 is settled |
| A breach of the shared database server (it also hosts other clients' databases) | Low / critical | One database and role set per center; TLS from the API; `pg_hba` limits who may connect; **[owner]** confirm who administers it | Low, subject to §13 |

**Conclusion.** With the controls above, the portal's processing is proportionate to its purpose (keeping guardians
informed) **provided** the open items of §13 are closed — above all the transfer basis (§8), the data processing annex,
the lawyer's review of both notices and the default for students' own numbers. Review this DPIA before the portal is
made available beyond the pilot, at every material change of what the portal shows, and at least once a year.

## 8. Cross-border transfers

| Flow | Destination | Data | What is known | Action |
|---|---|---|---|---|
| Hosting: the app server, the shared database server, the encrypted backups (Spaces) | **DigitalOcean — outside Egypt** (DigitalOcean has no data centre in Egypt) | Everything in §2 (backups encrypted by us) | The two servers sit in different private networks (`docs/PLAN.md` §1), so possibly in two regions; **the regions are not recorded anywhere in the repository** | **[owner]** read the three regions from the DigitalOcean console and record them in `docs/PRIVACY.md` §5; **[legal]** confirm the PDPL conditions (adequate protection; a licence or permit from the PDPC) and whether the centers' guardians must be told more than the notices say ("servers that may be outside Egypt") |
| Code delivery: the Odoo bridge | Wherever the live Odoo is hosted **[owner]** | Number + code + language + purpose, in memory; a masked record kept | — | The Odoo DPA (or the same entity's policy if mediafish operates both **[owner]**) |
| WhatsApp | Meta (outside Egypt) | Number and the message holding the code | Authentication template | Covered by the Odoo operator's WhatsApp Business setup **[legal]** |
| WhatsApp from the center's own number (Phase 5) | Meta (outside Egypt), under the center's contract | Number and the code (authentication template); the login links the staff send | The center's own WhatsApp Business account | `docs/WHATSAPP.md` §10 **[legal]** |
| SMS (only when the center allows it) | e& Egypt | Number and the SMS text | Local | — |

Both notices say that the data is stored with a cloud provider whose servers may be outside Egypt, and that only the
number and the code reach the messaging service (with the message's language and the purpose `portal_login`; never
student data) — since version 2, that the code comes by WhatsApp from the center's own number or from the messaging
service the platform uses. A change of hosting region or provider is a change of sub-processor
(notify the centers per the annex) and, if the notices' statements change, a new notice version.

## 9. Retention

Run once a day for every center by the daily center pass (`registerDailyCenterHook` → `purgePortalData`,
`apps/api/src/portal/retention.ts`), whether the portal is open or not. Each table is emptied in batches of 2,000 rows,
one short transaction a batch with a local 2-second lock timeout (a batch never queues behind a live request), at most
50 batches a table and 20 seconds a center; what is left is taken the next day. Tested on a real database at every
boundary (`apps/api/test/portal/retention.int.spec.ts`).

| Rule | Data | Kept | Why this long |
|---|---|---|---|
| **R18** | Access log | **180 days**, then deleted | Long enough to investigate a complaint or a breach after a term; short enough not to profile families (`docs/SAAS-DESIGN.md` §7) |
| **R20** | Sign-in attempts | **2 days** | The longest window the limits read is the number lock: 60 minutes back from a failure plus the hour of failures (2 hours); the IP windows are 1 hour. Two days never shortens a limit and leaves a day for the daily pass |
| **R21** | Login links | **7 days after use, or after expiry** when never used (a link superseded by a newer one expires at that moment) | A week to answer "this link did not work" with the facts; the token itself is never stored |
| **R22** | Devices (refresh families) | Rows of a **dead** family are deleted **7 days after it died** (its last row revoked — sign-out, reuse detection, staff revocation, the 5-device cap, the portal switched off — or expired after 60 days without use). A **live** family keeps its live row and the rows it **superseded within the last 30 days** (one row per refresh); older superseded or expired rows are deleted. Presenting a recently rotated token is how a stolen one is detected (the whole device is signed out); a token superseded more than 30 days before it is presented is simply unknown — refused, the device left signed in | A week to investigate a reported takeover; a dead family can never come back (a new sign-in is a new family); 30 days of a live device's history bound what a guardian who keeps coming leaves behind (~2 rows a day) **[owner]** |
| **R23** | Portal identities | An **active** identity is deleted once its last sign-in is **12 months** old **and** nothing refers to it any more: no device row at all (so never one with a live session), no access-log row (the access log keeps its full 180 days; the identity's cascade never shortens it), no login link for its number. A **disabled** identity is a center decision and is kept. Signing in again later creates a new identity and shows the notice again | Covers a full academic year away (a guardian returning next year keeps the record of the notice they accepted) **[owner]** |
| **R24** | Extra numbers, access stops, portal settings and the processor notice acceptance | The center's own records: **never purged by time**; extra numbers and stops go with the student's record when it is deleted; settings live with the center | A stop that expired by itself would reopen a child's data to a number the center stopped |
| R7 | Code challenges (platform) | 7 days | `docs/PRIVACY.md` |
| R28 | Code sends from the center's own number (`wa_otp_sends`, Phase 5: no code, no number) | 7 days | `docs/WHATSAPP.md` §6 |
| R8 | Odoo delivery records | 90 days **[owner]** | `docs/PRIVACY.md` |
| R15, R16 | Server logs, backups | 30 days **[owner]**; backups age out within 12 months | `docs/PRIVACY.md` |

**Before these periods:** a center erases one number's portal data on request with «حذف بيانات البوابة لهذا الرقم»
(§10.1) — R18 to R23 and R7 for that number, at once.

The privacy notice states R18, R22 ("a week after that sign-in ends") and R23; the processor notice states R18 and
R20–R24. **Changing any of these periods needs a new version of the notice(s) that state it.** (R22's 30-day rule for a
live device's superseded rows, added in the Phase 4 final follow-up, deletes data sooner than the stated "a week after
that sign-in ends" — within the notices as written, so no new version.)

## 10. Data subject requests

The **center** is the controller and answers; the platform assists. A request that reaches the platform directly is
forwarded to the center within 5 working days and the requester is told (`docs/PRIVACY.md` §6.4). Deadlines and the
request log follow `docs/PRIVACY.md` §6.2 and §6.1. The center verifies the requester the way it knows its guardians
(in person, the number on the record); the platform never acts on a guardian's direct request without the center's
written instruction.

| Right | How the center handles it | Platform help |
|---|---|---|
| **Information** | The privacy notice at the first sign-in (and at every new version); this file and the annex for the center | — |
| **Access / copy** | The student's data: the center's usual export from the app. The portal data about a number: the student's page shows the linked numbers, their last sign-in and devices | On the center's written instruction, support exports the number's identity row, its devices (labels and dates, never hashes) and its access-log rows (which student, which page, when) |
| **Correction** | The center corrects the student's record or the number; the effect is immediate (§3) | — |
| **Deletion** | **«حذف بيانات البوابة لهذا الرقم»** on the student's page (§10.1): the center's managers erase the number's portal data at once — its identity, devices, access log, login links, sign-in attempts and code challenges —, optionally its extra-number rows and a stop on every student the record links it to. The student's own record (and the number stored on it) is corrected or deleted on the student's page, as for any student data | None needed. A request that reaches the platform is forwarded (above); support never erases on its own. **[legal]**: whether the access log may be kept until R18 as a security record despite the request — the action deletes it today (§13) |
| **Objection / restriction** | «منع الوصول» for a student, removing the number, switching sections off, or switching the portal off | — |
| **A minor's request, family disputes** | The center weighs the guardian's rights and the child's interest; court orders are applied with «منع الوصول» (§4) | — |

### 10.1 Erasing one number's portal data «حذف بيانات البوابة لهذا الرقم»

The staff action that replaced the support procedure (built after Phase 4 went live; `POST /api/portal-admin/erase`,
`apps/api/src/portal/data/portal-erase.ts`, docs/CONTRACTS.md «Portal erase action»). How a center handles an erasure
request now:

1. **Verify the requester** the way the center knows its guardians (in person, a call from the number on the record) and
   note who asked and when — that note is the reason the action asks for.
2. **Decide about the student's record first.** The guardian's and the student's numbers stored on a student are the
   center's student data, not portal data: the action never touches them. If the person also wants the number off the
   record (or the record deleted), the center does that on the student's page, as for any correction or deletion.
3. **Erase:** the student's page → «البوابة» → the number's menu → «حذف بيانات البوابة لهذا الرقم» (managers only:
   `portal:manage`, «مدير المركز» and the owner; never the front desk or a teacher; it also works while the center's
   subscription is read-only, since it only takes access away). The dialog says what goes and what stays, asks for the
   reason (required) and offers:
   - **«منع الوصول أيضًا»** — a stop «منع الوصول» on every student the record links the number to (guardian's mobile,
     the student's own, an extra number), with the reason: otherwise a number still on a record **can sign in again**
     (a new portal account, the privacy notice shown again). Ticked from the start for a number the center had disabled;
   - **«حذف الرقم من الأرقام الإضافية أيضًا»** — shown for an extra number «رقم محمول إضافي»: the number leaves the extra
     numbers of every student of the center (ticked by default).
4. **The answer** shows what was deleted — counts only — and whether the number still sees a student (so can come back).
   Answer the requester in writing within the deadline (`docs/PRIVACY.md` §6.2).

What the action deletes, for that number at this center only (one tenant transaction; the platform part in its own
transaction committed just before it): the portal identity (its accepted notice version, language, last sign-in), every
device of it (`portal_sessions`, signed in or not — a signed-in device is refused at its very next call), its access-log
rows (R18), the number's login links (R21), its sign-in attempts (R20, by the phone HMAC), and its code challenges in the
platform's `otp_challenges` (R7: purpose `portal_login`, this center). Never: the student records, another number, the same
number at another center, the extra numbers (unless chosen), the stops already there, the audit log (the erase is one
`portal-erase` row with the number **masked**, the reason and the counts). Repeating it deletes nothing more.

What the action cannot reach, and the requester may be told: encrypted **backups** keep the rows until they age out
(within 12 months, `docs/PRIVACY.md` R16); the Odoo bridge keeps a **masked** delivery record of each code (R8); server
logs never hold a number (PT12). By design the number's sign-in limits at this center start again (its attempts and code
challenges were what counted them).

## 11. The processor notice

«إشعار معالجة البيانات: بوابة الطلاب وأولياء الأمور» (`PORTAL_PROCESSOR_NOTICE`, **version 2** since Phase 5; version 1
kept word for word as `PORTAL_PROCESSOR_NOTICE_V1`) is accepted by the center's **owner** in the portal settings before
the portal can be switched on; the version, time and owner are recorded and a database check refuses `enabled` without
an accepted version. It states, in Arabic and English:

1. **Roles and instructions:** by switching the portal on, the center instructs the platform to show its students' and
   guardians' data to them; the center is the controller, the platform the processor acting only on its instructions,
   which are the portal settings (sections, who may sign in, money — hidden unless the center shows it).
2. **The center's confirmations:** a lawful basis to show students' data to their guardians and to the students; correct
   numbers that belong to their holders; a student under 18 signs in with their own number only with their guardian's
   knowledge.
3. **Requests:** the center answers them with the portal's tools (correct the number, stop access, sign out of every
   device); the platform helps with the rest.
4. **Sub-processors and transfers:** only numbers and codes are sent to deliver the codes — by WhatsApp from the center's
   own number when the center connected it and turned codes on, otherwise (and when that send fails) through the
   platform's messaging service (WhatsApp; SMS when enabled) — this is the paragraph version 2 changed; the code is never
   stored; hosting may be outside Egypt; backups are encrypted.
5. **Retention:** R18, R20–R24 as above.
6. **The platform's duties:** confidentiality and security; breach notice without delay; information to show
   compliance; deletion or return at the end of the contract, per the terms of service.
7. **The center's controls:** switch off at any time; stop any number from a student; sign any number out of every
   device.
8. It completes the data processing annex of the terms of service **[legal: the annex is to be drafted]**.

**Versions.** The text a center accepted is that version in `portal-notices.ts`, forever; a change is a new version.
Switching the portal on needs the current version; **a portal already on keeps running under the version accepted**,
and the settings section shows the new one for acceptance. For a material change (a new sub-processor, a new kind of
data shown, a longer period) the platform also tells each owner of an open portal **[legal]: whether continued use may
count as acceptance or the portal must pause until the owner accepts**.

The **privacy notice** «إشعار الخصوصية» (`PORTAL_PRIVACY_NOTICE`, **version 2** since Phase 5; version 1 kept word for word as `PORTAL_PRIVACY_NOTICE_V1`) is shown at a number's first sign-in and
again after every new version: no student data is answered (403 `portal_notice_required`) until the current version is
accepted, and the identity records the version and time. It tells the reader what is shown, which numbers see it, who
the controller and the processor are and that hosting may be outside Egypt, how sign-in works and what reaches the
messaging service, how long the portal keeps what, not to share codes or links, and that the center handles requests.

**Version 2 (Phase 5, 2026-10-15).** Both notices changed **only their code-delivery paragraph** (the fourth): the code
reaches the guardian «عبر واتساب من رقم المركز أو من خدمة الرسائل التي تستخدمها المنصة» (privacy notice); the center's
own number when it is connected and turned on, else and on failure the platform's service (processor notice). Every
other paragraph is version 1's, word for word (`apps/api/test/whatsapp/retention-notices.spec.ts` checks it). The
decisions (P; `docs/WHATSAPP.md` §9):
- **Privacy notice v2: asked again.** A recipient of the number and the code changed, which the notice describes, and
  the cost is small (only the demo pilot's guardians had accepted v1). Nothing to deploy for it: at the next visit a
  guardian who accepted v1 sees v2, and no student data is answered until it is accepted (403 `portal_notice_required`).
- **Processor notice v2: not forced.** The center's own number is the center's choice under its own Meta contract (it
  accepts «إشعار معالجة بيانات واتساب للأعمال» for it), not a new sub-processor of the platform: a portal already on keeps
  running under v1; the settings section shows v2 for the owner to accept, and switching the portal on again needs v2.

## 12. Breaches

`docs/PRIVACY.md` §9 applies. For the portal:

1. **Contain** at the right scale: the platform setting `portal` closes every portal at once (or one center's) — a
   pause: the devices come back with it, so end them too when they may be compromised; the center's switch closes its
   own and ends every session there; staff end every device of one number or of the whole center (`token_version`
   + 1); «منع الوصول» stops one number from one student; rotating `ECMS_SECRET_KEY` (`docs/OPS.md`) also voids the
   hash-based limits and open codes.
2. **Assess** with the access log (which identities viewed which students' pages, and when — the reason it is kept 180
   days), the devices, the attempts (2 days) and the center's audit log.
3. **Notify the affected centers without delay** (they are the controllers) with what they need for their own
   notifications: the students and numbers affected, the time window, the data categories, the measures taken. The
   center notifies the PDPC within 72 hours and the guardians where required **[legal]**; the platform helps.
4. **Record** every portal incident, notified or not, with the decision and its reasons.

## 13. Open items for the owner and the lawyer

1. **[legal]** Review this DPIA, the two notices (`portal-notices.ts`, version 2 — version 1 is the text the pilot
   accepted) and the processor notice's place in the terms; draft the **data processing annex** it completes. Any
   wording change after review is version 3.
2. **[legal]** The centers' legal basis for showing minors' data to guardians and to the students themselves; whether
   guardian consent must be collected and recorded beyond the center's confirmation.
3. ~~**[owner] [legal]** The default of `allow_students`~~ — DECIDED: OFF in tenant migration 0014 (§4).
4. **[owner]** The hosting regions of the app server, the database server and the backups; **[legal]** the transfer
   basis (licence or permit, adequate protection) and whether the notices' "may be outside Egypt" is sufficient (§8).
5. **[owner]** Whether mediafish (the Odoo operator) is the same legal entity as the ECMS Pro operator; where the live Odoo
   is hosted; **[legal]** the Odoo DPA covering portal code delivery and Meta's WhatsApp transfer.
6. **[owner]** The proposed periods: R22 (7 days after a device's sign-in ends; a live device's superseded rows after
   30 days), R23 (12 months), and R8, R15 from
   `docs/PRIVACY.md`. R18 (180 days), R20 (2 days) and R21 (7 days) are fixed by the design.
7. **[legal]** Whether proof that a guardian accepted the notice must outlive the identity (R23 deletes it after 12
   months of disuse); the center could keep its own record.
8. **[owner]** Who administers the shared database server that also hosts other clients' databases, and under which
   terms (a sub-processor if a third party).
9. ~~**[owner]** A staff action to erase one number's portal data (§10)~~ — DONE: «حذف بيانات البوابة لهذا الرقم»
   (§10.1). Still open **[owner]**: a yearly «confirm the numbers» reminder (§7); **[legal]** whether the access log
   should survive an erasure until R18 as a security record (the action deletes it); at the next version of the
   processor notice (after the lawyer's review: version 3), name the erase among the portal's tools in its §3 — versions
   1 and 2 stay accurate («the platform helps with anything those tools do not cover»), so no new version is needed for
   it (version 2 changed only the code-delivery paragraph).
10. **[legal]** How a material change of the processor notice reaches centers whose portal is already on (§11).
11. **[legal]** Whether a data protection officer is required (`docs/PRIVACY.md` §10).
12. **[legal]** The code-delivery path through the center's own WhatsApp Business number (Phase 5): Meta's role under
    the center's contract, and whether the privacy notice v2's wording («من رقم المركز أو من خدمة الرسائل التي تستخدمها
    المنصة») tells guardians enough (`docs/WHATSAPP.md` §14).
13. «التعلّم» (Phase 9): its own open items are §14.9.

## 14. «التعلّم» (Phase 9, the built-in LMS)

`docs/PHASE9-LMS-PLAN.md` §3.3 and §10 are the design; `docs/LEARNING.md` is what the owner, the staff and the learners
are told. «التعلّم» exists for a center only when the platform lists it (console setting `learning`, default: none);
then the center's owner accepts «إشعار معالجة بيانات التعلّم» and turns it on, and learners reach it through this
portal (`/portal/learn`) while the portal is open. Closed, every learning route answers 404 and nothing below is
processed; the portal itself is byte for byte as before. The law, the roles (§1), the hosting (§8), breaches (§12) and
the rest of this file apply unchanged; this chapter adds what learning changes. **Protected video is P2** (not built):
its rows below are marked P2 and hold no data until it ships.

### 14.1 What changes

- **The portal stops being read-only** where learning runs: learners write their progress in lessons and their quiz
  answers. Guardians still change nothing (they follow; they study only if the center turns «guardians can study» on).
- **Students sign in themselves**, minors included, by their own mobile number (the same OTP sign-in, §6) or by a
  **student code + PIN** the center issues — a new kind of portal identity with no phone (`portal_identities.kind =
  'code'`, its own `student_id`). A code identity follows nobody: it reaches only that student's learning, never the
  rest of the portal.
- **Two scopes.** The portal's existing views use the *follow* scope (as before, §3); learning uses the *study* scope:

  | Who | Follows (progress, results) | Studies (lessons, quizzes) |
  |---|---|---|
  | The guardian's number, an extra number | yes, as before | only while the center turns «guardians can study» on (default off) |
  | The student's own number | only while the portal allows students (§4) | while the learning settings allow sign-in by mobile |
  | A student code + PIN | no | while the learning settings allow sign-in by code |

  The statuses the center allows apply to every way in; «منع الوصول» (a number's stop) to every number; a code identity
  is stopped by disabling its PIN, which ends its sessions.
- **A learning addendum, not a new portal notice** (§14.8): asked only where learning runs. The portal's notices stay
  version 2, word for word.

### 14.2 The processing inventory (additions)

| # | Activity | Data subjects | Data | Where | Purpose | Expected basis (center) | Who sees it | Retention |
|---|---|---|---|---|---|---|---|---|
| PT14 | Lesson progress | Learners (mostly minors) | per lesson: the last position, the watched or read ranges (no per-second log), completion, first and last time, views | `lrn_progress` | Resume, completion, the teacher's and the guardian's view | The education service contract **[legal]** | the learner; their guardians (a summary); the course's teachers and `learning:manage` (per-lesson figures and completion) | R42 |
| PT15 | Online quiz attempts | Learners | each attempt: its question order, answers, score, start / submit times, status; P2: anti-cheat flags (signals only, never an automatic fail) | `lrn_attempts`, `lrn_attempt_answers` | Assessment; with a linked exam, the marks in «الاختبارات» | Contract | the learner (per the quiz's review mode); guardians (scores); the course's teachers with `quiz:grade`; `learning:manage` | R42 (a linked exam's marks follow the exam's own rules) |
| PT16 | Code identities and PINs | Students the center issues a code + PIN to | the identity (student id, notice versions, language, last sign-in); the PIN's **hash only**, who issued it and when | `portal_identities` (`kind='code'`), `lrn_student_pins` | Sign-in without a mobile | Contract; legitimate interest (security) | nobody sees a PIN (shown once, at issue); staff see «issued / disabled» | identity: R23; PIN: until disabled, reissued or the student deleted |
| PT17 | Code sign-in attempts | Anyone trying a code | kind `code_verify`, HMACs of the code and the IP, success, time | `portal_auth_attempts` | Lock guessing (per code and per IP) | Legitimate interest (security) | — | R20 |
| PT18 | The learning privacy addendum | Every identity entering «التعلّم» | the version accepted and when | `portal_identities.learning_notice_version`, `_at` | Proof that it was shown and accepted | Legal obligation (transparency) | — | with the identity (R23) |
| PT19 | The learning processor addendum | The center's owner | version, time, the owner's user id | `lrn_settings.processor_notice_*` | The center's instruction; proof of acceptance | Contract | the center's managers | the center's record (as R24) |
| PT20 | The access log of learning pages | As PT8 | identity, student, page `learn`, time — never a number | `portal_access_log` | Accountability | Legitimate interest | as PT8 | R18 |
| PT21 | Access rules and grants | Students granted by name | the rules (group, grade, teacher, subject, paid month…), a manual grant's student, reason, dates, staff member | `lrn_access_rules`, `lrn_grants` | Who studies what | The center's instruction | staff with the course | the center's records; a grant ends with its dates |
| PT22 | Lesson files | Teachers (their image or voice in a lecture); otherwise the center's content, not personal data | PDFs, images; P2: video sources and encrypted segments | the learning bucket (`doc/`, `src/`, `lrn/`), images in the media bucket (`t<id>/lrn/`), or the API's private disk without the bucket | Teaching | The center's content | per the access rules; images are public files (content-addressed) | while used; deleted files removed from storage (R44) |
| PT23 | P2: viewing sessions | Learners | session id, times, a device reference's hash, HMACs of the IP and the user agent, counters, the watermark code | `lrn_play_sessions` | One playback at a time, devices, tracing a leak | Legitimate interest (protecting the content) **[legal]** | `learning:manage` | R40 |
| PT24 | P2: protection events | Learners | kind (an extra device, a takeover, key velocity…), counts and ids only (≤ 1 KB) | `lrn_security_events` | Abuse investigation | Legitimate interest **[legal]** | `learning:manage` | R41 |
| PT25 | P2: viewing devices | Learners | a label («Chrome على Android»), first / last seen, released | `lrn_devices` | The device limit | Legitimate interest | the learner (their own); `learning:manage` | R43 |
| PT26 | Usage counters | — (per center, no personal data) | storage, estimated traffic, play time, uploads, per day | platform `learning_usage_daily` | Limits and billing | — | the platform | R45 |

The watermark (P2) shows the learner's own data on their own screen only: by default the first name, the code, the
session code and the time — never the mobile number; a center may add the full name or the last 4 digits of the mobile
**[legal]**.

### 14.3 Who sees a student's learning data

The learner sees their own progress and results (answers per the quiz's review mode); the student's guardians a summary
of progress and results (the follow scope); staff with `learning:manage` every course; teachers (`learning:teach`,
`quiz:grade`) only their own courses' learners and attempts — the same teacher scope on every staff route (specs). No
learner ever sees another learner. The public site shows public courses' outlines and free previews only, never a
learner, a count of learners, a quiz or a question (`docs/PHASE9-LMS-PLAN.md` §9.3). Platform staff have no screen over
it.

### 14.4 Minors

- **Self sign-in is the center's choice** (learning settings) and its responsibility: the owner confirms, in the
  processor addendum, that a student under 18 signs in only with the guardian's knowledge, and that codes and PINs go
  to the student or the guardian only. The platform does not check ages.
- **A student's own number may open «التعلّم» while the portal does not allow students** (§4): then it reaches learning
  only, never the student's other data. A guardian can still stop it with «منع الوصول».
- **Codes:** issued, reissued and disabled by staff only; a PIN of 6–8 digits, locked after 10 wrong tries in an hour
  per code (and 30 per IP), the same answer and timing for every outcome, HMACs only in the attempts.
- **Plain language:** the learning privacy addendum is shown to the learner as to a guardian, in plain Egyptian MSA (and
  English), before any learning data.
- **No profiling:** progress keeps ranges and totals, never a per-second log; P2's sessions go after 90 days; teachers see
  per-lesson figures and completion, not timelines.

### 14.5 Retention (R40–R45; the plan's R30–R35)

Run once a day for every center by the daily center pass (`learning/retention/retention.ts`), whether learning is on or
not, bounded like §9 (batches of 2,000, short transactions, at most 20 seconds a center; the rest the next day).

| Rule | Data | Kept |
|---|---|---|
| **R40** | P2: viewing sessions (`lrn_play_sessions`) | **90 days** after their start |
| **R41** | P2: protection events (`lrn_security_events`) | **180 days** (the access log's R18) |
| **R42** | Progress, quiz attempts and their answers | **3 years after the student's last learning activity** (the latest progress, attempt start or submit) **[owner]**; progress also goes with the student's record. A student with quiz attempts cannot be deleted (as with attendance or payments): the records stay the center's educational records until R42 |
| **R43** | P2: viewing devices (`lrn_devices`) | a released device **30 days** after release; a device unused for **12 months** |
| **R44** | Lesson files in storage | while used; a deleted file removed from storage; P2: video sources the center's «keep sources» days after processing (default 30); abandoned uploads after 1 day (the bucket aborts unfinished multipart uploads after 2) |
| **R45** | Usage counters (platform, no personal data) | **400 days** |
| R18, R20, R23 | The access log (learning pages too), code sign-in attempts, code identities | as §9 |

The learning privacy addendum states R40–R43 and R42; the processor addendum R40–R43, R45 and R44's "removed once
deleted". **Changing any of these periods needs a new version of the addendum that states it.**

### 14.6 Requests

As §10, with these additions:
- **Access / copy:** the learner sees their own progress and results; staff see the student's learning tab. A full
  export is P2's (the staff export of the student's tab); until then, support exports on the center's written
  instruction.
- **Deletion:** «حذف بيانات البوابة لهذا الرقم» (§10.1) removes the number's portal account (its learning addendum
  acceptance with it), devices and access log — learning pages included — but **not** the learner's progress and
  attempts: those are the center's educational records, erased by R42, or by a staff action «حذف بيانات التعلّم لهذا
  الطالب» that is **not built in P1** **[owner]** (until then, support erases on the center's written instruction)
  **[legal]**: whether a guardian's erasure request must reach them. A code identity has no number: the center disables
  its PIN.
- **Objection / restriction:** «منع الوصول» for a number; disabling a PIN; switching «التعلّم» off (the data kept, nothing
  shown).

### 14.7 Risks and controls (additions)

| Risk | Controls | Residual |
|---|---|---|
| Profiling minors through viewing data | no per-second log (ranges and totals only); P2 sessions deleted after 90 days; teachers see per-lesson figures, not timelines | Low |
| False accusations from anti-cheat flags (P2) | signals with an explanation, never an automatic fail; only `quiz:grade` sees them | Low |
| The watermark shows a learner's name when a recording leaks (P2) | the learner's own data on their own screen; defaults without the mobile; the purpose in the addendum **[legal]** | Low–medium |
| Minors signing in alone | the center's choice and confirmation (processor addendum); «منع الوصول»; codes issued and revoked by staff | Medium (the center's) |
| Guessed student codes | a PIN required; locks per code and per IP; the same timing for every outcome; HMACs only | Low |
| A PIN handed to the wrong person | issued by staff only, shown once; reissue or disable at once (sessions end) | Low–medium |
| YouTube and other video platforms as third parties (Phase 9b: any platform the center chooses) | the player loads only on press, its platform and address named before it; the frame sandboxed (no forms, top navigation or downloads) and given the center's origin only; a platform's own address only (the API keeps the parser's canonical frame, never pasted HTML; the center's and the platform's own hosts refused); the CSP's `frame-src 'self' https:` only on center hosts while learning runs (the console never); named in the addenda v2 (approved as written by the lawyer, 2026-10-22) | Low–medium (each platform's own collection after the press) |
| Answer keys leaking to learners | learner answers pass a key walker (`forbiddenLearnKeys`) in every spec; review modes | Low |
| Teachers seeing other teachers' learners | the teacher scope on every staff route; specs | Low |
| Cross-border transfer (the learning bucket, the CDN's edges) | §8; the bucket in the media's region **[owner]** | **Open** with §8 |
| Over-retention | the daily pass, bounded and tested | Low |

### 14.8 The two learning addenda (`packages/shared/src/learning-notices.ts`)

- **«إشعار خصوصية التعلّم»** (`LEARNING_PRIVACY_NOTICE`, **version 2** since Phase 9b; v1 kept word for word) — every identity at its first entry into
  «التعلّم» (a code identity sees the portal's notice, then this one) and again after a new version; recorded in
  `portal_identities.learning_notice_version` + `_at`; no learning data is answered until it is accepted (403
  `learn_notice_required`). It states, in Arabic and English: what is kept (PT14, PT15); who sees it (§14.3); self
  sign-in by mobile or code + PIN (the PIN unrecoverable, the lock); protected video's records and watermark **as the
  center's option** (true before P2 and after it); (v2) that lessons may come from outside video platforms the center
  chooses, whose player loads only on press, named before it, and that the platform then receives what it collects from
  the browser and the center's site address, nothing else from the portal (v1 named YouTube only); the controller, the processor and hosting possibly outside Egypt; R40, R41, R43 and R42; requests go to the
  center.
- **«إشعار معالجة بيانات التعلّم»** (`LEARNING_PROCESSOR_NOTICE`, **version 2** since Phase 9b; v1 kept word for word) —
  the center's owner, before learning can be turned on, and v2 before a lesson from a platform other than YouTube is
  published (409 `learn_embed_notice_required`); recorded in `lrn_settings.processor_notice_*`; a database check
  refuses `enabled` without an accepted version (an enabled center that accepted v1 stays enabled). It
  states: the processing on the center's behalf and its instructions (the learning settings); the center's
  confirmations (a lawful basis, a student under 18 only with the guardian's knowledge, codes and PINs to the student or
  the guardian only); teachers see only their own courses' learners; DigitalOcean Spaces + CDN for lesson files and
  (v2) the outside platforms the center chooses on press, each under its own terms, a lesson there shareable by its
  link; the honest protection limits (`docs/LEARNING.md` §2); R40–R43, R45 and files removed once deleted;
  the center's controls and the platform's duties; that it completes the annex and the portal's processor notice.

v1 of both is the final wording of 2026-10-21 (accepted by the demo pilot). Version 2 (Phase 9b, player-embeds) changes
only the paragraphs about YouTube (privacy: the 5th; processor: the 4th and the 5th's last sentence): every identity of a
center with learning ON accepts once more at its next entry; the owner sees «نسخة محدّثة». A change is a new version,
kept word for word. The lawyer approved both v2 texts **as written** on 2026-10-22 (the privacy addendum's 5th
paragraph, the processor addendum's 4th and 5th): unchanged, so no new version.

### 14.9 Open items for the owner and the lawyer

1. **[legal]** Review §14, both addenda (v2's wording approved as written on 2026-10-22: item 5), minors signing in themselves (by number while the portal does not allow
   students, and by code), the watermark's content, and whether a guardian's erasure request must reach the learning
   records.
2. **[owner]** R42 («3 years after the last activity»), stated in both addenda.
3. **[owner]** The staff action «حذف بيانات التعلّم لهذا الطالب» (not in P1), and the staff export of a student's
   learning data (P2).
4. **[owner]** The learning bucket's region (the media's), recorded in `docs/PRIVACY.md` §5.
5. ~~**[legal]** YouTube (Google) and every other platform a center chooses (Phase 9b) as independent controllers for a
   learner who presses play: whether the v2 wording is enough, the center's site address they receive (the referrer),
   their cookies after the press~~ — CLOSED (2026-10-22): the owner's lawyer approved both addenda v2 **as written**
   (privacy ¶5, processor ¶4–¶5); the texts unchanged, no new version. Whether the processing annex must list the
   platforms stays with the annex's drafting (§14.8).
