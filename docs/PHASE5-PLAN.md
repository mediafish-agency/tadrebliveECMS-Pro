# ECMS Pro Phase 5: center WhatsApp Business (Meta), WhatsApp chat inbox, Spaces + CDN media

> The previous program (Phases 1–4: site, billing, center websites, portal) is complete and live. Its plan is in `docs/SAAS-PLAN.md` and `docs/SAAS-DESIGN.md`. This plan adds three features on top of production `int` 72673e6.

## Context
The owner wants three things.

1. **Each center sends from its own WhatsApp Business number (Meta Cloud API).**
   - Today every guardian message is a manual wa.me click, and portal sign-in codes go through the central Odoo number.
   - When a center connects its own number, its codes and every guardian message come from that number.
   - The «إرسال» buttons send directly, with sent / delivered / read status.
2. **A real two-way WhatsApp chat** where center staff talk with students and parents.
3. **DigitalOcean Spaces with a CDN for media**, to save VPS disk and make every page load faster.

**Owner decisions (binding):**
- **Connecting to Meta:** the center pastes its own Meta credentials. Leave room for a later one-click Embedded Signup.
- **Sending:** one-click send through the API, plus optional automatic sends the center turns on (absence when the sheet is saved, results when marks are saved, exams when published).
- **Chat access:** owner, admin and secretary only. Teachers never see it.
- **Chat retention:** conversations are deleted 12 months after the last message.
- **Media storage:** a new media bucket with the CDN on, and a key limited to that bucket. The owner enters it through a script he runs himself, so the keys never pass through the agent. Links use DO's CDN hostname; `cdn.ecms.tadreb.live` comes later.
- **Backups:** they keep their own encrypted bucket.

**Invariant:** a center whose WhatsApp is not *active* sees no change at all: wa.me links, OTP through central Odoo, no chat menu, no settings section. Active means all three of these are true:
- the platform made it available (a new platform setting `whatsapp {allCenters, tenantIds}`, default none);
- the owner accepted the processor notice;
- the connection is enabled and not paused.

Media works the same until `MEDIA_STORAGE=spaces` is flipped.

## Architecture

### A. WhatsApp core: credentials, templates, sending
**Module:** new `apps/api/src/whatsapp/{core,send,chat}/` plus `retention.ts`, laid out like `portal/`.

**Credentials** (`whatsapp:manage`; follows the `modules/lms/lms-settings.ts` test-then-seal pattern):
- **Fields:** Phone Number ID, WABA ID, App ID, permanent System User token, App Secret. The token and secret are write-only; the DTO shows only `hasToken`, `tokenHint` and `appSecretSet`.
- **Test, before anything is sealed:** Graph `debug_token` (scopes and expiry, and it proves the App Secret), the phone's fields (display number, verified name, quality, tier), and that the phone belongs to the WABA. An unregistered number gets the action «تسجيل الرقم» (PIN used once, never stored). The Graph URL and version come from env, never from tenant input.
- **Where it's stored:**
  - the token is sealed in the tenant table `wa_settings` (secretBox, AAD `ecms:wa-token:<db>`);
  - the App Secret is sealed in the platform table `wa_routes`, so webhooks are authenticated before any tenant DB is touched;
  - `phone_number_id` is unique across active centers (409 `wa_phone_in_use`).
- **Webhook setup:** «ضبط الاستقبال تلقائيًا» calls `POST /{app}/subscriptions` and `POST /{waba}/subscribed_apps`. A manual copy of the URL and verify token stays as a fallback. The handshake marks the route «تم التحقق».
- **Pausing:** Graph 401 / OAuth 190 / 131031 → `paused_reason`. The owner and `whatsapp:manage` holders get one notification, and every kind falls back to wa.me / Odoo. A save or a successful test un-pauses.
- **Leaving room for Embedded Signup:** `wa_routes.mode` (`byo` now) and a `WaCredentialsSource` interface. Webhooks already route by WABA / phone_number_id.

**Webhook placement:** the platform host with an opaque key per center, `https://ecms.tadreb.live/api/public/wa/hook/<key>` (`@AnyHost @Public`, plus a prefix rule in `core/tenancy/host.ts` `isPublicPath`). Why:
- it is immune to gateTenant 503/423, custom domains and slug changes;
- the HMAC (`X-Hub-Signature-256` over `rawBody`) is checked first;
- entries whose WABA or phone ≠ the route's are dropped (no cross-center injection);
- the raw event is stored deduped (`body_sha256`), the API answers 200 fast, and the worker is woken after commit;
- the key is redacted in the API log and `log_skip` in Caddy.

