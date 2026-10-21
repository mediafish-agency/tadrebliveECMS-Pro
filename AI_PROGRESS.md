# AI_PROGRESS — ECMS Pro (Education Centers Management SaaS)

> Read this first when resuming. Last updated: 2026-10-20 (cart payments: all WPs built, integration + money/PCI review running; Phase 8 apps + Phase 9 LMS PLANNED — build after cart, §6n). **PRODUCTION = 3945e0e + Caddy (Phase 7 R3/R4 2026-10-19 23:20–23:40: tracking code OFF, media + content live; console on admin.ecms.tadreb.live since 2026-10-17 22:08; Phase 6 marketing site live 2026-10-17 14:45; Phase 5 WhatsApp Business + chat inbox deployed 2026-10-16 16:50, webhook guard 17:27, any-app System User token 23:07; DEMO CONNECTED to «mediafish», waiting for the owner's «تفعيل», platform `whatsapp` list empty = zero change; media on Spaces + CDN since 2026-10-16) (Phase 1 live + Phase 2 billing OFF + Phase 3 center websites LIVE (center switch ON since 2026-10-11 22:30, demo site published) + Phase 4 portal DEPLOYED CLOSED (platform list empty) since 2026-10-15 14:28; ECMS connected to the production Odoo api.tadreb.live in test mode)**; before it ffe4a7f (Phase 2 billing-off); before it 7772309 (Phase 1 + iPhone fix + onboarding + signup language + Q1 hotfix); before it ec44c4e (Release 0 of the sales program: /admin base, backups, /design dev-only; before it reception screen /pos + self check-in kiosk /kiosk + student cards + money privacy for teachers; marks «الدرجات»: recitation / homework on the attendance sheet, exams, results link /s/, WhatsApp results; refunds; receipt logo / QR; LMS integration; round 4 + numbers LTR + remove-guest + Egyptian MSA + lesson numbers + notifications + Taiga Navigation side menu). 2 centers live. Desktop PAUSED by user (DESKTOP_DOWNLOADS_ENABLED=false in apps/web/src/app/core/layout/menu.ts). **IN PROGRESS: the sales & marketing program (§6n, docs/SAAS-PLAN.md) — Phase 1 LIVE since 2026-10-10 (M1.0: marketing site at ecms.tadreb.live, console at /admin).** All Arabic is Egyptian MSA — follow docs/ARABIC-STYLE.md for every new string.

## 1. Original task and final objectives
- **Round 1:** a SaaS for Egyptian education centers.
  - Students, groups, attendance, and a payment plan for each student.
  - Arabic first (Egyptian strings, Egyptian phone formats), with RTL and LTR support.
  - Odoo-style search, filters and favorites on every list.
  - Excel import with field mapping, and export.
  - Configuration for each user and each center.
  - **Each center on its own domain with its own database.**
  - Angular frontend, live in production quickly. ✅
- **Round 2:**
  - Fix all review findings. ✅
  - Professional UI on **Taiga UI 5**. ✅
  - **Rubik** font. ✅
  - **tadreb.live logo colors** (charcoal `#444444` and red `#DC0022`) as the brand identity. ✅
  - A "Powered by tadreb.live" credit. ✅
  - **Tauri** desktop app (thin shell). ✅ Linux is built; Windows/macOS come from a manual GitHub workflow.
- Plans: `docs/PLAN.md` (round 1) and `docs/PLAN-round2.md` (round 2). Design rules: `docs/DESIGN.md`. Contracts: `docs/CONTRACTS.md`. Review: `docs/review-round1.md`.

## 2. Current status: PRODUCTION
- **Platform console:** https://ecms.tadreb.live. Admin: msetiha@gmail.com; the password was given to the user in chat.
- **Demo center:** https://demo.ecms.tadreb.live. Owner login: 01000000001; the password was given to the user in chat.
- **Build:** `2f2d88f` (Taiga UI redesign plus all 38 review fixes). Deployed 2026-10-04 18:35.
- **Health:** API RSS 145 MB, 0 errors; production smoke test 2/2 green.
- **Backups:** nightly `pg_dump` of the platform DB and every center, kept 14 days (`ecms-backup.timer` on the VPS).

| Phase | Status |
|---|---|
| A: 38 review findings (1 critical, 13 high) | DONE, deployed |
| B: design foundation (Taiga 5.26, Rubik, tadreb.live identity) | DONE |
| C: all screens migrated from Material to Taiga; Material removed | DONE, deployed |
| D: integrate, e2e, visual QA (26 critic findings fixed), deploy | DONE |
| D1: Tauri desktop shell | DONE. Linux `.deb` built at `~/ecms-wt/desk/apps/desktop/src-tauri/target/release/bundle/deb/ECMS Pro_0.1.0_amd64.deb` (3.6 MB). Windows/macOS via `.github/workflows/desktop.yml` (manual `workflow_dispatch` or `desktop-v*` tag; unsigned) |

## 3. Completed changes (round 2 highlights)
- **Security and correctness:**
  - Session revocation on admin password reset.
  - Owner-lockout protection.
  - Teacher session pivot blocked.
  - Billing double-charge fixes (plan change, re-enroll, waitlist, withdrawal, group close).
  - Capacity lock; idempotency mismatch returns 409.
  - Streaming import with zip-bomb limits.
  - Export slot leak fixed; pool error listeners.
  - tls-ask flood protection.
  - Domain-takeover fix: TXT token plus a platform migration `0001_domain_verification`.
  - Web logic races fixed.
- **UI:**
  - Taiga UI 5.26 everywhere.
  - Charcoal sidebar with the red active notch.
  - Split-screen login.
  - "Powered by tadreb.live" on the sidebar, login and receipt.
  - Rubik font for Arabic and Latin.
  - Dark mode.
  - 540 KB static icon font (fixes ligature words in WebKit).
  - Arabic glyph-clipping fix; 44px mobile tap targets.
  - Initial bundle 204 kB transferred.
- **Desktop:** center picker with check against `/api/boot`, IPC only for the local picker, navigation guard, native menu, AR/EN.

## 4. Key files
- `apps/web/src/styles/*` (tokens, `_taiga`, `_signal`, `_motion`, `_icons`, plus `fonts/`)
- `apps/web/src/app/core/ui/{taiga.providers,dialogs,check-chips}.ts`
- `apps/web/public/brand/*`
- `apps/desktop/**`, `.github/workflows/desktop.yml`
- `scripts/{deploy,release,dev-api-restart,sync-taiga-icons.mjs,codemod-mat-tokens.py}`
- `scripts/dev/{seed-demo.py,screens.mjs}`

## 5. Outstanding issues (minor, not blocking)
- RESOLVED 2026-10-04 (polish pass, deployed 25ff35a): pre-login 401 (refresh now 204 without cookie), schedule-editor NG0956, decorative badge colors, 44px mobile link targets, Arabic chip label clipping; plus: retried-401 ends the session, validation errors after idle no longer log out.
- Open: time format (→ round 3: 12h ص/م everywhere); desktop builds unsigned; Shift-at-launch on Wayland; screens.mjs webkit in VS Code snap env; many local e2e-* centers (harmless).

## 6. Round 3 (user-approved 2026-10-04): desktop downloads, WhatsApp reminders, 12-hour time with ص/م
- Desktop installers BUILT: GitHub run 37214980647 (Windows NSIS+MSI, macOS universal DMG) + local Linux deb/AppImage → collected in `/mnt/D/tadrebliveECMS-Pro/dist-desktop/` (+ SHA256SUMS, gitignored). Next: host at https://ecms.tadreb.live/downloads (+ download page/links).
- WhatsApp reminders: Reminders screen (absences + payments due), template settings section, send log (no double messages), wa.me one-tap; WhatsApp Business API later.
- Time: custom 12h time input with ص/م everywhere (value stays 'HH:mm').
- Sequencing: merge polish pass (p1/p2) first, then a round-3 workflow (downloads / WhatsApp / time input) → review → deploy.

## 6c. Round 4 (user-approved 2026-10-04): DEPLOYED 2026-10-05 (8935e28)
Plan: `~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md`. User decisions: dues = "credit, then auto-apply"; guest attendance = free make-up; icons = Lucide line icons.
| Branch / worktree (`~/ecms-wt/<name>`) | Task | Status |
|---|---|---|
| `r4-bill` | Monthly dues only from the start month to the current month; the next month is added automatically (daily job + lazy ensure); tenant migration 0002 cancels future unpaid months (paid part → رصيد); course installments unchanged | DONE 3805569 after review 2 (no back-billing: plan end frozen at the old run; one-statement locked migration; forward-fix only), MERGED (7e60304) + job uses its own 2-conn pool per center (ac18228) |
| `r4-roles` | Roles not selectable in "add user" (Taiga TuiCheckbox is inert without NgControl) + user-roles dialog + permission matrix | DONE dc22001, reviewed, MERGED into int (7c2dc88) |
| `r4-guest` | Attendance for a student from another group: guest-check API (time conflict, parallel session, other subject/grade), confirm dialog, `guestsConfirmed` guard, free | DONE 2866e7f (review fixes: partial saves with `rejected[]`, settlement release path, a11y hint, scans during dialog, teachers see no money), MERGED (53452aa) |
| `r4-ui` | New app icon (red chevron alone) + Material Symbols → Lucide (`@tui.*`) + modern Taiga pass (taiga-ui MCP + skill) | DONE a571a8b, MERGED (1458086); re-run `node scripts/codemod-lucide.mjs` after every merge (`--check` exits 1 if anything left) |
Ports/DBs per worktree: bill 3301/4301 db `r4bill`; roles 3302/4302 `r4roles`; guest 3303/4303 `r4guest`; ui 3304/4304 `r4ui` (int stays 3300/4300, `a4`).
**Deployed 8935e28 2026-10-05 11:55 local:** pre-deploy backup OK (/var/backups/ecms/2026-10-05), migrate 2 centers 0 failed, healthy; MonthlyBilling 2 centers 0 failed; demo: 18 future months cancelled (Nov 2026–Jul 2027), Oct stays paid, plan end frozen 2027-07-31, payment invariant 0 broken; prod smoke 2/2; screenshot matrix (AR/EN, light/dark, desk/mobile) 0 console errors under prod CSP; favicon/mark/apple-touch served = new build; RSS 120 MB. Deferred: receipt reprints render live allocations (r4 review #7); first-month proration reads the live template (TODO(r5)); plan change to a later month returns 422 by design. **Gates on int ac18228 (2026-10-05): vitest 77 files / 843 passed; local migrate --all 131 centers 0 failed; e2e full + users-roles + attendance-guest 3/3, time-input + m2o + smoke 24/24; job sweep over 131 centers peaks at 6 DB connections. Production impact of 0002 (read-only count): demo 18 future unpaid months, 0 EGP prepaid; ibrahiemel-tatawy 0 installments.** Release flow used: merge → `node scripts/codemod-lucide.mjs` → gates → `ssh root@162.243.84.124 systemctl start ecms-backup` → `bash scripts/deploy.sh` → production browser check. Git in the ext4 worktrees needs `git -c safe.directory='*' …` (the common .git on /mnt/D is root-owned).

## 6d. Numbers left to right (user request 2026-10-05): DEPLOYED 78e857f
- Problem: with Arabic-Indic digits, phones showed reversed groups («٩٥٠٦ ٧٩٦١ ٠١٢»), the pager «٨٠-١», amounts with the currency on the wrong side — even inside `dir="ltr"` (Arabic-Indic digits are bidi "Arabic numbers": the spaces/«-»/letters between them resolve RTL).
- Fix: `ltrNumber()` (`apps/web/src/app/core/i18n/ltr-number.ts`): LRI…PDI isolate + LRM fences between digit runs; a gap with Arabic letters (ج.م., م) is its own RLI isolate. Used by the money / num / phone / login / appDate pipes in the Arabic UI. `num: 0 : 'signed'` / `num: 2 : 'percent'` put «+»/«%» inside the number. Multi-number counters are `<bdi dir="ltr">`; generic number inputs `dir="ltr"`. `toLatinDigits` drops bidi controls (copy-paste). e2e text with numbers: `expectTextContains()` (e2e/helpers/ui.ts). Rule documented in docs/DESIGN.md. `scripts/dev/screens.mjs --numerals arab`.
- Verified in production with Arabic-Indic digits (pixel positions in Chromium): 154/154 phones, 80/80 amounts and the pager left to right; smoke 2/2; 0 console errors. Local: vitest 848 passed; e2e full/users-roles/attendance-guest 3/3, time-input/m2o/smoke 24/24.

## 6e. Remove a guest from the attendance sheet (user request 2026-10-05): DEPLOYED ffc70cc
- Owner: «in the row for a guest student I need a button to remove it if I need to redo the action».
- API `DELETE /api/sessions/:sessionId/attendance/:studentId` (attendance:mark + teacher scope): guest only (member → 409 member_not_removable, cancelled session → 409), idempotent 204; one tx with the save's lock order; releases any live charge (cancelCharges → credit), deletes the row, writes an audit_log row (attendance delete).
- Web: red «شيله» button (tuiButton xs secondary-destructive, @tui.user-minus; hint/aria «شيله من الكشف»; TID.attendance.guestRemove(id)) on guest rows only; unsaved guest → removed locally; saved → confirm → flush pending saves → DELETE → row removed; Toast «اتشال من الكشف».
- Gates: vitest 856 passed; e2e attendance-guest (incl. remove saved + remove unsaved) / full / users-roles 3/3, time-input/m2o/smoke 24/24; prod: backup OK, deploy healthy, demo session 31 shows «شيله» on both guest rows, smoke 2/2, 0 console errors.

## 6f. Arabic: colloquial → Egyptian MSA (user request 2026-10-05): DEPLOYED 0430323
- Owner: «change Arabic strings from Egyptian colloquial to Egyptian fusha, using Egyptian terms (e.g. رقم المحمول, not رقم الجوال)».
- Style guide + glossary: `docs/ARABIC-STYLE.md` (binding for all future strings).
- Split (disjoint files, one worktree each): ar-1 `~/ecms-wt/r4-bill` (web i18n: root ar.json, engine, settings, platform, download); ar-2 `~/ecms-wt/r4-roles` (web i18n: attendance, payments, import, students, dashboard, groups, reminders); ar-3 `~/ecms-wt/r4-guest` (packages/shared, apps/api incl. seeds + tenant migration 0003 for untouched seeded defaults, scripts/dev seeds); ar-4 `~/ecms-wt/r4-ui` (inline Arabic in apps/web/src TS/HTML, docs). Each updates the e2e/spec literals for the strings it changes.
- Keep byte-identical (stored markers matched by code): installment note «اتلغى: الشهور بتتحسب لحد الشهر الحالي», class_sessions note prefix «الحصة اتنقلت».
- Done: ar-1 388 values, ar-2 306 values, ar-3 shared labels/API messages/WhatsApp templates/seeds (+ import aliases for every renamed label/option, legacy grade/plan value aliases, tenant migration 0003 renaming untouched seeded defaults: KG/grade short names, «الكورس كامل», system role names, WA templates equal to the old default → NULL), ar-4 inline web + docs; empty-list title «{{model}}: لا توجد سجلات بعد»; focus scroll-margin fix on the sheet. Glossary extended in docs/ARABIC-STYLE.md.
- Gates on int: vitest 80 files / 863 passed; local migrate --all 178 centers 0 failed; e2e 3/3 + 24/24; leftover-colloquial scan: only intentional aliases/markers. Prod preview of 0003: demo 14 grade names + 1 plan + 6 roles; ibrahiemel-tatawy 2 grade short names + 1 plan + 6 roles; no custom WA templates.
- Deploy: backup OK; first upload hit an rsync broken pipe (deploy stopped before migrate, prod stayed on ffc70cc; partial release dir removed); `deploy.sh --skip-build` retry → 0430323 healthy, 2 centers migrated 0 failed; prod roles/grades/plan renamed as previewed; smoke 2/2; screenshots 0 console errors; 0 API errors.

## 6g. Same lesson in another group = attended (user request 2026-10-05): DEPLOYED e6d61f5
- Owner's scenario: one teacher's groups of one grade take the same lesson content each week (lesson 1 Sat/Sun/Mon, lesson 2 Tue/Wed/Thu). Attending the same lesson in another group is not an absence; attending no session of that lesson is.
- Decisions: equivalent groups = same teacher + subject + grade; the teacher enters a lesson number per session; billing stays free.
- Plan: `class_sessions.lesson_no` + SQL function `ecms_covered_by(student, session)` (tenant migration 0004); derived status «حضر في مجموعة أخرى» used by the sheet (incl. «الباقون غائبون» skip), session cards, reminders, dashboard/student rates, the /m/attendance log; lesson-number entry on the sheet (PATCH /api/sessions/:id/lesson) with a suggestion; guest-check lesson info. Plan file: ~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md.
- Done (branch `lesson` e28fe81): migration 0004 (`class_sessions.lesson_no` + `ecms_covered_by(p_student, p_session)`; own present/late/excused wins inside the function; |Δ| ≤ 90 days); `PATCH /api/sessions/:id/lesson` (attendance:mark + teacher scope, audited); sheet lessonNo/suggestedLessonNo/coveredBy; «الكل حاضر» and «الباقون غائبون» skip covered rows; reminders, session cards, dashboard (own-group marks only), attendance model `effectiveStatus`/`guest`, student page; guest-check `lesson` kinds counts/pending/no_number/not_equivalent + warning lesson_already_attended.
- Gates on int: vitest 81 files / 882 passed (local dev test DBs a1/a3/a4/authz/wa/r4* needed 0004 applied by hand — they are not registered tenants; a4 was rebuilt with scripts/dev-tenant-db.sh because it predated 0001); local migrate --all 188 centers 0 failed; e2e attendance-lesson + attendance-guest + full + users-roles 4/4, time-input/m2o/smoke 24/24; ng build no warnings.
- Prod: backup OK; 2 centers migrated to 0004, 0 failed; column + function present; 0 covered rows yet (no lesson numbers entered); smoke 2/2; sheet shows «رقم الحصة»/«عنوان الدرس»; 0 console / API errors. Owner workflow: enter the lesson number on each group's sheet (or accept the suggestion chip).

## 6h. Notifications + Taiga Navigation side menu (user request 2026-10-05): DEPLOYED 5a8c84c
- Owner: «full notification system» + side menu like https://taiga-ui.dev/components/navigation (menu + accordion sub-menus).
- Decisions: bell + live updates (SSE over fetch with Authorization) + desktop popups while open (no Web Push); events money / attendance / groups & sessions / system & account, role- and scope-aware; every menu section an accordion (`tui-aside-group`), rail with hover sub-menus; count badges, Favorites footer (pins), Collapse item in the footer.
- Plan: ~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md. Order: Step 0 shared contracts + migration 0005 (branch notif-0, ~/ecms-wt/r4-bill) → A API (r4-bill, notif-api) ∥ C navigation (r4-roles, nav) ∥ B web notifications (r4-ui, notif-web) → integrate → deploy.
- Done: step 0 cdee8a9; A d644525 + shutdown drain a98033f (no forceCloseConnections; core/http/drain.ts; TimeoutStopSec=20s) + review fixes 953534e (reauth on own password change; absences summary after the session via sweep; +0 statements per attendance autosave, +3 per payment; poll/replay correctness; scoped badge hints + @SkipThrottle on stream/poll/badges; per-user summaries; demotion drops money receipts); C 323c4b9 + pin labels 8ae0579 (TuiNavigation aside, accordion groups, rail hover sub-menus, badges, Favorites pins, collapse item; pitfalls in DESIGN.md §5d); B 4f5506d (bell, SSE-over-fetch store, page, desktop alerts, prefs, announcements; DESIGN.md §5e; e2e helper watchNetwork().quiet() — never use networkidle with the stream open).
- Gates on int d46ea62: vitest 97 files / 1053 passed 0 failed; ng build no warnings (initial 209.44 kB transfer); e2e notifications + navigation + full + users-roles + attendance-guest + attendance-lesson 6/6, time-input/m2o/smoke 24/24; local migrate --all 228 ok, 1 failed = local dev center `wademo`, where I had hand-applied 0005 by mistake (needs its notifications tables/columns dropped, then migrate — the drop was blocked by the safety classifier; local only, left for the owner).
- Prod config installed (validated, backups kept as *.bak-<ts>): /etc/caddy/Caddyfile (SSE route flush_interval -1, no encode) + /etc/systemd/system/ecms-api.service (TimeoutStopSec=20s); caddy reloaded, daemon-reload.
- Prod: backup OK; 2 centers migrated to 0005, 0 failed; healthy; SSE through Caddy verified (HTTP/2, no content-encoding, `hello` at 0.4 s, `: ping` every 25 s); badges 200; smoke 2/2; screenshots (sidebar accordions, bell, /notifications) 0 console errors; 0 API errors; RSS 172 MB.
- Open (local only): dev center `wademo` fails migrate 0005 because I hand-applied it earlier; fix = drop its notifications/notification_receipts tables and user_settings.notification_prefs/nav, then `migrate.js --tenant wademo` (or recreate it).

## 6i. LMS integration (user request 2026-10-05): DEPLOYED f7e1886
- Owner: integrate with the LMS developer API (Odoo addon mf_lms_api_developer, https://api.tadreb.live/lms/api/developer; test keys in Cereditional.txt — never print/commit): each month, when a student's month is paid, subscribe them to that month's course automatically.
- Decisions: per-center keys (secret encrypted, write-only); mapping (grade × month [+ optional subject]) → LMS course (+ LMS group); account by student mobile → guardian mobile, manual «رقم حساب المنصة» override; void → remove within 7 days, else suspend.
- Plan: ~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md; full design in the session scratchpad lms-design.md (trigger on installments → lms_queue → level-based reconcile → worker outside transactions with intent-before-call, sticky slots, op_seq idempotency keys, state machine, backoff ≤ 16 h, pause on 401/403).
- Done: step 0 e923df5 (contracts, perms lms:manage/lms:sync, registry lms-subscription, migration 0006 + installments triggers, docs/LMS.md); A 8296c99/34ed1d5/4c14d50 + review fixes 126239f (in-doubt safety, no auto-resend > 20 h, lifecycle ops never stop, sibling accounts, migration 0007 key_fp, pause on unreadable secret, scope-safe revocations) + re-review fixes ca77a5d (wake timing, live status restore, lms_key_changed); B 7c4fd6f + a86adae (settings section, grade×month mapping grid, student tab, subscriptions page, confirmations). Two independent reviews: final verdict no money blockers. Live smoke vs real LMS test env 7/7.
- Gates on int 4a8c808: vitest 108 files / 1258 passed; ng build no warnings (214.09 kB transfer); e2e lms + notifications + navigation + full + users-roles + attendance-guest + attendance-lesson 7/7, time-input/m2o/smoke 24/24; local migrate --all 257 ok (1 = the known local wademo issue). Note: int needed `npm ci` (stale node_modules caused a Nest Reflector DI error in 3 specs).
- Prod rollout 2026-10-05/06: outbound HTTPS to api.tadreb.live OK; ECMS_SECRET_KEY generated ON the VPS into /etc/ecms/api.env (never printed; api.env backed up as api.env.bak-<ts>) + LMS_API_URL; backup OK; deploy f7e1886, migrations 0006+0007 on both centers, 0 failed. Demo center: test keys loaded with `lms-credentials --tenant demo --environment test --stdin --instance 1001 --enable` (only the pk_lmsdev block of Cereditional.txt piped via ssh stdin; printed key hint …2714 only); mapping grade 14 × 2026-10 → course 9001 / group 9501; student ST00206 manual account 10000000001 → worker create_subscription 200 → «مشترك» (Physics 101 / Group A, subscription 8001; test env). A second ST00206 Oct row waits as «لا توجد دورة مرتبطة» (a monthly charge with no group and a student with no grade → staff can skip). Smoke 2/2, 0 console/API errors, RSS 184 MB.
- Notes: enabling via the CLI takes up to 10 min to reach the running API (enabled-flag cache); the owner's keys are TEST keys — for real subscriptions enter production keys in «إعدادات المنصة» and switch to «البيئة الفعلية» (confirmation required).
- Order: Step 0 contracts + migration 0006 (branch lms-0) → A API (r4-bill, lms-api) ∥ B web (r4-ui, lms-web) → review → integrate → VPS: ECMS_SECRET_KEY + LMS_API_URL in /etc/ecms/api.env → deploy → load demo test keys via CLI over stdin.

## 6j. Receipt: logo, QR to the online receipt, stacked «Powered by», print fixes (user request 2026-10-06): DEPLOYED f7674c9
- Owner asked (80 mm receipt screenshot): center logo on top; «Powered by» above the tadreb.live logo; a QR the student scans to see the receipt online; review/fix printing. Answers: QR → full receipt, read-only; logo uploaded in center settings.
- Built (branch `receipt`, r4-bill; plan ~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md):
  - **Public link:** `payments.public_token` (22 base64url chars, 128 bits; migration 0008 backfills existing rows through a volatile default) → `https://<slug>.<TENANT_BASE_DOMAIN>/r/<token>`. `GET /api/public/receipts/:token` is @Public on center hosts, 60/min, no-store / noindex / no-referrer, and the regex is checked before any DB query. Whitelist DTO: no cashier, no ids, no student phone. Web `/r/:token` has no guard, no shell and no session restore (`SESSION_FREE_PATH` in app.config.ts).
  - **Balance snapshot:** `payments.balance_snapshot` (taken at collect, in the same transaction) → the receipt prints «المستحق بعد هذه الدفعة». Older and voided payments show the live balance («…حتى اليوم»).
  - **Logo:** singleton table `center_logo` (PNG/JPEG/WebP checked by magic bytes, no SVG, ≤ 300 KB, ≤ 1024 px; the browser resizes to 512 px). Served at `/api/public/center-logo?v=<etag>` (ETag/304, immutable, `default-src 'none'; sandbox`). `logo_url` now holds only that path; old external URLs are ignored (`renderableLogo`).
  - **Receipt web:** receipt-document / receipt-format / receipt-qr (lean-qr 2.7.4, lazy chunk only) / receipt-print (`printWhenReady` waits for fonts and images).
    - Titles: «إيصال استلام نقدية» for cash, «إيصال سداد» otherwise.
    - Paper: A5 `@page {size: A5; margin: 0}`; rolls `@page {margin: 0}` with no size, 72 / 48 mm content; a new 58 mm option.
    - Thermal styling: pure black. `_print.scss` resets the 100 dvh heights (no blank paper feed).
    - Behavior: the language toggle refetches; months no longer appear twice.
  - **Logging:** `redactPath` (access log + exception filter); `loggableError` drops DrizzleQueryError params.
- **Review:** 1 should-fix fixed (S1: token in a DB-error log line). Nits fixed: Caddy `?`-headers, 58 mm padding, remove-logo hint, dead keys, 304 without the logo bytes. Remaining test gaps closed.
- **Gates on int f7674c9:**
  - typecheck clean;
  - vitest 117 files / 1306 passed (after hand-applying 0008 to the standalone test DBs a1/a3/a4/authz/wa/ops; never to registered tenants);
  - ng build: no warnings, initial 910.75 kB / 214.39 kB transfer (+0.3 kB);
  - e2e receipt + full + notifications + navigation + users-roles + attendance-guest + attendance-lesson 7/7; time-input / m2o / smoke 24/24.
- **Production 2026-10-06:**
  - Backup OK. Deploy f7674c9: 0008 on both centers, 0 failed (demo: 4 payments → 4 distinct tokens).
  - Caddyfile (backup /etc/caddy/Caddyfile.bak-20261006105519; repo `deploy/Caddyfile` == server):
    - `?Referrer-Policy strict-origin` and `?Content-Security-Policy` (the API's own headers win);
    - X-Robots-Tag on `/r/*`;
    - `log_skip` for `/r/*` and `/api/public/receipts/*`.
    - Validated, reloaded. Headers verified with curl; the token appears in neither the Caddy log nor the API journal.
  - Logged-out browser check of a real demo receipt at 390 px: renders, 0 console messages, only boot + receipt API calls. Headless print: QR decodes to the page URL; PDF 1 page (80 mm and A5); «Powered by» stacked.
  - API RSS 133 MB, 0 error logs.
  - **Not done in production (needs a signed-in user):** uploading the demo logo and printing a staff receipt from «تحصيل». Both are covered by local e2e.

## 6k. Refunds «استرداد», with optional withdrawal of the student (user request 2026-10-06): DEPLOYED 7b660ef
- **Owner decisions:**
  - Refund = credit + paid charges staff tick (this month and later).
  - The «سحب الطالب من جميع المجموعات» option ends every open enrollment and general plan today and sets the status to «منسحب».
  - Permission `payment:refund` for owner, admin and accountant (not secretary).
  - The difference is staff's choice: it stays as credit, or the center keeps an optional «مبلغ مستقطع».
  - Registration fees are never refundable.
- **Model (migration 0009):**
  - `refunds` (RF-YYYY-NNNNNN, breakdown jsonb, `deduction_installment_id`, `withdrawn_enrollment_ids`) and `refund_sources`.
  - `payments.refunded_amount`. Invariant: posted `amount = Σ allocations + unallocated + refunded`.
  - Sequence `refund`; role grants to system admin and accountant.
- **Code:**
  - `modules/billing/refunds.ts`: one core for preview and commit. The preview is a rolled-back dry run (notifications suppressed, `lock_timeout 3s`, no RF number taken).
  - The draw is newest payment first. The deduction is an `extra` charge paid from credit.
  - Withdrawal goes through the engine write path (`trustedScope` + `withdrawStudent` + `closeGeneralPlans`).
  - Void refund puts the money back into the sources; voiding a refunded payment returns 409 `payment_refunded`.
  - The voucher `print/refund/:id` is built from the stored breakdown. List at `/m/refund`. The dashboard shows net = collected − refunded.
- **Rules changed for everyone:**
  1. An enrollment that ends no longer cancels a **paid** registration fee into credit.
  2. A refunded month (`REFUND_NOTE`) is never re-billed for the same enrollment, neither by a plan change nor by the monthly run.
- **Reviews:** two independent ones. The second (money) found 3 should-fixes, all fixed with tests: general plans on withdrawal, the registration fee at the source, and re-billing of a refunded month. Nits fixed: 55P03 → 409 retry, replay fallback, refund rows need `refund:read`, deduction validation.
- **Gates on int 7b660ef:**
  - typecheck clean;
  - vitest 123 files / 1368 passed;
  - ng build: no warnings, initial 914.76 kB / 215.40 kB transfer (+1 kB: the refund registry model);
  - e2e refund + receipt + full + notifications + navigation + users-roles + attendance-guest + attendance-lesson 8/8, and time-input / m2o / smoke 24/24.
- **Production 2026-10-06 17:08:**
  - Backup OK. Deploy 7b660ef: 0009 on both centers, 0 failed.
  - Read-only SQL on both centers: admin and accountant have `payment:refund` / `refund:read`; sequence RF/1/yearly; 0 refunds; 0 unbalanced payments (demo 7 payments).
  - Logged out: refund endpoints 401; `/print/refund/1` redirects to login; 0 console errors.
  - RSS 135 MB, 0 error logs.
- **Not done in production (needs a staff sign-in):** a real refund on demo. Covered by local e2e.

## 6l. Marks «الدرجات»: recitation / homework / exams + results to student and guardian (user request 2026-10-06): DEPLOYED 669f3c0
- **Owner decisions:**
  - recitation «تسميع» and homework «واجب» boxes on the attendance sheet;
  - every mark is a number out of a maximum: the center default is 10, and the max is snapshotted per mark;
  - ratings ≥85 ممتاز / ≥75 جيد جدًا / ≥65 جيد / ≥50 مقبول / ضعيف;
  - ON for all centers;
  - exams per group, copyable to the teacher's equivalent groups (same teacher + subject + grade), published before students see them;
  - one-tap WhatsApp to guardian AND student after each session and after each published exam, carrying a private results link (all subjects);
  - senders: reminder staff plus teachers for their own groups; a teacher may also send absence messages for own sessions, never dues;
  - assistants may enter exam marks.
- **Model (migration 0010):**
  - `attendance.{recitation,homework}_{score,max}`, with checks (only present/late);
  - `center_settings` marks switches, maxes and 4 templates;
  - `students.results_token` (22 chars, backfilled);
  - `exams` (`series_key`, `published_at`) and `exam_results`;
  - permissions `exam:*`, `exam-result:*`, `exam:mark`, `result:send` (role grants per the plan table).
  - The lock block takes students / attendance / center_settings / groups all at once, NOWAIT, with retry, so it does not deadlock with live traffic.
- **Code:**
  - `modules/marks/*`: results builder, public `/api/public/results/:token`, staff results and link, exams service/controller/hooks, `roster.membersOn`;
  - attendance save sends only changed rows (marks never wiped by a stale device);
  - reminders: 6 kinds, per-handler guards, exhaustive `logReminder`;
  - web: sheet score boxes + guardian/student links + «إرسال للتالي»; group «الاختبارات» tab; exam sheet; `/s/:token`; student «الدرجات» tab; settings «الدرجات» + 6 WhatsApp templates;
  - `redactPath` + Caddy for `/s/`.
- **Build:** steps 0+1 by agent A (branch `marks`) and step 2 by agent B (branch `exams`), in parallel from the step-0 commit 5166eba.
- **Review:** independent, no blockers. 3 should-fixes fixed with tests: teacher could get any student's link; a stale status from a second device wiped marks; 0010 lock-order deadlock. Plus 5 nits.
- **Gates on int 669f3c0:**
  - typecheck clean;
  - vitest 134 files / 1511 passed / 0 failed;
  - ng build no warnings, initial 925.99 kB / 219.94 kB (+4.5 kB);
  - e2e marks + exams + refund + receipt + full + notifications + navigation + users-roles + attendance-guest + attendance-lesson 10/10;
  - time-input / m2o / smoke 24/24.
- **Production 2026-10-08 02:33:**
  - backup OK; deploy 669f3c0, 0010 on both centers, 0 failed;
  - Caddyfile `/s/*` rules (backup /etc/caddy/Caddyfile.bak-20261008023453), validated + reloaded;
  - SQL: grants per role as planned; 1766/1766 students have distinct 22-char tokens; checks validated; marks on, max 10; payments balanced;
  - `/api/public/results/<bad>` 404 with no-store/noindex/no-referrer; token in no log;
  - demo student `/s/<token>` logged out at 390 px renders (logo, subject card, «في مجموعة أخرى»), 0 console errors;
  - RSS 131 MB, 0 errors.
- **Not done in production (needs staff sign-in):** entering marks on a sheet, creating/publishing an exam, sending a WhatsApp message. All covered by local e2e.
- **Follow-up 2026-10-08, DEPLOYED f8e71ef.** Owner: "any role should be able to add exams, set in «الأدوار والصلاحيات» (sometimes the assistant records exams, not the teacher)".
  - **Cause:** the roles matrix greyed out every action a model switches off in `crud`, so «إضافة» on «الاختبارات» (exam:create, used by POST /api/exams) could not be granted. The same applied to «خطط الطلاب» (student-plan:create, used by «تعيين خطة دفع»).
  - **Fix:** a new `ModelDef.grantable` lists such actions, set on `exam` and `student-plan`. `roleMatrixActions()` (shared) now decides the matrix cells.
  - **Tests:**
    - a spec asserts that every model permission a seeded role gets is a visible cell;
    - new e2e `e2e/exam-role-grant.spec.ts`: the owner ticks «إضافة» on «الاختبارات» for «المساعد», and the assistant then adds an exam (still no «نشر النتائج» without exam:update).
  - **Gates:** vitest 1515 passed; build OK; e2e 6/6 (exam-role-grant, users-roles, exams, marks, full, navigation).
  - **Production:** backup, deploy f8e71ef, healthy, RSS 132 MB, 0 errors.
- **Follow-up 2026-10-08, DEPLOYED 03f635d:** owner/admin "cannot add exam". The menu «الاختبارات» list had no «+ جديد», because the model's generic create is off.
  - Fix: `CREATE_ROUTES.exam = '/m/exam/new'`. `ExamNew` lets you pick an open group in scope, then opens the same create dialog, then the new sheet.
  - e2e: exam-role-grant.spec covers the owner adding an exam from the list.
  - The first deploy attempt was cut off by a session end; production stayed on f8e71ef. Redeployed with a backup; healthy.

## 6m. Reception screen (POS), self check-in kiosk, student cards (user request 2026-10-08): DEPLOYED 7c9be78
- **Owner decisions:**
  - Staff POS plus a separate student self check-in kiosk.
  - Student cards printed from the system (QR + Code128).
  - Silent printing via Chrome/Edge `--kiosk --kiosk-printing` (docs/POS-SETUP.md).
  - A daily cashier summary («ملخص اليوم»).
  - The kiosk shows name + session only; otherwise «راجع الاستقبال».
  - One staff account per terminal.
  - Labels: «شاشة الاستقبال», «الحضور الذاتي», «جهاز الحضور الذاتي».
- **API:**
  - modules/pos: lookup (code with Arabic-layout normalisation, national ID, phones, name; the card comes inline), the POS card (today's sessions, open exams, money only with canSeeBalances), the cashier summary (Cairo day of created_at), cards; kiosk check-in.
  - Attendance write modes set / ifUnmarked / checkIn, returning `kept`; an omitted note keeps the stored one.
  - Single-student check-in (`POST /api/sessions/:id/check-in`): never marks the session done, the server decides late.
  - Marks PATCH for one student; exam results keep an omitted note.
  - Migration 0011: `self_checkin_before_min`, 3 indexes, kiosk role.
- **Web:**
  - /pos: outside the shell; scan router reads `e.code`; TuiKeypad; in-page silent print queue that never calls window.open; terminal settings; wake lock.
  - /kiosk: locked via kioskLockGuard.
  - /print/cards: A4 sheet of 10 or one CR80 card per page.
  - The attendance sheet sends modes, so a stale sheet never overwrites a door check-in.
- **Privacy fix (found during design):**
  - teachers and assistants could read the student money fields through /api/m/student;
  - now: money fields are silently dropped from `fields`, and filters, sorts and sums using them are 403;
  - money endpoints and the money models are refused for teacher-limited users;
  - the web hides them.
- **Process:** step 0 contract by agent A1, then A1 (API) ∥ W1 (POS / kiosk / sheet) ∥ W2 (cards / settings / docs / privacy web).
- **Independent review:**
  - Blocker B1 (after a payment the next keypress appended to the old amount, e.g. 3005), fixed.
  - S1: an unanswered payment keeps its idempotency key across clears.
  - S2: old cached tabs no longer get 403.
  - S3: teacher money endpoints refused.
  - S4: the back-navigation bounce.
  - Plus nits; all fixed with tests.
- **Gates on int 7c9be78:**
  - typecheck clean;
  - vitest 158 files / 1737 passed / 0 failed;
  - build without warnings, initial 928.06 kB / 221.23 kB;
  - e2e 14/14 (pos, kiosk, cards, full, attendance-guest, attendance-lesson, marks, exams, exam-role-grant, refund, receipt, notifications, navigation, users-roles) and 24/24 (time-input, m2o, smoke);
  - local migrate: 550 OK, wademo is the known failure.
- **Production 2026-10-08 15:36:**
  - backup OK; deploy 7c9be78; 0011 applied on both centers, 0 failed;
  - SQL: kiosk role id 7 after owner, self_checkin_before_min = 30, the 3 indexes present, payments balanced;
  - every /api/pos, /api/kiosk, cards and check-in endpoint returns 401 logged out;
  - /pos redirects to login with 0 console errors;
  - RSS 130 MB, 0 errors.
- **Follow-up 2026-10-08, DEPLOYED a18a90a:** menu link «الحضور الذاتي» → /kiosk (icon scan-face) under «شاشة الاستقبال».
  - Visibility follows `kiosk:checkin`: the owner through `*`, plus any role granted it.
  - The system `admin` role now holds `kiosk:checkin`: added to SEEDED_ROLES, and migration 0012_admin_kiosk adds it to existing centers (verified on both centers).
  - Leaving the kiosk still signs out.
- **Follow-up 2026-10-08, DEPLOYED b732741:** /pos and /kiosk open in full screen by default (`AutoFullscreen`).
  - It tries at once, which works when opened from the menu click; otherwise it enters full screen on the first click or key (a scan counts).
  - The kiosk is sticky. The POS respects a manual exit and has the device setting «ملء الشاشة تلقائيًا».
  - The full-screen element is `tui-root`: Taiga only renders popups inside the tui-root that is the full-screen element. The old header toggle used <html> and hid dialogs; fixed too.
  - A full-screen element prints one screen's height (probe: 4 pages became 1), so the print queue leaves full screen for the queue and comes back after.
- **Owner to do (needs hardware and staff sign-in):** set up one reception PC with docs/POS-SETUP.md (Chrome kiosk shortcut, thermal printer as default, USB scanner), print student cards, try scan → collect (silent print) → check-in → marks. For the kiosk: create a user with the role «جهاز الحضور الذاتي» and open /kiosk on the door PC.

## 6n. Sales & marketing program (user request 2026-10-08): IN PROGRESS
- **Plan:** `docs/SAAS-PLAN.md` (executive, approved) and `docs/SAAS-DESIGN.md` (full specification: tables, callnames, tests, work packages). Designed by a judge panel (3 architectures × 3 judges + synthesis + critic).
- **Owner decisions:**
  - marketing site on ecms.tadreb.live, console at /admin;
  - flat price per center (monthly/yearly, VAT 14% included), 14-day trial after a mobile OTP;
  - Odoo collects and books (new addon `mf_ecms_billing_api` on the LMS developer-API pattern; pay page with `mf_payment_fawry`); local Odoo `finance199` for development, the live Odoo comes later;
  - the 2 live centers are on a free «founding» plan;
  - demo/contact leads, blog, help center, analytics with consent;
  - center websites (section builder + themes);
  - student/guardian portal (mobile + WhatsApp OTP);
  - VPS resize to 2 vCPU / 4 GB.
- **Order:** Release 0 (housekeeping) → Phase 1 (site, signup, /admin, CMS, leads) → Phase 2 (Fawry + Odoo) → Phase 3 (center sites) → Phase 4 (portal).
- **Status (2026-10-08 21:30):**
  - Stage 1 is built, reviewed and fixed, and merged into int (a90dd65):
    - R0 (saas-r0 ec44c4e): /admin base-href factory, Caddy fixes, deploy-caddy.sh, backups, OPS.md;
    - p1-0 (shared contracts, platform 0002, runInPlatformTx, registry, web skeleton, ODOO-ECMS-API.md);
    - C1a (Signal Pro addendum in DESIGN.md §9, M1.1 mock in docs/design/mock, copy deck docs/design/copy, PRIVACY.md).
  - O1 Odoo addons `mf_ecms_billing_api` + `mf_ecms_billing_otp` were written in /mnt/D/Dev27/odoo19/mediafish/{mediafish_accounting,mediafish_mobile_apps}. They are not committed (the Odoo repos hold the developer's uncommitted work) and pass 82 tests on a throw-away DB.
  - **M1.1: the owner APPROVED the design on 2026-10-08.** The mock is at https://claude.ai/artifact/MuxSZexPUpgWTcAMwVr3bD.
  - **Stage 2 (2026-10-08/09).** The workflow wf_24ad96db-d71 hit the account session limit.
    - p1-0b finished and was merged into int (8569e25).
    - A3 (saas-a3, dfbe45b + a7e9cef) and C1b (saas-c1b, 6c2904f + 00bc8a8) committed complete work, but their reviews never ran.
    - I1, A1, A2, S1, W1, W2 and W3 were cut off mid-build. Their uncommitted work is in ~/ecms-wt/s-*.
    - O2 has partial files in mf_ecms_billing_api.
    - Resumed 2026-10-09 with individual background agents. Wave 1: S1, A1, A2, W1, W3 builders, plus review-and-fix for A3 and C1b. Wave 2 next: I1, W2, O2, then reviews.
    - Worktrees and ports: s-i1 3320, s-a1 3321, s-a2 3322, s-a3 3323, s-s1 3324 (site 3424), s-c1 3325, s-w1 3326, s-w2 3327, s-w3 3328 (web = 43xx).
  - **Stage 2 status (2026-10-09 evening).**
    - All packages are built.
    - Independent review + fix is done for A1, A2, A3, C1b, S1, W3 and I1. W1 and W2 reviews are running.
    - O2 (Odoo Phase 2 side) is done: 142/142 Odoo tests; the branded pay page works with the standard form (spike O2-0); not committed (Odoo repos).
    - The integration lead is running on branch saas-p1-int (~/ecms-wt/s-p10). It merges a3, a1, a2, c1b, s1, w3, i1 and applies the lead items listed in the scratchpad integration-notes.md (role enforcement on the platform engine, shared contracts, signup config endpoint, unified purge, preview bridge, billing chunked-insert fix, odoo-ecms.sh db-filter).
  - **Owner to know:**
    - O2's first test run reached finance199 and wrote 31 rejected-auth rows into mf_ecms_billing_log (ids 1–31, client_id NULL). Cleanup SQL was given to the owner.
    - The ECMS modules were found already installed in finance199. They need `-u` on 8017 and a restart of 8018.
  - **Pre-existing bug found by reviews:** modules/billing/plans.ts bulk insert can exceed PostgreSQL's 65 535-parameter limit for a big center. Being fixed in saas-p1-int.
  - **Production rollout order for Phase 1:** I1 review, mirrored in docs/OPS.md §2.1 on saas-i1.
  - **PHASE 1 MERGED INTO int (f21aef9, 2026-10-09 late).** saas-p1-int contains every package, all reviewed. Gates on fresh DBs:
    - vitest 2931 passed / 0 failed; typechecks clean;
    - production build, initial 963.03 kB;
    - migrate + seed + rerun no-op (platform migrations 0000–0003; 0003_otp_sms_template; Phase 2 billing moves to 0004, Phase 3 site to 0005);
    - I1 Caddy specs 85 passed with real caddy 2.11.7;
    - front door :4400 end to end 9/9 (82+ marketing URLs 0 console errors under the production CSP, per-role homes, CMS publish reaches the public site, /signin redirect, assisted signup, legacy 308s, /__site 404);
    - local e2e: smoke, full, route-move, navigation.
  - **Decisions made at integration:**
    - /signin form-action allows https://*.<TENANT_BASE_DOMAIN> (SAAS-DESIGN §1.6 note);
    - markdown-it not added (linear-time richtext emulation);
    - founding plan needs subscription:override;
    - CreateTenantRequest.leadId links leads;
    - console home per role (content → /admin/content/pages);
    - zod jitless for the SPA CSP.
  - **Still open in Phase 1** (not blocking M1.0/M1.2): Q1 e2e suites; Lighthouse/axe re-run on the integrated build; 35 spec-only type errors in apps/web/tsconfig.spec.json.
  - **Phase 1 finish (branch `saas-p1-finish`, ~/ecms-wt/s-w3, from int 478af3d; 2026-10-10) — built, NOT merged yet:**
    - **The signup's language is the owner's:** platform migration **`0004_signup_lang.sql`** (`signups.lang` ar|en|NULL + CHECK, NOWAIT preamble, idempotent, copies the `assisted_signup` lead's language onto waiting requests); start stores `lang`, complete may overwrite it; instant completion and assisted approval pass it to `TenantsService.create({ownerLang})` → the owner's `user_settings.lang`. The center has no default language (per user / per origin), so nothing else changes; the handoff and sign-in links carry `&lang=` in the fragment so the new center's sign-in page shows it at once. Console: «لغة المالك» in the signup dialog; docs/SALES.md updated. **Numbering: Phase 2 billing now ships as 0005, Phase 3 site publications as 0006** (CONTRACTS, SAAS-DESIGN §2.2, SAAS-PLAN).
    - **«ابدأ مركزك في خمس خطوات»:** the handoff lands on the owner's home page (`/`), where the checklist sits under the greeting (copy deck's 5 steps: logo, students, group + sessions, cards printed, first attendance), each detected from the center's data by `GET /api/onboarding` (owner only); «إخفاء القائمة» (`POST /api/onboarding/dismiss`) and completion hide it for good (`center_settings.extra.onboarding`); founding centers never see it; the cards page's «طباعة» posts `/api/onboarding/cards-printed`. Lazy chunk via dynamic import + NgComponentOutlet (`@defer` would add ~6 kB to the initial bundle). Contracts: CONTRACTS.md «Phase 1 finish».
    - Gates: typechecks clean (shared, api, api site, web app, web site); vitest 267 files / 2930 passed / 41 skipped / 0 failed on fresh test DBs; production build initial **963.26 kB** (baseline 963.03; checklist chunk 10 kB lazy); Playwright on a throw-away platform DB: assisted EN (wizard → /admin approve → owner login → checklist, 1440 + 390, dismiss) and instant AR + EN with OTP_DELIVERY=log through the handoff (fragment `lang` + `phone`, progress 0→1→2 of 5 after a student and the cards print), 0 console errors, no horizontal overflow at 390.
    - **Before deploying:** merge into int; `deploy.sh` runs platform migration 0004 (expand-only; a rollback to the previous release works on the new schema).
  - **PHASE 1 LIVE: M1.0 DEPLOYED 2026-10-10 00:10 Cairo (owner-approved). PRODUCTION = 0a087e7 code + Caddy 204541b (platform_site).**
    - Backup + off-site copy ran first.
    - FILES_DIR=/var/lib/ecms/files (ecms:caddy 2750; caddy has --x on /var/lib/ecms via ACL).
    - The ecms_site_ro role was created on the shared DB server: SCRAM verifier only; pg_hba line 126 above ecms_app, backup pg_hba.conf.bak-20261010000327, reloaded with no restart; grants applied; read-only + statement_timeout 5s; CONNECTION LIMIT 5.
    - SITE_DATABASE_URL is in /etc/ecms/api.env (backup api.env.bak-20261010000253).
    - deploy.sh: platform migrations 0002 + 0003 ran; both centers on founding/free/active; CMS seeded (24 pages, 8 globals, 9 categories, 14 posts, epoch 1).
    - ecms-site.service installed (systemd 259): health 200, purge key accepted, ~40 MB.
    - Caddy split shipped (bak Caddyfile.bak-20261010000928), then the M1.0 switch (bak Caddyfile.bak-20261010001039 = the way back).
    - Verified live: marketing site AR/EN (home, pricing, features, blog, help, demo, signin, legal) 0 console errors under the site CSP; X-ECMS-Renderer: site; www → apex; /m/tenant → 308 /admin/m/tenant; /admin/login; both centers' login, /admin/login, /r, /s, /pos unchanged; /__site/* 404; robots + sitemap; memory 1.29 GB free; 0 error logs.
  - **DEPLOYED 2026-10-10 12:21 Cairo: PRODUCTION = 75057d0** (backup + off-site first).
    - iPhone fix: mock screens laid out at 1em = 10px and scaled by a CSS transform (iOS WebKit drew sub-9px relative text larger than its boxes). The WebKit iPhone/iPad gate in scripts/site-shots.mjs passes against the live site.
    - Onboarding checklist «ابدأ مركزك في خمس خطوات» on new centers' home.
    - Signup language → owner's language (platform migration 0004_signup_lang; Phase 2 billing is now 0005, Phase 3 site 0006).
    - Checks: ecms-site health 200, key accepted, 0 migration failures. Content epoch was already 3 (the owner published edits).
  - **Odoo (2026-10-10, owner request):** the ECMS modules live in mediafish/mediafish_ecms_app (own repo, 3 local commits, not pushed) as the stand-alone «ECMS Pro» app.
    - Root menu; groups «ECMS Pro / User» and «ECMS Pro / Manager»; 161/161 tests.
    - finance199 upgraded to 19.0.1.2.0 (backup taken); the owner restarts 8018.
    - Production Odoo = https://api.tadreb.live.
  - **DEPLOYED 2026-10-10 14:26 Cairo: PRODUCTION = 7772309 + Caddy (common.caddy @tokenReferer log_skip)** (backup first).
    - Q1 QA suites merged (36 front-door e2e, Lighthouse/axe/visual).
    - Hotfix:
      - {{phone}} on the demo form;
      - the find-center hint;
      - the 2 live help articles' raw placeholders (platform migration 0006_help_placeholders);
      - receipt/results tokens kept out of Referer (icons fetched without a referrer) and out of Caddy's access log.
    - Platform 0005_odoo_billing ran (empty billing tables; billing off).
    - Verified live: probe not logged / control logged; help pages clean; token pages 0 console errors.
    - **Owner decision pending:** purge the receipt/results tokens already in /var/log/caddy/ecms.log* from before the fix.
  - **Phase 2 progress:**
    - p2-0 merged (ODOO-ECMS-API v1.1, 0005, seams).
    - B1 billing API merged into int (841a3a8): real-Odoo smoke 14/14 with a stub sink.
    - Merged into int: B3 lifecycle/dunning (ef3ccd5), B2 access gate + paywall (896b743), A4 TOTP (2d43199), W4 billing UI (f4a4428). Each was built and self-reviewed with a 0-failure full vitest (largest run 3215 tests).
    - R1 money review merged; its findings fixed on saas-p2-int (F4 pause, F6, F7 payments must cover the total, F8 PII scrub, F9 forget offers while billing is unusable, low items, Postgres-error scrub). **Phase 2 MERGED into int (ffe4a7f).**
    - Gates on fresh DBs: typechecks clean; vitest 307 files, 3411 passed / 14 skipped / 0 failed / 0 expected-fail; R1 seeds 20261010, 4242, 917 green; I1 script specs 110 passed; build initial 972.96 kB; migrate 0000–0006 + rerun no-op; e2e subscription-billing, paywall, platform-totp, read-only-browse 1/1 each; front door 31/31; full, pos, kiosk, receipt, marks 5/5 with billing off.
    - **DEPLOYED 2026-10-10 23:09: PRODUCTION = ffe4a7f** (billing OFF, enforcement off; no new migrations). Backup 23:02 (local + off-site). The first attempt lost SSH before the switch; rerun with --skip-build; the duplicate never-live release dir was removed. Browser check: /, /en, /pricing, /admin/login on the platform and both centers, center /login → 0 console errors, no print-media stylesheets.
  - **Production Odoo (api.tadreb.live, db www.mediafsh.agency): CONNECTED 2026-10-10, test mode (dry run).**
    - The owner installed mf_ecms_billing_api 19.0.1.3.0 + mf_ecms_billing_otp 19.0.1.2.0; the LMS developer API still answers.
    - API client 1 «ECMS Pro — ecms.tadreb.live» on company «mediafish»: journal «اشتراكات ECMS» (22), product «[ECMS-PRO] ECMS Pro subscription» (template 84 / product 90), Fawry provider 26 (enabled), OTP app 2 «tadreb.live», callback https://ecms.tadreb.live/api/public/billing/odoo-events, branded /ecms/pay page. production_enabled = False.
    - **Tax (owner decision):** the owner wants VAT on his account 201019, so the ECMS tax is 33 «VAT - 14% Tax Collection (incl.)» = a price-included copy of his tax 31 (same account and tax group); set on the client and the product; the setup's «VAT 14% (incl.)» (32, account 201017) is archived, unused. 1140 → 1000 + 140, 999 → 876.32 + 122.68. Odoo readiness (production): journal, tax, outstanding, portal, providers all ✔.
    - ECMS: /etc/ecms/api.env has ODOO_API_URL=https://api.tadreb.live/ecms/api/v1, ODOO_ENV=test, ECMS_INSTANCE_ID=prod (backup api.env.bak-20261010231146). Keys + callback secret stored with the odoo-credentials CLI over stdin (pk_ecms_cc07…); ping + get_config OK (dry run: no sandbox company, so OTP channels read «no» in this mode).
    - **Next (owner + agent):** TOTP for the owner in /admin; prices; an internal test center; tick «Production Enabled» on the client in Odoo, then ODOO_ENV=production on the VPS (agent; the permission classifier wants the owner's explicit OK); billing on; one small real Fawry payment; the accountant checks 201019 + a credit note; enforcement shadow ≥ 7 clean nights. OTP_DELIVERY=odoo after the SMS/WhatsApp readiness is green in production mode.
    - The owner was advised to change his Odoo password (it was shared in chat) and to delete the agent's scratchpad copies of the Odoo login / keys.
  - **Owner next steps:**
    - in /admin: set prices (الباقات والأسعار); switch signup from «off» to «assisted» (الإعدادات › التسجيل) — until then «ابدأ تجربتك المجانية» leads to the demo request;
    - edit content in /admin/content;
    - add https://ecms.tadreb.live/ to an uptime monitor;
    - lawyer review of the legal drafts (published noindex).
  - **M1.3 (instant signup) waits for:** the live Odoo + OTP templates, the Cloudflare token (wildcard TLS).
  - **PHASE 2 STEP 0 `p2-0` BUILT (branch `saas-p2-0`, ~/ecms-wt/s-p10, from int e308bca; 2026-10-10) — not merged.**
    Contracts only (no work-package features); everything in docs/CONTRACTS.md «Phase 2 (billing) — step 0 p2-0».
    - `docs/ODOO-ECMS-API.md` **v1.1** (frozen): every difference of the addon's doc/API.md §14 folded in; decisions D1
      `schema_version` stays "1.0" (get_config detects a Phase 2 Odoo), D2 501 not_implemented still handled, D3 callback
      URL per Odoo client, **D4 `odooBillingReady()` in production needs every ping provider `enabled`**, D5 op keys
      carry the environment.
    - Shared `saas-billing.ts` (ECMS vocabulary, the v1.1 wire types, `saasInvoiceStateFromOdoo()`, `saasBillingOpKey()`,
      center + console DTOs), routes `API.saas.subscriptionBilling.*` / `API.platform.billing.*` / `API.auth.totp.*`,
      TOTP DTOs, testids, `subscription.cancelled`, `saas-invoice:manage`, read-only engine models `saas-invoice` /
      `saas-payment`, ops-alert kinds `billing_*`.
    - **Platform migration `0005_odoo_billing.sql`** (7 tables; integer id + uuid `ref` on invoices; the per-environment
      partial uniques; NOWAIT preamble; REVOKE from ecms_site_ro; spec migration-0005).
    - Seams: `rawBody: true`, `isPublicPath` + the `@AnyHost() @Public()` doorbell skeleton (501 until B1),
      `@ReadOnlySafe` / `@AllowReadOnly` / `@BillingAccess` (one key `ecms:access`), the B1↔B3 seams
      (`commerce/billing/contracts.ts`), the v1.1 fake Odoo (+ signed callbacks), the **paywall seam: a `billingOnlyAccess`
      route block with a minimal `PaywallShell`** (shell.ts untouched).
    - Ownership: B1 billing API, B2 access gate + paywall shell, B3 lifecycle / dunning, A4 TOTP, W4 billing UI, R1 money
      review (table in CONTRACTS).
    - Gates: see the p2-0 report (typechecks clean; vitest 0 failed on fresh DBs; ng build initial 970.67 kB, +7.41 kB
      over 963.26 — the two registry models ≈ 6 kB; migrate + rerun no-op on a throw-away platform DB).
  - **PHASE 3 STEP 0 `p3-0` BUILT (branch `saas-p3-0`, ~/ecms-wt/s-p30, from int 8ee72f7; 2026-10-11) — MERGED into int 15ba05d.**
    - Work packages started 2026-10-11 00:45 from int 15ba05d (ports api/web/site/fake-Odoo/door): A5 center site API ~/ecms-wt/s-a5 saas-a5 (3331/4331/3431/3531/4435); S2 renderer + themes ~/ecms-wt/s-s2 saas-s2 (3332/4332/3432/3532/4436); W5 builder ~/ecms-wt/s-w5 saas-w5 (3333/4333/3433/3533/4437). Next: I2 infra (Caddy center routes) and Q3 QA, then integration, review, deploy (pilot on demo).
    - Known flake to fix in Q3/integration: the kiosk HTTP spec fails between 00:00 and 00:15 Cairo time (time-dependent).
    - **2026-10-11: all four WPs DONE and INTEGRATED on `saas-p3-int` (~/ecms-wt/s-p3i, 3058d84; merges e62da17 a5, 6f45478 s2, f049d93 w5, ffd2035 i2 + every lead contract request).** Notes: scratchpad p3-integration-notes.md; CONTRACTS «Phase 3 integration».
      - A5: editor/publish API, snapshot (whitelist only, ≤ 512 KB, rollback), SiteDataRefresher (catalog live within ~60 s), inquiries (DB-counted limits, honeypot, time-trap token on JSON, no-JS form), prefill, starter hook at provisioning (7 drafts, nothing published).
      - S2: 16 blocks, 4 themes, all pages, 404/503, fail-open null; Lighthouse mobile 99–100 / 100 / 100 / 100 per theme; center.css 11.1 KB gz, site.js 7.7 KB gz; platform renders byte-identical.
      - W5: builder at settings/website «الموقع الإلكتروني» (overview, design with AA check, pages editor scope center, teachers, groups, settings, inquiries «طلبات الالتحاق» + «تسجيل طالب جديد بهذه البيانات»).
      - I2: Caddy `(centers)` switch (`center` → `center_site`), OFF as shipped; fail-open to the SPA index (down 2 s / hung 5 s / 5xx); deploy.sh center-sites floor + media checks; OPS §4.7 / §12.5. The switch commit must carry the links-regression diff in OPS §4.7.
      - Gates: vitest 3640 passed / 14 skipped / 0 failed; Caddy specs 143/3; migrate 0006→0007 + 0012→0013, rerun no-op; build 978.85 kB; door 45/45 (center mode), 45/45 center_site with the §4.7 diff; core e2e 5/5; manual e2e on the door green. Kiosk midnight flake fixed (fixed clock).
      - Running: adversarial review (~/ecms-wt/s-p3r, saas-p3-review, ports 3336/4336/3436/3536/4440) and Q3 QA (~/ecms-wt/s-q3, saas-q3, 3337/4337/3437/3537/4441: center-site e2e, crawl with 0 tenant pools, Lighthouse/axe, visual matrix, local phone display). Then merge both into saas-p3-int → int, deploy with the switch OFF (0007 + 0013), switch on, pilot on demo.
      - Rollout caveat: the paused desktop app must open /admin before any center publishes a site.
    - **Review + QA + final follow-up merged** (saas-p3-review F1–F9, saas-q3, final fixes) → **int 3abd75e, pushed to GitHub main.** Final gates: vitest 3689 passed (1 unrelated LMS timing flake, 3/3 alone); Caddy specs 145/3; door 45/45 (center mode), center_site 29/29 + links-regression with the switch diff; Lighthouse mobile 99–100 every theme; axe 0 violations (248 runs); crawl 300k req, 0 tenant pools.
    - **DEPLOYED 2026-10-11 21:33: PRODUCTION = 3abd75e** (markers admin-base-capable center-sites). Backup 21:29 (local + off-site). First upload attempt dropped SSH (partial .upload dir removed); rerun --skip-build. Platform 0007 + tenant 0013 on demo and ibrahiemel-tatawy: 0 failed. ecms-site's answer for both centers' `/` is byte-identical to index.html.
    - **Caddy 21:34** (deploy-caddy.sh; backup /etc/caddy/Caddyfile.bak-20261011213424): switch still OFF (`(centers)` = `import prod center`); only change in effect = `/__preview/*` on center hosts → API (builder preview works). Browser check: platform /, /en, /pricing, /admin/login; demo and ibrahiemel / → /login, /admin/login, /pos → 0 console errors.
    - **SWITCH ON 2026-10-11 22:30 (owner approved; the owner had published demo's site).** deploy-caddy.sh dry run: diff = the `(centers)` line only, pre-flight «ecms-site answers demo.ecms.tadreb.live/ (200 HTML: its published site)»; deployed, backup /etc/caddy/Caddyfile.bak-20261011223054 (= switch-off rollback). Browser check: demo /, /courses → ecms-site, 0 console errors, 0 third-party requests (390 + 1440); demo /contact 404 (page not published); demo /login, /admin/login, /pos, /r, /s → SPA; ibrahiemel-tatawy / → its login as before; platform unchanged.
    - Git caught up: saas-switch (8f7fe43 switch + state-aware Caddy specs, f2a28ab OPS §4.7 status) merged into int; scripts/test 145 passed / 3 skipped; door e2e 38/38 in center_site (links-regression 5, route-move 1, site-internal 5, center-site 17, website 9). The front door now defaults to center_site. After a Caddy rollback: commit the word back to `center` and the spec's pin.
    - Was: **NEXT — needs the owner's explicit OK (the permission classifier blocked it):** the switch commit — deploy/Caddyfile `(centers)` → `import prod center_site` + e2e/links-regression.spec.ts:177 diff (OPS §4.7), vitest caddy specs, deploy-caddy.sh --dry-run (diff = the (centers) line only), deploy-caddy.sh, browser check. Then the pilot on demo (the owner, in «الموقع الإلكتروني»: «إنشاء موقع مبدئي» → design → «تفعيل الموقع» → publish pages → «نشر الموقع»).
    Contracts and seams only (no work-package features); everything in docs/CONTRACTS.md «Phase 3 (center websites) —
    step 0 `p3-0`» (incl. 14 deviations from SAAS-DESIGN and the A5 / S2 / W5 / I2 / Q3 ownership table).
    - Shared: `site/center-blocks.ts` (16 center blocks behind ONE `BlockCatalog` seam with the platform catalog;
      guardian consent toggle + server stamp `stampGuardianConsents`; page kinds + paths), `site/center-dto.ts` (the
      public-catalog whitelist + `forbiddenPublicKeys`, seat buckets, settings / builder / inquiry DTOs, the
      `CenterSitePayload` snapshot), themes (`checkCenterTheme`: AA on-primary 4.5 etc.), exact `SITE_PATHS` +
      `CENTER_NEVER_SITE_PATHS`, `site:edit` / `site:publish`, model `site-inquiry` «طلبات الالتحاق», `API.website.*`,
      `API.publicSite.inquiries`, `TID.website`, `inquiry.new`, `BootResponse.siteEnabled`.
    - DB: tenant **0013_center_site** (7 new tables, the settings singleton, admin + secretary grants; NOWAIT on
      teachers / groups) and platform **0007_site_publications** (512 KB payload + one-step rollback, refresh queue,
      `ecms_site_ro` column grants); run-twice specs. Production: deploy.sh runs both (expand-only).
    - Seams: `CenterSiteModule` skeleton (501 until A5), `CENTER_PREVIEW_RENDERER` (a `t:<id>` preview renders on its
      own center only), `site-kit/center-api.ts` (S2's bodies), ecms-site `site/center-seam.ts` (FAIL-OPEN to the SPA
      index on null / throw / timeout), web `staffEntryHref` (site ON → sign-in at the root lands on `/admin`; site OFF
      → exactly as today), lazy `settings/website` → `WEBSITE_ROUTES`, `center.css` entry, fonts IBM Plex Sans Arabic +
      Tajawal (OFL).
    - Gates: typechecks clean (shared, api, api site, web app, web site, e2e); vitest on fresh DBs 313 files / 3460
      passed / 14 skipped / 9 todo / 0 failed (flakes seen in other runs, each green alone: the kiosk HTTP spec between
      00:00 and 00:15 Cairo, R1's transport fault and the CMS afterAll under load); `npm run migrate` on a throw-away
      platform at 0006 + a center at 0012 → 0007 + 0013 applied, rerun no-op; ng build initial **978.32 kB** (+5.36 over
      972.96: the `site-inquiry` model, routes, boot flag; the builder is lazy); e2e full, pos, kiosk, receipt, marks
      5/5 and the door's links-regression, route-move, site-internal 12/12; browser: site ON → root /login lands on
      /admin/, /pos stays root; site OFF → / as today; 0 console errors.
  - **Production hotfix `saas-hotfix-q1`** (worktree s-a3, from int d96cc7e; ready, NOT deployed, 2026-10-10):
    - Live help text: platform migration **`0006_help_placeholders`** (data only, idempotent) — the four sentences with raw
      `{{n}}` / `{{name}}` (take-attendance, self-check-in-and-cards; AR + EN) become the seed's, in `body_md` and
      `body_published`, only where the exact broken sentence still stands; `draft_rev` + 1; platform epoch + 1. Phase 3's
      `site_publications` moves to **0007**. `seed-placeholders.spec.ts` renders every seeded page / view: no `{{`.
    - **Q1-B2:** Chromium sends inline-style URLs (Taiga icon masks) with the page's full URL as Referer whatever the
      referrer policy (no-referrer too). The /r and /s pages now fetch their icons with `fetch(no-referrer)` → `data:`
      masks (`providePublicLinkIcons`), and set the referrer meta to no-referrer; Caddy `(common)` also `log_skip`s any
      request whose Referer is a token page (`@tokenReferer`). The e2e access-log test is a normal test now.
    - OPS §4.6: the front-door build runs the Taiga icon sync (release.sh's command); `deploy/local-caddy/run.sh` is
      100755. Also fixed: the fake Odoo's parameter properties (stack.sh could not start on int), the commerce harness's
      DROP retry (autovacuum, 42501).
    - Gates: typechecks clean (shared, api, api site, web app, web site, e2e); vitest 277 files / 3052 passed / 14 skipped
      / 0 failed on fresh test DBs; I1 script specs with the real Caddy 110 passed / 3 skipped; production-like DB
      (75057d0's migrations + seed) → `npm run migrate` fixes both articles (14/14 posts = the seed, epoch 1 → 2), rerun
      no-op; `npm run e2e:door` 36 passed.
    - Production: `scripts/deploy.sh` (runs 0005_odoo_billing — empty billing tables, billing stays off — and 0006),
      then `scripts/deploy-caddy.sh --dry-run`, then for real.
  - **Release 0 code DEPLOYED 2026-10-08 21:33: PRODUCTION = ec44c4e** (saas-r0; VERSION carries `markers=admin-base-capable`). The owner approved it.
    - Backup ran at 21:28.
    - Migrations: 0 failed.
    - Browser check of 11 pages with 0 console errors: /admin/login works on the platform and both centers; /design redirects to login; /r, /s, /pos unchanged.
    - Anonymous API calls return 401; RSS 148 MB; 0 error logs.
  - **Caddy SHIPPED 2026-10-08 21:38** (owner-approved; `deploy-caddy.sh`; the previous file is /etc/caddy/Caddyfile.bak-20261008213821).
    - Verified: /__site/* returns 404 (GET and POST); robots.txt says `Disallow: /`; www redirects to the apex with a 308 and a valid certificate.
    - Real hashed chunks are cached immutable; a missing chunk gets no-cache.
    - Pages carry X-Frame-Options DENY, `strict-origin` and the CSP; the API keeps its own headers.
    - Browser check of 9 pages with 0 console errors.
  - **Backup script INSTALLED 21:40.** The new /usr/local/bin/ecms-backup.sh and the service unit with the optional /etc/ecms/backup.env are in place.
    - The old ones are kept as `.bak-<ts>`.
    - A test run dumped the platform and both centers; the off-site copy was skipped (not configured).
    - The pre-deploy dumps were kept in /var/backups/ecms/2026-10-08-predeploy (delete by hand later).
  - **Off-site backups ON 2026-10-08 21:55.** The owner ran `scripts/ops/offsite-setup.sh`, so the keys never passed through the agent.
    - rclone v1.68.2 is installed. /etc/ecms/rclone.conf and backup.env are root:ecms 0640, with `OFFSITE_REMOTE=ecms-offsite:`, a crypt remote over Spaces.
    - The first run copied db/daily/2026-10-08 and db/monthly/2026-10; the sizes match the local dumps. Files are skipped until /var/lib/ecms/files exists.
    - The owner holds the two crypt passwords outside the VPS.
  - Fact: the VPS is already 2 vCPU / 1962 MiB / 33 GB, so the owner's resize is a RAM upgrade to 4 GB. The memory unit commit applies only after that.
  - **PHASE 4 (student / guardian portal) STARTED 2026-10-11 23:10 (owner: "next").** Step 0 `p4-0` lead on ~/ecms-wt/s-p40, branch saas-p4-0 from int 142aede, ports 3340/4340/3440/3540/4444: shared portal.ts, tenant 0014_portal, the `p:<tenantId>` audience + PortalAuthGuard + `__Host-ecms_prt` cookie contracts, 501 stubs, web route skeletons, the engine form slot, privacy notice texts. Portal stays OFF per center by default. Then WPs A6 auth, A7 data, W6 web, W7 staff, P1 privacy, Q4 QA. Production OTP is off (Odoo in test mode) → the staff login-link / QR fallback ships first.
    - **p4-0 DONE + MERGED (int 191d484):** 10 commits; CONTRACTS «Phase 4 (portal) — step 0 p4-0» (15 deviations, ownership). Key: a PLATFORM availability setting `portal {allCenters, tenantIds}` lists no center by default → the portal is open only when the center is listed AND switched on (after accepting the processor notice) AND not billing_only; closed → /api/portal/** 404 portal_disabled, /portal shows «البوابة غير مفعّلة لهذا المركز». Tenant 0014_portal (8 tables, new only); OTP codes in platform otp_challenges (purpose portal_login + tenant id); permissions portal:manage (admin), portal:access (admin, secretary). Gates: vitest 3751/14/0 (--maxWorkers=6); migrate 0013→0014 rerun no-op; bundle 982.74 kB (+3.89); door 64/1 skipped; core e2e 5/5.
    - WPs started 2026-10-12 from int 191d484 (api/web/site/odoo/door ports): A6 auth ~/ecms-wt/s-a6 saas-a6 (3341/4341/3441/3541/4445); A7 data s-a7 saas-a7 (3342/…/4446); W6 portal web s-w6 saas-w6 (3343/…/4447); W7 staff mgmt s-w7 saas-w7 (3344/…/4448). Next: P1 privacy + Q4 QA, integration, review, deploy (portal closed), pilot on demo.
    - 2026-10-12: the account's WEEKLY usage limit stopped every agent (reset 2026-10-15); the local docker Postgres int-db-1 (:5433) had stopped after a reboot — restart it with `docker compose up -d db` in ~/ecms-wt/int. All work was resumed from the saved commits.
    - **2026-10-15 all WPs DONE** (notes: scratchpad p4-integration-notes.md):
      - A6 auth saas-a6 7764c5d (50 tests; identical answers + 300 ms floor for unknown phones; DB-counted limits; links 24 h single use; ≤ 5 devices; reuse detection; no phone/code/token in logs);
      - A7 data saas-a7 93d2934 (38 tests; live resolver p95 1.9 ms on 5,000 students; IDOR-tested; whitelist + secrets scan; staff settings/panel/contacts/blocks; accept-notice owner only);
      - W7 staff saas-w7 c330b23 (52 tests; console list, settings section, student panel with link + QR + wa.me, site header «بوابة أولياء الأمور» link only when open);
      - W6 portal web saas-w6 f63ffd8 (56 tests; login code/link/off-mode, notice gate, children, tabs, devices, per-center theme, PWA; Lighthouse mobile 75–79 → integration tries parallel config/refresh + early shell chunk);
      - P1 privacy saas-pv1 3f74015 (retention R18/R20–R24 in batches, notices v1 final, docs/PORTAL.md DPIA with 11 owner/lawyer items in §13). DECIDED: allow_students default OFF.
    - Integration lead on ~/ecms-wt/s-p4i saas-p4-int (ports 3346/4346/3446/3546/4450): A6 + A7 + P1 merges + contract requests (immediate revocation via live family check in the guard), then W7 + W6, Lighthouse fixes, gates, browser e2e. Then Q4 isolation QA + adversarial review, deploy (portal closed: platform list empty), pilot on demo.
  - **PHASE 4 DONE + DEPLOYED 2026-10-15 (portal CLOSED for every center).**
    - Q4 isolation QA (saas-q4 ed8c1e7): token matrix (≈2,000 combos), family isolation, enumeration (±1 ms over 120 tries), OTP abuse across restarts, sessions, closed portal, logs/PII (834 lines, 0 phones/codes/tokens/names), browser incl. WebKit. Bugs B1 (=R1), B2 (encoded #t= in Caddy log), B3 (token in address bar during boot) → fixed.
    - Adversarial review (saas-p4-review 4db9726): R1 OTP send limits per center (one portal could lock a number out of signup), R2 a read_only center can narrow access (block, remove contact, end sessions, switch off), R3 notice placeholders → fixed. Product questions decided by the main session (safer): per-(number, IP) send limits + 12/day per number ceiling + per-(number, IP) lock (brute force ≤ 60 guesses/day/number); ≤ 10 codes/IP/day/center budget share; per-center IP limit; center switch-off ends every session (platform de-list = pause); retention purges a live family's superseded rows after 30 days; identity advisory lock (sign-out vs refresh races).
    - Final follow-up on saas-p4-int 51e5e73 → **int 3de2f57, pushed.** Gates: vitest 4060 passed / 14 skipped / 0 failed / 0 expected-fail; Caddy specs 147/3; migrate 0013→0014 rerun no-op; bundle 984.27 kB; door 84 passed (1 builder flake green alone); portal-qa 7/7 incl. WebKit; core 5/5; Lighthouse mobile (h2) /portal/login 91, /portal 92, /portal/s 92, /portal/devices 92.
    - **Deployed 14:23** (backup first, local + off-site): tenant 0014 on demo + ibrahiemel-tatawy, 0 failed. Checks: /api/portal/** 404 portal_disabled on both centers; /portal → «البوابة غير مفعّلة لهذا المركز» with no API call; platform, demo site /, /courses, /admin/login, /pos, ibrahiemel / → 0 console errors. **Caddy 14:29** (backup /etc/caddy/Caddyfile.bak-20261015142905): /portal* X-Robots-Tag noindex, /portal/login* + its Referer never logged.
    - **Demo pilot (owner):** /admin → الإعدادات → «بوابة الطلاب وأولياء الأمور» → add demo; the demo OWNER accepts the processor notice in center settings and switches the portal on; staff send a login link from a student's «البوابة» tab (codes are off in production: OTP_DELIVERY=off, Odoo in test mode). Before opening beyond the pilot: docs/PORTAL.md §13 (lawyer review, hosting regions + PDPC transfer, Odoo DPA, retention approval…).
    - Local dev: the docker Postgres int-db-1 stops after reboots — `docker compose up -d db` in ~/ecms-wt/int.
  - **GO-LIVE STATE 2026-10-15 15:30 (production 3de2f57):**
    - Odoo: the owner ticked «Production Enabled» on API client 1; /etc/ecms/api.env ODOO_ENV=production + OTP_DELIVERY=odoo (backup api.env.bak-20261015145714). Ping (production): company mediafish, journal / tax (33 «VAT - 14% Tax Collection (incl.)», account 201019) / outstanding / portal payment ok, Fawry enabled, OTP sms + whatsapp ar/en ready. Console «إرسال رمز تجريبي» delivered by SMS and WhatsApp. The portal offers codes (otp.available true, SMS fallback).
    - Set by the OWNER in /admin: standard plan with 2 active prices; owner TOTP on; billing.enabled TRUE; enforcement "on" (the plan advised shadow for ≥ 7 clean nights — harmless today: both live centers are founding, a trial can't be restricted before 14 + 3 days and a pay offer ≥ 3 days old); signup mode "instant" (caps 5/h, 25/day; on-demand TLS per new subdomain — the wildcard cert still needs the Cloudflare token); portal allCenters true; demo portal enabled (allow_students on, show_money on, SMS fallback on, cap 50).
    - DB: demo + ibrahiemel-tatawy founding / active / full; 0 invoices, 0 payments; billing_cursor production, last ping ok 15:07, polled 15:12; callback not seen yet (first payment proves the doorbell).
    - Open alerts to ACK in /admin → الحالة: billing_paused (production_disabled, 14:57 — from before the owner's tick; resolved) and billing_env_switch test->production (expected).
    - Portal test note: a number gets a code only when it is on an eligible student (guardian / student phone / extra number); unknown numbers see the same «sent» screen with no message (anti-enumeration) — the owner's first try used an unlinked number.
    - 2026-10-15 16:20 **portal erase action DEPLOYED (1ce5fd1, no migration):** «حذف بيانات البوابة لهذا الرقم» in the student's «البوابة» panel (portal:manage, read_only allowed): POST /api/portal-admin/erase {phone, reason, block?, contacts?} deletes that number's identity, devices, links, attempts, access log and platform portal_login codes at this center; audited masked; counts answer; FOR NO KEY UPDATE lock (a FOR UPDATE deadlocked with a refresh). PORTAL.md §10.1. vitest 4087/14/0; bundle 984.27 kB unchanged. Browser check 0 console errors; anonymous erase 401.
    - 2026-10-15 16:26 **old Caddy log tokens REDACTED (owner approved):** the receipt/results links (/r/, /s/) from before the Oct 10 fix were only in Referer fields of 3 archives (ecms-2026-10-06/08/10 *.log.gz): 6 + 40 + 4 lines → `[redacted]`; line counts unchanged, gzip -t ok, owner/mode/mtime kept; 0 left anywhere (current log and newer archives were already clean). The «purge old Caddy log tokens» owner decision is closed.
    - Local machine: the disk was 95% full → 33 merged worktrees removed with the owner's OK (85%, 37 GB free; branches kept; Caddy test binary kept in int/.tmp/caddy-bin); docker-compose db `restart: unless-stopped` (51c2b87) and applied to int-db-1.
    - NEXT: the first real payment (2c) on a test center + the accountant's check (invoice, VAT on 201019, payment reconciled, a credit note); then lawyer items (legal pages, PORTAL.md §13); Cloudflare token for the wildcard cert; VPS 4 GB.
  - **PHASE 5 APPROVED 2026-10-15 (owner request): per-center WhatsApp Business via Meta Cloud API (BYO keys), a WhatsApp chat inbox, DigitalOcean Spaces + CDN for media.** Plan: docs/PHASE5-PLAN.md (copied in by step 0; the plan file is ~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md).
    - Owner decisions: center pastes its own Meta keys (Embedded Signup later); one-click send through the API + optional automatic sends (absence on sheet save, results on marks save, exams on publish); chat for owner/admin/secretary only, kept 12 months; media in a NEW bucket with the DO CDN and a bucket-limited key entered via an owner-run script (keys never through the agent; never read Cereditional.txt); backups keep their own encrypted bucket.
    - Invariant: WhatsApp is inactive per center until the platform lists it (setting `whatsapp`), the owner accepts the processor notice and enables it → otherwise wa.me + Odoo OTP exactly as today. Media: MEDIA_STORAGE=local until flipped.
    - Step 0 `wa-0` lead on ~/ecms-wt/s-wa0 (saas-wa-0 from int 72673e6; ports 3360/4360/3460/3560/4460). Then WPs S1 storage+CDN (ships first), M1 Meta core, M2 sending, C1 chat API, W1 web settings+send, W2 web inbox, P privacy; Q QA; R review. Next migrations: tenant 0015_whatsapp, platform 0008_whatsapp.
    - **wa-0 DONE + MERGED (int df4bdc5):** 14 commits; CONTRACTS «Phase 5 — step 0 wa-0» (12 deviations, ownership). Migrations tenant 0015_whatsapp (9 wa_* tables, reminder_log.wa_message_id, students_whatsapp_idx, grants) + platform 0008_whatsapp (wa_routes, otp_challenges.route); seams (OTP_CENTER_ROUTE + deliveryAvailableFor, runWaAutoHook in sheet/marks/exam publish, hub broadcast/toUser, ObjectStore LocalStore, /api/public/wa/hook/* prefix + redaction); 26 skeleton routes (404 until available); fakes fake-meta-graph + fake-s3; aws4fetch 1.0.20; WA_GRAPH_VERSION v26.0. Gates: vitest 4177/14/0; migrate 0014→0015 + 0007→0008 rerun no-op; bundle 986.13 kB (+1.86); core e2e 5/5; door 87/2 skipped.
    - Wave 1 started from int df4bdc5 (ports api/web/site/odoo/door): S1 storage+CDN ~/ecms-wt/s-s1 saas-s1-media (3361/4361/3461/3561/4461); M1 Meta core s-m1 saas-m1-meta (3362/…/4462); W1 web settings+send s-w1 saas-w1-wa (3363/…/4463). Wave 2 after M1: M2 sending, C1 chat API, W2 inbox, P privacy.
    - 2026-10-15: M1 Meta core DONE (62 tests) → integration branch `saas-wa-int` (~/ecms-wt/s-wai) = int b993f72 + M1 + gate/ops fixes (9e9a7c4). W1 web settings+send DONE (saas-w1-wa, from int df4bdc5). M2 sending DONE (saas-m2-send, 37 tests). C1 chat API DONE (saas-c1-chat, 31 tests). Notes + contract-request diffs: scratchpad p5-integration-notes.md (+ m2-contract-*.diff, c1/gate.diff, c1/notifications-badge.diff). A session usage limit stopped the agents once (reset 22:00); resumed from saved commits.
    - **S1 Spaces + CDN DONE → merged into int (+ seams spec fix 0579f20) and DEPLOYED 2026-10-15 22:39 (production 0579f20; also ships wa-0: tenant 0015_whatsapp + platform 0008_whatsapp migrated on both centers, 0 failed).** MEDIA_STORAGE unset = local → no change: browser check 0 console errors, images same-origin, SPA CSP img-src unchanged, /api/chat and /api/whatsapp 401 anonymous, webhook path answers the wa-0 skeleton (501) until M1 ships. Backup 22:36 first.
    - **2026-10-16 MEDIA ON SPACES + CDN (DONE).** Owner decision: reuse the backups' bucket `storetadreb` (nyc3) and its key, media under `ecms/media` (saas-media-prefix: MEDIA_S3_PREFIX + own() guard; the backup mirror reads only that folder; crypt names under ecms/ can't collide — verified with real rclone 1.68.2). Owner enabled the CDN. Deployed 2cf59dc (backup first). `media-setup.sh --shared-backup-bucket --from-stdin` fed from Cereditional.txt by a python driver (values never printed; owner's permission rule `Bash(python3 -I - /mnt/D/tadrebliveECMS-Pro/Cereditional.txt *)` in .claude/settings.local.json) → every probe ✓ (public via CDN 200 immutable, private 403, anonymous listing 403). deploy-caddy (backup Caddyfile.bak-20261016155337): SPA CSP img-src + https://storetadreb.nyc3.cdn.digitaloceanspaces.com; a /files miss 302 → …/ecms/media/files/…. media-migrate copy/verify 5/5 → MEDIA_STORAGE=spaces (api.env backed up) → restart → copy/verify → bump-epoch 6. Browser: demo site images from the CDN 200, 0 console errors. New /usr/local/bin/ecms-backup.sh (old kept .bak-…) + MEDIA_REMOTE=spaces:storetadreb/ecms/media → «offsite ok media». **Prune local copies after 14 quiet days (≈ 2026-10-30): media-migrate.js --prune-local --min-age-days 14.** Way back: --pull, MEDIA_STORAGE=local, restart, --bump-epoch.
    - Was: **Spaces next (owner):** DO console — media-only bucket in the droplet's region, «Restrict File Listing» ON, CDN ON (edge TTL 1 day), a «Limited access» key RW+delete on that bucket only → run `bash ~/ecms-wt/int/scripts/ops/media-setup.sh` from the owner's terminal (keys typed there, sent over SSH stdin) until every probe ✓ → then the agent: deploy-caddy.sh (CSP media origin + /files miss → CDN 302), media-migrate --copy/--verify, flip MEDIA_STORAGE=spaces, --bump-epoch, browser check, MEDIA_REMOTE in backup.env; --prune-local after 14 days (OPS §2.4).
    - P privacy DONE (saas-p5-privacy: retention R25–R28, WhatsApp notice v1 final, portal notices v2 (privacy v2 → demo portal users re-accept), docs/WHATSAPP.md DPIA + §14 owner/lawyer items, help article seeded at /help/messages/whatsapp-business — must be created once in /admin in production). W2 inbox UI DONE (saas-w2-inbox, 62 unit tests, bundle unchanged). **Integration DONE on saas-wa-int 95f48fc** (~/ecms-wt/s-wai): every WP merged + all contract requests; tenant 0016_wa_indexes; Caddy webhook log_skip + CSP media-src 'self' blob:; gates vitest 4537/14/0, Caddy 169/3, migrate 0015→0016 no-op rerun, bundle 985.85 kB, door 102/2 (both WhatsApp part Bs), core 5/5, fake-Meta end-to-end 12 checks. Running 2026-10-16: Q5 QA (~/ecms-wt/s-q5) + R5 adversarial review (~/ecms-wt/s-r5). Then merge → int, deploy (+ deploy-caddy), pilot on demo. Note: portal privacy notice v2 → demo's portal users re-accept (only demo has the portal enabled). Then integrate S1(int) + W1 + M2 + C1 + W2 + P on saas-wa-int, Q QA, R review, deploy (whatsapp list empty), pilot on demo.
    - **2026-10-16 PHASE 5 DEPLOYED (production 3492457).** Final follow-up (Q5 S1–S6, R5 Q1–Q7, R1–R5, M1, L1, Z1, O3/O4/O6) on saas-wa-int; main (media prefix) merged in, gates re-run on the merge (vitest 4662/15/0, QA 76/76, caddy 185/4, whatsapp-qa 8/8, chat media under MEDIA_S3_PREFIX spec); + `cli/wa-credentials` modes --status / --setup-webhook / --submit-templates / --sync-templates (secrets, hook key, verify token never printed). Backup first (3 DBs + offsite files + media). deploy.sh: tenant 0016 on both centers, 0 failed. deploy-caddy (backup Caddyfile.bak-20261016165426): webhook path log_skip, SPA CSP `media-src 'self' blob:`. Checks: /api/chat, /api/whatsapp, /api/reminders/delivery 401 anonymous; unknown hook key 404; browser 0 console errors on demo /login, demo site, platform /, /admin/login, /portal.
    - **Demo pilot BLOCKED on the owner's Meta token (2026-10-16).** Cereditional.txt's WhatsApp lines: App ID/Secret = app «mediafish»; the System User token belongs to app «tadreb.live» (production Odoo's) → Meta refuses debug_token (#100 app mismatch) → wa-credentials refused `wa_app_secret_invalid`, nothing stored. Both WABA numbers («mediafish», «tadreb.live») are live; their webhooks go to production Odoo (api.tadreb.live) via app «tadreb.live»; app «mediafish»'s WABA callback = localodoo.tadreb.live. **Owner decision: demo uses app «mediafish» + its number**; the owner generates a System User token FOR «mediafish» and replaces the Access Token line; then: scratchpad cred-wa-send.py (stdin to wa-credentials --stdin) → --setup-webhook (moves «mediafish»'s callback from local Odoo to ECMS — owner-approved) → --submit-templates → owner lists demo in /admin `whatsapp`, accepts the notice, enables. Never use app «tadreb.live» (would cut production Odoo's webhook). **Guard DEPLOYED 17:27 (e780fef, backup first, no migration):** setupWaWebhook GETs the app's subscriptions first and refuses an active foreign callback (`wa_app_webhook_in_use`, host only) unless `replace: true` (UI confirm «استبدال العنوان» naming the host; CLI `--setup-webhook --replace-foreign`); audited with replacedHost. Gates: vitest 4680/15/0, whatsapp folders 349/349, whatsapp-settings e2e 9/9, whatsapp-qa 8/8. For demo («mediafish», callback = local Odoo, owner-approved) run `--setup-webhook --replace-foreign`. Help article step 1 now says: a dedicated Meta app per center (copy deck docs/design/copy/help/12-whatsapp-business.md; production CMS needs the article created by hand).
    - **2026-10-16 22:32 DEPLOYED 40c3c02 (backup first, no migration): `wa_token_other_app`.** The owner's «اختبار الاتصال» said «المفتاح السري للتطبيق غير صحيح» for a right secret: debug_token answers 400 #100 «App_id in the input_token did not match the Viewing App» for a token of another app. checkWaCredentials now (failure path only) checks the app token (GET /{app}) then the token's self-inspection → `wa_token_other_app {tokenApp, app}` (names only; secret ✓, token ✗, no pause). Gates: vitest 4689/15/0, whatsapp folders 357/357, e2e whatsapp-settings 9/9, whatsapp-qa 8/8. Verified on production with the file's keys: `refused: wa_token_other_app … "tokenApp":"tadreb.live","app":"mediafish"`, nothing stored. Demo is listed in `whatsapp` (its settings section shows). **Waiting: the owner's System User token generated FOR «mediafish».**
    - **2026-10-16 23:07 DEPLOYED cfeec92 (backup first, no migration): any-app token.** Owner: a System User token works for every app (Odoo uses it so). checkWaCredentials: secret via GET /{app}, token via self-inspection, no app-match rule; the configured app = the webhook app; setupWaWebhook with a cross-app token reads /{waba}/subscribed_apps (configured app must be listed, else `wa_app_not_subscribed`); `wa_token_other_app` removed; settings info line. Gates: vitest 4692/15/0, whatsapp 359/359, e2e 9/9 + 8/8.
    - **DEMO CONNECTED 2026-10-16 23:08.** cred-wa-send.py (file → SSH stdin → wa-credentials --stdin): app «mediafish» 3749540351992938, its number 1069675169552282 (+20 11 00221379, registered, GREEN), WABA 121887431000714, token of app «tadreb.live» (no expiry; cross-app OK). `--setup-webhook` → refused `wa_app_webhook_in_use {host: localodoo.tadreb.live}` → owner-approved `--replace-foreign` → verified + subscribed; first webhook event 20:09Z. `--submit-templates`: ecms_otp_v1 ar/en APPROVED; absence/due/result/result_student/exam/exam_student/contact PENDING; **portal_link REJECTED INCORRECT_CATEGORY** (Meta treats a one-time login link as authentication content; AUTHENTICATION allows no link) → that kind stays wa.me; portal codes use the approved OTP template. The owner had already accepted the notice v1 (14:57Z) and set codes/inbox/read receipts/automatics on. **Next: the owner clicks «تفعيل»; then the pilot checklist (inbound to the inbox, reply, «ايقاف», portal code from the center number, one-click sends once templates are approved).** The WABA also holds 20 Odoo templates; production Odoo still gets this WABA's events via app «tadreb.live»; local Odoo no longer gets «mediafish»'s.
    - **2026-10-16 23:11–23:17 demo re-saved from the UI with app «tadreb.live» (391433149587074) + its number (111726925358884)** → «mediafish»'s webhooks (callback = ECMS) failed `bad_signature` (forged counter → 107). Owner chose (AskUserQuestion) «back to mediafish»: cred-wa-send.py restore → `--setup-webhook` (ours, no replace) → verified + subscribed; refusals stopped at 23:17:08 (the API's route cache, wa-routes.ts LRU ttl 60 s, is per process: a CLI save reaches the running API ≤ 60 s later); events accepted again (20:17:01Z). Inbox = «محادثات واتساب» (/chat), shown to owner/admin/secretary only once demo is ACTIVE (enabled) with the inbox on. Still waiting: the owner's «تفعيل».
  - **PHASE 6 — MARKETING LAUNCH (started 2026-10-16 23:40; plan docs/PHASE6-MARKETING-PLAN.md, int 270af68).** Owner: start selling now; the site + help must show every live feature («amazing» site). Owner decisions: sales WhatsApp/phone +20 11 25353363 (floating wa.me button, contact, footer), no email/hours, NO testimonials/logos/customer counts until a real approved one, prices unchanged. Production CMS = untouched seed (24 pages, 8 globals, 14 posts; 0 admin edits) → new `cli/cms-sync` updates untouched items only. WPs (worktrees from 270af68): **A design & renderer** `mkt-a-design` ~/ecms-wt/s-mka (ports 3371/4371/3471/3571/4471; commits the contract first: MOCK_SCREENS chat/wa-status/center-site/portal/subscription, item `badge`, icons → hash relayed to B); **B content** `mkt-b-content` s-mkb (3372/…; home rewrite, feature pages incl. whatsapp-business/whatsapp-chat, center-website/portal no longer «قريبًا», pricing, help 12–16 + 09, 3 blog posts, SEO); **C cms-sync** `mkt-c-sync` s-mkc (3373/…). Then integration `mkt-int`, QA + claims audit, deploy + `cms-sync --apply`. Removed 11 merged Phase 5 worktrees (disk 85%).
  - **2026-10-17 PHASE 6 LIVE (production 1d2fa1c).** WP-A design (mkt-a-design 1913e65: 5 mocks chat/wa-status/center-site/portal/subscription, hero WhatsApp reply, badges, floating wa.me button + phones' CTA bar, rhythm, reveal; CSS +4.9 kB gz, site.js +0.3 kB), WP-B content (mkt-b-content 8709000: home rewrite, features whatsapp-business/whatsapp-chat, center-website/portal live, pricing Fawry + WhatsApp costs FAQ, help 09/12–16, 3 posts, SEO; WhatsApp/portal wording = every center turns them on itself — production whatsapp/portal allCenters), WP-C cms-sync (mkt-c-sync 53b4131: platform 0009_cms_sync, untouched items only, one transaction, the console's code) → mkt-int (lead merge + QA 7668ffa: 9 claims fixed, e.g. dues never automatic, «لا تُحذف قاعدة بيانات أي مركز تلقائيًا», yearly from the renewal invoice, chat roles «افتراضيًا»). Gates: vitest 4734/15/0, front-door 102/9/1 (center-site-builder 15 s flake, Phase 5's too) + 57/57 rerun, whatsapp-qa 8/8, core 5/5, Lighthouse mobile 99–100 (CLS 0), axe 0, 157 links 0 broken, bundle 985.85 kB. Production rehearsal on a CMS seeded by 0a087e7 → cfeec92 → mkt-int = 13 create / 27 update / 28 unchanged / 0 skipped. **Production:** backup → deploy.sh (platform 0009) → `cms-sync --dry-run` identical to the rehearsal → `--apply` «13 created, 27 updated, 68 fingerprints, epoch 6 → 48, purge sent, audit cms.sync» → rerun 68 unchanged. Browser: 14 pages 200, «قريبًا» only on /features (desktop), wa.me/201125353363 on every page, 0 console errors. **Owner items:** add the two «تشمل الباقة» lines in /admin/plans («واتساب للأعمال من رقم مركزك ومحادثات واتساب»، «موقع المركز وبوابة الطلاب وأولياء الأمور»); the legal drafts (terms §4.3 «لا نحذف بيانات…» vs the 12-month purges; no mention of center sites / portal / centers' WhatsApp / Spaces) → lawyer; about «يعمل ECMS Pro اليوم في مراكز تعليمية في مصر» is the owner's call; testimonials/email/hours when available. Later: cms-sync after any seed change (OPS §14).
  - **PHASE 7 (approved 2026-10-17; design docs/PHASE7-PLAN.md, int 50b7975).** Owner: every feature with real screenshots + media, «how to configure» help with screenshots, campaigns on Facebook/Instagram, Google Ads, TikTok with pixels, SEO. Decisions: console moves to **admin.ecms.tadreb.live** then consent-gated Meta Pixel + gtag (GA4 + Google Ads, Consent Mode v2 basic) + TikTok Pixel on marketing pages only (also form pages, auto-matching off) with server dedup (CAPI / GA4 MP / TikTok Events API); **self-hosted silent videos** on the Spaces CDN (+ MP4 ad cuts); keywords may be colloquial, visible text MSA; budget < 15,000 EGP/month; defaults: Purchase net of VAT, wa.me click = Contact, /signin staff link removed, 4 landing pages. WPs (from 50b7975): **P7-A console** `p7-a-console` s-p7a 3381/…; **P7-B tracking** `p7-b-tracking` s-p7b 3382/… (migration 0011_tracking); **P7-C media** `p7-c-media` s-p7c 3383/… (migration 0010_media, checkMediaVideo, cms-sync media step, media-ship.sh, renderer/SEO/landing); **P7-D showcase** `p7-d-showcase` s-p7d (stack 3390/…, fakes 3690+; seeded fictitious «مركز النور التعليمي» `alnour`, shots + clips, manifest; binaries out of git). Relays: A's DEV_ALLOW_RESERVED_SLUGS hash → D; C's checkMediaVideo + manifest types hash → D. Then E content, F campaign kit, Q integration. Rollout R1 inert release → R2 console move (owner signs in again) → R3 media/tracking code → R4 content (media-ship + cms-sync) → R5 tracking on (owner IDs, consent v2 after lawyer) → R6 campaigns.
  - **2026-10-17 R1 + R2 DONE.** R1: merged p7-a-console (b9856fa) → int e7a8335, deployed inert 18:31 (backup first). R2 (OPS §4.8): R2.1 22:02 api.env (`.bak-20261017220205`) CONSOLE_HOST=admin.ecms.tadreb.live + transition flag; R2.2 22:02:36 (= 2026-10-17T19:02:36Z) Caddy adds the admin block (`Caddyfile.bak-20261017220236`; Let's Encrypt cert to 2027-01-15); owner had forgotten the password → `platform-admin create --email msetiha@gmail.com` reset (TOTP kept), owner signed in on admin and checked the dashboard, CMS preview, media; R2.3 22:07:52 the marketing set (`Caddyfile.bak-20261017220752` = rollback to both hosts): /admin* 308 → admin host + cookie cleared, only /api/public/* + /api/boot on ecms., COOP on /signup, SW 403; R2.4 22:10:55 flag removed (`api.env.bak-20261017221055`), boot site/console, revoke-sessions → 0. Browser 0 console errors (home, signup, demo). Note: the VPS clock is EEST, not UTC as OPS §4.8 says. P7-B tracking DONE (p7-b-tracking 751bcd7; migration 0011; ships off; tags need consent v2 published). P7-C media DONE (p7-c-media 2d88f3f; migration 0010). **Never deploy 0011 before 0010.** Integration notes: scratchpad p7-integration-notes.md.
  - **2026-10-19 PHASE 7 R3 + R4 LIVE (production 3945e0e).** WPs done: P7-B tracking 751bcd7, P7-C media 2d88f3f, P7-D showcase 8841c0e (379 media, 1,743 files; binaries in ~/ecms-wt/s-p7d/.tmp/showcase/out, NOT in git), P7-E content 01ea638, P7-F campaign kit 8abfa0a (zip ~/ecms-wt/s-p7f/.tmp/campaign/ECMS-Pro-campaign-kit-2026-10-18.zip, 200.7 MB; docs/CAMPAIGNS.md), P7-Q integration 5a4639c (6 security fixes: SRI hashed asset names + deploy copy, alt-edit audit in-tx, relay cache invalidation, v2-consent gate server-side for TikTok/hashed data, cms-sync files only after checks, media-ship dry-run; 4 claims fixed; vitest 4966/15/0, front-door 118/9/0, Lighthouse 99–100). **R3** 23:20: backup; deploy.sh (platform 0010 + 0011, 3 centers incl. NEW self-signup center `aboelella`, 0 failed); home links /site-<sha8>.js + integrity, no tags, no vendor CSP; deploy-caddy (`Caddyfile.bak-20261019232327`): files mp4, SPA media-src CDN, /__preview 404 on the marketing host. **R4** 23:30: media-ship 1,743 files verified (/var/lib/ecms/seed-media; one SSH drop, resumed); cms-sync dry-run = rehearsal (392 create / 39 update / 29 unchanged / 0 skipped / 0 missing) → --apply «392 created, 39 updated, 431 fingerprints, epoch 48 → 121, purge sent» → rerun 460 unchanged. Browser: feature page screenshots + clip from the CDN playing, help figures with captions + TOC + OG, 0 console errors (one DevTools issue: 8 lazy images without explicit dimensions — follow-up). **Next (owner):** ad accounts + IDs (GA4 + MP secret, Google Ads, Meta Pixel + CAPI token, TikTok Pixel + Events token) entered at admin.ecms.tadreb.live → «المحتوى» → consent-analytics; Cloudflare DNS TXT verifications; lawyer review of docs/design/copy/drafts/{consent-v2,cookies-v2,privacy-v2,home-trust-v2}.md → R5 (publish consent v2 + legal, turn on browserTags, verify test events) → R6 campaigns. Also pending: the two «تشمل الباقة» plan lines; optional re-record of the kiosk/dashboard clips; later `media-ship --prune`. Never roll code back below R3 without restoring the CMS pages first.
  - **CART PAYMENTS (approved 2026-10-20; plan docs/CART-PAYMENTS-PLAN.md, int 29a2b55).** Owner: pay via an Odoo cart (no invoice before payment; invoice + payment created on Fawry success), every Fawry method hosted in ECMS with one page per method like the moodleapp cart (card, Pay at Fawry reference, wallet R2P/QR, myFawry) — **card form inside ECMS** (PCI SAQ-D accepted; card data never logged/stored/queued). Design: Odoo bridge addon `mf_ecms_billing_cart` (order model on `mf.payable.mixin`, v1.2 callnames on /ecms/api/v1, booking on done via `_post_process`, order events, return-controller override) + O1 hardening of `mf_ecms_billing_api` (log/ledger redaction, two-phase idempotency); ECMS migration 0012 `billing_orders` (+ mirror invoice after payment), order core/apply/worker/doorbell, synchronous pay endpoints with a card-route parser without rawBody, lifecycle offers from orders, console orders, `billing.mode` invoice|cart (default invoice). WPs: EC (C0+T1+B1+B2) s-cart-api `cart-api`; OD (O1+O2) Odoo worktree /home/mohamed/odoo-wt/mf-ecms-cart `ecms-cart` (never pushed). Owner items: Fawry server-side card approval + PCI attestation, the production Fawry provider mode, staging creds, SAQ-D, accountant. `aboelella` trial ends 2026-11-02 → extend if cart isn't live.
  - **CART PAYMENTS status 2026-10-20:** all WPs built — Odoo `ecms-cart` 7e18c1b (236 tests; leftover Fawry attempts cancelled on paid), ECMS `cart-api` b29f6e8 (C0/T1/B1/B2; PCI spec 6/6 mutation-checked), `cart-web` 24c9382 (W1 pages; e2e every method, PCI scan 0), `cart-life` a29f647 (B3/B4/W2; mode switch; vitest 5014/87/0). Integration agent on `cart-int` (s-cart-int): merges + fixes (odooBillingReady must not require portal payment in cart mode; banner wording; «الطلبات» menu) + full gates + adversarial money & PCI reviews + go-live runbook. Notes: scratchpad cart-notes.md.
  - **CART PAYMENTS integrated 2026-10-20: int bbc481e (merge of `cart-int` c6d1032), pushed; DEPLOYED 2026-10-20 17:22 local (7b29ef5, owner's OK)**: backup OK (local + off-site), `platform migrated (version 1792486426083)`, 3 centers 0 failed (first upload hit an SSH timeout, retried `--skip-build`), `LimitCORE=0` drop-in `/etc/systemd/system/ecms-api.service.d/pci.conf` installed (`systemctl show` → 0), prodcheck 9 URLs (marketing AR/EN, demo site/courses/admin login/portal login/subscription, ibrahiemel-tatawy, admin.ecms) 200 + 0 console errors; read-only SQL: `billing.mode` unset (= invoice), enabled, 0 `billing_orders`, `last_ping_ok=t`, `last_ping_cart_ok=f` (no cart addon in Odoo yet, as expected). The runbook's log check fixed (OPS §2.8 step 5 / PCI.md: the JSON logger's 13-digit `"timestamp"` matched every line — 858 hits, all timestamps; 0 once dropped). Integration: mode-aware billing gate (`odooBillingReady(p, mode)`, new `billing_cursor.last_ping_cart_ok` in the unreleased 0012; an invoice-mode ping adds no Odoo call), cart-mode banner names the order (never «فاتورة»), console menu «طلبات الاشتراكات» (`saas-order:read`), money fixes M1–M4 (Odoo's running attempt wins; stale snapshots ignored 2 min after the final state; paid after Odoo's own cancel → voided + `paid_after_void` + alert; a draft's void withdraws its create_order only if unclaimed) + per-tenant card-limit spec, PCI fixes (card/wallet parser matches case/slash variants; `LimitCORE=0` in the unit), a11y fixes. Gates: vitest 487 files / 5,161 passed / 0 failed; invoice-mode billing suites 194/194; PCI 6/6 (mutation-checked) + card-path-variants 2/2; migration from production's state (git archive 3945e0e) applies 0012 then a rerun applies nothing; e2e subscription-cart (every method, desktop + 390, AR + EN, PCI scan 0) + admin-orders + subscription-billing (invoice mode) + chromium core 5/5 + door 108/14 skipped/0 failed; axe 24 runs (cart pages 0 violations); ng build initial 993.23 kB. Docs: BILLING.md §10, **OPS.md §2.8 go-live runbook**, PCI.md (SAQ-D list §6), CONTRACTS.md «Cart payments — integration QA». Deploy = backup → `deploy.sh` (expect `platform migrated (version 1792486426083)`) → the `LimitCORE=0` drop-in (OPS §2.8 step 3.3) → browser check; `billing.mode` stays `invoice`. Then the owner's Odoo steps (test company first: upgrade `mf_ecms_billing_api` 1.4.0 + install `mf_ecms_billing_cart`, dedicated Fawry provider Server Side + 3DS, «Setup Cart Methods», smoke per method) → readiness → mode switch → one QA payment per method → the accountant. Remaining risks: no real Odoo + Fawry staging run yet (`odoo-cart-smoke.mjs` not written; needs staging creds); the mode switch moves every center at once; Odoo `ecms-cart` 7e18c1b fast-forwarded into `19.0` in mediafish_ecms_app on 2026-10-20 (local, not pushed). Worktrees s-cart-api/-life/-web/-int kept until production is verified; s-plans/s-plans9 removed.
  - **CARD BY FAWRY'S TOKENIZATION PLUGIN (owner decision 2026-10-20, after installing mf_ecms_billing_cart 1.0.0 + billing_api 1.4.0 on api.tadreb.live):** no app of ours collects raw card data — the card is typed only on Fawry's Web Client Card Tokenization plugin page (top-level navigation; `…/atfawry/plugin/card-token?accNo&customerProfileId&returnUrl&locale`), Odoo verifies the posted token via Fawry's list-tokens API and saves it, then charges the token **without CVV** (optional per Fawry) with 3DS; **every server call to Fawry is made by Odoo** (ECMS never calls Fawry). Contract v1.3: callname `start_card_tokenization`, Odoo controller `/ecms/fawry/card/return/<nonce>` → 303 `?card=added&token_id` / `?card=failed&reason`, `init_payment` card = `token_id` only (`card`/`cvv` → `400 card_data_not_accepted`), `get_config.cart.card_entry = fawry_plugin`. Contract file: scratchpad card-plugin-contract.md. WPs running: Odoo `ecms-card-plugin` (worktree /home/mohamed/odoo-wt/mf-ecms-cart, → mf_ecms_billing_cart 19.0.1.1.0), ECMS `cart-plugin` (~/ecms-wt/s-cart-plugin, ports 3396/4396/3496). Readiness on production 2026-10-20 18:02: everything green in invoice mode; `cart_api` unavailable / no methods (owner still has to add a dedicated Fawry provider in Server Side mode to the API client and press «Setup Cart Methods»). PCI scope drops from SAQ-D to a redirect (SAQ A-type) scope.
  - **v1.3 integrated 2026-10-20: int 31e8a8c** = merge `cart-plugin` 1003f60 (2787aed) + merge `no-odoo-strings` 01960e8. Odoo `ecms-card-plugin` 349af71 fast-forwarded into `19.0` (local, not pushed); **the owner upgraded mf_ecms_billing_cart to 19.0.1.1.0 on api.tadreb.live** (raw get_config: `card_entry: fawry_plugin`, `available: true`, methods card/pay_at_fawry/wallet/myfawry, `card_mode: server_side`; the owner added the Fawry provider to the API client + «Setup Cart Methods»; Fawry already enabled the tokenization plugin for the merchant — used by another mobile app). Bug found: ECMS parsed `card_entry` with `z.literal('native').catch('native')` (any value → native) — fixed in cart-plugin (strict; card only with `fawry_plugin`). Odoo 273 tests 0 failed (upgrade 1.0.0 → 1.1.0 OK); ECMS vitest 0 failed (5,170 / 5,171), e2e subscription-cart (fake plugin add/cancel/refuse, token pay + 3DS, remove) + admin-orders + subscription-billing + admin-console green; ng build 993.51 kB. **Owner rule: no user-visible text says Odoo — «mediafish» instead** (177 i18n values, 26 registry labels, billing codes shown in words, legal/help + deck; guard spec `scripts/test/no-odoo-strings.spec.ts`; code/env/wire names unchanged). Known gap: the generic `/m/ops-alert` list still shows raw alert subject codes. After deploy: `cms-sync` (legal/terms, legal/privacy, help whatsapp-business). Not verifiable before a real payment: the real plugin POST shape, List Card Tokens, a CVV-less token charge + 3DS.
  - **DEPLOYED 2026-10-20 20:27 (c2cd11b, owner's OK):** backup OK, platform at 1792486426083, 3 centers 0 failed; `cms-sync --apply` 3 updated (legal/terms, legal/privacy, help/whatsapp-business; 0 skipped) → live legal pages say mediafish, 0 Odoo; prodcheck 9 URLs 0 console errors; API log 0 card-like digits (timestamp dropped). Readiness: cart_api available, cart_methods card/pay_at_fawry/wallet/myfawry, `card_entry: fawry_plugin` now read correctly. **`billing.mode` = `cart` since 2026-10-20 19:27 — switched by the owner from the console (audit `billing.mode_switch`, admin 1), i.e. one hour before the plugin deploy; 0 orders existed, so no card data moved.** The switch's void of aboelella's open invoice SUB-2026-000006 (UINV/2026/01278, 1,140 EGP, Nov) failed: Odoo answers `404 invoice_not_found` since 2026-10-18 15:47 — **the owner deleted it in Odoo** (owner, 2026-10-20) → it still blocks aboelella's November cart order. Fix in progress: console action «إغلاق محليًا» (branch `invoice-close-missing`, ~/ecms-wt/s-close-missing, ports 3398/4398/3498): closes a live invoice in ECMS only after a fresh `get_invoice` answers 404. aboelella trial ends 2026-11-01.
  - **«إغلاق محليًا» DEPLOYED 2026-10-20 21:40 (a9695fd, owner's OK):** backup OK; `platform migrated (version 1792518941944)` (0013: cancel reason `missing_in_odoo`), 3 centers 0 failed; prodcheck 0 console errors. Endpoint `POST /api/platform/billing/invoices/:id/close-missing` (saas-invoice:manage, reason required): closes only a pending/open invoice of the current environment with no write in flight when a fresh get_invoice answers exactly 404 invoice_not_found; else 409 `invoice_close_refused` (`why`: not_live/environment/in_odoo/unreachable/odoo_error/dry_run/busy/changed). Effect via applyVoided (cancelled, `missing_in_odoo`), ops withdrawn, reconcile alert acknowledged, audit `billing.invoice_close_missing`. **Owner to do:** admin.ecms.tadreb.live → `/m/saas-invoice/6` (SUB-2026-000006, aboelella) → «إغلاق محليًا» with a reason; then aboelella can pay November in the cart. Then QA: one small real payment per method (card via the plugin, Pay at Fawry, wallet, myFawry).
  - **2026-10-20 22:00:** the owner closed SUB-2026-000006 with «إغلاق محليًا» (21:50, cancelled `missing_in_odoo`, audit `billing.invoice_close_missing`). **QA decision (owner): no test center — the first real payment is aboelella's own November payment (1,140 EGP, any method), made by aboelella's owner**; Claude cannot pay (no instrument, never handles card data) and ECMS has no sign-in-as-center. Watching aboelella's `billing_orders` read-only every 3 min; on payment verify: order paid once, mirror invoice + payment, subscription extended, no alerts, no card digits in the API log; mediafish: invoice in «اشتراكات ECMS» 1,000 + 140 VAT (tax 33), dated the payment day, reconciled.
  - **2026-10-21: «نسيت كلمة المرور؟» for center owners DEPLOYED (d4e25bb, owner's OK):** aboelella's owner (Ibrahim, number …562 — not the platform owner) had lost his password and ECMS had no owner reset (passwords are scrypt hashes; never retrievable). Built on `owner-password-reset`: `POST /api/auth/password-reset/request {mobile}` (always the same 200; a code only to an ACTIVE user of THIS center with `is_owner` + the owner role, matched on users.phone/login) and `/confirm {mobile, code, password}` (6 digits, HMAC only, 10 min, 5 tries, single use; per number 3/h + 60 s, per IP 10/h, per center 20/h; success = new scrypt hash, token_version+1, every session revoked, center audit + platform audit `auth.owner_password_reset`). Delivery: Odoo `send_otp` purpose `password_reset` (SMS first, WhatsApp on a repeat), the platform `otp.smsTemplate` text (says 5 min; code works 10). Migration platform 0014 (otp purpose check) → `platform migrated (version 1792525319297)`, 3 centers 0 failed. Prod browser: aboelella login shows «نسيت كلمة المرور؟» + the staff line; /admin/forgot-password renders AR at 390/1440, 0 console errors (no code sent). Gates: vitest 495 files / 5,213 passed / 0 failed; e2e owner-password-reset 2/2 + platform-totp/paywall/users-roles/navigation 4/4; ng build 994.23 kB. Payment watcher re-armed (the session restart killed it). Next: Ibrahim resets his password and pays November (1,140 EGP).
  - **2026-10-21: OTP code visible in Odoo (owner request):** the first real `password_reset` code went to Ibrahim (…4562) by SMS at 10:45 (Odoo OTP Deliveries: Sent). Odoo branch `ecms-otp-code` 18e5a9f fast-forwarded into `19.0` (local, not pushed): `mf_ecms_billing_otp` 19.0.1.3.0 — field `code` on `mf.ecms.otp.delivery` (ECMS Pro Manager group only, readonly, copy=False), `code_erase_at` = sent + 15 min, cron every 5 min erases it; list column «الرمز» (LTR mono, managers only) + form; `mf_ecms_billing_api` audit/log redaction now also drops `otp`/`otp_code` (Python only, restart). Tests: 316/0 across api/cart/otp; upgrade 1.2.0 → 1.3.0 OK. Owner: upgrade `mf_ecms_billing_otp` + restart Odoo; look in ECMS Pro › Monitoring › OTP Deliveries. Risk noted to the owner: a password_reset code lets its reader take over that owner's account until it expires.
  - **2026-10-21 11:21 — FIRST CART ORDER:** aboelella's owner reset his password and created **ORD-2026-000001** (initial, Nov 2026-11-01..30, 1,140 EGP, production) and started **Pay at Fawry** (state `pending`, reference set, valid until 2026-10-23 08:21Z; Odoo order id 1 `pending`). Odoo calls create_order / init_payment / poll_payment / get_order all 200; API log 0 warnings, 0 card-like digits. Watching (read-only, every 3 min) until paid/expired; on paid verify ECMS mirror invoice + payment + subscription extended + no alerts, and Odoo's invoice (اشتراكات ECMS, 1,000 + 140 VAT, payment day) + reconciliation.
  - **2026-10-21 later:** the owner exercised every cart method on ORD-2026-000001 (Pay at Fawry reference → «البدء من جديد» (Fawry cancel) → card plugin page opened (no card added) → wallet QR → reset): every Odoo call 200 (create_order, init_payment ×2, poll, reset_payment ×2, list_saved_cards, start_card_tokenization). Order now `awaiting_payment`, no live attempt, not paid; owner: "payment work fine". Watcher still running for a real payment.
- **PHASE 9 P1 STARTED 2026-10-21 (owner: LMS first, then Phase 8 apps).** Step 0 `p9-0` running (worktree ~/ecms-wt/s-l9-0; spikes on `p9-spike` ~/ecms-wt/s-l9-spike; ports 3401/4401/3501). Migration numbers moved: **tenant 0017, platform 0015** (0013/0014 went to close-missing and owner reset). Spikes S1 (TipTap) + S2 (MathLive/KaTeX) now; S3 (hls.js) + S4 (ffmpeg) deferred to P2. Then the WPs in 4 groups: api-core (A1→A2→A4), authoring+quiz (A3+Q1), web (W1→W2→W3), edges (S1+C1+X+P); then integration (L-Q).
  - **Step 0 DONE: `p9-0` e3735c0** (CONTRACTS «Phase 9 — step 0 `p9-0`»): shared learning contract; tenant 0017_learning (22 `lrn_*` tables, portal_identities code kind, `ecms_course_access`/`ecms_course_learners`, role grants), platform 0015_learning (P2 jobs/usage, inert); gate decorators + LearningGateGuard (404 off / 403 before notice); web seams `/learning`, `/print/learning`, `/portal/learn`; pins TipTap 3.31.4, ngx-tiptap 15.0.0, KaTeX 0.19.0 (+mhchem), MathLive 0.111.0, ngx-image-cropper 9.1.7; spikes S1/S2 pass under the production CSP (Chromium+WebKit; editor chunk 232 KB gz, MathLive 223 KB gz); G0: vitest 499 files / 5,262 passed / 0 failed, migrations fresh + on a production-state copy (rerun no-op), rollback rehearsal OK; OFF invariant pinned (boot, portal config, site payload, menus byte-identical). Initial bundle 995.28 kB. **4 groups running from p9-0:** api-core `p9-api` (A1→A2→A4), authoring+quiz `p9-aq` (A3→Q1), web `p9-web` (W1→W2→W3), edges `p9-edge` (X+P → S1+C1); merge order into `p9-int`: api-core → authoring+quiz → edges → web. In parallel on int: `small-fixes` (ops-alert words, site image dimensions, flaky specs). Merged worktrees removed (8).
  - **2026-10-21 13:29: small-fixes DEPLOYED (cb4cb23, owner's OK):** console alerts list/record in words via new engine display formats (`apps/web/src/app/engine/display/`, registered in `features/display-formats.ts`; ops-alert first; e.g. «فرق في مطابقة الفوترة | غير موجودة في mediafish · SUB-2026-000004»); site images: none lacked width/height — Chrome's «lazy images should have explicit dimensions» came from CSS `block-size: auto`; one zero-specificity aspect-ratio rule in `_signal-pro.scss` + center themes `_base.scss` (Chromium crawl 454 issues → 0; site.css 19.15 → 19.20 kB gz) + `seed-images.spec.ts`; flaky specs fixed (pos-http codes use RUN; refund compares xmin vs a control student; teardown hooks 120 s). Gates: vitest 498 files / 5,229 / 0 failed; admin-console e2e 8/8. Prod: backup OK, 0 migrations pending, prodcheck 9 URLs 0 console errors (first admin-page load after a deploy takes ~8–10 s cold: 77 requests, nothing left open).
  - **Phase 9 contract change:** `docMedia: LrnDocMedia` added on p9-0 b6cb0d8 (web found the image-variants gap); all groups told to merge p9-0.
  - **Phase 9 progress 2026-10-21:** p9-0 additions b6cb0d8 (docMedia), 031879e (learning retention renumbered **R40–R45**; Phase 7 owns R30–R32), e87a045 (`learn_unit_not_empty`), 5949e03 (zero-change spec: learning rows expected, compared last). **api-core** A1 2c0b28d (limits resolver, COURSE_ACCESS, settings/grants/retention) + A2+A4 284ce40 (code + PIN sign-in, scopes, learner API; all 27 portal specs unchanged). **authoring+quiz FINISHED** p9-aq 464cc33 (62 routes: courses/units/lessons/publish, uploads + quota race, images, R44 file purge, question bank with immutable versions, quizzes/pools/publications, attempts with seeded layout + deadline/grace + sweeper, exams link, Excel import with LaTeX, print A/B; 116 new tests). **edges** X+P a63e66b (learning CSP behind caddy.env `ECMS_LEARNING=on`, /learn matcher, learn-files 50 MB, learning-bucket.mjs, OPS §15, final notices, LEARNING.md, help 21); C1 + S1 running. **web** W1 5f45263 (renderer + TipTap editor + MathLive + 102 palette entries + asset sync); W2/W3 running. int 4cbd776: topbar brand-link a11y fix (ships next deploy). R2-pilot items: `ECMS_LEARNING=on`; disk-mode learning files are in NO backup (bucket or extend ecms-backup.sh); owner item: no «حذف بيانات التعلّم لهذا الطالب» in P1.
  - **2026-10-21/22: ALL FOUR P1 GROUPS FINISHED.** api-core p9-api a05276e; authoring+quiz p9-aq 464cc33; edges p9-edge 661a2e1 (console limits editors, `/learn` catalog with KaTeX SSR — Lighthouse 99–100); web p9-web b521ef8 (W1 editor/renderer, W2 all staff screens, W3 learner area + guardian tab + code sign-in + `?next=`; portal-learn e2e 6/6 Chromium + 6/6 WebKit; axe 0; initial bundle 999.73 kB). **Integration (L-Q) on `p9-int`** (~/ecms-wt/s-l9-int, ports 3422/4422): stage 1 p9-api + p9-aq, 1b p9-edge, 2 p9-web + int, then full QA + adversarial security review + claims audit. Decisions taken on the way: graders (`quiz:grade`) may READ quizzes/attempts; new courses default to `visibility: 'portal'`; upcomingQuizzes uses reachable()'s predicate; a quiz lesson is done from a submitted non-void attempt; site refresh on public course changes. **Owner items (Phase 9):** learning bucket (`scripts/ops/learning-bucket.mjs`, region) — until then disk-mode files are NOT backed up; lawyer: both learning notices + DPIA (PORTAL.md §14); confirm R42 (3 years); when to build «حذف بيانات التعلّم لهذا الطالب»; approve the claims copy before P2 (LEARNING.md §7).
  - **2026-10-21 20:33: PHASE 9 P1 R1 DEPLOYED (6dd0a07, owner's OK) — learning OFF for every center.** int fast-forwarded to `p9-int` 6dd0a07 (merges 8f261f9 p9-api, 83c2d60 p9-aq, f06d33a p9-edge, 876d1d5 p9-web, 7036b53 int). Integration items 1–19, 21–22 done (20 open: learn budget in the publish check). Security review: 8 real findings fixed with specs (HIGH: full review exposed the key at close while timed attempts ran; MED: closed judged by the old publication, stored choice ids undid the shuffle, per-center autosave throttle, PIN lockout race → advisory lock; LOW: learn-files tokens in logs, expired upload completable, previews before release on the site). Open: **O1 (medium, before R3/bucket): a single-PUT presigned URL stays usable for its hour after complete and its size is unsigned** (unreachable in R1/R2: the local store caps every PUT); O2 (low) per-IP code limit hashes the full IPv6. Claims audit 69 true / 9 false fixed / 8 unverifiable. Gates: vitest 542 files / 5,662 passed (1 caddy-media port flake, green alone); migrations from cb4cb23 + rollback rehearsal OK; e2e learning-staff 5/5, portal-learn 14/14 (Chromium + WebKit), site-learn 4/4, admin-learning 4/4, front-door 119/11 skipped, billing suites green; axe 0 with the shell; initial bundle 999.71 kB. Deploy: the int worktree needed `npm ci` (katex was missing → local tsc failed before upload); first upload hit the SSH timeout, retried `--skip-build`; `platform migrated (version 1792573815808)`, centers 1792573653498, 0 failed; site snapshot bytes unchanged. Verified: boot + portal config have no `learning`, `/api/learning/*` needs auth (401), `/learn` = the SPA, sitemap no /learn, `/media/katex/katex.min.css` 200 text/css, prodcheck 9 URLs 0 console errors, no warnings. **Held for R2:** cms-sync of help article 21 «التعلّم: المقررات والاختبارات الإلكترونية». **R2 (demo pilot) needs:** `ECMS_LEARNING=on` in caddy.env + `deploy-caddy.sh` (dry run first); the learning bucket (and O1 fixed) OR extend ecms-backup.sh to the private media root's `learning/`; list demo in Settings → «التعلّم»; demo owner accepts the processor notice and turns learning on; lawyer reviews the addenda in parallel.
  - **2026-10-21 20:42 — R2 (demo pilot) prep, owner's OK («Server disk + backup», «Yes, for demo»):** `/etc/caddy/caddy.env` gained `ECMS_LEARNING=on` (backup caddy.env.bak-20261021204222; the caddy unit's drop-in loads it) → `deploy-caddy.sh --dry-run` valid → deployed (backup /etc/caddy/Caddyfile.bak-20261021204237 + caddy.bak-20261021204237/). Verified: demo's SPA CSP adds `worker-src 'self'` and `frame-src 'self' https://www.youtube-nocookie.com`; the console's CSP unchanged; prodcheck 9 URLs 0 console errors. `cms-sync --apply --only posts,categories`: 1 created (help article 21 → https://ecms.tadreb.live/help/portal/learning, AR + EN 200). Disk-mode learning files will live in `/var/lib/ecms/private-media/learning` (DATA_DIR=/var/lib/ecms; ecms-api ReadWritePaths=/var/lib/ecms) — **backup mirror being added** (branch `learning-backup`, ~/ecms-wt/s-lbak), install on the VPS when green. Owner next: console → Settings → «التعلّم» → list demo; demo owner accepts «إشعار معالجة بيانات التعلّم» and turns learning on.
- **PHASE 8 STARTED 2026-10-21 (after LMS P1; LMS P2 waits for the owner's RAM / bucket / worker / protection-copy decisions):** step 0 `p8-0` running (~/ecms-wt/s-p8-0; spike `p8-spike`; ports 3431/4431/3531). Migration numbers moved to **tenant 0018 / platform 0016** (Phase 9 took 0017 / 0015). In parallel: `p9-fix` (LMS O1 presigned PUT after complete + signed size — required before the learning bucket; O2 IPv6 /64 per-IP limit; item 20 learn budget in the site publish check) and `learning-backup` (offsite mirror of disk-mode learning files).
  - **PHASE 8 — APPS (planned 2026-10-20; docs/PHASE8-APPS-PLAN.md, int 0d3dfae).** Owner: ONE Ionic+Capacitor app «ECMS Pro» (staff/guardian/student + kiosk), desktop update+publish; build after cart. Mobile auth endpoints (`m:t:`/`m:p:` audiences, device-bound refresh, device sessions), CORS for Capacitor origins only, push (FCM v1, data-only), discovery, app-version gate, packages/client, desktop /admin + console host + updater + signing. Owner items: Play/Apple org accounts (D-U-N-S), public contact email, new Firebase «ecms-pro», app ID live.tadreb.ecms.app, signing certs, updater key offline copies, lawyer.
  - **PHASE 9 — CENTER LMS «التعلّم» (planned 2026-10-20; docs/PHASE9-LMS-PLAN.md).** Owner: full LMS per center via website/portal; videos with per-center storage limits (plans + console); question bank + quizzes with images/math/physics/chemistry/diagrams + rich editor; internal video protection + apply for free hardware DRM agreements; transcoding on the APP SERVER 162.243.84.124 (owner corrected; strict systemd guard rails CPUQuota 100%/MemoryMax 700M, sequential renditions, auto-pause, deploy pause; ≈2.5–4 h per lecture-hour; 4 GB RAM upgrade strongly recommended); math v1 LTR (KaTeX 0.19 + mhchem + MathLive); students sign in themselves (own mobile or code+PIN). Learner area in the portal (/portal/learn/**), public catalog /learn; tables lrn_*, perms learning:*; AES-128 HLS fMP4, per-session playlists/keys, watermark, 1 playback/2 devices, app-only lessons (Android/iOS via Phase 8 capture-guard). Owner items: DRM applications, worker install night + benchmark lecture, RAM upgrade, learning bucket, plan limit values, protection copy approval, LMS pricing per plan, lawyer addenda, build order.
- **Needed from the owner:** see "Needed from you" in docs/SAAS-PLAN.md (prices, live Odoo, Fawry merchant, WhatsApp templates, Cloudflare token, legal texts, analytics IDs, Volume/Spaces cost, accountant sign-off).

## 6b. Other possible next steps (not requested yet)
1. Host the desktop installers for download, e.g. `/downloads` on the VPS, or trigger the GitHub workflow for Windows.
2. Code-signing certificates for Windows and macOS.
3. WhatsApp/SMS reminders, QR student cards, teacher payroll, guardian portal (round-1 fast-follow list).
4. Off-site backups (DigitalOcean Spaces) and GitHub Actions CI for tests.

## 7. Commands to resume
```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
cd ~/ecms-wt/int                                          # integration worktree (branch int == GitHub main)
docker compose up -d db                                   # local PG 18 on :5433 (project 'int'); needed after reboot
bash scripts/dev-api-restart.sh                           # API on 127.0.0.1:3300 (port 3000 is taken by Moodle)
(cd apps/web && npx ng serve --port 4300)                 # http://ecms.localhost:4300 (platform), http://uidemo.ecms.localhost:4300 (demo center)
npx tsc -p apps/api/tsconfig.json --noEmit && npx vitest run
E2E_PLATFORM_EMAIL=admin@ecms.local E2E_PLATFORM_PASSWORD='Admin#2026x' npx playwright test e2e/full.spec.ts
bash scripts/deploy.sh                                    # build locally → rsync → migrate → switch → health check (auto rollback)
E2E_BASE_URL=https://demo.ecms.tadreb.live E2E_LOGIN=01000000001 E2E_PASSWORD=… npx playwright test e2e/smoke.spec.ts
cd apps/desktop && npm run build:linux                    # desktop .deb/AppImage (Windows/macOS: GitHub workflow desktop.yml)
```
- **Local accounts:**
  - Platform: admin@ecms.local / Admin#2026x
  - Demo center: uidemo, 01000000009 / UiDemo2026x (reseed with `python3 scripts/dev/seed-demo.py uidemo 01000000009 UiDemo2026x`)
- **Rules:**
  - Never use `git stash`; worktrees share one stash stack.
  - Never build on the VPS.
  - Never restart the shared DB server.

## 8. Testing and verification results (final)
- **2026-10-04 hotfix bb8c0a2:** many2one inputs were blank on existing records (Taiga tuiValue re-read an empty DOM value after the content query resolved; nonStrictControlEffect then nulled the combobox) → m2o-autocomplete writes `inner` only after first render + guard against non-user clears; e2e/m2o-display.spec.ts; prod: group form names 3/3 loads, no Save, 0 console errors, smoke 2/2, RSS 169 MB.
- **Always verify production in a real browser after deploy** (local dev has no CSP; that hid a broken prod UI once).
- **2026-10-04 round 3 web:** vitest 72 files / 773 tests; full e2e (incl. WhatsApp step, zero console errors) green; time-input e2e 21/21 (run with E2E_BASE_URL=http://uidemo.ecms.localhost:4300 — the default demo host does not exist locally); local migrate --all 68 centers 0 failed; prod: pre-deploy backup OK, deploy 9e9b683 then CSP fix 7860ce3, smoke 2/2, 0 console errors, RSS ~146 MB. Lesson: verify production with a real browser after every deploy (local dev has no CSP).
- **Unit tests:** `vitest` 56 files, 587 passed, 1 skipped. `tsc` clean.
- **Build:** production web build has no warnings; initial bundle is 874.8 kB raw / 204.5 kB transferred.
- **End-to-end (local):** full flow green. Covers provisioning, import with mapping, search/filter/group-by, group, enrollment, attendance, payment, receipt, export, and the English switch. Fails on any console error. Passed 5+ times in a row. Smoke test (local) 2/2.
- **Visual QA:** 26 critic findings fixed. Screenshot matrix AR/EN × light/dark × 1440/390 has 0 console errors.
- **Production:** deploy healthy; smoke 2/2; assets (logo, icon font) return 200; RSS 145 MB; 0 errors.
- **Desktop:** Linux deb and AppImage built; `cargo clippy` clean; `check_center` tested against live demo (tenant) and platform hosts.

## Infra notes (do not break)
- **App VPS** 162.243.84.124: 1 vCPU, 1 GB RAM, 2 GB swap. Caddy on-demand TLS, systemd `ecms-api`, `/etc/ecms/api.env` holds the secrets. The user installed Claude CLI there; it is NOT used for development because it would starve production.
- **DB server** 159.89.183.70 (PostgreSQL 18) is shared with about 13 other client databases. It only has the `ecms_app` role (CONNECTION LIMIT 120) and the `hostssl ^ecms_` pg_hba rule. Never restart it.
- **DNS** (Cloudflare, DNS-only): `ecms` and `*.ecms` point to 162.243.84.124.
