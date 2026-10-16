# WhatsApp Business and the WhatsApp inbox: DPIA, retention, requests, operations and the center's guide

> **Draft for a lawyer's review.** This is the data protection impact assessment of «واتساب للأعمال» (a center's own
> WhatsApp Business number, Meta's Cloud API) and «محادثات واتساب» (the inbox), Phase 5. It was written by the
> engineering team from the code as built (branch `saas-wa-int`: wa-0, M1; M2, C1, W1, W2 as specified in
> `docs/CONTRACTS.md` «Phase 5»); it is **not legal advice** and must be reviewed by a lawyer licensed in Egypt before
> WhatsApp Business is made available to any center other than the pilot. Statements marked **[legal]** need the lawyer;
> **[owner]** needs an owner decision. §14 lists them all.

It **extends `docs/PRIVACY.md`** (the platform DPIA: the law, the definitions, backups, logs, the breach procedure, the
sub-processor list) and sits beside `docs/PORTAL.md` (the portal, whose sign-in codes may now come from the center's
number). Sources: `docs/PHASE5-PLAN.md`, `docs/CONTRACTS.md` «Phase 5 — step 0 wa-0», `packages/shared/src/whatsapp.ts`
(the limits), `packages/shared/src/whatsapp-notices.ts` (the processor notice, whose wording follows this file),
`apps/api/src/whatsapp/retention.ts` (the purge).

**What it is.** A center that connects its own WhatsApp Business number (its own Meta account, its own keys: «BYO»)
sends the messages ECMS Pro already prepares — absence, dues, marks, exam results, portal login links — from that
number directly instead of opening wa.me on a staff member's phone, sees sent / delivered / read statuses, may turn on
automatic sends, may send the portal's verification codes from its number, and talks with guardians and students in a
two-way inbox. Media of the inbox is kept privately (DigitalOcean Spaces once `MEDIA_STORAGE=spaces`).

**When it runs.** **Nothing changes for a center unless WhatsApp is ACTIVE for it**: (1) the platform made it available
(platform setting `whatsapp`, default: no center — the pilot first), (2) the center's **owner** accepted the processor
notice (§9), (3) the connection is enabled and not paused. Otherwise every message is today's wa.me link, portal codes
go through the central Odoo number, there is no inbox and no settings section. The inbox («محادثات واتساب») needs, in
addition, the center's own switch `chat_enabled`. While the platform has not listed a center, its WhatsApp routes answer
404 and nothing is processed; a listed center that is locked (`billing_only`) still **stores** inbound messages and
statuses but sends nothing (queued automatic sends expire after 24 hours).

## 1. Roles