GET answers `hub.challenge` only when the verify token matches (constant time).

**Templates** (`packages/shared/src/whatsapp-templates.ts`, set `WA_TEMPLATE_SET_V1`, named parameters):
- **The set:** UTILITY templates `absence`, `due`, `result`/`result_student`, `exam`/`exam_student`, `portal_link` (link in the body so `#t=` survives) and `contact` (starts a chat); one AUTHENTICATION template `otp` (COPY_CODE button, 5-minute expiry, Arabic and English). Parameters are mapped from `REMINDER_PLACEHOLDERS`.
- **Rules:** `sanitizeParam` removes newlines and long space runs (`{marks}` becomes `recitation` / `homework`); a body never starts or ends with a parameter; ≤ 1024 characters.
- **Submission:** «إرسال القوالب للمراجعة» submits the set to the center's WABA. Status syncs by webhook and by «تحديث الحالة», and a category change to MARKETING is flagged.
- **Body choice per send:**
  - window open (`last_inbound_at` within 24 h): the center's own editable text, as free text;
  - window closed: the approved template;
  - error 131047: resend once as the template.

**Send mode per kind** (`WaBootFlags.kinds[k]`): `api` only while the connection is active, not paused and that kind's Arabic template is APPROVED. Otherwise `link`, today's wa.me flow.

**Outbox** (`wa_outbox`, copied from `modules/lms/lms-worker.ts` / `lms-wake.ts`):
- **Claiming:** SKIP LOCKED, a 3-minute lease, `lock_token`.
- **Before the call:** the intent and `in_doubt` are written first.
- **After the call:**
  - a definite failure is retried at most 3 times (never OTP);
  - an ambiguous one goes to `in_doubt` with no blind retry; it is resolved by the status webhook carrying `biz_opaque_callback_data = o:<id>`, or becomes `failed_unknown` after 10 minutes, with a manual «إعادة الإرسال».
- **Wake:** debounced wake after commit, a 30-second sweep, ≤ 2 centers at once.
- **Pacing:** status only moves up the rank (`greatest()`), sends are serial per center, ≥ 6 seconds per recipient pair, and there is a `daily_cap` (1000 by default; past it → wa.me fallback plus one notification).

**One-click send:** `POST /api/reminders/send` (`clientKey` makes it idempotent; `@AllowReadOnly`). It runs the same checks as `/log`: `canLogReminder`, teacher scope, allowed numbers.
- **Message content:** the vars are computed server-side from the DB (`whatsapp/send/reminder-vars.ts`), so no client-supplied text ever goes out.
- **Refusals:** 409 `wa_use_link`, `wa_opted_out`, or `wa_recently_sent` (10 minutes, unless `force`).
- **Records:** the `reminder_log` row gets `channel='wa_api'` and `wa_message_id`.
- **Web:** `WaSendService` sends through the API, or falls back to wa.me + `/log` exactly as today. The `wa_status` SSE event updates the status chips.

**Automatic sends** (center toggles; seams `waAutoHooks.onAttendanceSaved / onMarksSaved / onExamPublished` are placed at step 0 in `attendance.service.ts` and `exams.service.ts`):
- **Queueing:** `ON CONFLICT DO NOTHING` rows with delays (absence 15 minutes, results 30, exams 5), each re-checked when it falls due (still absent? covered? cancelled? already sent manually? unpublished?).
- **Defaults:** guardians only by default; `auto_to_students` adds the student versions.

**Portal login link:** `PortalLoginLinkCreate.send?: true` sends the `portal_link` template. `message` is still returned for the wa.me fallback.

**OTP routing** (`commerce/otp/**`):
- **Route provider:** a new DI token `OTP_CENTER_ROUTE.resolve(tenantId, lang)`. It is ready only when the center is active, has `otp_enabled`, and its auth template is APPROVED. Readiness is cached 60 seconds and invalidated on change.
- **Route resolution:** `OtpService.send()` resolves the route before its budget step, and `otp_challenges.route = center | central` is recorded.
- **Budgets:** center-route sends are exempt from the platform's `portalPerCenterDaily`, but the center's `daily_otp_cap` and every per-phone and per-IP limit still apply.
- **Idempotency:** `wa_otp_sends(idem_key 'otp:<challenge>:<n>')` is written before the Meta call; it holds no code and no phone.
- **Fallback:** a send refused before acceptance falls back in the same `run()` to central Odoo with the **same code**.
- **Availability check:** `deliveryAvailableFor(tenantId)` replaces `deliveryAvailable()` in `portal-auth.service.ts:70`, `portal-public.controller.ts:29`, `portal-admin.controller.ts:99,150` and `boot.controller.ts:74`. Signup and find-center stay central.

