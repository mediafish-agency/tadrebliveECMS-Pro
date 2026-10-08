# ECMS Pro — contracts for parallel implementation

Read this first. `docs/PLAN.md` is the approved plan; `docs/design/*.md` are detailed specs (PLAN wins on conflict;
THIS FILE wins over both on naming/paths). Everything named here already exists and compiles — implement behind it.

## Toolchain (do not change)
- Node **22.22.3**: prefix shell commands with `export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH`.
- TypeScript **6.0.3**, Angular **22.2.1**, Nest **12.1.2** (ESM), drizzle-orm 0.45.3, zod 4. **Never** run `npm install`/add deps,
  never edit `package.json`, lockfile, `packages/shared/**`, `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`. If you
  truly need a change there, finish everything else and list the exact change in your final report.
- API is **ESM**: relative imports MUST end in `.js` (`import { x } from './x.js'`). No `require`. Decorators via tsc.
- Local DB: `docker compose up -d db` (Postgres 18 on **5433**, user `ecms_app` / `ecms_dev_pw`, platform DB `ecms_platform`).
  Tenant test DB: `scripts/dev-tenant-db.sh <name> [--reset]` → `ecms_t_<name>` migrated + minimal seed (no users).
- Local ports: API **3300** (`apps/api/.env`), web dev server **4300** (proxy `/api` → 3300, Host preserved).
  Port 3000 on this machine is taken by another app. Dev hosts: `ecms.localhost` (platform), `<slug>.ecms.localhost` (center).
- Build/test: `npm run build:shared` (already built), `npx tsc -p apps/api/tsconfig.json --noEmit`,
  `npm run build -w @ecms/api`, `npx ng build --configuration development` (in apps/web), `npx vitest run`.

## Shared package `@ecms/shared` (packages/shared/src) — READ-ONLY for agents
- `model.ts` ModelDef/FieldDef (registry shape), `M2O {id, display}`; `query/domain.ts` Domain/Op/OPS_BY_TYPE + Search/ReadGroup/
  NameSearch/Bulk/Export DTOs; `registry/*` all models (`MODELS`, `PLATFORM_MODELS`, `getModelDef`); `perms.ts` (`hasPerm`,
  `SEEDED_ROLES`, `allPermissions`); `import.ts` (mapping DTOs, `suggestMapping`, `headerSignature`, limits);
  `api.ts` all other DTOs (boot/auth/settings/attendance/billing/dashboard/platform); `routes.ts` (`API.*` URLs);
  `testids.ts` (`TID.*` data-testid values); `eg/*` (phones, national ID, Arabic normalization, money, calendar);
  `receipt.ts` (receipts and the center logo, see below); `lms.ts` (LMS integration: sync statuses, DTOs of `API.lms.*`, error codes, `academicMonths`, `lmsSlotKey`; owned by
  the LMS Step 0 contract, docs/LMS.md — the LMS API and web agents read it, they do not change it).
- Field keys are camelCase and equal Drizzle property names. Model names are kebab-case (`payment-plan`).
- many2one values: API **returns** `{id, display}` objects (or null) in records; clients **send** plain ids.
- Dates: `'YYYY-MM-DD'` strings; times `'HH:mm[:ss]'`; timestamps ISO strings; money = number.

## API conventions (apps/api)
- No global prefix: controllers use full paths, e.g. `@Controller('api/m')`, `@Controller('internal')`.
- Request context: `core/tenancy/tenant-context.ts` — `ctx()`, `tdb()` (tenant conn or open tx), `pdb()`, `currentUser()`,
  `currentTenant()`, `assertCan('student:read')`, `can()`, `runInTx(fn)`, `runWithContext()`. Never use REQUEST-scoped providers.
- Auth decorators (`auth/decorators.ts`): `@Public()`, `@Can('payment','collect')`, `@PlatformApi()`, `@AnyHost()`.
  Default route kind = tenant hosts only; default = authenticated. Global guards are A2's job.
- Validation: `new ZodPipe(schema)` (`core/http/zod.pipe.ts`); errors: `throw apiError(409, 'group_full', {ar, en})`
  (`core/http/errors.ts`). Error body shape = `ApiError` in shared.
- Registry binding: `registry/model-registry.ts` → `bindingFor(model)` / `getBinding(name, scope)` → `{meta, table, columns, allColumns}`.
  Engine queries alias the base table as **`t`** (computed `sql` fields reference `t.`).
- Business hooks: `registry/hooks.ts` `registerHooks('student', {beforeCreate, afterCreate, beforeUpdate, afterUpdate, beforeDelete, afterImportRow})`.
  The generic engine (A1) and import (A3) MUST call them inside the write transaction. Domain modules (A4) register them in `onModuleInit`.
- Sequences: `db/sequences.ts` `nextSequence(tx, 'student'|'group'|'receipt'|'teacher', n)` → formatted codes.
- Seed data: `db/seed-data.ts` (grades, plans, sequences) + `SEEDED_ROLES` from shared.
- Passwords: `auth/password.ts` (`hashPassword`, `verifyPassword`, `generatePassword`) — scrypt, no native modules.
- DB connections: `db/pg.ts` `baseConn()` (SSL per env), type parsers (numeric→number, date→string). Drizzle: always
  `drizzle({ client, schema, casing: 'snake_case' })`.