| Party | Role | What it does |
|---|---|---|
| **The center** | **Controller** | Decides to connect its number, what is sent (one-click sends, automatic sends, codes), who in its team reads and replies, and answers data subjects. It holds the contract with Meta and pays Meta for template messages. |
| **ECMS Pro** (the platform, operated by [Company legal name] **[owner]**) | **Processor** on the center's instructions (the settings of «واتساب للأعمال») | Sends and receives through the center's Meta account, keeps the conversations, media and statuses in the center's database / private storage, purges them on schedule (§6), helps with requests and breaches. Uses the data for no other purpose. |
| **Meta** (WhatsApp Business Cloud API) | **The center's own provider**, under the center's own agreement with Meta — **not a sub-processor engaged by the platform** **[legal: confirm this qualification]** | Carries every message and file, keeps them under its own terms and retention (inbound media about 30 days), reviews templates, rates quality. The platform only holds the center's credentials to act on the center's account. |
| **DigitalOcean** (hosting: the app server, the shared database server, Spaces for the media bucket and for the encrypted backups, the media CDN) | Sub-processor of the platform (`docs/PRIVACY.md` §7) | Stores the conversations (database) and the inbox's files (private objects); the CDN never serves a private object (§7). |
| **The Odoo operator** (portal codes only, when the center's number cannot send them) | Sub-processor for code delivery (`docs/PORTAL.md` §1) | Unchanged: the central route and the fallback of the center route. |

The owner's acceptance of the processor notice is recorded in the center's database (`wa_settings.notice_version`,
`notice_accepted_at`, `notice_accepted_by`), and the database refuses `enabled` without it (`wa_settings_enabled_chk`).
The notice summarizes the **data processing annex** of the terms of service, still to be drafted **[legal]**.

Because Meta is the center's own provider, the center must have accepted Meta's WhatsApp Business terms and policies
(including the WhatsApp Business Messaging Policy) itself; the platform never accepts them on its behalf. A future
one-click «Embedded Signup» (the platform's own Meta app as a Tech Provider) would change this row: Meta would then also
be reached through the platform's app and the platform's agreement with Meta — **a new notice version and a new look at
this table** (§9).

## 2. The processing inventory

Every row is the center's data processed on its behalf (tenant database unless said otherwise). The basis column gives
what we expect the center to rely on **[legal]** (§3).

| # | Activity | Data subjects | Data | Where | Purpose | Expected basis (center) | Who sees it | Retention (§6) |
|---|---|---|---|---|---|---|---|---|
| WA1 | Connection and settings | The center's owner and managers | Phone number ID, WABA ID, App ID, the access token (**sealed**, write-only; a 4-character hint), its expiry, the display number and verified name (the business's), quality / tier, toggles, daily cap, the notice version / time / owner's user id, pause reason, last test; the platform's `wa_routes` row: the webhook key, verify token, the App Secret (**sealed**), ids, forged counter | `wa_settings`; platform `wa_routes` | Run the connection; proof of the notice | Contract | `whatsapp:manage` holders (admins, owner); secrets never shown | Until disconnected / the center's records |
| WA2 | Outbound messages | Guardians, students (mostly minors), anyone the center writes to | The number (E.164), the text as sent (names, group, dates, marks, amounts, the results / receipt links; a portal login link with its token **masked** `#t=…`), template name / language / parameters, the message's status and its times, Meta's error code, source (reminder, auto, chat, portal_link, system), the student id, the staff member who sent it | `wa_messages` (+ `reminder_log.wa_message_id`) | Inform guardians and students; follow delivery | Contract (education service); legitimate interest; consent where the law requires it **[legal]** | `chat:read` holders in the inbox; the senders see the status chip on their own sends | R25 |
| WA3 | Inbound messages and conversations | Whoever writes to the center's number | The number, Meta's `wa_id`, the **WhatsApp profile name**, the text, location (lat / long, name, address), reactions, the replied-to message id, an «unsupported type» marker; per conversation: status, assignee, unread count, last message / inbound times, a short preview | `wa_conversations`, `wa_messages` | Two-way contact with the center | Legitimate interest; the person's own request | `chat:read` holders (owner, admins, secretaries; never teachers) | R25 |
| WA4 | Media files | Same | Images, documents, audio / voice, video, stickers (inbound ≤ 16 MB, outbound ≤ 10 MB), their sniffed type, size, SHA-256, file name | **Private** storage: `private/t<id>/wa/…` in the media bucket (Spaces), or `DATA_DIR/private-media` with local storage; `wa_media` | Same | Same | `chat:read` holders, through the API only (no public URL, no CDN) | R25 (objects removed first) |
| WA5 | Contact matching | Students and guardians | Computed **live** at each read: the number against the students' guardian / own / WhatsApp numbers and the portal's extra numbers → `{studentId, name, code, via, archived}` only | Not stored | Show which student a conversation is about | Legitimate interest | `chat:read` holders | Not stored |
| WA6 | Raw webhook events | Whoever writes; recipients of the center's messages | Meta's whole payload: numbers, profile names, message content, statuses with recipient numbers, pricing / conversation data | `wa_webhook_events` (deduplicated by `body_sha256`) | Authenticate, deduplicate and process Meta's notifications reliably | Legitimate interest (security, integrity) | Nobody in the product; operators for support | R26 (7 days) |
| WA7 | The send queue | Recipients | The number, the Graph request body (the text or template **with** a portal login token until masked), the template fallback body, attempts, lease, last error | `wa_outbox` | Send exactly once (the intent before the call, no blind retry) | Contract | Nobody in the product | R27 (30 days; tokens masked after 24 h) |
| WA8 | Portal codes from the center's number | Anyone requesting a portal code | `idem_key` (the challenge id and the try), language, Meta's message id, status, error code — **no code, no number**; the platform's `otp_challenges.route` = `center` | `wa_otp_sends`; platform `otp_challenges` | Deliver the portal code from the center's number exactly once, fall back to central with the same code | Legitimate interest; contract | — | R28 (7 days); R7 |
| WA9 | Opt-outs «إيقاف الرسائل لهذا الرقم» | Numbers that stopped messages | The number, source (`keyword` «إيقاف» / STOP, or `staff`), the staff member, time | `wa_optouts` | Honour the request: no reminders, no automatic sends, no templates to that number | Legal obligation / the person's objection | `chat:read` holders (a flag on the conversation) | **Never by time** (the center's record) |
| WA10 | Staff actions | Staff | Assignment (`assigned_to`), sender (`sent_by`); the audit log of «حذف المحادثة» and of opt-outs (number **masked**, counts) | `wa_conversations`, `wa_messages`, `audit_log` | Accountability | Legitimate interest | The center's managers | With the conversation / the audit log |
| WA11 | Templates | — (the center's business) | The template set's texts and Meta's review status; no personal data | `wa_templates` | Send outside the 24-hour window | Contract | `whatsapp:manage` holders | The center's records |
| WA12 | Staff notifications | The center's owner and managers | `whatsapp.paused`, `template_rejected`, `cap_reached`, `quality_low` (no guardian data) | `notifications` | Keep the connection working | Legitimate interest | The owner and `whatsapp:manage` holders | The notifications' own rules |
| WA13 | Server logs | Anyone | The webhook path with its key replaced by `:token` in the API log; `hub.verify_token` redacted; the WhatsApp log lines carry ids, slugs and error codes, not message text or numbers (Q to verify in production mode, as A6 did for the portal); Caddy's access log skips the webhook path on every host (`deploy/caddy/api.caddy` `log_skip`) | journald, Caddy | Security, debugging | Legitimate interest | Platform operators | `docs/PRIVACY.md` R15 |

**Data flows to Meta** (through the center's account): every outbound message and file, read receipts (only when the
center turns `read_receipts` on; OFF by default), template submissions (no personal data), the credential and phone
checks (no personal data). **From Meta:** inbound messages and files, statuses, template / quality / account updates —
signed with the App Secret and checked before anything is stored.

Backups (`docs/PRIVACY.md` P15 / R16) hold the database rows in encrypted form; the media bucket is mirrored into the
encrypted off-site copy (R29).

## 3. Legal basis: notes for the lawyer

The center is the controller and must establish the basis; these are the questions the design raises **[legal]**:

1. **Messages about a student to the guardian** (absence, dues, marks, results, login links): we expect the education
   service contract with the guardian and the center's legitimate interest. Is the guardian's acceptance at enrolment
   enough under PDPL 151/2020, or must the center collect a specific (written) consent for WhatsApp messages, given that
   **children's data is sensitive data** (`docs/PRIVACY.md` §1)?
2. **Messages to the student's own number** (automatic sends are OFF for students by default: `auto_to_students`): does
   messaging a minor directly need the guardian's documented consent? The notice makes it the center's duty («بعلم ولي
   أمره»).
3. **The inbox** (a person writing to the center): the person's own request and the center's legitimate interest. Is a
   short notice to the contact needed (e.g. the center's WhatsApp profile «About» text pointing to its privacy notice)?
4. **Sensitive data and the processor**: does the platform need a PDPC licence or permit to process children's data
   for centers, beyond what the portal already raised (`docs/PORTAL.md` §13)?
5. **Meta's role** (§1): confirm that, with the center's own Meta account and contract, Meta is the center's provider and
   not the platform's sub-processor, and what the center must tell guardians about Meta (and Meta's transfers, §10).
6. **Marketing**: the templates are UTILITY (and one AUTHENTICATION); the platform sends no marketing. If Meta
   reclassifies a template as MARKETING (flagged in the settings), whether the center may still send it to everyone or
   only to those who opted in to marketing.
7. **Profile names**: Meta sends the name a person chose on WhatsApp; the inbox stores it. Proportionate?

## 4. Who reads it

- **Permissions** (`packages/shared/src/perms.ts`): `chat:read` «عرض محادثات واتساب» and `chat:reply` «الرد على محادثات
  واتساب» — the system roles «مدير المركز» and «السكرتير» (the front desk); `whatsapp:manage` «إدارة واتساب للأعمال» —
  «مدير المركز»; the **owner** everything. Replying needs reading.
- **Teachers never**: `canReadChat`, `canReplyChat` and `canManageWhatsApp` refuse every teacher-limited user, even with a
  custom role that lists the permission; the stream's `chat` frames go only to `chat:read` streams. Teachers keep their
  one-click sends from their own sheets (the server renders the text) and their status chips (`wa_status` events carry
  ids and a status only), but never see a reply.
- **Only the owner** accepts the processor notice (403 `wa_owner_only` otherwise).
- **The platform's team** has no screen over a center's conversations; operators reach the database only for support
  and operations, and look at conversations only at the center's written request or when the law requires it (the
  notice says so) **[owner]: write this into the support procedure**.