### B. Chat inbox
**Conversation model:** one conversation per contact phone, and every message lives in it (reminders, automatic sends, links, replies, inbound). A guardian's reply to an absence alert therefore has its context.

**Inbound:** text, image, document, audio/voice, video, sticker, location, reaction (attached to its target), and «رسالة من نوع غير مدعوم» for anything else. `wamid` is unique, `context_wamid` is kept, and any inbound message reopens the conversation and adds to `unread`.

**Media:**
- **Inbound:** `GET /{media-id}` → download with the token (≤ 16 MB) → sniff the type against an allow-list → **private** storage. Retried within Meta's 30 days.
- **Outbound:** ≤ 10 MB, sniffed, then `POST /{phone}/media`.
- **Display:** `GET /api/chat/media/:id` (`chat:read`) streams with `nosniff` + `sandbox`; documents are attachments. The SPA fetches it as a blob, so no token ever appears in a URL.

**Composer:** the 24-hour window is shown («نافذة الرد مفتوحة حتى …» / «انتهت نافذة الرد…»), and a closed window switches to the template picker. Opening a conversation sends a read receipt when `read_receipts` is on.

**Matching** (live, batched, indexed): `guardian_phone ∪ phone ∪ whatsapp ∪ portal_contacts` → `{studentId, name, code, via, archived}` only, then «فتح ملف الطالب». 0015 adds `students_whatsapp_idx`.

**Inbox tools:**
- search (student name → phones, phone digits, profile name);
- filters: الكل / غير المقروءة / المسندة إليّ / غير المسندة / المغلقة;
- assignment to a `chat:reply` holder, close / reopen;
- opt-out («إيقاف الرسائل لهذا الرقم», or the exact keywords «إيقاف» / STOP), stored in `wa_optouts`; it blocks reminders and automatic sends;
- «حذف المحادثة» (`whatsapp:manage`, audited with a masked phone).

**Realtime:** the hub gets `broadcast` / `toUser` and `StreamSee.chat = canReadChat(user)`. New SSE events `chat {c, k}` (thin; the client fetches the delta) and `wa_status`, plus the badge `NavBadges.chatUnread`. No notification rows are created per message.

**Access:** `chat:read` and `chat:reply` for admin and secretary, `whatsapp:manage` for admin, everything for the owner. `canReadChat`, `canReplyChat` and `canManageWhatsApp` refuse teacher-limited users. Teachers keep their one-click sends from their own sheets (server-rendered text) but never see replies.

**Locked centers:**
- `read_only`: chat and sends work.
- `billing_only` / suspended: 402/423 in the UI. Inbound is still stored, nothing goes out, and queued automatic sends expire after 24 hours.

### C. Spaces + CDN
**`ObjectStore` interface** (`core/storage/object-store.ts`): `LocalStore` and `SpacesStore`, signed with **aws4fetch** (one file, no dependencies). `@aws-sdk/client-s3` is too heavy for the 2 GB VPS and the release; the fallback is a ~120-line SigV4 signer on `node:crypto`. Two accessors:
- `publicMedia()`: key `files/<rel>`, public-read, immutable caching;
- `privateMedia()`: key `private/t<id>/wa/…` (local: `DATA_DIR/private-media`, never under `FILES_DIR`).

**Rewired code:**
- `core/media/storage.ts` (`writeMediaFile` / `removeMediaFiles`);
- `cms/center/storage.ts`;
- the `logoFileUrl()` exists check in `cms/center/snapshot.ts` (HEAD + LRU).

Uploads run in parallel (≤ 4). A failure in spaces mode answers 503 `media_storage_unavailable`; rows are written only after the PUTs.