- Production DB facts: role `ecms_app` may only connect to databases named `ecms_*` (pg_hba). So `CREATE DATABASE` must be
  issued over a connection to **ecms_platform** (never `postgres`). After creating a tenant DB: `REVOKE ALL ON DATABASE … FROM PUBLIC`.
  DB TLS: `DB_SSL=require` + `DB_SSL_CA` → `ssl: {ca, checkServerIdentity: () => undefined}` (done in baseConn).
- Caddy on-demand TLS calls `GET http://127.0.0.1:3000/internal/tls-ask?domain=<host>` (200 = issue cert). `/internal/*` is not proxied.
- Stub modules with fixed class names are imported by `app.module.ts`; replace their bodies, do not rename.
- Tests: vitest (`apps/api/test/**/*.spec.ts` or `src/**/*.spec.ts`). Helper `apps/api/test/helpers/tenant-ctx.ts`
  (`devTenantDb(name)`, `withTenant(db, fn)`) runs code in a tenant context against a local DB.

## Receipts and the center logo (round 4)
- **DTOs** (`receipt.ts`, its own module so the web's initial bundle carries none of it): `PublicReceiptData` (the public whitelist: center name / phone / address / renderable logo / footer /
  paper, payment receiptNo / dates / amount / method / reference / state / notes, `lines`, `balanceAfter` + `balanceAt`
  ('payment' = the snapshot stored at collect time, 'now' = live: older or voided payments), `student {code, name}`,
  `publicUrl`); `ReceiptData extends PublicReceiptData` (+ `payment.id`, `student.id/phone`, `receivedBy`);
  `ReceiptPaper` ('a5' | '80mm' | '58mm'); `LOGO_LIMITS` {maxBytes 300 KB, maxSide 1024, targetSide 512}, `LOGO_MIMES`;
  `renderableLogo()` (same-origin paths only); `RECEIPT_TOKEN_RE` (22 base64url chars); `RECEIPT_ERRORS`
  (`receipt_link_invalid` 404, `logo_required` 422, `logo_too_large` 413, `logo_invalid_type` 422,
  `logo_too_big_dimensions` 422, `logo_not_found` 404), thrown with `tableError(RECEIPT_ERRORS, code)`.
- **Endpoints** (center hosts):
  - `GET API.billing.receipt(id)` → `ReceiptData` (payment:read | payment:collect).
  - `GET API.publicReceipt(token)` = `/api/public/receipts/:token` → `PublicReceiptData`. `@Public()`, 60/min per host+ip;
    a malformed token is 404 `receipt_link_invalid` before any query, an unknown one the same 404; headers
    `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`.
  - `PUT API.settings.centerLogo` (multipart field `file`, settings:center) → `CenterSettings`; `DELETE` → `CenterSettings`.
    PNG / JPEG / WebP by magic bytes (`modules/settings/logo-image.ts`), never SVG; sets `logo_url` to
    `/api/public/center-logo?v=<etag>` (null on delete) in the same audited transaction. PATCH center ignores `logoUrl`.
  - `GET API.publicLogo` = `/api/public/center-logo` (`@Public()`): the bytes with their type, `ETag`, `If-None-Match` → 304,
    `Cache-Control: public, max-age=31536000, immutable` when `?v=` is the current etag (else `no-cache`),
    `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`; 404 `logo_not_found`.
  - Boot / the shell header only ever get a renderable logo (an old external `logo_url` is dropped).
- **Tables** (tenant migration 0008): `payments.public_token` (unique), `payments.balance_snapshot` (jsonb StudentBalance),
  `center_logo` (singleton bytea + mime + etag + size).
- **Links:** the QR / `publicUrl` is `https://<slug>.<TENANT_BASE_DOMAIN>/r/<token>` (`modules/billing/receipt-link.ts`;
  dev: `http://<slug>.ecms.localhost:<DEV_WEB_PORT>`, default 4300). Logs show `/r/:token` (`redactPath`).
- **Web:** `features/payments/receipt-document` (presentational), `receipt-format.ts`, `receipt-qr.ts` (lean-qr, lazy
  chunks only), `receipt-print.ts`; routes `print/receipt/:id` (staff) and `r/:token` (public: no guard, no shell, no
  session restore — `SESSION_FREE_PATH` in app.config.ts), both loaded from one lazy entry (`receipt-pages.ts`).

