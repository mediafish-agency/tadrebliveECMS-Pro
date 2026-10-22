# ECMS Pro Phase 9: «التعلّم», a built-in LMS for every center

> Status: **plan, awaiting the owner's approval** (written 2026-10-20 from int 477b0bc, aligned with
> `docs/PHASE8-APPS-PLAN.md` as merged in int 0d3dfae). The build starts **after cart payments go live**
> (`docs/CART-PAYMENTS-PLAN.md`); its order relative to Phase 8 is the owner's call (§14). Step 0 re-checks every fact
> below against the HEAD of that day.
>
> Every Phase 9 work package builds against this file. Where this file and the code disagree, verify against the code and
> record the decision in `docs/CONTRACTS.md` «Phase 9».
>
> **Step 0 done (p9-0, 2026-10-21; the owner chose to build P1 first, Phase 8 later):** the contract is
> `docs/CONTRACTS.md` «Phase 9 — step 0» — it wins over this file where they differ (its «Deviations» list every change).
> The migrations are **tenant 0017 and platform 0015** (Phase 8, not built, takes the next free numbers); the pinned
> versions are TipTap 3.31.4, ngx-tiptap 15.0.0, KaTeX 0.19.0, MathLive 0.111.0, ngx-image-cropper 9.1.7 (each ≥ 2 weeks
> old on 2026-10-21); the spikes S1 and S2 passed, S3 and S4 are deferred to P2.
>
> **Phase 9b step 0 done (p9b-0, 2026-10-22: P2, P3's buildable part, lessons from any video platform):** the contract is
> `docs/CONTRACTS.md` «Phase 9b — step 0» — it wins over this file where they differ (its «Deviations»). The migrations
> are **tenant 0019 and platform 0017** (Phase 8 holds 0018 / 0016); a new lesson kind `embed` (any platform, parsed
> to a canonical privacy-friendly embed URL; YouTube stays its own kind); the P3 question types are in shared and the
> database; L-M and L-DRM are seams only; L-DK moved to «later, with the apps»; S3, S4 and the RTL spike ran («S»).

## The owner's request (2026-10-20)

- A full LMS for each center, through the center's website: staff run it from the center's back office, and students
  learn on the website and in the app.
- Videos are uploaded or embedded. Each center has a storage limit, set per plan and per center from
  `admin.ecms.tadreb.live`. Media live on DigitalOcean Spaces.
- A question bank and quizzes: multiple choice with images, math, physics and chemistry equations, diagrams, and a
  rich-text editor.
- A professional LMS.
- Video protection against screen recording: our own layers, plus applying for the free hardware DRM agreements.

## Owner decisions (binding, 2026-10-20)

1. **Video protection.**
   - Our own layers:
     - AES-128 HLS;
     - short-lived key access per playback session;
     - key rotation and fetch-velocity checks;
     - one playback at a time per student;
     - a device limit;
     - a moving watermark;
     - a per-lesson «في التطبيق فقط» (app-only) mode that blocks OS screen capture through the Phase 8 seams: Android
       `FLAG_SECURE`, iOS detect-and-cover, Windows `contentProtected`.
   - **Apply now for the free hardware DRM agreements** (Google Widevine, Microsoft PlayReady, Apple FairPlay; Apple may
     refuse a SaaS platform). Keep a documented upgrade path (CMAF `cbcs` with Shaka Packager and raw keys, Shaka Player
     / EME), keeping the watermark and the limits.
   - **Be honest, in this file and in every owner-facing text, about what cannot be stopped on the web** (§6.7, §6.8).
2. **Transcoding runs on the ECMS app server `162.243.84.124`** (the owner's correction of 2026-10-20: **not** the shared
   database server, which stays untouched as always).
   - Checked read-only on 2026-10-20: 2 CPUs, 1962 MB RAM (~1.4 GB available), load 0.1–0.24, 27 GB free disk, no
     ffmpeg. It already runs ecms-api (RSS ~180 MB, `MemoryMax=650M`), ecms-site (~118 MB) and Caddy (~59 MB).
   - A pluggable worker service, **`ecms-transcode`**, with strict guard rails so the API and the sites never suffer:
     - systemd `CPUQuota=100%` (one of the two cores), `Nice=19`, `IOSchedulingClass=idle`, `MemoryMax≈700M` (an OOM
       kills only the worker);
     - renditions encoded **sequentially** (one ffmpeg at a time, `-threads` 1–2, `-preset veryfast`) and one job at a
       time;
     - a free-disk floor (keep ≥ 8 GB free; queue or refuse otherwise) and a maximum source size; the temp directory
       cleaned on every exit;
     - auto-pause when load1 > 1.5 or when the API's p95 latency or memory pressure rises;
     - an optional off-peak window (full speed 23:00–08:00 Cairo, throttled by day);
     - `scripts/deploy.sh` pauses the worker during deploys;
     - nothing is built on the VPS; ffmpeg comes from the OS packages, installed with the owner's approval.
   - Estimate: a 60-minute lecture takes **≈ 2.5–4 h** at 720/480/360.
   - The same worker code can move to a droplet, or stay on the VPS after its upgrade.
   - **Strong recommendation (owner item):** the pending VPS RAM upgrade to 4 GB before video uploads at scale.
3. **Math.** v1 writes formulas left to right in Latin and Greek letters with KaTeX + mhchem. Arabic right-to-left
   notation is a later spike.
4. **Learners sign in themselves**, with their own mobile number or a center-issued student code. Guardians keep the
   portal to follow progress and results.

**Standing rules.** Egyptian MSA for every Arabic string (`docs/ARABIC-STYLE.md`). A backup before every deploy;
`scripts/deploy.sh` only; never build on the VPS; never restart or touch the shared DB server (`159.89.183.70`). The
established process: a step-0 contract, parallel work packages with exclusive file ownership, integration, QA and an
adversarial review, then a staged rollout. Every claim in the product and its marketing is true to the code.

---

## 0. Facts that shape the design (verified in the code, 2026-10-20)

**Naming and coexistence**

- **F1. `lms` is taken.** It names the external tadreb.live LMS integration: the perms `lms:manage` / `lms:sync`
  (`packages/shared/src/perms.ts`, refused to teacher-limited users), the API module `modules/lms/**`, the tenant tables
  `lms_*` (0006, 0007), the routes `API.lms.*`, the portal section `lms` («المنصة التعليمية») and the word «الدورة» for
  an external course. On the center site, `/courses/<slug>` is a **group** (`group_public`). → The native LMS uses the
  namespace **`learning`**: perms `learning:*`, staff routes `/learning/*`, API `/api/learning/*`, tables `lrn_*`, site
  path `/learn`. Its Arabic words are «التعلّم», «المقرر» (course), «الوحدة», «الدرس», «بنك الأسئلة», «الاختبار
  الإلكتروني» (quiz) and «المحاولة». «الدورة» and «الاختبارات» keep their current meanings.
- **F2. The external LMS keeps working unchanged.** Its subscription worker, its queue and the portal's «المنصة
  التعليمية» tab stay. The native LMS shares no table with it and has no sync worker: access is computed live in SQL
  (§3).

**The portal (the learner area's home)**

- **F3. The portal is a read-only, phone-based web app.**
  - Identity = one verified E.164 mobile per center (`portal_identities.phone_e164 NOT NULL UNIQUE`, 0014).
  - Access is resolved live on every call (`portal/data/access.service.ts`): `guardian_phone` (while
    `allow_guardians`), `students.phone` (while `allow_students`, **default OFF**) and `portal_contacts`, minus
    `portal_blocks`, within `allowed_statuses`.
  - `PortalAuthGuard` checks the token (audience `p:<tenantId>`), the identity, its `token_version`, the live refresh
    family, at least one linked student, and the privacy notice (`PORTAL_PRIVACY_NOTICE.version` = 2).
  - The portal is open only when the platform setting `portal` lists the center, the owner accepted the processor
    notice, and the center switched it on.
- **F4. The center site cannot host the learner area.** ecms-site reads only the platform DB through `ecms_site_ro`
  (`site_publications.payload`, CHECK ≤ 512 KB, `CENTER_SITE_LIMITS.payloadMaxBytes`) and has no sessions. → The learner
  area lives in the portal SPA; the site carries only the public catalog.
- **F5. The portal SPA has a hard boundary.** `apps/web/src/app/portal-boundary.spec.ts` bans imports of `engine/**`,
  `core/{layout,auth,notifications,api,prefs}/**`, any other `features/**` and `shared/site-editor/**` from
  `features/portal/**`. → Learner code goes under `features/portal/learn/**`; code shared with staff goes under new
  `shared/learning-content/**` (allowed), never `shared/site-editor/**`.
- **F6. Learner writes collide with the access guard.** `SubscriptionAccessGuard` answers 402 `subscription_read_only`
  to every untagged write while a center is `read_only` (`auth/decorators.ts`). Learner writes (progress, attempts,
  playback) need an explicit tag (D17).
- **F7. Rate limits are per host + IP** (`EcmsThrottlerGuard`, 300/min). A classroom behind one NAT watching videos would
  hit it: playback endpoints need their own per-session limits (§12).

**Storage, media and limits**

- **F8. The API cannot carry video.**
  - Caddy caps `/api/*` bodies at 12 MB; the JSON parser at 1 MB.
  - `ObjectStore.put` takes a whole `Buffer`.
  - `spaces-store.ts` (aws4fetch, SigV4) has no presign, no multipart, no Range.
  - The API's heap is 1 GB on paper (`--max-old-space-size=1024`), but the installed unit is `MemoryMax=650M` until the
    resize (`docs/OPS.md` §8).
  - → Uploads go straight to Spaces with presigned URLs; playback never passes through the API except playlists and keys.
- **F9. The media bucket is the backups' bucket.** `MEDIA_S3_BUCKET` is the encrypted backups' bucket with media under
  `MEDIA_S3_PREFIX=ecms/media` (`docs/OPS.md` §12.4): public files under `files/`, private ones under `private/`,
  served through `MEDIA_CDN_BASE`. → A dedicated learning bucket (D8).
- **F10. Only site media has a quota, and nothing writes `tenants.limits`.**
  - `cms/center/media.service.ts` `quotaLimits()` reads `tenants.limits.siteMediaBytes` / `siteMediaCount` (default
    300 MB / 300) and counts usage under an advisory lock.
  - `plans.limits` is "stored, never enforced" (`db/platform.schema.ts`).
  - The comment in `center-blocks.ts` (`mediaQuotaBytes`) says "unless plans.limits says otherwise", but the code reads
    `tenants.limits` only.
  - → A limits resolver (§2.5).
- **F11. The text editors are Markdown only.** `site-kit/richtext.ts` (markdown-it, `html:false`),
  `shared/site-editor/markdown-editor.ts` (a textarea and a toolbar), `markdown-lite.ts`. There is no KaTeX, no
  MathJax, no sanitizer. → A structured JSON document for learning content (§7), never HTML.
- **F12. Secrets at rest** use `core/crypto/secret-box.ts`: AES-256-GCM with an AAD, `ECMS_SECRET_KEY`, rotation through
  `ECMS_SECRET_KEYS_OLD` and a reseal CLI. Video content keys reuse it.

**Data that access rules read**

- **F13.** `enrollments (student_id, group_id, state, start_date, end_date)`, index `enrollments_student_idx`.
  `groups (teacher_id, subject_id, grade_id)`. The "same lesson in another group" family is (teacher, subject, grade)
  (0004 `ecms_covered_by`).
- **F14.** `installments (kind ∈ registration|monthly|session|installment|full|extra|opening, period_month, group_id,
  state, residual)`. "Settled" in the LMS reconcile is `kind='monthly' AND state IN ('open','paid') AND residual <= 0`
  (`modules/lms/lms-reconcile.ts`). Index `installments_student_state_due_idx`.
- **F15.** `exams (group_id, title, exam_date, max_score, series_key, published_at)` and `exam_results (exam_id,
  student_id, score, absent)`, unique per (exam, student) (0010). Publishing an exam feeds the portal results and the
  WhatsApp result messages.
- **F16.** `students.code` is unique (`students_code_unique`) and short (e.g. `ST00012`), so it is guessable.

**Permissions, jobs, connections**

- **F17. Permissions.** `SPECIAL_PERMS` + `canX()` helpers; `teacherScope()` (`modules/billing/access.ts`) gives a
  teacher-limited user's `teacher_id`. Tenant migrations append new perms to the system roles (0013–0015 pattern) and
  `SEEDED_ROLES` mirrors them.
- **F18. Jobs run in-process.** The daily pass `registerDailyCenterHook` (portal, WhatsApp retention). DB connections:
  `ecms_app` may open 120 on the shared server; `TENANT_POOL_MAX` = 3 per center, `TENANT_POOLS_MAX` = 30,
  `PLATFORM_POOL_MAX` = 5. The API is **one** Node process.
- **F19. Migrations.** Tenant migrations end at 0016, platform at 0014 (0012 cart payments, 0013 invoice_close_missing,
  0014 owner_password_reset). Phase 8 is not built (the owner built Phase 9 P1 first, 2026-10-21). → Phase 9 is **tenant
  `0017_learning.sql` and platform `0015_learning.sql`** (fixed at step 0); Phase 8 takes the next free numbers.
- **F20. CSP.**
  - The SPA (`deploy/caddy/common.caddy`) sends `default-src 'self'; img-src 'self' data: blob: <media CDN>; media-src
    'self' blob: <media CDN>; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self';
    frame-ancestors 'none'` on every SPA page, the portal included. There is no `frame-src` or `worker-src`, so both
    fall back to `'self'`.
  - The sites (`site-kit/csp.ts`) send `style-src 'self' 'unsafe-inline'`, `font-src 'self'`, and widen per page
    (`videoFile`, `youtube`).
- **F21. Logs.** `core/http/request-log.ts` scrubs secret path segments and `t=` parameters. The API has no latency
  metric today.

**Phase 8 seams this plan uses** (`PHASE8-APPS-PLAN.md` §4.18, §5.6, §2.1–2.4)

- **F22.** The app is bundled Ionic + Angular, never a remote web wrapper. Portal tokens in the app use audience
  `m:p:<id>` bound to a live `portal_devices` row. `packages/client` holds Taiga-free services shared by the web and the
  app.
- **F23.** The local Capacitor plugin `@ecms/capacitor-capture-guard`: `setSecure` (Android `FLAG_SECURE`, ref-counted),
  `getState`, and the `captureChanged` and `screenshotTaken` events (iOS `isCaptured`, Android 14/15 callbacks).
- **F24.** The desktop shell gives remote pages **no IPC**. It protects a pop-up window whose path matches
  `PROTECTED_PATH_PREFIXES` (`src/protect.rs`, empty in Phase 8) with `content_protected(true)`. ` cp/1` in its user
  agent is a UX hint, **never a trust signal**.
- **F25.** The app's `learn` tab is gated by a boot flag that Phase 8 wrote as `boot.lms?.app`. → This plan asks Phase 8's
  step 0 to name it `boot.learning` (D24).

---

## 1. Context and decisions

```
                         ┌────────────────────────── center host <slug>.ecms.tadreb.live ──────────────────────────┐
 staff (web, /learning)  │  SPA staff shell ─► /api/learning/*  (authoring, bank, quizzes, uploads, analytics)       │
 learner (web)           │  SPA /portal/learn/** ─► /api/portal/student/:id/learn/*  + /api/portal/learn/play/*      │
 guardian (web)          │  SPA /portal/s/:id?tab=learning ─► /api/portal/student/:id/learn/summary                 │
 visitor                 │  ecms-site /learn, /learn/<slug>  (from the published snapshot only)                      │
                         └──────────────────────────────────────────────────────────────────────────────────────────┘
 learner (app, P3)  Ionic app features/learn ─► the same portal APIs with m:p: tokens; capture-guard; protected window (desktop)

 ecms-api ──(presigned PUT / multipart)──► browser uploads ──► Spaces «learning» bucket  src/…  (private)
     │  jobs (platform learning_jobs)                                    lrn/v/<128-bit>/…  (public-read, encrypted, CDN)
     ▼
 ecms-transcode (systemd, same VPS; later a droplet) ── HTTPS + worker token ──► /api/worker/v1/* (console host)
     presigned GET src ► ffprobe ► ffmpeg rendition by rendition ► AES-128 per 60-s group ► presigned PUT segments
     keys ──► API (sealed with the KEK in the tenant DB, never in Spaces)
 player: hls.js in our component ─► playlists + keys from the API (per session) · segments from the CDN · watermark
```

| # | Decision | Why |
|---|---|---|
| D1 | **Namespace `learning`**: perms `learning:manage`, `learning:teach` (teacher-scoped), `quiz:grade`; staff `/learning/*`; tables `lrn_*`; site `/learn` | F1 |
| D2 | **The learner area is in the portal SPA** (`/portal/learn/**`), its API under `/api/portal/student/:id/learn/*`, its playback under `/api/portal/learn/play/*` | F3, F4: sessions, the notice, devices and retention already exist there |
| D3 | **«التعلّم» needs the portal open** (available + switched on) **and** the platform setting `learning` listing the center **and** the owner's acceptance of the **learning processor addendum** **and** `lrn_settings.enabled` | One door, one kill switch per level; the notices are learning addenda, not a global v3 (§10.1) |
| D4 | **Students sign in themselves** two ways: (a) **their own mobile** through the existing OTP, as a *learning-scoped* link even while `allow_students` is off; (b) a **center-issued code + PIN**, stored as a new `kind='code'` portal identity (§2.2) | The owner's decision 4. A scoped link keeps `allow_students`' meaning ("see the whole portal"); a code identity reuses sessions, devices, the notice, retention and Phase 8's mobile plumbing instead of a second login system |
| D5 | **Two scopes per link: `follow` and `study`.** Guardians and contacts *follow* (progress and results, read-only). Students *study* (own phone or code). A guardian studies for a child only when the center turns on `guardians_can_study` (default OFF, for one-phone families) | Owner decision 4; playback limits are per student |
| D6 | **Access is computed live** by `ecms_course_access(student)` over rules: group, group family, grade, paid month, full course, all students, manual grant (§3) | No sync worker, no stale rows; F13, F14 |
| D7 | **Content is versioned ProseMirror JSON** validated by zod (`schemaVersion`), never HTML or Markdown. One renderer per surface: server (site-kit escaping template + KaTeX `renderToString`), SPA (component tree + `katex.render`) | F11; no sanitizer needed when nothing is HTML |
| D8 | **A dedicated Spaces bucket for learning** (`LEARN_S3_*`, its own CDN endpoint), same account, same region | F9: no public-read objects or browser CORS beside the backups; its own lifecycle rules; the Spaces subscription covers every bucket of the account at no extra cost |
| D9 | **Uploads are presigned** (single PUT ≤ 64 MiB, else multipart with 16 MiB parts) straight to the private `src/` prefix; the API **verifies with `ListParts` / `HEAD` + a ranged sniff**, never trusting the browser | F8 |
| D10 | **Quotas are reserved under an advisory lock** at upload start (`used + reserved + declared ≤ limit`), settled at completion, released when an upload is abandoned | The site-media pattern (F10), extended to bytes not yet uploaded |
| D11 | **A limits resolver**: `tenants.limits[k] ?? plan.limits[k] ?? LIMIT_DEFAULTS[k]` for whitelisted keys only, with a console editor for plans and centers (audited) | F10 |
| D12 | **Video = CMAF fMP4 segments, encrypted whole-segment with HLS `AES-128`**, 6-s segments, 2-s GOP, a new key every 10 segments (60 s) shared by all renditions; **playlists are generated per session by the API**; segments are public-read at **unguessable 128-bit CDN paths** | fMP4 needs no transmuxing in hls.js and is the CMAF base of the DRM path; the CDN cannot do token auth (and presigned URLs bypass its cache), so the secret is the key, not the segment |
| D13 | **The worker holds no Spaces credentials, no DB credentials and no KEK.** It gets presigned GET / PUT URLs from the API and sends the content keys it generated to the API | Least privilege: a compromised worker leaks only the job in hand |
| D14 | **The worker is its own package** (`apps/transcode`, zero runtime dependencies), deployed by its own script, versioned by its protocol (`/api/worker/v1`) | App deploys never restart a 3-hour encode; the same code moves to a droplet |
| D15 | **The job queue is a platform table** (`learning_jobs`) | The worker claims across centers in one indexed query instead of opening every tenant pool |
| D16 | **The player is hls.js** (Apache-2.0) behind our own component, with `workerPath` self-hosted (no `blob:` worker), plus native HLS on iPhones without MSE; the player core lives in `packages/client/learn` when Phase 8 has created it | One engine for web and app; the DRM upgrade swaps the engine behind the same component |
| D17 | **Learner writes are `@AllowReadOnly`** (progress, attempts, playback): a `read_only` center's students keep learning; a `billing_only` center's portal is closed anyway. Staff writes stay untagged (402 in `read_only`), so uploads and new content wait for the subscription | The portal's own rule (`docs/PORTAL.md` header): `read_only` keeps the portal open |
| D18 | **Playback state is in memory** (one API process, F18), mirrored to `lrn_play_sessions` at start, end and every 60 s; **progress is coalesced** and flushed per center every 30 s | No DB write per heartbeat |
| D19 | **Answer keys never leave the server before submission**, enforced by whitelisted DTOs and a `forbiddenLearnKeys()` walker in every learner spec | The portal's `forbiddenPortalKeys` pattern |
| D20 | **Quiz results flow into «الاختبارات»** through a link table (`lrn_exam_links`), never a change to `exams`; publishing stays a staff action there, so the portal results and WhatsApp work unchanged | F15, expand-only |
| D21 | **Math v1 is LTR**: KaTeX 0.19.0 + mhchem, a fixed macro set, MathLive 0.111.0 for input, bilingual template palettes; each formula is an LTR island (`dir="ltr"`, `unicode-bidi: isolate`) in Arabic text | Owner decision 3 |
| D22 | **Editor: TipTap 3 (3.31.4) + ngx-tiptap 15.0.0** with our own `inlineMath`, `blockMath`, `chem`, `image`, and later `diagram` and `molecule` nodes; staff chunk only | MIT, JSON output, Angular node views; rejected options in §7.1 |
| D23 | **App-only lessons are served only to Phase 8 app sessions** (`m:p:` token + live `portal_devices` row), and the key answer is later wrapped to a device key (P3). On desktop, app-only waits for a shell proof (§6.6); until then it is offered on Android and iOS only | F22–F24: a user-agent hint is not a trust signal |
| D24 | **Phase 8 alignment requests** (none blocks Phase 8): rename the boot flag `boot.lms` → `boot.learning`; set `PROTECTED_PATH_PREFIXES = ['/portal/learn/play/']`; mobile CSP `connect-src` / `media-src` + the learning CDN origin; `POST /api/portal/auth/mobile/code` reusing A2's plumbing; a desktop «دخول الطلاب» entry; the joint desktop-proof spike (P3) | F22–F25 |
| D25 | **Everything ships OFF.** The platform setting `learning` defaults to no center; `learning.video` to no center; the worker unit is installed only with the owner's approval | The portal / WhatsApp pattern |

**Changes from the explorations, and why.**
- The migrations are tenant 0017 and platform 0015 (fixed at step 0: Phase 8 is not built, so Phase 9 takes the next
  free numbers; F19).
- The worker is on the app VPS, not the DB server: the owner's correction.
- The worker gets presigned URLs instead of Spaces keys (D13).
- A dedicated bucket instead of the shared backups bucket (D8).
- fMP4 instead of MPEG-TS segments (D12).
- Code sign-in reuses `portal_identities` instead of a separate credential system (D4).
- The jobs table is on the platform DB (D15).
- The notices are learning addenda, not a global v3 of the portal notices (§10.1).

---

## 2. Data model

### 2.1 Tenant migration `apps/api/drizzle/tenant/0017_learning.sql` (number fixed at step 0)

Rules for the whole file:
- **Expand-only**: new tables, new columns that are nullable or carry a constant default, and widened checks. The
  previous release never reads a `lrn_*` table, so a rollback is the symlink switch.
- **Idempotent**: `IF NOT EXISTS` everywhere, constraints checked first, perms appended only when missing.
- **The NOWAIT preamble** (0014 pattern): the new foreign keys reference `students`, `groups`, `teachers`, `subjects`,
  `grades`, `users`, `exams` and `portal_identities`. Their `SHARE ROW EXCLUSIVE` locks are taken **together** first,
  with `NOWAIT`, retried every 50 ms for 60 s, then waited for (the 0010 lesson: never hold one while waiting for
  another).
- Timestamps are `timestamptz`; bilingual texts are `jsonb {ar, en}` (`L`); ids are `integer` identity unless noted.
- Every table has `created_at`; editable ones also have `updated_at`, `created_by` and `updated_by` (users, SET NULL).

**Settings**

| Table | Key columns | Constraints and notes |
|---|---|---|
| `lrn_settings` (singleton `id=1`, inserted here) | `enabled bool=false`; `student_sign_in text='phone_code'`; `guardians_can_study bool=false`; `allowed_statuses text[]='{active}'`; `device_limit smallint=2`; `concurrent_streams smallint=1`; `watermark jsonb` (`{fields:['first_name','code','session','time'], opacity:0.18}`); `keep_source_days smallint=30`; `native_hls bool=true`; `results_to_exams bool=true`; `completion_pct smallint=90`; `processor_notice_version int`, `processor_notice_accepted_at`, `processor_notice_accepted_by` (the learning processor addendum, §10.1); `updated_at`, `updated_by` | `student_sign_in in ('off','phone','code','phone_code')`; `device_limit between 1 and 5`; `concurrent_streams between 1 and 2`; `keep_source_days between 0 and 365`; `completion_pct between 50 and 100`; `allowed_statuses <@ {active,suspended,graduated,withdrawn}` and not empty; `lrn_settings_notice_chk`: `not enabled or processor_notice_version is not null` (the 0014 pattern). The service also refuses enabling while the portal is closed (D3) |

**Courses and lessons**

| Table | Key columns | Constraints and notes |
|---|---|---|
| `lrn_courses` | `slug text`; `title L`; `summary L` (≤ 300 chars each); `description jsonb` (content doc, §7.2, ≤ 32 KB); `cover_media_id → lrn_media SET NULL`; `teacher_id → teachers RESTRICT` (null = a center-wide course, editable with `manage` only); `subject_id`, `grade_id` (nullable FKs); `status text='draft'`; `visibility text='public'`; `settings jsonb` (`{sequential:false, completionPct:null}`); `sort int`; `published_at`; `row_version int=1` | `slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'` and ≤ 60 (the site's `CENTER_SLUG_RE`), unique; `status in ('draft','published','archived')`; `visibility in ('public','portal','hidden')` (`public` = also in the site catalog). Indexes `(teacher_id)`, `(status, sort)` |
| `lrn_units` | `course_id → lrn_courses CASCADE`; `title L`; `sort int`; `release jsonb` (§3.4) | index `(course_id, sort)` |
| `lrn_lessons` | `course_id → lrn_courses CASCADE` (denormalized for the scope checks); `unit_id → lrn_units CASCADE`; `kind text`; `title L`; `body jsonb` (content doc ≤ 64 KB: a text lesson's body or a video lesson's notes); `media_id → lrn_media RESTRICT`; `youtube_id text`; `quiz_id → lrn_quizzes RESTRICT`; `duration_sec int`; `free_preview bool=false`; `protection text='standard'`; `allow_download bool=false` (PDF); `max_views smallint`; `release jsonb`; `lesson_no smallint`; `status text='draft'`; `sort int`; `row_version int=1` | `kind in ('video','youtube','text','pdf','quiz')`; per-kind checks: `video`/`pdf` ⇒ `media_id` not null, `youtube` ⇒ `youtube_id ~ '^[A-Za-z0-9_-]{11}$'`, `quiz` ⇒ `quiz_id` not null; `protection in ('standard','app_only')`; `free_preview` ⇒ `kind in ('youtube','text')` (protected videos and PDFs are never public); `max_views between 1 and 50`; `lesson_no > 0`. Indexes `(unit_id, sort)`, `(course_id)`, `(media_id)` |

**Files and video**

| Table | Key columns | Constraints and notes |
|---|---|---|
| `lrn_media` | `kind text` (`video`, `pdf`, `image`); `status text`; `title text`; `mime text`; `owner_teacher_id → teachers SET NULL`; **source:** `src_key text`, `src_bytes bigint`, `src_sha256 text`, `upload_id text` (S3 multipart), `upload_expires_at`, `src_delete_after`; **quota:** `reserved_bytes bigint=0`, `stored_bytes bigint=0`; **video:** `duration_ms int`, `width int`, `height int`, `cdn_prefix text` (`lrn/v/<32 hex>/a<n>`), `manifest jsonb` (§5.4), `key_groups int`, `attempt smallint=0`, `poster_path text`, `failure text`; **image:** `sha256 text`, `variants jsonb`; `ready_at`, `deleted_at` | `kind in ('video','pdf','image')`; `status in ('uploading','uploaded','queued','processing','ready','failed','deleted')`; `failure` from a fixed list (§5.5); `stored_bytes >= 0`, `reserved_bytes >= 0`; unique `(cdn_prefix)`; unique `(sha256) where kind='image' and deleted_at is null` (content-addressed like `site_media`). Indexes `(status)`, `(kind, deleted_at)` |
| `lrn_media_keys` | `media_id → lrn_media CASCADE`; `attempt smallint`; `group_no int`; `key_sealed text`; PK `(media_id, attempt, group_no)` | `key_sealed` = SecretBox `v1.<kid>.…` with AAD `ecms:lrn-key:{dbName}:{mediaId}:{attempt}:{group}`. **Never in a DTO, a log or an export** (log-scrub spec) |

**Access**

| Table | Key columns | Constraints and notes |
|---|---|---|
| `lrn_access_rules` | `course_id → lrn_courses CASCADE`; `unit_id → lrn_units CASCADE` (null = the whole course); `kind text`; `scope text`; `group_id → groups CASCADE`; `teacher_id`, `subject_id`, `grade_id`; `period_month date`; `starts_on date`, `ends_on date`; `active bool=true` | `kind in ('all_students','group','group_family','grade','paid_month','paid_full')`; `scope in ('group','family','grade')` for the paid kinds, null otherwise; per-kind column checks (§3.1); `period_month = date_trunc('month', period_month)`; `ends_on >= starts_on`. Indexes `(course_id)`, `(group_id)`, `(kind)` |
| `lrn_grants` | `student_id → students CASCADE`; `course_id → lrn_courses CASCADE`; `unit_id → lrn_units CASCADE`; `starts_on date=current_date`; `ends_on date`; `reason text` (≤ 200); `granted_by`; `revoked_at`, `revoked_by` | index `(student_id) where revoked_at is null` |

**Progress and playback**

| Table | Key columns | Constraints and notes |
|---|---|---|
| `lrn_progress` | PK `(student_id, lesson_id)`; `course_id` (denormalized); `status text`; `position_sec int`; `watched int4multirange`; `watched_sec int`; `views numeric(5,2)=0`; `first_at`, `last_at`, `completed_at` | `status in ('started','completed')`; FKs CASCADE; index `(course_id, student_id)`. `watched` holds the seconds watched as ranges: a flush merges with `watched + excluded.watched` (multirange union, PostgreSQL 14+) |
| `lrn_devices` | `student_id → students CASCADE`; `kind text` (`web`/`app`); `ref_hash text` (sha256 of the portal refresh family id, or of Phase 8's `portal_devices.public_id`); `label text`; `first_seen`, `last_seen`; `released_at`, `released_by` | unique `(student_id, kind, ref_hash)`; index `(student_id) where released_at is null` |
| `lrn_play_sessions` | `id uuid` PK; `student_id`; `identity_id → portal_identities SET NULL`; `staff_user_id` (a staff preview); `lesson_id`, `media_id`; `device_id → lrn_devices SET NULL`; `client text`; `started_at`, `last_beat_at`, `ended_at`; `end_reason text`; `ip_hash text`, `ua_hash text`; `key_groups_fetched int=0`; `flags jsonb='{}'`; `wm_code text` (the 6-character code the watermark shows) | `client in ('mse','native','app_android','app_ios','app_desktop','staff')`; `end_reason in ('ended','taken_over','revoked','expired','tamper','velocity','device','limit')`; index `(student_id, started_at desc)`, `(wm_code)` |
| `lrn_security_events` | `id bigint`; `student_id`; `session_id uuid`; `kind text`; `detail jsonb` (ids and counts only, ≤ 1 KB); `at` | `kind in ('takeover','velocity','tamper','device_limit','devtools','capture_detected','screenshot','key_budget','rip_suspect')`; index `(at desc)`, `(student_id, at desc)` |
| `lrn_student_pins` | `student_id` PK → students CASCADE; `pin_hash text` (scrypt, `auth/password.ts`); `status text='active'`; `issued_by`, `issued_at`, `last_used_at`; `failed_count smallint=0`, `locked_until` | `status in ('active','disabled')` |

**Question bank and quizzes**

| Table | Key columns | Constraints and notes |
|---|---|---|
| `lrn_banks` | `title L`; `teacher_id → teachers SET NULL`; `subject_id`, `grade_id`; `shared bool=false` (other teachers may draw from it); `archived_at` | index `(teacher_id)` |
| `lrn_questions` | `bank_id → lrn_banks RESTRICT`; `current_version_id` (FK to `lrn_question_versions`, `DEFERRABLE INITIALLY DEFERRED`); `type text`; `grade_id`, `subject_id`; `unit_label text`, `lesson_label text` (≤ 120); `tags text[]` (≤ 20 × 40 chars); `difficulty smallint`; `status text='draft'`; `search_text text`; `teacher_id` (from the bank, for the record rule) | `type in ('mcq_single','mcq_multi','true_false')` in P1, widened later (P3: `numeric`, `short_text`, `cloze`, `matching`, `ordering`, `essay`); `difficulty between 1 and 5`; `status in ('draft','active','retired')`. Indexes `(bank_id, status)`, GIN `(tags)`, and `gin_trgm_ops` on `search_text` **only when pg_trgm exists** (the platform 0002 pattern) |
| `lrn_question_versions` | `question_id → lrn_questions CASCADE`; `version_no int`; `stem jsonb` (content doc ≤ 32 KB); `choices jsonb` (`[{id:'c1'…, doc, pinned}]` ≤ 10); `answer jsonb` (`{correct:['c2']}` / `{value:true}`); `explanation jsonb`; `points numeric(6,2)`; `scoring jsonb` (`{mode:'all_or_nothing'\|'proportional'}`); `hash text` (sha256 of canonical JSON) | unique `(question_id, version_no)`; `points > 0 and points <= 100`; **immutable**: trigger `lrn_qv_immutable` raises on any UPDATE. Choice ids are stable across versions (regrade depends on it) |
| `lrn_quizzes` | `course_id → lrn_courses SET NULL` (a quiz can stand alone); `teacher_id`; `title L`; `instructions jsonb`; `status text='draft'`; `settings jsonb` (§8.3); `publication_id` (the live one); `row_version int` | `status in ('draft','published','closed','archived')` |
| `lrn_quiz_items` | `quiz_id → lrn_quizzes CASCADE`; `sort int`; `kind text` (`question`/`pool`); `question_id → lrn_questions RESTRICT`; `pool jsonb` (`{bankIds, tags, difficulty, gradeId, subjectId, unitLabel, count}`); `points numeric(6,2)` (override) | per-kind checks; `pool.count between 1 and 100` |
| `lrn_quiz_publications` | `quiz_id → lrn_quizzes CASCADE`; `version_no int`; `items jsonb` (fixed items → question version ids; pools → the candidate version ids frozen at publish); `total_points numeric(7,2)`; `settings jsonb` (frozen); `published_at`, `published_by` | unique `(quiz_id, version_no)`; immutable (trigger) |
| `lrn_attempts` | `quiz_id`; `publication_id → lrn_quiz_publications RESTRICT`; `student_id → students RESTRICT`; `identity_id → portal_identities SET NULL`; `attempt_no smallint`; `seed int`; `layout jsonb` (`[{qv, perm:['c3','c1'…], points}]`); `cursor smallint` (one-per-page); `started_at`, `deadline_at`, `submitted_at`; `status text`; `score numeric(7,2)`, `max_score numeric(7,2)`; `needs_grading bool=false`; `flags jsonb='{}'`; `graded_by`, `graded_at`, `regraded_at` | `status in ('in_progress','submitted','auto_submitted','graded','void')`; unique `(quiz_id, student_id, attempt_no)`; partial unique `(quiz_id, student_id) where status='in_progress'`; index `(status, deadline_at) where status='in_progress'` (the sweeper) |
| `lrn_attempt_answers` | PK `(attempt_id, item_no)`; `qv_id`; `response jsonb` (≤ 4 KB); `saved_at`; `correct bool`; `score numeric(6,2)`; `manual_score numeric(6,2)`; `feedback text` | FK attempt CASCADE |
| `lrn_item_stats` | PK `(quiz_id, qv_id)`; `n int`; `p numeric`, `d numeric`, `rpb numeric`; `distractors jsonb`; `computed_at` | cache; recomputed on demand (§8.7) |
| `lrn_exam_links` | `quiz_id → lrn_quizzes CASCADE`; `exam_id → exams CASCADE` unique; `group_id`; `scale_to numeric(6,2)` | the only bridge to «الاختبارات» (D20) |

**Role data.** The system role `admin` («مدير المركز») gains `learning:manage`, `learning:teach` and `quiz:grade`;
`teacher` gains `learning:teach` and `quiz:grade`; `assistant` gains `quiz:grade`. Only missing perms are appended, and
only to system roles; `SEEDED_ROLES` mirrors it for new centers.

### 2.2 The portal identity changes (same migration)

`portal_identities` gains code identities (D4). Every change is expand-only:

```sql
ALTER TABLE portal_identities ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'phone';
ALTER TABLE portal_identities ADD COLUMN IF NOT EXISTS student_id integer REFERENCES students(id) ON DELETE CASCADE;
ALTER TABLE portal_identities ALTER COLUMN phone_e164 DROP NOT NULL;
-- the phone check is replaced (same name, checked first), then:
--   portal_identities_phone_chk : phone_e164 IS NULL OR phone_e164 ~ '^\+201[0125][0-9]{8}$'
--   portal_identities_kind_chk  : (kind = 'phone' AND phone_e164 IS NOT NULL AND student_id IS NULL)
--                              OR (kind = 'code'  AND phone_e164 IS NULL AND student_id IS NOT NULL)
CREATE UNIQUE INDEX IF NOT EXISTS portal_identities_code_student_uq ON portal_identities (student_id) WHERE kind = 'code';
-- the learning privacy addendum (§10.1), recorded like accepted_notice_version
ALTER TABLE portal_identities ADD COLUMN IF NOT EXISTS learning_notice_version integer;
ALTER TABLE portal_identities ADD COLUMN IF NOT EXISTS learning_notice_at timestamptz;
-- portal_auth_attempts_kind_chk widened with 'code_verify' (the code's HMAC goes in phone_hash, domain "code:")
```

**Rollback safety, checked by a rehearsal spec.** On a database that holds code identities, the previous release's
`PortalAuthGuard` resolves a null phone to no students (`PORTAL_PHONE_RE` fails) and answers 401 `portal_no_access`.
Nothing on its staff side lists identities by anything but a phone, and retention R23 handles the rows as it does
phone identities.

### 2.3 Platform migration `apps/api/drizzle/platform/0015_learning.sql` (number fixed at step 0)

| Table | Key columns | Constraints and notes |
|---|---|---|
| `learning_jobs` | `id bigint`; `tenant_id → tenants CASCADE`; `media_id int`; `kind text='transcode'`; `status text='queued'`; `priority smallint=0`; `attempt smallint=0`, `max_attempts smallint=3`; `not_before timestamptz=now()`; `lease_token uuid`, `lease_until`, `worker_id text`; `stage text`, `progress numeric(5,4)`; `src_bytes bigint`, `duration_ms int`, `ladder text[]`; `last_error text`; `created_at`, `updated_at`, `started_at`, `finished_at` | `kind in ('transcode','repackage_drm','purge')`; `status in ('queued','leased','done','failed','cancelled')`; partial unique `(tenant_id, media_id, kind) where status in ('queued','leased')`; index `(status, priority desc, not_before, id) where status='queued'` |
| `learning_usage_daily` | PK `(tenant_id, day)`; `storage_bytes bigint`; `egress_bytes bigint` (estimated, §12.4); `play_seconds bigint`; `sessions int`; `uploaded_bytes bigint`; `transcode_seconds int` | rollup for the console and the bandwidth limit |

`REVOKE ALL ON learning_jobs, learning_usage_daily FROM ecms_site_ro` (the 0005 pattern). No foreign key to tenant
databases: the API writes the tenant `lrn_media` row first and the job second, and a 10-minute sweep repairs a
half-done pair (§5.5).

### 2.4 Limits (`packages/shared/src/limits.ts`, new; no migration: `tenants.limits` and `plans.limits` are jsonb)

| Key | Unit | Default without a plan value | Enforced at |
|---|---|---|---|
| `siteMediaBytes`, `siteMediaCount` | bytes, items | 300 MiB, 300 (today's) | site media upload (unchanged; now through the resolver) |
| `learningStorageBytes` | bytes | 5 GiB | upload start (reservation), image upload, transcode completion (over-quota blocks new uploads only) |
| `learningBandwidthBytes` | bytes per Cairo month | 100 GiB | playback start (§6.4; the thresholds are §16 item 5) |
| `learningMaxSourceBytes` | bytes per upload | 4 GiB | upload start |
| `learningMaxVideoMinutes` | minutes per video | 180 | the worker's probe |
| `learningTranscodeMinutes` | source minutes per Cairo month | 1200 | job creation (the worker's capacity share, §5.10) |

- **`resolveLimit(tenant, key)`** = `tenants.limits[key] ?? activePlan(tenant).limits[key] ?? LIMIT_DEFAULTS[key]`. The
  active plan is `subscriptions.plan_id`.
- Values must be positive integers. Unknown keys are refused on write and ignored on read.
- A write bumps the tenant record cache (the resolver's `TenantRecord.limits`).
- The site-media path keeps its behaviour, and the misleading comment in `center-blocks.ts` is fixed.

### 2.5 Platform setting `learning` (`packages/shared/src/platform-settings.ts`)

```ts
LearningPlatformSettingsSchema = z.object({
  allCenters: z.boolean(), tenantIds: TenantIdList,          // «التعلّم» available (default: none)
  video: z.object({ allCenters: z.boolean(), tenantIds: TenantIdList }),   // protected video (default: none)
  worker: z.object({
    paused: z.boolean(),                                     // the console's pause (claims answer 204)
    offPeak: z.object({ from: HHMM, to: HHMM }),             // default 23:00 → 08:00 Africa/Cairo
    dayDuty: z.number().min(0).max(1),                       // share of time encoding outside off-peak (default 0.5)
    maxQueuedPerCenter: z.number().int().min(1).max(100),    // default 10
  }),
});
```

There is no platform migration: a missing row reads as the default (the `portal` / `whatsapp` pattern). Saving it
queues a site refresh for the centers whose availability changed (the `learn` catalog appears or disappears).

---

## 3. Access rules and the SQL function

### 3.1 Rule kinds

A student may **study** a course (or one unit of it) when any active rule matches, or a live grant exists. Rules on a
unit open that unit only; rules on the course open every unit.

| Kind | Arabic label | Columns | Matches when the student… |
|---|---|---|---|
| `all_students` | «كل طلاب المركز» | — | is in `lrn_settings.allowed_statuses` and not archived |
| `group` | «طلاب مجموعة» | `group_id` | has a live enrollment in the group (`state='active'`, today within `start_date`…`end_date`) |
| `group_family` | «كل مجموعات المدرس للمادة والصف» | `teacher_id`, `subject_id`, `grade_id` | has a live enrollment in any group of that teacher, subject and grade (F13) |
| `grade` | «الصف الدراسي» | `grade_id`, optional `subject_id` | has that grade; with a subject, also a live enrollment in a group of that subject |
| `paid_month` | «شهر مدفوع» | `period_month`, `scope` + the scope's columns | has a **settled** monthly installment of that month (F14) on a group in scope (a group-less plan uses the student's grade, as the LMS reconcile does) |
| `paid_full` | «الدورة كاملة مدفوعة» | `scope` + the scope's columns | has a settled `full` installment on a group in scope |
| grant (`lrn_grants`) | «إتاحة يدوية» | `student_id`, dates | always, inside its dates, until revoked |

Plus `starts_on` / `ends_on` on every rule. Typical setups:
- a monthly course: one unit per month, each with a `paid_month` rule;
- a revision course: `paid_full` on the revision groups;
- a free bank of videos: `all_students`.

**Teachers never see money (F17).** Only a user who passes `canSeeBalances` creates or edits the `paid_*` kinds. A
teacher-limited user sees those rules as «قاعدة إتاحة مالية» without amounts. In learner lists, the access source
appears to a teacher as «مسموح», never «شهر مدفوع».

### 3.2 `ecms_course_access(student, on)`

```sql
CREATE OR REPLACE FUNCTION ecms_course_access(p_student integer, p_on date DEFAULT (now() AT TIME ZONE 'Africa/Cairo')::date)
RETURNS TABLE (course_id integer, unit_id integer, source text, rule_id integer)
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  WITH cfg AS (SELECT allowed_statuses FROM lrn_settings WHERE id = 1),
  st AS (
    SELECT s.id, s.grade_id FROM students s, cfg
    WHERE s.id = p_student AND s.active AND s.status = ANY (cfg.allowed_statuses)
  ),
  enr AS (                                    -- enrollments_student_idx
    SELECT g.id AS group_id, g.teacher_id, g.subject_id, g.grade_id
    FROM st JOIN enrollments e ON e.student_id = st.id JOIN groups g ON g.id = e.group_id
    WHERE e.state = 'active' AND e.start_date <= p_on AND (e.end_date IS NULL OR e.end_date >= p_on)
  ),
  paid AS (                                   -- installments_student_state_due_idx; "settled" exactly as lms-reconcile
    SELECT i.kind, i.period_month, i.group_id, g.teacher_id, g.subject_id, COALESCE(g.grade_id, st.grade_id) AS grade_id
    FROM st JOIN installments i ON i.student_id = st.id LEFT JOIN groups g ON g.id = i.group_id
    WHERE i.kind IN ('monthly', 'full') AND i.state IN ('open', 'paid') AND i.residual <= 0
  )
  SELECT r.course_id, r.unit_id, r.kind, r.id
  FROM lrn_access_rules r JOIN lrn_courses c ON c.id = r.course_id AND c.status = 'published'
  WHERE r.active AND EXISTS (SELECT 1 FROM st)
    AND (r.starts_on IS NULL OR r.starts_on <= p_on) AND (r.ends_on IS NULL OR r.ends_on >= p_on)
    AND CASE r.kind
      WHEN 'all_students' THEN true
      WHEN 'group'        THEN EXISTS (SELECT 1 FROM enr WHERE enr.group_id = r.group_id)
      WHEN 'group_family' THEN EXISTS (SELECT 1 FROM enr WHERE (enr.teacher_id, enr.subject_id, enr.grade_id) = (r.teacher_id, r.subject_id, r.grade_id))
      WHEN 'grade'        THEN EXISTS (SELECT 1 FROM st WHERE st.grade_id = r.grade_id)
                               AND (r.subject_id IS NULL OR EXISTS (SELECT 1 FROM enr WHERE enr.subject_id = r.subject_id))
      WHEN 'paid_month'   THEN EXISTS (SELECT 1 FROM paid p WHERE p.kind = 'monthly' AND p.period_month = r.period_month AND
                               CASE r.scope WHEN 'group'  THEN p.group_id = r.group_id
                                            WHEN 'family' THEN (p.teacher_id, p.subject_id, p.grade_id) = (r.teacher_id, r.subject_id, r.grade_id)
                                            ELSE p.grade_id = r.grade_id AND (r.subject_id IS NULL OR p.subject_id = r.subject_id) END)
      WHEN 'paid_full'    THEN EXISTS (SELECT 1 FROM paid p WHERE p.kind = 'full' AND
                               CASE r.scope WHEN 'group'  THEN p.group_id = r.group_id
                                            WHEN 'family' THEN (p.teacher_id, p.subject_id, p.grade_id) = (r.teacher_id, r.subject_id, r.grade_id)
                                            ELSE p.grade_id = r.grade_id AND (r.subject_id IS NULL OR p.subject_id = r.subject_id) END)
      ELSE false END
  UNION ALL
  SELECT gr.course_id, gr.unit_id, 'grant', NULL
  FROM lrn_grants gr JOIN lrn_courses c ON c.id = gr.course_id AND c.status = 'published'
  WHERE gr.student_id = p_student AND gr.revoked_at IS NULL AND EXISTS (SELECT 1 FROM st)
    AND gr.starts_on <= p_on AND (gr.ends_on IS NULL OR gr.ends_on >= p_on)
$$;
```

- **Cost.** One student is bounded by their own enrollments and installments, both through existing indexes. The query
  plan is pinned by a spec, like the portal's resolver (`test/portal/data/perf`).
- **Callers.** The API calls it once per learner request that needs it, and **never caches it across requests**: a voided
  payment or a withdrawal takes effect on the next call. Inside one request, the result is memoized.
- **`ecms_course_learners(p_course integer, p_on date)`** is the set-based mirror: every student id with its sources,
  built by joining the rules to enrollments and installments by group, family and grade, plus grants. Staff lists and
  analytics use it, never the per-student function in a loop.

### 3.3 Who studies, who follows (the portal scopes)

`PortalAccessResolver.linksFor` returns `{studentId, via, scope}`, with `via` gaining `code`:

| Via | Comes from | `follow` (progress, results) | `study` (lessons, playback, quizzes) |
|---|---|---|---|
| `guardian` | `students.guardian_phone` (while `allow_guardians`) | yes | only with `guardians_can_study` |
| `contact` | `portal_contacts` | yes | only with `guardians_can_study` |
| `student` | `students.phone`, while `allow_students` **or** `lrn_settings.student_sign_in ∈ {phone, phone_code}` | **only while `allow_students`** | yes |
| `code` | a `kind='code'` identity's own `student_id`, while `student_sign_in ∈ {code, phone_code}` | no | yes |

- **`ctx().portal` keeps its meaning.** `studentIds` = the follow scope (every existing portal route is unchanged). It
  gains `learnerIds` = the study scope.
- **The guard** answers 401 `portal_no_access` only when **both** scopes are empty. So a learning-only identity passes,
  and the portal home sends it straight to `/portal/learn`.
- **The learner API** checks `learnerIds`. The guardian summary checks `studentIds`.
- `allowed_statuses` applies to every via; `portal_blocks` (keyed by phone) to every phone via. A code identity is
  stopped by disabling its PIN («إيقاف بيانات الدخول»), which also ends its sessions.

### 3.4 Lesson-level gates (in the service, after `ecms_course_access`)

| Gate | Rule | Answer |
|---|---|---|
| Published | course and lesson `published` | 404 `learn_not_found` |
| Release (`lrn_units.release` / `lrn_lessons.release`) | `{type:'now'}` · `{type:'date', at}` · `{type:'drip', days}` (N days after the student first opened the course: the earliest `lrn_progress.first_at` of its lessons, P2) · `{type:'session', lessonNo}` (once the student's group has held the session with that `lesson_no`, P2) | 423 `learn_lesson_locked {opensAt?}` |
| Sequential (`course.settings.sequential`) | the previous lesson completed | 423 `learn_lesson_locked {after}` |
| Free preview | any signed-in learner of the center (and the public site for `youtube` / `text`) | — |
| `max_views` (P2) | `lrn_progress.views < max_views` (views = watched seconds ÷ duration, counted per session) | 423 `learn_views_used` |
| `app_only` (P3) | the session is a Phase 8 app session (D23) | 409 `learn_app_only` |
| Center limits | bandwidth (§2.4) | 429 `learn_bandwidth_exceeded` or the capped ladder |

---

## 4. APIs

### 4.1 Conventions

- **Routes.** Every route is a constant in `packages/shared/src/routes.ts` (`API.learning.*`, `API.portal.learn.*`,
  `API.worker.*`, `API.platform.limits.*`).
- **DTOs and zod schemas** live in `packages/shared/src/learning/**`.
- **Errors** come from one bilingual table, `LEARNING_ERRORS` (§4.9), through `tableError`.
- **Gates.**
  - Staff routes use `@Can(...)` + `teacherScope()` and stay untagged (402 in `read_only`), except the reads tagged
    `@ReadOnlySafe`.
  - Learner routes use `@PortalApi()` + `@AllowReadOnly()` (D17).
  - Playlist and key routes use the new `@PortalPlay()` gate (§4.5).
  - Worker routes use `@PlatformApi() @Public() @WorkerApi()`.
  - Console routes use `@PlatformApi()` + platform perms.
- **The route inventory** (`test/auth/route-inventory.spec.ts`) learns the keys `ecms:learning`, `ecms:portal-play` and
  `ecms:worker`, and lists every route below.
- **Every learner answer is `no-store`** (`core/http/portal-headers.ts`) and passes `forbiddenPortalKeys()` and
  `forbiddenLearnKeys()` in its spec.
- **Throttles.** Playback and quiz-save routes use `@SkipThrottle()` on the per-IP bucket and get their own bucket keyed
  by session or attempt (F7, §12.3).
- **The portal access log** (`portal_access_log`, one row per data call today) gets one row per course view, lesson
  view, playback start, attempt start and submit, and summary view (route key `learn`). **Never** one per beat, key,
  playlist or autosave: that would be thousands of rows per lecture.

### 4.2 Staff authoring (`apps/api/src/learning/**`, center hosts)

`teach` = `learning:teach` scoped by `teacherScope()` to the user's own `teacher_id`. `manage` = `learning:manage`
(every course). A teacher-limited user never passes `manage`.

| Method and path | Perm | Body → answer |
|---|---|---|
| `GET/PUT /api/learning/settings` | read: teach · write: manage | `LrnSettingsDto` (+ `availability {platform, portalOpen, processorAddendum: {current, accepted}}`) |
| `POST /api/learning/settings/accept-notice` | manage + the center **owner** | `{version}` → `LrnSettingsDto`: accepts the learning processor addendum (`LEARNING_PROCESSOR_NOTICE`) |
| `GET /api/learning/usage` | teach | `LrnUsageDto` (storage, bandwidth this month, transcode minutes, each with used / limit / source of the limit) |
| `GET/POST /api/learning/courses` | teach | list `?status&teacherId&q` / create `CourseCreate` → `CourseDto` |
| `GET/PATCH/DELETE /api/learning/courses/:id` | teach | `CourseDto` (`row_version` checked: 409 `learn_stale`). DELETE = archive; a course with attempts is never hard-deleted |
| `POST /api/learning/courses/:id/{publish,unpublish}` | teach | publish checks (§9.1): at least one published lesson, valid content, media ready |
| `PUT /api/learning/courses/:id/outline` | teach | `{units:[{id?, title, lessons:[id…]}]}`: order and moves in one transaction |
| `GET/PUT /api/learning/courses/:id/access` | teach (paid kinds: manage + money access) | `AccessRuleDto[]` |
| `GET /api/learning/courses/:id/learners?source&q&page` | teach | `CourseLearnerRow[]` (name, code, group, source, progress %, last activity) via `ecms_course_learners` |
| `GET /api/learning/courses/:id/analytics` | teach | completion funnel per lesson, average watch %, quiz averages |
| `POST /api/learning/courses/:id/units`, `PATCH/DELETE /api/learning/units/:id` | teach | `UnitDto` |
| `POST /api/learning/units/:id/lessons`, `GET/PATCH/DELETE /api/learning/lessons/:id` | teach | `LessonDto` (kind-specific fields, §2.1) |
| `POST /api/learning/lessons/:id/{publish,unpublish}` | teach | |
| `POST /api/learning/content/check` | teach | `{doc}` → `{ok, issues:[{path, code, message}]}` (zod + KaTeX parse + limits) |
| `GET/POST/DELETE /api/learning/grants` | manage | `GrantDto` |
| `GET /api/learning/students/:id` | teach (own courses) | the student tab: access sources, progress, attempts, devices, credential state |
| `POST /api/learning/students/:id/credential` | manage, or `portal:access` | issue or reset the PIN → `{code, pin}` **once** (printed or handed over; never stored in clear) |
| `DELETE /api/learning/students/:id/credential` | manage, or `portal:access` | disable; ends its sessions |
| `DELETE /api/learning/students/:id/devices[/:deviceId]` | manage | «إعادة ضبط الأجهزة» |
| `GET /api/learning/security-events?kind&studentId&before` | manage | `SecurityEventRow[]` |
| `POST /api/learning/media/:id/play` | teach | a **staff preview** session (§4.5), watermark with the staff member's name |

**Question bank and quizzes**

| Method and path | Perm | Body → answer |
|---|---|---|
| `GET/POST /api/learning/banks`, `PATCH /api/learning/banks/:id` | teach | `BankDto` |
| `GET /api/learning/questions?bankId&type&tags&difficulty&gradeId&subjectId&unit&status&q&before` | teach | `QuestionRow[]` (stem preview text, 60 a page) |
| `POST /api/learning/questions`, `GET /api/learning/questions/:id` | teach | `QuestionDto` (current version + history summary) |
| `PATCH /api/learning/questions/:id` | teach | **always a new version** (`version_no + 1`); answers `{usedBy: n}` so the UI can offer a regrade (P2) |
| `POST /api/learning/questions/:id/{retire,activate}` | teach | |
| `POST /api/learning/questions/import` | teach | Excel (§8.8): the import store's upload → `ImportPreview` → `POST …/import/:jobId/commit` |
| `GET/POST /api/learning/quizzes`, `GET/PATCH /api/learning/quizzes/:id` | teach | `QuizDto` with items and pools |
| `POST /api/learning/quizzes/:id/publish` | teach | freezes a publication (§8.3) |
| `POST /api/learning/quizzes/:id/close` | teach | ends availability; finalizes open attempts at their deadline |
| `PUT /api/learning/quizzes/:id/exams` | teach + `exam:create` | `{groupIds, scaleTo}` → creates or updates the linked exams (§8.9) |
| `GET /api/learning/quizzes/:id/attempts?status&flagged` | `quiz:grade` (scoped) | `AttemptRow[]` with flags |
| `GET /api/learning/attempts/:id`, `POST /api/learning/attempts/:id/{grade,void,reopen}` | `quiz:grade` | manual scores (P3 types), void with a reason, one extra attempt |
| `POST /api/learning/quizzes/:id/regrade` (P2) | `quiz:grade` | `{questionId, toVersion, attemptIds?}` → a dry-run diff, then apply |
| `GET /api/learning/quizzes/:id/analysis` (P2) | `quiz:grade` | `ItemAnalysisDto` (§8.7) |
| `GET /api/learning/quizzes/:id/print?form=A&key=1` | teach | `PrintQuizDto`; the SPA lays it out (§8.8) |

### 4.3 Files and video uploads (`learning/media/**`)

| Method and path | Perm | Body → answer |
|---|---|---|
| `POST /api/learning/uploads` | teach | `{kind:'video'\|'pdf', name, bytes, mime}` → `{mediaId, mode:'single', url, headers}` (≤ 64 MiB) or `{mediaId, mode:'multipart', partSize, parts:[{n, url}] (first 20)}`. Refused: 413 `learn_upload_too_large` (> `learningMaxSourceBytes`), 409 `learn_quota_exceeded {used, reserved, limit}`, 429 `learn_uploads_busy` (3 open uploads per center), 409 `learn_video_off` (center not in `learning.video`) |
| `POST /api/learning/uploads/:mediaId/parts` | teach | `{from, count ≤ 50}` → more part URLs (each valid 1 h) |
| `POST /api/learning/uploads/:mediaId/complete` | teach | `{parts:[{n, bytes}]}` → the API checks with `ListParts` (count, sizes = declared, no gap), then `CompleteMultipartUpload`, `HEAD`, a ranged sniff of the first 64 KiB → `uploaded`, then `queued` (video) or `ready` (PDF) |
| `DELETE /api/learning/uploads/:mediaId` | teach | abort; the reservation is released |
| `POST /api/learning/images` | teach | the center-media pipeline (`prepareUpload` / `checkMediaImage`: the browser prepares variants, ≤ 2 MB each) under `t<id>/lrn/<aa>/<sha>-<w>.webp`, counted in `learningStorageBytes` |
| `GET /api/learning/media?kind&status&q&before`, `GET/PATCH/DELETE /api/learning/media/:id` | teach | `LrnMediaDto` (status, progress, ETA, sizes; never a key or a source URL). DELETE refused while a lesson uses it (409 `learn_media_in_use`) |
| `POST /api/learning/media/:id/retry` | teach | a failed video back to `queued` (attempts reset once) |
| `GET /api/learning/media/:id/file` | teach | PDF: a 5-minute presigned GET (`Content-Disposition` set) |

Allowed sources: MP4, MOV, M4V, MKV and WebM (sniffed: `ftyp` or EBML), H.264 / HEVC / VP9 / AV1 video and AAC / Opus
/ MP3 audio. The worker's `ffprobe` decides; the API's sniff only refuses obvious non-video. PDFs: `%PDF-` magic,
≤ 50 MB.

### 4.4 Learner (`/api/portal/**`, `@PortalApi() @AllowReadOnly()`)

`:id` must be in `ctx().portal.learnerIds`, else 404 `portal_student_not_found` (the portal's rule: no oracle). Every
route below except `me` and `notice` also needs the **learning privacy addendum** accepted
(`portal_identities.learning_notice_version = LEARNING_PRIVACY_NOTICE.version`), else 403 `learn_notice_required`. The
portal's own notice gate runs first, unchanged.

| Method and path | Answer |
|---|---|
| `GET /api/portal/learn/me` | `LearnMe`: the study-scope students with names, the center's learning switches, `notice {required, accepted}` |
| `POST /api/portal/learn/notice` | `{version}` → `LearnMe`: accepts the learning privacy addendum (409 `learn_notice_outdated` for an old version) |
| `GET /api/portal/student/:id/learn/courses` | `LearnCourseCard[]`: accessible («مقرراتي») + visible locked ones (`visibility ≠ hidden`) with how to get access («استفسر من المركز») |
| `GET /api/portal/student/:id/learn/courses/:courseId` | `LearnCourseView`: outline, per-lesson state (locked / open / done, release date), progress, the resume point |
| `GET /api/portal/student/:id/learn/lessons/:lessonId` | `LearnLessonView`: text body (content doc), YouTube id, PDF availability, quiz summary, notes; for video: duration, protection, poster |
| `GET /api/portal/student/:id/learn/lessons/:lessonId/pdf` | a 5-minute presigned GET; `allow_download` only sets the file name / disposition |
| `POST /api/portal/student/:id/learn/lessons/:lessonId/progress` | `{position, watched:[[a,b]…], completed?}` (text / PDF / YouTube); coalesced (§12.2) |
| `POST /api/portal/student/:id/learn/lessons/:lessonId/play` | start playback (§4.5) |
| `GET /api/portal/student/:id/learn/quizzes/:quizId` | `QuizIntro` (time, attempts used / allowed, window, best score, review state) |
| `POST /api/portal/student/:id/learn/quizzes/:quizId/attempts` | start or resume → `AttemptView` (§8.4) |
| `GET /api/portal/student/:id/learn/attempts/:attemptId` | `AttemptView` (`serverNow`, `deadlineAt`, the items or the current one) |
| `PUT /api/portal/student/:id/learn/attempts/:attemptId/answers` | `{answers:[{item, response}], events:{…}}` → `{savedAt}` (batch autosave) |
| `POST /api/portal/student/:id/learn/attempts/:attemptId/next` | one-per-page without going back: saves the current item, returns the next one |
| `POST /api/portal/student/:id/learn/attempts/:attemptId/submit` | `AttemptResult` as the review mode allows |
| `GET /api/portal/student/:id/learn/attempts/:attemptId/review` | `AttemptReview` (per review mode, §8.5) |
| `GET /api/portal/student/:id/learn/summary` | **follow scope** (`studentIds`): the guardian's tab: courses with progress, last activity, quiz results; `PORTAL_ROUTE_KEYS` gains `learn` |

**Sign-in additions** (`portal/auth/**`, `@PortalPublic()`):

| Method and path | Body → answer |
|---|---|
| `POST /api/portal/auth/code` | `{code, pin, lang}` (X-ECMS + Origin, like `verify`) → `PortalAuthResponse` + the refresh cookie. The same timing floor for every outcome; `student_sign_in` must include `code`; locks: 10 failures per code per hour → 60 min lock (`portal_auth_attempts` kind `code_verify`), 30 per IP hash per hour |
| `POST /api/portal/auth/mobile/code` (with Phase 8) | the same with `device` in the body → `MobilePortalAuthResponse` |
| `POST /api/portal/me/pin` | `{current, next}` → 204: a code identity changes its PIN (6–8 digits; not the code, not a run like 123456) |

`PortalAuthConfig` gains `learning?: {studentPhone: boolean, code: boolean}`. The field is **absent** while learning is
off, so the answer's bytes are unchanged (spec).

### 4.5 Playback, playlists and keys

**Start.** `POST /api/portal/student/:id/learn/lessons/:lessonId/play`, with body `{client:'mse'|'native'}`. The app
sends `app_*` and its device data under Phase 8's headers. The answer is `PlayStart`:

```ts
{ sessionId, masterUrl,            // /api/portal/learn/play/<sid>/master.m3u8?t=<ticket>
  heartbeatSec: 30, resumeAt, expiresAt,
  watermark: { lines: string[], code: string, seed: number, opacity: number },
  levelsCap?: '480p' }             // the bandwidth policy may cap the ladder
```

The checks, in order (each failure answers its `LEARNING_ERRORS` code):
1. study access and the lesson gates (§3.4);
2. the media is `ready`;
3. the device: a known one, or a new one under `device_limit` (§6.4);
4. concurrency: the student's live session on another device is taken over (§6.4);
5. app-only (§6.6);
6. the bandwidth policy;
7. the daily key budget not exhausted.

| Method and path | Gate | Answer |
|---|---|---|
| `GET /api/portal/learn/play/:sid/master.m3u8?t=` | `@PortalPlay()` | `#EXTM3U` master: one `EXT-X-STREAM-INF` per rendition (`BANDWIDTH`, `AVERAGE-BANDWIDTH`, `CODECS`, `RESOLUTION`, `FRAME-RATE`) → the media playlist URLs of this session |
| `GET /api/portal/learn/play/:sid/:rendition.m3u8?t=` | `@PortalPlay()` | VOD media playlist: `EXT-X-VERSION:7`, `EXT-X-TARGETDURATION:6`, `EXT-X-PLAYLIST-TYPE:VOD`, `EXT-X-INDEPENDENT-SEGMENTS`, **`EXT-X-MEDIA-SEQUENCE:1`** (so a segment's sequence number is its file number), `EXT-X-MAP:URI=<cdn>/…/init.mp4` **before the first `EXT-X-KEY`** (the init section is clear); every 10 segments `EXT-X-KEY:METHOD=AES-128,URI="/api/portal/learn/play/<sid>/k/<g>?t=<tk_g>"` (no `IV` attribute: the IV is the media sequence number, RFC 8216 §5.2); absolute CDN segment URLs |
| `GET /api/portal/learn/play/:sid/k/:group?t=` | `@PortalPlay()` | **16 bytes**, `application/octet-stream`, `Cache-Control: no-store`, `Cross-Origin-Resource-Policy: same-origin`. The checks are in §6.3 |
| `POST /api/portal/learn/play/:sid/beat` | `@PortalApi()` | `{pos, playing, level, bytes, buffered, visible, fullscreen, events}` → `{ok}` or `{stop:'taken_over'\|'revoked'\|'expired'\|'limit'\|'tamper'}` |
| `POST /api/portal/learn/play/:sid/end` | `@PortalApi()` | `{pos}` → 204 |

**`@PortalPlay()`** is a new value of the portal gate (`'play'`). It needs the portal open and a valid ticket `t`:
`base64url(HMAC-SHA256(K_play, sid ‖ path-kind ‖ group)[0..16])`, where `K_play = HKDF(ECMS_SECRET_KEY,
'ecms:lrn-play')`. The ticket proves the URL came from this session's playlist.

- **A bearer token is optional** because the native HLS stack of an iPhone without MSE cannot send one. When a bearer is
  present it must be the session's identity and device.
- **The session's liveness is the real gate** (§6.3).
- `request-log.ts` scrubs `/api/portal/learn/play/<sid>` (the sid joins `SECRET_PATHS`) and `t=` (already scrubbed).

**Staff preview** (`POST /api/learning/media/:id/play`): the same machinery under `/api/learning/play/:sid/*`, gated by
the staff token. It applies no device limit, but one staff session per user, and its watermark shows the staff member's
name.

### 4.6 The worker protocol, v1 (`/api/worker/v1/*`)

**Transport.** The route is `@PlatformApi()`, so it answers only on the console host: today
`https://admin.ecms.tadreb.live`, reached through Caddy even from the same VPS. The worker sends:
- `Authorization: Bearer <worker token>`: 32 random bytes in base64url. The API keeps only their sha256, in
  `LEARN_WORKER_TOKEN_SHA256` (comma-separated, so tokens can be rotated).
- `X-ECMS-Worker: <workerId>/<semver>`.

`LEARN_WORKER_ALLOWED_IPS` is optional (default unset; set it to `162.243.84.124` once installed). A protocol mismatch
answers 426 `worker_protocol`, and the worker idles and logs. Every job call carries the `leaseToken`; a stale token
answers 409 `lease_lost`, and the worker drops the job and cleans up. Every call is idempotent.

| # | Call | Body → answer |
|---|---|---|
| 1 | `GET /config` (every 60 s) | → `{paused, offPeak:{from,to,tz}, dayDuty, minFreeDiskBytes: 8 GiB, maxSourceBytes, api:{p95Ms, rssBytes, memMaxBytes, psiMemSome10}}` |
| 2 | `POST /claim` | `{capacity:{freeDiskBytes, memAvailBytes, load1, ffmpeg:'6.1.1'}, kinds:['transcode']}` → **204** (nothing, paused, or not enough disk: the API refuses a job whose `src_bytes × 2.2 + 8 GiB` exceeds the worker's free disk) or **200** `ClaimedJob {id, leaseToken, leaseSec:600, kind, attempt, src:{url (presigned GET, 3 h), bytes}, limits:{maxDurationMs}, ladderPlan, segmentSec:6, gopSec:2, keyGroupSegments:10, out:{prefix}}`. Fair order: among queued jobs, the center with the fewest transcode seconds in the last 24 h first, then the oldest |
| 3 | `POST /jobs/:id/heartbeat` (every 30 s, also while paused) | `{leaseToken, stage, rendition?, progress, paused, pauseReason?, needSrcUrl?}` → `{leaseSec, cancel, srcUrl?}` (`cancel` = the staff deleted the media; `srcUrl` = a fresh presigned GET when a long pause outlived the first one) |
| 4 | `POST /jobs/:id/probe` | `{durationMs, width, height, fps, rotation, vCodec, aCodec, hasAudio}` → `{ladder:[…], keyGroups}` (no upscaling; 1080p only with the center's option) or 422 `{reject:'too_long'\|'no_video'\|'unsupported'\|'too_small'}` (permanent) |
| 5 | `PUT /jobs/:id/keys` | `{groups:[{no, key: base64 16 bytes}]}` → 204. Sealed and stored **before** any segment is uploaded. The same set again → 204; a different set for the same attempt → 409 |
| 6 | `POST /jobs/:id/upload-urls` | `{paths:[≤ 200]}` → `{urls:[{path, url, headers}]}`. A presigned PUT, 1 h, signed with `x-amz-acl: public-read`, `Cache-Control: public, max-age=31536000, immutable` and the content type. Paths must match `^(1080p\|720p\|480p\|360p)/(init\.mp4\|[0-9]{5}\.m4s)$` or `^poster\.jpg$` |
| 7 | `POST /jobs/:id/rendition` | `{name, bandwidth, avgBandwidth, codecs, resolution, frameRate, init:{bytes}, segments:[{n, dur, bytes, md5}]}` → 204. The API HEADs 3 random segments (size and ETag = MD5) |
| 8 | `POST /jobs/:id/complete` | `{poster:{bytes}}` → 204. The API checks that every planned rendition and key group is present, writes `manifest`, sets the media `ready`, the job `done` and `stored_bytes`, deletes older attempts' prefixes, schedules the source deletion, and notifies the uploader («الفيديو جاهز للنشر») |
| 9 | `POST /jobs/:id/fail` | `{code, retryable, detail ≤ 300 chars, no paths or URLs}` → 204. Backoff: 10 min, then 60 min, up to `max_attempts`; then `failed` + a staff notification («تعذّرت معالجة الفيديو» + the reason) |

A lease that expires without a heartbeat (a crashed worker) puts the job back in `queued`, with `attempt + 1` and the
same backoff.

### 4.7 Console (`admin.ecms.tadreb.live`, `@PlatformApi()`)

| Method and path | Perm | Answer |
|---|---|---|
| `GET/PUT /api/platform/tenants/:id/limits` | `centers:manage` | `{values:{key: n\|null}, effective:{key:{value, source:'center'\|'plan'\|'default'}}}`; audited (`platform_audit_log`); null = inherit |
| the existing plan update | `plans:manage` | `limits` now validated against the whitelist (§2.4) |
| the existing settings endpoint, key `learning` | `settings:manage` | §2.5 |
| `GET /api/platform/learning/jobs?status&tenantId` | `centers:read` | queue, current job (stage, progress, paused and why), the last 50 finished, throughput |
| `POST /api/platform/learning/jobs/:id/{retry,cancel,prioritize}` | `centers:manage` | |
| `GET /api/platform/learning/usage?month=` | `centers:read` | per center: storage, estimated egress, play hours, transcode minutes, each against its limit |

(The perm names follow `platform-perms.ts`; step 0 maps them to the existing ones.)

### 4.8 What the public site gets

Nothing is called at visit time. The snapshot gains an optional `learn: PublicLearnCatalog` (§9.4), absent while
learning is off or the center has no public course, so existing payloads stay byte-identical.

### 4.9 Errors (`LEARNING_ERRORS`, bilingual MSA; a sample)

| Code | Status | Arabic |
|---|---|---|
| `learn_disabled` | 404 | «التعلّم غير مفعّل لهذا المركز» |
| `learn_notice_required` | 403 | «اطّلع على إشعار خصوصية التعلّم ووافق عليه للمتابعة» |
| `learn_not_found` | 404 | «هذا المحتوى غير متاح» |
| `learn_no_access` | 403 | «هذا المقرر غير متاح لك. استفسر من المركز عن طريقة الاشتراك.» |
| `learn_lesson_locked` | 423 | «يُتاح هذا الدرس في {{date}}» / «أكمل الدرس السابق أولًا» |
| `learn_device_limit` | 409 | «وصلت إلى الحد الأقصى للأجهزة. اطلب من المركز إعادة ضبط الأجهزة.» |
| `learn_play_taken_over` | 409 | «توقّف التشغيل لأن الحساب نفسه بدأ المشاهدة على جهاز آخر» |
| `learn_play_expired` | 410 | «انتهت جلسة المشاهدة. أعد تشغيل الفيديو.» |
| `learn_app_only` | 409 | «هذا الدرس متاح في تطبيق ECMS Pro فقط» |
| `learn_quota_exceeded` | 409 | «امتلأت مساحة التخزين المتاحة للمركز» |
| `learn_upload_too_large` | 413 | «حجم الملف أكبر من الحد المسموح به» |
| `learn_bandwidth_exceeded` | 429 | «تجاوز المركز حد المشاهدة لهذا الشهر» |
| `learn_attempts_used` | 409 | «استنفدت عدد المحاولات المسموح بها» |
| `learn_quiz_closed` | 409 | «انتهت فترة هذا الاختبار» |
| `learn_code_invalid` | 401 | «كود الطالب أو الرقم السري غير صحيح» |
| `learn_code_locked` | 429 | «تم إيقاف الدخول مؤقتًا بعد محاولات كثيرة. حاول بعد ساعة.» |
| `learn_content_invalid` | 422 | «يحتوي المحتوى على عنصر غير صالح» (+ path) |
| `learn_latex_invalid` | 422 | «تعذّرت قراءة المعادلة» (+ KaTeX's message, escaped) |

---

## 5. The video pipeline

### 5.1 End to end

1. **Upload (browser → Spaces).** The teacher drops a file in the lesson editor; the API answers 409 at once if the
   quota or the video availability says no. Multipart in 16 MiB parts, at most 3 parts in flight, resumable: the part
   list stays in `sessionStorage` for the open tab, and `ListParts` is the truth. The tab shows progress and «لا تغلق
   الصفحة قبل اكتمال الرفع».
2. **Complete (API).** `ListParts` verification, then `CompleteMultipartUpload`, `HEAD` and the ranged sniff. The media
   row becomes `uploaded`; the reservation now holds `src_bytes` plus the output estimate.
3. **Enqueue (API).** The tenant row becomes `queued`, then a `learning_jobs` row is created. The transcode minutes are
   checked against `learningTranscodeMinutes`; past the limit the media waits in `uploaded` with «تجاوز المركز حد
   معالجة الفيديو لهذا الشهر». The staff see the queue position and an ETA (§5.10).
4. **Claim (worker).** It claims when the guard rails allow (§5.6) and the free disk covers the job.
5. **Download.** A presigned GET to `/var/lib/ecms-transcode/work/<job>/src` with Range resume; the bytes and the MD5
   (ETag, single-part) are checked when available.
6. **Probe.** `ffprobe -v error -show_streams -show_format -of json` under a 60-s timeout, then `POST /probe`. The API
   answers the final ladder (never above the source height) and the number of key groups.
7. **Keys.** 16 CSPRNG bytes per 60-s group (`ceil(duration / 60)`), sent with `PUT /keys`.
8. **Encode, rendition by rendition** (one ffmpeg at a time, largest first), into the work directory (§5.3).
9. **Encrypt and upload** each finished rendition. Each clear segment is encrypted with its group's key (AES-128-CBC,
   PKCS#7, IV = the segment's media sequence number = its file number, as 16 big-endian bytes; the playlists start at
   `EXT-X-MEDIA-SEQUENCE:1` to match) and streamed to its presigned PUT (4 PUTs in
   flight, retried 3× with jitter). The clear rendition is then deleted, and `POST /rendition` is sent.
10. **Poster.** A JPEG at 10 % of the duration, 640 px wide, public-read under the prefix. It shows a frame of the
    lesson, which is acceptable: the poster of a paid lesson is not its content.
11. **Complete.** The API marks the media ready. A lesson using it can now be published.
12. **Clean up.** The work directory is removed. The source is deleted after `keep_source_days` (default 30; 0 = at
    once), by the daily pass.

**The clear media never leaves the VPS's work directory, and the keys never reach Spaces.**

### 5.2 Storage layout (the learning bucket)

| Prefix | ACL | Holds | Served by |
|---|---|---|---|
| `src/t<tenantId>/<mediaId>/<uuid>` | private | the uploaded source | presigned GET (the worker, 3 h) |
| `doc/t<tenantId>/<mediaId>/<uuid>.pdf` | private | PDFs | presigned GET (learners and staff, 5 min) |
| `lrn/v/<32 hex>/a<attempt>/{720p,480p,360p,1080p}/init.mp4`, `…/<nnnnn>.m4s`, `…/poster.jpg` | **public-read**, immutable | encrypted segments (`init.mp4` holds no media) | the learning CDN |
| images (`t<id>/lrn/<aa>/<sha>-<w>.webp`) | public-read | lesson and question images (content-addressed) | the media CDN, through the existing `publicMedia()` store |

**Bucket settings** (`scripts/ops/learning-bucket.mjs`, run once with the owner; idempotent):
- file listing restricted;
- CORS `AllowedOrigin: *` for GET, HEAD and PUT, `AllowedHeader: *`, `MaxAgeSeconds: 3000`. This is safe because every
  write needs a presigned signature, every public read is an encrypted, unguessable object, and no cookie ever rides
  along. A constant `*` also keeps the CDN's cached CORS answers correct.
- lifecycle: abort incomplete multipart uploads after 2 days.
- the CDN endpoint on, with a long TTL.

**`files.caddy`.** Its `mediaMiss` regex (`^/(p|t<id>)/<aa>/<sha>-…`) is widened to `t<id>/lrn/<aa>/…`, so learning
images linked as `/files/…` fall through to the media CDN like the site's (L-X's hunk).

**Env:** `LEARN_S3_{ENDPOINT,REGION,BUCKET,KEY,SECRET}` and `LEARN_CDN_BASE`, checked like `MEDIA_S3_*`. Caddy gets
`ECMS_LEARN_CDN_ORIGIN` and `ECMS_LEARN_S3_ORIGIN` in `caddy.env`. Locally, `MEDIA_STORAGE=local` keeps everything on
disk: `/files/lrn/…` through Caddy, and a `LocalStore` presign stub through an API route that accepts PUTs only with a
valid HMAC.

### 5.3 The ladder and the commands

| Rendition | When | Video (H.264 High) | maxrate / bufsize | Audio (AAC-LC) |
|---|---|---|---|---|
| 1080p | the center's option «جودة 1080p» (handwriting on boards), source ≥ 1000 px | CRF 23, level 4.1 | 3500k / 7000k | 128k stereo |
| 720p | source ≥ 700 px | CRF 23, level 3.1 | 1800k / 3600k | 96k stereo |
| 480p | source ≥ 470 px | CRF 24, level 3.0 | 900k / 1800k | 64k stereo |
| 360p | always (a smaller source is kept at its own height) | CRF 26, level 3.0 | 500k / 1000k | 64k stereo |

One ffmpeg run per rendition, at most 30 fps (lectures):

```bash
ffmpeg -nostdin -hide_banner -loglevel error -protocol_whitelist file \
  -i "$WORK/src" -map 0:v:0 -map 0:a:0? -sn -dn \
  -vf "scale=-2:720:flags=bicubic,fps=fps='min(30,source_fps)'" \
  -c:v libx264 -preset veryfast -profile:v high -level:v 3.1 -crf 23 -maxrate 1800k -bufsize 3600k \
  -g 60 -keyint_min 60 -sc_threshold 0 -force_key_frames "expr:gte(t,n_forced*2)" -threads 2 \
  -c:a aac -b:a 96k -ac 2 -ar 48000 \
  -f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 -start_number 1 \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename "$WORK/720p/%05d.m4s" "$WORK/720p/clear.m3u8"
```

- The fps filter shown is a sketch: the worker computes the output fps from the probe (at most 30), and sets `-g` and
  `-keyint_min` to 2 × that fps (60 at 30 fps, 50 at 25 fps).
- The worker reads `clear.m3u8` only for the segment list and durations; that playlist is never uploaded.
- Sequence numbers start at 1, so the group of segment `n` is `floor((n-1)/10)`.
- **`-threads 2` at night, `-threads 1` by day.** Combined with `CPUQuota=100%`, the encode never takes more than one
  core.

### 5.4 The manifest (`lrn_media.manifest`, written at completion)

```json
{ "v": 1, "segmentSec": 6, "keyGroupSegments": 10, "prefix": "lrn/v/9f…/a1",
  "renditions": [ { "name": "720p", "bandwidth": 2100000, "avgBandwidth": 1500000, "codecs": "avc1.64001f,mp4a.40.2",
                    "resolution": "1280x720", "frameRate": 30, "segments": 600, "durations": [6.0, 6.0, "…"] } ] }
```

The API builds playlists from it. A media playlist template is cached per (media, rendition) in an LRU, and only the
session's tickets are substituted per request.

### 5.5 Failure handling

| Failure | Detected by | Effect | Staff see |
|---|---|---|---|
| Upload abandoned | `upload_expires_at` (24 h) in the daily pass; bucket lifecycle (2 days) | `AbortMultipartUpload`, reservation released, row deleted | the upload disappears |
| Parts missing or sizes differ | `ListParts` at complete | 422 `learn_upload_incomplete`; the browser resumes | «اكتمل جزء من الرفع؛ تابع الرفع» |
| Not a video | the sniff, the probe | `failed: not_video` (permanent) | «الملف ليس فيديو صالحًا» |
| Too long or too large | the probe, the upload start | `failed: too_long` / 413 | the limit in the message |
| ffmpeg error | non-zero exit | retry with `-threads 1`; then `failed: encode` | «تعذّرت معالجة الفيديو» |
| OOM (cgroup) | exit by SIGKILL with `memory.events` oom_kill + 1 | retry once with `-threads 1 -rc-lookahead 10`; then `failed: resources` | «الفيديو أكبر من قدرة المعالجة الحالية» (owner alert) |
| Disk floor reached mid-job | the worker's check every 30 s | pause; after 30 min fail `disk` (retryable); the API stops handing out jobs | queue paused (console) |
| Upload of a segment fails | PUT status | 3 retries; then fail `upload` (retryable) | — |
| The worker crashes | the lease expires (10 min) | requeued, `attempt + 1`; the new attempt writes under a new `a<n>` prefix; the old one is purged | ETA updated |
| The API is down or deploying | the worker's calls fail | the worker pauses (backoff 5 s → 5 min) and keeps its lease by retrying the heartbeat | — |
| Media deleted during the job | `cancel` in the heartbeat answer | the worker stops and cleans up; the API purges the prefix | — |
| The tenant row and the job disagree | a 10-minute sweep | the tenant row is the truth for deletions, the job for progress | — |
| Key store failure | `PUT /keys` ≠ 204 | nothing is uploaded; retryable | — |

### 5.6 The worker service (`apps/transcode`, «ecms-transcode»)

**Process model.** One Node 22 process (zero runtime dependencies: `fetch`, `node:crypto`, `node:child_process`,
`node:fs`) running a loop: `config → guard rails → claim → run → report`. It spawns `ffprobe` and `ffmpeg` as children
in their own process group, one at a time. It writes `/run/ecms-transcode/state.json` (idle / job / stage / paused and
why) for `deploy.sh` and humans.

**Guard rails** (each a check every 5 s; numbers are env-tunable and reported to the console):

| Guard | Rule | Action |
|---|---|---|
| CPU | `CPUQuota=100%`, `CPUWeight=10`, `Nice=19`, `CPUSchedulingPolicy=batch`; `-threads` 2 at night, 1 by day | never more than one core; the API's and Caddy's threads always win |
| Load | **pause when load1 − (the worker's own runnable threads) > 1.5**, or `/proc/pressure/cpu` some avg10 > 40 % | `SIGSTOP` to ffmpeg's process group. Resume after 120 s below 1.0 / 20 % (hysteresis). ffmpeg's own threads count in load1, so they are subtracted |
| API health | `GET /config`'s `api.p95Ms` > 300 ms (a rolling 60-s p95 kept by `request-log.ts`), or the API's RSS > 85 % of its `MemoryMax` | pause, same hysteresis |
| Memory | `MemoryHigh=550M`, `MemoryMax=700M`, `MemorySwapMax=0`, `OOMScoreAdjust=900`; pause when `MemAvailable` < 350 MB or memory PSI some avg10 > 10 % | the kernel kills only the worker; a pause frees the CPU but not the memory, so a long memory pause stops the job (it is retried later) |
| Disk | before a claim: free − (src × 2.2) ≥ 8 GiB; during a job: free ≥ 8 GiB | refuse to claim; pause, then fail `disk` |
| Source size | `learningMaxSourceBytes` (default 4 GiB), checked by the API and again by the worker | refuse |
| Time window | from `config.offPeak` (default 23:00–08:00 Africa/Cairo): full speed; by day: `dayDuty` (default 0.5: 60 s encode, 60 s `SIGSTOP`) | |
| Deploy / backup | `/run/ecms-transcode/pause` exists (`deploy.sh`, `ecms-backup.sh`), or `ecms-backup.service` is active | pause within 2 s; a flag older than 60 min is ignored and logged (a crashed deploy never stops the worker for good) |
| Console | `config.paused` | finish nothing new, pause the current job |
| Wall clock | a job running longer than `duration × 8` (or 24 h) | fail `timeout` (retryable) |
| Exit | any exit (normal, SIGTERM, crash) | the work directory is removed (`finally`, plus `ExecStartPre` and `ExecStopPost`) |

**What it never does.** It holds no DB credential and never connects to Postgres or the DB server. It never restarts or
signals another service. It never runs as root, never writes outside `/var/lib/ecms-transcode`, and never opens a
listening port.

**ffmpeg hardening.**
- `-protocol_whitelist file` on a local file; formats are restricted with `-f` after the probe
  (`mov,mp4,m4a,3gp,matroska,webm`).
- The systemd sandbox: `ProtectSystem=strict`, `PrivateTmp`, `PrivateDevices`, `NoNewPrivileges`,
  `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `SystemCallFilter=@system-service`, `TasksMax=64`.

### 5.7 The unit (`deploy/systemd/ecms-transcode.service`)

```ini
[Unit]
Description=ECMS video transcoding worker (Phase 9; docs/PHASE9-LMS-PLAN.md §5.6)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ecms-transcode
Group=ecms-transcode
EnvironmentFile=/etc/ecms/transcode.env
WorkingDirectory=/srv/ecms-transcode/current
ExecStartPre=/usr/bin/find /var/lib/ecms-transcode/work -mindepth 1 -delete
ExecStart=/usr/bin/node --max-old-space-size=128 dist/main.js
ExecStopPost=/usr/bin/find /var/lib/ecms-transcode/work -mindepth 1 -delete
Restart=on-failure
RestartSec=60
TimeoutStopSec=30
KillMode=control-group
Nice=19
CPUSchedulingPolicy=batch
IOSchedulingClass=idle
CPUQuota=100%
CPUWeight=10
IOWeight=10
MemoryHigh=550M
MemoryMax=700M
MemorySwapMax=0
OOMScoreAdjust=900
TasksMax=64
LimitNOFILE=4096
RuntimeDirectory=ecms-transcode
RuntimeDirectoryPreserve=yes
StateDirectory=ecms-transcode
ReadWritePaths=/var/lib/ecms-transcode
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
NoNewPrivileges=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictNamespaces=true
RestrictSUIDSGID=true
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
SystemCallArchitectures=native
SystemCallFilter=@system-service

[Install]
WantedBy=multi-user.target
```

`/run/ecms-transcode` is created by `RuntimeDirectory` with group write for `ecms`, so `deploy.sh` (root) and the
backup script (root) can drop the pause flag.

### 5.8 Install runbook on `162.243.84.124` (only with the owner's approval, off-peak)

**Before.** The usual backup (`docs/OPS.md` §2 step 1). Check `lsb_release -a` and `apt-cache policy ffmpeg`: Ubuntu
24.04 ships 6.1.1, the version tested locally. Check `df -h /` (≥ 20 GB free) and `free -m`.

**Install.** Each step is checked before the next.
1. **ffmpeg from the OS packages:**
   ```bash
   apt-get update && apt-get install -y --no-install-recommends ffmpeg
   ffmpeg -hide_banner -version | head -1
   ffprobe -hide_banner -version | head -1
   ```
   Nothing is compiled; this adds about 120 MB of packages.
2. **The user and directories:**
   ```bash
   useradd --system --home /var/lib/ecms-transcode --shell /usr/sbin/nologin ecms-transcode
   install -d -o ecms-transcode -g ecms-transcode -m 0700 /var/lib/ecms-transcode/work
   ```
3. **The env file** `/etc/ecms/transcode.env` (`root:ecms-transcode 0640`): `ECMS_API_URL=https://admin.ecms.tadreb.live`,
   `WORKER_ID=vps1`, and `WORKER_TOKEN`. The token is generated **on the server** and never printed; its sha256 goes
   into `api.env` `LEARN_WORKER_TOKEN_SHA256` through the stdin pattern of `docs/LMS.md`. Then restart ecms-api.
4. **The code** with `scripts/deploy-transcode.sh`. It builds locally, rsyncs to `/srv/ecms-transcode/releases/<ts>`,
   switches the symlink, and restarts only while `state.json` says idle (otherwise it waits up to 2 h, or exits leaving
   the old release running).
5. **The unit:**
   ```bash
   scp deploy/systemd/ecms-transcode.service root@162.243.84.124:/etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now ecms-transcode
   ```
6. **Benchmark** (`node dist/main.js bench --minutes 5`, off-peak). It encodes a bundled 5-minute 1080p sample through
   the whole ladder **with the unit's limits** (run via `systemd-run --scope` with the same properties), then reports
   fps per rendition, the peak RSS of ffmpeg, and the API's p95 during the run. **The ETA formula and the capacity table
   (§5.10) are recalibrated from it before any promise to a center.**
7. **Watch the first real job** with the owner: `journalctl -u ecms-transcode -f`, the console's «معالجة الفيديو» page,
   the API's p95, and `free -m`.

**Rollback.** `systemctl disable --now ecms-transcode`. The API keeps uploads queued; nothing else on the server changes.
`apt-get remove ffmpeg` is optional.

**Moving it later.** The same release runs on a droplet: the same unit (its `CPUQuota` can be raised), the same
`transcode.env`, and the API's IP allowlist updated. An on-demand CPU-Optimized droplet from a snapshot is
≈ $0.08–0.13 per lecture-hour (per-second billing; destroy it when idle). The VPS's own worker is then disabled, or
kept as a slow lane.

### 5.9 `scripts/deploy.sh` and the backup

- **`deploy.sh`**, in the remote part: before the migrations, when the unit is installed, it runs `touch
  /run/ecms-transcode/pause` and waits up to 5 s until `state.json` says paused. It removes the flag after the health
  checks, **and on every exit path** (its `trap`), whatever the outcome.
- **`ecms-backup.sh`** does the same around `pg_dump` (the dump uses the VPS's CPU and network).
- **`scripts/test/deploy.spec.ts`** gains: "the flag is removed after a failed deploy".

### 5.10 Capacity and queue fairness (to be recalibrated by the benchmark)

| | Value |
|---|---|
| 60-min lecture at 720/480/360 | **≈ 2.5–4 h** (the owner's estimate; one core, veryfast) |
| Night (9 h at full speed) | ≈ 2–3 lecture-hours |
| Day (15 h at 50 % duty) | ≈ 2–3 lecture-hours |
| **Total** | **≈ 4–6 lecture-hours of video a day**, less when the API is busy |

What the staff see:
- **ETA** = the queue ahead (source minutes) ÷ the measured throughput, refreshed on every heartbeat:
  «الوقت المتوقع لانتهاء المعالجة: نحو {{hours}} ساعة».
- **Queue order:** round-robin by center (§4.6); `maxQueuedPerCenter` (default 10); a monthly `learningTranscodeMinutes`
  per plan.
- **When the queue's wait passes 24 h**, the console shows «قائمة المعالجة طويلة» and the owner is alerted: time for the
  droplet (§5.8), or for the RAM / CPU upgrade.

---

## 6. The protection design

### 6.1 What each layer does (and does not do)

| Threat | Layer | Effect | Residual |
|---|---|---|---|
| Sharing a link or the files | AES-128 segments at unguessable paths; per-session playlists and keys from the API | a copied URL or downloaded segment is useless without a live session | — |
| **Sharing an account** | **one playback per student** (newest wins) + a **device limit** (default 2) + takeover flags | two people cannot watch on one account at the same time; a third device needs the center | the owner of the account can still watch with a friend in the room |
| A ripper with a valid login (yt-dlp, N_m3u8DL-RE) | key rotation every 60 s; key access only inside a live session, near the reported position, at a bounded rate; daily key budget; flags | a rip takes at least real time ÷ 2, in one session, on a registered device, and is flagged (`rip_suspect`) | **it still succeeds**: AES-128 keys are delivered to the client by design |
| Screen recording (web) | the **moving watermark** (name, code, session code, time) + tamper checks | a recording carries the account's identity, so leaks are traceable | **it still records** on every desktop and Android browser and on iOS Safari |
| Screen recording (our apps, P3) | Android `FLAG_SECURE`; iOS capture detection → pause + cover; Windows `WDA_EXCLUDEFROMCAPTURE` in the desktop shell's protected window | the recording shows black or our cover | rooted / jailbroken devices; HDMI capture cards; a camera filming the screen |
| Filming the screen with another phone | the watermark | traceable | **cannot be prevented by anyone**, DRM included |
| Leaked keys | sealed with the KEK; never logged; 60-s groups | one group exposes one minute | — |

### 6.2 The playback session

```
start ──► live (beats every 30 s, keys on demand) ──► end
   │            │ no beat for 75 s ─► expired      │ another device starts ─► taken_over
   │            │ tamper / velocity ─► stopped (flag; staff may review)
   └─ refused: no access · locked · device limit · app-only · bandwidth · key budget
```

- **In memory** (`learning/video/play-sessions.ts`): `Map<sid, {tenantId, studentId, deviceId, lessonId, mediaId,
  client, startedAt, lastBeat, pos, groupsFetched:Set, fetchTimes:ring, bytes, flags}>` plus an index by
  (tenant, student). It is **mirrored** to `lrn_play_sessions` at start, at end and every 60 s.
- **After an API restart** a session is reloaded from the DB on its next call when its last mirror is ≤ 90 s old;
  otherwise the player restarts the session transparently (`/play` again; same device, so no new device slot).
- **A session lives at most 6 h**; then the player restarts it (the watermark code changes).

### 6.3 Key access, rotation and velocity

A key request `GET …/play/:sid/k/:g?t=` is served only when **all** of these hold:

1. The ticket is valid for (sid, `k`, g).
2. The session is live: not ended, last beat ≤ 75 s ago, not taken over.
3. When a bearer token is present, it is the session's identity, on the session's device family.
4. **Position window:** `g ∈ [group(pos) − 1, group(pos) + 2]`, where `pos` is the last beat's position. A seek moves
   `pos`, and the player sends a beat on `seeked` before loading.
5. **Rate:** at most 6 new groups per minute per session, and at most **2 × elapsed minutes + 10** distinct groups per
   session (so watching at 2× speed and a few seeks pass, a bulk download does not).
6. **Daily budget:** at most 900 distinct groups per student per Cairo day (15 h of video), across sessions.

Then the API opens the sealed key (an LRU of opened keys, 5 min, ≤ 20 000 entries, never logged) and answers it.

- **Breaking rule 4 or 5** once is answered 429. The player sends a beat on `seeking` and retries the key through hls.js's
  `keyLoadPolicy` (3 retries, 500 ms apart), so a normal seek never shows an error. Repeated breaks record a `velocity`
  event and stop the session.
- **Breaking rule 6** records `key_budget` and refuses new sessions that day.
- **A session that fetched ≥ 90 % of a video's groups faster than 0.6 × real time** records `rip_suspect`.
- **Staff see events** in «تنبيهات الحماية». A daily digest notification goes to `learning:manage` when any event is
  new.

### 6.4 Concurrency and devices

**Concurrency** (`concurrent_streams`, default 1). A new session for a student whose other session is live marks the
older one `taken_over`. Its next beat or key request answers `learn_play_taken_over`, and the player stops with that
message.
- The newest wins, so a crashed tab never locks a student out.
- More than 5 takeovers in a day records a `takeover` event (likely account sharing).

**Devices** (`device_limit`, default 2, 1–5). A device is:
- web: the portal refresh family (one sign-in on one browser);
- app: Phase 8's `portal_devices` row.

Rules:
- **Starting playback on a new device when the limit is reached** answers `learn_device_limit` with the devices' labels
  and last use. The staff reset them («إعادة ضبط الأجهزة» on the student's tab).
- **A device unused for 60 days** stops counting.
- **Signing out does not free the slot** (otherwise sign-out / sign-in on many browsers would bypass the limit);
  **staff do.**

**Bandwidth policy** (`learningBandwidthBytes`, per Cairo month, from `learning_usage_daily`):
- at 80 %, staff see a warning;
- at 100 %, new sessions are capped at 480p (`levelsCap`);
- at 125 %, new sessions are refused with `learn_bandwidth_exceeded`, and the staff and the owner are notified.

The thresholds are an owner item (§16).

### 6.5 The watermark

| | |
|---|---|
| Content | the student's first name, the student code, the session code (`wm_code`, 6 characters, searchable by staff) and the time (HH:MM). Options: the last 4 digits of the mobile number, the full name. Staff previews show the staff member's name |
| Look | 2 lines, about 14 px on a phone and 18 px on desktop, white text with a dark 1-px outline, opacity 0.18 (center option 0.12–0.35) |
| Motion | a new random position every 8–15 s (a seeded PRNG, never the same corner twice), **plus a centred flash** at 0.5 opacity for 1.5 s every 2–4 min (hard to crop out) |
| Placement | **inside the player container**, which is what goes fullscreen (`container.requestFullscreen()`); the `<video>` never goes fullscreen alone. On iPhone (no element fullscreen), a CSS pseudo-fullscreen of the container. `playsinline`, `disablePictureInPicture`, `disableRemotePlayback`, `x-webkit-airplay="deny"`, our own controls (no `controls` attribute), the context menu off |
| Tamper checks | a `MutationObserver` on the overlay and the container (removed, hidden, re-styled, `opacity`, `display`, `visibility`, a `transform` or `clip-path` added), plus a 2-s check of `getComputedStyle` and the overlay's rectangle inside the video's. Any failure pauses the video, records `tamper` in the next beat, and the server ends the session |
| Devtools | detection is **logged only** (`devtools` event), never blocking: false positives are common |
| Stronger variant (P3, opt-in per lesson) | the frames are drawn into a `<canvas>` with the watermark composited, so removing a DOM node removes the picture too. It costs more CPU on weak phones |
| Not done | per-student burn-in (one transcode per student is impossible here); forensic A/B segment watermarking (doubles transcode and storage; a later option, §17) |

### 6.6 App-only playback («في التطبيق فقط», P3) through the Phase 8 seams

**Server rule.** For a lesson with `protection='app_only'`, `/play` starts only when **all** hold:
- the token's audience is `m:p:<tenantId>` (Phase 8's mobile portal token);
- its `portal_devices` row is live, with `platform ∈ {android, ios}`;
- `app_version ≥ LEARN_APP_MIN_VERSION`.

Otherwise it answers 409 `learn_app_only`, and the web shows «هذا الدرس متاح في تطبيق ECMS Pro فقط» with the store
links.

**P3 hardening, added in this order:**
1. **The key answer is wrapped to a device key.** At device registration the app creates a non-exportable P-256 key in
   the Android Keystore (StrongBox when present) or the iOS Secure Enclave, and sends its public key. Keys are then
   answered as ECDH-ES + AES-GCM, and only the native side unwraps them, through the plugin method
   `unwrapKey(blob) → key`, an addition to `capture-guard` that the Phase 8 owner reviews. The unwrapped key still
   reaches the player inside the app's WebView; what changes is that a client outside the app (a script with a stolen
   token) can no longer use the key answers.
2. **Play Integrity** (Android) and **App Attest** (iOS) assertions at device registration, as Phase 8 §2.1 plans for
   "the Phase 9 player".

**In the app** (`apps/mobile/src/app/features/learn/**`, the player core from `packages/client/learn`):
- **Android:** `CaptureGuard.setSecure({enabled:true})` while the player screen is open (ref-counted). Recordings and
  screenshots show black, and `scrcpy` too.
- **iOS:** `getState().captured` at start and the `captureChanged` events. While captured (screen recording, AirPlay or
  mirroring), the player pauses and shows a native-colored cover «أوقف تسجيل الشاشة لمتابعة المشاهدة»;
  `screenshotTaken` is logged as a `screenshot` event. **iOS has no blocking API: this is detection.** It is strong
  against the built-in recorder and AirPlay, not against a jailbroken device.
- **The secure surface** is entered and left with the screen (`ProtectedSurface`), never left on after the player
  closes.

**Desktop** (`apps/desktop`, the Windows shell):
- **The protected window.** The player opens with `window.open('/portal/learn/play/<studentId>/<lessonId>')`. Phase 9
  sets `PROTECTED_PATH_PREFIXES = ['/portal/learn/play/']`, so the shell opens that pop-up with
  `content_protected(true)` (`WDA_EXCLUDEFROMCAPTURE` on Windows 10 2004+). OBS, the Snipping Tool, Game Bar and Teams
  sharing then capture black. On macOS 15+ it is ineffective, and Linux has none.
- **Because the shell gives remote pages no IPC and its user agent is not a trust signal, the server cannot yet tell the
  shell from a browser.** So, until the joint **desktop-proof spike** lands, **app-only lessons are not served to
  desktop** and the desktop window is used for *standard* lessons as an extra protection. The spike: the shell signs
  `/play` requests from its protected window with a per-install key, injected as a header through WebView2's
  `WebResourceRequested` (Windows only). macOS and Linux desktops never get app-only lessons.

### 6.7 Honest limits (this text goes into `docs/LEARNING.md` and the staff help article)

1. **On the web, nothing stops screen recording.** Chrome, Edge, Firefox and Safari on Windows, macOS, Linux, Android and
   iOS can all record the page. Only hardware DRM blacks out capture, and only on some combinations (§6.9). Our web
   protection makes recordings **traceable** (the watermark), and sharing an account **impractical**.
2. **A logged-in, technical user can download a lesson** with ripping tools. Our checks slow it to real time, tie it to
   one session and one device, and flag it. They do not make it impossible: no system that hands AES-128 keys to the
   viewer can.
3. **Anyone can film the screen with another phone.** Only the watermark helps.
4. **In our apps,** Android blocks recording and screenshots (except on rooted devices); iOS detects recording and covers
   the video (it cannot block it); the Windows app blocks standard capture tools (not HDMI capture devices); macOS and
   Linux cannot block it.
5. **PDFs can always be saved** once opened. «السماح بالتنزيل» only controls the download button.
6. **YouTube lessons are YouTube's**: an unlisted video can be shared by link. Use protected video for paid content.

### 6.8 Owner-facing copy and the claims rules (**the owner approves this text before P2 ships**)

**The lesson settings' help, staff side** (MSA):

> «نحمي فيديوهات الدروس بعدة طبقات: تشفير مقاطع الفيديو، ومفاتيح مؤقتة لكل جلسة مشاهدة، ومشاهدة على جهاز واحد في
> الوقت نفسه، وحدٍّ لعدد الأجهزة لكل طالب، وعلامة مائية متحركة تحمل اسم الطالب وكوده. لا توجد وسيلة تمنع تسجيل
> الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. لمنع تسجيل
> الشاشة على الهاتف اختر «في التطبيق فقط»: يمنع تطبيق Android تسجيل الشاشة، ويوقف تطبيق iPhone التشغيل عند اكتشاف
> التسجيل.»

(The last sentence appears only once P3 ships.)

**The learner's notice under the player:** «هذا الفيديو محمي، وتظهر عليه بيانات حسابك. مشاركة الحساب أو تسجيل
الفيديو مخالفة لشروط المركز.»

| Allowed claims (site, sales, help) | Forbidden claims |
|---|---|
| «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» | «لا يمكن تسجيل الفيديو» / «حماية كاملة من التسجيل» |
| «مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة» | «حماية DRM» (until the agreements and the P3 upgrade are live) |
| «علامة مائية متحركة تكشف من سرّب الفيديو» | «يمنع التصوير» |
| «منع تسجيل الشاشة في تطبيق Android» (after the P3 capture tests pass) | anything about iOS beyond «يوقف التشغيل عند اكتشاف التسجيل» |

The claims audit (Phase 7's process) checks every text that mentions protection.

### 6.9 The DRM agreements workstream and the upgrade path

**The owner's workstream**, started now, in parallel; each outcome is uncertain and can take months:

| System | Apply at | What we ask | Deliverables | Risks |
|---|---|---|---|---|
| **Google Widevine** | widevine.com → contact / licensing, as a service provider running a license proxy | a Widevine license agreement for a proxy to Google's cloud license service (the research found no fee; confirm in writing) | provider name, signing key and IV, the service certificate, a UAT then a production endpoint | Google may ask for volumes, a security review or a partner; CWIP certification is for engineers, optional |
| **Microsoft PlayReady** | the PlayReady licensing site → Server Agreement | a PlayReady Server SDK / license server agreement (the research found no fee; confirm in writing) | the SDK, test certificates, the compliance and robustness rules | the server SDK runs on .NET: a separate small service (Linux supported) |
| **Apple FairPlay Streaming** | developer.apple.com → FPS deployment package (Apple Developer Program, organization account) | FPS credentials for our own apps and site | the FPS certificate, the ASk, the KSM reference | **Apple may refuse a platform streaming its customers' content**; explain that ECMS Pro is the streaming service and the centers are its customers |

**The engineering upgrade path (P3, once at least Widevine or FairPlay answers yes):**

1. **Packaging.** A new job kind `repackage_drm`, run by the same worker. It decrypts our AES-128 fMP4 segments (keys
   from the API) or re-encodes from a kept source, then runs **Shaka Packager** (BSD) with **raw keys**:
   ```
   packager in=720p.mp4,stream=video,drm_label=HD,output=… in=480p.mp4,stream=video,drm_label=SD,output=… \
     in=480p.mp4,stream=audio,drm_label=AUDIO,output=… \
     --protection_scheme cbcs --enable_raw_key_encryption --keys label=HD:key_id=…:key=…,label=SD:… \
     --protection_systems Widevine,PlayReady,FairPlay --clear_lead 0
   ```
   This produces CMAF `cbcs` under a new prefix. The API still writes the playlists (HLS for FairPlay, DASH or HLS for
   the others) per session.
2. **Keys and policy.** An SD key (≤ 480p) and an HD key (≥ 720p). HD is licensed only at hardware security levels:
   Widevine L1, PlayReady SL3000, FairPlay. L3 and SL2000 get SD. Keys stay sealed in `lrn_media_keys` with a
   `drm_label`.
3. **Licenses.** `/api/portal/learn/play/:sid/license/:system` replaces the AES key route, with **the same session
   checks** (liveness, device, concurrency, budget):
   - Widevine via the proxy to Google;
   - PlayReady via the SDK service;
   - FairPlay via our KSM in Node, from Apple's reference.

   License durations are bound to the session (renewal every 10 min).
4. **Player.** **Shaka Player** (Apache-2.0, EME) behind the same component, chosen at start by
   `navigator.requestMediaKeySystemAccess`. Devices without DRM fall back to AES-128 SD, or are refused (a center option).
5. **Kept.** The watermark (DRM does nothing against filming), one playback at a time, devices, budgets.

**What DRM changes, honestly.**
- Captures go black on Safari (macOS and iOS: video black, audio captured), Edge on Windows (PlayReady SL3000), Chrome on
  Windows 11 x64 with PlayReady SL3000 (to verify) and Android with Widevine L1.
- They do **not** go black on Chrome or Firefox desktop with Widevine L3, nor on Linux: those get SD only.

---

## 7. The editor and rendering

### 7.1 The stack (exact versions pinned at step 0, each at least two weeks old)

| Need | Choice | Licence | Notes |
|---|---|---|---|
| Rich text | **TipTap 3** (`@tiptap/core`, `@tiptap/pm`, `@tiptap/starter-kit`, `extension-{image,table,subscript,superscript,text-align,file-handler,text-style,bubble-menu,floating-menu}` **3.31.4** (pinned at step 0: 3.32.0 was under two weeks old; StarterKit 3 includes underline) + **ngx-tiptap 15.0.0** (peer `@angular/core ≥ 22`) | MIT | JSON output; `AngularNodeViewRenderer` for our nodes; `textDirection:'auto'`; no `eval`; staff chunk only (~122 KB gz, ~219 KB with image, table and math) |
| Math rendering | **KaTeX 0.19.0** (not 0.18.x, deprecated) + `contrib/mhchem` | MIT | server `renderToString`, SPA `katex.render` |
| Math input | **MathLive 0.111.0** (`<math-field>`; pinned at step 0: 0.111.1 was under two weeks old) | MIT | staff chunk (its own dynamic import, ~223 KB gz); `fontsDirectory = '/media/katex/fonts'` (its woff2 fonts are KaTeX 0.19.0's, byte for byte: one copy); sounds off |
| Image crop | **ngx-image-cropper 9.1.7** | MIT | then the existing `image-prepare.ts` pipeline |
| Freehand (P3 annotation) | **perfect-freehand 1.2.3** | MIT | |
| Structures (P3) | **OpenChemLib JS 9.x** (lazy, ~341 KB gz) | BSD-3 | SMILES / molfile → SVG |
| Rejected | `@taiga-ui/editor` (HTML value, RTL issues); CKEditor / TinyMCE (GPL or commercial); Quill (stale); TipTap's Mathematics extension (its KaTeX peer is ≤ 0.18); MathJax (heavier; KaTeX covers v1); Excalidraw (needs a CSP spike: WASM / `new Function`); tldraw (licence); marker.js (linkware) | | |

**The step-0 spike** (a throwaway branch) proves under the production CSP: ngx-tiptap on Angular 22.2.1 zoneless,
MathLive with `style-src 'unsafe-inline'` and no `unsafe-eval`, KaTeX fonts from `/media/katex/`, and hls.js with
`workerPath`. **Any failure changes the plan before W-packages start.**

### 7.2 The content schema (`packages/shared/src/learning/content.ts`, zod, `schemaVersion: 1`)

```ts
type LrnDoc = { type: 'doc'; schemaVersion: 1; content: Block[] };
Block  = paragraph{dir?:'auto'|'rtl'|'ltr', align?:'start'|'center'|'end'} | heading{level:2|3|4}
       | bulletList | orderedList{start?} | listItem | blockquote | horizontalRule
       | table (rows of cells of paragraphs; no merged cells in v1)
       | blockMath{latex} | chem{ce, display:'block'}
       | image{mediaId, alt:L-ish string ≤ 200, width:'auto'|25|50|75|100, caption?}
       | callout{tone:'note'|'tip'|'warning'}                         (P2)
       | diagram{diagramId, version, alt} | molecule{smiles, mediaId}   (P3)
Inline = text{marks?} | hardBreak | inlineMath{latex} | chem{ce, display:'inline'} | blank{id}   (blank: P3 cloze)
Mark   = bold | italic | underline | subscript | superscript | link{href: https only, ≤ 500}
```

| Limit | Value |
|---|---|
| Doc JSON | ≤ 64 KB (lesson body), ≤ 32 KB (stem, description), ≤ 8 KB (a choice) |
| Depth / nodes | ≤ 8 / ≤ 2000 |
| Text | ≤ 20 000 characters a doc |
| One formula | `latex` ≤ 2000, `ce` ≤ 500 |
| Images | ≤ 20 a doc |

Unknown node types, unknown attributes and unknown marks are **errors**, never dropped silently on the server. The
editor drops them on paste.

### 7.3 Validation and sanitization

- **Nothing is stored as HTML.** The API validates every doc with the zod schema (strict objects) and the limits. It
  parses every `latex` / `ce` with KaTeX (`throwOnError: true` in the check only), answering 422 `learn_latex_invalid`
  with the path. It resolves every `mediaId` to a live `lrn_media` image of this center.
- **Paste.** TipTap parses pasted HTML against the schema, so scripts, styles, iframes, unknown tags and attributes
  vanish; `FileHandler` turns pasted or dropped images into uploads. Word content pastes as text and basic marks, with
  equations lost: the Word import (P2) is the path for Word files.
- **Links:** `https:` only, rendered with `rel="noopener noreferrer nofollow ugc" target="_blank"`.

### 7.4 Rendering: one renderer per surface

| Surface | Renderer | Output |
|---|---|---|
| ecms-site (`/learn/<slug>` descriptions and free previews) | `apps/api/src/site-kit/learning-render.ts`: walks the JSON through the site-kit `html` tagged template (escaping) | `SafeHtml`; math through `katex.renderToString(latex, OPTS)`, whose output is trusted because `trust:false` escapes its input; an LRU of 2000 renders |
| SPA (staff preview, learner, print) | `shared/learning-content/lrn-content.ts`: an Angular component tree (one component per node type) | math through a directive calling `katex.render(latex, el, OPTS)`: KaTeX builds DOM nodes; we never set `innerHTML`, so Trusted Types stay possible |
| WhatsApp, notifications | plain text only (`docText(doc)`: formulas as their LaTeX source) | — |

**`OPTS`** (in `packages/shared/src/learning/katex-options.ts`):

```ts
{ output: 'htmlAndMathml', throwOnError: false, errorColor: 'var(--lrn-math-error)', trust: false,
  strict: 'ignore', maxSize: 10, maxExpand: 1000, macros: freshMacros() }
```

`freshMacros()` returns a **fresh object per call**, so a `\gdef` cannot leak between renders.

KaTeX's CSS and fonts are self-hosted (`/media/katex/katex.min.css`, about 23 KB gzip; fonts via `font-src 'self'`,
about 55 KB on a typical page). They load only on pages with math: the site marks such a page with `needs.math`, and
the SPA adds the stylesheet in the content chunk.

### 7.5 Math, physics and chemistry

- **Macros** (`freshMacros`): `\R \N \Z \Q \C`, `\abs{}`, `\norm{}`, `\vb{}` (bold vector), `\dv{}{}`, `\pdv{}{}`,
  `\degree`, `\unit{}` (= `\,\mathrm{…}`), `\ohm`. This is a fixed list; teachers cannot define macros.
- **Chemistry:** mhchem's `\ce{}` and `\pu{}` (units: `\pu{9.8 m/s^2}`). There is no siunitx.
- **Bidi.** Each inline formula is wrapped in `<span class="lrn-math" dir="ltr">` with `unicode-bidi: isolate`; block
  formulas are centred LTR blocks. Arabic inside `\text{}` uses the app's Arabic font (`.katex .text { font-family:
  var(--lrn-arabic-font) }`).
- **Digits.** Western digits inside formulas in v1 (an owner question, §17); the Arabic text keeps whatever digits were
  typed.
- **The Arabic notation spike (P3).** MathML with `dir="rtl"` and Arabic letters (س، ص، جا، جتا), mirrored operators, in
  Chromium, Safari and Firefox. It reports whether a v2 can ship an RTL mode per formula.

### 7.6 Equation input and palettes

- **The equation popover** (`shared/learning-editor/math-popover.ts`), opened by `Ctrl+M`, the toolbar «معادلة» or a
  click on a formula:
  - tab «محرر المعادلات»: MathLive `<math-field>` with its virtual keyboard (Arabic UI strings), RTL page, LTR field;
  - tab «LaTeX»: a monospace textarea with a live KaTeX preview and the parse error;
  - tab «كيمياء» (`chem` node): a plain input of mhchem text (`2H2 + O2 -> 2H2O`), previewed as `\ce{…}`.
- **Palettes** (`packages/shared/src/learning/palettes.ts`, bilingual data shared by the editor and the help article).
  Each entry is `{latex, label: L, kind:'insert'|'wrap'}` with a `#?` placeholder. The groups:

| Group | Examples |
|---|---|
| «الجبر» | `\frac{#?}{#?}`, `#?^{#?}`, `\sqrt{#?}`, `\sqrt[#?]{#?}`, `\pm`, `\le`, `\ge`, `\ne`, `\abs{#?}`, `\log_{#?}` |
| «التفاضل والتكامل» | `\lim_{x\to #?}`, `\sum_{i=1}^{n}`, `\int_{#?}^{#?}`, `\dv{y}{x}`, `\pdv{f}{x}` |
| «الهندسة وحساب المثلثات» | `\angle`, `\triangle`, `\parallel`, `\perp`, `#?^\circ`, `\sin`, `\cos`, `\tan`, `\pi` |
| «المتجهات والمصفوفات» | `\vec{#?}`, `\hat{#?}`, `\cdot`, `\times`, `\begin{pmatrix}#? & #?\\ #? & #?\end{pmatrix}` |
| «الفيزياء» | `F = ma`, `v = u + at`, `E = mc^2`, `V = IR`, `\lambda`, `\Omega`, `\mu`, `\Delta`, `\pu{#? m/s}` |
| «الكيمياء» | `\ce{->}`, `\ce{<=>}`, `\ce{^{2+}}`, `\ce{_{(aq)}}`, `(s)`, `(l)`, `(g)`, `\ce{^{14}_{6}C}`, `\ce{->[\Delta]}`, `\ce{v}` / `\ce{^}` |
| «الحروف اليونانية» | α β γ δ ε θ λ μ π ρ σ φ ω Δ Σ Ω |
| «المجموعات والمنطق» | `\in`, `\notin`, `\subset`, `\cup`, `\cap`, `\varnothing`, `\R`, `\forall`, `\exists`, `\Rightarrow` |

### 7.7 Images and diagrams

- **P1: images.** Upload or paste, then crop and rotate (ngx-image-cropper), then the existing `image-prepare.ts` (WebP
  640 / 1280, ≤ 2 MB), then `POST /api/learning/images`. The node stores `mediaId`, and the renderer resolves its
  public `/files/t<id>/lrn/…` path. **Alt text is required** on save (accessibility; and screen readers in quizzes).
- **P3: our own SVG annotation tool** (`shared/learning-editor/diagram/**`):
  - a background image plus arrows, lines, rectangles, ellipses, labels (Arabic, `dir="auto"`), freehand
    (perfect-freehand) and simple circuit symbols;
  - stored as **diagram JSON** (zod: shapes with numeric coordinates, text ≤ 200, ≤ 300 shapes);
  - the **server renders the SVG** through an escaping template (no user markup);
  - the browser rasterizes a PNG copy for WhatsApp and print fallback, which the server checks with
    `checkMediaImage`.

  SVG is only ever shown as `<img>`, served from `/files/…/*.svg` with `Content-Security-Policy: default-src 'none';
  sandbox` and `nosniff`. `files.caddy` gains `svg` for the `t<id>/lrn/` path only, and `isAllowedImageSrc` a reviewed
  SVG rule.
- **P3: OpenChemLib.** A structure editor (`CanvasEditor`) in the staff chunk produces SMILES / molfile. The server keeps
  the SMILES and an SVG rendered by OpenChemLib in Node (`toSVG`), shown as `<img>`.

---

## 8. The quiz engine

### 8.1 The bank

- **Banks.** A teacher owns banks; `shared` lets other teachers of the center draw from one.
- **Stable identity.** A question's id never changes; every edit writes an **immutable version**. Choices keep stable ids
  (`c1`, `c2`, …) across versions, and a removed choice is retired, never renumbered.
- **Metadata.** Grade, subject, `unit_label`, `lesson_label`, tags, difficulty 1–5 and status (`draft`, `active`,
  `retired`). Only `active` questions enter pools.
- **Search.** `search_text` is the normalized Arabic of the stem and choices: diacritics removed, alef, yaa and taa
  marbuta normalized (the `eg/arabic.ts` normalizer), formulas' LaTeX kept. A trigram index is used when pg_trgm exists.
- **Duplicates.** Saving warns when an active question of the same bank has the same normalized stem and choices
  («يوجد سؤال مشابه»).

### 8.2 Question types

| Type | Phase | Response | Auto-grading |
|---|---|---|---|
| `mcq_single` | P1 | `{choice}` | full points if correct |
| `mcq_multi` | P1 | `{choices[]}` | `all_or_nothing`, or `proportional` = max(0, (right − wrong) / correct count) × points |
| `true_false` | P1 | `{value}` | full points if correct |
| `numeric` | P3 | `{value, unit?}` | within an absolute or relative tolerance |
| `short_text` | P3 | `{text}` | normalized match against accepted answers |
| `cloze` | P3 | `{blanks:{id: text}}` | per blank |
| `matching`, `ordering` | P3 | pairs / order | per pair, or all-or-nothing |
| `essay` | P3 | `{doc}` | manual (`quiz:grade`) |

Pinned choices («كل ما سبق», «لا شيء مما سبق») keep their place when choices are shuffled.

### 8.3 Quizzes, pools and publication

**Settings** (`lrn_quizzes.settings`, zod):

| Setting | Values (default) |
|---|---|
| `timeLimitSec` | null or 60–14 400 |
| `availableFrom`, `availableUntil` | null or instants |
| `attempts` | 1–10 (1) |
| `scorePolicy` | `best` / `last` / `average` (`best`) |
| `shuffleItems`, `shuffleChoices` | true, true |
| `onePerPage`, `allowBack` | false, true (`allowBack` false only with `onePerPage`) |
| `review` | `none` / `score` / `answers_after_submit` / `full_after_close` (`full_after_close`) |
| `showExplanations` | true (with full review) |
| `passPct` | null or 1–100 |
| `graceSec` | 30 |
| `antiCheat` | `{recordEvents: true, fastAnswerSec: 3}` (P2) |
| `watermark` | true (P2: the learner's name and code faint on the quiz page) |

**Items.** A fixed question (pinned to its current version at publish), or a **pool**: «اختر {{count}} أسئلة من …»
with filters (banks, tags, difficulty, grade, subject, unit) and points per question.

**Publish** freezes an `lrn_quiz_publications` row: fixed items → version ids; each pool → the ids of its candidate
versions at that moment (a pool with fewer candidates than `count` refuses to publish); the total points; the settings.
Editing a published quiz creates a draft and a new publication on the next publish. Running attempts keep theirs.

### 8.4 Attempts

1. **Start** (in one transaction): the access and the window are checked, `attempt_no` is counted, a `seed` drawn
   (`crypto.randomInt`).
   - Selection uses a seeded PRNG (mulberry32): each pool draws `count` without replacement and never a question already
     chosen by another item.
   - Then the item order (unless `shuffleItems` is false) and each question's choice permutation (pinned choices fixed).
   - The **layout is stored** in the attempt (`[{qv, perm, points}]`), so a resume, the review and a regrade see exactly
     the same quiz.
   - `deadline_at = min(started + timeLimit, availableUntil)`.
2. **The view** carries `serverNow` and `deadlineAt`. The client counts down from the server's clock offset, never its
   own clock. **Never in a learner DTO before submission:** `answer`, `correct`, `explanation`, `score`, the choice ids'
   meaning, the quiz's other versions (`forbiddenLearnKeys`).
3. **Autosave.** The client sends changed answers every 10 s, on a page change, on `visibilitychange` (hidden), and
   with `keepalive` on `pagehide`. The server accepts saves until `deadline + graceSec` and stamps `saved_at`.
4. **Resume.** Reopening the quiz (any device of the same student) returns the in-progress attempt with its saved
   answers.
5. **One per page without going back:** the API serves only the item at `cursor`; `next` saves it and advances. Earlier
   items are never served again until the review.
6. **Submit**, or the **sweeper** (every minute, in-process: attempts in progress past `deadline + grace` are finalized
   with what was saved, `auto_submitted`).
7. **Scoring** happens at submit, then results flow on (§8.9).

### 8.5 Grading, review and regrade

- **MCQ / true-false** are graded at submit. Types needing a human set `needs_grading`; the attempt's score is
  provisional until graded («بانتظار التصحيح»).
- **Review modes:**
  - `none`: «تم التسليم»;
  - `score`: score / max;
  - `answers_after_submit`: the learner's answers marked right or wrong (no key);
  - `full_after_close`: the key and the explanations, **only after `availableUntil`**, so answers cannot be passed to
    students still taking the quiz.
- **Regrade (P2).** When a key was wrong, the teacher edits the question (a new version), then «إعادة التصحيح». The
  dry run shows the score changes per attempt; apply re-scores the stored responses against the new version's key
  (stable choice ids). It writes `regraded_at` and an audit row, and updates the linked exam results.
- **Void and reopen.** «إلغاء المحاولة» needs a reason (audited); «إتاحة محاولة إضافية» adds one attempt for one
  student.

### 8.6 Anti-cheat flags (P2; flags only, never an automatic fail)

| Signal | Source | Shown as |
|---|---|---|
| The page hidden / the window blurred | `visibilitychange`, `blur` counts and total time | «خرج من صفحة الاختبار {{n}} مرة» |
| Fullscreen left (when the quiz asks for fullscreen; never on iPhone) | `fullscreenchange` | count |
| Copy / paste / context menu | events (blocked in the quiz area; counted) | count |
| Another tab of the same attempt | `BroadcastChannel` | flag |
| Reconnects / a device change mid-attempt | the server (device, IP hash) | flag |
| Fast answers | the server: the median time per question < `fastAnswerSec` | «إجابات سريعة جدًا» |
| Identical response patterns between attempts of one quiz (P3) | the analysis | pairs to review |

Teachers see flags in the attempts list and on each attempt, with an explanation that flags are signals, not proof.

### 8.7 Item analysis (P2)

Computed per quiz on demand (cached in `lrn_item_stats`, recomputed when attempts change), over finalized attempts.
Below **30 attempts** it shows «النتائج تقريبية لقلة عدد المحاولات».

| Statistic | Formula | Flag |
|---|---|---|
| Difficulty **p** | share of full-credit answers | < 0.20 or > 0.95 |
| Discrimination **D** | p(upper 27 %) − p(lower 27 %) by total score | < 0.20 |
| Point-biserial **r_pb** | corrected: the total excludes the item | ≤ 0 |
| Distractors | per choice: chosen by upper / lower / all | never chosen; chosen more by the upper group than the key |
| Quiz reliability **KR-20** | (k / (k − 1)) × (1 − Σpq / σ²), on dichotomous items | < 0.6 «ثبات منخفض» |

With pools, statistics are per question version across every attempt that drew it. The page links each flagged item to
its question for editing.

### 8.8 Import, export and print

- **Excel (P1).** The import store and xlsx reader (`import-export/parse/xlsx-reader.ts`, `xlsx/template-workbook.ts`)
  with a **question writer** of our own (a question plus its first version per row), the wizard's mapping step and a
  downloadable template.
  - Columns: «السؤال، أ، ب، ج، د، هـ، الإجابة، الدرجة، الصعوبة، الوحدة، الدرس، الوسوم، الشرح».
  - `$…$` and `$$…$$` in a cell become math nodes; `\ce{…}` becomes a chem node.
  - «الإجابة» accepts أ/ب/ج/د/هـ, A–E, 1–5 or several (`أ،ج`) for `mcq_multi`.
  - The review step shows rendered questions with their errors (bad LaTeX, no answer, a duplicate).
- **Word (P2), parsed in the browser** (the file never reaches the server whole). `fflate` unzips it, and our walker
  reads `word/document.xml`:
  - paragraphs and their numbering;
  - bold, italic, underline, subscript and superscript;
  - images (from `word/media`, through the image pipeline);
  - **OMML → LaTeX** (our walker: `m:f`, `m:sSup`, `m:sSub`, `m:sSubSup`, `m:rad`, `m:nary`, `m:d`, `m:func`, `m:acc`,
    `m:bar`, `m:m`, `m:eqArr`, `m:box`; anything else becomes a visible «[معادلة غير مدعومة]» marker);
  - choices detected by «أ) ب) ج) د)», «(أ)», «a)» or «1-»;
  - the key from a `*` before a choice, bold or highlighted text, or an answer table «الإجابات: 1-ب، 2-د».

  MathType objects (OLE) are reported: «حوّل معادلات MathType إلى معادلات Office ثم أعد الاستيراد». Questions are
  saved only after the review screen.
- **Export.** The bank to Excel in the same template (P2), and to `.docx` later (the `docx` package, MIT).
- **Print / PDF (P1).** `/print/learning/quiz/:id?form=A|B&key=1&sheet=1`, outside the shell like the receipts, with
  `@page { size: A4; margin: 15mm }`:
  - forms A and B from two fixed seeds;
  - an answer-key page;
  - a bubble sheet (P2);
  - KaTeX rendered in the page, and the browser's «حفظ بتنسيق PDF».

### 8.9 Results → «الاختبارات», the portal and WhatsApp

1. **Linking.** «تسجيل الدرجة في الاختبارات» on a quiz: the teacher picks groups (`exam:create`). For each group the API
   creates an exam through `ExamsService` (title = the quiz's, date = `availableUntil` or today, `max_score` = `scaleTo`
   or the quiz total, one `series_key` for the set) and a `lrn_exam_links` row.
2. **Writing results.** When an attempt is finalized and the student is enrolled in a linked group, the quiz score under
   `scorePolicy` (scaled) is upserted into `exam_results` (`note = «اختبار إلكتروني»`). Regrades and voids update it.
   Students who never attempted stay empty until the teacher marks them «غائب» there.
3. **Publishing** stays in «الاختبارات» («نشر النتائج»). The portal's results tab and the WhatsApp result messages work
   unchanged (F15).
4. **The guardian's «التعلّم» tab** shows each quiz's score at once (within the review mode), and progress.
5. **A weekly WhatsApp summary** to guardians (P3, optional) needs a new template kind (`wa_templates_kind_chk` widened)
   and Meta's approval.

---

## 9. Web UIs (Angular 22 + Taiga 5; Egyptian MSA; RTL first; 390 px first)

### 9.1 Staff (center back office, `features/learning/**`, lazy `LEARNING_ROUTES` under the shell)

The menu entry «التعلّم» shows only while learning is available (boot: `learning.available`) and the user has
`learning:teach` or `learning:manage`.

| Route | Screen | Content |
|---|---|---|
| `/learning` | «التعلّم» overview | usage vs limits (storage, this month's viewing, processing minutes) as meters with their source («حسب الباقة» / «حد خاص بالمركز»); the processing queue with ETAs; recent activity; protection alerts (manage) |
| `/learning/courses` | «المقررات» | cards and a list: status, teacher, learners, lessons, last update; filters; «مقرر جديد» |
| `/learning/courses/:id` | **course builder** | tabs: **المحتوى** (an outline tree: units and lessons; drag to reorder or move with the CDK; inline add «درس فيديو / درس نصي / ملف PDF / فيديو YouTube / اختبار إلكتروني»; status chips); **الإعدادات** (title, slug, summary, description in the editor, cover, teacher, subject, grade, visibility, «إتمام الدروس بالترتيب»); **الإتاحة** (the rules of §3.1 as rows, with the matching count «عدد الطلاب المتاح لهم: {{n}}»); **المتعلمون** (`ecms_course_learners`: progress, last activity, source); **التحليلات** (completion per lesson, average watch %, quiz averages); «نشر» with the publish checks listed |
| `/learning/lessons/:id` | **lesson editor** | by kind: **video** (upload with progress → processing with stage and ETA → a ready preview player; replace; poster); **YouTube** (paste a link → id, preview through the facade); **text** (the TipTap editor, full width); **PDF** (upload, «السماح بالتنزيل»); **quiz** (pick or create one). For every kind: title, notes (editor), «معاينة مجانية» (YouTube / text), release («متاح الآن / من تاريخ / بعد {{n}} يومًا / بعد الحصة رقم {{n}}»), «عدد مرات المشاهدة» (P2), protection «عادي / في التطبيق فقط» (P3), publish. Autosave of drafts, with «تعديلات غير محفوظة: {{n}}» and the unsaved-changes guard |
| `/learning/media` | «ملفات التعلّم» | videos, PDFs and images: size, status, used by, delete (refused while used), retry |
| `/learning/bank` | «بنك الأسئلة» | banks on the side; filters (grade, subject, unit, tags, difficulty, type, status); rendered stems; bulk actions (tags, status, move); «استيراد من Excel» (P1), «استيراد من Word» (P2) |
| `/learning/bank/questions/:id` | question editor | type; stem (editor with math, chem and image); choices (each a mini editor; correct toggles; pin; add or remove up to 10); points, scoring mode, difficulty, tags, unit / lesson; explanation; a live learner preview; history of versions; «مستخدم في {{n}} اختبار» |
| `/learning/quizzes/:id` | quiz builder | items (questions picked from the bank, pools with a candidate count), points, the settings of §8.3 with plain-language hints, «تسجيل الدرجة في الاختبارات», publish, «طباعة» |
| `/learning/quizzes/:id/attempts` | «المحاولات والتصحيح» | per student: attempts, score, time, flags; grading view (P3 types); void, reopen, regrade (P2); export to Excel (P2) |
| `/learning/quizzes/:id/analysis` | «تحليل الأسئلة» (P2) | §8.7 table, flags, distractor bars |
| `/learning/security` | «تنبيهات الحماية» (manage) | events by kind; search by watermark code («ابحث برمز الجلسة الظاهر في الفيديو المسرّب»); a student's sessions; device resets |
| `/learning/settings` | «إعدادات التعلّم» (manage) | enable; sign-in modes; guardians can study; allowed statuses; device limit; streams; watermark fields and opacity; keep sources; native HLS fallback; results to exams; completion %; the honest protection text (§6.8) |
| Student page tab «التعلّم» | (form extension, like «البوابة») | access sources per course; progress; attempts; devices with reset; «بيانات الدخول إلى التعلّم»: issue or reset the PIN (shown once, with «طباعة» of a slip: center name, the portal address, code, PIN, the QR of `https://<host>/portal/login?code=<code>`; **the PIN is never in the QR**) |
| `/print/learning/quiz/:id`, `/print/learning/credentials?ids=` | print pages | §8.8; credential slips in bulk for a group |

**Publish checks:**
- a course needs ≥ 1 published lesson and valid content;
- a video lesson needs its media `ready`;
- a quiz lesson needs a published quiz;
- a `public` course needs a slug and a summary.

### 9.2 Learner (portal SPA, `features/portal/learn/**`, inside the portal boundary)

| Route | Screen |
|---|---|
| `/portal/learn` | resolves the study scope: one student → their home; several → a picker (cards) |
| `/portal/learn/s/:id` | «مقرراتي»: «تابع من حيث توقفت» (the last lesson); course cards with a progress ring; locked courses below («غير متاح لك: استفسر من المركز»); upcoming quizzes |
| `/portal/learn/s/:id/c/:courseId` | the course: header (cover, teacher, progress); units as an accordion; lessons with icon, duration, state (✓ done, ▶ open, 🔒 with the opening date); the next step button |
| `/portal/learn/s/:id/l/:lessonId` | the lesson: the player (video, YouTube facade + postMessage progress, the PDF button, or the text body); notes; previous / next; «تم» for text and PDF lessons |
| `/portal/learn/play/:id/:lessonId` | **player only** (the desktop's protected pop-up, P3, and a minimal page for small screens) |
| `/portal/learn/s/:id/q/:quizId` | quiz intro: rules in plain words («لديك {{n}} دقيقة»، «عدد المحاولات: {{n}}»), previous attempts, «بدء الاختبار» |
| `/portal/learn/s/:id/a/:attemptId` | the quiz taker: a top bar with the timer (server-based; a polite warning at 5 and 1 min); the question with math rendered; choices as large tap targets; «السؤال {{i}} من {{n}}»; a question map (not in one-per-page without back); autosave state «تم الحفظ» / «جارٍ الحفظ…» / «غير متصل: سيتم الحفظ عند عودة الاتصال»; «تسليم» with a confirm listing unanswered questions |
| `/portal/learn/s/:id/a/:attemptId/review` | per review mode |

**The player component** (`ecms-lrn-player`; its core in `packages/client/learn` once it exists, else
`shared/learning-player/**`):
- hls.js with `workerPath: '/media/hls/hls.worker.js'`;
- `xhrSetup` / `fetchSetup` add the portal bearer **only** to same-origin `/api/` URLs, never to the CDN;
- `maxBufferLength: 30`, and `capLevelToPlayerSize`;
- native HLS when `MediaSource` (and `ManagedMediaSource`) are missing and `native_hls` is on;
- our controls (play, ±10 s, speed 0.75–2×, quality «تلقائي / 720 / 480 / 360», container fullscreen), keyboard
  shortcuts, captions later;
- the watermark (§6.5), the beats, resume, takeover and error messages, «تم تسجيل مشاهدتك».

**The guardian tab.** `/portal/s/:id?tab=learning` «التعلّم»: courses with progress, last activity, the quiz results
(score, date), with no lesson content. The existing «المنصة التعليمية» tab stays for the external LMS.

**Learner-facing sign-in.** `/portal/login` gains «الدخول بكود الطالب» (code + PIN, with `?code=` prefilled from the
slip's QR) when `learning.code` is on. The mobile-number flow is unchanged; its explanation changes when students may
sign in: «أدخل رقم محمولك أو رقم محمول ولي الأمر».

### 9.3 The public site (`/learn`, `/learn/<slug>`, ecms-site)

- **Paths.** `SITE_PATHS` gains `/learn` and `/learn/*` (English under `/en/*` already). The Caddy `(center_site)`
  matcher and `scripts/test/caddy-center-site.spec.ts` follow; the disjointness spec checks them against the SPA's top-level
  routes. The staff route `/learning` does not collide: `SITE_PATHS` never prefix-match, and on a center with a site the
  staff reach it under `/admin/learning`.
- **`/learn`** «التعلّم الإلكتروني»: the public courses (cover, title, summary, teacher, grade and subject, lesson count
  and total duration, a price text only if the center typed one in the course's «نص السعر»).
- **`/learn/<slug>`**: the description (rendered, math allowed), the outline (titles and durations only), free previews
  (text lessons rendered; YouTube through the existing facade), and two CTAs: «ابدأ التعلّم» (→ `/portal/login?next=
  /portal/learn`) and «استفسر عن الاشتراك» (→ `/register?learn=<slug>`, the existing inquiry form).
- **The payload budget.** `learn` ≤ 160 KB of the 512 KB:
  - at most 60 public courses (the newest first; the rest stay visible in the portal);
  - outlines of at most 120 lessons each («و{{n}} درسًا آخر»);
  - at most 2 free previews per course, each ≤ 8 KB of JSON.

  The snapshot builder measures and trims in that order, and the publish check reports it.
- **Header and home.** A header link «التعلّم الإلكتروني» while the catalog is non-empty, and a `learn-catalog` data
  block for pages (P2).
- **The `learn` whitelist** (`PublicLearnCatalog`): slug, title, summary, teacher display name (the public profile rule
  of `public-catalog.ts`), grade, subject, cover media id, counts, durations, outline titles, free preview docs, price
  text. **Never:** a learner count, a student, a quiz, a question, a media path of a non-preview lesson, a YouTube id of
  a non-preview lesson. Extends `CENTER_PUBLIC_FORBIDDEN_KEYS` with `questions`, `answer`, `attempts`, `learners`.

### 9.4 Console (`admin.ecms.tadreb.live`)

| Screen | Content |
|---|---|
| Center detail → «الحدود» | every whitelisted key: the effective value and its source, an override field (empty = inherit), a reason; audited |
| Plans → «حدود الباقة» | the same keys per plan (with units: GB, minutes) |
| Settings → «التعلّم» | availability (all / the listed centers), protected video availability, worker controls (pause, off-peak window, day duty, max queued per center) |
| «معالجة الفيديو» (P2) | the worker: state, the current job (center, stage, progress, paused and why), the queue, failures with reasons, throughput (lecture-hours / day), retry / cancel / prioritize; the API p95 and memory |
| «استهلاك التعلّم» (P2) | per center and month: storage, estimated egress, play hours, transcode minutes vs limits; CSV export |

---

## 10. Privacy and the DPIA

This chapter extends `docs/PORTAL.md` and `docs/PRIVACY.md`. **The lawyer reviews it before the first center beyond the
demo pilot**; statements marked **[legal]** need the lawyer, **[owner]** an owner decision.

### 10.1 What changes

The portal stops being read-only:
- learners **write** progress and quiz answers;
- learners **sign in themselves**, including minors, by their own number or a center-issued code;
- playback keeps **security records** (sessions, devices, events);
- the video's watermark shows the learner's name and code on their own screen.

**This is a material change, so it needs new notices.** The explorations called them "notices v3". **This plan makes
them learning addenda instead** (`packages/shared/src/learning-notices.ts`, versioned exactly like
`portal-notices.ts`):
- **A global v3 would force every guardian of every center to accept again** at their next call (the guard compares with
  the current version), even in centers that never turn learning on.
- **An addendum is asked only where learning runs:** by the owner when enabling it, by an identity on its first entry
  into «التعلّم».
- **The lawyer's review of the portal notices** (`docs/PORTAL.md` §13 item 1) will produce a portal v3 anyway. That v3
  may fold the addenda in; accepting it then records both.

| Notice | Asked of | Adds |
|---|---|---|
| **Learning privacy addendum** (`LEARNING_PRIVACY_NOTICE` v1; recorded in `portal_identities.learning_notice_version` + `_at`) | every identity, on its first entry into «التعلّم» (learner area or the guardian's tab), and again after a new version | learning data: progress, quiz answers and scores, viewing sessions (time, device, approximate network: HMACs only), protection events; the watermark; that students may sign in themselves; that YouTube lessons load from YouTube (Google) when the learner presses play; the retention periods below; that guardians see the progress and results of their children |
| **Learning processor addendum** (`LEARNING_PROCESSOR_NOTICE` v1; recorded in `lrn_settings.processor_notice_*`) | the center **owner**, before enabling learning (a DB check refuses `enabled` without it) | the same processing on the center's behalf; DigitalOcean Spaces + CDN as a sub-processor for learning files; the honest protection limits (§6.7); the center's confirmation that **a student under 18 signs in only with the guardian's knowledge** and that codes and PINs are handed to the student or the guardian; that teachers see their own courses' learners |

**The wording** is owned by WP L-P (§13). The portal's notices (v1, v2) stay word for word and v2 stays current.
Learning cannot be enabled until the owner accepted the processor addendum, and no learning data is shown before the
identity accepted the privacy addendum (a code identity sees the portal notice and the addendum one after the other at
its first sign-in).

### 10.2 Inventory

| Data | Purpose | Who sees it | Kept (§10.3) |
|---|---|---|---|
| Progress (`lrn_progress`: positions, watched ranges, completion) | resume, completion, the teacher's and the guardian's view | the learner, their guardians (summary), the center's staff with access to the course | R42 |
| Quiz attempts and answers, scores, flags | assessment | the learner (per review mode), guardians (scores), teachers of the course (`quiz:grade`) | R42 |
| Playback sessions (ids, times, device ref hash, ip / ua HMACs, counters, watermark code) | concurrency, devices, tracing a leak | the center's `learning:manage` | R40 |
| Protection events | abuse investigation | `learning:manage` | R41 |
| Learning devices (labels, first / last seen) | the device limit | the learner (their own), `learning:manage` | R43 |
| Code identities and PIN hashes | sign-in without a mobile | nobody (hash only); staff see «مُفعّل / غير مُفعّل» | the portal's R23; PIN: until disabled or the student deleted |
| Uploaded files (videos, PDFs, images) | teaching content: **the center's**, not personal data, except a teacher's image / voice in a lecture | per access rules | while used; sources R44 |
| Usage counters (platform) | limits and billing | the platform | R45 |

### 10.3 Retention (`learning/retention.ts`, on `registerDailyCenterHook`, batched like `portal/retention.ts`)

| Rule | Data | Kept |
|---|---|---|
| **R40** | `lrn_play_sessions` | 90 days |
| **R41** | `lrn_security_events` | 180 days (the access log's R18) |
| **R42** | progress, attempts, answers | while the student record exists, and at most **3 academic years** after the last activity **[owner]**; deleted with the student; «حذف بيانات التعلّم لهذا الطالب» (staff, audited) |
| **R43** | `lrn_devices` | a released device 30 days after release; an unused one 12 months after its last use |
| **R44** | video sources | `keep_source_days` after ready (default 30); deleted media's files purged from Spaces within 7 days; abandoned uploads 2 days |
| **R45** | `learning_usage_daily` | 400 days |
| — | opened content keys in memory | 5 minutes (never persisted in clear) |

Changing any period stated in a notice needs a new notice version.

### 10.4 Risks and controls (DPIA additions)

| Risk | Control |
|---|---|
| Profiling minors through viewing analytics | per-second logs are never stored: progress keeps watched ranges and totals only; sessions are deleted after 90 days; teachers see per-lesson aggregates and completion, not minute-by-minute timelines |
| False accusations from anti-cheat flags | flags are signals with an explanation, never an automatic fail; only staff with `quiz:grade` see them |
| The watermark exposes a learner's name when a recording leaks | the learner's own data on their own screen; the default fields are the first name and the code (no phone); the purpose (deterring leaks) is in the notice **[legal]** |
| Minors signing in alone | the center's confirmation in the processor notice; guardians can block a student's own number («منع الوصول»); code identities are issued and revoked by staff |
| Guessable student codes | PIN required, locks per code and IP, the same timing for every outcome, HMACs only in the attempts |
| YouTube as a third party | loaded only on press (facade), `youtube-nocookie.com`, named in the learning privacy addendum **[legal]** |
| Cross-border transfer (Spaces region, CDN edges) | as `docs/PRIVACY.md` §5; the learning bucket in the same region as the media bucket **[owner]** |
| Teachers seeing other teachers' learners | `teacherScope()` on every staff route; specs |

**Data subject requests.** The portal's erase («حذف بيانات البوابة لهذا الرقم») also removes the identity's devices
and sessions. The learner's own records (progress, attempts) are **the center's educational records**, so they are erased
by the staff action R42, not by a guardian's self-service erase **[legal]**. An access request is answered by the staff
export of the student's tab (P2).

---

## 11. Security

### 11.1 CSP per surface (Caddy `common.caddy` / `center.caddy` fail-open copies; ecms-site `csp.ts`)

| Surface | Directives added (only while the origins are set; otherwise byte-identical to today) |
|---|---|
| **Portal** (`/portal`, `/portal/*`), matched before the general SPA policy | `connect-src 'self' {LEARN_CDN}`; `media-src 'self' blob: {MEDIA_CDN} {LEARN_CDN}`; `img-src … {LEARN_CDN}`; `worker-src 'self'`; `frame-src https://www.youtube-nocookie.com` |
| **Staff SPA** (center hosts) | `connect-src 'self' {LEARN_S3_ORIGIN} {LEARN_CDN}` (uploads and previews); `media-src` and `img-src` + `{LEARN_CDN}`; `worker-src 'self'`; `frame-src https://www.youtube-nocookie.com` |
| **Console** | unchanged (no player, no upload) |
| **Center site** `/learn*` | `img-src` + the media CDN (already); `frame-src` youtube-nocookie only with a facade (already); KaTeX CSS and fonts are self-hosted (`style-src 'self' 'unsafe-inline'` and `font-src 'self'` already) |
| **API answers** | playlists `application/vnd.apple.mpegurl`; keys `application/octet-stream`; all `no-store`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin` |
| **The app (Phase 8)** | its CSP gains `{LEARN_CDN}` in `connect-src` and `media-src` (D24) |

**No `unsafe-eval`, no `blob:` workers** (hls.js `workerPath`), no third-party script. The step-0 spike proves MathLive,
TipTap and KaTeX under these policies. The Caddy spec pins both variants (with and without the env).

### 11.2 XSS in content

- **The model:** JSON only, strict zod on write, two renderers that escape everything and never accept HTML.
- **KaTeX:** `trust:false`, so no `\href`, `\url`, `\includegraphics` or `\htmlClass`.
- **Links and images:** links `https:` only; images resolve only our media ids; no `style` attribute in the model
  (alignment and widths are enums); SVG only as `<img>` from a sandboxed path.
- **The editor is not a security boundary:** the server's validation is.
- **Specs:** a fuzz corpus of hostile docs (unknown nodes, `javascript:` links, giant LaTeX, `\gdef` loops, deep
  nesting, RTL override characters in text) through validation and both renderers; a snapshot of the escaping.

### 11.3 Answer-key leaks

- Learner DTOs are whitelists.
- `forbiddenLearnKeys(payload, phase)` fails on `answer`, `correct`, `isCorrect`, `explanation`, `key`, `score`,
  `points` (before submit), `versions` and `bank`. It runs in every learner spec and in an e2e over the network log of a
  full attempt.
- One-per-page serves only the current item.
- Full review only after the quiz closes.
- The print endpoint is staff only.
- The bank never reaches a learner except through an attempt's layout.
- Images in questions are content-addressed public files: a URL reveals nothing until the attempt shows it.

### 11.4 Quota abuse and upload safety

- **Size.** The declared size is reserved before any URL is issued. `ListParts` and `HEAD` must equal the declaration; a
  bigger object is deleted and the media failed.
- **Time and rate.** Presigned URLs live 1 h. At most 3 open uploads per center, and 30 upload starts per user per hour.
- **Abandoned uploads.** Aborted daily, and by the bucket lifecycle.
- **Duration and processing.** The duration limit is enforced by the worker's probe; transcode minutes are budgeted per
  month.
- **Images and PDFs.** Images go through `checkMediaImage`; PDFs are checked by magic bytes and size. PDFs are never
  rendered by the server.

### 11.5 Key and token leakage

- **Content keys.**
  - Sealed with the KEK (`ECMS_SECRET_KEY`, AAD-bound to the center, the media, the attempt and the group).
  - Opened in memory only, never logged: a log-scrub spec greps every log line of a full playback e2e for the key
    bytes' base64 and hex.
  - Answered only with `no-store`.
  - Rotation every 60 s limits one leaked key to one minute.
  - KEK rotation reuses `ECMS_SECRET_KEYS_OLD` + a `learning-reseal` CLI.
- **The worker token.**
  - Stored as a sha256 in `api.env`; the token lives only in `transcode.env` (0640).
  - Rotated by adding the new hash, then removing the old one.
  - Optional IP allowlist.
  - It grants only the worker routes. Even fully leaked, it yields presigned URLs for queued jobs; it never yields
    another center's data, the KEK, DB access or a key outside a job.
- **Session ids and tickets.** Scrubbed from logs (F21). Tickets are HMACs bound to the session; a session dies with the
  device.
- **SSRF.** The worker fetches only the URLs the API signed, and refuses any host but `LEARN_S3_ENDPOINT`'s.
- **ffmpeg.** The sandboxed unit (§5.6). An exploit would hold one job's source, the presigned URLs of that job and the
  worker token: the token is rotated on any incident.

### 11.6 Authorization matrix (specs)

- Teacher A never reads or writes teacher B's course, bank, quiz, attempts or learners.
- A follow-only identity never starts playback or an attempt.
- A code identity never reads attendance, marks or money.
- `paid_*` rules are refused to teacher-limited users.
- Every learner route answers 404 for a student outside the scope.
- Staff preview sessions never count toward a student's devices.
- The console's limits editor is audited.

---

## 12. Performance and capacity

### 12.1 The VPS (2 vCPU, 1962 MB) and the 4 GB recommendation

| Process | Memory today | With Phase 9 |
|---|---|---|
| ecms-api | RSS ~180 MB, `MemoryMax=650M` | +30–60 MB (KaTeX server, session maps, key and playlist LRUs, the progress buffer) |
| ecms-site | ~118 MB | +10–20 MB (KaTeX in the renderer, the learn catalog) |
| Caddy | ~59 MB | unchanged |
| ecms-transcode | — | typical 250–450 MB while encoding 720p; **hard cap 700 MB** |
| Page cache, backups, sshd | the rest | squeezed while encoding |

With the worker at its cap, the box has little headroom left. **Hence the strong recommendation: resize to 4 GB
(`docs/OPS.md` §7, then §8) before video uploads at scale.**

Until then the guard rails do the work:
- `MemorySwapMax=0`, so the worker never pushes the API into swap;
- the memory pause (§5.6);
- the worker's OOM kills only itself.

### 12.2 DB connections and writes

- **No DB write per heartbeat.** Liveness lives in memory (D18), mirrored every 60 s in one multi-row `UPDATE` per
  center.
- **Progress is coalesced.** A per-process buffer keyed by (tenant, student, lesson) merges positions and watched ranges.
  It is flushed every 30 s per center as one `INSERT … ON CONFLICT DO UPDATE SET watched = lrn_progress.watched +
  excluded.watched, …` and at shutdown (`drain.ts`). Losing ≤ 30 s of progress on a crash is accepted.
- **Key requests** read only memory: the session, the opened-key LRU and, at most once per 5 min per media, the sealed
  keys.
- **Quiz autosaves are durable writes** (≤ 1 per 10 s per attempt, batched). For example, 500 students in one quiz is
  ≈ 50 writes/s at worst for a short burst, within `TENANT_POOL_MAX = 3` per center.
- **The access function** runs once per learner page load.
- **Analytics** are on-demand queries with an index on `(course_id, student_id)`; item analysis is cached.
- **Pools.** No new pool: the in-process jobs (flush, sweeper, retention) borrow the center pools through the existing
  helpers, and nothing holds a connection during a network call.

### 12.3 Request rates and throttles

- **One viewer** ≈ 2 beats + 1 key + a few playlist requests per minute.
- **A class of 40 behind one NAT** ≈ 150 requests/min, against the per-IP 300/min that F7 shares with everything else.
  So the playback routes skip the IP bucket and get per-session limits: beats 6/min, keys 20/min (the velocity rule is
  stricter), playlists 10/min. Quiz saves get 60/min per attempt.
- **Load test (gate).** 300 concurrent simulated viewers and 300 quiz takers on one center against a local stack sized
  like the VPS (`docker --cpus 2 --memory 2g`). Pass: p95 < 150 ms on beats and keys, no 5xx, DB connections ≤ the
  pool, API RSS < 400 MB.

### 12.4 CDN bandwidth, storage and costs (DigitalOcean Spaces: $5/month includes 250 GiB stored and 1 TiB transfer for the account, then $0.02/GiB stored and $0.01/GiB transferred; verify on the invoice that CDN egress counts as transfer)

| Item | Estimate |
|---|---|
| One viewer-hour | 720p ≈ 0.85 GB · 480p ≈ 0.45 GB · 360p ≈ 0.26 GB |
| One stored lecture-hour (720 + 480 + 360 + poster) | ≈ 1.6 GB (+1.6 GB for 1080p); its source while kept ≈ 0.5–2 GB |
| Small center: 100 students × 8 h/month at 720p | ≈ 0.7 TB/month: within the 1 TiB if alone |
| Medium: 500 × 20 h, a 720p / 480p mix | ≈ 6.5 TB ≈ **$55/month** of transfer beyond the included TiB |
| Large: 500 × 30 h at 720p | ≈ 12.8 TB ≈ **$120/month** |
| 100 lecture-hours stored | ≈ 160 GB (+ sources for 30 days) |

**Egress is estimated, not measured** (the CDN gives no per-path logs). Each session's figure is the minimum of the
player's reported bytes and (groups served × 60 s × the highest bitrate served). It is summed into
`learning_usage_daily`, then compared with the account's invoice monthly to calibrate.

**The plans must carry `learningBandwidthBytes`** so a heavy center pays for its viewing (an owner item: values and
pricing).

### 12.5 Client budgets

- **The learner's chunks** (course and lesson pages, without the player) ≤ 60 KB gz.
- **The player** ≤ 180 KB gz (hls.js light build where possible).
- **KaTeX** ≈ 75 KB gz JS + CSS, loaded only when a doc has math.
- **The authoring chunk** (TipTap, MathLive and the cropper) is staff-only and lazy, with no budget beyond «لا يؤثر على
  الصفحات الأخرى». A bundle spec checks that the portal's chunks never include TipTap or MathLive.
- **The site.** `/learn` pages keep Lighthouse mobile ≥ 95 and HTML ≤ 40 KB gz.

---

## 13. Work packages

### 13.1 Step 0 (the lead, `p9-0`, from the int HEAD after cart go-live), recorded in CONTRACTS «Phase 9 — step 0»

1. **`packages/shared/src/learning/**`** (new, exported from the index):
   - `perms.ts`: `LEARNING_PERMS`, `canTeach`, `canManageLearning` (never teacher-limited), `canGradeQuiz`; plus the
     `SPECIAL_PERMS` entries and the `SEEDED_ROLES` additions in `perms.ts`.
   - `content.ts`: the zod doc schema, its limits, `docText()`.
   - `katex-options.ts`: `OPTS`, `freshMacros()`.
   - `palettes.ts`: types and the group list; the entries are W1's.
   - `dto.ts`: every DTO of §4.
   - `quiz.ts`: settings, types, `scoreResponse()` (pure, shared by the API and the tests).
   - `media.ts`: statuses, failure codes, upload DTOs.
   - `playback.ts`: `LEARNING_PLAYBACK` (every number of §6.2–6.4).
   - `worker-protocol.ts`: zod for every call of §4.6, `WORKER_PROTOCOL = 1`.
   - `errors.ts`: `LEARNING_ERRORS`.
   - `forbidden.ts`: `forbiddenLearnKeys()`.
2. **The other shared files:**
   - `limits.ts`: the whitelist, defaults and `resolveLimitValue()` (§2.4);
   - `platform-settings.ts`: `learning` (§2.5);
   - `portal.ts`: `PortalLinkKind` + `code`, `PORTAL_ROUTE_KEYS` + `learn`, `PortalAuthConfig.learning?`, the
     `learnerIds` contract;
   - `site/center-dto.ts`: `PublicLearnCatalog`, `CenterSitePayload.learn?`, the forbidden keys;
   - `site/paths.ts`: `SITE_PATHS` + `/learn`, `/learn/*`;
   - `api.ts`: `BootResponse.learning?` = `{available, video, app}`, absent while learning is off (the staff menu, the
     portal shell and Phase 8's `learn` tab read it: D24);
   - `routes.ts`: `API.learning.*`, `API.portal.learn.*`, `API.worker.*`, `API.platform.limits.*`;
   - `testids.ts`: `TID.learning.*`, `TID.portal.learn.*`.
3. **Both migrations' full DDL** (§2.1–2.3, the access functions of §3.2 included) + `tenant.schema.ts` /
   `platform.schema.ts` + drizzle meta. No WP edits a migration; a WP that needs a column asks the lead.
4. **API scaffolding:**
   - `auth/decorators.ts`: `PortalPlay()` (gate value `play`) and `WorkerApi()` (key `ecms:worker`);
   - an empty `learning/learning.module.ts` registered in `app.module.ts`;
   - `config/env.ts` + `deploy/api.env.example`: `LEARN_S3_{ENDPOINT,REGION,BUCKET,KEY,SECRET}`, `LEARN_CDN_BASE`,
     `LEARN_WORKER_TOKEN_SHA256`, `LEARN_WORKER_ALLOWED_IPS`, `LEARN_APP_MIN_VERSION`;
   - the route-inventory keys.
5. **Web seams:**
   - `app.routes.ts`: `learning` → `LEARNING_ROUTES` (inside the shell), and `print/learning/*`;
   - `features/portal/portal.routes.ts`: `learn` → `LEARN_ROUTES`;
   - the staff nav entry predicate;
   - the student-page form-extension slot.
6. **Spikes** (a throwaway branch `p9-spike`; results in CONTRACTS «S»):
   - **S1:** TipTap 3 + ngx-tiptap 15 on Angular 22.2.1 zoneless, under the production CSP.
   - **S2:** MathLive 0.111.0 under the CSP (no `unsafe-eval`); KaTeX 0.19 fonts from `/media/katex/`.
   - (S3 and S4 belong to P2, protected video: **deferred** at step 0 by the owner's decision of 2026-10-21; they run at
     P2's start, before L-V1 / L-V2 / L-W4.)
   - **S3:** hls.js with `workerPath` playing AES-128 fMP4 with key rotation in Chrome, Firefox, Edge, Safari macOS,
     iPhone with iOS 17.1+ (ManagedMediaSource) and iOS 16 (native HLS with the ticketed key URIs), and Android Chrome.
   - **S4:** the local ffmpeg 6.1.1 benchmark of a 60-min lecture through the ladder, under
     `systemd-run --user --scope -p CPUQuota=100% -p MemoryMax=700M -p MemorySwapMax=0`: wall time, peak RSS. This is
     the first calibration of §5.10.
7. **Gate G0:**
   - shared builds and everything typechecks;
   - both migrations on a fresh DB **and** on a copy of production's state, and a rerun changes nothing;
   - **the rollback rehearsal**: the previous release's API runs its portal specs against the migrated DB, with code
     identities present;
   - the old suites pass;
   - the spikes pass, or the plan changes.

### 13.2 The packages (exclusive ownership; worktrees `~/ecms-wt/s-l9*`, ports assigned at step 0)

**P1**

| WP | Owns (exclusive) | Depends | Gate | Size |
|---|---|---|---|---|
| **L-A1 access, settings, limits** | `apps/api/src/learning/{settings,access,retention}/**`, `apps/api/src/core/limits/**`, the `quotaLimits()` hunk in `cms/center/media.service.ts` (and the comment fix in `center-blocks.ts`), `test/learning/{access,settings,limits,retention}*.spec.ts` | 0 | the rule matrix (every kind × in / out of window × status), the query-plan spec of `ecms_course_access` / `ecms_course_learners`, money rules refused to teachers, retention boundaries | M |
| **L-A2 learner identity** | `portal/data/access.service.ts`, `portal/contracts.ts`, the scope hunk of `portal/portal-auth.guard.ts`, `portal/auth/{code-sign-in.ts (new), identities.ts, limits.ts}`, the code route hunk of `portal-auth.controller.ts`, `portal/auth/portal-me.controller.ts` (PIN change), `portal/portal-config.ts`, `learning/credentials/**`, `test/portal/{scope,code}*.spec.ts` | 0 | **every existing portal spec unchanged**; the scope table of §3.3; code locks and timing floor; `PortalAuthConfig` byte-identical while off | M |
| **L-A3 authoring + files** | `learning/{authoring,media}/**` (minus video jobs), `core/storage/{object-store,spaces-store}.ts` (presign GET/PUT, multipart, `ListParts`, ranged GET), `core/storage/learn-store.ts`, `test/fakes/fake-s3.ts` (multipart, presign), `test/learning/{authoring,uploads,images}*.spec.ts` | 0 | content validation fuzz; quota reservation race (two uploads, one slot); `ListParts` mismatch; teacher scoping; fake-S3 multipart | L |
| **L-A4 learner API** | `learning/learner/**` (catalog, course, lesson, PDF links, progress buffer + flush, the guardian summary), `test/learning/learner*.spec.ts` | A1, A2 | the gates of §3.4; `forbiddenPortalKeys` + `forbiddenLearnKeys` over every answer; flush coalescing and `drain` | M |
| **L-Q1 quiz engine** | `learning/quiz/**` (bank, versions, quizzes, publications, attempts, sweeper, scoring, exams link, Excel import writer, print DTO), the import-target hunk in `import-export/**`, a create helper hunk in `modules/marks/exams.service.ts`, `test/learning/quiz*.spec.ts` | 0 | seeded selection determinism; key never served (walker); deadline + grace; one-per-page cursor; exams upsert; Excel round trip with LaTeX | L |
| **L-S1 site catalog** | `cms/center/public-learn.ts` (new) + the `learn` hunk of `snapshot.ts`, `site-kit/learning-render.ts`, `site-kit/learn/**` (pages), the route hunk of `site/center-handler.ts`, `test/site/learn*.spec.ts`, `e2e/site-learn.spec.ts` | A1 (published courses), 0 | payloads byte-identical while off; the budget trimming; whitelist walker; Lighthouse ≥ 95; KaTeX SSR escaping snapshot | M |
| **L-W1 content kit (web)** | `apps/web/src/app/shared/learning-content/**`, `shared/learning-editor/**` (TipTap, nodes, the math popover, MathLive, palettes data in `packages/shared/src/learning/palettes.ts`, the image crop), `scripts/sync-learning-assets.mjs` (KaTeX and MathLive fonts into `public/media/`), the web dependencies, the `angular.json` assets hunk | 0, S1, S2 | renderer and editor unit specs; paste sanitization specs; bundle split (no TipTap or MathLive in portal chunks); axe on the editor | L |
| **L-W2 staff UI** | `features/learning/**`, the student-tab extension, `print/learning/*` pages, the nav entry, `public/i18n/*/learning.json`, `e2e/learning-staff*.spec.ts` | W1; A3, Q1 for live e2e | e2e: course → lessons → access → publish; bank → quiz → print; teacher scoping in the UI; axe 0 serious; 390 px | L |
| **L-W3 learner UI** | `features/portal/learn/**`, `features/portal/student/portal-learning.tab.ts` + the tab hunk, the login code hunk, the home redirect hunk, `public/i18n/*/portal.json` (learn keys), `e2e/portal-learn*.spec.ts` | W1, A2, A4, Q1 | e2e (Chromium + WebKit, 390 × 844): code sign-in → course → text / YouTube / PDF lesson → quiz (resume after reload, the deadline) → review; guardian tab; the portal boundary spec | L |
| **L-C1 console** | `features/admin/**` (limits editors, the `learning` settings section), `platform/limits/**`, `test/platform/limits*.spec.ts`, `e2e/admin-learning.spec.ts` | A1 | audit rows; the resolver's sources; the tenant cache bump | S–M |
| **L-X infra (P1 part)** | `deploy/caddy/{common,center,files}.caddy` (CSP hunks, the `/learn` matcher, the `mediaMiss` widening), `deploy/local-caddy/*`, `scripts/test/caddy*.spec.ts`, `scripts/ops/learning-bucket.mjs`, `docs/OPS.md` «التعلّم» sections | 0 | `caddy validate`; CSP pinned with and without the env; the center-site path spec | S–M |
| **L-P privacy and docs** | `packages/shared/src/learning-notices.ts` (the texts of the two addenda), `docs/{PORTAL,PRIVACY}.md` chapters, `docs/LEARNING.md` (new), the help articles (CMS seed hunk), `docs/design/copy/learning/**` (the claims copy) | 0 | the MSA review; the claims audit; notice version rules (the portal's v1 and v2 unchanged, v2 still current) | M |

**P2**

| WP | Owns (exclusive) | Depends | Gate | Size |
|---|---|---|---|---|
| **L-V1 video API** | `learning/video/**` (jobs, the worker controller, key sealing, play sessions, playlists, the key route, devices, events, usage, the bandwidth policy, the play guard), the `SECRET_PATHS` + p95 hunks of `core/http/request-log.ts`, `test/learning/video*.spec.ts`, `test/fakes/fake-worker.ts` | A3, A2 | the protocol contract suite (every call, replays, lease loss); key-access rules of §6.3 (window, rate, budget); takeover; device limit; log-scrub of keys; playlists against the hls.js parser | XL |
| **L-V2 the worker** | `apps/transcode/**`, `deploy/systemd/ecms-transcode.service`, `scripts/deploy-transcode.sh`, the pause hunks of `scripts/deploy.sh` and `deploy/ecms-backup.sh`, the `scripts/test/deploy.spec.ts` hunk, `docs/OPS.md` §transcode | V1 (protocol), S4 | unit specs (guard rails as pure functions over fake `/proc` readings, the duty cycle, the off-peak window, the disk floor, cleanup on every exit); an end-to-end run against the local stack with a 2-min sample under the unit's limits; `systemd-analyze verify` | L |
| **L-W4 player** | `packages/client/src/learn/**` (or `apps/web/src/app/shared/learning-player/**` until Phase 8's `packages/client` exists), `public/media/hls/**`, the player in W3's lesson page (a hunk) | V1, S3 | e2e with a local fake CDN: play, seek, quality, takeover, expiry, tamper → stop; WebKit native HLS path; watermark motion and fullscreen container | L |
| **L-Q2 quiz P2** | regrade, item analysis, anti-cheat events, Word import (`shared/learning-editor/word-import/**`), Excel export, bubble sheet | Q1, W2 | the analysis formulas against a fixture with known values; the OMML corpus; regrade dry run = apply | L |
| **L-C2 console P2** | «معالجة الفيديو», «استهلاك التعلّم» | V1 | e2e | S |

**P3**

| WP | Owns | Depends | Size |
|---|---|---|---|
| **L-M app learning** | `apps/mobile/src/app/features/learn/**`; `unwrapKey` in `capture-guard` (with the Phase 8 owner); device-key registration; Play Integrity / App Attest checks | Phase 8 M1, M3, W4 | L |
| **L-DK desktop** | `PROTECTED_PATH_PREFIXES`; the desktop-proof spike (jointly) | Phase 8 D | S–M |
| **L-D diagrams and chemistry** | the annotation tool, OpenChemLib, the SVG serving rule (the `files.caddy` hunk via L-X) | W1 | L |
| **L-T more question types** | §8.2 P3 types, manual grading UI | Q2 | M–L |
| **L-DRM** | `repackage_drm`, licenses, Shaka Player | the agreements | XL |
| **L-RTL spike** | §7.5 | W1 | S |

**L-Q integration**, once per phase (branch `p9-int`): merges, gates, the adversarial security review, the claims
audit, the capture tests (§15.3), the rollout rehearsals.

**Order.**
- **P1:** step 0 → A1, A2, A3, Q1, W1, X and P in parallel → A4, S1 and C1 → W2 and W3 → Q.
- **P2:** V1 → V2 and W4 → Q2 and C2 → Q.

**Shared-file etiquette.**
- `config/env.ts`, the migrations, the schemas and `packages/shared` contracts: step 0 only.
- **`portal/portal-auth.guard.ts` is also Phase 8 A2's.** Whichever lands second rebases; the hunk is recorded in
  CONTRACTS «Phase 9 — L-A2».
- `snapshot.ts`, `center-handler.ts`, `media.service.ts`, `exams.service.ts`, `request-log.ts`, `deploy.sh` and
  `ecms-backup.sh` take small, separate hunks, each listed in CONTRACTS.
- Caddy is L-X's alone.

---

## 14. Phasing

| Phase | Ships | Exit criteria |
|---|---|---|
| **P1: the LMS core** | courses, units, lessons (YouTube, PDF, text with math and images); access rules + grants; the learner area; student self sign-in (own mobile, code + PIN); the guardian tab; the public `/learn` catalog; storage limits (images, PDFs) with the console editors; the MCQ bank (versions stored), quizzes (pools, shuffles, server timers, attempts, autosave and resume, one-per-page, review modes, MCQ auto-grading); Excel import; print; results → «الاختبارات»; the learning notices (privacy and processor addenda) | §15.2 gates; the demo pilot for 2 weeks with a real teacher; the lawyer's review of the addenda |
| **P2: protected video** | the upload pipeline (multipart), the worker on the VPS (with the owner's approval), AES-128 HLS, sessions, keys, velocity, one playback at a time, devices, the watermark, «تنبيهات الحماية», the bandwidth policy, the console's worker and usage pages; plus Word import, regrade, item analysis, anti-cheat flags, Excel export | the benchmark; the rip and capture tests (§15.3) with written results; **the owner's approval of the protection copy**; the VPS RAM recommendation decided |
| **P3: apps and depth** | app-only playback in the Phase 8 apps (Android `FLAG_SECURE`, iOS detect + cover; device-wrapped keys; attestation); desktop protected windows (standard lessons; app-only after the proof spike); diagram annotation; OpenChemLib; more question types; the DRM upgrade when agreements arrive; the Arabic notation spike | per item; the capture claims only after their device tests pass |

**The order relative to Phase 8.**
- P1 and P2 do not need Phase 8. The only shared files are the portal guard (rebase etiquette) and the player core's
  home (`packages/client`, else a web folder moved later).
- P3 needs Phase 8's app (M1, M3) and desktop (D).
- If Phase 8 is built first, Phase 9 takes the next migration numbers and the player core starts in `packages/client`.

---

## 15. Rollout and verification

### 15.1 Rollout (a backup before each step; `scripts/deploy.sh` only; nothing built on the VPS)

1. **R1: P1 code, switched off.** The platform `learning` setting lists no center. Verify:
   - every center's `PortalAuthConfig` and site payload are byte-identical to before;
   - the route inventory is as reviewed;
   - a production smoke test, and a browser check with 0 console errors under the real CSP.
2. **R2: the demo pilot.**
   - The owner lists `demo` in `learning`.
   - The demo's owner accepts the learning processor addendum, then enables learning.
   - A sample course, a PIN slip, a student signs in by code; a quiz linked to an exam; the site's `/learn`.
   - The lawyer's review of the addenda runs in parallel. **No other center before it.**
3. **R3: P2 infrastructure, with the owner.**
   1. The learning bucket, its CDN, CORS and lifecycle (`learning-bucket.mjs`).
   2. `api.env` keys (backed up first), then the Caddy CSP set (`deploy-caddy.sh`, with probes).
   3. **The worker install** (§5.8), off-peak, with the owner present. Then the benchmark.
4. **R4: protected video on the demo.**
   - The owner lists `demo` in `learning.video`.
   - A real lecture uploaded and processed; the tests of §15.3 run and are written up in `docs/LEARNING.md` §«نتائج
     اختبارات الحماية».
   - **The owner approves the protection copy (§6.8)**; only then does the help article go live.
5. **R5: more centers**, per plan, once the owner has set the limits and the pricing, and has decided the 4 GB upgrade
   (strongly recommended before several centers upload).
6. **R6: P3 items**, each behind its own switch and its capture tests.

**Rollback.**
- Learning off: the platform setting, or the center's switch. Uploaded files and data stay.
- The worker: `systemctl disable --now ecms-transcode`.
- The code: `deploy.sh --rollback` (expand-only migrations; code identities rehearsed in G0).
- Caddy: `deploy-caddy.sh --rollback`.

### 15.2 Verification gates

1. **Static and unit.**
   - Typecheck everything; the Arabic lint; the full vitest with 0 failures.
   - The new specs of every WP (§13.2).
   - CSP pins.
   - The route inventory.
   - The portal boundary spec.
   - Bundle checks (§12.5).
2. **Migrations.**
   - Fresh, production copy and rerun.
   - The previous release against the migrated DB.
   - The lock behaviour under load (the 0010 harness).
3. **e2e (front door, Chromium + WebKit, 390 and 1440).**
   - Every existing suite unchanged.
   - New: `learning-staff`, `portal-learn`, `site-learn`, `admin-learning`, and in P2 `learning-video` (a fake CDN plus
     the real worker on a 2-min sample).
4. **Security.**
   - The authorization matrix (§11.6).
   - The content fuzz corpus.
   - `forbiddenLearnKeys` over the network log of full attempts.
   - Key log-scrub.
   - Ticket forgery, cross-session and expired.
   - Velocity and budget.
   - Presign scope: the worker cannot sign a path outside its job.
   - An independent adversarial review per phase.
5. **Performance** (§12.3): the load test; the API's p95 and RSS while the worker encodes (the worker must pause and the
   API's p95 stay < 150 ms); Lighthouse ≥ 95 on `/learn` pages.
6. **Privacy.**
   - Retention boundaries.
   - The portal notices unchanged (v2 current); both learning addenda shown, accepted and enforced (403 / DB check).
   - The erase actions.
   - No phone in any learning log line.
7. **Content and claims.** The MSA review, the claims audit (§6.8), fictitious data only in screenshots («مركز النور
   التعليمي»).
8. **After each production step:** probes, a browser check with 0 console errors under the real CSP, `journalctl -p err`,
   and `free -m` during the first encode.

### 15.3 Protection tests before any promise (P2 web; P3 apps; each result written down with OS and app versions)

| Platform | Client | Tool | Expected (honest) | A claim it allows |
|---|---|---|---|---|
| Windows 11 | Chrome, Edge (web) | OBS, Snipping Tool record, Game Bar (Win+Alt+R), Teams share | **captured, with the watermark** | «علامة مائية تكشف المسرّب» |
| Windows 11 | the desktop shell's protected window (P3) | the same | black | «يمنع تطبيق Windows أدوات التسجيل المعتادة» |
| macOS 15 | Safari, Chrome (web) | QuickTime, Cmd-Shift-5 | captured, watermark | — |
| Linux | Chrome, Firefox | OBS | captured, watermark | — |
| Android 14/15 | Chrome (web) | the built-in recorder, scrcpy | captured, watermark | — |
| Android 14/15 | our app, an app-only lesson (P3) | the built-in recorder, screenshots, scrcpy | black | «منع تسجيل الشاشة في تطبيق Android» |
| iOS 17/18 | Safari (web), iOS 16 (native HLS) | Control Center recording, AirPlay | captured, watermark | — |
| iOS 17/18 | our app (P3) | Control Center recording, AirPlay, screenshot | paused + cover; screenshot logged | «يوقف التشغيل عند اكتشاف التسجيل» |
| any | a ripper (yt-dlp, N_m3u8DL-RE) **without** a session | the playlist URL | fails | «لا يعمل خارج حساب الطالب» |
| any | a ripper **with** a valid session | the session's playlist | **succeeds at ≤ 2× real time, flagged `rip_suspect`**, one device, one session | none beyond the flag |
| any | a second device on the same account | play | the first is stopped (`taken_over`) | «مشاهدة على جهاز واحد في الوقت نفسه» |
| any | a third device | play | refused (`learn_device_limit`) | «حد لعدد الأجهزة» |
| CDN | an encrypted segment fetched twice | `curl -I` | CDN cache hit; the bytes are ciphertext | — |

---

## 16. Owner items

1. **The DRM agreements**, started now (§6.9):
   - Google Widevine (a license agreement for a proxy to the cloud license service; CWIP is optional engineer
     certification);
   - Microsoft PlayReady (Server Agreement);
   - Apple FairPlay Streaming (the deployment package; an organization Apple Developer account, which Phase 8 also
     needs).

   We provide a one-page description of ECMS Pro, the expected volumes and the security model for the applications.
2. **The worker install on `162.243.84.124`:** approval, and a night for the install and the benchmark (§5.8), with you
   available for 1 h.
3. **The VPS RAM upgrade to 4 GB (strong recommendation)** before video uploads at scale: the runbook is
   `docs/OPS.md` §7–8, with a short downtime window.
4. **The learning bucket:** create it, or let the script create it with the Spaces key. Choose its region (the media's)
   and whether to issue a key scoped to it (recommended). Confirm on an invoice that CDN egress counts as Spaces transfer.
5. **The plan limits values.** A proposal to adjust:

   | Key | Trial | Basic | Pro |
   |---|---|---|---|
   | `learningStorageBytes` | 2 GB | 25 GB | 100 GB |
   | `learningBandwidthBytes` (a month) | 20 GB | 300 GB | 1.5 TB |
   | `learningMaxSourceBytes` | 1 GB | 4 GB | 4 GB |
   | `learningMaxVideoMinutes` | 60 | 180 | 240 |
   | `learningTranscodeMinutes` (a month) | 120 | 1200 | 3000 |
   | `learning.video` | off | on request | on |

   Plus the bandwidth policy thresholds (80 % warn, 100 % cap at 480p, 125 % refuse) and whether over-use is billed
   instead.
6. **Approval of the protection copy (§6.8)** and of the allowed and forbidden claims, before P2 ships.
7. **The pricing of «التعلّم» per plan:** included, an add-on, or storage / bandwidth packs; and whether a trial center
   gets video.
8. **The lawyer:** the two learning addenda (and whether to fold them into the portal's v3 after the review), the DPIA
   chapter (§10), minors signing in themselves, the watermark's content, R42.
9. **Defaults to confirm:**
   - students sign in by their own mobile **and** by code (`phone_code`);
   - guardians cannot study (OFF);
   - 2 devices and 1 playback at a time;
   - the watermark: first name + code + session code + time (no phone);
   - sources kept 30 days;
   - 1080p off by default;
   - Western digits in formulas;
   - app-only lessons on Android and iOS only (no macOS or Linux).
10. **A real 60-minute lecture** (with the teacher's permission) for the benchmark and the capture tests.
11. **The order of Phase 8 and Phase 9 builds** after cart payments.

---

## 17. Open questions

1. **One-phone families.** Should `guardians_can_study` default to ON for centers whose students rarely have phones, or
   should the code + PIN be the answer (default OFF)?
2. **Digits.** Should formulas show Eastern Arabic digits (٠١٢٣)? KaTeX would need a digit mapping per render. v1 uses
   Western.
3. **The watermark's content.** Is the first name + code enough, or add the last 4 digits of the mobile (stronger
   deterrent, more personal data)?
4. **View limits** («عدد مرات المشاهدة», common in Egyptian platforms): offer in P2 (default off), or never?
5. **PDF protection.** Per-student stamped PDFs (server CPU, a PDF library) in P3, or keep «لا يمكن منع حفظ ملفات PDF»?
6. **Forensic A/B watermarking** (traces rips, doubles transcode and storage): ever, or only for a premium plan?
7. **macOS and Linux learners** for app-only lessons: refuse (the default), or allow with the watermark only?
8. **Results to «الاختبارات»:** should a closed quiz publish its exam results automatically, or always wait for the
   staff's «نشر النتائج» (default)?
9. **Selling courses online** to learners (paid enrollment through Fawry inside the portal): out of scope here; a later
   phase?
10. **Live classes** (a meeting link as a lesson kind), **certificates** of completion, **course copying between
    centers**: later?
11. **Retention R42** of progress and attempts: 3 academic years after the last activity, or as long as the student
    record exists?
12. **Keeping sources** for later re-encoding (e.g. adding 1080p): 30 days by default; should a plan keep them forever
    (counted in the quota)?
13. **When to move transcoding off the VPS:** at a queue wait above 24 h (proposed), or as soon as a second center gets
    video?
14. **CDN egress billing:** if Spaces CDN egress turns out to be billed differently, should bandwidth limits be stricter
    by default?
15. **The protection events digest:** daily to `learning:manage` (proposed), or immediate for `rip_suspect`?