**The DB keeps relative `/files/…` paths** (no Markdown or payload rewrite):
- **Resolving at output:** the shared `mediaHref(path, base)` / `absoluteMediaUrl` resolve them, through `RenderCtx` / `CenterCtx.mediaBase`, in `site-kit/context.ts`, `site-kit/richtext.ts`, `site-kit/seo.ts`, `blocks/center/seo.ts` and `views.ts`.
- **SPA:** gets `BootResponse.mediaBase`; the site-editor thumbnails use `mediaHref`.
- **Allow-lists:** `isAllowedImageSrc` and `mediaOf` stay on relative paths.
- **After the flip:** the site epoch is bumped.

**CSP:**
- `site-kit/csp.ts` img-src gains `MEDIA_CDN_ORIGIN`;
- the Caddy SPA default (`common.caddy` + its copy in `center.caddy`) becomes `img-src 'self' data: blob: {$ECMS_MEDIA_ORIGIN}` from `/etc/caddy/caddy.env`;
- the pinned test strings are updated.

**Old links:** `files.caddy` still serves a file found on disk. A miss imports `files_miss`: in production a **302** to `{$ECMS_MEDIA_CDN}{path}`, so a rollback stays possible.

**CLI** `cli/media-migrate.ts`:
- modes `--dry-run | --copy | --verify | --prune-local --min-age-days 14 | --pull`;
- each file is checked with HEAD, uploaded with PUT + Content-MD5, and verified (ETag = MD5);
- idempotent, `nice`, concurrency 4.

`cli/media-check.ts` runs the probes.

**Env:** `MEDIA_STORAGE` (local|spaces, default local), `MEDIA_S3_{ENDPOINT,REGION,BUCKET,KEY,SECRET}`, `MEDIA_CDN_BASE`, `PRIVATE_MEDIA_DIR`, `WA_GRAPH_URL`, `WA_GRAPH_VERSION`. All go into `deploy/api.env.example` (`ops.spec.ts`). With spaces, the `deploy.sh` FILES_DIR pre-flight becomes a warning.

**Owner script `scripts/ops/media-setup.sh`** (modelled on `offsite-setup.sh`; secret typed hidden; values sent over SSH stdin only).
- *Owner first, in the DO console:* a bucket in the droplet's region, «Restrict File Listing» on, the CDN on with a 1-day edge TTL, and a *Limited access* key with RW + delete on that bucket only.
- *Then the script:*
  1. backs up `api.env` and adds the `MEDIA_S3_*` and `MEDIA_CDN_BASE` keys (`MEDIA_STORAGE` stays local);
  2. adds a `[media]` remote to `rclone.conf`;
  3. writes `ECMS_MEDIA_ORIGIN` and `ECMS_MEDIA_CDN` to `caddy.env`;
  4. runs `media-check`: a public PUT is readable through the CDN; a private object is **not** (403); anonymous listing is refused; then the test objects are deleted.

**Backups:** `ecms-backup.sh` gets `MEDIA_REMOTE`, a nightly `rclone sync media:<bucket>` into the encrypted `ecms-offsite:` (`media/current` + `media/changed/<day>`, 30 nights). The backup bucket has its own key, so a leaked or misused media key can't destroy the backups.

Desktop installers can go to the bucket later. Imports, exports and the logo bytea are unchanged.

## Data model
**Tenant `drizzle/tenant/0015_whatsapp.sql`:** expand-only, idempotent, with a NOWAIT preamble on `students` and `reminder_log`.

| Table | Contents |
|---|---|
| `wa_settings` (singleton, OFF) | ids, sealed token + hint + expiry, toggles (otp, auto_absence + delay, auto_results + delay, auto_exams, auto_to_students, chat_enabled, read_receipts), `daily_cap`, notice version/by/at, pause, last test, quality/tier. CHECK `enabled → notice ∧ token ∧ phone` |
| `wa_templates` | kind, language, name, set_version, category, meta_id, status, reason, `category_changed_to`, params |
| `wa_conversations` | `phone_e164` UNIQUE, wa_id, profile_name, status, `assigned_to`, unread, last_message_at, `last_inbound_at`, last_preview |
| `wa_messages` | `wamid` UNIQUE, direction, kind, body, template fields, media_id, context, status rank, error, source (chat, reminder, auto, portal_link, system), student_id, ref, sent_by |
| `wa_media` | private `storage_key`, mime, bytes, sha256, filename, status |
| `wa_outbox` | `idem_key` UNIQUE, payload + `alt_payload`, due_at, status, attempts, lease, in_doubt |
| `wa_webhook_events` | `body_sha256` UNIQUE, payload; deleted 7 days after processing |
| `wa_otp_sends` | no code, no phone; kept 7 days |
| `wa_optouts` | numbers that stopped messages |