## Refunds («استرداد», round 5)
- **Rule:** money goes back to a student from their credit (رصيد) plus the paid money of charges staff tick (cancelled:
  the month / installment is not delivered). Optional «سحب الطالب من جميع المجموعات»: every active / waitlist / suspended
  enrollment ends today and the student's status becomes «منسحب». Permission `payment:refund` (owner, admin, accountant;
  never the secretary), checked as `canRefund(user)`: never a teacher-limited user. Registration fees, per-session
  charges and the imported opening debt are never released: a registration fee with money on it is never cancelled
  when an enrollment ends (any way: refund, PATCH, suspension) or a general plan closes (`keepsPaidRegistration` in
  plans.ts); an unpaid one still is. «سحب الطالب من جميع المجموعات» also closes the student's general plans (no
  enrollment) from today (`closeGeneralPlans`; `RefundBreakdown.closedPlans`). A month a refund cancelled
  (`REFUND_NOTE`) counts as billed for its enrollment: a plan change in that month and the monthly run never bill it
  again (a new enrollment or a reactivation may).
- **Ledger:** `payments.refunded_amount`; a posted payment always has `amount = Σ allocations + unallocated_amount +
  refunded_amount`. The credit is still Σ `unallocated_amount` of posted payments. A refund draws its amount from the
  student's posted payments newest first (`refund_sources`); voiding such a payment is 409 `payment_refunded` until the
  refund is voided.
- **DTOs** (`api.ts`): `REFUNDABLE_KINDS` + `isRefundCandidate(i, today)` (open/paid, paid > 0, monthly / installment /
  full / extra, `coalesce(periodMonth, dueDate) ≥` this month; mirrored in SQL, which also leaves out a posted refund's
  deduction charge), `RefundPreviewRequest` / `RefundRequest` (`amount`, optional `deduction`, method, reference, date ≤
  today, reason 3–300, notes, `chargeIds`, `deactivate`), `RefundPreview` (`RefundBreakdown`: `creditBefore`, `released`,
  `settled`, `refundable`, `withdrawn` + `candidates` with `autoCancelled`), `RefundResponse`, `RefundVoidRequest` /
  `RefundVoidResponse`, `RefundRow` (`StudentAccount.refunds`), `StoredRefundBreakdown`; `DashboardData.refundedToday /
  refundedThisMonth / collectionsByMonth[].refunded` (collected* stay gross). `receipt.ts`: `RefundVoucherData` /
  `RefundVoucherLine`.
- **Endpoints** (`modules/billing/refunds.controller.ts`, center hosts):
  - `POST API.refunds.preview` → `RefundPreview` (payment:refund). A dry run of the refund itself in a transaction that
    is always rolled back (notifications suppressed, `lock_timeout` 3 s, no sequence number taken).
  - `POST API.refunds.create` (payment:refund; `Idempotency-Key` header required, else 400 `idempotency_key_required`)
    → 201 `RefundResponse`. 422 `refund_exceeds_credit {refundable}` (amount + deduction > the maximum),
    `refund_charge_not_eligible {installmentIds}`, `refund_amount_positive`, `refund_date_future`; 409
    `idempotency_mismatch {fields, refundNo?}` for a replay with another body.
  - `POST API.refunds.void(id)` {reason} → `RefundVoidResponse` (payment:refund): the drawn money back to the source
    payments, the deduction charge cancelled, then `applyCredit`. Enrollments, the status and cancelled charges stay.
    409 `refund_already_void`.
  - `GET API.refunds.voucher(id)` → `RefundVoucherData` (payment:refund | refund:read), lines rebuilt from the stored
    breakdown.
  - The list `/api/m/refund` is the generic engine (model `refund`, read-only, `refund:read`, exportable).