- **Media** only through `GET /api/chat/media/:id` (`chat:read`), streamed with `X-Content-Type-Options: nosniff` and a
  `sandbox` CSP, documents as attachments; the web app fetches them as blobs, so no token ever appears in a URL, and
  saves a file («تنزيل») under the same safe name as the API's Content-Disposition — the sender's name with the
  extension of the SNIFFED type (`@ecms/shared` chatSafeFilename; R5: `invoice.bat` holding a PDF saves as `invoice.pdf`).

## 5. Minors, consent and opt-out: the center's duties

Most students are minors; the PDPL treats their data as sensitive.

- **Guardians first, by default.** Automatic sends go to guardians only unless the center turns on `auto_to_students`;
  one-click sends follow today's rules (the guardian's number first). The notice states that a student is messaged on
  their own number only with the guardian's knowledge.
- **Consent to receive messages** is the center's to collect and record (Meta's policy requires opt-in too). The
  platform does not record consents **[owner]: whether a «موافقة على رسائل واتساب» field on the student's record is
  wanted later**.
- **Opt-out**: the keyword «إيقاف» or STOP from the number — the WHOLE message, trimmed, in any spelling (every alef /
  hamza form: «ايقاف», «أيقاف», «إيقاف»; tashkeel, tatweel and invisible marks ignored; STOP in any case) — or staff's
  «إيقاف الرسائل لهذا الرقم» records the number in `wa_optouts` (source `keyword` or `staff`): from then on no reminder,
  no automatic send and no template goes to it (409 `wa_opted_out`; the staff see why and who asked; one already queued
  is cancelled at send time); a reply in an open conversation is still possible (the person wrote first). «السماح
  بالرسائل مرة أخرى» removes it — **the number's own request only by `whatsapp:manage`** (the owner, «مدير المركز»: 403
  `chat_optout_keyword` for the front desk), a staff-set one by any `chat:reply` holder. The list is never purged by
  time and outlives any conversation. **Portal sign-in codes** still reach an opted-out number from the center's number
  (the person asked for the code; the portal's daily cap applies) — owner's decision (R5 Q1).
- **Correct numbers**: the center confirms its numbers are correct (a wrong or recycled number receives a child's data:
  §11).
- **Nothing more about the child** than today's wa.me texts: the server computes every message from the database (no
  client-supplied text in one-click sends); the inbox's student matches carry name, code and status only.
- **Chats with minors**: staff talk to students only through the center's number, in the center's inbox, visible to the
  center's managers (accountability); teachers never see it.

## 6. Retention

Run once a day for every center by the daily center pass (`registerDailyCenterHook` → `purgeWhatsappData`,
`apps/api/src/whatsapp/retention.ts`), whether WhatsApp is on or not. Bounded: batches of 2,000 rows (conversations 50
and storage objects 100 a batch, media rows 25 a statement), one short transaction a batch with a local 2-second lock
timeout and a 15-second statement timeout (a batch never queues behind a live request), at most 50 batches a rule and 20
seconds a center; what is left is taken the next day. A rule that fails does not stop the others; the run then logs one
line naming them. Tested on a real database at every boundary, with the local store and the fake Spaces
(`apps/api/test/whatsapp/retention.int.spec.ts`).