Plus:
- `reminder_log.wa_message_id`;
- `students_whatsapp_idx`;
- grants: admin += `whatsapp:manage`, `chat:read`, `chat:reply`; secretary += `chat:read`, `chat:reply` (the 0014 append-missing pattern).

**Platform `drizzle/platform/0008_whatsapp.sql`:**
- `wa_routes`: tenant UNIQUE, mode, `hook_key` UNIQUE, verify_token, app_id, sealed app_secret, waba_id, phone_number_id (UNIQUE among active routes), status, verified_at, forged counter;
- `otp_challenges.route`.

**Retention** (`whatsapp/retention.ts` on `registerDailyCenterHook`, bounded batches): conversations deleted 12 months after the last message, storage objects first; outbox terminal rows after 30 days; webhook events and OTP sends after 7 days.

## API (fixed at step 0 as 501 skeletons + route inventory)
| Route | Access |
|---|---|
| `GET/POST /api/public/wa/hook/:key` | public |
| `/api/whatsapp/settings` (GET/PUT/DELETE, test, webhook, rotate-hook, register) | `whatsapp:manage` |
| `/api/whatsapp/settings/accept-notice` | owner only |
| `/api/whatsapp/templates` (list, submit, sync) | `whatsapp:manage` |
| `POST /api/reminders/send`, `GET /api/reminders/delivery` | `canLogReminder` + scope |
| `GET /api/chat/conversations`, `/:id`, `/:id/messages`, `/api/chat/media/:id` | `chat:read` |
| `POST` messages / media / start (`contact` template), `PATCH` (assign, close, opt-out), `POST` read | `chat:reply`, `@AllowReadOnly` |
| `DELETE /api/chat/conversations/:id` | `whatsapp:manage` |

Lazy-only paths stay out of the initial-bundle `API` object (the `PORTAL_ERASE_PATH` precedent).

## Privacy and security
**Notices:**
- new `WHATSAPP_PROCESSOR_NOTICE` v1, which the owner accepts. It covers: the center's own Meta contract; ECMS stores chats for 12 months; media go to Spaces; teachers never read them; opt-in, opt-out and minors are the center's duty; OTPs come from the center's number.
- `PORTAL_PRIVACY_NOTICE` v2 and `PORTAL_PROCESSOR_NOTICE` v2 change the code-delivery wording. The privacy notice v2 means portal users accept again at their next visit; today that is only the demo pilot.