- **Order of work** (`refundCore`, one code path for preview and commit): lock the open enrollments (when withdrawing,
  the engine's enrollment → student order), lock the student, Idempotency-Key replay, `ensureMonthlyCharges`, snapshot,
  ticked ids ⊆ candidates, (commit) the RF number, the withdrawal (`withdrawStudent`: engine write path through
  `trustedScope`, so hooks / stamps / audit match a manual PATCH), cancel the ticked charges still live (a later month
  of a running plan with `FUTURE_MONTH_NOTE`, billed again when it comes; otherwise note `refunded`), `applyCredit`,
  refundable = the credit; (commit) the checks, the refund row, the draw, the `extra` deduction charge
  («مبلغ مستقطع عند الاسترداد», paid from the credit), balance snapshot, audit, `payment.refunded` notification.
- **Tables** (tenant migration 0009): `refunds` (RF-YYYY-NNNNNN from sequence `refund`), `refund_sources`,
  `payments.refunded_amount`; grants `payment:refund`, `refund:read`, `refund:export` to the system admin / accountant.
- **Web:** `features/payments/refund.dialog` (`PaymentDialogs.refund`, lazy), `void-refund.dialog.ts`,
  `refund-form.ts` (pure rules), `refund-voucher-document` + `refund-voucher.page.ts` (route `print/refund/:id`, in the
  `receipt-pages.ts` lazy entry, the receipt's stylesheet and papers, no QR); the student account tab's «استرداد» and
  «عمليات الاسترداد»; the menu entry «عمليات الاسترداد» (`refund:read`); the home page shows collected − refunded.

## Marks «الدرجات» (round 6)
- **Rule:** per-session recitation «التسميع» and homework «الواجب» marks on the attendance sheet, exams «الاختبارات» per group
  (seen by students and guardians only once published), one-tap WhatsApp messages with the marks to the guardian and the
  student, and the student's private results page. A mark is a score out of its own maximum, copied from the center
  default when it is first written (changing the default never alters old marks). Ratings: ≥ 85 ممتاز, ≥ 75 جيد جدًا,
  ≥ 65 جيد, ≥ 50 مقبول, else ضعيف — compared in integer hundredths (`markRating`; 84.99 % is جيد جدًا); percentages
  are truncated to one decimal (`markPercent`); averages are Σ scores ÷ Σ maximums.
- **Shared** (`marks.ts`, its own module): `MARK_RATINGS`, `markPercent`, `markRating`, `percentRating`, `markRatingSql` /
  `markPercentSql` (registry SQL twins), `formatScore`, `scoreText` («18 من 20»), `percentText`, `MARKS_LIMITS`,
  `MARK_FIELDS` / `MarkField`, `MarkValue`, `SessionMarksSettings`, `MarkRejected` (`marks_disabled` | `not_present` |
  `out_of_range`), `SavedSessionMarks`, `RESULTS_TOKEN_RE`, `PublicResultsData` / `StudentResultsData` /
  `ResultsLinkResponse`, the exam DTOs (`ExamGroupOption`, `CreateExamsRequest/Response`, `ExamSheet`, `ExamSheetRow`,
  `SaveExamResultsRequest/Response`, `ExamPublishResponse`), `RESULTS_ERRORS` (`results_link_invalid` 404) and
  `EXAM_ERRORS`. `api.ts`: `ReminderKind` + `result` / `result_student` / `exam` / `exam_student`, `ReminderRef.examId`,
  `CenterSettings.marks{Recitation,Homework}{Enabled,Max}` and `wa{Result,ResultStudent,Exam,ExamStudent}Template`,
  `AttendanceSheet.session.marks`, the sheet row's scores / maxes / `resultsUrl` / `lastSent`, `AttendanceMark.recitation` /
  `homework`, `SaveAttendanceResponse.marksRejected` / `savedMarks`. `reminders.ts`: `REMINDER_KINDS` (6),
  `REMINDER_TEMPLATE_FIELD`, `REMINDER_AUDIENCE`, the placeholders and formal default templates, `canLogReminder`,
  `canSendResults`, `reminderRecipients` / `recipientFor`, `reminderKey(kind, studentId, refId)`, `resultReminderVars`,
  `examReminderVars`, `marksLine`. `perms.ts`: `exam:mark`, `result:send` (+ the seeded grants below). Registry:
  `exam`, `exam-result` (`registry/marks.ts`), the attendance mark and percent columns.
- **Permissions:** admin every exam / exam-result action + `exam:mark` + `result:send`; secretary `exam:read/create/update`,
  `exam-result:read/export`, `exam:mark`, `result:send`; accountant `exam:read`, `exam-result:read`, `result:send`;
  teacher `exam:read/create/update/delete`, `exam-result:read`, `exam:mark`, `result:send`; assistant `exam:read`,
  `exam-result:read`, `exam:mark`. `canLogReminder`: absence = `reminder:send` or `result:send`; due = as before
  (never teacher-limited); result / exam kinds = `result:send`. The API applies the teacher scope on top.
- **Session marks** (`PUT API.attendance.save`): each mark may carry `recitation` / `homework` — omitted = keep, null =
  clear, a number = the score. The upsert clears both scores when the status leaves present / late; the valid scores are
  then applied in one statement, each with its maximum (the row's own while it has a score, else the center default);
  invalid ones come back in `marksRejected` and never fail the save; `savedMarks` = every saved row's stored marks. An
  engine edit of the status clears them first (`attendance` `beforeUpdate`). The sheet GET carries the settings
  (`session.marks`), `session.subjectAr` (the messages' Arabic subject), each row's scores and maxes, `resultsUrl`
  (with `result:send`) and `lastSent` per kind the user may log. A guest's marks live on the host session's row
  (removing the guest removes them). The sheet sends only the rows changed on it since the last save or load (a status,
  or a score box with the row's current status), never a row it only loaded: that status may be stale (another device
  marked the student present and typed a score since), and re-sending it would clear those marks.
- **Results link for a teacher** (`GET API.marks.student(id)`): a teacher-limited user gets `resultsUrl` only for a
  student of theirs (an enrollment in one of their groups, any state; an attendance row on one of their sessions,
  substitute sessions included; a result in an exam of one of their groups: `teacherHasStudent`), null otherwise.
- **WhatsApp log** (`POST API.reminders.log`, per-handler guards; no class-level permission): result kinds need a
  session in scope, not cancelled, the student present / late with a score (422 `no_marks`, `session_cancelled`);
  exam kinds an exam in scope (its group's teacher), published, the student with a score (`exam_not_found`,
  `exam_not_published`, `exam_no_score`); the number must be one of the student's or the guardian's mobiles (the web
  sends each kind to its recipient, `reminderRecipients`; 422 `reminder_phone_mismatch` otherwise); an exhaustive
  `never` switch, nothing falls through to dues. History shows them (teacher: own sessions and exams).
- **Results** (`modules/marks`): `GET API.publicResults(token)` = `/api/public/results/:token` → `PublicResultsData`
  (`@Public()`, 60/min per host+ip, the regex before any query, the same 404 for an unknown token or an archived student,
  `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`; a whitelist: no phones,
  guardian, money, notes, ids, other students or unpublished exams). `GET API.marks.student(id)` → `StudentResultsData`
  (student:read; a teacher-limited user gets their groups' cards; `resultsUrl` with `result:send`). `POST
  API.marks.regenerateLink(id)` → a new token (student:update, never teacher-limited; audited without the token). Period:
  the academic year once it has started, else the last 120 days. Cards per (subject, teacher); the attendance rate counts
  own groups only; a covered absence is not listed (the visit is, «في مجموعة أخرى»); averages Σ ÷ Σ.
- **Exams** (step 2, `modules/marks/exams.*`): `GET API.exams.groups?groupId=` (exam:create), `POST API.exams.create`
  (1–20 equivalent groups, one `series_key`), `GET API.exams.sheet(id)` (exam:read), `PUT API.exams.results(id)` (exam:mark,
  ≤ 500 rows under the exam row lock; an empty row deletes the result), `POST` / `DELETE API.exams.publish(id)`
  (exam:update). Hooks: lowering the maximum below the highest score → 409; deleting a published exam → 409.
- **Tables** (tenant migration 0010): `attendance.{recitation,homework}_{score,max}` numeric(6,2) with
  `attendance_marks_chk` (both or neither, 0 ≤ score ≤ max, 0 < max ≤ 1000) and `attendance_marks_status_chk`
  (present / late only); `center_settings` marks columns (on, 10) and the four templates; `students.results_token`
  (22 base64url, unique, a volatile default for existing and new students); `exams` (group cascade, `series_key` uuid,
  `published_at` / `published_by`, `max_score` 0 < m ≤ 1000) and `exam_results` (unique (exam, student), score ≥ 0, absent
  rows without a score). `reminder_log.kind` holds every `ReminderKind`.
- **Links:** `https://<slug>.<TENANT_BASE_DOMAIN>/s/<token>` (`modules/marks/results-link.ts`, the receipt link's base).
  Logs show `/s/:token` and `/api/public/results/:token` (`redactPath`); Caddy adds `X-Robots-Tag` on `/s/*` and skips
  the access log for both.
- **Web:** the sheet's score boxes and WhatsApp messages (`features/attendance`, `reminders.model.ts`
  `sheetMessageItems` / `resultItems`), settings «الدرجات» (`marks.section.ts`) and the 6 templates
  (`whatsapp.section.ts`), `features/marks` (`MarksApi`, `ResultsView`, `PublicResultsPage` at `s/:token` outside the
  shell, `StudentMarksPanel` = the student tab «الدرجات»), `core/http/public-link.ts` (`SESSION_FREE_PATH`,
  `usePublicLinkMeta`). Test ids: `TID.attendance.score` / `resultGuardian` / `resultStudent` / `waQueue`, `TID.marks.*`,
  `TID.exam.*`.

## POS and self check-in «شاشة الاستقبال» / «الحضور الذاتي» (round 7)
- **Rule:** the reception screen (`/pos`, outside the shell; any of `POS_PERMS` = attendance:mark | payment:collect |
  exam:mark) — scan a card, then «تحصيل» (`canCollectAtPos`: payment:collect, never teacher-limited), «الحضور»,
  «التسميع والواجب», «الاختبارات» (exam:mark), «ملخص اليوم». The self check-in device (`/kiosk`; a device account
  holding only `kiosk:checkin`, the seeded role `kiosk` «جهاز الحضور الذاتي»: `isKioskOnly` users only ever see /kiosk)
  shows the first name and the session, never money or marks; otherwise «راجع الاستقبال». Cards «بطاقة الطالب»
  (`/print/cards`): logo, center, name, code (LTR), grade, a QR and a Code128 barcode of the bare code.
- **Shared** (`pos.ts`, its own module): `POS_PERMS`, `KIOSK_PERM`, `POS_LIMITS` (queryMax 100, candidatesMax 8,
  nameMinChars 2, examDays 21, cardsMax 500, kioskPerMinute 60, selfCheckinBeforeDefault 30 / Max 180), `isKioskOnly`,
  `canUsePos`, `canCollectAtPos`, `canKioskCheckIn`; DTOs `PosCandidate`, `PosMatch` ('code' | 'nationalId' | 'phone' |
  'name'), `PosLookupResponse` (`card` inline when exactly one student matches), `PosStudentCard` (`student`, `today`,
  `now`, `groups: PosGroup[]`, `sessions: PosSession[]` with `phase` ('upcoming' | 'live' | 'done' | 'cancelled'),
  `member`, own mark + scores, `coveredBy`; `marks` settings, `lateAfterMin`, `exams: PosExam[]`, `money: PosMoney |
  null`), `PosLastPayment`, `CheckInRequest` (`studentId`, `guestConfirmed?`, `switchTo?`) / `CheckInResponse`
  (`result`: 'checked_in' | 'already' | 'switched'), `StudentSessionMarksRequest` / `Response`, `CashierLine`,
  `CashierMethodTotal`, `CashierSummary`, `KioskCheckInRequest`, `KioskReason` ('not_found' | 'inactive' |
  'no_session_now' | 'excused'), `KioskCheckInResult` (whitelist: `firstName`, `groupName`, `subject`, `startTime`,
  `status` present / late),
  `StudentCardData`, `StudentCardsResponse`, `POS_ERRORS` (`session_not_today` 409, `guest_unconfirmed` 409,
  `cards_selection_invalid` 422). `eg/keyboard.ts`: `scanKeyChar(code, shift)` (KeyboardEvent.code → the US key's
  character, so the active layout does not matter) and `normalizeScanText(raw)` (Windows «Arabic (101)» back to the US
  keys: «سف00001» / «ٍلإ00001» → ST00001; lam-alef ligatures; ASCII punctuation only when the text has Arabic letters,
  «2024/15» unchanged; tashkeel are keys, never stripped first; then Arabic-Indic digits, bidi marks, trim).
  `eg/arabic.ts`: `firstNameAr()` («عبد الرحمن», «أبو بكر», «نور الدين» kept whole). `api.ts`: `AttendanceWriteMode` /
  `AttendanceMark.mode`, an omitted `note` = keep, `KeptMark` / `SaveAttendanceResponse.kept`,
  `CenterSettings.selfCheckinBeforeMin`. `marks.ts`: an omitted `ExamResultInput.note` = keep. `perms.ts`:
  `kiosk:checkin`, role `kiosk`. `model.ts`: `FieldDef.balances` (student `balanceDue`, `overdueAmount`, `credit`).
  `routes.ts`: `API.pos.*`, `API.kiosk.checkIn`, `API.cards`, `API.attendance.checkIn` / `studentMarks`. Test ids:
  `TID.pos.*`, `TID.kiosk.*`, `TID.cards.*`, `TID.settings.selfCheckinBefore`.
- **Attendance write modes** (`PUT API.attendance.save`, `AttendanceMark.mode`): `set` (default; an explicit tap)
  replaces the stored status — old clients behave as before; `ifUnmarked` («الباقون غائبون») writes only when there is
  no mark; `checkIn` (a scan, an added guest, a typed score, «الكل حاضر» for unmarked rows; status present / late only,
  else 422) writes when there is no mark or it is `absent`, and keeps present / late / excused. Rows not written come
  back in `kept` (`{studentId, status, note, checkInAt}` as stored): the sheet shows them, never counts them as saved,
  and they are never settled again; scores sent with them are checked against the stored row (`not_present` for an
  absent / excused one). `note` omitted = keep (null / '' clears). Only this sheet save marks the session taken
  (`done`, `attendance_taken_at`); only written rows are settled.
- **Endpoints** (center hosts):
  - `GET API.pos.lookup?q=` → `PosLookupResponse` (any of POS_PERMS; q 1–100 chars). Order: the exact code
    (`normalizeScanText`, `lower(code)` index), the national ID (14 digits), the student's or guardian's mobile
    (`normalizeEgMobile`; up to 8: siblings), the name (≥ 2 chars, `search_text`; up to 8). Archived and inactive
    students are found, with `status` / `active`. Phones only with student:read.
  - `GET API.pos.student(id)` → `PosStudentCard` (any of POS_PERMS; 404 `student_not_found`). Today's sessions are
    generated once per center and day (`ensureTodayOnce`); sessions in the teacher scope where the student is a member
    today (`membersOn`) or holds a mark; `coveredBy` via `ecms_covered_by`, masked outside the scope; exams of the last 21
    days (member on the exam date or holding a result; group-teacher scope; only with exam:mark); `money` only with
    `canSeeBalances` (`student_balances`, open charges, the last payment).
  - `GET API.pos.summary?date=` → `CashierSummary` (payment:collect or payment:refund, never teacher-limited: 403).
    My payments (`received_by`) and refunds (`paid_by`) whose `created_at` is on that Cairo day; back-dated ones counted
    and flagged; voided since: listed, not counted.
  - `POST API.attendance.checkIn(sessionId)` `CheckInRequest` → `CheckInResponse` (attendance:mark; teacher scope → 404
    `session_not_found`; cancelled → 409 `session_cancelled`; not today → 409 `session_not_today`; a new guest without
    `guestConfirmed` → 409 `guest_unconfirmed`, archived / inactive → 409 `student_archived` / `student_inactive`;
    unknown student → 404 `student_not_found`). Late = now > startsAt + lateAfterMin (the server's clock). Settles the
    per-session charge, tells the teacher about a guest (`attendance.guest_joined`); never sets `done`; a re-scan is
    `already` with no second charge.
  - `PATCH API.attendance.studentMarks(sessionId, studentId)` `StudentSessionMarksRequest` → `StudentSessionMarksResponse`
    (attendance:mark, teacher scope; any date; the status is never touched; refusals in `marksRejected`, never a 4xx).
  - `PUT API.exams.results(id)`: an omitted `note` keeps the stored one (under the exam lock).
  - `POST API.kiosk.checkIn` `{code}` → `KioskCheckInResult`, always 200 (kiosk:checkin — the owner too through `*`,
    and the system role `admin` since 0012; other staff roles 403 unless granted; 60/min per host + ip). The exact code only; the student's own groups' sessions today (members
    only, never as a guest), not cancelled, with now in [start − `selfCheckinBeforeMin`, end); the one whose start is
    nearest now, or — when the student is already marked on it — an unmarked one starting after it (back-to-back
    sessions), else `already` (a second scan never checks the student in late to a session they skipped); a student
    marked «بعذر» there gets `{ok: false, reason: 'excused'}` (nothing recorded: «راجع الاستقبال»). Same write as the
    check-in (`checkIn` mode, the server's late rule, settlement), never `done`.
  - `GET API.cards?ids=1,2|groupId=` → `StudentCardsResponse` (student:read; ≤ 500 ids, each 1 … 2³¹−1; exactly one of
    the two, else 422 `cards_selection_invalid`; a teacher-limited user: their groups only — another group → 404
    `group_not_found`, of the ids only students with an open enrollment (active / waitlist / suspended) in one of them).
  - `GET API.dashboard`: never for a self check-in device (`isKioskOnly`: 403); /kiosk takes the center's name and logo
    from boot / `GET API.settings.center`.
  - Malformed requests are 422 (ZodPipe), as everywhere.
  - `PATCH API.settings.center` accepts `selfCheckinBeforeMin` (0–180).
  - The `attendance.not_taken` notification's params gain `marked`: students already checked in at the reception or
    the kiosk (a check-in never marks the session taken, so the sheet may still be due). Reserved: the web does not
    show it yet.
- **Privacy (registry):** fields flagged `balances` (student `balanceDue`, `overdueAmount`, `credit`) never reach a user
  who may not see balances (`canSeeBalances`: never teacher-limited): left out of the default and form fields, and
  dropped silently from a requested `fields` list of a search or an export (a screen opened before the change keeps
  loading; nothing leaks). Using one where its value shows — a filter (incl. the `owing` / `overdue` filters and
  favorites with them), a sort, a group-by or a sum — is 403 `field_forbidden`. The student model's default order and
  default filter use none of them. The web never asks for them then (the student header shows no dues; the control
  panel hides those filters).
- **Money is never for a teacher-limited user** (whatever their roles grant): the money models (`ModelDef.money`:
  `student-plan`, `installment`, `payment`, `refund`) are 403 on every generic-engine action; `GET
  API.billing.account`, `POST API.billing.collect`, `POST API.billing.void`, `GET API.billing.receipt`, `POST
  API.billing.previewPlan` / `assignPlan` are 403 (`assertMoneyAccess`); refunds (`canRefund`), «ملخص اليوم», the
  dashboard's money, the dues reminders, the sheet's dues and the POS card's money already were.
- **Tables** (tenant migration 0011): `center_settings.self_checkin_before_min` smallint default 30 (check 0–180);
  indexes `payments (received_by, created_at)`, `refunds (paid_by, created_at)`, `lower(students.code)`; the system
  role `kiosk` inserted `ON CONFLICT (key) DO NOTHING` (a center's own `kiosk` role is left untouched), only in a
  center already seeded (its `owner` role exists): a new center gets it from its seed, after the other system roles. The lock
  preamble of 0010 (all four tables at once, NOWAIT, retried).
- **Web:** `features/pos/` (`scan-router.ts`, `beep.ts`, `terminal-settings.ts`, `pos.state.ts`, `pos-printer.ts`,
  `pos.page`, `kiosk.page`), `features/pos/cards/` (`code128.ts`, `student-card`, `cards.page`); routes `pos`, `kiosk`
  (outside the shell) and `print/cards`; `kioskLockGuard` on the shell; `TENANT_HOMES` + `/pos`; the menu item `pos`;
  translation scope `pos`. Printing never opens a tab or `window.open` (an inescapable window under `--kiosk`): the
  receipt / closing slip renders in the page's print-only slot. `docs/POS-SETUP.md`: the kiosk-printing shortcut, the
  thermal printer, the scanner, the self check-in PC.

## Web conventions (apps/web, Angular 22)
- Standalone components only, `ChangeDetectionStrategy.OnPush`, signals (`signal/computed/effect`, `input()/output()/model()`),
  `@if/@for(track)`, zoneless (no zone.js), `inject()`. Typed Reactive Forms. Angular Material 22 (M3) + CDK only.
- Core services (exist): `AppContext` (boot/kind/tenant), `AuthService` (`user()`, `can(perm)`, `login`, `logout`),
  `I18nService` (`lang()`, `dir()`, `locale()`, `l(label)`, `t(key)`, `setLang`), `ModelApi` (generic engine client + `saveBlob`),
  `UserPrefs` (`settings()`, `pageSize()`, `save()`), `Toast` (`success/info/error(err)`), pipes `money`, `num`, `appDate`, `phone`, `l`
  (`core/i18n/pipes.ts`, export `I18N_PIPES`).
- Transloco: `*transloco="let t"` / `TranslocoPipe`; core keys in `public/i18n/{ar,en}.json` (F1); feature scopes in
  `public/i18n/<scope>/{ar,en}.json` owned by that feature's agent (use `provideTranslocoScope('<scope>')` in the component).
  Model/field labels come from the registry (`| l`), NOT translation files. Arabic: Egyptian Modern Standard Arabic for labels
  and messages alike, no colloquial; rules and glossary in `docs/ARABIC-STYLE.md`.
- RTL: logical CSS only (`margin-inline-start`, `inset-inline-end`, `text-align: start`); arrows get class `rtl-flip`;
  phones/codes in `<bdi dir="ltr">`.
- Every interactive element used by e2e gets `[attr.data-testid]="TID…"` from `@ecms/shared`.
- Engine public API (F2 implements, F3 consumes): `<ecms-list-view model [domain] [embedded] [columns] [defaults] [refresh] (rowOpen)>` (each new `refresh` value reloads in place),
  `<ecms-form-shell model recordId [defaults]>` + `<ecms-field name>` + `inject(FormStore)`, `<ecms-form-view model recordId>`,
  `shared/ui/*` widgets (see shared/ui/README.md). Custom forms register in `features/views.ts` `FORM_OVERRIDES` (F3).
  Export dialog: `ExportDialogService.open(opts)` (F3 implements, F2's control panel calls).

## Ownership (edit ONLY your paths; everything else is read-only)
| ID | Paths |
|---|---|
| A1 api-engine | `apps/api/src/registry/**` (keep model-registry.ts & hooks.ts APIs), `apps/api/test/engine/**` |
| A2 api-core | `apps/api/src/{core,auth,platform,cli,health}/**`, `apps/api/src/main.ts`, `apps/api/src/db/{migrator,platform-db,tenant-pools}.ts` (new files), `apps/api/test/core/**` |
| A3 api-import-settings | `apps/api/src/import-export/**`, `apps/api/src/modules/{settings,users}/**`, `apps/api/test/import/**` |
| A4 api-domain | `apps/api/src/modules/{groups,attendance,billing,dashboard}/**`, `apps/api/test/domain/**` |
| F1 web-shell | `apps/web/src/app/{core,features/auth,features/settings,features/platform-admin}/**`, `apps/web/src/styles*`, `apps/web/src/index.html`, `apps/web/public/i18n/{ar,en}.json`, `apps/web/public/i18n/{settings,platform}/**` |
| F2 web-engine | `apps/web/src/app/{engine/model-host.ts,engine/control-panel,engine/list,engine/form,engine/domain,shared}/**`, `apps/web/public/i18n/engine/**` |
| F3 web-domain | `apps/web/src/app/{engine/import,engine/export,features/{views.ts,dashboard,students,groups,attendance,payments}}/**`, `apps/web/public/i18n/{import,attendance,payments,dashboard,students,groups}/**` |
| Q1 qa | `e2e/**`, `playwright.config.ts`, `packages/shared/test/**`, `scripts/fixtures/**` |
| A1 api-pos (round 7) | step 0 contract (`packages/shared/src/{pos.ts,eg/keyboard.ts}` and the edits listed above, `apps/api/src/db/tenant.schema.ts`, `apps/api/drizzle/tenant/0011_pos_kiosk.sql`), `apps/api/src/modules/{pos,attendance}/**`, `apps/api/src/modules/marks/exams.service.ts`, `apps/api/src/modules/groups/sessions.ts`, `apps/api/src/modules/notifications/{notifications.service,digests}.ts`, `apps/api/src/modules/settings/**`, `apps/api/src/registry/**` (privacy), `apps/api/test/{pos,attendance-modes}/**` |
| W1 web-pos (round 7) | `apps/web/src/app/features/pos/**` (not `cards/`), `features/attendance/**` (sheet modes, `kept`, no stale note), `app.routes.ts` (routes `pos`, `kiosk`; `kioskLockGuard`), `core/layout/menu*`, `core/auth/home*`, `public/i18n/pos/**`, `public/i18n/{ar,en}.json` (`nav.pos`, the home option), `e2e/{pos,kiosk}.spec.ts` |
| W2 web-cards (round 7) | `apps/web/src/app/features/pos/cards/**`, the student / group header buttons, `features/settings/center/academic.section.ts` (selfCheckinBeforeMin), the route `print/cards` (one line in `app.routes.ts`), `docs/POS-SETUP.md`, `e2e/helpers/**` (POS helpers), `e2e/cards.spec.ts`, the student header's dues for users without `canSeeBalances` |