| Rule | Data | Kept | Why this long |
|---|---|---|---|
| **R25** | Conversations «محادثات واتساب» with their messages, media rows, send-queue rows and **files** | **12 months after the last message** of the conversation (owner's decision). The files go **first**: each private object is deleted, then checked gone, and only then its media row; the conversation row (cascading the messages and its outbox rows) only once none of its media rows holds a stored file. A file the store cannot remove keeps its conversation for the next day (logged). A conversation with a send still queued waits for it. A new message arriving during the purge keeps the conversation. `reminder_log` rows stay (the center's send history; their link to the message becomes empty, its last status is kept on the row first: a send Meta refused stays «not sent») | A full academic year of context for a guardian's reply; the owner chose it |
| **R26** | Raw webhook events | **7 days after processing**; an event never processed (refused 5 times, or stored while the center's worker was not running), **7 days after it was received** | Long enough to investigate a delivery problem; the processor ignores a message or status older than 7 days anyway (Meta's replays), and a template / account update missed is read back by «تحديث حالة القوالب» / «اختبار الاتصال» |
| **R27** | The send queue (`wa_outbox`) | Terminal rows (sent, failed, failed_unknown, cancelled, expired) **30 days after their last update**; a portal login token in a terminal row's request body is **masked** (`#t=…`, in every spelling the stored text masks: `#t=`, `#T=`, `%23t%3D`, `#x=1&t=`, twice encoded) once the row is **24 hours** old (the link's life) without moving that clock; live rows (queued, sending, in doubt) never | A month to answer "this message never arrived" with the facts; a dead credential is never kept |
| **R28** | Portal-code sends from the center's number (`wa_otp_sends`: no code, no number) | **7 days** | As the code challenges (R7) |
| **R29** | The media bucket's off-site mirror (`ecms-backup.sh`, `MEDIA_REMOTE`) | A file deleted from the bucket stays in the encrypted mirror's `media/changed/<day>` for **30 nights** (it leaves `media/current` at the next nightly sync) | Recovery from a mistaken deletion; encrypted, with its own key |
| — | Opt-outs, settings, templates | The center's records: **never purged by time** | A number that said «إيقاف» must stay stopped |
| R16 | Database backups | 14 days local, 30 daily + 12 monthly encrypted off-site: deleted rows leave them within 12 months | `docs/PRIVACY.md` |
| R15 | Server logs | 30 days **[owner]** | `docs/PRIVACY.md` |

**Before these periods:** a center deletes one conversation at once with «حذف المحادثة» (§8).

**Outside our control:** Meta keeps the messages and files under its own terms (inbound media about 30 days on its
servers); the phones of the guardians and students keep their copies.

**With `MEDIA_STORAGE=local`** (today's production setting until the Spaces flip) the inbox's files live under
`DATA_DIR/private-media` on the app server: the same purge removes them, and they are **not** in the off-site mirror
(R29 applies only to the bucket) — an availability gap, not a privacy one (§12).

The processor notice states R25, R26, R27 (30 days) and R28 and the backups' 12 months. **Changing any of these periods
needs a new version of the notice** (§9). (R26's rule for never-processed events and R27's 24-hour masking delete data
sooner than stated: within the notice as written.)

## 7. Security measures

- **Secrets**: the access token is sealed in the center's database (secret-box, AAD `ecms:wa-token:<db>`), the App
  Secret in the platform's `wa_routes` (AAD `ecms:wa-app-secret:<tenantId>`), both write-only (the settings show
  `hasToken`, a 4-character hint, `appSecretSet`), never logged; the Graph client strips `Authorization` from errors;
  `cli/wa-reseal` re-seals both on a key rotation. The registration PIN is used once and never stored. The Graph URL and
  version come from the environment, never from a center's input.