**Docs:** new `docs/WHATSAPP.md` (DPIA, processing inventory, the center's step-by-step Meta onboarding guide in Arabic, operations). `PRIVACY.md` rows R25–R29 and the sub-processors (Spaces, Meta per center). `PORTAL.md` updates. The "no CDN" non-goal is removed from `SAAS-DESIGN`, `SAAS-PLAN`, `SITE.md` and `PRIVACY.md`.

**Secrets and webhooks:**
- sealed, write-only, never logged; the Graph client strips `Authorization` from errors;
- `lms-reseal` (or a new `wa-reseal`) covers both seals;
- webhook HMAC, a forged counter + ops alert, route matching, replay dedupe, events older than 7 days ignored.

**Media:** sniffed type allow-list, size caps, private storage, `sandbox` CSP. A deleted public image may stay at the CDN edge for up to 1 day (documented).

## Delivery (the established process)
**Step 0 `wa-0` (the lead):**
- **Shared:** `whatsapp.ts`, `whatsapp-templates.ts`, `whatsapp-schemas.ts`, `whatsapp-notices.ts`, `chat.ts`, `mediaHref`; `perms.ts` (3 permissions + helpers), `notifications.ts` (events, badge, 4 NOTIF kinds), `api.ts` (`BootResponse.whatsapp`, `mediaBase`), platform setting `whatsapp`, routes, testids.
- **Database:** both migrations + schemas + a run-twice spec.
- **Seams:**
  - the `host.ts` prefix rule + `redactPath`;
  - `ObjectStore` + `LocalStore`;
  - `OTP_CENTER_ROUTE` + `deliveryAvailableFor`, with the 5 callers switched;
  - `waAutoHooks`, with its calls placed;
  - hub `broadcast` + `StreamSee.chat` + the web SSE parser;
  - menu `chat` + lazy route `/chat`;
  - the `EXTRA_SETTINGS_SECTIONS` entry `whatsapp-business`.
- **Env:** all new keys.
- **Skeletons:** 501 bodies with their final decorators.
- **Fakes:** `test/fakes/fake-meta-graph.ts` (phone, WABA, debug_token, messages with window/pair errors, media, templates with auto-approve, subscriptions; failure controls; **signed** inbound/status/template webhooks) and `test/fakes/fake-s3.ts` (S3 API + a "CDN" port honouring ACLs).
- **Dependency:** `aws4fetch` (exact pin).

**Work packages** (exclusive file ownership):

| WP | Scope |
|---|---|
| **S1 storage + CDN** (independent, ships first) | `core/storage/spaces-store.ts`, `core/media/storage.ts`, `cms/center/storage.ts` + snapshot exists check, site-kit media resolution + CSP, `cli/media-{check,migrate}.ts`, Caddy `files` / `common` / `center` / `Caddyfile` / local-caddy, `ecms-backup.sh`, `deploy.sh` pre-flight, `media-setup.sh`, editor thumbnails, OPS / SITE docs |
| **M1 Meta core** | `whatsapp/core/**`: graph client, settings test-then-seal + route, webhook controller/verifier, event processor, outbox worker + wake + sweep, templates submit/sync, media in/out, pause/probe, notifications; `cli/wa-*` |
| **M2 sending** | `whatsapp/send/**` (reminder vars, `/reminders/send` + delivery, window/template choice, automatic sends, portal_link); `commerce/otp/**` routing, budget, fallback; `portal-staff.service.ts` `send` |
| **C1 chat API** | `whatsapp/chat/**`: list, search, matching, thread, compose, media proxy, read / assign / close / opt-out / delete, badge, SSE emits |
| **W1 web: settings + send** | `features/settings/center/whatsapp-business.section.ts`, `features/whatsapp/**` (`WaSendService`, status chip), the send calls in reminders / attendance sheet / exam-wa / login-link dialog, i18n `whatsapp` |
| **W2 web: inbox** | `features/chat/**`: master-detail like `pos.page.scss`, mobile `/chat/:id`, SSE store, blob media, template picker, FileDrop; i18n `chat`; `e2e/chat.spec.ts` |
| **P privacy** | `docs/WHATSAPP.md`, PRIVACY / PORTAL, notice wording, `whatsapp/retention.ts` |
| **Q QA** | isolation, abuse, the zero-change invariant |
| **R review** | adversarial review |

Integration (`--no-ff`, the lead): S1 → M1 → M2 + C1 → W1 + W2 → P → Q → R → final follow-up.

**Production rollout:**
1. **Spaces, independent and first.**
   1. Deploy S1 with `MEDIA_STORAGE=local`: no change.
   2. Owner: bucket + CDN + limited key, then `media-setup.sh`, until the probes pass.
   3. `deploy-caddy.sh`: CSP origin + miss redirect. This must be in place before the flip.
   4. `media-migrate --copy --verify`.
   5. Flip to `MEDIA_STORAGE=spaces`, restart both processes, bump the site epoch, verify (og:image on the CDN, uploads land in the bucket, deletions remove them).
   6. Set `MEDIA_REMOTE` for the backups and check the first nightly run.
   7. `--prune-local` after 14 quiet days.
2. **WhatsApp release:** migrations 0015/0008 + M1/M2/C1/W1/W2 with the platform setting `whatsapp` empty: zero change. Bump `commerce/analytics/relay.ts` to the pinned Graph version.
3. **Pilot on demo** with a Meta test or spare number:
   1. settings → test → auto webhook → submit templates → accept notice → activate;
   2. check one-click ticks, the 24-hour window, the template fallback, OTP from the center number + its Odoo fallback, every inbound media type, replies, outbound media, opt-out, token revocation (pause → wa.me / Odoo), automatic sends;
   3. then `chat_enabled`.
4. **Other centers** on request: the center follows the onboarding guide, then the platform adds it.

**Rollback:**
- **WhatsApp:** remove the center from the platform setting. It takes effect at once: wa.me + Odoo everywhere, inbound is still stored. Code rolls back by symlink; the migrations are expand-only.
- **Spaces:** before the prune, `media-migrate --pull` → `MEDIA_STORAGE=local`; the 302 redirect keeps CDN-only files working. After the prune, pull everything back first.

## Critical files
- `apps/api/src/commerce/otp/otp.service.ts`, `otp-delivery.ts`
- `apps/api/src/modules/reminders/reminders.service.ts`, `reminder-senders.ts`
- `packages/shared/src/reminders.ts`, `perms.ts`, `notifications.ts`, `api.ts`, `site/richtext.ts`, `cms.ts`
- `apps/api/src/core/media/storage.ts`, `apps/api/src/cms/center/storage.ts`, `snapshot.ts`
- `apps/api/src/site-kit/{context,richtext,seo,csp}.ts`, `site-kit/blocks/center/seo.ts`
- `apps/api/src/modules/notifications/hub.ts`, `stream.controller.ts`
- `apps/api/src/core/tenancy/host.ts`, `apps/api/src/portal/auth/portal-auth.service.ts`, `auth/boot.controller.ts`
- `deploy/caddy/{files,common,center}.caddy`, `deploy/ecms-backup.sh`, `scripts/deploy.sh`

**Reuse:**
- `modules/lms/lms-settings.ts`, `lms-worker.ts`, `lms-wake.ts`, `cli/lms-credentials.ts`;
- `commerce/billing/odoo-events.controller.ts` (raw-body HMAC);
- `commerce/lifecycle/owner-notify.ts` (`withCenterDb`);
- `portal/retention.ts`;
- `portal/data/access.service.ts` (matching);
- `eg/phone.ts` `normalizeEgMobile`;
- `renderTemplate` / `*ReminderVars` / `resultsPublicUrl` / `portalLinkMessage`;
- `core/crypto/secret-box.ts`;
- `EXTRA_SETTINGS_SECTIONS`, `FileDrop`, `PhonePipe`, `scripts/ops/offsite-setup.sh`, `test/fakes/fake-odoo-server.ts`.

## Risks
| Risk | Mitigation |
|---|---|
| Templates rejected or reclassified as MARKETING | Per-kind wa.me fallback; the reason is shown; a version bump resubmits |
| Duplicate sends after a lost response | Outbox intent + `in_doubt` with no blind retry + opaque-callback reconciliation |
| Meta app misconfigured | Auto-subscribe, the handshake status, an inbound self-test, and a "no statuses for an hour" warning |
| Token revoked or expired | Pause, a notification, and the fallback |
| Meta tier or quality limits | Daily cap, spacing, and both shown in settings |
| 2 GB RAM | Media ≤ 16 MB buffered, streamed proxy, ≤ 2 centers at once, no SDK |
| Spaces outage | Upload answers 503; the CDN keeps serving cached files |
| CSP drift | Pinned specs + front-door e2e |
| Graph version end of life | Env pin + a calendar entry |

**Deferred owner decision:** the custom `cdn.ecms.tadreb.live`. DNS is on Cloudflare, so the DO CDN needs an uploaded certificate with manual renewal.

## Verification
- **Unit:** the template set (parameter rules, mapping per kind, Arabic texts), status ranking, window choice, OTP routing + budget exemption, `mediaHref` and og:image, `sanitizeParam`.
- **Integration (fake Meta + fake S3, fresh DBs):**
  - settings: test-then-seal (wrong scopes, phone not in the WABA, 503 without `ECMS_SECRET_KEY`);
  - webhook: handshake, signed / forged / other-center / replayed;
  - processing: inbound of every type, media cap + sniffing, out-of-order statuses;
  - outbox: lost response → `in_doubt` → reconciled with no second call;
  - failures: 131047 → template; 401 → pause → link modes;
  - automatic-send re-checks, the daily cap;
  - OTP: center route, center cap, fallback to the fake Odoo with the same code, no code stored;
  - access: read_only / billing_only, teachers 403 everywhere and no chat SSE frames;
  - retention removes objects;
  - storage: local/spaces parity, migrate copy / verify / prune / pull, site render with a CDN base.
- **Gates:** typechecks; full vitest 0 failed (`--maxWorkers=6`); `npm run migrate` from production's 0014/0007 + a rerun no-op; production ng build (the initial bundle grows only a few kB; chat and settings are lazy); e2e core + portal + front door (`center_site`) with the fake CDN and fake Meta; screenshots at 390 / 1440 with 0 console errors.
- **Production:** `media-setup.sh` probes; after the flip, a browser check that images come from the CDN under the real CSP; then the demo pilot checklist with a real Meta number, end to end.