- **Test before seal**: credentials are tested with Meta (`debug_token` proves the App Secret and the two permissions;
  the phone belongs to the WABA) before anything is stored. The token need NOT be generated in the configured app: a
  System User token works for every asset its system user holds, whichever app issued it (Odoo's WhatsApp sends with
  such tokens). When Meta refuses the app's inspection of such a token (#100), the test checks the App Secret on its own
  (`wa_app_secret_invalid` only when IT is wrong) and lets the token inspect itself; it must be valid, carry the two
  permissions and reach the phone and the WABA. The result names the token's app as information (never an id). Only
  the webhook is the configured app's: its App Secret signs the notifications, and with a token of another app
  «ضبط الاستقبال تلقائيًا» requires the configured app to be subscribed to the WABA already (`wa_app_not_subscribed`
  {app} otherwise — a POST with that token would subscribe the token's app).
- **Webhooks**: one opaque key per center in the URL (redacted to `:token` in the API's log), the HMAC
  (`X-Hub-Signature-256` over the raw body, App Secret) checked **before** any tenant database is touched; a forged
  delivery counts and raises an ops alert (`whatsapp_webhook_forged`); entries for another WABA or phone are dropped (no
  cross-center injection); events deduplicated by `body_sha256`; messages / statuses older than 7 days ignored (replays),
  and so is a template / account event whose entry time is older than 7 days or older than the state already stored (a
  late «PAUSED» never undoes a later approval or sync); the verify-token handshake in constant time.
- **One Meta app, one center**: a Meta app has ONE webhook address, so an app id another center's active connection
  uses is refused (409 `wa_app_in_use`, once the credentials passed the test — no oracle without the app's secret): a
  second center can never move the first one's events to its own hook. Like the number (409 `wa_phone_in_use`).
- **Another system's webhook is never taken over**: «ضبط الاستقبال تلقائيًا» first reads the app's subscriptions
  (`GET /{app}/subscriptions`); an ACTIVE `whatsapp_business_account` callback that is not ours (the platform hook
  origin + `/api/public/wa/hook/`, any key) — an Odoo, another platform — answers `wa_app_webhook_in_use` with its host
  only (never its path or query), and nothing is subscribed. «استبدال العنوان» (the settings, behind a confirm naming the
  host; the CLI's `--setup-webhook --replace-foreign`) replaces it on purpose, audited with the host it replaced.
- **Isolation**: one database per center; the platform setting gates every route (404 before any handler); teachers
  refused everywhere (§4); a center's private key prefix (`t<id>/wa/`) — the purge never deletes a key outside it.
- **Media**: the type is **sniffed** against an allow-list (a declared type is never trusted: an executable sent as a PDF
  is blocked; a ZIP is a Word / Excel / PowerPoint file only with `[Content_Types].xml` and its folder; a HEIC / AVIF
  photo is refused, never stored as a video), size caps, download only from Meta's hosts with the token, **private** storage (local 0600 files in 0700
  directories never served by Caddy; Spaces `private/` objects with a private ACL — the CDN answers 403 — read only by the
  API's authenticated proxy), served with `nosniff` + `sandbox`.
- **Sending**: the intent is written before the call, an ambiguous answer is never retried blindly (in doubt → resolved
  by Meta's status, else «إعادة الإرسال» by hand), pair spacing, a daily cap (past it: wa.me), opt-outs enforced on the
  server — when a send is queued AND again by the worker right before Meta's call (R5: a «إيقاف» while a send waits in
  the queue cancels it, `wa_opted_out`).
- **Pause**: a refused token (Graph 401 / OAuth 190) or a locked account (131031) pauses the connection at once, notifies
  the owner and managers, and every kind falls back to wa.me / the central code route.
- **Login tokens**: masked in every stored text (`wa_messages.body`, the conversation preview, an inbound location's name
  / address) wherever the portal would read one — the fragment's first or any `&`-parameter, the `#`, `&` and `=` typed or
  percent-encoded once or twice, any case (`@ecms/shared` `maskPortalLoginToken`); only the send queue's request body
  holds one, masked 24 hours later (R27, the same rule in SQL).
- **Live status frames** (`wa_status` on the notification stream): only to the inbox's readers and to the user who sent
  the message — never a teacher, never another sender's chip.
- **Infrastructure** (`docs/PRIVACY.md` §8): TLS, encrypted off-site backups (the media mirror included), strict CSP;
  the media CDN serves **public** images only (site and CMS media, cached at the edge up to 1 day after a deletion);
  route inventory and access-decision tests.

## 8. Data-subject requests

The **center** answers; the platform assists on the center's written instruction (`docs/PRIVACY.md` §6.4: a request
reaching the platform is forwarded within 5 working days). Deadlines and the request log follow `docs/PRIVACY.md` §6.

| Right | How the center handles it | Platform help |
|---|---|---|
| **Information** | The center's own privacy notice to guardians (the platform's processor notice covers the center, not the guardian) **[legal]**: what the center must tell its contacts about WhatsApp, Meta and the inbox | A short text the center could reuse **[owner]** |
| **Access / copy** | The conversation in «محادثات واتساب» (messages, files, statuses) | On written instruction, support exports one number's conversation (messages, statuses, file list; the files themselves) |
| **Correction** | Correct the student's numbers on the student's page; a message already sent cannot be changed | — |
| **Deletion** | **«حذف المحادثة»** (`whatsapp:manage`: «مدير المركز», the owner; open while WhatsApp Business is available to the center **even with the inbox switched off** — erasure is always possible): the conversation's **files first**, each proven gone (else 503 `media_storage_unavailable` and **nothing** is deleted: try again), then its messages, media rows and send-queue rows, audited with the number **masked** and the counts. The opt-out of the number stays (it is about the number). The center's `reminder_log` rows of the sends stay with the student's record (the send history, each with its message's last status; deleted with the student) **[legal]: whether a full erasure must reach them too**. The portal's data about the number is a separate action, «حذف بيانات البوابة لهذا الرقم» (`docs/PORTAL.md` §10.1) | None needed. Copies the action cannot reach: Meta's (the center's own account, Meta's retention), the phones', the encrypted backups (R16, R29) |
| **Objection / stop messages** | The keyword «إيقاف» / STOP from the number (any spelling, §5), or «إيقاف الرسائل لهذا الرقم»; the number's own request is lifted only by `whatsapp:manage` | — |
| **Restriction** | Opt-out; close the conversation; switch the inbox or WhatsApp Business off | — |
| **A minor's request, family disputes** | The center weighs the guardian's rights and the child's interest (§5) | — |

## 9. The processor notice and its versions

«إشعار معالجة بيانات واتساب للأعمال» (`WHATSAPP_PROCESSOR_NOTICE`, **version 1**, Arabic and English, ten paragraphs) is
accepted by the center's **owner** in the settings section before WhatsApp can be enabled; the version, time and owner
are recorded. It states:

1. **Roles**: connecting the number instructs the platform to send and receive through the center's own Meta account;
   the center is the controller, the platform the processor acting only on its instructions (the settings);
2. **Meta**: the center contracts with Meta directly and follows its policies; Meta is the center's provider, not a
   sub-processor engaged by the platform; messages and files pass through Meta's servers, which may be outside Egypt;
3. **What is sent**: the staff's sends, automatic sends, portal codes when turned on (falling back to the platform's
   service);
4. **What is stored**: conversations (number, WhatsApp name, text, statuses, assignee) and files in private storage at
   the platform's cloud provider (possibly outside Egypt), reachable only by authorized users; login links never kept
   whole;
5. **Retention**: R25 (12 months), R27 (30 days), R26 and R28 (7 days); opt-outs and settings kept; backups within 12
   months;
6. **Who reads**: owner, admins, secretaries and those granted; **never teachers**; the platform's team only on the
   center's written request or by law;
7. **The center's duties**: consent of guardians and students, correct numbers, opt-outs honoured (keyword or staff),
   minors (guardians by default, students only with the guardian's knowledge);
8. **Requests**: «حذف المحادثة», «إيقاف الرسائل لهذا الرقم»; the platform helps with the rest;
9. **The platform's duties**: sealed secrets never shown, the number used only for the center's messages,
   confidentiality, security, breach notice, deletion or return at the end;
10. **Controls**: switch off or disconnect at any time (messages back to wa.me, conversations kept until deleted or
    aged out), revoke the token at Meta; it completes the data processing annex **[legal: the annex is to be drafted]**.

**Versions (decided here, P).** The text an owner accepted is that version in `whatsapp-notices.ts`, forever; a change is
a new version (v1 was completed in place: no center had accepted it, WhatsApp had not been released). Today **any
accepted version keeps WhatsApp active** (`wa-state.ts`, wa-0 deviation 3) and accepting needs the current one. For a
later version:
- a version that **only clarifies** (no new recipient, no longer period, no new kind of data): the settings show it for
  the owner to accept; the connection keeps running under the accepted version;
- a **material** version (a new recipient — e.g. Embedded Signup through the platform's own Meta app —, a longer period,
  a new kind of data): the owner must accept it **before the connection goes on**. That needs a small lead change at that
  time: the notice entry carries a `minVersion` and `wa-state.ts` treats an older acceptance as not accepted (the
  connection falls back to wa.me until the owner accepts; the inbox stays readable). Owners are told beforehand
  **[legal]: the notice period**.

**The portal's notices (`docs/PORTAL.md` §11), version 2.** Phase 5 adds a delivery path for the portal's codes (the
center's own number), so both portal notices changed **only their code-delivery paragraph**:
- `PORTAL_PRIVACY_NOTICE` v2: «ويصلك رمز التحقق عبر واتساب من رقم المركز أو من خدمة الرسائل التي تستخدمها المنصة، أو
  برسالة نصية إذا أتاح المركز ذلك» — **re-acceptance: YES.** A recipient of the number and the code changed, which the
  notice describes, and asking again costs little (only the demo pilot's guardians have accepted v1). The portal does it
  by itself: a guardian who accepted v1 sees v2 at the next visit and no student data is answered until it is accepted
  (403 `portal_notice_required`).
- `PORTAL_PROCESSOR_NOTICE` v2: the center's number when connected and turned on, else (and on failure) the platform's
  messaging service — **re-acceptance: not forced.** Meta is not a new sub-processor of the platform (the center chooses
  it under its own contract and accepts the WhatsApp notice for it), so a portal already on keeps running under v1; the
  settings section shows v2 for the owner to accept, and switching the portal on again needs v2.
- Both v1 texts stay in `portal-notices.ts` word for word (`PORTAL_PRIVACY_NOTICE_V1`, `PORTAL_PROCESSOR_NOTICE_V1`).

## 10. Cross-border transfers

| Flow | Destination | Data | What is known | Action |
|---|---|---|---|---|
| WhatsApp Cloud API (the center's account) | **Meta** — outside Egypt (Meta's data centres; Cloud API hosting by Meta) | Every message and file of §2, statuses, profile names; portal codes when turned on | Under the **center's** contract with Meta; the notice tells the owner the servers may be outside Egypt | **[legal]**: the center's transfer basis (its contract with Meta; what it tells guardians); whether the platform has any transfer duty when it calls Meta on the center's behalf |
| The media bucket (Spaces) and the database | **DigitalOcean** — the media bucket in **the droplet's region** (e.g. `fra1`, Frankfurt) **[owner: confirm the region in the console]**; the database server's region as in `docs/PRIVACY.md` §5 | The inbox's files (private), the conversations (database), backups (encrypted by us) | DigitalOcean has no data centre in Egypt | As `docs/PRIVACY.md` §5 (one decision for all hosting) |
| The media CDN | DigitalOcean's CDN edge (worldwide) | **Public** images only (site / CMS); never the inbox's private files | A deleted public image may stay at the edge up to 1 day (the edge TTL) | Documented in `docs/PRIVACY.md` §7 |
| Portal codes, fallback | The Odoo bridge → Meta / e& | As `docs/PORTAL.md` §8 | Unchanged | — |

## 11. Risks, controls and conclusion

| Risk | Before controls (likelihood / impact) | Controls | Residual |
|---|---|---|---|
| **A wrong or recycled number** receives a child's absence, marks or dues | Medium / high | Server-rendered texts limited to today's wa.me content; the center confirms its numbers (notice); opt-out; the inbox shows who answered (profile name) so a stranger's reply is noticed | **Medium** (as for wa.me today and the portal) |
| **Staff over-access** to chats with minors | Medium / high | Three permissions, never teachers (server-side, any role); assignment; audit of deletions / opt-outs; the managers can read every conversation (accountability) | Low–medium |
| **Token or App Secret leak** (lets someone send as the center) | Low / high | Sealed, write-only, never logged; tested before sealing; the center can revoke at Meta at once; a refused token pauses | Low |
| **Forged or cross-center webhooks** | Medium / high | HMAC before any tenant DB, per-center key, WABA / phone matching, dedupe, replay window, forged counter + ops alert | Low |
| **Malicious files** in the inbox (malware, HTML) | Medium / medium | Sniffed allow-list, size caps, private storage, `nosniff` + `sandbox`, documents as attachments, blobs in the web app | Low |
| **Over-retention** of chats, events, queue | Medium / medium | The daily purge (§6), bounded, tested, files first; masking of login tokens | Low |
| **Orphaned files** (a row deleted, its file left) | Low / medium | The purge deletes files before rows and checks them gone; a file that cannot be removed keeps its row; «حذف المحادثة» deletes files first and checks them gone too (503, nothing deleted otherwise); a download or an upload whose row cannot be written removes its copy | Low |
| **Meta's own processing** (retention, transfers, its use of metadata) | — | The center's contract with Meta; disclosed in the notice | Outside the platform's control **[legal]** |
| **Messaging without consent / spam complaints** (quality drops, the number restricted) | Medium / medium | The center's duty (notice); opt-out keyword; daily cap; quality shown and notified; templates UTILITY only | Medium — the center's conduct |
| **Duplicate or lost sends** | Medium / low | Outbox intent, in-doubt with no blind retry, opaque-callback reconciliation | Low |
| **Hosting outside Egypt** | Medium / high | `docs/PRIVACY.md` §5 | **Open** until settled |

**Conclusion.** With the controls above the processing is proportionate to its purpose (keeping guardians informed and
answering them from the center's own number) **provided** the open items of §14 are closed — above all the centers'
basis and notice to guardians for WhatsApp messages about minors, the confirmation of Meta's role, the data processing
annex and the hosting region. Review this DPIA before WhatsApp Business is made available beyond the pilot, at every
material change (Embedded Signup, a new message kind, a longer period), and at least once a year.

## 12. Operations

- **Making it available to a center**: the console's platform setting `whatsapp` (`{allCenters, tenantIds}`); removing a
  center takes effect at once (wa.me + Odoo everywhere, the inbox badge gone; inbound is still stored). The center then
  follows §13. **Disconnecting first is no longer needed** before removing a center: an un-listed center that still
  holds a connection (its route / saved credentials) may still «إلغاء الربط» — `DELETE /api/whatsapp/settings` answers
  for it (whatsapp:manage) and frees its number and Meta app for another center; every other WhatsApp route answers 404
  as before, and a center never connected gets 404 there too. Until it does, its number and app stay reserved
  (`wa_phone_in_use` / `wa_app_in_use` for another center).
- **One Meta app per center** (409 `wa_app_in_use`): a group of centers run by one agency creates one app per center
  (§13 step 1), never one shared app.
- **Retention runs** with the daily center pass; a failure is one warning line `daily hook <slug>: whatsapp retention:
  …` naming the rule. `wa_conversations: N storage object(s) could not be removed` means the media store did not delete
  (Spaces down, a permission): the rows stay and the next day retries; check `media-check.js` and the bucket key. A key
  outside the center's prefix is logged (`media key outside the center prefix left alone`) and never deleted — investigate.
- **A center asks for erasure** of one person: «حذف المحادثة» (and «حذف بيانات البوابة لهذا الرقم» for the portal); the
  answer to the person lists what remains outside our reach (§8).
- **Connecting from the VPS** (the ops lead, no staff session; `docs/OPS.md` §2.5): `cli/wa-credentials --tenant <slug>`
  with one of `--stdin` (credentials from stdin, tested then sealed), `--status`, `--setup-webhook`,
  `--submit-templates`, `--sync-templates` — the settings screen's services, audited by no user; its output never holds
  the token, the App Secret, the hook key (`[key]` in the URL) or the verify token.
- **Key rotation** (`ECMS_SECRET_KEY`): `cli/wa-reseal --check`, then reseal (both seals) as in `docs/OPS.md`.
- **Token revoked / account restricted**: the connection pauses by itself and notifies; the center fixes it in Meta and
  saves a new token or tests again (the help article's «إذا توقف الإرسال المباشر»).
- **Webhook URL leaked or abused**: the center presses «تغيير الرابط» (rotate the key), then «ضبط الاستقبال تلقائيًا».
  The key alone cannot forge an event (the HMAC needs the App Secret); it never sits in logs (the API's request log
  writes `:token`, Caddy's `log_skip` drops the webhook's lines).
- **Breach**: `docs/PRIVACY.md` §9; contain by removing the center from the platform setting (stops every send), the
  center revokes its token at Meta, rotate the hook key; assess with the outbox, the events (7 days) and the audit log;
  notify the center without delay.
- **Local private media** (`MEDIA_STORAGE=local`): `DATA_DIR/private-media` is not in the off-site mirror; until the
  Spaces flip, losing the app server loses the inbox's files (the rows stay and show the file as unavailable). Flip to
  Spaces before opening the inbox beyond the pilot **[owner]**.
- **Disk**: inbound files ≤ 16 MB each; watch `private-media` (local) or the bucket's size per center prefix.
- **Production help article**: the CMS seed writes only into an empty CMS, so production gets the article from the
  console (§13).

## 13. The center's onboarding guide

The step-by-step guide for centers, in Arabic and English, is the help article **«ربط رقم المركز على واتساب للأعمال» /
“Connect your center’s WhatsApp Business number”** at **`/help/messages/whatsapp-business`** (category «رسائل أولياء
الأمور» / `messages`). Its source of truth is the CMS seed (`apps/api/src/cms/seed/content/help.ts`, mirrored in the copy
deck `docs/design/copy/help/12-whatsapp-business.md`). Its steps:

0. **Before you start**: the platform makes «واتساب للأعمال» available; the owner or an admin connects; only the owner
   accepts the notice. Needed: a Meta business account (verified preferably), a number not on the WhatsApp phone apps, a
   payment method (Meta charges the center for template messages).
1. **The app**: developers.facebook.com → «My Apps» → «Create App» → type «Business», linked to the center's business
   account → add «WhatsApp» → «Set up» (creates / picks the WABA). **An app dedicated to ECMS for this center** — never
   the app another system such as Odoo already uses (an app has one receiving address: that system would stop
   receiving), and one app per center (`wa_app_in_use`).
2. **The number**: «API Setup» → «Add phone number» (display name reviewed by Meta, verify by code) → «Two-step
   verification» PIN (6 digits, kept for step 5) → the payment method.
3. **System user and permanent token**: «Business settings» → «System users» → «Add» (Admin) → «Assign assets» (the app
   and the WABA, full control) → «Generate new token» (the app, expiry «Never», `whatsapp_business_messaging` +
   `whatsapp_business_management`) → copy it once, share it with no one.
4. **IDs**: Phone number ID and WABA ID (API Setup); App ID and App secret (App settings → Basic).
5. **In ECMS Pro**: «إعدادات المركز» ← «واتساب للأعمال» ← «بيانات الربط» → paste → «اختبار الاتصال» → «حفظ» →
   «تسجيل الرقم» with the PIN when «غير مسجّل بعد».
6. **Receiving**: «ضبط الاستقبال تلقائيًا» (manual fallback: the callback URL and verify token in the app's Webhook
   configuration, subscribe to `messages`; the app in «Live» mode).
7. **Templates**: «إرسال القوالب للمراجعة» → «تحديث حالة القوالب».
8. **The notice**: the owner reads and accepts «إشعار معالجة البيانات».
9. **Activate**: «تفعيل واتساب للأعمال» → «حفظ» → «تفعيل»; the sending options (codes, automatic sends, daily limit);
   «تفعيل المحادثات» for the inbox.
10. **Test**: an absence message → «تم التسليم» / «تمت القراءة» → a reply reaches «محادثات واتساب».
Then: what to do when direct sending pauses, and what «إلغاء الربط» deletes.

**A dedicated app** (step 1's note in the article since saas-wa-guard; it closes the open «one app per center» line):
use a Meta app created for ECMS for this center, never the app another system such as Odoo already uses — «ضبط
الاستقبال تلقائيًا» refuses to take its webhook over (`wa_app_webhook_in_use` {host}), and an app of another center is
refused at save (`wa_app_in_use`). **[owner]** production's CMS is not empty: the content team updates the published
article from the copy deck (step 1's note).

**Production (the seed request).** The CMS seed runs only into an empty CMS (`cms/seed/seed.ts`), so the article does
not reach production by itself. The content team (console role `content`) creates it once in «محتوى الموقع» → help
articles: kind `help`, category `messages` («رسائل أولياء الأمور»), slug `whatsapp-business`, title, excerpt and body in
both languages copied **verbatim** from `docs/design/copy/help/12-whatsapp-business.md` (front matter → title / excerpt;
«## العربية» / «## English» → the bodies), SEO = title + excerpt (the SEO table `docs/design/copy/seo.md`), then publish.
The settings' guide link must point to that path (W1's `WA_HELP_PATH`). Suggested at the same time: a one-line pointer in
the article «رسائل واتساب لأولياء الأمور» (`whatsapp-messages`), whose «لا تُرسل أي رسالة تلقائيًا» is no longer true for a
center that turned on automatic sends.

## 14. Open items for the owner and the lawyer

1. **[legal]** Review this DPIA and the processor notice (`whatsapp-notices.ts`, version 1) before any center beyond the
   pilot; draft the **data processing annex** it completes (shared with the portal's). Any wording change after review
   is version 2 (§9 says when it must be accepted again).
2. **[legal]** The centers' legal basis for WhatsApp messages about minors to guardians, and to students' own numbers;
   whether a specific (written) consent must be collected and recorded (§3.1–3.2); what the center must tell its
   contacts (its own privacy notice; the WhatsApp profile's «About») (§3.3, §8).
3. **[legal]** Confirm that Meta, under the center's own account and contract, is the center's provider and not the
   platform's sub-processor (§1, §3.5); the transfer basis for Meta (§10).
4. **[legal]** Whether the platform needs a PDPC licence / permit to process children's data for centers (§3.4; also
   `docs/PORTAL.md` §13).
5. **[owner]** The media bucket's region (the droplet's, e.g. `fra1`): read it in the DigitalOcean console and record it
   in `docs/PRIVACY.md` §5 / §7; **[legal]** the hosting transfer basis (one decision for the platform).
6. **[owner]** The proposed periods R26 (7 days, never-processed events included), R27 (30 days, tokens masked after 24
   hours), R28 (7 days), R29 (30 nights); R25 (12 months) is the owner's decision already.
7. **[legal]** Whether «حذف المحادثة» must also remove the center's `reminder_log` rows of that number for a full erasure
   (§8); whether the audit row (masked number) may stay.
8. **[owner]** The support procedure: the platform's team looks at a conversation only at the center's written request
   (§4); a template answer for data-subject requests that reach the platform.
9. **[owner]** Flip `MEDIA_STORAGE` to `spaces` (with `MEDIA_REMOTE` for the off-site mirror) before the inbox is opened
   beyond the pilot (§12).
10. **[owner]** Whether to record guardians' consent to WhatsApp messages on the student's record (§5).
11. **[legal]** How a material change of the WhatsApp notice reaches centers already connected, and the notice period
    (§9).
12. **[owner]** Publish the help article in production (§13) and point the settings' guide link at
    `/help/messages/whatsapp-business`.
