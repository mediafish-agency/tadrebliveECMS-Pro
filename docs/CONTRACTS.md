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

## Sales & marketing (Phase 1) — step 0 `p1-0` contracts

Source of truth: `docs/SAAS-DESIGN.md` (§2.1 data, §2.6 shared contracts, §1.2–1.4 hosts / `/admin` / CMS flow, §4
lifecycle, §5 site and admin, §9 Phase 1); executive summary `docs/SAAS-PLAN.md`. Everything below exists on branch
`saas-p1-0`, compiles, and is covered by tests. Work packages build behind it and change ONLY their own files (table
at the end); a needed change to a p1-0 file goes to the lead with the exact diff in the WP's final report.

**Integration status.** `int` a90dd65 contains R0 (Release 0) + p1-0 + C1 (the Signal Pro addendum `docs/DESIGN.md` §9,
the M1.1 mock, the copy deck, `docs/PRIVACY.md`). The follow-up **p1-0b** (branch `saas-p1-0b`, the lead) adds the
§9.5.1 catalog changes, the site-kit seam, the reserved `alnour` and the p1-0 keys of `deploy/api.env.example`.
**M1.1 is still pending** (the owner has not approved the mock): S1 builds to it; if the owner refuses a §9.5.1 row,
the mock is trimmed as that row says and the catalog keeps the (optional) field.

### Shared (`@ecms/shared`; read-only for every WP)
- **Naming rule:** SaaS exports are `Saas*` / `SUBSCRIPTION_*` / `SIGNUP_*` / `OTP_*` / `LEAD_*` / `CMS_*` / `SITE_*`;
  never bare `billing*` / `plans` (student fees: `API.billing`, `registry/billing.ts`). Engine models `saas-plan`,
  `saas-plan-price`, `saas-subscription` (Phase 2: `saas-invoice`, `saas-payment`). Notification kinds `subscription.*`.
  `packages/shared/test/exports.spec.ts` fails on a name exported twice by the barrel (TypeScript also stops: TS2308).
- `commerce.ts` — plans / prices (`SaasPlanDto`, `SaasPriceDto`, `SaasPublicPlan`, `SaasPlansResponse`, `saasNetOf`,
  `saasYearlySavingPct`), `SUBSCRIPTION_STATES`, `ACCESS_MODES`, `accessFor()`, the pure `nextSubscriptionState(state,
  event, ctx)` → `move | shadow | blocked(reason) | none` (§4.1 table + §4.2 RESTRICT_OK; exhaustively tested),
  `DEFAULT_LIFECYCLE`, `SIGNUP_MODES` / `SIGNUP_STATUSES` / `SIGNUP_LIMITS`, signup / find-center / OTP / lead / handoff
  DTOs, `otpSendKey()`, `handoffAudience()`, `CenterSubscriptionView` (`GET /api/subscription`), `SaasSubscriptionDto`,
  `SaasSubscriptionDetail` (`{subscription, events}`), `SubscriptionOverrideRequest`, `SignupDecisionRequest`,
  `SAAS_ERROR_CODES`; the Odoo channel as ECMS sees it: `OdooEnvironment`, `ODOO_OTP_REASONS`, `OdooPingResult` +
  `odooBillingReady()`, `OdooTestOtpRequest` / `OdooTestOtpResponse`.
- `platform-console.ts` — `/admin` console DTOs shared by A3 (API) and W1 (pages): `PlatformDashboardDto` (the §5.6 KPI
  list `PLATFORM_KPI_KEYS`, funnel `PLATFORM_FUNNEL_STEPS`, leads by status, Web Vitals p75, 90-day series, open
  alerts `PlatformAlertItem`), `PlatformBadges {leadsNew, signupsAwaiting, alertsOpen}`, `PlatformStaffCreateRequest`
  / `PlatformStaffCreateResponse {id, oneTimePassword}`, `PlatformStaffResetPasswordResponse`.
- `platform-settings.ts` — zod schema per `platform_settings` key (`signup`, `lifecycle`, `enforcement`, `billing`,
  `analytics`, `otp`, `brand`, `founding_cutoff`), `DEFAULT_PLATFORM_SETTINGS` (= the rows 0002 inserts; signup starts
  **off**), `parsePlatformSetting()`, `PLATFORM_SECRET_KEYS` (write-only `platform_secrets`). No schema may hold a
  secret (`platform-settings.spec.ts`).
- `platform-perms.ts` — `PLATFORM_ROLES` (owner, sales, support, accounting, content) → `PLATFORM_ROLE_PERMS`
  (`<platform model>:<action>` + `PLATFORM_SPECIAL_PERMS`: `dashboard:read`, `tenant:provision`,
  `subscription:extend_trial`, `subscription:override`, `signup:approve`, `cms:edit`, `cms:publish`, `media:manage`,
  `ops-alert:ack`, `integrations:test`, `settings:platform`, `secrets:manage`, `staff:manage`), `platformPermsFor()`.
- `cms.ts` — page kinds / statuses / publish states, `CMS_LIMITS`, `CmsPageDto`, draft save (`If-Match: "<rev>"`:
  `cmsRevTag` / `parseCmsRevTag`, 409 `cms_stale_draft`), publish (`CmsPublishRequest/Response`, `CmsPublishIssue`),
  versions, globals (`CMS_GLOBAL_KEYS` incl. `signup_texts`, `consent_texts`…), the pages list (`CmsPageListItem`),
  posts, categories, redirects (`cmsRedirectFrom()` normalizes a source path, `isSafeRedirectTo()`,
  `isCmsRedirectCode()`), media
  (`CMS_MEDIA_MIMES`, `MEDIA_LIMITS`, `FILES_PATH_PREFIX = '/files/'`), preview tokens, `CMS_ERROR_CODES`.
- `site/` — `blocks.ts` (the PLATFORM block catalog of §5.2: zod schema + inspector field hints + defaults + limits per
  block, every text `L`; `siteSectionSchema`, `sitePageDocSchema` (≤ 40 sections, ≤ 256 KB, unique ids), `newSection`,
  `missingRequired`; `parseSection` / `parsePageDoc` type a success as `SiteSection` / `SitePageDoc`). **p1-0b** added
  every row of `docs/DESIGN.md` §9.5.1, each new field optional with a zod `.default()` (data saved before stays
  valid; a parse fills the default): `feature-bento` ≤ 12 tiles + item `link`, `visual` (`BENTO_VISUALS`), `soon`;
  `stats` variant `facts` (`facts: [{title, text}]`); `MOCK_SCREENS` + `kiosk`, `student-account` (`kpis` = the home
  dashboard, `pos` in a `split` hero = the composed stage); `product-tour` tab `icon`, `bullets` ≤ 3, `link`;
  `feature-rows` variant `pairs` (item `before`) + section `subtitle` (the lead the mock shows); `steps` item `visual`
  (`STEP_VISUALS`: otp | slug | card | null) and `when`; `cta-band` `whatsapp`; `faq` `more`; `pricing` variants
  `teaser` (`bullets` beside the card; empty = the plan's features) and `payments` (the /pricing «ادفع بالطريقة التي
  تناسبك» band: `paymentMethods` chips `{icon, label, media}` with `title`, `subtitle`, `note`, no plans);
  `feature-grid` item `bullets` ≤ 6; `hero` `flow` ≤ 4. Inspector hints: **`BlockField.variants`** (the layouts that use
  a field; `blockFieldApplies()` — the editor hides the field otherwise and `missingRequired` skips it) and
  **`BlockField.scalar`** (a list of bare `L` values edited by its one `item` field; a blank line is reported as
  `<list>.<i>`). `richtext.ts` (`MARKDOWN_OPTIONS` html:false, `isSafeHref`, `isAllowedImageSrc`), `seo.ts`,
  `themes.ts` (tokens, contrast helpers), `paths.ts` (`SITE_PATHS`, `SPA_ROOT_PATHS`, `LEGACY_CONSOLE_PATHS`,
  `CENTER_SPA_ROOT_PATHS`, `PLATFORM_SITE_PATHS`, `/__site/*`, `previewPath`), `preview-protocol.ts` (postMessage zod
  schemas both ways; a frame `link` message carries only an `isSafeHref` target), `dto.ts` (`X-ECMS-Renderer`, `X-ECMS-Site-Key`, `SiteClientConfig`, consent cookie, `CollectRequest`,
  `RumBeacon`, `SitePurgeRequest`).
- `routes.ts` — `API.saas.*` (public plans, signup, find-center, `/api/subscription`, handoff, Odoo events),
  `API.platform.*` additions (dashboard, badges, `staff.{create, resetPassword}`, subscriptions detail + overrides,
  `signups.action(id: number, …)` — the ENGINE id `signups.id`, never `public_id` — cms.* (GET `pages` = the list,
  GET `postDraft` = the post editor's load), settings, secrets, integrations), `API.publicSite.*` (leads, leadsForm,
  collect, rum). Every route comment names its request / response DTO. `testids.ts`: `TID.signup|subscription|
  admin|cms`. `notifications.ts`: `subscription.*` kinds (category `account`; texts in core i18n `notif.k.subscription`).
- `api.ts` — `RESERVED_SLUGS` + the §2.6 names + `alnour` (the public site's example center, p1-0b; `demo` stays
  allowed; `reserved-slugs.spec.ts` checks every live and fixture slug, the platform's `www` alias aside),
  `BootResponse.access`, `CreateTenantRequest.subscription: {planCode}` (`plan` deprecated, ignored).
- `registry/platform.ts` — platform engine models `saas-plan`, `saas-plan-price`, `saas-subscription` (read-only),
  `lead` (searchText), `lead-activity`, `signup` (read-only), `cms-post` (body / SEO / status read-only: edited through
  the CMS endpoints), `cms-category`, `cms-redirect` (`code` is an `int` 301–302: the column is a smallint),
  `platform-admin` (list / edit / archive and `role`; **create off** — only `API.platform.staff.create` creates staff,
  because it answers the one-time password), `platform-audit`, `ops-alert` (read-only); `tenant` loses `plan` and
  gains `subscriptionPlan` / `subscriptionState` (computed), `access`, `source`.
- `registry/json-widgets.ts` — the JSON field widgets' value checks, shared by the API's generic writes
  (`registry/write/coerce.ts`) and the web form: `checkBilingual()` (`widget: 'bilingual'`: `{ar, en}` strings only,
  trimmed, `maxLen` per language, required = Arabic not blank) and `checkPlanFeatures()` (`widget: 'plan-features'`:
  ≤ 12 `{icon, text: L}`). Plain code (no zod / block catalog), so the SPA's initial bundle stays free of them. **A1's plan hooks and A2's post / category hooks re-validate their
  JSON with these (and their own rules) before an epoch bump**: the sites render it straight from the DB.

### Database: `drizzle/platform/0002_sales_cms.sql` + `db/platform.schema.ts`
- **0002 is FROZEN.** Any later Phase 1 schema change is a NEW migration file (the next free number), never an
  in-place edit: drizzle tracks applied migrations by the journal `when`, not by content, so an edited 0002 never
  re-applies to a database that already ran it. The review round edited 0002 only where the produced schema is
  identical (the pg_trgm block now turns every failure into a warning; header comments).
- **`0003_otp_sms_template.sql`** (integration, data only): moves the stored `otp` row's Arabic SMS template from 0002's
  default (two SMS parts) to today's one-part default, only while it is still 0002's text; version + 1; idempotent
  (`test/platform/migration-0003.int.spec.ts`). **`0004_signup_lang.sql`** (the Phase 1 finish, below): `signups.lang`.
  **Numbering:** the design's planned `0003_odoo_billing` (Phase 2) and `0004_site_publications` (Phase 3) take the
  next free numbers when they are written: **0005** (billing) and, since the Q1 hotfix took 0006, **0007** (site).
- **`0006_help_placeholders.sql`** (the Q1 hotfix, data only): the two seeded help articles that showed raw `{{n}}` /
  `{{name}}` (take-attendance, self-check-in-and-cards) get the seed's reworded sentences, AR and EN, in `body_md` and
  `body_published`, only where the exact broken sentence still stands (an editor's text is left alone); `draft_rev` + 1
  when the draft changed; the `platform` site epoch + 1 when anything changed (ecms-site reloads within 15 s); idempotent
  (`test/platform/migration-0006.int.spec.ts`).
- **The shared dev DB `ecms_platform` is already at 0002** (applied with hash `f494ee79…` by two older specs that
  migrated the default platform DB during a full vitest run of this branch; `founding_cutoff` 2026-10-08T19:58:27+03:00,
  so the local e2e centers created before it got founding subscriptions). Its schema equals what the frozen 0002
  produces; the integrator decides with the owner whether that local data needs a one-time hand reconciliation.
  Tests can no longer do this: both specs use a throw-away platform DB (`test/platform/platform-test-db.ts`) and
  `migratePlatform()` refuses `ecms_platform` under vitest. Specs that use the default platform DB expect it current:
  a fresh clone runs `npm run migrate` (the integrator's normal step) before the suite.
- Every table / column / constraint of §2.1, idempotent and expand-only, NOWAIT preamble on `tenants` +
  `platform_admins`; `ecms_norm()` copied from the tenant DBs (pg_trgm guarded; trigram indexes on leads / posts when
  it exists); append-only triggers on `subscription_events` and `cms_page_versions`.
- **Deviations (engine compatibility, decided by p1-0):** `signups.id` is an integer identity (engine model `signup`)
  and `signups.public_id uuid` is the only id the public API / wizard use (`API.saas.signup.*(id)` = public id;
  `tenants.signup_id`, `leads.signup_id`, `auth_handoffs.signup_id` are integers); `cms_redirects` has an integer `id`
  and a UNIQUE `from_path`. Additions: `signups.verified_at`, `cms_posts.draft_rev/updated_by`,
  `cms_globals.draft_updated_at/by`, `platform_metrics_daily.computed_at`, the open-alert unique index
  `ops_alerts (kind, subject) WHERE acked_at IS NULL`. TS exports `saasPlans` (`plans`), `saasPlanPrices`
  (`plan_prices`), `saasSubscriptions` (`subscriptions`).
- Data: `founding_cutoff`, default settings, plans `standard` (billable, public, 14 days, no price → «تواصل معنا») and
  `founding` (free, hidden); founding subscriptions + `backfill_founding` events for non-archived centers created
  before the cutoff; `site_state('platform', 0)`; existing admins → `owner`.
- Grants (guarded `IF role exists`): `ecms_site_ro` reads the cms tables, plans, prices, site_state, platform_settings,
  `tenants (id, slug, status, access, name_ar, name_en)`, `tenant_domains (domain, tenant_id, verified_at)`. The role is
  a one-time DBA step; when 0002 ran before the role existed, re-apply the grants with
  **`scripts/dev/site-ro-grants.sql`** (grants and role settings only: no CREATE ROLE, no password — the production
  file). `scripts/dev/site-ro-role.sql` is LOCAL ONLY: it creates the role as a LOGIN role with a development
  password and refuses to run without `-v dev=1` (`psql -U postgres -d <platform db> -v dev=1 -f
  scripts/dev/site-ro-role.sql`), then includes the grants file.
- Spec: `apps/api/test/platform/migration-0002.int.spec.ts` (from 0001 with centers, rerun, cutoff, startup check,
  triggers, grants: the role is created NOLOGIN through the docker superuser when missing and never dropped — roles are
  cluster-wide and parallel worktree runs grant it in their own throw-away databases).
- `db/platform-db.ts`: the platform pool is **5** (was 3; §8.2): every platform engine write, commerce / CMS service
  and job runs through `runInPlatformTx()`. tls-ask keeps using at most 1 connection (`concurrency: 1`).

### API wiring
- `core/tenancy/tenant-context.ts`: **`runInPlatformTx(fn, db?)`** (nested calls reuse `ctx.ptx`; outside a request it
  opens a job context); `pconn()` = the open platform transaction or the pool; `queueAfterCommit()` — per-transaction
  frames: a callback runs once the innermost transaction AND every enclosing one committed, never after a rollback.
  `afterCommit()` (`modules/notifications/bus.ts`) uses it for tenant and platform transactions alike. **Every platform
  write of commerce / CMS / billing services goes through `runInPlatformTx()`; purges, wake-ups and alerts are queued
  with `afterCommit()`.** Spec: `test/core/platform-tx.int.spec.ts`.
- `registry/scope.ts`: platform engine writes run in `runInPlatformTx()`. `registry/hooks.ts`: `ModelHooks<C>` with
  `C = TenantConn` by default; platform models register `registerHooks<PlatformConn>('saas-plan', {...})`.
- `core/tenancy/host.ts` `isPublicPath()`: `/api/public/{health,collect,rum}` + `/internal/*` (kind `public`, no tenant
  lookup; controllers must be `@AnyHost() @Public()`). `/api/public/billing/odoo-events` is added in p2-0.
- `config/env.ts`: `SITE_PORT` (3001), `SITE_DATABASE_URL` (set = the site process is on), `WEB_DIST_DIR`, `FILES_DIR`,
  `SITE_CACHE_MB`, `ODOO_API_URL` (+ `ECMS_INSTANCE_ID` required with it; https in production), `ODOO_ENV`
  (test | production), `OTP_DELIVERY` (off | log | odoo; `log` refused in production; `odoo` needs `ODOO_API_URL`),
  `BILLING_KILL_SWITCH`; `ECMS_SECRET_KEY` required when OTP delivery, Odoo or the site process is on. `parseEnv()`
  for tests. `deploy/api.env.example` lists these keys as commented placeholders (p1-0b; `scripts/test/ops.spec.ts`
  checks both ways); **production must set `FILES_DIR`** (its default lies inside each release).
- `/api/boot` returns `access` on center hosts. `CreateTenantSchema`: `plan` accepted and ignored, `subscription:
  {planCode}` optional (A1 creates the subscription in `TenantsService.create()`).
- Module seams registered in `AppModule`: `CommerceModule` (commerce/, A1), `CmsModule` (cms/, A2), `MediaModule`
  (core/media/, A2), `SitePreviewModule` (site-preview/, A2), `PlatformConsoleModule` (platform/console.module.ts, A3).
- `platform/ops-alerts.ts` `raiseOpsAlert({kind, severity, subject, details}, conn?)` (one open alert per kind +
  subject; never throws) and `platform/startup-checks.ts` (boot: `reserved_slug_collision`,
  `tenant_without_subscription` — one summary log line naming at most 10 centers, one open alert per center; never
  creates a subscription; off under tests).
- `registry/write/coerce.ts`: `bilingual` and `plan-features` JSON fields are checked with `registry/json-widgets.ts`
  on every generic write (422 `invalid_type` / `required` / `too_long`).
- **ecms-site**: `apps/api/src/site/main.ts` (entry) + `site/server.ts` (skeleton handler: GET/HEAD only,
  `X-ECMS-Renderer: site`, loopback-only `/__site/health`, 503 pages). `npm run build:site` (`tsc -p
  apps/api/tsconfig.site.json` → `dist/site/main.js`; the normal API build emits it too), `npm run start:site -w @ecms/api`.

### site-kit seam: `apps/api/src/site-kit/api.ts` (p1-0b; S1 owns it, A2 imports it)
So A2 (the preview controller) and S1 (the renderer) build in parallel, the renderer has exactly two entry points:
```ts
renderPlatformPage(input: PlatformRenderInput): RenderResult     // ecms-site: a published platform page
renderPreviewDocument(input: PreviewRenderInput): RenderResult   // the API's GET /__preview/:token: a page draft
interface RenderResult { status: number; headers: Record<string, string>; html: string }
```
- **Inputs** (`SiteRenderBase` + `preview: false, csp: 'site'` | `preview: true, csp: 'preview'`): `lang`, `path` (the
  page's public path, no query — also in the preview), `query?` (allowlisted keys only), `origin`, `page: SitePageView`
  (`{id, slug, kind, title, langs, doc, legalVersion, publishedAt}`, `doc` = `parsePageDoc(...).data`),
  `globals: SiteGlobalsView` (nav, footer, seoDefaults, announcement, consentTexts, contact, social: published, or the
  drafts the preview shows; null = never published), `plans: SaasPlansResponse` (public plans, active prices),
  `settings: SiteSettingsView` (`brand`, `signupMode`, `lifecycle`, `collect`: no secret), `media: ReadonlyMap<id,
  SiteMediaView>` (every media row the page and globals reference), `assets?` (`/site.css?v=…`; omitted = unversioned).
- **CSP modes are nonce-free** (no inline script; config is a JSON data block), so one rendering serves every visitor:
  `site` = the §1.6 policy (`frame-src` added only for a video / map facade); `preview` = `sandbox allow-scripts
  allow-popups; frame-ancestors 'self'`.
- **The result is the whole response:** the caller writes status, headers and html as they are and adds only its own
  headers (ecms-site: `X-ECMS-Renderer`, ETag). Live pages: `Cache-Control: public, max-age=0, must-revalidate`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `X-Robots-Tag: noindex` when `seo.noindex`, status 404 / 500 for
  the `system_404` / `system_500` pages. Preview: always 200, `X-Frame-Options: SAMEORIGIN`, `X-Robots-Tag: noindex`,
  `Cache-Control: no-store`, `Referrer-Policy: no-referrer` (the token is in the URL). A section that fails
  `parseSection` is left out live and flagged in the preview; a section hidden in `lang` is left out live. Every
  section's id is in the DOM (`data-section-id`, for click-to-select and the `ready` message).
- **Rules:** site-kit stays pure (no Nest, DB, env or I/O: the caller loads the data). **S1 keeps the names and
  signatures** (adding optional input fields or new entry points — e.g. a post preview — is fine; anything breaking goes
  through the lead) and replaces the placeholder bodies; **A2 imports nothing else from site-kit.** Until S1 lands, the
  bodies are a placeholder (an escaped page listing the sections) with the real headers, so A2's preview works end to
  end. `apps/api/test/site/site-kit-api.spec.ts` pins the above for both (S1 inherits it with `test/site/**`).
- **Additions (S1, integrated in `saas-p1-int`; all additive):** a third entry point **`renderPlatformView(input:
  PlatformViewRenderInput)`** (ecms-site's own views — blog index / tag / post, help hub / category / article / search,
  `/signin` and its find view, the built-in 404 / 500; `preview: false` only, so the API's post preview stays a page of
  the draft); optional inputs **`tracking?`** (the landing URL's `TRACKING_QUERY_KEYS`, only for a page with a lead
  form, never cached; the preview passes none) and **`posts?: SitePostsView`** (published posts + categories for
  `blog-latest` / `help-search`; the preview passes the LIVE ones, loaded with ecms-site's own `site/db.ts`
  `POSTS_SQL` / `CATEGORIES_SQL` and `site/store.ts` `sitePostsView()`); `RenderResult.skipped?` (sections left out
  live, for ecms-site's log); exports `sitePagePath()`, `deriveSiteKey()` (= A2's `siteKeyFrom()`: HKDF, empty salt,
  info `ecms:site-key`; the vector for 32 bytes of 7 is `06nGWvLkUJi3hQYxiu_vCSe3H27eSvihxK499mQRzL0`, pinned in
  `test/cms/tokens.spec.ts`, `test/site/server.spec.ts` and `scripts/test/deploy.spec.ts`), `SITE_PAGE_TYPES` /
  `isSitePageType` / `SitePageType` (re-exported from shared) and the view types.
- **The preview frame** (integration): `SiteClientConfig.preview: true` only in a `renderPreviewDocument()` page;
  `site.js` then runs the preview bridge of `preview-protocol.ts` — `ready` (section ids, height), `select`, `link`
  (navigation is blocked), `scroll` (debounced, for `#y=`), all with `source: 'ecms-preview', v: 1` and targetOrigin
  `'*'`; it obeys `highlight` (sets `[data-ecms-selected]`, outlined by the site stylesheet) and `scroll-to` only when
  `event.source === parent`. The live sites never run it.

### Platform console API (A3, `PlatformConsoleModule`)
- **Roles.** `PlatformAccounts` (`auth/accounts.ts`) maps `platform_admins.role` through `platformPermsFor()`: only the
  owner is `isOwner` and holds `*`; `SessionUser.roles` = `[role]`, `perms` = the role's list (the console hides what a
  role cannot use with `userCan()`). The engine checks `<model>:<action>` on the platform host too (`registry/scope.ts`)
  and audits platform writes in `platform_audit` as `<model>.<action>` (`registry/write/audit.ts`).
- **Endpoints** (all `@PlatformApi()` + `@Can`): `POST API.platform.staff.create` / `resetPassword(id)` (staff:manage;
  a generated one-time password, shown once; a reset revokes the member's tokens and sessions); `GET API.platform.
  dashboard` / `badges` (dashboard:read; KPIs and series need `saas-subscription:read`, the funnel `signup:read`, the
  leads `lead:read`, the alerts `ops-alert:read` — empty / null otherwise; a badge is 0 without its read permission);
  `GET|PUT API.platform.settings(key)` (settings:platform; PUT `PlatformSettingWrite {value, version}`, 409
  `setting_stale`; `founding_cutoff` read-only; bumps the platform site epoch for `brand`, `signup`, `lifecycle`,
  `analytics`); `GET API.platform.secrets`, `PUT API.platform.secret(key)` (secrets:manage; analytics keys only, Odoo
  keys 403 `secret_cli_only`; sealed with AAD `platformSecretAad(key)`; never returned); `POST API.platform.
  opsAlertAck(id)` (ops-alert:ack). Errors: `PLATFORM_CONSOLE_ERROR_CODES`.
- **Staff edits** go through the engine model `platform-admin` (create off): `StaffHooks` require staff:manage, keep
  one active owner (409 `last_owner`), sign the member out on a role change or an archive (an archive also moves the
  token version, so a restore revives no old access token), audit `staff.*`.
- **Route inventory** `apps/api/test/auth/route-inventory.spec.ts`: every route with its `ecms:*` decorators against
  the committed `route-inventory.snap.txt`; a WP that adds or re-decorates a route updates it with `-u` and the diff
  is reviewed at integration. Every `/api/platform/*` route must be `@PlatformApi()` + `@Can(<a platform permission>)`.

### Phase 1 integration (`saas-p1-int`, the lead)
Merged on top of int 03f02ef, in this order: A3, A1, A2, C1b, S1, W3, I1, then W1 and W2 (after their reviews). The
proposals of every WP's report that touch p1-0 files are applied here; **the WP-local stand-ins are gone** — use the
shared names below.
- **Shared additions.** `routes.ts`: `API.publicSite.formToken` (GET `FormTokenResponse`, any host), `API.saas.signup.
  config` (GET `SignupConfigResponse {mode, texts, legalVersions, salesWhatsApp}`) and the documented `slug` query
  (`?s=` + `&id=` holds it; `?name=&nameEn=` suggests), `API.platform.opsAlertAck(id)`, `API.platform.health` (GET
  `PlatformHealthDto`), `API.platform.cms.{postPreviewToken, postShareLink}(id)` and `youtubePoster` (POST
  `CmsYoutubePosterRequest`). `commerce.ts`: `SignupConfigResponse`, `FormTokenResponse`, the `otp_delivery_failed`
  rule (502; on signup step 1 with `details: {signupId, resendAfterSec}` — the wizard goes on to step 2). `cms.ts`:
  `CMS_ERROR_CODES` + `cms_key_missing` (503), `cms_poster_unavailable` (502); `CMS_MEDIA_UPLOAD_FIELDS` (the multipart
  names `original`, `w<width>`, `og`, `meta`); `CmsYoutubePosterRequest`; `SeoDefaultsGlobal.titleTemplate`
  (`{{page}}` / `{{site}}`; without `{{page}}` seoTitle() applies). `site/dto.ts`: **`SITE_PAGE_TYPES` /
  `SitePageType` / `isSitePageType()`** (the closed RUM list; site-kit `page-types.ts` re-exports it and maps the CMS
  kinds; `SiteClientConfig.pageType` and `RumBeacon.pageType` are typed with it; A1's RUM intake refuses anything else).
  `site/paths.ts`: `LEGACY_CONSOLE_PATHS` gains the exact `/lms` (Caddy `@legacyConsole` too). `platform-console.ts`:
  `PlatformAlertAckResponse`, `PLATFORM_CONSOLE_ERROR_CODES`, **`PlatformHealthDto`** (W1's `PlatformHealthView` shape,
  every part filled; `renderer` / `db` null when unavailable). `platform-settings.ts`: `PlatformSettingWrite`.
  `platform-perms.ts`: every role reads `platform-admin`. `testids.ts`: `TID.admin` holds W1's page ids (dashboard,
  subscription panel, plans, leads, signups, settings, staff, audit, health). API: `OPS_ALERT_KINDS` +
  `shadow_transition`, `cms_publish_failed`; ONE `platformSecretAad()` (`core/crypto/secret-box.ts`).
- **Markdown: no `markdown-it` (decision).** docs/SAAS-DESIGN.md §1 item 12 planned `markdown-it` as the one new
  runtime dependency; Phase 1 keeps S1's reviewed emulation instead: `apps/api/src/site-kit/richtext.ts` renders the
  subset the editor offers (`MARKDOWN_TOOLBAR`) and the seeded posts use, with `MARKDOWN_OPTIONS` (`html: false`,
  linkify with `fuzzyLink: false`, `validateLink` = `isSafeHref`, images `isAllowedImageSrc`, no typographer), in
  **linear time** (the S1 review's blocker fix 42f6388: no CMS body can freeze ecms-site or the API preview;
  `apps/api/test/site/richtext.spec.ts` holds the timing and depth cases). Why: no new dependency in the ~150 MB
  ecms-site process or the API, and one renderer for the live site and the preview. A2's publish check
  (`cms/markdown.ts`) stays a conservative scanner of every destination markdown-it would link (a bare `www.` /
  `http://` blocks publish although the renderer shows it as text — accepted). W2's editor preview is approximate
  (`markdown-lite.ts`); the iframe preview is the exact one. Adding markdown-it later changes `site-kit/richtext.ts`
  only (and may replace the scanner), through the lead.
- **Counted nouns (ARABIC-STYLE rule 10).** `@ecms/shared` `arCountForm()` / `countForm()` / `CountForm` (from W3's
  `subscription.view.ts`, which re-exports them): one wording per form (1, 2, 3–10, 11–99, 100+ by the last two
  digits). site-kit `COUNTED.{days, daysFor, seconds}` + `countedHtml()`; the trial line / tag and «إعادة الإرسال بعد
  {{time}}» (site.js picks `seconds.<form>` from the client texts) use them; the copy deck lists the forms.
- **A1 (commerce) as integrated.** Public, platform host: `GET API.saas.plans`, the signup wizard (`start`, `verify`,
  `otp/resend`, `status`, `complete`, `slug`, **`config`**), find-center (`start`, `verify`), leads (JSON and the no-JS
  form, 303 to a same-site `sourcePath` only); any host: `form-token`, `collect` (after consent), `rum` (no cookie;
  `pageType` must pass `isSitePageType()`). Tenant: `GET /api/subscription` (the center's view), `POST
  /api/auth/handoff` (public: redeems the signup → center token). Platform: signups approve / reject, subscription
  detail + overrides, Odoo ping / test-otp (A1's own `@PlatformApi` + `@Can`). The plan and platform-settings writes
  bump the site epoch through the CMS's ONE `bumpSiteEpoch()` (purge after the commit). **Center creation (console):**
  `subscription.planCode: 'founding'` also needs `subscription:override` (403 otherwise: support creates standard
  trials only); `CreateTenantRequest.leadId` converts a lead — `lead:update` (403 otherwise), then in the create's own
  transaction `commerce/leads convertLead()` locks the lead, sets `leads.tenant_id`, marks it `won` (+ `closed_at`, a
  `status` activity by the admin) unless it already is; 422 `lead_not_found`, 409 `lead_converted` (another center:
  the whole create rolls back); the `tenant.created` audit names the lead (`PLATFORM_CONSOLE_ERROR_CODES` + both
  codes). The signup language stored into the owner's settings: done in the Phase 1 finish (below, migration 0004).
- **A2 (CMS, media, preview) as integrated.** Preview tokens name their target: `v1.<scope>.<page|post>.<id>.<exp>.
  <e|s>` (a page token never opens the post with the same id); `POST …/posts/:id/{preview-token, share-link}`
  (cms:edit) preview a post's Markdown DRAFT as a page of `rich-text` sections at its public path; every preview render
  gets the live `posts`. Redirects are stored in their WHATWG serialization (`fromPath` = `cmsRedirectFrom()` of the
  serialized path; ASCII only), and ecms-site normalizes a row written outside the hook the same way. `publishAt` and
  the announcement window are ISO 8601 instants with an offset. Engine writes of `cms-redirect`, `cms-category` and a
  live post's fields are audited in `platform_audit` after the commit. A re-upload never rewrites a live item's
  files. Left as decisions: a scheduled publish ships the draft as it is at fire time (no unschedule endpoint); a
  published post's title / excerpt / tags / cover / SEO go live on save; the Markdown scanner's false positive on a
  bare `www.` / `http://`; orphan files after a failed upload; no storage quota.
- **A3 (console API) as integrated.** The engine checks `<model>:<action>` on the platform host and audits platform
  writes (`registry/scope.ts`, `registry/write/audit.ts`); `apps/api/test/platform-admin/roles.int.spec.ts` runs the
  role matrix (`ENGINE_CHECKS_PLATFORM_PERMS = true`). Every role reads `platform-admin` (`platform-admin:read`).
  **`GET API.platform.health`** (ops-alert:read) answers `PlatformHealthDto`: the provisioning queue, OTP use against
  its budgets, the renderer (its loopback `/__site/health` with the site key: epoch, HTML cache; null when
  unreachable), platform DB connections, the
  jobs. The route inventory snapshot lists every merged route (reviewed: every non-public `/api/platform` route is
  `@PlatformApi()` + a grantable `@Can`).
- **S1 (ecms-site) as integrated.** One immutable snapshot of the published content, reloaded on an epoch change (15 s
  poll or the API's purge, `X-ECMS-Site-Key`); **the port opens only after the first load** (a restart is Caddy's
  retry, then its fallback page; `deploy/site-check.mjs` waits for it); `SITE_DATABASE_URL`'s own `options` are merged
  with `SITE_SESSION_OPTIONS` (ours last: the statement / lock / idle-in-transaction timeouts always apply); the unit
  runs with `NODE_ENV=production` (I1). **CSP:** `/signin` (not its find view) adds the center hosts to `form-action`
  (`https://*.<TENANT_BASE_DOMAIN>`; development `http://*.<base>:*`): its GET answers 302 to the center's
  `/admin/login`, and browsers enforce `form-action` on a form's redirects — found by the front-door e2e; every other
  page keeps the §1.6 policy exactly. `docs/SITE.md` is the operators' reference.
- **I1 (infra) as integrated.** Caddy split into `deploy/caddy/{common,api,files,spa,platform,center,wildcard-tls}.
  caddy` with the platform block's state switch (`import prod platform_spa` = Release 0, `platform_site` = M1.0;
  `deploy-caddy.sh` refuses M1.0 until ecms-site answers `/` 200 HTML); `/__site` never leaves Caddy (also as sent);
  the local front door `:4400` (`deploy/local-caddy/run.sh`); the ecms-site unit (`LoadCredential`, systemd ≥ 247,
  skipped when the release has no `dist/site/main.js`); `deploy.sh` ships `dist/site` + `deploy/site-check.mjs`, checks
  and rolls back both processes, refuses a media-storing release without an absolute, writable `FILES_DIR`.
  `site-check.mjs` imports `api/dist/cms/site-key.js` (`siteKeyFrom`, A2) and `api/dist/site-kit/site-key.js`
  (`deriveSiteKey`, S1): keep both names. Specs: `scripts/test/{caddy,deploy,front-door}.spec.ts` +
  `scripts/test/fixtures/**` (the real `caddy`: `CADDY_BIN`, `.tmp/caddy-bin/caddy` or PATH; the running door's contract with
  `FRONT_DOOR=http://ecms.localhost:4400`, `FRONT_DOOR_CENTER=<slug>.ecms.localhost`), and `ops.spec.ts`. Rollout order: `docs/OPS.md` §2.1.
- **W1 (the /admin console) as integrated.** The stand-ins are gone: `features/admin/admin-tid.ts` is `TID.admin`, the
  alert ack / health calls use `API.platform.opsAlertAck(id)` / `API.platform.health` typed `PlatformHealthDto`, a
  setting is saved as `PlatformSettingWrite`. `features/views.ts`: `FORM_OVERRIDES.tenant` → `admin/centers/
  center-detail.page`, `saas-plan` → `admin/plans/plan-edit.page` (`PlanEditPage`), `lead` → `admin/leads/lead.page`
  (`LeadPage`); `CREATE_ROUTES['saas-plan'] = '/plans/new'`; `features/platform-admin/` is deleted. **Console home per
  role** (`core/auth/landing.ts` `platformHome()`): the dashboard for every role (each holds `dashboard:read`) except
  the content role (`cms:edit` without `tenant:read`), which opens `/admin/content/pages`; used after sign-in, by the
  `''` route, by the shell's «/» and by a refused console page (`requirePlatformPerm`). The route-move e2e expects
  `/admin/dashboard` after the platform sign-in, then opens `/admin/m/tenant`. `PlatformHealthDto.odooHost` (A3:
  `ODOO_API_URL`'s host only — no scheme, path, user-info or key) shows in «التكاملات» and «الحالة». The login page
  (W3) names its textboxes through `engine/form/label-for.ts` `LabelFor`, like every console textfield.
- **W2 (the CMS editor) as integrated.** `cms-api.ts` / `image-prepare.ts` use `API.platform.cms.{postPreviewToken,
  postShareLink, youtubePoster}`, `CmsYoutubePosterRequest` and `CMS_MEDIA_UPLOAD_FIELDS`; the content screens' test
  ids moved into `TID.cms` (`nav`, `newPost`, `postRow`, `newRedirect`, `globalSave`, `globalPublish`, `secret`,
  `analyticsSave`, `createSystemPage`); the post editor's iframe preview (the draft as a page of `rich-text` sections)
  replaces the approximate one where the API serves it. `apps/web/proxy.conf.json` sends `/files` to ecms-site's dev
  port (3001; it serves `FILES_DIR` in development) so the editor's images show under `ng serve` (docs/SITE.md).
  **zod runs jitless in the SPA** (`apps/web/src/zod-jitless.ts`, main.ts's FIRST import): zod 4 probes
  `new Function('')` when it builds its first object schema; the SPA's CSP has no `'unsafe-eval'`, so the CMS and
  platform-settings screens logged a CSP violation (found by the front-door e2e). Keep it first in main.ts.
- **Registry (integration).** A many2one may display a COMPUTED field of its target (`registry/query/fields.ts`: a
  derived table keeps the computed SQL's own `t`; display, `ilike` filters, order and groups work): `saas-plan` is named
  by `nameAr` (its `rec` and the `planId` cells of `saas-plan-price` / `saas-subscription`), `tenant.subscriptionPlan`
  shows the plan's Arabic name, `cms-category` by `nameAr` (`rec` and `cms-post.categoryId`). `platform-audit`:
  `many.ar` «سجل العمليات» (the menu's word); `action` is a selection labelled with `PLATFORM_AUDIT_ACTION_OPTIONS`
  (W1's texts, moved into the registry; the audit dialog reads them) and **open** — `FieldDef.openOptions`: the
  options label the known values, any other stored value (the engine's `<model>.<action>` rows, later actions) is
  valid in a filter or a group and shows its code.
- **OTP SMS template.** `DEFAULT_PLATFORM_SETTINGS.otp.smsTemplate.ar` = «رمز التحقق في ECMS Pro: {{code}}. صالح لمدة
  5 دقائق، لا تشاركه مع أحد.» (68 characters with the code: one UCS-2 part; 0002's was two); migration 0003 above.
- **Dev tooling.** `scripts/dev/odoo-ecms.sh -d <db>` adds `--db-filter=^<db>$` (unless a filter is given): the conf's
  filter is `finance199`, which served another database's test requests.
- **Billing (pre-existing bug, fixed here).** A whole-center monthly run inserts its charges in statements of
  `INSERT_CHUNK` (1000) rows, in the same transaction: one INSERT of a big center passed PostgreSQL's 65 535 bind
  parameters ("bind message has N parameter formats but 0 parameters").
  `refund_sources` rows are written newest payment first (their id order is the draw order).

### Phase 1 finish (`saas-p1-finish`): the onboarding checklist and the owner's language
The two items Phase 1 left open (AI_PROGRESS.md §6n). Both additive; the integrator runs the new platform migration
with `deploy.sh` like any other.
- **The signup's language is the owner's.** Platform migration **`0004_signup_lang.sql`**: `signups.lang text NULL`
  + `signups_lang_chk` (ar | en | NULL; NOT VALID, then validated), NOWAIT lock preamble on `signups`, idempotent; it
  copies the `assisted_signup` lead's language onto signups still NULL (an assisted request already waiting keeps the
  visitor's language). Spec `test/platform/migration-0004.int.spec.ts` (from 0003, three runs, the copy, the CHECK);
  0003's spec counts the journal instead of a fixed 4. `SignupCompleteRequest.lang?` (shared; the API's
  `SignupCompleteSchema` takes `ar | en`): start stores the start request's `lang`, complete overwrites it when sent;
  `TenantsService.create()` option **`ownerLang`** → `tenants.settings.pendingOwner.lang` (`OwnerSeed.lang`) →
  `seedTenant()` writes the owner's `user_settings.lang`. Instant completion passes `body.lang ?? signups.lang`, assisted
  approval `signups.lang`; the assisted lead and the abandoned-signup lead use it too. **The center has no default
  language** (`center_settings` has none; the UI language is per user, and per origin before sign-in), so nothing else
  changes. The wizard sends `lang` with `complete` too; its handoff / sign-in links carry `&lang=` in the fragment
  (`withLoginPhone(url, phone, lang)`), which `takeHandoffFragment()` returns and the login page applies at once.
  Engine model `signup` gains the read-only `lang` field («اللغة»); the console's signup dialog shows «لغة المالك».
- **«ابدأ مركزك في خمس خطوات»** (SAAS-DESIGN §5.4 step 4; the copy deck's checklist). Shared **`onboarding.ts`**:
  `ONBOARDING_STEPS` (`logo`, `students`, `group`, `cards`, `attendance` — the deck's order), `OnboardingState
  {visible, hiddenBy: 'established' | 'dismissed' | 'complete' | null, steps: {key, done}[], groupId}`,
  `OnboardingFacts`, the pure `onboardingStateOf()`. `API.onboarding.{state (GET), dismiss (POST), cardsPrinted (POST,
  204)}`, `TID.onboarding.{card, step(key), dismiss}`. API **`modules/onboarding/`** (`OnboardingModule` in
  `AppModule`; center hosts): GET and dismiss are the **owner's only** (`users.is_owner`; 403 `owner_only`),
  `cards-printed` needs `student:read` (the cards page's «طباعة» posts it). Who gets it: `tenants.source = 'signup'`, or
  any center whose subscription is not `billing_mode = 'free'` (the founding centers, and a center without a
  subscription, are `established` — their database is never read). Each step is read from the center's data in one
  query: an uploaded logo (`center_settings.logo_url`), any student, any session, the cards printed once, any attendance
  mark (or a session marked taken); `groupId` = the active group with the most active members, else the newest. Kept
  in **`center_settings.extra.onboarding`** `{dismissedAt, dismissedBy, cardsPrintedAt, completedAt}` (no tenant
  migration; the center-settings PATCH never writes `extra`): `completedAt` is written the first time every step is
  seen done, so the card never comes back. Spec `test/onboarding/onboarding.int.spec.ts` (throw-away platform + center
  databases); `test/commerce/signup.int.spec.ts` asserts the language end to end (instant and assisted, ar and en) and
  the checklist over HTTP right after the handoff (the commerce harness mounts `OnboardingModule`). Web:
  `features/dashboard/onboarding-checklist.ts` (`OnboardingChecklist`, `onboardingLink()`), created by the home page
  with a dynamic `import()` + `NgComponentOutlet` only when the API says `visible` — **not `@defer`**, whose runtime
  adds ~6 kB to the initial bundle (measured); strings in the `dashboard` scope (`dashboard.onboarding.*`). The
  handoff lands on the owner's home page (`/`), where the card sits under the greeting.

### Odoo channel: `docs/ODOO-ECMS-API.md` v1 (p1-0's; read-only for O1 and A1)
- Frozen: transport and auth (JSON-RPC `POST {ODOO_API_URL}`, `publickey` + `Authorization: Bearer`), the validation
  order, the envelope `{code, status, error, message, data, environment, schema_version, replayed, dry_run}`, the error
  codes and how ECMS treats each, idempotency (same key + same params hash → stored reply `replayed: true`; same key +
  different hash → 409; `otp:<challengeId>:<send_count>`; the code never stored, hashed into storage or logged),
  environments and the dry run, and the full I/O of `ping` (incl. `portal_payment_enabled`, `otp:{installed, sms,
  whatsapp_ar, whatsapp_en}`) and `send_otp`. Phase 2 callnames and callbacks are a DRAFT (v1.1 at `p2-0`).
- Aligned with O1's addon doc (`mf_ecms_billing_api/doc/API.md`, its mirror). A JSON-RPC `error` on a write is IN DOUBT
  (unlike `lms-client.ts`): resend with the same key.

### Web
- `app.routes.ts` (p1-0 only): `signup` (W3; `signupHostGuard`: a center host gets a full page load to the platform's
  `/signup`), shell child `subscription` (W3/W4; `centerHostOnly`), `content` → `CONTENT_ROUTES`
  (`features/admin/content/content.routes.ts`, W2) and `''` → `ADMIN_ROUTES` (`features/admin/admin.routes.ts`, W1:
  `dashboard`, `settings/:section`, `centers/new`, `centers/:id` — W1 adds plans, leads/board, staff, audit, health
  there), both `platformHostOnly`. Guards: `core/context/host-guards.ts`. `AppContext.access()` (BootResponse.access).
- Shell: `<ecms-subscription-banner />` slot between the top bar and the page (`core/layout/subscription-banner.ts`,
  W3; renders nothing yet). Placeholder pages in `features/{signup,subscription,admin}/**`.
- **Phase 2 seam:** `subscription` is a child of the full Shell. The §4.3 minimal paywall shell for `billing_only` is
  **p2-0's** — resolved in p2-0 (see «Phase 2 (billing) — step 0», Web): a `billingOnlyAccess` route block with the
  minimal `PaywallShell`; `shell.ts` stays untouched.
- Engine form: `engine/form/bilingual-input.ts` (`widget: 'bilingual'`: Arabic and English side by side, stacked on
  phones; `validatorsFor()` = the API's check) is wired in `field.ts` / `field.html` and offered by the automatic form
  layout (`form-view.ts`); display mode shows both texts. Checked in the browser on a throw-away platform DB: create
  a plan, «هذا الحقل مطلوب» on an empty Arabic name, saved `{ar, en}`, stacked at 390 px.
  `plan-features` and `icon` pickers are W1's (until then those fields show read-only / as a text input).
- `angular.json`: global entries `{input: 'src/site/site.scss', bundleName: 'site', inject: false}` and
  `{input: 'src/site/site.js', …}`; `site.js` is plain JS with `// @ts-check` (`npx tsc -p apps/web/tsconfig.site.json`).
  **Spike result:** the production build writes **`browser/site.css` and `browser/site.js` without a hash** (not
  referenced by `index.html`); `site.css`'s fonts are `url("./media/rubik-<subset>-wght-normal-<HASH>.woff2")` — the
  same files the SPA uses, resolving from `/site.css` to `/media/…`. ecms-site hashes the two files at boot
  (`/site.css?v=<sha8>`).
- `proxy.conf.json`: `/__preview`, `/downloads/` → the API (the exact `/downloads` stays the SPA's redirect); `/files` →
  ecms-site's dev port 3001 (integration: the API never serves `/files`; ecms-site does in development).
- `shared/ui/provision-checklist.ts` (moved from features/platform-admin; brings the `platform` scope). i18n scopes
  `cms`, `signup`, `subscription` (a `title` only); admin strings extend `platform`.

### Checks added
`packages/shared/test/{commerce,platform-settings,site,reserved-slugs,platform-perms,exports}.spec.ts`,
`apps/api/test/core/{env,platform-tx.int}.spec.ts`, `apps/api/test/platform/{migration-0002.int,create-tenant-schema}.spec.ts`,
`scripts/test/arabic-lint.spec.ts` (all `ar.json` + `apps/api/src/cms/seed/**`; lenient; `ALLOW` list for kept words;
the short colloquial words مش، ده، دي، زي match only bare, so «لدي», «بزي», «ودي» pass),
`apps/api/test/engine/json-widgets.spec.ts`, `apps/web/src/app/shared/forms/bilingual.spec.ts`; p1-0b:
`site.spec.ts` (the §9.5.1 fields: old data, limits, variant / scalar hints) and `apps/api/test/site/site-kit-api.spec.ts`
(the seam; S1's from now on).

### Phase 1 file ownership (exclusive; everything else read-only)
| WP | Owns | Notes |
|---|---|---|
| **p1-0 lead** | `packages/shared/**`, `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, `package.json` files and the lockfile, `apps/api/src/app.module.ts`, `apps/api/src/config/env.ts`, `apps/api/src/core/tenancy/**`, `apps/api/src/registry/{scope,hooks}.ts`, `apps/api/src/platform/{ops-alerts,startup-checks,validation}.ts`, `apps/api/src/auth/boot.controller.ts`, `apps/web/src/app/app.routes.ts` (except R0's `/design` line), `apps/web/src/app/core/context/**`, `apps/web/angular.json`, `apps/web/proxy.conf.json`, `apps/web/tsconfig.site.json`, `docs/CONTRACTS.md`, `docs/ARABIC-STYLE.md`, **`docs/ODOO-ECMS-API.md`**, `scripts/dev/site-ro-{role,grants}.sql`, `apps/api/src/db/{platform-db,migrator}.ts`, `apps/api/src/registry/write/coerce.ts`, `apps/web/src/app/shared/forms/validators.ts`, the p1-0 tests listed above | Contract changes only through the lead. The review round also changed `tls-ask.controller.ts` (A1's) by one line (`concurrency: 1`) before A1 branched. |
| **R0 release 0** (running in parallel) | `apps/web/src/app/app.config.ts`, the `/design` route line of `app.routes.ts`, `deploy/**` (incl. `deploy/api.env.example`), `scripts/deploy*.sh` | Merged (int a90dd65); then I1 inherits `deploy/**`. The p1-0 keys of `deploy/api.env.example` were added by the lead in p1-0b (commented placeholders), before I1 takes it. **Spike 2** (§9: base `/admin` with lazy chunks, transloco, `/print` `window.open`, notification links) is R0's: its route-move e2e (`saas-r0` 82dac62) covers chunks, i18n and API calls; `/print` and the notification links are asserted again by Q1's `links-regression`. |
| **I1 infra** | `deploy/**` (after R0), `scripts/{release,deploy,deploy-caddy}.sh`, `deploy/local-caddy/**`, `deploy/systemd/ecms-site.service`, `deploy/site-check.mjs`, `docs/OPS.md`, `scripts/test/{caddy,deploy,front-door}.spec.ts`, `scripts/test/fixtures/**` | `api.env.example` already lists the new env keys (p1-0b): uncomment what production sets (`FILES_DIR=/var/lib/ecms/files` at least); ship `dist/site/main.js`; the ecms_site_ro DBA step + grant re-apply (`scripts/dev/site-ro-grants.sql`, never `site-ro-role.sql`) in the runbook. **Spike 3** (§9): the VPS Caddy version supports `log_skip`, `handle_errors` and `not path */` (read-only SSH). |
| **A1 commerce core** | `apps/api/src/commerce/**` (incl. `commerce.module.ts`), `apps/api/src/platform/{tenants.service,tls-ask.controller,platform.module}.ts`, `apps/api/src/cli/odoo-credentials.ts`, `apps/api/test/commerce/**`, `apps/api/test/fakes/fake-odoo-server.ts` | Hooks of `saas-plan`, `saas-plan-price`, `lead`, `lead-activity`, `signup` live in commerce/** (the plan hooks re-check `name` / `tagline` / `features` with `registry/json-widgets.ts`). `platform.module.ts` is A1's for the DI wiring between TenantsService and the subscription service. The Odoo client and the fake follow `docs/ODOO-ECMS-API.md` v1 (read-only). Also **`docs/SALES.md`** (a §9 step-0 doc, moved to A1 by the review: how signups, leads, plans, trials and founding centers are operated). **Stage 2 (p1-0b):** the subscription overrides `POST /api/platform/subscriptions/:tenantId/*`, signup approve / reject and the Odoo integration endpoints (ping, test-otp), in commerce/** (below). |
| **A2 CMS and media** | `apps/api/src/cms/**` (incl. `cms.module.ts`, except `cms/seed/**`), `apps/api/src/core/media/**`, `apps/api/src/site-preview/**`, `apps/api/src/core/http/request-log.ts` (redaction), `apps/api/test/{cms,media}/**` | Hooks of `cms-post`, `cms-category`, `cms-redirect`; renders the preview ONLY through the site-kit seam `site-kit/api.ts` `renderPreviewDocument()` (read-only for A2; nothing else from site-kit). The `cms-redirect` hook stores `fromPath` as `cmsRedirectFrom()` returns it (no query, no trailing slash; null → 422), refuses a `toPath` that `isSafeRedirectTo()` rejects (javascript:, protocol-relative, http:) and any code but 301 / 302; the post / category hooks re-check their bilingual JSON (`registry/json-widgets.ts`). |
| **A3 platform auth and admin API** | `apps/api/src/auth/accounts.ts`, `apps/api/src/auth/decorators.ts` (additions), `apps/api/src/platform/{staff,dashboard,admin-actions,settings}/**`, `apps/api/src/platform/console.module.ts` (registrations), `@Can`/`@PlatformApi` on platform controllers (A1 decorates its own, below), `apps/api/test/auth/route-inventory.spec.ts`, `apps/api/test/platform-admin/**` | `API.platform.staff.{create, resetPassword}` (`PlatformStaff*` DTOs: the one-time password, shown once) live in platform/staff/**; the engine model `platform-admin` has create off. `API.platform.dashboard` / `badges` answer `PlatformDashboardDto` / `PlatformBadges`. **Stage 2 (p1-0b):** also the platform settings and secrets endpoints (`apps/api/src/platform/settings/**`), roles and the route inventory; the subscription overrides moved to A1 (below). |
| **S1 renderer and site-kit** | `apps/api/src/site-kit/**` (incl. the seam `api.ts`, created by p1-0b), `apps/api/src/site/**` (incl. `main.ts`, `server.ts`), `apps/web/src/site/**`, `apps/api/test/site/**` (incl. p1-0b's `site-kit-api.spec.ts`), `scripts/site-shots.mjs` | Keeps the seam's names and signatures (see «site-kit seam»). Renders `/signin`, incl. its find-center view `/signin?find=1`, whose `site.js` calls A1's find-center API. `apps/api/tsconfig.site.json` is S1's to extend. Also **`docs/SITE.md`** (a §9 step-0 doc, moved to S1 by the review: the renderer, its caching, purge and preview, for operators). |
| **C1 content and design** | `apps/api/src/cms/seed/**`, `apps/api/src/cli/migrate.ts` (the cms-seed call), the `docs/DESIGN.md` addendum, `docs/design/mock/**`, **`docs/design/copy/**`** (the copy deck), `docs/PRIVACY.md` | C1 delivered the addendum (§9 «Signal Pro»), the M1.1 mock, the copy deck and PRIVACY.md (int a90dd65; **M1.1 approval pending**). The seed is the follow-up **C1b** (same row): typed `SiteSection[]` modules per page in `cms/seed/**`, each checked with `parseSection` / `missingRequired` within the catalog's caps, `cms_posts` rows from the help and blog front matter, and the `cli/migrate.ts` call. Once C1b lands the seed is the source of truth and the deck is checked against it. The seed is checked by the Arabic lint. |
| **W1 admin console** | `apps/web/src/app/core/auth/**`, `core/layout/{menu,sidebar,topbar,shell}.ts`, `features/platform-admin/**` → `features/admin/**` (incl. `admin.routes.ts`, `admin-placeholder.ts`, dashboard, settings, centers, plans, subscriptions, leads, signups, staff, audit, health) except `features/admin/content/**`, `public/i18n/platform/**`, core `public/i18n/{ar,en}.json` (nav and console keys), **`apps/web/src/app/engine/form/**` and `public/i18n/engine/**`** (adds the `plan-features` and `icon` json widgets beside p1-0's `bilingual-input.ts`; check values with `registry/json-widgets.ts`) | **Not** `features/auth/login.page.*` (W3). Replaces the plan choice in create-center / center-detail (founding or standard trial). **Stage 2 (p1-0b):** the OTP budgets + SMS template screen (`/admin/settings/otp`, `platform_settings.otp`, through A3's settings endpoints). |
| **W2 CMS editor** | `apps/web/src/app/shared/site-editor/**`, `features/admin/content/**` (incl. `content.routes.ts`), `public/i18n/cms/**` | Every CMS screen, incl. the signup texts editor (`/admin/content/signup-texts`, `cms_globals.signup_texts`). The inspector honours `BlockField.variants` / `scalar` (p1-0b). |
| **W3 signup and center trial UX** | `features/signup/**`, `features/subscription/**`, `core/layout/subscription-banner.ts`, `features/settings/center/subscription.section.ts` (a link only), `features/settings/center-settings.page.ts` (section registry), `features/auth/login.page.*` (handoff fragment + `replaceState`, phone prefill), `core/http/public-link.ts`, `public/i18n/{signup,subscription}/**` | |
| **O1 Odoo channel** (Odoo repo) | `mf_ecms_billing_api/**` (incl. its `doc/API.md`, the mirror of `docs/ODOO-ECMS-API.md`), `mf_ecms_billing_otp/**`, their tests | `docs/ODOO-ECMS-API.md` is read-only for O1 (a difference goes to the lead). **Spike 4** (§9): `send_otp` through `_get_otp_*` works without `mf_lms_messages`. |
| **Q1 QA** | `e2e/{marketing,signup,find-center,admin-console,admin-cms,route-move,links-regression,site-internal}.spec.ts`, `e2e/helpers/**`, the :4400 Playwright project, `scripts/test/{lighthouse,axe,visual}.mjs` | |

Overlaps resolved here: `app.routes.ts` and `app.module.ts` stay p1-0's — every WP mounts through a seam it owns
(`ADMIN_ROUTES`, `CONTENT_ROUTES`, the placeholder pages; `CommerceModule`, `CmsModule`, `MediaModule`,
`SitePreviewModule`, `PlatformConsoleModule`); `platform.module.ts` is A1's (DI with the subscription service), A3
registers in `console.module.ts`; registry hooks live with the WP that owns the behaviour (above); `shell.ts` is W1's
in Phase 1 (Phase 2 never touches it: the paywall is the separate `paywall-shell.ts`, B2's); core `ar.json` / `en.json` are W1's (W3 uses its own
scopes; `notif.k.subscription.*` are written).

**Stage 2 ownership decisions (p1-0b; they override `docs/SAAS-DESIGN.md` §9's WP table where it differs):**
- **A1** owns the subscription overrides `POST /api/platform/subscriptions/:tenantId/{extend-trial, exempt,
  set-founding, set-plan, force-state, note}` (`API.platform.subscriptions.action`), signup approve / reject
  (`API.platform.signups.action`) and the Odoo integration endpoints `POST /api/platform/integrations/odoo/{ping,
  test-otp}`, all in `commerce/**`, registered in `CommerceModule`. A1 puts `@PlatformApi()` + `@Can(<perm>)` on these
  controllers itself (`subscription:override` / `subscription:extend_trial`, `signup:approve`, `integrations:test`);
  A3's route inventory lists and checks them.
- **A3** owns the platform settings and secrets endpoints (`GET|PUT /api/platform/settings/:key`, `GET
  /api/platform/secrets`, `PUT /api/platform/secrets/:key`; `apps/api/src/platform/settings/**`), staff, the dashboard,
  badges, roles → permissions and the route inventory. `platform/admin-actions/**` keeps any other console action.
- **W1** owns the OTP budgets + SMS template settings screen (`platform_settings.otp`).
- **W2** owns the signup texts editor (`cms_globals.signup_texts`) and every CMS screen.
- **S1** renders `/signin`, including the find-center view `/signin?find=1`; its `site.js` calls A1's find-center API
  (`API.saas.findCenter.{start, verify}`).

## Phase 2 (billing) — step 0 `p2-0` contracts

Source of truth: `docs/SAAS-DESIGN.md` §2.2 (tables), §3 (Odoo integration), §4 (lifecycle, safety rules, the gate by
access mode, renewals, reminders, overrides), §9 Phase 2; the wire contract **`docs/ODOO-ECMS-API.md` v1.1** (frozen at
p2-0; the Odoo side — `mf_ecms_billing_api` + `mf_ecms_billing_otp`, 161 tests, its `doc/API.md` v1.1 — is built and
read-only). Everything below exists on branch **`saas-p2-0`** (from int e308bca = production 75057d0), compiles and is
covered by tests. Work packages build behind it and change ONLY their own files (table at the end); a needed change to
a p2-0 file goes to the lead with the exact diff in the WP's final report. The naming rule holds: `Saas*` / `SAAS_*` /
`saas-*` for ECMS things, `Odoo*` / `ODOO_*` for the wire — never bare `billing*` / `invoice*` / `payment*` / `plans`.

### Odoo channel: `docs/ODOO-ECMS-API.md` v1.1
- §1–§9 (v1) unchanged except the paragraphs marked «v1.1»: the §4 messages and the 15 Phase 2 codes with their exact
  triggers and how ECMS treats each (`ODOO_ERROR_ACTIONS`); the §5 natural keys (create_invoice: client + environment +
  customer + price; upsert_customer `ecms_ref`; upsert_product company + code; the invoice writers serialized), calls
  that act outside Odoo commit at once, replays of a redacted reply; the §6 dry run and the environment switch; the §7
  conventions (lowercase uuid refs, 2-decimal money, the `en_US` context); §8 `billingReady` (D4).
- §10 every Phase 2 callname with its request / response, validation messages and dry-run fixture; §11 the callbacks
  (five event types, HMAC key = the secret's TEXT, the worked example, at-least-once delivery, retries) and the ECMS
  receiver's contract; §12 the pay page (routes, headers, states, the anchored and re-checked return URL, the provider
  guard, the portal fallback); §13 the fake; §14 the decisions and what was folded in; §15 ECMS op keys, storage, apply
  rules, error actions.
- **Decisions:** **D1** `schema_version` stays `"1.0"` (a Phase 2 Odoo is detected by `get_config`); **D2** `501
  not_implemented` is not emitted by v1.1 but still handled (billing off, readiness item `billing_addon`); **D3** the
  callback URL is per Odoo API client (production: `https://ecms.tadreb.live/api/public/billing/odoo-events`); **D4**
  (the addon's proposal, adopted) `odooBillingReady()` in **production** also needs ≥ 1 provider and every
  `ping.providers[].state === 'enabled'` (`cli/odoo-credentials.ts` passes them); **D5** op keys carry the environment.

### Shared (`@ecms/shared`; read-only for every WP)
- **`saas-billing.ts`** (new, plain TS — no zod, so SPA chunks stay schema-free; the API's zod wire schemas are typed
  against it):
  - ECMS vocabulary: `SAAS_INVOICE_STATES` (pending, open, paid, cancelled, credited, failed) + `SAAS_INVOICE_OPEN_STATES`
    / `SAAS_INVOICE_VOID_STATES`, `SAAS_INVOICE_KINDS` (initial, renewal, reactivation, manual),
    `SAAS_INVOICE_CANCEL_REASONS` (lock, plan_change, env_switch, admin, owner, odoo), `SAAS_PAYMENT_METHODS` (Odoo's
    order: card, pay_at_fawry, wallet, myfawry, bank, manual, other), `saasInvoiceNumber()` (`SUB-<year>-<6 digits>`),
    `SAAS_INVOICE_REF_RE` / `isSaasInvoiceRef()`, `saasEcmsRef()` / `parseSaasEcmsRef()`
    (`ecms:<instance>:<env>:<tenantId>`), `SAAS_ODOO_PRODUCT_CODE_RE` / `saasDefaultOdooProductCode()` (`ECMS-STD-M|Y`),
    `SAAS_BILLING_OP_KINDS` / `SAAS_BILLING_WRITE_OPS` / `SAAS_BILLING_OP_STATES`, **`saasBillingOpKey(env, kind,
    subject, part)`** (`ecms-<env>-<kind>-<subject>-<part>`, ≤ 128, throws otherwise), `SAAS_BILLING_EVENT_SOURCES`,
    `SAAS_RECONCILE_STATUSES` / `SAAS_RECONCILE_MISMATCHES`, `SAAS_BILLING_LIMITS` (lease 180 s, 2 in flight, 10 s tick,
    5-minute polling, 60 s pulls for 2 h after a pay click, 03:00 reconciliation over 35 days, page sizes, 8 attempts,
    10 s refresh floor).
  - The wire (snake_case, exactly the JSON): `ODOO_PHASE2_CALLS`, `ODOO_BILLING_WRITE_CALLS`, `ODOO_MOVE_STATES`,
    `ODOO_PAYMENT_STATES` (+ `blocked`), `ODOO_PAID_PAYMENT_STATES` (paid, in_payment), `ODOO_EVENT_TYPES`,
    `ODOO_CALLBACK_HEADERS`, `ODOO_SIGNATURE_PREFIX`, `ODOO_CALLBACK_SKEW_SEC` (300), `ODOO_CALLBACK_RETRY_SEC`,
    `ODOO_PAY_PATHS`, `ODOO_BILLING_ERRORS` (the 15), `ODOO_ERROR_ACTIONS` + `odooErrorAction()` (pause | retry | pull |
    fail | unavailable; an unknown code fails), `OdooGetConfigData`, `OdooUpsertCustomerRequest/Data`,
    `OdooUpsertProductRequest/Data`, `OdooCreateInvoiceRequest/Data`, `OdooInvoiceRefRequest`, `OdooInvoice` (+
    `OdooInvoicePayment`, `OdooPendingTransaction`, `OdooCreditNoteRef`), `OdooGetInvoicesRequest/Data`,
    `OdooListEventsRequest/Data` + `OdooEvent`, `OdooRefreshPayLinkData`, `OdooCancelPendingReferenceRequest/Data`,
    `OdooCancelInvoiceRequest` + the two-shape `OdooCancelInvoiceData`, `OdooCreditInvoiceRequest/Data`,
    `OdooSendNotificationRequest/Data`, `OdooCallbackBody`; **`saasInvoiceStateFromOdoo()`** — the ONE mapping of a
    pulled invoice (paid / in_payment → paid; cancel → cancelled; reversed → credited; else open).
  - Center endpoints' DTOs: `SaasBillingAddress`, `SaasBillingDetailsRequest` / `SaasBillingDetails`,
    `SaasPendingReference`, `SaasInvoiceDto` (`ref` = the uuid; never the pay link; `pdfUrl` for the owner),
    `SAAS_CHECKOUT_BLOCKS`, `SaasCenterBillingView` (checkout availability + prices + `periodStart`, details, the open
    invoice, invoices, pay methods), `SaasCheckoutRequest/Response`, `SaasPayResponse`, `SaasInvoiceRefreshResponse`,
    `SaasCancelReferenceResponse`, `SaasCancelSubscriptionRequest`.
  - Console DTOs: `SaasInvoiceAdminDto` (engine `id`, tenant, Odoo fields, `odooUrl`, never a link with a token),
    `SaasPaymentDto`, `SaasBillingEventDto`, `SaasBillingOpDto`, `SaasInvoiceAdminDetail`, `SAAS_ADMIN_INVOICE_ACTIONS`
    + `SaasAdminInvoiceActionRequest/Response`, `SaasAdminIssueInvoiceRequest`, `SaasRevenueReport` (+ row),
    `SAAS_AGING_BUCKETS` + `SaasAgingReport`, `SaasReconciliationReport` (+ `cleanDays` for the shadow → on gate),
    `SAAS_READINESS_KEYS` + `SaasBillingReadiness`; `SAAS_BILLING_ERROR_CODES`.
- **`commerce.ts`:** `odooBillingReady()` takes `environment` and `providers` too (D4); `OdooPingResult.billingReady`
  documents it.
- **`routes.ts`:** `API.saas.subscriptionBilling.{view (GET /api/subscription/billing), details (PUT
  /api/subscription/billing-details), checkout (POST), pay(ref), refresh(ref), cancelReference(ref) (POST
  /api/subscription/invoices/:ref/{pay,refresh,cancel-reference}), cancel (POST /api/subscription/cancel)}` — `ref` is
  the invoice's uuid; `API.saas.odooEvents` (documented: any host, raw body, HMAC, 204); `API.platform.billing.{invoice(id),
  invoiceAction(id, resync|cancel|credit|refresh-link|cancel-reference), issue(tenantId), revenue, aging,
  reconciliation, readiness}` — `id` is the ENGINE id; `API.auth.totp.{status, setup, confirm, disable,
  recoveryCodes}`.
- **TOTP (A4):** `LoginRequest.totp?` (api.ts); `platform-console.ts` `PlatformTotpStatus`, `PlatformTotpSetupResponse`,
  `PlatformTotpConfirmRequest`, `PlatformTotpRecoveryCodes`, `PlatformTotpDisableRequest` (also the body of the
  owner's reset of their OWN account), `PLATFORM_TOTP_ERROR_CODES` (`totp_required` / `totp_invalid` 401 at sign-in,
  `totp_not_pending` 409 — nothing pending to confirm, or TOTP not on —, `totp_already_enabled` 409,
  `totp_platform_only` 403, **`totp_mandatory` 403** — the disable refusal for a required role while billing is live).
  The DB columns exist since 0002 (`platform_admins.totp_sealed`, `totp_enabled`, `recovery_hashes`). Integration
  (`saas-p2-int`) added A4's proposals: `API.platform.staff.resetTotp(id)` (POST, 204; another member: no body),
  `TID.admin.staffTotpReset(id)`, and the audit labels `staff.totp_reset`, `auth.totp_enabled / _disabled /
  _recovery_regenerated / _recovery_used / _failed` (with the console's `billing.invoice.*`) in
  `PLATFORM_AUDIT_ACTION_OPTIONS`.
- **`notifications.ts`:** the ten `subscription.*` kinds were already there (trial_ending, trial_ended, past_due,
  read_only, locked, reactivated, invoice_issued, payment_due, reference_issued, paid); p2-0 adds
  **`subscription.cancelled`** (`endsAt`: read-only for the export) with its core i18n texts (ar / en) and documents
  which §4.5 reminder sends which kind.
- **`platform-perms.ts`:** `PLATFORM_SPECIAL_PERMS['saas-invoice:manage']` (the console invoice actions and `issue`;
  `saas-invoice:*` of accounting and the owner's `*` include it); support also reads `saas-invoice` / `saas-payment`
  (the center panel's invoices; no actions). `platform_settings.billing` (`{enabled, testTenantIds}`) and
  `enforcement` were already p1-0's — unchanged.
- **Registry (`registry/platform.ts`):** read-only engine models **`saas-invoice`** («فواتير الاشتراكات», table
  `saasInvoices`, rec `number`; filters open / paid / void / mismatch / production) and **`saas-payment`** («مدفوعات
  الاشتراكات», table `saasPayments`), with `SAAS_INVOICE_STATE_OPTIONS` (coloured: a signal), `SAAS_INVOICE_KIND_OPTIONS`,
  `SAAS_INVOICE_CANCEL_REASON_OPTIONS`, `SAAS_PAYMENT_METHOD_OPTIONS`, `ODOO_ENVIRONMENT_OPTIONS` (plain chips). Neither
  model declares a pay / PDF link or the pending reference.
- **`testids.ts`:** `TID.login.{totp, totpSubmit}`; `TID.subscription.{period(p), checkout, testEnvironment, details,
  detailsField(k), detailsSave, openInvoice, pay, refresh, confirming, reference, referenceCancel, invoices,
  invoiceRow(ref), invoicePdf(ref), cancel, cancelConfirm, keep, paywall, paywallLogout}`; `TID.admin.{billingNav(k),
  invoiceAction(a), invoiceReason, invoiceAmount, invoiceSubmit, invoiceOdoo, issueInvoice, centerInvoices, revenue,
  aging, reconciliation, readiness, readinessItem(k), totpSetup, totpCode, totpConfirm, totpRecovery, totpDisable}`.
- Tests: `packages/shared/test/saas-billing.spec.ts` (mapping, op keys, refs, numbers, the error table, D4, registry /
  routes mirror the lists), `platform-perms.spec.ts` (Phase 2 rows), `registry-colors.spec.ts` (`reconcileStatus`).

### Database: platform migration `0005_odoo_billing.sql` + `db/platform.schema.ts`
- The design's planned `0003_odoo_billing` ships as **0005** (0003 = OTP SMS template, 0004 = `signups.lang`); Phase 3's
  site publications take **0007** (0006 = the Q1 hotfix `0006_help_placeholders`, data only). Generated by drizzle-kit, then hand-edited: idempotent (IF NOT EXISTS, constraints
  checked first, the cursor row ON CONFLICT DO NOTHING), expand-only (new tables only), a NOWAIT preamble taking
  `tenants`, `subscriptions`, `plans`, `plan_prices` together in SHARE ROW EXCLUSIVE (the new foreign keys reference
  them; reads never wait), retried 60 s.
- Tables (TS exports `saas*`): **`billing_customers`** (`saasBillingCustomers`; PK `(tenant_id, environment)`,
  `ecms_ref` UNIQUE, `legal_name`, `legal_name_en`, `tax_id`, `national_id`, `email`, `phone_e164`, `address` jsonb,
  `lang`, `sync_hash`, `synced_at`, `sync_error`, `updated_by`), **`billing_invoices`** (`saasInvoices`; **integer
  `id`** for the engine + **`ref uuid` UNIQUE** = Odoo's `ecms_invoice_ref` — the engine needs integer ids, the same
  deviation as `signups.id` / `public_id`; `number` UNIQUE from `billing_invoice_no_seq`; tenant / subscription / plan /
  price FKs; `kind`, `period`, `period_start/end` fixed at issue, `expected_gross`, `currency`, `state`,
  `cancel_reason`, `environment`, `invoice_date`, `due_date`, the Odoo mirror `odoo_move_id`, `odoo_name`,
  `odoo_state`, `odoo_payment_state`, `amount_total/untaxed/tax/residual`, `overpaid_amount`, the secret-bearing
  `pay_url` / `pdf_url`, `pending_reference` jsonb (the wire's `{method, reference, expires_at}`), `offered_at`,
  `pay_clicked_at`, `paid_at`, `last_pulled_at`, `reconcile_status`, `created_by`), **`billing_payments`**
  (`saasPayments`; UNIQUE `(invoice_id, odoo_payment_ref)` — one Odoo payment may settle two invoices, so not the
  design's global UNIQUE; `payment_date` is a date), **`billing_ops`** (`saasBillingOps`; `op_key` UNIQUE ≤ 128 =
  Odoo's idempotency key, `environment`, `subject_ref`, `tenant_id`, `invoice_id`, `params` = the exact data sent,
  `state`, `attempts`, `next_attempt_at`, `lease_until`, `lock_token`, `last_error`, `result`; at most ONE pending
  `pull_invoice` per (environment, subject)), **`billing_events`** (`saasBillingEvents`; `event_id` UNIQUE (NULL for
  return / reconcile / admin), `source`, `type`, `environment`, `invoice_ref`, `occurred_at`, `received_at`,
  `signature_ok`, `processed_at`, `outcome`), **`billing_calls`** (`saasBillingCalls`; the call log: never a phone, a
  code, params or a pay link), **`billing_cursor`** (`saasBillingCursor`; singleton `id = 1` written with `environment`
  NULL = billing never ran; `list_events_cursor`, last ping / poll / callback / reconciliation).
- **Money invariants** (R1's anchors): partial unique **`(environment, subscription_id, period_start) WHERE state NOT IN
  ('cancelled','credited','failed')`** and **`(environment, subscription_id) WHERE state IN ('pending','open')`**; CHECKs
  `period_end >= period_start`, `due_date >= invoice_date`, `expected_gross > 0`, `currency = 'EGP'`; one move per
  invoice (`(environment, odoo_move_id) WHERE odoo_move_id > 0`); the FKs.
- **Grants:** `ecms_site_ro` gets NOTHING: a guarded block REVOKEs everything on the seven tables and the sequence from it
  (even after a stray GRANT). Spec **`apps/api/test/platform/migration-0005.int.spec.ts`**: from 0004 with centers, run
  three times (a written cursor survives), a later migrate is a no-op, the invariants, uniques and checks, the renderer
  role, the NOWAIT preamble waits for a writer on `tenants` without blocking readers.

### API wiring
- **`main.ts`:** `NestFactory.create(AppModule, {…, rawBody: true})` — configureApp's JSON parser inherits it, so
  `req.rawBody` holds the exact bytes. There is no shared test app factory: **every HTTP spec of a raw-body route passes
  `{ rawBody: true }` to `createNestApplication()` itself** (`test/billing-saas/odoo-events-seam.int.spec.ts` shows how).
- **`core/tenancy/host.ts`:** `isPublicPath()` gains `/api/public/billing/odoo-events` (kind `public` on every host,
  `127.0.0.1:<port>` included; no tenant lookup).
- **`commerce/billing/`** (new; B1's): `billing.module.ts` **`SaasBillingModule`**, registered in AppModule (B1
  registers everything of commerce/billing there and imports what it needs — never edits commerce.module.ts or
  app.module.ts); `odoo-events.controller.ts` — the skeleton `POST /api/public/billing/odoo-events`, `@AnyHost()
  @Public()`, `@HttpCode(204)`, answering `501 not_implemented` with `details.received` = the raw body's length until B1
  replaces the BODY (path, decorators and `req.rawBody` stay); **`contracts.ts`** (the lead's, read-only for B1 / B3) —
  the seams between them, provided under DI tokens:
  - `SUBSCRIPTION_PAYMENT_SINK` → **`SubscriptionPaymentSink`** (B3 implements): `onInvoicePaid(PaidInvoiceFacts, tx)`
    — called exactly once per paid invoice inside B1's transaction right after `UPDATE … WHERE state = 'open'`; B3 locks
    the subscription, applies `nextSubscriptionState(…, 'paid')`, `greatest()` on the period end, events, and after
    commit `tenants.access` + invalidate + purge + the notification — and `onInvoiceVoided(VoidedInvoiceFacts, tx)`.
  - `SAAS_INVOICE_ISSUER` → **`SaasInvoiceIssuer`** (B1 implements): `issue(IssueInvoiceRequest, tx)` →
    `IssueInvoiceResult` (`exists` / `free_plan` / `not_test_tenant` / `billing_disabled` / `no_price`),
    `void(invoiceId, reason, actor, tx)` → `queued | already_void | paid | payment_pending`,
    `queueNotification(QueueNotificationRequest, tx)` (Phase 2b; false = in-app only).
  - Module direction: `SaasBillingModule` imports `CommerceModule` (B3's sink is exported from there); B3 resolves the
    issuer lazily with `ModuleRef.get(SAAS_INVOICE_ISSUER, { strict: false })` — CommerceModule never imports
    SaasBillingModule (no cycle).
- **`auth/decorators.ts`:** **`@ReadOnlySafe()`**, **`@AllowReadOnly()`**, **`@BillingAccess()`** — ONE metadata key
  `ACCESS_TAG = 'ecms:access'` with the value `read` | `read_only` | `billing` (`AccessTag`; the handler's tag
  overrides the controller's; the route inventory prints `access="…"`). No guard yet. The matrix B2 enforces (center
  hosts, authenticated requests only; platform and `@Public()` routes are never gated; an admin suspension keeps 423):

  | access | untagged GET | untagged write | `@ReadOnlySafe` | `@AllowReadOnly` | `@BillingAccess` |
  |---|---|---|---|---|---|
  | full | ✓ | ✓ | ✓ | ✓ | ✓ |
  | read_only | ✓ | 402 `subscription_read_only` | ✓ | ✓ | ✓ |
  | billing_only | 402 `subscription_billing_only` | 402 | 402 | 402 | ✓ for the owner (`users.is_owner`); 402 for anyone else |

  A non-owner of a `billing_only` center still signs in (login is public) and lands on the paywall page, which shows
  «انتهى اشتراك المركز. تواصل مع مالك المركز.»; every other call answers 402. Already tagged by p2-0 (so A4, B3 and B2
  never share lines): `GET /api/auth/me` and `GET /api/subscription` `@BillingAccess()`, `POST
  /api/auth/change-password` `@AllowReadOnly()`.
- **The fake Odoo** (`apps/api/test/fakes/fake-odoo-server.ts`, p2-0 then B1): every v1.1 callname, the dry run, the
  v1.1 messages, the natural keys and idempotency, VAT-included totals, the cancel / credit rules, events with an opaque
  `list_events` cursor, signed callbacks (`signOdooCallback()` = the worked example, `odooCallbackBody()`), `settle()`
  for in-process specs, and the control endpoints of `docs/ODOO-ECMS-API.md` §13 (`/__pay` incl. `inPayment` /
  `settle`, `/__pending` incl. `refuse`, `/__cancel`, `/__credit`, `/__invoices`, `/__events`, `/__notifications`,
  `/__callbacks` + `/flush`, `/__env` with `callbackUrl`, `callbackSecret`, `providers`, `paymentMethods`,
  `portalFallback`, `returnUrlPattern` (default accepts `ecms.tadreb.live` and `ecms.localhost` with a port),
  `templates`, `amountDrift`, `hashLocked`, `foreignRefs`, `phase2`; faults `in_progress`, `not_sent`). Spec
  `test/fakes/fake-odoo-server.spec.ts` (19 cases).
- **`platform/ops-alerts.ts`** `OPS_ALERT_KINDS` gains the billing kinds B1 raises: `billing_paused`,
  `billing_amount_mismatch`, `billing_overpaid`, `billing_refund_manual`, `billing_callback_forged`, `billing_reconcile`
  (subject `<SaasReconcileMismatch>:<invoice number>`), `billing_env_switch`, `billing_op_dead`, `billing_invoice_failed`.
- Specs added: `test/billing-saas/odoo-events-seam.int.spec.ts` (any host — `127.0.0.1:<port>`, the platform host, an
  unknown center host — no token, the exact raw bytes), `test/auth/access-tags.spec.ts`, `test/core/host.spec.ts`.

### Web
- **Paywall seam (decision): a route-level minimal shell, not a `shell.ts` change.** `app.routes.ts` gains, right after
  the public pages (`login`, `download(s)`, `signup`, `r/:token`, `s/:token`) and before every signed-in page (the print
  routes moved below it, then `pos`, `kiosk`, the full Shell), a block `{ path: '', canMatch: [billingOnlyAccess],
  canActivate: [authGuard], loadComponent: PaywallShell, children: [subscription → SubscriptionPage, '**' →
  subscription] }`. **`billingOnlyAccess`** (`core/context/host-guards.ts`) = a center whose boot says `access ===
  'billing_only'`. **`core/layout/paywall-shell.ts`** (`PaywallShell`, B2's from now on): the center's logo and name,
  a local language switch, sign-out, the outlet — no side menu or top bar, so no SSE stream, badge polling or LMS
  status calls (no 402 burst). Full and read_only centers keep `subscription` inside the full Shell, which Phase 2 never
  touches. A payment that lifts the lock reloads the boot (`AppContext.load()`) and navigates (W4 / B2). Spec
  `core/context/host-guards.spec.ts` (the guard, the block's position and children).
- Why not B2 owning `shell.ts`: the full Shell's constructor and its children start the stream, badges and LMS status;
  a separate route-level shell keeps billing_only free of them by construction, keeps W1's file closed, and lets W4's ONE
  SubscriptionPage serve both shells.

### Phase 2 work-package ownership (exclusive; everything else read-only)
| WP | Owns | Notes |
|---|---|---|
| **p2-0 lead** | `packages/shared/**`, `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, `package.json` files + lockfile, `apps/api/src/app.module.ts`, `apps/api/src/main.ts`, `apps/api/src/core/tenancy/**`, `apps/api/src/auth/decorators.ts`, `apps/api/src/commerce/billing/contracts.ts`, `apps/web/src/app/app.routes.ts`, `apps/web/src/app/core/context/**`, `docs/CONTRACTS.md`, `docs/ODOO-ECMS-API.md`, `docs/SAAS-DESIGN.md`, the p2-0 specs above | Contract changes only through the lead. |
| **B1 API billing** | `apps/api/src/commerce/billing/**` except `contracts.ts` (incl. `billing.module.ts`, the BODY of `odoo-events.controller.ts`, and new: worker, checkout, apply, env-switch, poll, reconcile, readiness, reports, the center billing controller for `API.saas.subscriptionBilling.*` **except `cancel`**, the console controller for `API.platform.billing.*`, the `SAAS_INVOICE_ISSUER` provider, retention of the billing tables), `apps/api/src/commerce/odoo/**` (the Phase 2 calls + zod wire schemas typed against `saas-billing.ts`, `ODOO_CALLS`, `OdooService` incl. `billingReady()` reading `billing_cursor` / the last ping, the callback secret in `credentials.ts`), `apps/api/src/cli/{odoo-credentials,lms-reseal}.ts` (`--platform`), the billing KPIs of `apps/api/src/commerce/metrics/**` (collected, outstanding), the `billing` key's write rule in `apps/api/src/platform/settings/**` (refuse `enabled: true` in production unless readiness passes; `testTenantIds` owner-only), `apps/api/test/fakes/fake-odoo-server.ts` + `.spec.ts`, `apps/api/test/billing-saas/**` except R1's folders, `scripts/test/odoo-billing-smoke.mjs`, `docs/BILLING.md` (new: operating billing, env switch, test tenants, reconciliation) | Tags its own controllers: center routes `@BillingAccess()`, console routes `@PlatformApi()` + `@Can('saas-invoice', 'read')` / `@Can('saas-invoice:manage')` (readiness: `integrations:test`). The doorbell (§11 receiver), apply.ts (§15) and the checkout guard (free plan, test allowlist, billing off, kill switch) are its rules. Updates the route inventory for its routes. |
| **B2 access gate** | `apps/api/src/auth/guards/subscription-access.guard.ts` (new), `apps/api/src/auth/auth.module.ts` (the APP_GUARD order: after JwtAuthGuard, before PermissionsGuard), the access tags on every controller outside B1 / B3 / A4 (`registry/generic.controller.ts`: search / read_group / name_search `@ReadOnlySafe`, export `@BillingAccess`; `modules/**`: settings/me and notification reads `@AllowReadOnly`, dashboard / report POST queries `@ReadOnlySafe`, POS collection and kiosk check-in left untagged = blocked in read_only), `apps/api/src/auth/boot.controller.ts` (Phase 2 changes, if any), the jobs and public pages that skip `billing_only` centers (monthly student billing, LMS sweeps except revocations, digests / reminders, `/s/:token` results), `apps/web/src/app/core/layout/paywall-shell.ts`, the SPA's 402 handling (`apps/web/src/app/core/api/**`: `subscription_billing_only` → reload the boot and go to /subscription; `subscription_read_only` → a toast), e2e `e2e/{read-only-browse,paywall}.spec.ts` | Never edits B1's or B3's controllers (they tag their own) nor the p2-0 tags above. `auth.module.ts` is shared with A4 on disjoint lines: B2 only the guard registrations. Updates the route inventory for its tags. |
| **B3 lifecycle and dunning** | `apps/api/src/commerce/lifecycle/**`, `apps/api/src/commerce/subscriptions/**` (incl. `GET /api/subscription` and **`POST /api/subscription/cancel`** = `API.saas.subscriptionBilling.cancel`, the overrides), `apps/api/src/commerce/commerce.module.ts` (registrations, exporting the `SUBSCRIPTION_PAYMENT_SINK` provider), `apps/api/src/commerce/jobs.ts` (the lifecycle tick, renewals T-7 / T-14, reminders), `apps/api/test/commerce/lifecycle*.spec.ts` + `apps/api/test/billing-saas/lifecycle/**` | Implements `SubscriptionPaymentSink`; issues renewals / reactivations and cancels or credits at the lock through `SaasInvoiceIssuer`; RESTRICT_OK and shadow (`nextSubscriptionState` is the shared pure function: a change goes through the lead); reminders = `subscription.*` in-app notifications + `queueNotification` (2b); `pay_offered_at` / `offered_at` on the first DELIVERED reminder; reactivation. Reads `OdooService.billingReady()` (B1's) for RESTRICT_OK. |
| **A4 TOTP** | `apps/api/src/auth/totp.ts` (new; RFC 6238 over node:crypto, hashed recovery codes), `apps/api/src/auth/{auth.controller,auth.service,accounts,auth.schemas}.ts` (the `totp` login step, `API.auth.totp.*`), its providers / controllers in `auth.module.ts` (disjoint lines from B2), `apps/web/src/app/features/auth/**` (the login TOTP step), `apps/web/src/app/features/admin/security/**` (new: enrolment, recovery codes, disable) + its one route line in `features/admin/admin.routes.ts`, `apps/web/public/i18n/security/**` (new scope), `apps/api/test/auth/totp*.spec.ts` | Mandatory for `TOTP_REQUIRED_ROLES` (owner, accounting) before billing goes live: B1's readiness item `totp_enrolled` lists who has not; `PlatformTotpDisableRequest` is refused (403 `totp_mandatory`) for a required role while billing is enabled in production. Keeps the p2-0 tags on `me` / `change-password`. |
| **W4 billing UI** | `apps/web/src/app/features/subscription/**` (the center page: plan and period, «بيانات الفاتورة», «الاشتراك الآن» / «الدفع الآن» as a top-level navigation to `payUrl`, the return page «جارٍ تأكيد الدفع…» on `?inv=` → `refresh`, the Pay-at-Fawry card with its expiry and «إلغاء الرقم المرجعي», invoices with PDF, cancel at the period end, the paywall view incl. the non-owner message), `apps/web/src/app/core/layout/subscription-banner.ts`, `apps/web/public/i18n/subscription/**`, `apps/web/src/app/features/admin/billing/**` (new: invoices + detail with actions and «فتح في Odoo», payments, revenue, AR aging, reconciliation, readiness «جاهزية الفوترة»), `features/admin/settings/{integrations.section,odoo-checklist}*` + a new `billing.section.ts` (`enabled`, `testTenantIds`), the invoices part of `features/admin/centers/**` (subscription panel), its lines in `features/admin/admin.routes.ts`, `core/layout/menu.ts` (PLATFORM_MENU «الفواتير»), `features/views.ts` (`FORM_OVERRIDES['saas-invoice']`), `public/i18n/platform/**` (billing keys), e2e `e2e/subscription-billing.spec.ts` (Demo payment on local finance199) | Uses `TID.subscription.*` / `TID.admin.*` (p2-0). Arabic per docs/ARABIC-STYLE.md (in-app buttons use the verbal noun: «الاشتراك الآن»، «الدفع الآن» stay as the design names them). |
| **R1 money review** | `apps/api/test/billing-saas/property/**`, `apps/api/test/billing-saas/faults/**` (property suites over random event sequences and fault injection through the fake: no extension without a paid pull, at most one open invoice per environment, the period end never decreases, no restriction without an offered way to pay, a founding center never invoiced, a test-environment payment never extends a non-test tenant, an env switch never blocks issuing, lost / duplicate / reordered / forged callbacks, in-doubt writes), the adversarial review report | No production code: findings go to B1 / B3 (or the lead for contracts). |
| **O2 Odoo** (done) | `mediafish_ecms_app/**` (its own repo; read-only for every ECMS WP) | A difference with `docs/ODOO-ECMS-API.md` v1.1 goes to the lead. |

**Overlaps resolved here:**
- `/api/subscription*` is served by two controllers on one prefix: B3's `CenterSubscriptionController` (`GET` and
  `POST cancel`) and B1's center billing controller (everything else of `API.saas.subscriptionBilling`).
- Subscription state, periods and `tenants.access` are B3's alone; B1 reaches them only through
  `SubscriptionPaymentSink`. Invoices, ops and Odoo calls are B1's alone; B3 reaches them only through
  `SaasInvoiceIssuer` (contracts.ts).
- Tags: p2-0 tagged the shared auth and subscription routes; B1 and B3 tag their own controllers; B2 tags everything else.
  The route-inventory snapshot is updated with `-u` by each WP for its routes; the integrator merges the snapshot.
- `auth.module.ts`: B2 (guard order) and A4 (TOTP providers / controller) on disjoint lines. `admin.routes.ts`: W4's
  billing lines and A4's one `security` line.
- The readiness checklist: B1 computes it (`GET API.platform.billing.readiness`, incl. `totp_enrolled` from
  `platform_admins`), W4 renders it, A4 makes the `totp_enrolled` item satisfiable.
- `odoo-checklist.ts` / `integrations.section.ts` (W1's in Phase 1) and `subscription-banner.ts` (W3's) move to W4;
  `paywall-shell.ts` (p2-0's skeleton) moves to B2.

### Phase 2 integration (`saas-p2-int`, the lead)

Merged in order B1, B3, B2, A4, W4 (int `22554e8`), then R1 (`saas-r1`, no conflicts: its five fixes F1 F2 F3 F5 F10
in B1 / B3 files and the property + fault suites under `apps/api/test/billing-saas/{property,faults}/`). The open R1
findings were fixed here; each pinned `it.fails` is a plain `it` now (0 expected-fails left):

- **R1-F4 — a billing pause is part of RESTRICT_OK.** `OdooService.billingReady()` is also false while an
  unacknowledged `billing_paused` alert was raised or bumped in the last 10 minutes (`BILLING_PAUSE_FRESH_MS`,
  `recentlyPaused()`; the pause lives in the worker's memory, the alert is what every process sees; the worker re-raises
  it on every pause, the probe cycle is 5 minutes). `BillingWorker.pause(reason, details, {writesOnly})`: a WRITE
  answered `environment_not_configured` / `customer_ref_conflict` pauses the writes only — `paused.writesOnly`,
  `readsPaused` false — so pull_invoice ops, `BillingPoller.pollEvents()` and the reconciliation keep reading; a pause
  answer counts an attempt (the op ends `dead` after `maxAttempts` probe cycles).
- **R1-F9 — an offer never ages while billing is unusable for the center.** The lifecycle tick's new step 0
  (`SubscriptionBilling.forgetUnusableOffers(billingOn)`) clears the live invoices' `offered_at` and the trials'
  `pay_offered_at` while billing is off / the kill switch is on / (production on `ODOO_ENV=test`) the center is outside
  `testTenantIds`. With billing off nothing was ever offered, so it matches nothing (Phase 1 unchanged).
- **R1-F7 — a credit note never pays a period.** `apply.ts`: Odoo's `paid` is applied only when Σ `payments` ≥
  `amount_total` (new `ApplyOutcome` `credit_settled`: `reconcile_status = 'mismatch'`, a critical `billing_reconcile`
  `odoo_paid_ecms_open:<number>` with `why: settled_by_credit_note`; the reconciliation reports it, never fixes it).
  The console's `credit` on an OPEN invoice with money received (mirrored `billing_payments`, after a pull) is capped
  at the residual and defaults to it: more answers 422 `credit_amount_invalid` `details {max, why: 'money_received'}`;
  the web dialog shows the cap (`creditCeiling(inv, received)`, `creditCapped()`, `amountHintResidual`).
- **R1-F6 — no free day.** `checkoutPlan()`: a trial-time checkout starts on `trial_ends_at` (the trial covers
  `[start, trial_ends_at)`); `SaasCenterBillingView.checkout.periodStart` documents it. The owner's texts («تبدأ الفترة
  المدفوعة بعد انتهاء الفترة التجريبية», with the trial's last day shown) were already right.
- **R1-F8 — retention.** Every FINISHED (`done` / `failed` / `dead`) `upsert_customer` / `send_notification` is
  scrubbed after 30 days; a re-queued upsert is rebuilt from the current `billing_customers` row; the worker fails a
  scrubbed op (`scrubbed`) instead of sending it.
- **Low items fixed:** the reconciliation compares every invoice when one fails (`failed:invoices_failed:<n>`, not
  clean) and skips a stale pair; a cancel / credit waiting on a `dead` create_invoice ends `dead`
  (`create_invoice_dead`, alert) — «مزامنة» re-queues both; a void Odoo refuses because money was received raises a
  critical `billing_refund_manual` (`why: void_refused_money_received`); the forged-doorbell count is bounded (200, the
  alert every 100th after that); an access mode that is set but unknown is logged once per value; `loggableError()`
  also scrubs a parameter value the driver's message quotes and any `access_token=`.
- **Low items left (documented, not money-unsafe):** the cursor's first switch from NULL (unreachable: the boot sets it
  before any invoice exists); the `in_doubt` marker lost after a later non-transport error (display only; the local-void
  rule reads `last_error`); a payment made while create_invoice is unresolved (no pay link exists yet; the create's reply
  queues a pull when it was a replay / paid); a re-queued cancel keeps its first reason (one key = one params, Odoo's
  idempotency); an initial invoice after a lapse covers the read-only days it was issued for (pricing policy, owner's call).
- **Follow-ups done:** A4's shared additions (`API.platform.staff.resetTotp(id)`, `TID.admin.staffTotpReset(id)`, the
  TOTP and `billing.invoice.*` audit labels, the TOTP doc notes above); `lms-reseal --platform` reseals the TOTP states
  too; B3's local `CenterSubscriptionViewB3` removed (the shared `CenterSubscriptionView` carries `currentPeriodStart`,
  `nextPeriod`, `cancellable`); W4's string test ids are `TID.subscription.{paid, notice, checkoutCard, changePeriod,
  referenceNumber, cancelReason, blocked, cancelCard}` and `TID.admin.invoiceDetail`; the dashboard's `collected_month`
  / `outstanding` come from `billingKpis()` once billing was used (null before, as live).
- **Deploy (2a):** no new migration (platform 0005 / 0006 are already live), env keys unchanged, billing stays OFF,
  enforcement `off`; the rollout and the shadow gate are docs/BILLING.md §4.

## Phase 3 (center websites) — step 0 `p3-0` contracts

Source of truth: `docs/SAAS-DESIGN.md` §1.2 (hosts, `ecms-site`, fail-open), §1.3 (`/admin` as the staff entry), §2.3
(platform `site_publications`), §2.4 (tenant `0013_center_site`), §6 (center websites and the builder), §8.3 (Caddy),
§9 «Phase 3». The design predates Phase 1–2; everything below is reconciled with the code AS BUILT and every difference
is listed under «Deviations». Everything exists on branch **`saas-p3-0`** (from int 8ee72f7 = production ffe4a7f + a
docs commit), compiles and is covered by tests. Work packages build behind it and change ONLY their own files (table at
the end); a needed change to a p3-0 file goes to the lead with the exact diff in the WP's final report.

**The invariant every WP keeps: a center whose website is not switched on and published sees ZERO change** — `/`,
`/login`, `/pos`, `/kiosk`, `/r/:token`, `/s/:token`, `/print/*`, the desktop app and every existing link behave exactly
as today. The two switches are per center: `site_settings.enabled` (tenant, «تفعيل الموقع»: the SPA's staff entry moves
to `/admin`) and `site_publications.published` (platform, set by A5's publish: ecms-site renders `/`). Both default off.

### Shared (`@ecms/shared`; read-only for every WP)
- **`site/blocks.ts` — the catalog seam (additive; the platform catalog is unchanged).** The building helpers are
  exported (`blockField`, `blockOptions`, `defineBlock`, `emptyLText`, `bilingualText`), with `sectionSchemaOf(blocks,
  types)`, `pageDocSchemaOf(section, limits)` and the catalog-generic `missingRequiredIn(blocks, section, lang)`
  (`missingRequired` = it over SITE_BLOCKS). **`BlockCatalog<S, D>`** — `{scope, blocks, pageBlockTypes, limits,
  isBlockType, newSection, parseSection, parsePageDoc, missingRequired}` — is the ONE shape the editor, the API's save /
  publish checks and the renderers take; `PLATFORM_BLOCK_CATALOG` implements it here. `BlockDef.dataBound` gains
  `'courses' | 'teachers' | 'schedule' | 'contact' | 'inquiry'`. `SectionLike`, `AnySection`, `AnyPageDoc`.
- **`site/center-blocks.ts`** (zod; never imported by the SPA's initial bundle) — `CENTER_BLOCKS`: `hero`, `about`,
  `stats`, `courses` / `teachers` / `schedule` (data-bound: layout + texts only; the data is the public catalog),
  `achievements`, `gallery` (≤ 60 images), `testimonials`, `faq` (+ JSON-LD toggle), `contact` (data-bound: the map
  facade, hours, WhatsApp click-to-chat from `site_settings.contact`), `inquiry-form` (data-bound; `form: inquiry |
  registration`, which optional questions), `news` (items with a date), `cta-band`, `rich-text`, `video` (facade, poster)
  — every text `L`, links `isSafeHref`, images = `site_media` ids. `CenterBlockType`, `CENTER_BLOCK_TYPES`,
  `centerSectionSchema`, `CenterSection`, `centerPageDocSchema` (≤ 40 sections, ≤ 256 KB), `CenterPageDoc`,
  `newCenterSection`, `parseCenterSection`, `parseCenterPageDoc`, `centerMissingRequired`, **`CENTER_BLOCK_CATALOG`**.
  `CENTER_SITE_LIMITS` (40 sections, 256 KB docs, 20 custom pages, 60 gallery images, 30 versions, **512 KB payload**,
  media quota 300 MB / 300 assets, slugs ≤ 60), `CENTER_SLUG_RE` / `isCenterSlug`.
  - **Guardian consent** «تم الحصول على موافقة ولي الأمر على النشر» (`GUARDIAN_CONSENT_LABEL`): an achievement that
    names a student or shows a photo, a testimonial by a student (`who: 'student'`) or with a photo, and a gallery marked
    «تظهر فيها صور طلاب» (`showsStudents`) carry `guardianConsent` (the inspector's toggle) + `consentStamp {at, by}`.
    `consentTargets()` / `consentIssues()` (the publish check: issue code `consent_missing`, path
    `items.<i>.guardianConsent`), `CONSENT_BLOCK_TYPES`, and the SERVER's **`stampGuardianConsents(next, prev, by, at)`**
    (A5 runs it on every draft save: a client never writes a stamp; on → stamped now unless the stored draft holds that
    exact stamp on the SAME item — same section, same consent subject (an achievement's student name + photo, a
    testimonial's author + kind + photo, a gallery's images), each stored stamp taken once —; off → null; integration).
  - **Pages:** `CENTER_PAGE_KINDS` = home, courses, teachers, schedule, about, contact, register, gallery, results,
    news, custom; `CENTER_PAGE_PATHS` (fixed kinds), `CENTER_PAGE_TITLES`, `centerPagePath(page, lang)` (`/p/<slug>`
    for custom; English under `/en`), `centerDetailPath('course' | 'teacher', slug, lang)` (`/courses/<slug>`,
    `/teachers/<slug>`: views of the catalog, not pages).
- **`site/center-dto.ts`** (plain TS, no zod — safe for any chunk) — the public catalog **whitelist**: `PublicCourse`
  (slug, title, description, subject, grade, audience, the teacher's DISPLAY name / title / profile slug, weekly
  `PublicScheduleSlot`s without rooms, start date, `fee` only when shown, `seats` bucket only when shown, cover),
  `PublicTeacher` (never a phone / WhatsApp / share / note; a photo only with the teacher's consent), `PublicCatalog`;
  `SEAT_BUCKETS` + `SEAT_BUCKET_LABELS` («متاح» / «أماكن محدودة» / «مكتمل») + `seatBucket(enrolled, capacity)` (full at
  capacity; limited at ≤ max(3, 20%) left); **`CENTER_PUBLIC_FORBIDDEN_KEYS` + `forbiddenPublicKeys(payload)`** (room,
  phone, whatsapp, shareType / shareValue, notes, students, enrolled / capacity, roster, nationalId, guardianPhone,
  balance, payments, searchText… — allowed only under the center's own `settings.contact`). Settings:
  `CenterSiteSettingsDto` / `CenterSiteSettingsWrite` (enabled, themeKey, tokens, langs, header — menu, CTA, «دخول
  المركز» `staffLogin` —, footer, contact, social, seoDefaults, canonicalDomain, **notFoundText / unavailableText**,
  **showFees false**, showSeats true, autoPublishGroups false, **poweredBy true**, draftRev), `DEFAULT_CENTER_SITE_SETTINGS`
  (= the 0013 column defaults; **English off**: `langs ['ar']`), `DEFAULT_CENTER_SITE_TEXTS`, `POWERED_BY_TEXT` +
  `poweredByHref(slug)` (UTM-tagged link to the marketing site). Builder DTOs: `CenterSitePageDto` (the CmsPageDto shape,
  center kinds), `CenterSitePageListItem`, `CenterSavePageDraftRequest`, `CenterCreatePageRequest`,
  `CenterPublishRequest` / `CenterPublishResponse`, `CenterPublishIssue` (+ `consent_missing`, `site_payload_too_large`),
  `CenterSiteStatus`, `CenterMediaQuota`, `CenterStarterRequest` / `Response`, `TeacherProfileDto` / `Write`,
  `GroupPublicDto` / `Write`, `CenterMediaDto` (= CmsMediaDto). **The snapshot `CenterSitePayload`** (`v: 1`,
  tenantId, slug, version, publishedAt, dataRefreshedAt, center name + logo, canonicalDomain, langs, theme `{key,
  tokens: CenterThemeTokens}`, the public settings, published pages `CenterSitePageView`, `catalog`, referenced
  `media`), `CENTER_PAYLOAD_VERSION`. Inquiries: `SITE_INQUIRY_KINDS`, `SITE_INQUIRY_STATUSES`, `SITE_INQUIRY_LIMITS`
  (5 / hour per host + IP hash, 3 / day per phone, `purgeAfterMonths`: ANY request purged 12 months after its last update —
  final follow-up, docs/PRIVACY.md R19; was closed / spam only), `SiteInquiryRequest` (consent `true`,
  honeypot `website`, `formToken` — REQUIRED on the JSON post, none on the no-JS form post (integration) —, a course by
  its public SLUG — never a group id) / `SiteInquiryResponse`.
  `CENTER_SITE_ERROR_CODES`.
- **`site/themes.ts`** — `SITE_THEMES` gains `description`, `headerStyle`, `buttonShape`, `shadow` (`SiteThemeDef`):
  «إشارة» signal, «أكاديمي» academic, «نضارة» fresh, «هادئ» minimal; `SITE_FONT_STACKS` (Rubik, IBM Plex Sans Arabic,
  Tajawal), `SITE_RADIUS_LABELS` (the corner style), `SITE_HEADER_STYLES` / `SITE_BUTTON_SHAPES` / `SITE_SHADOWS`.
  **The save check:** `THEME_CONTRAST_RULES` (on-primary ≥ 4.5; primary-on-surface, accent-on-surface, on-accent ≥ 3),
  `resolveCenterTheme(key, choice)` → `CenterThemeTokens` (+ onPrimary / onAccent), `themeContrastIssues()`,
  **`checkCenterTheme(key, choice)`** → `{ok, tokens, issues}` (A5 refuses with 422 `site_theme_contrast` + the issues;
  W5 shows them live). `onColorFor(bg, ink)` takes any ink.
- **`site/paths.ts`** — **`SITE_PATHS` is exact now** (`/courses`, `/courses/*`, `/teachers`, `/teachers/*`, `/news`,
  `/news/*` instead of the p1-0 prefixes `/courses*` …): `/`, `/en`, `/en/*`, `/about`, `/courses`, `/courses/*`,
  `/teachers`, `/teachers/*`, `/schedule`, `/gallery`, `/results`, `/contact`, `/register`, `/news`, `/news/*`, `/p/*`,
  `/robots.txt`, `/sitemap.xml`. **`CENTER_NEVER_SITE_PATHS`** (`/api/*`, `/files/*`, `/__preview/*`, `/__site/*`,
  `/downloads/*`, `/media/*`, `/i18n/*`, `/boot/*`, `/brand/*`, `/site.css`, `/site.js`, `/center.css` (integration),
  `/favicon.ico`).
- **`perms.ts`** — `SPECIAL_PERMS['site:edit']` «تعديل الموقع الإلكتروني», `['site:publish']` «نشر الموقع
  الإلكتروني»; `canEditSite()` / `canPublishSite()` (never a teacher-limited user). `SEEDED_ROLES`: **admin** +
  `site:edit`, `site:publish` (and `site-inquiry:*` through the MODELS loop); **secretary** + `site-inquiry:read`,
  `site-inquiry:update`.
- **`registry/site.ts`** — engine model **`site-inquiry`** «طلبات الالتحاق» (table `siteInquiries`; create / delete
  off: only the intake creates; status «جديد / تم التواصل / تم التسجيل / مغلق / غير جاد», assignee, follow-up notes,
  `studentId` once registered; filters open / new / mine / registration; teacher-limited users see no rows),
  `SITE_INQUIRY_STATUS_OPTIONS`; registered in `MODELS`.
- **`routes.ts`** — **`API.website.*`** (status, settings, pages, page(id), pageDraft(id), pagePublish(id),
  pageVersions(id), pageRestore(id, versionNo), pagePreviewToken(id), pageShareLink(id), publish, media, mediaItem(id),
  youtubePoster, teachers, teacher(id), groups, group(id), starter — every comment names its DTO and permission) and
  **`API.publicSite.inquiries` / `inquiriesForm`** (`/api/public/site/inquiries[/form]`).
- **`testids.ts`** `TID.website.*` (builder: nav, status, enable, publishSite, viewSite, starter, theme(key), color,
  radius, fontPair, contrastIssue, pageRow, newPage, settings fields, showFees / showSeats / autoPublish / english, 404 /
  503 texts, teacher / group rows and visibility, consent(path), canonical(domainId), inquiryRow, inquiryRegister,
  mediaQuota); the page editor keeps `TID.cms.*`. **`notifications.ts`** `inquiry.new` (system, info, `inbox`; params
  inquiryId, name, kind; core i18n `notif.k.inquiry.new.{title, body, many}`), `NavBadges.inquiriesNew`. **`api.ts`**
  `BootResponse.siteEnabled?`.
- Tests: `packages/shared/test/center-site.spec.ts` (catalog, consent and stamps, themes and the AA check, paths and the
  SPA / never-site disjointness, seat buckets, forbidden keys, defaults, permissions, the model, routes).

### Database
- **Tenant `drizzle/tenant/0013_center_site.sql`** + `db/tenant.schema.ts` — NEW TABLES ONLY: `site_settings`
  (singleton `id = 1`, **inserted by the migration** with `DEFAULT_CENTER_SITE_SETTINGS`; CHECKs on theme_key and langs ⊆
  {ar, en} ∋ ar; `canonical_domain`, `not_found_text`, `unavailable_text`, `show_fees` false, `show_seats` true,
  `auto_publish_groups` false, `powered_by` true, `draft_rev`, `published_at`), `site_pages` (kinds above; slug `''`
  for fixed pages, CENTER_SLUG_RE for custom; one live page per fixed kind and one per custom slug — partial uniques;
  draft ≤ 256 KB), `site_page_versions` (append-only trigger `ecms_append_only()`, unique `(page_id, version_no)`, doc ≤
  256 KB, cascade with its page), `site_media` (= cms_media + **`total_bytes`**, the quota sum), `teacher_profiles` (PK
  FK teachers CASCADE, unique slug, display name, headline, bio, photo FK site_media SET NULL, photo consent stamp,
  qualifications, years 0–80, sort), `group_public` (PK FK groups CASCADE, **unique `slug`**, title, description, cover,
  `show_fee` NULL = inherit, sort), `site_inquiries` (kind, status, student / guardian names and E.164 phones, plain
  grade / subject / group / student / assignee ids, message, source path, utm, consent, ip_hash, lang, notes,
  closed_at, generated `search_text` + trigram index, indexes for the DB-counted limits). Data: system `admin` +
  `site:edit`, `site:publish`, `site-inquiry:{read, create, update, delete, import, export}`; system `secretary` +
  `site-inquiry:{read, update}` — appended only where missing, a center's own roles untouched. NOWAIT preamble on
  `teachers` + `groups` (SHARE ROW EXCLUSIVE, retried 60 s). Idempotent; spec
  **`apps/api/test/center-site/migration-0013.int.spec.ts`** (from 0012 with seeded roles, three runs, a later migrate
  no-op, the grants, the checks, cascades, the append-only versions, NOWAIT).
- **Platform `drizzle/platform/0007_site_publications.sql`** + `db/platform.schema.ts` — `site_publications` (PK FK
  tenants CASCADE; `version` ≥ 0, `published`, `payload` jsonb **CHECK pg_column_size ≤ 1048576** (final follow-up: a
  backstop looser than A5's 512 KB cap on the COMPACT JSON — jsonb is 12–22% bigger on a real snapshot), `payload_bytes`,
  **`prev_version` / `prev_payload`** (same cap) for the one-step rollback — a rollback is a NEW version: versions only
  grow, CHECK `prev_version < version`; `published` needs a payload; `published_at`, `data_refreshed_at`), and
  `site_refresh_queue` (PK FK tenants CASCADE, `dirty_since`, `reason`, `attempts`, `lease_until`, `last_error`).
  Guarded grants: `ecms_site_ro` may SELECT only `(tenant_id, version, published, payload, published_at,
  data_refreshed_at)` of site_publications (column grants: S2 selects NAMED columns) and nothing of the queue (REVOKE,
  even after a stray GRANT); `scripts/dev/site-ro-grants.sql` re-applies the same. NOWAIT preamble on `tenants`.
  Idempotent; spec **`apps/api/test/platform/migration-0007.int.spec.ts`**. The 0006 spec now forgets every migration
  from 0006 on before re-running it (a later migration made the migrator skip it).
- **Production is at platform 0006 / tenant 0012**: `scripts/deploy.sh` runs 0007 then 0013 on every center (expand-only:
  the previous release never reads the new tables; rollback = the symlink). After deploy, re-apply
  `scripts/dev/site-ro-grants.sql` if 0007 ran before the role existed (it does exist in production).

### API wiring
- **`cms/center/`** — **`CenterSiteModule`** (registered in AppModule; A5 registers everything else HERE) with the
  skeletons **`WebsiteController`** (`api/website/*`, every route of `API.website.*` with its final method, path and
  `@Can('site:edit' | 'site:publish')`; 501 `not_implemented` until A5 replaces the bodies; a route needing a second
  permission — teacher:update / group:update — checks it in its body) and **`SiteInquiryController`** (`POST
  /api/public/site/inquiries` and `/form`, `@Public()`, the default route kind = CENTER hosts; deliberately NOT in
  `isPublicPath()`: the only public site path that opens a tenant pool; @Public routes are never access-gated, so a
  read_only center still receives inquiries). The website writes are untagged = refused in `read_only`
  (`test/auth/access-decisions.spec.ts` lists them); the route inventory snapshot lists them.
- **`cms/center/contracts.ts`** (the lead's) — **`CENTER_PREVIEW_RENDERER`** / `CenterPreviewRenderer.render(pageId,
  lang)` → `RenderResult | null`. **`site-preview/preview.controller.ts`** answers a token whose scope is `t:<tenantId>`
  (`siteScopeForTenant`) only on a host of THAT center and only for target `page`, through the provider resolved lazily
  (`ModuleRef.get(…, {strict: false})`; none yet → the 404 page); `previewResponseHeaders()` forces the sandbox on
  whatever the provider returns. A5 mints center tokens with `mintPreviewToken({scope: siteScopeForTenant(id), target:
  'page', id: site_pages.id, kind})`.
- **`auth/boot.controller.ts`** — `siteEnabled` = `site_settings.enabled` on center hosts (false on any read failure).
- **`site-kit/center-api.ts` — the center renderer seam** (S2 owns the BODIES; names and signatures are p3-0's):
  `renderCenterPage(CenterPageRenderInput)`, `renderCenterPreviewDocument(CenterPreviewRenderInput)`,
  `renderCenterView(CenterViewRenderInput)` with `CenterView` = course | teacher | not-found | unavailable; inputs
  `{lang, path, query?, tracking?, origin, site: CenterSitePayload, assets?, platformOrigin?}`. The placeholder renders
  an escaped page with every section's `data-section-id` and THE CONTRACT HEADERS: live — the §1.6 CSP, revalidate,
  strict-origin-when-cross-origin, noindex when asked; preview — sandbox / SAMEORIGIN / noindex / no-store /
  no-referrer; 404 (noindex) and 503 (`Retry-After: 3600`, noindex, the center's texts). A5 imports only this module
  (and `RenderResult`).
- **`site/center-seam.ts` — the ecms-site center-host seam** (the lead's): server.ts asks
  `SiteServerDeps.center.answer(CenterSiteRequest)` for every GET / HEAD on a non-platform host and writes the
  `CenterAnswer` it returns; **null, a throw, a 3 s timeout or an invalid status → the FAIL-OPEN fallback, exactly as
  before Phase 3** (robots `Disallow: /`, every other path the SPA's index.html bytes, no-cache, no CSP header; logged
  `site_center_failed`). The handler never writes the response itself. **`site/center-handler.ts`**
  (`createCenterSiteHandler(CenterHandlerDeps)`, S2's) answers nothing yet; `site/main.ts` wires it with the read-only
  pool, the payload LRU (the `t:<id>` purge already evicts it), the HTML LRU, the assets. Spec
  `apps/api/test/site/center-seam.spec.ts`; `apps/api/test/center-site/seams.int.spec.ts` (boot, preview delegation,
  the 501 skeletons).

### Web
- **Staff entry (`core/auth/landing.ts` `staffEntryHref(routerPath, {isPlatform, siteEnabled, baseHref})`)**: on a
  center whose website is ON, a sign-in, a signup handoff or the app opened at the ROOT base goes to `/admin<path>` with
  ONE full page load (`location.assign` / `replace`); `/pos`, `/kiosk`, `/print/*` stay at the root; null (navigate
  in-app as before) on the platform, for a center without a website and under `/admin`. Used by
  `features/auth/login.page.ts` (`land()`) and the shell's first `/` navigation. `AppContext.siteEnabled()`. Phase 1
  already serves `/admin` on every host (verified: `APP_BASE_HREF` factory, the route-move e2e).
- **`app.routes.ts`** — `settings/website` (inside the full Shell, `canMatch: [centerHostOnly]`, `loadChildren` →
  `features/website/website.routes.ts` `WEBSITE_ROUTES`, a placeholder page): `/admin/settings/website` under the staff
  entry. Lazy: the initial bundle carries only the model, the routes and the boot flag.
- i18n scope **`website`** (`public/i18n/website/{ar,en}.json`, a title). `angular.json`: a third global entry
  **`src/site/center.scss` → `browser/center.css`** (unhashed like site.css, `inject: false`; S2's). `apps/web`
  dependencies **`@fontsource/ibm-plex-sans-arabic` 5.3.0** and **`@fontsource/tajawal` 5.3.0** (OFL-1.1, exact) for the
  font pairs; nothing imports them yet.

### Caddy (I2)
`scripts/test/caddy-center-site.spec.ts` — the static checks (SITE_PATHS never shadow an SPA route or a never-site path;
the center block still starts with `/__site/*` → 404) and the contract as `it.todo`s I2 turns into checks: one
`@centerSite path …` matcher equal to SITE_PATHS → ecms-site (`lb_try_duration 2s`); `/__preview/*` → the API
(noindex, log_skip) on center hosts; everything else exactly as the Release 0 Caddyfile; robots / sitemap → ecms-site;
**`handle_errors` 502 / 503 / 504 on a center host → the SPA's index.html, never the platform's static fallback**;
ecms-site's own 404 / 503 pass through; verified custom domains route like `<slug>.ecms.tadreb.live`; `/files/t<id>/…`
stays the file_server.

### Deviations from `docs/SAAS-DESIGN.md` (decided at p3-0)
1. **Inquiry permissions are the engine model's.** §2.4 / §9 named `inquiry:read` / `inquiry:manage`; the inquiries are
   the engine model `site-inquiry`, whose permissions are `site-inquiry:<action>`: `inquiry:read` = `site-inquiry:read`
   (list, badge, `inquiry.new`), `inquiry:manage` = `site-inquiry:update` (+ `:export`). Only `site:edit` /
   `site:publish` are special permissions.
2. **"The reception role" is the seeded `secretary` («السكرتير»)**: there is no `reception` role in SEEDED_ROLES (the
   front desk is the secretary; «الاستقبال» is the POS screen).
3. **`site_inquiries` has no foreign keys** (grade / subject / group / student / assignee are plain ids): the migration
   never locks students / users / grades / subjects, and a request outlives a deleted group. The NOWAIT preamble covers
   teachers + groups (teacher_profiles, group_public), as §2.4 says.
4. **`group_public.slug`** (unique) added — `/courses/<slug>` needs one; **`site_media.total_bytes`** added — the quota
   counts every stored file of an item.
5. **Page kinds `schedule` and `register`** added (§6 listed home, courses, teachers, about, contact, gallery, results,
   news, custom; §1.2's SITE_PATHS already reserved `/schedule` and `/register`). `/news/*` stays reserved (news items
   have no page of their own in v1).
6. **`SITE_PATHS` lost its prefix patterns** (`/courses*` → `/courses` + `/courses/*`, likewise teachers and news).
7. **`site_publications`**: + `payload_bytes`, `prev_version`, `updated_at`; versions only grow (a rollback republishes
   the previous payload as a new version); the renderer role gets column grants (never `prev_payload`).
   `site_refresh_queue`: + `reason`, `attempts`, `lease_until`, `last_error`.
8. **Guardian consent is a toggle + a server stamp per item** (`guardianConsent` + `consentStamp`), and a gallery has a
   section-level «تظهر فيها صور طلاب» + consent (§6 named achievements and testimonials only).
9. **Center media are `CmsMediaDto`-shaped** (`CenterMediaDto`), served from `/files/t<tenantId>/…` as §6 says.
10. **The 404 / 503 texts live in `site_settings`** as §6 says (no `system_404` page kind for centers).
11. **Public "courses" are «المجموعات الدراسية» in Arabic** (the LMS keeps «الدورة / الدورات», ARABIC-STYLE); the path
    stays `/courses`.
12. **Center CSS is its own bundle** (`center.css`), not site.css: a center page never loads the marketing stylesheet.
13. **The design's "landingUrl() returns /admin"** is `staffEntryHref()` beside an unchanged `landingUrl()` (router-level
    paths stay router-level; the full load is the caller's).
14. Rollout item, not done here: the paused desktop app (`apps/desktop/src-tauri/src/lib.rs` opens `/`) must open
    `/admin` before any center publishes a site (§1.3) — the integrator's, with the next desktop build.

### Phase 3 integration (`saas-p3-int`, the lead)

Merged with `--no-ff` A5 (`f327b2a`), S2 (`ee0cb7d`), W5 (`e0869d7`), I2 (`4b9a25d`), all from `15ba05d`: no conflicts.
Then the WPs' contract requests:

- **cta-band `whatsapp` → `whatsappLink`** (`site/center-blocks.ts`): no forbidden key in a page document any more, so
  A5's `payloadLeaks()` special case is gone (`assertPublishable()` refuses ANY `forbiddenPublicKeys()` hit) and S2 reads
  `whatsappLink` only. No data migration: production is at tenant 0012 (no `site_pages` table yet).
- **Shared additions** (W5's / A5's local copies deleted): `API.website.inquiryPrefill(id)`, `CenterSitePublishRequest
  {rollback?}`, `site_page_fixed` in `CENTER_SITE_ERROR_CODES`, `CenterSiteStatus.availability` (`CenterSiteAvailability`,
  `CenterSiteUnavailableReason`) + `canonicalDomain`, `TeacherProfileDto.name: L`, `GroupPublicDto.name: string` (both
  read-only: omitted from the Write types), `SiteInquiryStudentPrefill`; `ModelDef.emptyHint?: L` (the engine list's
  own empty message: «طلبات الالتحاق» says where its requests come from — create / import are off for it).
- **One availability rule:** ecms-site imports `cms/center/availability.ts` (S2's copy deleted).
- **Consent stamps:** `stampGuardianConsents()` keeps a stored stamp only on the SAME item (same section, same consent
  subject, each stored stamp once): a stamp copied onto another item, a duplicate, or a changed student / photo is
  stamped again by whoever saves it.
- **The JSON inquiry intake requires a valid time-trap token** (400 `form_rejected`, `details.reason: 'missing'`;
  site.js fetches a fresh one and posts once more); the no-JS form post has none and stays accepted.
- **ecms-site:** `/center.css` is in `CENTER_NEVER_SITE_PATHS` and served by `devStatic` in development (S2's dev-only
  handler path gone); a center page on a development `http:` origin drops `upgrade-insecure-requests` (WebKit on
  `http://*.localhost`; a production origin is always https: unchanged); `RenderResult.skipped` gains `empty`; the
  fail-open SPA index carries its weak ETag (a center's `/` revalidates as 304); a locked center's `sitemap.xml` answers
  the 503 PAGE (HTML — Caddy takes a text/plain 503 for ecms-site failing).
- **Provisioning:** a new center gets the starter site's DRAFTS (`generateStarterSiteFor()` in
  `platform/tenants.service.ts` before `onProvisioned`; nothing published, the site off; a failure is logged and never
  fails the signup). A center created before this release, or re-provisioned through «إعادة المحاولة», gets them from
  the builder's «إنشاء موقع مبدئي».
- **Web:** a live `inquiry.new` refetches the menu badges. **e2e:** `website` runs on both projects; part B always.
- **Kept for the switch commit (I2 #1):** the links-regression change — docs/OPS.md §4.7 step 3 has the diff.
- Also: `release.sh` refuses a web build without `center.css`; the kiosk HTTP spec runs on a fixed clock (it failed
  between 00:00 and 00:15 Cairo).
- **Deploy (Phase 3 code):** platform 0007 + tenant 0013 (expand-only), markers `admin-base-capable center-sites`, no
  env change; the center-site switch stays OFF (`(centers)` = `import prod center`) — OPS §2.2 / §4.7 / §12.5.

### Phase 3 independent review (`saas-p3-review`, from `saas-p3-int` 3058d84)

Contract changes made by the review's fixes (each with its failing test first):
- **The inquiry intake is open only while the center's site is live** (`site_publications.published` and
  `centerSiteAvailability().available`): otherwise 400 `form_rejected` `{reason: 'site_off'}` (the no-JS form: 303
  `?error=rejected`), nothing stored, nobody notified. **`CENTER_HOURLY_STORE_CAP`** (300 an hour per center): past it a
  request gets the success answer and nothing is stored (past `CENTER_HOURLY_CAP` they are still kept as «غير جاد»).
- **CSV exports** neutralize formula cells (`registry/export/columns.ts neutralizeFormula`: a leading `'` before `=`, `@`,
  tab, CR, and `+` / `-` unless a plain number) — the inquiries and leads are typed by anyone.
- **ecms-site:** the canonical domain of a snapshot is used only while it still resolves (a verified `tenant_domains`
  row) to the same center, else the `<slug>` subdomain (the origin is in the HTML key); on a center host the 2048 cap
  applies to the PATH only (a long campaign link is the page, or the SPA as before — never a 414);
  **`CenterSiteHandler.purge?(tenantId)`** (seam, optional) forgets the center's host entries and snapshot, called by
  `/__site/purge {scope: 't:<id>'}` — a lock / unlock shows at once.
- **A rollback sticks** (`publishSite({rollback: true})`): the pages follow the snapshot put back — each points at the
  version it shows (matched by its publish time), a page published since is a draft again, drafts kept — so the
  builder shows what is live and the next publish never puts the rolled-back version back.
- **The data refresher** writes a too-large refresh without its additions (the courses / teachers already live, as
  they are now: every removal applies) and raises the ops alert **`site_payload_full`** (subject `t:<id>`).
- **`scripts/deploy.sh`:** every way back (`--rollback`, the automatic rollback, a failed migration) first runs the
  target release's own `migrate --all` (re-stamps `tenants.schema_version`; a release's jobs take only the centers
  stamped with exactly theirs — ffe4a7f's included). docs/OPS.md §5.

### Phase 3 final follow-up (`saas-p3-int`: the review and Q3 merged, their open items)

Merged with `--no-ff` `saas-p3-review` (12 commits) and `saas-q3` (7 commits): no conflicts. Then, each with its
failing test first:
- **Center pages (S2's renderer):** «نضارة» Arabic pages preload Tajawal's Latin 400 / 700 too (`CENTER_FONT_FILES`;
  Q3-B3); the brand link without a logo draws its monogram as CSS generated content (`data-mono`, center.css
  `content: attr(data-mono)`) so its visible text is the name its aria-label starts with (Q3-B4); the page head is an
  unnamed `<section>` (no region landmark: its h1 often reads like a section's title; Q3-B6).
- **ecms-site fails open on a damaged snapshot** (Q3-B1): no renderable home page (`pages` not a list, no home, a home
  not offered in Arabic) → null on EVERY path (logged `site_center_payload_refused {reason: 'no_home'}`); a page whose
  document is not one (its sections not a list) → null for that page (`site_center_page_damaged`).
- **One size scale** (review): A5 caps a snapshot's COMPACT JSON at 512 KB (`payload_bytes`, the publish answer, the
  status: all that scale); `site_publications`' CHECKs are a looser backstop, **`pg_column_size ≤ 1048576`** on the
  stored jsonb (0007 edited: not in production yet); ecms-site's payload LRU counts compact JSON too
  (`PAYLOAD_MAX_BYTES` = `CENTER_SITE_LIMITS.payloadMaxBytes`; `PayloadCache.set(id, value, bytes)`).
- **`CENTER_DECORATIVE_MEDIA` / `isCenterDecorativeMedia(type, path)`** (shared): images a center page draws as
  decoration in a named element — a video's `poster` — are never asked for alt text (the API's publish check and the
  builder's, through `EditorApi.decorativeMedia`); the poster itself stays required, and its field says why (Q3-B6).
- **The starter** applies the theme picked whenever no page was kept (the same theme picked again keeps the center's
  colours), and with `overwrite` as before; the dialog offers «استبدال مسودات الصفحات الموجودة أيضًا» whenever pages
  exist and says the theme stays otherwise (`TID.website.starterOverwrite`; Q3-B5). **`generateStarterSiteFor()`** (the
  signup's) works on the pool the provisioning just used when it is open (no connection of its own), else one short
  private connection retried ONCE after `STARTER_RETRY_MS` — never two at a time; a second failure throws (the
  provisioning callback logs it, the signup goes on).
- **Retention** (the owner's default): ANY inquiry 12 months after its last update (`SITE_INQUIRY_LIMITS
  .purgeAfterMonths`, `purgeOldInquiries`; docs/PRIVACY.md R19).
- **Caddy:** `(center)` imports `(preview)` too — a center's `/__preview/*` → the API in BOTH center states (the
  builder's live preview and share links work while the switch is off; was the SPA with `frame-ancestors 'none'`);
  `deploy-caddy.sh` probes it whenever the set routes it. The switch commit is still the `(centers)` line only.
- **Q3-B2 verified:** the review's F8 makes a lock / unlock / suspension / reactivation reach the site on the request
  right after the refresher's `t:<id>` purge (`apps/api/test/center-site/availability-purge.int.spec.ts`, through the
  real ecms-site handler; it fails without F8). The refresher's availability watch runs every 60 s; it now also bumps
  a center already unavailable at its FIRST look of it (locked right after its publish, or while the API restarted:
  the door e2e measured 59–60 s there — no «before» to compare, so no purge, and ecms-site's 60 s host TTL ruled).
- **Deploy (Phase 3 code, unchanged otherwise):** platform 0007 + tenant 0013, markers `admin-base-capable
  center-sites`, no env change; then `deploy-caddy.sh` with the switch still OFF (the `(center)` snippet's preview:
  docs/OPS.md §2.2 step 2); the switch commit later is the `(centers)` line plus the links-regression diff (§4.7).
- **Prose sections** (`rich-text`) are unnamed `<section>`s too (named after their page they collided with a FAQ
  titled like the page: the last axe finding, moderate).

### Phase 3 work-package ownership (exclusive; everything else read-only)
| WP | Owns | Notes |
|---|---|---|
| **p3-0 lead** | `packages/shared/**`, `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, `package.json` files + lockfile, `apps/api/src/app.module.ts`, `apps/api/src/core/tenancy/**`, `apps/api/src/auth/boot.controller.ts`, `apps/api/src/cms/center/contracts.ts`, `apps/api/src/site/center-seam.ts`, `apps/api/src/site/server.ts` + `main.ts` (the seam wiring), `apps/api/src/site-preview/preview.controller.ts` (the delegation), `apps/web/src/app/app.routes.ts`, `apps/web/src/app/core/context/**`, `apps/web/src/app/core/auth/landing.ts`, `apps/web/angular.json`, `scripts/dev/site-ro-grants.sql`, `docs/CONTRACTS.md`, `docs/SAAS-DESIGN.md`, `docs/ARABIC-STYLE.md`, the p3-0 specs (`packages/shared/test/center-site.spec.ts`, `apps/api/test/center-site/{migration-0013.int,seams.int}.spec.ts`, `apps/api/test/platform/migration-0007.int.spec.ts`, `apps/api/test/site/center-seam.spec.ts`) | Contract changes only through the lead. |
| **A5 center site API** | `apps/api/src/cms/center/**` except `contracts.ts` (the BODIES of `website.controller.ts` and `inquiry.controller.ts`, keeping paths and `@Can`; new: settings / pages / publish → snapshot (`site_publications` upsert, version + 1, prev kept, `site_state` `t:<id>` bump, purge after commit through `cms/site-purge.ts`), **`public-catalog.ts`** (the whitelist; `forbiddenPublicKeys()` must find nothing), the `SiteDataRefresher` job (60 s, concurrency 2, lease; `tenantPools().leaseIfOpen()` or a short private connection; daily sweep) and the hooks on group / teacher / enrollment / payment-plan that upsert `site_refresh_queue` after commit, teacher profiles, group publication, the starter site (drafts per theme from center_settings + the catalog), the media library + quota (files under `FILES_DIR/t<tenantId>/`), the canonical-domain check (a verified custom domain of this center; `tenant_domains.is_primary` never changes), consent stamping (`stampGuardianConsents`) and the publish check (`centerMissingRequired`, `consentIssues`, links, SEO, the 512 KB cap), the `CENTER_PREVIEW_RENDERER` provider, the inquiry intake + DB-counted limits + `inquiry.new` + `NavBadges.inquiriesNew`, retention), `apps/api/test/center-site/**` except the lead's two specs, the route inventory lines of its routes | Reads tenant `site_*` and platform `site_publications` / `site_refresh_queue`; renders the preview ONLY through `site-kit/center-api.ts`. Notifications through `modules/notifications` (`inquiry.new` to users with `site-inquiry:read`); the badge key in the badges endpoint is A5's one line there. |
| **S2 center renderer + themes** | `apps/api/src/site-kit/center-api.ts` (bodies), `apps/api/src/site-kit/blocks/center/**`, `apps/api/src/site-kit/themes/**` and `site-kit/themes.ts` (center tokens → CSS), `apps/api/src/site/center-*.ts` except `center-seam.ts` (incl. `center-handler.ts`: host → center, `site_publications` named columns, the payload LRU, the HTML LRU, robots / sitemap per host, the 404 / 503 pages, course / teacher views, `X-ECMS-Renderer`), `apps/web/src/site/center.scss` + `apps/web/src/site/themes/**`, the center parts of `apps/web/src/site/site.js` (inquiry form time trap, map / video facades, gallery lightbox: additive, the platform pages unchanged), `apps/api/src/site/assets.ts` (additive: hash `center.css`), `apps/api/test/site/center-*.spec.ts` (new files) | Never a tenant DB, never an API call from ecms-site (0 tenant pools on a crawl). The fail-open fallback is the seam's: return null for anything not a published center's page. Platform rendering (`site-kit/api.ts`, S1's views) stays byte-identical. |
| **W5 builder for centers** | `apps/web/src/app/features/website/**` (incl. `website.routes.ts`), **`apps/web/src/app/shared/site-editor/**`** (sole owner in Phase 3: generalize it over `BlockCatalog` — the platform scope keeps `PLATFORM_BLOCK_CATALOG` and behaves exactly as today), `apps/web/public/i18n/website/**`, the menu items «الموقع الإلكتروني» / «طلبات الالتحاق» + the `inquiriesNew` badge in `core/layout/menu.ts`, `features/views.ts` (`FORM_OVERRIDES['site-inquiry']` if any: «تسجيل طالب جديد بهذه البيانات» opens the student form prefilled), the «تعيينه نطاقًا أساسيًا للموقع» action in `features/settings/center/domain.section.ts`, e2e `e2e/website*.spec.ts` | Uses `TID.website.*` (+ `TID.cms.*` inside the editor), `API.website.*`, `checkCenterTheme()` live. Theme gallery, teachers panel, group publishing, inquiries inbox (the engine list of `site-inquiry`), 404 / 503 text editors, «تفعيل الموقع» / «نشر الموقع». Guards with `canEditSite` / `canPublishSite`. |
| **I2 infra** | `deploy/**` (the center block: SITE_PATHS → ecms-site, `/__preview/*` → API, `handle_errors` fail-open to the SPA index, robots / sitemap), `deploy/local-caddy/**`, `scripts/{deploy,deploy-caddy,release}.sh`, `docs/OPS.md`, `scripts/test/{caddy,caddy-center-site,deploy,front-door}.spec.ts`, `scripts/test/fixtures/**`, media permissions + backups of `FILES_DIR/t*/` | The `it.todo`s of `caddy-center-site.spec.ts` become checks; Release 0 behaviour for every non-site path; the M1.0 platform switch untouched. |
| **Q3 QA** | `e2e/center-site*.spec.ts` (new), `e2e/helpers/**` (additive), `scripts/test/{lighthouse,axe,visual}.mjs` (center targets, additive) | The 4 themes × AR/EN × 390/1440 visual matrix + Lighthouse per theme; the SITE_PATHS / SPA disjointness (already in the shared spec — Q3 runs it through the door); **an unpublished `/` byte-identical to index.html, including when ecms-site throws**; the XSS corpus over center-editor input; a crawl load test from the dev machine (never the VPS) asserting **0 tenant pool opens** for site GETs and RUM beacons on center hosts; custom-domain removal protection still holds after a canonical domain is set; the existing suites (full, pos, kiosk, receipt, marks, links-regression) green with the site OFF. |

**Overlaps resolved here:** `shared/site-editor/**` is W5's alone (W2 is done); the platform CMS screens
(`features/admin/content/**`) are read-only for W5 except the one-line change to pass `PLATFORM_BLOCK_CATALOG` if the
editor's API needs it. `site/server.ts` / `main.ts` stay the lead's (S2 plugs in through `center-handler.ts`).
`cms/center/contracts.ts` is the lead's (A5 implements, the preview controller consumes). A5 owns the data in
`site_publications`; S2 only reads it. `core/layout/menu.ts` is W5's for its two items in Phase 3.

## Phase 4 (portal) — step 0 `p4-0` contracts

Source of truth: `docs/SAAS-DESIGN.md` §7 (the portal), §2.5 (tenant `0014_portal`), §1.3 (cross-base links: staff
links to `/portal` are ABSOLUTE URLs with full page loads), §3.7 (OTP), §9 «Phase 4». The design predates Phases 1–3;
everything below is reconciled with the code AS BUILT and every difference is listed under «Deviations». Everything
exists on branch **`saas-p4-0`** (from int 142aede = production 3abd75e + Phase 3 live with the center-site switch ON +
docs), compiles and is covered by tests. Work packages build behind it and change ONLY their own files (table at the
end); a needed change to a p4-0 file goes to the lead with the exact diff in the WP's final report.

**The invariant every WP keeps: a center whose portal is not OPEN sees ZERO change.** The portal is OPEN only when the
platform made it AVAILABLE to the center (platform setting `portal`, default: no center) AND the center switched it on
(`portal_settings.enabled`, default off, only after the processor notice) AND the center is not `billing_only`.
Otherwise: `/portal/**` shows the neutral page «البوابة غير مفعّلة لهذا المركز»; every `/api/portal/**` call answers
404 `portal_disabled`; `/api/portal-admin/**` answers 404 too until the portal is available; the staff app shows no
portal tab, no portal settings section, no portal permission in the roles editor; `/`, `/login`, `/admin`, `/pos`,
`/kiosk`, `/r/:token`, `/s/:token`, `/print/*`, the center websites and the desktop app behave exactly as today.

### Shared (`@ecms/shared`; read-only for every WP except P1's wording in `portal-notices.ts`)
- **`portal.ts`** (plain TS, no zod — any chunk): `PORTAL_LIMITS` (access 15 min; refresh 60 days sliding; ≤ 5 sessions
  per identity; login links 24 h; 10 failures an hour lock a phone 60 min; 30 link redemptions per IP hash an hour; the
  center's daily code cap 50 default, ≤ 5000; ≤ 4 second guardians a student; retention 180 / 2 / 7 days; 50 attendance
  rows a page), `PORTAL_REFRESH_COOKIE` `__Host-ecms_prt` (+ `ecms_prt` on plain-http development), `portalAudience(id)` =
  `p:<id>`, `PORTAL_PATHS` (`/portal`, `/portal/login`, `/portal/s/:id`, `/portal/devices`), **`portalLoginUrl(origin,
  token)`** = `https://<center host>/portal/login#t=<token>` (the token in the FRAGMENT), `PORTAL_LINK_TOKEN_RE` (43
  base64url), `PORTAL_PHONE_RE` (E.164 Egyptian mobile), `maskPortalPhone()` (`010****5678`, the user's own only).
  Settings: `PORTAL_SECTIONS` (attendance, marks, results, exams, schedule, lms — all on), `PORTAL_MONEY_SECTIONS`
  (balance, receipts — `showMoney`, off), `PORTAL_STUDENT_STATUSES`, `DEFAULT_PORTAL_SETTINGS` (= the 0014 column
  defaults), `PortalSectionsView` / `portalSectionsView()`, `PortalSettingsDto` / `PortalSettingsWrite`,
  `PortalAcceptNoticeRequest`. The platform's availability: `PortalPlatformSetting` + `portalAvailableFor()`;
  `PortalBootFlags`. Sign-in: `PortalAuthConfig`, `PortalOtpRequest` / `Response`, `PortalOtpVerifyRequest`,
  `PortalLinkRequest`, `PortalAuthResponse` (`{accessToken, expiresIn, me}`), `PortalMe`, `PortalNoticeAcceptRequest`,
  `PortalSessionDto`. Data (A7): `PortalChild` (`via` guardian | student | contact), `PortalChildrenResponse`,
  `PortalSessionRef`, `PortalOverview`, `PortalAttendanceResponse` / `Row` (`PortalAttendanceStatus` incl. `covered`),
  `PortalMarksResponse`, `PortalExamsResponse`, `PortalResultsResponse` (= `PublicResultsData`), `PortalScheduleResponse`,
  `PortalLmsResponse` (statuses only), `PortalBalanceResponse`, `PortalReceiptsResponse` (absolute `/r/<token>` links),
  `PORTAL_ROUTE_KEYS` (the access log's keys). Staff (W7 / A6 / A7): `PortalContactDto` / `Create`, `PortalBlockDto` /
  `Create`, `PortalLoginLinkCreate` / `PortalLoginLinkResponse` (`url` absolute, `message` for wa.me), `PortalLinkedPhone`,
  `PortalStudentAccessDto`, `PortalAdminSessionDto`. `PortalWebManifest`. **`PORTAL_ERRORS`** (status + bilingual message:
  `portal_disabled` 404, `portal_no_access` 401, `portal_revoked` 401, `portal_locked` 429, `portal_link_invalid` 400,
  `portal_otp_unavailable` 503, `portal_notice_required` 403, `portal_notice_outdated` 409 (integration),
  `portal_section_off` 404, `portal_student_not_found` 404,
  `portal_processor_notice_required` 409, `portal_owner_only` 403, `portal_contact_exists` 409, `portal_contacts_full`
  422, `portal_phone_not_linked` 422; token errors stay the staff's, code errors the commerce OTP's). **The leak check
  `forbiddenPortalKeys(payload, {money})`** over `PORTAL_FORBIDDEN_KEYS` (phones, WhatsApp, guardian name, national ID,
  notes, tokens, hashes, teacher ids / phones, shares, salaries, other students…) and `PORTAL_MONEY_KEYS` (allowed only
  with `showMoney`). `PORTAL_PERMS`.
- **`portal-notices.ts`** — versioned, CMS-free legal texts (Arabic Egyptian MSA + English; `{{center}}` only):
  `PORTAL_PRIVACY_NOTICE` (v1, «إشعار الخصوصية», at a phone's first login) and `PORTAL_PROCESSOR_NOTICE` (v1, «إشعار
  معالجة البيانات», the owner accepts it before the switch), `renderPortalNotice()`, `PORTAL_TERMS_PATH`. **P1 owns the
  wording**: a change is a new entry with `version + 1`, never an edit of an accepted version.
- **`portal-schemas.ts`** (zod; the API and lazy chunks only): `portalPhoneSchema` (any Egyptian format → E.164; a
  landline is `invalid_phone`), `PortalOtpRequestSchema`, `PortalOtpVerifySchema`, `PortalLinkSchema`,
  `PortalNoticeAcceptSchema`, `PortalSettingsWriteSchema` (strict), `PortalAcceptNoticeSchema`,
  `PortalContactCreateSchema`, `PortalBlockCreateSchema`, `PortalLoginLinkCreateSchema`.
- **`routes.ts`** — **`API.portal.*`** (`auth.{config, manifest, request, verify, refresh, logout, link}`, `me`, `notice`,
  `sessions`, `session(id)`, `children`, `student(id).{overview, attendance, marks, results, exams, schedule, lms,
  balance, receipts}`) and **`API.portalAdmin.*`** (`settings`, `acceptNotice`, `student(id)`, `contacts`, `contact(id)`,
  `blocks`, `block(id)`, `links`, `sessions`, `identitySessions(identityId)`) — every comment names its DTO, permission and
  owner. **`testids.ts`** `TID.portal.*` (W6) and `TID.portalAdmin.*` (W7).
- **`perms.ts`** — `SPECIAL_PERMS['portal:manage']` «إدارة بوابة الطلاب وأولياء الأمور» and `['portal:access']` «إدارة
  دخول الطلاب وأولياء الأمور إلى البوابة»; `canManagePortal()` / `canManagePortalAccess()` (never a teacher-limited user).
  `SEEDED_ROLES`: **admin** + both; **secretary** (the front desk; there is no `reception` role) + `portal:access`.
- **`api.ts`** `BootResponse.portal?: PortalBootFlags`. **`platform-settings.ts`** key **`portal`**
  (`PortalPlatformSettingsSchema` `{allCenters, tenantIds}`, default `{false, []}`; no platform migration: a missing row
  reads as the default; the console's generic `GET|PUT API.platform.settings('portal')` already serves it).
- **`site/center-dto.ts`** — `CenterSiteHeader.portalLogin?` and `CenterSitePayload.portalOpen?` (both optional: absent =
  off), the contract of the site header's «بوابة أولياء الأمور» link (W7).
- Tests: `packages/shared/test/portal.spec.ts`.

### Database: tenant `drizzle/tenant/0014_portal.sql` + `db/tenant.schema.ts`
NEW TABLES ONLY: `portal_settings` (singleton `id = 1`, **inserted by the migration** with the portal OFF; CHECKs: the
statuses ⊆ the four, ≥ 1; the cap 0–5000; **`not enabled or processor_notice_version is not null`**), `portal_identities`
(UNIQUE E.164 mobile + CHECK, status active | disabled, `token_version`, the accepted privacy notice version + time,
lang, last login), `portal_sessions` (the `user_sessions` shape + `device_label`, `ua_hash`, `ip_hash`, `last_used_at`;
FK identity CASCADE), `portal_contacts` (FK students CASCADE, UNIQUE (student, phone), phone CHECK), `portal_blocks`
(`id` + UNIQUE (phone, student), FK students CASCADE, reason, `blocked_by`, `blocked_at`), `portal_login_links` (token
sha256 UNIQUE, phone, the issuing page's `student_id` — a plain id —, creator, 24 h CHECK `expires_at > created_at`,
`used_at`), `portal_access_log` (bigint id, FK identity CASCADE, plain `student_id`, `route_key`, `at`; never a phone),
`portal_auth_attempts` (bigint id, kind `otp_request | otp_verify | link`, `phone_hash`, `ip_hash` — HMACs only —,
`success`, `at`). Data: system `admin` + `portal:manage`, `portal:access`; system `secretary` + `portal:access` —
appended only where missing, a center's own roles untouched. NOWAIT preamble on `students` (SHARE ROW EXCLUSIVE for the
two FKs; retried 60 s). Idempotent; spec **`apps/api/test/portal/migration-0014.int.spec.ts`** (from 0013 with seeded
roles, three runs, a later migrate no-op, the grants, every check, the cascades, NOWAIT). **Production is at tenant
0013 / platform 0007**: `scripts/deploy.sh` runs 0014 on every center (expand-only); no platform migration.
**OTP challenges stay in the PLATFORM's `otp_challenges`** (purpose `portal_login` + `tenant_id`; Phase 1 built the
per-center counting and the 60 / hour IP group): one code path, nothing in the tenant DB.

### API wiring
- **The gate — `auth/decorators.ts`** one key **`ecms:portal`** (`PORTAL_GATE`, three values) + `ecms:portal-notice`:
  **`@PortalPublic()`** (`/api/portal/auth/*`: = `@Public()` + `public`), **`@PortalApi(opts?)`** (every other
  `/api/portal/*`: `session`; `{notice: false}` = callable before the privacy notice), **`@PortalStaff()`**
  (`/api/portal-admin/*`: `staff`, with `@Can('portal:manage' | 'portal:access')`).
- **`portal/portal-auth.guard.ts` `PortalAuthGuard`** — global, in AuthModule right after JwtAuthGuard (order: RouteKind →
  throttler → JwtAuthGuard → **PortalAuthGuard** → SubscriptionAccess → Permissions). Untagged routes: untouched.
  `public`: the portal OPEN (`portal/portal-state.ts` `portalState()`: available + enabled + not billing_only, read on
  every request, fail-closed) else 404 `portal_disabled`. `session`: OPEN, then the Bearer is verified as a PORTAL token
  (`PortalTokens.verify`, audience `p:<tenantId>`; a staff / console / other center's token → 401 `token_invalid`; no
  token → 401 `unauthenticated`), the identity exists (else `token_invalid`), is active (else 401 `portal_revoked`), is at
  the token's `token_version` (else 401 `token_revoked`), whose device's refresh family (`fam`) is live — a
  `portal_sessions` row of that family and identity, not revoked, not expired (else 401 `token_revoked`; integration) —,
  sees ≥ 1 student NOW through `PORTAL_ACCESS_RESOLVER` (else 401
  `portal_no_access`), and — unless `{notice: false}` — accepted the current `PORTAL_PRIVACY_NOTICE` (else 403
  `portal_notice_required`); then **`ctx().portal`** = `PortalPrincipal` `{identityId, phoneE164, tokenVersion, familyId,
  acceptedNoticeVersion, studentIds, settings}` and `ctx().user` stays UNSET (every staff check refuses a portal
  request). `staff`: the platform's availability, else 404 `portal_disabled`; the staff token and `@Can` as on every
  staff route. **`JwtAuthGuard`** skips `session` routes (a staff token never opens one) and never accepts a portal token
  (audience).
- **`portal/portal-token.ts` `PortalTokens`** (exported by AuthModule) — `sign(tenantId, {identityId, tokenVersion,
  familyId})` / `verify(token, tenantId)`: HS256, 15 min, claims `{sub, aud: 'p:<id>', ver, fam}` (`fam` = the device's
  refresh family: «الأجهزة» marks `current`).
- **`portal/contracts.ts`** — `PortalPrincipal`, `PortalSettingsRow`, **`PortalAccessResolver`** (`studentIdsFor(conn,
  phone, settings)`, `linksFor(…)` — the rule in its comment) + **`PORTAL_ACCESS_RESOLVER`** (A7's provider in
  `PortalDataModule`, found lazily by the guard; the p4-0 stub sees nothing), `currentPortal()`,
  **`PORTAL_REFRESH_TTL_MS`** (60 days).
- **`portal/portal-http.ts`** — `portalError(code)` (PORTAL_ERRORS), the cookie helpers `portalRefreshCookieName()`,
  `set/clear/has/readPortalRefreshCookie()` (HttpOnly, Secure in production, SameSite=Strict, Path=/, host-only; never
  the staff's `__Host-ecms_rt`). The cookie endpoints call `assertSameOriginApiCall()` (`X-ECMS: 1` + Origin).
- **`auth/refresh-tokens.ts`** — `new RefreshTokens(store, now?, ttlMs?)`: the portal passes `PORTAL_REFRESH_TTL_MS`
  (every rotation restarts it = sliding); family reuse detection and stale families exactly as the staff's.
- **`commerce/otp/**`** (the seam) — `OtpSendInput.budgetCap` (the center's `daily_otp_cap`; the budget is the smaller of
  it and `platform_settings.otp.budgets.portalPerCenterDaily`); a `portal_login` send without `tenantId` throws; budget
  alerts per center (`otpBudgetSubject()` = `portal_login:t<id>`). `budgetOf(purpose, otp, cap?)`,
  `otpSendDecision(…, cap?)`.
- **`core/http/portal-headers.ts`** (in `configureApp()`): `/api/portal*` and `/api/portal-admin*` answer
  `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow` before anything runs (errors and unknown paths
  included). **`core/http/request-log.ts` `redactPath()`**: a `t=` parameter (query or fragment: the login link) →
  `:token`.
- **`auth/boot.controller.ts`** — `portal: {available, enabled}` on center hosts (one platform read; the center's switch
  only when available; false on any failure). Integration: `?portal=1` (`API.bootPortal`) adds `portalConfig` (=
  GET config, `portal/portal-config.ts`) while the portal is OPEN — a `/portal/**` page starts with one call.
- **`portal/portal.module.ts` `PortalModule`** (in AppModule): imports `PortalAuthModule` (A6) and `PortalDataModule`
  (A7); the lead's **`PortalPublicController`** (complete): `GET /api/portal/auth/config` (`PortalAuthConfig`: name, logo,
  the website's theme tokens `resolveCenterTheme(site_settings)`, OTP availability `OtpService.deliveryAvailable()`, SMS
  fallback, the notice version, the manifest URL) and `GET /api/portal/auth/manifest` (`application/manifest+json`);
  registers P1's `purgePortalData` on the daily center pass (`registerDailyCenterHook`).
- **Skeletons (501 `not_implemented`, final paths / methods / gates / permissions)** — A6: `portal/auth/
  portal-auth.controller.ts` (request, verify, refresh, logout, link), `portal-me.controller.ts` (me, me/notice,
  sessions GET / DELETE, sessions/:id DELETE), `portal-links-admin.controller.ts` (links POST, sessions GET / DELETE,
  sessions/:identityId DELETE), `portal-auth.module.ts`; A7: `portal/data/portal-data.controller.ts` (children +
  `student/:id/*`), `portal-admin.controller.ts` (settings GET / PUT, settings/accept-notice, students/:id, contacts,
  contacts/:id, blocks, blocks/:id), `access.service.ts` (the resolver stub), `portal-data.module.ts`; P1:
  `portal/retention.ts`. Each controller's header comment is its contract (status codes, rules, DTOs).
- Route inventory: the snapshot lists every portal route; `route-inventory.spec.ts` «the portal (Phase 4)» enforces the
  three gates on their prefixes (and nowhere else) and the five notice-exempt routes; `access-decisions.spec.ts` leaves
  `session` routes to the portal gate and lists the nine `/api/portal-admin` writes as refused in read_only.
- Specs: `apps/api/test/portal/{gate.int,seams,migration-0014.int}.spec.ts` (+ `fixtures.ts`, `admin-db.ts`): the
  closed portal everywhere, the boot flags, config + manifest, no-store / noindex, and **both directions of the token
  isolation** (staff / console / other-center tokens on portal routes; portal tokens on staff routes), the identity
  checks, `portal_no_access` on the next call, the notice first, switching off ends sessions.

### Web
- **`app.routes.ts`** — `{ path: 'portal', canMatch: [centerHostOnly], loadChildren: → features/portal/portal.routes.ts
  PORTAL_ROUTES }` ABOVE the paywall block and outside every staff shell (no staff guard). **`core/http/public-link.ts`**
  `SESSION_FREE_PATH` gains `/portal` (no staff session restore). **`core/api/api.interceptor.ts`**: `/api/portal/*`
  (`isPortalApiUrl`) gets `Accept-Language` only — never a staff token, never the staff refresh (`/api/portal-admin` is a
  staff call). **`AppContext.portal()`** = `{available, enabled}` from the boot (integration: on `/portal/**` the boot is
  `API.bootPortal` and `takePortalConfig()` hands its config to the portal shell once).
- **W6's placeholders** (`features/portal/{portal.routes,portal-shell,portal-placeholder.page}.ts`): closed by the boot
  (`AppContext.portal().enabled` false or a `billing_only` center) → the neutral page (`TID.portal.disabled`) at once
  with NO API call (a 404 would be a console error); else `API.portal.auth.config` first — any failure → the same page
  and nothing else —; it sets
  noindex / no-referrer (`usePublicLinkMeta()`), uses the `portal` i18n scope. `portal-boundary.spec.ts`: nothing under
  `features/portal/**` imports the engine, the staff layout / session / API client or another feature, and the route is
  lazy, center-only, above the paywall and the shell.
- **The engine form extension slot — `engine/form/form-extensions.ts`** (`FormExtension {key, model, title, icon,
  visible(), load(), testId?}`, `FORM_EXTENSIONS` token, `formExtensionsFor()`) + **`form-extension-outlet.ts`**
  (`<ecms-form-extension [extension] [recordId]>`: the lazy panel with `recordId` as its input). The generic `FormView`
  draws visible extensions as cards for a saved record; the student page draws them as tabs after its own
  (`StudentTabKey = StudentTab | 'ext:<key>'`). The registrations: **`features/form-extensions.ts`
  `FORM_EXTENSION_LIST`** (the token's default — only record pages, lazy chunks, read it: the initial bundle carries
  none of it; test ids are literals there, no `TID` import): `portal` on `student` → W7's
  `features/portal-admin/student-portal-panel.ts`, visible only while `AppContext.portal().enabled` and
  `canManagePortalAccess`.
- **The center-settings section registry slot — `features/settings/center/extra-sections.ts`
  `EXTRA_SETTINGS_SECTIONS`** (`{key, icon, allowed(user), visible(), load()}`), merged by `center-settings.page.ts` after
  its own sections and drawn lazily (`NgComponentOutlet`); titles from `settings.center.sections|hints.<key>` (p4-0 added
  `portal`). The registration: `portal` → W7's `features/settings/center/portal.section.ts`, `canManagePortal`, only
  while `AppContext.portal().available`. The roles editor lists `portal:*` only while available (a role keeps what it holds).
- i18n scope **`portal`** (`public/i18n/portal/{ar,en}.json`: title, the neutral page).
- Specs: `portal-boundary.spec.ts`, `features/form-extensions.spec.ts`, the interceptor and `SESSION_FREE_PATH` specs.

### Caddy, robots, logs (no change needed — verified)
`/portal*` is not a SITE_PATH: on center hosts it is the SPA's `index.html` in BOTH center states (`center`,
`center_site`); the center's robots.txt (`ROBOTS_DISALLOW.center`, ecms-site) already disallows `/portal`; the API's
portal answers carry no-store + noindex; the login token rides in the URL fragment, which never reaches Caddy's log, a
server or a Referer (and `redactPath` covers it anyway). The portal pages set `noindex` and `no-referrer` themselves.

### Gates (p4-0, 2026-10-12)
Typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on fresh throw-away DBs: 343 files, 3751
passed / 14 skipped / 0 failed (`--maxWorkers=6`; at full parallelism three runs each met ONE known load flake — the
signup starter check, a refresher `afterAll`, R1's transport fault — each green alone). `npm run migrate` on a throw-away
platform at 0007 + a center provisioned by the production code (142aede) at 0013: 0014 applied (admin +2, secretary +1
permissions, the settings row OFF), the rerun a no-op. Production ng build: initial **982.74 kB** (+3.89 over 978.85:
`API.portal*` and the two permissions; the portal is lazy — its route chunk 0.6 kB, its shell's path 33.7 kB with no
staff code). e2e: full, pos, kiosk, receipt, marks 5/5 (dev server); the front door (center_site) 64 passed / 1 skipped.
Browser through the door: a closed portal shows the neutral page on `/portal`, `/portal/login`, `/portal/s/1`,
`/portal/devices` at 390 and 1440 with 0 console errors and NO API call; open, the config / manifest answer and the
placeholders render; the staff side shows nothing (unavailable), the settings section + roles permissions (available),
and the student tab with W7's placeholder panel (enabled), 0 console errors.

### Deviations from `docs/SAAS-DESIGN.md` (decided at p4-0)
1. **The platform's availability gate** (new): platform setting `portal` `{allCenters, tenantIds}`, default none. The
   portal exists for a center only once listed (the pilot: demo), so the release changes nothing for live centers, and
   clearing it closes every portal at once. Staff see the portal's settings section only once available, the student
   tab only once enabled (`BootResponse.portal`). W7 adds the console's section for the key.
2. **One gate key, three values** instead of a lone `@PortalApi`: `@PortalPublic` (`/api/portal/auth/*`), `@PortalApi`
   (sessions), `@PortalStaff` (`/api/portal-admin/*`). A closed portal answers **404 `portal_disabled`** on every portal
   route; a `billing_only` center's portal is closed like its app (read_only keeps it open: guardians only read). The
   privacy notice is enforced by the guard (403 `portal_notice_required`), not by each controller.
3. **OTP purpose `portal_login`** (Phase 1's name; §3.7 said `portal`), in the platform `otp_challenges`. The center's
   `daily_otp_cap` can only lower the platform's per-center budget (`budgetCap`); alerts per center.
4. **Failures are counted in `portal_auth_attempts`** (phone hash / ip hash) instead of `portal_identities.failed_otps` /
   `locked_until`: an unknown phone is locked exactly like a known one (no identity to create, nothing to leak), link
   redemptions are counted too.
5. **`portal_settings`**: `channels text[] {whatsapp, sms}` → **`sms_fallback boolean DEFAULT false`** (§7: SMS "when the
   center enables it"; WhatsApp always first; the platform-wide order stays `platform_settings.otp.portalChannels`);
   `sections` = the six switchable sections, the money pair is **`show_money` (false)**; `notice_version` → the shared
   versioned `PORTAL_PRIVACY_NOTICE` (CMS-free, one text for every center); **the processor notice** columns + the DB
   check `enabled → accepted` (accepted by the center OWNER only); `daily_otp_cap` 50 (≤ 5000). **`allow_students`
   DEFAULT false** (decided at the Phase 4 integration, before 0014 reached production; the design said true): a
   student's own number opens the portal only once the center switches it on.
6. **`portal_blocks`** gets an `id` (UNIQUE (phone, student) instead of the PK): staff remove a block by id — a phone
   never travels in a URL; `by` / `at` → `blocked_by` / `blocked_at`. **`portal_login_links`** + `student_id` (plain),
   `created_at`. **`portal_identities`** + `updated_at`.
7. **Permissions**: `portal:manage` (admin, as designed) **+ `portal:access`** (admin + secretary): the front desk issues
   login links, second guardians and blocks from the student page; settings stay `portal:manage`.
8. **Endpoints**: the per-student sections are `GET /api/portal/student/:id/<section>`; added `GET
   /api/portal/auth/{config,manifest}` (public, the lead's), `GET /api/portal/me`, `POST /api/portal/me/notice`, `DELETE
   /api/portal/sessions/:id`, staff `GET /api/portal-admin/students/:id` (the panel), `POST
   /api/portal-admin/settings/accept-notice`, `DELETE /api/portal-admin/{contacts,blocks}/:id`, `DELETE
   /api/portal-admin/sessions[/:identityId]`.
9. **The access token carries `fam`** (its device's refresh family) for «الأجهزة».
10. **The manifest is the API's** (`/api/portal/auth/manifest`, per center: name, theme colour, the logo + the app's
    marks), linked by W6 at runtime — `index.html` is shared with the staff app.
11. **The portal's look = the website's theme tokens** (`site_settings`, Phase 3; the default «إشارة» when never set),
    delivered in `PortalAuthConfig.theme`; W6 applies them (`core/theme/**`).
12. **The form extension slot is a DI registry** (`FORM_EXTENSIONS`, lazy panels) and the center-settings slot a lazy
    registry (`EXTRA_SETTINGS_SECTIONS`): W7 never edits `center-settings.page.ts` or the student page (§9 gave W7 the page).
13. **The site header link** is `CenterSiteHeader.portalLogin` + `CenterSitePayload.portalOpen` (drawn only while open);
    W7 implements it across the Phase 3 files listed in the table (their Phase 3 owners are done).
14. **Retention** (P1): access log 180 days (R18), auth attempts 2 days (R20), login links 7 days after use / expiry
    (R21), dead refresh families 7 days after they died — a live family's rows kept (R22), active identities 12 months
    after the last sign-in once nothing refers to them (R23); contacts / blocks / settings never by time (R24); bounded
    batches on the daily center pass (docs/PORTAL.md §9).
15. `redactPath` redacts any `t=` parameter (query or fragment), not only on `/portal/login`.

### Phase 4 integration (`saas-p4-int`, the lead) — the API side (A6 + A7 + P1)

Merged with `--no-ff` A6 (`7764c5d`), A7 (`93d2934`) and P1 (`3f74015`), all from `191d484`: no conflicts. W6 (portal
web) and W7 (staff UI) merge later onto this branch. The WPs' contract requests:

- **`gate.int.spec.ts`** now runs A6's and A7's bodies behind the gate: staff settings 200 `{available: true, enabled:
  false}` while available-not-on (secretary 200, PUT still 403, teacher / accountant 403); `verify` and `me/notice`
  without a body 422 `validation`; `me` and `sessions` 200 before the notice; `children` 200 with the guardian's child
  (`via: 'guardian'`). The closed portal (404 `portal_disabled` everywhere, the staff's too while unavailable), the
  locked center, no-store / noindex and both directions of the token isolation are unchanged.
- **`PORTAL_ERRORS.portal_notice_outdated`** (409, A6's wording; `details.current` = the current version): `POST
  me/notice` with any other version. `PortalMeController` answers it with `portalError()`.
- **`PortalSectionsView.balance?` / `.receipts?`** are optional and **`portalSectionsView()`** gives the six switchable
  sections exactly (a key missing from the stored JSON reads as on, an unknown key is dropped) plus the money pair
  ONLY while `showMoney` — absent otherwise, never `false` (`forbiddenPortalKeys` counts them as money keys); the SPA
  reads a missing key as off. A7's local copy is gone.
- **An access token lives only while its device's refresh family is live** (A6's request 3, `PortalAuthGuard`): after
  the `token_version` check, a `portal_sessions` row of the token's `fam` AND identity, not revoked, not expired, must
  exist (one round trip with the identity read: an `exists` on `portal_sessions_family_idx`), else 401
  `token_revoked`. So logout, «تسجيل الخروج من الأجهزة الأخرى», ending one device, the 5-session cap, refresh-token
  reuse and an expired family end the device's access AT ONCE, not after ≤ 15 minutes; a rotation keeps the family
  (the token in flight stays valid). Specs: `gate.int` (unknown / revoked / expired / another identity's family) and
  the lead's `apps/api/test/portal/live-family.int.spec.ts` over A6's real sign-in flows. **A test world that signs
  portal tokens itself must give them a live family** (A7's `data/world.ts` inserts `world-fam-<phone>` rows on first
  use; the panel spec drops them before counting devices).
- **Verified:** A6's staff login link refuses through `PORTAL_ACCESS_RESOLVER.linksFor` (422 `portal_phone_not_linked`,
  a blocked pair included); `PortalMe.studentCount` = the guard's live `studentIds.length` (me, notice) and the
  resolver's answer at sign-in / refresh.
- **P1 merged** (`saas-pv1` `3f74015`, `--no-ff`, no conflicts): `retention.ts` `purgePortalData` (deviation 14 as
  built), the v1 notice wording, `docs/PORTAL.md` + `docs/PRIVACY.md` R18, R20–R24. The access log has ONE deleter:
  `purgePortalData` (R18); A7's duplicate `purgeAccessLog` and its spec case were removed. P1 keeps a LIVE family's
  rows (reuse detection) and deletes only dead families' — a live family's live row is that device's access now.
- **`allow_students` defaults to OFF** (the owner's decision on P1's open item; 0014 is not in production yet):
  `0014_portal.sql` (+ its snapshot) `DEFAULT false`, `DEFAULT_PORTAL_SETTINGS.allowStudents = false`; the specs that
  need a student's own number set it explicitly (A6's world, A7's panel spec); `migration-0014`, `gate.int` and A7's
  settings DTO spec expect the new default.

**A7's choices, accepted:**
1. Second guardians (`portal_contacts`) are NOT affected by `allowGuardians`: the switch covers the record's
   `students.guardian_phone`; a contact is added by staff on purpose for one student and removed the same way.
2. A block on a phone no longer linked to the student is not shown on the student panel (the row stays in
   `portal_blocks` and applies again if the phone is linked again).
3. The contact and block create schemas strip unknown keys (zod's default); only `PortalSettingsWriteSchema` is strict.

**For the later merges:** W6 — `X-ECMS: 1` on every auth POST; `config.otp.available` first (503
`portal_otp_unavailable` → «اطلب رابط الدخول من المركز»); 429 `portal_locked`; 409 `portal_notice_outdated` → reload
the notice; refresh 204 without a cookie; the link page posts `{token}` from `#t=`; 401 `token_revoked` /
`portal_no_access` / `portal_revoked` end the session (back to `/portal/login`); a missing `sections.balance` /
`.receipts` is off; LMS months are `YYYY-MM`; receipts include voided ones (`state: 'void'`). W7 — `DELETE
/api/portal-admin/sessions/:identityId` takes `PortalStudentAccessDto.phones[].identity.id`; ending a phone–student
pair is A7's block; deleting a missing contact / block is 404 `not_found`; the guardian relation is the raw
`guardian_relation` key (e.g. `father`); accept-notice is OWNER only (403 `portal_owner_only`); ≤ 4 contacts a student;
`POST /api/portal-admin/links` → `{url, expiresAt, message}` (absolute, `#t=`, 24 h, one use, a new link ends the
phone's earlier unused one); `allowStudents` is OFF by default (a center switches it on in the settings section).

**Gates (API side, 2026-10-15):** typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on fresh
throw-away `p4i` databases (`--maxWorkers=6`): 354 files, **3859 passed / 14 skipped / 0 failed** (the run before met
three load flakes, each green alone: `center-site/pages.int` afterAll, `portal/data/perf.int` afterAll — now 120 s —
and `portal/auth/limits.int`'s timing median under load); the portal specs alone 16 files / 172 tests (P1's retention
14 included); script specs with the real Caddy 145 passed / 3 skipped (one run met `caddy.spec`'s 2 s-retry timing,
green alone and on rerun). `npm run migrate` on a throw-away platform at 0007 + a center provisioned by the production
code at 0013: 0014 applied (admin +2, secretary +1 permissions, the settings row OFF with `allow_students` false), the
rerun a no-op. API end-to-end on a local stack (API :3346 from `dist`, the center above): 79/79 — closed everywhere
(boot, config, staff 404, no-store / noindex) → the console lists the center → 409 before the processor notice → the
owner accepts and enables → the panel → a link for an unlinked pair 422 → the staff link (absolute, `#t=`, sha256 only)
→ redeemed once (second time 400) → 403 before the privacy notice, 409 `portal_notice_outdated` → accepted → children
= exactly the two → every section of both 200 with `forbiddenPortalKeys` empty, money 404 → a third family's child 404
on every route (= an unknown id) → money on (balance, receipts with absolute `/r/` links) and off → blocking the pair
404 at once, both pairs 401 `portal_no_access`, unblocked back → a rotation keeps the token in flight → logout: the old
access token 401 `token_revoked` at once → tokens never cross; the access log has rows and no phone; no error logged.

### Phase 4 integration — the screens (W7 + W6)

Merged with `--no-ff` W7 (`c330b23`) then W6 (`f63ffd8`) onto the API side: no conflicts (W7's one field in
`cms/center/{schemas,snapshot,pages.service,refresher}.ts` kept). The lead's requests:

- **Playwright:** `BOTH = /\/(admin-console|route-move|website|portal|portal-admin)\.spec\.ts$/`. **TIDs:**
  `TID.portal.devicesLink`; `TID.portalAdmin.{endStudentSessions, phoneActions(i), blockConfirm, agree, state,
  moneyWarning}` replace W7's literals (templates and `e2e/portal-admin.spec.ts`).
- **The site header's portal link follows at once:** saving the platform's `portal` marks (after the commit) the
  published center sites whose availability changed (`platform-settings.service.ts`); `portalOpen` is false for a
  locked (`billing_only`) center (`sitePortalOpen` reads `tenants.access`), and the refresher's availability watch marks
  a center whose access changed, so the key comes back on unlock. Specs: `platform-admin/settings.int`,
  `center-site/portal-open.int`.
- **The notices:** W6 and W7 render P1's v1 texts paragraph by paragraph (`renderPortalNotice`, no fixed count — privacy
  7, processor 8); the e2e checks every paragraph of the current text.
- **The portal's startup** (lead files): `/api/boot?portal=1` brings the config (above); on `/portal/**` the app
  initializer starts the portal's texts (`ar` + `portal/ar`) with the boot, and `app/portal-preload.ts` (called by
  `main.ts`, dynamic imports only — `portal-boundary.spec.ts`) starts the portal's routes / shell / page chunks with the
  bootstrap; the shell takes the boot's config (`AppContext.takePortalConfig()`) and yields once before applying the
  center's theme. Initial bundle 983.75 kB (+1.0 over 982.74).
- **Fixes found on the way:** the login page kept the reason a session ended only until something asked again (the
  refused refresh clears the cookie; the next refresh's 204 wiped «لم يعد هذا الرقم مرتبطًا…») — `PortalSession.end()`
  keeps it; W7's settings unit spec and its e2e stand-in follow `allowStudents` OFF by default.

**Lighthouse mobile** (median of 3; signed-in pages through W6's mock API server behind the door). W6's method — the
plain-HTTP door, i.e. HTTP/1.1: `/portal` 74, `/portal/s/101` 78, `/portal/devices` 79, `/portal/login` 72 (before
the startup work on this machine: 78 / 78 / 78 / 77; W6: 77 / 78 / 79 / 75 — the same band; LCP −0.2 to −0.35 s, TBT
moves with where the bootstrap's long task falls against FCP). The same build behind a TLS proxy (HTTP/2, as production
serves it): **92 / 93 / 92 / 91** (before: 92 / 92 / 91 / 90); the staff `/login` 86–89 either way (before 86–90; on
HTTP/1.1 72 vs 73) — unchanged. **What ≥ 90 needs on the HTTP/1.1 door:** Lantern caps HTTP/1.1 at 6 connections per
host and the portal's first load is ~70 module requests (~45 initial + ~25 lazy, the staff app's initial bundle
included); that is the LCP floor (~4.7–5 s) whatever the API chain. Reaching 90 there needs a separate lean portal entry
(its own small initial bundle without the staff app's code) — an architecture change, not done; production's HTTP/2
already scores ≥ 90.

**Gates (screens, 2026-10-15):** typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on fresh
`p4i` databases: 370 files, **3969 passed / 14 skipped / 0 failed**. Production build: initial **983.75 kB** (238.21 kB
transfer). Door project (`center_site`, `E2E_PORTAL_API=1`, OTP_DELIVERY=log + the fake Odoo `/__otp`): **80 passed /
1 skipped** (the seed spec), part B of `portal` and `portal-admin` included; rerun after the last fix: portal +
portal-admin + links-regression 22/22. Chromium core suites (dev server): full, pos, kiosk, receipt, marks **5/5**. A
browser run at 390 px through the door against the real API (screenshots reviewed): the console lists the center →
the owner accepts the processor notice and switches the portal on → the staff send a link from the student's
«البوابة» tab (QR, wa.me, absolute URL) → the guardian opens it (the fragment gone) → the privacy notice (7 paragraphs)
→ exactly the two children → every tab → another family's child «غير متاح» → «الأجهزة» → the staff block one pair (one
child left) then the other → the guardian is signed out with «لم يعد هذا الرقم مرتبطًا بأي طالب…»; no horizontal
scroll; console errors only the two answers the run asked for on purpose (the other family's 404, the cut-off's 401).

### Phase 4 independent review (`saas-p4-review`, from `saas-p4-int` 9637b7c)

Contract changes made by the review's fixes (each with its failing test first, `apps/api/test/portal/review/**`):
- **R1 — a phone's code allowance is per center for the portal** (`commerce/otp/otp.service.ts countSends`): the
  per-phone windows (3 / 15 min, 6 / day) of a `portal_login` send count the portal's sends of THIS center only;
  signup and find-center count their own two purposes together, never the portal's. Before, six public requests on any
  open portal (any number, no code needed) locked that number out of codes for 24 h on every center AND on signup /
  «find my center». A6's limits spec now expects the other center to count its own. **Q4: `qa/abuse.int.spec.ts`
  («the 4th refused … on the other center») must expect 200 on the other center.**
- **R2 — a read_only center can still take access away**: `@AllowReadOnly` on `POST /api/portal-admin/blocks`,
  `DELETE /api/portal-admin/contacts/:id`, `DELETE /api/portal-admin/sessions`, `DELETE /api/portal-admin/sessions/
  :identityId` and `PUT /api/portal-admin/settings`, which in read_only saves only a change that narrows
  (`settingsWiden`: anything that opens — switching on, a sign-in way, a status, a section, money, SMS, a higher cap —
  is 402 `subscription_read_only`). What gives access (a contact, an unblock, a login link, the processor notice) stays
  402. Before, the guardians kept reading in read_only while the center had no way at all to stop them.
- **R3 — names are text**: `renderPortalNotice` and the login link's WhatsApp message (`portalLinkMessage`) insert the
  center's name (and the URL) verbatim — `$&` / `$'` in a name were read as replacement patterns, and a name holding
  `{{url}}` took the link's place.

Checked and found sound (no change): token isolation both ways (audience `p:` / `t:` / `platform`, HS256 pinned, `fam`
live-family check after logout / revocation / the cap), refresh rotation and the two-tab race (benign within the grace),
no family fixation (every sign-in is a new family; `__Host-` cookie, SameSite=Strict, host-only), CSRF on every cookie
POST (`X-ECMS` + Origin: null / foreign / missing-with-header cases; no CORS anywhere), link tokens (256 bits, sha256, one
use under a row lock, bound to the issuing student, per-center tables), IDOR on every `/api/portal/student/:id/*` and
`/api/portal-admin` route (forged / foreign / huge / negative ids → 404 / 422, never 500), the whitelist DTOs and error
bodies, the resolver's combinations (E.164 everywhere, landlines never, blocks, statuses, archive, delete mid-session),
retention (live families kept, the R23 race guarded; 300 k rows purged in 8.7 s on day one, 0.1 s after), X-Forwarded-For
spoofing through the door (Caddy replaces it: one ip hash for any spoofed value), the web side (Angular escaping only,
the `#t=` token gone before any request, internal-only return-to, no service worker), migration 0014 (idempotent, grants,
`allow_students` off) and **the previous release (142aede) on a center migrated to 0014**: boot, login, students CRUD, a
group, enrolment, sessions, attendance, an archive and a role save — all 2xx, portal rows kept.

Open product questions (no change made): (1) the center's daily code budget counts undelivered codes, so ONE IP with 50
made-up numbers (≈ 5 minutes under the in-memory throttle) leaves the center's guardians without codes for the rest of
the Cairo day (proven; login links still work) — count only delivered codes (a weak, day-bounded oracle: the request
that reaches exhaustion follows a linked number), add a per-IP daily share, or accept; (2) within one center six requests
(any IP, no code) still stop a number's codes for 24 h, two requests and ten wrong codes lock it for an hour — accept
(staff login links are the way back) or count per (number, ip); (3) switching the portal off (or the platform un-listing
the center) pauses sessions, it does not end them: switched on again, every device signed in within 60 days is back —
bump every identity's `token_version` on switch-off?; (4) R22 keeps every row of a live family (one row per page load:
~2 rows a guardian a day, never purged while the guardian keeps coming) — purge a live family's rows once expired?;
(5) the per-IP code limit (60 / hour) is platform-wide for the portal: carrier NAT at platform scale may need it per
center; (6) `/api/boot` tells an anonymous visitor `portal.available` (the pilot list) — harmless today.

Gates (review, 2026-10-15): typechecks clean (shared, api, api site, web app, web site, e2e; `apps/web/tsconfig.spec.json`
has the same pre-existing node-types errors as 9637b7c). Vitest on fresh `p4r` databases (`--maxWorkers=6`, CADDY_BIN
set): 373 files, **3979 passed / 14 skipped / 0 failed** (script specs with the real Caddy 145 passed / 3 skipped). Door
project (`center_site`, `E2E_PORTAL_API=1`, OTP_DELIVERY=log + the fake Odoo): two full runs each met load flakes in
specs outside the portal's code — run 1: 72 passed / 1 skipped / 2 failed (the no-JS lead form's 400, the console's
`page.goto` timeout) / 6 not run; run 2: 75 passed / 1 skipped / 1 failed (admin-console role homes: Playwright
`Network.getResponseBody`) / 4 not run — every one green alone (portal-admin + portal + marketing + center-site-builder
26/26, admin-console 7/7). Production build: initial 983.75 kB (unchanged).

### Phase 4 final follow-up (`saas-p4-int`, the lead) — the review's decided questions and Q4's findings

Merged with `--no-ff` `saas-p4-review` (`4db9726`) then `saas-q4` (`ed8c1e7`): no conflicts; Q4's
`qa/abuse.int.spec.ts` already expected R1 (the other center answers 200). Then, each with a spec that failed first:

**The code limits (Q1, Q2, Q5)** — `commerce/otp/otp.service.ts` `countSends`, `otp-policy.ts` `otpSendDecision`,
`portal/auth/limits.ts`; `OTP_LIMITS.perPhonePerDayPortal = 12`, `OTP_LIMITS.perIpPerDayPortal = 10` (shared). All the
portal's windows are **per center**:
- **Q2** — the portal's 3 / 15 min and 6 / day count per **(phone hash, ip hash)**; a phone gets at most **12 a day from
  any address** (`phoneDayAll`), else 429 `otp_rate_limited`. The wrong-code lock (10 an hour → 60 minutes) counts per
  **(phone, address)** (`phoneLockedUntil(conn, phoneHash, ip, now)`: the address's hashes over the 2-hour window; the
  reset by a success from that address). A stranger's requests or wrong codes from their own network no longer stop the
  guardian's codes; brute force stays bounded by ≤ 12 codes × 5 checks = **60 guesses a day** per number and center,
  whatever the addresses (`final/otp-limits.int.spec.ts` proves it with a fresh address per send and per check, resends
  included). A resend moves its challenge to the resending address. Signup and find-center keep counting per number.
- **Q1** — one address takes at most **10 codes a Cairo day of a center's budget** (`ipToday`), delivered or not,
  refused exactly like an exhausted budget: 503 `otp_budget_exhausted`, the same body for a linked and an unknown number
  (no oracle). It raises its own ops warning (`otp_budget`, subject `portal_login:t<id>:ip_share`, no address in it),
  never the budget's critical alert. A shared network (one Wi-Fi, carrier NAT) shares the share: login links never need a
  code.
- **Q5** — the per-address hourly limit (60) counts this center's sends only. At the default values the daily share
  (10) is the binding per-address limit on one center; the hour stays as the burst guard.

**Sessions (Q3, Q7)**:
- **Q3** — `PUT /api/portal-admin/settings` with `enabled` true → false (read_only included) bumps **every identity's
  `token_version`** and revokes every live `portal_sessions` row in the settings' transaction, audited as
  `portal-identity` `{allSessions: live → ended, reason: portal_off}`: switched on again, nobody is signed in (the old
  access token 401 `token_revoked`, the old cookie 401). **The platform un-listing a center and a locked
  (`billing_only`) center stay a pause** (devices resume when it is back). A7's test world signs at the identity's
  current version; A7's and Q4's «on again → the same token works» now expect the old token refused.
- **Q7** — `lockIdentitySessions()` (`pg_advisory_xact_lock(hashtext('portal_sessions'), identity)`) serializes one
  identity's refresh (in `PortalSessionStore.find`, which re-reads its row after the wait), logout (now in a
  transaction), «تسجيل الخروج من الأجهزة الأخرى», ending one device (found by its family even if a just-committed
  refresh rotated the row) and sign-in (before the 5-device cap; the browser's previous session is revoked without that
  identity's lock: one identity lock per transaction). A sign-out racing a refresh now also ends the successor that
  refresh inserted (made deterministic in `final/sessions.int.spec.ts` by holding the rotation's transaction open).
  Concurrent sign-ins already kept the cap (the identity upsert's row lock); the lock makes it explicit.

**Retention (Q4)** — `purgePortalData` also deletes any session row dead (revoked or expired) for
`PORTAL_RETENTION.supersededSessionDays` (30), live family or not; a live family keeps its live row (and with it its
sign-in time and device label); dead families go whole after 7 days as before. A token superseded within 30 days still
ends its family when presented (reuse detection); an older one is an unknown token: 401 `refresh_invalid`, the family
untouched (docs/PORTAL.md R22, docs/PRIVACY.md R22). Shorter than the notices' "a week after that sign-in ends": no new
notice version.

**Q4's findings**:
- **B2** — `deploy/caddy/common.caddy` `(common)`: `@portalPages path /portal /portal/*` → `X-Robots-Tag "noindex,
  nofollow"`; `@portalLogin path /portal/login*` → `log_skip` (the decoded path, any case: every spelling of a login
  link); `@portalLoginReferer header_regexp Referer (?i)^https?://[^/]+/portal/login` → `log_skip`. `redactPath`'s
  `SECRET_PARAMS` matches `%23` `%3F` `%26` `%3B` before the name, `%74` / `%54` for `t`, `%3D` for `=` (each once more
  encoded as `%25…` too), the value ending at the next separator, encoded or not. `deploy-caddy.sh` probes `center
  /portal/login (SPA, noindex)` when the shipped set has the rule. Q4's `it.fails` and e2e `test.fail` are plain tests.
- **B3** — `main.ts` → `preloadPortal(location, history)` strips `#t=` (history.replaceState, path / query / state
  kept) BEFORE `bootstrapApplication` and holds the token in memory (`core/http/portal-link-early.ts`: the parser moved
  there from W6's `portal-link.ts`, which re-exports it); the shell takes it (`takeHeldLinkToken()`, once) or reads the
  address bar for a link pasted into an open tab. Q4's e2e test 6 is a plain test.
- **I1** — `mapError` marks a 503 whose code is in `EXPECTED_UNAVAILABLE` (`portal_otp_unavailable`,
  `otp_budget_exhausted`) as expected: one warning `{msg: 'expected unavailable', code, rid, tenant, path}`, no stack,
  no request id in the body; the request log's line for it is a warning too. A6's production-mode log world now really
  prints the levels it asks for (Nest's TestingLogger printed errors only).
- `playwright.config.ts`: `portal-qa` in `DOOR_ONLY` (the front-door project runs it in Chromium; its WebKit test stays
  with `e2e/portal-qa.config.ts`).

**Accepted (no change):** Q6 — `/api/boot` tells an anonymous visitor `portal.available` (the pilot list).

**For production** (docs/OPS.md §2.3): `scripts/deploy.sh` runs tenant **0014** on every center (platform stays 0007);
the env is unchanged; the portal stays **closed** (the platform setting `portal` lists no center); then
`scripts/deploy-caddy.sh` ships the `(common)` change; the demo pilot is listed by the owner's decision.

**Gates (final follow-up, 2026-10-15):** typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on
fresh `p4f` databases (`--maxWorkers=6`, CADDY_BIN set): 384 files, **4060 passed / 14 skipped / 0 failed / 0 expected
failures** (no `it.fails` / `test.fail` left in the repo); the script specs with the real Caddy 147 passed / 3 skipped;
the web specs at HEAD 1373 passed / 2 skipped. `npm run migrate` on a throw-away platform at 0007 + a center provisioned
by the Phase 3 build (s-p3i, the production release's DB code) at 0013: 0014 applied (the eight portal tables, the
settings row OFF with `allow_students` false and the cap 50, admin 160 → 162 and secretary 48 → 49 permissions), the
rerun a no-op. Production build: initial **984.27 kB** (+0.52 over 983.75: the early link strip; a first cut that
imported one `@ecms/shared` constant cost +4.4 kB — the module now imports nothing). Door project (`center_site`,
`E2E_PORTAL_API=1`, OTP_DELIVERY=log + the fake Odoo): **84 passed / 2 skipped / 1 failed** — the failure the
center-site builder at 1440 px (the published subtitle not on `/` within 15 s; the 390 px run of the same flow passed
next), green alone; skipped: the seed spec and portal-qa's WebKit test (Chromium project). portal, portal-admin (A + B)
and portal-qa (tests 1–3, 5, 6 — B2 and B3 plain tests now) green. `e2e/portal-qa.config.ts`: 7/7 (WebKit iPhone 13
included). Chromium core suites on the dev server (the API's links on the dev server's port, `E2E_LINK_PORT`): full,
pos, kiosk, receipt, marks **5/5**. **Lighthouse mobile** (median of 3, the real API through the HTTP/2 TLS proxy):
`/portal/login` **91**, `/portal` **92**, `/portal/s/:id` **92**, `/portal/devices` **92** (accessibility and best
practices 100; LCP ≈ 3.15 s, TBT 28–141 ms) — every page ≥ 90.

### Phase 4 work-package ownership (exclusive; everything else read-only)
| WP | Owns | Notes |
|---|---|---|
| **p4-0 lead** | `packages/shared/**` (P1 owns the WORDING of `portal-notices.ts`), `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, `package.json` files + lockfile, `apps/api/src/app.module.ts`, `apps/api/src/core/**`, `apps/api/src/auth/{decorators,auth.module,boot.controller,refresh-tokens}.ts`, `apps/api/src/auth/guards/**`, `apps/api/src/commerce/otp/**`, `apps/api/src/portal/*.ts` except `retention.ts` (contracts, guard, state, token, http, public controller, module, not-implemented), `apps/web/src/app/{app.routes,app.config}.ts`, `apps/web/src/app/core/{context,http,api}/**`, `apps/web/src/app/engine/form/**`, `apps/web/src/app/features/form-extensions.ts`, `apps/web/src/app/features/settings/center-settings.page.ts`, `apps/web/src/app/features/settings/center/{extra-sections,roles.section}*`, `apps/web/src/app/features/students/**`, `apps/web/public/i18n/settings/**`, `docs/CONTRACTS.md`, `docs/SAAS-DESIGN.md`, `docs/ARABIC-STYLE.md`, the p4-0 specs (`packages/shared/test/portal.spec.ts`, `apps/api/test/portal/{gate.int,seams,migration-0014.int}.spec.ts` + `fixtures.ts` / `admin-db.ts`, `apps/api/test/auth/{route-inventory.spec.ts,routes-of.ts,access-decisions.spec.ts}`, `apps/web/src/app/{portal-boundary,features/form-extensions}.spec.ts`) | Contract changes only through the lead. |
| **A6 portal auth** | `apps/api/src/portal/auth/**` (the BODIES of `PortalAuthController`, `PortalMeController`, `PortalLinksAdminController`, keeping paths, gates and `@Can`; new: the identity service — created at the first login, `last_login_at`, `lang`, the privacy notice acceptance —, a `RefreshStore` over `portal_sessions` (hashes of ua / ip, `device_label`, `last_used_at`) used with `RefreshTokens(…, PORTAL_REFRESH_TTL_MS)` and `newFamilyId(token_version)`, ≤ 5 live families (the oldest revoked), the OTP request / verify through `OtpService` (`purpose: 'portal_login'`, `tenantId`, `budgetCap`, `prefer` whatsapp_first / whatsapp_only, `deliver` only when `PORTAL_ACCESS_RESOLVER` links the phone now, `background: true` for one timing), the verified challenge's tenant and phone hash checked, login links (32 random bytes, sha256, 24 h, one use, absolute URL on the request's host), the DB-counted limits in `portal_auth_attempts`, `@Throttle`s, «تسجيل الخروج من الأجهزة الأخرى», the staff's session views and revocations (token_version + 1)), `apps/api/test/portal/auth/**` | Signs with `PortalTokens` (AuthModule), cookies with `portal-http.ts`, errors with `portalError()`. Updates the route inventory only if a route changes (it should not). |
| **A7 portal data** | `apps/api/src/portal/data/**` (`PortalAccessService` = the resolver — ONE indexed query, live —, the BODIES of `PortalDataController` and `PortalAdminController`; the DTO builders — results through `modules/marks/results.ts` `buildResults(teacherId null)`, attendance with `ecms_covered_by`, schedule from active enrollments, LMS statuses, balance + receipts only with `showMoney` —, `forbiddenPortalKeys()` on every answer in its specs, the access log row per data call, the settings write (409 without the processor notice; the owner-only acceptance; a change of `enabled` enqueues `site_refresh_queue` for the header link), contacts (≤ 4), blocks, the student panel `PortalStudentAccessDto`), `apps/api/test/portal/data/**` | Reads A6's tables (identities, sessions) for the panel; never writes them. |
| **W6 portal web** | `apps/web/src/app/features/portal/**` (the four pages, the portal client — its own Bearer in memory + single-flight `API.portal.auth.refresh`, the login flows incl. `#t=` links, the privacy notice step, the child switcher, the tabs, «الأجهزة», the manifest link from `config.manifestUrl`, mobile-first Taiga, Lighthouse mobile ≥ 90), `apps/web/public/i18n/portal/**`, `apps/web/src/app/core/theme/**` (the per-center portal theme from `PortalAuthConfig.theme`; additive — the staff app's theming unchanged), `e2e/portal.spec.ts` | Never imports staff code (`portal-boundary.spec.ts`); in-app buttons use the verbal noun (ARABIC-STYLE rule 12). |
| **W7 staff management** | `apps/web/src/app/features/portal-admin/**` (the student page's «البوابة» panel — phones, second guardians, «منع الوصول», login link + QR as ABSOLUTE URLs sent through the existing wa.me flow, sessions —, and the console's availability section for the platform key `portal`), `apps/web/src/app/features/settings/center/portal.section.ts`, `apps/web/public/i18n/portal-admin/**` (new scope), the console's one section entry in `features/admin/settings/platform-settings.page.ts` + its labels in `public/i18n/platform/**`; **the site header link**: `apps/api/src/cms/center/schemas.ts` (`header.portalLogin`), the snapshot's `portalOpen` where A5's payload is built (`apps/api/src/cms/center/**`, that field only), `apps/api/src/site-kit/blocks/center/{layout,model,i18n}.ts` (the link, only while `portalOpen`), `apps/web/src/app/features/website/settings.page.ts` (the switch) + `public/i18n/website/**` (its labels); `e2e/portal-admin.spec.ts` | Uses `TID.portalAdmin.*`, `API.portalAdmin.*`, `canManagePortal` / `canManagePortalAccess`. After a change of `enabled` the section reloads the boot (`AppContext.load()`) so the student tab follows. The center-site renderer's other output stays byte-identical. |
| **P1 privacy** | `docs/PORTAL.md` (the portal DPIA, extending `docs/PRIVACY.md`: roles, the processing inventory, minors, cross-border — hosting and Odoo receiving phones for OTP —, retention, requests), `docs/PRIVACY.md` (R18 + the portal rows), the WORDING of `packages/shared/src/portal-notices.ts` (versions bumped, never edited in place), `apps/api/src/portal/retention.ts` + `apps/api/test/portal/retention*.spec.ts` | Retention in bounded batches on the daily center pass (already registered). |
| **Q4 QA** | `apps/api/test/portal/qa/**`, `e2e/portal-qa*.spec.ts`, `e2e/helpers/**` (additive), `scripts/test/{lighthouse,axe,visual}.mjs` (portal targets, additive) | Isolation (a staff token refused on portal routes and the reverse — p4-0's spec is the floor), guardian A never sees B, a changed guardian phone → 401 on the next call, `showMoney` respected (`forbiddenPortalKeys`), enumeration timing (request answers alike for linked / unknown phones), OTP abuse limits across restarts (all in the DB), the portal budget never starves signup, the closed portal = zero change (full, pos, kiosk, receipt, marks, door suites green). |

**Overlaps resolved here:** `/api/portal-admin` is served by two controllers on one prefix — A6's
`PortalLinksAdminController` (links, sessions) and A7's `PortalAdminController` (settings, students/:id, contacts,
blocks). `/api/portal` likewise — A6's `PortalMeController` (me, notice, sessions) and A7's `PortalDataController`
(children, student/:id/*) — and the lead's `PortalPublicController` with A6's `PortalAuthController` under `auth/`.
Identities and sessions are A6's alone (A7 reads them for the panel); contacts, blocks, settings and the access log are
A7's alone (A6 reads settings and asks the resolver). The site header link's files belong to W7 for that link only.

## Portal erase action «حذف بيانات البوابة لهذا الرقم» (`saas-portal-erase`, after Phase 4 went live)

From int 51c2b87 (= production 3de2f57 + docs). `docs/PORTAL.md` §10.1 is the center's procedure; §13 item 9 is closed.
The Phase 4 ownership is free (the phase is merged); its patterns are kept.

**API — `POST /api/portal-admin/erase`** (`PortalAdminController.erase`, body `PortalEraseSchema`, the work in
`apps/api/src/portal/data/portal-erase.ts` `erasePortalPhone()`): `@PortalStaff()` (404 `portal_disabled` until the
platform made the portal available), `@Can('portal:manage')` + `canManagePortal` (admin / owner; never a teacher-limited
user, never the front desk: 403 `forbidden`), **`@AllowReadOnly()`** (it only takes access away: review R2's rule; the
access-decisions spec lists it, the route inventory snapshot has it). Body `PortalEraseRequest` `{phone, reason, block?,
contacts?}` — strict (an unknown key is 422 `validation`), `phone` any Egyptian mobile format → E.164 (a landline 422),
`reason` trimmed `PORTAL_LIMITS.eraseReasonMin` (3) – `reasonMax` (200), `block` default false, `contacts` default true.
For that number at this center it deletes, in ONE tenant transaction (the identity row `FOR NO KEY UPDATE`, then
`lockIdentitySessions()` — a sign-in's order; NO KEY UPDATE so a refresh already holding the session lock can still
insert its successor, whose FK takes KEY SHARE — `FOR UPDATE` deadlocked there, 409, proven by the race spec; a refresh
arriving later waits on the lock and finds its row gone):
- with `block`: a `portal_blocks` row (the reason, the actor) on every student the RECORD links the number to —
  `students.guardian_phone`, `students.phone`, `portal_contacts` — whatever the settings say now; `on conflict do
  nothing` (an existing stop is kept and not counted); each new one audited `portal-block` create (masked);
- with `contacts`: every `portal_contacts` row of the number (any student), each audited `portal-contact` delete;
- the identity: its `portal_access_log` rows, its `portal_sessions` rows (every family, live or not), the identity row;
- `portal_login_links` of the number; `portal_auth_attempts` with `phone_hash = phoneHash(number)`;
- the PLATFORM part, `otp_challenges` where `purpose = 'portal_login' and tenant_id = <center> and phone_hash = …`, in
  its own `runInPlatformTx`, committed inside the tenant transaction just before its commit: the audit row records its
  count, and a platform failure rolls everything back. Should the tenant commit fail after it, only the codes are gone
  (≤ 7 days of life anyway) and repeating the erase completes it;
- one audit row `portal-erase` (record id = the erased identity's id, or null): `phone [masked, null]`, `reason`,
  `options {block, contacts}`, `deleted {…counts}`, `blocks`, `linkedStudents`. No audit row ever holds the number.

**Answer 200 `PortalEraseResult`** — counts only: `identities` (0 / 1), `devices` (refresh families), `sessions` (rows),
`accessLog`, `loginLinks`, `attempts`, `codes` (platform), `contacts`, `blocks` (added), `linkedStudents` (students the
number still sees by the live rule — `PORTAL_ACCESS_RESOLVER` — after the erase: > 0 = it can sign in again).
Idempotent: a second call (or an unknown number) answers zeros, never 404. Never touched: student records, other
numbers, the same number at another center, other OTP purposes. **Live access ends at once**: the access token's `sub`
names a deleted identity → 401 `token_invalid` at its next call (the guard's identity read; the live-family check would
refuse it too — a re-created identity carrying the old `fam` is 401 `token_revoked`, proven in the spec); the refresh
cookie's row is gone → 401 `refresh_invalid`. A later sign-in is a new identity (the privacy notice again). Side effect
by design: the number's sign-in limits at this center restart (their rows were deleted).

**Shared:** `portal.ts` `PortalEraseRequest`, `PortalEraseResult`, **`PORTAL_ERASE_PATH`** (`/api/portal-admin/erase`) —
NOT in `routes.ts`' `API` object (a comment there points to it): that object is in the staff app's initial bundle and
this action is used by a lazy panel only; `PORTAL_LIMITS.eraseReasonMin`; `portal-schemas.ts` `PortalEraseSchema`;
`TID.portalAdmin.{erase(i), eraseReason, eraseBlock, eraseContacts, eraseConfirm, eraseResult, eraseDone}`. No new error
code (validation and the existing 403 / 402 / 404 cover it). **No migration** (every table indexed on what it is
deleted by).

**Web** (`features/portal-admin/**`): the number's menu on the «البوابة» panel gains «حذف بيانات البوابة لهذا الرقم»
when `PortalStudentAccessDto.canManage` (`PhoneRow.canErase`); `erase.dialog.ts` (`PortalEraseDialog`) explains what goes
(sign-ins, devices, login links, «سجل الاطلاع», attempts and codes), what stays (the student's data and the number stored
on the student's record — corrected there) and that the number can sign in again while linked unless «منع الوصول
أيضًا»; a required reason; «منع الوصول أيضًا» (pre-ticked for a `disabled` identity); «حذف الرقم من الأرقام الإضافية
أيضًا» only for an extra number (otherwise `contacts: false` is sent — no hidden removal); then the counts
(`eraseSummary`) and whether the number still sees a student. `StudentPortalStore.erase()` (one action at a time; the
panel and sessions re-read), `PortalAdminApi.erase()`. Texts in `public/i18n/portal-admin/{ar,en}.json` `erase.*`.

**Tests:** `apps/api/test/portal/erase.int.spec.ts` (A6's world: two real centers on a throw-away platform, real sign-ins
by code and link, real devices and access log) — 10 tests: exactly the number's rows at this center and its
`portal_login` challenges of this center (nothing of another number, of the same number at the other center, of signup
codes, of the student records; the answer equals what was there, numbers only); the old access token 401 at its next
call, the refresh cookie 401, a new sign-in a new identity whose token with the old family is 401 `token_revoked`;
`block` (guardian + extra-number links, an existing stop not counted, audited masked, no link issuable after);
`contacts: false` then a second erase; the race with a refresh holding the session lock (no deadlock; its successor
deleted too); idempotent (zeros, an unknown number zeros); read_only allowed (a contact still 402); secretary / teacher /
desk teacher / accountant 403, no token 401, a portal token refused, nothing deleted; the strict body (422); the
accepted notice goes with the identity. Web: `features/portal-admin/erase.spec.ts` (13: who is offered it, the
dialog's defaults / reason / body / counts, the store's flow, the dialog class's submit) and the i18n spec's
erase texts; `e2e/portal-admin.spec.ts` A6 (stand-in, the owner at 390; the front desk has no item) and B3 (real API,
390: the guardian's browser signed out at once, a new link signs the number in again).

**Gates (2026-10-15):** typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on fresh `er` databases
(`--maxWorkers=6`, CADDY_BIN set): 386 files, **4087 passed / 14 skipped / 0 failed** (an earlier full run met one load
flake outside the portal — `billing-saas/money-flow.int` «a period change before payment» (the cancel's `runNow` time
budget → 503 `billing_unavailable`), green alone 3/3). Production build: initial **984.27 kB** (unchanged; the panel's
lazy chunk carries the dialog). Door project (`center_site`, `E2E_PORTAL_API=1`): portal-admin 10/10 three times; portal
+ portal-admin together 18 passed / 1 failed — the site-header test's refresher wait ran past the 60 s test timeout,
green in the three portal-admin runs.

**Deploy:** no migration (tenant stays 0014, platform 0007), no env change; a normal `scripts/deploy.sh`. The action
exists only where the portal is available (404 elsewhere) and only for managers.

## Phase 5 — step 0 `wa-0` contracts (center WhatsApp Business, the WhatsApp inbox, Spaces + CDN media)

Source of truth: `docs/PHASE5-PLAN.md` (the approved plan). Everything below exists on branch **`saas-wa-0`** (from int
72673e6 = production 1ce5fd1 + docs), compiles and is covered by tests. Work packages build behind it and change ONLY
their own files (table at the end); a needed change to a wa-0 file goes to the lead with the exact diff in the WP's final
report.

**The invariant every WP keeps: a center whose WhatsApp is not ACTIVE sees ZERO change**, and media behave exactly as
today until `MEDIA_STORAGE=spaces`. ACTIVE = the platform made WhatsApp AVAILABLE (platform setting `whatsapp
{allCenters, tenantIds}`, default no center) AND the OWNER accepted the processor notice (`wa_settings.notice_version`)
AND the connection is `enabled` AND not paused (`paused_reason` null). While the platform has not listed a center:
`/api/whatsapp/**` answers 404 `wa_unavailable`, `/api/chat/**` 404 `chat_disabled`, `BootResponse.whatsapp` is ABSENT,
the staff app shows no settings section, no WhatsApp permission in the roles editor, no «محادثات واتساب» menu; every
message is today's wa.me link + `POST /api/reminders/log`; portal codes go through the central Odoo number;
`otp_challenges.route` = `central`. No wa-0 seam does anything without a WP's registration (no query, no write, no event).

### Shared (`@ecms/shared`; read-only for every WP except P's wording of `whatsapp-notices.ts`)
- **`whatsapp.ts`** (plain TS, any chunk): `WA_LIMITS` (window 24 h; daily cap 1000 default / ≤ 100 000; pair spacing
  6 s; «recently sent» 10 min; automatic delays absence 15 / results 30 / exams 5 min, ≤ 240; auto sends of a locked
  center expire after 24 h; outbox lease 180 s, 3 definite-failure retries (never an OTP), in-doubt → failed_unknown after
  10 min; sweep 30 s, ≤ 2 centers at once; media in ≤ 16 MB / out ≤ 10 MB, retried within Meta's 30 days; text 4096,
  caption 1024, template body 1024, one parameter ≤ 300; OTP readiness cached 60 s; retention: chats 12 months, outbox 30
  days, webhook events and OTP sends 7 days; webhook events older than 7 days ignored; token hint 4 characters).
  `WhatsappPlatformSetting` + **`whatsappAvailableFor()`**. Kinds: `WaSendKind` (the six ReminderKinds + `portal_link`,
  `WA_SEND_KINDS`), `WaTemplateKind` (+ `contact`, `otp`; `WA_TEMPLATE_KINDS`), `WaSendMode` `api | link`,
  **`WaBootFlags`** `{available: true, active, paused, chat, kinds}`, `waAllLink()`, **`waSendMode(flags, kind)`**
  (`link` whenever anything is missing). `WA_PAUSE_REASONS` (`token_invalid` = Graph 401 / OAuth 190, `account_locked` =
  131031). Messages: `WA_MESSAGE_STATUSES` + **`WA_STATUS_RANK`** (received 0 < pending < accepted < sent < delivered <
  read < failed 60) + `waStatusMax()` (a status only moves up), `WA_MESSAGE_KINDS`, `WA_MESSAGE_SOURCES` (`inbound`,
  `chat`, `reminder`, `auto`, `portal_link`, `system`), `WA_OUTBOX_STATUSES`, `WA_MEDIA_STATUSES`,
  `WA_TEMPLATE_STATUSES` (`draft pending approved rejected paused disabled`), `WA_TEMPLATE_CATEGORIES`, `WaQuality`. DTOs:
  `WaSettingsDto` (write-only secrets: `hasToken`, `tokenHint`, `appSecretSet`), `WaSettingsWrite`, `WaTestRequest`,
  `WaTestResult`, `WaRegisterRequest`, `WaAcceptNoticeRequest`, `WaWebhookSetupResult`, `WaTemplateDto`,
  `WaTemplatesResponse`, **`ReminderSendRequest`** (`kind, studentId, ref, clientKey, force?` — never a text) /
  `ReminderSendResponse` (`logId, messageId, status, replayed`), `ReminderDeliveryItem` / `ReminderDeliveryResponse`,
  **`WaStatusEvent`** (`messageId, logId, status`: the `wa_status` stream event), `WaNotifParams` (the four notification
  kinds' params). **`WA_ERRORS`** (status + Egyptian-MSA / English message): `wa_unavailable` 404, `wa_not_configured`
  409, `wa_server_key_missing` 503, `wa_test_failed` 422, `wa_token_invalid` 422, `wa_scopes_missing` 422,
  `wa_app_secret_invalid` 422, `wa_phone_not_in_waba` 422, `wa_phone_unregistered` 409, `wa_register_failed` 422,
  `wa_phone_in_use` 409, `wa_graph_unavailable` 503, `wa_notice_required` 409, `wa_notice_outdated` 409, `wa_owner_only`
  403, `wa_use_link` 409, `wa_opted_out` 409, `wa_recently_sent` 409, `wa_no_number` 422, `wa_paused` 409,
  `wa_window_closed` 409, `wa_template_not_approved` 409, `wa_daily_cap` 409, `wa_media_too_large` 413, `wa_media_type`
  415, `chat_disabled` 404, `chat_not_found` 404, `chat_media_not_found` 404, `chat_assignee_invalid` 422. Lazy paths
  **`WA_PATHS`** (settings, test, webhook, rotateHook, register, acceptNotice, templates, templatesSubmit, templatesSync),
  `WA_SETTINGS_SECTION` = `whatsapp-business`, `WA_HOOK_PATH_PREFIX` = `/api/public/wa/hook/`, `WA_HOOK_KEY_RE` (43
  base64url), `waHookUrl(platformOrigin, key)`, **`waOpaqueRef(outboxId)`** = `o:<id>` (biz_opaque_callback_data),
  **`WA_TID`** (the settings section, the send chips, the console section).
- **`whatsapp-templates.ts`** — **`WA_TEMPLATE_SET_V1`** (= `WA_TEMPLATE_SET`, `WA_TEMPLATE_SET_VERSION` 1): one entry
  per WaTemplateKind, named `ecms_<kind>_v1`. UTILITY, Arabic only, NAMED parameters: `absence` (student, group, day, date,
  time, center), `due` (student, amount, due_date, center), `result` / `result_student` (student, group, date,
  recitation, homework, link, center — `{marks}` split in two), `exam` / `exam_student` (student, exam, group, date, score,
  max, percent, rating, link, center), `portal_link` (center, link — the login link IN THE BODY: its `#t=` survives),
  `contact` (center, student — opens a conversation). AUTHENTICATION `otp` in Arabic and English: Meta's code body, the
  security recommendation, a 5-minute expiry footer, a COPY_CODE button («نسخ الرمز» / "Copy code"). Every body: no
  parameter at either end (the sign-off «مع تحيات إدارة {{center}}، وتمنياتنا لكم بالتوفيق.»), words between two
  parameters, each parameter once, ≤ 1024, enough fixed words — **`templateRuleViolations()`** checks it (the spec
  proves every rule fires). **`sanitizeParam()`** (no newline / tab — a line break becomes « - » —, no space run,
  trimmed, ≤ 300 with «…», empty → `WA_EMPTY_PARAM` «—»), **`templateParams(kind, vars)`** (from the SAME vars the wa.me
  text uses: absenceReminderVars, dueReminderVars, resultReminderVars, examReminderVars, or `{center, link}` /
  `{center, student}`; a mark not entered → `WA_NO_MARK` «لم تُرصد»; `unmappedTemplateParams()` = [] for every reminder
  kind), **`renderTemplateBody()`** (the text as read: one-pass verbatim insertion), the Graph payload builders
  **`templateSubmissions(def)`** (POST /{waba}/message_templates bodies), **`templateMessage(def, params)`** and
  **`otpTemplateMessage(code, lang)`** (the `template` object of POST /{phone}/messages). A wording change is a NEW set
  (`…_v2`): an approved template is never edited in place.
- **`whatsapp-schemas.ts`** (zod; API + lazy chunks): `waPhoneSchema`, `clientKeySchema` (16–64 `[A-Za-z0-9_-]`),
  `WaSettingsWriteSchema` (strict; Meta ids digits, a 32-hex App Secret; NO Graph URL / version field — env only),
  `WaTestSchema`, `WaRegisterSchema` (6-digit PIN), `WaAcceptNoticeSchema`, **`ReminderSendSchema`** (the `/log` ref
  rules: session kinds need `ref.sessionId`, exam kinds `ref.examId`; no message field), `ReminderDeliveryQuerySchema`
  (`logIds=1,2,3`, ≤ 100), `ChatListQuerySchema`, `ChatMessagesQuerySchema`, `ChatSendSchema` (text XOR template, never
  `otp`), `ChatStartSchema`, `ChatPatchSchema` (≥ 1 field), `ChatUploadFieldsSchema`.
- **`whatsapp-notices.ts`** — `WHATSAPP_PROCESSOR_NOTICE` v1 (DRAFT; **P finalizes the wording** — a change after any
  acceptance is a new version) «إشعار معالجة بيانات واتساب للأعمال»: the center's own Meta contract, 12-month chat
  retention, private storage, teachers never read chats, opt-in / opt-out / minors are the center's duty, codes from the
  center's number. `renderWhatsappNotice()`.
- **`chat.ts`** — `CHAT_LIMITS` (30 conversations / 50 messages a page, search ≥ 2, ≤ 5 matches), `CHAT_FILTERS`
  (`all unread mine unassigned closed`), `ChatMatch` (`{studentId, name, code, via, archived}` ONLY), `ChatConversationDto`
  (`windowOpenUntil`, `optedOut`, `matches`), `ChatConversationPage`, `ChatMediaDto`, `ChatMessageDto`, `ChatMessagesPage`,
  `ChatSendRequest`, **`ChatStartRequest`** (`studentId` required; `phone` optional and one of THAT student's numbers),
  `ChatPatchRequest`, `ChatTemplateOption`, **`ChatStreamEvent`** `{c, k}` (`ChatEventKind` message | status | read |
  assign | state | deleted), lazy **`CHAT_PATHS`**, `CHAT_ROUTE` = `/chat`, **`CHAT_TID`**.
- **`cms.ts`** — **`mediaHref(path, base)`** (only a stored `/files/…` path moves to `<base>/files/…`; no base =
  byte-identical; anything else unchanged), **`absoluteMediaUrl(path, base, origin)`**, `MEDIA_STORAGE_ERRORS`
  (`media_storage_unavailable` 503).
- **`perms.ts`** — `SPECIAL_PERMS` `whatsapp:manage` «إدارة واتساب للأعمال», `chat:read` «عرض محادثات واتساب»,
  `chat:reply` «الرد على محادثات واتساب»; **`canManageWhatsApp()`, `canReadChat()`, `canReplyChat()`** (reply needs read)
  — never a teacher-limited user. `SEEDED_ROLES`: admin + all three; secretary (the front desk) + `chat:read`,
  `chat:reply`.
- **`notifications.ts`** — `NOTIF_KINDS` `whatsapp.paused` (danger), `whatsapp.template_rejected`,
  `whatsapp.cap_reached`, `whatsapp.quality_low` (warning; category `system`; one per event, to the owner and
  `whatsapp:manage` holders — M1); `NotifStreamPayloads.chat` (ChatStreamEvent) and `.wa_status` (WaStatusEvent),
  `NOTIF_STREAM_EVENTS` + both; **`NavBadges.chatUnread`**.
- **`api.ts`** — `BootResponse.whatsapp?: WaBootFlags` (absent = not available), `BootResponse.mediaBase?: string` (the
  CDN origin while MEDIA_STORAGE=spaces); `ReminderLogEntry.waStatus?` (M2 fills it for `wa_api` rows). **`portal.ts`** —
  `PortalLoginLinkCreate.send?` / `PortalLoginLinkResponse.sent?` (M2), `PortalLoginLinkCreateSchema` + `send`.
- **`platform-settings.ts`** — key **`whatsapp`** (`WhatsappPlatformSettingsSchema` `{allCenters, tenantIds}`, default
  `{false, []}`; no platform migration: a missing row reads as the default; the console's generic `GET|PUT
  API.platform.settings('whatsapp')` already serves it — W1 adds the console's section).
- **`routes.ts`** — `API.reminders.send` and `API.reminders.delivery` ONLY; the settings / templates (`WA_PATHS`) and the
  inbox (`CHAT_PATHS`) stay out of the initial bundle (a comment points to them; the spec checks it).
- Tests: `packages/shared/test/whatsapp.spec.ts` (24).

### Database
- **Tenant `drizzle/tenant/0015_whatsapp.sql`** + `db/tenant.schema.ts`, expand-only, idempotent: `wa_settings`
  (singleton id 1, **inserted OFF**; CHECKs: singleton, **`enabled → notice_version ∧ token_enc ∧ phone_number_id`**,
  delays 0–240, cap 0–100 000, pause reason, quality), `wa_templates` (UNIQUE (name, language); kind / language /
  status / category CHECKs; `category_changed_to`; `params` jsonb), `wa_conversations` (`phone_e164` UNIQUE, E.164 of any
  country; `assigned_to` a plain user id; `unread ≥ 0`; indexes on last_message_at, assignee, unread), `wa_media`
  (conversation CASCADE; private `storage_key`; status CHECK; a pending-retry index), `wa_messages` (conversation
  CASCADE; `wamid` UNIQUE; `client_key` partial UNIQUE; media SET NULL; direction / kind / status / source CHECKs;
  `status_rank`; `student_id`, `outbox_id` plain ids; `extra` jsonb for location / reaction), `wa_outbox` (`idem_key`
  UNIQUE; conversation CASCADE; `payload` / `alt_payload`; lease / lock_token / in_doubt_at; a due index over the live
  statuses, a terminal index for retention), `wa_webhook_events` (`body_sha256` UNIQUE; pending / processed indexes),
  `wa_otp_sends` (`idem_key` UNIQUE; NO code, NO phone), `wa_optouts` (phone PK; source keyword | staff);
  **`reminder_log.wa_message_id`** (→ wa_messages SET NULL, partial index) and **`students_whatsapp_idx`**. Data: system
  `admin` + `whatsapp:manage`, `chat:read`, `chat:reply`; system `secretary` + `chat:read`, `chat:reply` (appended only
  where missing; a center's own roles untouched). Locks: ONE NOWAIT preamble takes `students` SHARE (the index) and
  `reminder_log` ACCESS EXCLUSIVE (the column + FK) together, retried 60 s (a failed try releases both).
- **Platform `drizzle/platform/0008_whatsapp.sql`** + `db/platform.schema.ts`: **`wa_routes`** (tenant UNIQUE, FK
  CASCADE; `mode` byo | embedded; `hook_key` UNIQUE; `verify_token`; app / WABA / phone ids; `app_secret_enc` sealed;
  status active | disabled; `wa_routes_phone_active_uq` = phone_number_id UNIQUE among ACTIVE routes; verified /
  subscribed / last-event times; forged counter) and **`otp_challenges.route`** (`central` default for every existing
  row | `center`, CHECK). A guarded REVOKE keeps `ecms_site_ro` off `wa_routes`. NOWAIT preamble on `tenants` (SHARE ROW
  EXCLUSIVE) + `otp_challenges` (ACCESS EXCLUSIVE), together.
- Spec **`apps/api/test/whatsapp/migration-0015.int.spec.ts`** (8): a center at 0014 with seeded roles, a student and a
  wa.me reminder → 0015 (+ two reruns, a later migrate no-op), the grants, every CHECK / UNIQUE, the cascades,
  reminder_log SET NULL, the NOWAIT preamble; a platform at 0007 → 0008 (`central` for the existing code), the uniques
  (one route per center, hook key, phone among active routes only), the tenant cascade, reruns no-op. **Production is at
  tenant 0014 / platform 0007**: `scripts/deploy.sh` runs both (expand-only).

### API wiring
- **The gate** — `auth/decorators.ts` key **`ecms:wa`** (`WA_GATE`): **`@WaManage()`** (`/api/whatsapp/*`: 404
  `wa_unavailable` until the platform lists the center) and **`@ChatApi()`** (`/api/chat/*`: 404 `chat_disabled` unless
  available + the notice + enabled + `chat_enabled`; it stays on while paused). **`whatsapp/wa-gate.guard.ts`
  `WaGateGuard`** — global, AuthModule, right after PortalAuthGuard (order: RouteKind → throttler → JwtAuthGuard →
  PortalAuthGuard → **WaGateGuard** → SubscriptionAccess → Permissions; 401 comes first). Untagged routes: untouched.
- **`whatsapp/wa-state.ts`** — **`waState(conn, tenant)`** `{available, active, paused, chat, kinds, settings}` (read per
  boot / gated request, nothing cached, fail-closed), `loadWaSettings()`, `waAvailable(tenantId)`, **`waBootFlags()`**.
  `kinds[k] = api` only while active and that kind's ARABIC template is `approved` (any set version). The daily cap is
  NOT in the flags (M2 answers 409 `wa_use_link`).
- **`whatsapp/contracts.ts`** — **`runWaAutoHook(name, tx, e)`** (no hook → nothing at all; else M2's hook in a SAVEPOINT
  of the save's transaction, its failure rolled back alone and logged, never thrown) + `registerWaAutoHooks()` /
  `waAutoHooks()`; the calls are PLACED: `attendance.service.ts` saveLocked — the sheet save (`markTaken`) →
  `onAttendanceSaved {sessionId, studentIds (every written mark), userId}`, session marks written → `onMarksSaved
  {sessionId, studentIds (only the marks sent and not refused), userId}` (also `saveStudentMarks`, the reception's
  PATCH, `userId: null`); never a check-in; `exams.service.ts` setExamPublished (publish, and only when it changed) →
  `onExamPublished {examId, userId}`. **`chatUnreadBadge()`** / `registerChatUnreadBadge()` (C1; null = no badge, no
  query; navBadges calls it for canReadChat users). `WaCredentials`, `WaCredentialsSource` + `WA_CREDENTIALS_SOURCE`
  (M1's `byo` source; Embedded Signup later), the AADs `waTokenAad(db)` = `ecms:wa-token:<db>`, `waAppSecretAad(id)` =
  `ecms:wa-app-secret:<tenantId>`.
- **`whatsapp/wa-access.ts`** — `assertWaManage()`, `assertWaOwner()` (+ 403 `wa_owner_only`), `assertChatRead()`,
  `assertChatReply()` (403 `forbidden` before any read; @Can alone would let a teacher with a custom role through).
  **`whatsapp/wa-http.ts`** — `waError(code, details?)` (WA_ERRORS), `waNotImplemented()` (501).
- **OTP** — **`commerce/otp/otp-center-route.ts`**: `OtpCenterRoute {ready(tenantId), resolve(tenantId, lang),
  invalidate(tenantId)}`, `OtpCenterSender.send(OtpCenterSendRequest) → OtpCenterSendResult` (`sent` = accepted; `refused`
  = refused BEFORE acceptance → the same run() falls back to central with the SAME code; neither = ambiguous: no
  fallback), token **`OTP_CENTER_ROUTE`** (M2 provides it; OtpService finds it lazily, `{strict: false}`).
  **`OtpService.deliveryAvailableFor(tenantId)`** (async: central available, else the center route's readiness; no
  provider = exactly `deliveryAvailable()`), `centerRoute()`. The five callers switched: `portal-auth.service.ts`
  requestCode, `portal-public.controller.ts` config, `portal-admin.controller.ts` student panel + settings env,
  `boot.controller.ts` portalConfig. Signup and find-center keep `deliveryAvailable()` (central only).
- **Host / logs** — `core/tenancy/host.ts` `isPublicPath()`: the PREFIX `/api/public/wa/hook/` (with a key) → `public`
  (no tenant lookup, any host). `core/http/request-log.ts` `redactPath()`: the hook key → `:token`, and the
  `hub.verify_token` parameter.
- **Storage** — **`core/storage/object-store.ts`**: `ObjectStore {kind, visibility, put, get, open, head, delete}`,
  `PutOptions` (`contentType`, `cacheControl`, `contentMd5`), **`LocalStore`** (today's disk contract byte for byte:
  mkdir 0755, `<path>.<12 hex>.tmp` written `wx` 0644 then renamed, temp removed on failure, best-effort delete with a
  warning line; private = 0600 files in 0700 directories; keys checked: no `..`, never outside the root),
  **`publicMedia()`** (keys = paths below `/files/`; local root FILES_DIR = `localPublicRoot()`) /
  **`privateMedia()`** (keys `t<tenantId>/wa/…` = `privateWaPrefix(id)`; local root `localPrivateRoot()` =
  PRIVATE_MEDIA_DIR or DATA_DIR/private-media), `mediaStorageKind()`, **`mediaCdnBase()`** (MEDIA_CDN_BASE only with
  spaces), `PUBLIC_CACHE_CONTROL`, `assertObjectKey()`, test hooks `setLocalMediaRootsForTests()`,
  `setMediaStorageForTests()`. **`core/storage/spaces-store.ts`** `createSpacesStore(visibility)` is S1's stub (throws:
  MEDIA_STORAGE=spaces is refused until S1). `core/media/storage.ts` and `cms/center/storage.ts` are UNTOUCHED (S1
  rewires them; S1 makes `filesRoot()` = `localPublicRoot()` and `setFilesRootForTests()` delegate to
  `setLocalMediaRootsForTests({public})`).
- **Notification hub** — `hub.ts` **`broadcast(tenantId, 'chat' | 'wa_status', data, to?)`** (default: `chat` to
  `StreamSee.chat` streams, `wa_status` to `StreamSee.waStatus` streams; a stream opened without `see` gets neither) and
  **`toUser(tenantId, userId, event, data)`** (same visibility); `StreamSee.chat` = canReadChat, `StreamSee.waStatus` =
  canSendReminders ∨ canSendResults (stream.controller.ts); `BadgeHint.chat` (+ mergeBadgeHints / wantsHint).
- **Boot** — `whatsapp` only when available (one platform read; nothing else read otherwise), `mediaBase` only with
  spaces, the portal config's `otp.available` = `deliveryAvailableFor(center)`.
- **Skeletons (501 `not_implemented`, final paths / methods / gates / permissions / access tags; each handler's access
  assertion first; each controller's header comment is its contract)** — M1 `whatsapp/core/`: `wa-hook.controller.ts`
  (`GET|POST /api/public/wa/hook/:key`, @AnyHost @Public, throttled 120 / 1200 a minute), `wa-settings.controller.ts`
  (`GET|PUT|DELETE /api/whatsapp/settings`, `POST …/test|webhook|rotate-hook|register|accept-notice`),
  `wa-templates.controller.ts` (`GET /api/whatsapp/templates`, `POST …/submit|sync`), `wa-core.module.ts`; M2
  `whatsapp/send/`: `wa-send.controller.ts` (`POST /api/reminders/send` — assertLogReminder(kind) first, @AllowReadOnly —
  and `GET /api/reminders/delivery` — the history's rule), `wa-send.module.ts`; C1 `whatsapp/chat/`: `chat.controller.ts`
  (`GET /api/chat/conversations[/:id[/messages]]`, `POST …/:id/messages|media|read`, `PATCH …/:id`, `DELETE …/:id`
  (whatsapp:manage), `POST /api/chat/start`, `GET /api/chat/templates`, `GET /api/chat/media/:id`), `chat.module.ts`; P
  `whatsapp/retention.ts` (`purgeWhatsappData(db, tenantId)`: deletes nothing yet). **`whatsapp/whatsapp.module.ts`
  `WhatsAppModule`** (the lead's; in AppModule) imports the three and registers P's retention on the daily center pass.
- **Access decisions** (`access-decisions.spec.ts`): refused in read_only — `POST /api/whatsapp/settings/{test, webhook,
  register, accept-notice}`, `POST /api/whatsapp/templates/submit`; @AllowReadOnly — `POST /api/reminders/send`, every
  `/api/chat` write (messages, media, PATCH, read, start, DELETE), `PUT /api/whatsapp/settings` (**in read_only M1 saves
  only a NARROWING**: enabled false, a toggle off, a lower cap — anything else 402 `subscription_read_only`, the portal
  settings' rule), `DELETE /api/whatsapp/settings`, `POST …/rotate-hook`, `POST /api/whatsapp/templates/sync`.
- **Route inventory** — the snapshot lists the 26 new routes; `route-inventory.spec.ts` «WhatsApp Business and the inbox
  (Phase 5)» enforces: every `/api/whatsapp/*` is @WaManage + @Can(whatsapp:manage); every `/api/chat/*` @ChatApi + @Can
  (chat:read for every GET, chat:reply or whatsapp:manage for writes, writes @AllowReadOnly, only DELETE whatsapp:manage);
  the webhook public on any host with no gate; no WA gate elsewhere; send / delivery ungated with no class permission.
- **Env** (`config/env.ts`, `deploy/api.env.example`, `ops.spec.ts`): `MEDIA_STORAGE` (local | spaces, default local),
  `MEDIA_S3_ENDPOINT` (an http(s) origin), `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`, `MEDIA_S3_KEY` + `MEDIA_S3_SECRET` (together),
  `MEDIA_CDN_BASE`, `PRIVATE_MEDIA_DIR` (never FILES_DIR, inside it or around it), `WA_GRAPH_URL` (default
  https://graph.facebook.com), **`WA_GRAPH_VERSION` = `v26.0`** (Meta's newest stable: released 2026-07-29, checked on
  developers.facebook.com/docs/graph-api/changelog/versions on 2026-10-15; v25.0 runs to 2028-07-29; a calendar entry
  before v26's end of life). Cross-checks: spaces needs every MEDIA_S3_* + MEDIA_CDN_BASE; https in production for the
  bucket, the CDN and the Graph URL. The keys may be written before the flip (media-setup.sh): local storage still boots.
  **Addition (saas-media-prefix, 2026-10-16; the owner's decision to share the backups' bucket):** `MEDIA_S3_PREFIX`
  (optional, default empty; `isMediaS3Prefix`: lowercase `[a-z0-9_-]` segments joined by `/`, no leading / trailing
  slash, no `//`, no `.`, ≤ 100) — every SpacesStore key becomes `<prefix>/files/<rel>` | `<prefix>/private/<rel>`
  (`SpacesStore.root` = `<prefix>/`, `.prefix` = root + `files/` | `private/`; unchanged without one), and no request
  ever names a key outside it (`own()`: put / get / open / head / delete / DeleteObjects / list; a listing answer naming
  another key is ignored); `MEDIA_CDN_BASE` may carry a path, which must equal `/<MEDIA_S3_PREFIX>` (none without one):
  output stays `base + '/files/…'` (mediaHref), every CSP takes the bare origin (mediaOriginOf). Caddy:
  `ECMS_MEDIA_ORIGIN` a bare origin, `ECMS_MEDIA_CDN` may end with the prefix's path. `MEDIA_REMOTE` (backup.env) may be
  `<remote>:<bucket>/<prefix>`. docs/OPS.md §12.4 «The shared bucket».
- **Dependency** — **`aws4fetch` 1.0.20** (exact; MIT; no dependencies; ESM; WebCrypto + fetch), in `apps/api`
  (release.sh installs it). The fake S3's spec signs with it.
- Specs: `apps/api/test/whatsapp/{gate.int,auto-hooks.int,seams,migration-0015.int}.spec.ts`, `test/core/env.spec.ts`
  (Phase 5 keys), `test/auth/{route-inventory,access-decisions}.spec.ts`.

### Web
- **`AppContext.whatsapp()`** (WaBootFlags or null = not available) and **`mediaBase()`**.
- **`core/layout/menu.ts`** — the top-level item **`chat`** «محادثات واتساب» (`message-circle`, `/chat`, perms
  `['chat:read']`, badge `chatUnread`, **`feature: 'chat'`**): `MenuItem.feature` + `MenuFeature`, `visibleMenu(…,
  {features})` hides a feature item unless the check says yes; `navCan` maps `chat:read` / `chat:reply` /
  `whatsapp:manage` to canReadChat / canReplyChat / canManageWhatsApp; the sidebar passes `features: (f) => f === 'chat'
  && AppContext.whatsapp()?.chat`.
- **`app.routes.ts`** — `{ path: 'chat', canMatch: [centerHostOnly], loadChildren: → features/chat/chat.routes.ts
  CHAT_ROUTES }` inside the shell (W2's file: `chatOpenGuard` — home unless the inbox is on and canReadChat — `''` and
  `':id'` → `chat-placeholder.page.ts` «قريبًا» until W2).
- **`features/settings/center/extra-sections.ts`** — entry **`whatsapp-business`** (`message-circle-more`,
  canManageWhatsApp, visible while `AppContext.whatsapp()` is not null) → W1's
  `features/settings/center/whatsapp-business.section.ts` (placeholder). Titles `settings.center.sections|hints.
  whatsapp-business`. **`roles.section.ts`** lists `whatsapp:*` / `chat:*` only once available.
- **`core/notifications/notifications.store.ts`** — the engine handles **`chat`** (→ `chat$`) and **`wa_status`** (→
  `waStatus$`), validated, nothing else touched; `NotificationsStore.chat$` / `.waStatus$` (no consumer yet).
- i18n (core): `nav.chat`, `notif.k.whatsapp.{paused, template_rejected, cap_reached, quality_low}.{title, body}`.
- Specs: `menu.spec.ts` (the chat item), `notifications.store.spec.ts` (the two events).

### Test fakes (`apps/api/test/fakes/`; Node 22 runs them directly)
- **`fake-meta-graph.ts`** (`startFakeMetaGraph(port)`, `FakeMeta`, `FAKE_META_ACCOUNT`, `signMetaWebhook()`;
  `node apps/api/test/fakes/fake-meta-graph.ts --port 3570` → `WA_GRAPH_URL=http://127.0.0.1:3570`): several accounts;
  debug_token (the app secret proven, scopes, expiry, revocation), the phone / WABA, PIN registration (133005), the
  subscription handshake (2200 on a bad verify token), templates with Meta's rules (2388299, 2388293, 2388024) and
  auto-approve / reject / reclassify by SIGNED webhooks, sends (named parameters checked: 132000; 132001 / 132015; the
  24-hour window — 131047 as a failed webhook, or sync; pair rate 131056; 131031; 401 / 190; 131026), sent / delivered
  status webhooks carrying biz_opaque_callback_data, inbound of every type (`/__inbound`) with token-guarded media,
  forged / duplicate / other-WABA deliveries, media upload, read receipts, quality webhooks, failure controls (timeout,
  `drop_response` with `applied`: the in-doubt path, http500, a Graph error), a fake clock. Spec (11).
- **`fake-s3.ts`** (`startFakeS3(port, cdnPort)`, `FakeS3`, `FAKE_S3_DEFAULT_ENV`; `node apps/api/test/fakes/fake-s3.ts
  --port 3561 --cdn-port 3562`): the S3 subset with **SigV4 checked exactly as aws4fetch signs**, public-read / private
  ACLs, Content-MD5 (BadDigest), ETag = MD5, paged ListObjectsV2 (signed only), DELETE, an unknown bucket; the CDN port
  serving public-read only (private 403); failure controls (500 / 503 / timeout / drop, `applied`). Spec (6, over
  aws4fetch).

### Deviations from `docs/PHASE5-PLAN.md` (decided at wa-0)
1. **A gate guard** (not in the plan): `@WaManage` / `@ChatApi` + `WaGateGuard` — 404 `wa_unavailable` / `chat_disabled`
   before any handler, so no WP can forget the availability check (the portal's precedent).
2. **`BootResponse.whatsapp` is ABSENT** while not available (not a flags object with `available: false`): an unlisted
   center's boot is byte-for-byte today's. **`chat` stays on while paused** (staff keep reading and assigning; sending
   answers `wa_paused`); `active` excludes paused.
3. **Any accepted notice version keeps WhatsApp active** (as the portal's processor notice); P decides in
   docs/WHATSAPP.md whether a v2 asks again (then wa-state.ts compares with the current version — a lead change).
4. **`wa_messages.source` gains `inbound`**; `wa_conversations.assigned_to`, `wa_messages.student_id` / `outbox_id`,
   `wa_outbox.message_id` / `student_id` are plain ids (no FK: no lock on `users` / `students` for the migration);
   `wa_messages.extra` jsonb carries location / reaction / an unsupported type; `wa_routes.verify_token` is plain text (it
   only answers Meta's handshake; the App Secret is sealed). `read_receipts` defaults OFF.
5. **Templates**: result / exam bodies carry `{{date}}` only (no `{{day}}`), exam ones the group instead of the subject
   (a group's subject may be empty); every body ends with the sign-off, never a parameter; `contact` needs a student —
   so **`ChatStartRequest.studentId` is required** and the number must be one of that student's (never an arbitrary
   number).
6. **Routes**: `POST /api/chat/start` (the plan's «start»), `GET /api/chat/templates` (added: the composer's picker
   for `chat:read` users — the WA settings' list is `whatsapp:manage`), media upload `POST
   /api/chat/conversations/:id/media`, media bytes `GET /api/chat/media/:id`. `POST …/read` is `chat:reply` (as the
   plan's table).
7. **Read-only decisions**: `PUT /api/whatsapp/settings` is @AllowReadOnly with a narrowing-only rule (the portal
   settings' precedent), rotate-hook / disconnect / templates sync @AllowReadOnly; test / webhook / register /
   accept-notice / submit refused.
8. **Test ids** are `WA_TID` / `CHAT_TID` (lazy constants in whatsapp.ts / chat.ts), not `TID.*`: `TID` is one object in
   the staff app's initial bundle.
9. **`StreamSee.waStatus`** (added) — who receives `wa_status` by default (the senders); `toUser()` targets one sender.
10. **`ReminderLogEntry.waStatus?`**, **`PortalLoginLinkCreate.send?` / `PortalLoginLinkResponse.sent?`** added for M2.
11. **The four notification texts** are wa-0's (core i18n; the renderer's spec requires every kind's text).
12. **`MEDIA_STORAGE=spaces` is refused** (a clear error at the first media access) until S1's `createSpacesStore`.

### Gates (wa-0, 2026-10-15)
Typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on fresh throw-away `wa0f` databases
(`--maxWorkers=6`, CADDY_BIN set): 392 files (+1 skipped), **4177 passed / 14 skipped / 0 failed**; no load flake met (the
first full run, on `wa0` databases, found two real failures fixed in 4ca5f3c: platform migration 0002's spec lists the
settings added without a migration — now `whatsapp` too —, and a reserved slug used as a host in a new spec). The
migration spec 8 / 8. **`npm run migrate`** (`migrate.js --all`) on a throw-away platform at 0007 with a center provisioned
by the PRODUCTION code (int ed51cbf = 1ce5fd1 + docs) at 0014: 0008 and 0015 applied (admin +3, secretary +2 permissions,
`wa_settings` OFF, `otp_challenges.route`), the rerun a no-op (9 / 16 migrations, unchanged); dropped. Production ng build:
initial **986.13 kB** (+1.86 over 984.27: the menu item, the navCan rules, AppContext's two signals, the stream's two
events, `API.reminders.send / delivery` and the three permissions' labels; the inbox and the settings section are lazy).
e2e on this worktree's ports (API 3360, web 4360, site 3460, fake Odoo 3560, door 4460): `chromium` (dev server) full,
pos, kiosk, receipt, marks **5 / 5**; the whole `front-door` project (center_site, `E2E_PORTAL_API=1`) **87 passed / 2
skipped** (center-site-seed without E2E_CENTER_SITE_SEED; portal-qa's WebKit test runs in its own config). Browser
through the door (a temporary spec, not committed), 1440 and 390, 0 console errors, 0 third-party requests: with the
platform setting empty no «محادثات واتساب», `/chat` → home, no «واتساب للأعمال» section, no WhatsApp permission in the
roles editor; listed + enabled + `chat_enabled`: the menu item, `/chat` and `/chat/:id` (W2's placeholder), the section
(W1's placeholder), the permissions. A live API spot check: a center's boot unchanged (no `whatsapp`, no `mediaBase`), the
webhook 501 on any host with its key logged as `:token`. Every database made for these runs was dropped.

### Phase 5 work-package ownership (exclusive; everything else read-only)
| WP | Owns | Notes |
|---|---|---|
| **wa-0 lead** | `packages/shared/**` (P owns the WORDING of `whatsapp-notices.ts` and of `portal-notices.ts` v2), `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, `package.json` files + lockfile, `apps/api/src/app.module.ts`, `apps/api/src/config/env.ts`, `deploy/api.env.example`, `apps/api/src/auth/{decorators,auth.module,boot.controller}.ts`, `apps/api/src/core/{tenancy,http}/**`, `apps/api/src/core/storage/object-store.ts`, `apps/api/src/whatsapp/*.ts` except `retention.ts` (module, contracts, state, gate, access, http), `apps/api/src/commerce/otp/otp-center-route.ts`, the placed seam lines in `modules/attendance/attendance.service.ts`, `modules/marks/exams.service.ts`, `modules/notifications/{hub,stream.controller,notifications.service}.ts`, `portal/{portal-public.controller,portal-config}.ts`, `portal/auth/portal-auth.service.ts` (requestCode's first line), `portal/data/portal-admin.{controller,service}.ts`, `apps/web/src/app/{app.routes,app.config}.ts`, `apps/web/src/app/core/{context,layout,notifications}/**`, `apps/web/src/app/features/settings/center/{extra-sections,roles.section}*`, `apps/web/public/i18n/{ar,en}.json`, `apps/web/public/i18n/settings/**`, `docs/{CONTRACTS,PHASE5-PLAN,ARABIC-STYLE}.md`, the wa-0 specs (`packages/shared/test/whatsapp.spec.ts`, `apps/api/test/whatsapp/{gate.int,auto-hooks.int,seams,migration-0015.int}.spec.ts`, `apps/api/test/auth/{route-inventory.spec.ts,route-inventory.snap.txt,routes-of.ts,access-decisions.spec.ts}`, `apps/api/test/core/env.spec.ts`, `apps/api/test/fakes/{fake-meta-graph,fake-s3}*`), `scripts/test/ops.spec.ts` | Contract changes only through the lead. The fakes may be EXTENDED by a WP (additive, with a spec) after asking the lead. |
| **S1 storage + CDN** (independent, ships first) | `apps/api/src/core/storage/spaces-store.ts` (aws4fetch, `files/` / `private/` prefixes, ACLs, Cache-Control, Content-MD5, ≤ 4 parallel PUTs, HEAD + LRU), `apps/api/src/core/media/storage.ts` + `apps/api/src/cms/center/storage.ts` (rewired onto publicMedia(); `filesRoot()` / `setFilesRootForTests()` delegate to object-store.ts; 503 `media_storage_unavailable`, rows only after the PUTs), the `logoFileUrl()` exists check in `apps/api/src/cms/center/snapshot.ts` (that function only), media resolution through `mediaHref` / `absoluteMediaUrl` + `RenderCtx` / `CenterCtx.mediaBase` in `apps/api/src/site-kit/{context,richtext,seo,csp,views}.ts` and `apps/api/src/site-kit/blocks/center/{seo,views}.ts` (and where the renderer builds its ctx: `apps/api/src/site/**` ctx construction only), `apps/api/src/cli/media-{check,migrate}.ts`, `deploy/caddy/{files,common,center}.caddy`, `deploy/Caddyfile`, `deploy/local-caddy/**`, `deploy/ecms-backup.sh` (`MEDIA_REMOTE`), `scripts/deploy.sh` (the FILES_DIR pre-flight → a warning with spaces), `scripts/ops/media-setup.sh`, the thumbnails' `src` in `apps/web/src/app/shared/site-editor/**`, the media pages of `apps/web/src/app/features/website/**` and `apps/web/src/app/features/admin/content/**` (through `mediaHref` + `AppContext.mediaBase()`; those lines only), the pinned CSP test strings (`scripts/test/**` caddy / csp specs), `docs/{OPS,SITE}.md` (media sections), `apps/api/test/storage/**` | Proves local / spaces parity against `fake-s3.ts`; byte-identical output without a base. Bumps the site epoch after the flip (runbook). |
| **M1 Meta core** | `apps/api/src/whatsapp/core/**` (graph client — env URL / version, `Authorization` stripped from errors —; settings test-then-seal + the platform route; the webhook controller / HMAC verifier / raw-event store / processor; the outbox worker + wake + 30 s sweep; templates submit / sync; media in (download ≤ 16 MB, sniffed, privateMedia()) / out; pause / probe / un-pause; the four notifications; registers WA_CREDENTIALS_SOURCE), `apps/api/src/cli/wa-*.ts` (incl. the reseal of both seals), `apps/api/test/whatsapp/core/**` | Uses `waError`, `assertWaManage` / `assertWaOwner`, `waState`, `hub.broadcast('wa_status', …)`; calls `OTP_CENTER_ROUTE.invalidate()` on any settings / template change. |
| **M2 sending** | `apps/api/src/whatsapp/send/**` (reminder vars from the DB, `/reminders/send` + delivery, the window / template choice + 131047 once, automatic sends — `registerWaAutoHooks` — with their re-checks, `portal_link`, the OTP_CENTER_ROUTE provider), `apps/api/src/commerce/otp/{otp.service,otp-delivery,otp-policy}.ts` (routing before the budget step, the center-route budget exemption, `wa_otp_sends`, the same-code fallback, `otp_challenges.route`), `apps/api/src/portal/auth/portal-staff.service.ts` (`send`), `apps/api/test/whatsapp/send/**`, `apps/api/test/commerce/otp-center*.spec.ts` | Never changes `deliveryAvailableFor`'s no-provider behaviour. Fills `ReminderLogEntry.waStatus` in the history (reminders.service.ts history query — that query only). |
| **C1 chat API** | `apps/api/src/whatsapp/chat/**` (list, search, matching — guardian_phone ∪ phone ∪ whatsapp ∪ portal_contacts, live, batched —, thread, compose, the media proxy, read / assign / close / opt-out / delete, the badge — `registerChatUnreadBadge` —, the `chat` emits), `apps/api/test/whatsapp/chat/**` | Reads M1's tables; writes conversations / messages / opt-outs through its own service (M1's processor creates inbound rows). |
| **W1 web: settings + send** | `apps/web/src/app/features/settings/center/whatsapp-business.section.ts`, `apps/web/src/app/features/whatsapp/**` (`WaSendService`: `api` → API.reminders.send, `link` / 409 wa_use_link → wa.me + /log exactly as today; the status chip on `waStatus$`), the send calls in `features/reminders/**`, the attendance sheet's WhatsApp buttons (`features/attendance/**`, those calls only), the exam messages (`features/marks/**`, those calls only), the login link dialog's send (`features/portal-admin/**`, that call only), the console's availability section for key `whatsapp` (`features/admin/settings/platform-settings.page.ts`: its one section entry + `features/whatsapp/console-whatsapp.section.ts`) + its labels in `public/i18n/platform/**`, `apps/web/public/i18n/whatsapp/**` (new scope), `e2e/whatsapp*.spec.ts` | Uses `WA_PATHS`, `WA_TID`, `waSendMode(AppContext.whatsapp(), kind)`. After «تفعيل» / the notice the section reloads the boot. |
| **W2 web: inbox** | `apps/web/src/app/features/chat/**` (master-detail like `pos.page.scss`, mobile `/chat/:id`, the SSE store on `chat$`, blob media, the template picker, FileDrop), `apps/web/public/i18n/chat/**` (new scope), `e2e/chat.spec.ts` | Uses `CHAT_PATHS`, `CHAT_TID`; never shows a chat to a teacher (the guard and the menu rule are wa-0's). |
| **P privacy** | `docs/WHATSAPP.md` (DPIA, processing inventory, the center's Meta onboarding guide in Arabic, operations), `docs/PRIVACY.md` (R25–R29, sub-processors: Spaces, Meta per center; the "no CDN" non-goal removed), `docs/PORTAL.md`, the "no CDN" lines of `docs/{SAAS-DESIGN,SAAS-PLAN,SITE}.md`, the WORDING of `packages/shared/src/whatsapp-notices.ts` (finalize v1) and `packages/shared/src/portal-notices.ts` (`PORTAL_PRIVACY_NOTICE` v2, `PORTAL_PROCESSOR_NOTICE` v2), `apps/api/src/whatsapp/retention.ts` + `apps/api/test/whatsapp/retention*.spec.ts` | Bounded batches; storage objects deleted before their rows. |
| **Q QA** | `apps/api/test/whatsapp/qa/**`, `e2e/whatsapp-qa*.spec.ts`, `e2e/helpers/**` (additive), `scripts/test/{lighthouse,axe,visual}.mjs` (additive targets) | Isolation (a webhook of center A never lands in B; other-WABA entries dropped), abuse (forged / replayed hooks, OTP limits with the center route), teachers 403 everywhere and no `chat` frames, read_only / billing_only, the zero-change invariant (full, pos, kiosk, receipt, marks, door suites green with the setting empty). |
| **R review** | `docs/REVIEW-PHASE5.md` | Adversarial review after Q. |

**Overlaps resolved here:** `api/reminders` is served by two controllers — RemindersController (absences, dues, log,
history; unchanged) and M2's WaSendController (send, delivery). `whatsapp/` holds the lead's frame files at its root and
one directory per WP (`core/` M1, `send/` M2, `chat/` C1) + P's `retention.ts`. The fakes are the lead's; a WP extends
them additively (with a spec) and reports it. `commerce/otp/otp-center-route.ts` is the lead's (the seam); the rest of
`commerce/otp/**` is M2's.

## Phase 5 — S1 Spaces + CDN media (as built; `saas-s1-media`, in production since 0579f20 with `MEDIA_STORAGE=local`)

- **`core/storage/spaces-store.ts` `createSpacesStore(visibility)` is REAL** (wa-0's stub is gone): `SpacesStore` over
  `aws4fetch` 1.0.20 (SigV4, no SDK), path-style `<MEDIA_S3_ENDPOINT>/<bucket>/<key>`; public → bucket key
  `files/<key>`, `x-amz-acl: public-read`, `PUBLIC_CACHE_CONTROL`, served at `MEDIA_CDN_BASE/files/<key>` (=
  `mediaHref`); private → `private/<key>`, `x-amz-acl: private` (the CDN and anonymous reads 403), read back signed by
  the API only (`SPACES_PREFIX`). Content-MD5 on every PUT + the answer's ETag checked; ≤ `PUT_CONCURRENCY` (4) PUTs a
  process; a positive-HEAD LRU (keys are content-addressed; a delete evicts); DELETE best effort (DeleteObjects ≤ 1000
  keys, else one DELETE per key); `list()` pages ListObjectsV2; 15 s timeouts (PUT 30 s), redirects refused, one retry
  after 5xx / 429 / a network failure; errors name the operation / key / status / S3 code, never a header, a signature
  or the secret (the signer is non-enumerable: no log, inspection or JSON of a store shows the key).
- `core/media/storage.ts` and `cms/center/storage.ts` go through `publicMedia()` (`filesRoot()` = `localPublicRoot()`,
  `setFilesRootForTests()` delegates to `setLocalMediaRootsForTests({public})`); rows written only after the PUTs; 503
  `media_storage_unavailable` when the store refuses. `cms/center/snapshot.ts logoFileUrl()` checks the object with
  `head()`.
- **Output resolution:** `RenderCtx.mediaBase` / `CenterCtx.mediaBase` (`string | null`); the renderer's INPUTS take it
  OPTIONAL — `mediaBase?: string | null` on `site-kit/api.ts`, `site-kit/center-api.ts`, `site-kit/richtext.ts`,
  `site/server.ts`, `site/center-handler.ts` — absent = null = byte-identical output. Images, srcset, Markdown images,
  og:image, twitter:image, JSON-LD, the logo, favicon and gallery; ecms-site and both previews pass `mediaCdnBase()`;
  the live site CSP's img-src gains the CDN origin (`site-kit/csp.ts`). The SPA: `AppContext.mediaBase()` in the
  editor's thumbnails, the share-card preview, the Markdown preview and a post's cover (display only; what is stored
  stays `/files/…`).
- **Caddy:** the SPA CSP is a pair of `?` defaults on `ECMS_MEDIA_ORIGIN` (`@spaCspPlain` / `@spaCspMedia`; unset =
  Release 0's policy — plus, since the integration, `media-src 'self' blob:`), repeated in center.caddy's fail-open
  route; `files.caddy` imports `files_miss`: production 302 to `ECMS_MEDIA_CDN/files/…` (a day) for a stored name
  missing from disk, else the 404 of before; the door has a fake CDN.
- **CLIs / ops:** `cli/media-migrate.ts` (`--dry-run`, `--copy`, `--verify`, `--prune-local --min-age-days`, `--pull`,
  `--bump-epoch`), `cli/media-check.ts` (public via the CDN, private refused, anonymous listing refused, cleanup),
  `scripts/ops/media-setup.sh` (owner-run: api.env `MEDIA_S3_*` + `MEDIA_CDN_BASE` with `MEDIA_STORAGE` untouched, the
  `[media]` rclone remote, caddy.env + Caddy's systemd drop-in, the probes), `deploy/ecms-backup.sh` `MEDIA_REMOTE`,
  `scripts/deploy.sh`'s FILES_DIR pre-flight (a warning with spaces). Runbook: docs/OPS.md §2.4 / §4.1 / §6.2 / §10 /
  §12.4.
- **Files touched beyond the ownership table** (all for the resolution above): `cms/center/{media.service,preview}.ts`,
  `core/media/media.service.ts`, `site-kit/{api,center-api}.ts`, `site-kit/blocks/{data,media}.ts`,
  `site-kit/blocks/center/{content,layout,types,ui}.ts`, `site-preview/preview.controller.ts`, `site/{main,server,
  center-handler}.ts`; web `shared/site-editor/{media-store,media-field,media-library,seo-panel,markdown-preview}.ts`,
  `features/admin/content/post-edit.page.ts`; `deploy/local-caddy/{Caddyfile,run.sh}`; `scripts/test/{deploy,
  front-door,media-backup,media-setup}.spec.ts`. The seams spec follows S1 (`writeMediaFile` → `publicMedia()`; spaces
  names the missing `MEDIA_S3_*` keys; int 0579f20).
- Open (optional, S1's report): the fake S3 has no DeleteObjects (the store's per-key fallback is what the fake
  exercises; DeleteObjects itself is specced against a stand-in); a `MEDIA_REMOTE` comment in units.txt.

## Phase 5 — M1 Meta core (as built; `saas-m1-meta` 9da668e..5303b28)

**The API for the other WPs is `whatsapp/core/index.ts` only:**
- **Sending:** `waOutbox.queueMessage(tx, WaQueueMessageInput, tenant?)` (creates / touches the conversation + a pending
  wa_messages row + the outbox row; idempotent by `idemKey`: the same key answers the first call's rows, nothing
  touched), `waOutbox.enqueue(tx, WaEnqueueInput, tenant?)` (an existing outbound message), **`waOutbox.cancel(tx, id,
  reason = 'cancelled')`** (a queued row nobody holds → `cancelled`, `last_error` = the reason unless the default; its
  message `failed`, `error_title` = the reason), **`waOutbox.refresh(tx, id, {payload, altPayload?, alt?, dueAt?, kind,
  body, templateKind?, templateName?, templateLanguage?})`** (re-render / re-time a queued row nobody holds; false once
  claimed / cancelled / sent). `WaGraphMessage` = the Graph body without messaging_product / to /
  biz_opaque_callback_data; `altPayload` = the template variant sent ONCE on 131047 (sync or by the failed webhook);
  `alt` = how the message reads then (stored by M1 — callers never write that format). `waReady(conn, tenant)` →
  `{…waState, locked, dailyCap, sentToday, capLeft, modes, mode(kind)}`. `waSendNow(conn, tenant, {to, payload,
  opaque?, timeoutMs?})` → `accepted {wamid}` | `refused {code, reason, error}` (before acceptance: a fallback is safe)
  | `ambiguous` (never fall back) — M2's OTP; not counted in the daily cap (M2's `daily_otp_cap` is). `sendWaReadReceipt`.
- **The worker:** `drainWaCenter(db, tenant, opts?)` — events, media, then (only while the center may send: active, not
  paused, not locked) **the pre-send hook `registerWaPreSend(fn): WaPreSend | null`** (returns the one it replaces; M2
  registers its automatic sends' re-check; its failure is logged, never thrown) and the send loop (intent first, lease
  180 s, `o:<outboxId>` opaque, in_doubt → resolved by the status webhook, never a blind second call; ≤ 3
  definite-failure retries, never an OTP; pair spacing ≥ 6 s per number in process memory; ≤ 10 / s; the daily cap per
  Cairo day + ONE `whatsapp.cap_reached` notification); `hasWaWork`, `waWake` (after-commit, 250 ms for interactive
  sends), the 30 s sweep (≤ 2 centers at once).
- **Inbound:** `registerWaInboundSink` / `storeInboundMessage` (the default sink: the conversation, the message, a pending
  wa_media row, the opt-out keywords «إيقاف» / STOP), `onWaCoreEvent(fn)` after commit `{inbound | status | media}` (C1's
  chat emits), `wa_status` broadcast with the reminder log id from `reminder_log.wa_message_id`.
- **Media:** `downloadWaMedia` (≤ 16 MB, the Graph media id digits only, Meta's lookaside host only, sniffed against the
  allow-list, private storage `t<id>/wa/in/…`, SHA-256 checked, retried within Meta's 30 days), `uploadWaMedia` (413 /
  415 / 409 / 503; the stored copy removed on a refusal), `sniffMedia`.
- **Config:** `onWaConfigChanged(fn)` (after any connection / template change: M2's OTP readiness and C1's badge listen),
  `centerCredentials`, `byoCredentialsSource` (registered as `WA_CREDENTIALS_SOURCE`). `pauseWa` / `unpauseWa`
  (`token_invalid` on 401 / 190, `account_locked` on 131031; the probe un-pauses; a reinstatement never pauses).
- Endpoints (wa-0's paths): the settings (test-then-seal; the App Secret + ids + hook key / verify token in the
  platform's `wa_routes`, the token in `wa_settings`; read_only saves only a narrowing; `accept-notice` owner-only),
  templates submit / sync, the signed webhook (`X-Hub-Signature-256` with the route's App Secret, raw body, 7-day replay
  window, other-WABA entries dropped, the forged counter + ops alert kind `whatsapp_webhook_forged`). Ignored:
  `message_template_quality_update`. CLIs: `wa-reseal` (both seals to the current key, `--check`), `wa-credentials`
  (stdin, test-then-seal; since the final follow-up also `--status`, `--setup-webhook`, `--submit-templates`,
  `--sync-templates`, and no hook key / verify token in its output).
- M1 → M2: the processor marks `wa_otp_sends` failed by wamid on an async failure; `OTP_CENTER_ROUTE.invalidate()` is
  looked up lazily on every configuration change.
- **Integration changes** (the lead): the pre-send hook, `refresh`, `cancel`'s reason (m2-contract-m1.diff, + a spec);
  a download whose conversation was deleted meanwhile removes the copy it stored (skipped, nothing emitted), an upload
  whose row cannot be inserted removes its copy; inbound text stored with portal login tokens masked; the outbox
  «131047» spec no longer races the accepted sends' status webhooks (the fake's `autoStatuses` off there).

## Phase 5 — M2 sending (as built; `saas-m2-send` 6dd2552..8b6ad50)

- **`POST /api/reminders/send`** (`ReminderSendRequest`, never a text): the order — the clientKey replay (under a lock)
  → 404 `student_not_found` → the reference as `/log` checks it (404 / 422: `session_not_found`, not absent, cancelled,
  no marks, exam not published) → 409 `wa_use_link {kind}` → 422 `wa_no_number` → 409 `wa_opted_out` → 409
  `wa_recently_sent {sentAt}` (unless `force`; a failed send does not count) → 409 `wa_daily_cap {cap}`. The vars from
  the DB (`reminder-vars.ts`); window open → the center's text as free text (`preview_url: false`) + the template as
  altPayload; closed → the approved template. Answers `{logId, messageId, status: 'pending', replayed}`; writes
  reminder_log (`wa_api`, `wa_message_id`), the message, the outbox row. **`GET /api/reminders/delivery?logIds=`** — the
  history's scope (`reminderLogScope`). The history rows carry `waStatus`.
- **`reminders.service.ts` exports** (M2 + the integration): `reminderRef`, `sentOk(alias)` (a `wa_api` row whose
  message ended `failed` is not «sent»: every lastSent / lastSentAt query), `reminderLogScope`, and the integration's
  `lastWaSql(same)` / `withLastWa` / `withLastWaKinds` (below).
- **Automatic sends** (`wa-auto.ts`, the toggles in wa_settings): the hooks queue absences (today / yesterday's sheets
  only, not covered by another group), results (present / late with marks; an edit while queued re-renders and pushes the
  due time — `waOutbox.refresh`), exams on publish; source `auto`, `auto:<kind>:<ref>:<student>`. **The re-check is M1's
  pre-send hook** (`registerWaPreSend(waAutoPreSend)` in `WaSendModule`): every queued auto row due within 90 s is
  checked against the data NOW and re-rendered + logged, or cancelled with `skipped:<reason>` through `waOutbox.cancel`
  (`wa_outbox.last_error` = `wa_messages.error_title`; reasons: `invalid`, `auto_off`, `template_not_approved`,
  `already_sent`, `gone`, `no_number`, `number_changed`, `opted_out`, or the reference's code such as
  `student_not_absent`, `session_cancelled`, `no_marks`, `exam_not_published`); a row it could not check waits 60 s
  (never sent unchecked). The inbox shows such a message as failed with that title.
- **OTP** (`commerce/otp/**` + `wa-otp-route.ts`): the route is resolved BEFORE the budget for every `portal_login`
  (`OTP_CENTER_ROUTE.resolve(tenantId, lang, resend?: {challengeId})` — the seam declares `resend` since the
  integration); a center-route send is exempt from the platform's per-center budget (its own `daily_otp_cap` + every
  per-phone / per-IP limit apply); `wa_otp_sends` written before `waSendNow`; refused → the central Odoo route with the
  SAME code (if the central budget has room); ambiguous → no fallback; a resend after a refused / later-failed center
  send goes central. `otp_challenges.route` records it.
- **Portal link:** `PortalStaffService.issueLink(studentId, phone, {send})` (the controller passes `{send: body.send ===
  true}` since the integration) → `sent: {messageId, status} | null` (null = wa.me as before: kind `link` or opted
  out; absent without `send`); the stored text masks the token (`#t=…`).
- Files touched outside `whatsapp/send/**` and `commerce/otp/**`, as briefed: `reminders.service.ts` (the exports
  above + `waStatus`), the lastSent subqueries of `attendance.service.ts` / `exams.service.ts`.
- **Known gaps (accepted):** after a 131047 switch `reminder_log.message` keeps the free text while `wa_messages.body`
  reads as the template; a portal link's outbox payload holds its token until retention masks it (24 h; the link is
  one-use).

## Phase 5 — C1 chat API (as built; `saas-c1-chat` 648aaef..d4dfd81)

- The routes of wa-0 (`chat.controller.ts`'s header is the contract) + **`GET /api/chat/assignees`** (the integration:
  `CHAT_PATHS.assignees`, `ChatUserRef[]`, `@Can('chat:reply')` + `assertChatReply()`; exactly whom `PATCH … {assignTo}`
  accepts — `isChatAssignee`'s rule, one SQL: the active owner + chat:read ∧ chat:reply holders, never teacher-limited —
  by name, ≤ 500). 12 routes under `/api/chat`; the route inventory's rule: reads `chat:read` except the assignees'
  list.
- Errors as answered (the gate spec pins them): an unknown conversation 404 `chat_not_found`, an unknown / foreign media
  404 `chat_media_not_found`, an upload without a multipart body 422 `validation`, `start` without an approved `contact`
  template 409 `wa_template_not_approved`; ids beyond the database's integers 422, never 500.
- Matching = guardian_phone ∪ phone ∪ whatsapp ∪ portal_contacts (live, batched, indexed) → `ChatMatch` only. The media
  proxy streams from `privateMedia()`: the sniffed type, `nosniff`, `default-src 'none'; sandbox`, inline for images /
  audio / video, documents as attachments, `private, max-age=300` + `Vary: Authorization`. SSE `chat {c, k}` with `k` =
  `ChatEventKind` (message | status | read | assign | state | deleted) to canReadChat streams only. **The badge counts
  OPEN conversations with unread messages** (closing takes one off; an inbound reopens it; follows `onWaConfigChanged`).
- **Integration:** the stored text of outbound messages and captions (and their previews) masks portal login tokens
  (`maskPortalLoginToken`); Meta gets the text as typed.
- **Residual (accepted, low):** multer buffers ≤ 10 MB before the handler's teacher check for a teacher-limited user
  holding a custom chat:reply role; two concurrent requests with the same clientKey may get an empty 200 (untested).

## Phase 5 — W1, W2 and P (as built)

- **W1** (`saas-w1-wa` ac24ce9..ddf61b5): the «واتساب للأعمال» section (write-only secrets + test, PIN, receiving,
  templates, the owner's notice, the activation lock, the options), the console's availability section
  (`/admin/settings/whatsapp`), `WaSendService` (a fresh clientKey per click; the fallback matrix: `wa_use_link` /
  `wa_template_not_approved` → the kind, `wa_daily_cap` / `wa_paused` / `wa_unavailable` / `wa_not_configured` → every
  kind, anything else → that message, `wa_recently_sent` → «إرسال مرة أخرى» + force, `wa_opted_out` → said, no
  fallback), the status chip, sends in reminders / the attendance sheet / exam results / the login-link dialog.
  Integration: the rows' **`lastWa`** (shared `ReminderLastWa {logId, messageId, status, sentAt}` — `sentAt` added to
  W1's shape for the chip's time; `AbsenceReminderRow` / `DueReminderRow.lastWa?`, `AttendanceSheetRow` /
  `ExamSheetRow.lastWa?: Partial<Record<ReminderKind, ReminderLastWa>>`): the latest `wa_api` send of the message whose
  wa_messages row exists, any status, NONE once a later row of it exists (a wa.me send after it) — the field is left
  out when there is none (a center without WhatsApp: the same JSON); `WaSendService.adopt()` takes them (never stored
  in the tab's memory, never counted as «sent» there; the newer log row wins; the stream moves them); `WA_TID` +=
  `confirmEnable`, `disconnectOk`, `rotateOk`, `sendAgain`, `consoleConfirm`; `WA_HELP_PATH` =
  `/help/messages/whatsapp-business`; `WaWebhookSetupResult.url / subscribedAt / verifiedAt` optional.
- **W2** (`saas-w2-inbox` a8420a3..59219b4): the inbox under `features/chat/**`. Integration: `CHAT_PATHS.assignees`
  (W2's picker reads it), `NotificationsStore.refreshBadges()` (W2's cast fallback removed), the SPA CSP's `media-src
  'self' blob:` (W2's `media-csp.ts` probe then shows the players), the placeholder page and `CHAT_TID.placeholder`
  removed, `CHAT_TID.fromStudent` + «محادثة واتساب» on the student page (→ `/chat?student=<id>`; inbox on + canReadChat).
- **P** (`saas-p5-privacy` 2564c0f..7746614): `whatsapp/retention.ts` **`purgeWhatsappData(conn, tenantId, now = new
  Date(), opts: WaPurgeOptions = {})` → `WaPurgeCounts {conversations, objects, objectsLeft, outbox, scrubbed,
  webhookEvents, otpSends, done}`**; throws **`WaRetentionError(failures, counts)`** after trying every rule;
  `WaPurgeOptions` = the bounds + `clock` + `store` (tests); **`WA_RETENTION`** (R25 chats 12 months after the last
  message — objects removed and head-verified first, keys outside `t<id>/wa/` never deleted —, R26 webhook events 7 days,
  R27 terminal outbox rows 30 days with login tokens masked after 24 h, R28 OTP sends 7 days; 2000 rows / 50
  conversations / 100 objects a batch, 50 batches a rule, 20 s a center, `lock_timeout` 2 s, `statement_timeout` 15
  s). Notices: `WHATSAPP_PROCESSOR_NOTICE` v1 final; `PORTAL_PRIVACY_NOTICE` v2 (forces re-acceptance: 403
  `portal_notice_required` until accepted) and `PORTAL_PROCESSOR_NOTICE` v2 (not forced), only the code-delivery
  paragraph changed; the published v1 texts stay word for word as **`PORTAL_PRIVACY_NOTICE_V1` /
  `PORTAL_PROCESSOR_NOTICE_V1`**. The help article «ربط رقم المركز على واتساب للأعمال» is in the CMS seed
  (`help.ts`, category `messages`, slug `whatsapp-business`; the seed counts 12 articles / 15 posts) — production's CMS
  is not empty, so the content team creates it in /admin from docs/design/copy/help/12-whatsapp-business.md. Docs:
  WHATSAPP.md (DPIA, inventory WA1–WA13, the onboarding guide), PRIVACY.md R25–R29 + the Spaces / CDN sub-processor rows,
  PORTAL.md.

## Phase 5 integration (`saas-wa-int`, the lead)

From 9e9a7c4 (int b993f72 + M1 + the gate / ops fixes). Merged with `--no-ff`, in order: `int` 5355456 (S1 + the seams
fix + docs, = production 0579f20 + docs), W1 `saas-w1-wa` ddf61b5, M2 `saas-m2-send` 8b6ad50 (d8cbbe8 + a spec fix), C1
`saas-c1-chat` d4dfd81, P `saas-p5-privacy` 7746614, W2 `saas-w2-inbox` 59219b4 — no textual conflict anywhere (the
expected overlaps had stayed apart: each WP sent its diff to a lead file instead of editing it).

**The contract requests, all applied:**
- `gate.int.spec.ts` combines M2's and C1's diffs (+ the assignees route): every handler pins its real answer — M1's
  REACHED, C1's `CHAT_REACHED` (status AND code), M2's send 404 `session_not_found` past the guards and delivery 200.
- M1's pre-send hook / `waOutbox.refresh` / `waOutbox.cancel(…, reason)` (m2-contract-m1.diff + a spec); M2 registers
  `waAutoPreSend` with `registerWaPreSend` (no wrapped drainer, `drainWithAutoChecks` gone) and goes through
  `refresh` / `cancel` (it no longer writes M1's stored alt format or the skip reason itself).
- m2-contract-other.diff: the login-link controller passes `{send: body.send === true}`; `OTP_CENTER_ROUTE.resolve(…,
  resend?: {challengeId})` in the seam, M2's cast gone (+ a controller spec).
- `NavBadges.chatUnread` = OPEN conversations (C1's wording).
- W1: `ReminderLastWa` / `lastWa` filled server-side (`lastWaSql`, one correlated subquery per row on
  reminder_log_kind_student_sent_idx; the field omitted when none) and adopted by `WaSendService`; `WaWebhookSetupResult`
  optional fields; playwright `BOTH` += `whatsapp-settings` and `chat`; `WA_TID` confirmation ids; part B gets its
  absence fixture (the sheet's one-click send reaches «تم التسليم» through the fake's status webhooks; a second tab shows
  the chip from `lastWa`).
- P: `WA_HELP_PATH` = `/help/messages/whatsapp-business`; **tenant migration 0016_wa_indexes** (0015 is in production);
  the CONTRACTS entries above; **Caddy `log_skip` for `/api/public/wa/hook/*`** — inside api.caddy's `/api/*` block (a
  top-level route makes Caddy re-sort the hosts' handle blocks, which the Release 0 comparison would rightly flag); no
  deploy-caddy probe: a log-only rule answers nothing different (the portal login rule is likewise unprobed). C1's
  suggestion: stored chat text masks portal login tokens (also inbound and captions). M1's suggestion: no media object
  left without its row (download and upload races).
- W2: `CHAT_PATHS.assignees` + `GET /api/chat/assignees`; `NotificationsStore.refreshBadges()`; the SPA CSP's `media-src
  'self' blob:` (common.caddy's two variants + center.caddy's fail-open copy; the pins: `SPA_CSP_RELEASE0` +
  `SPA_CSP_MEDIA_SRC`); `BOTH` += chat; the placeholder page gone; «محادثة واتساب» on the student page.
- Hardened without weakening: M1's outbox «131047» spec (the fake's `autoStatuses` off there: each event count waits
  for the failure it names; the pair-spacing precondition asserted); P's retention afterAll (120 s); the portal auth
  world accepts the CURRENT processor notice; the portal QA stack's national ids unique by construction.

**Deviations / decisions:** `ReminderLastWa.sentAt` added to W1's shape (the chip's time); a `lastWa` is dropped once a
later reminder_log row of the message exists (a wa.me send after the API one); the assignees route is `chat:reply`
(the inventory's «GETs are chat:read» rule names its one exception); re-enabling a portal after switching it off needs
the CURRENT processor notice (v2 since P — the p4 rule; an enabled portal stays on with v1).

**Gates (2026-10-16, on saas-wa-int):** typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on
fresh throw-away `p5i` databases (`--maxWorkers=6`, CADDY_BIN set; the throw-away PLATFORM_DB migrated): **427 files
(426 + 1 skipped), 4537 passed / 14 skipped / 0 failed**, no `it.fails`. The earlier runs found, each fixed: an
unmigrated throw-away PLATFORM_DB (tls-ask's deny cache — the environment, not the code), the portal auth world still
accepting processor notice v1, the portal QA stack's random national ids colliding, P's retention afterAll at the 10 s
default; one load flake met and green alone: `portal/auth/limits.int` (the timing median). Script specs on a real Caddy
2.11.7: **169 passed / 3 skipped** (+1: the webhook's log rule). **`npm run migrate`** from production's state (a
throw-away platform migrated and a center provisioned by the PRODUCTION code — int's dist built for 0579f20: platform 9
migrations = 0008, center 16 = 0015, one wa_conversations row) → this branch's `migrate.js --all`: platform unchanged (no
platform 0009), the center 17 (0016 applied: both indexes), the row kept; the rerun a no-op; dropped. Production ng
build: initial **985.85 kB** (986.13 before; the inbox, the settings and the sends stay lazy). e2e on this worktree's
ports (API 3368, ecms-site 3468, fake Odoo 3568, door 4468, `ng serve` 4368; the fake Meta Graph on 3668 as the API's
`WA_GRAPH_URL` through stack.sh's new `E2E_WA_GRAPH_URL`): the whole **`front-door` project** (center_site,
`E2E_PORTAL_API=1`, `E2E_WA_API=1`, `E2E_CHAT_API=1`: BOTH part Bs in one run) **102 passed / 2 skipped** (center-site-seed
without E2E_CENTER_SITE_SEED; portal-qa's WebKit test) + 1 load flake green alone (center-site-builder's «live within
15 s», 2 / 2 alone); `chromium` (dev server) **full, pos, kiosk, receipt, marks 5 / 5**. A manual end-to-end on the
stack with the fake Meta (a temporary spec, not committed): **10 / 10** — not listed: the boot without `whatsapp`, 404
`wa_unavailable` / `chat_disabled`, send 409 `wa_use_link`, rows without `lastWa`, the portal code through Odoo (route
`central`), no outbox row → listed: credentials tested + sealed, the auto-webhook verified by the fake's handshake,
every template approved by the fake, the owner's notice, «تفعيل» with OTP + the inbox → one-click absence: the template
(window closed), «تم التسليم» through the fake's signed status webhooks, the list's `lastWa` → a fake inbound reply opens
the window, the next send is free text (`preview_url: false`) → the automatic absence after a sheet save (the pre-send
re-check, reminder_log `wa_api` by no one) and `skipped:student_not_absent` when re-marked present, nothing to Meta →
the portal code from the center's number (`route center`, `wa_otp_sends` without a code) and, the fake refusing
(132001), Odoo with the same request (`route central`) → the chat API (list, thread, reply delivered, upload + the
private proxy with the same bytes and `nosniff`, an inbound image stored, assignees) → on the door a real Opus voice note
and a VP9 video play from their blobs under the production CSP, 0 console errors → «إيقاف» → `wa_optouts`, the next
send 409 `wa_opted_out` → unlisted again: exactly as before. Every database made for these runs was dropped.

**Production (the next deploy of int after this branch merges):**
1. **Migrations:** tenant **0016_wa_indexes** only (two partial indexes, `IF NOT EXISTS`, SHARE on wa_messages /
   wa_outbox — empty in production); no platform migration (0008 is the latest). `scripts/deploy.sh` runs it.
2. **Env:** nothing new (wa-0's keys: `WA_GRAPH_URL` default https://graph.facebook.com, `WA_GRAPH_VERSION` v26.0;
   `ECMS_SECRET_KEY`, already set, seals the centers' tokens; `MEDIA_STORAGE` stays local).
3. **Caddy:** api.caddy (the webhook's `log_skip`) and common.caddy + center.caddy (`media-src 'self' blob:`) →
   `scripts/deploy-caddy.sh --dry-run`, then for real, after the app deploy; then the usual browser check of demo (0
   console errors under the real CSP).
4. **The zero-change invariant with the platform's `whatsapp` list empty** (checked by the gate spec, the e2e
   invariants and the manual run): the boot carries no `whatsapp` / `mediaBase`; `/api/whatsapp/**` 404
   `wa_unavailable`, `/api/chat/**` 404 `chat_disabled`; the reminder lists and the sheets answer the same JSON
   (`lastWa` left out); no menu item, settings section, permission rows, student-page button or chip; portal codes
   through Odoo (`route central`); the WhatsApp sweep reads the empty platform `wa_routes` once every 30 s. What
   changes for EVERY center regardless: the SPA's CSP gains `media-src 'self' blob:` (after deploy-caddy); P's portal
   notices v2 — a portal-enabled center's guardians see the privacy notice again (403 `portal_notice_required` until
   they accept: the demo pilot only), and a center switching its portal back on accepts processor notice v2; the help
   article is in the seed only (production's CMS is not empty: the content team publishes it).

## Phase 5 final follow-up (`saas-wa-int`, the lead) — R5's decided questions, Q5's bugs, the low items

Merged with `--no-ff` `saas-r5-review` (`c0d0def`, 7 commits) then `saas-q5` (`d844b5d`, 14 commits) onto 95f48fc: no
textual conflict. Q5's 17 failing tests (one per filed bug) then went green one fix at a time — no test weakened; the
titles that described a bug now say «(fixed)» and what holds; the earlier specs whose premise a decision changed are
named where it applies (core outbox.int: `broadcast` gained its audience filter; C1's chat-access / chat-list; M1's
core-units «a ZIP named .docx»).

**Q5's bugs (each with its named test, apps/api/test/whatsapp/qa/**):**
- **S1–S4 — never sent unchecked** (`whatsapp/core/wa-drain.ts`, `send/wa-auto.ts`): the housekeeping frees a dead
  pass's claim on a QUEUED row (lease run out) so the pre-send check sees it (S1); `WaPreSend` resolves
  `WaPreSendResult {cleared}` — the automatic rows it re-checked valid — and `claim()` takes an automatic row only from
  that list (`source <> 'auto' or id = any(cleared)`): a check that throws, finds the center unavailable, or never saw a
  row (queued during a long pass) sends none (S2, S3); the postponement is `greatest(due_at, now() + 60 s)` (S4). No
  pre-send hook registered = no automatic send at all.
- **S5** (`send/wa-otp-route.ts`): the sender re-reads the center (`tenants` row) before the Meta call — locked
  (`billing_only`), suspended or gone since the cached readiness → refused before anything went out → Odoo with the same
  code (and the cache entry dropped).
- **S6** (`chat/chat-write.ts`): the uploads of one (center, clientKey) run one at a time in the process
  (`oneUploadAtATime`): the retry finds the first's message — ONE stored copy, ONE Meta upload. The API is one process
  (systemd `ecms-api`); across processes R5's discard still leaves no stored copy without its row.
- **I1 = R5 Q6** (`core/wa-outbox.ts publishStatus`, `notifications/hub.ts`): `wa_status` goes to the inbox's readers
  (StreamSee.chat, never teacher-limited) and to the message's sender (`wa_messages.sent_by`, StreamSee.waStatus) only;
  `broadcast()`'s filter also receives the stream's user id.
- **R1, R2, R5** (`@ecms/shared` `maskPortalLoginToken`, `PORTAL_LOGIN_TOKEN_SCRUB_SQL`; `core/wa-inbound.ts`;
  `whatsapp/retention.ts`): a token is masked wherever the portal would read it — the fragment's first or any `&`-part,
  `#` / `&` / `=` typed, `%`-encoded once or twice, any case; every text value of an inbound `extra` (a location's name /
  address) too; R27's scrub uses the shared POSIX superset with `regexp_replace(…, 'gi')` / `~*` (it matched `#t=` only).
- **R3** (`chat-write.ts removeConversation`): every object of the conversation proven gone (`head`) before any row
  goes, else **503 `media_storage_unavailable`** («تعذّر حذف ملفات المحادثة الآن، فلم تُحذف المحادثة…») and nothing
  deleted.
- **R4**: **tenant 0016 += `reminder_log.wa_status`** (nullable text, no default — catalog only; 0016 is not deployed, so
  it went into 0016; `migration-0016.int` pins it): `keepWaStatusSql` copies the message's status onto its `wa_api`
  reminder rows before the messages go (removeConversation's transaction, R25's batch); `sentOk` also reads it — a send
  Meta refused stays «not sent» (the lists, `wa_recently_sent`, the automatic «already sent?»).
- **M1** (`core/wa-media.ts uploadWaMedia`): the private store refusing the write → 503 `media_storage_unavailable`
  (MEDIA_STORAGE_ERRORS), nothing stored or sent to Meta.
- **L1** (`core/http/error-mapping.ts`): `wa_graph_unavailable`, `wa_server_key_missing`, `media_storage_unavailable`
  join EXPECTED_UNAVAILABLE (a warning without a stack; `error-mapping.spec` pins them).
- **Z1** (`chat/chat-live.ts chatUnreadBadge`): the platform's list is read on every call (one platform row, like the
  gates), the count stays cached 30 s: un-listed, `chatUnread` is gone at once.
- **W1 info** (`@WaDisconnect()`, `wa-gate.guard.ts`): `DELETE /api/whatsapp/settings` passes the gate when WhatsApp is
  available OR the center, un-listed, still holds a connection (a `wa_routes` row or saved credentials) — it frees its
  number / app; a center never connected answers 404 `wa_unavailable` as before.

**R5's decided questions:**
- **Q1** (codes to an opted-out number): no change — they are sent (the person asked; the portal's daily cap applies).
- **Q2** (`@ChatErase()` on `DELETE /api/chat/conversations/:id`): whatsapp:manage + WhatsApp available, the inbox on or
  off (un-listed: 404 `chat_disabled` like every /api/chat route). C1's `chat-access.int` premise («the inbox off → every
  route 404») changed with it: with the inbox off it now erases a conversation and its file. The route inventory's
  snapshot: `wa="erase"` / `wa="disconnect"`. (The SPA reaches «حذف المحادثة» from the inbox only; with the inbox off it
  is the API's — support on the center's written instruction.)
- **Q3** (`core/wa-inbound.ts normalizeOptOutText`): NFKC, no bidi / zero-width marks, no tashkeel / tatweel, every alef
  form → ا, ى / ی → ي, trimmed; «ايقاف» or STOP in any case, the whole message only.
- **Q4**: `ChatConversationDto.optOutSource` (`keyword` | `staff` | null); `PATCH … {optedOut: false}` on a keyword
  opt-out without whatsapp:manage → **403 `chat_optout_keyword`** (WA_ERRORS); the inbox hides «السماح بالرسائل مرة
  أخرى» then and says who asked (`chat.context.optedOutByNumber`). C1's list spec counts the new key.
- **Q5 / O1** (`core/wa-settings.service.ts assertAppFree`): **409 `wa_app_in_use`** («تطبيق Meta هذا مربوط بمركز
  آخر…») for an app id another center's ACTIVE route uses — checked once the test passed (no oracle without the app's
  secret), again under `pg_advisory_xact_lock(hashtext('ecms:wa_app:<id>'))` in the platform transaction; no platform
  index (no platform 0009). W1's settings show it like `wa_phone_in_use` (every check passed, WA_ERRORS' text).
- **Q6** = Q5-I1 above. **Q7** (the webhook's 4 MB): no change.

**The low items:** **O3** (`core/wa-hook.service.ts filterForRoute`, `core/wa-processor.ts`): the entry's `time` is kept;
a template / account / phone change older than 7 days is dropped at the hook and skipped by the processor; a template
status / category applies only when the row was not updated after the event (60 s of slack), a ban only when no passing
connection test came after it; no `time` → applies as before. **O4** (`downloadWaMedia`): the row's update throwing
deletes the stored copy (the row stays pending). **O6** (`sniffMedia`): a ZIP is docx / xlsx / pptx only with
`[Content_Types].xml` and `word/` | `xl/` | `ppt/` among its entry names — core-units' «`PK…x` named a.docx is a docx»
was exactly that hole (premise corrected); an ISO-BMFF still-image brand (heic, heix, mif1, msf1, avif, avis, …) is
refused, never stored as video/mp4. **O2** (a shared WABA's name / quality updates reach every center of it) — skipped:
O1 makes it moot for one app; one WABA under two apps is not a setup the guide allows. **O5** (the re-check's ~60 s
window inside a long pass) — skipped: bounded by AUTO_CHECK_BUDGET_MS / the pass budget, and a row queued during the
pass is no longer claimed (S3).

**Also:** `playwright.config.ts` DOOR_ONLY += `whatsapp-qa` (run by `e2e/whatsapp-qa.config.ts`); docs/WHATSAPP.md
(§5 opt-out, §6 R25 / R27, §7, §8, §11, §12 «no disconnect before un-listing», one app per center).

**Found by the gates, fixed:** the door project lost website.spec «the design: a palette failing WCAG AA…» three runs in
a row (green alone): «التصميم» was editable while the website settings were still loading, and their arrival reset the
draft (a linkedSignal) — the typed colour was gone. `theme-model.ts themeEditable(site:edit, settings)` keeps the
editor disabled until they are loaded (theme-model.spec); the full door run is green with it. (Also met: a door
`center-site` «index.html byte for byte» failure after rebuilding the SPA under a running stack — the stack serves the
index it read at start; restarted, green. Environment, not code.)

**Gates (2026-10-16, on saas-wa-int):** typechecks clean (shared, api, api site, web app, web site, e2e). Vitest on fresh
throw-away `p5f` databases (`ecms_t_p5f*` for every ECMS_*_TEST_DB / ECMS_OPS_IMPORT_DB / ECMS_REMINDERS_TEST_DB, a migrated
`ecms_platform_p5f`; the shared ecms_t_wa / ecms_t_a4 reset first; `--maxWorkers=6`, CADDY_BIN set), on the final
commit: **439 files (438 + 1 skipped), 4634 passed / 14 skipped / 0 failed, no `it.fails`**. An earlier full run met one load flake, green alone 3 / 3:
`billing-saas/lifecycle/lifecycle-states.int` «monthly → yearly at the renewal» (the void delivered twice under load —
B3's, untouched here). The QA folder `apps/api/test/whatsapp/qa/**` **8 files, 76 / 76** (17 were the filed bugs).
Script specs on a real Caddy 2.11.7: **169 passed / 3 skipped** (no Caddy change in this follow-up). **`npm run migrate`
from production's state** (a throw-away platform migrated and a center provisioned by the PRODUCTION code — the git
archive of 0579f20: platform 9 migrations = 0008, center 16 = 0015, a conversation + a failed message) → this branch's
`migrate.js --all`: platform unchanged (9), the center 17 (0016: both indexes + `reminder_log.wa_status` text, nullable),
the rows kept; the rerun a no-op; dropped. Production ng build: initial **985.85 kB** (unchanged). e2e on this worktree's
ports (API 3368, ecms-site 3468, fake Odoo 3568, door 4468, `ng serve` 4368, the fake Meta Graph on 3668 as the API's
`WA_GRAPH_URL`): the whole **`front-door` project** (center_site, `E2E_PORTAL_API=1`, `E2E_WA_API=1`, `E2E_CHAT_API=1`)
**103 passed / 9 skipped / 0 failed** (center-site-seed without E2E_CENTER_SITE_SEED, portal-qa's WebKit test, and
whatsapp-qa's 7, which skip themselves outside its own config); **`npx playwright test -c e2e/whatsapp-qa.config.ts`
8 / 8** (door-setup, wa-qa × 6 in Chromium incl. the voice note and the video PLAYING under the production CSP and a
double click sending one message, wa-qa-iphone in WebKit); `chromium` (dev server, the API's links on 4368) **full, pos,
kiosk, receipt, marks 5 / 5**. Every database made for these runs was dropped.
**Re-run on the merge with main** (`a2079f3` = main `b6e7762`, saas-media-prefix's `MEDIA_S3_PREFIX`; fresh `p5f`
databases, `--maxWorkers=6`, CADDY_BIN set): typechecks clean; vitest on the merge **440 files (439 + 1 skipped), 4662 /
15 / 0**, and on the final HEAD (+ the prefix spec, + `cli/wa-credentials`' modes and spec, 8 / 8) **442 files, 4672 / 15**
with one load flake green alone 3 / 3 (`commerce/signup.int` «instant: complete … provisions», the starter pages read
before they were written; untouched here); script specs **185 / 4**; `-c e2e/whatsapp-qa.config.ts` **8 / 8**. With
`MEDIA_S3_PREFIX=ecms/media` set for the whatsapp + storage folders: 35 / 39 files green — the 4 others pin the bucket's
ROOT layout by construction (a `MEDIA_CDN_BASE` without the prefix's path, which env() rightly refuses; the root
configuration) — and the new `whatsapp/qa/spaces-prefix.int` (3 / 3) proves the inbox's files land at
`ecms/media/private/t<id>/wa/…` and that «حذف المحادثة» (503 when refused) and retention R25 delete them there, the
backups beside the folder untouched. The folder runs met `storage/media-epoch.int` / `media-parity.int` afterAll
timeouts under load, each green 3 / 3 alone.

**Production (the next deploy of int after this branch merges):**
1. **Migrations:** tenant **0016_wa_indexes** — the two partial indexes (`IF NOT EXISTS`, SHARE on wa_messages /
   wa_outbox, both empty in production) and `reminder_log.wa_status` (`ADD COLUMN IF NOT EXISTS`, nullable, no default:
   catalog only, a brief ACCESS EXCLUSIVE on reminder_log within the migrator's 10 s lock_timeout). Expand-only: the
   previous release never reads the column, so a rollback is the symlink switch. **No platform migration** (0008 stays
   the latest; `wa_app_in_use` is an application check under an advisory lock, no index). `scripts/deploy.sh` runs it.
2. **Env:** nothing new.
3. **Caddy:** as the integration's (api.caddy's webhook `log_skip`, common.caddy + center.caddy `media-src 'self'
   blob:`) — nothing new here: `scripts/deploy-caddy.sh --dry-run`, then for real, after the app deploy; the browser
   check of demo (0 console errors under the real CSP).
4. **The zero-change invariant with the platform's `whatsapp` list empty** holds as stated in «Phase 5 integration» —
   the gate spec, the QA zero-change spec on the real processes and the e2e invariants all green. The follow-up's own
   differences, all invisible to a center that never connected: `DELETE /api/whatsapp/settings` answers 204 only for an
   un-listed center that STILL holds a connection (none in production) — 404 `wa_unavailable` for everyone else, as
   before; `GET /api/notifications/badges` for a chat:read holder (owners, admins) reads the platform's `whatsapp` row
   once per call (the inbox badge's availability, no longer inside the 30 s badge cache: one primary-key read on the
   platform database); the reminder lists' «sent» test also reads `reminder_log.wa_status` (null everywhere); the
   website's «التصميم» waits for its settings before it is editable (every center with a website).
5. **The demo pilot:** after the deploy and deploy-caddy — (a) the content team publishes the help article
   `/help/messages/whatsapp-business` (WHATSAPP.md §13; production's CMS is not empty); (b) the owner lists `demo` in
   the console's `whatsapp` setting; (c) demo's owner follows the article with demo's OWN Meta app (one app per center:
   `wa_app_in_use` otherwise), «اختبار الاتصال» → «حفظ» → «تسجيل الرقم» → «ضبط الاستقبال تلقائيًا» → «إرسال القوالب
   للمراجعة» → the owner accepts «إشعار معالجة البيانات» → «تفعيل»; (d) checks: a one-click absence reaches «تم التسليم»,
   a reply lands in «محادثات واتساب», «ايقاف» (any spelling) from a test phone stops the reminders and only the owner /
   an admin can lift it, a portal code leaves from the center's number; (e) to stop the pilot: remove demo from the list
   (takes effect at once: wa.me + Odoo, the inbox badge gone) — «إلغاء الربط» is no longer needed first; it stays
   possible afterwards (`DELETE /api/whatsapp/settings`, whatsapp:manage) and frees the number and the app.

## Phase 6 — WP-A (design & renderer; `mkt-a-design`, from int 270af68)

The contract of docs/PHASE6-MARKETING-PLAN.md «Contract», as committed (`b9c7a5c contract(site): Phase 6 step 0`), and
what WP-A built on it. The site's own behaviour is described in docs/SITE.md §10.

**Shared (`packages/shared/src/site/blocks.ts`):**
- `MOCK_SCREENS` += `chat`, `wa-status`, `center-site`, `portal`, `subscription`; the `mock` field options carry their
  Arabic and English labels («محادثات واتساب»، «رسالة من رقم المركز وحالاتها»، «موقع المركز»، «بوابة الطلاب وأولياء
  الأمور»، «اشتراك المركز»).
- `badge: lText(24).optional()` on feature-grid items, feature-bento items, feature-rows items and product-tour tabs, with
  an inspector field «شارة صغيرة» / “Badge” (hint «مثل: جديد»). **Deviation from the plan's wording, decided at step 0:**
  `.optional()`, not `.default(emptyL)` like the earlier added fields — a zod default makes the key required in the
  inferred output type, which would have broken every existing seed module's typecheck (WP-B's files). Absent or empty
  means no pill; the editor's bilingual field already reads an absent value as empty.
- `siteIconSchema` is a name rule (unchanged); the icons are drawn in `site-kit/icons.ts`: `messages-square` and
  `user-round` added (the other eight of the plan were there), plus `paperclip` and `plus` for the inbox drawing. The
  editor's suggested list (`apps/web/.../site-editor/icon-picker.ts`, not WP-A's) already offers `messages-square`; any
  other name can be typed there.

**Renderer (`apps/api/src/site-kit/**`, `apps/web/src/site/**`):**
- The five screens (`mocks/screens-p6.ts`, `_mock-p6.scss`) and the hero stage's reply card; `wa-status` and `portal`
  draw a card beside the phone (`.mock-fig.has-aside`). Figures gain the class `m-<screen>`.
- `context.ts badgePill()`; `features.ts`: a bento tile without a picture renders `tile-plain` (icon first, a corner
  copy of it), a badged one `is-new`; feature rows without any picture get `rows-text`.
- `layout.ts`: `dock()` (the floating WhatsApp button + the phones' CTA bar, one `<aside class="dock">` after the
  footer, marketing page types only, never with a form or in the preview) and the footer's contact line;
  `salesWhatsApp(ctx)` exported.
- `conversion.ts`: the lead forms' aside lists the WhatsApp and the phone of `cms_globals.contact` (`contact-ways`), the
  WhatsApp falling back to `brand.salesWhatsApp`.
- `url.ts`: `phoneDigits()` (`+20 11 2535 3363` / `01125353363` → `201125353363`), `phoneDisplay()`.
- `i18n.ts`: `waFab`, `waFabText` («مرحبًا، أريد معرفة المزيد عن ECMS Pro»), `dock`, `whatsappShort`, `callUs`,
  `contactWays`.
- `site.js`: the reveal's IntersectionObserver fallback (only where `animation-timeline: view()` is missing, only for
  what is below the fold, never under reduced motion) and the CTA bar's `at-top` state.
- Unchanged: the CSP (no new origin; the wa.me targets are plain links), the cookies, the seam (`api.ts`), the page types.

**Specs:** `apps/api/test/site/phase6.spec.ts` (each new screen in both languages and its frame, the Arabic messages on
English pages, the badge in every block / absent / empty / escaped / «قريبًا» wins, `rows-text`, the dock's pages and
targets, signup off, the contact block, the footer, the CSP); `blocks.spec.ts` walks `screens-p6.ts` too (54 drawings,
each first child of a size container); `center-platform-bytes.spec.ts` re-recorded with this branch's site-kit (the
platform's output changed on purpose; the center renderer still never moves it).

**For WP-B (content):** small bento tiles may stay icon-only (`tile-plain`, badged `is-new`); the big pictures belong
in `feature-rows` (`alternate`) or the tour; `wa-status` / `portal` are phones and take a 5 / 7 row; the example center
is «مركز النور التعليمي» (docs/ARABIC-STYLE.md avoids «السنتر»). The contact globals drive the dock: with
`contact.whatsapp` empty there is no WhatsApp button.

**Gates (2026-10-17):** typechecks (shared, api, api site, web app, web site) clean; vitest on fresh DBs (PLATFORM_DB
`mka_vt`; tenant test DBs `ecms_t_mka_*`, the specs' fixed prefix; `--maxWorkers=6`): 443 files, 4649 passed /
71 skipped / 0 failed; door e2e marketing + site-internal + links-regression
18/18 and admin-cms + signup + find-center 12/12 on `mka_e2e`; `qa:lighthouse` (4 pages × 3) and 3 feature pages: all
budgets met; `qa:axe` 0 serious / critical on 44 runs; `scripts/site-shots.mjs --js` all checks passed.

## Phase 6 — WP-B content (as built; `mkt-b-content`, from int 270af68 + WP-A's contract b9c7a5c)

The marketing site's and the help center's content (docs/PHASE6-MARKETING-PLAN.md «B — content»): the CMS seed
(`apps/api/src/cms/seed/**`) and its mirror, the copy deck (`docs/design/copy/**`), kept equal by
`apps/api/test/cms-seed/deck-sync.spec.ts`. No schema or contract change: the seed uses the contract commit as WP-A
wrote it (the `chat`, `wa-status`, `center-site`, `portal` and `subscription` mock screens, the optional item `badge`,
the `messages-square` and `user-round` icons). Production gets this content through WP-C's `cms-sync` (the seed itself
only writes into an empty CMS). The help and blog bodies of the seed are generated from the deck's Markdown, line for
line, so the two cannot drift.

**Pages (26; 22 before).**
- **Home** (`/`) — 13 sections, in order:
  - hero: eyebrow «نظام إدارة المراكز التعليمية في مصر», and a lead naming the center's own WhatsApp number, the website and the portal;
  - the trust bar: four facts;
  - seven before/after pairs (two new: the chat inbox, the portal);
  - the bento: 12 tiles, the four new features as small badged icon tiles; the desktop app and the center address left it;
  - **«الجديد في ECMS Pro»** (`#new`): four rows with the `wa-status`, `chat`, `center-site` and `portal` mocks;
  - **«لمن ECMS Pro؟»** (`#who`): owner, secretary / front desk, teacher, parent;
  - the tour: 6 tabs, the five daily screens plus «محادثات واتساب»;
  - **«بيانات مركزك في أمان»** (`#trust`);
  - the steps: step 1 in its instant variant;
  - the hidden placeholder testimonials;
  - the teaser: 8 lines;
  - the FAQ: 12 questions, incl. WhatsApp costs, the website, how parents follow, paying;
  - the CTA band.
  The announcement reads «واتساب للأعمال من رقم مركزك، ومحادثات واتساب.» and links to `/features/whatsapp-business`.
- **Features:**
  - **New pages:** `/features/whatsapp-business` and `/features/whatsapp-chat`.
  - **Now full pages** (they were «قريبًا»): `/features/center-website` and `/features/portal`. Section ids are kept
    (`fcenterwebsite*`, `fportal*`).
  - **Updated:** `/features/reminders` (one-click API sends when connected, wa.me otherwise; automatic sends; a new
    row; FAQ «هل تُرسل الرسائل تلقائيًا؟» answers «إن أردت») and `/features/marks` (direct and automatic sends).
  - **The overview:** a «الجديد» group of four badged cards (two columns); only `desktop` remains «قريبًا».
  - Each new feature page has a hero eyebrow «جديد» with its mock screen.
- **Pricing:**
  - «كل شيء مشمول»: nine groups of four lines; the WhatsApp Business, center website and portal groups are badged.
  - The trial timeline has 5 steps. Step 5 is «يُغلق المركز» with no export: a locked center's owner reaches only «اشتراك المركز».
  - The payment-methods band is shown: bank cards, Pay at Fawry, mobile wallets, myFawry.
  - A new `mock-screen` (`subscription`, laptop).
  - The FAQ has 14 questions, incl. the WhatsApp costs, the site / portal fee, invoices and who pays.
- **About:** a sixth belief, «المركز يتكلم برقمه», and a sentence on the four new features.
- **Demo:** two more items in «ماذا ستشاهد».
- **Contact:** the lead invites WhatsApp and phone.
- **Every CTA band** carries «أو تحدّث مع فريق المبيعات عبر واتساب.» → `https://wa.me/201125353363`.

**Globals:**
- `contact.phones = ['+201125353363']` and `contact.whatsapp = '+201125353363'`; no email, address or hours (owner decision 2026-10-16).
- The footer «المنتج» column gains WhatsApp Business, the center website and the parent portal; «المساعدة» gains the
  WhatsApp Business and the subscription guides.
- `seo_defaults.description` names the center's own number.
- `signup_texts.subheadline` is the instant variant (production signs up in instant mode since 2026-10-15).
- Plan texts (`plans.ts`): two more «تشمل الباقة» lines. The seed fills them only into an EMPTY plan row, so production
  needs them added in /admin.

**Help center (16 articles, 10 categories; 12 / 7 before):**

| # | Path | Article |
|---|---|---|
| 09 | `/help/messages/whatsapp-messages` (updated) | Direct sends from the center's number with their statuses, the fallbacks, automatic sends, the 24-hour text/template rule |
| 12 | `/help/messages/whatsapp-business` (updated) | Any-app System User token, «ضبط الاستقبال تلقائيًا» with the «استبدال العنوان» confirm and `wa_app_not_subscribed`, rejected templates, «تفعيل» |
| 13 | `/help/website/center-website` (new) | The website: starter site, the 4 designs, pages, teachers, courses, settings, turning it on and publishing, inquiries, own domain |
| 14 | `/help/portal/portal` (new) | The portal: notice, who signs in, sections, codes, turning it on, what guardians see, the student's «البوابة» tab |
| 15 | `/help/messages/whatsapp-chat` (new) | The inbox: who sees it, filters, replying, the reply window, templates, new conversation, assignment, opt-out, deletion |
| 16 | `/help/subscription/subscription-and-payment` (new) | «اشتراك المركز»: checkout, billing details, the four Fawry methods, invoices, renewals, late payment, cancelling |

New categories are `website` «موقع المركز», `portal` «بوابة الطلاب وأولياء الأمور» and `subscription` «اشتراك المركز».
The `messages` description now covers WhatsApp Business and the chats.

**Blog (6 posts; newest first, featured first):** `whatsapp-business-for-centers` (featured), `a-website-for-your-center`,
`the-guardian-portal`, then the three launch posts (the launch post is no longer featured).

**SEO:**
- Every new and changed page and post is in `seo.md` (`seo.py`: 0 over the limits; Arabic lint clean).
- Search terms used naturally:
  - «نظام إدارة المراكز التعليمية» (home title);
  - «برنامج إدارة المراكز التعليمية» (home description);
  - «برنامج حضور وغياب الطلاب» (attendance title);
  - «رسائل واتساب لأولياء الأمور» (WhatsApp Business title, home and overview descriptions).
- **«برنامج إدارة السناتر»** appears only once, as a quoted search phrase in the WhatsApp blog post (lead-approved).
  The style guide bans «السنتر», and `lint.py` / `arabic-lint.spec.ts` flag only the singular.
- Fictitious names stay «مركز النور التعليمي» / `alnour`.

**Specs changed deliberately:**
- `seed-content.spec.ts`:
  - the page list;
  - the Fawry band is shown, with its four methods;
  - the 5-step timeline;
  - the sales WhatsApp line on every CTA band;
  - «قريبًا» = the desktop page only, and nowhere else outside the overview;
  - the four live features (mockup hero with its mock, «جديد», full blocks, a badged bento tile);
  - the home blocks (13), the bento sizes `lmmlsssssslm`, the showcase mocks, «لمن» and the tour mocks;
  - the owner's contact data;
  - 6 posts / 16 articles.
- `mock-fidelity.spec.ts`:
  - The M1.1 block order is still asserted with Phase 6's three sections filtered out.
  - The pricing blocks gain `mock-screen`; «كل شيء مشمول» has 9 × 4 lines.
  - The groups `instantSignup`, `whatsapp` and most of `phase2` left the exception list, because those texts are
    seeded now.
  - A `phase6` group lists, with a reason each, every M1.1 text Phase 6 replaced:
    - the announcement and the hero lead;
    - pair 3;
    - two trust facts;
    - the desktop and center-address tiles;
    - FAQ 2, where «the owner can always export» is untrue for a locked center;
    - FAQ «كيف تصل الرسائل»;
    - timeline step 5 «يُغلق الحساب … وتصدير البيانات»;
    - the Fawry answer without «» around «اشتراك المركز».
- `deck-sync.spec.ts` is unchanged. `lint.py` gained two ALLOW lines: the app's buttons «إلغاء الاشتراك» and
  «الإبقاء على الاشتراك», quoted in help 16.

**Claims checked (each one I was unsure of, and its source):**
1. **WhatsApp costs.** The plan said «Meta bills the center for its conversations; ECMS adds nothing». `docs/WHATSAPP.md`
   §1 and §13 say «the center … pays Meta for template messages», so the copy says «تحاسب Meta مركزك مباشرةً على رسائل
   القوالب حسب أسعارها». «ECMS adds nothing» holds: the plan has one flat price with no per-message line; Odoo invoices
   the plan period (docs/BILLING.md §1).
2. **A direct send's text.** Inside the 24-hour window it is the center's own editable text; otherwise it is the
   approved template (`whatsapp/send/wa-body.ts`).
3. **Fallback to wa.me.** It happens while a kind's template is not approved, once the daily cap is reached, or while
   sending is paused (`wa_use_link`, i18n `whatsapp.send.fellBack`). A re-send within 10 minutes asks first
   (`wa_recently_sent`).
4. **Automatic sends.** Absence on sheet save, marks on save, exams on publish, with a delay. They go to guardians
   unless «إرسال الرسائل التلقائية إلى الطلاب أيضًا» is on, and the system checks before sending (i18n
   `whatsapp.options.*`).
5. **Portal codes from the center's number** fall back to the central number (`options.otpHint`). The «رابط الدخول إلى
   البوابة» template may be rejected: production's was rejected INCORRECT_CATEGORY on 2026-10-16, and that kind stays
   wa.me (AI_PROGRESS §6n).
6. **A token from another app** is accepted. The configured app must already be subscribed to the WABA
   (`wa_app_not_subscribed`). A foreign webhook is never replaced without the «استبدال العنوان» confirm
   (`docs/WHATSAPP.md` §7; i18n `whatsapp.webhook.replace*`).
7. **Chats.**
   - Owner, «مدير المركز» and «السكرتير» only, never a teacher (`perms.ts` `chat:*`, `menu.ts`).
   - Only `whatsapp:manage` (the owner, the administrator) lifts a number's own «إيقاف» or deletes a conversation.
   - Media stays private; kept 12 months (R25).
   - The English UI says “WhatsApp chats” (menu) and “WhatsApp conversations” (page title); the copy uses the menu's.
8. **Center websites.**
   - The theme names are «إشارة / أكاديمي / نضارة / هادئ», in English “Signal / Academic / Fresh / Minimal” (`site/themes.ts`).
   - The page kinds come from `CENTER_PAGE_TITLES`.
   - Seats show no numbers; photos need consent (`GUARDIAN_CONSENT_LABEL`, teacher photo consent).
   - Inquiry statuses in English are “Enrolled” and “Spam” (`registry/site.ts`).
   - The main domain is set in «إعدادات المركز» ← «النطاق» (`website.canonical.make`).
   - Staff sign in at `/admin` once the site is live; the map loads on click.
   - Center sites make no third-party request (Phase 3 QA).
9. **Portal.**
   - Closed by default.
   - `allow_students` OFF and `show_money` OFF by default; default status «مستمر».
   - The whitelist never shows numbers, national IDs or addresses.
   - Links: 24 h and single use; at most 4 extra numbers (`PORTAL_LIMITS`).
   - A corrected number loses access at its next call; the portal is read-only and can be added to the home screen
     (`docs/PORTAL.md` §1–§5, i18n `portal*`).
   - The platform's `portal` setting has listed every center since 2026-10-15.
10. **Subscription.**
    - Owner only; the four methods are Odoo's Fawry page (`docs/BILLING.md` §1).
    - Trial reminders at 7 / 3 / 1 days (`reminder-plan.ts` TRIAL_MARKS).
    - `DEFAULT_LIFECYCLE`: trial 14, grace 3 after a trial and 7 after a paid period, read-only 7, cancelled read-only
      30, renewal invoice 7 / 14 days before the period ends.
    - A paid period bought during the trial starts when the trial ends (i18n `subscription.notes.trial`).
    - A locked center shows only «اشتراك المركز» (`core/layout/paywall-shell.ts`).
11. **Trust.**
    - One database per center, TLS, sealed secrets, and nightly backups with encrypted off-site copies
      (`docs/PRIVACY.md` §8, `docs/OPS.md` §6; off-site on since 2026-10-08).
    - Media on the CDN since 2026-10-16 (`docs/SITE.md` §5.1).
    - Two-step verification is NOT claimed for centers: TOTP is for platform staff only.
12. **Signup mode.** Production has been in instant mode since 2026-10-15 (AI_PROGRESS §6n). site-kit's `stepVisual`
    shows the assisted picture in other modes; the step-1 text is the instant one.
13. **Not claimed:**
    - no customer count, testimonial, logo, Lighthouse score or delivery time;
    - no «في دقيقتين» outside the signup subhead the deck already had for instant mode;
    - the desktop app stays «قريبًا».

**Gates (on mkt-b-content):**
- `python3 docs/design/copy/lint.py` clean; `seo.py`: 0 over the limits; typechecks clean (shared, api).
- cms-seed specs: 6 files, 121 passed.
- Door e2e (`front-door`; API 3372, ecms-site 3472, fake Odoo 3572, door 4472; platform DB `ecms_platform_mkb`, the
  name stack.sh requires): `marketing` + `links-regression` + `site-internal` 18 / 18.
- `scripts/site-shots.mjs`:
  - covered: the 24 new and changed paths × AR / EN at 390 / 1440, plus 360 / 768 / 1101;
  - 0 overflow and 0 console errors;
  - the only failures are WP-A's placeholder mock screens (`.ui.p6-ph`, text under 6 px), which are WP-A's next drawings.
- The full vitest run is recorded in the report.

**Owner items:**
- (a) Production's `platform_settings` (read 2026-10-17): `whatsapp` and `portal` are both `{"allCenters": true}`, signup
  is `instant`, and the lifecycle is exactly DEFAULT_LIFECYCLE. So the copy says that every center turns WhatsApp
  Business and the portal on itself, in «إعدادات المركز» («واتساب للأعمال»: its own Meta app and number → «اختبار
  الاتصال» → «حفظ» → «ضبط الاستقبال تلقائيًا» → «إرسال القوالب للمراجعة» → the owner accepts the notice → «تفعيل»).
  Help in connecting is offered on the sales WhatsApp. The open legal items of `docs/WHATSAPP.md` §14 and
  `docs/PORTAL.md` §13 remain the owner's.
- (b) Add the two new «تشمل الباقة» lines to the production plan in /admin. `cms-sync` does not touch plans.
- (c) If the lifecycle timers or the signup mode change, the timeline / FAQ / help 16 numbers and the step-1 text follow
  them.
- (d) A real testimonial or logo when one is approved; an email and working hours if wanted.

## Phase 6 — WP-C content shipping (`mkt-c-sync`, `cli/cms-sync.ts`)

How the seed reaches a CMS that already has content (docs/PHASE6-MARKETING-PLAN.md «C — content shipping»; the
runbook is docs/OPS.md §14).

- **CLI:** `node --env-file=.env dist/cli/cms-sync.js [--dry-run (default) | --apply] [--only pages,globals,posts,categories]
  [--archive-removed]`; exported `runCmsSync({ apply, only, archiveRemoved, seed?, db?, out? })` (the `seed` option is
  the specs' way to swap the seed module: `defaultSyncSeed()` = `cms/seed/index.ts`'s `SEED_PAGES`, `seedGlobals()`,
  `SEED_CATEGORIES`, `SEED_POSTS` and the plan texts) and `cmsSync(argv)`. Exit 0 / 1 (publish problems, a failed
  item: nothing written) / 2 (usage).
- **Keys:** page = slug (home / 404 / 500: their kind); global = key; post and category = `<kind>/<slug>`. WP-B may
  change any content; a renamed slug is a `create` of the new item plus a `removed-from-seed` of the old one.
- **Untouched** (may be updated): no user in `cms_pages.draft_updated_by`, any `cms_page_versions.published_by`,
  `cms_posts.updated_by`, `cms_globals.draft_updated_by / published_by`, or an admin's platform_audit entry about the
  item (`cms-post.*` / `cms-category.*` by `recordId`, `cms.page.*` / `cms.post.*` / `cms.category.*` by id,
  `cms.global.*` by key) — OR the item's stored state hashes to its `cms_sync_state` fingerprint. A scheduled page or
  post (`publish_at`) is never touched. A create is refused when a redirect starts at its address.
- **Writes (one platform transaction, advisory lock 727102 = the seed's):** categories through the `cms-category`
  hooks (beforeCreate / beforeUpdate / afterCreate / afterUpdate, as registry/write-ops.ts calls them); pages through
  `PagesService.insertPage` (new), `saveDraft`, `publishNow(…, null, 'cms-sync')`; posts through the `cms-post` hooks
  (new), `PostsService.writeDraft(…, null)`, `publishNow`; globals through `GlobalsService.save`, `publishInTx(…, null)`.
  Then `checkPublishable` of every page and post written; any issue rolls back. Archive: `status = 'archived'` (pages,
  posts: no console path exists) + `bumpSiteEpoch`, a category `active = false` through its hooks. The epoch bumps of the
  transaction leave as ONE purge (site-purge.ts coalesces per transaction); the CLI waits for its answer (`sitePurgeStats`).
  Audit: `cms.sync` `{only, archiveRemoved, counts, created, updated, archived, skipped, fingerprints, epoch, purge}` —
  item keys, never content. The category hooks' own `cms.category.*` entries (no admin) follow their commit as always.
  Nothing touches `site_refresh_queue` (the center websites' refresher; the platform CMS never fed it) or `plans`.
- **Service exports (no behaviour change for the console):** `PagesService.insertPage(tx, input)` (create's body),
  `PostsService.writeDraft(tx, post, input, by)` (saveDraft's body; the caller audits), `GlobalsService.publishInTx(tx,
  key, draftRev, by)` (publish's body; the caller audits).
- **Migration `drizzle/platform/0009_cms_sync.sql`** (expand-only, `CREATE TABLE IF NOT EXISTS`, a guarded `REVOKE ALL
  … FROM ecms_site_ro`, no lock on an existing table): `cms_sync_state (kind text CHECK in page/global/post/category,
  key text, row_id integer null, hash text, synced_at timestamptz default now(), PK (kind, key))` — `hash` = sha256 of
  the canonical JSON (sorted keys) of the item's stored state right after the sync wrote it, or of an untouched item
  equal to the seed (its baseline, recorded by `--apply`). The previous release never reads it: a rollback is the
  symlink switch. Spec: `test/platform/migration-0009.int.spec.ts`.
- **Plans** (`cms/seed/plans.ts`): billing data in `plans`, edited in `/admin/plans` with the prices: compared (the
  run's `plans:` line), never written.
- **Specs:** `test/cms/cms-sync.int.spec.ts` (16: dry run writes nothing — row counts and hashes —; baselines then a
  no-op rerun; a changed seed → exactly those items, a new version, one purge with the committed epoch, audited; admins'
  edits skipped with who / when; the fingerprint rule; schedules kept; new page + post + category linking each other;
  a refused run writes nothing; archive rules and restore; `--only`; two syncs at once; plans; the CLI's arguments).
- **The production-shape check (2026-10-17):** a platform DB migrated and seeded by the PRODUCTION code (`git archive
  cfeec92`, its own build), then this branch's migrate (0009) → `--dry-run`: 56 / 56 `unchanged`, exit 0; a copy of the
  seed with one page edited (features/center-website's hero) → `--dry-run` left every table byte-identical, `--apply`
  updated exactly that page (version 2, note `cms-sync`, publisher none; 55 unchanged, 56 fingerprints), a rerun wrote
  nothing (every table identical). NOTE: production was seeded on 2026-10-10 by an older seed (14 posts where cfeec92's
  has 15: the help article `messages/whatsapp-business` was never published there), so its first `--dry-run` also lists
  that article (`create`, or `update` if a draft row exists) and any page the seed changed since — all untouched.

## Phase 6 — integration QA (`mkt-int`, the QA + adversarial review, from b03dece)

The three work packages merged (WP-A → WP-B → WP-C, the lead's four conflicts resolved), then the gates, a production
rehearsal of `cms-sync`, a claims audit of every seeded sentence and a review of the sync's data safety.

**Fixed on the merge:**
- `test/cms/cms-sync.int.spec.ts` (8 failures): its synthetic "changed seed" set `contact.whatsapp` / `phones`, which
  WP-B's seed already holds, and its synthetic "new page" was `features/whatsapp-business`, now a real seed page (a
  duplicate slug). The changed contact adds a second phone; the new page is `features/class-reports` (category sort 11).
  16 / 16.
- Nothing else broke: `center-platform-bytes`, deck-sync, mock-fidelity, seed-publishable and `phase6.spec` pass on the
  merge as recorded by WP-A / WP-B — no pin re-recorded.

**Gates (2026-10-17; ports: API 3374, ecms-site 3474, fake Odoo 3574, door 4474, `ng serve` 4374, the fake Meta Graph
3674; throw-away DBs `ecms_platform_mki_*`, `ecms_t_mki_*`, all dropped afterwards):**
- **Typechecks** clean on HEAD: shared, api (specs included), api site, web app, web site, e2e.
- **Vitest** on fresh DBs (`--maxWorkers=6`, CADDY_BIN set): on the merge 447 files, 4,726 passed / 15 skipped / **8
  failed** (all cms-sync, above); on HEAD **447 files (446 + 1 skipped), 4,734 passed / 15 skipped / 0 failed**, no load
  flake met.
- **Production web build:** initial **985.85 kB** (238.77 kB transferred), unchanged.
- **Door e2e, the whole `front-door` project** (center_site, `E2E_PORTAL_API=1 E2E_WA_API=1 E2E_CHAT_API=1`):
  **102 passed / 9 skipped / 1 failed** — `center-site-builder` at 390 px, «live within 15 s» (the flake Phase 5 met;
  alone 2 / 2, 2 / 2, 1 / 2; nothing on that path changed in the merge). On HEAD, the specs the later commits could touch
  (marketing, links-regression, site-internal, admin-cms, signup, find-center, center-site, website, center-site-builder):
  **57 / 57**. `-c e2e/whatsapp-qa.config.ts` **8 / 8** (Chromium + iPhone WebKit). `chromium` on `ng serve` (the API's
  links on 4374): **full, pos, kiosk, receipt, marks 5 / 5**.
- **`scripts/site-shots.mjs --js`** over every marketing page — the 108 sitemap URLs plus `/signin` and the four legal
  pages, AR and EN (118): **all checks passed** (Chromium 360–1440 with the tour tabs, WebKit 375 / 390 / 430 / 768;
  site.js's consent, forms, menu, toggle); the help pages again on HEAD after the contents-list fix: all passed.
- **`npm run qa:lighthouse`** (mobile, 3 runs, medians; the rehearsal's site = production's content after the sync):

  | Page | Perf | A11y | BP | SEO | LCP | CLS | TBT | HTML gz |
  |---|---|---|---|---|---|---|---|---|
  | `/` | 99 | 100 | 100 | 100 | 1.73 s | 0 | 100 ms | 23.9 KB |
  | `/en` | 99 | 100 | 100 | 100 | 1.88 s | 0 | 100 ms | 22.6 KB |
  | `/pricing` | 100 | 100 | 100 | 100 | 1.58 s | 0 | 0 ms | 10.2 KB |
  | `/features/whatsapp-business` | 99 | 100 | 100 | 100 | 1.58 s | 0 | 100 ms | 6.7 KB |
  | `/features/portal` | 99 | 100 | 100 | 100 | 1.73 s | 0 | 100 ms | 6.4 KB |

  site.css 21.6 KB, site.js 7.8 KB gzipped; all budgets met.
- **`npm run qa:axe`:** 0 serious / critical — every one of the 48 runs clean (no violation of any impact), and 32 more
  runs on the new pages (the four feature pages AR / EN, reminders, desktop, help 12 / 15 / 16, two new posts, privacy):
  clean.
- `lint.py` clean, `seo.py` 0 over the limits (seo.md unchanged), deck-sync / mock-fidelity / seed-publishable /
  arabic-lint green.

**Also fixed on the way:**
- **The help contents list** dropped the space after a number («(24ساعة)», help 15): `.toc a` was a flex box, so the
  `<bdi>` number was a flex item. Now a block link with padding (still 40 px). A scan of every page for a `<bdi>` with
  adjacent spaces in a flex / grid parent finds no other case.
- **The plan card's monthly note** «… ويمكنك التحويل إلى السنوي في أي وقت.» → «… عند التجديد.» (EN “at renewal”), to agree
  with the corrected FAQ (site-kit chrome, the console's plan preview, the deck). `center-platform-bytes` re-recorded:
  only page 0 (the pricing block) AR / EN, live / preview moved, and mapping the note back reproduces every recorded
  hash.
- **«أرقام التليفون» → «أرقام التواصل»**, the glossary's term, in the website settings field and help 13.
- **OPS §14:** restoring the platform backup to undo a run is a last resort (it discards every billing, signup and lead
  write since).

**The production rehearsal of `cms-sync`** (throw-away `ecms_platform_mki_prod`, along production's own path):
- **Setup.** 0a087e7 (the code deployed 2026-10-10 00:10, which seeded production's CMS) `migrate --platform` on an empty
  DB → **24 pages, 8 globals, 9 categories, 14 posts** (production's counts); then cfeec92 (production today, its own
  build from `git archive`; same lockfile) `migrate --platform` (0004–0008, incl. 0006's two help-article fixes, «cms seed
  skipped»); then mkt-int `migrate --all` (0009). No user edit anywhere (`draft_updated_by`, `published_by`,
  `updated_by` all null). Production's non-CMS settings mirrored for the look: signup `instant`, billing on, the plan's
  prices 1,140 / 11,400.
- **`--dry-run`:** exit 0 — categories 12 (3 create: website, portal, subscription; 2 update: messages' description,
  admin's sort; 7 unchanged), pages 26 (2 create: features/whatsapp-business, features/whatsapp-chat; 18 update; 6
  unchanged: the four legal pages, 404, 500), posts 22 (8 create: the three blog posts, help whatsapp-business —
  missing in production as expected —, center-website, portal, whatsapp-chat, subscription-and-payment; 2 update:
  blog/ecms-pro-launch «featured», help/whatsapp-messages; 12 unchanged), globals 8 (5 update: footer, seo_defaults,
  announcement, contact, signup_texts; 3 unchanged). **Totals: 13 create, 27 update, 28 unchanged, 0 skipped, 0
  removed-from-seed, 0 publish issues**; `plans:` «the 'standard' plan's features differs from cms/seed/plans.ts» (owner
  item a). Saved: scratchpad `rehearsal-dry.txt`.
- **`--apply`** with the API, ecms-site and the door running on that DB, while a second session held the `about` row
  `FOR UPDATE` for 20 s (a console save in flight): the sync waited on the lock (`pg_stat_activity`: Lock /
  transactionid), the site answered `/`, `/about`, `/pricing`, `/en` with 200 in under 10 ms meanwhile, and after the
  holder's commit: «applied in one transaction: 13 created, 27 updated, 0 archived, 68 fingerprint(s) recorded; site
  epoch 2 → 44», «site purge: sent», «audit: cms.sync».
- **The console against it:** a save of `pricing` with the rev read before the sync (`If-Match: "1"`) → 409
  `cms_stale_draft`, the page untouched (rev 2, versions: seed, cms-sync).
- **Rerun `--dry-run`:** 68 unchanged, nothing else.
- **An admin's edit afterwards** (the about hero through the console): `--dry-run` → «skipped about: seed differs:
  unpublished draft — edited by an admin: مدير التجربة (#1) saved the draft …»; `--apply` → «nothing to apply», the
  draft kept.
- **The site after the sync** (step 6): `/`, `/pricing`, `/features`, the four new feature pages, `/help`, the new help
  article `messages/whatsapp-chat` and the new post `whatsapp-business-for-centers`, at 390 and 1440, AR and EN, plus three
  first visits: 43 loads, all 200, right `lang` / `dir`, **0 console errors, 0 third-party requests, no horizontal
  overflow**; the dock as specified (the CTA bar on phones, the floating button on desktop, neither while the cookie
  banner shows, none on help). Shots: scratchpad `rehearsal-shots/`.

**Claims audit** (every sentence of `apps/api/src/cms/seed/**` — pages, globals, posts, help, blog — plus WP-A's mock
copy, the dock and the CTA lines, against the code and docs; production's settings as the lead read them: signup
`instant`, DEFAULT_LIFECYCLE, `whatsapp` / `portal` all centers, billing on with Odoo / Fawry, 1,140 / 11,400 EGP VAT
included). Every quoted «…» / “…” label of the seed was also checked mechanically against the product's strings (the
web i18n, the API and shared sources): 896 labels, the misses read by hand. Fixed in the seed AND the deck (lint.py,
seo.py, deck-sync, mock-fidelity green):

| # | Where | Before → after | Source |
|---|---|---|---|
| 1 | Home FAQ 2, pricing timeline step 5, help 16 «إذا تأخر الدفع», about «بياناتك لك» | «ولا نحذف بيانات أي مركز تلقائيًا» → only the center's **database** is never deleted automatically («ولا تُحذف قاعدة بيانات أي مركز تلقائيًا»); FAQ 2 also «اشترك في أي وقت لتكمل العمل دون انقطاع» → before the grace period ends without interruption, after it at any time to get everything back | Retention deletes center data on schedule: inquiries R19 and WhatsApp chats R25 after 12 months (docs/PRIVACY.md); R10 / terms §8: the database is never dropped automatically; lifecycle `ended` still takes a reactivation invoice |
| 2 | Home trust card «قاعدة بيانات لكل مركز», about | «وتصدّر أي قائمة منها في أي وقت» → «وتستطيع تصدير أي قائمة منها» (about: «وتصدير لأي قائمة») | A locked / ended center is `billing_only`: the owner reaches only «اشتراك المركز» (auth/subscription-access.ts) |
| 3 | Home pair «رسائل واتساب من رقم المركز» | «للغياب والمستحقات والدرجات، تُرسل بضغطة أو تلقائيًا بعد حفظ الكشف» → sent in one tap, «ورسائل الغياب والدرجات تلقائيًا إن أردت» | Automatic sends are absences (sheet save), marks (save) and exam results (publish); dues never (WhatsApp Business «الإرسال») |
| 4 | Pricing FAQ «هل يمكنني التحويل من الشهري إلى السنوي؟» | «نعم، في أي وقت. يسري التغيير من التجديد التالي…» → from the next renewal, with «تغيير دورة الدفع إلى …» on the renewal invoice (mock-fidelity lists the replaced M1.1 answer) | The owner's only switch is on the open invoice (`open-invoice.card.ts`, i18n `subscription.change.*`); docs/SAAS-DESIGN.md «a change of billing period takes effect at renewal» |
| 5 | Chat FAQ «هل يرى المدرس المحادثات؟» | «تظهر لمالك المركز ومدير المركز والسكرتير فقط» → «تظهر افتراضيًا لـ…» (teachers never, whatever their permissions) | `chat:read` is grantable to a custom role; `canReadChat` refuses every teacher-limited user (perms.ts) |
| 6 | Home trust card «سريع ودون أدوات تتبع» | «لا تحمّل مواقع المراكز ولا البوابة أي أدوات تتبع من جهات خارجية» → no trackers, and «لا تُحمَّل الخريطة أو الفيديو من Google إلا بعد الضغط عليهما» | Center sites load Google Maps / YouTube on a click (site-kit blocks/center conversion.ts, content.ts; e2e center-site «the map and the video load only after a click») |
| 7 | Pricing payment band (EN) | “on Fawry’s secure payment page” → “on a secure payment page through Fawry” | Odoo's branded pay page with the Fawry methods (docs/BILLING.md §1) |
| 8 | Roles FAQ (EN) | “Deactivate account … reactivate” → “Disable account”, then “Enable account” | i18n settings `users.deactivate` / `activate` |
| 9 | Help 09 (EN) | the “Send WhatsApp messages” permission → “Send WhatsApp reminders” | perms.ts `reminder:send` |

Checked and true as written (the claims the lead named): Meta bills the center for template messages, ECMS adds no
per-message fee (WHATSAPP.md §1, one flat plan); templates need Meta's approval and a refused one stays wa.me (help 12;
the nine templates of `whatsapp-templates.ts`); the 24-hour reply window, then approved templates (`WA_LIMITS.windowHours`);
the opt-out keyword «إيقاف» / STOP as the whole message (WHATSAPP.md §5); the inbox receives images, documents, voice,
video, locations (stickers too) and sends a photo or a document (also audio / video files) inside the window; owner,
«مدير المركز», «السكرتير» by default, never teachers; deleting a chat is `whatsapp:manage`; 12-month retention R25;
portal codes by WhatsApp through the central Odoo (production: `OTP_DELIVERY=odoo`) or the center's number, SMS only
when the center and the platform allow it, staff login links 24 h / one use with QR, at most 4 extra numbers; center
websites: four themes with colors / font / corners and the contrast check, pages, published groups updating, inquiries,
a custom domain (TXT + CNAME / A, «تعيينه نطاقًا أساسيًا للموقع»); nightly backups with encrypted off-site copies;
sealed WhatsApp and LMS secrets; the LMS enrolment rule; the desktop app is the only «قريبًا» (Tauri targets Windows,
macOS, Linux; downloads paused); the trial reminders 7 / 3 / 1, grace 3 / 7, read-only 7, cancelled read-only 30,
renewal invoices 7 / 14 days before; every feature during the trial (no state gate on WhatsApp, the portal or the site).

**Review.**
- **Arabic:** Egyptian MSA throughout the new copy and the fixes; glossary terms («اشتراك المركز»، «مهلة السداد»، «محادثات
  واتساب»، «نافذة الرد»، «الموقع الإلكتروني»…); «السنتر / السناتر» only in the one quoted search phrase «برنامج إدارة
  السناتر» of the WhatsApp blog post; `lint.py` clean, `arabic-lint.spec` green.
- **Links:** every same-site link of the 108 sitemap URLs + `/signin` and the legal pages (AR / EN, 118 pages): 157
  distinct links on the synced site (155 on the e2e seed), 0 broken; the app's own help link (`WA_HELP_PATH` → `/help/messages/whatsapp-business`) is seeded.
  External targets: `wa.me` (the sales number; the blog's share link), `tadreb.live`, the site's own canonical URLs.
- **CSP / third parties:** `site-kit/csp.ts`, `api.ts`, `center-api.ts` and `deploy/` untouched by the merge; the only new
  origin in site-kit is `https://wa.me` as plain links; `site.js` +21 lines (the reveal's IntersectionObserver, the CTA
  bar's `at-top`), no request.
- **The dock:** rendered on home, features, a feature page, pricing, about, blog, a post (and the desktop page); absent on
  `/contact` and `/demo` (their lead forms), the legal pages, help, `/signin` and the 404 — checked in the HTML of every
  type; hidden while the cookie banner shows and in print (CSS), seen in the screenshots.
- **cms-sync and 0009 (data safety):**
  - `--apply` takes the seed's advisory lock 727102, then every `cms_categories / cms_pages / cms_posts / cms_globals` row
    `FOR UPDATE`, and plans inside the lock;
  - an item is written only when no user saved or published it and no admin audit names it (or its state hashes to the
    sync's own fingerprint);
  - a scheduled page or post (`publish_at`) is always skipped;
  - `plans` is only SELECTed; `site_refresh_queue` is never touched;
  - any publish issue or failed item throws inside the one transaction (`SyncRefused` / `SyncItemError`): nothing is
    written and no purge is sent;
  - the console's saves lock the row and compare `draftRev` (`saveDraft` `FOR UPDATE` → 409 `cms_stale_draft`), so a
    save racing a sync waits, then is refused — never a silent overwrite either way;
  - 0009 is a new table only (`IF NOT EXISTS`, a guarded `REVOKE` from `ecms_site_ro`, no lock on a live table); the
    previous release never reads it.

**For the owner / the lead:**
- (a) **The plan's «تشمل الباقة»** in production still has the six 2026-10-10 lines (seen on the rehearsal's /pricing):
  add «واتساب للأعمال من رقم مركزك ومحادثات واتساب» and «موقع المركز وبوابة الطلاب وأولياء الأمور» in `/admin/plans`
  (cms-sync never writes plans; its `plans:` line says so).
- (b) **The legal drafts** (terms, privacy; unchanged since Phase 1 and still under the draft notice) predate Phases 3–5:
  terms §4.3 «لا نحذف بيانات أي مركز تلقائيًا» against the 12-month purges (R19, R25), and no mention of the center
  websites' inquiries, the portal, the centers' WhatsApp Business or the Spaces media / CDN. For the lawyer's review.
- (c) «يعمل ECMS Pro اليوم في مراكز تعليمية في مصر» (about) is the M1.1 wording; with two live centers on the founding
  plan it holds, but it is the owner's to keep (no count is given).
- (d) The door's `center-site-builder` «live within 15 s» flake (Phase 5 met it too) failed once in the full run and once in
  three runs alone, on code the merge did not touch; no purge failure was recorded and the cause was not found. Not a
  launch blocker; worth a look at how fast a first «نشر الموقع» reaches ecms-site.

## Phase 7 — P7-A console host (`p7-a-console`, from int 50b7975)

The platform console moves from `ecms.tadreb.live/admin` to its own host `admin.ecms.tadreb.live`, so the marketing origin
can later run consent-gated pixels with no path to a platform-owner session (docs/PHASE7-PLAN.md §A). With
`CONSOLE_HOST` unset every host answers exactly as before (R1 ships inert).

**For P7-D (showcase): `DEV_ALLOW_RESERVED_SLUGS`** (7705ecf) — `config/env.ts` key, a comma list honoured ONLY when
`NODE_ENV=development` (refused at boot in production, ignored under test), by the console's provisioning only
(`CreateTenantSchema`: `POST /api/platform/tenants`, `cli/provision`); `slugProblem(slug, allowReserved)` /
`devAllowedReservedSlugs()` in `platform/validation.ts`; signup and its suggestions never take it. It may not list
`CONSOLE_HOST`'s label.

**API (as built).**
- `config/env.ts`: `CONSOLE_HOST` (a host name, lowercased; ≠ `PLATFORM_HOST`, ≠ `TENANT_BASE_DOMAIN`; under the base
  domain its label must be in `RESERVED_SLUGS`), `CONSOLE_ALSO_ON_PLATFORM` (flag, default false; accepted without
  `CONSOLE_HOST` so unsetting `CONSOLE_HOST` alone rolls back). `core/tenancy/console-host.ts`: `platformHosts()`,
  `siteOrigin()` (the marketing origin), `consoleOrigin()` (null while unset) and **`consoleIsolated(env)` — THE
  INVARIANT for P7-B**: ecms-site may emit browser tags only when it returns true (`CONSOLE_HOST` set and the flag off).
- `core/tenancy/host.ts`: `classifyRequest(path, host, PlatformHosts)` → `{kind, surface}` (`Surface = 'console' |
  'site' | 'both'`; CONSOLE_HOST is matched first); `routeAnswers(routeKind, siteSafe, kind, surface)` — the plan's
  matrix (a platform context without a surface counts as `both`). `ReqCtx.surface` (optional); the dev `X-Tenant-Slug`
  never applies on the platform or console host.
- `auth/decorators.ts`: `@SiteApi()` (`ROUTE_KIND = 'site'`) on `SignupController`, `PublicLeadsController`,
  `PublicPlansController`, `FindCenterController` (were `@PlatformApi()`; on the console host they are now 404);
  `@SiteSafe()` (`'ecms:site-safe'`) on `BootController.boot`, `FormTokenController`, `HealthController` and
  `PreviewController` (**one release only**: drop it with Caddy's `/__preview/*` of `(platform_marketing)`).
  **For P7-B: `POST /api/public/csp-report`** must be `@AnyHost() @SiteSafe() @Public()` (or a public path) to answer on
  the marketing host; the route-surfaces snapshot's reviewed list then gains it.
- `RouteKindGuard` decides with `routeAnswers()`; `JwtAuthGuard`: a platform request on the `site` surface is a 401
  before any token is read.
- `BootResponse` (`@ecms/shared` api.ts): `surface?`, `siteOrigin?`, `consoleOrigin?` — on the platform's hosts and only
  once `CONSOLE_HOST` is set; without it (and on center hosts always) the boot is byte for byte the one before
  (`console-host/unset.int.spec.ts`, `whatsapp/qa/zero-change.int.spec.ts`). The SPA reads an absent surface as `both`.
- `tls-ask`: yes for `CONSOLE_HOST`; `startup-checks.ts consoleHostCollisions()` (a live center holding the console
  host — its slug or a verified domain → `reserved_slug_collision`, critical); `StartupFindings.consoleHost`.
  `customDomainProblem(…, {consoleHost})` refuses the console host as a custom domain.
- Preview share links (`kind: 'share'`) come absolute on the console origin (`preview.service.ts previewShareUrl`);
  the editor's frame token stays `/__preview/<token>`; the rendered draft's canonical origin is `siteOrigin()`.
- `cli/platform-admin.ts revoke-sessions [--before <ISO with zone>] [--dry-run]` (`platform/revoke-sessions.ts`): every
  live console session whose FAMILY began before the moment is revoked (rotated successors included), audited
  `staff.sessions_revoked`.
- `@ecms/shared` `site/paths.ts`: `MARKETING_SPA_PATHS`, `MARKETING_API_PATHS`, `CONSOLE_MOVED_PATHS`,
  `consoleMovedRedirect()`.

**SPA (as built).** `AppContext.surface()`, `isConsole()`, `siteOrigin()` (the marketing origin on the platform, the
center's own origin on a center), `consoleOrigin()`; `platformHostOnly` = `isConsole`; `signupHostGuard` sends the
console host to `siteOrigin + /signup`; new `consoleOnly` (first in `canActivate` of `/login` and every signed-in
route: on the `site` surface a full load of `consoleOrigin + path`); `app.config.ts` skips `tryRestore()` on `site`.
The editors' SEO previews take `AppContext.siteOrigin()`; their share dialogs keep `location.origin` (the preview's host).

**Caddy (as built).** `(platform_console)` and `(platform_marketing)` in `deploy/caddy/platform.caddy` (docs/OPS.md
§4.8); `deploy/Caddyfile` ships the marketing state (`import prod_marketing`) and the `admin.ecms.tadreb.live` block;
R2.2 ships the same file with `import prod platform_site`. The rewrite + redirect of the moved paths sit in a `route`
block (in a plain `handle` Caddy orders `redir` before `uri`). The console block sets `X-Robots-Tag` and COOP with `>`
(one value, replacing helmet's / the preview's). The front door: `admin.ecms.localhost`, `(local_platform_*)`,
`ECMS_CONSOLE_ORIGIN`, run.sh defaults `ECMS_PLATFORM` to the committed state.

**Deploy tooling.** Marker `console-host` (release.sh, from `api/dist/core/tenancy/console-host.js`); release.sh needs
`site-tags.js` in the web build once `apps/web/src/site/site-tags.js` exists (P7-B's); `deploy.sh` floor + post-switch
boot check while the live config has `"ecms_surface":"console"`; `deploy-caddy.sh` pre-flight (console-host, the API at
`API_UPSTREAM` booting `PROBE_CONSOLE` as the console, no marketing state without the console block) and probes.

**e2e.** `stack.sh`: `E2E_CONSOLE_HOST` (default `admin.ecms.localhost`; `off` = the API without it and the door in
`platform_site`), `E2E_CONSOLE_ALSO_ON_PLATFORM`; `status` checks the console's boot. `door.ts`: `DOOR.consoleHost`,
`DOOR.consoleUrl` (the base of the console's routes), `DOOR.consoleOrigin` (its API), `Target.consoleUrl /
consoleOrigin`, `consolePath()`; `ownerApi()` signs in on the console origin; `createCenter(page, consoleUrl, center,
platformUrl?)`. `door.setup.ts` checks the stack and the suites agree. New `e2e/console-host.spec.ts` (door only).

**Cross-WP edits (recorded):** `commerce/{leads,plans,signup}` controllers (the decorator lines only); `health.module.ts`;
`site-preview/preview.controller.ts` (`@SiteSafe`, the share URL); `platform/domains.service.ts` (one argument);
`site-kit/views.ts` (the `/signin` staff link removed; `site-kit/i18n.ts signinStaff` and `_pages.scss .signin-staff` are
now unused — P7-C may drop them; `docs/design/copy/{signin,home}.md` still list the link — P7-E); tests: `whatsapp/
seams.spec.ts`, `commerce/routes.spec.ts`, `platform/migration-0002.int.spec.ts`, `site/{seo,center-platform-bytes}.spec.ts`
(the /signin fingerprints re-recorded), `auth/{route-inventory.spec,routes-of}.ts`, `scripts/test/front-door.spec.ts`;
e2e: `admin-console`, `admin-cms`, `platform-totp` (now also in the front-door project), `route-move`, `signup` (the
approval), `subscription-billing` (`E2E_CONSOLE_URL`), `whatsapp-settings` and `portal-admin` (their console sections),
`playwright.config.ts` (`console-host` in DOOR_ONLY, `platform-totp` in BOTH), `e2e/helpers/platform.ts`.

**For P7-B (as agreed with the coordinator):** `PublicIntakeController` is `@SiteSafe()` (collect, rum and B's
`/csp-report`); `@SiteApi()` on the leads and signup controllers (B edited their bodies: small merge hunks for the lead);
`e2e/helpers/stack.sh` passes `CONSOLE_HOST` / `CONSOLE_ALSO_ON_PLATFORM` to ecms-site too and `GA4_MP_URL`,
`TIKTOK_EVENTS_URL`, `WA_GRAPH_URL` to the API when set. B also added `CONSOLE_HOST` / `CONSOLE_ALSO_ON_PLATFORM` to its
own env block: these definitions (A's, with the cross-checks) are the source of truth — the lead dedupes. Caddy's
marketing allowlist is exactly `MARKETING_API_PATHS` = `/api/public/*` and the exact `/api/boot` (the spec pins the
matcher to the list): `/api/public/csp-report` passes.

**For P7-C:** `deploy/caddy/common.caddy` is untouched by A (C's `media-src` lines merge cleanly); `platform.caddy`'s
`(platform_console)` and `(platform_marketing)` import `files` and `common` like every host, so C's `mp4` and
`media-src` reach both. `site-kit/i18n.ts signinStaff` and `.signin-staff` (scss) are unused now.

**Gates (2026-10-17, on p7-a-console):** typechecks clean — shared, api, api site, web app, web site, e2e. Vitest
(`--maxWorkers=4`, `PLATFORM_DB` = a throw-away migrated `ecms_platform_p7a`, CADDY_BIN, git safe.directory per
process): 454 files (453 + 1 skipped), **4813 passed / 15 skipped / 0 failed** — one file (`center-site/publish.int`)
met a 10 s hook timeout under the shared Postgres's load and passed alone (14 / 14); the first full run found the boot's
new keys on center hosts (fixed: dd925be) and the slug scanner's `admin` / `console` / `alnour` (fixed). Script specs on
the pinned Caddy 2.11.7: **199 passed / 4 skipped**; `caddy validate` of production's set in every platform state ×
both center states (× with / without the console block) and of the local door in `platform_marketing`,
`platform_site`, `platform_spa`: valid. Front door, the whole `front-door` project (center_site, `E2E_PORTAL_API=1
E2E_WA_API=1 E2E_CHAT_API=1`, the fake Meta Graph): **with the console host 109 passed / 9 skipped / 0 failed** (the
skips: center-site-seed, and portal-qa / whatsapp-qa, which run in their own configs); **without it
(`E2E_CONSOLE_HOST=off`, the R1 state) 104 passed / 14 skipped / 0 failed** (the 5 more: console-host.spec, skipped by
design). The first run with the console host met one failure, fixed: platform-totp at the door injected jsQR as an
inline `<script>` that the production CSP blocks (now evaluated over CDP: 75456f4). Chromium on `ng serve`
(the API without a console host, links on 4381): **full, pos, kiosk, receipt, marks 5 / 5**. Production `ng build`:
initial **986.49 kB** (238.91 kB transferred) against 985.85 kB: +0.64 kB in the main bundle — AppContext's surface /
isConsole / siteOrigin / consoleOrigin signals, the `consoleOnly` guard on eight routes and the restore check; no new
chunk. `codemod-lucide --check`: the same two pre-existing findings as int (`json-widget-validators.ts`,
`public-link-icons.spec.ts`).

## Phase 7 — P7-B tracking (as built; `p7-b-tracking`, from int 50b7975)

Consent-gated ad tracking (docs/PHASE7-PLAN.md §B): the browser tags (Google tag = GA4 + Google Ads, Meta Pixel,
TikTok Pixel), the extended server relay (GA4 Measurement Protocol, Meta Conversions API, TikTok Events API v1.3) with
one event id per conversion, the UTM / click-id attribution, the console. **Everything ships OFF**: `browserTags`
false, every id null, no vendor script anywhere until the owner enters the ids, publishes consent v2 and turns the
master switch on (R5).

### Shared (`@ecms/shared`)
- **`tracking.ts` (new):** `TRACKING_EVENTS` and `TRACKING_EVENT_MAP` (the table below), `PAGE_EVENT_ID_RE`
  (`pv|vc|ct.<16 hex>`, made by site.js), `LEAD_EVENT_ID_RE` (`ld.<b64url 22>`, random, the API's),
  `SERVER_EVENT_ID_RE` (`su|tr|pu|sb.<b64url 22>`, HMAC), `TAG_PAGE_TYPES`, `VIEW_CONTENT_PAGE_TYPES`,
  `TAGS_MIN_CONSENT_VERSION` = 2, `DEFAULT_CONSENT_TEXTS_VERSION` = 2, `TRACKING_CONSENT_MAX_DAYS` = 180,
  `UTM_SESSION_KEY` / `FIRST_TOUCH_KEY`, `VENDOR_COOKIE_RE`, `SiteTagsConfig`, `TAGS_DOM_EVENTS`, the hashing
  normalizations (`normalizeEmailForHash`, `metaPhoneForHash`, `tiktokPhoneForHash`), `UTM_CHANNELS` + `utmChannel()`
  (the SQL function's twin), `TrackingAdContext` (`signups.ad_ctx`).
- **`platform-settings.ts`:** `analytics` gains `tiktokPixelId`, `tiktokEnabled`, `gadsId`, `gadsEnabled`,
  `browserTags`, `testCodes {meta, tiktok}` — all with zod defaults (a Phase 6 row parses unchanged, no data migration);
  `PLATFORM_SECRET_KEYS` / `ADMIN_SETTABLE_SECRET_KEYS` gain `tiktok.events_token`.
- **`site/dto.ts`:** `SiteClientConfig.tags?`; `COLLECT_EVENTS` = page_view, view_content, contact
  (`LEGACY_COLLECT_EVENTS` = generate_lead: accepted, dropped); `CollectRequest` gains `eventId`, `gtag`, `pageType`;
  `TRACKING_QUERY_KEYS` gains `ttclid`, `gbraid`, `wbraid` (`CLICK_ID_KEYS`).
- **`commerce.ts`:** `SaasUtm` gains the three click ids; `SaasFirstTouch`; `LeadRequest.utmFirst`,
  `SignupStartRequest.utmFirst`; **`LeadResponse` = `{ok: true, eventId}`**.
- **`registry/platform.ts`:** `lead` and `signup` gain the read-only SQL fields `channel` (`ecms_utm_channel(t.utm)`),
  `utmSource`, `utmMedium`, `utmCampaign`, `utmContent`, `clickIds` (the networks present), `firstChannel`
  (`utm_first`'s) — filterable, groupable, exported; `signup` gains `utm` (json); `UTM_CHANNEL_OPTIONS`.
- **`platform-console.ts`:** `PlatformDashboardDto.sources {days: 30, rows: PlatformSourceRow[]}` (required);
  `PlatformHealthDto.tracking?: PlatformHealthTracking`. **`testids.ts`:** `TID.admin.sources`.

### The event map as built (`TRACKING_EVENT_MAP`)

| Event | Browser (after consent; tag pages only) | Server | GA4 | id |
|---|---|---|---|---|
| page_view | gtag `page_view` (a=1, only once gtag.js loaded), fbq PageView, ttq.page() (m=1) | Meta PageView | MP only when the page's gtag did not load (`gtag:false`) | `pv.<16hex>` |
| view_content (pricing, features, feature, landing) | fbq / ttq ViewContent `{content_name: pageType}` | Meta + TikTok ViewContent | never | `vc.<16hex>` |
| contact (a wa.me click) | gtag `whatsapp_click` (when loaded), fbq / ttq Contact | Meta + TikTok Contact | MP only without gtag | `ct.<16hex>` |
| generate_lead | fbq Lead, ttq **Lead** (the answer's id) | GA4 generate_lead, Meta Lead, TikTok **Lead**; hashed em / ph / external_id with m=1 | always MP (gtag never sends it) | `ld.<b64url22>` |
| sign_up | — | GA4 sign_up, Meta + TikTok CompleteRegistration | MP | `su.<hmac(publicId)>` |
| trial_start | — | GA4 trial_start, Meta StartTrial (0 EGP) | MP | `tr.<hmac(publicId)>` |
| purchase (production invoices of signup centers) | — | GA4 purchase (`transaction_id` = the event id, net, EGP, one item), Meta Purchase (+ Subscribe on the first paid invoice), TikTok **Purchase** | MP | `pu.<hmac(ref)>`, `sb.<hmac(subscriptionId)>` |

TikTok's names were checked on 2026-10-17 (TikTok Ads help «How to adopt TikTok's updated standard events»: SubmitForm
is now Lead, CompletePayment now Purchase; the old names still work, new pixels use the new ones).

### Database — platform `0011_tracking` (expand-only, NOWAIT preamble on leads + signups + platform_secrets, idempotent)
`leads.event_id` (unique index `leads_event_id_uq`) and `leads.utm_first`; `signups.utm_first` and `signups.ad_ctx`;
`platform_secrets_key_chk` replaced only while it lacks `tiktok.events_token`; `ecms_utm_channel(jsonb)` IMMUTABLE.
Nothing granted to `ecms_site_ro`. Spec: `test/platform/migration-0011.int.spec.ts` (run twice, the Phase 6 rows kept,
the function equals `utmChannel()` over a corpus). **For the lead:** the journal entry is `idx 11`, `when`
1792241988050; merge 0010_media's entry before it and make sure 0011's `when` is greater than 0010's (the drizzle
migrator skips a migration older than the last applied one); `meta/0011_snapshot.json` was generated on top of 0009
(its `prevId` is 0009's) — regenerate the snapshot chain after the merge (`drizzle-kit generate` on the merged schema
must report no change).

### API (`commerce/analytics/**` and the callers)
- **`relay.ts`** stays the bounded queue (500, drops counted); the config every 60 s: an id + its switch + its sealed
  secret per provider, `testCodes`; `requestsFor(e, cfg)` (pure). Retries: an event with `retry: true` (sign_up,
  trial_start, purchase) whose provider did not answer, or answered 429 / 5xx, is posted again after 30 s and after
  5 min. **`providers/{ga4,meta,tiktok}.ts`**: the exact bodies (unit-pinned); Meta at
  `WA_GRAPH_URL/WA_GRAPH_VERSION/<pixel>/events` with the token in the JSON body (never a URL), TikTok with the
  `Access-Token` header and `code: 0` as success, GA4 at `GA4_MP_URL` with `consent {ad_user_data, ad_personalization}`
  and `non_personalized_ads` by the marketing consent. **`hash.ts`**, **`event-ids.ts`** (HKDF `ecms:tracking-event-id`),
  **`cookies.ts`** (`_ga` → client id, `_ga_<stream>` GS1 / GS2 → session id, `_fbp`, `_fbc`, `_ttp`, `_ecms_cid`, each
  format-checked), **`server-events.ts`** (lead, signUp, trialStart, purchase; `adContextOf`, `signupConsent`),
  **`stats.ts`** (the health counters).
- **Consent matrix (server):** GA4 = analytics consent + a client id; Meta / TikTok = marketing consent; hashed fields
  only with marketing consent; the IP only from a live request (collect, lead, signup complete), never stored. Collect:
  body AND cookie must agree per bit — **marketing-only consent now reaches Meta / TikTok** (Phase 6 dropped it).
- **`intake.controller.ts`:** the new events, `eventId` / `gtag` / `pageType`, the cookies read from the request;
  **`POST /api/public/csp-report`** (`@AnyHost @Public`, throttled 60/min, ≤ 16 KB, `application/csp-report` and
  `application/reports+json`, platform host only): counts `<directive> <blocked origin>` (40 keys at most), never a URL
  or a body.
- **Leads:** `submit()` returns `{outcome, eventId}`; the controller keeps `utmFirst` only with the stored analytics
  consent and queues generate_lead (the no-JS form post too; a honeypot gets an id and sends nothing).
- **Signup:** start stores `ad_ctx` (`adContextOf`: the consent cookie, `_ga`/session ids with a=1, `_fbp`/`_fbc`/
  `_ttp`/UA with m=1, never the IP) and `utm_first` (a=1); `complete` (instant and assisted, accepted only — a
  repeated call sends nothing) queues sign_up with the live request; `markDone` queues trial_start (replacing
  `analytics.signUp`). **Payment sink:** `onInvoicePaid` → after the commit, on the pool, for `environment ===
  'production'` and `tenants.source === 'signup'` only: purchase with Odoo's `amount_untaxed` (else gross ÷ 1.14),
  Subscribe when it is the subscription's only paid production invoice.
- **Retention:** R30 — `signups.ad_ctx` set to NULL 180 days after the signup (`RetentionResult.adContexts`).
- **Dashboard:** `sources` (form leads by `ecms_utm_channel(utm)`; signups → done → paid by the signup's channel, last
  30 days; columns null per permission). **Health:** `tracking` (sent / failed / retried / last status per provider,
  pending, dropped, CSP top keys).
- **Env (my block, `config/env.ts` + `deploy/api.env.example`):** `GA4_MP_URL`, `TIKTOK_EVENTS_URL` (https in
  production), and — as P7-B reads them, **P7-A owns their rules** — `CONSOLE_HOST`, `CONSOLE_ALSO_ON_PLATFORM`;
  `consoleSeparated(env)` = A.1's invariant. The lead merges P7-A's fuller definition over mine.

### Renderer and browser
- **`site-kit/csp.ts`:** `TAG_ORIGINS` (plan table), `tagVendors`, `tagPageHeaders`, `CSP_REPORT_URI`; `buildCsp` adds
  only the enabled vendors' origins plus `report-uri` on a tag page. **Every non-tag policy is byte-identical**
  (pinned literally in `test/site/tracking-tags.spec.ts`). Tag-page headers: `Permissions-Policy: camera=(),
  microphone=(), geolocation=(), payment=(), usb=()` and `Content-Security-Policy-Report-Only:
  require-trusted-types-for 'script'; report-uri /api/public/csp-report`.
- **`layout.ts` `tagsFor()`:** `SiteClientConfig.tags` only for a live (never preview) TAG_PAGE_TYPES page while
  `settings.tags` holds ids and `consent_texts.version ≥ 2`; it sets `ctx.needs.tags`. SRI: `integrity` on site.js
  (`assets.ts sri()`), site-tags.js's in the config. **`site/store.ts`:** `settings.tags = tagIdsOf(analytics,
  tagsAllowed)` (browserTags + an enabled vendor with its id); **`site/main.ts`** passes `tagsAllowed =
  consoleSeparated(env)` and logs it at boot.
- **`site.js`:** event ids, the `ecms:tags-boot` / `ecms:consent` / `ecms:event` / `ecms:tags` bridge, site-tags.js
  injected after `load` + idle with its SRI, GA4 by gtag or by the server (the page view waits ≤ 8 s or until pagehide for
  gtag.js; gtag's config never sends a page view of its own), wa.me → contact, the lead's id → Lead, withdrawal → revoke
  + delete the vendors' cookies on the host and every parent domain + reload, `ecms_utm` always (sessionStorage),
  `ecms_ft` with analytics consent (removed on withdrawal), `/signup` links decorated on click. **No `generate_lead`
  beacon any more** (the server sends it). Size: 9.5 KB gzip minified (budget 15).
- **`site-tags.js` (new, Angular global `site-tags`, inject false):** the vendors' bootstraps (no inline script);
  1.8 KB gzip (budget 6). Both loaders assign `script.src` through a Trusted Types policy (`ecms-site`: only
  `/site-tags.js?v=`; `ecms-tags`: only the three vendor script URLs), so the tag pages' report-only
  `require-trusted-types-for 'script'` reports the vendors' own sinks, never ours.
- **SPA:** `signup-context.ts` `readSessionUtm`, `readFirstTouch` (analytics consent only), the three click ids;
  `signup.store.ts` `init(query, cookies, storage = browserStorage())` → `utm = readUtm(query) ?? readSessionUtm()`,
  `utmFirst`. Console: `consent-analytics.page.ts` (master switch saved at once after a confirmation; four vendor
  sections with id, switch, write-only key, test code, checklist; the marketing-pages-only note), the dashboard card,
  the health section.
- **Consent v2 texts:** `site-kit/i18n.ts` defaults and `docs/design/copy/consent.md` only (the deck). The published
  CMS copy (`cms/seed`, cms-sync) and the legal texts are WP-E's / the lawyer's. The deck keeps the seed's version 1
  texts in a «Version 1» table so `deck-sync.spec` stays green until WP-E moves the seed to version 2 (then drop it).

### Cross-WP edits (small, separate hunks)
- `commerce/commerce.module.ts` (A1's): `ServerEvents` provided and exported.
- `commerce/retention/retention.service.ts`: R30.
- `site/server.ts` (S1's): dev-static serves `/site-tags.js`.
- `site-kit/types.ts`, `site-kit/i18n.ts` (consent defaults), `apps/web/src/app/features/admin/health/**`,
  `apps/web/public/i18n/{cms,platform}/*.json` (new keys only), `packages/shared/src/testids.ts`.
- `playwright.config.ts`: `tracking|utm` in DOOR_ONLY. `e2e/marketing.spec.ts`: the lead test reads the answer's
  `eventId` instead of a `generate_lead` beacon. Tests updated for the new contract: `public-intake.int`,
  `review-hardening.int`, `metrics-analytics`, `seo.spec`, `center-platform-bytes` (re-recorded: only the consent v2
  defaults moved — checked by re-rendering with version 1 and the Phase 6 texts), `platform-settings.spec` (the vendor
  name «tik**tok En**abled» is not a secret).
- **For P7-A:** `@SiteSafe()` on `PublicIntakeController` (collect, rum, **csp-report**); `@SiteApi()` on the lead and
  signup controllers as planned (their bodies changed here, the decorators are yours). The e2e stack must give
  ecms-site `CONSOLE_HOST` (stack.sh) for the tags to appear; `tracking.spec`/`utm.spec` need the API's
  `GA4_MP_URL` / `TIKTOK_EVENTS_URL` / `WA_GRAPH_URL` on the fakes (fake-ads, fake-meta) — P7-B ran them with its own
  wrapper around stack.sh.
- **For P7-C:** `csp.ts` is mine; your `media-src` for site video pages goes in its own `CspNeeds` field (the pin spec
  pins the Phase 6 outputs: add your cases there). `layout.ts`: my hunk is `tagsFor` + the config + the `<script>`
  attrs.

### Deviations from the plan (decided here)
- **GA4 `transaction_id`** is the purchase's own HMAC id (`pu.…`), not the invoice ref: "no internal id ever leaves".
- **The legacy `generate_lead` collect** is accepted and dropped (not "GA4 only"): the lead endpoint already sends it to
  GA4, so forwarding it would double GA4 for a page opened before the deploy.
- **Tags require consent texts v2** (`TAGS_MIN_CONSENT_VERSION`) besides the plan's five conditions: a choice made under
  the Phase 6 texts («دون أي برنامج من Google / Meta على الصفحة») can never cover a vendor script.
- **TikTok `Lead` / `Purchase`** instead of `SubmitForm` / `CompletePayment` (TikTok's current names).
- **Marketing-only consent** reaches Meta / TikTok (server and browser); GA4 still needs analytics consent.
- **A wa.me click** counts only with consent; GA4 `whatsapp_click` by gtag when loaded, else by the server.

### Gates (P7-B, 2026-10-17; door on :4482, `ecms_platform_p7b`)
- **Typecheck:** shared + API (`npm run typecheck` equivalent), the SPA (`tsconfig.app.json`), the site scripts
  (`tsconfig.site.json`), e2e — clean. (`tsconfig.spec.json` has 79 pre-existing errors in untouched specs: node types.)
- **vitest (full, `--maxWorkers=4`, `GIT_CONFIG_*` safe.directory for the git specs):** 450 files passed, 1 skipped;
  4790 tests passed, 15 skipped, **0 failed** (568 s).
- **Door e2e:** marketing, links-regression, site-internal, signup, admin-console, **tracking (6)**, **utm (4)** —
  38 passed together.
- **Lighthouse mobile** (median of 3, simulated Slow 4G / 4× CPU): tags OFF (the repo script) `/` 98, `/pricing` 100
  (a11y / BP / SEO 100); tags ON with the vendors stubbed (consent cookie in the profile, the vendor hosts mapped to a
  local HTTPS stub; `.tmp/qa/lh-profile.mjs`) `/` 99, `/pricing` 99, BP 100, LCP 1.88 / 1.73 s, CLS 0. **Measured by
  accident with the REAL vendor scripts** (the first try's resolver rules did not apply; fake ids, no personal data):
  `/` 82, `/pricing` 77, BP 73 (third-party cookies, the vendors' console errors), TBT 0.7–1.1 s, LCP unchanged — the
  owner should expect lab scores in that range once the tags are on (the tags load after `load` + idle, so LCP / CLS
  hold).
- **axe:** `scripts/test/axe.mjs --spa` 0 serious / critical on 48 runs; the changed console pages
  (consent-analytics, dashboard, health; 390 / 1440) 0 serious but the shell's user-menu trigger
  (`label-content-name-mismatch`, `core/layout/user-menu.ts`, pre-existing on every console page).
- **Budgets:** site.js 9.3 KB gzip (15), site-tags.js 1.8 KB (6) — built bundles; `tracking-tags.spec` checks them.

## Phase 7 — P7-C (media platform; `p7-c-media`, from int 50b7975)

docs/PHASE7-PLAN.md §C as built. The site's behaviour is docs/SITE.md §11; the runbook docs/OPS.md §14.1.

**Contract commit `b25cd22`** (the showcase WP builds on it):
- `apps/api/src/core/media/video.ts` `checkMediaVideo(buf: Buffer): MediaVideoCheck` — `{ ok: true, video: { mime:
  'video/mp4', width, height, durationMs, audio, codec ('avc1.64001F'), profile, level }, bytes, removed[] } | { ok:
  false, reason: 'type' | 'malformed' | 'layout' | 'tracks' | 'codec' | 'dimensions' | 'duration' | 'too_large' }`. Pure,
  never throws; `bytes` has the input's size (metadata blanked in place), is idempotent, and `sha256(bytes)` is the item's
  address. Rules: ftyp first with an ISO / MP4 brand (QuickTime-only refused); one moov before the first mdat; no
  moof / mvex / sidx; exactly one avc1 / avc3 track, profile 66 / 77 / 100 (avcC and its SPS agree), level ≤ 42,
  ≤ 1920 px on the longer side; at most one mp4a track, no other track; every dref self-contained, every chunk inside an
  mdat; ≤ 120 s, ≤ 10 MB. Blanked: udta / meta / uuid / free payloads and every box of the track tree a browser does not
  need (into `free` boxes of the same size), the creation / modification times of mvhd / tkhd / mdhd, the handler names,
  the compressorname.
- `apps/api/src/cms/seed/media/types.ts`: `SeedMediaItem` (exactly §C.5), `SeedMediaFile`, `SEED_MEDIA_KEY_RE`,
  `SEED_MEDIA_FILE_RE`, `SEED_MEDIA_FILE_FIELDS`, `SEED_MEDIA_VIEWS`, `SeedMedia`, `SeedPageDoc`,
  `seedManifestProblems(items)`; `manifest.ts`: `SEED_MEDIA: readonly SeedMediaItem[] = []`.
- `@ecms/shared` cms.ts: `CMS_IMAGE_MIMES` / `CmsImageMime`, `CMS_VIDEO_MIMES` ('video/mp4'), `CMS_MEDIA_MIMES` (both),
  `CMS_MEDIA_KINDS` / `CmsMediaKind`, `cmsMediaKindOf()`, source `cms_sync`, `MEDIA_LIMITS.video { maxBytes 10 MB,
  maxDurationMs 120 000, loopMaxDurationMs 20 000, maxEdgePx 1920, maxLevel 42, profiles }`.
- Added later (additions only): `SeedMedia.optional(key)` (an optional item such as `og.default`: null without being an
  unknown key); `mediaKindOf()`, `CMS_MEDIA_VIDEO_FIELDS`, `CmsMediaVideoUploadMeta` in cms.ts.

**Data — platform migration `0010_media`** (journal idx 10; P7-B's 0011 follows it, the lead merges the journal):
`cms_media.kind` (text, default 'image'), `duration_ms`, `poster_media_id` → cms_media ON DELETE SET NULL; checks
`cms_media_mime_chk` (+ video/mp4), `cms_media_source_chk` (+ cms_sync), `cms_media_kind_chk`, `cms_media_kind_mime_chk`
((kind='image') = (mime like 'image/%')), `cms_media_video_chk` (a video and only a video has a positive duration; only
a video has a poster, never itself); `cms_sync_state_kind_chk` (+ media). NOWAIT preamble on both tables, every check
NOT VALID then validated, idempotent (a widened check is re-made only while it lacks the value). Spec
`test/platform/migration-0010.int.spec.ts`; 0009's spec now probes a kind that stays refused ('plan').

**API:**
- `POST api/platform/cms/media/video` (media:manage, 10/min): multipart `video` (≤ 10 MB) + `meta` (JSON `{alt,
  posterMediaId}`: a live IMAGE item) → `CmsMediaDto` kind video; 413 cms_media_too_large (details.maxBytes), 422
  cms_media_invalid (details.field / reason: video.ts's reasons, `meta.posterMediaId`). The same video again is the
  item already there (nothing written).
- `GET api/platform/cms/media?kind=image|video`; `PATCH …/media/:id {posterMediaId}` (a video only; the center PATCH
  schema is unchanged: `platformMediaPatchSchema`).
- `CmsMediaDto` gains optional `kind`, `durationMs`, `posterMediaId` (absent = image: center rows); `CmsMediaVariant`
  gains `audio`, `codec` (a video's one variant is its file `p/<aa>/<sha>-<w>.mp4`).
- `MediaService.uploadVideo`, `prepareVideo` / `videoItem` / `imageItem` (`PreparedItem`), `importPrepared(p, meta,
  source, tx, uid?) → { row, action: 'create' | 'revive' | 'existing' }` (the caller stores the files first).
  `mediaUsage` counts a live video's poster (`media:<id>` source): a poster in use cannot be deleted.
- Publish issue codes (`CmsPublishIssue.code`): `md_image_alt_missing`, `md_image_unknown` (not an exact stored variant
  of a live library image), `media_kind` (`file` / `clip` hold a video, every other media field / cover / OG image an
  image), `video_loop_long` (> 20 s), `video_loop_audio`; a file video needs a poster (`poster` required unless its item
  has one); a clip without a still uses its video's poster (else `<item>.media` required); a click video needs its title
  (`requiredWhen`). `MarkdownRef.alt`; `LinkContext.media` = `MediaInfo { …, kind, durationMs, posterMediaId, audio,
  paths }` (`mediaInfoOf()`).
- `isAllowedImageSrc` ends in .png / .jpg / .jpeg / .webp; `isAllowedVideoSrc` for .mp4.

**Block fields (§C.4)** — all `.default()`ed, so stored documents stay valid and parse with the defaults:
- `image`: `frame` ('none' | 'browser' | 'phone', default 'none'), `framePath` (`FRAME_PATH_RE`, **nullable, default
  null** — decision: the inspector clears an optional language-neutral text to null, like blog-latest's tag; null / '' =
  the host alone).
- `video`: `source` ('youtube' | 'file', default 'youtube'), `file` (mediaRef | null), `playback` ('click' | 'loop',
  default 'click'), `frame`, `framePath`. `youtubeId` is asked for only while source is YouTube, `file` + `playback` only
  for a file, `title` only for a click video.
- `feature-rows` items, `product-tour` tabs, `feature-bento` items: `frame`, `framePath`, `clip` (mediaRef | null; a loop
  video, `media` its still and no-JS fallback). The mock screen, when chosen, still wins over both.
- `BlockField.mediaKind?: 'image' | 'video'` (the picker), `BlockField.when` / `requiredWhen` (`{ key, values, absent }`:
  a sibling's value) with `blockWhenHolds`, `blockFieldShown`, `blockFieldRequired`; missingRequired and the inspector
  follow them.
- Because a zod default makes the key required in the output type, the existing seed builders (home.ts pairs / tiles /
  rows / tabs, features.ts rows — content files) spread `NO_SHOT()` (kit.ts): `frame: 'none', framePath: null, clip:
  null`. Byte-neutral for the sync (both sides are compared parsed).
- `newPageDoc(kind)`: a new `landing` page starts `seo.noindex = true` (`PagesService.insertPage`).

**Seed media references (§C.5) — for the content WP:**
- A page that uses the library: `{ slug, kind, …, ...withMedia((m) => ({ sections: [...], seo })) }` (`cms/seed/media/
  resolve.ts`). **Decision:** `SeedPage.doc` stays the document WITHOUT media (`build(NO_SEED_MEDIA)`: what the tests
  and a run without the manifest see) and `SeedPage.media` builds it with the ids — rather than the plan's union type,
  which would have broken every `p.doc.sections` reader (≈ 40 in the cms-seed specs). `m.ref(key, alt?)` →
  `{ mediaId }` (with `alt` overriding the library's for this use) or null (unknown key / not imported: the block keeps
  its mock, or the picture is left out). `m.optional(key)` for an item that may be missing (the default share image).
- A screenshot in a feature row: `{ …, mock: null, media: m.ref('feat.attendance.sheet.desk.ar'), frame: 'browser',
  framePath: '/attendance/2418', clip: null }`; a phone shot: `frame: 'phone'`; a loop: `media: m.ref('<still key>'),
  clip: m.ref('<clip key>')` — keep the HTML hero mock for the LCP, real shots below it.
- Markdown (help / blog bodies, any text of a page document): `![alt](media:<key> "caption")`, `"browser: caption"` or
  `"phone: caption"` for a frame, ALONE in its paragraph to be a figure. It resolves without the database to
  `/files/p/<aa>/<sha>-<w>.webp` — the widest WebP ≤ 1280 of a desk shot, the 640 of a phone shot (`capture.view`
  `*-phone`), else the original. The line of a reference to an unknown key, a video or an item that is not available is
  dropped (a warning; `--apply` refuses unless `--allow-missing-media`).
- Alt rules: every item has `alt.ar` and `alt.en` (the manifest check refuses it otherwise); a Markdown image needs its
  own alt in each language's body (`md_image_alt_missing`); MSA (docs/ARABIC-STYLE.md), describing what the picture
  shows («موظف الاستقبال يمسح بطاقة الطالب»), never «صورة …». A loop's still is decorative (`alt=""`): the clip's alt
  (the video item's) names it.
- Clips: ≤ 20 s, NO audio track (`-an`), H.264 high ≤ 4.1, 1280 px, faststart; a click video may be longer (≤ 120 s) and
  needs a title. `seo_defaults.ogImageMediaId` is the manifest's `og.default` when it has one (globals.ts).

**cms-sync (`cli/cms-sync.ts`):** `CmsSyncSeed.media?` (the manifest), `globals(pageIds, media)`; `--only media`,
`--media-dir`, `--allow-missing-media`; `SyncItemType` + 'media', `SyncAction` + 'revive' | 'missing'; `SyncItem.media`
(item, want {alt, posterMediaId}, prepared, id — a create's predicted from `cms_media_id_seq`). Fingerprint of a media
item = canon({alt, posterMediaId}). Untouched = no admin `cms.media.*` audit about it and not uploaded by an admin
(`source = 'upload'` with `created_by`), or its fingerprint. `cms/seed/media/load.ts loadSeedMedia(item, dir)` (verify
+ the server's checks), `cms/seed/seed.ts` `seedPageDoc` / `seedMarkdown` / `checkedSeedPages(pages, mediaContext)`;
`seedCms({ mediaDir, media })` (the fresh seed imports the media only with `CMS_SEED_MEDIA_DIR`). env: `CMS_SEED_MEDIA_DIR`
(config/env.ts, deploy/api.env.example: a P7-C block). `scripts/media-ship.sh` (OPS §14.1).

**Renderer (`site-kit/**`):** `mocks/index.ts deviceFrame(kind, inner, path)`; `context.ts videoEl()`, `shotArt()`,
`frameOf()`, `videoFile()`, `videoPoster()`, `ImageOpts.decorative`; `image()` never shows a video item.
**Decision:** a LOOP draws its still as a lazy responsive `<img class="vid-still" alt="">` under the video and has NO
`poster` attribute (the plan's markup has one): a poster is fetched at once and whole, and it moved the feature page's
LCP past 2.0 s; a click video keeps `poster`. `CspNeeds.youtube` (renamed from `video`: `blocks/center/content.ts`
follows) and `CspNeeds.videoFile` (`media-src 'self'` + the CDN, only there). `richtext.ts` options `figures` /
`imageSet`, `MarkdownResult.firstImage` (the centers pass neither: their Markdown is unchanged). `jsonld.ts article()`,
`videoObject()`, `isoDuration()`. `sitemap.ts`: `SitemapEntry.videos`, `sitemapEntries({ …, media })`,
`sitemapXml(origin, entries, mediaBase)`. `layout.ts` `landingHeader()` / `landingFooter()` for page type `landing`.
`seo.ts` `og:locale:alternate`. `api.ts`: BreadcrumbList for kind `feature`. i18n `clipPlay`, `clipPause`, `homeCrumb`,
`featuresCrumb`; icon `pause`. CSS `apps/web/src/site/_phase7.scss`.
`center-platform-bytes.spec` re-recorded: only `og:locale:alternate` and the help article's Article JSON-LD moved
(stripping both from the new renders reproduces every previous hash; the 404 / 500 views never moved).

**Editor (`shared/site-editor/**`, `features/admin/content/**`):** `MediaLibraryApi.list({ kind })`, `uploadVideo?`
(platform adapter → `CmsApi.uploadVideo`); `video-prepare.ts` (`checkVideoFile`, `captureVideoFrame`, `durationText`);
`MediaStore` kind-filtered lists, `uploadVideo(file, meta, frame?)` (the poster uploaded first as an image with the same
alt / focal point), `posterOf`, `thumbOf`; `MediaLibrary` `kind` input (videos with the poster, «فيديو», m:ss);
`openMediaPicker(injector, id, kind)`; `MediaField` `mediaKind`; the inspector hides `when` fields and marks
`requiredWhen`; the editor's publish mirror knows `media_kind`, the file video's poster, the loop limits; the new-page
dialog's landing hint; i18n cms (ar / en) video texts and the new issue codes.

**Cross-WP edits (small hunks, for the lead's merge):**
- `apps/web/src/site/site.js` (P7-B's): ONE separate function `videoLoops(IO)` after the IIFE, called at the IIFE's end
  (`videoLoops(IO);`), plus one line in the header comment — keep both when merging P7-B's tags code.
- `apps/api/src/site/store.ts` (P7-B's): `RawMedia` + `kind / durationMs / posterMediaId`, `mediaView` keeps video rows;
  `site/db.ts` MEDIA_SQL selects them; `site/server.ts` the sitemap call passes `media` and the media base.
- `site-kit/layout.ts` (P7-B adds the tags config): the landing header / footer functions and the `landing` switch in
  `renderDocument`'s body line only.
- `site-preview/preview.service.ts` (P7-A's): the media rows carry kind / duration / poster, a video's poster is loaded.
- `deploy/caddy/files.caddy` (mp4 in both patterns), `common.caddy` / `center.caddy` (`media-src … {$ECMS_MEDIA_ORIGIN}`
  in the `@spaCspMedia` lines only); `scripts/test/fixtures/caddy-harness.ts spaCspWith`, `scripts/test/caddy-media.spec.ts`
  (the MP4 case) — P7-A owns the rest of Caddy and scripts/test.
- `apps/api/test/auth/route-inventory.snap.txt`: + `POST /api/platform/cms/media/video` (P7-A re-records it too).
- `cms/pages.service.ts`: `insertPage` uses `newPageDoc(kind)`; no YouTube poster capture for a file video.
- Content files: `cms/seed/kit.ts` (`NO_SHOT`), `pages/home.ts` / `pages/features.ts` (the builders spread it),
  `globals.ts` (`seedGlobals(pageIds, media)`, `og.default`).
- Specs adjusted on purpose: `test/site/seo.spec` (CSP cases), `test/storage/site-render-cdn.spec` (the Markdown image is
  a figure), `test/cms/cms-sync.int.spec` (`--only` message, `globals(ids, media)`), `test/platform/migration-0009`,
  `packages/shared/test/site.spec` (`framePath` is a language-neutral text), `inspector-model.spec` (`blockFieldRequired`).

**e2e:** `e2e/media.config.ts` (`channel: 'chrome'`: Playwright's Chromium cannot decode H.264) runs
`e2e/site-media.spec.ts` and `e2e/admin-media-video.spec.ts` (both skip themselves in the main config):
`ECMS_DOOR_PORT=<door> npx playwright test -c e2e/media.config.ts`. `e2e/helpers/media.ts` (API uploads, a published
page). The admin spec signs in itself (Google Chrome drops a response body once the page navigated: helpers/auth.ts
`loginAs` reads it after).

**Gates (2026-10-17; ports API 3383, ecms-site 3483, fake Odoo 3583, door 4483; throw-away DBs `p7c_vt`,
`ecms_platform_p7c`, `ecms_t_p7c_{a1,a3,a4,authz,wa}`, the specs' own `ecms_platform_t_*` / `ecms_platform_m0010_*`):**
- Typechecks clean: shared, api (specs included), api site, web app, web site (site.js), e2e.
- Vitest (`--maxWorkers=4`, other WPs on the same Postgres): 454 files, **4,801 passed / 15 skipped / 1 failed** — the
  route-inventory snapshot (the new route; re-recorded: 16 / 16) — and one suite's afterAll hook timeout under load
  (`center-site/starter.int.spec`, 2 / 2 alone). New specs: `media/video.spec` (15, the fuzz corpus: 16 hostile files +
  6,000 seeded mutations), `cms-seed/media-manifest.spec` (6), `cms/publish-check-media.spec` (10),
  `platform/migration-0010.int.spec` (3), `media/media.int.spec` +3, `cms/http.int.spec` +1, `site/phase7-media.spec` (14),
  `cms/cms-sync-media.int.spec` (8), `cms-seed/seed-media.int.spec` (2), `scripts/test/caddy-media.spec` +1.
- Door e2e (`front-door`, run with the stack's env — center-site restarts ecms-site with it): marketing,
  links-regression, site-internal, admin-cms, center-site, website **47 / 47**. `-c e2e/media.config.ts`: **6 / 6**.
- Lighthouse mobile (3 runs, medians): `/` 96–99, `/features/attendance` with a framed screenshot and a loop clip 95–99
  (LCP 1.82–1.98 s, CLS 0), `/en/features/attendance` 95–99; TBT 0–250 ms there (one site.js-attributed long task on
  every page; docs/SITE.md §11). axe: 0 violations (48 runs of `qa:axe --spa` + 8 on the media pages). site.css
  +0.45 KB, site.js +0.4 KB gzipped.

## Phase 7 — P7-D showcase (as built; `p7-d-showcase`, from int 50b7975 + P7-A 7705ecf + P7-C b25cd22)

docs/SHOWCASE.md is the how-to; this section is the contract.

**Owned (new files only):** `scripts/showcase/**` (stack.sh, seed.ts, data/names.ts, lib/art.ts, encode.ts, prepare.ts,
run.sh, tsconfig.json), `e2e/showcase/**` (showcase.config.ts, shots.ts, shots/*.ts, shots.spec.ts, clips.spec.ts,
lib/{world,stage,present,shot-kit,screencast}.ts), `docs/SHOWCASE.md`, and the VALUES of
`apps/api/src/cms/seed/media/manifest.ts` (P7-C's file and types; this WP only regenerates it).

**Cherry-picked, not edited:** P7-A 7705ecf (`DEV_ALLOW_RESERVED_SLUGS`, used by the stack: `alnour` is provisioned
through `POST /api/platform/tenants`), P7-C b25cd22 (`checkMediaVideo`, the manifest types, `seedManifestProblems`).
**No cross-WP edit:** no file of another WP was changed (the helpers of `e2e/helpers/**` are imported as they are).

**The stack** (`scripts/showcase/stack.sh`): API 3390, ecms-site 3490, fake Odoo 3590, door 4490, fake Meta 3690, fake
LMS 3691; platform DB `ecms_platform_showcase`, centers `ecms_t_sc_*` (`TENANT_DB_PREFIX`); `ODOO_ENV=production` against
the fake (the billing screens show no test-environment badge), LMS in production against the fake. The settings are
fixed development values in `.tmp/showcase/stack/api.env`; ecms-site gets a production copy without the dev-only keys
(its env refuses `DEV_ALLOW_RESERVED_SLUGS` and plain-http outside parties in production).

**The seed** (`scripts/showcase/seed.ts`, HTTP only, mulberry32 seed 7, `--anchor`): see docs/SHOWCASE.md §2.2. Two
choices the API imposed:
- past sessions cannot be generated (`generateSessions` starts at today): they are created one by one with
  `POST /api/m/session` (the console's «حصة جديدة»), then numbered with `PATCH /api/sessions/:id/lesson`;
- the twins `nour-trial` / `nour-fawry` (same Arabic name, same logo) carry the flows that change a center for good or
  need another state (the trial checkout, the Pay-at-Fawry reference, the starter pages, the import).

**The capture's presentation** (`e2e/showcase/lib/present.ts`, browser-side only, never the server's data): door hosts
→ `alnour.ecms.tadreb.live` / `ecms.tadreb.live`; one-time tokens in links (receipt QR, results, portal login, WhatsApp
webhook path) and the webhook verify token → fixed look-alikes; the seed run's instants laid out over the anchor's
morning by seed step (step i from 08:40 + 6 i minutes), later ones = the scene's 10:30; the staff user's language =
the view's; uploads (multipart) pass untouched.

**The keys** (§C.5): `<shot>.<desk|phone>.<ar|en>`; `og.*` kept as is (ar-desk, 1200 × 630); clips
`clip.<name>.<device>.ar` (video) + `clip.<name>.poster.<device>.ar` (image). Families: `feat.<feature slug>.*` (+
`feat.dashboard.*`, `feat.subscription.*`), `help.<article slug>.step<n>` (01–16 slugs + `groups-and-schedules`,
`notifications`, `dashboard`, `center-settings`), `og.default` / `og.feat.<slug>` / `og.help.<category>` /
`og.landing.<slug>` (`whatsapp-messages`, `attendance-reception`, `fees-receipts`, `center-website`).

**For P7-E (content):**
- Help 13 «إنشاء موقع المركز ونشره» step ١ says «اضغط إنشاء موقع مبدئي»: a center now gets its starter pages as drafts
  when it is provisioned, so the button shows only on a center with no page. `help.center-website.step1` shows the
  starter DRAFTS of a new center instead; the article's step ١ needs rewording.
- Help 12's in-app sections keep the article's numbers: `help.whatsapp-business.step5`–`step9`.
- The guardian's portal steps (`help.portal.step4`–`step8`) exist on phones only (`.phone.ar` / `.phone.en`).
- The LMS course names are the fake LMS's fixtures (PHY101, ALG101 …, instance «Demo Academy»).
- Times on the pictures are the scene's (the morning of the anchor, before 10:30), except the kiosk's (real time).

## Phase 7 — P7-E content (as built; `p7-e-content`, from 517da0a = int + P7-C + P7-D)

The marketing site's content with the showcase's real pictures. The seed (`apps/api/src/cms/seed/**`) is the source and
the copy deck (`docs/design/copy/**`) mirrors it (`deck-sync.spec.ts`). Every picture is a manifest item
(`cms/seed/media/manifest.ts`, P7-D's 379 items); a run without the media library (no `CMS_SEED_MEDIA_DIR`, or a CMS
that already has content) writes the Phase 6 documents unchanged (`withMedia`: `doc` = the build without media).

**Owned:** `apps/api/src/cms/seed/{pages,content,globals,posts,kit}.ts` and `pages/**` (new: `pages/feature-shots.ts`,
`pages/landing.ts`), `docs/design/copy/**` (new: `landing.md`, `help/17–20`, `blog/07–11`, `drafts/*`),
`apps/api/test/cms-seed/**` (new: `manifest-media.ts`, `seed-publishable-media.int.spec.ts`), the
`center-platform-bytes` pins.

**Cross-WP hunks (all one-liners or spec-only):**
- `cms/seed/seed.ts` and `cli/cms-sync.ts`: a post's SEO goes through `seedPostSeo(p, media)` (posts.ts), which fills
  `seo.ogImageMediaId` from `SeedPost.ogKey` when the library has it — one import and one call each.
- `test/cms/cms-sync.int.spec.ts` (P7-C's): P7-D's 379-item manifest made every run without a media directory refuse
  (`missing`), and the pages' media builders broke `structuredClone`. `seedOf()` now drops the manifest and the
  builders (with no media, a page's document is its `doc`), and its runs pass `allowMissingMedia` (16/16).
- `test/site/center-platform-bytes.spec.ts`: re-recorded on the merge (4cc79fc). Stripping exactly P7-C's
  `og:locale:alternate` and Article JSON-LD from the merged renders reproduces all 34 P7-A hashes; `/signin` AR/EN are
  P7-A's.
- `test/auth/route-surfaces.snap.txt` (P7-A's): one line for P7-C's `POST /api/platform/cms/media/video` (console, both,
  platform), which was missing on the merged branch.
- `test/cms/cms-sync-media.int.spec.ts` (P7-C's): `seedWith()` drops the real seed's own pictures, as a run without the
  media writes them, so that only the fixture's are planned (8/8).
- `test/platform/migration-0006.int.spec.ts`: compares the posts with what a seed without the media library writes,
  with the figures dropped (6/6).
- `e2e/site-media.spec.ts` (P7-C's): the page without a video is now `/en`, because the Arabic home loops clips. The CSP
  is set per language.
- `test/cms-seed/seed-publishable-media.int.spec.ts` (new) runs only with `CMS_SEED_MEDIA_DIR`: a full create imports all
  379 items, and every page, post and global then passes the publish checks against the database's own link context.
  Every `/files/p/` path a document names was written (5/5).

### Pages and their media

| Page | Added | Shots | Help shots (tour) | Loops | Share image |
|---|---|---|---|---|---|
| `/` | the product tour on the real screens (`hometour` AR / `hometouren` EN, anchor `tour`, each hidden in the other language); the HTML hero mock stays (LCP) | 9 | — | 3 (absence-send, chat-reply, marks-results) | `og.default` (seo_defaults) |
| `/features/attendance` | after Phase 6's details: «من داخل النظام» (framed shots, alternate rows, paper), «كيف يعمل، خطوة بخطوة» (the guide's numbered shots, ink); FAQ + «هل يعمل الكشف على الهاتف؟» | 9 | 6 | 1 | `og.feat.attendance` |
| `/features/reception` | the same + FAQ «هل أحتاج إلى طابعة حرارية؟» | 3 | 10 | 1 | `og.feat.reception` |
| `/features/payments` | the same | 6 | 6 | — | `og.feat.payments` |
| `/features/marks` | the same | 5 | 8 | 1 | `og.feat.marks` |
| `/features/reminders` | the same | 6 | 8 | — | `og.feat.reminders` |
| `/features/whatsapp-business` | the same | 5 | 10 | 1 | `og.feat.whatsapp-business` |
| `/features/whatsapp-chat` | the same | 7 | 8 | 1 | `og.feat.whatsapp-chat` |
| `/features/center-website` | the same; row 1 says the starter pages are drafted when the center is created | 9 | 8 | 1 | `og.feat.center-website` |
| `/features/portal` | the same (the guardian's steps are phone shots) | 7 | 8 | 1 | `og.feat.portal` |
| `/features/lms` | the same | 4 | 8 | — | `og.feat.lms` |
| `/features/roles` | the same | 6 | 8 | — | `og.feat.roles` |
| `/features/import-export` | the same | 6 | 8 | 1 | `og.feat.import-export` |
| `/features/center-address` | the shots only (no guide) | 2 | — | — | `og.feat.center-address` |
| `/features/desktop` | share image only («قريبًا») | — | — | — | `og.feat.desktop` |
| `/p/whatsapp-messages` (new) | landing: hero mock wa-status, 4 facts, the inline demo form (`#demo`), shots + loops, FAQ, CTA | 4 | — | 2 | `og.landing.whatsapp-messages` |
| `/p/attendance-reception` (new) | the same, mock attendance | 7 | — | 1 | `og.landing.attendance-reception` |
| `/p/fees-receipts` (new) | the same, mock student-account | 7 | — | 1 | `og.landing.fees-receipts` |
| `/p/center-website` (new) | the same, mock center-site | 7 | — | 1 | `og.landing.center-website` |

**Order and speed.** The real screens come after the page's first screens: feature pages keep Phase 6's details right
under the hero, and landing pages put the demo form before the screens. When the screenshots sat right under the hero,
four 1280-px pictures were inside the browser's lazy-load distance and delayed the hero text (attendance 94, LCP 2.18 s,
TBT 241 ms). After the move, attendance scores 99 (LCP 1.73 s, TBT 100 ms); see Gates.

Shots are counted per key (an AR and an EN shot are two keys; the Arabic page shows the AR ones, the English page the
EN ones). Loops are Arabic only (`clip.<name>.<device>.ar` with its poster). In the renderer, a loop is a lazy still
plus a `<video preload=none>`.

**Landing pages** (kind `landing`, `p/<slug>`, `noindex` and kept so): bare header and minimal footer; the dock is
hidden (the page has a form); the form's aside carries the sales WhatsApp line and «أو ابدأ تجربتك المجانية». Both
languages are published (`langs: ['ar','en']`): `/en/p/<slug>` is the English page the P7-F campaign links to.

### Help center (20 articles)

01–16 are rewritten as numbered steps (`### 1. …`, Western digits) that match the red rings on their pictures. Each
step has a figure: the AR article uses the AR shots, the EN article the EN shots, and every figure has an alt in its
own language and a caption. Help 12 keeps the app's numbering (step5–9). Help 14's guardian steps are phone shots.
Help 13 step 1 no longer mentions the starter button. New articles: 17 «إعداد المجموعات والمواعيد» (getting-started),
18 «الإشعارات والإعلانات» (admin), 19 «الصفحة الرئيسية ومؤشراتها» (getting-started), 20 «إعدادات المركز: الهوية
والشعار والإيصال» (admin). Figures per article (AR = EN): 6, 4, 8, 5, 4, 7, 5, 5, 5, 4, 5, 5, 8, 9, 6, 5, 5, 4, 4, 5.
Share images: every article gets `og.help.<category>` (`SeedPost.ogKey`). Help categories have no OG field of their own;
the renderer gives category pages none, so they fall back to the site default.

### Blog (11 posts)

| Post | New | Figures (AR + EN) | Share image |
|---|---|---|---|
| `choosing-a-center-management-system` (featured) | yes | 8 | the site default |
| `attendance-with-qr-cards` | yes | 10 | `og.feat.attendance` |
| `collecting-fees-and-receipts` | yes | 10 | `og.feat.payments` |
| `automatic-whatsapp-messages-to-parents` | yes | 10 | `og.feat.reminders` |
| `results-link-for-parents` | yes | 10 | `og.feat.marks` |
| `whatsapp-business-for-centers`, `a-website-for-your-center` (the starter claim fixed), `the-guardian-portal`, `ecms-pro-launch`, `a-message-after-every-session` | — | — | `og.feat.*` / default |
| `front-desk-without-queues` | pictures added | 6 | `og.feat.reception` |

Colloquial search phrases appear only as quoted search terms («برنامج إدارة السناتر», once in post 11 and once in
post 04). All other visible text is MSA.

### Drafts for the lawyer (not in the seed)

`docs/design/copy/drafts/`: `consent-v2.md` (P7-B's version-2 wording, the change table, four questions),
`cookies-v2.md` (vendors, where the tags run, the server events, every vendor cookie with its lifetime — `_gcl_*` and
`ttcsid*` to verify in the browser), `privacy-v2.md` (version 1 with §2–§7 and §10 extended: hashed phone and email,
the IP never stored, account events within 180 days, transfers to Google, Meta and TikTok) and `home-trust-v2.md`
(«سريع، ومواقع المراكز دون أدوات تتبع»). All of them are marked «مسودة للمراجعة القانونية». The live seed keeps consent
version 1 and the version-1 legal pages. At R5 the lead publishes them, then turns `analytics.browserTags` on.

### Claims checked (and where)

- Automatic WhatsApp messages: absences only for a session of today or yesterday, and none for an absence another group
  covered; marks messages re-render to the last marks; a re-check before sending (still absent, not cancelled, not sent
  by hand, not opted out); delays default 15, 30 and 5 minutes, 0–240 for the center's own. Fees messages are never
  automatic. Sources: `whatsapp/send/wa-auto.ts`, `shared/whatsapp.ts` `WA_LIMITS`.
- The results page shows only its whitelist: no phones, guardian data, money, notes, other students or unpublished
  exams. It covers the academic year, or else 120 days. A new link stops the old one; archiving the student stops it
  too. Sources: `shared/marks.ts` `PublicResultsData`, `MARKS_LIMITS.recentDays`, `modules/marks/results-link.ts`. The
  link sits in the default marks and exam templates (`shared/whatsapp-templates.ts`).
- A payment sent without an answer keeps its Idempotency-Key, so it is never recorded twice
  (`features/pos/unconfirmed-payment.ts`).
- A daily overdue summary goes to the users who see money (`notifications/digests.ts` `dues.overdue_digest`).
- Sessions are generated when an active group with a schedule is saved, and «توليد الحصص» extends them
  (`groups/domain-hooks.ts`, `groups/sessions.ts`). Help 17 step 4 is corrected to say so.
- The starter website pages are drafted when a center is created (P7-D's note). Help 13, blog 05 and the
  center-website page and landing say so.
- Receipts print on 80 mm, 58 mm or A5 (help 05/06, `i18n/pos`). Cards hold the student code only (help 04). Teachers
  never see money (roles). Daily backups (`scripts/ops/offsite-setup.sh` `db/daily`). WhatsApp Business is included
  with no ECMS Pro fee, and Meta bills the templates (blog 04, pricing). The trial is 14 days with no payment details,
  and signup is instant (signup_texts, pricing). Prices are never written in the content (`/pricing` reads the plan).
- Every quoted UI label in help 01–20 and blog 01–11 is a product string (checked against `apps/web/public/i18n/**`).
  The exceptions are article titles, search phrases and quotes.
- No testimonials, logos or customer counts. The screenshots' data is never called real or a customer's.

### Shots missing or poor (for P7-D)

- `clip.kiosk-scan` was recorded at 11:13 pm (the kiosk shows real time), so the kiosk rows use the still.
- `clip.dashboard` has a blank frame for about 0.3 s mid-loop, and its poster is the register, so the dashboard uses the
  still.
- The receipt and refund vouchers are tall crops (702 × 1550). They are not used in rows or posts; a landscape crop
  of the thermal receipt would help.
- There is no ring-free EN import shot: the EN import row uses `help.import-students.step3.desk.en` (ring 3 visible).
- Help categories have no share image of their own (renderer: no OG on `help-category`). `og.help.*` is used by the
  articles only.

### Gates (local stack, door 4485)

- `python3 docs/design/copy/lint.py`: clean (it includes `drafts/`). `seo.py`: no item over its limit (the four
  landing paths are listed).
- Typechecks: shared, api (src + test), api site, web app, web site, e2e: 0 errors.
- cms-seed specs (deck-sync, seed-content, seed-publishable with and without the manifest, mock-fidelity,
  media-manifest): 142/142. `seed-publishable-media.int.spec.ts` with
  `CMS_SEED_MEDIA_DIR=~/ecms-wt/s-p7d/.tmp/showcase/out`: 5/5 (379 items imported, 0 publish issues).
- Full vitest (`--maxWorkers=4`): 460 files passed, 2 skipped; 4888 tests passed, 20 skipped, **0 failed**.
- Door e2e (`ECMS_DOOR_PORT=4485`): marketing, links-regression, site-internal, admin-cms, center-site, website
  **47/47**; `-c e2e/media.config.ts` **6/6**.
- `node scripts/site-shots.mjs --js --axe=…` over 134 paths (every marketing, feature, landing, help category, help
  article and blog page, AR and EN): 268 Chromium shots at 390 and 1440, 0 overflow, 0 console errors, mock screens as
  designed. 536 WebKit device shots ok. site.js `--js` checks ok. axe found **0 violations of any impact** on all 268
  runs. After the order change, the feature and landing pages were run again: 306 checks ok.
- Lighthouse mobile (13.5, median of 3): `/` 99 (LCP 1.73 s), `/pricing` 100, `/features/attendance` 99 (1.73 s),
  `/features/whatsapp-business` 99 (1.58 s), `/p/whatsapp-messages` 99 (1.54 s, CLS 0.038), `/p/attendance-reception`
  97, `/en/p/fees-receipts` 99. TBT is 100 ms or less on all of them; a11y and best practices are 100. SEO is 100 except
  on the landing pages, which score 69 because they are noindex on purpose (`is-crawlable`).
- Link crawl (the sitemap plus the eight landing URLs, every internal href, src and poster): 142 pages, 530 unique
  internal links and assets, **0 broken**.
- Reviewed by eye at 390 and 1440, AR and EN: the home page, feature pages, the four landing pages in both languages,
  the new posts, the help index and articles. Shots are in `.tmp/site-shots-p7e/` and `.tmp/site-shots-p7e2/` (git-ignored).

### Owner questions

1. Clips: should `clip.kiosk-scan` be re-recorded in the morning? Should `clip.dashboard` get a clean loop with its own
   poster (P7-D)? Until then those rows show stills.
2. Help category pages have no share image. Do you want a renderer field for one (`og.help.<category>` exists in the
   manifest)?
3. Landing pages put the demo form before the screenshots, for speed and to reach the form early. Is that the order you
   want for ads, or should the screens come first, at a cost of about 5 Lighthouse points?
4. The lawyer's drafts (`docs/design/copy/drafts/`) carry eight open questions: four in `consent-v2.md` (hashed contact
   data in the banner text, the consent kept 180 days for the trial and payment events, remarketing wording, `ecms_utm`
   without consent) and four in `privacy-v2.md` (controller roles, the transfer licence, hashes as personal data, the
   180-day consent). The `_gcl_*` and `ttcsid*` lifetimes must be checked in a browser with the tags on.

## Phase 7 — P7-F campaign kit (as built; `p7-f-campaign`, from int 76502ac)

docs/CAMPAIGNS.md is the owner's document (the kit, the copy, the keywords, the audiences, UTM, the plan, measurement,
the launch checklist); this section is the contract.

**Owned (new files only):** `scripts/campaign/**` (`kit.ts` the creative data, `copy.ts` the words and the plan,
`render.ts`, `docs.ts`, `check.ts`, `zip.ts`, `run.sh`, `tsconfig.json`, `compose/{kit.css,kit.js,static.html,video.html}`),
`scripts/test/campaign.spec.ts`, `docs/CAMPAIGNS.md`, `docs/campaigns/*.csv`. **No cross-WP edit; no dependency added**
(Playwright 1.63 with `channel:'chrome'`, `@fontsource-variable/rubik`, ffmpeg; the ZIP writer is built in). No app,
API, migration or deploy change: nothing ships. The binaries stay in `.tmp/campaign/` (ignored).

**Inputs read, never written:** P7-D's showcase output — `.tmp/showcase/shots/<ar|en>-<desk|phone>/<key>.png` and
`.tmp/showcase/clips/<name>.mp4` (`SHOWCASE_DIR`, else `<repo>/.tmp/showcase`, else `~/ecms-wt/s-p7d/.tmp/showcase`).
Shot keys used: `feat.reminders.absences`, `feat.whatsapp-chat.{thread-phone,inbox}`, `feat.whatsapp-business.ticks`,
`feat.attendance.{cards,sheet}`, `feat.reception.{card,receipt}`, `feat.payments.{student,overdue}`,
`feat.center-website.{public,theme}`, `feat.portal.student-phone`, `feat.marks.results-phone`, `feat.dashboard.home`;
clips `absence-send`, `chat-reply`, `kiosk-scan`, `dashboard`, `reception-collect`, `website-publish`, `marks-results`.
A renamed key fails `render.ts` at its first step (the missing files are listed).

**What other WPs' contracts this kit relies on** (a change there must update `copy.ts` / CAMPAIGNS.md):
- P7-B: the console labels quoted in the launch checklist («المحتوى» → «الموافقة والتحليلات» → «التحليلات», the
  vendor sections, «رمز الاختبار», «تحميل أدوات الإعلانات في المتصفح», `/health` → «تتبّع الإعلانات», the dashboard
  card «حسب المصدر — آخر 30 يومًا» and its four columns); the event map (TikTok `Lead` / `Purchase`); the channel rule
  (`utmChannel`: facebook / instagram → meta, google → google, tiktok → tiktok, click ids first); the kept query keys
  (`TRACKING_QUERY_KEYS`: the five `utm_*` + gclid / gbraid / wbraid / fbclid / ttclid).
- P7-A: the console on `https://admin.ecms.tadreb.live` (paths without `/admin`).
- P7-E: the landing pages `/p/whatsapp-messages`, `/p/attendance-reception`, `/p/fees-receipts`, `/p/center-website`
  and their English twins under `/en/p/…` (used by the English ads; if P7-E publishes no English landing, point those
  ads at `/en` and `/en/pricing` in `copy.ts landing()`).

**Decisions (recorded for the lead):**
- **Video capture:** the brief named a CDP screencast; the renderer steps the composition in virtual time (1/30 s) and
  grabs each frame with CDP `Page.captureScreenshot`, because a live `Page.startScreencast` drops and repeats frames
  while Chrome decodes the clip frames under load. Every MP4 frame is exact and the run is repeatable; ~25 s of
  rendering per 15 s of video with 5 workers.
- **Clips as frames:** each clip is decoded once to 30 fps JPEG frames (`.tmp/campaign/work/clips/`), swapped per frame
  in the stage — Chrome's seek on a long-GOP H.264 would decode from the last keyframe on every frame.
- **The kiosk clip's real clock** (docs/SHOWCASE.md §4: the capture's late-evening hour) is hidden under the screen's
  own flat background (`KIOSK_MASKS`): the clock and the greeting's time line. Nothing is redrawn or altered.
- **English videos** (WhatsApp, all-in-one) are cut from the real English screenshots with the camera (the clips exist
  in Arabic only); Arabic videos use the real clips.
- **On-image text share** = the sum of the tight client rects of every overlay text line ÷ the picture, measured in the
  page (Meta's / Google's ≤ 20% guidance); the screenshots' own interface text is not overlay. Kit: 6.3–12.5%.
- **9:16 safe zone** = the union of Meta Reels / Stories and TikTok: top 270, bottom 670, left 64, right 140 px
  (physical, whatever the language).
- **UTM:** `utm_source=facebook` for every Meta ad (Advantage+ placements mix Facebook and Instagram in one ad set; the
  split is Ads Manager's placement breakdown); `instagram` only for an Instagram-only ad set. `utm_content` carries
  the feed asset's ratio. Names follow the convention so the platforms' macros (`{{campaign.name}}`, `{{ad.name}}`,
  `__CAMPAIGN_NAME__`, `__CID_NAME__`) produce the values. The month token is `202611` (`CAMPAIGN_MONTH` regenerates).
- **Budget:** planned 14,000 EGP of the 15,000 ceiling (platform daily overspend), 10% reserve in every phase; Meta
  weeks 1–2 on Traffic (landing page views) then a new Leads campaign; TikTok's 10% spent at the account's minimum
  ad-group budget as a lifetime burst, or carried to month 2 when it buys fewer than 3 days (TikTok's minimum is not
  assumed). No CPA, CPL or result is assumed: the kill / scale rules use the owner's target T read from the console.
- **CSVs:** UTF-8 with a BOM (Excel), RFC 4180 quoting, LF rows (the repository stores LF: `core.autocrlf=input`).

**Gates (2026-10-18):**
- `scripts/campaign/run.sh --workers 4` from a clean `.tmp/campaign`: **exit 0 in 14 min 24 s** — copy checks, CSVs and
  CAMPAIGNS.md current, **90 files rendered, 0 failing** their spec, the kit check, the zip.
- The kit: **60 images** (6 concepts × AR/EN × 1080², 1080 × 1350, 1080 × 1920, 1200 × 628, 1200²; 0.17–0.45 MB each;
  on-image text 6.3–12.5%), **2 logos** (1200², 1200 × 300), **28 videos** (5 Arabic concepts + 2 English × 9:16 15 s,
  9:16 30 s, 1:1 15 s, 16:9 30 s; H.264 High, yuv420p, 30/1 fps, exactly 15.000 / 30.000 s, no audio track,
  faststart; 0.74–7.10 MB): 117.4 MB. `.tmp/campaign/ECMS-Pro-campaign-kit-2026-10-18.zip`: 148 entries, 200.7 MB
  (meta 48 images + 28 videos, google 24 images + 7 videos + 2 logos, tiktok 12 images + 14 videos, the CSVs,
  manifest.csv, CAMPAIGNS.md, README.txt); `unzip -t` and Python's `zipfile.testzip()` clean.
- `check.ts`: 8 RSAs (120 headlines ≤ 30, 32 descriptions ≤ 90, all counted), 64 keywords, 53 negatives (none blocks
  a keyword), 22 Meta ads, 9 TikTok ads, 39 ready URLs, the MSA lint and the claims guard over every visible text,
  the budget (month 1 and month 2 project 13,984 EGP with every reserve spent, ceiling 15,000), the 10 CSVs in sync.
- vitest `scripts/test/campaign.spec.ts` 7/7; `tsc -p scripts/campaign/tsconfig.json --noUnusedLocals
  --noUnusedParameters` clean.
- Looked at: every static (all 60 + logos) and the scene-middle / scene-end samples of all 28 videos
  (`.tmp/campaign/work/samples/`).

## Phase 7 — integration QA (`p7-int`, P7-Q: the merges, the gates, the adversarial review, the claims audit, the cms-sync rehearsal with media; from int 76502ac)

P7-B, P7-E (with P7-C and P7-D) and P7-F merged in that order (`--no-ff`), the lead's TODOs fixed in small commits, then
every gate on the final HEAD. Ports: API 3387, ecms-site 3487, fake Odoo 3587, door 4487, `ng serve` 4387, the fake Meta
Graph 3687, fake-ads 3688, the rehearsal's API / ecms-site / proxy 3690 / 3689 / 3692. Throw-away DBs `ecms_platform_p7q*`,
`ecms_t_p7q*`, all dropped at the end.

### The merges
- **p7-b-tracking** (751bcd7): `config/env.ts` + `deploy/api.env.example` — P7-A's `CONSOLE_HOST` / `CONSOLE_ALSO_ON_PLATFORM`
  / `DEV_ALLOW_RESERVED_SLUGS` kept (the source of truth; B's duplicates dropped; A's misplaced doc comment put back on its
  key), B's `GA4_MP_URL` / `TIKTOK_EVENTS_URL` added; `playwright.config.ts` DOOR_ONLY = A's `console-host` + B's
  `tracking|utm`; the route inventory = A's surface columns + `POST /api/public/csp-report` (site-safe), which the
  route-surfaces snapshot and its reviewed marketing list gain too; CONTRACTS both sections. `center-platform-bytes`
  re-recorded after proving the diff: the merged renders with the consent defaults put back to version 1 reproduce all 34
  P7-A hashes.
- **p7-e-content** (01ea638, with C + D): the platform journal — **0010_media (`when` 1792242507808) before 0011_tracking,
  whose `when` moves from 1792241988050 (older than 0010's: drizzle would have skipped it after 0010) to 1792242600000**;
  0011's snapshot regenerated on the merged schema (`prevId` = 0010's id; it differs from B's only by 0010's own
  `cms_media` / `cms_sync_state` changes; `drizzle-kit generate` reports no change for platform and tenant).
  `site-kit/csp.ts`: B's per-vendor widening + C's `youtube` / `videoFile` / `media-src` (tracking-tags.spec pins the
  rename and the video-file cases, a tag page with a video included); `api.ts` imports; env union. `site.js` (B's tags +
  C's `videoLoops`) and `layout.ts` (B's `tagsFor` + C's landing header / footer) merged cleanly. `center-platform-bytes`
  re-recorded: consent defaults back to v1 AND C's `og:locale:alternate` / Article JSON-LD stripped reproduce all 34 P7-A
  hashes.
- **p7-f-campaign** (8abfa0a): CONTRACTS only.

### The lead's TODOs (fixed)
- **The tag invariant:** ecms-site asks P7-A's `consoleIsolated()` (`core/tenancy/console-host.ts`); B's `consoleSeparated()`
  removed.
- **Withdrawal cleanup:** host and our own zone as before; on the registrable domain (`.tadreb.live`) ONLY `_fbp`, `_fbc`,
  `_ttp` — never `_ga*` / `_gcl_*` (gtag writes ours host-only). tracking.spec pins both sides.
- **TikTok `StartTrial`:** `trial_start` reaches TikTok too (same `tr.` id, value 0 EGP, marketing consent).
- **SRI vs the deploy order:** `site.js` / `site-tags.js` also under their content's address (`site-<sha8>.js`,
  `site-tags-<sha8>.js`: `scripts/site-bundles.mjs`, run by the web postbuild and `release.sh`); ecms-site links those
  (`?v=` stays the fallback of a bare build); `deploy.sh carry_bundles` copies the live release's pair into the next one
  BEFORE the symlink switch (and back on a rollback). Before: between the switch and ecms-site's restart the old process
  linked `/site.js?v=<old>` with the old integrity while Caddy served the new bytes — the browser blocked site.js and kept
  the wrong bytes a year under that immutable URL. Specs: the loader, the Trusted Types policy, the deploy rehearsal
  (carried before the switch, one generation only, back on `--rollback`), Caddy (immutable when there, never cached when
  missing; marketing and center hosts). OPS §3.
- **The `site.js` long task:** profiled (Chrome trace at 4× CPU and Lighthouse with site.js blocked): the ~400 ms simulated
  task is the document's FIRST LAYOUT (Layout 156–283 ms at 4× on every page type, no JS stack — the legal page's too);
  site.js evaluates in 13–22 ms at 4×. Blocking site.js leaves the task as it is; `content-visibility: auto` is already on
  every band after the first (Phase 6). Nothing cheap to cut in site.js; TBT measures 0–20 ms (below).
- **`/__preview/*`:** `@SiteSafe` off `PreviewController`; `(platform_marketing)` answers `/__preview/*` with Caddy's own 404
  (noindex, no-store, never logged, never the API); deploy-caddy probes the preview on the console host in the marketing
  state; the snapshots, the reviewed list, the Caddy specs, OPS §4.8.
- **Leftovers:** `signinStaff` and `.signin-staff` dropped.
- **OPS §4.8:** the VPS clock is Cairo time (EEST / EET): the `.bak-<ts>` names are local; R2.2's instant is written with
  its offset (`date -d '<ts>' +%Y-%m-%dT%H:%M:%S%:z`; never `date -u -d`, which reads the time as UTC, never a bare `Z`);
  R2 recorded as done (2026-10-17, times and backups). OPS §2.7: the R3 / R4 runbooks.
- **`subscription-billing` e2e:** run with `e2e/helpers/billing-stack.sh` — without a console host 1 / 1 (33 s), and with
  the API's `CONSOLE_HOST=admin.ecms.localhost` and `E2E_CONSOLE_URL=http://admin.ecms.localhost:4387` 1 / 1.
- `e2e/helpers/stack.sh`: ecms-site never gets the API's fake vendor URLs (its production env refused them: it did not
  start with P7-B's fakes set).

### The gates (final HEAD)
- **Typechecks** clean: shared, api (specs included), api site, web app, web site (site.js, site-tags.js), e2e,
  `scripts/showcase`, `scripts/campaign` (`apps/web/tsconfig.spec.json` keeps its 79 pre-existing node-types errors, as
  P7-B recorded). `codemod-lucide --check`: the same two pre-existing findings as int.
- **Vitest** (fresh `p7q` DBs, `--maxWorkers=6`, CADDY_BIN, `CMS_SEED_MEDIA_DIR` = the showcase output, git safe.directory
  per process): **467 files (466 + 1 skipped), 4,966 passed / 15 skipped / 0 failed** (366 s; the media seed spec
  runs with the showcase output). The first full run, on the merge plus the first fixes, had 3 files failing: two cms-sync
  specs that seeded with `CMS_SEED_MEDIA_DIR` from the environment (now hermetic: `mediaDir: null`) and the admin-alt race
  of finding 2 (fixed); each passed alone, and no load flake remained in the final run.
- **Migrations from production's state:** below — 0010 then 0011 in order, a rerun applies nothing.
- **Caddy:** the script specs (caddy, caddy-center-site, caddy-media, front-door, deploy) inside the vitest run; `caddy
  validate` of production's set in every platform × center state (caddy.spec) and of the local door in `platform_marketing`
  and `platform_site`: valid.
- **e2e, the whole `front-door` project** (center_site, `E2E_PORTAL_API=1 E2E_WA_API=1 E2E_CHAT_API=1`, the console host, the
  fake Meta Graph + fake-ads behind the API): **118 passed / 9 skipped / 0 failed** on the final build (the skips:
  center-site-seed, portal-qa / whatsapp-qa — their own configs — and the spec-level skips P7-A recorded). The first full
  run (before the relay and consent fixes) had 2 failures: tracking.spec's first test (finding 3, fixed) and the known
  `center-site-builder` flake (passed 2 of 3 alone, then in the final run). tracking + utm + console-host together
  15 / 15. `-c e2e/whatsapp-qa.config.ts` **8 / 8**; `-c e2e/media.config.ts` (Chrome) **6 / 6**. Chromium core on
  `ng serve` (the API without a console host, links on 4387): **full, pos, kiosk, receipt, marks 5 / 5**.
  `subscription-billing` on the billing stack: **1 / 1** without a console host and **1 / 1** with it.
- **Site:** `node scripts/site-shots.mjs --js --axe` over **143 paths** (the 130 sitemap URLs, the 8 landing URLs, `/signin`
  and the legal pages): 286 Chromium shots (390 / 1440) + 429 check-only widths (360 / 768 / 1101) + 572 WebKit device
  shots, **all checks passed**, axe **0 violations of any impact on all 286 runs**, site.js's `--js` checks ok. `qa:axe
  --spa`: **0 serious / critical on 48 runs**. Link crawl (the sitemap + the landing URLs + `/signin` + legal, every href,
  src, srcset entry and poster): **144 pages, 1,364 internal links and assets, 0 broken**.
- **Lighthouse mobile** (13.5, simulated Slow 4G / 4× CPU, median of 3, through the door):

  | Page | Perf | A11y | BP | SEO | LCP | CLS | TBT | HTML gz |
  |---|---|---|---|---|---|---|---|---|
  | `/` | 99 | 100 | 100 | 100 | 1.73 s | 0 | 0 ms | 22.8 KB |
  | `/pricing` | 100 | 100 | 100 | 100 | 1.58 s | 0 | 0 ms | 10.3 KB |
  | `/features/attendance` | 100 | 100 | 100 | 100 | 1.58 s | 0 | 0 ms | 10.7 KB |
  | `/features/whatsapp-business` | 100 | 100 | 100 | 100 | 1.58 s | 0 | 0 ms | 9.3 KB |
  | `/p/whatsapp-messages` | 100 | 100 | 100 | 69 | 1.65 s | 0.038 | 0 ms | 8.9 KB |
  | `/en/p/fees-receipts` | 100 | 100 | 100 | 69 | 1.42 s | 0 | 20 ms | 8.5 KB |

  The landing pages' SEO 69 is `is-crawlable`: noindex on purpose.
- **Production `ng build`:** initial **987.76 kB** (239.23 kB transferred), +1.27 kB on P7-A's 986.49 (P7-B's console
  pages); the postbuild writes `site-9aeb477f.js` and `site-tags-fc738654.js`.
- **Budgets** (gzip): site.js 9.8 KB (≤ 15), site-tags.js 1.9 KB (≤ 6), site.css 22.1 KB (+0.5 KB on Phase 6's 21.6; ≤ +12).

### The migrations from production's state
A throw-away `ecms_platform_p7q_prod` along production's own path, each step from its own `git archive` build (npm ci per
release): **0a087e7** `migrate --platform` on an empty DB → 24 pages, 8 globals, 9 categories, 14 posts (production's
counts); **cfeec92** `migrate --platform` (0004–0008); **1d2fa1c** `migrate --all` (0009), `cms-sync --dry-run` (13
create, 27 update, 28 unchanged — Phase 6's numbers) and `--apply` (68 fingerprints; rerun 68 unchanged); **e7a8335**
`migrate --all` (version 1792183865874) and a center `qdemo` provisioned at its tenant head (17 tenant migrations). Then
this branch's `migrate --all`: `platform migrated (version 1792242600000)`, `tenant qdemo migrated`, 0 failed —
`drizzle.__drizzle_migrations` rows 11 = 1792242507808 (0010) and 12 = 1792242600000 (0011), their hashes the sha256 of
`0010_media.sql` / `0011_tracking.sql`; the new columns, checks (validated), `ecms_utm_channel` present;
`ecms_site_ro` reads `cms_media`'s new columns and nothing of `leads` / `signups`. A rerun: 12 rows before and after,
nothing applied.

### The cms-sync rehearsal with media (that DB, then this branch)
- `cms-sync --dry-run --media-dir ~/ecms-wt/s-p7d/.tmp/showcase/out`: exit 0 in 2.4 s — **media 379 create; categories 2
  update, 10 unchanged; pages 4 create (the landing pages), 15 update, 11 unchanged; posts 9 create (5 blog + help 17–20),
  21 update, 1 unchanged; globals 1 update (`seo_defaults.ogImageMediaId`), 7 unchanged. Totals 392 create, 0 revive, 39
  update, 29 unchanged, 0 skipped, 0 missing, 0 removed-from-seed, 0 publish issues**; `plans:` the standard plan's features
  differ (owner item a of Phase 6). Saved: scratchpad `p7q-rehearsal-dry.txt` (`-apply.txt`, `-rerun.txt`).
- `--apply`: «applied in one transaction: 392 created, 39 updated, 0 archived, 431 fingerprint(s) recorded; site epoch
  44 → 117», «audit: cms.sync»; 4.5 s, **322 MB peak RSS** (every new item's files in memory). Rerun: 460 unchanged.
- Adversarial runs on a copy: the dry run writes nothing (DB counts and the files directory unchanged); two files with one
  byte flipped → `missing … sha256 differs from the manifest`, exit 1, `--apply` refused **and — fixed here — no file
  stored** (before: «nothing was written» yet 1,739 orphans); a forced rollback (a CHECK refusing a landing page's insert)
  leaves the DB untouched and only content-addressed files, which the next apply reuses byte for byte; an admin's alt text
  (audited) → `skipped … edited by an admin: محررة التجربة (#1)`, kept after `--apply`.
- The site on that DB (ecms-site + the API behind a small proxy), Chrome, 390 and 1440, AR and EN — `/`,
  `/features/attendance`, `/help/attendance/take-attendance`, `/p/whatsapp-messages`, `/blog/attendance-with-qr-cards`:
  20 loads, all 200, right `lang` / `dir`, **0 console errors, 0 third-party requests, 0 failed requests, no overflow**;
  looked at: the framed shots with their paths, the help figures and captions, the landing (hero, facts, the form, the
  screens), the home tour's real screens. Shots: scratchpad `q/rehearsal-shots/`.
- `scripts/media-ship.sh --local <dir>`: dry run «1743 of the manifest's 1743 file(s) would be copied», the ship «1743
  file(s) … verified» (dir 0750, files 0640), a rerun's dry run «0 of 1743» (fixed here: it listed every file as a
  permission change), `--prune --dry-run` names only a stray `<sha256>.webp`, never another name.

### Security review (adversarial)
Found and fixed:
1. **The SRI deploy window** (the lead's TODO above): an old page could get new bytes under an SRI-pinned, year-immutable
   URL. Content-addressed bundles + `carry_bundles`.
2. **An admin's alt text was protected by a fire-and-forget audit row.** `cms_media` has no `updated_by`, so the
   `cms.media.update` / `.delete` audit is cms-sync's ONLY sign that an admin changed an item; it was written after the
   commit with `void` (a sync racing it, or an insert that failed, would have overwritten the admin's alt). The full
   vitest met it under load (`cms-sync-media` «an alt text an admin edited … is skipped» got `update`). Now written inside
   the update's / delete's transaction (`platformAuditLogIn`). Categories are not affected (the engine's own
   `cms-category.*` audit is transactional); pages, posts and globals have durable columns.
3. **A vendor switched OFF kept receiving server events for up to 60 s** — the relay cached its configuration and nothing
   dropped it on a save (the door's tracking.spec met it: the first test's PageView was missing). `invalidateRelayConfig()`
   on the `analytics` setting and the three vendor secrets; a spec through the console's own service (off → nothing sent at
   the next event; on again; a rotated token used at once).
4. **Consent given under the Phase 6 texts reached TikTok and carried hashed contact data.** Production publishes consent
   version 1 (it names Google Analytics and Meta, «from our servers», and no contact data) until the lawyer approves v2,
   and R5 enters the vendor ids before publishing v2. The browser tags already required v2 (`TAGS_MIN_CONSENT_VERSION`);
   the server relay did not. Now `RelayEvent.consentVersion` (the cookie's; a signup's recorded one; none = v1) and
   `requestsFor()`: under v1 no TikTok request and no `em` / `ph` / `external_id` — Phase 6's flows only (GA4; Meta with the
   browser ids, agent and live IP). docs/PRIVACY.md P8.
5. **A refused `cms-sync --apply` stored files** while saying «nothing was written» (fixed: files only once every item
   checked out). Harmless (content-addressed, unreferenced) but untrue; an incomplete media-ship no longer leaves orphans.
6. **`media-ship.sh --dry-run`** itemized without the copy's `--chmod` / `--chown` (every file a «change» on a rerun).
7. **Withdrawal cleanup** on `.tadreb.live` limited to the pixels' cookies; **the preview** off the marketing surface (the
   lead's TODOs).

Verified as built:
- **The tag invariant, end to end**, tags ON (all four vendors, consent v2) through the door: the tag pages (`/`, `/en`,
  `/pricing`, `/features`, a feature, `/about`, `/demo`, `/contact`, `/blog`, a post, both landing languages) carry the
  `tags` config, the enabled vendors' origins, `report-uri`, `Permissions-Policy` and the report-only
  `require-trusted-types-for 'script'`; help, an article, legal, `/signin`, a 404, `/signup` and `/download` (the SPA),
  the console host (`/login`, `/`), a center's site and its `/admin/login`: none of them. Two more ecms-site processes on
  the same database with `CONSOLE_ALSO_ON_PLATFORM=true` and with `CONSOLE_HOST` unset: «browser tags off» at boot, no
  `tags` config and no vendor origin on `/`, `/pricing`, a landing page (the live one beside them: tags on). In the browser:
  tracking.spec «never a vendor script on /signup, /signin, help, legal, a 404, a center host, the console or the preview —
  even with consent» and «the master switch off» pass (tags stubbed; every vendor host routed).
- **CSP per page type with the tags OFF** (what R3 ships): no vendor origin anywhere, no report-only header, `media-src`
  only on the pages with a video file (`/`, `/features/attendance`, the Arabic landing; not `/en/p/fees-receipts`); the
  non-tag policies are pinned byte for byte (tracking-tags.spec).
- **Hashed PII** only with marketing consent AND texts v2; no raw phone / email / name in any outbound body (tracking.int,
  tracking.spec against fake-ads / fake-meta). **Purchase** only for `environment === 'production'` invoices of centers
  that came from a signup, after the commit (payment-sink.ts; specs).
- **Media:** `checkMediaVideo` — besides the spec's corpus, 20,000 structured mutations of six real clips (box sizes, renamed
  boxes, truncations, entry counts, the SPS, a largesize marker): 0 throws, none over 200 ms (1.5 s in all). An MP4 is
  served only under `/files/` (`video/mp4`, `nosniff`, `default-src 'none'; sandbox`, `Accept-Ranges`, immutable); Spaces
  uploads carry `video/mp4`; `isAllowedImageSrc` = `.png|.jpg|.jpeg|.webp` under `/files/`, `isAllowedVideoSrc` `.mp4`;
  center uploads stay images only.
- **cms-sync media:** the rehearsal's adversarial runs above (dry run writes nothing; sha256 checked before any import; a
  rollback leaves only content-addressed files; an admin's alt kept).
- `ecms_site_ro`: SELECT on `cms_media` (the new columns included), nothing on `leads` / `signups`.

Residual (no change made):
- TikTok may also write `_tt_enable_cookie` / `ttcsid*` on `.tadreb.live`; the withdrawal deletes those only on the host
  and `.ecms.tadreb.live` (the lead's rule keeps `.tadreb.live` to `_fbp` / `_fbc` / `_ttp`). Check their domain in TikTok's
  test events at R5 (P7-E's cookie draft lists them to verify).
- The vendors' own scripts, once loaded after consent, can read the tag page (docs/PHASE7-PLAN.md §A.6) — the containment
  is the switch, the per-vendor CSP and the CSP report counts.

### Claims audit
Every Phase 7 sentence of the seed (the 3,038 added lines: landing pages, feature shots, the home tour, help 01–20,
blog 07–11, globals, posts) and P7-F's copy (`scripts/campaign/copy.ts`, `kit.ts`'s on-image texts, CAMPAIGNS.md), against
the code and production's settings (signup `instant`, DEFAULT_LIFECYCLE, WhatsApp and the portal for all centers,
1,140 / 11,400 EGP VAT included, a 14-day trial with no payment details). The quoted labels mechanically: 1,187 «…» /
“…” labels against the web i18n and the API / shared sources — the misses are article titles, Meta's own UI, search
phrases and quotes, but one. Fixed in the seed, the deck AND the campaign copy (lint.py clean, seo.py 0 over, deck-sync,
campaign checks green; the Google RSA CSV regenerated; no on-image text changed, so the kit needs no re-render):

| # | Where | Before → after | Source |
|---|---|---|---|
| 1 | Landing `/p/attendance-reception` fact «ملخص اليوم» | «ما حصّله كل موظف…» (reads as a per-staff report) → «يرى كل موظف ما حصّله اليوم حسب طريقة الدفع، ويطبعه عند الإغلاق» (EN alike) | `pos/summary.ts`: the signed-in user's own day |
| 2 | Landing + feature shots (EN) | the center site's button “See the courses” → “See our courses” | `center-blocks.ts`, `center/starter.ts` |
| 3 | Blog 04, help 12 (AR + EN), help 15 (AR + EN), the WhatsApp-chat feature row, the home «الجديد» bullet | chats show to the owner, the administrator and the secretary → **by default** («افتراضيًا»); never teachers stays | `chat:read` is grantable to a custom role; `canReadChat` refuses teacher-limited users (Phase 6 fixed only the FAQ) |
| 4 | Home «الجديد» bullet, landing `/p/center-website` fact, the inquiries feature shot, the Google RSA (website) | «وتسجّل صاحبه / منها الطالب بضغطة» → one tap opens the student form with the request's details | website i18n `registerHint`: «يُفتح نموذج الطالب ببيانات الطلب، ولا يُسجَّل الطالب إلا عند الحفظ» |

Checked and true (a sample of the sources): help 01's signup (SMS first, «إعادة إرسال الرمز عبر واتساب» after the 60 s
cooldown, 6 digits, the assisted-mode note), the session digests 15 minutes after a session's end, «توليد الحصص لمدة» 28
days by default, the import's 5 MB / 10,000 rows, the schedule-overlap warning and the waiting list, keys 1–4 and «الكل
حاضر» / «الباقون غائبون», cards (10 per A4: logo, name, code, grade, QR and barcode), the kiosk never showing money, months
billed at their start and credit spent on the coming ones, the default payment methods (cash, Vodafone Cash, InstaPay),
Fawry's card / wallet / reference, the four theme names, the nine WhatsApp templates, «اختبار الاتصال» with the quality
rating, the daily cap of direct messages; the ads' prices (1,140 / 11,400 = 10 months), «لا رسوم على عدد الطلاب», «لا نخصم
أي مبلغ تلقائيًا», «فاتورة بكل دفعة», the portal's WhatsApp code; the timing lines («أقل من دقيقة», «في ثوانٍ») are Phase 6's
audited wording. **Alt text:** help 218 figures (109 AR + 109 EN) and blog 54 (27 + 27), every one with an alt in its own
language, the AR / EN keys paired one to one; the manifest requires both alts per item.

### For the owner / the lead
- (a) **Consent v2 and the legal drafts** (P7-E's `docs/design/copy/drafts/`, eight open questions) before R5. Until v2 is
  published the server relay keeps Phase 6's flows for everyone (finding 4): entering the vendor ids at R5 step 1 sends
  nothing to TikTok and no hashed data until step 2.
- (b) **R4's memory:** the apply peaked at 322 MB RSS locally (all 379 items' files held) and, on Spaces, uploads 1,743
  objects (≈ 126 MB) before its transaction — check `free -m` first (OPS §2.7 step 3); an OOM kill would only roll the
  transaction back.
- (c) Phase 6's item (a) still open: the two «تشمل الباقة» lines in `/admin/plans` (the dry run's `plans:` line).
- (d) P7-E's questions: re-record `clip.kiosk-scan` in the morning and `clip.dashboard` (rows use stills meanwhile); help
  category share images; the landing order (form before the screens).
- (e) The door's `center-site-builder` «live within 15 s» at 390 px (Phase 5 and 6 met it) failed once in the first full
  run and once in three runs alone; untouched code; the final full run passed it.
- (f) With the real vendor scripts the lab scores drop (P7-B measured `/` 82, `/pricing` 77, BP 73, TBT 0.7–1.1 s; LCP and
  CLS hold): expected at R5.
- (g) After R4 never roll the code below R3 (the old renderer does not know the video and frame fields): «استعادة» first.

## Phase 7 — R5 publish (`r5-publish`, from int b382f9a8 = production 622c524b + docs; worktree `~/ecms-wt/s-r5`)

**Owner (2026-10-22):** the lawyer approved `docs/design/copy/drafts/{consent,cookies,privacy,home-trust}-v2.md`; Meta's
domain verification for tadreb.live is done; the Meta pixel 1592197298774594 and its CAPI token are saved, `metaEnabled`
and `browserTags` are on — the tags still load nowhere because production publishes `consent_texts` version 1.

**Published in the seed and the deck (Egyptian MSA; no «Odoo» — the texts already say «mediafish»):**
- `cms/seed/globals.ts` `consent_texts`: **version 2**, the approved body (it names Google Analytics, Google Ads, Meta
  (فيسبوك وإنستجرام) and TikTok); the buttons and titles unchanged; the dialog's category texts were already version 2
  in `site-kit/i18n.ts`. `consent.md`: the version-1 table reduced to a note. **Re-consent:** the code's rule stands —
  site.js keeps a stored choice only for the published version (`readConsent`), so every visitor is asked again; the
  server relay keeps treating a `v1.…` cookie (or a signup's recorded v1) under Phase 6's flows (`requestsFor`).
- `content/legal.ts` + `legal/{cookies,privacy}.md`: the approved texts, `version: '2.0'` (new `SeedLegalText.version`
  → the page's `legal_version`; the effective date is the version's `published_at`; new signups record 2.0 through
  `/api/public/signup/config`). The draft notice and `noindex` stay (every legal page): the bracketed owner fields «[…]»
  are still open — removing them is the owner's next step (pages/legal.ts says how). The texts are published verbatim,
  their «[للمراجعة]» notes included, as the lawyer approved them.
- `pages/home.ts` + `home.md` row 6: the trust card's v2 title «سريع، ومواقع المراكز دون أدوات تتبع» / “Fast, and center
  sites with no trackers” (the draft's main option, not its alternative); the text unchanged.
- `drafts/*.md`: kept, each marked «نُشر في 2026-10-22» — the record of what the lawyer approved and of the questions put
  to them. `deck-sync.spec.ts` checks that the published privacy and cookie texts are EXACTLY `drafts/*-v2.md`.

**The app-content gate (`cms/seed/gates.ts`; docs/OPS.md §14.2):** the gate `apps` is closed unless the platform
setting `apps.mobile` lists a center (`appsAnyMobile`: the app then works for someone, so the privacy policy must
describe it) or a run says `--include-app-content`.
- `SeedArticle.requires` / `SeedPost.requires`: help 22 `help/kiosk-tablet` (`requires: 'apps'`; front matter
  `requires: apps`, compared by deck-sync). The fresh seed (`seedCms`, `gates` option for specs) leaves it out;
  `cms-sync` plans it `held` («app not offered») — never created, updated, fingerprinted or archived (one already in the
  CMS is left as it is, even with `--archive-removed`, and the line says `in the CMS already (#id, live)`); the audit
  counts it (`counts.held`, `held`). The totals print `N held` only when something is held.
- `SeedLegalText.gated` (`{ requires, heading }`): the privacy policy's «١١. تطبيقات ECMS Pro» / “11. The ECMS Pro
  apps”. `legalTextFor()` / `withoutSections()` leave a closed gate's `### <n>.` section out and number the later ones
  down (Arabic-Indic and ASCII digits), and refuse a text that refers to a moved number («البند ١٢», “section 12”).
  `SeedPage.gated` = the page WITH the section; `doc` is the page without it — what anything gate-unaware publishes.
  The deck file keeps the full text (§11 apps, §12 contact) with a header note; the published policy = the approved
  v2, §1–§11. §11 is not part of an approved version: the lawyer reviews it before the app ships.
- `seed-content.spec.ts`: only `help/kiosk-tablet` and the privacy page are gated, and with every gate closed nothing
  the site publishes mentions the mobile app (Google Play / App Store / «تطبيق المحمول» / «تطبيق ECMS Pro» …).

**Specs added or changed:** `cms-sync-gates.int.spec.ts` (new, 6: fresh seed holds; dry run `held` + the privacy line;
apply writes nothing for it and audits it; `--include-app-content` CLI; `apps.mobile` listing a center opens it — create +
§11/§12; closed again: held, never archived, the policy back to the approved text); `site/consent-v2.spec.ts` (new, 6:
the seed's v2 banner AR/EN with three equal buttons and the dialog's v2 texts, config version 2; the Meta pixel only on
the marketing page types + blog, its CSP origins / report-uri / tag headers, no vendor script in the HTML; never on help,
an article, help search, legal, signin, 404 / 500 or the preview — the non-tag CSP byte for byte; v1 texts → no tags);
`tracking.int.spec.ts` (+1: a lead under a `v1.11` cookie → GA4 + Meta without em / ph / external_id, no TikTok; under v2
all three with the hashes); `deck-sync.spec.ts` (held vs gated docs, the approved drafts, `requires`), `seed-content`,
`seed.int`, `seed-publishable-media.int`, `migration-0006.int`, `cms-sync.int` (its seed without the gated posts) for the
held article; `e2e/marketing.spec.ts` (consent version 2; +1: a stored `v1.11` choice asks again, nothing collected).
No `site-kit/csp.ts` change: `TAG_ORIGINS` is the plan's table (§B.4) and the pins hold.

**Rehearsal (gate 4):** a platform DB migrated and seeded by `git archive 622c524b` (its own `migrate.js --platform`,
`CMS_SEED_MEDIA_DIR` = the showcase output: 379 media, 30 pages, 12 categories, 33 posts — help 22 included, as that
seed wrote it), then this branch's `cms-sync --dry-run`, exit 0:
```
app content: held — app not offered (the platform setting apps.mobile lists no center; --include-app-content publishes it)
  update            home: sections ~homesafe(items)
  update            legal/privacy: legalVersion; sections ~legalprivacybody(body) — the section «11. The ECMS Pro apps» held (app not offered)
  update            legal/cookies: legalVersion; sections ~legalcookiesbody(body)
  held              help/kiosk-tablet: app not offered — in the CMS already (#33, live): left as it is
  update            consent_texts: version; body «نستخدم ملفات تعريف الارتباط الضروري…» → «نستخدم ملفات تعريف الارتباط الضروري…»
totals: 0 create, 0 revive, 4 update, 457 unchanged, 0 skipped, 0 missing, 0 removed-from-seed, 1 held; 0 to archive
```
`--apply`: «0 created, 4 updated, 0 archived, 461 fingerprint(s) recorded; site epoch 1 → 5»; the rerun: 461 unchanged,
1 held. Production never synced help 22 (OPS §2.9: no posts / pages sync since 622c524b; the seed changed since its last
syncs — c2cd11b's pages, 6dd0a07's posts — only by help 22 and privacy §11), so its line reads
`held help/kiosk-tablet: app not offered` (checked: the rehearsal without that row prints exactly that), with the same
totals.

**Gates:** typecheck (shared, API + tests, e2e; the production web build) clean; the Arabic lint clean, `seo.py` 0 over;
the seed and deck specs 166 + the cms-sync specs green; the full vitest (585 files, 6,025 tests; this worktree's own tenant test DBs `ecms_t_r5*`) 5,997 passed / 26 skipped, the 10 files that failed under the machine's load (8 `beforeAll` timeouts creating databases, `whatsapp/qa/zero-change` outside its «now» window — load average 15–21 from the other worktrees; an earlier run exhausted the docker Postgres's /dev/shm) green on their own (51 / 51): **0 failed**; front door (stack on
3470 / 3670 / 3570 / door 4670, fake-ads 3772, fake-meta 3773): `tracking` 5/5, `utm` 4/4, `console-host` 5/5,
`marketing` 8/8 (+ door-setup), `site-media` 3/3 in Chrome (there is no `landing` spec; the landing pages are covered by
`tracking`'s tag-page list and `site-media`); Lighthouse mobile through the door in R5's state (Meta pixel on,
`browserTags` on, consent v2, a first visit's banner), medians of 3: `/` 99, `/pricing` 100, `/en` 98, `/en/pricing`
100 — a11y / BP / SEO 100, LCP ≤ 1.88 s, CLS 0, site.js 9.8 KB gz; axe (4.14): the pages 0 serious (14 runs) and the
consent banner + the OPEN settings dialog + the page under it 0 serious (24 runs: `/`, `/pricing`, AR + EN, 390 / 1440).

**Shared files:** `cli/cms-sync.ts` (P7-C's: the `held` action, the gate, `--include-app-content`); no `site-kit/**`
edit (no `csp.ts` hunk); `e2e/marketing.spec.ts` (consent version 2).

## Cart payments — C0/T1/B1/B2 (`cart-api`, from int 29a2b55)

Source of truth: `docs/CART-PAYMENTS-PLAN.md` (owner decisions 2026-10-20) and the wire contract
**`docs/ODOO-ECMS-API.md` v1.2 §16–§22** (v1 / v1.1 frozen and unchanged). Work packages build behind C0 and change only
their files (the plan's §E); a hook needed in another WP's file is a minimal seam listed below.

### C0 — the step-0 contract

- **Shared (`@ecms/shared`):**
  - **`saas-orders.ts`** (new, plain TS, type-only imports): `SAAS_BILLING_MODES` (`invoice` default | `cart`),
    `SAAS_ORDER_STATES` (+ `_LIVE_` / `_VOID_`), `SAAS_ORDER_CANCEL_REASONS` (the invoice ones + `mode_switch`,
    `expired`), `SAAS_CART_METHODS`, `SAAS_WALLET_SUBTYPES`, `saasOrderNumber()` (`ORD-<year>-<6 digits>`),
    `SAAS_ORDER_ATTEMPT_STATES` (+ ECMS's `starting`), `SaasOrderAttempt` (= `billing_orders.attempt`: NEVER card data or a
    phone); the v1.2 wire `ODOO_V12_CALLS` / `ODOO_V12_WRITE_CALLS`, `ODOO_ORDER_STATES`, `ODOO_ATTEMPT_STATES`,
    `ODOO_PAYMENT_ATTEMPT_ERRORS`, `OdooOrder`, `OdooOrderAttempt`, `OdooCreateOrderRequest/Data`, `OdooGetOrderData`,
    `OdooGetOrdersRequest/Data`, `OdooPaymentMethodInfo` + `OdooListPaymentMethodsData`, `OdooCardInput`,
    `OdooInitPaymentRequest` (union by method), `ODOO_INIT_STATUSES` + `OdooInitPaymentData` (union by status),
    `OdooPollPaymentRequest/Data` (+ `OdooPaymentDisplay`), `OdooResetPaymentRequest/Data`, `OdooCancelOrderRequest/Data`,
    `OdooSavedCard` + list / delete shapes, `OdooCartConfig`, `ODOO_ORDER_EVENT_TYPES`, `ODOO_CART_ERRORS` +
    `ODOO_CART_ERROR_MESSAGES` + `ODOO_CART_ERROR_ACTIONS` (`pull` / `fail` / `user`; other codes fall back to v1.1's);
    `SAAS_ORDER_LIMITS` (4 payment slots; timeouts init 90 s, reset / cancel 75 s, poll 30 s; live poll ≥ 10 s apart;
    10 card attempts and 5 declines per tenant and hour; 90-day order expiry after the due date; …),
    `FAWRY_REDIRECT_HOSTS` + `isFawryRedirectUrl(url, {allowLocal})` (https on Fawry hosts; `allowLocal` = the fake on
    127.0.0.1 / localhost, never in production), `MYFAWRY_DEEP_LINK_RE`; the DTOs `SaasOrderAttemptDto`, `SaasOrderDto`,
    `SaasCartMethodOption`, `SaasPayDisplay`, `SaasOrderView`, `SaasCreateOrderRequest`, `SaasPayStep` (redirect_3ds |
    paid | reference | wallet_approval | wallet_scan | myfawry | checking, each with the order), `SaasCardPayRequest`,
    `SaasWalletPayRequest`, `SaasSavedCardDto` / `SaasSavedCardsResponse`, `SaasCartView`, `SAAS_PAY_ERRORS`.
  - **`saas-billing.ts`:** `SAAS_INVOICE_CANCEL_REASONS` + `mode_switch`; `SAAS_BILLING_OP_KINDS` + `create_order`,
    `cancel_order`, `reset_payment`, `pull_order` (writes: the first three); `saasBillingOpKey()` also takes the key-only
    kinds `init_payment` / `delete_saved_card` (`SaasBillingKeyKind`); `OdooAnyEventType`, `OdooEvent.type` /
    `OdooCallbackBody.type` widened to the order events, `ecms_order_ref` added (optional); `OdooGetConfigData.cart?`;
    `SAAS_CHECKOUT_BLOCKS` + `order_open`; `SAAS_READINESS_KEYS` + `cart_api`, `cart_methods`; `SAAS_BILLING_ERROR_CODES`
    + the 14 cart codes; **`SaasCenterBillingView` + `mode`, `openOrder`, `cart`** (invoice mode: `'invoice'`, `null`,
    `null` — every other field as before).
  - **`platform-settings.ts`:** `billing.mode: z.enum(['invoice','cart']).default('invoice')` (a stored Phase 2 row reads
    as `invoice`; no migration); `PlatformSettingsInput` (z.input: a defaulted key may be left out by a writer).
  - `routes.ts` `API.saas.subscriptionOrders.{create, order, savedCards, payCard, payReference, payWallet, payMyfawry,
    poll, reset, deleteSavedCard}` and `API.platform.billing.{order(id), orderAction(id, resync | cancel |
    reset-payment | apply-late-payment)}`; `testids.ts` `TID.subscription.cart.*`, `TID.admin.{orderDetail, orderAction,
    centerOrders}`; `notifications.ts` `subscription.renewal_due` (params `orderNo, amount, dueDate`; core i18n ar / en);
    `registry/platform.ts` the read-only engine model **`saas-order`** (table `saasOrders`; no attempt / ref / link field)
    with `SAAS_ORDER_STATE_OPTIONS`, `SAAS_ORDER_CANCEL_REASON_OPTIONS`, `SAAS_CART_METHOD_OPTIONS`, and `mode_switch` in
    `SAAS_INVOICE_CANCEL_REASON_OPTIONS`; `platform-perms.ts` `saas-order` read for support, all for accounting.
  - Specs: `test/saas-orders.spec.ts` (new); `saas-billing.spec.ts` / `platform-settings.spec.ts` updated for the
    widened lists and the `billing` default.
- **Database: platform migration `0012_billing_orders.sql`** (+ `meta/0012_snapshot.json`, journal `when`
  1792486426083 > 0011's): drizzle-kit generated, hand-edited idempotent; NOWAIT preamble taking billing_invoices /
  billing_payments / billing_ops / billing_events (ACCESS EXCLUSIVE) and tenants / subscriptions / plans / plan_prices
  (SHARE ROW EXCLUSIVE) together, retried 60 s. `billing_orders` (`saasOrders`) + `billing_order_no_seq`
  (`saasOrderNoSeq`); `order_id` on billing_invoices (+ `billing_invoices_order_uq`), billing_payments, billing_ops
  (+ `billing_ops_order_idx`, `billing_ops_pull_order_pending_uq`); `billing_events.order_ref` (+ index); the op-kind and
  invoice cancel-reason checks widened; the invoice live-period index SWAPPED (`billing_invoices_live_period_inv_uq` … and
  `order_id is null`, created before `billing_invoices_live_period_uq` is dropped). Order invariants: one live order per
  (environment, subscription), one non-void per (environment, subscription, period_start), `paid ⇒ invoice_id`, one
  Odoo order per environment, and **`billing_orders_attempt_chk`** — `attempt` is an object whose top level never holds
  `card`, `number`, `pan`, `cvv`, `cvc`, `expiry*`, `exp_*`, `holder`, `phone`, `wallet*`, `qr`, `wallet_qr`, `deep_link`,
  `redirect_url`. ecms_site_ro: everything REVOKEd. Spec `test/platform/migration-0012.int.spec.ts` (from production's
  state with a Phase 2 world: applies, two reruns + a later migrate are no-ops, expand only, the 0005 invariants for
  invoice-mode rows, the order invariants, the attempt CHECK, the renderer role).
- **`commerce/billing/contracts.ts`:** `SAAS_ORDER_ISSUER` / **`SaasOrderIssuer {offer(OfferOrderRequest, tx) →
  OfferOrderResult, void(orderId, SaasOrderCancelReason, actor, tx) → VoidOrderResult}`**; `PaidInvoiceFacts.orderId? /
  orderRef?`; `VoidedInvoiceFacts.invoiceId: number | null`, `.orderId?`, `.reason` also a `SaasOrderCancelReason`.
- **Docs:** `docs/ODOO-ECMS-API.md` v1.2 §16–§22 (a header row; the title says v1.2); `docs/PCI.md` (skeleton).
  `mf_ecms_billing_cart/doc/API.md` (the Odoo repo) is O2's: it mirrors §16–§22 word for word.
- **Seams in other WPs' files (minimal, for the gates):**
  - `apps/web/src/app/features/admin/settings/billing.section.ts` (W2): the save spreads the loaded value
    (`{...v, enabled, testTenantIds}`) so the console's billing section never resets `mode`.
  - `apps/api/src/commerce/settings/platform-settings.ts`: `putSetting(value: PlatformSettingsInput[K])` (old callers
    pass `{enabled, testTenantIds}`; `mode` reads as its default).
  - `apps/api/src/platform/settings/platform-settings.service.ts` (B4): `defaultOf()` casts through `unknown` (TS
    could no longer relate the defaulted billing type).
  - `apps/api/test/platform/migration-000{2,5}.int.spec.ts`: 0002's billing row lacks `mode` (parses to it); 0005's
    table list ignores `billing_orders` and the live-period constraint name may be the swapped one; a rerun of 0005's own
    statements recreates the old index (never a real path).
  - `apps/web/public/i18n/{ar,en}.json`: `notif.k.subscription.renewal_due` (the notification-text spec needs every kind);
    `public/i18n/subscription/{ar,en}.json` `blocked.order_open` + `errors.blocked.order_open` (W1's scope: its spec
    needs every SAAS_CHECKOUT_BLOCKS text); `public/i18n/platform/{ar,en}.json` `billing.readiness.items.{cart_api,
    cart_methods}` + `billing.errors.blocked.order_open` (W2's scope, the same reason). W1 / W2 may reword them.
  - `commerce/odoo/odoo-client.ts` `ODOO_CALLS` / `ODOO_WRITE_CALLS` include the v1.2 names; `billing-worker.ts`
    `CALLNAME` maps the four new op kinds (`pull_order` → `get_order`) — B1 implements them (C0 fails them safe: they
    carry no invoice); `center-billing.service.ts` answers `mode: 'invoice', openOrder: null, cart: null`; `errors.ts`
    has the 14 cart texts (fixed, never an input value).
- **v1.2 clarifications** (from O1 / O2, confirmed by the lead, 2026-10-20; folded into §17–§20 and `saas-orders.ts`):
  after `redirect_3ds` the attempt and the order are `pending` (never rely on `draft`); an `express_checkout` provider is
  never a cart method (Setup skips it, `list_payment_methods` leaves it out, `init_payment` on one → `400
  method_unavailable`; `OdooPaymentMethodInfo.mode` is always `server_side`; readiness `cart_methods` counts
  `get_config.cart.methods` = what `list_payment_methods` offers); `reset_payment` on an order already paid → `409
  order_paid`, found paid by the forced poll → `paid_not_reset`; `cancel_order` on a paid order → `paid_not_cancelled`,
  never a 409 (ECMS applies the paid order in each case); `delete_saved_card` with an unknown customer or token → `404
  token_not_found`; card shape errors → `400 invalid_card {field: "number"}` (neither / both of card and token_id),
  `{field: "cvv"}` (a saved card's bad CVV), a non-integer `token_id` → `404 token_not_found`, other shape errors →
  `400 invalid_field`; `booking_error` ∈ {`amount_mismatch`, null} — a failed booking is `attempt.booked: false` (the
  cron retries; ECMS's `unbooked` handling stays); saved-card `brand` normalized (visa | mastercard | meeza | amex, else
  lowercased, or null), `label` `•••• 1234`; `poll_payment.display` null unless asked AND the live attempt is wallet-QR or
  myFawry.

### T1 — the fake Odoo v1.2 and the e2e helpers

- `apps/api/test/fakes/fake-odoo-server.ts` v1.2 (still runnable with Node's type stripping): every v1.2 callname with the
  §16–§22 rules and the clarifications; its own Fawry (the four test cards; references, wallets R2P / QR, myFawry; the
  3DS HTML page `/__fawry/3ds/:tx` → `/payment/fawry/return` → `303` to the order's `return_url`, re-checked, Fawry's
  params never forwarded); init_payment keeps no body (replays rebuilt from the attempt's transaction; the hash leaves out
  card / cvv / wallet; `/__calls` shows them `[dropped]`; `/__card_seen` = last 4 digits only); the two-phase `processing`
  fault; late / unbooked bookings, booking drift, expiries and the cron, paid after cancel, Fawry refusing a cancel; order
  events with both refs (an invoice event's callback bytes are v1.1's exactly); saved cards. Control endpoints:
  `docs/ODOO-ECMS-API.md` §22.5. Spec `test/fakes/fake-odoo-cart.spec.ts` (16 cases); the v1.1 spec is unchanged.
- `e2e/helpers/pci-scan.ts`: `pciScan({cards, logFiles, databases})` — the PAN (plain, spaced, dashed, last 12) and the
  CVV (as a value only) over the API log and a data-only `pg_dump` (docker compose `db`, `ecms_*` databases only); hits
  come back with redacted excerpts.
- `e2e/helpers/billing-stack.sh`: `up --cart` and `mode cart|invoice` (sets `platform_settings.billing.mode`, billing
  enabled, in the stack's DB; the API reads it per request). `e2e/subscription-cart.spec.ts` waits for W1's pages.
- **O2's behaviours** (Odoo branch `ecms-cart` ec84e52, 233 tests; folded into `docs/ODOO-ECMS-API.md` §19.7 and mimicked
  by the fake): money in but not booked → the order stays `pending`, `attempt {state: done, booked: false}`,
  `order.pending`, and meanwhile init_payment → `409 order_paid`, cancel_order → `paid_not_cancelled`, reset_payment →
  `paid_not_reset` — ECMS: «paid, booking pending» (`attemptLive()` counts a `done` attempt: no other payment, no void —
  `payment_pending` —, not applied before the invoice is paid, pulled again in 60 s, `unbooked:<number>` after 30 min);
  a second payment of the same order → a second `order.paid`, applied once, `billing_overpaid`; Odoo cancels the other
  live attempts of a paid order (best effort); poll_payment / the cron re-query Fawry less often (ECMS tolerates an
  unchanged state); test card `4000000000000069` refused at tokenization (402, reason `card_rejected`).

### B1 — the order core (as built)

- **`commerce/billing/orders/`:** `order-rows.ts` (`orderById` / `orderByRef` / `orderByInvoiceRef`, `ordersWhere`,
  **`lockOrder()`** = the subscription row, then the order; the pure `orderLive`, `attemptLive` — `starting`, `done` on an
  unpaid order (O2's «paid, booking pending»), or draft / pending with an unexpired reference —, `attemptStale` (a
  `starting` attempt older than 120 s), **`orderPaymentInProgress()`** for B3's RESTRICT_OK, `attemptNoOfKey`),
  `order-keys.ts` (§22.2), `order-issuer.ts` (**`SaasOrderIssuerService`** = `SAAS_ORDER_ISSUER`: `offer()` — the
  invoice refusals plus a live / same-period order or an open / paid invoice-mode invoice → `exists`; inserts a DRAFT
  only, expires_at = end of the Cairo day due + 90; `ensureCreateOp(tx, order)` queues the customer / product upserts and
  `create_order-<ref>-1`, returns the op ids in order; `void()` — local for a never-sent draft, `payment_pending` while an
  attempt is starting / done-unbooked / has a live reference, else `cancel_order-<ref>-1`; `orderReturnUrlFor()` =
  `<center>/admin/subscription/result/<ref>`), **`order-apply.ts`** (`applyOrderPulled()` — the ONLY writer of an order's
  state from Odoo; `applyOrderVoided()` for local voids; `markOrderFailed()`; `mergeAttempt()`), `order-dto.ts`
  (`orderDto`, `attemptDto`, `orderPayable`), `order-reconcile.ts` (`OrderReconciler`, run by `BillingReconciler.run()`
  after the invoices in the same night; findings `order_paid_ecms_open` / `order_void_in_odoo` (fixed),
  `ecms_paid_odoo_unpaid`, `amount_mismatch`, `missing_in_odoo`, `paid_after_void`, `unbooked`; alerts
  `billing_reconcile <finding>:<order number>`).
- **Paid exactly once:** under the order lock, `UPDATE billing_orders SET state = 'paid', invoice_id = <mirror> … WHERE
  state IN (draft, awaiting_payment, pending) AND environment = $env`, after the mirror `billing_invoices` row (ref = the
  order's invoice ref, a fresh `SUB-` number of the invoice's year, directly `paid`, Odoo's amounts and dates,
  `order_id`, reconcile `fixed` from the nightly run) and its payments (`billing_payments.order_id`); then
  `SubscriptionPaymentSink.onInvoicePaid({invoiceId: <mirror>, orderId, orderRef, …})` in the same transaction. Refused:
  another environment / the allowlist, Odoo's totals ≠ expected_gross or `booking_error` (→ `reconcile_status
  mismatch`, `billing_amount_mismatch`, not payable), Σ payments < total (`credit_settled`). Paid after an ECMS void →
  mirrored with reconcile `mismatch`, `paid_after_void`, critical `billing_reconcile paid_after_void:<number>`, no sink.
  Paid but unbooked (also Odoo pending + attempt done / booked false) → pulled again in 60 s, `unbooked:<number>` after
  30 min. Never backwards (`ecms_paid_odoo_unpaid`, `odoo_open_ecms_void` alerts). A second payment → `billing_overpaid`.
- **Worker:** `create_order` (waits for the upserts and for an unfinished `cancel_order` of another order of the
  subscription; the kill switch defers it 60 s), `cancel_order` / `reset_payment` (wait while the create is unresolved; a
  void order is still cancelled in Odoo unless Odoo's mirror says cancelled / expired), `pull_order` (a draft: done at
  once); cancel / reset on `paymentSlot`; errors through `ODOO_CART_ERROR_ACTIONS` then v1.1's; `order_open` pulls the
  named order and, when ECMS voided it, queues its `cancel_order`; customer / product not found re-queue the upserts;
  definitive refusals → the order `failed` + `billing_invoice_failed` (details `order: true`).
- **Doorbell / callback / poll:** `data` with `ecms_invoice_ref` and/or `ecms_order_ref`; an order ref — or an
  invoice ref that is an order's `invoice_ref` — queues one coalesced `pull_order` (`billing_events.order_ref`); list_events
  items carry `ecms_order_ref`; `pullWatched()` pulls live orders whose payment started in the last 2 h (every 60 s) and
  pending ones with a reference (every 5 min).
- **Env switch:** live orders of the old environment cancelled locally (`env_switch`, `env_switch_cancel` events,
  `cancelledOrders` in the result and the alert when > 0). **Kill switch:** no offer (`billing_disabled`), no
  create_order sent, `pay/*` → 503; polls, resets, cancels and pulls go on.
- **Odoo client / service:** the v1.2 zod schemas (lenient where Odoo may grow: unknown methods / errors read safely),
  `client.cart(callname, data)`, per-call timeouts (`callTimeoutsMs`; init 90 s, reset / cancel 75 s, poll 30 s), error
  envelopes keep `data` as short scalars only (`outcome.data`); `OdooService.paymentSlot()` (4); the v1.2 calls in
  `billing_calls`; `get_config.cart` in `cachedConfig()`.
- **Also:** `issuer.issue()` refuses (`exists`) while an order is live or non-void for the period (no order in invoice
  mode: unchanged); `ops.ts` `enqueueOrderPull()`, `NewOp.orderId`; `apply.ts` `recordEvent({orderRef})`,
  `mirrorPayments(…, orderId)`; `platform/ops-alerts.ts` + `billing_card_abuse`.
- **Specs:** `test/billing-saas/orders/{order-harness.ts, money-flow-orders.int.spec.ts (11), faults-orders.int.spec.ts
  (13)}`, `test/billing-saas/property/orders-model.int.spec.ts` (P1–P4 after every step; seeds 20261020 and 77 × 120
  steps by default, stressed with 6 seeds × 250), `test/billing-saas/harness.ts` takes `beforeListen`.

### B2 — the payment endpoints and the PCI hardening (as built)

- **`CenterOrdersController`** (`API.saas.subscriptionOrders.*`; owner only, @BillingAccess, throttles of §B.4) over
  **`OrderPaymentService`**: `create` (cart mode or 409 `cart_mode_off`; the center's cart blocks; the same period's
  live order reused, another period voids an initial / reactivation order with `plan_change` — a renewal answers
  `checkout_blocked order_open`; offer + create_order run now (25 s) → `SaasOrderView`, 503 `billing_unavailable` when
  Odoo could not answer in time), `view`, `savedCards`, `pay` (card, saved card + CVV, Pay at Fawry, wallet R2P / QR,
  myFawry → `SaasPayStep`), `poll` (poll_payment + apply, ≥ 10 s apart unless `?display=1` or a stale starting attempt),
  `reset` (reset_payment op run now), `deleteSavedCard` (P2). A 3DS URL is answered only on an `isFawryRedirectUrl` host
  (`allowLocal` outside production), QRs only as `data:image/…`, deep links only `myfawry://` / `fawry://` — else
  `checking`. Odoo's `invalid_card {field}` → `card_number` / `card_expiry` / `card_cvv` / `wallet_phone`;
  `payment_declined {reason}` → 402 with the reason; `order_paid` / `order_closed` / `payment_in_progress` → a pull, then
  `paid` or a 409; `request_in_progress` and transport failures (after one same-key retry of a dropped connection) →
  `checking`; the rest → 503.
- **`card-input.ts`**, **`pci.ts`**, `core/http/app-setup.ts`: docs/PCI.md §3 controls 1–6 (the card AND wallet routes'
  own parser; no-store on `/api/subscription/(orders|saved-cards)*`).
- **Center billing view:** `mode` (`billing.mode`), `openOrder` (the live order, `offered_at` when shown and usable),
  `cart {available, blockedBy, methods}` (the checkout's blocks, then `invoice_open` / `order_open`; methods =
  `get_config.cart.methods`); invoice mode answers `'invoice'`, null, null. `CenterBillingService.cartContext()`. The
  invoice checkout answers `checkout_blocked {mode: 'cart'}` in cart mode.
- **Readiness:** `cart_api` (`get_config.cart.available`) and `cart_methods` (≥ 1 in `cart.methods`) — required in cart
  mode; `portal_payment` then informative. In invoice mode `ready` is computed exactly as before.
- **Specs:** `test/billing-saas/pci/card-data.int.spec.ts` (6; docs/PCI.md §5); the route inventory / surfaces
  snapshots (+10 routes, access `billing`); `test/whatsapp/qa/zero-change.int.spec.ts` allows the new owner-only GET routes.

### Seams and notes for the other work packages

- **B3 (lifecycle):** offer renewals / reactivations with `SAAS_ORDER_ISSUER.offer({kind: 'renewal', …})` in cart mode
  (a local draft; the owner's checkout sends it), void with `.void(orderId, reason, actor, tx)` (`lock`, `owner`,
  `plan_change`; `payment_pending` → retry later); RESTRICT_OK reads `orderPaymentInProgress(row)` and
  `billing_orders.offered_at` (set when the owner is shown the order: `view` / `create` / the center page);
  `forgetUnusableOffers` should also clear `billing_orders.offered_at`; `onInvoicePaid` facts carry `orderId` /
  `orderRef` (the mirror invoice dedupes on `invoiceId` as before); `onInvoiceVoided` gets `invoiceId: null` + `orderId`
  for an order (`reason` may be `mode_switch` / `expired`). Offer events: `subscription_events` `note` with reason
  `order_offered` (details `{orderId, number, kind, …}`) and `payment_started` (`{method, n}`) — B3 may prefer its own
  kinds; reminders `renewal_due` use `notif.k.subscription.renewal_due` (`orderNo, amount, dueDate`).
- **B4 (console, mode switch):** cart → invoice = `SaasOrderIssuer.void(id, 'mode_switch')` per live order (drafts
  locally, the rest through Odoo, Fawry first); invoice → cart = `SaasInvoiceIssuer.void(id, 'mode_switch')` per open
  invoice (`mode_switch` is a valid invoice cancel reason since 0012); gate it on readiness `cart_api` + `cart_methods`.
  **A `billing` PUT without `mode` stores `invoice` (the zod default)**: billing-rule must treat a missing mode as «keep»
  (the console's billing section now sends the loaded value back). The order detail = `billing_orders` + ops
  (`order_id`) + events (`order_ref`) + the mirror (`invoice_id`); «apply-late-payment» starts from a `paid_after_void`
  order whose mirror exists (state paid, reconcile mismatch) — not built here. `billing_card_abuse` alerts (subject
  `tenant:<id>`).
- **W1 (pages):** the routes and DTOs of C0; the result page is `/admin/subscription/result/<ref>` (Odoo's return
  target); `SaasPayStep.checking` → poll; `?display=1` for the wallet-QR / myFawry pages after a reload; the fake's 3DS
  buttons `data-testid` `fawry-3ds-approve` / `fawry-3ds-decline`; 409 `payment_in_progress` while an attempt is live (a
  `done` one included: «paid, booking pending»).
- **Open questions:** (1) the init timeout leaves an attempt `starting` for 2 minutes before a new one may start — the
  result page settles it sooner when Odoo shows it; (2) `subscription.renewal_due` is declared but sent by B3 only;
  (3) a center's checkout in cart mode while an invoice-mode invoice is still open answers `invoice_open` until the mode
  switch voids it; (4) `delete_saved_card` is synchronous (no op): a lost answer is retried by the owner (same key).

## Cart payments — B3/B4/W2 (`cart-life`, from `cart-api` e531873, B2's final b29f6e8 merged)

Source of truth: `docs/CART-PAYMENTS-PLAN.md` §B.5–§B.7 and §E rows B3 / B4 / W2; built on C0 / B1 / B2 above.
`billing.mode = invoice` (the default) behaves exactly as before: every invoice-mode suite passes unchanged, and a
deployment with no order anywhere reads the same rows, sends the same reminders and draws the same figures.

### B3 — the lifecycle in cart mode (as built)

- **`lifecycle.ts`:** `OfferFacts {kind, state, reconcileStatus, offerable, offeredAt, payStartedAt, attempt}` with
  `invoiceOffer()` / `orderOffer()`; `orderOfferable()` = draft / awaiting_payment / pending and not mismatched;
  **`paymentInProgress()`** for an order = the money in and not booked (`done`), a pending attempt whose reference has
  not expired, or a starting / draft / pending attempt started under 2 h ago (`pay_started_at`) — exactly B1's
  `orderPaymentInProgress()` (a unit spec checks them on 2 000 random orders); the invoice rules and the old
  `InvoiceOfferFacts` shape are unchanged (`paymentInProgress` / `offeredSince` take either).
- **`subscription-billing.ts`:** `OrderIssuerRef` (SAAS_ORDER_ISSUER, lazy like `InvoiceIssuerRef`; registered in
  CommerceModule); `liveOrder()`, **`liveOffer()`** — invoice mode: the live invoice, else a live order (one left while
  its cancel_order runs); cart mode: the live order, else a live invoice (one left while the mode switch voids it).
  `renew()` reads `billing.mode`: cart → `SaasOrderIssuer.offer({kind: 'renewal'})` at T-7 / T-14, a local draft with
  **zero Odoo calls and no op** (`RenewOutcome {kind: 'offered', orderId, …}`, counted as a renewal by the tick).
  Anything of the period start blocks an automatic renewal — invoices AND orders: live, paid, `failed`, or voided by a
  human (`admin`, `odoo`; an order Odoo `expired`); the reissuable voids are `plan_change`, `owner`, `env_switch`,
  `lock`, **`mode_switch`** for both kinds. `renewalCandidates` excludes the same orders. `voidLive()` voids the live
  invoice and / or order of the kinds (`VoidOutcome` names `orderId` for an order: `voids: [{orderId, number, kind,
  result}]` in the event); `voidSweep()` selects subscriptions with a live invoice or order, waits while either has a
  payment in progress, and retries an order the issuer answered `payment_pending` (a live reference) at the next sweep.
  `forgetUnusableOffers()` also clears `billing_orders.offered_at`. Overrides (founding, plan / price, next price,
  forced lock / cancel) and the owner's cancellation go through `voidLive()`.
- **Reminders (`reminder-plan.ts`, `reminders.ts`):** the live offer is an order in cart mode (`ReminderOffer.source:
  'order'`); keys `renewal_due:o<id>`, `payment_due:o<id>:before|due` (the same windows), `reference_issued:o<id>:<expiry>`
  (a Pay-at-Fawry attempt only). **All three renewal reminders of an order are of the kind `subscription.renewal_due`**
  (params `orderNo, amount, dueDate`): no invoice exists before the payment and `payment_due`'s text says «فاتورة رقم».
  A delivered one offers the order (`offer: 'order'`, `details.orderId`) and writes **`billing_orders.offered_at`**
  (still live and payable). The candidates include subscriptions with a live order. WhatsApp: template
  `subscription_renewal_due` (params `center, order_no, amount, due_date`) — owner item 5 of the plan.
- **Sink / subscriptions:** `applyPaid()` still dedupes on `invoiceId` (the mirror), `orderId` in the `paid` /
  `period_extended` details; `invoiceVoided()` takes `invoiceId: null` + `orderId`; a renewal voided by `mode_switch` is
  re-offered after the commit (`kicks.renew`) like `plan_change` / `owner`.
- **Specs:** `test/billing-saas/lifecycle/{lifecycle-cart (12), lifecycle-days-cart (4: 54 ticks, a restart),
  money-flow-sink-cart (2: HTTP, signed duplicated / reordered callbacks)}.int.spec.ts`, `test/commerce/lifecycle-cart.spec.ts`
  (6). Grace, read-only and lock dates exactly as DEFAULT_LIFECYCLE; A's renewal order never reaches Odoo, even voided.

### B4 — console, reports, metrics, the mode switch (as built)

- **Shared (`saas-orders-admin.ts`, new):** `SaasOrderAdminDto` / `SaasOrderAdminDetail` (the order, `attempts` —
  `SaasOrderAttemptEventDto` from billing_events, fixed codes only —, the mirror invoice, payments, events, ops,
  `lateApplyBlockedBy`), `SAAS_ADMIN_ORDER_ACTIONS`, `SaasAdminOrderActionRequest/Response`, `SaasAdminIssueResponse`
  (+ `isOrderIssueResponse`), `SAAS_LATE_APPLY_BLOCKS`, `SAAS_ORDER_RECONCILE_FINDINGS`, `SAAS_MODE_SWITCH_ERROR`
  (`mode_switch_refused`) + `SAAS_MODE_SWITCH_REFUSALS` (`cart_not_ready`, `reference_live`, `attempt_live`),
  `SaasModeSwitchSummary`. **`saas-billing.ts` (seam):** `SaasAgingRow` / `SaasReconcileItem` gain `source: 'invoice' |
  'order'` and `orderId`, `invoiceId` nullable, an order finding / state allowed; `SaasInvoiceAdminDto.orderId /
  orderNumber`. **Registry (seam):** `saas-invoice.orderId` (many2one saas-order: the invoices list's order tag) — the
  only registry change (the registry is in the initial bundle).
- **`console-orders.service.ts` (new) + the controller:** `GET /api/platform/billing/orders/:id` (`saas-order:read`;
  never card data — a spec greps the answer) and `POST …/orders/:id/{resync, cancel, reset-payment, apply-late-payment}`
  (`saas-invoice:manage`, a reason, audited in platform_audit `billing.order.<action>`, the subscription's timeline
  `admin_override {action: 'order.<action>'}` and billing_events): resync = dead ops requeued + a pull; cancel =
  `SaasOrderIssuer.void(…, 'admin')` (paid / void → 409 order_state_conflict, a live reference → 409
  payment_in_progress); reset-payment = the n-th `reset_payment` op run now (no attempt → 409 `{why: 'no_attempt'}`);
  **apply-late-payment** = a `paid_after_void` order whose mirror covers `expected_gross` → `paid`, reconcile `fixed`
  (order and mirror), the sink in the same transaction (dedupe on the mirror); refused (`order_state_conflict {why}`)
  while a sibling order of the same period start is paid / live or an invoice-mode invoice of it is paid / open, for a
  founding center, or without its mirror. **`issue`** in cart mode = `issueOrder()`: an initial / reactivation / manual
  ORDER through `offer()` (the same refusals; `exists` → `checkout_blocked {blockedBy: order_open | invoice_open}`)
  and its create_order run now; invoice mode unchanged. A mirror invoice refuses refresh-link / cancel-reference
  (`invoice_state_conflict {why: 'order_mirror'}`); its admin DTO names its order (`dto.ts invoiceAdminDto(…, order)`).
- **Reports:** revenue unchanged (the mirror is invoiced on the payment day, its payment collected); **aging** in cart
  mode adds the live orders with `due_date < asOf` (amount `expected_gross`), rows tagged; invoice mode lists invoices
  only (tagged `invoice`). **Reconciliation** lists the order findings (`billing_events.order_ref` → `billing_orders`,
  tagged `order`) and leaves them out of the invoice rows (never twice). **Outstanding** (`metrics.service.ts`
  billingDay / billingKpis, the dashboard) = the open invoices' residual + Σ `expected_gross` of live orders (draft,
  awaiting_payment, pending); the dashboard shows the figures once an invoice or an order exists.
- **`billing/mode-switch.ts` (new), run by the `billing` settings PUT** (`billing-rule.ts registerBillingModeSwitch`;
  without it a mode change → 503, fail closed): `precheck()` before the transaction — invoice → cart needs readiness
  `cart_api` + `cart_methods` (BillingReadinessService) and no live Pay-at-Fawry reference on an open invoice; cart →
  invoice: no live attempt (the lifecycle's rule, or `starting`) unless **`force`**. `apply()` inside the settings
  transaction re-checks under the locks: invoice → cart voids every pending / open invoice with `mode_switch`
  (`SaasInvoiceIssuer.void`: never sent → local; else cancel_invoice); cart → invoice voids every live order with
  `mode_switch` (`SaasOrderIssuer.void`: a draft locally, else cancel_order — Fawry first, a paid answer applied), and
  with `force` queues the same `cancel_order-<ref>-1` op for an order whose issuer answered `payment_pending` (a seam
  of B4's own: the issuer refuses a live reference). Audited `billing.mode_switch` (the summary) + a billing event.
  The PUT body of `billing` takes `force?: boolean`. **A `billing` PUT without `mode` keeps the stored mode**
  (`billingModeGiven()`: the zod default would otherwise switch a cart deployment back to invoice).
- **Specs:** `test/billing-saas/orders/{console-orders (6), reports-cart (4), mode-switch (5)}.int.spec.ts`; the route
  snapshots (+5 console routes).

### W2 — the console (as built)

- **Orders:** «الطلبات» in the billing area's own menu (`BILLING_NAV`), `/billing/orders` = the engine list of
  `saas-order` (its registry filters + field filters on state, method, environment), `/m/saas-order/:id` =
  `OrderDetailPage` (FORM_OVERRIDES; the order, the current attempt and the attempts timeline, the Odoo mirror and
  «فتح في Odoo», the mirror invoice, payments, events, ops; the actions behind `OrderActionDialog` with a required reason,
  disabled with the reason — `billing-view.ts orderActions()`, the late payment's from `lateApplyBlockedBy`).
- **Billing lists:** the invoices list's «الطلب» column (the order tag); a mirror invoice links its order and offers no
  refresh-link / cancel-reference; aging and reconciliation rows tagged «فاتورة» / «طلب» and linked to their own
  detail (order findings in their own words); the center panel lists the center's orders; «إصدار فاتورة» answers an
  order in cart mode.
- **Settings › الفوترة «طريقة دفع المراكز»** (`billing-mode.switch.ts`, embedded in `billing.section.ts`): the mode in
  words, the cart readiness (`cart_api`, `cart_methods`, for `integrations:test`), a confirmed switch, refusals in
  Arabic (with the readiness items or the count), and the forced cart → invoice behind a second confirmation; locked
  while the section has unsaved edits.
- **Texts:** platform i18n ar / en (Egyptian MSA); unit specs check every new key. **Bundle:** initial 993.10 kB against
  992.92 kB at the base — the one registry field; every new page is lazy.
- **e2e:** `e2e/admin-orders.spec.ts` on `e2e/helpers/billing-stack.sh up --cart` (chromium project — the front door
  has no fake Odoo, so the door variant was not feasible); `e2e/subscription-billing.spec.ts` (invoice mode) green.

### Seams in other work packages' files (minimal)

- `commerce/commerce.module.ts` (OrderIssuerRef provider), `commerce/billing/billing.module.ts` (ConsoleOrdersService,
  ModeSwitch), `commerce/billing/dto.ts` (`invoiceAdminDto`'s optional order), `packages/shared/src/{saas-billing.ts,
  index.ts, registry/platform.ts}` (above), `apps/web/src/app/features/{admin/admin.routes.ts (the orders route),
  views.ts (FORM_OVERRIDES['saas-order']), admin/settings/billing.section.ts (the switch embedded)}`,
  `apps/api/test/auth/route-{inventory,surfaces}.snap.txt` (regenerated). Nothing of B2's files was edited.

### Open questions

1. `odooBillingReady()` (C0 / B1) still requires Odoo's portal payment in cart mode: a cart deployment whose Odoo has
   portal payment off reads `billing_not_ready` (no checkout, no restriction). Readiness already makes it informative.
2. The renewal reminders' WhatsApp template `subscription_renewal_due` must exist in Odoo (else in-app only, as today).
3. apply-late-payment marks the order paid even when the sink finds no new day (`no_extension`: recorded and
   `billing_refund_manual` raised) — a human then refunds.
4. The console's main menu (core/layout/menu.ts) has no «الطلبات» entry: the orders are reached from the billing area.
5. Aging lists orders strictly past their due date (so no order in «لم تستحق بعد»), while outstanding counts every live
   order, drafts included (a T-7 renewal draft is owed money in both modes).
6. `issue` in cart mode also accepts `initial` (founding → paid), not only manual / reactivation.

### Gates (`cart-life`)

- Typechecks: shared, api (with specs), web app — clean; the web spec tsconfig keeps its 80 pre-existing errors.
- Full vitest (`--maxWorkers=4`): 479 files passed, 2 skipped; 5 014 tests passed, 87 skipped, **0 failed** (the four
  tenant test DBs must be distinct, like the defaults a4 / a3 / a1 / authz: one name shared by them makes
  `import/users-settings` meet another family's owners). The invoice-mode lifecycle suites pass unchanged.
- Production `ng build`: initial 993.10 kB (239.66 kB transferred) against 992.92 kB at b29f6e8 — the registry's
  `saas-invoice.orderId`; the new pages are lazy chunks.
- e2e (billing stack, chromium): `admin-orders.spec.ts` 1/1 in cart mode; `subscription-billing.spec.ts` 1/1 in invoice
  mode.

## Cart payments — W1 (`cart-web`, the center's payment pages; from `cart-api` d685d61)

Owner: W1 of `docs/CART-PAYMENTS-PLAN.md` §E — `apps/web/src/app/features/subscription/**` (new `cart/*`,
`open-order.card.ts`, `subscription.routes.ts`), `app.routes.ts` (the two `subscription` routes only),
`core/layout/subscription-banner.ts`, `public/i18n/subscription/{ar,en}.json`, `public/img/pay/*.svg`,
`e2e/subscription-cart.spec.ts`. Built against the C0 DTOs; the HTTP layer is mocked in the unit specs.

### Routes and pages
- **`SUBSCRIPTION_ROUTES`** (`features/subscription/subscription.routes.ts`) is lazy-loaded under `subscription` in BOTH
  the PaywallShell block and the full Shell (`canMatch: [centerHostOnly]`), so a `billing_only` center pays from the
  paywall; the router is base-relative, so `/admin/subscription/…` (the API's `return_url`) works too. Each page is its
  own lazy chunk; the **initial bundle is unchanged** (992.92 kB raw / 239.62 kB transfer before and after).
  - `''` — the subscription page; `checkout/:ref` — `cart/checkout.page.ts`; `pay/:ref/card` · `/reference` · `/wallet` ·
    `/myfawry` — `cart/pay-*.page.ts`; `result/:ref` — `cart/result.page.ts`; `**` → `''`.
- **Subscription page, cart mode** (`SaasCenterBillingView.mode === 'cart'`): the checkout card's CTA becomes
  «الاستمرار إلى الدفع» (`TID.subscription.cart.continue`: saves the details when the form is open, `POST orders`, then the
  method list — never Odoo's page); `billingPanel()` gains **`order`** (`liveOrder(b)`: draft / awaiting_payment /
  pending, before the open invoice and before «active renews by itself»); `checkoutOffer(b)` reads `b.cart` in cart mode
  (`blockedBy` cast to `SaasCheckoutBlock`), `b.checkout` otherwise; the status lines that speak of an invoice before the
  payment have cart variants (`CART_NOTES`: `notes.trialOrder`, `trialEndedOrder`, `activeCart`, `pastDueCart`,
  `pastDueNoDateCart`, `renewalOrder`). **Invoice mode is byte-for-byte the old behaviour** (its specs unchanged).
- **`open-order.card.ts`**: «لديك عملية دفع قيد الانتظار» (live attempt; a Pay-at-Fawry reference shown grouped with copy
  and «صالح حتى») or «طلب اشتراك المركز» / «تجديد اشتراك المركز»; «متابعة» → `resumeTarget(order)` (method list, the live
  attempt's page, `pay/:ref/card?token=` for `needs_cvv`, the result page); «تغيير طريقة الدفع» (asks first when an attempt
  is live, `POST reset`, then the method list); before any payment «تغيير دورة الدفع إلى …» (an initial / reactivation
  order, both periods offered): the checkout card for the other period with a confirm — B2's `create()` voids the order
  (`plan_change`) and creates the new one.
- **Banner** «الدفع الآن»: a button that GETs the billing view on click and goes to `resumeTarget(openOrder)` in cart mode,
  else `/subscription` (invoice mode: the same destination as before, after one GET). The banner steps aside on every
  `/subscription/*` page (`isSubscriptionPage`).
- **Checkout** (`TID.subscription.cart.checkout`): the frame (`cart-frame.ts`: «رجوع», the title, the amount VAT included,
  the order number and period, «البيئة التجريبية»), the methods Odoo offers as `TuiBlock` radios in `SAAS_CART_METHODS`
  order with self-hosted logos (`public/img/pay/{visa,mastercard,meeza,amex,fawry,myfawry,wallet,card}.svg`, drawn
  simply, no external fetch) and one line each, «متابعة» → the method's page. Nothing is sent from this page. A live
  attempt shows «متابعة» / «البدء من جديد» instead.
- **Card** (`TID.subscription.cart.cardPage`): saved cards (`GET saved-cards`, the first preselected; `?token=` / the
  attempt's `tokenId` for `needs_cvv` with «تم التحقق من بطاقتك وحفظها…») with the CVV only, «استخدام بطاقة جديدة»; a new
  card: own `tui-textfield` inputs (`dir=ltr`, `inputmode=numeric`, `autocomplete` cc-number / cc-exp / cc-csc / cc-name,
  `spellcheck=false`, no `name`, never `type=password`), the number in groups of four (Amex 4-6-5) with its brand,
  Luhn, MM/YY (an autofilled «09/2028» too), inline errors after leaving a field (`role=alert`, `aria-describedby`), a
  live preview that never shows the CVV, «تُحفظ البطاقة بأمان لدى فوري لاستخدامها لاحقًا», «دفع 1,140 ج.م».
  `redirect_3ds` → `threeDsUrl()` (the shared `isFawryRedirectUrl` + the browser's URL parser; the fake's 127.0.0.1 page
  only while the app itself runs on a loopback host) → `document.location.assign`; `paid` / `checking` / anything else
  → the result page. A live card attempt: «عملية دفع بالبطاقة قيد التحقق» + «تحديث الحالة» + «إلغاء المحاولة والبدء من
  جديد», polling.
- **Reference**: «إصدار الرقم المرجعي» (a button: no POST on page load), the number large, LTR, grouped
  (`groupReference`), «نسخ», «صالح حتى» + «الوقت المتبقي: h:mm» (warning under 2 h), the three steps, «يمكنك إغلاق هذه
  الصفحة…», «تم», «تحديث حالة الدفع», «البدء من جديد» (confirm: a reference already paid must not be cancelled); polled every
  30 s until it expires; an expired one → «إصدار رقم مرجعي جديد».
- **Wallet**: `TuiSegmented` R2P (default on a phone: `(max-width: 599.98px), (pointer: coarse)`) / QR (default on a
  computer); «رقم المحفظة» → `normalizeEgMobile` → sent as `01XXXXXXXXX`; the QR only as a base64 `data:image/…` URI
  (`qrImageSrc`); back on the page with a live attempt the display is asked for again (`POST …/poll?display=1`).
- **myFawry**: «الدفع عبر myFawry» (`TID.subscription.cart.pay`), then the deep link (`MYFAWRY_DEEP_LINK_RE` only,
  opened with `location.assign`; a phone opens it by itself) and the QR (Odoo's `data:` image, else drawn with `lean-qr`
  from the deep link), the reference.
- **Result** (`return_url`): `POST poll` at once (falls back to `GET`), then `orderOutcome()`: paid → the subscription
  reloaded + `SubscriptionActions.settle()` (the boot again, a lifted lock leaves the paywall for `/`, «الدخول إلى المركز»
  when it does not), the invoice PDF once mirrored (polled 2 min); pending → «جارٍ تأكيد الدفع…» polling (a live
  reference / wallet / myFawry attempt goes back to its own page); `needs_cvv` → the card page `?token=`; failed → the
  reason (`cart.reasons.<OdooPaymentAttemptError>`), «إعادة المحاولة» / «اختيار طريقة دفع أخرى»; closed → back.
- **Polling** (`cart/order-poller.ts`, pure): 5 s for 2 min, 10 s to 10 min, 30 s to 30 min, then manual («تحديث
  الحالة» restarts it); the reference every 30 s until it expires; one poll at a time; paused while the tab is hidden,
  one poll at once when it comes back.
- **Refusals** (`cartErrorText`): every `SAAS_PAY_ERRORS` code plus `invalid_card {field}`, `payment_declined {reason}`,
  `order_paid` / `paid_not_*` (→ the result page), `checkout_blocked {blockedBy}`, the network and the throttle, in the
  page's own words (never the server's text); the card / wallet field errors go under their field and replace the toast.

### PCI in the browser (docs/PCI.md §3 row 8)
- The card lives ONLY in `CartPayCardPage`'s signals (`number`, `expiry`, `cvv`, `holder`) — never a store, the router
  (no navigation `state`), storage, Transloco params or analytics; the wallet number only in `CartPayWalletPage.phone`.
- Cleared on **every submit** (before the request is answered, whatever the answer — a declined owner types the card
  again), on destroy and on `pagehide` (the signals and the input elements themselves).
- The `<form>` has no `action` / `method` and prevents the submit itself; the inputs carry no `name`.
- The card is sent only by `CartApi.payCard` → `POST …/pay/card`; `cart/*` has no `console.*`, no storage, no beacon.
- `cart/cart-pci.spec.ts` checks all of it statically and drives the page (values gone before the answer, on a refusal,
  on pagehide, on destroy; a saved card sends `{tokenId, cvv}` only; an off-list 3DS host is never opened).

### Decisions beyond the plan
1. Reference / wallet / myFawry start with an explicit button (no `pay/*` POST when a page opens).
2. `OrderSession.failed(e, {inline})`: a page that shows the message under a field / above the form gets no toast.
3. `SubscriptionActions.settle(sub)` is the shared paid flow (the invoice return page's `paid()` now calls it).
4. `SaasCenterBillingView.cart.blockedBy` is read as a `SaasCheckoutBlock` (typed `string` in C0).

### For the lead / the backend
- `CenterSubscriptionView` has no billing mode, so the shell banner (which never loads the billing view) keeps the
  invoice wording («لم تُسدَّد فاتورة تجديد اشتراك المركز بعد») in cart mode too. A `billingModeCart?: boolean` (or `mode`)
  on that view would let it say «لم يُسدَّد التجديد بعد».
- testids.ts (C0): the `needs_cvv` notice uses the literal `cart-needs-cvv` and the myFawry start button reuses
  `TID.subscription.cart.pay`; `TID.subscription.cart.needsCvv` / `myfawryStart` would be cleaner.

### Gates (W1, 2026-10-20)
- **Typecheck:** the SPA (`tsc -p apps/web/tsconfig.app.json`) clean; the e2e (`e2e/tsconfig.json`) clean for the new
  spec; `tsconfig.spec.json` 81 errors vs 80 before (the new specs' `node:fs` import: the known missing node types).
- **Unit specs:** web — 145 files, 1600 passed, 2 skipped, **0 failed** (new: `cart/{card-input,fawry-urls,order-poller,
  cart.view,cart-pci}.spec.ts`, cart cases in `billing.view.spec.ts`, `billing.store.spec.ts`, `subscription.view.spec.ts`);
  `scripts/test` + `packages/shared` 41 files, 695 passed (the Arabic lint included).
- **Production build** (`npm run build -w @ecms/web`): initial total **992.92 kB raw / 239.62 kB transfer — unchanged**
  from the base; the cart pages are lazy chunks (pay-card 25.6 kB, pay-reference 15.6 kB, pay-wallet 14.7 kB,
  pay-myfawry 11.9 kB, result 10.8 kB, checkout 10.0 kB, subscription-routes 0.8 kB; subscription-page 89.8 → 71.9 kB).
- **e2e** (`cart-web` with `cart-api` merged — f9d920f, then b29f6e8 (docs only); billing stack on 3392 / 4392 / 3492,
  a fresh platform DB `ecms_platform_cw_cart`): `e2e/subscription-cart.spec.ts` **passed 2/2** on the branch (and 3/3 on
  a scratch merge before; ~1–1.5 min each; the PCI scan of the API log + the platform and six center databases: 0 hits);
  `e2e/subscription-billing.spec.ts` (invoice mode) **passed**. Two notes for whoever runs them: (1) the shared `signIn`
  helper can fail with «Response body is not available for a response that was navigated away from» (it reads the login
  answer's body after the app loaded another document — a pre-existing race; the cart spec signs in without reading
  it); (2) **reuse the platform DB only with the same fake Odoo process**: a restarted fake numbers its orders / moves
  from 1 again, and `billing_orders_odoo_uq` / the invoice twin then refuse the apply («Failed query» in the worker,
  503 on create / checkout) — `billing-stack.sh up --fresh` after a fake restart.
- **Visual QA:** every page at 1440 and 390 px, Arabic and English (mocked cart endpoints over the real stack), dark
  mode against the real API: no horizontal scroll, 0 console errors (a declined card's 402 aside).
- **axe-core 4.14 (WCAG 2.0–2.2 A/AA)** on the subscription page (cart mode, then with the open order), the checkout,
  the card form, the wallet and the reference pages against the real API: **0 violations**, after linking the
  «بيانات الفاتورة» labels to their inputs (`for` / `id`: axe reported «label» critical on the embedded details form).

## Cart payments — integration QA (`cart-int`, the merges, the fixes, the gates, the money and PCI reviews; from int 477b0bc)

`cart-life` (a29f647) then `cart-web` (24c9382) merged `--no-ff` into `cart-int` (from int 477b0bc; both already held
`cart-api` b29f6e8), the lead's known items fixed, an adversarial money review and a PCI review with their fixes, every
gate on the final HEAD. Odoo `ecms-cart` 7e18c1b read only. Ports: API 3394, `ng serve` 4394, fake Odoo 3494 (billing
stack) / ecms-site 3494 + fake Odoo 3594 (door stack), door 4494. Throw-away DBs `ecms_platform_ci*`, `ecms_t_ci_*`,
all dropped at the end.

### The merges
- **cart-life:** clean.
- **cart-web:** one conflict, `docs/CONTRACTS.md` — both branches appended a section after «C0/T1/B1/B2»: kept both
  (B3/B4/W2, then W1; byte-identical to each branch's own text). No other file was changed by both. No snapshot needed
  re-recording.

### The known items (fixed)
1. **Go-live blocker — the billing gate is mode-aware** (3686a95): `odooBillingReady(p, mode)` — invoice:
   `portalPaymentEnabled` (as before); cart: `get_config.cart` available with ≥ 1 method; D4 in both. Every ping records
   both checklists in `billing_cursor` (`last_ping_ok` invoice, as before; **`last_ping_cart_ok`**, added to the
   unreleased 0012 with its lock, snapshot and spec); `pingState` / `pingReady` / `billingReady` read the current mode's
   — the checkout's `billing_not_ready` (center-billing context → the invoice checkout and the cart's blocks), RESTRICT_OK
   (`LifecycleService.context`), the reminders / renewal offers (`checkoutPossible`), the worker's probe. `get_config`
   is read fresh by a cart-mode ping and by `ping({withCart})` (the readiness page, which B4's invoice → cart switch runs
   first), never by an invoice-mode ping (the invoice suites count Odoo calls). `ping().billingReady` = the current
   mode's; `cartReady` + `cart` facts on the result (optional: old audit rows); the CLI prints both modes; the env switch
   resets both columns. Spec `orders/readiness-modes` (3) + the shared spec's cart cases.
2. **W1's requests:** `CenterSubscriptionView.mode` + `cartOrder {number, amountGross, dueDate}` (4f430b6): the shell
   banner words an unpaid renewal in cart mode as «لم يُسدَّد تجديد اشتراك المركز بعد: الطلب ORD-… بمبلغ …»
   (`pastDueOrderUntil`; `pastDueCartUntil` without a live order), never «فاتورة»; `SaasCartView.blockedBy:
   SaasCheckoutBlock` (e22ae2a); `TID.subscription.cart.needsCvv` / `myfawryStart`, used by the pages and the e2e
   (41edd1e).
3. **«طلبات الاشتراكات»** in the console's main menu (ee7db01): after the invoices, `saas-order:read` (the route's own
   guard) on top of the section's `saas-invoice:read`; e2e `admin-console`'s menu lists gain `billing-orders`.
4. **Aging vs outstanding** documented together (docs/BILLING.md §10.4): aging = invoices in every bucket + live orders
   strictly past due; outstanding = every live order (a T-7 draft included); Σ aging ≤ outstanding by design.

### The money review (ECMS ↔ Odoo; the Odoo code read on `ecms-cart`)
Fixed (spec `orders/money-review`, 7; each fix's case failed before it):
- **M1 — a late-landing attempt hidden** (25ae79f): ECMS settled attempt n locally as never landed (stale `starting`),
  started n+1; n's request reached Odoo late (Odoo's phase 1 commits the draft tx), so Odoo refused n+1 with
  `409 payment_in_progress` (its `_ecms_live_tx()`); `mergeAttempt` kept ECMS's errored n+1 over Odoo's live n — no
  reference shown, every new start refused. Now Odoo's current attempt wins once ECMS's newer one ended without Odoo
  (draft / pending / done); a fresh `starting` one still stays.
- **M2 — stale snapshots** (25ae79f): the owner's `poll_payment` answer and the doorbell's pull wait for the same order
  lock, so the answer given first may be applied last: a pending snapshot applied after the paid one raised a false
  critical `ecms_paid_odoo_unpaid` (and rewrote `odoo_state` / the attempt with old data); likewise after a cancel
  (`odoo_open_ecms_void`). A NON-final Odoo state against an ECMS final state set in the last 2 min (`STALE_SNAPSHOT_MS`)
  is now ignored (`stale`, pulled again); past the window — and in the nightly run — a regression is still alerted.
- **M3 — paid after Odoo's own cancel was applied** (25ae79f): Odoo marks `paid_after_cancel` when money lands on an
  order IT cancelled / expired (the accountant's «إلغاء الطلب», the expiry cron); ECMS keyed only on its own state, so an
  order ECMS still held live (its doorbell lost) was applied. v1.2 §16.2 says never: now voided (`odoo`), mirrored,
  `paid_after_void`, alerted — «تطبيق دفعة متأخرة» for a human.
- **M4 — a draft's void under a claimed create** (e71ce21): the worker claims ops without the order lock; the void set
  a just-claimed `create_order` failed and cancelled the order locally while the create reached Odoo (an orphan open
  order). The withdrawal is now conditional (still pending, 0 attempts); otherwise `cancel_order` after the create.
- **Untested → tested:** the per-tenant card limits (0e7b818): 5 declines / 10 card attempts within the hour → 429
  `too_many_attempts` before any Odoo call, `billing_card_abuse tenant:<id>`, other methods allowed, free again after
  the hour.

Checked, not real (with the reason):
- **A lost `create_order` answer / in-doubt retries:** the outbox resends the same key; Odoo's `_with_idempotency`
  replays the stored outcome with the order as it is now (`faults-orders` covers drop / timeout / applied).
- **A lost `init_payment` answer:** never resent with another key while it may run — `checking`, the attempt
  `starting`; after 120 s a pull settles it (adopted, or never landed → a new key); Odoo's replay rebuilds from the tx
  (draft → asks Fawry; 9938 → cancelled). Odoo refuses a second live tx (`payment_in_progress`) and a second charge of a
  paid or done-unbooked order (`order_paid`): one order is paid at most once by ECMS's own starts.
- **A cancel / reset racing a payment:** Odoo polls Fawry first (forced), answers `paid_not_cancelled` /
  `paid_not_reset` with the paid order, which ECMS applies once; a card attempt cancelled locally that Fawry still
  charges is re-opened by `mf_payment_fawry` on a verified PAID (`_fawry_reopen_for_verified_paid`) and booked — on a
  paid order as an overpayment (`billing_overpaid`).
- **Duplicate / reordered callbacks + poll + return:** one writer under the subscription + order lock; the paid
  UPDATE is state-guarded; the mirror is unique per order; the sink dedupes on the mirror (`money-flow-orders`,
  `money-flow-sink-cart`: duplicated and newest-first callbacks with the result page polling → 1 invoice, 1 sink call,
  1 paid event), plus M2 above.
- **Money in but unbooked:** Odoo keeps the order `pending` with `attempt {done, booked: false}` (token
  `pending:<tx>:done`), refuses new payments; ECMS never applies, never voids (`payment_pending`), pulls every 60 s,
  alerts after 30 min; Odoo's reconcile cron books it (`faults-orders`).
- **A second payment (an old reference paid late):** Odoo links it to the same invoice (overpaid), cancels the other
  live attempts when one is paid (best effort, retried by its cron) and emits a second `order.paid`; ECMS applies
  nothing twice, mirrors the payment, raises `billing_overpaid` (a human refunds).
- **Env / mode / kill switches mid-payment:** kill switch: no new payment, polls / pulls / cancels go on (money in is
  applied); mode switch cart → invoice refused while an attempt is live unless forced (Fawry cancels first, a racing
  payment applied once, `mode-switch`); `ODOO_ENV` change: live orders cancelled locally without Odoo — documented
  («never change ODOO_ENV while an attempt is live», BILLING §10.6).
- **Renewal period boundaries / the same period twice:** `billing_orders_live_period_uq` (one non-void order per
  environment, subscription, period start), `offer()` refuses a period an invoice-mode invoice holds (open or paid),
  apply-late-payment refuses while a sibling of the period is paid / live; the property suite's P1–P4.
- **Amount drift and VAT:** Odoo refuses a create whose tax computes another total (503, nothing stored); ECMS checks
  `price_gross`, untaxed + tax and the invoice total against `expected_gross`, and `booking_error`; 1140 → 1000 + 140,
  999 → 876.32 + 122.68.
- **Mirror invoice numbering:** a fresh `SUB-` number of the invoice's year inside the paid transaction (unique); a
  rolled-back apply leaves a gap in ECMS's own sequence — cosmetic: the legal tax number is Odoo's journal sequence
  (`ECMS/2026/…`).
- **Refunds:** never automatic; a refund in Odoo leaves the order paid, the mirror's next pull refreshes the payment
  state, the nightly invoice reconciliation (mirrors included) reports `ecms_paid_odoo_unpaid`; a human shortens the
  subscription if needed.
- **The Odoo side vs ECMS's expectations** (read on `ecms-cart`): the state tokens (`paid:<n>`, `pending:<tx>`,
  `pending:<tx>:done`, `failed:<tx>`, `cancelled` / `expired`, `:amount_mismatch`) and their events; `booked` = done +
  payment + the order's invoice linked; the error codes of §19.2 / §20 (`payment_declined` reasons only `declined`,
  `card_rejected`, `three_ds_failed`; everything else `502 provider_error`; `invalid_card {field}` incl. `wallet`;
  `409 request_in_progress` for a draft tx) — all handled by `initError` / the worker's `ODOO_CART_ERROR_ACTIONS`.

### The PCI review
Fixed:
- **P1 — the card route by another spelling** (40183b3): Express routes case-insensitively, so `POST …/PAY/CARD`
  reached the card route through the GLOBAL JSON parser — a rawBody copy of the card kept, the parser's own
  `bad_request` instead of the fixed `card_invalid`. `CARD_PATH_RE` / `CART_PATH_RE` are case-insensitive on a path with
  repeated slashes collapsed. Spec `pci/card-path-variants` (2): upper / mixed case + trailing slash on the card and
  wallet routes; a malformed JSON body on another route never logged or echoed.
- **P2 — no core dumps** (cfc4d69): `LimitCORE=0` was named by docs/PCI.md control 7 and missing from the unit; added
  (spec `deploy.spec`); the live unit gets a drop-in in the go-live runbook (OPS §2.8 step 3.3).

Checked, clean: the API logs at every level, the request logger (paths redacted, never bodies), the exception filter
(an unexpected error on the card path → `PaymentPathError`, its class only), validation errors (paths, never values;
a holder with a digit refused), `billing_ops` / `billing_calls` / `billing_events` / `subscription_events` /
`platform_audit` (no input data), `billing_orders.attempt` (allowlisted keys, CHECK on the top level), the browser
(signals cleared on submit / destroy / `pagehide`, no storage, no `console.*`, no form `action`, no input `name`),
`rawBody` (none on the card / wallet routes, every spelling), no Sentry-like tracer exists, the test snapshots (route
lists only), the fake (`[dropped]`, last 4), the e2e `pg_dump` scan (0 hits), the throttles (5/min the card per host +
IP; the per-tenant limits, now specified), the 3DS allowlist (https, `atfawry.com` / `*.atfawry.com` /
`atfawry.fawrystaging.com`, no userinfo / backslash / whitespace / other port, re-parsed by the browser; the fake's
loopback page outside production only), deep links (`myfawry://` / `fawry://` only), QR (base64 `data:image/…`),
`no-store` on every cart answer (errors included, every spelling), the CSP unchanged (`git diff` on deploy/ and the
SPA's index: only the unit file). Odoo: the audit redaction (`billing_log.py`, `init_payment`'s allowlist, masked
redirect / deep link, dropped QR), the request-wide log guard (every logger, literal secrets → `***`, tracebacks
withheld), the ledger (no body, the hash without card / cvv / wallet), `test_pci.py`.

The owner's SAQ-D list: docs/PCI.md §6 (Fawry's approval / attestation; the scope and Cloudflare DNS-only; quarterly
ASV scans; a yearly pentest; payment-page script inventory + change detection (6.4.3 / 11.6.1); MFA and access reviews;
12-month logs; the Odoo host's core dumps and log level; the VPS swap / disk; policies and incident response).

### Accessibility (axe-core 4.14, WCAG 2.0–2.2 A/AA)
`.tmp/cart-qa/cart-axe.qa.ts` on the billing stack: the subscription page, the checkout, the card form (with an inline
error), wallet, myFawry, the reference, the subscription page with the open order and the result page (paid) — Arabic
at 1440 and English at 390 —, and the console's orders list, an order's detail, its action dialog and the settings
(Arabic 1440, English 390): **24 runs; the cart pages 0 violations; the console order pages 0 serious / critical except
one pre-existing engine finding** on the orders list (Taiga's dropdown sets `aria-expanded` / `aria-haspopup` on the
search box's wrapper `div`, `aria-allowed-attr`; the input carries the real combobox; every engine list has it). Fixed on
the way (7e3efc1, 771af9f): the order detail's scrolling tables / lists not focusable, the reason textarea without its
label (order / invoice / issue dialogs), label-in-name on the account menu, the brand / product links and the engine
pager, the facets `role=list` holding the search input, the notification badge's 3.3:1 contrast (Taiga's #ff4d4d →
the brand red, 5.1:1).

### The gates (final HEAD)
All on `0a58721` (the last code commit; the commit adding this section changes docs only).
- **Typechecks** clean: shared, api (specs included), web app, e2e. (`apps/web/tsconfig.spec.json`: 82 errors of the
  known missing-node-types class — W1's 81 + one `node:fs` import of a new banner spec.)
- **Vitest, fresh DBs** (`ecms_platform_ci` migrated; tenant test DBs per variable like the defaults —
  `ECMS_DOMAIN_TEST_DB=ci_a4`, `IMPORT=ci_a3`, `ENGINE=ci_a1`, `AUTHZ=ci_authz`, `REMINDERS=ci_wa`, `OPS_IMPORT=ci_ops`;
  `--maxWorkers=4`, CADDY_BIN, git safe.directory per process): **487 files passed, 2 skipped; 5,161 passed, 20
  skipped, 0 failed** (476 s). The earlier full run on cfc4d69: 5,160 / 20 / 0.
- **The invoice-mode billing suites unchanged:** the 14 files (`billing-http`, `billing-units`, `faults/*` ×4,
  `lifecycle/{lifecycle-days, lifecycle-states, money-flow-sink, wiring}`, `money-flow`, `odoo-events-seam`,
  `property/{money-model, pure.prop}`) untouched since int (`harness.ts` gained only B1's `beforeListen`): **194 / 194**.
- **PCI:** `pci/card-data` **6 / 6**; mutation check — logging init_payment's data in the payment service → the spec
  fails with 6 hits (the PAN, its last 12, the declined and frictionless PANs, the CVV, the wallet phone); reverted.
  `pci/card-path-variants` 2 / 2.
- **Migrations from production's state:** `git archive 3945e0e` (production) built against the same lockfile: on an
  empty DB `migrate --all` → `platform migrated (version 1792242600000)` (12 journal rows), a center `qprod`
  provisioned at its tenant head, `billing_cursor` set to a healthy production ping. Then this branch's `migrate --all`:
  `platform migrated (version 1792486426083)`, row 13 = sha256 of `0012_billing_orders.sql` (`83c0ea80…`),
  `billing_orders` present, `billing_cursor.last_ping_cart_ok` added (NULL; `last_ping_ok` kept true), `tenant qprod
  migrated`, 0 failed; a second run: 13 rows, nothing applied.
- **Production `ng build`:** initial **993.23 kB** (239.69 kB transferred) against 993.10 kB at `cart-life` — the
  banner's cart wording and the shell's a11y text; every cart / console order page stays a lazy chunk.
- **e2e, billing stack** (`billing-stack.sh up --fresh --cart`, ports 3394 / 4394 / 3494): `subscription-cart` **1 / 1**
  (57 s: every method, desktop + 390, AR + EN, the paywall, the console; its PCI scan of the API log and a data-only
  `pg_dump` of the stack's DBs: 0 hits — and no run of 13–19 digits anywhere in the 1,541-line API log),
  `admin-orders` **1 / 1**, then `mode invoice`: `subscription-billing` **1 / 1**.
- **e2e, chromium core on `ng serve`** (the door stack's API without a console host, links on 4394): full, pos,
  kiosk, receipt, marks **5 / 5** (full failed once on the pager's first a11y text — fixed in 0a58721).
- **e2e, the front-door project** (door 4494, `center_site`, the console host): **108 passed, 14 skipped, 0 failed**
  (every spec but `tracking`); then `tracking`, `utm` and the flag-gated parts B of `whatsapp-settings`, `chat`,
  `portal-admin` with their fakes on the worktree's ports (fake-ads on 4394, the fake Meta Graph on 3594;
  `E2E_WA_API=1 E2E_CHAT_API=1 E2E_PORTAL_API=1`): **35 / 35**. Skipped by design: `center-site-seed`, `portal-qa`'s
  iPhone and `whatsapp-qa` (their own configs). The first door run caught `admin-console`'s menu list without
  `billing-orders` (updated) and `tracking` without its fakes.
- **axe:** 24 runs (above): the cart pages 0; the console order pages 0 serious / critical but the pre-existing engine
  search box (2 runs of the orders list).

### Open / remaining
- **No real Odoo + Fawry staging run yet** (`scripts/test/odoo-cart-smoke.mjs` of the plan was never written: it needs
  the owner's staging credentials). The go-live runbook's test-company step (OPS §2.8 step 1.6) is that smoke, by hand,
  one payment per method; the Fawry status codes (9901 / 9946 / 9938 / 10043) to confirm there (`AI_MODULE.md` item 1).
- **The mode switch is global:** in production (`ODOO_ENV=production`) every billable center moves to the cart at once
  (`testTenantIds` limits only a test environment). The QA payments of step 5 run after the switch, with real money.
- **The 2-minute stale window (M2):** a real regression within 2 minutes of a payment is alerted by the next pull past
  the window or the nightly run, not at once.
- **A reference expired at Fawry but still pending in Odoo** until its cron (≤ ~5 min) cancels it: Odoo refuses a new
  attempt (`payment_in_progress`) meanwhile; the page says a payment is being checked.
- **A card attempt cancelled locally** (reset / cancel / forced mode switch) while its 3DS page is still open: if the
  payer completes it, `mf_payment_fawry` re-opens and books it — on an order paid meanwhile by another attempt that is an
  overpayment (`billing_overpaid`, a manual refund).
- **«تطبيق دفعة متأخرة» without a new day** marks the order paid and raises `billing_refund_manual` (cart-life's open
  question 3) — a human refunds.
- **ECMS's `SUB-` numbers** may skip a number when an apply rolls back (cosmetic; Odoo's journal number is the legal one).
- **Pre-existing a11y:** Taiga's dropdown aria on the engine search box's wrapper (every list page).
- **Owner items:** docs/PCI.md §6 (SAQ-D), the WhatsApp template `subscription_renewal_due` (cart-life's question 2),
  `limit_time_real` ≥ 120 s, the production `fawry` account payment method and outstanding account, the ecms-api
  core-dump drop-in on the VPS.

## Cart payments — card by Fawry's plugin (`cart-plugin`, v1.3; from int 7be1b48)

The owner's decision of 2026-10-20 (`docs/CART-PAYMENTS-PLAN.md` «Addendum»): Fawry asks for full PCI compliance to
collect raw card data, or its Web Client Card Tokenization plugin. **Neither ECMS nor Odoo ever receives a card number,
expiry or CVV.** Contract `docs/ODOO-ECMS-API.md` **v1.3 §23** (the lead's binding contract, aligned with the Odoo side
as built: `mf_ecms_billing_cart` 19.0.1.1.0, branch `ecms-card-plugin` 349af71, its `doc/API.md` §4.2, §4.7, §7.2, §8).
Ports: API 3396, `ng serve` 4396, fake Odoo 3496; throw-away DBs `ecms_platform_cp*`, `ecms_t_cp_*`, all dropped.

### As built
- **Shared (`saas-orders.ts`):** `ODOO_V13_CALLS` (`start_card_tokenization`) + request / data; `ODOO_CARD_ENTRIES`,
  `OdooCardEntryRead` (an unknown `card_entry` is `unknown`, never coerced) + `cardEntryOffersCard()`;
  `card_data_not_accepted` (Odoo cart error, message «Card data is not accepted: the card is added on Fawry's page.»,
  and ECMS pay error); `init_payment` card = `token_id` only; `FAWRY_PLUGIN_PATH` + `isFawryPluginUrl()`;
  `SAAS_CARD_RETURN_REASONS` + `parseCardReturn()`; `SaasCardAddResponse`; `SaasCardPayRequest = {tokenId}`;
  `SaasCartView.cardEntry` (Odoo's value as read, null before the first read); `card_mode` may be `express_checkout`.
  Gone: `OdooCardInput`, the `card_number` / `card_expiry` / `card_cvv` codes, `needs_cvv` / `needsCvv`. Routes
  `API.saas.subscriptionOrders.addCard`; TIDs `savedCard`, `removeCard`, `removeCardConfirm`, `noSavedCards`,
  `addCard`, `cardReturn` (the card inputs' ids removed).
- **API:** `POST …/orders/:ref/pay/card/add` `{}` → `{pluginUrl, expiresAt}` (owner, center host, no-store, 5/min; the
  payment checks of `pay/card` — a draft created in Odoo first, a live attempt → `payment_in_progress` (ECMS's rule;
  Odoo would allow it) —, the card offered; `start_card_tokenization` 20 s under `paymentSlot`, `return_url`
  `…/admin/subscription/pay/<ref>/card`, the owner's language; the URL answered only when `isFawryPluginUrl`, else 503
  + `ops_alert billing_card_setup plugin_url`; Odoo's `invalid_return_url` → 503 + `billing_card_setup return_url`;
  event `card_add:start`). `pay/card` = `{tokenId}` only: a card-like key (any case, any depth), a key or value of 12+
  digits → `400 card_data_not_accepted` (fixed, no path, nothing logged); another shape → `card_invalid`. The own
  parser without rawBody covers `pay/card/add` too. A `provider_error` from `init_payment` (Fawry answered a token
  charge without PAID: Odoo keeps the attempt pending) → a pull, then `checking` while Odoo's attempt of that key is
  pending (`paid` when it is, 503 otherwise). The card is offered only when `card_entry === 'fawry_plugin'`
  (get_config's methods, list_payment_methods', the checkout; the readiness item `cart_methods` and the cart view say
  why not).
- **Fake Odoo (v1.3):** `start_card_tokenization` (lang optional, a running attempt allowed, 503 without the
  provider's keys), one-time sessions by the nonce's SHA-256 (15 min of the fake clock), the fake Fawry plugin page
  (`/atfawry/plugin/card-token`: a card number, «Add card», «Cancel») and its auto-submitted multipart post, Odoo's card
  return (`card` JSON / `card[token]` / `card.token`, the GET case, every reason; 404 unknown nonce; 410 when the Return
  URL Pattern was tightened, the card saved), `init_payment` card data refused before anything else (9 keys, any
  method), token charges as Odoo's `fake_fawry` (0002 / 5123…0008 3DS, 4111… frictionless, 0010 declined, 0101 answered
  without PAID → 502 pending; 0069 refused by the plugin). `/__card_sessions`, `/__env {cardEntry, pluginUrl,
  pluginVerify, pluginConfigured}`.
- **Web:** the card page — saved cards (brand + «•••• 0002») as a radio list with «إزالة» (confirm), «إضافة بطاقة
  جديدة» → `location.assign(pluginUrl)` after `pluginUrl()` (the browser's own check), «دفع <المبلغ>» with the chosen
  token; the return query → the status line («تمت إضافة البطاقة •••• 0001. اضغط «دفع» لإتمام الدفع.» / a message per
  reason, AR + EN) and `replaceState`; the notice of the contract; no card input, no form, no iframe; `needs_cvv` gone
  from the result page, `resumeTarget` and the console's order detail.
- **Docs:** `docs/ODOO-ECMS-API.md` v1.3 §23 (as built), `docs/PCI.md` rewritten (SAQ A-type), `docs/BILLING.md` §10,
  `docs/OPS.md` §2.8, `docs/CART-PAYMENTS-PLAN.md` addendum.

### Decisions / deviations
- **The pay button stays «دفع <المبلغ>»** (docs/ARABIC-STYLE.md rules 2 and 12: in-app buttons are verbal nouns), and
  the status line reads «… اضغط «دفع» لإتمام الدفع.» to match it — the contract wrote «ادفع». One string each to change
  if the owner prefers the imperative.
- ECMS's card page return URL is `…/admin/subscription/pay/<ref>/card` (the SPA route); Odoo's doc example shows
  `…/admin/subscription/orders/<ref>/pay/card` — any URL under the client's Return URL Pattern works.
- «إزالة»'s confirm uses the normal appearance (the danger red failed axe's contrast).

### Gates
Code HEAD 437898f (this docs commit changes no code). Ports: API 3396, `ng serve` 4396, fake Odoo 3496.
- **Typechecks:** `@ecms/shared` build; `apps/api` (with the specs); `apps/web` app (`tsconfig.app.json`); `e2e` — all
  clean (the web specs' own tsconfig has its pre-existing node-types errors, unchanged).
- **vitest, full, fresh DBs** (`ecms_platform_cpv`, `ecms_t_cp_{a1,a3,a4,authz,wa,ops}`): **488 files / 5170 tests
  passed, 0 failed**, 20 skipped (448 s, 6 workers). Earlier full runs on the way: the route snapshots needed
  `pay/card/add` (updated); under another agent's concurrent load some DB-creating hooks timed out at 10 s (and the
  WhatsApp zero-change spec once saw a dues digest appear between its two processes) — each of those files passed
  alone, then the clean run above.
- **New / rewritten specs:** `pci/card-data.int` (6), `pci/card-input` (7), `pci/card-path-variants.int` (2),
  `orders/card-plugin.int` (6), the fake's v1.3 cart (`fakes/fake-odoo-cart`, 20), `commerce/odoo-client` (+1),
  `orders/money-flow-orders.int` (+2), the shared `saas-orders` (+4); web `cart-pci`, `cart.view`, `fawry-urls`.
- **e2e** (`e2e/helpers/billing-stack.sh up --fresh --cart`, on the final code): `subscription-cart` 1/1 (A–G: the
  plugin cancelled / refused / added, the token through 3DS, a 3DS decline then «Remove» then a frictionless card, the
  paywall, the console, the PCI scan 0 hits), `admin-orders` 1/1, `subscription-billing` (invoice mode) 1/1.
- **Production `ng build`:** initial **993.28 kB** raw / 239.73 kB transfer (was 993.23 kB: +0.05 kB).
- **axe-core 4.14** on the card page — no saved card, a cancelled return, two saved cards with the «added» line, the
  «إزالة» confirm — Arabic / English × 1440 / 390 (16 runs): **0 serious / critical in the card page**; the shell's
  topbar brand link fails `label-content-name-mismatch` in English at 1440 (3 runs; pre-existing, `topbar.ts`
  untouched). The confirm's danger red (3.76:1) was replaced by the normal appearance.

### Open / remaining
- **Not verifiable without Fawry staging:** the real plugin page and what it posts back (multipart vs urlencoded, the
  key names, a cancel's shape), List Card Tokens, the token charge without CVV and its 3DS, Fawry's status codes; that
  Fawry enabled the plugin and CVV-less token charges on the merchant account (OPS §2.8 step 1.6 is that smoke).
- **Pre-existing a11y:** the shell topbar's brand link (`label-content-name-mismatch`, English at 1440 px, a center
  without an English name) — not the card page's content; `core/layout/topbar.ts` is unchanged here.
- No user-visible string added here says «Odoo» (the owner's rule of 2026-10-20; the repo-wide rename is `no-odoo-strings`).

## Owner password reset (`owner-password-reset`; from int 208e9df)

The platform owner's approval of 2026-10-20: a center OWNER who forgot the password has nobody above them to ask
(the old line said «اطلب كلمة مرور جديدة من إدارة المركز»). Self-service «نسيت كلمة المرور؟»: a one-time code to the
account's OWN registered mobile number only (the sign-up's delivery: mediafish WhatsApp / SMS through the Odoo bridge,
`OTP_DELIVERY=odoo` in production), then the owner sets the new password themself. Staff are not covered (their admins
reset them). Contract: `@ecms/shared` **`owner-reset.ts`**. Ports: API 3399, `ng serve` 4399, fake Odoo 3499; DBs
`ecms_platform_pr` (the e2e stack), `ecms_platform_prv` + `ecms_t_pr_{a1,a3,a4,authz,wa,ops}` (vitest), the specs'
own `ecms_platform_pr_*` / `ecms_t_pr*` — all dropped.

### As built
- **Endpoints** (center hosts only — the platform and marketing hosts answer 404; public; `X-ECMS: 1` + a same-host
  Origin; never gated by the subscription, so a locked center's owner gets in to pay; `Cache-Control: no-store`):
  - `POST /api/auth/password-reset/request {mobile, lang?}` → **always** `200 {ok, message, resendAfterSec: 60,
    expiresInSec: 600}` with «إذا كان هذا الرقم لمالك هذا المركز فسيصلك رمز التحقق خلال دقيقة.», released after the
    portal's 300 ms timing floor. Errors alike for every number: `503 reset_unavailable` «تعذّر إرسال الرمز الآن؛ حاول
    بعد قليل.» (OTP delivery off / mediafish unavailable — checked before anything), `429 reset_too_soon {retryAfterSec}`,
    `429 reset_rate_limited`, `422 validation`.
  - `POST /api/auth/password-reset/confirm {mobile, code, password}` → `200 {ok, message}` «تم تغيير كلمة المرور. سجّل
    الدخول بكلمة المرور الجديدة.»; `422 reset_code_invalid {attemptsLeft?}` (one fixed answer for a wrong, expired, used,
    replaced, unknown or other-center code), `429 reset_code_locked` (the 5th wrong try kills the code), `422 validation`
    (Arabic-Indic digits accepted in the code; the password 8–200 like the owner's at signup; validation costs no try).
- **Who gets a code:** the number (normalizeEgMobile) equals `users.phone` (E.164) or `users.login` (its local 01… form —
  the two spellings sign-in matches) of an **active** user of THIS center with **both** owner marks (`is_owner` and the
  seeded `owner` role, as tenant-seed.ts creates the owner); a number naming two accounts matches nobody. Anyone else
  (staff, unknown, another center's owner, a disabled owner, the flag without the role) gets the same answer, the same
  work (the challenge is created and counted; `delivery_status = skipped`) and no send.
- **The code:** `otp_challenges` (platform DB), purpose **`password_reset`** + the center's `tenant_id` + the number's
  `phone_hash`; 6 digits, `code_hmac` only, **10 minutes**, **5 tries**, single use (`consumed_at`), a new request ends
  the number's earlier codes on the center. The confirm takes the number's newest challenge on the center.
- **Limits** (DB-counted, every request alike, delivered or not): per number **on one center** 3 / rolling hour and
  60 s between two; per address 10 / hour (every center; both daily ip-hash salts around Cairo midnight); per center
  20 / hour; no daily budget (only an owner's own number is ever sent a code). In memory per host + ip: request 5/min,
  confirm 10/min.
- **Delivery:** OtpService (commerce/otp, `ownerResetStep`), the central route only: Odoo `send_otp` with
  `purpose: "password_reset"` (send_otp takes any `^[a-z][a-z0-9_]{0,31}$`; mf_ecms_billing_otp only records it), the
  platform's `otp.smsTemplate` as `sms_text` (default «رمز التحقق في ECMS Pro: 123456. صالح لمدة 5 دقائق، لا تشاركه
  مع أحد.» — it says 5 minutes; the code works 10), `prefer: sms_first`, a repeat within the hour `whatsapp_first`
  (the OTP app's own WhatsApp authentication template), key `otp:<challenge>:1`. In the background, after the answer.
- **On success** (one center transaction): the scrypt hash, `token_version + 1` (every access token dies), the lock and
  failure count cleared, every `user_sessions` row revoked, `audit_log` (`user` / the owner / `update`, changes
  `{password: ['***','***'], reset: [null, 'owner_mobile_code']}`, the owner as actor), the owner's
  `account.password_reset` notification; then the cached principal dropped and `platform_audit`
  **`auth.owner_password_reset`** `{userId, channel}` (no number, code or ip: visitorAudit). The console labels it.
- **Logs:** an info line `owner password reset code requested` / `owner password reset` with the tenant slug, the user
  id and the number masked (`+2010****0001`); never the code, the password or the number.
- **Platform migration 0014** `owner_password_reset`: `otp_challenges_purpose_chk` + `password_reset` (expand only,
  NOWAIT lock preamble, idempotent; snapshot 0014).
- **Web:** the center sign-in page — «نسيت كلمة المرور؟» (→ `/admin/forgot-password`, a mobile already typed goes along)
  and «إن لم تكن مالك المركز فاطلب كلمة مرور جديدة من إدارة المركز.»; back from a reset «تم تغيير كلمة المرور…» with
  the number filled in. `/forgot-password` (center hosts, signed out, above the paywall block): the login layout and
  branding, step 1 the number, step 2 the generic line + the number, the six boxes (signup's OtpInput: one
  `autocomplete="one-time-code"` field, LTR), the new password twice (signup's checkPassword: never easy to guess, the
  number not inside), the tries left, the 60 s countdown («إعادة إرسال الرمز بعد 0:59»), «تغيير الرقم». AR + EN, TIDs
  `TID.forgot.*`, `TID.login.forgot`. The console's OTP health and alerts name the purpose. No Caddy or CSP change
  (`/admin/*` is the SPA's, `/api/*` the API's).

### Decisions / deviations
- **A new purpose, not the login one:** `send_otp` accepts any short purpose and Odoo only records it, so the codes are
  `password_reset` in ECMS and in Odoo's delivery log; the message is the same neutral «رمز التحقق» text.
- Confirm carries no challenge id (the contract's `{mobile, code, password}`): the number's newest code on the center.
  Consequence (inherent): anyone can spend the 5 tries of a live code, or use up the number's 3 requests an hour on
  the center — at worst the owner waits an hour; a code is never guessable (5 tries × 3 codes an hour).
- Throttled requests answer 429 (the same for every number), not a silent 200: every number is counted alike, so the
  limits tell nothing, and the owner learns why no code came.
- The SMS template's «5 دقائق» is left as the platform's setting; the page never states a duration.

### Gates
Code HEAD 92997e5 (this docs commit changes no code).
- **Typechecks** clean: `@ecms/shared` build; `apps/api` (specs included); `apps/web` app (`ngc -p tsconfig.app.json`);
  `e2e`. (`apps/web/tsconfig.spec.json`: 83 errors, the same count as int — the known node-types class, none new.)
- **vitest, full, own DBs** (`PLATFORM_DB=ecms_platform_prv`, `ECMS_*_TEST_DB=pr_*`, `--maxWorkers=5`, CADDY_BIN, git
  safe.directory per process): **495 files passed, 2 skipped; 5,213 passed, 20 skipped, 0 failed** (438 s). The run
  before it had 2 failures, both expected consequences fixed in 92997e5 (`/forgot-password` needed `consoleOnly` first
  like every `guestGuard` route; the health spec's purpose list). New specs: `test/auth/owner-reset/owner-reset.int`
  (12), `…/logs.int` (1, production mode, every log level), `test/platform/migration-0014.int` (3), `otp-policy` (+2),
  web `forgot-password.helpers` (3).
- **Guard spec** `scripts/test/no-odoo-strings.spec.ts` passes (and `arabic-lint`).
- **e2e** (e2e/helpers/billing-stack.sh on 3399 / 4399 / 3499, `ecms_platform_pr`): the new
  `owner-password-reset.spec.ts` **2 / 2** (A Arabic 1440, B English 390; 0 console errors besides the deliberate 401 /
  422 answers); the existing login / auth suites `platform-totp`, `paywall`, `users-roles`, `navigation` **4 / 4**.
- **Production build** `ng build`: initial **994.23 kB** (int's last noted 993.23 kB); the page is its own lazy chunk.
- **Migration:** 0014 alone from production's state (0000–0013) in `migration-0014.int` (reruns no-op, only the check
  changes, rows kept).

### After deploy (the first user: `aboelella`)
1. `scripts/deploy.sh` as usual: expect `platform migrated (version 1792525319297)`; no Caddy or setting change.
2. The owner opens `https://aboelella.ecms.tadreb.live/admin/login` → «نسيت كلمة المرور؟» → types his mobile number
   (the one he signs in with) → «إرسال الرمز».
3. A code arrives by SMS (a repeat within the hour: WhatsApp first) within a minute; he types it in the six boxes, the
   new password twice → «تغيير كلمة المرور».
4. The sign-in page says «تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.» with his number filled in; he signs
   in. Every old session of his ended. The console's «سجل العمليات» (/admin/audit) shows `auth.owner_password_reset` for the center.
- No code within a minute: «إعادة إرسال الرمز» after the countdown (3 a number an hour on the center); «تعذّر إرسال
  الرمز الآن» means the OTP delivery is unavailable (`/admin` health: OTP delivery, Odoo).

### Open / remaining
- The platform `otp.smsTemplate` says «صالح لمدة 5 دقائق» while a reset code works 10 minutes (harmless; change the
  setting's wording if wanted).
- The per-number / per-center hourly limits can be used up by someone else (the owner then waits an hour); a live code
  can be killed with 5 wrong tries (a new one is one request away). Inherent to a code keyed by the number alone.

## Small fixes 2026-10-21 (`small-fixes`; from int fbb767a)

Four items left open by earlier phases. Ports: API 3402, door 4402, fake Odoo 3502, ecms-site 3602; DBs
`ecms_platform_sf` (the e2e stack), `ecms_platform_sfv` + `ecms_t_sf{a1,a3,a4,authz,wa}` (vitest) — all dropped.

### As built
- **The engine's display formats** (`apps/web/src/app/engine/display/`): `DISPLAY_FORMATS`, registered in
  `features/display-formats.ts` (the token's default, like `features/form-extensions.ts`; only the engine's lazy chunks
  read it). A `DisplayFormat` is `{ model, scope?, text?: { [field]: (value, record) => DisplayText | null }, rows?:
  { [jsonField]: (value, record) => DisplayRow[] } }`; `DisplayText` is an i18n key + params (a param may itself be a
  DisplayText) or bilingual words, plus a `ref` shown after them left to right. TEXT formats are used by the list cell,
  the phone cards, the form's read-only field, a group's header and the record's name (breadcrumbs, tab title); a json
  field with ROWS is shown by the generic form as labelled rows (`autoFormFields(meta, status, jsonRows)`). The list and
  form stores load the format's transloco scope; until it arrives (or for a value without words) the engine renders the
  raw value as before. Nothing registered = byte-for-byte the old rendering.
- **`ops-alert`** is its first user (`features/admin/alerts/`): the kind (`platform.alerts.kinds.*`, now every kind of
  the API's `OPS_ALERT_KINDS`), the subject through the dashboard's `alertSubjectText` — extended to `tenant:<id>`,
  `invoice:<id>`, billing_paused's causes, the card plugin's `return_url` / `plugin_url`, `invalid_signature`, the
  environment switch (`test->production`), a billing op given up (`<op>:<ref>`, `platform.alerts.ops.*`), a center's
  portal codes and one IP's share, `order_open_unknown`, an order's findings in the orders' words — and `details` as
  labelled rows (`alert-details.ts`: every key the API writes → `platform.alerts.details.*`; yes / no, environments,
  OTP purposes, billing ops, error codes, subscription / invoice / order states in words; other keys and values as
  they are). The dashboard card and «الحالة» read the same words (`DisplayFormats.words`). No «Odoo» anywhere.
  Before → after: `billing_reconcile` · `missing_in_odoo:SUB-2026-000004` · `{"ecmsState":"open",…}` →
  «فرق في مطابقة الفوترة» · «غير موجودة في mediafish · SUB-2026-000004» · «الحالة في ECMS: مستحقة».
- **Site pictures:** every `<img>` the renderer writes already had `width` / `height` (466 on the 126 sitemap URLs of
  a cms-synced copy; site-kit `image()` from the media row, Markdown images from the variant they name). Chrome's issue
  «Lazy-loaded images should have explicit dimensions» (8 on `/features/attendance`) came from the CSS: responsive
  pictures get `block-size: auto`, and Chrome then counts only fixed sizes or an author aspect-ratio. `site.css` and
  `center.css` now state the attributes' ratio: `:where(img[width][height]) { aspect-ratio: attr(width type(<number>)) /
  attr(height type(<number>)); }` (no specificity: cropped pictures keep their own ratio; browsers without typed `attr()`
  ignore it and keep the attribute-mapped ratio). Rendered sizes unchanged; Chromium crawl of all 126 URLs scrolled:
  454 issues on 78 pages → 0. `site.css` 19.15 → 19.20 kB gzipped. Spec `apps/api/test/cms-seed/seed-images.spec.ts`.
- **Flaky specs:** `pos-http.int` builds its codes from the fixtures' `RUN` (Date.now() under the pinned clock repeated
  every run: reproduced 6/6); `billing-fixes/refund` checks the LMS queue against a control student (the LMS specs'
  sweeps re-date every settled month of the shared DB; a row of the student may change only in the transaction that
  changed the control's — reproduced with a sweep loop, a lone write still fails it); `center-site/publish.int` and
  `platform/migration-0002.int` get the throw-away worlds' 120 s teardown (DROP DATABASE under a full parallel run).

### Decisions / deviations
- The display hook is a registration list + token (the form extensions' pattern), not per-model components: formats
  are pure functions, testable against the real translation files, and the list stays one table.
- Item 2 is fixed in the stylesheets, not the renderer: the renderer already emitted the intrinsic size; a per-image
  `style="aspect-ratio:…"` would beat every class that crops a picture.
- Two test-only hunks outside the four items, for clean typechecks: `owner-reset.int.spec.ts` `noRid` takes an object
  (2 TS2345 inherited from int); the new web spec's `/// <reference types="node" />` also types the older specs'
  `node:` imports (`tsconfig.spec.json` 83 → 17 errors, none new).

### Gates
Code HEAD 36c4bbc (this docs commit changes no code).
- **Typechecks** clean: `@ecms/shared`; `apps/api` (specs included) and its site build; `apps/web` app
  (`ngc -p tsconfig.app.json`) and `tsconfig.site.json`; `e2e`.
- **vitest, full, own DBs** (`PLATFORM_DB=ecms_platform_sfv`, `ECMS_*_TEST_DB=sf*`, `--maxWorkers=5`): **498 files
  passed, 2 skipped; 5,229 passed, 20 skipped, 0 failed** (502 s). A DROP DATABASE probe every 5 s during that run took
  80 ms – 6.65 s (median 0.73 s; 0.1 s idle): the teardown hooks' 120 s.
- **The flaky files, 5 runs each:** `pos-http.int` 5 × 6/6, `billing-fixes/refund` 5 × 26/26 (and 5 × 26/26 under a
  20 ms LMS-sweep loop that failed it before), `center-site/publish.int` 5 × 14/14, `platform/migration-0002.int`
  5 × 8/8.
- **Guard spec** `scripts/test/no-odoo-strings.spec.ts` and `arabic-lint` pass. **Site render specs**
  (`apps/api/test/site`, `apps/api/test/cms-seed`, `storage/site-render-cdn`): 29 files, 423 passed, 5 skipped.
- **e2e** (stack on 3402 / 3502 / 3602, door 4402, `ecms_platform_sf`): `admin-console.spec.ts` **8 / 8** (the new
  alerts test included, 0 console errors); `marketing.spec.ts` 8 / 8.
- **Production build** `ng build`: initial **994.23 kB** (unchanged); `site.css` 19.20 kB gzipped (≤ 45).

### Open / remaining
- Chrome 153 also reports a «Document cookie» performance issue for site.js (it reads `document.cookie` for consent);
  not in scope here.
- Other generic lists still show stored codes where their models have no words yet; a model gets them by adding a
  `DisplayFormat` to `features/display-formats.ts`.

## Phase 9 — step 0 `p9-0` contracts («التعلّم», the native LMS: P1)

Source of truth: `docs/PHASE9-LMS-PLAN.md` (§0–§4, §7, §8, §9, §11, §13, §14, §15.2 binding); this section wins where they
differ (every difference is under «Deviations»). The owner's decision (2026-10-21): cart payments are live, so the LMS
is built first, starting with **P1**; Phase 8 (apps) later and takes the next free migration numbers. Everything below
exists on branch **`p9-0`** (from int fbb767a = production d4e25bb + docs), compiles and is covered by tests. Work
packages build behind it and change ONLY their own files (the table at the end); a needed change to a p9-0 file goes to
the lead with the exact diff in the WP's final report.

**The invariant every WP keeps: «التعلّم» ships OFF (D25).** It exists for a center only when the platform setting
`learning` lists it (default: no center). While it does not: every `/api/learning/*` answers 404 `learn_disabled`, every
learner route (`/api/portal/learn/*`, `/api/portal/student/:id/learn/*`) 404 `learn_disabled`, `BootResponse.learning`
is ABSENT (the boot is byte for byte the one before Phase 9), `PortalAuthConfig.learning` is absent, the center site
payload has no `learn`, the staff menu shows no «التعلّم», the roles editor no learning permission, the student page no
«التعلّم» tab, `/learning` and `/portal/learn` go home. **Specs pin it** — keep them green:
`apps/api/test/learning/gate.int.spec.ts` (boot with and without `?portal=1`, PortalAuthConfig, every gate),
`apps/api/test/learning/site-off.int.spec.ts` (the site payload), `apps/web/src/app/core/layout/menu.spec.ts` «التعلّم»
(every seeded role's menu, OFF, equals the menu without the item, with the new and the old role permissions).
Learners see it only when it is OPEN: available + `lrn_settings.enabled` (which needs the owner's processor addendum, a
DB check) + the portal open (available + enabled + not billing_only).

**Retention numbers (2026-10-21):** the learning rules are **R40–R45** (the plan's first draft said R30–R35, which Phase 7 already uses for the ad context, UTM cookies and vendor cookies in docs/PRIVACY.md §3). Map: R30→R40 play sessions, R31→R41 security events, R32→R42 progress / attempts / answers, R33→R43 devices, R34→R44 video sources and deleted files, R35→R45 usage. The comments inside the already-applied migration files `tenant/0017_learning.sql` and `platform/0015_learning.sql` keep the old numbers (a migration file is never edited once applied).

### Shared (`@ecms/shared`; read-only for every WP except: W1 fills `learning/palettes.ts`'s entries; P owns the WORDING of `learning-notices.ts`)
- **`learning/`** (exported from the barrel; names prefixed `Lrn*` / `Learn*` / `LEARNING_*` / `LRN_*`, no clash):
  - `perms.ts` — `LEARNING_PERMS` (`learning:manage`, `learning:teach`, `quiz:grade`), `LEARNING_PERM_LIST`,
    `canManageLearning` (never teacher-limited), `canTeach` (teach or manage), `canGradeQuiz` (grade or manage),
    `canSeeLearning` (the menu: teach or grade).
  - `availability.ts` — `LearningPlatformSetting`, `learningAvailableFor()`, `learningVideoFor()`, **`LearningBootFlags`**
    `{available: true, video, app}` (`app` = the learner area open: the portal's «التعلّم» and Phase 8's app tab, D24).
  - `content.ts` (zod) — **`LrnDoc`** (ProseMirror JSON, `schemaVersion: 1`) and its node types; `LrnDocSchema` (STRICT:
    unknown node / attribute / mark = error); `LRN_DOC_LIMITS` (bytes per kind: lessonBody 64 KB, description / stem /
    explanation / instructions 32 KB, choice 8 KB, preview 8 KB; depth 8, nodes 2000, text 20 000, latex 2000, ce 500,
    images 20); `checkLrnDoc(doc, kind)` → `{ok, doc} | {ok:false, issues: LrnContentIssue[]}`; `LRN_DOC_ISSUE_CODES`;
    `docText()`, `docPreview()`, `lrnDocMediaIds()`, `lrnDocFormulas()` (A3's KaTeX check walks these), `emptyLrnDoc()`,
    `isEmptyLrnDoc()`, `LRN_LINK_RE` (https only, no credentials). P1 nodes: paragraph `{dir?, align?: start|center|end}`,
    heading 2–4, bulletList, orderedList `{start?}`, listItem, blockquote, horizontalRule, table (rows of cells of
    paragraphs), blockMath `{latex}`, **chemBlock** `{ce}`, image `{mediaId, alt (required), width: auto|25|50|75|100,
    caption?}`; inline: text (+ bold, italic, underline, subscript, superscript, link `{href}`), hardBreak, inlineMath
    `{latex}`, **chem** `{ce}`. P2 adds `callout`, P3 `diagram`, `molecule`, `blank` — additively, same schemaVersion.
  - `katex-options.ts` — `lrnKatexOptions(display)` (§7.4 OPTS: htmlAndMathml, throwOnError false, trust false, strict
    ignore, maxSize 10, maxExpand 1000, `macros: freshMacros()`), `LRN_MATH_MACROS` (the fixed §7.5 list), `freshMacros()`
    (a new object per render), `chemLatex(ce)`, `LRN_MATH_ASSETS` (`/media/katex/katex.min.css`, fonts
    `/media/katex/fonts`, MathLive's fontsDirectory = the same folder).
  - `palettes.ts` — `LrnPaletteEntry`, `LRN_PALETTE_GROUP_KEYS` (8 groups), `LRN_PALETTES` (labels; entries `[]` → W1).
  - `media.ts` — `LRN_MEDIA_KINDS`, `LRN_MEDIA_STATUSES`, `LRN_MEDIA_FAILURES` + Arabic labels, `LRN_UPLOAD_LIMITS`
    (single PUT ≤ 64 MiB, 16 MiB parts, 20 first part URLs, ≤ 50 more, URLs 1 h, 3 parts in flight, 3 open uploads per
    center, 30 starts per user-hour, 24 h expiry, 64 KiB sniff, PDF ≤ 50 MB, PDF links 300 s, images ≤ 2 MB at 640 /
    1280), `LRN_VIDEO_EXTENSIONS` / `_MIMES`, the upload / media DTOs (`LrnUploadStart`, `LrnUploadStartResponse`,
    `LrnUploadPartsRequest/Response`, `LrnUploadCompleteRequest`, `LrnMediaDto` — never a key, a source URL or a content
    key —, `LrnMediaListResponse`, `LrnMediaPatch`, `LrnImageUploadMeta`, `LrnFileLink`).
  - `quiz.ts` (zod) — `QUESTION_TYPES` (P1: mcq_single, mcq_multi, true_false) + labels, `QUESTION_STATUSES`,
    `QUIZ_STATUSES`, `ATTEMPT_STATUSES`, `FINAL_ATTEMPT_STATUSES`, `REVIEW_MODES`, `SCORE_POLICIES`, `SCORING_MODES`,
    `QUIZ_LIMITS`, `CHOICE_ID_RE` (c1…c10), **`QuizSettingsSchema`** (strict, the §8.3 defaults; allowBack false only
    with onePerPage; the window ordered) + `DEFAULT_QUIZ_SETTINGS`, `QuestionAnswer`, `QuestionScoring`,
    `QuestionResponse` + `QuestionResponseSchema`, **`scoreResponse()`** (pure), **`mulberry32()`**, **`seededShuffle()`**
    (pinned items keep their index), `PRINT_FORM_SEEDS` (A / B), `AttemptLayoutItem`, `QUESTION_IMPORT_COLUMNS` (the
    Excel template's headers), `ANSWER_LETTERS`.
  - `playback.ts` (**P2, inert**) — `LEARNING_PLAYBACK` (every number of §6.2–§6.5: beats, timeouts, mirror, 6 h,
    segments / GOP / key groups, the key window and rates, the daily budget, rip thresholds, key retries, the opened-key
    LRU, takeovers, devices, the bandwidth policy, throttles, the flush, the ticket, the watermark), `LRN_RENDITIONS`,
    `LRN_LADDER`, `LRN_PLAY_CLIENTS`, `LRN_PLAY_END_REASONS`, `LRN_SECURITY_EVENT_KINDS` + labels, `LRN_PROTECTIONS`,
    `PlayStartRequest`, `PlayStart`, `PlayBeat`, `PlayBeatAnswer`.
  - `worker-protocol.ts` (zod, **P2, inert**) — `WORKER_PROTOCOL = 1`, `WORKER_HEADER` + `_RE`, `LEARNING_JOB_KINDS` /
    `_STATUSES`, `WORKER_LIMITS`, `WORKER_UPLOAD_PATH_RE`, `WORKER_ERRORS`, the schemas of the nine calls of §4.6
    (`WorkerConfigSchema`, `WorkerClaimRequestSchema`, `ClaimedJobSchema`, `WorkerHeartbeatSchema`, `WorkerProbeSchema`,
    `WorkerKeysSchema`, `WorkerUploadUrlsSchema`, `WorkerRenditionSchema`, `WorkerCompleteSchema`, `WorkerFailSchema`)
    and their answers, `LrnVideoManifest`.
  - `errors.ts` — **`LEARNING_ERRORS`** (48 codes: status + bilingual MSA; `tableError`), `LEARN_LOCK_MESSAGES`.
  - `forbidden.ts` — **`forbiddenLearnKeys(payload, phase)`**, phases `learn` (before submit: no answer / correct /
    isCorrect / explanation / key / score / maxScore / points / scoring / totalPoints), `result` (score and right / wrong
    allowed; never the key, explanations, scoring), `review` (full, after close); always banned: versions, bank(Id/s),
    hash, searchText, keySealed, srcKey / srcUrl / srcSha256, uploadId, cdnPrefix, manifest, storageKey, pinHash, pin,
    refHash, ipHash, uaHash, createdBy / updatedBy / grantedBy / issuedBy. Learner DTOs never use `key` as a field.
  - `dto.ts` — every DTO of §4.2–§4.4 and §4.7: settings (`LRN_STUDENT_SIGN_IN`, `LRN_WATERMARK_FIELDS`,
    `LrnSettingsValues` + `DEFAULT_LRN_SETTINGS` = the 0017 defaults, `LrnSettingsDto` (+ availability: platform, video,
    portalOpen, processorAddendum), `LrnSettingsWrite`, `LrnAcceptNoticeRequest`, `LrnUsageDto`); courses (`LRN_COURSE_STATUSES`,
    `LRN_VISIBILITIES`, `LRN_LESSON_KINDS`, `LRN_LESSON_STATUSES`, `LRN_SLUG_RE`, `LRN_COURSE_LIMITS`, `LRN_YOUTUBE_ID_RE`,
    `LrnRelease`, `LrnCourseSettings` (+ `priceText`), `LrnCourseRow`, `LrnCourseDto`, `LrnCourseCreate`, `LrnCoursePatch`,
    `LrnOutlineWrite`, `LrnUnitDto`, `LrnUnitWrite`, `LrnLessonRow`, `LrnLessonDto`, `LrnLessonCreate`, `LrnLessonPatch`,
    `LRN_PUBLISH_CHECK_CODES`, `LrnPublishCheck`, `LrnContentCheckRequest/Response`); access (`LRN_ACCESS_KINDS`,
    `LRN_MONEY_ACCESS_KINDS`, `LRN_ACCESS_SCOPES`, `LRN_ACCESS_KIND_LABELS` (+ `grant`, `money` «قاعدة إتاحة مالية»,
    `allowed` «مسموح»), `LrnAccessRuleDto` (+ `masked`), `LrnAccessRuleInput`, `LrnAccessRulesWrite`,
    `LrnAccessRulesResponse` (+ `matching`), `LrnLearnerSource`, `LrnCourseLearnerRow/Response`,
    `LrnCourseAnalyticsDto`, `LrnGrantDto`, `LrnGrantCreate`); the student tab (`LrnStudentTabDto`, `LrnDeviceDto`,
    `LrnCredentialState`, `LrnCredentialIssued`, `LrnSecurityEventRow`); bank and quizzes (`LrnBankDto/Write`,
    `LrnQuestionChoice`, `LrnQuestionRow/ListResponse`, `LrnQuestionVersionDto`, `LrnQuestionDto`, `LrnQuestionWrite`,
    `LrnQuestionSaveResponse` (+ `duplicateOf`), `LrnQuestionImportPreview/Result`, `LrnQuizPool`, `LrnQuizItemDto/Input`,
    `LrnQuizDto`, `LrnQuizRow`, `LrnQuizWrite`, `LrnQuizExamsWrite`, `LrnAttemptRow`, `LrnAttemptDetailDto`,
    `LrnAttemptGradeRequest`, `LrnAttemptVoidRequest`, `LrnPrintQuizDto`); the learner (`LearnLearner`, `LearnMe`,
    `LearnNoticeAcceptRequest`, `LearnCourseCard`, `LearnCoursesResponse`, `LearnLessonItem`, `LearnCourseView`,
    `LearnLessonView`, `LearnProgressRequest`, `LearnAttemptSummary`, `QuizIntro`, `AttemptItemView`, `AttemptView`,
    `AttemptEvents`, `AttemptAnswersRequest`, `AttemptSaved`, `AttemptNextRequest`, `AttemptResult`, `AttemptReview`,
    `LearnSummary`); sign-in (`PortalCodeSignInRequest`, `PortalPinChangeRequest`, `LRN_PIN_RULES`); console
    (`TenantLimitsDto`, `TenantLimitsWrite`). Learner DTOs name the teacher `teacherName`, the study-scope students
    `learners`, a lesson's notes `body` (forbiddenPortalKeys bans `teacherId`, `students`, `notes`).
  - `routes.ts` — like WA_PATHS (Phase 5) NOT in `API` (the staff app's initial bundle): **`LEARNING_PATHS`** (staff),
    **`LEARN_PATHS`** (learner; `student(id).*`), **`LEARN_SIGN_IN_PATHS`** (`code`, `mobileCode`, `pin`),
    **`WORKER_PATHS`** (P2), **`LEARNING_PLATFORM_PATHS`** (console: `tenantLimits(id)`; P2 jobs / usage),
    `LEARNING_WEB_PATHS`. Each comment names the DTO, the permission and the WP.
  - `testids.ts` — **`LRN_TID`** (staff) and **`LEARN_TID`** (learner), lazy constants (not `TID`); W2 / W3 / C1 add keys
    under their own branch. The menu entry keeps `nav-learning`; the student tab `form-tab-learning`.
- **`limits.ts`** (zod) — `LIMIT_KEYS` (siteMediaBytes, siteMediaCount, learningStorageBytes, learningBandwidthBytes,
  learningMaxSourceBytes, learningMaxVideoMinutes, learningTranscodeMinutes), `LimitKey`, `LimitSource` (center | plan |
  default), `LIMIT_DEFAULTS` (300 MiB, 300, 5 GiB, 100 GiB / month, 4 GiB, 180 min, 1200 min / month), `LIMIT_UNITS`,
  `LIMIT_LABELS`, `LimitsWriteSchema` (whitelist; positive integers; null = inherit), `readLimits()`,
  **`resolveLimitValue(key, tenantLimits, planLimits)`**, `resolveAllLimits()`.
- **`learning-notices.ts`** — `LEARNING_PRIVACY_NOTICE` (v1) and `LEARNING_PROCESSOR_NOTICE` (v1), `PortalNotice`
  shapes; **DRAFT wording** — P completes v1 in place before any release carries learning, then versions as the
  portal's rule.
- **`platform-settings.ts`** key **`learning`** (`LearningPlatformSettingsSchema`: `{allCenters, tenantIds, video:
  {allCenters, tenantIds}, worker: {paused, offPeak {from, to}, dayDuty, maxQueuedPerCenter}}`, nested zod defaults so
  a stored `{allCenters, tenantIds}` parses); `DEFAULT_PLATFORM_SETTINGS.learning` = none, worker 23:00→08:00 / 0.5 / 10.
  No migration (a missing row reads as the default). The console's generic settings endpoint serves it.
- **`portal.ts`** — `PortalStudyVia` (= PortalLinkKind | `code`), `PORTAL_IDENTITY_KINDS` (`phone` | `code`),
  **`PortalLinkScopes` `{follow, study}` / `PortalLink`** (the §3.3 scope table in its comment), `PORTAL_ROUTE_KEYS` +
  `learn`, **`PortalAuthConfig.learning?: PortalAuthLearning {studentPhone, code}`** (absent while learning is not open).
  `PORTAL_LINK_KINDS` / `PortalChild.via` are UNCHANGED (the follow scope never holds `code`).
- **`site/center-dto.ts`** — `CenterSitePayload.learn?: PublicLearnCatalog`, `PublicLearnCourse` (the §9.3 whitelist),
  `LEARN_CATALOG_LIMITS` (160 KB, 60 courses, 120 lessons, 2 previews × 8 KB); `CENTER_PUBLIC_FORBIDDEN_KEYS` +
  `questions`, `answer`, `attempts`, `learners` (FAQ items are `q` / `a`: unaffected).
- **`site/paths.ts`** — **`LEARN_SITE_PATHS`** = `['/learn', '/learn/*']`, NOT yet in `SITE_PATHS` (see Deviations 4).
- **`api.ts`** — `BootResponse.learning?: LearningBootFlags`. **`routes.ts`** — a pointer comment only. **`perms.ts`** —
  `SPECIAL_PERMS` + the three (labels «إدارة التعلّم», «إعداد المقررات والاختبارات الإلكترونية», «تصحيح الاختبارات
  الإلكترونية»); `SEEDED_ROLES`: admin + all three, teacher + `learning:teach` + `quiz:grade`, assistant + `quiz:grade`.
- Tests: `packages/shared/test/learning.spec.ts` (19).

### Database: tenant `drizzle/tenant/0017_learning.sql` + platform `drizzle/platform/0015_learning.sql` (+ schemas + meta)
Generated by drizzle-kit from `db/tenant.schema.ts` / `db/platform.schema.ts` (snapshots 0017 / 0015, journal `when`
after 0016 / 0014), then made idempotent (CREATE … IF NOT EXISTS, every FK and check behind a pg_constraint guard, the
two widened checks replaced only while they lack the new value) with a hand-written head and tail.
- **Tenant 0017 (expand-only)** — 22 new tables: `lrn_settings` (singleton **inserted OFF**; checks: sign-in modes, the
  statuses ⊆ the four and ≥ 1, devices 1–5, streams 1–2, keep 0–365, completion 50–100, **`not enabled or
  processor_notice_version is not null`**), `lrn_media` (kind / status / failure checks, bytes ≥ 0, unique `cdn_prefix`,
  unique live image `sha256`), `lrn_courses` (slug = the site's rule ≤ 60, unique; status, visibility; title ≤ 200 /
  summary ≤ 300 per language; teacher RESTRICT, subject / grade / cover SET NULL), `lrn_units` (release default now),
  `lrn_lessons` (kind / status / protection checks; youtube id format; **presence checks once published**: video / pdf ⇒
  media, youtube ⇒ id, quiz ⇒ quiz; free preview only youtube / text; max_views 1–50; media / quiz RESTRICT),
  `lrn_access_rules` (per-kind columns, `scope` ⟺ paid kinds, `period_month` ⟺ paid_month and the first of a month,
  dates ordered; group / teacher / subject / grade CASCADE), `lrn_grants` (reason ≤ 200, dates; live-grant index),
  `lrn_progress` (PK (student, lesson); **`watched int4multirange`**, union on conflict), `lrn_devices` (unique (student,
  kind, ref_hash)), `lrn_play_sessions` (uuid; client / end-reason checks; wm_code, started indexes), `lrn_security_events`
  (kind check; detail ≤ 1 KB), `lrn_student_pins`, `lrn_banks`, `lrn_questions` (P1 types; difficulty 1–5; labels ≤ 120;
  ≤ 20 tags; GIN tags; **trigram search when pg_trgm exists**; `current_version_id` → versions **DEFERRABLE INITIALLY
  DEFERRED**), `lrn_question_versions` (unique (question, no); points 0–100; **immutable: trigger `lrn_qv_immutable`**),
  `lrn_quizzes` (`publication_id` → the live publication SET NULL), `lrn_quiz_items` (question XOR pool, pool count
  1–100; question RESTRICT), `lrn_quiz_publications` (**immutable: `lrn_qp_immutable`**), `lrn_attempts` (unique (quiz,
  student, no), **one in_progress per (quiz, student)**, the sweeper's index; quiz / publication / student RESTRICT,
  identity SET NULL), `lrn_attempt_answers` (response ≤ 4 KB), `lrn_item_stats`, `lrn_exam_links` (exam unique,
  CASCADE). **`portal_identities`**: `kind text not null default 'phone'`, `student_id` (→ students CASCADE),
  `learning_notice_version`, `learning_notice_at`; `phone_e164` nullable; `portal_identities_phone_chk` replaced (null or
  E.164 Egyptian), `portal_identities_kind_chk` (phone row: phone, no student; code row: student, no phone), unique code
  per student. **`portal_auth_attempts_kind_chk`** + `code_verify`. Functions **`ecms_course_access(student, on)`** (§3.2
  verbatim: STABLE, live, rules + grants of published courses, the student's status in `lrn_settings.allowed_statuses`)
  and **`ecms_course_learners(course, on)`** (its set-based mirror: the spec checks they agree), `ecms_lrn_immutable()`.
  Data: admin + 3, teacher + 2, assistant + 1 (appended only where missing, system roles only). `created_by` /
  `updated_by` / `*_by` are plain user ids. ONE NOWAIT preamble takes students, groups, teachers, subjects, grades, exams
  (SHARE ROW EXCLUSIVE) and portal_identities, portal_auth_attempts (ACCESS EXCLUSIVE) together, retried 60 s.
- **Platform 0015 (expand-only)** — `learning_jobs` (kind / status / progress checks; **one live job per (center, media,
  kind)**; the queue index (status, priority desc, not_before, id) where queued; tenant CASCADE) and `learning_usage_daily`
  (PK (tenant, day); tenant CASCADE) — both P2's data, unused in P1. Guarded `REVOKE ALL … FROM ecms_site_ro`. NOWAIT on
  tenants (SHARE ROW EXCLUSIVE).
- Spec **`apps/api/test/learning/migration-0017.int.spec.ts`** (10): from 0016 with the pre-Phase-9 roles → 0017 (two
  reruns, a later migrate no-op, a written settings row kept), the grants, every check and cascade, immutability,
  RESTRICT (23001) on used media / questions / quizzes / students with attempts, the portal identity kinds, the
  multirange union, the access function over every rule kind (window, status, archive, a voided payment closes the month
  on the next call) and the mirror's agreement, the NOWAIT preamble (a writer on students: the migration waits, readers of
  students / portal_identities / exams never block); platform from 0014 → 0015 (reruns no-op, one live job, the cascade).

### API wiring
- **Gates — `auth/decorators.ts`**: one key **`ecms:learning`** (`LEARNING_GATE`): **`@LearningStaff()`**
  (`/api/learning/*`: 404 learn_disabled until the platform lists the center) and **`@LearningLearner(opts?)`** (with
  `@PortalApi()` on the learner routes: learning OPEN, else 404 learn_disabled; then the learning privacy addendum, else
  403 learn_notice_required, unless `{notice: false}` — only `GET me` and `POST notice`); `PortalGate` gains **`play`**:
  **`@PortalPlay()`** (= @Public + portal gate `play`; P2's playlists / keys); **`@WorkerApi()`** (`ecms:worker`, P2).
- **`learning/learning-gate.guard.ts` `LearningGateGuard`** and **`learning/worker-auth.guard.ts` `WorkerAuthGuard`** —
  global, AuthModule, in this order: RouteKind → throttler → JwtAuthGuard → PortalAuthGuard → WaGateGuard →
  **LearningGateGuard → WorkerAuthGuard** → SubscriptionAccess → Permissions. Untagged routes: untouched. The gate sets
  **`ctx().learning`** (`LearningState`) for the handlers. The worker guard refuses everything while
  `LEARN_WORKER_TOKEN_SHA256` is unset (it is, everywhere, in P1); then the sha256 match (constant time), the optional
  IP allowlist and `X-ECMS-Worker` (426 for another major).
- **`portal/portal-auth.guard.ts`** (step 0 hunks): `play` → the portal open, then L-V1's **`PORTAL_PLAY_VERIFIER`**
  (`portal/contracts.ts`; none in P1 → 404 learn_not_found); a code identity (null phone) follows nobody (no resolver
  call), so on this release it answers 401 portal_no_access exactly like the previous release; **`ctx().portal`** gains
  `identityKind`, `learningNoticeVersion` and **`learnerIds`** (the study scope: `[]` until L-A2's hunk; the guard answers
  portal_no_access only when `studentIds` AND `learnerIds` are empty); `phoneE164` is `string | null`. Minimal null
  handling in `portal/auth/{identities,portal-auth.service}.ts` and `portal/data/portal-data.controller.ts` (a code
  identity follows nobody; phone identities unchanged).
- **`learning/learning-state.ts`** — `learningAvailability(tenantId)` (one platform read), `learningState(conn, tenant)`
  `{available, video, enabled, open, settings, portal}` (fail-closed), `learningBootFlags()`; **`auth/boot.controller.ts`**
  adds `learning` only when available. `learning/learning-http.ts` — `learnError(code, details)`, `workerError()`.
- **`learning/contracts.ts`** — the seams between WPs (tokens + interfaces): **`LIMITS_RESOLVER`** (A1 → A3, C1, site
  media, V1), **`COURSE_ACCESS`** (A1 → A4, Q1, V1: `forStudent`, `canStudyUnit`, `learners`; live, memoized per request
  only), **`STORAGE_QUOTA`** (A3 → V1), **`LEARNING_STORE`** (A3 → A4's PDF links, V1).
- **`learning/learning.module.ts` `LearningModule`** (in AppModule, last) imports one EMPTY module per WP, created at step
  0 so no WP edits it: `core/limits/limits.module.ts` **LimitsModule** (A1), `learning/settings/learning-settings.module.ts`
  **LearningSettingsModule** (A1), `learning/credentials/learning-credentials.module.ts` **LearningCredentialsModule**
  (A2), `learning/authoring/learning-authoring.module.ts` **LearningAuthoringModule** (A3), `learning/learner/
  learning-learner.module.ts` **LearningLearnerModule** (A4), `learning/quiz/learning-quiz.module.ts`
  **LearningQuizModule** (Q1), `platform/limits/learning-platform.module.ts` **LearningPlatformModule** (C1),
  `learning/video/learning-video.module.ts` **LearningVideoModule** (V1, P2; empty). Each file's header is its contract.
- **`config/env.ts` + `deploy/api.env.example`**: `LEARN_S3_{ENDPOINT,REGION,BUCKET,KEY,SECRET}` (all five or none; never
  `MEDIA_S3_BUCKET`; https in production), `LEARN_CDN_BASE` (an origin, https in production), `LEARN_WORKER_TOKEN_SHA256`
  (comma-separated sha256 hex), `LEARN_WORKER_ALLOWED_IPS`, `LEARN_APP_MIN_VERSION` (semver). All optional and unset:
  P1 runs with `MEDIA_STORAGE=local` locally and needs the bucket only for PDFs in production (R3).
- **Route inventory** (`test/auth/route-inventory.spec.ts` «التعلّم (Phase 9)», `routes-of.ts` + `learning`,
  `learningNoticeExempt`, `worker`): `/api/learning/*` = @LearningStaff + @Can(learning:teach | learning:manage |
  quiz:grade) (the credential routes handler-checked: learning:manage OR portal:access), writes untagged except POST
  `content/check` (@ReadOnlySafe), GETs untagged; learner routes = @PortalApi + @LearningLearner, writes @AllowReadOnly,
  GETs untagged, no @Can; playlists / keys = @PortalPlay, GET; `/api/worker/v1/*` = @PlatformApi @Public @WorkerApi; no
  learning / worker gate elsewhere. The Phase 4 portal rules skip the learn routes. `access-decisions.spec.ts` leaves
  `/api/learning/*` to that rule. **The snapshot (`route-inventory.snap.txt`) is regenerated by every API WP with `-u`;
  at integration the lead regenerates it once more (never hand-merge it).**
- Specs: `apps/api/test/learning/{gate.int,site-off.int,migration-0017.int}.spec.ts`.

### Web
- **`app.routes.ts`** — inside the shell: `{ path: 'learning', canMatch: [centerHostOnly], loadChildren: → features/
  learning/learning.routes.ts LEARNING_ROUTES }`; outside it: `{ path: 'print/learning', canMatch: [centerHostOnly],
  canActivate: [consoleOnly, authGuard], loadChildren: → features/learning/print/learning-print.routes.ts }`.
- **`features/portal/portal.routes.ts`** — `{ path: 'learn', loadChildren: → ./learn/learn.routes.ts LEARN_ROUTES }`
  inside PortalShell (the portal boundary applies: portal-boundary.spec.ts).
- **`core/context/app-context.ts`** — **`AppContext.learning()`**: `LearningBootFlags | null` (null while unavailable).
- **The menu** (`core/layout/menu.ts`): `MenuFeature` + `learning`; the top-level item `{key: 'learning', label:
  'nav.learning', icon: 'book-open-check', link: '/learning', perms: [learning:teach, learning:manage, quiz:grade],
  feature: 'learning'}` after «محادثات واتساب»; `navCan`: learning:manage → canManageLearning, learning:teach → canTeach,
  quiz:grade → canGradeQuiz; `sidebar.ts` shows it while `AppContext.learning()` is set. Core i18n `nav.learning`
  («التعلّم» / Learning).
- **The roles editor** (`features/settings/center/roles.section.ts`): `learning:*` and `quiz:grade` listed only while
  learning is available (a role keeps what it holds).
- **The student-page form extension** (`features/form-extensions.ts`): `learning` on `student` → `features/learning/
  student-learning-panel.ts` (lazy), visible while available and `canSeeLearning`; test id `form-tab-learning`.
- **Placeholders** (replaced by their owners): `features/learning/{learning.routes.ts (learningOpenGuard: available +
  canSeeLearning, else home), learning-placeholder.page.ts, student-learning-panel.ts, learning.scope.ts
  (LEARNING_SCOPE), print/learning-print.routes.ts, print/learning-print-placeholder.page.ts}` (W2);
  `features/portal/learn/{learn.routes.ts (learnOpenGuard: boot.learning.app, else /portal — no API call),
  learn-placeholder.page.ts}` (W3). i18n scope **`learning`** (`public/i18n/learning/{ar,en}.json`) and
  `portal.learn.placeholder.*` in the portal scope.
- Production build: initial **995.28 kB** raw / 240.43 kB transfer (int 994.23 / 239.98: +1.05 kB — the menu item, the
  navCan rules, the three permission labels and helpers, AppContext.learning); every learning screen is lazy.

### Pinned versions (verified in the npm registry on 2026-10-21; each ≥ 2 weeks old)
| Package | Version | Published | Where | Phase |
|---|---|---|---|---|
| `@tiptap/{core,pm,starter-kit,extension-image,extension-table,extension-subscript,extension-superscript,extension-text-align,extension-file-handler,extension-text-style,extension-bubble-menu,extension-floating-menu}` | **3.31.4** (not 3.32.0: 2026-10-13, 8 days) | 2026-09-30 | web | P1 (W1) |
| `ngx-tiptap` | **15.0.0** (peers @angular ≥ 22, @tiptap ^3.16, @floating-ui/dom ^1) | 2026-10-02 | web | P1 |
| `@floating-ui/dom` | **1.8.0** | 2026-07-11 | web | P1 |
| `katex` (mhchem = its own `katex/contrib/mhchem` → dist/contrib/mhchem.mjs) | **0.19.0** | 2026-10-01 | web + api | P1 (W1, A3, S1) |
| `mathlive` | **0.111.0** (not 0.111.1: 2026-10-09, 12 days) | 2026-09-30 | web | P1 |
| `ngx-image-cropper` | **9.1.7** | 2026-08-28 | web | P1 |
| `hls.js` | 1.7.3 (candidate; re-verify at P2 step) | 2026-09-11 | web | P2 |
| `perfect-freehand` | 1.2.3 (candidate) | 2026-02-01 | web | P3 |
| `openchemlib` | 9.25.0 (candidate; 9.25.1 of 2026-10-05 is too new today) | 2026-08-14 | web + api | P3 |
The P1 lines are INSTALLED at step 0 (`apps/web/package.json`, `apps/api/package.json` `katex`, one lockfile change), so
no WP touches the lockfile; nothing imports them yet (bundles unchanged). W1 owns `scripts/sync-learning-assets.mjs` (KaTeX
CSS + woff2 fonts → `apps/web/public/media/katex/`, gitignored) and the `angular.json` assets hunk.

### Phase 9 — step 0 / S (the spikes, on throw-away branch `p9-spike` 08e1442, worktree `~/ecms-wt/s-l9-spike`)
Under the EXACT production SPA CSP from `deploy/caddy/common.caddy` (`default-src 'self'; img-src 'self' data: blob:;
media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors
'none'`, no media CDN env), the production `ng build` served by a static server with that header + nosniff; Chromium
153.0.8010.12 and WebKit 26.6 (Firefox's Playwright build is not installed here), 390×844 and 1440×900: **0 CSP
violations, 0 console errors, 0 page errors, no 4xx / 5xx.**
- **S1 PASS — TipTap 3.31.4 + ngx-tiptap 15.0.0 on Angular 22.2.1 zoneless.** `window.Zone` undefined; typing Arabic and
  Latin updates a live `getJSON()` panel through a signal set in `onUpdate` (no zone, no markForCheck). StarterKit,
  Image, TableKit, Subscript, Superscript, TextAlign, FileHandler, `textDirection: 'auto'` load. An `inlineMath` atom
  through `AngularNodeViewRenderer(InlineMathView, {injector})` (the component extends `AngularNodeViewComponent`, an
  `effect()` + `viewChild.required`) renders `katex.render` (DOM, no innerHTML) and `\ce{2H2 + O2 -> 2H2O}` (mhchem).
  KaTeX CSS + woff2 fonts from `/media/katex/` (200; `document.fonts.check('20px KaTeX_Main')` true). Imports:
  `import katex from 'katex'`, `import 'katex/contrib/mhchem'`, `TiptapEditorDirective` / `AngularNodeViewComponent` /
  `AngularNodeViewRenderer` from `ngx-tiptap` (`<div tiptap [editor]="editor">`), `Editor` from `@tiptap/core`, `{
  StarterKit }`, `{ Image }`, `{ TableKit }`, `{ Subscript }`, `{ Superscript }`, `{ TextAlign }`, `{ FileHandler }`.
- **S2 PASS — MathLive 0.111.0 under the CSP, no `unsafe-eval`.** Lazy `const { MathfieldElement } = await
  import('mathlive')` in its own chunk; typing gives `mf.value = 'x^2+1'`; the virtual keyboard opens and types; 0 sound
  requests (`soundsDirectory = null`); its 20 woff2 fonts are **byte-identical to KaTeX 0.19.0's**, so
  `fontsDirectory = '/media/katex/fonts'` (one copy, one cache; with KaTeX's CSS already on the page it loads none).
- **No eval:** the TipTap and MathLive chunks hold no `new Function(` / `eval(` / Worker / blob worker / importScripts
  (the only `new Function(` of the build is the existing zod chunk, handled by `zod-jitless`). MathLive uses innerHTML,
  `adoptedStyleSheets` and `createObjectURL` (read-aloud, off); ProseMirror innerHTML for paste parsing — staff-only
  chunks; it matters only if Trusted Types are ever enforced there.
- **Sizes (gzip -9):** the editor chunk (TipTap + ProseMirror + KaTeX + mhchem + page) 231.6 KB; MathLive 223.1 KB;
  KaTeX + mhchem 84.8 KB; TipTap core + StarterKit 120.8 KB, with all the extensions 139.3 KB; `katex.min.css` 3.5 KB
  (23 KB raw); 20 woff2 fonts 260 KB in all (a math page loads ~5). The initial bundle is unchanged in substance (+0.85 kB
  for a route entry; no editor code in any of the 45 initial chunks).
- **Findings for the contract:** TipTap writes `dir: 'auto'` on every node, `textAlign: null`, table cells `colspan` /
  `rowspan` / `colwidth` / `align` → the strict `LrnDoc` plus W1's `toLrnDoc()` / `fromLrnDoc()` mapper (content.ts
  header); TextAlign configured with `start | center | end`. Gotchas: WebKit under Playwright needs the GIO_ / GTK_ / GDK_
  / LOCPATH / GSETTINGS_ variables removed (`e2e/portal-qa.config.ts`'s clean env); `<math-field>` needs
  `CUSTOM_ELEMENTS_SCHEMA` (or `new MathfieldElement()`), and typing right after focus drops characters (wait ~300 ms).
- **S3 (hls.js) and S4 (the ffmpeg benchmark) are DEFERRED to P2** (the owner's decision of 2026-10-21): they run at P2's
  start, before L-V1 / L-V2 / L-W4. The P2 contract pieces (`playback.ts`, `worker-protocol.ts`, `LEARN_S3_*`,
  `LEARN_CDN_BASE`, `@WorkerApi()`, `@PortalPlay()`, the platform 0015 tables) are defined now and inert.

### Deviations from `docs/PHASE9-LMS-PLAN.md` (decided at p9-0)
1. **Migration numbers:** tenant **0017**, platform **0015** (0013 / 0014 were taken by invoice_close_missing /
   owner_password_reset; Phase 8 is not built and takes the next free numbers — PHASE8-APPS-PLAN.md §2.12 updated).
2. **Versions:** TipTap 3.31.4 (not 3.32.0) and MathLive 0.111.0 (not 0.111.1): the newer ones are under two weeks old.
   MathLive's fonts come from `/media/katex/fonts` (identical files), not `/media/mathlive/`.
3. **Routes and test ids are lazy constants** (`LEARNING_PATHS` …, `LRN_TID` / `LEARN_TID`) instead of `API.learning.*`
   / `TID.learning.*`: `API` and `TID` are in the staff app's initial bundle (the Phase 5 WA_PATHS / WA_TID precedent).
4. **`/learn`, `/learn/*` stay out of `SITE_PATHS`** (as `LEARN_SITE_PATHS`) until L-X and L-S1 land together: Caddy's
   `@centerSite` matcher is pinned equal to SITE_PATHS (scripts/test/caddy-center-site.spec.ts) and ecms-site must answer
   `/learn*` of a payload without `learn` with the SPA's index.html bytes (fail-open: what Caddy serves there today). The
   integration adds `...LEARN_SITE_PATHS` to SITE_PATHS in the same commit as the matcher.
5. **A learning gate guard** (not in the plan's text, implied by §4.1's route-inventory keys): `@LearningStaff` /
   `@LearningLearner` + `LearningGateGuard` answer 404 learn_disabled before any handler and enforce the learning
   addendum (403) centrally — no WP can forget the availability check (the portal's / WhatsApp's precedent). The plan's
   `ecms:portal-play` key is the portal gate's new value `play` (`ecms:portal="play"` in the inventory).
6. **Chemistry is two node types** (`chem` inline, `chemBlock` block) instead of one `chem {display}`: a ProseMirror node
   type is inline or block, never both. `paragraph.dir` keeps `auto | rtl | ltr`; the mapper omits `auto`.
7. **`lrn_lessons` presence checks hold once published** (`lrn_lessons_published_chk`): a draft video / PDF lesson exists
   before its upload (the lesson editor uploads into an existing lesson).
8. **`created_by` / `updated_by` / `*_by` are plain user ids** (the schema's `std` convention), not FKs to users: no
   lock on `users` in the preamble. `lrn_quizzes.teacher_id` is SET NULL (a quiz becomes center-wide, learning:manage),
   `lrn_access_rules` teacher / subject / grade CASCADE, `lrn_grants.granted_at` added, `lrn_attempts.void_reason`
   added, `lrn_play_sessions.lesson_id` / `media_id` plain ids (a log), `lrn_play_sessions_started_idx` (R40's purge).
9. **`PORTAL_LINK_KINDS` is unchanged**; the study scope's `via` is the new `PortalStudyVia` (`code` never follows, and
   widening the follow scope's union would ripple through the staff portal panel).
10. **`BootResponse.learning` is `{available: true, video, app}`, ABSENT while unavailable** (not `available: false`);
    `app` = the learner area open (D24's Phase 8 flag).
11. **The P1 dependencies are installed at step 0** (one lockfile change for every WP), not by W1.
12. **The learning addenda's v1 texts are step 0's drafts** (`learning-notices.ts`), completed in place by P before any
    release carries learning (the portal notices' precedent).
13. Pre-existing on int, fixed here: `apps/api/test/auth/owner-reset/owner-reset.int.spec.ts` failed the API typecheck
    (TS 6: an interface is not a `Record<string, unknown>`) — a one-line type fix, no behaviour change.

### Gates (p9-0, 2026-10-21) — G0
Code HEAD bfb3085 (the docs commit after it changes no code). Ports: API 3401 (the rehearsal's previous-release API),
4401 (the spike's static server); DBs `ecms_platform_l90` (+ `_prod`), `ecms_t_l90_{fresh,a4,a3,a1,authz,wa,ops}`,
`ecms_t_l90prod`, the specs' own throw-away ones — all dropped.
- **Shared builds; everything typechecks:** `@ecms/shared` build; `apps/api` (specs included; the pre-existing TS 6 error
  of owner-reset.int.spec.ts fixed — int had it too); `apps/api/tsconfig.site.json`; `apps/web` app (`ngc -p
  tsconfig.app.json --noEmit`) and site; `e2e`. (`apps/web/tsconfig.spec.json`: 83 errors, the same count as int — the
  known node-types class, none new.)
- **Vitest, full, own DBs** (`PLATFORM_DB=ecms_platform_l90` migrated; `ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB=l90_*`;
  `--maxWorkers=5`, CADDY_BIN, git safe.directory per process): **499 files passed, 2 skipped; 5,262 tests passed, 20 skipped, 0 failed** (511 s). The first full run (before the last fixes)
  met 4 failures, each an expected consequence of the contract, fixed in 11580f0 / 913de78: platform 0002's spec lists
  the settings added without a migration (now `learning` too); platform 0014's spec compared the whole schema after
  `migrate` (now 0015 too: its tables are left out); the portal gate spec's principal (+ identityKind,
  learningNoticeVersion, learnerIds); host-guards' consoleOnly list (+ print/learning). New specs: shared `learning`
  (19), `test/learning/{gate.int (9), site-off.int (1), migration-0017.int (10)}`, menu «التعلّم» (4), the route
  inventory «التعلّم» (5).
- **Migrations, fresh:** every tenant migration on an empty `ecms_t_l90_fresh` and 0017 again (no error, NOTICEs only);
  `migrate --platform` (the CLI) on an empty `ecms_platform_l90`: `platform migrated (version 1792573815808)`, 16 journal
  rows, the CMS seed; a second run a no-op. `migration-0017.int`: from 0016 → 0017 / from 0014 → 0015, two reruns
  identical, a later migrate no-op.
- **Migrations from production's state:** `git archive fbb767a` (int = production d4e25bb + docs; npm ci, its own build):
  `migrate --platform` on an empty `ecms_platform_l90_prod` → `platform migrated (version 1792525319297)` (15 rows, the
  CMS seed: 30 pages, 8 globals, 12 categories, 31 posts), `provision --slug l90prod` → tenant at 0016 (17 rows), then
  production-like data (2 subjects, a teacher, a group, 50 students with guardian / own phones, 50 enrollments, 50
  October installments half paid, the portal on with 10 phone identities, their sessions, auth attempts and access-log
  rows). This branch's `migrate --all`: `platform migrated (version 1792573815808)`, `tenant l90prod migrated (version
  1792573653498)`, `0 failed`; journals 15 → 16 and 17 → 18; **every existing table's row count unchanged** (tenant 63
  tables → 85: the 22 `lrn_*`, lrn_settings 1 row OFF; platform 39 → 41); grants admin + learning:manage /
  learning:teach / quiz:grade, teacher + learning:teach / quiz:grade, assistant + quiz:grade, every other role as it
  was; the 10 identities `kind = 'phone'`. A rerun: nothing applied, counts identical; 0017's SQL run twice more by hand:
  `pg_dump --schema-only` identical (only pg_dump's random `\restrict` token differs); 0015's twice: no error.
- **The rollback rehearsal** (the previous release, fbb767a, on the migrated copy — a code identity present with its
  session, a PIN, a `code_verify` attempt, `lrn_settings` enabled, a published course + an all_students rule, the
  platform `learning` row listing the center): its API (`dist/main.js` on 3401) starts clean; boot 200 (the portal
  flags, no `learning`), PortalAuthConfig 200, a phone identity's `/api/portal/children` 200, **the code identity's
  `/api/portal/children` and `/api/portal/me` → 401 portal_no_access** (a null phone resolves to no student), the owner's
  login, `/api/auth/me`, the student and role searches, `/api/portal-admin/students/50` all 200; no error logged.
  **Its own portal specs** (27 files, 225 tests) on databases at 0017 / 0015 whose 0017 (rehearsal copy only) also
  inserted a code identity, its student, a PIN, a course + rule and a code_verify attempt: **221 passed, 4 failed — all
  harness artifacts**: three count / id assertions (`portal_identities` = 0; student ids shifted by the injected
  student) pass when rerun at 0017 without the injected rows (`auth/limits`, `data/perf`, `qa/enumeration`), and the
  old 0014 migration spec compares the admin role after `migrate` (to the latest) with the old SEEDED_ROLES and sees
  exactly 0017's three appended learning permissions.
- **Spikes:** S1 and S2 PASS (above); S3 and S4 deferred to P2 (the owner's decision).
- **OFF is byte-identical** (the specs above): the boot (with / without `?portal=1`, portal closed / open) and
  PortalAuthConfig the same bytes with the `learning` row missing, at its default, listing another center (and, for
  the config, listing this center while learning is not enabled); the site payload the same bytes with the row missing /
  default / another center / this center without a public course; every seeded role's menu without the item.
- **Production build:** initial 995.28 kB raw / 240.43 kB transfer (int 994.23 / 239.98); the same bytes after the dependencies were installed (nothing imports them: no TipTap, MathLive or KaTeX in any built chunk). Every learning screen is lazy.

### Ports, databases and the suggested grouping (Phase 9 P1 work packages)
Free blocks (avoiding 3000, 3300 / 4300, 3310–3312, 3391–3399, 3401, 4391–4399, 4401, 3491–3499, 3501, 8018). Every
WP uses its own throw-away databases: the platform DB below as `PLATFORM_DB` (create it, `migrate --platform` with this
branch), tenant test DBs `ecms_t_l9<x>_{a4,a3,a1,authz,wa,ops}` for `ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB`,
the specs' own `ecms_platform_*` / `ecms_t_*` — dropped when done; never another agent's.
| WP | Worktree / branch | API | web (ng serve) | fake Odoo | ecms-site | door (Caddy) | Platform DB |
|---|---|---|---|---|---|---|---|
| L-A1 access, settings, limits | `~/ecms-wt/s-l9-a1` `p9-a1` | 3410 | 4410 | 3510 | 3610 | 4610 | `ecms_platform_l9a1` |
| L-A2 learner identity | `s-l9-a2` `p9-a2` | 3411 | 4411 | 3511 | 3611 | 4611 | `ecms_platform_l9a2` |
| L-A3 authoring + files | `s-l9-a3` `p9-a3` | 3412 | 4412 | 3512 | 3612 | 4612 | `ecms_platform_l9a3` |
| L-A4 learner API | `s-l9-a4` `p9-a4` | 3413 | 4413 | 3513 | 3613 | 4613 | `ecms_platform_l9a4` |
| L-Q1 quiz engine | `s-l9-q1` `p9-q1` | 3414 | 4414 | 3514 | 3614 | 4614 | `ecms_platform_l9q1` |
| L-S1 site catalog | `s-l9-s1` `p9-s1` | 3415 | 4415 | 3515 | 3615 | 4615 | `ecms_platform_l9s1` |
| L-W1 content kit | `s-l9-w1` `p9-w1` | 3416 | 4416 | 3516 | 3616 | 4616 | `ecms_platform_l9w1` |
| L-W2 staff UI | `s-l9-w2` `p9-w2` | 3417 | 4417 | 3517 | 3617 | 4617 | `ecms_platform_l9w2` |
| L-W3 learner UI | `s-l9-w3` `p9-w3` | 3418 | 4418 | 3518 | 3618 | 4618 | `ecms_platform_l9w3` |
| L-C1 console | `s-l9-c1` `p9-c1` | 3419 | 4419 | 3519 | 3619 | 4619 | `ecms_platform_l9c1` |
| L-X infra | `s-l9-x` `p9-x` | 3420 | 4420 | 3520 | 3620 | 4620 | `ecms_platform_l9x` |
| L-P privacy and docs | `s-l9-p` `p9-p` | 3421 | 4421 | 3521 | 3621 | 4621 | `ecms_platform_l9p` |

**Suggested grouping (four agents; each group works its WPs in the order given, on ONE branch, using its first WP's
ports and DB):**
| Group | WPs (order) | Branch / worktree | Ports, DB | Shared files it touches (hunks only) |
|---|---|---|---|---|
| **api-core** | A1 → A2 → A4 | `p9-api` `~/ecms-wt/s-l9-api` | A1's (3410 / 4410 / 3510 / 3610 / 4610, `ecms_platform_l9a1`) | `cms/center/media.service.ts` (quotaLimits → LIMITS_RESOLVER), the comment in `packages/shared/src/site/center-blocks.ts` (comment only), `portal/data/access.service.ts`, `portal/contracts.ts` (linksFor's scopes), `portal/portal-auth.guard.ts` (the `learnerIds` / scope hunk only — **also Phase 8 A2's: whichever lands second rebases**), `portal/auth/{identities,limits}.ts` + new `code-sign-in.ts`, `portal-auth.controller.ts` (the code route), `portal-me.controller.ts` (PIN), `portal/portal-config.ts` (`learning?`), `test/auth/route-inventory.snap.txt` (-u) |
| **authoring+quiz** | A3 + Q1 (A3 first: Q1's quiz lessons need lessons) | `p9-aq` `~/ecms-wt/s-l9-aq` | A3's (3412 / … / 4612, `ecms_platform_l9a3`) | `core/storage/{object-store,spaces-store}.ts` (presign, multipart, ListParts, ranged GET), new `core/storage/learn-store.ts`, `test/fakes/fake-s3.ts` (additive), `import-export/**` (the question import target), `modules/marks/exams.service.ts` (a create helper), the snapshot (-u) |
| **web** | W1 → W2 → W3 | `p9-web` `~/ecms-wt/s-l9-web` | W1's (3416 / 4416 / … , `ecms_platform_l9w1`) | `angular.json` (assets), `scripts/sync-learning-assets.mjs` (new), `.gitignore` (the copied fonts), `packages/shared/src/learning/palettes.ts` (entries), `core/layout/menu.ts` (the learning item only), `features/portal/student/portal-tabs.ts` (the tab hunk), `features/portal/login/**` (the code hunk), `features/portal/home/**` (the redirect hunk), `public/i18n/portal/*` (learn keys) |
| **edges** | S1 + C1 + X + P (X and P first; S1 after api-core's A1 and A3 are on `p9-int`; C1 after A1) | `p9-edge` `~/ecms-wt/s-l9-edge` | S1's (3415 / … / 4615, `ecms_platform_l9s1`) | `cms/center/snapshot.ts` (the `learn` hunk), `site/center-handler.ts` (the `/learn*` route hunk), `packages/shared/src/site/paths.ts` (`...LEARN_SITE_PATHS` into SITE_PATHS, with X's matcher, one commit), `deploy/caddy/{common,center,files}.caddy`, `deploy/local-caddy/*`, `scripts/test/caddy*.spec.ts`, `features/admin/settings/platform-settings.page.ts` (one section entry), `public/i18n/platform/**`, the plans' limits validation hunk (`platform/**` plans service), the CMS seed (help articles hunk), `packages/shared/src/learning-notices.ts` (wording) |

**Merge order into `p9-int`** (the lead's): p9-0 → **api-core** (A1 first if split) → **authoring+quiz** → **edges** (X
and P can go any time; S1 and C1 need A1 / A3) → **web** (W1 any time; W2 needs A3 + Q1; W3 needs A2 + A4 + Q1). After
each merge: regenerate `route-inventory.snap.txt`, run the full vitest, the OFF specs above, and the portal suites.
Then L-Q (the integration QA, the adversarial review, the claims audit) and the R1 rollout (P1 code, switched OFF).

### Phase 9 P1 work-package ownership (exclusive; everything else read-only — the plan's §13.2 with step 0's files)
| WP | Owns |
|---|---|
| **p9-0 lead** | `packages/shared/**` (but W1's palette entries and P's notice wording), `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, `package.json` files + lockfile, `apps/api/src/{app.module.ts,config/env.ts}`, `deploy/api.env.example`, `apps/api/src/auth/{decorators,auth.module,boot.controller}.ts`, `apps/api/src/core/tenancy/tenant-context.ts`, `apps/api/src/learning/*.ts` (module, contracts, state, http, the two guards) and every WP module file's NAME, `apps/api/src/portal/portal-auth.guard.ts` (the play and principal hunks), `apps/api/test/learning/{gate.int,site-off.int,migration-0017.int}.spec.ts`, `apps/api/test/auth/{route-inventory.spec.ts,routes-of.ts,access-decisions.spec.ts}`, `apps/web/src/app/{app.routes.ts,core/context/app-context.ts,core/layout/{menu.ts,sidebar.ts,menu.spec.ts},features/form-extensions.ts,features/settings/center/roles.section.ts,features/portal/portal.routes.ts}`, `apps/web/public/i18n/{ar,en}.json`, `docs/{CONTRACTS,PHASE9-LMS-PLAN}.md` |
| **L-A1** | `apps/api/src/core/limits/**`, `apps/api/src/learning/{settings,access,retention}/**`, the `quotaLimits()` hunk of `cms/center/media.service.ts`, the `mediaQuotaBytes` comment of `packages/shared/src/site/center-blocks.ts`, `apps/api/test/learning/{access,settings,limits,retention}*.spec.ts` |
| **L-A2** | `apps/api/src/portal/data/access.service.ts`, `portal/contracts.ts` (the resolver's scopes), the scope hunk of `portal/portal-auth.guard.ts`, `portal/auth/{code-sign-in.ts (new),identities.ts,limits.ts}`, the code route hunk of `portal-auth.controller.ts`, `portal/auth/portal-me.controller.ts`, `portal/portal-config.ts`, `apps/api/src/learning/credentials/**`, `apps/api/test/portal/{scope,code}*.spec.ts` |
| **L-A3** | `apps/api/src/learning/{authoring,media}/**` (no video jobs), `apps/api/src/core/storage/{object-store,spaces-store,learn-store}.ts`, `apps/api/test/fakes/fake-s3.ts` (additive), `apps/api/test/learning/{authoring,uploads,images}*.spec.ts` |
| **L-A4** | `apps/api/src/learning/learner/**`, `apps/api/test/learning/learner*.spec.ts` |
| **L-Q1** | `apps/api/src/learning/quiz/**`, the import-target hunk in `apps/api/src/import-export/**`, a create-helper hunk in `apps/api/src/modules/marks/exams.service.ts`, `apps/api/test/learning/quiz*.spec.ts` |
| **L-S1** | `apps/api/src/cms/center/public-learn.ts` (new) + the `learn` hunk of `snapshot.ts`, `apps/api/src/site-kit/learning-render.ts`, `apps/api/src/site-kit/learn/**`, the route hunk of `apps/api/src/site/center-handler.ts`, `apps/api/test/site/learn*.spec.ts`, `e2e/site-learn.spec.ts`; with L-X, the `...LEARN_SITE_PATHS` line of `packages/shared/src/site/paths.ts` |
| **L-W1** | `apps/web/src/app/shared/{learning-content,learning-editor}/**`, the ENTRIES of `packages/shared/src/learning/palettes.ts`, `scripts/sync-learning-assets.mjs`, the `angular.json` assets hunk (+ `.gitignore` for the copied fonts) |
| **L-W2** | `apps/web/src/app/features/learning/**` (the placeholders, the student tab panel, `print/learning/*`), the learning item of `core/layout/menu.ts` (label / icon only), `apps/web/public/i18n/learning/**`, `e2e/learning-staff*.spec.ts` |
| **L-W3** | `apps/web/src/app/features/portal/learn/**`, `features/portal/student/portal-learning.tab.ts` + the tab hunk, the login code hunk, the home redirect hunk, the `learn.*` keys of `apps/web/public/i18n/portal/*`, `e2e/portal-learn*.spec.ts` |
| **L-C1** | `apps/web/src/app/features/admin/**` (the limits editors, the `learning` settings section) + its `public/i18n/platform/**` keys, `apps/api/src/platform/limits/**`, the plans' limits validation hunk, `apps/api/test/platform/limits*.spec.ts`, `e2e/admin-learning.spec.ts` |
| **L-X** | `deploy/caddy/{common,center,files}.caddy` (the CSP hunks, the `/learn` matcher, the `mediaMiss` widening), `deploy/local-caddy/*`, `scripts/test/caddy*.spec.ts`, `scripts/ops/learning-bucket.mjs`, `docs/OPS.md` «التعلّم»; with L-S1, the `...LEARN_SITE_PATHS` line |
| **L-P** | the WORDING of `packages/shared/src/learning-notices.ts`, `docs/{PORTAL,PRIVACY}.md` chapters, `docs/LEARNING.md` (new), the help articles (the CMS seed hunk), `docs/design/copy/learning/**` |
Every API WP regenerates `apps/api/test/auth/route-inventory.snap.txt` with `-u` (the lead regenerates it at each merge).

### Briefs (what each group's prompt needs besides «read docs/CONTRACTS.md "Phase 9 — step 0" fully»)
- **All groups:** the toolchain at the top of this file; branch from `p9-0` (until it is on int); never edit a p9-0 file
  outside your hunks (list them in your report; changes go to the lead with the diff); the OFF invariant and its specs;
  Egyptian MSA (docs/ARABIC-STYLE.md); never "Odoo" in a user-visible string («mediafish»; scripts/test/no-odoo-strings.
  spec.ts); learner DTOs pass `forbiddenPortalKeys` + `forbiddenLearnKeys(phase)` in every spec; commits end with the
  Co-Authored-By line; never merge into int, never push, never stash, never pkill (fuser -k); drop your DBs.
- **api-core (A1 → A2 → A4)** — read the plan §0 (F3, F6, F10, F13–F19), §2.1–2.2, §2.4–2.5, §3 (all), §4.1, §4.2's
  settings / access / grants / student-tab rows, §4.4 (all), §10.1–10.3 (notices, retention R40–R45), §11.6, §12.2, §13.2
  rows A1 / A2 / A4, §15.2 items 1, 2, 6; CONTRACTS «Phase 4 (portal) — step 0» (the guard, the resolver, sessions,
  notices, retention patterns) and «Portal erase action». Implement: LIMITS_RESOLVER (core/limits/**, the site-media
  hunk), COURSE_ACCESS over the two SQL functions (the rule matrix + query-plan specs), the settings / accept-notice /
  usage / access / learners / analytics / grants / student-tab routes (`learning/{settings,access,retention}/**`),
  retention; A2: the scopes (`linksFor` returning PortalLink with follow / study; `learnerIds` in the guard), code + PIN
  sign-in (`POST LEARN_SIGN_IN_PATHS.code`, the same timing floor, locks in portal_auth_attempts `code_verify`), PIN
  change, credentials (issue / reset / disable), `PortalAuthConfig.learning` (absent while closed: the gate spec pins
  it); A4: `learning/learner/**` (me, notice, courses, course, lesson, pdf via LEARNING_STORE, progress buffer + flush +
  drain, the guardian summary — the follow scope), the access-log rows (`learn`). Gates: every existing portal spec
  unchanged; the §3.3 table; the §3.4 gates; the walkers on every answer.
- **authoring+quiz (A3 + Q1)** — read §2.1 (courses, lessons, media, the bank and quiz tables), §4.2 (authoring, bank and
  quizzes), §4.3, §4.4's quiz / attempt rows, §5.1–5.2 (uploads and storage; video jobs are P2), §7.2–7.3 (validation),
  §8 (all; P1 parts), §9.1's publish checks, §11.2–11.4, §12.2–12.3, §13.2 rows A3 / Q1; CONTRACTS «Phase 5 — S1 Spaces
  + CDN media» (the stores, fake-s3) and the center-media pipeline in `cms/center/media.service.ts`. Implement: the
  course / unit / lesson / outline / publish routes (teacherScope everywhere), the content check (checkLrnDoc + KaTeX
  `throwOnError: true` over lrnDocFormulas + media resolution), uploads (PDF in P1; video uploads answer 409
  learn_video_off — the platform setting lists no video center), images, «ملفات التعلّم», STORAGE_QUOTA (the reservation
  race spec), LEARNING_STORE; Q1: banks, versioned questions, quizzes / pools / publications, attempts (seeded layout,
  deadline + grace, one-per-page cursor, autosave, the sweeper, scoreResponse at submit, review modes), the exams link
  (the exams.service hunk), the Excel import writer + template, the print DTO. Gates as §13.2.
- **web (W1 → W2 → W3)** — read §7 (all), §8.4–8.5 (the taker and review), §9.1–9.2, §12.5, §13.2 rows W1–W3, §15.2 item
  3; CONTRACTS «Phase 4 (portal) — step 0 / Web», «Web conventions», the spike results above (S1 / S2: imports, the
  mapper, fonts, gotchas). W1: `shared/learning-content/**` (renderer: one component per node, `katex.render` directive,
  LTR islands; no TipTap / MathLive), `shared/learning-editor/**` (TipTap + nodes + `toLrnDoc` / `fromLrnDoc`, the math
  popover with MathLive in its own dynamic import, palettes' entries, the cropper), `scripts/sync-learning-assets.mjs`,
  the bundle spec (no TipTap / MathLive in portal chunks); W2: `features/learning/**` + `print/learning/*` + the student
  tab + `public/i18n/learning/*` (+ `LRN_TID` keys), e2e `learning-staff*`; W3: `features/portal/learn/**`, the guardian
  tab, the code login, the home redirect, `portal.learn.*` keys (+ `LEARN_TID`), e2e `portal-learn*` (Chromium + WebKit,
  390 × 844). Keep `learningOpenGuard` / `learnOpenGuard`.
- **edges (X + P, then S1 + C1)** — X: §5.2's `files.caddy`, §9.3's paths, §11.1 (the CSP table: portal and staff
  directives only while the origins are set; pinned with and without the env), `scripts/ops/learning-bucket.mjs`,
  `docs/OPS.md` «التعلّم»; CONTRACTS «Phase 3 — Caddy» and «Phase 5 — S1». P: §6.7–6.8 (the honest limits and the claims
  rules), §10 (all), the two addenda's wording, `docs/LEARNING.md`, `docs/{PORTAL,PRIVACY}.md` chapters, the help
  articles, `docs/design/copy/learning/**`. S1: §9.3, §7.4 (the server renderer), §4.8; `cms/center/public-learn.ts`, the
  `learn` hunk of `snapshot.ts` (ABSENT unless open AND a public course — site-off.int.spec.ts must stay green), the site
  pages, `site-kit/learning-render.ts`, `/learn*` fail-open; C1: §2.4, §4.7 (P1 rows), §9.4 (P1 rows); the limits
  editors, the `learning` settings section, `platform/limits/**`, the plans' limits validation.

## Phase 9 — L-A2 (the portal guard's scope hunk; `portal/portal-auth.guard.ts` is also Phase 8 P8-A2's)

The plan's §13.2 etiquette: `portal/portal-auth.guard.ts` belongs to both Phase 9 L-A2 and Phase 8 P8-A2 (portal mobile);
**whichever lands second rebases onto the other**. Phase 9's L-A2 landed first (api-core 3ede982, on `p9-int` since
8f261f9). Its hunk, exactly (`git diff 5949e03 8f261f9 -- apps/api/src/portal/portal-auth.guard.ts`; p9-0's own hunks —
`play`, the principal's `identityKind` / `learningNoticeVersion` / `learnerIds`, `phoneE164: string | null` — are step 0's
and already in the file):
1. the module comment: «Phase 9 (p9-0): a code identity (no phone) follows nobody here; `learnerIds` (the study scope) is
   L-A2's hunk — empty until then — …» → «Phase 9 (p9-0 + L-A2's scope hunk): the identity's two scopes
   (data/access.service.ts identityReach): `studentIds` = the follow scope (a code identity follows nobody), `learnerIds` =
   the study scope while «التعلّم» is open for the center; the guard answers portal_no_access only when both scopes are
   empty.»;
2. one import: `import { identityReach } from './data/access.service.js';`;
3. the identity select gains `studentId: portalIdentities.studentId` (after `kind`);
4. the scope lines — before:
   ```ts
   const resolver = this.accessResolver();
   // a code identity (Phase 9: no phone) follows nobody; its study scope is L-A2's (learnerIds, empty until then)
   const studentIds = resolver && identity.phoneE164 ? await resolver.studentIdsFor(db, identity.phoneE164, state.settings) : [];
   const learnerIds: number[] = [];
   ```
   after:
   ```ts
   // Phase 9 (L-A2): both scopes — the follow scope (studentIds: every existing route, exactly the rule before Phase 9)
   // and, while «التعلّم» is open for the center, the study scope (learnerIds); a code identity follows nobody
   const { follow: studentIds, study: learnerIds } = await identityReach(db, this.accessResolver(), identity, state.settings, c.tenant.id);
   ```
   (`if (!studentIds.length && !learnerIds.length) throw portalError('portal_no_access')` and the principal are unchanged.)
`identityReach()` (portal/data/access.service.ts, L-A2's file) is the single rule both callers share (the guard and the
sign-in): with a resolver that knows `scopesFor` AND learning open for the center (`studySettingsFor`: the platform lists it
+ `lrn_settings.enabled`; fail-closed) → `scopesFor()`; otherwise exactly the rule before Phase 9 (a phone's
`studentIdsFor`, a code nobody). P8-A2 rebasing onto this keeps the `identityReach` call wherever its own hunk computes
`studentIds`; a mobile principal that adds fields adds them next to `learnerIds`.
**The other portal files P8-A2 also owns that p9-int touched** (rebase the same way): `portal/data/portal-erase.ts`
(`linkedStudents` = |follow ∪ study| through identityReach — b44d49f) and `portal/auth/portal-staff.service.ts`
(`issueLink`'s check through `this.auth.reach()` — b44d49f); plus L-A2's `portal/auth/{limits,portal-me.controller}.ts`
hunks (api-core).

## Phase 9 — integration (`p9-int`, L-Q: stage 1 = api-core + authoring+quiz; from p9-0 5949e03)

`p9-api` a05276e (api-core: A1 → A2 → A4) then `p9-aq` 464cc33 (authoring+quiz: A3 + Q1) merged `--no-ff` into `p9-int`
(worktree `~/ecms-wt/s-l9-int`, from p9-0 5949e03), the lead's known items fixed and two items added by the coordinator
(11, 12), every gate on the stage-1 HEAD. Stage 2 (edges, then web) merges on top of it. Ports: API 3422, `ng serve` 4422,
fake Odoo 3522, ecms-site 3622, door 4622. DBs: `ecms_platform_l9int` (the vitest admin DB, migrated), tenant test DBs
`ecms_t_l9int_{a4,a3,a1,authz,wa,ops}`, the door stack's `ecms_platform_l9int_e2e` + its `ecms_t_l9int_e_*` centers, the
specs' own throw-away ones — all dropped at the end of stage 1.

### The merges
- **p9-api → 8f261f9:** one conflict, `apps/api/test/whatsapp/qa/zero-change.int.spec.ts` — both added a «التعلّم» EXPECTED
  entry: p9-0's kept (5949e03: two entries, the learning keys compared last), p9-api's single entry dropped. The route
  snapshots regenerated with `-u` (identical to p9-api's).
- **p9-aq → 83c2d60:** conflicts in the two generated snapshots only (`route-inventory.snap.txt`, `route-surfaces.snap.txt`:
  both branches appended learning routes) — regenerated with `-u` on the merged tree, never hand-merged. No other file was
  changed by both branches; the merged tree typechecked at once.

### The known items
1. **Generated snapshots** — `route-inventory.snap.txt` and `route-surfaces.snap.txt` regenerated with `-u` after each
   merge and after item 11 (49403ce: the three quiz reads lose `can=`). Never hand-merged.
2. **Zero-change spec** (20e7198) — p9-0's version kept; the duplicate dropped at the merge. Running it on the merged tree
   found 12 rows p9-0 could not foresee: A4's `GET /api/portal/learn/me` (a staff token: 401 `token_invalid`; production
   404 `not_found`) — `/api/portal/learn/*` joins the learner-routes row. And p9-0's «compared last» sort never applied:
   the recording's keys read `<step> <who> GET <path>`, the regex was anchored at `^GET` — unanchored now.
3. **Retention wiring** (cd7afcb) — `LearningAuthoringModule.onModuleInit` registers
   `registerLearningRetentionStep(LRN_FILES_RETENTION_STEP)` (from `../retention/retention.js`, A1's); `learningFilesDaily`
   and A3's own daily hook are gone, so R44 runs ONCE a day per center, inside A1's pass (LearningSettingsModule's daily
   hook → `purgeLearningData` → its steps). One addition to A1's seam: `LearningRetentionStep.batchSize?` — a step may
   cap its batch (R44: `LRN_FILES_RETENTION.batchSize` = 200, one store call per row), so A1's budget (checked between
   batches, 20 s) keeps its meaning; without the cap A1 would have handed R44 batches of 2000 store calls. Spec
   (`uploads-retention.int` «R44 on the daily center pass»): the modules' registrations (twice: still one step), then the
   daily pass as MonthlyBillingJob runs it — a store that fails every delete sees ONE attempt per pass (two passes, two
   attempts; the row waits), the store back → the next pass purges it; `purgeLearningData().extra` = `{lrnFiles}`. A1's
   own `retention.int` now reads `extra: {lrnFiles: 0}` (its learning world's app registers R44 at start; b34724f).
4. **The optional seams are real** (d454cdb, cfee1bd) — in one graph LIMITS_RESOLVER (A1's LimitsModule) is what A3's
   STORAGE_QUOTA and media service hold, COURSE_ACCESS (A1's LearningSettingsModule) what Q1's attempts service holds.
   Spec `test/learning/integration-seams.int.spec.ts` (3): the instances are the providers (and LEARNING_STORE the
   learner controller's); an active plan's `learningStorageBytes` = 1000 refuses a 2000-byte PDF (409
   `learn_quota_exceeded {limit: 1000}` — the fallback would read the 5 GiB default) and the upload starts once the plan
   goes; a spy on the injected CourseAccessService sees the quiz's access call and its «no» closes a quiz the SQL opens
   (403 `learn_no_access`). **The fallbacks stay** (the plan does not say to remove them), documented as unused in the
   app: `storage-quota.ts`, `media.service.ts`'s constructor, `attempts.service.ts`'s `canStudyUnitSql`,
   `learning-quiz.module.ts`'s header.
5. **The real study scope** (d454cdb) — `quiz-engine.int` and `quiz-learner.int` run on the REAL resolver
   (PortalModule's PortalAccessService) and L-A2's guard: the world's identity is the guardian's phone, studying while
   `guardians_can_study` (`authoring-harness.ts guardianStudies()`); the simulated `STUDY_SCOPE_PROVIDER` / `studyScope`
   are gone. Two expectations follow the real rule: «outside the study scope» = guardians_can_study off (the guardian
   still follows: 404 `portal_student_not_found`), «another student's attempt» = a second child of the same guardian;
   and a SUSPENDED student is outside both scopes (the portal's and learning's statuses are `active`) → the guard's 401
   `portal_no_access` first — the course rule's 403 `learn_no_access` is now exercised by removing the course's rule.
6. **A4's PDF link** (cfee1bd) — LEARNING_STORE is REQUIRED in the learner controller now (LearningLearnerModule imports
   LearningAuthoringModule; a graph without it fails at boot instead of answering 409); `learnPdf()` builds the link with
   A3's `pdfLink(key, title, disposition, store)` (one Content-Disposition rule: an ASCII `filename` + the UTF-8
   `filename*`; the store passed in), and A4's `docMediaOf` copy is gone for A3's `docMediaFor`. `learner.int`: through
   the API a ready PDF's link is the local store's HMAC'd URL, which A3's `/api/public/learn-files/:token` serves (the
   bytes, `application/pdf`, the lesson's disposition); 409 `learn_media_not_ready` only for a file not ready.
7. **The guard note** — «Phase 9 — L-A2» just above (the exact hunk; P8-A2 rebases).
8. **api-core's unlisted edits in `portal/auth/portal-auth.service.ts`** (reviewed adversarially): `requestCode`'s
   `deliver`, `signIn` and `refresh` go through `reach()` = `identityReach()`; `me.studentCount` stays the follow scope.
   - **Learning NOT open** (never listed, listed nowhere, listed but switched off, a read failure): `studySettingsFor()` is
     null → `resolver.studentIdsFor()` — the very call the code made before — so `deliver`, the sign-in's
     `portal_no_access` / `portal_link_invalid`, the refresh's end and `studentCount` are unchanged for phones; a code
     identity (no phone) reaches nobody. The one difference is a read: every portal call (the guard) and every sign-in /
     refresh now reads the platform setting `learning` once (uncached by design: unlisting a center takes effect on the
     next call) — no answer changes; the request's timing does not depend on the phone (the read happens for every
     phone, linked or not, and the answer leaves after the floor).
   - **Learning open:** a phone signs in while it follows OR studies (`portal_link_invalid` checks the union), its
     `studentCount` is its follow scope (0 for a number that only studies), its refresh lives while it studies; the follow
     scope itself is the pre-Phase-9 rule exactly.
   - `loadIdentity` / `identityAtSignIn` return `kind` + `studentId` (`RETURNING` widened) — `portalMe()` reads only
     phone, lang and notice: the `me` shape is unchanged.
   - Spec added: `test/portal/scope-off.int.spec.ts` (5), on the learning world with the REAL resolver (the portal auth
     specs' FakeResolver has no `scopesFor`, so they never took L-A2's path): for each closed state, every phone's
     `identityReach` = `{follow: studentIdsFor, study: []}` = the answer of a resolver without `scopesFor` (the code
     before L-A2); codes delivered only to following phones; verify / refresh `me` identical (`studentCount` = 1 for the
     guardian, the blocked / suspended / archived children not counted); a staff link only for a following pair; the
     erase's `linkedStudents` 0 for the number that would only study. And with learning open, the FOLLOW scope =
     `studentIdsFor` for every phone × 6 portal settings × 4 learning settings (120 cases).
9. **Known gaps — both fixed** (b44d49f; small, portal files, the rule before Phase 9 while learning is closed):
   - the portal erase's `linkedStudents` = |follow ∪ study| through `identityReach` (the number can sign in again while it
     studies; staff are told so);
   - a staff login link for a pair that only studies (a student's own number while `allow_students` is off, learning
     open) is issued — the redeem already accepted follow ∪ study. `issueLink` asks the follow scope first, as before, and
     the study scope only for a pair it does not follow (b34724f: `whatsapp/send/portal-link.int`'s stand-in auth service
     has no `reach`, and needs none).
   Specs: `scope-off.int` (closed: 422 `portal_phone_not_linked`, `linkedStudents` 0; open: the link issued and redeemed,
   `studentCount` 0, `linkedStudents` 1; switched off again: 0 and 422).
10. **Flaky tests (not fixed here):** `billing-saas/faults/transport.int` is flaky under load (passes alone);
    `pos/pos-http.int` and `core/refresher.int` were fixed on int by small-fixes, which is not on p9-0 — see the gates for
    what this run met.

### Added by the coordinator
11. **Graders reach the quizzes they grade** (49403ce) — `GET quizzes`, `GET quizzes/:id` and `GET quizzes/:id/attempts`
    take `learning:teach` OR `quiz:grade` (canTeach || canGradeQuiz; `learning:manage` too). `@Can` cannot say «or»:
    the three routes carry no `@Can` and are handler-checked by `quizReaderScope()` (authoring/scope.ts), the services'
    first statement (403 `forbidden` before any read; LearningGateGuard and SubscriptionAccess as before). The record rule
    is unchanged: a teacher-limited user (the `teacher` role) sees only the quizzes of their own teacher (`teacher_id`),
    another's → 404 `learn_item_not_found`. Every quiz write and the print stay `@Can(learning:teach)`; the attempt's
    detail, grade, void, reopen `@Can(quiz:grade)`. Specs: route-inventory «التعلّم» (`HANDLER_CHECKED` + the three
    routes; a new rule pins no `@Can` on them, the writes' `learning:teach`, the attempts' `quiz:grade`), access-decisions
    (the reads untagged reads, the writes untagged writes), `quiz-engine.int` «graders reach the quizzes they grade» (2):
    the assistant (quiz:grade only) lists, opens a quiz and its attempts, opens and grades an attempt, and gets 403 on
    every quiz write, the print, the banks and the questions; the front desk 403 on the reads; a teacher-limited grader
    with quiz:grade only lists its own teacher's quizzes, 404 on another's (quiz and attempts), 403 on a write.
12. **A new course is `portal`** (d2dec3f) — `LRN_DEFAULT_VISIBILITY = 'portal'` (@ecms/shared learning/dto.ts) is the
    create's default (`courses.service.ts`) and the column's: `lrn_courses.visibility DEFAULT 'portal'` in the UNRELEASED
    `tenant/0017_learning.sql` (production has not run 0017: R1 is after L-Q), `tenant.schema.ts` and the 0017 snapshot.
    0017 creates the table `IF NOT EXISTS`, so a dev / test DB migrated earlier keeps `'public'` as the column's default
    (only raw SQL inserts would see it; the API always writes the value). Listing on the public site is an explicit
    choice. Specs: `authoring.int` «a new course's visibility» (the default `portal`, `public` when asked, a portal
    course's publish asks none of the public site's checks, `information_schema` reads `'portal'::text`); the publish
    checks' course now asks `public` explicitly. **The web group** preselects `portal` in «مقرر جديد»
    (`LRN_DEFAULT_VISIBILITY`); **the edges group (L-S1)**: a course written by raw SQL without a visibility is no longer
    public — the site specs set `'public'` explicitly.

### The gates (stage 1, code HEAD b34724f)
- **Typechecks** clean: `@ecms/shared` build; `apps/api` (specs included); `apps/api/tsconfig.site.json`; `apps/web` app
  (`ngc -p tsconfig.app.json --noEmit`) and site (`tsconfig.site.json`); `e2e`.
- **Vitest, full, own DBs** (`PLATFORM_DB=ecms_platform_l9int` migrated; `ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB=l9int_*`;
  `--maxWorkers=4`, CADDY_BIN, git safe.directory per process): **519 files passed, 2 skipped; 5,457 tests passed, 20
  skipped, 0 failed** (658 s). The first full run (d2dec3f, `--maxWorkers=5`, load average ~12 with the other groups'
  runs on the machine) met two real failures, fixed in b34724f (A1's `retention.int` expecting `extra: {}`; the WhatsApp
  link spec's stand-in auth service without `reach`), plus load-only failures, each green rerun alone: eight files'
  `afterAll` hooks past 10 s dropping their databases (`center-site/{pages,refresher,starter-connection,starter}.int`,
  `platform/migration-000{6,7}.int`, `portal/migration-0014.int`, `storage/media-parity.int`: 43 / 43 alone) and
  `portal/qa/enumeration.int`'s timing p90 (6 / 6 alone). `billing-saas/faults/transport.int`, `pos/pos-http.int` and
  `center-site/refresher.int` passed in the second full run (no small-fixes needed this time; still flaky by nature).
- **The OFF specs, verbose:** `learning/gate.int` 9 / 9, `learning/site-off.int` 1 / 1, `core/layout/menu.spec` 46 / 46
  (unchanged files); every existing portal spec (`apps/api/test/portal/**`, the A2 specs and `scope-off` included) green in
  the full run; **zero-change** 3 / 3; `scripts/test/arabic-lint` 2 / 2; `no-odoo-strings` 4 / 4.
- **e2e through the door** (center_site; API 3422, ecms-site 3622, fake Odoo 3522, door 4622; `E2E_PLATFORM_DB=ecms_platform_l9int_e2e`;
  production web build): `portal` + `portal-admin` with `E2E_PORTAL_API=1` **19 / 19**; `portal-qa` (its own config,
  Chromium + WebKit iPhone 13) **7 / 7**. The first portal run: `portal` B could not read the fake Odoo's codes
  (`DOOR.odooUrl` defaults to API port + 200 = this worktree's ecms-site port: set `E2E_ODOO_URL`), and portal-admin's
  «بوابة أولياء الأمور» header test ran past its 60 s waiting on the refresher under load — both green on the rerun.
- **Production build:** initial **995.28 kB** raw / 240.43 kB transfer (= p9-0: every learning screen still lazy).

### Stage 1b — the edges merge (`p9-edge` 661a2e1: L-X, L-P, L-C1, L-S1)
- **p9-edge → f06d33a** (`--no-ff`, onto the stage-1 HEAD b05286e): conflicts in the two generated route snapshots only
  (C1's `GET` / `PUT /api/platform/tenants/:id/limits`) — regenerated with `-u`. The edges branch had p9-0 only up to
  031879e and never touched the zero-change spec, so p9-int's version (p9-0 5949e03 + item 2) stays as it is. Its
  intermediate merges of A1 (2c0b28d) and A3 (151a7e5) were already ancestors of p9-int. The merged tree typechecked at
  once.

13. **e2e** (fbf4e6b) — `site-learn` joins `DOOR_ONLY` and `admin-learning` joins `BOTH` (playwright.config.ts). Their
    first door run (center_site, this worktree's ports and `apps/api/.env`) found three spec bugs, fixed: `site-learn`
    expected NO renderer header on `/learn/<slug>` after «التعلّم» went off — but `/learn*` are SITE_PATHS since L-X, so
    the answer is ecms-site's own fail-open (the SPA's bytes WITH `X-ECMS-Renderer: site`, center-site.spec's rule);
    `admin-learning` looked for an `<input>` inside the add-center picker's test id (the m2o autocomplete puts the id on
    its input) and signed in at 390 px (the sign-in helper waits for the sidebar, a drawer there: now 1440, then 390).
    And `site-learn` logs console errors until W1 lands: `/media/katex/katex.min.css` is W1's
    `scripts/sync-learning-assets.mjs` output (not on p9-int yet) — the run copied KaTeX 0.19.0's css + 20 woff2 fonts
    into the web build by hand (build output only, nothing committed). Result: **admin-learning 4 / 4, site-learn 4 / 4**.
14. **Zero-change** (701eb3d) — rerun on the merged tree with p9-0's learning entries: **3 / 3**. The edges group's
    «notifications digest» difference is not a learning change: the API's first daily center pass (monthly-billing.job.ts,
    5 s after the start) delivers the dues digest and yesterday's session digests as notifications, and whether a build's
    sweep reaches `GET /api/notifications` before or after them is a race — later on this branch, whose ~110 learning
    GET routes come first in the sweep's sorted order. The spec now waits, in each build, for the pass's line («monthly
    charges <date>: N center(s)…», in both builds' code) before the scenario reads anything; no EXPECTED entry needed.
15. **Site refresh on course changes** (32124cb) — the simpler correct one: SiteDataRefresher's activity check
    fingerprints the `learn` catalog's sources (`LEARN_FINGERPRINT_SQL`: count + max(updated_at) of lrn_courses,
    lrn_units, lrn_lessons, the image rows of lrn_media, and lrn_settings' switch), read only where tenant 0017 ran
    (`to_regclass('public.lrn_courses')` in the base fingerprint; a center on an older schema keeps the base one). Every
    A3 write moves its row's `updated_at` (a delete moves a count), so publish, unpublish, edit, archive, visibility
    changes, lesson / unit edits reach a published site within a pass while staff work in the center — no hook in A3's
    write paths. A learning change of a non-public course only costs an «unchanged» refresh. Spec
    `test/site/learn-refresh.int.spec.ts`: a public course published, edited, a lesson added, the course made
    portal-only — each marked and rewritten into `learn` (gone at the end), nothing else marked. OPS §15.4 updated.
16. **Learning availability** (32124cb) — saving the platform setting `learning` marks (after the commit) the published
    centers whose `learningAvailableFor` changed, reason `learning` (`markLearningSites`, like `markPortalSites`; the
    video list is not the catalog's). Spec: platform-admin `settings.int` «saving `learning` marks…».
17. **Header link — built** (65a471a) — «التعلّم الإلكتروني» / “Online learning” closes the header menu (and the
    phone menu) while the snapshot's learn catalog lists a course: `CenterModel.learnCourses` (slug + title, parsed from
    `payload.learn.courses`), `headerNav()` appends `/learn` (`/en/learn`) after the menu's own cap, never twice. A
    snapshot without `learn` renders not one byte more (`site-off.int` 1 / 1 unchanged; `learn-pages` pins the same bytes
    with an empty catalog too). Specs in `learn-pages.spec.ts` (2).
18. **Inquiry form — built** (65a471a) — `?learn=<slug>` joins the center pages' query keys (`PAGE_QUERY_KEYS`; such a
    page is never cached); the inquiry form's message starts «أودّ الاستفسار عن الاشتراك في المقرر الإلكتروني «…».» /
    “I would like to ask about joining the online course “…”.” with the course's title FROM THE SNAPSHOT (an unknown or
    hostile slug names nothing — the page's bytes are the plain page's). No API or DTO change (the message field).
    Specs in `learn-pages.spec.ts` (2).
19. **Registry label** (7b407b4) — `saas-plan.limits` reads «حدود الباقة» / “Plan limits” (C1's wording), not «(للعرض
    فقط)» / “(not enforced)”.
20. **The publish check's learn budget — open item.** The center pages' publish check (cms/center/publish-check.ts)
    reports per-page issues; reporting how many courses the budget left out needs a new issue kind in the shared DTO
    and the builder's UI — not trivial. `learnBudget()` / `fitLearn()` are exported for it.

### Added by the coordinator (W3's findings)
21. **«اختبارات متاحة» vs reachable()** (c36b60a) — ONE rule, `learning/learner/lesson-state.ts`: `courseGates()` (the
    outline + its gates: access, the unit's then the lesson's release — `drip` included —, sequential with free previews
    exempt and pending buffer reports counted) and `reachableQuizLesson()` (a published `quiz` lesson of a published
    course whose gate is not locked). `AttemptsService.reachable()` keeps the errors (404 / 403 / 423 {opensAt | after})
    but decides through it, and `upcomingQuizzes` lists only the candidates it opens (candidates = published quizzes with
    a live publication and a published quiz lesson in an open course, in their window; the course named is the lesson's).
    Two rule changes follow, both the outline's (A4) and the plan's: a `drip` release now opens a quiz lesson N days after
    the first open (Q1 kept it locked), and the sequential rule exempts free previews. Q1's SQL fallback for a graph
    without COURSE_ACCESS is now a `new CourseAccessService()` (the same SQL function). Specs:
    `test/learning/quiz-lessons.int.spec.ts` «اختبارات متاحة…» (no lesson: not listed, intro 404; a lesson: listed and
    200; a future unit release / the sequential rule: off the list, intro 423 {opensAt} / {after}; the lesson gone: off);
    `learner.int`'s catalog check now adds the lesson first (it listed a lesson-less quiz: the bug);
    `integration-seams` spies `forStudent`.
22. **A quiz lesson done by its attempts** (c36b60a) — derived, never written: `lessonDoneSql()` = progress completed, or a
    quiz lesson with a finalized attempt of its quiz that is not void (FINAL_ATTEMPT_STATUSES: submitted,
    auto_submitted, graded). The plan's completion rule asks no passing score (`passPct` only labels a result «ناجح»;
    §8.3, §4.4), so none is asked. Used by the outline (✓, the sequential rule, progressPct, the lesson view's
    `progress` with the first submit's time), the course cards, the guardian's summary, and the staff's learners list,
    student tab and analytics (a quiz lesson's funnel: students with a non-void attempt / with a finalized one). Spec
    `quiz-lessons.int` «…done by its attempts»: in progress → open; submit → done, 67 % → 100 % on the outline, the card,
    the summary and the staff's list, the lesson view `completed`, no lrn_progress row; void → open, 67 %.

### Stage 2 — the web merge, int, and the full QA
- **p9-web → 876d1d5** (`--no-ff`, b521ef8: W1–W3 and their authorized shared hunks — apps/web/package.json's
  sync-learning-assets pre-hooks, scripts/release.sh line 17, the front-door.spec regex, OPS §4.6, the palettes' entries,
  LRN_TID / LEARN_TID, portal-tabs, the portal login's `?code` / `?next`, the portal home, the portal i18n): no
  conflict; the route snapshots regenerated with `-u`: unchanged.
- **int (5372509) → 7036b53** (`--no-ff`: small-fixes cb4cb23, the top-bar a11y fix 4cbd776, docs), so p9-int → int is
  clean: `owner-reset.int.spec.ts` (both fixed one TS 6 typing: int's line) and docs/CONTRACTS.md (both appended after
  «Owner password reset»: both kept, «Small fixes 2026-10-21» first).

#### The adversarial security review (plan §11; two independent read-only reviewers, findings verified, each fix with a spec)
Fixed:
- **S1 (high) — the full review's key while attempts still run** (8d948cf): `full_after_close` opened on `status =
  closed` alone, but a close leaves running attempts their own deadline (up to 4 h) + grace — a student who submitted
  could read the key and pass it on (or read it while taking a second attempt). Now `fullReviewOpen()`: the quiz closed
  by its CURRENT state (`closed`, or the live publication's `availableUntil` + graceSec passed) AND no attempt of it
  still writable. Spec `quiz-learner.int` «…the key waits while any attempt…».
- **S2 (medium) — an old publication's window** (8d948cf): the review judged «closed» by the attempt's own publication;
  a teacher who extended the window (publication 2) left v1's attempts showing the key while the quiz ran. Now the live
  publication (S1's rule). Spec «…follows the quiz's LIVE window…».
- **S3 (medium) — stored choice ids undid the shuffle** (8d948cf): learners received `c1…c10` as stored (the author's
  order; the Excel import's «أ» is c1). Now learners name choices by PLACE (`c1` = the first shown), translated through
  the attempt's `perm` both ways (view, autosave, next, review incl. the key); stored and scored by the stored ids; the
  staff's detail keeps the stored ids. Spec: the walkers' attempt asserts places on the wire and stored ids in
  `lrn_attempt_answers`; every quiz spec now answers by place (`place()`).
- **S4 (medium) — a classmate could throttle another's autosave** (8d948cf): the 60-a-minute bucket was keyed by the
  bare attempt id (sequential, repeated in every center) and counted before the ownership check, on a `@SkipThrottle`
  route. Now per center and only after `writable()`. Spec «…a classmate's requests on another student's attempt id…».
- **S5 (medium) — parallel PIN guesses** (d81369b): N concurrent wrong PINs for one code all passed the lock check
  before any failure was recorded. Now check → scrypt → record under `pg_advisory_xact_lock(hashtext('lrn_code:'||hash))`
  (other codes never wait). Spec `code-sign-in.int` «parallel guesses…»: 15 at once → ≤ 10 invalid, the rest locked,
  then even the right PIN is locked.
- **S6 (low) — file tokens in logs** (d81369b): `/api/public/learn-files/<token>` (a 5-minute PDF link, a 1-hour upload
  PUT) reached the API's request log and Caddy's access log. Now `SECRET_PATHS` (`:token`) and `log_skip @learnFiles`
  in api.caddy. Specs `redact-path`, `caddy-learning` (+ the Release 0 fold in `caddy-harness.ts`).
- **S7 (low) — completing an expired upload** (d81369b): past its 24 h an upload's reservation stops counting, but it
  could still complete and settle bytes nobody reserved. Now 404 `learn_item_not_found` past `upload_expires_at`. Spec
  `uploads.int`.
- **S8 (low) — an unreleased free preview on the public site** (d81369b): `/learn/<slug>` showed a preview whose unit or
  lesson release was in the future (the portal kept it locked). Now only previews released today (Cairo; `drip` /
  `session` never public). Spec `learn-catalog.int`.
Open (with the risk):
- **O1 (medium, cost; only with the learning bucket, R3):** a single-PUT presigned URL stays valid for its hour after
  `complete`, and Spaces does not bind its size (aws4fetch cannot sign `content-length`): a teacher could PUT a bigger
  object to the same key after the size check, uncounted. Not reachable in R1 / R2 (no bucket: the local store cuts
  every PUT at its token's byte cap). Before R3: sign the length (a hand-built SigV4 with `content-length` signed, or a
  POST policy with `content-length-range`), or copy to a fresh key at completion and delete the upload key.
- **O2 (low):** the per-address code-sign-in limit hashes the full IP — an IPv6 /64 gives many addresses (the per-code
  lock, now race-free, still caps guesses at 10 an hour per code).
- Design notes, not bugs: with `answers_after_submit` and several attempts, right / wrong per item reveals a
  true / false key and, over attempts, an MCQ's (the plan's mode); publishing a closed quiz again after its full review
  lets students retake it knowing the key — the staff help could warn.
Checked and clean (the reviewers' lists): the strict LrnDoc schema on every write (course, lesson, quiz, question,
the Excel import at commit), KaTeX `trust: false` / fresh macros / limits, the server renderer's escaping and the
JSON-LD, the SPA renderer (no innerHTML / bypassSecurityTrust), the editor's paste (links href-only; the server is the
boundary), the attempt view (no key / correctness / score / explanation; cursor mode), docMedia per phase, the intro and
result per review mode, the print DTO (teach + `?key=1`), the learner web calling LEARN_PATHS only; teacher scoping in
authoring, media, banks (shared ones read / draw only), pools, publishing, exam links (own groups), access rules (money
rules need canSeeBalances), grants, credentials (never a teacher; reset / disable end sessions), the learner routes'
`learnerIds` and the summary's `studentIds`, cross-tenant (audiences, per-database buffers, local tokens bound to
tenant + key prefix), learn-store paths and its HMAC (160 bits, constant time, expiry / method / tenant / byte cap),
Content-Disposition, `?next=` (portal paths only), `?code=` (fills a box), the CSP (`script-src` unchanged; learning
origins on center hosts only), no PIN / code / phone / presigned URL in any log line.

#### The claims audit (help article, both addenda, LEARNING.md, claims.md, the site copy, the staff / learner / console i18n)
69 true, 9 false (all fixed in d6c5cad), 8 unverifiable (legal / owner: controller and processor wording, the
center's confirmations, the platform's duties, the annex still to be drafted, the requests process, and the hosting
sentence — PDFs stay on the server's disk until the learning bucket exists). Fixed: the privacy addendum recorded «the
parts they watched or read» (reading is never measured: «the parts of a video they watched»); the processor addendum's
who-sees-all-courses list (non-teacher staff with «إعداد المقررات…» or «تصحيح…» see every course too); LEARNING.md's
«Who sees my child's answers?» (guardians see scores; answers only with «يستطيع ولي الأمر فتح الدروس»); the staff
hints for «السماح بالتنزيل» (a button, not a protection), «معاينة مجانية» (not for a hidden course; two on the site),
the completion share (YouTube lessons only; text / PDF by «تم»), access with no rule (previews still open), a PIN
reissue (only code sessions end), the publish check's «media_not_ready» (any lesson's file). The help article, the
retention numbers (R40–R45 and R44's 7 / 2 days), the review modes, the PIN rules and every quoted label match the code;
no P2 / P3 capability is offered as available; no "Odoo" in visible text.

#### Also at stage 2
- **axe with the shell** (a40501a): W2's helper left the top bar and side bar out (the brand-link mismatch int 4cbd776
  fixed) — now nothing is left out; axe added to `site-learn` (every `/learn` page, AR / EN, 1440 / 390) and
  `admin-learning` (the limits card and dialog, 1440 / 390; Settings → «التعلّم»).
- **PIN change e2e** (a40501a): `portal-learn` 7 «تغيير الرقم السري» — Chromium and WebKit.
- **learning-off** (0f780ac, door-only): the OFF invariant in a browser on a center not listed (portal on, site
  published): no «التعلّم» in the staff app, the portal or the website; 0 console errors.
- **The Release 0 Caddy comparison** (0cf51fa) folds the learn-files `log_skip` with the learning body hunk.

#### The gates (final HEAD)
Code HEAD 0f780ac (the docs commit after it changes no code). Ports 3422 / 4422 / 3522 / 3622 / 4622; DBs
`ecms_platform_l9int` + `ecms_t_l9int_{a4,a3,a1,authz,wa,ops}` (fresh), `ecms_platform_l9int_e2e` (+ its centers),
`ecms_platform_l9int_bill`, `ecms_platform_l9int_prod` + `ecms_t_l9int_p_l9intprod` — all dropped at the end.
- **Typechecks** clean: `@ecms/shared` build; `apps/api` (specs included); `apps/api/tsconfig.site.json`; `apps/web` app
  (`ngc -p tsconfig.app.json`) and site; `e2e`. (`apps/web/tsconfig.spec.json`: 17 errors, all in non-learning specs —
  sse, subscription-view, attendance-sheet, website-models, wa-send —, the known class; int has them too.)
- **Vitest, full, fresh DBs** (`--maxWorkers=4`, CADDY_BIN, git safe.directory per process): **545 files — 542 passed,
  2 skipped, 1 failed; 5,686 tests — 5,662 passed, 23 skipped, 1 failed** (700 s). The one: `scripts/test/caddy-media`'s
  media-miss check (a real Caddy on the fixed port 4999 answered 403 under the parallel load) — **11 / 11 alone**. The run
  before (on a40501a) met caddy / caddy-center-site's Release 0 comparison (the new learn-files `log_skip`: fixed in
  0cf51fa); the stage-1b run, `money-flow-sink-cart` (a 503 from the fake Odoo under load, green alone).
- **OFF:** `learning/gate.int`, `learning/site-off.int`, `core/layout/menu.spec`, every portal spec, `zero-change`
  (+ its documented daily-pass row), `arabic-lint`, `no-odoo-strings` — green in the full run; in a browser,
  `learning-off` 3 / 3 (a center not listed: nothing of «التعلّم» in the staff app, the portal or the website).
- **Migrations from production's state** (`git archive cb4cb23`, its own `npm ci` + build): `migrate --platform` →
  15 journal rows, `provision --slug l9intprod` → tenant at 0016 (17 rows), production-like data (20 students with
  guardian / own phones, a group, 20 enrollments, 20 installments half paid, the portal on with 5 phone identities, their
  sessions and auth attempts). This branch's `migrate --all`: platform → 16 rows, tenant → 18 rows, `0 failed`; **every
  existing table's row count unchanged** (tenant 63 tables → 85: the 22 `lrn_*`; platform 39 → 41); `lrn_settings` one
  row OFF; the identities `kind = phone`; admin + learning:manage / learning:teach / quiz:grade, teacher + teach / grade,
  assistant + grade; `lrn_courses.visibility` default `'portal'`. A second run: nothing applied.
- **The rollback rehearsal:** cb4cb23's `dist/main.js` on the migrated copy, with a code identity + a PIN, «التعلّم» on,
  a published course + an all_students rule and the platform listing the center: boot (and `?portal=1`) and
  PortalAuthConfig 200 without `learning`; the owner's login, `/api/auth/me`, the student search, `/api/portal-admin/
  students/:id` 200; a phone identity's `/api/portal/children` and `/me` 200; the code identity's 401 `portal_no_access`;
  nothing logged at error. Its own portal specs on databases migrated with THIS branch's migrations (0017 / 0015):
  **224 / 225** — the one is the old 0014 spec comparing the admin role after `migrate` with its own SEEDED_ROLES (it
  sees 0017's three learning permissions; G0's artifact).
- **e2e** (on this worktree's ports and `apps/api/.env`): chromium core on `ng serve` (the door stack's API, no console
  host, links on 4422) — `full`, `pos`, `kiosk`, `receipt`, `marks` **5 / 5**; `learning-staff` + `learning-staff-editor`
  **5 / 5** (axe AR / EN at 390 and 1440, shell included); `portal-learn` (its config) **14 / 14** (Chromium + WebKit
  iPhone 13, the PIN change included). The door (center_site, the console host, `E2E_PORTAL_API=1`): the whole
  **front-door project 119 passed, 11 skipped, 3 failed** — `center-site-builder` 1440's «live within 15 s» (the known
  load flake: green alone), `learning-off` (its first sign-in under /admin: fixed, 3 / 3), `tracking` (needs its fake ad
  networks, E2E_ADS_URL / GA4 / TikTok — not set up here; not learning's); then `site-learn` **4 / 4**, `admin-learning`
  **4 / 4** (the first run's first test timed out after a cold axe-core load: green on the rerun), `portal-qa` **7 / 7**
  (Chromium + WebKit). The billing stack (cart, then invoice): `subscription-cart` **1 / 1**, `admin-orders` **1 / 1**,
  `subscription-billing` **1 / 1**, `owner-password-reset` **2 / 2**. Stage 1's `portal` + `portal-admin` B **19 / 19**
  (the door run above includes them too). Not run: WhatsApp / chat parts B (their fake Meta), `center-site-seed`.
- **axe:** 0 serious / critical on every learning page — staff (W2), editor (W1), learner (W3), the public `/learn`,
  the console's pieces — Arabic and English, 390 and 1440, the shell included.
- **Production `ng build`:** initial **999.71 kB** raw / 244.64 kB transfer against int's **994.23 / 239.92** (+5.48 kB):
  esbuild's metafile shows learning code in the initial chunks only as before (the route entries, the permission labels,
  AppContext.learning: ≈ 1 kB) — the rest is shared library code (Taiga's dropdown / dialog / scrollbar portals, Angular
  common) that the lazy learning screens also use and esbuild now keeps in the initial chunk. The portal chunks' static
  closure (39 roots, 113 chunks) holds no TipTap, ProseMirror, MathLive or KaTeX (`learning-bundle.spec` too).

#### R1 — P1 code, switched OFF (docs/OPS.md §5 deploy, §15.1 step 1)
1. A backup (as every release). `scripts/deploy.sh` from int after p9-int is merged: it builds locally (the web's
   pre-build hook copies KaTeX's CSS + woff2 fonts to `apps/web/public/media/katex/`, W1's sync-learning-assets), rsyncs,
   runs `migrate --all` (tenant 0017, platform 0015: expand-only, the NOWAIT preamble), health-checks, rolls back on
   failure.
2. **Nothing else is needed for R1:** no `api.env` key (every `LEARN_*` is optional and stays unset), no Caddy change
   (`ECMS_LEARNING` stays unset: the centers' CSP is Release 0's), the platform setting `learning` stays at its default
   (no center).
3. **cms-sync for help article 21** (the CMS is seeded once; OPS §14): `node --env-file=.env dist/cli/cms-sync.js`
   (dry run: expect `create help/learning` and nothing `skipped`), then
   `--apply --only posts,categories`. The article is safe to publish OFF (it describes a feature the console turns on per
   center) — or hold it until R2.
4. Verify: every center's `PortalAuthConfig` and site payload byte-identical to before (spot-check a few, and the boot
   has no `learning`); `/api/learning/settings` → 404 `learn_disabled` on a center; the route inventory as reviewed; the
   production smoke + a Playwright browser check on https://demo.ecms.tadreb.live with 0 console errors under the real CSP
   (and `curl -sI https://demo.ecms.tadreb.live/media/katex/katex.min.css` → 200 `text/css`).
5. The way back: `deploy.sh --rollback` (0017 / 0015 stay; rehearsed: the previous release cb4cb23 on the migrated
   copy — its API and its own portal specs, 224 / 225, the one failure the old 0014 spec's role comparison).

#### R2 — the demo pilot (OPS §15.1 steps 4–6)
1. **The CSP switch:** `/etc/caddy/caddy.env` `ECMS_LEARNING=on` (alone: the pilot without the bucket — YouTube's
   frame, workers), then `bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh`; check `curl -sI
   https://demo.ecms.tadreb.live/learning | grep -i content-security-policy` shows `frame-src 'self'
   https://www.youtube-nocookie.com` and the console's does not.
2. **Files:** either the learning bucket (`scripts/ops/learning-bucket.mjs`, then the `LEARN_S3_*` / `LEARN_CDN_BASE`
   keys in `api.env` + `ECMS_LEARN_S3_ORIGIN` / `ECMS_LEARN_CDN_ORIGIN` in `caddy.env`, OPS §15.2) — **or** the disk
    (no keys: PDFs under the private media root's `learning/`), which `deploy/ecms-backup.sh` mirrors off-site since
    learning-backup (`learning/current/` + `learning/changed/<day>/`, OPS §6.2): install it (OPS §6.1) before a teacher
    uploads (installed on the VPS 2026-10-21).
    Before the bucket is used for real (R3): open item O1 (the presigned PUT's size) is fixed in `p9-fix` — run
    `scripts/ops/learning-bucket.mjs` on the bucket (its new size probe and the `up/` rule) before the keys go in.
3. **List demo** in the console: Settings → «التعلّم» → «مركز ديمو» (protected video off).
4. **The demo's owner** accepts «إشعار معالجة بيانات التعلّم» and turns «التعلّم» on (the database refuses `enabled`
   before the accepted notice); its learners accept «إشعار خصوصية التعلّم» at their first entry. The lawyer's review of
   both addenda runs in parallel (their v1 wording was corrected in place: no release has carried them yet).
5. The pilot's course, a PIN slip, a code sign-in, a quiz linked to «الاختبارات», the site's `/learn` (a public course).

#### Open items (after stage 2)
1. **O1** (security, before R3): the single-PUT presigned URL's size (above). **O2**: IPv6 /64 per-address limit.
   — both fixed in `p9-fix` («Phase 9 — fixes» below; R3 also re-runs `scripts/ops/learning-bucket.mjs`).
2. **Item 20:** the publish check's learn budget (`learnBudget` / `fitLearn` exported) — a new issue kind + the builder's UI.
   — done in `p9-fix` («Phase 9 — fixes» below).
3. **R2 prerequisites:** `ECMS_LEARNING=on` via deploy-caddy; the bucket, or the backup extended to the disk-mode files;
   demo listed; the demo owner's processor notice; the lawyer's review of the addenda.
4. **Flaky (not fixed here):** `billing-saas/faults/transport.int`, `money-flow-sink-cart` (fake Odoo under load),
   `portal/qa/enumeration.int`'s timing p90, eight specs' `afterAll` DB drops past 10 s under load, `caddy-media` on its
   fixed port, e2e `center-site-builder` 1440's 15 s publish window. `pos-http` / `refresher.int` are int's small-fixes
   (merged at stage 2: green).
5. **Perf note:** every portal call (the guard) and sign-in now reads the platform setting `learning` once (uncached by
   design); negligible at P1's scale — cache it with the portal's own settings read if the portal's p95 moves.
6. **Phase 8 rebase:** P8-A2 rebases onto «Phase 9 — L-A2» (the guard, portal-erase.ts, portal-staff.service.ts).
7. **Dev / test databases migrated before p9-int** keep `lrn_courses.visibility` default `'public'` (0017 re-edited
   unreleased; the API always writes it).
8. Design notes from the review (staff help): `answers_after_submit` with several attempts reveals right / wrong; a
   re-published closed quiz can be retaken by students who saw the full review.

## Phase 9 — fixes (O1, O2, item 20) (`p9-fix`; from int a581ef0)

The integration's three open items (stage 2 «Open»: O1 medium, O2 low; stage 1b item 20), on branch `p9-fix` (worktree
`~/ecms-wt/s-p9fix`, ports API 3432, `ng serve` 4432, fake Odoo 3532, ecms-site 3632, door 4632; DBs
`ecms_platform_p9f` + `ecms_t_p9f_{a4,a3,a1,authz,wa,ops}`, the door stack's `ecms_platform_p9f_e2e` and the specs'
throw-away ones — all dropped at the end). No migration, no shared file of Phase 8 step 0 (`p8-0`) touched.

### O1 — a single PUT's URL after the completion (d89257a)
**The choice: copy on complete, not verify on read.** S3 has no way to revoke a presigned URL before it expires, so the
only sound rule is that **no URL the browser holds ever names an object the API has checked**. Checking the ETag / size
at every read would leave a window between the HEAD and the 5-minute GET (and a HEAD per learner link), and a swapped
object would still be served until then. So:
- **The size and type are signed.** `SpacesStore.presign(…, { signAll })` passes aws4fetch's `allHeaders` (its default
  excludes content-length and content-type: that is what «aws4fetch cannot sign content-length» meant — it can, with
  this flag). The learning store's `presignPut` signs `content-length;content-type;host` (+ x-amz-acl / cache-control
  when given) whenever `bytes` is given; `presignPart(…, bytes)` signs `content-length;host`. **What Spaces honours:**
  the server rebuilds the canonical request from the Content-Length it RECEIVED — Ceph RGW, under Spaces,
  `rgw_auth_s3.cc get_v4_canonical_headers` maps the signed `content-length` to `CONTENT_LENGTH` (and a signed header the
  request lacks — a chunked body — drops out of the canonical request, so the signature fails too); AWS S3 does the
  same. Any other size is 403 SignatureDoesNotMatch, and it cannot silently pass: a server that ignored the header would
  fail EVERY upload. DigitalOcean documents nothing either way, so `scripts/ops/learning-bucket.mjs` now **proves it on
  the real bucket**: a presigned PUT with a signed Content-Length, a longer and a shorter body must be 403 and the exact
  one 200, or the run fails (✗, exit 1) — run once more on a bucket set up before p9-fix (it also adds the `up/` rule).
  The browser sends the body's own size (Content-Length is never a header to set: the answer's `headers` stay
  `{content-type}`), so the web's `putWithProgress` is unchanged. The URLs stay path-style on `LEARN_S3_ENDPOINT`
  (`uploads-s3.spec` unchanged).
- **15 minutes.** `LRN_UPLOAD_LIMITS.singlePutTtlSec` = 900 (the browser PUTs at once after the start; S3 and the local
  route check the expiry when the request STARTS, so a slow upload that started in time finishes; 15 minutes also cover
  the clocks' skew). Part URLs keep `urlTtlSec` = 1 h (a multipart upload's later parts start late; P2).
- **The staging key.** A single PUT's URL names `up/<key>` (`stagingKeyOf`; `up/` holds `src/` / `doc/` keys only,
  `learnKeyTenant` reads through it). `complete` **promotes** it — `LearnObjectStore.promote(staged, key)`: on the bucket
  CopyObject (`SpacesStore.copy`: `x-amz-copy-source`, metadata COPY, ACL private; a missing source is `false`, any other
  error throws: 503 `media_storage_unavailable`) then a delete of `up/<key>`; on the disk a `rename` — and only then
  HEADs (size = declared; a bigger object is still deleted and the file failed, 413) and sniffs `<key>`, which no URL
  names. A `complete` called again finds nothing staged and checks what was promoted (a later failure is retryable).
  **A late PUT** with the URL (until its 15 minutes) can only rewrite `up/<key>` — never the file — and only with exactly
  the declared size; the file is no longer `uploading`, so it is never promoted; the API deletes `up/<key>` again once
  the URL is dead (`STAGED_SWEEP_AFTER_MS` = 2 × 15 min after the start, a timer in the process, cleared on shutdown)
  and the bucket's new lifecycle rule expires `up/` after 1 day (a restart in between). `fail` / `abort` / R44's
  abandoned uploads delete `up/<key>` too.
- **Multipart: S3 already guarantees it.** After CompleteMultipartUpload (or Abort) the upload id is gone: any UploadPart
  with it is 404 NoSuchUpload, so a part URL cannot touch the completed object; and the completion names the ETags
  ListParts returned, so a part swapped between the check and the completion fails it (InvalidPart) — nothing unchecked
  is ever assembled. The part sizes are now signed as well (no part URL can park a bigger part — up to 5 GiB each —
  in the bucket until the abort).
- **The disk** keeps its caps (a PUT cut at the token's `b`: the declared size; a part token now carries its planned
  size) and its local route now **refuses a PUT that no upload in progress holds**: the file the token writes (a
  staging key stands for its `<key>`; a part's key is the file's) must be an `uploading` row of the host's center, not
  past `upload_expires_at` — after the completion, an abort or the 24 h the answer is 404 `learn_not_found`, the file
  untouched.
- **fake S3** (additive): CopyObject (`x-amz-copy-source`, COPY / REPLACE, the request's ACL; NoSuchKey / NoSuchBucket;
  fault op `copy`). Its presigned check always read every signed header from the request, so the signed size needed
  nothing new.
- Specs: `learning/uploads-s3.spec` «O1 — a sized presigned PUT…» (one byte more / less, a hundred times more, another
  type, no type: 403; without `bytes` P2's worker PUTs sign their headers, content-type included), «…a sized part URL…»,
  «…S3 semantics: a part URL after the completion is NoSuchUpload…; a part re-uploaded after ListParts fails the
  completion», «…promote…» (bucket and disk), «…the staging keys…», the disk's part token after its completion;
  `learning/uploads.int` (fake S3 + the disk route): the start's URL (`X-Amz-Expires` 900, the signed headers, `up/doc/…`)
  and the promoted object (nothing left under `up/`); a bigger / smaller PUT refused by the bucket (403) and a bigger
  object put there anyway still failed (413); the multipart gate (signed part sizes; ListParts still the truth, a
  wrong-size part put in by hand), a part URL after the completion (NoSuchUpload, the object unchanged); «O1 — a single
  PUT's URL after the completion» (a late PUT of the same size lands in `up/` only, the file and every link unchanged,
  a bigger one 403, `complete` again 404, the sweep removes it, past 15 minutes 403 AccessDenied; an abort deletes the
  staged object; a completion retried after a failed sniff); «O1 — the disk store refuses…» (the same token after the
  completion 404 and the file unchanged, after an abort, past the 24 h; multipart part tokens with their sizes, refused
  after the completion); `fakes/fake-s3.spec` CopyObject; `scripts/test/learning-bucket.spec` (the `up/` rule, `up/` in
  the layout, the size probe verified as SigV4 by the fake's `verifyPresigned`, a stand-in that does not bind the size
  fails the run). docs/OPS.md §15.2 (the `up/` prefix, the lifecycle, the probe).

### O2 — the per-address limits and IPv6 (6ffe611)
`limitAddress()` (an IPv4 address as it is, `::ffff:a.b.c.d` as that IPv4, an IPv6 one by its /64) existed for the
center site's inquiries; it moved to `commerce/common/keys.ts` (re-exported by `cms/center/inquiries.service.ts`) with
`limitIpHash()` = `ipHash(limitAddress(ip))`. **The portal's OTP limits share the code sign-in's helpers**
(`portal/auth/limits.ts` `recordAttempt` writes every `portal_auth_attempts` row, `ipHashesSince` reads every window), so
the change is made there once and applies **consistently** to all of them: the OTP checks (60 failed an hour per
address), the phone lock on an address (Q2's per (phone, address)), the login links (30 an hour), the code + PIN sign-in
(30 failed an hour) and the PIN change's failures. The portal's **code sends** are counted by the OTP service in
`otp_challenges` with the raw `ipHash` (shared with signup / find-center / password reset, not touched): the portal's
`requestCode` now hands it `limitAddress(ip)`, so 60 / hour, 10 / day and 3 / 15 min per (phone, address) count the /64
for the portal only. And the in-memory first line (`auth/guards/throttler.guard.ts`, every route: login 10 / min, the
code sign-in 20 / min, the PIN change 10 / min) keys by `host|limitAddress(ip)`. **IPv4 hashes exactly as before** (no
stored row changes meaning; every existing portal spec seeds IPv4 rows with `ipHash`); IPv6 rows written before the
deploy (full address) simply stop counting — every window is ≤ a day. A /64 is one subscriber (a home router's prefix,
a phone's mobile session), the same sharing as one IPv4 address behind NAT. Not changed: signup / find-center /
password-reset OTP sends (not the portal's), the device list's `ip_hash` (not a limit).
Specs: `portal/auth/ipv6-limits.int` (8: the helper — spellings of one /64, IPv4 = ipHash, mapped IPv4 —; the rows'
hash; 60 failed checks over a /64 lock all of it, another /64 not; the phone lock spread over five addresses of a /64;
30 links; 60 code sends; IPv4 neighbours apart; the throttler's 10 requests a minute over a /64);
`portal/code-sign-in.int` «O2…» (2: 30 failures spread over a /64 lock it even for the right PIN, another /64 signs in,
IPv4 per address; a wrong current PIN on `me/pin` recorded for the /64).

### Item 20 — the publish check reports the learn budget (f6da3a7)
- **@ecms/shared** (`site/center-dto.ts`): `CenterPublishIssue.code` gains `learn_trimmed` with `learn:
  CenterLearnTrim` — `{reason, course: {slug, title} | null, lesson: L | null, count}`, `CENTER_LEARN_TRIM_REASONS` in
  the builder's order: `courses_cap` (past the newest 60; named up to `CENTER_LEARN_TRIM_NAMED` = 20, the rest one entry
  with `course: null` and their count), `lessons_cap` (an outline past 120: the count left out), `previews_cap` (a free
  preview past its course's first 2), `preview_bytes` (a free preview over 8 KB — the text body's `checkLrnDoc(…,
  'preview')` too_large, or the preview's JSON), `bytes` (the oldest courses the payload share dropped; a course dropped
  this way takes its own outline / preview trims with it). `CenterPublishResponse.warnings?: CenterPublishIssue[]`:
  **a warning, never a refusal** — the publish goes ahead; the key is ABSENT when there is none.
- **API:** `buildPublicLearn(conn, budget, trims?)` / `fitLearn(…, trims?)` push the trims into the caller's array
  (reporting changes no byte of the catalog: the spec compares the JSON with and without); `learnTrimIssues()` makes
  them issues (path `learn`). `buildSitePayload(…, now, learnTrims?)`; `CenterPagesService.rebuild()` collects them and
  «نشر الموقع» (`publishSite`) and a page's publish (`publishPage`, which rebuilds the same snapshot) answer
  `warnings`. The rollback and the data refresher report nothing (no publish check).
- **Byte-identical while learning is off:** a closed «التعلّم» never reaches public-learn.ts (`learnFor` stops at
  `siteLearnOpen`), so no trim exists and the answer has no `warnings` key — `site-off.int` unchanged and green.
- **The builder** («الموقع الإلكتروني» → «نظرة عامة», `overview.page.ts` + `learn-trims.ts`): after «نشر الموقع» a
  `notice warn` (`role="status"`, test id `website-learn-trimmed`, no TID change) lists, one line per reason, what was
  left out — the names in «…» / “…”, the limit as «label: n» (ARABIC-STYLE rule 10) — until the next publish; the
  success toast is unchanged. Texts `website.overview.learnTrimmed.*` (AR / EN): «تم نشر الموقع، ولم تتّسع صفحة
  «التعلّم الإلكتروني» لكل المحتوى», «مقررات لم تظهر على الموقع (الحد الأقصى للمقررات المعروضة: {{max}}): {{names}}.
  تبقى متاحة في البوابة.», «مقررات لم يتّسع لها الموقع مع صفحاته: …», «معاينات مجانية لم تظهر (الحد الأقصى لكل
  مقرر: {{max}}): …», «معاينات مجانية لم تظهر لأن نصّها أطول من المسموح على الموقع: … اختصر نص الدرس أو اختر درسًا
  آخر للمعاينة.», «يعرض فهرس المقرر على الموقع أول دروسه فقط (الحد الأقصى: {{max}}): «…» (دروس لم تظهر: n).», «هذه
  تنبيهات فقط، ولا تمنع النشر.» The page editor's publish (the shared site editor) does not show them (its answer
  type is the platform CMS's).
- Specs: `site/learn-catalog.int` (the trims of each budget test: preview_bytes + lessons_cap, previews_cap, the two
  courses past 60 by name then 20 named + one counted entry, bytes, none when it fits; reporting changes no byte);
  `site/learn-publish-warnings.int` (3: closed → the four keys of before for the site's and the page's publish, no
  `learn`; open → published AND warned, the snapshot as the warnings say, the page's publish the same; nothing left out
  → no key); web `learn-trims.spec` (3: the lines in Arabic and English with the real texts), `website-i18n.spec` (the
  new keys); e2e `website.spec` «A. «نشر الموقع» and the learn catalog» (the mock's additive `publishWarnings`: the
  notice at 1440 and 390 px, no side scroll, 0 console errors, gone after a publish without warnings).

### Gates (code HEAD of the fixes)
- **Typechecks** clean: `@ecms/shared` build; `apps/api` (specs included); `apps/api/tsconfig.site.json`; `apps/web` app
  (`ngc -p tsconfig.app.json --noEmit`) and site (`tsconfig.site.json`); `e2e`.
- **Vitest, full** (`PLATFORM_DB=ecms_platform_p9f` migrated, `ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB=p9f_*`,
  `--maxWorkers=4`, CADDY_BIN, git safe.directory per process; load average ~15 from the other worktrees):
  **548 files — 546 passed, 2 skipped; 5,714 tests — 5,691 passed, 23 skipped, 0 failed** (832 s). No load flake met
  this time. Every learning spec (21 files), every portal spec (31), the site and center-site specs (37), the bucket
  script's, `arabic-lint`, `no-odoo-strings` — in it, green.
- **The OFF / guard specs, verbose:** `learning/gate.int` 9 / 9, `learning/site-off.int` 1 / 1, `portal/gate.int`
  11 / 11, `auth/route-inventory` 22 / 22, `auth/route-surfaces` 10 / 10, `auth/access-decisions` 9 / 9,
  `whatsapp/qa/zero-change.int` 3 / 3, `core/layout/menu.spec` 46 / 46 (2 skipped, as before). No route was added or
  changed (the snapshots are untouched).
- **e2e through the door** (center_site; API 3432, ecms-site 3632, fake Odoo 3532, door 4632; `E2E_PLATFORM_DB=ecms_platform_p9f_e2e`;
  production web build): `center-site-builder` **2 / 2** (1440 and 390: «نشر الموقع» with learning closed),
  `website` **9 / 9**, then the new item-20 test **1 / 1** on its own (its first run had screenshotted the confirm
  dialog's fade-out: the screenshot now waits for it; screenshots `.tmp/qa/website-learn-trimmed-{1440,390}.png`). On `ng serve` 4432 (the stack's API, `E2E_CONSOLE_HOST=off`): `learning-staff`
  **4 / 4** — its PDF lesson uploads through the browser on the disk store: the staging token, the promotion, the
  link (O1 end to end).
- **Production `ng build`:** initial **999.71 kB** raw / **244.66 kB** transfer (int: 999.71 / 244.64; the notice is
  in the lazy website chunk).

### Open / remaining
1. **R3:** run `node scripts/ops/learning-bucket.mjs` on the real learning bucket before `LEARN_S3_*` go into
   `api.env`: its size probe is the proof that Spaces binds a presigned PUT to its signed Content-Length (by Ceph RGW's
   code it does; DigitalOcean documents nothing), and it adds the `up/` lifecycle rule. A ✗ on the probe = do not use
   the bucket for uploads (the disk keeps working).
2. The in-memory throttler now counts an IPv6 /64 as one client on every route (O2): a center whose staff share one
   IPv6 /64 share the 300 / min and the login's 10 / min, exactly as staff behind one IPv4 NAT always did.
3. Signup / find-center / password-reset OTP sends still count the full IPv6 address (the commerce OTP service's raw
   `ipHash`; not the portal's) — the same /64 rule could be applied there with `limitAddress` at their callers if wanted.

## Phase 8 — step 0 `p8-0` contracts («ECMS Pro»: the mobile app for staff, guardians and students + the kiosk tablet; the desktop app update)

Source of truth: `docs/PHASE8-APPS-PLAN.md` (the owner decisions, §0–§9 binding); this section wins where they differ
(every difference is under «Deviations»; the plan's text was updated to match). The owner's order (2026-10-21): LMS
first, then Phase 8 — cart payments are live, Phase 9 «التعلّم» P1 is deployed with learning OFF, and Phase 9 P2
(protected video) waits for owner decisions, so Phase 8 starts now. Everything below exists on branch **`p8-0`** (from
int 0aa6735 = production 6dd0a07 + docs), compiles and is covered by tests. Work packages build behind it and change
ONLY their own files (the tables at the end); a needed change to a p8-0 file goes to the lead with the exact diff in the
WP's final report.

**The invariant every WP keeps: the app ships OFF (D12).** It exists for a center only when the platform setting `apps`
lists it in `apps.mobile` (default: no center). While it does not: every `@MobileApi()` route of that center answers 404
`mobile_disabled` (auth/guards/mobile-gate.guard.ts); its `BootResponse` carries neither `app` nor `primaryHost` (byte
for byte the boot before Phase 8); `PortalAuthConfig` is unchanged; CORS allows NO new origin on its host (no
`Access-Control-*` header on any answer, for any origin: preflights, the boot, the portal config, errors, the cookie
endpoints' 403 `bad_origin`); the web shows nothing of Phase 8 (the staff and console menus are the ones before it;
the devices panels list web sessions only); the marketing host's `/api/public/app/*` @MobileApi routes are closed while
NO center is listed. **Specs pin it — keep them green:** `apps/api/test/mobile/gate.int.spec.ts` (in-process: the boot
with and without `?portal=1`, the portal closed / open, the setting missing / default / listing another center with push
and the directory on; PortalAuthConfig; every probe 404 mobile_disabled), `apps/api/test/mobile/off-cors.int.spec.ts`
(the REAL API process, restarted per state: every answer's status, headers and bytes the same in the three states and
never an `Access-Control-*` header, for the two Capacitor origins, a development origin and a stranger; the platform
host while nothing is listed), `apps/web/src/app/core/layout/menu.spec.ts` «Phase 8 … ships OFF» (every seeded role's
staff menu with each feature set, every platform role's console menu = `menu-phase8-off.snap.txt`, written from the
menus before Phase 8; `DESKTOP_DOWNLOADS_ENABLED` false until R2).

### Shared (`@ecms/shared`; read-only for every WP)
- **`mobile.ts`** (plain TS, NO zod; its request-body schemas live in **`mobile-schemas.ts`** so an app chunk that imports only
  constants never pulls zod in; both exported from the barrel; names `Mobile*` / `MOBILE_*` / `App*` / `APP_*` / `Push*` /
  `PUSH_*` / `Device*` / `DEVICE_*` / `Kiosk*` / `PAIRING_*` / `PortalPush*` / `PortalNotif*` / `STAFF_PUSH_*` /
  `PORTAL_PUSH_*`, no clash):
  - availability: `AppsPlatformSetting {mobile: {allCenters, tenantIds}, push, directory}`, **`appsMobileFor(s, id)`**,
    **`appsAnyMobile(s)`** (the marketing host's routes), `appsPushFor(s, id)`, **`AppBootFlags {mobile: true, push}`** +
    `appBootFlags(s, id)` (undefined unless listed);
  - identity: `MOBILE_APP_ID` = `live.tadreb.ecms.app` (permanent: owner item), `MOBILE_APP_NAME` «ECMS Pro»,
    `MOBILE_APP_SCHEME` `ecmspro`, `mobileSchemeUrl(host)` (`ecmspro://center?h=<host>`, never a token);
  - headers / origins / versions: **`MOBILE_APP_ORIGINS`** (`capacitor://localhost`, `https://localhost`),
    `MOBILE_CLIENT_HEADER` (`X-ECMS-Client`), **`DEVICE_HEADER`** (`X-ECMS-Device`), `MOBILE_CORS_{ALLOW_HEADERS,
    EXPOSE_HEADERS,METHODS,MAX_AGE_SEC}` (§2.6's lists), `MOBILE_PLATFORMS`, `SEMVER_RE` / `isSemver` / `compareSemver`,
    **`MOBILE_CLIENT_RE`** + **`parseMobileClient(header)`** (`ECMS-App/<x.y.z> (<ios|android> <os>; <build>)`, ≤ 120
    characters, else null) + `formatMobileClient`, **`DEVICE_ID_RE`** (a lowercase UUID v4), `MOBILE_REFRESH_TOKEN_RE`
    (43 base64url);
  - sessions: **`mobileAudience(kind, tenantId)`** (`m:t:<id>` / `m:p:<id>`), `MobileAccessClaims {sub, aud, ver, fam,
    dev}` (`dev` = the device's PUBLIC id), `DEVICE_MODES` (`staff`, `kiosk`), **`DEVICE_REVOKE_REASONS`** (the §2.4
    matrix: logout, others, admin, password, deactivated, token_version, cap, reuse, mismatch, expired, unlisted,
    replaced, portal_off, identity, erase — a CHECK in tenant 0018);
  - **`MOBILE_LIMITS`** — every number of §2.1 / §2.11 and the app's: access 15 min; staff 30 d sliding / 180 d absolute /
    5 live devices; kiosk 365 d / 20 per kiosk user; portal 60 d / 180 d (families with the web: 5); reuse grace 120 s
    single-live; throttle 300 / min per host + IP + device and 1,200 per host + IP; staff login 10 / min per device, 40 per
    IP; refresh 30 / 600; portal codes 3 / 15 min and 6 / day per (number, device), 120 / h per IP, the center budget's
    share 5 / day per device and 30 / day per IP; locks (number, device) 10 / h, device 30, IP 120 → 60 min; pairing 10
    min, 10 / min per IP, 5 failures per pairing; label ≤ 60; settings cache 60 s; version cache 300 s; push (10 s
    timeout, 4 in flight, 5 attempts, 500 ms wake debounce, 60 s sweep, OAuth refresh 5 min early, portal quiet hours
    22:00–07:00, token ≤ 4096); retention (revoked devices 30 d, terminal outbox 7, portal notifications 90, pairings 7);
    the notifications page 30; the app's (10 slots, update check 15 min, lock after 5 min / 3 failures, cache 7 d / 2 MB
    per slot, scan de-dupe 1.5 s, kiosk exit PIN 6 digits, 3 s hold, 5 failures → 15 min);
  - pairing: `PAIRING_CODE_ALPHABET` (Crockford), **`PAIRING_CODE_RE`** (16 = 80 bits), **`normalizePairingCode()`**
    (case, spaces, hyphens, I / L → 1, O → 0), `formatPairingCode()` (`XXXX-XXXX-XXXX-XXXX`), **`pairingUrl(primaryHost,
    code)`** (`https://<primary host>/app/pair#c=<code>`);
  - zod bodies + types: **`DeviceInfoSchema`** `{id, platform, appVersion, build, osVersion, label?}`,
    `MobileLoginSchema`, `MobileRefreshSchema` / `MobileLogoutSchema` `{refreshToken, deviceId}`,
    `MobilePortalOtpRequestSchema` (= PortalOtpRequestSchema; the device from the header), `MobilePortalVerifySchema`,
    `MobilePortalLinkSchema`, **`MobilePortalCodeSchema`** (Phase 9 D24), `KioskPairSchema` (normalizes the code),
    `PushRegisterSchema` `{token | null, enabled, lang}`, `PortalSelfEraseSchema` `{confirm: true}`,
    `AppVersionQuerySchema`, `AppFindCenterStartSchema` / `AppFindCenterVerifySchema`, `PortalPushPrefsSchema` (strict);
  - answers: **`MobileAuthResponse`** (= AuthResponse + `refreshToken`, `refreshExpiresAt` (the sooner of the sliding and
    the absolute expiry), `device {id, mode}`), **`MobilePortalAuthResponse`**, `KioskPairingCreateResponse {code, url,
    expiresAt}`, **`StaffDeviceDto`** (`id` = public id or `web:<sessionId>`; kind, label, platform, appVersion, mode,
    push, createdAt, lastSeenAt, current — never a token or a hash), `AppVersionDto`, `AppFoundCenter {slug,
    primaryHost, nameAr, nameEn, roles}`, `AppFindCenter{Start,Verify}Response`, `PortalNotificationItem` / `Page`,
    `PortalNotifParams` (ids and dates only);
  - the update rule: `AppReleasePlatform`, `AppReleaseSetting`, **`appVersionStatus(rel, version)`** (force < min, soft <
    soft ?? latest, else ok; anything missing or malformed → ok), `APP_STORE_HOSTS` + `isStoreUrl()` (https on
    play.google.com / apps.apple.com only);
  - push: `PUSH_CHANNELS` (`ecms_attendance|money|groups|chat|system|portal`), **`PUSH_ROUTES`** (`notifications`,
    `attendance`, `reminders`, `chat`, `p.notifications`, `p.attendance`, `p.results`, `p.schedule`, `p.receipts` — the
    app's push-router maps them; an unknown key → the slot's notifications), **`STAFF_PUSH_KINDS`** (§2.9's list: 14
    NotifKinds + the push-only `chat.inbound`; channel, TTL chat 1 h / attendance 6 h / others 24 h, route, priority),
    **`PORTAL_PUSH_KINDS`** (the seven of §2.9 with their `pref`), `PortalPushPrefs` + `DEFAULT_PORTAL_PUSH_PREFS`
    (`arrived` off) + `portalPushPrefs(stored)`, **`pushLocKey(target, kind, 't'|'b')`** (`push_s_…` / `push_p_…`, dots
    → underscores), **`PushData`** `{v, s, k, r, id?, sid?}`, **`pushPrivacyViolations(message)`** (A3's payload spec);
  - **`MOBILE_ERRORS`** (status + Egyptian-MSA / English): `mobile_disabled` 404, `mobile_client_required` 400,
    `device_mismatch` 401, `refresh_expired` 401, `app_update_required` 426, `pairing_required` 409, `pairing_invalid`
    422, `pairing_not_kiosk` 409, `push_unavailable` 409; thrown with `tableError(MOBILE_ERRORS, code)`. The existing codes
    keep their meaning (401 `token_revoked` for a revoked device / family / an unlisted center, `refresh_reused`,
    `refresh_invalid`, 403 `bad_origin`, `portal_no_access`); `appDeviceLabel(platform, lang)` («تطبيق ECMS Pro على
    Android»).
- **`mobile-routes.ts`** — like WA_PATHS (Phase 5) / LEARNING_PATHS (Phase 9) NOT in `API` (the staff app's initial
  bundle; the shared spec checks no Phase 8 path is in `API`): **`MOBILE_PATHS`** (`staff.{login, refresh, logout, pair}`
  `/api/auth/mobile/*`; `portal.{request, verify, link, code, refresh, logout}` `/api/portal/auth/mobile/*` — `code` IS
  Phase 9's `LEARN_SIGN_IN_PATHS.mobileCode`; `publicApp.{findCenterStart, findCenterVerify, version}`
  `/api/public/app/*`), **`DEVICE_PATHS`** (`mine`, `mineOne(id)`, `mineOthers`, `currentPush`, `user(id)`,
  `userOne(id, deviceId)`, `kioskPairing(id)`), **`PORTAL_APP_PATHS`** (`devicePush`, `pushPrefs`, `notifications`,
  `notificationRead(id)`, `notificationsReadAll`, `erase`). Each comment names the DTO, the gate and the WP.
- **`mobile-testids.ts`** — lazy **`MOBILE_TID`** (the app, `m-*`: picker, login, shell, update, offline, lock, problem →
  M1; staff → M2; portal → M3; kiosk → M4; `learnTab`) and **`APP_WEB_TID`** (the web's devices panel, kiosk pairing
  dialog, console «التطبيقات», `/app`, the center's «تطبيق المحمول» section → W). A WP adds keys under its own branch.
- **`platform-settings.ts`** — key **`apps`** (`AppsSettingsSchema`, every field a zod default: `{}` parses to all off)
  and key **`app_release`** (`AppReleaseSettingsSchema`: per platform `latest`, `min`, `soft`, `storeUrl` (store hosts
  only), refined min ≤ soft ≤ latest; `notes` L ≤ 500); `DEFAULT_PLATFORM_SETTINGS.apps` = nothing on, `.app_release` =
  all null; no migration (a missing row reads as the default; the console's generic settings endpoint serves both —
  W adds the section). **`PLATFORM_SECRET_KEYS` + `fcm.service_account`** (NOT in ADMIN_SETTABLE_SECRET_KEYS: only
  `cli/push-credentials.ts set` over stdin writes it).
- **`commerce.ts`** — **OTP purpose `app_find_center`** (its own count against `otp.budgets.find_center`'s number; per
  number with signup / find-center; per address in a group of its own) and the `OTP_LIMITS` rows
  **`perIpPerHourAppFind` 40**, **`perDevicePerHourAppFind` 5**.
- **`api.ts`** — `BootResponse.app?: AppBootFlags` and **`BootResponse.primaryHost?: string`** (sent ONLY together with
  `app`). **`portal.ts`** — `PortalSessionDto.app?: {platform, appVersion, push}` (present only for an app family).
  **`site/paths.ts`** — `APP_LINK_PATHS` (the two well-known files) and `APP_SPA_PATHS` (`/app`, `/app/*`), NOT yet in any
  list (A4 / W add them with Caddy / the SPA route). **`routes.ts`** — a pointer comment only.
- Tests: `packages/shared/test/mobile.spec.ts` (18).

### Database: tenant `drizzle/tenant/0018_mobile_apps.sql` + platform `drizzle/platform/0016_mobile_apps.sql` (+ schemas + meta)
Generated by drizzle-kit from `db/tenant.schema.ts` / `db/platform.schema.ts` (snapshots 0018 / 0016, journal `when`
after 0017 / 0015), then made idempotent (CREATE … IF NOT EXISTS, every FK and check behind a pg_constraint guard, the
two widened checks replaced only while they lack the new value) with a hand-written head (the contract) and the NOWAIT
preamble. **Expand-only**: the previous release names none of it.
- **Tenant 0018** — **`staff_devices`** (`id`; `public_id` uuid unique default gen_random_uuid(); `user_id` → users
  CASCADE; `family_id` text UNIQUE (the user_sessions family: one device per family); `device_hash` (sha256 hex of
  X-ECMS-Device); `mode` staff | kiosk; `platform` ios | android; `app_version` (semver CHECK), `build`, `os_version`
  (≤ 32), `label` (≤ 60); `push_token`, `push_enabled` default true, `push_lang` ar | en default ar, `push_token_at`;
  `hard_expires_at` NOT NULL; `created_at`, `last_seen_at`; `revoked_at` + `revoke_reason` — both or neither, the reason
  ∈ DEVICE_REVOKE_REASONS; **unique (user_id, device_hash) where live** (a new sign-in of the same device revokes the
  older row first: `replaced`; also the user's live list), **unique push_token where set and live**, a revoked index
  for retention), **`portal_devices`** (the same with `identity_id` → portal_identities CASCADE, no `mode`),
  **`device_pairings`** (`user_id` → users CASCADE; `code_hash` UNIQUE; `created_by` → users SET NULL; `expires_at` >
  `created_at`; `used_at`; `failures` ≥ 0; `device_id` → staff_devices SET NULL; indexes (user, created desc), expires),
  **`push_outbox`** (bigint id; `target` staff | portal; `device_id` a plain id by target; `kind`; `data` jsonb ≤ 2 KB;
  `collapse_key`; `dedupe_key` UNIQUE; `ttl_sec` 60 … 28 days; `due_at`; `status` queued | sending | sent | failed |
  dropped | expired; `attempts` ≥ 0; `lease_until`, `lock_token`, `last_error`, `sent_at`; the due index over queued /
  sending, the terminal index, the per-device live index), **`portal_notifications`** (bigint id; `identity_id` →
  portal_identities CASCADE; `student_id` → students CASCADE; `kind` ∈ PORTAL_PUSH_KINDS; `params` jsonb ≤ 1 KB;
  `dedupe_key` unique per identity; `read_at`; indexes (identity, id desc), student, created). **ALTERs:**
  `user_sessions.client` text NOT NULL default 'web' + CHECK web | app; `portal_identities.push_prefs` jsonb NOT NULL
  default '{}'; `portal_auth_attempts.device_hash` + its partial index. ONE NOWAIT preamble takes users, students
  (SHARE ROW EXCLUSIVE) and user_sessions, portal_identities, portal_auth_attempts (ACCESS EXCLUSIVE) together, retried
  60 s.
- **Platform 0016** — `otp_challenges.device_hash` + its partial index; **`otp_challenges_purpose_chk` + app_find_center**;
  **`platform_secrets_key_chk` + fcm.service_account**; **`app_directory`** (`phone_hash`, `tenant_id` → tenants CASCADE,
  `kind` owner | staff | guardian | student, `refreshed_at`; PK (phone_hash, tenant_id, kind); a tenant index) — created
  now, filled only when `apps.directory` is on (P8-A5). Guarded `REVOKE ALL ON app_directory, otp_challenges FROM
  ecms_site_ro`. NOWAIT on tenants (SHARE ROW EXCLUSIVE), otp_challenges and platform_secrets (ACCESS EXCLUSIVE).
- Spec **`apps/api/test/mobile/migration-0018.int.spec.ts`** (9): from 0017 (a user with web sessions, a phone identity
  with a session and attempts) → 0018 (the rows unchanged; `client` web, `push_prefs` {}, `device_hash` null; two reruns
  identical; a later migrate no-op); every check, unique and cascade of the five tables; the NOWAIT preamble (a writer
  on users: the migration waits, readers of user_sessions / portal_identities / users never block); platform 0015 →
  0016 (the purpose and key refused before, accepted after, other values still refused; reruns identical; the
  directory's PK, kinds and cascade; ecms_site_ro reads neither table). Adjusted: `platform/migration-0014.int.spec.ts`
  (its whole-schema comparison leaves 0016's objects out), `platform/migration-0002.int.spec.ts` (`apps`, `app_release`
  added without a migration).

### API wiring
- **The gate — `auth/decorators.ts` key `ecms:mobile` (`MOBILE_GATE`): `@MobileApi(opts?)`**, `opts.versionGate` on the
  sign-ins (login, pair, verify, link, code). Read by **`auth/guards/mobile-gate.guard.ts` `MobileGateGuard`** — global,
  AuthModule, **right after the throttler and before JwtAuthGuard** (order: RouteKind → throttler → **MobileGate** →
  JwtAuth → PortalAuth → WaGate → LearningGate → WorkerAuth → SubscriptionAccess → Permissions). **Step 1 is p8-0's**:
  a center host → `apps.mobile` lists the center, a platform host → lists ANY center, else 404 `mobile_disabled`. Steps
  2–4 are **P8-A1's** in the same file (below the step-1 lines): X-ECMS-Client (400 `mobile_client_required`; sets
  `ctx().app`), Origin (absent or an app origin, + MOBILE_DEV_ORIGINS outside production; else 403 `bad_origin`),
  `versionGate` (426 `app_update_required` below `app_release.<platform>.min`). Untagged routes: untouched.
- **`auth/apps-state.ts`** — `appsSetting()` (one platform read per process every 60 s, de-duplicated; a read error =
  the default, not cached), **`invalidateAppsSetting()`** (called by the console's save of `apps`:
  `platform/settings/platform-settings.service.ts`, after the commit), `appsMobileListed(id)`, `appsAnyListed()`,
  `appsPushOn(id)`, `appBoot(id)`. Every Phase 8 reader of the setting goes through it (the gate, A1's / A2's live checks,
  A1's CORS rule, A3's producers).
- **`auth/boot.controller.ts`** — `app` + `primaryHost` (`slugHost(tenant)`) only while listed (one cached read).
- **`core/tenancy/tenant-context.ts`** — **`ctx().app?: {client: MobileClient, deviceHash: string | null}`** (an app
  request: A1 sets it — the gate on @MobileApi routes, the throttler's tracker, the guards on app tokens; the per-device
  limits read it) and **`ctx().device?: {kind: 'staff' | 'portal', id, publicId, mode, familyId}`** (the live device of an
  `m:t:` token — A1's JwtAuthGuard — or an `m:p:` token — A2's PortalAuthGuard).
- **The WP modules — `mobile/mobile.module.ts` `MobileModule`** (in AppModule) imports one EMPTY module per WP, created at
  step 0 so no WP edits app.module.ts: `auth/mobile/auth-mobile.module.ts` **AuthMobileModule** (A1),
  `portal/auth/mobile/portal-mobile.module.ts` **PortalMobileModule** (A2), `modules/push/push.module.ts` **PushModule**
  (A3), `platform/app-public/app-public.module.ts` **AppPublicModule** (A4, + A5's directory). Each file's header is
  its contract.
- **OTP** — `commerce/otp/otp-policy.ts`: `app_find_center` → `perIpPerHour` 40 (perIpPerHourAppFind), `ipGroupOf` its
  own, `budgetOf` = `budgets.find_center` (its own count); the phone group of signup / find-center (unchanged query).
  Per device (perDevicePerHourAppFind) is A2's (`otp_challenges.device_hash`). `platform/admin-actions/health.ts` lists
  the purpose only on a day it sent codes (the console unchanged while the app is off).
- **`config/env.ts` + `deploy/api.env.example`** (all optional; ops.spec lists them): **`MOBILE_DEV_ORIGINS`**
  (comma-separated http(s) origins; refused in production), **`FCM_API_BASE`** (default https://fcm.googleapis.com) and
  **`GOOGLE_TOKEN_URL`** (unset = the service account's `token_uri`) — https in production; **`APP_REVIEW_TENANT`**
  (a slug), **`APP_REVIEW_PHONE`** (+201…), **`APP_REVIEW_CODE`** (6 digits, not a run or a repeat) — all three or none.
  Spec: `test/core/env.spec.ts` «Phase 8 keys» (4).
- **Route inventory** (`test/auth/route-inventory.spec.ts` «the «ECMS Pro» app (Phase 8)», `routes-of.ts` + `mobile`):
  `/api/auth/mobile/*` = @Public @MobileApi, POST, center hosts, no permission; `/api/portal/auth/mobile/*` =
  @PortalPublic @MobileApi, POST; `/api/public/app/find-center/*` = @SiteApi @Public @MobileApi, POST; `GET
  /api/public/app/version` = @Public @AnyHost @SiteSafe WITHOUT @MobileApi; no @MobileApi elsewhere; `versionGate`
  exactly on login / pair / verify / link / code; `/api/auth/devices*` a staff session route @AllowReadOnly;
  `/api/users/:id/{devices,kiosk-pairing}*` @Can(users:manage); the portal's app routes @PortalApi (only the self-erase
  notice-exempt). Step 0 adds no route (the snapshot is unchanged). **Every API WP regenerates
  `route-inventory.snap.txt` and `route-surfaces.snap.txt` with `-u`; at integration the lead regenerates them once more
  (never hand-merge them).**
- Specs: `apps/api/test/mobile/{gate.int (7), off-cors.int (3), migration-0018.int (9)}.spec.ts`,
  `test/commerce/otp-policy.spec.ts` (+1), `test/core/env.spec.ts` (+4), `test/auth/route-inventory.spec.ts` (+7).

### Web
- **`core/context/app-context.ts`** — **`AppContext.app()`** (`AppBootFlags | null`: null on the platform host, before
  boot and for every unlisted center) and **`AppContext.primaryHost()`** (null unless `app`). W shows every Phase 8
  piece only while `app()` is set.
- The console's labels of the new OTP purpose: `public/i18n/platform/{ar,en}.json` `health.purpose.app_find_center`,
  `alerts.purposes.app_find_center`; the purpose sets of `features/admin/{alerts/alert-details,dashboard/dashboard-figures}.ts`
  (+ ops-alert-format.spec's list).
- **The OFF pin:** `core/layout/menu.spec.ts` «Phase 8 … ships OFF» + `core/layout/menu-phase8-off.snap.txt`.

### Dependencies (pinned in the npm registry on 2026-10-21; each published on or before 2026-10-07 = ≥ 2 weeks old)
Verified by the S0 spike in the npm registry (`npm view <pkg> time`, peers, engines; 2026-10-21 18:06 UTC); the cutoff
2026-10-07 makes each ≥ 14 days old. **Installed at step 0** in the workspace manifests (`apps/mobile/package.json`,
`packages/client/package.json`, `apps/mobile/plugins/capture-guard/package.json`; one lockfile change), nothing imports
them yet. Angular stays **22.2.1**, TypeScript 6.0.3, rxjs 7.8.2, tslib 2.8.1 (the web's: one Angular upgrade path).
| Package | Pin | Published | Peers / engines that matter | vs the plan |
|---|---|---|---|---|
| `@capacitor/core`, `android`, `ios`, `cli` (dev) | **8.5.3** | 2026-10-07 14:20Z | cli: node ≥ 22 | = |
| `@capacitor/app` | 8.1.2 | 10-02 | core ≥ 8 | = |
| `@capacitor/preferences` / `network` | 8.0.1 / 8.0.1 | 02-12 | | = |
| `@capacitor/status-bar` / `splash-screen` / `keyboard` | 8.0.4 / 8.0.2 / 8.0.6 | 10-02 / 07-15 / 10-02 | | = |
| `@capacitor/haptics` / `device` | 8.0.2 / 8.0.3 | 03-27 / 07-15 | | = |
| `@capacitor/browser` / `app-launcher` | 8.0.5 / 8.0.1 | 10-02 / 02-12 | | = |
| `@capacitor/share` / `filesystem` | 8.0.3 / **8.1.4** | 10-02 / 10-02 | | filesystem: the plan's 8.1.5 (10-15) too new |
| `@capacitor/local-notifications` | 8.3.1 | 08-19 | | = |
| `@capacitor-firebase/messaging` | 8.5.2 | 09-17 | `firebase` ^12.6.0, core ≥ 8 | = |
| `firebase` (web peer, loaded lazily on web only) | **12.19.0** | 09-09 | — | 13.0.0 (10-07) is outside the plugin's ^12.6 |
| `@capacitor-mlkit/barcode-scanning` | 8.2.1 | 09-10 | iOS: CocoaPods only (Deviation 16) | = |
| `@aparajita/capacitor-secure-storage` | 8.0.1 | 09-23 | `@capacitor/app` ^8, `@capacitor/keyboard` ^8, core / android / ios ^8.0.2 | = |
| `@aparajita/capacitor-biometric-auth` | 10.0.0 | 02-09 | `@capacitor/app` ^8, core / android / ios ^8.0.2 | = |
| `@capacitor/privacy-screen` | 2.0.1 | 02-11 | iOS only (Deviation 15) | = |
| `@capacitor-community/keep-awake` | 8.0.1 | 04-16 | | = |
| `@capacitor/screen-orientation` | 8.0.2 | 10-02 | | = |
| `@capawesome/capacitor-app-update` | **8.1.0** | 10-05 | | the plan's 8.1.1 (10-16) too new |
| `@ionic/angular` (→ `@ionic/core`, ionicons 8.1.0, @stencil/core 4.45.2) | **9.0.7** | 10-07 17:19Z | @angular ≥ 18; zone.js ≥ 0.13 optional (unused: zoneless) | the plan's 9.0.8 (10-14) too new |
| `@jsverse/transloco` / `@fontsource-variable/rubik` / `@maskito/{angular,core,kit}` | 8.4.0 / 5.3.0 / 5.6.0 | (the web's) | | = |
| NOT installed: `@capacitor/assets` 3.0.5 (dev; R runs it with `npx @capacitor/assets@3.0.5`: it pulls `sharp`), `@ionic/angular-toolkit` 13.0.0 (schematics; not needed), `@capacitor/barcode-scanner` 3.1.3 (the iOS fallback, only if the CI matrix needs it), `@ionic/angular` 8.8.19 (the fallback, unused), `zone.js` (zoneless) | | | | |

### Phase 9 seams (D24 of docs/PHASE9-LMS-PLAN.md; Phase 9 P1 is deployed, learning OFF)
- **The `learn` tab** (M1's tab registry): `when: ctx => !!ctx.boot.learning?.app` (`LearningBootFlags.app`, Phase 9 —
  not the plan's `boot.lms`). Its screens (Phase 9's L-M later; Phase 8 ships the empty lazy `features/learn/` route with a
  `canMatch` on the flag) call **`LEARN_PATHS`** (learner) and use **`LEARN_TID`** (`packages/shared/src/learning/
  {routes,testids}.ts`), with `m:p:` tokens through the same interceptors.
- **The code sign-in in the app:** `POST /api/portal/auth/mobile/code` (`MOBILE_PATHS.portal.code` =
  `LEARN_SIGN_IN_PATHS.mobileCode`, `MobilePortalCodeSchema`) — A2, reusing L-A2's `portal/auth/code-sign-in.ts` (its
  checks, `code_verify` locks and timing floor) + the device; a code identity's study scope (`learnerIds`) is L-A2's.
- **The portal guard, `portal-erase.ts`, `portal-staff.service.ts`:** P8-A2 REBASES onto «Phase 9 — L-A2» (the exact hunk is
  recorded there): keep the `identityReach()` call wherever A2's hunk computes `studentIds`; a mobile principal's
  fields go next to `learnerIds`; the erase's `linkedStudents` stays |follow ∪ study|; `issueLink` keeps `reach()`.
- **Learning devices:** `lrn_devices.ref_hash` (Phase 9) = sha256 of `portal_devices.public_id` for `kind = 'app'`.
  Phase 9's player sends `client: app_*` under X-ECMS-Client / X-ECMS-Device (`LRN_PLAY_CLIENTS`).
- **The app's CSP:** `connect-src` / `media-src` gain the learning CDN origin (`LEARN_CDN_BASE`) as a build-time constant
  next to MEDIA_ORIGIN (M1; empty until Phase 9 P2).
- **The desktop (P8-D):** `PROTECTED_PATH_PREFIXES = ['/portal/learn/play/']` (inert until P2 serves that path) and a
  «دخول الطلاب» entry in the picker (the center's `/portal/login`, code sign-in included).
- **capture-guard** (M1): `setSecure`, `setRecentsHidden`, `getState`, `captureChanged`, `screenshotTaken` as §4.18; Phase 9
  P3 adds `unwrapKey` with the Phase 8 owner.

### Deviations from `docs/PHASE8-APPS-PLAN.md` (decided at p8-0; the plan's text updated)
1. **Migration numbers:** tenant **0018**, platform **0016** (the plan's provisional tenant 0017 / platform 0013: taken by
   Phase 9 and by invoice_close_missing / owner_password_reset; 0014 owner_password_reset, 0015 learning).
2. **Paths and test ids are lazy constants** (`MOBILE_PATHS`, `DEVICE_PATHS`, `PORTAL_APP_PATHS`, `MOBILE_TID`,
   `APP_WEB_TID`) instead of `API.mobile.*` / `API.auth.devices.*` / `TID.*`: `API` and `TID` are in the staff app's
   initial bundle (the Phase 5 / 9 precedent); every Phase 8 path is read by the app, the API or a lazy web chunk.
3. **The gate's step 1 ships at step 0** (`MobileGateGuard`, `auth/apps-state.ts`): every @MobileApi route is closed
   while the app is off from day one, so A2 and A4 never depend on A1 for it (the plan had A2 wait for A1's guard). A1
   adds steps 2–4 in the same file.
4. **The marketing host's `/api/public/app/*` @MobileApi routes answer only while `apps.mobile` lists ANY center** (the
   plan: «skip this check») — find-center sends codes, so it stays closed while the app is off.
5. **`primaryHost` is sent only together with `app`** (the plan: «always sent») — the boot of an unlisted center is byte
   for byte the one before Phase 8 (G0). The desktop reads it as optional anyway; the app needs it only for listed
   centers (an unlisted one answers 404 mobile_disabled to every app call). The boot hunk is step 0's: A4 no longer edits
   `auth/boot.controller.ts`.
6. **CORS is per host and only while listed** (P8-A1's rule): the app origins (+ MOBILE_DEV_ORIGINS outside production)
   are allowed on a center host only while `apps.mobile` lists that center, on a platform host only while it lists any
   center — never otherwise (`off-cors.int.spec.ts` pins it). The plan's R1 probe «OPTIONS from capacitor://localhost →
   204 with ACAO» therefore runs on a listed center (R3), and R1 probes the opposite (no ACAO anywhere).
7. **Portal login links move to the primary host only while the center is listed** (A2) — an unlisted custom-domain
   center keeps today's links (the app cannot use them anyway).
8. **Push loc-keys** are `push_s_<kind>_t|b` (staff) / `push_p_<kind>_t|b` (portal), the kind's dots → underscores
   (`pushLocKey`): an Android string resource name is `[a-z][a-z0-9_]*` (the plan's `push_attendance.absent_t` is not
   one), and `session.cancelled` / `session.moved` exist on both sides with different texts.
9. **`app_find_center`'s daily budget** is find-center's number, counted on its own (no new `otp.budgets` key, no console
   field); per number with signup / find-center; per address its own group (40 / h); per device A2's (5 / h).
10. **One live device row per (user | identity, device hash)** (a unique partial index) instead of the plan's plain
    `(user_id) where revoked_at is null` index — the same index serves the live list; a re-sign-in of the same device
    revokes the older row (`replaced`). `build` and `revoke_reason` CHECKs added; `device_pairings.failures` added (the
    plan's «5 failures per code»); `portal_notifications.dedupe_key` (one row per identity and event) and a student index
    (the cascade); `push_outbox` per-device live index (drop on revoke) and size / TTL checks.
11. **Empty WP modules at step 0** (`MobileModule` + four, the Phase 9 precedent): no WP edits `app.module.ts`.
12. **`ctx().app` / `ctx().device` are typed at step 0** (`tenant-context.ts` is a core file every API WP would touch).
13. **`POST /api/portal/auth/mobile/code`** joins A2's routes (Phase 9 D24), with `versionGate`.
14. **Versions** (the spike's registry check): `@ionic/angular` **9.0.7** (not 9.0.8: 2026-10-14), `@capacitor/filesystem`
    **8.1.4** (not 8.1.5), `@capawesome/capacitor-app-update` **8.1.0** (not 8.1.1), `firebase` **12.19.0** (the plugin's
    `^12.6` peer; 13.0.0 is outside it). **Ionic 9 imports from `@ionic/angular`** (standalone is the default;
    `@ionic/angular/standalone` is gone). Zoneless (S0) — no zone.js in apps/mobile.
15. **`@capacitor/privacy-screen` is iOS-only** (S0: on Android 2.0.1 always sets FLAG_SECURE, which would block staff's
    receipt screenshots): Android's app-switcher cover is capture-guard's `setRecentsHidden` (M1).
16. **The iOS project uses CocoaPods** unless the CI matrix proves SPM works with `@capacitor-mlkit/barcode-scanning`
    8.2.1 (podspec only; Capacitor 8's SPM project drops it). `@capacitor/barcode-scanner` 3.1.3 is the fallback but is a
    one-shot native UI, not the kiosk's continuous scan.
17. **`optimization.styles.inlineCritical: false`** in apps/mobile's angular.json (S0: beasties' inline `onload` script is
    blocked by `script-src 'self'`; the web has the same setting).
18. **Detail routes live inside their tab's stack** (`tabs/<tab>/:id`; S0: Ionic lifecycle hooks fire only on the outlet
    that navigates).
19. **JDK 21 is on this machine** (`/usr/lib/jvm/java-21-openjdk-amd64`; the plan's §0 fact 19 said only 17 / 11), with
    KVM and two API 37 emulators: `scripts/mobile/android.sh` uses it; Temurin only where missing.
20. **The app's dependencies are installed at step 0** (one lockfile change; the Phase 9 precedent): `packages/client`,
    `apps/mobile` and `apps/mobile/plugins/capture-guard` exist as workspace packages with their manifests only (the
    root `workspaces` + `apps/mobile/plugins/*`); nothing imports them (the web build unchanged). C / M1 own the rest of
    those trees; a dependency change goes to the lead.

### Gates (p8-0, 2026-10-21) — G0
Ports: API 3431 (the rollback rehearsal's previous-release API), 4431 (the spike's static server); DBs
`ecms_platform_p80`, `ecms_platform_p80_prod`, `ecms_t_p80prod`, `ecms_t_p80_fresh`, `ecms_t_p80_{a4,a3,a1,authz,wa,ops}`,
the specs' own throw-away ones — all dropped at the end.
- **Shared builds; everything typechecks:** `@ecms/shared` build; `apps/api` (specs included) and its build;
  `apps/api/tsconfig.site.json`; `apps/web` app (`ngc -p tsconfig.app.json --noEmit`) and site; `e2e` — 0 errors each.
  (`apps/web/tsconfig.spec.json`: 17 errors, the known class in sse, subscription-view, attendance-sheet, website-models,
  wa-send — the same as int; none in a Phase 8 file.)
- **Vitest, full, own DBs** (`PLATFORM_DB=ecms_platform_p80` migrated; `ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB=p80_*`;
  `--maxWorkers=4`, CADDY_BIN, git safe.directory per process; the machine shared with other agents, load ≈ 12):
  on the final code HEAD 821809c (the docs commit after it changes no code) **547 files passed, 2 skipped;
  5,713 tests passed, 23 skipped, 0 failed** (842 s) — no load flake met. The run before the WP modules and the dependency install (the same contract and specs): **547 files passed,
  2 skipped; 5,713 tests passed, 23 skipped, 0 failed** (945 s). New specs: shared `mobile` (18),
  `test/mobile/{gate.int (7), off-cors.int (3), migration-0018.int (9)}`, the route inventory «Phase 8» (7), env «Phase 8»
  (4), otp-policy (+1), menu «Phase 8 OFF» (1); adjusted: platform 0002's settings list, platform 0014's whole-schema
  comparison (0016's objects left out), ops-alert-format's purpose list.
- **Migrations, fresh:** `migrate --platform` (the CLI) on an empty `ecms_platform_p80`: `platform migrated (version
  1792609940505)`, 17 journal rows, the CMS seed; a second run a no-op. Every tenant migration on an empty
  `ecms_t_p80_fresh` (`scripts/dev-tenant-db.sh`: 90 tables), then 0018 twice more by hand: `pg_dump --schema-only`
  identical. `migration-0018.int`: from 0017 → 0018 / from 0015 → 0016, two reruns identical, a later migrate no-op.
- **Migrations from production's state:** `git archive 6dd0a07` (production; int 0aa6735 = it + docs), its own `npm ci` +
  build: `migrate --platform` on an empty `ecms_platform_p80_prod` → 16 journal rows (version 1792573815808) + the CMS
  seed; `provision --slug p80prod` → tenant at 0017 (18 rows); production-like data (2 subjects, a teacher, a group, 50
  students with guardian / own numbers, 50 enrollments, 50 October installments half paid, 3 staff users with 9 web
  sessions, the portal on with 10 phone identities, their sessions, 20 auth attempts, access-log rows; 12 OTP challenges
  of every purpose, 2 platform secrets, the `portal` setting). This branch's `migrate --all`: `platform migrated (version
  1792609940505)`, `tenant p80prod migrated (version 1792609943364)`, `0 failed`; journals 16 → 17 and 18 → 19; **every
  existing table's row count unchanged** (tenant 85 tables → 90: the five new ones empty; platform 41 → 42); the 9
  sessions `client = 'web'`, the 10 identities `push_prefs = {}`, every `device_hash` null; `tenants.schema_version` =
  the new version, no migration error. A second `migrate --all`: nothing applied, counts identical; 0018's SQL twice
  more by hand and 0016's twice: `pg_dump --schema-only` identical (only pg_dump's random `\restrict` token differs).
- **The rollback rehearsal** (the previous release, 6dd0a07, on the migrated copy): its API (`dist/main.js` on 3431)
  starts clean; boot 200 (no `app`, no `primaryHost`), the owner's login, `/api/auth/me`, the student search,
  PortalAuthConfig all 200; nothing logged at error.
- **OFF is byte-identical** (the specs above): the boot (with / without `?portal=1`, the portal closed / open) and
  PortalAuthConfig the same bytes with `apps` missing, at its default and listing another center (push and the
  directory on), no `app` / `primaryHost`; over the real API process, every probed answer (preflights from the two
  Capacitor origins, a development origin and a stranger; the boot; PortalAuthConfig; a 404 route; an unknown host; the
  staff and portal cookie refreshes' 403 `bad_origin`) the same status, headers and bytes in the three states, and never
  an `Access-Control-*` header; the platform host the same while nothing is listed; every seeded role's staff menu and
  every platform role's console menu = the snapshot of the menus before Phase 8.
- **Spike S0:** below («Phase 8 — S0»): Ionic 9 zoneless chosen; the iOS simulator build and the FCM token wait for CI and
  the owner's Firebase project.
- **Production build:** initial **999.68 kB** raw / **244.65 kB** transfer (int 0aa6735: 999.71 / 244.64 — the same
  within ±0.05 kB: AppContext's two signals; the shared barrel's new modules are tree-shaken); the bytes are **identical
  before and after the dependency install** (`diff -rq` of the two builds: no difference — nothing imports the app's
  packages). The lockfile: +199 packages, no existing entry's version changed (5 entries lost a dev / peer flag: the
  app uses them at runtime).

### Ports, databases and the suggested grouping (Phase 8 work packages)
Blocks (avoiding 3000, 3300 / 4300, 3401, 3410–3422, 4410–4422, 3510–3522, 3610–3622, 4610–4622, 3431–3432,
4431–4432, 3531–3532, 8018 — p8-0 used 3431 / 4431 / 3531 and `ecms_platform_p80`). Every WP uses its own throw-away
databases: the platform DB below as `PLATFORM_DB` (create it over a connection to `ecms_platform`, then `migrate
--platform` with the branch), tenant test DBs `ecms_t_p8<x>_{a4,a3,a1,authz,wa,ops}` (`scripts/dev-tenant-db.sh`) for
`ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB`, the specs' own `ecms_platform_*` / `ecms_t_*` — dropped
when done; never another agent's. The app's browser e2e serves its web build on the WP's web port (with
`MOBILE_DEV_ORIGINS=http://localhost:<that port>` in the API's env); a fake FCM listens on the WP's fake-Odoo port + 20.
| WP | Worktree / branch | API | web / app (`ng serve`) | fake Odoo | ecms-site | door (Caddy) | Platform DB |
|---|---|---|---|---|---|---|---|
| P8-A1 staff mobile auth | `~/ecms-wt/s-p8-a1` `p8-a1` | 3440 | 4440 | 3540 | 3640 | 4640 | `ecms_platform_p8a1` |
| P8-A2 portal mobile | `s-p8-a2` `p8-a2` | 3441 | 4441 | 3541 | 3641 | 4641 | `ecms_platform_p8a2` |
| P8-A3 push | `s-p8-a3` `p8-a3` | 3442 | 4442 | 3542 | 3642 | 4642 | `ecms_platform_p8a3` |
| P8-A4 discovery + public | `s-p8-a4` `p8-a4` | 3443 | 4443 | 3543 | 3643 | 4643 | `ecms_platform_p8a4` |
| P8-A5 directory (optional) | `s-p8-a5` `p8-a5` | 3444 | 4444 | 3544 | 3644 | 4644 | `ecms_platform_p8a5` |
| P8-C client | `s-p8-c` `p8-c` | 3445 | 4445 | 3545 | 3645 | 4645 | `ecms_platform_p8c` |
| P8-W web | `s-p8-w` `p8-w` | 3446 | 4446 | 3546 | 3646 | 4646 | `ecms_platform_p8w` |
| P8-M1 mobile foundation | `s-p8-m1` `p8-m1` | 3447 | 4447 | 3547 | 3647 | 4647 | `ecms_platform_p8m1` |
| P8-M2 staff screens | `s-p8-m2` `p8-m2` | 3448 | 4448 | 3548 | 3648 | 4648 | `ecms_platform_p8m2` |
| P8-M3 portal screens | `s-p8-m3` `p8-m3` | 3449 | 4449 | 3549 | 3649 | 4649 | `ecms_platform_p8m3` |
| P8-M4 kiosk | `s-p8-m4` `p8-m4` | 3450 | 4450 | 3550 | 3650 | 4650 | `ecms_platform_p8m4` |
| P8-D desktop + P8-R release | `s-p8-d` `p8-d` / `s-p8-r` `p8-r` | 3451 | 4451 | 3551 | 3651 | 4651 | `ecms_platform_p8d` |
| P8-Q integration | `s-p8-int` `p8-int` | 3452 | 4452 | 3552 | 3652 | 4652 | `ecms_platform_p8int` |

**Suggested grouping (five agents; each group works its WPs in the order given, on ONE branch, using its first WP's
ports and DB):**
| Group | WPs (order) | Branch / worktree | Ports, DB | Starts |
|---|---|---|---|---|
| **api-auth** | A1 → A2 | `p8-api` `~/ecms-wt/s-p8-api` | A1's (3440 / 4440 / 3540 / 3640 / 4640, `ecms_platform_p8a1`) | now |
| **api-edge** | A4 → A3 (→ A5 only after the owner's and the lawyer's yes) | `p8-edge` `~/ecms-wt/s-p8-edge` | A4's (3443 / … / 4643, `ecms_platform_p8a4`) | now (A4); A3 once A1 is on `p8-int` (its staff half), rebased onto A2 for the portal half |
| **web** | C → W | `p8-web` `~/ecms-wt/s-p8-web` | C's (3445 / … / 4645, `ecms_platform_p8c`) | now (C); W after C, its live e2e once A1 is on `p8-int` |
| **mobile** | M1 → M2 → M3 → M4 | `p8-mobile` `~/ecms-wt/s-p8-mobile` | M1's (3447 / … / 4647, `ecms_platform_p8m1`) | now (M1's parts that need neither C nor A1: the project, Capacitor, slots, links, the update gate, secure storage); `@ecms/client` once C is on `p8-int`; M2 / M4 after A1, M3 after A2 + A3 |
| **release** | D → R | `p8-rel` `~/ecms-wt/s-p8-rel` | D's (3451 / … / 4651, `ecms_platform_p8d`) | now (D, independent); R once M1 builds |

**Merge order into `p8-int`** (the lead's; `--no-ff`, each followed by the route snapshots `-u`, the full vitest, the OFF
specs above, the portal suites): p8-0 → **web C** (a pure move, deployable alone) → **api-auth A1** → **release D** (any
time) → **api-edge A4** → **api-auth A2** (rebased onto Phase 9's L-A2 hunks: «Phase 9 — L-A2») → **web W** →
**api-edge A3** → **mobile M1** → **M2, M3, M4** → **release R** → (A5) → P8-Q (the integration QA, the adversarial
review of §7, the docs of §2.14, the device QA matrix) → R1.

### Phase 8 work-package ownership (exclusive; everything else read-only — the plan's §8 with step 0's files)
| WP | Owns |
|---|---|
| **p8-0 lead** | `packages/shared/**`, `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, every `package.json` + the lockfile (the dependency lists; C / M1 own their manifests' other fields), `apps/api/src/{app.module.ts,config/env.ts}`, `deploy/api.env.example`, `apps/api/src/auth/{decorators,apps-state,boot.controller}.ts`, the step-1 lines of `auth/guards/mobile-gate.guard.ts`, `apps/api/src/core/tenancy/tenant-context.ts`, `apps/api/src/mobile/mobile.module.ts` and every WP module file's NAME, the `app_find_center` lines of `commerce/otp/otp-policy.ts` and `platform/admin-actions/health.ts`, the `apps` line of `platform/settings/platform-settings.service.ts`, `apps/api/test/mobile/{gate.int,off-cors.int,migration-0018.int}.spec.ts`, `apps/api/test/auth/{route-inventory.spec.ts,routes-of.ts}`, `apps/web/src/app/core/context/app-context.ts` (the `app` / `primaryHost` signals), `apps/web/src/app/core/layout/{menu.spec.ts,menu-phase8-off.snap.txt}`, `docs/{CONTRACTS,PHASE8-APPS-PLAN}.md` |
| **P8-A1** | `apps/api/src/auth/mobile/**`, `auth/devices.controller.ts`, steps 2–4 of `auth/guards/mobile-gate.guard.ts`, `auth/guards/{jwt-auth,throttler}.guard.ts`, `auth/{token.service,refresh-tokens,session-stores,auth.service}.ts` (the mobile hunks), `auth/auth.module.ts` (providers / controllers), `core/http/{cors,app-setup}.ts`, `modules/users/user-devices.controller.ts` + the pairing service, the revocation hunks in `modules/users/**` (password change / reset, deactivation, roles → token_version), `modules/notifications/{stream-auth,hub}.ts` (the family hunk), `apps/api/test/mobile/staff-*.spec.ts`, `test/auth/**` additions, the route snapshots (-u) |
| **P8-A2** | `apps/api/src/portal/auth/mobile/**`, `portal/portal-auth.guard.ts` (the `m:p:` hunk, rebased onto L-A2), `portal/portal-token.ts`, `portal/auth/{limits,sessions,device,portal-me.controller,portal-staff.service,portal-auth.module,code-sign-in}.ts` (the mobile hunks), `portal/data/portal-erase.ts` (the self-erase reuse), the portal's sessions list (`app?`), `commerce/otp/{otp-policy,otp.service}.ts` (the device key: the portal's per-device rows and `app_find_center`'s per-device limit), `apps/api/test/portal/mobile-*.spec.ts`, the route snapshots (-u) |
| **P8-A3** | `apps/api/src/modules/push/**` (incl. `push-register.controller.ts`: PUT DEVICE_PATHS.currentPush and the portal's push routes — never A1's devices controller), `portal/data/portal-notifications.controller.ts`, `apps/api/src/cli/push-credentials.ts`, `apps/api/test/fakes/fake-fcm.ts`, the ONE-LINE hooks (separate small hunks) in `modules/notifications/bus.ts`, `whatsapp/chat/chat-live.ts`, `modules/notifications/attendance-sweep.job.ts`, `modules/attendance/attendance.service.ts`, `modules/pos/kiosk.ts`, `modules/marks/exams.service.ts` (publish), `modules/groups/sessions.ts`, `modules/billing/payments.ts`; the retention hunks (devices 30 d, outbox 7, portal notifications 90, pairings 7), `apps/api/test/push/**`, the route snapshots (-u) |
| **P8-A4** | `apps/api/src/platform/app-public/**` (the version controller; the module), `apps/api/src/commerce/signup/app-find-center.ts`, `modules/settings/center-logo.controller.ts` (the CORP hunk), `deploy/caddy/common.caddy` (the well-known hunk) + `deploy/caddy/static/well-known/*` (templates; real ids at R3), `deploy/local-caddy/*` (if needed), the `APP_LINK_PATHS` lines of `packages/shared/src/site/paths.ts` (one commit with Caddy), `scripts/test/caddy*.spec.ts`, `e2e/mobile-api.spec.ts`, the route snapshots (-u) |
| **P8-A5** | `apps/api/src/platform/app-directory/**`, the directory branch of `app-find-center.ts` (after A4) |
| **P8-C** | `packages/client/**` (but its manifest's dependencies), the moved web files and the web's import lines, `apps/web/src/app/app.config.ts` (the port providers), `apps/web/tsconfig*.json`, `apps/web/src/styles/_tokens.scss` (`@forward`), the root `vitest.config.ts`, `scripts/codemod-client-imports.mjs` |
| **P8-W** | `apps/web/src/app/features/settings/my-settings.*` («أجهزتي»), the user form's devices panel + kiosk pairing dialog, `features/admin/settings/apps.section.ts` + its entry in `platform-settings.page.ts`, `features/app-landing/**` (`/app`, `/app/pair` + their lines in `app.routes.ts`), the `...APP_SPA_PATHS` line of `packages/shared/src/site/paths.ts` (with the route), the center settings «تطبيق المحمول» section (+ its `extra-sections.ts` entry), i18n scopes (new `app` keys) + the Arabic lint, `APP_WEB_TID` keys, e2e `devices.spec.ts`, `kiosk-pairing.spec.ts`, `admin-apps.spec.ts` |
| **P8-M1** | `apps/mobile/**` except `src/app/features/{staff,portal,kiosk}/**` and the manifest's dependencies, `apps/mobile/plugins/capture-guard/**`, the root `package.json` scripts `build:mobile`, `mobile:sync`, `mobile:android`, `scripts/mobile/{native-strings,version}.mjs`, `MOBILE_TID` keys (its branches) |
| **P8-M2 / M3 / M4** | `apps/mobile/src/app/features/staff/**` / `features/portal/**` / `features/kiosk/**`, their `MOBILE_TID` branches |
| **P8-D** | `apps/desktop/**`, `.github/workflows/desktop.yml`, `scripts/{publish-desktop.sh,desktop-manifest.mjs,desktop-version.mjs}`, `deploy/caddy/files.caddy` (the `latest.json` hunk), `scripts/test/desktop-*.spec.ts` |
| **P8-R** | `.github/workflows/mobile-{android,ios}.yml`, `apps/mobile/ios/fastlane/**`, `scripts/mobile/android.sh`, `scripts/test/mobile-bundle-secrets.spec.ts`, `e2e/showcase/**` (the app projects), `docs/design/copy/app-store/**`, `docs/MOBILE.md`, the CMS legal and help hunks (the app section, the kiosk pinning article) |
| **P8-Q** | `p8-int`: the merges, the snapshots, `docs/{SAAS-PLAN,SAAS-DESIGN,PORTAL,PRIVACY,OPS}.md` (§2.14), the device QA runs |

### Briefs (what each group's prompt needs besides «read docs/CONTRACTS.md "Phase 8 — step 0" and "Phase 8 — S0" fully»)
- **All groups:** the toolchain at the top of this file; branch from `p8-0` (until it is on int); never edit a p8-0 file
  outside your hunks (list them in your report; changes go to the lead with the diff); the OFF invariant and its three
  specs; Egyptian MSA (docs/ARABIC-STYLE.md; the glossary: «جهاز الحضور الذاتي», «رمز QR», «رقم المحمول», «تسجيل الدخول»,
  «المركز»; new terms reported for the glossary); **never "Odoo" in a user-visible string — write «mediafish»**
  (`scripts/test/no-odoo-strings.spec.ts`); no secret, token, device id or phone in a log line (`request-log.ts` logs
  paths only); commits end with the Co-Authored-By line; never merge into int, never push, never stash, never pkill
  (`fuser -k`); your ports and DBs only, dropped at the end. Payment flows are never shown in the app (D13).
- **api-auth (A1 → A2)** — read the plan §0 (facts 1–5, 11–13), §2.1–2.7, §2.11, §2.13, §7 (rows: device binding, CORS,
  kiosk, logs, rate limits), §9 gate 2; CONTRACTS «Phase 4 (portal) — step 0» (the guard, sessions, limits), «Portal erase
  action», **«Phase 9 — L-A2»** (the exact hunks A2 rebases onto: `portal-auth.guard.ts`, `portal-erase.ts`,
  `portal-staff.service.ts`) and «Phase 9 — step 0» API wiring (the code sign-in, `identityReach`). A1: the mobile auth
  endpoints (login with AuthService's lockout + dummy hash, refresh with `RefreshTokens {reuseGraceMs, singleLive}`,
  logout, pair), `staff_devices` + the 5-device LRU cap, `signMobileAccess` / `verifyAccess(token, audiences)`,
  JwtAuthGuard `m:t:` (one indexed query: device live + family live + listed; `ctx().device`), the gate's steps 2–4,
  CORS (`core/http/cors.ts`, per host and only while listed — `off-cors.int.spec.ts` must stay green), the throttler's
  device tracker + the named `ip` throttler, the devices routes and the user form's, kiosk pairing (codes hashed, 10 min,
  10 / min per IP, 5 failures), the revocation matrix (each path clears push and invalidates the user cache), SSE's
  family re-check; A2: the portal mobile endpoints (request / verify / link / **code** / refresh / logout; the web's
  answers and timing floors), `portal_devices`, the `m:p:` guard hunk (one round trip), the per-device limits of §2.11
  (`portal/auth/limits.ts`, `otp-policy` / `otp.service` device key incl. `app_find_center`'s 5 / h), the self-erase,
  the sessions list's `app?`, login links on the primary host while listed, the App Review code (APP_REVIEW_*: that
  center only, logged, rate-limited, an ops alert). Gates: every existing auth and portal spec unchanged; the §2.4 matrix,
  the lifetimes table, the limits table (50 device ids from one IP stop at the IP ceiling), the 120 s grace, the CORS and
  error-header specs, a cookie endpoint's 403 for a Capacitor origin.
- **api-edge (A4 → A3)** — read §0 facts 6–10, 12–13, §2.7–2.10, §2.13, §6.4, §7 (deep links, push payload privacy),
  §9 gates 2 and 6; CONTRACTS «Phase 5 — step 0» (the outbox / wake / sweep / drain pattern, fake servers),
  «Phase 7 — P7-A console host» (the marketing host's API paths), «Phase 3 — Caddy». A4: `GET /api/public/app/version`
  (appVersionStatus; any failure → ok; Cache-Control 5 min), find-center for the app (OTP `app_find_center`, the same
  answer and timing for every phone, owners only without the directory), the center logo's CORP `cross-origin`, the
  well-known files (templates with placeholders; `APP_LINK_PATHS` into the lists in one commit with Caddy; `caddy
  validate` + the caddy specs), `e2e/mobile-api.spec.ts` through the door (preflights run once A1's CORS is on p8-int);
  A3: `modules/push/**` (fcm-client with node:crypto only — RS256 JWT, cached OAuth token, 4 in flight, 10 s; the errors
  table; the outbox, wake, sweep, drain with the re-checks; quiet hours; TTLs), the staff hook in `bus.ts` (kinds of
  STAFF_PUSH_KINDS, muted categories), the chat inbound hook, the portal producers (one `portal_notifications` row per
  following identity, `dedupe_key`), the portal notifications routes (the follow scope NOW), the push registration
  routes (app tokens only), `cli/push-credentials.ts` (stdin, sealed, never printed), `test/fakes/fake-fcm.ts`, the
  retention hunks. Gates: payload privacy (`pushPrivacyViolations` = [] on every fake-fcm body), enqueue → send → token
  cleanup, re-check drops, quiet hours, a no-op when `apps.push` is off.
- **web (C → W)** — read §3 (all), §2.4–2.5 (the UI side), §2.7 (`/app`), §2.10 (the console's release section), §4.5
  (tokens), §9 gate 1; CONTRACTS «Web conventions», «Phase 4 (portal) — step 0 / Web». C: a PURE move into
  `packages/client` (git mv, the codemod, the two session ports with `useExisting`, no behaviour change; the gates: web
  bundle ±1 KB, typecheck, full vitest, the e2e core + portal-qa + pos + kiosk + chat + notifications suites
  unchanged, the Arabic lint) — verify the application builder compiles the path-mapped sources (else ng-packagr partial
  Ivy, recorded); W: «أجهزتي» (web sessions; app devices only while `AppContext.app()`), the user form's devices panel and
  the kiosk pairing dialog (lean-qr, the code shown once with `formatPairingCode`), the console «التطبيقات» (`apps`,
  `app_release`), `/app` and `/app/pair`, the center settings «تطبيق المحمول» (the printable poster QR to
  `https://<primaryHost>/app`) — everything hidden while `app()` is null; the menu snapshot unchanged. Gates: e2e green,
  axe 0 serious (AR / EN, 390 / 1440).
- **mobile (M1 → M2 → M3 → M4)** — read §4 (all), §2.1 (the app side), §2.8 (deep links), §6.1, §6.5, §7, §9 gates 3–4;
  «Phase 8 — S0» (every finding; the spike's sources on branch `p8-spike` 9dcb15e are the reference for the Ionic 9 /
  Capacitor 8 setup, CSP, signal forms, `inlineCritical: false`, the device-check script). M1: the project (Angular
  22.2.1 zoneless, Ionic 9.0.7, Capacitor 8.5.3; verify `cap sync` with the hoisted workspace node_modules first and
  record it), the CSP, the theme (tokens from `packages/client/styles`), i18n (Transloco + the `app` scope, native
  strings for every push loc-key in both languages), slots and the picker, sessions over the ports, the interceptors,
  secure storage, the biometric lock, the update gate, `parseAppLink` with its fuzz corpus, push registration and taps,
  the encrypted cache, capture-guard (the Android app-switcher cover = `setRecentsHidden`; privacy-screen iOS only),
  the `learn` tab seam; M2–M4: the screens of §4.13–4.15. Gates: vitest (slots, links fuzz, update gate, interceptors,
  refresh-retry, cache crypto), the browser e2e (Chromium + WebKit, 390 × 844 and a tablet), axe 0 serious, the Android
  device / emulator checks.
- **release (D → R)** — read §5 (all), §6 (all), §7 (certificates and keys, supply chain, desktop), §9 gates 5 and 7, §10;
  «Phase 8 — S0» (the iOS workflow draft on `p8-spike`). D: 0.2.0 (`/admin` and the console host, the recent store
  migration, `freezePrototype` by QA, `backgroundThrottling`, payment mode, `desktop-version.mjs`), the updater (Rust
  only; the `latest.json` 204), signing hooks (secrets in the `release` environment), the Linux job,
  `PROTECTED_PATH_PREFIXES = ['/portal/learn/play/']` and «دخول الطلاب» (Phase 9 D24); R: the Android / iOS workflows
  (CocoaPods unless the CI matrix proves SPM), fastlane, `android.sh` (the machine's JDK 21), the bundle-secrets spec,
  the showcase app projects, the store texts (MSA, no testimonials, no counts, every claim true), `docs/MOBILE.md`.

### For the owner (before Phase 8 can be released)
From the plan's §10 and §11, with step 0's findings. Nothing here blocks the build; each blocks a release step (R1 needs
none of them).
1. **App identity** — confirm the permanent app id **`live.tadreb.ecms.app`** (Android package and iOS bundle id), the
   name «ECMS Pro» on both stores (check it is free), and approve the icon, adaptive icon and splash (from the brand
   mark). **(Before R3.)**
2. **Firebase** — a NEW project «ecms-pro» (not the tadreb.live one), analytics off; add the Android app
   (`live.tadreb.ecms.app`) and the iOS app; upload the **APNs auth key (.p8)**; create a service account with only
   *Firebase Cloud Messaging API Admin* and hand its JSON over for `cli push-credentials set` (stdin; never in a file in
   the repo); `google-services.json` / `GoogleService-Info.plist` go to CI secrets (API key restricted to the package and
   bundle). **(Before R3; the FCM token checks of S0 wait for it.)**
3. **Apple Developer Program** — ORGANIZATION enrollment (a D-U-N-S number, US$99 / year): iOS, TestFlight, the
   macOS Developer ID and notarization; the **Team ID** (the AASA file), an **App Store Connect API key** (App Manager)
   for CI, Push and Associated Domains on the identifier. **(Before R4; R3's well-known files need the Team ID.)**
4. **Google Play Console** — ORGANIZATION account (D-U-N-S, US$25 once: no 12-tester / 14-day closed test), a public
   contact email for the listing, Play App Signing (its SHA-256 for `assetlinks.json`), the **upload key** (`upload.jks`
   kept offline + a GitHub secret), a service account for CI uploads to the internal track. **(Before R3.)**
5. **Signing for the desktop** — Windows: check Azure Trusted Signing eligibility for the company (≈ US$10 / month), else
   an OV certificate with cloud signing (SSL.com eSigner or Certum, ≈ US$150–400 / year); macOS: the Developer ID
   Application certificate (item 3). The **updater private key** (`tauri signer generate`, with a password): two offline
   copies (the owner's password manager + an encrypted USB key) — losing it ends auto-update for every installed copy.
   **(Before R2.)**
6. **GitHub** — a spending limit for macOS minutes (10× rate, ≈ US$0.06–0.08 / min) and the `release` environment with
   required reviewers holding the signing / updater / store secrets; **push the throw-away branch `p8-spike` and run
   `.github/workflows/mobile-spike-ios.yml`** once (the iOS simulator build, SPM vs CocoaPods: S0's open check).
7. **Devices for QA** (§9 gate 4) — an Android phone of the owner's (the FCM token, a live camera scan of printed QR and
   Code128 cards, Keystore backup / restore), an iPhone and an iPad for TestFlight (VoiceOver in Arabic, the kiosk with
   Guided Access), a low-end Android at the minSdk (24).
8. **Privacy and legal** (the lawyer) — the app section of the privacy policy; the DPIA changes (Google FCM and Apple APNs
   as sub-processors: they receive the device token, the kind and internal ids — never a name, a phone or an amount);
   whether the portal notice needs a new version; the self-erase wording «حذف حسابي في البوابة»; the store audience
   (**13+** recommended; under-13s bring the Families policy); the phone directory (only if wanted). **(Before R5; the
   portal push for guardians starts only after.)**
9. **App Review access** — approve a fictitious review center with ONE portal test number and a fixed code
   (`APP_REVIEW_TENANT` / `_PHONE` / `_CODE` in api.env: that center only, logged, rate-limited, alerted) and a staff
   account on it. **(Before the first store submission.)**
10. **Store texts and screenshots** — approve the AR / EN listings (MSA, no testimonials, no counts, every claim true) and
    the screenshot sets from the showcase pipeline («مركز النور التعليمي»).
11. **The open questions of plan §11** (the defaults step 0 assumed, all reversible before R3): a new Firebase project
    (yes); the phone directory (OFF; P8-A5 not built unless wanted); students in the app at launch (yes, 13+); session caps
    180 / 365 days; the biometric lock suggested, not forced; staff push kinds = STAFF_PUSH_KINDS (no `payment.collected`;
    no staff quiet hours); the kiosk exit = a local PIN; thermal printing and an offline attendance queue left for 8b;
    custom-domain centers use their subdomain in the app (links move only for listed centers); macOS 13+; `.deb` updates
    from the download page unless the updater supports them; the web portal does not show the new notifications list
    yet; versions supported: the last 2 minor versions or 90 days; no center-level switch (the platform list is enough).
12. **Availability** for R3 (push credentials over stdin, the first device install) and the Play / App Store submissions.

## Phase 8 — S0 (the spike; throw-away branch `p8-spike` 9dcb15e, worktree `~/ecms-wt/s-p8-spike`)
The plan's §4.1 spike, run on this machine (Linux, no Xcode). The spike app `spike/mobile` (its own package.json and
lockfile, outside the root workspaces): Angular 22.2.1 + `@ionic/angular` 9.0.7 + Capacitor 8.5.3 + the §4.4 plugins —
two tabs (`ion-tabs`, `ion-router-outlet`), a modal, an alert, a toast, Angular signal forms (`form()` + `[formField]`,
public API in 22.0) on `ion-input`, `ion-refresher`, `ion-infinite-scroll`, 1,000 rows, an RTL toggle; all state in
signals; `ionViewWillEnter` hooks. Built zoneless (`provideZonelessChangeDetection()`, no zone.js) AND with zone.js
0.15.1, under §4.3's CSP. Scripts: `spike/check.mjs` (browser), `spike/check-device.mjs` (the Android WebView over its
DevTools socket), `spike/serve.mjs`; the iOS workflow draft `.github/workflows/mobile-spike-ios.yml` (manual; macos-15;
matrix SPM / CocoaPods; simulator build, launch, screenshot, logs as artifacts). The spike's appId is
`live.tadreb.ecms.spike` on purpose (a throw-away build never uses the permanent id).

**Decision: Ionic 9 + zoneless** (§4.1 rule 1): every check runnable here passes zoneless; zone.js is not needed.

| Check | Result |
|---|---|
| Production builds | zoneless initial **846.28 kB raw / 182.90 kB transfer**, 0 warnings; the zone.js variant 887.70 / 195.26 (polyfills 34.59 kB); pages lazy |
| Browser, 390×844: Chromium + WebKit, both builds | **21 / 21 in each of the 4 runs**: Zone absent / present; `ionViewWillEnter` (first, back, tab switch); a bare `setInterval` → signal → view; 1,000 rows; infinite scroll (+100 in ~300 ms); push / back; RTL; pull to refresh; the signal form's value + validity through Ionic's CVA; the modal's didDismiss; the alert's awaited role; the toast; a Network listener → signal (offline / online); **0 console errors, 0 CSP violations, 0 HTTP ≥ 400** |
| Android build | `cap add android` → minSdk **24**, compile / target **36**, AGP 8.13.0, Gradle 8.14.3; `assembleDebug` with JDK 21 → **32.4 MB debug APK** (first build ~11 min with downloads, incremental 82 s); google-services applies only when `google-services.json` exists, so the build passes without it |
| Android 17 / API 37 emulator (Pixel_10_Pro_XL, 16 KB pages, WebView 145; run `-read-only -no-snapshot`) | zoneless (`Zone` absent, Ionic `md`, origin `https://localhost`); the device check **13 / 14** — navigation, overlays, the signal form, RTL, infinite scroll, `ionViewWillEnter`; the 14th is the debug bridge's console logging (finding 6). The `resume` listener → signal → view (screenshot `resume=1`); hardware Back pops the Ionic stack |
| Edge-to-edge safe areas | Capacitor 8 `SystemBars.insetsHandling: 'css'` + `viewport-fit=cover` → `--safe-area-inset-top` 53 px / bottom 24 px → Ionic's toolbar padding 53 px, the tab bar 24 px; screenshot correct |
| Plugins on the emulator | secure storage set / get / remove with `KeychainAccess.afterFirstUnlockThisDeviceOnly` ✓; ML Kit `isSupported` ✓ and **decoded a QR (a receipt URL) and a Code128 made by the web's own `code128.ts`** (`readBarcodesFromImage`) ✓; keep-awake ✓; privacy-screen enable / disable ✓ (but finding 3); device info ✓; FCM loads, `getToken` rejects cleanly without a Firebase config (no crash) |
| 16 KB page size | every 64-bit `.so` (ML Kit barhopper, CameraX, datastore) 0x4000-aligned; `zipalign -c -P 16` OK (the 32-bit barhopper 4 KB: not covered by the rule) |
| iOS | `cap add ios` works on Linux (SPM default; no Xcode here). **Not run: the simulator build — the owner pushes `p8-spike` and starts the draft workflow** |

**Findings (each now a contract item — Deviations 14–19):**
1. **Ionic 9 imports from `@ionic/angular`** (standalone is the default); `@ionic/angular/standalone` no longer exists;
   the NgModule build moved to `@ionic/angular/lazy`; per-component entry points exist (`@ionic/angular/ion-button`).
   Angular 22 defaults to OnPush, so lifecycle hooks write signals.
2. **`optimization.styles.inlineCritical: false`** is required (as on the web): beasties' inline `onload` script is
   blocked by `script-src 'self'`, the stylesheet stays `media=print`, overlays and clicks break.
3. **`@capacitor/privacy-screen` 2.0.1 ALWAYS sets FLAG_SECURE on Android** (`preventScreenshots` is deprecated and
   ignored; screencap came back black) — it cannot give §7's «app-switcher cover, no FLAG_SECURE»: Android →
   capture-guard's `setRecentsHidden`; iOS → privacy-screen (or capture-guard's cover).
4. **`@capacitor-mlkit/barcode-scanning` 8.2.1 is CocoaPods-only on iOS** (podspec, `GoogleMLKit/BarcodeScanning ~>
   8.0.0`); Capacitor 8's SPM project drops it with a warning. Every other plugin has both a podspec and a
   `Package.swift`. → the iOS project on **CocoaPods** (`cap add ios --packagemanager CocoaPods`; the Podfile is
   generated with all 21 pods) unless the CI matrix proves otherwise; `@capacitor/barcode-scanner` 3.1.3 (SPM) is a
   one-shot native UI, not the kiosk's continuous scan.
5. **Ionic lifecycle hooks fire only on the outlet that navigates:** detail routes live inside their tab's stack
   (`tabs/<tab>/:id`); a root-level detail gives the tab page no `ionViewWillEnter` on back.
6. **Debug builds log handled plugin rejections as console errors** (Capacitor's debug bridge): Ionic core probes the
   iOS-only `Keyboard.getResizeMode` on Android; FCM rejects without a Firebase config; Capacitor's first safe-area CSS
   injection runs before the document exists. M1's device «0 console errors» gate allow-lists exactly these.
7. **Capacitor's template sets `android:allowBackup="true"`** → M1 sets `false` + `dataExtractionRules` (§4.3).
8. **This machine has JDK 21** (`/usr/lib/jvm/java-21-openjdk-amd64`, 21.0.12.1; the PATH's `java` is 17, `JAVA_HOME`
   11), usable KVM (an ACL on `/dev/kvm`) and two API 37 AVDs (Medium_Phone, Pixel_10_Pro_XL; 16 KB, x86_64). The
   Android SDK: platforms 29, 31, 34, 36, 37.0; build-tools 35.0.0, 36.0.0, 37.0.0; NDK 30.0.14904198; emulator
   37.1.11.0; cmdline-tools latest; system images API 30–37 (35 includes a tablet image). `ANDROID_SDK_ROOT` is set,
   `ANDROID_HOME` is not. No Xcode or CocoaPods: iOS builds run on a GitHub macOS runner.

**Still needs CI or the owner's devices** (each is a later gate, none blocks the build): the iOS simulator builds (SPM
vs CocoaPods) and launch; an FCM token on Android and iOS (the owner's Firebase project: `google-services.json`,
`GoogleService-Info.plist`, the APNs key) and the foreground `presentationOptions` suppression; safe areas on a notched
iPhone; Keychain `afterFirstUnlockThisDeviceOnly` and a backup / restore carrying no session, on real phones; a live
continuous camera scan of printed QR and Code128 cards (Android + iPhone); a low-end Android at minSdk 24 and an
Android 13 / 14 mid-range; biometric, local notifications and keep-awake on iOS; **`cap sync` with the monorepo's
hoisted node_modules** (the spike had its own; M1 verifies it first).

## Phase 8 — C (`packages/client`, `@ecms/client`; branch `p8-web` 6453b8c + 6d1b22e)
A pure move (plan §3) by **`scripts/codemod-client-imports.mjs`** (kept: a later move adds a `MOVES` row): `git mv`, then
only module specifiers change. Specs move with their module unless they also test web files.
- **Layout** — `packages/client/src/<area>/<file>.ts`, imported as **`@ecms/client/<area>/<file>`** (no barrel):
  `pos/` scan-router, beep, wake-lock, kiosk.state, pos-api, pos.state + **terminal-settings, unconfirmed-payment**
  (pos.state imports them); `payments/` collect-submission, fifo, payment-mismatch; `attendance/` attendance-api,
  attendance-sheet.state, session-phase; `portal/` portal-api, -errors, -data, -config, -link + **portal-link-early**
  (portal-link re-exports it; the web's startup imports it), portal-format, portal-home.store; `chat/` chat-api,
  chat.model; `notifications/` sse, notification-text, nav-badges; `i18n/` i18n.service, ltr-number, transloco-loader;
  `format/time12`; `http/access-402`. Specs left in the web (they test web files too): portal-format, portal-home.store,
  chat.model, time12. `packages/client/styles/_tokens.base.scss` (mixins `raw()`, `status()`, `status-dark()`; Sass
  variables for the brand and the surfaces) — the web's `styles/_tokens.scss` `@forward`s it (its CSS byte-identical).
- **Compiling** — the web maps `@ecms/client/*` → `../../packages/client/src/*` (`apps/web/tsconfig.json` `paths`) and adds
  the sources to `tsconfig.app.json` / `tsconfig.spec.json` `include`: the application builder compiles path-mapped
  sources outside the project root (no ng-packagr). `packages/client/tsconfig.json` type-checks the package alone; the
  root vitest runs `packages/client/src/**/*.spec.ts`; `boundary.spec.ts` keeps it to `@ecms/shared`, `@angular/core`,
  `@angular/common/http`, `@angular/cdk/bidi`, `@jsverse/transloco`, `rxjs` (specs: + vitest, `@angular/compiler`, `node:*`)
  and its portal modules to `portal/`, `i18n/`, `format/`.
- **Ports** (abstract classes): `auth/staff-session.port.ts` **`StaffSessionPort`** {user, accessToken, can(), refreshOnce(),
  expire()} — web: `{provide: StaffSessionPort, useExisting: AuthService}` in app.config.ts (AuthService implements it);
  `portal/portal-session.port.ts` **`PortalSessionPort`** {state, me, epoch, accessToken(), refresh(), end()} with
  `PortalSessionState`, `PortalEndReason`, `NoPortalSession`, `X_ECMS`, `endReason()` (moved out of the web's
  portal-session.ts) — PortalApi and PortalData inject it; the web's cookie `PortalSession` implements it;
  `pos/wake-lock.port.ts` **`WakeLockPort`** (web: ScreenWakeLock) and `pos/feedback.port.ts` **`FeedbackPort`** (web:
  Beeper) — the web's pages construct them directly, the app provides its own.
- **Deviation (accepted by the lead):** the web binds `PortalSessionPort` on the portal's lazy route, not in app.config —
  `features/portal/portal.routes.ts` `providers: [{provide: PortalSessionPort, useExisting: PortalSession}, PortalApi,
  PortalData]` (the two services stay `providedIn: 'root'`, so the app binds the port at its root and needs nothing
  else): app.config importing PortalSession would break portal-boundary.spec and put the portal into the initial bundle.
  `portal-harness.testing.ts` binds it too.
- **Hunks outside C's files:** `features/portal/portal.routes.ts` (the providers), `features/portal/portal-session.ts`
  (implements the port; its moved declarations), `features/portal/portal-harness.testing.ts` (one provider),
  `core/auth/auth.service.ts` (`implements StaffSessionPort`), `scripts/test/no-odoo-strings.spec.ts` (+
  `packages/client/src`, authorized by the lead); import lines only in `learn/learn-api.ts`, `portal-session.spec.ts`,
  `portal-preload.spec.ts` (+ the early module's path it reads).
- **Gates (2026-10-21):** ngc (web app) 0 errors; tsconfig.spec the known 17 (4 now under packages/client); web + client
  vitest 161 files, 1,718 passed, 5 skipped; arabic-lint, no-odoo, shared 602 passed; production build initial
  **999.95 kB** raw / 245.32 kB transfer (p8-0: 999.68 / 244.69 — esbuild splits one initial chunk in two since the
  portal route imports its services), styles CSS byte-identical; `LRN_BUNDLE_STATS` learning-bundle 9 / 9; e2e (ng serve,
  the stack's API, `E2E_CONSOLE_HOST=off`): full, pos, kiosk, receipt, marks 5 / 5, chat, notifications, portal 17
  passed / 1 skipped.

## Phase 8 — W (the web's «ECMS Pro» screens; branch `p8-web`, on C + P8-A1 `acbe15b` + p8-0 `4a55ca8`)
Everything app-specific is hidden while `AppContext.app()` is null (the boot, the menus — `menu-phase8-off.snap.txt` —
unchanged): app rows, kiosk pairing, the «تطبيق المحمول» tab, `/app`'s store buttons. While OFF the devices panels list
the browser sessions only (plan §9 R1; the lead's ruling 2026-10-22) and no center page asks for an app route.
- **«أجهزتي»** (`features/settings/devices/my-devices.ts`, in `my-settings.page.html`, center hosts): GET / DELETE
  DEVICE_PATHS.mine / mineOne / mineOthers (asked first). Every role that opens /settings/me (teacher included); a
  kiosk-only account never reaches it (kioskLockGuard). `my-settings.page.ts` imports LabelFor (axe «label»).
- **A user's «الأجهزة»** (`devices/user-devices.dialog.ts`, lazy): Settings → المستخدمون → the row's actions «الأجهزة»
  (`APP_WEB_TID.devices.userOpen(id)`) — DEVICE_PATHS.user / userOne / user (DELETE: every device, asked first; a kiosk
  tablet asked first). **«ربط جهاز»** (`devices/kiosk-pairing.dialog.ts`) only while the app is available AND the account
  is kiosk-only (its roles' permissions, `isKioskOnly`): POST kioskPairing → the lean-qr QR of `url` and the code
  (`formatPairingCode`) with the minutes left, shown once; the user's devices read every 3 s until a new kiosk device
  appears («تم ربط الجهاز»); «إلغاء» / closing it DELETEs the code; a 409 `pairing_not_kiosk` shows its message.
- **The console's «التطبيقات»** (`features/admin/settings/apps.section.ts`, key `apps` in `platform-settings.page.ts`):
  `apps` (all / the list — taking centers off asked first —, push, directory — asked first) and `app_release` (per
  platform latest / min / soft / storeUrl, notes; every field checked as AppReleaseSettingsSchema: `apps-settings.ts`).
- **Settings → «تطبيق المحمول»** (`settings/center/mobile-app.section.ts`, extra section `app`, settings:center, visible
  while `app()`): the poster QR to `https://<primaryHost>/app`, the address, «طباعة الملصق» (`features/app-landing/
  app-poster.ts`: one A4 page appended for the print only), pairing hint, push.
- **`/app`, `/app/pair`** (`features/app-landing/**`, `app.routes.ts` `app`, center hosts, public; `...APP_SPA_PATHS` in
  CENTER_SPA_ROOT_PATHS): `/app` — app ON: the store buttons from `GET MOBILE_PATHS.publicApp.version` (`storeUrl`, store
  hosts only; A4) else «قريبًا على Google Play وApp Store», «فتح المركز في التطبيق» (`mobileSchemeUrl`), how to add the
  center; app OFF: «قريبًا», no request. `/app/pair`: the instruction, `#c=` out of the address bar, noindex / no Referer.
- **i18n:** `settings.devices.*`, `settings.center.{sections,hints}.app`, `settings.center.app.*`;
  `platform.settings.{sections,hints}.apps`, `platform.settings.apps.*`; the new scope **`app-landing`** (`appLanding.*`;
  not `app`: the mobile app's own scope is `app`). New glossary terms: «أجهزتي»، «ربط جهاز حضور ذاتي» / «ربط جهاز»،
  «تطبيق المحمول»، «ملصق التطبيق»، «التطبيقات» (console)، «اقتراح التحديث تحت»، «فتح المركز في التطبيق».
- **Hunks outside W's files:** `features/settings/center/users.section.ts` (the «الأجهزة» menu item and its lazy open);
  `packages/shared/test/mobile.spec.ts` (`/app` is now in CENTER_SPA_ROOT_PATHS; the App Links files still A4's).
- **e2e** `devices.spec.ts`, `kiosk-pairing.spec.ts`, `admin-apps.spec.ts` (+ `helpers/app-web.ts`): part A against a
  stand-in of the device routes, part B against A1 (live); `/app`'s store call answered by a stand-in until A4 is merged.

## Phase 8 — integration (`p8-int`, P8-Q; from p8-0 4a55ca8; worktree `~/ecms-wt/s-p8-int`)
**Scope (the owner, 2026-10-22: «do mobile apps later, finish now all web phases»):** the integration of the four finished
groups — web (C + W), api-auth (A1 + A2), release (D + R) and api-edge (A4 + A3) — plus int, is the FINAL p8-int.
There is no stage 2: `p8-mobile` (M1–M4) is NOT merged; `apps/mobile` stays the step-0 manifests;
`packages/shared/src/mobile-testids.ts` and the root `vitest.config.ts` stay as p8-0 / C left them (the mobile branch's
additions come later). D's desktop 0.2.0 code is merged but unpublished (`DESKTOP_DOWNLOADS_ENABLED` false, no
`latest.json`, no updater key). Everything ships OFF.

**The merges (`--no-ff`, never a rebase), in the planned order:** p8-0 → **p8-web 2dd490f** (C + W; it carried A1
acbe15b) = aa93a33 → **p8-api 61500aa** (A1 + A2) = 18c7f29 → **p8-rel 03b45f1** (D + R) = 49b9462 → **p8-edge 70849d9**
(A4 + A3; it carried p8-api) = c25aa2e → **int 1e205fe** (production 1cf3926 + docs) = f98ceed. Conflicts: only in the
edge merge — `packages/shared/test/mobile.spec.ts` (A4's «App Links files in PLATFORM_SITE_PATHS / CENTER_NEVER_SITE_PATHS»
test and W's «`/app` in CENTER_SPA_ROOT_PATHS», both kept as two tests) and `scripts/test/caddy.spec.ts` (D's
`latest.json` and A4's well-known route, both compared apart from Release 0). `npm ci` after the merges (the lockfile is
step 0's; no group changed it — p8-web added `packages/client`'s `typecheck` script, p8-rel the desktop's version).
An earlier, interrupted attempt of this branch (merged in another order from older tips, no commit of its own) is kept as
the local branch **`p8-int-prev`** (3ba9d24) for reference only.

### The items given to the lead (each recorded here)
1. **Route snapshots and zero-change.** `route-inventory.snap.txt` / `route-surfaces.snap.txt` regenerated with `-u`
   after each merge: the merges produced them already (git's merge of the groups' `-u` files = the regenerated ones;
   `-u` changed nothing). Zero-change's EXPECTED rows (whatsapp/qa/zero-change.int.spec.ts): A4's
   `GET /api/public/app/version`, A1's `GET /api/auth/devices` + `/api/users/:id/devices`, A3's
   `GET /api/portal/notifications` + `/api/portal/push/prefs` — once each; A2 added no GET (its routes are POSTs, its
   sessions-list field `app?` is absent for web families); the two «التعلّم» rows from int kept; the run passes (3 / 3).
2. **The portal switched off** (`portal/data/portal-admin.service.ts` endEverySession): `revokePortalDevices(tx,
   undefined, now, 'portal_off')` in the same transaction as the sessions — every app device ends at once, its push
   token cleared (the guard refused the family before, but the rows stayed live with their tokens). Spec:
   `test/portal/mobile-auth.int` «the center switches its portal off…» (fails without it). d15d64f.
3. **`e2e/helpers/stack.sh`:** the API gets `${E2E_FCM_URL:+FCM_API_BASE=$E2E_FCM_URL}`; ecms-site starts with
   `-u FCM_API_BASE -u GOOGLE_TOKEN_URL` (its production env refuses an http URL). 39f5359.
4. **`loginAs` race** (`e2e/helpers/auth.ts`): the login response's body is read right after it arrives, before the app
   leaves `/login` (after the navigation Chromium may drop the buffer: «No resource with given identifier found» — the
   receipt / kiosk / marks flake). 285b862.
5. **Seed counts:** release's 3de07f0 (seed-content.spec: **22 help articles, 33 posts**) holds after int: int's
   «التعلّم» article is `21-learning.md`, R's kiosk article `22-kiosk-tablet.md` (22 help + 11 blog = 33 posts);
   cms-seed 100 % green.
6. **Showcase stack:** `scripts/showcase/stack.sh` writes `MOBILE_DEV_ORIGINS=http://localhost:4492`
   (`SHOWCASE_APP_PORT`) into the API's env and leaves it out of ecms-site's copy (production refuses it); docs/MOBILE.md
   says so. 27315f7.
7. **Cross-group deviations (reviewed, accepted):**
   - the web binds `PortalSessionPort` on the portal's lazy route (C): keeps the portal out of the initial bundle and
     portal-boundary.spec green; the app (later) binds it at its root;
   - A3's session push hook lives in `modules/groups/session-hooks.ts` (where a session edit is processed — the plan said
     `groups/sessions.ts`): one line after the staff `notify()`, inside the transaction, in a SAVEPOINT that never throws
     into the business write; a no-op without PushModule or while `apps.push` is off;
   - `whatsapp/chat/chat-live.ts` is untouched: PushModule registers its own `onWaCoreEvent` listener
     (push-producers.ts `chatInbound`), the inbox's own rule (canReadChat) for the recipients;
   - `portal/qa/closed.int`: the app's @MobileApi portal routes answer 404 `mobile_disabled` (the app's gate runs before
     the portal's) instead of `portal_disabled` — still 404, no-store, noindex; the OFF invariant;
   - the notice exemption of `POST /api/portal/me/erase` (@PortalApi({notice: false})): a data subject can always
     delete their account (Apple 5.1.1(v)); the route inventory pins it as the only notice-exempt app route. P8-Q adds:
     404 `mobile_disabled` while the center is not listed, and the number's limits kept (security review below).
8. **Leftover local DBs** of api-edge's killed vitest: `ecms_platform_t_mvje6adm3280`, `ecms_t_m1wmvje6b6p9532a`,
   `ecms_platform_q4_mvje5skk9425`, `ecms_t_q4mvje5skk9425a` / `b`, `ecms_platform_a5_mvjdywhi9029` — no connection in
   `pg_stat_activity`: dropped.

### The security review (plan §7; three independent read-only reviewers + the lead; each real finding fixed with a spec that fails without it)
| # | Finding | Severity | Fix (commit) | Spec |
|---|---|---|---|---|
| S1 | The web's cookie refresh / logout found ANY family's row: an app refresh token sent as the browser's cookie (X-ECMS, no Origin — curl) rotated into a web session, past the device binding, the absolute cap and the `apps.mobile` switch (and minted a parallel live chain inside the web's 10 s grace) — staff and portal | **high** | `TenantSessionStore.find` reads only its own `client`; the browser's `PortalSessionStore` (`families: 'web'`: refresh, logout, the sign-ins' revoke of the prior cookie) never finds a family bound to a `portal_devices` row (24c5c54) | mobile/q-review.int (2) |
| S2 | The self-erase deleted the number's `portal_auth_attempts` and `otp_challenges`, which every OTP limit counts (per number, per address, per device, the center's budget): sign in → erase → again = codes without limit (SMS / WhatsApp cost), on any center, the app OFF included | medium | a self-erase keeps them (HMACs only, purged by retention; the staff's erase unchanged); the route answers 404 `mobile_disabled` while the center is not listed (24c5c54) | mobile/q-review.int (2), portal/mobile-auth.int (updated) |
| S3 | Push went to a device while its row was live and before its absolute cap, even after its family's sliding expiry — a phone unused 60 days kept receiving up to 120 days more, and «الأجهزة» (live families only) could not end it | medium | queueing and the send re-check need a live refresh row of the device's family (`STAFF_FAMILY_LIVE` / `PORTAL_FAMILY_LIVE`, the guards' rule) (065d4e2) | push/staff-push.int (+1), push/portal-push.int (+1, the drop table +1) |
| S4 | The portal's push and «الإشعارات» ignored the center's portal settings: `payment.recorded` went out with `showMoney` off (the default); a hidden attendance / results / schedule section was told too | medium | `@ecms/shared` `PORTAL_PUSH_KIND_SECTION` + `portalPushKindShown` / `portalPushKindsShown` — no row and no push; dropped `section_off` at send; not listed, counted or marked (065d4e2) | push/portal-push.int (+1, the list, the drop table), shared mobile (+1) |
| S5 | A paired kiosk tablet kept working when its account stopped being kiosk-only (a role widened) — the tablet in the lobby got the new permissions for up to 365 days | low | JwtAuthGuard refuses it (401 `token_revoked`); its refresh ends it (`token_version`) (24c5c54) | mobile/q-review.int |
| S6 | A kiosk token could list and sign out its sibling tablets (`GET` / `DELETE /api/auth/devices`) | low | 403 `forbidden` for a kiosk device or a kiosk-only account on «أجهزتي»'s three routes; the staff use the user's «الأجهزة» (24c5c54) | mobile/q-review.int |
| S7 | A learning code + PIN reset or «إيقاف» ended the code identity's sessions but not its app devices (push token kept) — a §2.4 matrix row | low | `revokePortalDevices(…, 'identity')` in `learning/credentials` endSessions (24c5c54) | learning/credential-devices.int |
| S8 | The app's find-center passed the raw address to the OTP service: IPv6 counted per address, not per /64 (the 40 / h ceiling rotated away inside one /64; the budget exhausted in ~30 min) | low | `limitAddress(req.ip)` as the portal's since p9-fix O2 (24c5c54) | mobile/app-public.int (+1) |
| S9 | The push worker and sweep logged a DrizzleQueryError's message, which quotes the parameters (an FCM token, a phone) | low | `loggableError(e).msg` (065d4e2) | — (the filter's own spec) |
| S10 | `push.tokenMax` 4096: a long random token answered 500 (the unique push_token btree entry, ≤ 2,704 bytes) | low | `MOBILE_LIMITS.push.tokenMax` 2048 (real tokens ~150–200) (065d4e2) | push/staff-push.int (fails with 4096) |
| S11 | `pushPrivacyViolations` ran in specs only; the message copied `r` / `id` / `sid` from the row unchecked | low (hardening) | `pushRowPayloadOk` at send: integer ids, a PUSH_ROUTES key of the row's target, `chat:<id>`, no other key — else dropped `payload` (065d4e2) | push/payload-privacy (+1) |
| S12 | A pass crossing 22:00 sent portal rows in the quiet hours (read once per pass); a production service account could name any https `token_uri` | low (hardening) | quiet hours per batch; production accepts only `https://oauth2.googleapis.com/token` (065d4e2) | push/fcm-client (+1) |

**Checked and sound** (the reviewers' coverage): audiences — a center host's JwtAuthGuard takes only `t:<id>` /
`m:t:<id>`, PortalTokens only `p:<id>` / `m:p:<id>`, every `m:*` token needs `fam` + a UUID `dev`; one query checks the
device (family, user, public id, not revoked, before its cap), its live family, the listing and token_version; the SSE
stream binds the app's own family; refresh binds the body `deviceId` (mismatch ends family + device), the cap before
rotation, reuse after the 120 s single-live grace ends family + device; one device per family, `replaced`, the LRU cap
under the user-row lock; pairing codes 80 bits (Crockford without I / L / O / U, so normalisation loses nothing),
domain-separated sha256, 10 min, single use under FOR UPDATE, re-checked kiosk-only at redemption, never logged; CORS —
never credentials, only the exact allowlisted origins, `/api/*` only, never the console host, fail-closed, the same
normalised host as tenancy, `trust proxy` loopback (Caddy overwrites X-Forwarded-*), the cookie endpoints 403 for app
origins; the find-center answer and work identical for every phone, the challenge bound to phone + purpose, 5 tries
under FOR UPDATE, ≤ 6 challenges / number / day; the throttler's per-device counters each with an address ceiling,
/64-grouped; the well-known files (fixed rewrite targets, `invoke` before every handle, JSON, 1 h, never a redirect, off
while `ECMS_APP_LINKS_DIR` is unset); the self-erase bearer-only (no CSRF), `{confirm: true}`, the caller's identity only,
serialized with sign-ins; the FCM message (loc-keys + ids, `visibility: PRIVATE`, no loc-args / image / analytics
label), staff / chat / portal recipients and their send-time re-checks, tenant isolation, registration by app tokens
only, tokens never answered, cleared on every revocation; the credentials sealed, stdin-only, never printed; the
version endpoint (store hosts only, any failure `ok`); the logo's CORP.

**Open (low; risk accepted for R1, the app OFF):**
- **O1 — staff refreshes are not serialized with revocations** (the portal's Q7 lock has no staff twin): a web refresh
  in flight while «أجهزتي» ends that web session (P8-A1's `DELETE /api/auth/devices/web:<id>`, `?others=1`, the admin's
  «الأجهزة») can leave its successor live — a narrow race, as before Phase 8 for the web's own logout. For an app family
  the device row is the anchor (the guard and the app's refresh refuse an ended device; S1 closes the web path). Fix
  later: an advisory lock per user around refresh and every revocation.
- **O2 — the named `ip` throttler counts apart from the web's default**: on a listed center, web + app headers double
  one address's per-minute share on the web's sign-in routes (account lockout still applies per account). Fix later: a
  shared key.
- **O3 — `chat.inbound` is not re-checked against `chat:read` at send** (a role edit within the row's 1 h TTL; the payload
  is a loc-key and a conversation id).
- **O4 — unlisting a center is a pause:** its app families and devices stay (refused while unlisted; S1 closed the web
  path); listing it again revives sessions still inside their windows. Documented, not changed (the plan's «unlisted»
  revoke reason stays unused).
- **Contract text corrected:** «5 failures per pairing» counts a RIGHT code whose account is no longer kiosk-only; an
  unknown code counts against nothing (it is looked up by hash) — brute force is bounded by 80 bits and 10 / min per
  address.

### Hunks outside the integration's own files
`portal/data/portal-admin.service.ts` (item 2), `e2e/helpers/{stack.sh,auth.ts}`, `scripts/showcase/stack.sh`,
`docs/MOBILE.md` (one sentence), and the security fixes: `auth/{session-stores,devices.controller}.ts`,
`auth/guards/jwt-auth.guard.ts`, `auth/mobile/mobile-auth.service.ts`, `portal/auth/{sessions,portal-auth.service,
code-sign-in}.ts`, `portal/auth/mobile/portal-self-erase.controller.ts`, `portal/data/{portal-erase,
portal-notifications.controller}.ts`, `learning/credentials/credentials.service.ts` (Phase 9's file: one hunk in
`endSessions`), `commerce/signup/app-find-center.ts`, `modules/push/{push-outbox,push-drain,portal-events,push-message,
fcm-client,push-wake,push-sweep.job}.ts`, `packages/shared/src/mobile.ts` (`PORTAL_PUSH_KIND_SECTION`,
`portalPushKindShown(s)`, `push.tokenMax` 2048) — and their specs.

### Gates (2026-10-22, on the code HEAD 065d4e2; the commits after it are docs)
Ports API 3452, web 4452, fake Odoo 3552, fake FCM 3572, ecms-site 3652, door 4652; DBs `ecms_platform_p8int`,
`ecms_t_p8int_{a4,a3,a1,authz,wa,ops}`, `ecms_platform_p8int_prod` + `ecms_t_p8intprod` (the rehearsal),
`ecms_platform_p8int_{e2e,bill}` and their centers, the specs' own — all dropped at the end.
- **Typechecks, 0 errors:** shared (build), `apps/api` with specs, `apps/api/tsconfig.site.json`, the web app
  (`ngc -p tsconfig.app.json`), the web site, `e2e`, `packages/client` (its sources 0; its 4 spec errors are the known
  class C moved from the web — `apps/web/tsconfig.spec.json` still 17 in all, as int).
- **Vitest, full, own DBs** (`--maxWorkers=4`, CADDY_BIN, git safe.directory per process): on 065d4e2 **583 files: 580
  passed, 2 skipped, 1 failed — `portal/qa/enumeration.int` (the 60 + 60 timing sample's p90 82 ms apart under load:
  the rehearsal's production API and migrations ran beside it), 6 / 6 alone**; tests **5,981 passed, 26 skipped, 1 failed
  (that one)**. The run before the security fixes (27315f7): 579 passed, 2 skipped, 0 failed; 5,968 / 26 / 0. Groups
  alone on the HEAD: the OFF set (`mobile/gate.int` 7, `mobile/off-cors.int` 3 — the real API process —, the menu's
  «Phase 8 … ships OFF», zero-change 3) 4 files, 60 passed (+2 skipped: the desktop link until R2); the portal (API, web,
  client) 51 files, 404 passed; «التعلّم» (API + web) 28 files, 234 passed; the external LMS 8 files, 151 passed
  (+1 skipped: the real-environment smoke); mobile + push 20 files, 167 passed; Caddy 4 files, 107 passed / 1 skipped.
- **Migrations:** fresh — `migrate --platform` on an empty `ecms_platform_p8int` (17 journal rows, the CMS seed; a rerun a
  no-op), every tenant migration on the six `ecms_t_p8int_*` (90 tables). **From production's state:** `git archive
  1cf3926` (production; int 1e205fe = it + docs), its own `npm ci` + build; `migrate --platform` on an empty
  `ecms_platform_p8int_prod` (16 rows) and its `provision` → `ecms_t_p8intprod` at 0017 (18 rows); production-like data
  (2 subjects, a teacher, a group, 50 students with guardian / own numbers, 50 enrollments, 50 October installments half
  paid, 3 staff with 9 web sessions, the portal on with 10 identities, their sessions, 20 attempts, access-log rows; 12
  OTP challenges of every purpose, 2 platform secrets, the `portal` setting). This branch's `migrate --all`: platform
  16 → 17 rows, tenant 18 → 19, 0 failed; **every existing table's row count unchanged** (tenant 85 → 90 tables, the five
  new empty; platform 41 → 42); the 9 sessions `client = 'web'`, the 10 identities `push_prefs = {}`, no `device_hash`.
  A second `migrate --all`: counts identical; 0018 and 0016 by hand twice more: `pg_dump --schema-only` identical.
- **Rollback rehearsal:** 1cf3926's API (`dist/main.js` on 3452) on the migrated copy: boot 200 (no `app`, no
  `primaryHost`), the owner's login, `/api/auth/me`, the student search, PortalAuthConfig and `boot?portal=1` 200, the
  new routes 404 (as production), its new session row `client = 'web'`; nothing logged at error.
- **e2e** (the stack on this branch's builds; `ng serve` 4452 for `chromium`, the door 4652 for `front-door`):
  core **full, pos, kiosk, receipt, marks 5 / 5** (`E2E_CONSOLE_HOST=off`, the loginAs fix in); W's **devices 5 / 5,
  kiosk-pairing 5 / 5, admin-apps 4 / 4** (part B live against A1, axe included); edge's **mobile-api 7 / 7** (the push
  test through the real API and the fake FCM: `E2E_FCM_URL`) and **find-center 3 / 3** at the door; the LMS —
  **learning-staff 4 / 4, portal-learn 7 / 7, site-learn 4 / 4 (door), admin-learning 4 / 4 (chromium and door)** — its
  first test failed once in each first batch right after the servers started (the limits dialog closed without its
  PUT), green on every rerun (3 runs); billing on `billing-stack.sh up --cart` — **subscription-cart 1 / 1,
  admin-orders 1 / 1** — and **owner-password-reset 2 / 2**. (Environment, not code: the door specs need
  `E2E_ODOO_URL` when the fake Odoo is not on API port + 200.)
- **axe** on W's screens (in its specs): «أجهزتي» and a user's «الأجهزة», the pairing dialog, the console «التطبيقات»,
  «تطبيق المحمول», `/app`, `/app/pair` — Arabic and English, 1440 and 390: 0 serious / critical.
- **Caddy:** the pinned 2.11.7 — `caddy validate` of production's set in every platform state × both center states ×
  with / without the console block × with `ECMS_APP_LINKS_DIR` (caddy.spec), and the four Caddy specs: 107 passed /
  1 skipped.
- **Production build:** initial **1,000.03 kB raw / 245.40 kB transfer**; int 1e205fe built the same way: 999.66 /
  244.66 (+0.37 / +0.74 kB: C's split of an initial chunk and W's lazy entries; within the ±1 KB budget).
- **Supply chain:** the lockfile is step 0's (no group changed it; reviewed at p8-0).

### R1 (the server and web parts, all OFF) — docs/OPS.md §2.9
`bash scripts/deploy.sh` (tenant 0018 / platform 0016, the env unchanged — every Phase 8 key unset) → optionally the
inert Caddy hunks (`deploy-caddy.sh --dry-run`, then for real) → the probes (no `Access-Control-*` on a Capacitor
preflight, 404 `mobile_disabled` on the app's sign-ins and find-center, 403 `bad_origin` on the cookie refresh, the
update gate `ok`, desktop 0.1.0's boot, the web smoke with 0 console errors). **Leave the console's «التطبيقات»
untouched** (the `apps` row stays absent) and **do not `cms-sync --apply` posts or pages** with this release: the seed
carries the kiosk-tablet help article and the privacy policy's apps section, which describe an app that is not offered.


## Phase 9b — step 0 `p9b-0` («التعلّم»: P2 protected video, the buildable part of P3, lessons from any video platform)

Source of truth: `docs/PHASE9-LMS-PLAN.md` (§4.3–§4.7, §5, §6, §7.5, §7.7, §8.2, §8.6–§8.8, §9, §11, §12, §13.2 P2 / P3,
§14, §15) and «Phase 9 — step 0» above (P1's contract, still in force); this section wins where they differ (every
difference is under «Deviations»). Everything below exists on branch **`p9b-0`** (worktree `~/ecms-wt/s-p9b-0`, from int
2d45f32b = production 1cf39263 + docs, then **int 622c524b merged in (d1e253bd): Phase 8's server and web parts, tenant
0018, platform 0016, `@ecms/client`**), compiles and is covered by tests. Work packages build behind it and change ONLY
their own files (the tables at the end); a needed change to a p9b-0 file goes to the lead with the exact diff.

**The owner's decisions (2026-10-22, binding).**
1. «Finish all LMS phases and make production ready»: P2 in full; from P3 L-D (diagram annotation + OpenChemLib), L-T
   (the six question types + the manual grading UI) and the RTL spike (done here: «S» below). **L-M** (app-only playback)
   waits for the mobile app: its seam contract only (`learning/seams.ts`). **L-DRM** waits for the Google / Microsoft /
   Apple agreements: the upgrade path only, inert (`repackage_drm` exists since platform 0015, `LEARN_DRM_SYSTEMS` unset
   = off, `PlayStart.drm` absent, Shaka Player pinned and installed, imported nowhere). **L-DK** (desktop protected
   windows) — the owner's later decision of the same day («do mobile apps later, finish now all web phases»): **moved to
   «later, with the apps»**; the only seam kept is `PROTECTED_PATH_PREFIXES = ['/portal/learn/play/']`, already on
   Phase 8's `p8-rel` (`apps/desktop/src-tauri/src/protect.rs`); no desktop work is scheduled in Phase 9b, and the
   player-only route `LEARNING_WEB_PATHS.learnerPlayer` stays a constant nobody serves.
2. «Allow embedded videos from any platform, not just YouTube»: `learning/embed.ts` (below).
3. Production for P2: the owner resizes 162.243.84.124 to 4 GB; the lead creates the learning bucket with the existing
   Spaces key; `ecms-transcode` installed off-peak with strict limits; the benchmark. **Protection defaults accepted:**
   2 devices, 1 playback at a time; watermark = first name + student code + session + time (no phone); sources kept 30
   days; 1080p off (720p max: `lrn_settings.video_1080p` default false); Western digits.

**The invariant every group keeps: Phase 9b ships OFF.** With `learning.video` listing no center and no lesson of kind
`embed`, production answers byte for byte as 1cf39263: the boot (`BootResponse.learning` unchanged), PortalAuthConfig,
every center's site payload, every seeded role's menu, every route's answer, and the CSP. At p9b-0 itself nothing
changes at runtime (no route, no guard, no answer, no CSP: the specs of P1 pin it — `learning/gate.int`,
`learning/site-off.int`, `core/layout/menu.spec`, `whatsapp/qa/zero-change.int`, the route inventory, green in G0
below). **Two changes are deliberate and belong to the player-embeds group's merge, documented here:** (a) the CSP's
`frame-src` for lessons from other platforms («The CSP decision»), only on center hosts while `ECMS_LEARNING=on` and on
the site's `/learn/<slug>` pages that hold such a preview; (b) the learning notices' v2 (every learner of a center with
«التعلّم» ON re-accepts once — the existing version rule).

### Shared (`@ecms/shared`; read-only for every group except the authorized hunks in the ownership table)
- **`learning/embed.ts`** (new) — lessons from other platforms:
  - `LRN_EMBED_PROVIDERS` (18): `youtube`, `vimeo`, `gdrive`, `gslides`, `facebook`, `dailymotion`, `loom`, `wistia`,
    `bunny`, `cloudflare`, `microsoft` (Stream on SharePoint / OneDrive), `tiktok`, `twitch`, `streamable`, `archive`
    (Internet Archive), `soundcloud`, `spotify`, `generic`; `LRN_EMBED_PROVIDER_INFO` (label, kind video / audio /
    slides, default aspect, popups, the press-time autoplay parameter, Twitch's `parent`).
  - **`LrnEmbed {v: 1, provider, src, title, aspect}`** = `lrn_lessons.embed` and every DTO's `embed`; `LRN_EMBED_ASPECTS`
    (16:9, 4:3, 1:1, 9:16, 21:9, audio; `LRN_EMBED_AUDIO_HEIGHT` SoundCloud 166 / Spotify 152 px), `LRN_EMBED_LIMITS`
    (input ≤ 4000, src ≤ 2048, title ≤ 200, the stored JSON ≤ 4 KB).
  - **`parseLrnEmbed(input, {blockedHosts?, title?, aspect?})`** → `{ok, embed, youtubeId?}` | `{ok: false, error}` —
    THE parser spec: a share link or an embed code (`<iframe …>` → its `src` + `title` + width / height → the nearest
    aspect; TikTok's `<blockquote class="tiktok-embed">` → its video id; NOTHING else of a code survives: never stored,
    never rendered as HTML; attribute entities decoded before the checks) → a known platform's **canonical
    privacy-friendly URL**: YouTube → `https://www.youtube-nocookie.com/embed/<id>[?start=n]`; Vimeo →
    `https://player.vimeo.com/video/<id>?[h=<hash>&]dnt=1[#t=ns]`; Drive → `/file/d/<id>/preview`; Slides →
    `/presentation/d/<id>/embed?start=false&loop=false`; Facebook → `/plugins/video.php?href=<the video's URL>&show_text=false`;
    Dailymotion → `/embed/video/<x…>`; Loom → `/embed/<32 hex>`; Wistia → `fast.wistia.net/embed/iframe/<id>`; Bunny →
    `iframe.mediadelivery.net/embed/<lib>/<guid>`; Cloudflare → `customer-<c>.cloudflarestream.com/<id>/iframe` or
    `iframe.videodelivery.net/<id>`; SharePoint / OneDrive → their `embed.aspx` / `/embed` URL (a share link answers
    `needs_embed_code`); TikTok → `www.tiktok.com/player/v1/<id>` (a `vm.` / `vt.` short link → `needs_full_link`);
    Twitch → `player.twitch.tv/?video=v<id>|channel=<c>&autoplay=false` / `clips.twitch.tv/embed?clip=<slug>`;
    Streamable → `/e/<id>`; archive.org → `/embed/<id>`; SoundCloud → `w.soundcloud.com/player/?url=…&visual=false&show_comments=false`;
    Spotify → `open.spotify.com/embed/<type>/<id>`. A known platform's page that is not one video (a playlist, a
    channel, a showcase) is `unsupported`. **Any other https URL is `generic`** (its `href` as the URL parser writes it).
    The canonical form is a **fixed point** (`parseLrnEmbed(e.src).embed.src === e.src`; `isCanonicalLrnEmbed()` — the
    API's read-side guard: a stored embed that fails it is never framed).
  - Refused (`LRN_EMBED_ERRORS` + `LRN_EMBED_ERROR_LABELS`, Egyptian MSA): `empty`, `too_long`, `not_url`, `not_https` (an
    http GENERIC URL; a known platform's http link is rebuilt as https), `bad_scheme` (`javascript:`, `data:`, `blob:`,
    `file:` — also entity-encoded or split by a newline), `credentials`, `blocked_host` (IP literals in any spelling,
    single-label hosts, `localhost`, `.local` / `.internal` / `.arpa` / `.test` / `.example` / `.invalid` / `.home` /
    `.lan` / `.corp`, a trailing dot, and **`blockedHosts`** with their subdomains — the API passes ECMS_DOMAIN and the
    center's own domains: a same-origin frame with `allow-scripts allow-same-origin` would escape its sandbox),
    `bad_port` (any port but 443), `no_frame`, `unsupported`, `needs_embed_code`, `needs_full_link`.
  - The frame (**`lrnEmbedFrameSrc(embed, {host, origin?, autoplay?})`**, built AT THE PRESS only): the canonical src +
    the provider's autoplay parameter + Twitch's `parent=<page host>` + YouTube's `rel=0&playsinline=1` (and
    `enablejsapi=1&origin=<page origin>` when the portal listens to its time); **`lrnEmbedSandbox(provider)`** =
    `LRN_EMBED_SANDBOX_BASE` (`allow-scripts allow-same-origin`; `allow-presentation` dropped at p9b-int: WebKit lacks it) + for a known platform
    `allow-popups allow-popups-to-escape-sandbox` (its own links); never forms, top navigation, modals, downloads,
    pointer lock or storage access; **`LRN_EMBED_ALLOW`** = `autoplay; fullscreen; picture-in-picture; encrypted-media`
    (autoplay only matters because the frame exists only after the press); **`LRN_EMBED_REFERRER_POLICY`** =
    `strict-origin-when-cross-origin` (cross-origin: the page's origin only — YouTube refuses an embed without a referrer
    since 2025, Vimeo's domain privacy needs it); `allowfullscreen`; a `title`. `lrnEmbedHost()` = the host the facade
    names («يُعرض من: vimeo.com»); `lrnEmbedOrigin()`; `youtubeLrnEmbed(id, start?, title?)` (a P1 YouTube row read as the
    model).
  - **YouTube stays the `youtube` kind** («keep it as a provider», no data moved): a YouTube VIDEO parses with
    `youtubeId`, and the API stores it as kind `youtube` (+ `youtube_id`, + `embed` for its start / title); every other
    provider is kind `embed`. P1 rows (embed null) read as `youtubeLrnEmbed(youtube_id)`. The progress of YouTube lessons
    (the widget protocol, W3's `learn-youtube.ts`) and the site's YouTube facade keep working.
- **`learning/quiz.ts`** — P3 types: `QUESTION_TYPES` (P1's three) **stays the list the API, the DTOs and the editor
  accept, and `QuestionType` / `QuestionAnswer` / `QuestionResponse` stay P1's unions** (every P1 switch and form compiles
  untouched); added: `QUESTION_TYPES_P3` (numeric, short_text, cloze, matching, ordering, essay), `ALL_QUESTION_TYPES`,
  `AnyQuestionType`, `QuestionAnswerP3` / `AnyQuestionAnswer`, `QuestionResponseP3` / `AnyQuestionResponse`,
  `MANUAL_QUESTION_TYPES` (essay), `CHOICE_BASED_QUESTION_TYPES`, labels for all nine, `PROMPT_ID_RE` (p1…p10),
  `BLANK_ID_RE` (b1…b20), `TEXT_MATCH_MODES`, `NumericKey`, `questionResponseSchemaFor(type)` /
  `questionAnswerSchemaFor(type)` (validate a save / a key by its type, never by a union of shapes), `lrnEssayDocOk`,
  `normalizeAnswerText`, `parseAnswerNumber`, `QUIZ_LIMITS` + essay 12 KB / text 200 / number 40 / unit 20 / 20 accepted
  / 20 blanks / 10 prompts / 5 numeric keys, `AttemptLayoutItem.promptPerm?` (matching's prompts in the attempt's order).
  - The keys (each its own key name, so no shape overlaps): numeric `{numeric: [{value, tolerance, mode: abs|rel}], unit:
    {accepted, required} | null}`; short_text `{texts, match}`; cloze `{blanks: {b1: {texts, match}}}`; matching
    `{pairs: {p1: 'c3'}}`; ordering `{order: ['c2', …]}`; essay `{manual: true, guide}`. Responses: numeric `{number:
    '<the text typed>', unit?}`; short_text `{text}`; cloze `{blanks: {b1: '…'}}`; matching `{pairs}`; ordering `{order}`;
    essay `{doc}` (≤ 12 KB, text / math / chemistry only — `lrnEssayDocOk`, a whitelist since the security review #9).
  - **`scoreResponse()` scores all nine** (P1's results unchanged — the P1 specs pin them): numeric within any key's
    tolerance (+ the unit when required; Arabic-Indic digits, «٫», ONE «,» = the decimal point — Egyptian schools write
    «2,5», so `1,250` is 1.25; «٬» / spaces / grouped commas = thousands; `a/b`; exponents); short_text normalized
    (Arabic folding of `eg/arabic.ts`, case, digits, spaces, end punctuation) or exact; cloze per blank (proportional or
    all-or-nothing); matching per prompt; ordering exact, or proportional = the key's adjacent pairs kept in relative
    order ÷ (n − 1); essay `{correct: null, score: 0, manual: true}` (the grader's `manual_score`).
- **`learning/content.ts`** — the opt-in nodes: `callout {tone: note|tip|warning}` (P2; no callout inside a callout),
  `diagram {diagramId, version, alt, width}`, `molecule {smiles, mediaId, alt, width}` (P3, L-D), the inline `blank {id,
  size?}` (P3 cloze; **in a stem only**). `LRN_DOC_OPTIONAL_NODES`; `lrnDocSchemaFor(nodes)`; `checkLrnDoc(doc, kind,
  {nodes})` — **without `nodes` it is P1's schema byte for byte** (an optional node is a `schema` issue there, as
  before), so the API refuses each node until the group that ships its editor AND both renderers passes it from the
  content check. `LRN_DOC_LIMITS.bytes.essay` 12 KB, `smilesMax` 1000, `maxBlanks` 20 (diagrams and molecules count as
  images). `lrnDocMediaIds` covers molecules' SVGs; `lrnDocDiagrams()`, `lrnDocBlanks()`; `docText` draws them
  (`[alt]`, `____`). **The schemaVersion rule:** an additive node never bumps `schemaVersion: 1` — every renderer draws an
  unknown node as NOTHING (the site's `default: EMPTY`, the SPA's `@switch` without default, docText's `''`; checked on
  1cf39263), so a rollback past the release that introduced a node hides it instead of failing. `schemaVersion: 2` is
  kept for a change an older renderer would draw WRONGLY (a changed meaning of an existing node or attribute); none is
  planned (an RTL mode's per-formula `dir`, if it ever ships, is drawn LTR by an older renderer — legible: no bump; «S»).
- **`learning/diagram.ts`** (new, L-D) — `LrnDiagramSpecSchema` (strict: `{v: 1, width, height (64–4096), background:
  {mediaId} | null, shapes ≤ 300}`; shapes `line|arrow|double_arrow {from, to, color, stroke, dash?}`, `rect|ellipse {at,
  size, color, stroke, fill?}`, `label {at, text ≤ 200, color, size, anchor}` (drawn `dir="auto"`), `freehand {points ≤
  2000, color, stroke}` (perfect-freehand on render), `circuit {symbol, at, rotate, color, label?}`), colors by NAME
  (`LRN_DIAGRAM_COLORS` → `LRN_DIAGRAM_COLOR_HEX`; never a CSS string), `LRN_DIAGRAM_STROKES`, `LRN_CIRCUIT_SYMBOLS` (15,
  Arabic labels), `checkLrnDiagram()` (spec ≤ 64 KB as the database counts it: `jsonbTextBytes`, security review #14d).
- **`learning/seams.ts`** (new) — **L-M** (contract only): the §6.6 server rule as the pure `appOnlyAllowed({tenantId,
  audience 'm:p:<id>', device {live, platform android|ios, appVersion}, minVersion})` + `semverAtLeast` (an unset
  LEARN_APP_MIN_VERSION refuses app-only everywhere); `LrnAppDeviceKey` (a P-256 SPKI + Play Integrity / App Attest at
  registration); `LrnWrappedKey` (ECDH-ES + A128GCM, `application/vnd.ecms.lrn-key+json`, unwrapped natively by
  `CaptureGuard.unwrapKey`); the public key lives on **Phase 8's** `portal_devices` row (tenant 0018) — L-M's own later
  tenant migration adds `portal_devices.lrn_key_spki` + `lrn_key_attested_at` (never in 0019). **L-DRM** (inert):
  `LRN_DRM_SYSTEMS`, `LRN_DRM_LABELS` (SD / HD / AUDIO), `parseDrmSystems()`; `playback.ts` `PlayStart.drm?: LrnPlayDrm
  {system, manifestUrl, licenseUrl, certificateUrl?}` — present only when `LEARN_DRM_SYSTEMS` lists a system and the
  media has a DRM set: never as shipped.
- **`learning/dto.ts`** — embeds: `LRN_LESSON_KINDS` **stays P1's five (the authoring list)**; `LRN_ALL_LESSON_KINDS` (+
  `embed`) is the database's and `LrnLessonKind` is widened to it (three kind→icon maps got their `embed` entry, see
  the compile hunks); `LRN_PREVIEW_LESSON_KINDS` (youtube, embed, text); `LrnEmbedInput {input, title?, aspect?}` (what
  staff paste); `LrnEmbedCheckResponse`; `LrnLessonCreate.embed?` / `LrnLessonPatch.embed?`; optional (absent until
  filled: P1's bytes kept) `LrnLessonRow.embedProvider`, `LrnLessonDto.embed`, `LearnLessonView.embed`,
  `LearnLessonView.video.{maxViews, viewsUsed, appOnly}`, `LrnSettingsValues.video1080p`; `LRN_PUBLISH_CHECK_CODES` +
  `embed_missing`, `embed_notice`. P2: `LrnPlaySessionRow` / `…Response` (the watermark-code search), `LrnSecurityEventsResponse`,
  `LrnRegradeRequest` / `…Response`, `LRN_ATTEMPT_FLAG_KINDS` + `LRN_ATTEMPT_FLAG_LABELS` (§8.6, MSA), `LrnItemAnalysisDto`
  (§8.7), `LrnQuestionBulkRequest` / `…Response` (the Word import's check / commit; the file never reaches the server),
  `LrnBubbleSheetDto` (`LrnPrintQuizDto.sheet?`), console `LearningWorkerState`, `LearningJobRow`, `LearningJobsResponse`,
  `LearningUsageRow`, `LearningUsageResponse`. P3: `LrnQuestionPrompt`, `prompts?` on the version DTO / write / staff
  detail, `AttemptItemView.prompts?` + `unitRequired?` (accepted units are never listed: that would give them away),
  `AttemptReview` items' `prompts?` / `manualScore?` / `feedback?`, `gradedBy?` / `gradedAt?`, `LrnGradingQueueRow`,
  `LrnDiagramDto` / `LrnDiagramWrite`, `LrnMoleculeRequest` / `LrnMoleculeDto`.
- **The player's home** (D16): `@ecms/client` (`packages/client`, Taiga-free, from Phase 8) is on int now, so the player
  CORE (the session / beats / key-retry / watermark-motion logic, the hls.js wiring) goes to `packages/client/src/learn/**`
  and the Angular component + controls to `apps/web/src/app/shared/learning-player/**` (the app reuses the core later).
- **`learning/routes.ts`** — `LEARNING_PATHS` + `staffPlayMaster|Media|Key|Beat|End` (`/api/learning/play/:sid/*`,
  the staff preview), `playSessions`, `playSessionRevoke`, `embedCheck` (`POST /api/learning/embeds/check`,
  @ReadOnlySafe), `quizAttemptsExport`, `questionsBulk`, `questionsExport`, `gradingQueue`, `diagrams`, `diagram(id)`,
  `molecules`; `LEARNING_PLATFORM_PATHS.usageCsv`; `LEARNING_WEB_PATHS.learnerPlayer` (the L-DK seam, served later).
- **`learning/errors.ts`** + `learn_embed_invalid` (422, details `{reason: LrnEmbedError}`), `learn_embed_notice_required`
  (409), `learn_session_ended` (409), `learn_regrade_invalid` (422), `learn_grade_invalid` (422), `learn_diagram_invalid`
  (422), `learn_molecule_invalid` (422, details `{reason: LrnMoleculeReason}`); since the security review (p9b-fb)
  `learn_molecule_busy` (503) and `learn_molecule_limit` (429, details `{limit}`) — «Security review fixes» below.
- **`learning/forbidden.ts`** — before the full review also `texts`, `tolerance`, `guide` (+ `manualScore` before submit):
  the P3 keys' inner names, defense in depth beside `answer` (`accepted` is NOT banned: LearnMe's `notice.accepted`).
- **`site/center-dto.ts`** — `PublicLearnCourse.outline[].lessons[].kind` + `embed`; `previews` + `{kind: 'embed', title,
  embed: LrnEmbed}` and the YouTube preview's optional `start`. Absent kinds keep every payload's bytes.
- **`learning-notices.ts`** — `LEARNING_PRIVACY_NOTICE_V1` / `LEARNING_PROCESSOR_NOTICE_V1` (v1, word for word: accepted in
  production by the pilot), **`…_V2` drafts**, the in-force pointers `LEARNING_PRIVACY_NOTICE` /
  `LEARNING_PROCESSOR_NOTICE` (= v1 until the player-embeds group switches them), `LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION`
  = 2. See «The notice v2».
- Tests: `packages/shared/test/learning-9b.spec.ts` (51: every provider with its fixed point, embed codes, the refusals,
  the frame and sandbox, P3 scoring and schemas, the walker, the opt-in nodes, the diagram spec, the notices, the seams).

### Database: tenant `0019_learning_p2_p3.sql` + platform `0017_learning_workers.sql` (+ schemas + snapshots + journals)
**The numbers:** Phase 8 holds tenant **0018** (`0018_mobile_apps`) and platform **0016** (`0016_mobile_apps`) — on int
since 7118b4e2 and merged into p9b-0 (d1e253bd): never reused. Generated by drizzle-kit from the schemas, renamed to 0019 /
0017 (journal idx 19 / 17, snapshots `0019_snapshot.json` / `0017_snapshot.json`), then made idempotent by hand with the
NOWAIT preamble. **Their `when` (tenant 1792667452508, platform 1792667425162) are LATER than Phase 8's (1792609943364 /
1792609940505)** — drizzle applies a migration only when its `when` is greater than the last applied one, so:
- **done at the merge (d1e253bd):** the journals list 0018 / 0016 then 0019 / 0017; the 0019 / 0017 snapshots were
  regenerated on top of Phase 8's (`prevId` = 0018's / 0016's id; the regenerated DDL is exactly 0019's / 0017's);
  `npx drizzle-kit generate` answers «No schema changes» for both. Production runs 0016 → 0017 and 0018 → 0019 in order
  (Phase 8's code ships with or before Phase 9b's: both are on int).
- **A development / test database migrated with p9b-0 BEFORE the merge has 0017 / 0019 applied without 0016 / 0018,
  and drizzle would now SKIP 0016 / 0018 for good (their `when` is older than the last applied): recreate it** (the
  lead's were; the groups branch after the merge, so theirs start right).
- A group never runs `drizzle-kit generate`: it asks the lead for DDL.
- **Tenant 0019** (expand-only; the previous release reads none of it): `lrn_lessons.embed jsonb` + `lrn_lessons_embed_chk`
  (null, or kind youtube / embed, an object ≤ 4 KB, `src ~ '^https://[^[:space:]"<>]+$'`, provider `^[a-z]{2,20}$`, a
  youtube lesson's embed is YouTube's and an embed lesson's is not); `lrn_lessons_kind_chk` + `embed`;
  `lrn_lessons_published_chk` + «an embed lesson has its frame»; `lrn_lessons_preview_chk` + `embed`;
  `lrn_settings.video_1080p boolean default false`; `lrn_play_sessions.bytes bigint default 0`, `.max_bandwidth int` (the
  egress estimate, §12.4); `lrn_questions_type_chk` + the six P3 types; `lrn_question_versions.prompts jsonb` +
  `lrn_question_versions_prompts_chk` (an array ≤ 10); `lrn_attempt_answers_size_chk` 4 KB → **16 KB** (an essay; the API
  keeps every other type ≤ 4 KB); `lrn_attempt_answers.graded_by`, `.graded_at`; **`lrn_diagrams`** (title ≤ 200,
  owner teacher SET NULL, current_version, archived_at, std) and **`lrn_diagram_versions`** (diagram CASCADE, version_no
  unique per diagram, spec jsonb object ≤ 64 KB, `svg_media_id` NOT NULL → lrn_media RESTRICT, `png_media_id` → lrn_media
  RESTRICT, hash; **IMMUTABLE: trigger `lrn_dv_immutable`** through 0017's `ecms_lrn_immutable()`). No data written. ONE
  NOWAIT preamble: teachers + lrn_media (SHARE ROW EXCLUSIVE) and lrn_lessons, lrn_questions, lrn_question_versions,
  lrn_attempt_answers, lrn_settings, lrn_play_sessions (ACCESS EXCLUSIVE) together, retried every 50 ms for 60 s. Each
  widened check is replaced only while its definition lacks the new value (a rerun is a no-op).
- **Platform 0017** (expand-only): **`learning_workers`** (worker_id PK `^[a-z0-9][a-z0-9-]{0,31}$`, version ≤ 20,
  last_seen_at, state idle | working | paused — offline is derived —, pause_reason ≤ 60, capacity jsonb ≤ 1 KB; guarded
  `REVOKE ALL … FROM ecms_site_ro`); `learning_jobs` + `rendition`, `paused bool default false`, `pause_reason` (≤ 60),
  `heartbeat_at`, `active_sec int default 0` (`learning_jobs_pause_chk`). NOWAIT on learning_jobs.
- `apps/api/src/db/tenant.schema.ts` / `platform.schema.ts` mirror them (`lrnDiagrams`, `lrnDiagramVersions`,
  `learningWorkers`; `lrn_questions.type` keeps its P1 `$type<QuestionType>` until L-T widens it).
- Spec **`apps/api/test/learning/migration-0019.int.spec.ts`** (6): a P1 world at 0017 (published YouTube / text / PDF /
  quiz lessons, a bank, a quiz, a submitted attempt, a play session, the settings ON) → 0019: every existing row of every
  touched table identical as JSON, the new columns' defaults, two reruns + a later migrate change nothing; the embed rules
  (parseLrnEmbed's objects accepted; http, `javascript:`, a quote / bracket, YouTube's embed on an embed lesson and
  Vimeo's on a YouTube lesson, a string, 5000-character titles, a text lesson's embed, an unknown kind, a PDF preview:
  refused); the P3 types, prompts ≤ 10, a 10 KB essay in / 17 KB out, per-item grading; diagram versions immutable
  (23001), their SVG / PNG RESTRICT, the owner SET NULL, CASCADE from the diagram; the NOWAIT preamble (a writer holding
  lrn_lessons: the migration waits; teachers, lrn_media, lrn_questions stay readable). Platform: a job at 0015 → 0017
  gets the defaults, reruns no-op, the checks.

### API wiring (p9b-0)
- **`config/env.ts` + `deploy/api.env.example`:** `LEARN_DRM_SYSTEMS` (comma list of widevine / playready / fairplay;
  unset = OFF, the only production value until the agreements). Nothing else: no route, guard, module or answer changes
  at step 0 (the route inventory and its snapshots are untouched).
- **The compile hunks of the widened lesson kind and the opt-in nodes** (in groups' files, recorded so nobody reverts
  them): `site-kit/learn/i18n.ts` (`KIND_LABELS.embed` «فيديو من منصة أخرى» / “Video from another platform”,
  `KIND_ICONS.embed`), `features/learning/learning-labels.ts` and `features/portal/learn/learn-model.ts` (`embed` →
  `@tui.circle-play`), `shared/learning-editor/lrn-doc-mapper.ts` (a `default` for nodes it does not draw yet). Note:
  `site-kit/learn/model.ts`'s `KINDS` still has P1's five — an embed lesson stays out of the site's outline until the
  player-embeds group adds it (exactly what 1cf39263 does with it on a rollback).

### Pinned versions (verified in the npm registry on 2026-10-22; each ≥ 2 weeks old; INSTALLED at p9b-0 — one lockfile change, nothing imports them yet)
| Package | Version | Published | Where | For |
|---|---|---|---|---|
| `hls.js` | **1.7.3** (light build: `dist/hls.light.min.js` 119 KB gz + `dist/hls.worker.js` 41 KB gz = 160 KB ≤ the 180 KB budget; AES-128 is in the light build) | 2026-09-11 | web | W4 |
| `shaka-player` | **5.2.12** (not 5.3.x: 2026-10-16) | 2026-09-25 | web | the L-DRM seam (lazy, behind `PlayStart.drm`) |
| `perfect-freehand` | **1.2.3** | 2026-02-01 | web + api | L-D (the editor's strokes; the server's SVG) |
| `openchemlib` | **9.25.1** (17 days) | 2026-10-05 | web + api | L-D (CanvasEditor; the server's `toSVG`) |
| `fflate` | **0.8.3** | 2026-05-16 | web | Q2 (the Word import, in the browser) |

### Phase 9b — step 0 / S (the spikes; throw-away branch `p9b-spike` 7a42493d, worktree `~/ecms-wt/s-p9b-spike`)
- **S3 PASS — hls.js 1.7.3 (light) with `workerPath`, AES-128 fMP4, a new key every 60 s, under the production portal
  CSP** (`(learn_csp)`'s portal policy with the bucket: `default-src 'self'; img-src 'self' data: blob: {CDN}; media-src
  'self' blob: {CDN}; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' {CDN}; worker-src
  'self'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors 'none'`, the CDN a second origin with CORS
  `*`). Media: a 3-minute clip through the plan's §5.3 command (720p + 360p, 6-s CMAF segments, 2-s GOP, sequence from 1),
  each segment encrypted whole as the worker will (`spike/s3/encrypt.mjs`: AES-128-CBC + PKCS#7, the group `floor((n−1)/10)`'s
  key, IV = n as 16 big-endian bytes; init.mp4 clear); playlists generated per session as §4.5 (`EXT-X-VERSION:7`,
  `MEDIA-SEQUENCE:1`, `EXT-X-MAP` before the first `EXT-X-KEY`, a key line every 10 segments without `IV`, ticketed key
  URIs, absolute CDN segment URLs). Each browser played, then seeked into key group 1 (65 s) and group 2 (125 s), at
  390 × 844:
  | Browser | Engine | 0→8 s · seek 65 · seek 125 | Keys (server) | Worker | CSP | Errors |
  |---|---|---|---|---|---|---|
  | Google Chrome 156 | hls.js on MSE | ok · 3.1 s · 3.1 s | 0, 1, 2 — once each, bearer + valid ticket | `/media/hls/hls.worker.js` (`Sec-Fetch-Dest: worker`), no blob: | 0 violations | none |
  | Chrome 156, a 429 on group 2's first fetch | the same | ok · 3.1 s · 3.7 s | 2 fetched twice (429 then 200: `keyLoadPolicy` 3 × 500 ms; a non-fatal `keyLoadError`) | yes | 0 | non-fatal only |
  | Chromium 153 (Playwright's) | hls.js on MSE (H.264 plays) | ok · 3.1 s · 3.1 s | 0, 1, 2 | yes | 0 | one non-fatal `bufferAppendNoProgress` |
  | WebKit 26.6 (Playwright, Linux) | hls.js; MSE and ManagedMediaSource both present | ok · 3 s · 3 s | 0, 1, 2 | yes | 0 | none (a console WARNING about AES-CBC from WebCrypto) |
  | Firefox 155 (Playwright) | hls.js on MSE | ok · 3.1 s · 3.1 s | 0, 1, 2 | yes | 0 | one non-fatal `bufferSeekOverHole` |
  The CDN never received the bearer (`xhrSetup` adds it to same-origin `/api/` URLs only). **Not testable here:** native
  HLS (the iPhone-without-MSE path: WebKitGTK answers `canPlayType('application/vnd.apple.mpegurl')` = "") — a device
  test of the player-embeds group / the integration's §15.3 (an iOS 16 iPhone, or Safari with MSE disabled).
  **Findings for W4 (binding):** (1) **buffering** — hls.js buffers `max(maxBufferLength, maxBufferSize / bitrate)`
  seconds, capped by `maxMaxBufferLength` (600 s by default): at 360p that is the whole lecture, fetched at once with
  every key far outside §6.3's window (`g ∈ [group(pos) − 1, group(pos) + 2]`), which the key route must refuse. With
  `maxBufferLength: 30, maxBufferSize: 0, maxMaxBufferLength: 60, backBufferLength: 30` only group 0's fragments load
  before the first seek, group 1 / 2 on their seeks (23 CDN requests instead of 31). (2) the **light** build
  (`hls.light.min.js` 119 KB gz + `hls.worker.js` 41 KB gz = 160 KB ≤ the 180 KB budget) includes AES-128.
  (3) `FRAG_DECRYPTED` is not emitted on this path (decryption in the transmuxer): telemetry must not rely on it.
  (4) WebKit has `ManagedMediaSource`, which hls.js prefers (`preferManagedMediaSource`): keep `disableremoteplayback` on
  the video (Safari requires it for MMS without an AirPlay source). (5) e2e harness: Playwright's `waitForFunction`
  closes the WebKit page while a video plays — WebKit specs poll with plain waits (`spike/s3/run-webkit.mjs`).
- **S4 — the 60-minute benchmark under the unit's limits** (`systemd-run --user --scope -p CPUQuota=100% -p
  MemoryMax=700M -p MemorySwapMax=0`; ffmpeg 6.1.1 (Ubuntu 24.04's — the VPS turned out to run Ubuntu 26.04.1, whose
  8.0.1-3ubuntu2 the worker was verified against on 2026-10-22: every spec passes, the ladder ≈ 8 % faster, peak RSS
  ≈ +20 MB, no argument changed; docs/OPS.md §16.1); the plan's §5.3
  command per rendition, largest first, `-threads 2`; no real lecture was available, so a SYNTHETIC one,
  `spike/s4/gen-source.sh`: 60 min of 1920 × 1080, 30 fps, H.264 High at 7.2 Mbit/s like a phone recording — a dark board
  with changing text, a moving 480 × 720 "teacher" (testsrc2: more motion than a person), temporal camera noise over the
  whole frame, AAC; 3.2 GB). On this machine (Intel i9-8950HK, laptop, shared with other agents: load 3–7):
  | Rendition (60-min source) | Wall | CPU (user + sys) | ffmpeg peak RSS | cgroup `memory.peak` | Segments | Output |
  |---|---|---|---|---|---|---|
  | 720p (CRF 23, ≤ 1800k) | 52 min 32 s | 3,146 s | 310 MB | 655 MB | 601 | 364 MB (≈ 0.81 Mbit/s) |
  | 480p (CRF 24, ≤ 900k) | 42 min 2 s | 2,510 s | 248 MB | 393 MB | 601 | 171 MB (≈ 0.38 Mbit/s) |
  | 360p (CRF 26, ≤ 500k) | 29 min 56 s | 1,783 s | 226 MB | 306 MB | 601 | 109 MB (≈ 0.24 Mbit/s) |
  | **The ladder** | **2 h 4 min 30 s** | **7,439 s (2.07 h of one core)** | **310 MB** | **655 MB** | | **644 MB per lecture-hour** |
  Every run exited 0, no OOM; the quota held the encode to one core (wall ≈ CPU). Side measurements on a 5-minute cut
  (same limits): decoding the 1080p source alone costs 108 CPU-s (≈ 1.3 min per minute of a source decoded three
  times: over half the ladder's CPU); the plan's per-rendition total 571 CPU-s; ONE ffmpeg decoding once and encoding the
  three renditions (`split`) 561 CPU-s with a 402 MB RSS — no gain under a one-core quota; `-threads 1` at 720p 216 CPU-s
  and 273 MB vs `-threads 2` 228 CPU-s and 294 MB.
  **What it means for the VPS** (2 shared vCPUs, a Xeon class core ≈ 1.2–1.6 × slower single-threaded than this
  laptop's under its load — to be recalibrated in place, §5.8 step 6): **a 60-minute lecture ≈ 2.5–3.4 h of encoding**
  (the owner's 2.5–4 h holds). **Daily capacity:** the night (23:00–08:00, 9 h at full speed) ≈ 2.6–3.6 lecture-hours,
  the day (15 h at the 50 % duty) ≈ 2.2–3.0 → **≈ 5 lecture-hours a day (4.8–6.6), less whenever the guard rails pause
  for the API**; a center uploading more than that a day waits, and a 24-hour queue is the «move it to a droplet»
  signal (§5.10). **Findings for V2 (binding):** (1) `-threads 1` ALWAYS under `CPUQuota=100%` (two threads buy nothing
  inside one core and cost memory; `-threads 2` only on a droplet whose quota is raised); (2) keep one ffmpeg per
  rendition, largest first (the split saves nothing under the quota and raises the RSS); (3) the cgroup's peak is mostly
  PAGE CACHE (the 3.2 GB source read, the segments written): reclaimable and counted against `MemoryMax=700M` — keep
  `MemoryHigh=550M` / `MemoryMax=700M` (cache is reclaimed before any OOM), delete each segment right after its upload,
  and the source as soon as the last rendition is done; the 4 GB resize stays the prerequisite (on the 2 GB box that
  cache squeezes the API's); (4) the output was ≈ 0.65 GB per lecture-hour (plan §12.4: 1.6 GB) and a 720p viewer-hour
  ≈ 0.36 GB (plan: 0.85) for THIS source — real camera footage can be busier: keep the plan's figures for the limits until
  the in-place benchmark with the owner's real 60-minute lecture.
- **RTL — the Arabic notation spike (§7.5)** (`spike/rtl/`: MathML Core with `dir="rtl"`, Arabic letters س ص, جا / جتا,
  Arabic-Indic digits, a radical, a superscript, a sum with limits, a fraction in parentheses, an arrow, and the same
  through KaTeX's `output: 'mathml'` + `dir="rtl"`; Latin Modern Math + Amiri; Chrome 156, WebKit 26.6, Firefox 155;
  screenshots on the branch):
  | | Chrome 156 | WebKit 26.6 | Firefox 155 |
  |---|---|---|---|
  | `<mrow>` order right to left | yes | yes | yes |
  | superscript on the left (`<msup>`) | yes | yes | yes |
  | radical on the right (`<msqrt>`) | placed right, **glyph NOT mirrored** (the vinculum does not join the stroke: broken) | mirrored, correct | mirrored, correct |
  | ∑ mirrored | no | no | **yes** |
  | parentheses mirrored (bidi) | yes | yes | yes |
  | → mirrored | no (not Bidi_Mirrored: authors must write ←) | no | no |
  | KaTeX → MathML + `dir="rtl"` | the same as above | the same | the same |
  **Verdict: not shippable yet** — the order and the scripts work in all three engines, but Chrome (most learners)
  draws a broken radical with a font lacking the OpenType `rtlm` feature, and only Firefox mirrors ∑. A v2 RTL mode per
  formula is FEASIBLE through KaTeX's MathML output (one parser, server and SPA alike: `inlineMath` / `blockMath` gain
  `dir: 'rtl'`, which an older renderer draws LTR — legible, so no schemaVersion bump), on the condition that a
  self-hosted OFL math font WITH `rtlm` (XITS Math, or a fork) fixes Chrome's radical — the depth group's optional
  retest; the arrows need explicit ← in RTL. Western digits stay the owner's default (accepted 2026-10-22).

### The CSP decision for lessons from other platforms (the player-embeds group implements it; pinned by its specs)
- **The SPA on CENTER hosts while `ECMS_LEARNING=on`** (`deploy/caddy/common.caddy` `(learn_csp)`, all six policies):
  `frame-src 'self' https://www.youtube-nocookie.com` becomes **`frame-src 'self' https:`** — the staff SPA (the lesson
  editor's preview) and the portal (the learner's lesson). Why `https:` and not a list: the SPA's CSP is fixed when
  index.html loads (Caddy cannot know which lessons a session opens), a known platform's player may redirect its frame
  to another of its hosts (frame-src applies to the redirects), and ANY https embed is allowed by the owner. Why it is
  safe: the SPA never renders HTML from data (Angular templates, no `innerHTML` — the P1 review checked it), so the only
  frames are ours: the website builder's preview (same origin) and the embed component, whose src is built by
  `lrnEmbedFrameSrc` from a canonical `LrnEmbed` the API stored (its `bypassSecurityTrustResourceUrl` takes that string
  only — as `learn-youtube.ts` does for YouTube today; the component re-checks `isCanonicalLrnEmbed` before framing);
  `frame-src` widens what the page may FRAME, never `script-src` / `connect-src` / `img-src` (unchanged: no third-party
  request before the press, and none from our document after it); the sandbox, `allow` and referrer above; same-origin
  frames refused by the parser. The console and the platform host never import `(learn_csp)`: unchanged. With
  `ECMS_LEARNING` unset every answer stays byte for byte (the spec pins every state).
- **ecms-site** (`site-kit/csp.ts`): `CspNeeds.embed` — a `/learn/<slug>` page that shows at least one NON-YouTube
  preview facade adds **`frame-src https:`** (with a YouTube one or a map also there, `https:` covers them); every other
  page keeps today's bytes (`youtube-nocookie` only with a YouTube facade, nothing otherwise). Per page, not per site: the
  catalog page, the home and every page without an embed preview are unchanged (the csp-pin spec).
- **Not chosen:** a per-provider origin list (breaks on redirects, needs a release per platform, and the owner allows any
  https embed); `credentialless` iframes (Chromium-only; some players need their cookies). A future «known platforms
  only» switch would be an `ECMS_LEARN_FRAMES` value in caddy.env + a parser option — not needed now.

### The notice v2 (**[legal]** — closed: the owner's lawyer approved both v2 texts as written on 2026-10-22; `learning-notices.ts`)
- **Privacy addendum v2** (every learner identity re-accepts once: the learner routes answer 403 `learn_notice_required`
  until the accepted version is the current one — P1's rule, unchanged): v1 word for word but the 5th paragraph, which
  named YouTube only: «قد تُعرض بعض الدروس من منصات فيديو خارجية يختارها المركز، مثل YouTube وVimeo وGoogle Drive
  وFacebook وغيرها. ولا يُحمَّل مشغّل المنصة إلا عند الضغط على زر التشغيل، ويظهر اسم المنصة وعنوانها قبل الضغط.
  وعندها تتلقى المنصة ما تجمعه عادةً من المتصفح، مثل عنوان الشبكة ونوع المتصفح وملفات تعريف الارتباط التي قد تحفظها،
  وفق سياستها هي، ولا تتلقى من البوابة أي بيانات أخرى عن الطالب.» (+ English).
- **Processor addendum v2** (it named YouTube): the 4th paragraph — lessons from outside platforms the center adds are
  shown from them only on the press; the center chooses them; each works under its own terms and privacy policy — and the
  5th's last sentence (a PDF can be saved; a lesson from an outside platform can be shared by its link there, the platform
  alone controls access). An ENABLED center stays enabled (P1's rule: the current version is asked to switch ON); the
  settings show the owner «نسخة محدّثة»; **publishing a lesson from a platform other than YouTube needs v2 accepted** (409
  `learn_embed_notice_required`; publish check `embed_notice`); a YouTube lesson never does.
- **The flip** (`LEARNING_PRIVACY_NOTICE = …_V2`, `LEARNING_PROCESSOR_NOTICE = …_V2`) is the player-embeds group's, IN THE
  MERGE that lets staff add a non-YouTube lesson; it may refine the drafts' wording until then (no release carried
  them). The web's notice page (`learn-notice.ts`) reads the pointer: nothing else to change. docs/PORTAL.md §14,
  docs/PRIVACY.md and docs/LEARNING.md follow in the same merge.
- **For the lawyer:** the third platforms as recipients the CENTER chooses (independent controllers of what they collect
  after the press), the referrer (the center's host reaches the platform), cookies after the press, and whether the
  processor annex must list them. **Closed (p9b-int, 2026-10-22):** the lawyer approved both v2 texts AS WRITTEN (privacy
  ¶5, processor ¶4 and ¶5) — no wording change, so no new version; the annex's list stays with its drafting.

### Deviations from `docs/PHASE9-LMS-PLAN.md` (decided at p9b-0)
1. **Numbers:** tenant **0019**, platform **0017** (Phase 8 took 0018 / 0016); their `when` above Phase 8's.
2. **A new lesson kind `embed`** (the owner's decision 2); YouTube stays its own kind as the embed model's provider
   (§2.1's `youtube_id` kept; no data moved).
3. **P3 types are additive in shared** (`Any*` names): the P1 unions stay narrow so no P1 file changes; L-T widens the
   DTOs, the jsonb types and the API schemas in one merge (authorized shared hunks).
4. **Opt-in document nodes** behind `checkLrnDoc(…, {nodes})`; the schemaVersion rule written down (no bump for
   additive nodes).
5. **Diagrams get their own tables** (`lrn_diagrams` + immutable versions) — the plan's §7.7 named `diagramId, version`
   without a table.
6. **Platform 0017** adds `learning_workers` and the job's live columns (`paused`, `pause_reason`, `rendition`,
   `heartbeat_at`, `active_sec`): the console's «معالجة الفيديو» needs the idle worker and the active time; not in the
   plan's §2.3.
7. **The player's buffering** (S3): `maxBufferSize: 0, maxMaxBufferLength: 60, backBufferLength: 30` with
   `maxBufferLength: 30` — hls.js's defaults prefetch a whole low-bitrate lecture and fetch keys far outside §6.3's window.
8. **L-DK** moved to «later, with the apps» (the owner, 2026-10-22); **L-M** contract only; **L-DRM** seam only.
9. **The RTL mode is not built** (S: it needs a math font with an `rtlm` feature and a Chromium retest first).
10. **The transcode's shape** — see S4's recommendation (one ffmpeg per rendition stays the plan's; the memory cap and the
    page cache noted).
11. **Embeds need the processor addendum v2 to be PUBLISHED** (a gate the plan could not foresee).

### Gates (p9b-0, 2026-10-22) — G0
Code HEAD d1e253bd (p9b-0 after the int merge) (the docs commit after it changes no code). Ports 3460 (API) / 3461 (the previous release's API in
the rehearsal) / 4461–4463 (the spikes' servers); DBs `ecms_platform_9b0` + `ecms_t_9b0_{a4,a3,a1,authz,wa,ops}` (the
vitest DBs), `ecms_t_p9b0_fresh`, `ecms_platform_9b0_prod` + `ecms_t_p9b0prod`, the specs' own throw-away ones — all
dropped at the end.
- **Shared builds; everything typechecks:** `@ecms/shared` build; `apps/api` (specs included); `apps/api/tsconfig.site.json`;
  `apps/web` app (`ngc -p tsconfig.app.json --noEmit`) and site (`tsconfig.site.json`); `e2e`. (`apps/web/tsconfig.spec.json`:
  17 errors, the known class — sse, subscription-view, attendance-sheet, website-models, wa-send — the same as int.)
- **Vitest, full, own DBs** (`PLATFORM_DB=ecms_platform_9b0` migrated with this branch; `ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB=9b0_*`;
  `--maxWorkers=4`, CADDY_BIN, `GIT_CONFIG_*` safe.directory): **583 files passed, 2 skipped; 6,039 tests passed, 26 skipped, 0 failed** (726 s, on the merged HEAD d1e253bd). The first full run (on 00efa27d) met
  three failures: platform `migration-0014.int` and tenant `migration-0017.int` compare the schema after `migrateDb`,
  which now applies Phase 9b's 0017 / 0019 too (fixed in 282783c1: `learning_workers` left out like 0015's tables,
  `lrn_dv_immutable` listed, an unknown question type and a 16 KB answer still refused — the p9-0 precedent), and
  `center-site/media.int`'s `afterAll` past 10 s dropping its database under load (the known flake: 5 / 5 alone). New
  specs: shared `learning-9b` (51), `test/learning/migration-0019.int` (6).
- **The OFF specs (in the run, unchanged files):** `learning/gate.int`, `learning/site-off.int`, `portal/gate.int`,
  `auth/route-inventory` + `route-surfaces` (no route added: the snapshots untouched), `auth/access-decisions`,
  `whatsapp/qa/zero-change.int`, `core/layout/menu.spec`, every portal spec, `scripts/test/arabic-lint`,
  `no-odoo-strings`, the Caddy specs (no Caddy change at step 0) — green. **Production `ng build`:** initial
  **999.71 kB** raw / **244.68 kB** transfer before the int merge (int after p9-fix: 999.71 / 244.66 — compression noise);
  after it, see below.
- **Migrations, fresh:** every tenant migration on an empty `ecms_t_p9b0_fresh` (`scripts/dev-tenant-db.sh`), then 0019
  twice more by hand: `pg_dump --schema-only` identical; `migrate --platform` on an empty `ecms_platform_9b0`: version
  1792667425162, the CMS seed. `migration-0019.int`: from 0017 / 0015, two reruns identical, a later migrate a no-op.
- **Migrations from production's state** (run before the int merge, then again on the merged HEAD — the second run is
  the one that counts): `git archive 1cf39263` (production; its own `npm ci` + build): `migrate --platform` on an empty
  `ecms_platform_9b0_prod` (16 journal rows), `provision --slug p9b0prod` (tenant at 0017, 18 rows), then
  production-like data at 0017 — 30 students with guardian / own phones, a group, enrollments, October installments half
  paid, 10 phone identities and 5 code identities with the learning notice v1 accepted, PINs, «التعلّم» ON with the
  processor notice v1, a published public course with YouTube (free preview) / text (free preview) / PDF / quiz lessons,
  an all_students rule, a bank, an MCQ, a published quiz, 12 submitted attempts with answers, 20 progress rows; the
  platform `learning` = allCenters (as production) and `portal`. This branch's `migrate --all` (merged HEAD):
  `tenant p9b0prod migrated (version 1792667452508)`, `0 failed`; journals 16 → **18** (0016 Phase 8, 0017 ours) and
  18 → **20** (0018, 0019); **every existing table's row count unchanged** (tenant 85 tables → 92: Phase 8's five +
  lrn_diagrams, lrn_diagram_versions; platform 41 → 43: app_directory, learning_workers — all empty); the lessons' rows
  as before with `embed` null, `lrn_settings` ON / notice 1 / `video_1080p` false, the identities' kinds and notices as
  before. A second `migrate --all`: nothing applied. 0019's and 0017's SQL twice more by hand: both `pg_dump
  --schema-only` identical.
- **The rollback rehearsal** (both runs; the merged one with 0018 applied too): 1cf39263's `dist/main.js` (port 3461) on that migrated copy after Phase 9b's kinds of rows
  were written — a PUBLISHED `embed` lesson that is a free preview (Vimeo), the YouTube lesson's `embed` (start 90), an
  essay and a matching question with versions (prompts), a diagram + version on an SVG media row, `video_1080p` on: boot,
  `/api/auth/me`, the owner's login, `/api/learning/{settings, courses, courses/:id, lessons/<embed>, lessons/<youtube>,
  questions?bankId, questions/<essay>, questions/<matching>, quizzes/:id, media, usage, students/:id}` all **200**, nothing
  logged at error. On that release the site drops an unknown lesson kind from the outline (`site-kit/learn/model.ts`
  KINDS) and the learner web shows an unknown kind as nothing: an embed lesson is hidden, never an error.
- **After the int merge (d1e253bd):** the test DBs and `ecms_platform_9b0` recreated (they had 0017 / 0019 without
  0016 / 0018: «Database»); `migration-0019.int`, `migration-0017.int`, platform `migration-0014.int` and Phase 8's
  `mobile/migration-0018.int` 29 / 29; every typecheck again (API, site, web app and site, e2e; `@ecms/client`'s 3
  spec-file errors are the moved attendance-sheet spec's known class); the full vitest above; the production build
  initial **1.00 MB** raw / **245.37 kB** transfer (int after Phase 8: 1,000.03 kB / 245.40 kB — Phase 9b adds nothing to
  the initial bundle; no chunk holds hls.js, Shaka, OpenChemLib or perfect-freehand).
- **Spikes:** S3 PASS (Chrome, Chromium, WebKit, Firefox), S4 measured, RTL reported («S» above).

### Ports, databases and the groups (Phase 9b)
Ports checked free on 2026-10-22 (`ss -ltn`: 3460–3470, 4460–4470, 3560–3570, 3660–3670, 4660–4670 all free). Each group
uses its own throw-away databases: its platform DB below (create it, `migrate --platform` with its branch), tenant test
DBs `ecms_t_9b<x>_{a4,a3,a1,authz,wa,ops}` (`scripts/dev-tenant-db.sh 9b<x>_<n>`) for
`ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB`, the specs' own `ecms_platform_*` / `ecms_t_*` — dropped when
done, never another agent's. Branch from `p9b-0` (until it is on int).
| Group | WPs | Worktree / branch | API | web | fake Odoo | ecms-site | door | Platform DB |
|---|---|---|---|---|---|---|---|---|
| (lead) | step 0 | `~/ecms-wt/s-p9b-0` `p9b-0` | 3460 | 4460 | 3560 | 3660 | 4660 | `ecms_platform_9b0` |
| **video-core** | V1 + C2 (+ the staff P2 screens) | `s-p9b-video` `p9b-video` | 3461 | 4461 | 3561 | 3661 | 4661 | `ecms_platform_9b1` |
| **worker** | V2 (after S4) | `s-p9b-worker` `p9b-worker` | 3462 | 4462 | 3562 | 3662 | 4662 | `ecms_platform_9b2` |
| **player-embeds** | W4 (after S3) + the embed feature (API / web / site / CSP) + notice v2 | `s-p9b-player` `p9b-player` | 3463 | 4463 | 3563 | 3663 | 4663 | `ecms_platform_9b3` |
| **quiz2** | Q2 + L-T | `s-p9b-quiz` `p9b-quiz` | 3464 | 4464 | 3564 | 3664 | 4664 | `ecms_platform_9b4` |
| **depth** | L-D + callout (+ the RTL follow-up note) | `s-p9b-depth` `p9b-depth` | 3465 | 4465 | 3565 | 3665 | 4665 | `ecms_platform_9b5` |
| integration | L-Q (`p9b-int`) | `s-p9b-int` `p9b-int` | 3466 | 4466 | 3566 | 3666 | 4666 | `ecms_platform_9bint` |
L-M and L-DRM are seams only (`learning/seams.ts`, done); L-DK is «later, with the apps».

**Merge order into `p9b-int`:** p9b-0 → **video-core** (V1's protocol and playlists are what the worker and the player
call) → **worker** and **player-embeds** (any order; each rebases on video-core) → **quiz2** and **depth** (independent:
any time; quiz2 and depth both touch the content check's node list — one line each) → L-Q. After each merge: regenerate
`route-inventory.snap.txt` / `route-surfaces.snap.txt` with `-u` (never hand-merged), the full vitest, the OFF specs, the
portal suites. Whoever merges with Phase 8 second applies «Database» (the `when` and the snapshot chain).

### Phase 9b work-package ownership (exclusive; everything else read-only)
| Group | Owns |
|---|---|
| **p9b-0 lead** | `packages/shared/**` (but the authorized hunks below), `apps/api/src/db/*.schema.ts`, `apps/api/drizzle/**`, every `package.json` + the lockfile, `apps/api/src/config/env.ts`, `deploy/api.env.example`, `apps/api/test/learning/migration-0019.int.spec.ts`, `packages/shared/test/learning-9b.spec.ts`, `docs/{CONTRACTS,PHASE9-LMS-PLAN}.md` |
| **video-core** | `apps/api/src/learning/video/**` (jobs, the worker controller `/api/worker/v1/*`, key sealing, play sessions, playlists, keys, beats, devices, security events, usage + the bandwidth policy, the play verifier for `@PortalPlay()`, the staff preview `/api/learning/play/*`, play-session search / revoke, `learning_workers`), `apps/api/src/platform/learning/**` (new: the console's jobs / usage routes), a `cli/learning-files.ts` (new: the disk → bucket copy), the `SECRET_PATHS` + rolling-p95 hunks of `core/http/request-log.ts`, the `learning/learning-state.ts` hunk (the 60-s cache, item 6) + the invalidation hunk in the platform settings' save, the video-upload hunk of `learning/media/**` (409 `learn_video_off` → the multipart video path for listed centers; the job enqueue), `features/admin/**` «معالجة الفيديو» + «استهلاك التعلّم» (+ their `public/i18n/platform/**` keys), the staff P2 screens in `features/learning/**` (the lesson editor's video upload / processing / ready preview, «ملفات التعلّم»'s processing states, «تنبيهات الحماية» with the watermark-code search, the P2 part of «إعدادات التعلّم» — devices, streams, watermark, keep sources, native HLS, «جودة 1080p», «عدد مرات المشاهدة» — and the student tab's devices), `test/learning/video*.spec.ts`, `test/fakes/fake-worker.ts`, `e2e/admin-learning-video*.spec.ts`, `e2e/learning-video-staff*.spec.ts` |
| **worker** | `apps/transcode/**` (new package, zero runtime deps), `deploy/systemd/ecms-transcode.service`, `scripts/deploy-transcode.sh`, the pause hunks of `scripts/deploy.sh` and `deploy/ecms-backup.sh`, the `scripts/test/deploy.spec.ts` hunk, `docs/OPS.md` §«ecms-transcode»; and item 4 (the OTP sends' /64: `commerce/signup/{signup.service,find-center}.ts` and the owner password reset's caller of the OTP service + their specs; the app's find-center already does it, P8-Q) |
| **player-embeds** | `packages/client/src/learn/**` (the player core, Taiga-free) + `apps/web/src/app/shared/learning-player/**` (the component), `apps/web/public/media/hls/**` (copied by a `scripts/sync-learning-assets.mjs` hunk, gitignored like KaTeX's), the lesson page's player / facade hunks in `features/portal/learn/**`, `shared/learning-content/lrn-embed*.ts` (new: the facade component, shared by staff preview and learner), the embed hunks of `learning/authoring/**` (create / patch with `LrnEmbedInput`, the kind flip to `LRN_ALL_LESSON_KINDS`, `embed_missing` / `embed_notice`, `POST embeds/check`), `learning/learner/**` (`LearnLessonView.embed`), `cms/center/public-learn.ts` (embed previews, `start`), `site-kit/learn/**` (KINDS + the facade), `site-kit/csp.ts` (`needs.embed`), `apps/web/src/site/site.js` (the generic facade), `deploy/caddy/common.caddy` `(learn_csp)` + `deploy/local-caddy/*` + `scripts/test/caddy-learning.spec.ts`, the lesson editor's «فيديو من منصة أخرى» hunk in `features/learning/**`, the pointer flip + wording of `packages/shared/src/learning-notices.ts`, `docs/{PORTAL,PRIVACY,LEARNING}.md` chapters, the help article (CMS seed hunk), the L-DRM player branch (Shaka behind `PlayStart.drm`, lazy), item 1 (`features/portal/student/**` tab strip), item 7
(the CMS seed's app gate: `cms/seed/**` the `requires` field + `content/help.ts` article 22 + `content/legal.ts` the
privacy policy's apps section, `cli/cms-sync.ts`, the privacy page's renderer hunk, `docs/OPS.md` §cms-sync, their specs), `e2e/portal-learn-video*.spec.ts`, `e2e/learning-embeds*.spec.ts`, `e2e/site-learn*.spec.ts` (hunks) |
| **quiz2** | `apps/api/src/learning/quiz/**` (regrade, item analysis, anti-cheat flags, the bulk check / commit, Excel exports, the bubble sheet, the P3 types end to end, manual grading + the grading queue), `apps/web/src/app/shared/learning-editor/word-import/**`, the quiz / bank / question / attempts / analysis pages of `features/learning/**`, the taker's P3 hunks in `features/portal/learn/**` (attempt + review), the `blank` node in `shared/learning-editor/**` + `shared/learning-content/**` (+ the site renderer hunk), the authorized shared hunks (`dto.ts` fields → `Any*`, `tenant.schema.ts` jsonb `$type`s of answer / response / type), item 5 (the staff help notes + the quiz builder's two warnings), `test/learning/quiz*.spec.ts`, `e2e/learning-quiz*.spec.ts` |
| **depth** | `apps/api/src/learning/diagrams/**` (new: diagrams, versions, the server SVG renderer, molecules with OpenChemLib), `shared/learning-editor/diagram/**` + `shared/learning-editor/molecule/**` + the callout node, their renderers in `shared/learning-content/**` and `site-kit/learning-render.ts`, the content check's node list hunk (`learning/authoring/content-check.ts`: callout, diagram, molecule; resolving `lrnDocDiagrams`), `deploy/caddy/files.caddy` (the SVG rule for `t<id>/lrn/` only, `default-src 'none'; sandbox`, nosniff) + `scripts/test/caddy-files*.spec.ts`, item 2 (the editor's toolbar at 390 px), item 3 (`apps/web/src/styles/_taiga.scss` the off-switch track app-wide, then the learning-only override in `features/learning/ui/lrn-styles.ts` removed), `test/learning/diagram*.spec.ts`, `e2e/learning-diagram*.spec.ts` |

**The seven web / small items the coordinator added (2026-10-22), each in its owner's brief:** 1. the portal student
page's tab strip scrolls the active «التعلّم» tab into view (player-embeds); 2. the shared lesson / document editor's
toolbar wraps or scrolls at 390 px instead of clipping (depth); 3. the off switch's track, app-wide in the global Taiga
theme (`apps/web/src/styles/_taiga.scss`), axe 0, then the learning-only override of `features/learning/ui/lrn-styles.ts`
dropped (depth); 4. the OTP sends' IPv6 /64 for signup, the web find-center and the owner password reset (worker);
5. the staff help's two quiz gotchas + a warning for each in the quiz builder (quiz2); 6. the platform `learning` read
cached 60 s like `auth/apps-state.ts`, invalidated by the console's save (video-core); 7. the CMS seed's app gate (player-embeds).

### Briefs (each group's prompt needs, besides «read docs/CONTRACTS.md "Phase 9 — step 0" and "Phase 9b — step 0" fully»)
- **All groups:** the toolchain at the top of this file; branch from `p9b-0`; never edit a p9b-0 file outside your hunks
  (list them in your report; changes go to the lead with the diff); **the OFF invariant** and its specs (gate.int,
  site-off.int, menu.spec, zero-change, the route inventory) — a video route answers 409 `learn_video_off` for a center
  `learning.video` does not list, an embed lesson exists only after the player-embeds merge; Egyptian MSA
  (docs/ARABIC-STYLE.md; `scripts/test/arabic-lint.spec.ts`); never "Odoo" in visible text («mediafish»;
  `scripts/test/no-odoo-strings.spec.ts`); learner DTOs pass `forbiddenPortalKeys` + `forbiddenLearnKeys(phase)` in
  every spec; axe 0 serious / critical at 390 and 1440, AR and EN; commits end with the Co-Authored-By line; never merge
  into int, never push, never stash, never pkill (`fuser -k`); drop your DBs; don't touch Phase 8's files (p8-*).
- **video-core (V1 + C2)** — read the plan §4.3 (video rows), §4.5, §4.6, §4.7 (P2 rows), §5.1–§5.5, §5.10, §6.1–§6.5,
  §9.1 (P2 rows), §9.4 (P2), §10.3 (R40, R41, R43–R45), §11.5, §12.2–§12.4, §15.3; this section's S3 / S4 findings and
  the DTOs. Implement: the multipart video upload for listed centers (A3's path: STORAGE_QUOTA, `ListParts`), the job
  enqueue + the 10-min sweep, the worker protocol v1 (WORKER_PATHS; the contract suite: every call, replays, lease loss;
  `learning_workers`; `active_sec` from the heartbeats; the claim's fairness by 24-h active seconds; 204 when paused or
  short of disk), key sealing (SecretBox AAD `ecms:lrn-key:{db}:{media}:{attempt}:{group}`), the play start (§4.5's
  seven checks, `LEARNING_PLAYBACK`), the in-memory sessions mirrored every 60 s, playlists from the manifest (an LRU
  per media / rendition; tickets HKDF `ecms:lrn-play`), the key route's §6.3 rules (window, rate, budget, rip), beats /
  takeover / expiry, devices, security events + the daily digest, usage + the bandwidth policy, the staff preview, the
  console's jobs / usage + CSV, the staff P2 screens, `cli/learning-files.ts` (dry run → copy → verify the disk files
  into the bucket at the same keys; never deletes the disk copy), item 6 (cache the platform `learning` read 60 s like
  Phase 8's `auth/apps-state.ts`, invalidated by the console's save; fail-closed, not cached on error). Gates: the plan's
  V1 / C2 rows; log-scrub of keys; ticket forgery / cross-session / expiry; the PORTAL_PLAY_VERIFIER; `LEARN_DRM_SYSTEMS`
  unset → no `drm`, no `repackage_drm` job ever.
- **worker (V2)** — read §4.6, §5 (all), §11.5, §12.1, §15.1 R3, S4 below. Implement `apps/transcode` (Node 22, zero
  runtime deps: config → guard rails → claim → run → report; ffprobe / ffmpeg children in their own process group; the
  plan's ladder; encrypt each segment exactly as `spike/s3/encrypt.mjs` on `p9b-spike` does; 4 PUTs in flight; `state.json`;
  the guard rails as pure functions over fake /proc readings; `bench` subcommand), the unit (§5.7 as written; keep
  `MemoryHigh=550M` / `MemoryMax=700M` / `MemorySwapMax=0`, `CPUQuota=100%`), `scripts/deploy-transcode.sh`, the pause
  hunks of `deploy.sh` (trap on every exit) and `ecms-backup.sh`, `systemd-analyze verify`, an end-to-end run against
  the local stack (video-core's branch merged into yours, or its fake) with a 2-min sample under the unit's limits;
  item 4: `limitAddress()` / `limitIpHash()` (`commerce/common/keys.ts`) for the signup (start, resend), the WEB
  find-center and the owner password-reset OTP sends (the app's find-center already passes `limitAddress`, P8-Q) —
  IPv4 exactly as before, their existing specs green, a /64 spec each.
- **player-embeds (W4 + embeds + notice v2)** — read §4.5, §6.2–§6.5, §6.7–§6.8, §9.2 (the player), §9.3, §11.1, §12.5,
  S3 below, «The CSP decision», «The notice v2», `learning/embed.ts` fully. Implement: the player (hls.js 1.7.3 LIGHT,
  `workerPath: '/media/hls/hls.worker.js'`, S3's buffering config, `xhrSetup` bearer on same-origin `/api/` only,
  `keyLoadPolicy` 3 × 500 ms, beats + seek beats, native HLS when MSE / MMS are missing and `native_hls`, our controls,
  the container fullscreen, the watermark of §6.5 with the tamper checks, takeover / expiry / revoked messages, Shaka
  only behind `PlayStart.drm` — a lazy import never reached), the facade component for every embed (no request before
  the press; the platform's name and host; `lrnEmbedFrameSrc` / `lrnEmbedSandbox` / `LRN_EMBED_ALLOW` /
  `LRN_EMBED_REFERRER_POLICY`; YouTube keeps its progress), the authoring (paste → `parseLrnEmbed` server-side with
  `blockedHosts` = ECMS_DOMAIN + the center's domains; YouTube → kind youtube; `embed_missing` / `embed_notice`), the
  learner DTO, the site's embed previews + facade + `needs.embed`, the Caddy `frame-src 'self' https:` with its spec in
  every state, the notice flip + docs + help, item 1. **e2e:** Chromium + WebKit (WebKit: poll with plain waits — S3),
  390 × 844 and 1440; the CSP pinned; a third-party request count of 0 before the press (the network log). **Item 7 —
  the CMS seed's app gate** (int 7118b4e2 brought two seed items that describe the paused mobile app: help article 22
  «جهاز الحضور الذاتي» — «نزّل تطبيق ECMS Pro من Google Play أو App Store» — and the privacy policy's section 11
  «تطبيقات ECMS Pro» in `content/legal.ts`; your notice v2 / help changes need a `cms-sync --apply` of posts and pages,
  which would publish both): mark app-only seed items `requires: 'apps'` (that post; the privacy policy's apps section —
  a section-level marker in the legal page's model), `cli/cms-sync.ts` skips them and reports `held (app not offered)`
  until a flag says the app ships (`--include-app-content`, or the platform setting `apps` listing a center — choose
  one, document it), the privacy page renders without the apps section while held (its numbering stays coherent), specs
  for the sync's dry run / apply and the page; keep `cms-seed/deck-sync.spec.ts` (the legal mirror in
  docs/design/copy/legal) and the lint specs green; document it in docs/OPS.md's cms-sync section.
- **quiz2 (Q2 + L-T)** — read §8 (all), §9.1 (bank / quiz / attempts / analysis rows), §9.2 (the taker), §11.3. Implement
  regrade (dry run = apply; audit_log rows; linked exam results updated), item analysis (the fixture with known values;
  KR-20; < 30 «تقريبية»), the anti-cheat flags (`LRN_ATTEMPT_FLAG_KINDS`; fast answers server-side), the Word import
  (fflate in the browser; the OMML corpus; `questionsBulk`), the Excel exports, the bubble sheet, the six P3 types end
  to end (switch the API schemas and the DTO fields to `Any*` in one merge; `questionResponseSchemaFor` per item; places
  through `perm` / `promptPerm`; essays set `needs_grading`; the grading UI + queue; `blank` in stems), item 5 (the help
  notes: `answers_after_submit` with several attempts reveals the key; re-publishing a closed quiz lets students retake it
  after the full review — and a warning in the quiz builder for each).
- **depth (L-D + callout)** — read §7.7, §7.2, §7.4, §11.2, the RTL result below. Implement the diagram tool (the
  background, shapes, Arabic labels, freehand with perfect-freehand, circuit symbols) on `LrnDiagramSpecSchema`, the
  server's SVG renderer (an escaping template: no user markup, fixed colors and symbol paths) stored as an
  `image/svg+xml` lrn_media row, the browser's PNG copy through the image pipeline, OpenChemLib's CanvasEditor (lazy, staff
  chunk) → SMILES → the server's `toSVG`, the `callout` / `diagram` / `molecule` nodes in the editor and BOTH renderers,
  `files.caddy`'s SVG rule, the content check's node list; items 2 and 3. Optional (no build): self-host an OFL math
  font with an `rtlm` feature (e.g. XITS Math) in the RTL spike page and retest Chromium — a yes reopens v2 RTL.

### Security review fixes (`p9b-fb`: the authoring, quiz, embed and diagram findings of the Phase 9b review)
Wire changes and new rules (everything else keeps its shape):
- **#1 molecules off the event loop** — OpenChemLib runs ONLY in a `worker_threads` Worker
  (`learning/diagrams/molecule-ocl.ts`, run by `molecule-runner.ts`): one job at a time (≤ 4 waiting), 2.5 s each (the
  worker is terminated past it), its heap capped at 192 MB, ended after 60 s idle. Before any coordinate, SMILES or SVG
  work the structure is checked on its TEXT (the SMILES's ring-closure labels outside bracket atoms; a molfile's V2000
  / V3000 counts and bond block) and again on the structure parsed WITHOUT coordinates: ≤ 250 atoms, ≤ 300 bonds, no
  atom with more than 8 neighbours, ≤ 32 rings (bonds − atoms + fragments; C60 has 31). `@ecms/shared`:
  `LRN_MOLECULE_REASONS` + `LRN_MOLECULE_REASON_LABELS` (Egyptian MSA; new reasons `too_many_bonds`,
  `too_many_neighbours`, `too_many_rings`, `too_complex` = out of time or memory; a molfile the text check cannot read is
  `unreadable`), `LRN_MOLECULE_DAILY` (a center's 300 drawings and 10 time-outs per Cairo day, in the API's memory),
  `learn_molecule_busy` (503: the queue is full or no worker starts) and `learn_molecule_limit` (429 `{limit}`). The
  dialog shows the reason's sentence under the SMILES field. Normal structures draw byte for byte as before (the spec's
  corpus; OpenChemLib lays taxol's fused rings out differently from call to call, before and after).
- **#5 ordering shuffled uniformly** — `layout.ts` shuffles an ordering question's items with the plain seeded
  Fisher–Yates (the turn by one place when the shuffle landed on the key is gone: it gave the key away — 2 items were
  always shown reversed); the order shown equals the key 1 time in n!, like any other. `QUIZ_LIMITS.orderingMin` = 3:
  `questionAnswerSchemaFor('ordering')` needs 3 ids, the API's save answers 422 validation `choices` / `ordering_count`,
  the editor shows «يحتاج سؤال الترتيب إلى 3 عناصر على الأقل» and tops a switched question up to 3 items. **Existing
  2-item ordering questions:** never published as a fixed item (422 validation `items.<i>` / `ordering_too_few`, the
  quiz page names the question) and never a pool's candidate; publications made before keep them (uniform now, so the
  order shown tells nothing; the learner's «اعتماد هذا الترتيب» covers a shuffle that lands on the key). New attempts
  and the print forms lay ordering items out anew; stored attempts keep their layout.
- **#9 essays: what the box writes, nothing else** — `lrnEssayDocOk` is a whitelist: blocks `paragraph`, `blockMath`,
  `chemBlock`; inline `text` WITHOUT marks, `hardBreak`, `inlineMath`, `chem` (a link, any mark, a heading, a list, a
  table, a quote, a callout, an image, a blank → the save answers 422 validation `answers` / `response`; the portal's
  essay box already writes only these).
- **#14b a save's shape by its item's type first** — `attempts.service.ts` checks `questionResponseSchemaFor(type)`
  before `toStored` reads the response (a string where a list goes reached `.map`: 500); a bad shape answers the save's
  usual 422 validation `answers` / `response` (the API's fixed code for a malformed body — ZodPipe's too — not a 400);
  `toStored` itself answers null for any other shape, never a throw.
- **#14c the leak walker** — `LEARN_ALWAYS_FORBIDDEN_KEYS` + `perm`, `promptPerm`, `layout`, `qv`, `qvId`, `qv_id` (no
  learner DTO carries them: dto.ts Learn* / Attempt* / QuizIntro, playback.ts, the API's learner builders checked).
  `LEARN_KEY_SHAPES` (`order`, `pairs`, `blanks`): before the full review a hit everywhere EXCEPT as the direct children
  of a `response` (the learner's own answer carries them). Not banned: `seed` (PlayStart's `watermark.seed` is a
  learner field).
- **#10 the author's scope in every reference** — `scope.ts` `canReference` / `referenceFilter` / `writerScope`: a
  teacher-limited author's documents (the content check of every write and of POST `contentCheck`), a diagram's
  background and raster copy, and a course cover reference only images, molecule drawings and diagrams of their own
  teacher or of the center (no owner); another teacher's answers `media_unknown` (documents, cover: 422 validation
  `coverMediaId` / `media_unknown`) or `learn_diagram_invalid`, with the same message as an id that does not exist.
  The publish checks (`storedContentOk`) keep no author restriction (they ask whether the files still exist). **Content
  addressing:** images and SVGs stay one row per content; when a teacher-limited author stores bytes another teacher's
  row holds (the same picture, a molecule both drew), the row becomes the center's (`owner_teacher_id` null) so both
  may use it — it then leaves the first teacher's own «ملفات التعلّم» list (`shareContentWith`).
- **#14d a diagram's size and its SVG row** — `@ecms/shared` `jsonbTextBytes(value)` = PostgreSQL's
  `octet_length(value::jsonb::text)` (UTF-8, `", "` / `": "`, numbers in plain decimals); `checkLrnDiagram` measures
  the parsed spec with it (the editor's live check too) and refuses a text with a lone surrogate (jsonb refuses it). A
  diagram write is ONE transaction with its SVG's `lrn_media` row (`svg-media.ts` `prepareLrnSvg` writes the file and
  pre-checks the quota outside it, `insertLrnSvgRow` / `withLrnSvg` insert the row inside it): a failed write counts
  nothing; a check the database still refuses answers 422 `learn_diagram_invalid`. The content-addressed file stays
  after a failed write (another request may be storing it; never counted without its row).
- **#14e the attempts export** — «الإجابات» reads every final attempt's items in three queries (`attempts.service.ts`
  `exportItems`: the layouts, the answers, the versions' types) instead of one detail per attempt; the same rows.
- **#13 the embed block list fails closed** — `embeds.ts` `embedBlockedHosts(tenantId, {strict})`: every WRITE (a
  paste on create / patch, POST `embedCheck`, the lesson and course publish checks) is strict: when the center's
  domains cannot be read (and are not cached) it answers **503 `learn_embed_unavailable`** (new in `LEARNING_ERRORS`,
  Egyptian MSA); a read (the staff and learner DTOs) uses the last domains known even past their minute, else the
  platform's hosts. **The public side:** the snapshot's catalog (`buildPublicLearn(…, blockedHosts)` from
  `centerEmbedHosts(pconn, tenantId)`: the platform's hosts + `tenant_domains`, read inside the publish — a failed read
  fails it) and ecms-site's model (`learnModel(payload, blockedHosts)`; the renderer passes TENANT_BASE_DOMAIN,
  PLATFORM_HOST, the page's origin and the canonical domain: `learnBlockedHosts`) never frame them. Routing (which
  slugs exist) does not depend on the hosts.
- **#12 the host named outside a pressed frame** — the SPA's facade (`shared/learning-content/lrn-embed.ts`, the staff
  preview and the learner's lesson): once pressed, a line UNDER the frame (outside its box: what the framed page draws
  cannot cover it) — «يُعرض من: <host>» for every kind, plus for a page of any other website (`generic`) «موقع خارجي: لا
  تكتب فيه رقم المحمول أو أي كلمة مرور.» (`LRN_EMBED_TEXT.external`, test id `lrn-embed-source`). The public site's
  preview (`site-kit/learn/views.ts`): its note under the box names the host (and warns for another website), so it
  stays when the click replaces the facade by the frame (`.lrn-embed-source`, `.lrn-embed-external`).
- **#11 learning SVGs sandboxed on Spaces too** — `deploy/caddy/files.caddy`: a `t<id>/lrn/<aa>/<sha>.svg` missing
  from disk while `ECMS_MEDIA_CDN` is an https origin (the media on Spaces) is PROXIED from the CDN (`(lrn_svg_cdn)`,
  the CDN read when Caddy reads the file, like `files_miss`) with `image/svg+xml`, the sandbox CSP (the CDN's dropped),
  nosniff and immutable forced; no cookie / authorization to the CDN, none of its cookies kept, its certificate
  verified; a CDN answer other than 2xx / 304 → the plain uncached 404. No CDN: the 404 as before; an http CDN (the
  door's fake): the 302 as before. `deploy/Caddyfile` unchanged but a comment; `api.caddy` untouched.

### Security review fixes — playback and worker (`p9b-fa`, 2026-10-22)
What the Phase 9b security review's playback / worker findings changed on the wire (everything else kept its shape):
- **#3 — the play start is limited per student** (a staff preview per member), never per address:
  `LEARNING_PLAYBACK.throttles.startsPerWindow` (10) in `startsWindowSec` (600) → **429 `learn_play_starts`** (new in
  `LEARNING_ERRORS`, Egyptian MSA; the player shows its sentence with «إعادة المحاولة»: every `LEARNING_ERRORS` code is
  its own message there). The API keeps ONE parsed manifest per (center, media, attempt) for all its sessions (an LRU of
  256), drops an ended session's manifest and request buffers once its end is mirrored, and caps the session map at
  10,000 entries (the oldest ended first); a start that finds every entry live answers **503 `learn_play_busy`** (an
  API-only code like `learn_native_off`: the player shows the API's sentence).
- **#4 — «عدد مرات المشاهدة» counted on the server** (`learning/video/views.ts`): views = Σ over the student's sessions
  of the lesson of max(`flags.play_sec`, `flags.view_sec`) ÷ the duration, where `view_sec` (new key in the session
  row's `flags`, mirrored like `play_sec`) = the seconds of the distinct key groups the session was served, less a
  resume credit (a session's first two groups, when the previous session of the lesson had them at its last position).
  Rows mirrored before have no `view_sec` and count their `play_sec`, as before. The start gives the session the rest
  of `max_views × duration` as its budget; once used up the session ends `limit` (flag `views`): beats answer
  `{stop: 'limit'}`, keys **423 `learn_views_used`** (the player's existing `limit` stop and message), a new start 423.
  `LearnLessonView.video.viewsUsed` is the same number.
- **#6 — the key pace per (student or staff member, video, Cairo day), across sessions**: §6.3's «≤ 6 new groups a
  minute», «≤ 2 × elapsed minutes + 10» (elapsed since the day's first session of the video) and `rip_suspect` (⌈90 %⌉ of
  the video's groups first served within 0.6 × their real time, once a day) count the groups FIRST served that day, so
  start → keys → end → start no longer resets them (a group served earlier that day is no new group: a rewatch is never
  held back); the position window, the 20 keys a minute and `velocity` stay per session. **The restart signal:** a
  student starting one video more than `LEARNING_PLAYBACK.restartsPerDayEvent` (20) times a Cairo day, or refused by the
  start limit, records a `takeover` event (`detail.restarts`, once a student a day); its label became «إعادة تشغيل
  متكررة أو من أجهزة مختلفة» / "Repeated restarts or playback from different devices" (no new kind: the DB's check
  constraint lists the kinds).
- **#14a — a live session does not survive a change of access**: the 60-s mirror tick (PlaySessions → PlayService.
  `recheckAccess`) ends as `revoked` (flag `access`; the beat's `{stop: 'revoked'}`, the key's 410
  `learn_play_revoked`) every live session of a center the platform unlisted from «التعلّم» or protected video (staff
  previews too), and a student's when the center switched «التعلّم» off, the lesson is no longer a published video lesson
  of a published course, its video is no longer ready, or COURSE_ACCESS no longer opens the lesson's unit to the
  student. A failed read (the platform setting, the center's DB) ends nothing that tick.
- **#7 — Caddy's access log**: `deploy/caddy/api.caddy` `(api)` (every host that imports it: centers in both states, the
  console, the platform's SPA / site states) and the marketing state's own `/api/*` block in `platform.caddy`:
  `@learnPlay path /api/portal/learn/play/* /api/learning/play/*` + `log_skip @learnPlay` — the session id and the
  ticket never reach `/var/log/caddy/ecms.log` (the API's request log already scrubbed them). Pinned by
  `caddy-learning.spec` (the snippets; a real Caddy's log on center / published center / marketing / console hosts with
  ECMS_LEARNING unset and on, case and dot-segment spellings included; `caddy validate` of the production file in both
  states); `caddy.spec` / `caddy-center-site.spec` compare it apart from Release 0.
- **#8 — the worker's identity** (before its first install; docs/OPS.md §16.3): `/etc/ecms/transcode.env` root:root 0600
  without the token; the token in `/etc/ecms/transcode.token` (root:root 0600), handed over by the unit as standard
  input (`StandardInput=file:` + `TRANSCODE_TOKEN_STDIN=1`; `WORKER_TOKEN` in the env file or beside the switch is
  refused) — in no environment, and the worker's memory closed to ffmpeg by `kernel.yama.ptrace_scope` ≥ 1 (the
  pre-flight's); every stray process in the unit's cgroup killed after each ffmpeg; root's pause / drain flags in
  `/run/ecms-transcode-flags` (root:root 0755; `TRANSCODE_FLAG_DIR` / `TRANSCODE_FLAGS`), never in the worker's
  `/run/ecms-transcode`; `IPAddressDeny=` localhost (Caddy's admin, the API's internals), link-local (the metadata
  service), the private ranges — no allowlist (Spaces has no stable published addresses). ffmpeg as a second user
  without network: designed, not built (OPS §16.3 says why).

### Production readiness checklist (the lead; with the owner where marked)
Everything runs with `scripts/deploy.sh` / `deploy-caddy.sh` only, a backup before each step, nothing built on the VPS,
the DB server (159.89.183.70) never touched. **Order (R3 → R4 of the plan's §15.1, as Phase 9b changes them):**
1. **The VPS resize to 4 GB** (owner; docs/OPS.md §7): backup + off-site copy + DigitalOcean snapshot; a window; power
   off → Resize «CPU and RAM only» → 2 vCPU / 4 GB (the disk kept: reversible); power on; `nproc; free -m`; health; the
   smoke; a browser check under the real CSP; `journalctl -p err -b`. **Then the API's unit (§8)** — VERIFIED at p9b-0:
   the repository's `deploy/systemd/ecms-api.service` already holds the 4 GB values (`--max-old-space-size=1024`,
   `MemoryHigh=1.2G`, `MemoryMax=1.5G`; the installed one is 384 / 500M / 650M): `systemctl cat ecms-api | diff` (only
   the three values may differ), `scp`, `daemon-reload`, restart, health. Rollback: the previous unit back. The worker's
   700M cap + the API's 1.5G + ecms-site (~120 MB) + Caddy (~60 MB) fit in 4 GB with the page cache to spare; on the
   2 GB box they do not (S4's cgroup peak).
2. **The learning bucket** (the lead, with the owner's existing Spaces key — «O1 probe»): in the DigitalOcean console a
   bucket FOR LEARNING ONLY in the droplet's region (e.g. `ecms-learn`), «Restrict File Listing» on, CDN on (edge TTL 1
   week), a Limited-access key on that bucket only (or the existing key if the owner keeps one key: then
   `LEARN_S3_BUCKET` ≠ `MEDIA_S3_BUCKET` is still enforced at boot). From a checkout with `npm ci`:
   `node scripts/ops/learning-bucket.mjs` (or `--from-stdin`) — every line ✓, **including the size probe** (a presigned
   PUT with a signed Content-Length: a longer and a shorter body 403, the exact one 200) and the CDN probe; `--check`
   afterwards. A ✗ on the size probe = do not give the API the bucket (the disk keeps working). Keep the printed values.
3. **The release** (`scripts/deploy.sh` from int after p9b-int is merged; tenant 0019 + platform 0017 expand-only,
   NOWAIT): still OFF for video (no center in `learning.video`); the player-embeds merge flips the notices to v2 — the
   demo pilot's learners re-accept «إشعار خصوصية التعلّم» once, the demo owner sees «نسخة محدّثة» and accepts it before
   publishing a non-YouTube lesson. If Phase 8 merged first or after: the `when` / snapshot rule of «Database». Verify:
   boot / PortalAuthConfig / a site payload spot-checked byte-identical for a center without learning; `/api/learning/
   settings` on demo; a browser check under the real CSP (the portal's `frame-src 'self' https:` on center hosts only,
   the console's unchanged): `curl -sI https://demo.ecms.tadreb.live/learning | grep -i content-security-policy`.
4. **Disk → bucket** (only if the pilot uploaded PDFs on the disk, R2's «Without the bucket»): BEFORE the keys go into
   `api.env`, `node --env-file=/etc/ecms/api.env dist/cli/learning-files.js --dry-run` (video-core's CLI, run with the
   bucket's values passed for that run only) lists every `lrn_media` file of every center on the disk
   (`/var/lib/ecms/private-media/learning/{doc,src}/t<id>/…`) and its bucket key (the SAME key: `src_key` never changes);
   then without `--dry-run` it copies (private ACL, the stored size and sha256 checked after each PUT), then `--verify`
   (HEAD every key: sizes equal). The disk copy stays until the next night's backup has run with the keys in place
   (`deploy/ecms-backup.sh` then reports `learning: none`: the files live in the bucket) — never deleted by the CLI. A
   staged single upload (`up/…`) is never copied (expired by design).
5. **The keys** (`sudoedit /etc/ecms/api.env`, a backup of the file first): `LEARN_S3_ENDPOINT=https://<region>.digitaloceanspaces.com`,
   `LEARN_S3_REGION`, `LEARN_S3_BUCKET`, `LEARN_S3_KEY`, `LEARN_S3_SECRET` (all five or none), `LEARN_CDN_BASE=https://<cdn host>`;
   `systemctl restart ecms-api`; health; a PDF lesson opens (a 5-minute bucket link). Then `/etc/caddy/caddy.env`:
   `ECMS_LEARNING=on` (already, since R2), `ECMS_LEARN_S3_ORIGIN=<LEARN_S3_ENDPOINT>`, `ECMS_LEARN_CDN_ORIGIN=<LEARN_CDN_BASE>`
   (both or neither), `bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh`; check the staff SPA's
   CSP has the endpoint + CDN in `connect-src`, the portal's the CDN only. **Not set:** `LEARN_DRM_SYSTEMS` (stays unset),
   `LEARN_APP_MIN_VERSION` (app-only stays refused).
6. **The worker** (owner present, off-peak, plan §5.8 as the worker group writes it into docs/OPS.md): backup;
   `lsb_release -a`, `apt-cache policy ffmpeg` (Ubuntu 26.04.1: 7:8.0.1-3ubuntu2, the version verified — OPS §16.1), `df -h /` (≥ 20 GB free),
   `free -m` (the 4 GB); `apt-get install -y --no-install-recommends ffmpeg`; `useradd --system … ecms-transcode`; the
   work dir 0700; `/etc/ecms/transcode.env` (root:root 0600: `ECMS_API_URL=https://admin.ecms.tadreb.live`,
   `WORKER_ID=vps1`, NO token) and `/etc/ecms/transcode.token` (root:root 0600: the token generated ON THE SERVER, never
   printed, handed to the worker on standard input by the unit — security review #8, docs/OPS.md §16.3) and its sha256 into `api.env`
   `LEARN_WORKER_TOKEN_SHA256` (stdin pattern of docs/LMS.md) + `LEARN_WORKER_ALLOWED_IPS=162.243.84.124`; restart
   ecms-api; `scripts/deploy-transcode.sh`; the unit (`deploy/systemd/ecms-transcode.service`: CPUQuota=100%, Nice=19,
   IOSchedulingClass=idle, MemoryHigh=550M, MemoryMax=700M, MemorySwapMax=0, OOMScoreAdjust=900, the sandbox) →
   `systemd-analyze verify`, `daemon-reload`, `enable --now`; **the benchmark in place** (`node dist/main.js bench`
   under the unit's limits — the 5-minute sample, then, with the owner's approval, the real 60-minute lecture he
   provides) → recalibrate §5.10's ETA and the capacity table from its numbers before any promise; watch the first real
   job (`journalctl -u ecms-transcode -f`, the console's «معالجة الفيديو», the API's p95 and `free -m`). The pause under
   load is the worker's (load1 − own threads > 1.5, CPU PSI, the API's p95 > 300 ms or RSS > 85 %, MemAvailable < 350 MB).
7. **Protected video on the demo** (R4): the console lists demo in `learning.video`; a real lecture uploaded and processed;
   the §15.3 tests written up in docs/LEARNING.md. **The protection copy is approved** (the owner, 2026-10-22, as
   written: the P2 claims and help article 23's «حدود الحماية», «ما يراه الطالب» and privacy sentences); article 23
   goes live with the first center listed in `learning.video` (the CMS seed's gate `video`, `cms-sync`).

**Rollback (each step alone):** the release → `deploy.sh --rollback` (0019 / 0017 stay: the previous release reads none of
it — rehearsed at G0 with an embed lesson, P3 questions and a diagram present); the notices → the rollback restores v1
as current, and identities that accepted v2 are asked v1 again (accepted_version ≠ current — one extra tap, no data
lost); Caddy → `deploy-caddy.sh --rollback` (or `ECMS_LEARN_*_ORIGIN` removed: the bucket-less policy); the bucket keys →
remove the six `LEARN_*` lines and restart (the API serves the disk again — only files uploaded while the keys were in
are then missing locally: copy them back with the CLI's reverse mode or keep the keys); the worker →
`systemctl disable --now ecms-transcode` (uploads stay queued; nothing else changes; `apt-get remove ffmpeg` optional);
protected video → unlist the center in `learning.video` (data and files stay); the resize → the DigitalOcean snapshot /
resize back + the previous API unit.

## Phase 9b — integration (`p9b-int`, from int 398c6d20 = production 622c524b + R5; worktree `~/ecms-wt/s-p9b-int`)

**Merges** (`--no-ff`, in order): p9b-0 a9c5b2a5 → 3bbac27d · p9b-vc d835ed62 → 7d325223 · p9b-wk 695ea39e → f3583f96 ·
p9b-pe ae2a658a → 84986967 (its item 7 stays reverted, 254b0ae6: R5's `cms/seed/gates.ts` is the app gate) · p9b-q2
fe2414b2 → 8c4d7677 · p9b-dp e4a6cedc → 1f7a2815 (its d329b943 «lead-diff» taken).

**Conflicts and how they were resolved** (both sides' intent kept):
- `features/learning/lesson-model.ts`, `lesson.page.ts` (vc × pe): the form holds both `maxViews` (video) and `embed` (the
  paste field); `FIELDS` lists both; the page imports both `LrnVideoLesson` and `LrnEmbedView` / `TuiTextarea`.
- `route-inventory.snap.txt` / `route-surfaces.snap.txt` (pe × q2, × dp): regenerated with `-u` — no change, and the file is
  exactly int's routes + the union of the groups' new ones (vc 29, pe 26 incl. vc's 868ecd3a, q2 6, dp 5; checked by
  script against each branch's snapshot).
- `public/i18n/learning/{ar,en}.json` (pe × q2, × dp): a three-way JSON merge (git's stages 1/2/3), 0 key conflicts, the
  files' format kept.
- `learning/authoring/content-check.ts` (q2 × dp; git merged both `LRN_DOC_NODES_ON` definitions without a marker): ONE list
  = `blank` (quiz2) + `callout`, `diagram`, `molecule` (depth); `checkContent` uses depth's `lrnDocNodesFor(kind)` (none in
  an essay, no callout in a choice; `checkLrnDoc` keeps `blank` to a stem by itself).
- `cms/center/public-learn.ts`, `site-kit/learn/model.ts` (pe × dp): the imports united; pe's youtube `start` / `embed`
  previews with depth's `{nodes: LRN_SITE_DOC_NODES}` on the text preview.
- `shared/learning-content/lrn-content.scss`, `shared/learning-editor/lrn-extensions.ts` (q2 × dp): both blocks (the
  cloze blank's counter + the callout / diagram styles; `LrnBlankNode` + callout / diagram / molecule nodes, all four
  registered). `lrn-editor.ts`, `lrn-doc-mapper.ts`, `node-views.ts`, `lrn-blocks.ts`, `learning-bundle.spec.ts`,
  `learning.routes.ts`, `docs/OPS.md` (§15 / §16), `docs/CONTRACTS.md`: merged by git, checked.

**Lead commits:** a 92023f3f (vitest includes `apps/transcode/test`), b f842115e (learning-9b: notices v2 in force), c
9c748837 (`numeric`, `match`, `manual` in the walker's pre-submit and result lists — no learner DTO has such a field),
d (quiz2's `LrnPrintQuizDto.items[].prompts?` approved: typechecks, nothing to change), e 2aab69ef (`allow-presentation`
out of `LRN_EMBED_SANDBOX_BASE`), f 205a9503 (the staff preview = `ecms-lrn-player` on `staffPlayTransport`), g d6e35382
+ 924984e0 (the learning CDN's CORS for the players: `learning-bucket.mjs` playback rule + `--cors-only`; OPS §15.2), h
fc01d40e (R44 purges the learning SVGs), i 63e57bca (Shaka's CJS build allowed). Integration fixes: f53686af (the
editor's node list = the API's union), 98f3fc45 (unused imports: the production build warning-free), b3ccb72b (depth's
spec: a stem takes a blank since quiz2), 01d7be88 (the e2e browsers muted), 573d0e68 (Phase 8's push sweep test no
longer depends on the time of day). 7917c151: the lawyer approved both learning
notices v2 as written (2026-10-22).

**Gates (2026-10-22; ports 3466 / 4466 / 3566 / 3666 / door 4666, fakes 23666–23670; DBs `ecms_platform_9bi*`,
`ecms_t_9bi*`, the specs' own throw-away ones — all dropped at the end):**
- **Typechecks:** `@ecms/shared` build; API with specs, API site, web app (`ngc -p tsconfig.app.json`), web site, e2e,
  `apps/transcode` — 0 errors; `packages/client` 4 errors = int 398c6d20's 4 (the known attendance-sheet / sse spec
  class).
- **Vitest, full, own DBs** (`--maxWorkers=3`, CADDY_BIN), the last run at 573d0e68: **620 files passed, 2 skipped;
  6,503 tests passed, 27 skipped, 0 failed** (1,021 s) — one file, `site/center-db.int`, failed in its `afterAll` only (a
  DROP DATABASE meeting «permission denied to terminate process»: the read-only role's session still open under load);
  alone 2 / 2. Earlier runs: the first (on 01d7be88's ancestors) found depth's `diagram-api.int` assertion «a blank refused
  in a stem» (written before quiz2's node was on — fixed in b3ccb72b) and two load-only failures that pass alone
  (`core/provisioning.int`, the same DROP DATABASE teardown; `apps/transcode/test/job.spec`, the SIGKILL test's 60 s
  wait); the second (evening) found Phase 8's `push/portal-push.int` «the sweep's absences» failing every day after 21:00
  Cairo (its fixed «yesterday 20:00–21:00» session falls out of the sweep's 24-hour window; unchanged since int — fixed in
  573d0e68, 17 / 17).
- **OFF invariant** (learning off): `learning/gate.int` 9, `learning/site-off.int` 1, `portal/gate.int`, `core/layout/
  menu.spec` 47 (+2 skipped as on int), `whatsapp/qa/zero-change.int` 3, route inventory 29 / surfaces 10 (the union
  above), `access-decisions`, `no-odoo-strings`, `arabic-lint`, `caddy-learning` 18 — 11 files, 143 passed.
- **Migrations from production's state:** `git archive 398c6d20` (its own build) → `migrate --platform` (CMS seeded
  with the showcase media), two centers provisioned (`provision.js`), production-like data (the P1 pilot: 30 students,
  portal identities with learning notice 1, codes + PINs, «التعلّم» ON with processor notice 1, a public course with
  YouTube / text / PDF / quiz lessons, attempts, progress; the Phase 8 center data: 50 students, users, sessions, portal
  sessions), platform `learning` = allCenters. Journals 17 / 19 → this branch's `migrate --all`: `tenant prod-pa migrated
  (version 1792667452508)`, `2 center(s) migrated, 0 failed`; journals **18 / 20**; every existing table's row count
  unchanged (platform 42 → 43 tables: + learning_workers; tenants 90 → 93: + lrn_diagrams, lrn_diagram_versions,
  lrn_media_keys — all empty); lessons' `embed` null, `video_1080p` false, notices as before. A second `migrate --all`:
  nothing applied, `pg_dump --schema-only` identical; 0019 / 0017 by hand once more: identical.
- **e2e** (Chromium unless named; axe 0 serious / critical where the suites check it): learning-video-staff 4/4 (a real
  ffmpeg ladder; the preview through `ecms-lrn-player`), admin-learning-video 2/2, `e2e/learn-player.config.ts` 48/48
  (portal-learn-video 8, portal-learn-video-api 6 on video-core's real API + the fake bucket, learning-embeds 2 — each
  in Chromium, WebKit and Firefox), learning-quiz-p3 4/4, learning-staff 4/4, learning-staff-editor 1/1,
  learning-diagram 1/1 and learning-diagram-learner 1/1 (at the door: on `ng serve` the stack's dev proxy sends /files to
  the production-mode ecms-site, which serves no files — both fail there on the SVG's load, an environment limit),
  portal-learn 7/7 Chromium + 7/7 WebKit (the API on the disk: the suite pins the disk's PDF link; one Chromium run hit
  `net::ERR_NETWORK_CHANGED` at a page load, the rerun 7/7), front door: site-learn 5/5, learning-off 3/3, admin-learning
  4/4 (first run: the limits dialog's save sent nothing within 15 s; rerun 4/4, no Phase 9b change in that feature),
  marketing 8/8, tracking 5/5, console-host 5/5. After 01d7be88 (muted browsers): portal-learn-video's test 1 in the
  three engines 3/3.
- **Production `ng build`:** initial **1,008.83 kB raw / 246.64 kB transfer** (int 398c6d20: 1,000.03 / 245.37); no
  initial chunk holds hls.js, Shaka, OpenChemLib, perfect-freehand, fflate, KaTeX or the player; no build warning. The
  player's lazy budget: the player + core chunk 13.8 kB gz + hls.js light 116.1 kB gz + `hls.worker.js` 40.8 kB gz =
  **170.6 kB ≤ 180 kB** (Shaka 269.6 kB gz only behind `PlayStart.drm`, inert).
- **cms-sync plan** (a platform DB migrated and seeded by 398c6d20 with the showcase media — R5's state —, then this
  branch's `cms-sync --dry-run`, exit 0): `app content: held — app not offered`; `update help/learning: body(ar,en)`
  (article 21, player-embeds' lessons from other platforms); `held help/kiosk-tablet: app not offered`; `totals: 0 create,
  0 revive, 1 update, 460 unchanged, 0 skipped, 0 missing, 0 removed-from-seed, 1 held; 0 to archive`.
- **Caddy:** `caddy validate` of `deploy/Caddyfile` + `deploy/caddy/*` with `ECMS_LEARNING` unset, `on` without the
  bucket, `on` with both origins — all valid; `caddy-learning.spec` 18/18; the diff to production: `frame-src 'self'
  https:` in `(learn_csp)` / the center 404 pages' learning CSPs (was `https://www.youtube-nocookie.com`), `files.caddy`
  `@lrnSvg` + the media miss for `.svg`.

**Production notes** (the lead's readiness checklist above stands; what integration adds):
- **CORS on the learning CDN before the first protected video** (step 2's bucket was created 2026-10-22 without any CORS
  rule): `node scripts/ops/learning-bucket.mjs --from-stdin --cors-only` (or the full run), then the probe of OPS §15.2
  `curl -sI -H 'Origin: https://demo.ecms.tadreb.live' https://tadreb-ecms-learn.nyc3.cdn.digitaloceanspaces.com/<a
  key under lrn/v/…>` → `access-control-allow-origin: *` — always WITH an Origin (the CDN keeps its first answer for a
  week).
- The release: tenant 0019 + platform 0017 (expand-only, NOWAIT); no new env key but `LEARN_DRM_SYSTEMS` (stays unset);
  `deploy-caddy.sh --dry-run` then `deploy-caddy.sh` for the CSP and the SVG rule; `cms-sync --dry-run` / `--apply` (the
  plan above). The worker is not installed: `deploy.sh` and `ecms-backup.sh` find no `/run/ecms-transcode` and skip the
  pause (exit 3 / no flag — `deploy.spec`'s other cases run exactly that path).

**Open (p9b-int, 2026-10-23; a follow-up, not in this release):** replacing the video of a PUBLISHED video lesson should
keep the old video playing until the new one is processed; today the lesson's save with the new, still-processing media
is refused (`media_not_ready`), so staff must wait for «جاهز» before saving the replacement.

**Open (p9b-int, 2026-10-23): Caddy's admin API on a unix socket — NOT changed in this release.** p9b-fa noticed that
production's `deploy/Caddyfile` leaves the admin API on Caddy's default `localhost:2019`, so any local process can
reconfigure the front door (the worker's unit now denies localhost, security review #8). Checked with a real Caddy
v2.11.7 (production's version): `admin unix//<dir>/admin.sock|0660` validates and runs (the socket is created
`srw-rw----`), a later `caddy reload` reaches it through the config, and `curl --unix-socket <sock>
http://localhost/config/` reads the live config. Why it was left out:
- **The switch itself fails a plain reload.** `systemctl reload caddy` runs `caddy reload --config /etc/caddy/Caddyfile
  --force`, which posts the new config to the address in the NEW file — the socket, which does not exist while the
  running Caddy still listens on 2019 («connect: no such file or directory»); `deploy-caddy.sh` would then restore its
  backup. The first switch needs `caddy reload --config /etc/caddy/Caddyfile --force --address localhost:2019` once (or a
  restart), outside `deploy-caddy.sh`'s path.
- **The socket's directory**: the packaged unit has no `RuntimeDirectory=`; `/run/caddy` must be created for the
  `caddy` user (a drop-in `RuntimeDirectory=caddy`, `RuntimeDirectoryMode=0750`) or the socket placed in caddy's own
  writable home, else Caddy cannot start its admin endpoint.
- **What reads the admin API by TCP:** `scripts/deploy.sh` (`curl $CADDY_ADMIN/config/`, it would fall back to `caddy
  adapt` of the file and stop reading the LIVE config), OPS §5's checks (`curl -s localhost:2019/config/ | grep …`),
  and the specs' harness (`scripts/test/fixtures/caddy-harness.ts` runs production's Caddyfile on a test admin port).
The work: the drop-in + the global option + deploy.sh's `curl --unix-socket` (with its spec) + OPS's commands + the
harness, then the one-time `--address localhost:2019` reload at a deploy, with the owner. Until then the exposure is
local only (no remote listener), and the worker — the one service that runs untrusted media — is denied localhost.

### Phase 9b — integration, the final round (2026-10-23; merges p9b-fb 8d93cd9c, p9b-help e62175bf, p9b-fa bc963c5e)
**Lead commits since the first round:** ec5da4f9 «درس فيديو» in «إضافة درس» while protected video is on (it was hidden
for every center); 874ad214 the CMS seed's gate `video` for help article 23 (`--include-video-content`); 0d6e0806
LEARNING §1.2 (1080p is the center's setting); fcfff532 «للطالب نفسه»; e3492221 the owner's approval of the protection
copy (2026-10-22, as written); 6e3b1249 the open follow-up on replacing a published lesson's video; 852fa192 /
3be483d5 the open item on Caddy's admin socket (above); f74bfe75 the staff pages fetch a video's poster in CORS mode
and 9948bceb the player draws its poster as an `<img crossorigin>` (p9b-fa's crossorigin met a no-CORS copy of the same
poster in the browser's cache — «blocked by CORS policy» on the staff preview — and Firefox fetches a `<video poster>`
without CORS); ddafe961 the embeds e2e's stub page declares its encoding (Firefox). The p9b-fa merge's only conflict:
CONTRACTS, both «Security review fixes» sections kept.

**Gates (HEAD after ddafe961):**
- Typechecks: shared, API with specs, API site, web app (ngc), web site, e2e, transcode — 0 errors; client 4 (int's).
- Vitest, full, own DBs (at 3be483d5; later commits change templates and e2e only): **624 files passed, 2 skipped;
  6,577 tests passed, 27 skipped, 0 failed**; one file, `site/center-db.int`, failed only in its `afterAll` (DROP
  DATABASE vs the read-only role's open session under load), alone 2 / 2.
- OFF invariant: 11 files, 146 passed, 2 skipped (as int).
- Migrations from production's state (398c6d20's own build, two centers, production-like data): journals 17 / 19 →
  18 / 20, every row count unchanged, new tables empty; a second `migrate --all` applies nothing; `pg_dump
  --schema-only` identical after it and after 0019 / 0017 by hand on all three databases.
- e2e: learning-video-staff 5/5 (the menu test included), admin-learning-video 2/2, learning-quiz-p3 4/4, learning-staff
  4/4 + learning-staff-editor 1/1, `learn-player.config.ts` 17/17 in each of Chromium, Firefox and WebKit (WebKit's first
  run met the start stall of its MSE pipeline at one press; 17/17 on its rerun), portal-learn 7/7 + 7/7 (Chromium,
  WebKit), at the door learning-diagram 1/1 + learning-diagram-learner 1/1, site-learn 5/5, learning-off 3/3,
  admin-learning 4/4, marketing 8/8, tracking 5/5, console-host 5/5. The first pass of the dev-server suites met the
  API's sign-in limit (10 / min per host: suites back to back) — rerun with the API restarted before each.
- Production build: initial 1,008.83 kB raw / 246.63 kB transfer; no initial chunk holds the player, hls.js, Shaka,
  OpenChemLib, perfect-freehand, fflate or KaTeX; no warning; the player 13.9 kB + hls.js light 116.1 kB + its worker
  40.8 kB = **170.8 kB gz ≤ 180 kB**.
- `caddy validate` of the deploy Caddyfile: learning off, on without the bucket, on with the bucket, and with the media
  CDN too — all valid.
- cms-sync `--dry-run` on a CMS migrated and seeded by 398c6d20 (R5's state; the showcase media): `app content: held`,
  `video content: held — video not offered`; `update help/learning: body(ar,en)`, `create
  help/quiz-questions-and-grading`, `create help/lesson-content-tools`, `held help/kiosk-tablet: app not offered`, `held
  help/protected-video: video not offered`; `totals: 2 create, 0 revive, 1 update, 460 unchanged, 0 skipped, 0 missing,
  0 removed-from-seed, 2 held; 0 to archive`.

## Phase 10 — step 0 `p10-0` contracts («باقتان ومساحة إضافية»: two plans and learning-storage add-ons)

Source of truth: `docs/PHASE10-PLANS-PLAN.md` (the owner's decisions §2, step 0's D1–D16, the design §3, the work
packages §4, the rollout §6); the wire contract `docs/ODOO-ECMS-API.md` **v1.4 §24**; this section wins where they differ
(every difference is under «Deviations»). Everything below exists on branch **`p10-0`** (worktree `~/ecms-wt/s-p10-0`,
from `p9b-int` 3be483d5 = production + the Phase 9b release being finished: platform 0017, tenant 0019), compiles and is
covered by tests. Work packages build behind it and change ONLY their own files (the plan's §4 table and the authorized
hunks below); a needed change to a p10-0 file goes to the lead with the exact diff.

**The owner's decisions (2026-10-23, binding)** — the plan's §2 in full. In one line: Basic (`standard`, 1,140 / 11,400,
no «التعلّم») and Learning (`learning`, 1,640 / 16,400, «التعلّم» + protected video + 5 GB); +5 GB packs at 150 / 1,500,
Learning only; upgrades and packs mid-period at once for the prorated difference, downgrades and removals at the renewal;
trials on the Learning plan; founding keeps «التعلّم»; a paying Basic center that has it keeps it until its paid period
ends; nothing is ever deleted.

**The owner's answers to step 0's open questions (2026-10-23, binding; the plan's §2 items 8–12, §9 closed):** /pricing
highlights «باقة التعلّم»; **a trial that pays early keeps today's rule** — the paid period, the plan and the packs start
when the trial ends (the pending choice), decision 4's «a new period starts at payment» applies to expired / lapsed
centers only; **changes are refused while the next period is already paid** (`renewal_paid`) — accepted for v1, and the
screen says from which day they become possible (the pending period's first day, `pendingFrom`); **at most 20 packs per
center** (`addons.max_quantity` 20, SAAS_ADDON_LIMITS.maxQuantity); **founding centers 5 GB**, raisable per center in
«الحدود».

**What a release of Phase 10 changes at once, and what it does not.** At deploy (platform 0018 + the groups' code):
- VISIBLE AT ONCE: the Basic rename (only while 0002's name), the second public plan on /pricing and in the checkout,
  trials on the Learning plan (new ones and the migration's), the grace rows, both plans sold as ONE-line orders against a
  v1.3 mediafish, the copy (after `cms-sync`).
- UNCHANGED UNTIL THE OWNER ACTS: **who has «التعلّم»** — `learning.byPlan` defaults to false, so `allCenters` keeps
  meaning every center (Phase 9's rule byte for byte: `learning/gate.int`, `site-off.int`, `menu.spec`, `zero-change.int`
  green with byPlan off) until the owner switches «حسب الباقة» on; **packs and mid-period changes** — offered only once
  mediafish answers `get_config.cart.lines: true` (O1's addons installed by the owner).
- NEVER: a deletion of learning data or files; a v1.3 order / invoice behaving differently; an existing billing row
  rewritten (the migration writes nothing to billing tables — spec «A … keeps every existing billing / tenant row
  identical»).
At p10-0 itself nothing changes at runtime but the migration's data (the second public plan, the rename, the trials,
the grace) and the platform setting `learning` reading with `byPlan: false` — no route, guard, module, engine model or
other answer: the new route constants are served by B1; the add-on engine models are defined, not registered.

### Shared (`@ecms/shared`; read-only for every group except the authorized hunks in the ownership table)
- **`saas-plans.ts`** (new; the module's header lists the decisions):
  - plans: `SAAS_BASIC_PLAN` (= `standard`), `SAAS_LEARNING_PLAN` (`learning`), `SAAS_TRIAL_PLAN` (= the Learning plan),
    `SAAS_PROTECTED_PLAN_CODES` (founding, standard, learning), **`SAAS_PRODUCT_CODES`** (ECMS-STD-M/Y, ECMS-LRN-M/Y,
    ECMS-STG5-M/Y — each price row carries its own, §24.2).
  - entitlements: `PLAN_ENTITLEMENT_KEYS` (`learning`, `video`), `PlanEntitlements`, `NO_PLAN_ENTITLEMENTS`,
    `SAAS_PLAN_ENTITLEMENTS_0018`, `PLAN_ENTITLEMENT_LABELS`, **`readPlanEntitlements(stored)`** (booleans of the known
    keys; `video` only with `learning`), **`checkPlanEntitlements(raw)`** (the console write: `unknown_key`,
    `invalid_type`, `video_needs_learning`).
  - a center: `ENTITLEMENT_SOURCES` (plan, pending, grace, none), **`centerEntitlements({plan, pending, learningGraceUntil,
    today})`** → `CenterEntitlements` (`learning`, `video`, `source` per key, `graceUntil` while it runs): the pending
    plan from its first day, the grace INCLUSIVE of its last day, the grace grants the Learning plan's entitlements.
  - add-ons: `SAAS_ADDON_CODE_RE`, `SAAS_STORAGE_ADDON` (`learning_storage_5gb`), `SAAS_STORAGE_PACK_BYTES` and
    `SAAS_LEARNING_PLAN_STORAGE_BYTES` (5 GiB), `SAAS_ADDON_LIMITS` (max 20 per center by default, 10 lines, 100 per
    line), `SaasAddonDto`, `SaasAddonPriceDto` (its product code REQUIRED), `SaasPublicAddon`, `SaasSubscriptionAddonDto`
    (`quantity` / `nextQuantity` / `pendingQuantity` / `pendingFrom`), `saasRenewalAddonQuantities()` (`next ?? pending ??
    quantity`), **`addonLimitValues(rows, pendingOn)`** (Σ quantity × unit per limit key — the resolver's 4th argument).
  - lines: `SAAS_LINE_KINDS` (plan, addon), **`SaasLineDto`** (lineNo, kind, code, name, productCode, period, quantity,
    unitGross, amountGross, listGross, prorated, periodStart / End, days, periodDays, description), `toPiastres` /
    `fromPiastres`, **`saasLineAmount()` / `saasLinesTotal()`** (piastre-exact), `saasDaysInclusive()`,
    **`saasLineDescription()`** (THE text of a line on the mediafish order / invoice, Egyptian MSA + English, Western
    digits, ISO dates; «12 يومًا», «يومان», «3 أيام»), `saasStoragePackName()`, **`saasLegacyPlanLine()`** (a document
    of an earlier release read as its one plan line).
  - proration: `SaasPaidSegment`, `SaasChangeTarget`, `SaasProratedItem`, `SAAS_PRORATION_REFUSALS` (downgrade,
    nothing_to_change, price_not_set, no_days), **`saasProrate(today, segments, target)`** — THE money rule (§«Rules» 4).
  - DTOs: `SaasCheckoutPlanOption`, `SaasCheckoutAddonOption`, `SAAS_CHANGE_BLOCKS` (14) / `SaasChangeBlock`,
    **`SaasChangeRequest`** `{planCode?, addons?, expectedGross?}`, **`SaasChangeQuote`**, **`SaasRenewalChoiceRequest`**
    `{planCode?, period?, addons?}`, `SAAS_RENEWAL_BLOCKS`, **`SaasCenterPlanState`** (entitlements, grace, pending /
    next plan, add-ons, learningStorage {usedBytes, limitBytes, baseBytes, addonBytes}, change {available, blockedBy}),
    `SaasConsolePlanState`, `SAAS_SUBSCRIPTION_OVERRIDES_P10` (`learning-grace`).
  - errors: **`SAAS_PLAN_ERRORS`** (status + Egyptian MSA / English; `tableError(SAAS_PLAN_ERRORS, …)`): `plan_change_blocked`
    409 {why}, `change_quote_changed` 409 {quote}, `renewal_choice_blocked` 409 {why}, `plan_not_available` 409,
    `addon_not_found` 404, `addon_needs_learning_plan` 409 {requires}, `addon_quantity_invalid` 422 {max},
    `lines_unsupported` 409, `learning_grace_invalid` 422. `LEARN_QUOTA_UPSELLS` + `LearnQuotaExceededDetails` (the
    details B2 adds to the existing 409 `learn_quota_exceeded`: `upsell` addon | upgrade | contact, `owner`).
  - storage: **`lrnCountedBytes(row)`** (THE accounting rule, §«Rules» 6) and **`lrnVideoReserveBytes({srcBytes,
    durationSec?, hd1080?})`** (the renditions' upper bound from `LRN_LADDER`).
- **`limits.ts`**: `LimitSource` + **`addon`**; `LimitBaseSource`; `ResolvedLimit {value, source, base?, addon?}`;
  `resolveLimitValue(key, tenant, plan, addons?)` / `resolveAllLimits(…, addons?)` — without add-ons the answer is
  Phase 9's EXACTLY (the shared specs pin it); with them `source: 'addon'`, `base` (center / plan / default) and `addon`.
- **`learning/availability.ts`**: `LearningPlatformSetting.byPlan?`, `LearningEntitlementFlags`;
  **`learningAvailableFor(s, id, ent?)`** = listed ∨ (allCenters ∧ (¬byPlan ∨ ent.learning)); **`learningVideoFor(s, id,
  ent?)`** = available ∧ (video-listed ∨ (video.allCenters ∧ (¬byPlan ∨ ent.video))). With byPlan on and no `ent` an
  unlisted center is FALSE (fail closed). `learningVideoAny` unchanged (B2 re-derives the seed's video gate by plan).
- **`platform-settings.ts`**: `LearningPlatformSettingsSchema.byPlan` `z.boolean().default(false)` (production's row
  parses with false); `DEFAULT_PLATFORM_SETTINGS.learning.byPlan = false`.
- **`saas-orders.ts`**: `SAAS_ORDER_KINDS_P10` / `SaasAnyOrderKind` (+ `change`), `SAAS_ORDER_CANCEL_REASONS_P10` /
  `SaasAnyOrderCancelReason` (+ `repriced`); the v1.4 wire: `OdooOrderLineRequest`, `OdooCreateOrderLinesRequest` (v1.3's
  request without `product_code`, with `lines`), `OdooAnyCreateOrderRequest`, `OdooOrderLine`, `OdooOrder.lines?`,
  `OdooCartConfig.lines?` / `max_lines?`; DTOs: `SaasOrderDto.lines?` / `planCode?`, `SaasCreateOrderRequest.planCode?` /
  `addons?` (optional: a page of the previous release still works).
- **`saas-billing.ts`**: `SAAS_INVOICE_KINDS_P10` / `SaasAnyInvoiceKind`, `OdooInvoice.lines?` + `OdooInvoiceLine`,
  `SaasInvoiceDto.lines?`, `SaasCenterBillingView.checkout.plans? / addons? / linesSupported?`,
  `SaasCheckoutRequest.planCode?`, `SAAS_READINESS_KEYS_P10` (`product_codes`, `addon_prices_set`, `cart_lines`).
- **`commerce.ts`**: `SaasPlanDto.entitlements?`, `SaasPublicPlan.entitlements? / includedStorageBytes?`,
  `SaasPlansResponse.addons?`, `SubscriptionOverrideRequest.learningGraceUntil?`, `SaasSubscriptionDto.planState?`,
  `CenterSubscriptionView.planState?`; the stale «limits never enforced» comment fixed; `SAAS_STANDARD_PLAN` documented as
  the Basic plan.
- **`routes.ts`** (constants only; B1 serves them): `API.saas.subscriptionOrders.changeQuote` (POST
  `/api/subscription/change/quote`), `.change` (POST `/api/subscription/change`), `API.saas.subscriptionBilling.renewal`
  (PUT `/api/subscription/renewal`), `API.platform.subscriptions.action(id, 'learning-grace')`.
- **`registry/platform.ts`**: `saasAddonModel` (`saas-addon`, table `saasAddons`) and `saasAddonPriceModel`
  (`saas-addon-price`, `saasAddonPrices`, the product code required) — **defined, NOT in `PLATFORM_MODELS`** (W2
  registers them in the same merge as B1's engine hooks; the spec pins their absence until then).
- **The narrow lists stay narrow at step 0** (every `Record` over them and every i18n spec compiles / passes untouched):
  `SAAS_INVOICE_KINDS`, `SAAS_ORDER_CANCEL_REASONS`, `SUBSCRIPTION_OVERRIDES`, `SAAS_READINESS_KEYS`,
  `SAAS_CHECKOUT_BLOCKS`, `SAAS_ERROR_CODES` / `SAAS_BILLING_ERROR_CODES`, the `$type`s of `billing_orders.kind` /
  `billing_invoices.kind` / `cancel_reason`. B1 widens each in ONE merge with its Records and labels (the authorized
  hunks), as Phase 9b's quiz2 widened the question types.
- Tests: `packages/shared/test/saas-plans.spec.ts` (28: entitlements and the grace edges, availability over every
  combination with byPlan off = the Phase 9 formula, byPlan on, limits with packs, lines piastre-exact and their texts,
  every proration example of the plan's §3.7, the refusals, the accounting table, the reservation bound, the product
  codes, the error table, the narrow lists, the unregistered models, the routes); `learning.spec.ts`'s default now names
  `byPlan: false`.

### Database: platform `0018_plans_addons.sql` (+ schema + snapshot + journal; no tenant migration)
**The number:** platform **0018** (Phase 9b holds 0017); journal idx 18, `when` 1792757281233 (later than 0017's
1792667425162); `0018_snapshot.json` on 0017's; `npx drizzle-kit generate` answers «No schema changes» for both configs.
Generated by drizzle-kit from the schema, then made idempotent by hand with the NOWAIT preamble (plans, subscriptions,
billing_invoices, billing_orders ACCESS EXCLUSIVE + tenants, plan_prices SHARE ROW EXCLUSIVE, together, retried every
50 ms for 60 s). **Expand-only** — its header lists every object and every data step:
- new tables `addons`, `addon_prices`, `subscription_addons`, `billing_lines` (their checks: codes, the limit-key
  whitelist, units > 0, `requires_entitlement` ∈ {learning, video}, max 1–100, the own product code, one active price per
  add-on and period; quantities 0–100, one row per subscription and add-on; a line belongs to exactly ONE order or
  invoice, `line_no` 1–10 unique per document, plan ids XOR add-on ids by `kind`, `amount_gross = round(unit_gross ×
  quantity, 2)`, prorated days within the period, both descriptions ≤ 512 and an Arabic one);
- `plans.entitlements` (object ≤ 1 KB), `subscriptions.learning_grace_until`, `pending_plan_id` (→ plans) + `pending_from`
  (both or neither);
- `billing_orders_kind_chk` / `billing_invoices_kind_chk` + `change`; `billing_orders_cancel_reason_chk` + `repriced`
  (each replaced only while it lacks the value); `billing_orders_live_period_uq` redefined under the SAME name with `and
  kind <> 'change'` (only while its definition lacks it);
- data (guarded; an admin's edit never overwritten; reruns change nothing): entitlements of standard / founding (and a
  pre-existing `learning` plan) while `{}`; the Basic rename + un-highlight while 0002's name; the Basic tagline while
  0002's or the Phase 6 seed's; the Learning plan (= `cms/seed/plans.ts` LEARNING_PLAN_*; trial days and sort from the
  standard plan; highlighted; `limits {learningStorageBytes: 5 GiB}`) + its two prices with ECMS-LRN-M/Y while it has no
  price; the storage pack + its two prices (ECMS-STG5-M/Y) once; **trials → the Learning plan** (invoiced, no paid period,
  no live or paid invoice / order; event `note` / `plan_migrated`); **the grace** (invoiced standard, a paid period ending
  today or later, the setting listing the center; event `note` / `learning_grace`). The platform site epoch is NOT
  bumped (the release's cms-sync does).
- Grants (guarded): `ecms_site_ro` SELECT on `addons`, `addon_prices`; nothing of `subscription_addons`, `billing_lines`
  (`scripts/dev/site-ro-grants.sql` mirrors it).
- `apps/api/src/db/platform.schema.ts` mirrors it (`saasAddons`, `saasAddonPrices`, `saasSubscriptionAddons`,
  `saasBillingLines`; the kinds' `$type`s stay narrow).
- `apps/api/src/cms/seed/plans.ts`: the Basic texts (BASIC_PLAN_NAME, SEED_PLAN_TAGLINE — the Basic tagline now —,
  PLAN_TAGLINE_P6, PLAN_NAME_0002, SEED_PLAN_FEATURES unchanged), the Learning plan's (LEARNING_PLAN_NAME / TAGLINE /
  FEATURES, LEARNING_PLAN_VIDEO_FEATURE — NOT seeded at step 0: the claims rule; seeded since C1 eb90e0ee, protected
  video being offered since 2026-10-23, rule 9), the pack's (STORAGE_PACK_*). C1 may propose
  better texts to the lead: the migration's literals and these constants change together.
- Spec **`apps/api/test/platform/migration-0018.int.spec.ts`** (12): world A (production-like at 0017) and world B (an
  admin's edits, the setting's list, a live writer at the start): the rename / tagline / features / prices; the Learning
  plan equal to the seed constants with its own codes; the pack; the trials moved (a trial paying a draft order kept);
  the grace (running / cancelling / renewed-ahead granted, an ended period not); every existing billing / tenant row
  identical; two reruns + a later migrate = identical structure AND data; the invariants (two `change` orders on one
  start, a second non-void renewal refused, `repriced`, an unknown kind / reason refused, every line check, the packs'
  uniqueness / range, the pending pair, the entitlements object, one active add-on price, the limit-key whitelist); the
  renderer's grants; the NOWAIT wait with readers served meanwhile; an admin's name / tagline / highlight kept; an
  existing `learning` plan's texts and prices kept with its entitlements set.
- Adjusted (the step-0 precedent): `apps/api/test/cms-seed/seed.int.spec.ts` «never a price» now counts the STANDARD
  plan's prices (0018 inserts the Learning plan's and the pack's).

### The rules every group implements (binding)
1. **Entitlements (B2).** `CenterEntitlements = centerEntitlements({plan: plans.entitlements of subscriptions.plan_id,
   pending: pending_from + pending_plan_id's entitlements, learningGraceUntil, today: cairoToday()})`, read with the
   limits in ONE platform query per center (core/limits `storedLimits` grows: plan entitlements, pending, grace, the
   add-on rows), cached `LIMITS_CACHE_TTL_MS` (60 s), dropped by `bumpTenantLimits(tenantId)` — which **B1 calls after
   the commit of every subscription change** (plan, price, pending, rollover, packs, grace, founding). The API's
   `learningAvailability(tenantId)` passes them to `learningAvailableFor` / `learningVideoFor`; **every reader goes
   through it** (the plan's §4 B2 row lists them: boot, the gate, the portal, the site catalog, playback, the video
   jobs and the worker's list, the settings service, the console's settings save, the CMS seed's video gate). The
   worker's / jobs' lists of video centers are computed by entitlement in SQL when byPlan is on (never a per-center loop
   over every tenant on a hot path).
2. **Plans and their timing (B1).** What a paid period buys applies on ITS FIRST DAY: an order / invoice whose
   `period_start ≤ today` at payment sets `plan_id` (the plan line's plan; Phase 10 lifts «the issuer refuses another
   plan's price»), `price_id`, `period` and the packs' `quantity` at once; one whose period starts later sets `price_id`
   / `period` / the period dates as today AND `pending_plan_id` / `pending_from` + every pack row's `pending_quantity`
   (always, even when equal: one uniform rollover). The lifecycle tick (every 15 min) rolls over every `pending_from ≤
   today`: plan_id ← pending_plan_id, quantity ← pending_quantity, the pendings cleared, `next_quantity` cleared when
   consumed, a `subscription_events` row (`plan_changed` / `addons_changed` via kind `note`, or new kinds in B1's widened
   list), `bumpTenantLimits`, and the site marked dirty when the `learning` entitlement flips. The grace's end (the day
   after `learning_grace_until`) is an entitlement edge too (the same tick marks the site dirty).
3. **Lines (B1).** Every order / invoice written from Phase 10 has `billing_lines` (1–10; Σ amount_gross =
   expected_gross; the order's plan_id / price_id = its plan line's, a `change` order's = the plan after the change);
   a mirror invoice has none (its order's). Readers use `saasLegacyPlanLine` for a document without lines. Cart mode +
   `get_config.cart.lines` → `create_order` with `lines` (ALWAYS, also for one line; never `product_code`), the
   `description` of each line = `saasLineDescription()`; otherwise (v1.3) a plan-only order as v1.3 and packs / changes
   refused (`lines_unsupported`, `SaasChangeBlock` `lines_unsupported`). Invoice mode: one plan line (create_invoice
   v1.1); packs / changes refused (`cart_required`) — so the billing-mode switch cart → invoice is REFUSED while any
   subscription has packs in force, pending or chosen for its renewal (`mode_switch_refused`, why `addons`, with the
   count), else its renewal could not bill them. At payment the per-product check of §24.5 runs besides the totals.
4. **Mid-period changes (B1).** Allowed when the subscription is invoiced, `active`, its period running
   (`current_period_start ≤ today ≤ current_period_end`), nothing pending (`pending_from` null — else `renewal_paid`), not
   cancelling, cart mode with lines, billing usable, no live payment attempt. ONE segment = [current_period_start,
   current_period_end], `period`, `planGross` = the `price_id` row's amount, the packs in force;
   `saasProrate(cairoToday(), [segment], target)` gives the items → lines (plan items: the target plan's price row for
   the period, product = its code; add-on items: the pack's price row; `prorated`, `days`, `periodDays`, `listGross`). The
   order: kind `change`, period [today, current_period_end], due today, `expires_at` = end of the Cairo day of today + 2;
   a live UNPAID renewal is voided first (`plan_change`) and re-offered after (kicks.renew) — its `cancel_order` confirmed
   by mediafish BEFORE the change's `create_order` (mediafish keeps one open order per customer: the existing create()
   pattern, the cancel run now, else 503 `billing_unavailable` and the page retries); an unpaid change order with
   no live attempt is voided after its Cairo day (`cancel_order`, reason `repriced`). POST `change` requires
   `expectedGross` = the quote's total (else 409 `change_quote_changed` with the fresh quote). At payment (`applyPaid`
   kind `change`): plan_id / price_id / packs' quantity at once, `next_price_id` re-pointed to the new plan's price of the
   scheduled period (or cleared), `next_quantity` cleared; NO period extension (never `no_extension`). A zero total (equal
   prices) applies without an order.
5. **Renewal choices (B1).** PUT `renewal` writes `next_price_id` (another plan's price allowed: the renewal bills the
   price's plan) and the packs' `next_quantity` (a plan without the pack's entitlement → 0); refused (`renewal_choice_blocked`
   {why}) for a trial, founding, a cancelled / cancelling subscription, a pack beyond `max_quantity`, a missing price, a
   payment in progress on the renewal; an unpaid renewal of other lines is voided (`plan_change`) and re-offered. The
   renewal's lines = the plan line of `next_price_id ?? price_id` + `saasRenewalAddonQuantities()` of the packs the
   renewal plan allows.
6. **Storage accounting (B2).** Usage = Σ over live `lrn_media` rows of `lrnCountedBytes` (SQL: `greatest(0, stored_bytes
   − case when kind = 'video' and src_key is not null and status <> 'uploading' then coalesce(src_bytes, 0) else 0 end) +
   live reserved_bytes` — the integration's review #2 / #3 narrowed the excluded source to `status in ('uploaded',
   'queued', 'processing')` or `ready` within 30 days of `ready_at` (COUNTED_STORED_SQL): a failed video's source counts
   until the sweep deletes it 7 days later, a source kept past 30 days counts), in every figure (the upload check, «ملفات التعلّم», the overview, the console's usage, the
   daily snapshot, the diagram SVGs' check). A video upload reserves `lrnVideoReserveBytes({srcBytes, durationSec (the
   start body's new optional field), hd1080: lrn_settings.video_1080p})`; its settle KEEPS the reservation (stored =
   the source, uncounted); the probe re-reserves with ffprobe's duration (a re-check); the completion sets stored = source
   + renditions and the reservation to 0. A 409 `learn_quota_exceeded` adds `upsell` and `owner`. Nothing is deleted when
   a center is over its limit. No tenant migration.
7. **Product codes (B1).** Every plan / add-on price row has its own code; the plan price hook refuses an empty code for
   any plan but `standard` and a code used by another active plan / add-on price (`price_immutable` {field:
   'odooProductCode'} or a new code); readiness `product_codes` (required). `productName()` names every plan (the Basic
   product is renamed «اشتراك ECMS Pro (الباقة الأساسية) الشهري» by a new upsert op key); the pack's product name per
   ODOO-ECMS-API §24.2.
8. **Texts.** Every new user-visible string is Egyptian MSA (docs/ARABIC-STYLE.md; `scripts/test/arabic-lint.spec.ts`),
   never «Odoo» (`no-odoo-strings.spec.ts`; «mediafish»). New API errors use `SAAS_PLAN_ERRORS`; the web adds
   `errors.<code>` keys for them in its own i18n files (W1 subscription, W2 platform). The plan names are «الباقة الأساسية»
   / «باقة التعلّم» / «باقة المراكز المؤسسة», the pack «مساحة تعلّم إضافية 5 جيجابايت» (a pack = «حزمة»), the grace
   «يستمر التعلّم حتى {{date}}» (never «فترة السماح»: that is the payment grace «مهلة السداد»).
9. **Claims.** No public text says protected video is available before a center is listed for it (docs/LEARNING.md §3).
   **Since 2026-10-23 protected video IS offered** (the console's «الفيديو المحمي» = every learning center; the P2 copy
   approved as written on 2026-10-22; the evidence rows of docs/LEARNING.md §6), so the Learning plan's features carry
   LEARNING_PLAN_VIDEO_FEATURE — the approved P2 lines «فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة
   تكشف من سرّب الفيديو» verbatim (`cms/seed/plans.ts` = 0018's insert, C1 eb90e0ee) — and the owner's «باقتك» / checkout
   cards name it for a plan whose entitlements include `video`. Nothing else about protection (§3's forbidden list).

### API wiring (p10-0)
None: no route, guard, module, env key or answer changes at step 0 (the route inventory and its snapshots are
untouched). The migration's data changes are the «Database» list.

### Deviations from the brief (decided at p10-0)
1. **No backfill of lines** (the brief allowed either): documents of earlier releases have none and read as one plan line —
   a rollback's rows would lack them anyway, so every reader handles it; the migration writes nothing to billing tables.
2. **One `billing_lines` table** for orders and invoice-mode invoices (a mirror reads its order's), not two tables.
3. **`subscription_addons` has no `state` column**: the state is derived (in force = `quantity`; leaving at the renewal
   = `next_quantity` lower; paid ahead = `pending_quantity`); a stored state would drift from the quantities.
4. **The grace grants the Learning plan's entitlements (video too)** and «has the LMS today» = the platform setting on
   migration day (a platform migration cannot read the centers' `lrn_settings`).
5. **`learning.byPlan` default false**: the deploy changes nobody's «التعلّم»; the owner switches it (and it is the
   no-deploy rollback).
6. **A change is refused while the next period is already paid** (`renewal_paid`), keeping proration to one segment.
7. **The trials already running move to the Learning plan** in the migration (decision 5 applied to them).
8. **The order kind `change` and the cancel reason `repriced`** (the brief: «order kinds for a mid-period change»).
9. **No site epoch bump in the migration** (it would break the CMS seed's epoch spec; the release's cms-sync bumps and
   purges).
10. **The Learning plan's public features carry the protected-video line** (the approved P2 wording) — step 0 held it
    back until a center was listed for protected video; that happened on 2026-10-23 (every learning center), so C1
    added it to `cms/seed/plans.ts` and 0018's insert before the release (integration, «Phase 10 — integration»).

### Gates (p10-0, 2026-10-23) — G0
Code HEAD 3a538c94 (the docs commit after it changes no code). Ports 3480 (API) and 3580 (the previous release in the
rollback rehearsal). DBs `ecms_platform_10z` + `ecms_t_10z_{a4,a3,a1,authz,wa,ops}` (the vitest DBs),
`ecms_platform_10z_prod` + `ecms_t_10zp_{founder,trialc,payer,ordering,canceller}` (the production-state rehearsal), the
specs' own throw-away ones — all dropped at the end.
- **Shared builds; everything typechecks:** `@ecms/shared` build; `apps/api` (specs included); `apps/api/tsconfig.site.json`;
  `apps/web` app (`ngc -p tsconfig.app.json --noEmit`) and site (`tsconfig.site.json`); `e2e`. (`apps/web/tsconfig.spec.json`:
  20 errors, the known class — sse, subscription-view, attendance-sheet, website-models, wa-send, lrn-embed-model — none in
  a file Phase 10 touched.) `npx drizzle-kit generate`: «No schema changes» for platform and tenant.
- **Vitest, full, own DBs** (`--maxWorkers=4`, CADDY_BIN, `GIT_CONFIG_*` safe.directory): **626 files passed, 2 skipped;
  6,617 tests passed, 27 skipped, 0 failed** (798 s); one file reported failed by its `afterAll` only
  (`center-site/seams.int`: «permission denied to terminate process» dropping its DB under load — 2 / 2 green alone).
  The first run (before the fixes) met 7 failures, all from 0018 or the Basic texts and fixed in 3de9d84f: the platform
  migration specs 0002 / 0005 / 0013 / 0014 compare the schema after `migrateDb`, which now applies 0018 too (its objects
  left out like 0015–0017's; 0002's plan list names the renamed Basic plan and the Learning plan), the CMS seed's «never
  a price» (the standard plan's prices now), `commerce/subscriptions.int`'s public plans (two), the deck's tagline
  (`docs/design/copy/pricing.md`) and the M1.1 mock's old tagline (a listed Phase 10 exception). New specs: shared
  `saas-plans` (28), `test/platform/migration-0018.int` (12). The OFF specs (`learning/gate.int`, `site-off.int`,
  `menu.spec`, `zero-change.int`, the route inventory, the portal suites), `arabic-lint`, `no-odoo-strings`, every billing
  / cart / lifecycle suite — green, unchanged.
- **Migrations, fresh:** `migrate --platform` on an empty `ecms_platform_10z`: version 1792757281233, the CMS seed (plan
  texts): `standard` «الباقة الأساسية» (not highlighted, the Basic tagline, the seeded features), `learning` (highlighted,
  sort 20, 5 GiB, 1,640 / 16,400 with ECMS-LRN-M / -Y), `founding`; the pack (150 / 1,500, ECMS-STG5-M / -Y).
- **Migrations from production's state:** `git archive 398c6d20` (production; its own `npm ci` + build): `migrate
  --platform` on an empty `ecms_platform_10z_prod` (version 1792609940505 = 0016), `provision` of 5 centers, then
  production-like data — Basic prices 1,140 / 11,400 without product codes, a founding center, a trial, a trial with a
  draft initial order, a monthly payer with a paid invoice + payment + op + event, a cancelling yearly payer, `learning` =
  allCenters, billing mode cart. This branch's `migrate --all`: `platform migrated (version 1792757281233)`, 5 centers
  (Phase 9b's tenant 0019), `0 failed`; **every existing row identical** (md5 per table: billing_orders, billing_invoices,
  billing_payments, billing_ops, billing_events, plan_prices 1–2, tenants but the migrator's own columns, cms_pages,
  platform_settings); counts: plans 2 → 3, plan_prices 2 → 4, subscription_events 5 → 8, the four new tables (+ Phase 9b's
  learning_workers); the trial on `learning`, the payers' grace = their period ends, the trial paying a draft order kept on
  `standard`, the founding center untouched. A second `migrate --all`: nothing applied; 0018's SQL twice more by hand:
  `pg_dump --schema-only` identical and the data (plans, prices, add-ons, subscriptions, events, site_state) md5 identical.
- **The rollback rehearsal:** 398c6d20's `dist/main.js` (port 3580) on that database after Phase 10 rows were written (a
  pack on the cancelling payer, a pending Learning plan on the monthly payer, an awaiting-payment `change` order with a
  prorated line, `byPlan: true` in the setting, billing enabled): `/api/public/saas-plans` 200 (Basic 1,140 / 11,400,
  Learning 1,640 / 16,400), each center's `/api/boot`, `/api/auth/me` (the owner's login), `/api/subscription` and
  `/api/subscription/billing` 200 (the moved trial shows the Learning plan's prices), the console's
  `/api/platform/subscriptions/:id` 200 (the plan names), engine searches of `saas-order` / `saas-plan` 200; nothing
  logged at error.

### Ports, databases and the groups (Phase 10)
Ports checked free on 2026-10-23 (`ss -ltn`: 3470–3700, 4470–4700, 8010–8060 all free). Each group uses its own
throw-away databases: its platform DB below (create it, `migrate --platform` with its branch), tenant test DBs
`ecms_t_10<x>_{a4,a3,a1,authz,wa,ops}` (`scripts/dev-tenant-db.sh 10<x>_<n>`) for
`ECMS_{DOMAIN,IMPORT,ENGINE,AUTHZ,REMINDERS,OPS}_TEST_DB`, the specs' own `ecms_platform_*` / `ecms_t_*` — dropped when
done, never another agent's. Branch from `p10-0` (until it is on int).
| Group | WPs | Worktree / branch | API | web | fake Odoo | ecms-site | Platform DB |
|---|---|---|---|---|---|---|---|
| (lead) | step 0 | `~/ecms-wt/s-p10-0` `p10-0` | 3480 | 4480 | 3580 | 3680 | `ecms_platform_10z` |
| **B1** | billing core | `s-p10-b1` `p10-b1` | 3481 | 4481 | 3581 | 3681 | `ecms_platform_10b1` |
| **B2** | entitlements + limits + storage | `s-p10-b2` `p10-b2` | 3482 | 4482 | 3582 | 3682 | `ecms_platform_10b2` |
| **W1** | owner UI | `s-p10-w1` `p10-w1` | 3483 | 4483 | 3583 | 3683 | `ecms_platform_10w1` |
| **W2** | console + metrics | `s-p10-w2` `p10-w2` | 3484 | 4484 | 3584 | 3684 | `ecms_platform_10w2` |
| **C1** | copy | `s-p10-c1` `p10-c1` | 3485 | 4485 | 3585 | 3685 | `ecms_platform_10c1` |
| **T1** | fake + e2e | `s-p10-t1` `p10-t1` | 3486 | 4486 | 3586 | 3686 | `ecms_platform_10t1` |
| **O1** | mediafish addons | Odoo repo, branch `ecms-lines` | — | — | — | — | a throw-away Odoo DB on port **8041** (never `finance199` / 8018) |
| integration | p10-int + R | `s-p10-int` `p10-int` | 3489 | 4489 | 3589 | 3689 | `ecms_platform_10i` |

### Phase 10 work-package ownership (exclusive; everything else read-only)
The table of `docs/PHASE10-PLANS-PLAN.md` §4 is THE ownership table (B1, B2, W1, W2, C1, O1, T1, R; the lead's row).
**Authorized shared hunks:** B1 — SAAS_INVOICE_KINDS + `change`, SAAS_ORDER_CANCEL_REASONS + `repriced`,
SUBSCRIPTION_OVERRIDES + `learning-grace`, SAAS_READINESS_KEYS + SAAS_READINESS_KEYS_P10, SAAS_CHECKOUT_BLOCKS / the
error-code lists for its new refusals, SUBSCRIPTION_EVENT_KINDS for new event kinds, the `$type`s of
`billing_orders.kind` / `billing_invoices.kind` / `billing_orders.cancel_reason` in `platform.schema.ts`, the registry's
`SAAS_INVOICE_KIND_OPTIONS` / `SAAS_ORDER_CANCEL_REASON_OPTIONS` labels; W2 — `registry/index.ts` (register
`saasAddonModel`, `saasAddonPriceModel`), `registry/platform.ts` (the plan model's `entitlements` field, the subscription
model's `learningGraceUntil`), `platform-perms.ts` (`saas-addon`, `saas-addon-price` like `saas-plan*`); B2 — the doc
comment of `learning/errors.ts` `learn_quota_exceeded` (its details). Each merges its hunks with the files that need
them, never alone.

### Briefs (each group's prompt needs, besides «read docs/CONTRACTS.md "Phase 10 — step 0" and docs/PHASE10-PLANS-PLAN.md fully»)
- **All groups:** the toolchain at the top of this file; branch from `p10-0`; never edit a p10-0 file outside your hunks
  (list them in your report; changes go to the lead with the diff); **byPlan off = Phase 9 byte for byte** (gate.int,
  site-off.int, menu.spec, zero-change.int, the route inventory regenerated only by its owner's merge); Egyptian MSA
  (arabic-lint); never "Odoo" in visible text («mediafish»; no-odoo-strings); money is piastre-exact (`toPiastres`); axe
  0 serious / critical at 390 and 1440, AR and EN; commits end with the Co-Authored-By line; never merge into int, never
  push, never stash, never pkill (`fuser -k`); drop your DBs; never touch another agent's worktree (`p9b-int` included).
- **B1 (billing core)** — read the plan §3.5–§3.7, §«Rules» 2–5 and 7, ODOO-ECMS-API v1.4 §24 fully, BILLING.md §10,
  CART-PAYMENTS-PLAN.md. Implement: lines in the order issuer / invoice issuer (`billing_lines`), create_order v1.4 when
  `get_config.cart.lines`, the per-product check at payment, applyPaid for every kind (`change` without extension; the
  pending plan / packs for a period starting later), the rollover tick + the entitlement-edge site refresh + the grace
  reminders (with C1's texts), renewals with lines and another plan's price, the owner routes (`change/quote`,
  `change`, `renewal`, create with `planCode` / `addons`), the `repriced` sweep, `centerView().planState` and the
  billing view's plans / addons / linesSupported, the console's planState + `learning-grace` + set-plan at the renewal
  for another plan, the trial plan in createSubscription / signup / set-founding, the plan / price / add-on hooks
  (protected codes, entitlements, own unique product codes), public plans with entitlements + add-ons, readiness's three
  items, `bumpTenantLimits` after every subscription change. Specs: the plan's §5 B1 money list; the existing billing /
  cart / lifecycle suites green (they must: single-line documents behave as before).
- **B2 (entitlements + limits + storage)** — read the plan §3.2–§3.4, §«Rules» 1 and 6, PHASE9-LMS-PLAN §2.4–§2.5, §11.4,
  LEARNING.md. Implement: the resolver's one query (entitlements, pending, grace, add-ons) and its cache; learningAvailability
  with entitlements; EVERY reader of the plan's §4 B2 row; the worker / jobs' video lists by entitlement in SQL; the
  storage accounting (§«Rules» 6), the reservation bound, the probe's re-reservation, the 409's `upsell` / `owner`. Specs:
  every reader with byPlan off identical to Phase 9 (the OFF specs), on by plan; the grace edges; the accounting table row
  by row; a 60-min video's completion ≤ its reservation; a pack bought → the limit +5 GiB within the cache's bump.
- **W1 (owner UI)** — read the plan §3.6 flows 1–10, the DTOs (`SaasCenterPlanState`, `SaasCheckoutPlanOption`,
  `SaasChangeQuote`, `SAAS_CHANGE_BLOCKS`, `SaasRenewalChoiceRequest`), DESIGN.md, ARABIC-STYLE.md. Build on mocks of
  B1's answers, then B1's branch. `renewal_paid` is explained with its date («يمكنك الترقية أو إضافة مساحة بدءًا من
  {{date}}», `planState.pendingPlan.from` / the addons' `pendingFrom`) — the owner's answer, never a bare refusal. The quote is shown with its lines and dates before «تأكيد»; a 409
  `change_quote_changed` re-shows the new quote; the over-limit warning before a renewal choice; the upsell on the
  learning pages for the owner and «اطلب من مالك المركز» for others. e2e: AR + EN, 390 + 1440.
- **W2 (console)** — read the plan §3.6 flow 12, the console's plans / centers / limits / billing pages. Register the
  add-on models (authorized hunk) in the same merge as B1's hooks (rebase on B1); the entitlements editor; «الإضافات»; the
  subscription panel's plan state + `learning-grace`; create-center Basic / Learning / founding; the `addon` source in
  «الحدود»; lines in order / invoice details; readiness labels; «حسب الباقة» in the learning settings with
  `learning-availability.ts` by plan, and the «الفيديو المحمي» / «معالجة الفيديو» section's wording (`learning-video.ts`,
  int 21708924: with byPlan on, «جميع مراكز التعلّم» means every center whose plan includes protected video; the section
  already keeps stored fields it does not know — `{...v, …}` in its save — so `byPlan` survives its saves); MRR with packs
  (`commerce/metrics/**`).
- **C1 (copy)** — read the plan §3.8, D16, LEARNING.md §3 (claims), ARABIC-STYLE.md, docs/design/copy/pricing.md. Every
  «باقة واحدة / لا إضافات مدفوعة / سعر واحد» claim, the pricing page's two cards + the pack line + the FAQ, the help
  articles, the notification texts (key names agreed with B1), LEARNING.md's storage chapter; propose plan-text changes
  to the lead (the migration's literals). Run `cms-sync --dry-run` locally and list what the release's `--apply` will
  change.
- **O1 (mediafish)** — read ODOO-ECMS-API v1.4 §24 fully and §16–§23; the addons' `doc/API.md`. In
  `/mnt/D/Dev27/odoo19/mediafish/mediafish_ecms_app` branch `ecms-lines` from `19.0` (commits only, NEVER push; the
  repo holds the developer's own work: touch only the two addons), a throw-away Odoo DB on 8041 (`scripts/dev/odoo-ecms.sh`
  pattern). Implement §24.9; versions 19.0.1.5.0 / 19.0.1.2.0 with their upgrade steps; tests: v1.3 requests unchanged,
  the lines' validation messages, the natural key with lines, Σ checks, the booking with N lines and VAT per line, the
  invoice object's lines, a real `-u` on a DB holding v1.3 orders. Report the owner's install commands.
- **T1 (fake + e2e)** — read ODOO-ECMS-API §24.8, §22.5, §23.7, BILLING.md §10.7. The fake first (B1 waits on it): lines,
  `/__env {lines, linesDrift}`, the per-line split, `GET /__orders` lines; then, on p10-int after W1 / W2, the flows of
  the plan §4 T1 row in Chromium + WebKit.
- **R (review)** — read everything above; money (proration, lines, idempotency, applyPaid of every kind, pending
  rollover, races), entitlements (every reader, fail closed, the kill switch, the grace), the claims and copy audit.

## Phase 10 — integration (`p10-int`, from p10-0 926b7e49 = step 0 + the owner's answers + int 21708924; worktree `~/ecms-wt/s-p10-int`)

**Merges** (`--no-ff`, in order): p10-b1 c04b160d → 258c7ee2 (it carries p10-t1 2b3316bd — the fake mediafish v1.4 and
the cross-group flows — and p10-b2 2fdc27ac; their lead-diffs 9fb9e683 `SaasOrderAdminDto.lines / planCode`, 5fd7d374
NOTIF_KINDS ×4, c4aeef51 the saas-plans spec, ae014a6a W2's override icon, 2fdc27ac B2's hunks — all taken) · p10-w2
b031570e → 7b6e2193 (its lead-diff b031570e taken) · p10-w1 cb607f38 → c4f89f8a (lead-diff b0a5380c `TID.subscription.plans`)
· p10-c1 a42ca046 → 1d995837 (lead-diffs 7a231082, eb90e0ee, 11683628). p10-t1 2b3316bd is an ancestor of B1's merge
(`git merge p10-t1`: «Already up to date»), not merged again.

**Conflicts and how they were resolved** (git merged every file; the three below met in meaning):
- `admin/centers/subscription-view.ts` (B1 ae014a6a × W2): both added `learning-grace` to the icons → a duplicate key;
  W2's `book-open-check` kept (W2 owns the file).
- `packages/shared/test/saas-plans.spec.ts` (B1 c4aeef51 × W2 b031570e): both flips kept — the narrow lists widened by B1,
  the add-on models served by W2.
- `admin/billing` (W2 × B1): W2's stand-in labels for the kind `change` and the cancel reason `repriced` («until B1's labels
  land») dropped — the registry's SAAS_INVOICE_KIND_OPTIONS / SAAS_ORDER_CANCEL_REASON_OPTIONS (B1) carry them; the spec
  asserts each once.
- C1 × B1: C1's notification texts use B1's NOTIF_KINDS names and params as they are (plan_upgraded {plan}, addons_added
  {quantity}, learning_grace_ending {date}, downgrade_scheduled {date}); C1's 0018 literal (the Learning plan's P2 line,
  unreleased) re-verified: `migration-0018.int` 12/12, `drizzle-kit generate` «No schema changes» (platform and tenant).

**Lead commits:** a 79bb986d (`ensurePrices` of the legacy billing / cart e2e looks for the Basic plan's own prices);
b f36708de (T1's flows on W1's real test ids; on p10-int B1 and W1 are required — no API stand-in path; flow I read the
console detail's `subscription`); c c49cd72a (W1's owner flows on the REAL API — e2e/helpers/plans-world.ts builds every
center the way production gets there; the Playwright stand-in `subscription-plans-mock.ts` REMOVED: no flow needs a
state the API cannot reach — B's moved day is the period one day further (the real 409 change_quote_changed), G's
refusal a full storage (the real 409 learn_quota_exceeded), H the real public plans with instant signup); d 6f3b1ea0
(W2's console spec on the real API, its browser-side stand-ins removed; it stays in the `chromium` project on the
billing stack: the front door's stack.sh stores no mediafish keys and wires no callbacks, so the owners' payments the
spec needs cannot complete there); e 25f4da48 (the video upload start sends `durationSec` from the file's metadata);
f f4c20a2f (`lrnVideoReserveSlackBytes`: every rendition's encoder buffer + 1 MiB on top of the rate bound); g 8e4b96da
(help 16 / 21 + deck in W1's words); h a0ad09df (a zero-total change: B1 keeps `nothing_to_change`, the dialog says «لا
يتبقى من المدة الحالية ما يُحاسب عليه؛ اختر التغيير عند التجديد.» and opens «تغيير الباقة عند التجديد»); i 7451b1e3 (a
center without «التعلّم» that holds learning files gets its storage figures — the owner's page always, the console once
its daily learning snapshot counted files); j c55018a6 (readiness `products_synced` counts the add-on prices); k
e82ad682 (one app-wide `secondary-destructive` rule, W2's three local copies dropped); l 3f5cc565 + this section (D16,
rule 9, deviation 10, PLAN §6 step 7: protected video IS offered and the P2 line allowed; BILLING §10.7 the fake v1.4;
LEARNING §6 the protection evidence rows); m add03dd3 («باقتك» and the checkout's cards name protected video in the
approved P2 words for a plan whose entitlements include it).

**Integration fixes** (each with what met it):
- 1ff3cad8 **lifecycle kicks run detached from the caller's request context.** A kick (remind after a payment, renew
  after a void or a paid change) and its caller go on concurrently after the commit; sharing the AsyncLocalStorage context
  let one join the other's open platform transaction (`runInPlatformTx` reuses the context's `ptx`) and run its later
  statements on a connection the commit had released — «SAVEPOINT can only be used in transaction blocks», and the paid
  reminder's WhatsApp copy was lost (`whatsapp: false`). Met on the production-state rehearsal (the trial's early payment)
  and in the billing e2e stack's Postgres log. The pattern is production's too (kicks since cart payments); Phase 10 adds
  `kicks.renew` after a paid change. Spec `billing-saas/lifecycle/kicks-context.spec.ts` (fails without the fix); after it
  the rehearsal's payment recorded `whatsapp: true` and Postgres logged no savepoint error.
- fb15b9dc **zod in the web app's initial bundle** (1,440 kB raw / 324.9 kB transferred against int's 1,009 / 246.7): W2's
  add-on options in `registry/platform.ts` imported `limits.ts`, whose top-level write schema brought zod with it — the
  limit keys and labels moved to `limit-keys.ts` (no zod; `limits.ts` re-exports them); spec
  `packages/shared/test/registry-imports.spec.ts`: no module the registry imports at run time imports zod.
- ba32026c / 69db0efe **axe `scrollable-region-focusable` (serious)** on the console's subscription timeline and the
  invoice page's payments / events / operations — met only on real data (a paid center's timeline scrolls; W2's
  stand-ins had one or two events): focusable and named like the order page's.
- 94227b2d the legacy billing e2e: with two plans for sale W1's form opens a period change on the invoice's own period
  (the plan may be what changes) — the spec picks the yearly period itself; 1d4eaf8c T1's flows looked for W1 before the
  checkout card rendered (W1's paths were silently skipped) and waited for a side drawer WebKit hides at 390.

**Gates** (ports 3487 / 4487 / 3587 / 3687, the fakes' 23687–23689; DBs `ecms_platform_10i*`, `ecms_t_10i*` and the
specs' own throw-away ones — all dropped at the end):
- **Typechecks:** `@ecms/shared` build; API with specs, API site, web app (`ngc -p tsconfig.app.json`), web site, e2e,
  `apps/transcode` — 0 errors; `packages/client` 4 (int's: the attendance-sheet / sse spec class).
- **Vitest, full, fresh DBs** (`--maxWorkers=2`, CADDY_BIN, never apps/api/.env): **644 files passed, 2 skipped; 6,791 tests passed, 27 skipped, 0 failed** (1,241 s, on the code HEAD fb15b9dc; no file failed, not even in a teardown). The early full run on
  the four merges alone: 641 files passed, 1 failed in its `afterAll` only (`onboarding/onboarding.int`: DROP DATABASE
  «permission denied to terminate process» under load); 6,786 tests passed, 0 failed.
- **OFF invariant** (byPlan off = Phase 9 byte for byte): `learning/gate.int`, `learning/site-off.int`,
  `portal/gate.int`, `core/layout/menu.spec`, `whatsapp/qa/zero-change.int`, route inventory / surfaces,
  `access-decisions`, `no-odoo-strings`, `arabic-lint`, `caddy-learning` — 11 files, 146 passed, 2 skipped (as int).
  `migration-0018.int` 12/12 with C1's literal; `drizzle-kit generate`: «No schema changes» (platform, tenant).
- **e2e** (axe 0 serious / critical where the suites check it; 0 console errors): billing stack (cart, the fake
  mediafish v1.4) — `plans-flows` 11/11 Chromium + 11/11 WebKit (W1's paths taken), `subscription-plans` (W1, real API)
  8/8 Chromium (×2) + 8/8 WebKit, `admin-plans` (W2, real API) 7/7, `subscription-cart` 1/1, `subscription-billing` 1/1
  (invoice mode), `admin-console` 5/5 (+2 door-only skipped), `admin-learning` 5/5 (its first run met the limits
  dialog's save that sent nothing within 15 s — the flake p9b-int recorded; rerun green), `learning-staff` 4/4,
  `learning-video-staff` 5/5 (a real ffmpeg ladder; the browser's upload start now sends `durationSec` — checked in
  Chromium: a 3.5-s MP4 reads 3.5), `e2e/learn-player.config.ts` Chromium 17/17 (portal-learn-video 8, the REAL playback
  API on the fake learning bucket 6, learning-embeds 3); front door (production build, Caddy, ecms-site) —
  `marketing` 8/8 (every sitemap URL incl. /pricing with the production CSP), `admin-console` 7/7, `admin-learning` 5/5.
- **Production `ng build`:** initial **1,013.43 kB raw / 247.29 kB transfer** (int 21708924 = production 5cf60a7b's web:
  1,008.87 / 246.67; +4.6 kB / +0.6 kB: the shell's banner rules, the registry's add-on models, the test ids); no
  warning. Lazy: the owner's subscription page 74.4 → 91.8 kB raw (17.9 → 21.7 kB gz); the change dialog 11.8 kB (4.0
  gz) and the renewal dialog 10.5 kB (3.7 gz) load on their buttons; the console's plans page 16.9 kB, add-on page 14.8
  kB, platform settings 155.1 → 160.7 kB.
- **Guards:** Arabic lint and no-Odoo green (in the OFF set and the full run); the copy deck's lint (`deck-sync`) green
  after help 16 avoided «الاشتراك» alone.

**The migration and rollback rehearsal from PRODUCTION's state** (`git archive 5cf60a7b` = production, its own `npm ci`
+ build; `ecms_platform_10ip` + four centers `ecms_t_10ip_*`):
- 5cf60a7b's `migrate --platform` (journal 18: through 0017, version 1792667425162; the CMS seeded with the showcase
  media), its `cms-sync --apply --include-video-content` (1 created: help/protected-video — production's CMS now), then
  production-like data through 5cf60a7b's own API and the fake mediafish (one v1.4 fake in v1.3 mode for the whole
  rehearsal, as a real mediafish keeps its customers and orders): billing ON in cart mode, «التعلّم» and protected video
  for every center, the Basic prices 1,140 / 11,400 without product codes, four centers provisioned (tenant journal 20:
  through 0019) — a founding center (students, a course), a paying Basic center (locked, its reactivation ordered and paid
  at a Fawry outlet: an order, its mirror invoice, a payment, ops, events; students), a trial, a trial with an open unpaid
  initial order.
- This branch's `migrate --all`: `platform migrated (version 1792757281233)`, `4 center(s) migrated, 0 failed`; platform
  43 → 47 tables (+ addons 1, addon_prices 2, subscription_addons 0, billing_lines 0); tenants 93 tables each, every
  table's count and md5 unchanged; platform: every billing table (orders, invoices, payments, ops, events, calls,
  customers, cursor), the CMS, the settings, plan prices 1–2, subscriptions 1 (founding) and 4 (the trial with an open
  order), subscription events 1–14 and tenants (but the migrator's own columns) md5-identical; the designed changes
  only: Basic renamed «الباقة الأساسية» and un-highlighted, entitlements set (standard none, founding and learning both),
  the Learning plan (highlighted, sort 20, 5 GiB, 8 features with the P2 line) + ECMS-LRN-M/Y 1,640 / 16,400, the pack +
  ECMS-STG5-M/Y 150 / 1,500, the trial moved to `learning` (event `plan_migrated`), the paying Basic center's grace =
  its period's end 2026-11-22 (event `learning_grace`; its row's version / updated_at bumped), the trial with an open
  order kept on `standard`.
- A second `migrate --all`: nothing applied (only the migrator's own tenants columns move); `pg_dump --schema-only`
  identical on all five databases; 0018's SQL once more by hand: schema and data identical.
- **Rollback:** this branch's API wrote Phase 10 rows first — «حسب الباقة» on, the trial paid the Learning plan + 1 pack
  early (a pending plan from 2026-11-06 and a pending pack), the paying Basic center ordered a mid-period upgrade (a
  `change` order of 500.00, one prorated line, a Fawry reference issued, unpaid). Then 5cf60a7b's API on that database:
  `/api/public/saas-plans` (Basic 1,140 / 11,400, Learning 1,640 / 16,400), every center's `/api/boot` (anonymous and
  signed in), `/api/auth/login`, `/api/auth/me`, `/api/subscription`, `/api/subscription/billing` (the payer's open
  `change` order of 500 shown and its `/api/subscription/orders/:ref`), the console's `/api/platform/subscriptions/:id`
  ×4, the engine searches of saas-order / saas-invoice / saas-plan / saas-plan-price / saas-subscription, the readiness
  and the dashboard — every answer 200, nothing logged at error. The `change` order then paid at the kiosk: 5cf60a7b
  booked it, logged «paid invoice not applied to the subscription — no_extension» and raised the ops alert
  `billing_refund_manual` (critical, {why: no_extension, kind: change, 500}) — the plan's §7 path, no crash.

**cms-sync plan** (this branch's `cms-sync --dry-run` on that database after 0018 — production's CMS now, exit 0):
`app content: held`; `video content: published (learning.video lists every center)`; `update home` (homenew subtitle,
homepricing title / subtitle / planCodes, homefaq items), `update features` (hero subtitle; seo), `update pricing` (hero,
included, trial, faq, cta; seo), `update about` (aboutwork body), `update p/whatsapp-messages`, `p/attendance-reception`,
`p/fees-receipts`, `p/center-website` (their FAQ items), `update blog/choosing-a-center-management-system`,
`blog/front-desk-without-queues` (bodies), `update help/subscription-and-payment` (excerpt, bodies, seo), `update
help/learning` (bodies), `update help/protected-video` (bodies), `held help/kiosk-tablet: app not offered`; `totals: 0
create, 0 revive, 13 update, 451 unchanged, 0 skipped, 0 missing, 0 removed-from-seed, 1 held; 0 to archive` — C1's 13 + 1.
**After the merge round** (p10-learn-page; production's CMS rebuilt by 5cf60a7b's own `cms-sync --apply`, its
`learning.video` offered to every center as in production, then 0018 and this branch's dry run): `create
features/learning`, `create p/learning-video`, `create blog/learning-plan`; the same 13 updates (`home` now with the
bento's «التعلّم» tile, `features` with its families card) and `update footer` (8 → 9 links) — `totals: 3 create, 0
revive, 14 update, 450 unchanged, 0 skipped, 0 missing, 0 removed-from-seed, 1 held; 0 to archive` (held:
help/kiosk-tablet).
Plans are not synced (billing data): a database migrated by this release gets the Learning plan's 8 features from 0018.

**Production notes, in order** (the lead, with the owner where marked):
1. **Before (owner, read-only lead):** `/admin/plans` shows the Basic prices 1,140 / 11,400; the lead lists the paying
   Basic centers (an invoiced `standard` subscription with a paid period ending today or later) — 0018 gives each a grace
   until its period's end (production's `learning.allCenters` lists every center). No `change` order can exist yet.
2. **Deploy** (`scripts/deploy.sh`; platform 0018 after Phase 9b's 0017, expand-only with the NOWAIT preamble; no tenant
   migration; no new env key) **with `learning.byPlan` OFF** (the setting's default: nobody loses «التعلّم»). mediafish is
   still v1.3: both plans sell as one-line v1.3 orders, packs and mid-period changes are refused (`lines_unsupported`;
   the owner's page says they are not available yet; readiness `cart_lines` informative ✗). Trials move to the Learning
   plan (but a trial paying a live order); the Basic rename shows at once. Post-deploy: demo in a browser, 0 console
   errors under the production CSP (the memory rule).
3. **The owner's mediafish upgrade** (O1, mediafish_ecms_app `ecms-lines`): backup → a test database first, then
   production: `-u mf_ecms_billing_api,mf_ecms_billing_cart,mf_ecms_billing_otp --stop-after-init`, restart the workers;
   the log says «ECMS orders 19.0.1.2.0: …». Then in the console «اختبار الاتصال» (a ping reads `get_config.cart.lines`).
4. **Readiness** («جاهزية الفوترة»): `product_codes` ✓ and `addon_prices_set` ✓ (required); `cart_lines` ✓ (`10`);
   `cart_api` / `cart_methods` / the rest as today; `products_synced` turns ✓ once the first orders upserted the products
   (ECMS-LRN-M/Y, ECMS-STG5-M/Y and the renamed Basic ECMS-STD-M/Y — it now counts the add-on prices too).
5. **`cms-sync --dry-run` then `--apply`** right AFTER step 3–4 (C1's rule: the new copy — /pricing's FAQ, help 16 / 21 /
   23 — promises mid-period upgrades and packs, which are offered only with mediafish v1.4); keep steps 2–5 in one session:
   between the deploy and the sync /pricing shows the two plan cards (the block reads the plans) under the old one-plan
   copy. Expect exactly the plan above (3 create, 14 update, 1 held). **Before `--apply`:** /admin/plans shows Basic
   1,140 / 11,400, which the blog post /blog/learning-plan states (its dated prices are pinned to 0018's inserts, not
   read from the plans). It bumps the site epoch and purges.
6. **One real check (owner + lead):** the internal test center buys the Learning plan + a pack, then upgrades / adds a
   pack mid-period with small real payments; the accountant checks the invoice lines, the products and the VAT per line.
7. **«حسب الباقة» on (owner, console › الإعدادات › التعلّم):** the confirmation names how many centers lose «التعلّم» —
   expect 0 at first (founding: included; trials: the Learning plan; paying Basic centers: their grace until their period
   ends) — then save. From then the grace reminders run (14 and 3 days before), a Basic center's «التعلّم» stops the day
   after its grace (nothing deleted), and the owner's page shows the grace. Rollback lever: switch it off (no deploy).
8. At the release, fast-forward the Odoo repo's `19.0` to `ecms-lines` (commits only, never push — O1's note).

**Rollback, two gaps (review #12; docs/PHASE10-PLANS-PLAN.md §7):** the previous release (production's 5cf60a7b)
(1) never rolls a pending period over and its issuers refuse a price of another plan (`price.planId !== sub.planId` →
`no_price`): a trial that prepaid Basic, or a renewal paid early with another plan, keeps `plan_id` and is never offered
its renewal — list them BEFORE a code rollback (`pending_from is not null or the price's plan ≠ plan_id`) and set the
plan «now» on the console from each `pending_from`; (2) bills renewals without their packs and never writes
`subscription_addons` — after the re-deploy the packs in force were unbilled for a period paid meanwhile: list them (an
applied `paid` event after the rollback without `details.addons`) and let the owner bill them or leave them to the
renewal. No change on the previous release (no safe one-liner there).

**Review round (R: security + money, read-only on fb15b9dc; fixed on p10-int, 2026-10-23).** Each finding got a spec that
failed on the code first, then its fix:
- **#1 (high)** 09f5ebf8 — one period ahead at most: while `pending_from` is set the issuers refuse any document of a later
  period (`renewal_paid`: SAAS_CHECKOUT_BLOCKS + the owner's checkout / cart, the console's issue, renew() skips it and
  renewalCandidates leaves it out); applyPaid never overwrites a pending plan / packs (`paid` applied: false, why
  renewal_paid, `billing_refund_manual`).
- **#2 / #3 (high / medium)** 3fa9f7db — the original is free only while `uploaded` / `queued` / `processing` and for 30
  days after `ready_at`; a failed video's original counts until the R44 sweep deletes it 7 days later (at once on the
  probe's quota failure); the start reservation's duration floor (the file at 50 Mbit/s). The D14 table has its
  `uploaded` and `failed` rows.
- **#4 (medium)** 6605c667, 7ecb4984 — `period_mismatch` when current_period_end ≠ saasPeriodEnd(start, price.period); the
  console's set-plan «now» refuses another period (`period_at_renewal`). The int and e2e synthetic periods are calendar
  months now (e2e/helpers/period-math.ts; the prorated figures follow the date).
- **#5** 58cd2fe1, **#9** 09e7f196 (the plan / add-on hooks).
- **#6 / #11 (low)** 902a67f1 — `change_order_stale` on the pay routes after a change's Cairo day; applyChange
  `change_stale` / `change_in_force` (recorded, alerted, not applied); the renewal choices a change did not touch are
  kept, the renewal's period follows the new plan or is kept (`renewalPeriodKept`, one line in the change dialog).
- **#7 (low)** 368f2f03 — `entitlement_loss`; a pack kept must be one the target plan holds (`addon_needs_plan`).
- **#8 (low)** c24c1215 — unreadable invoice lines are `lines_malformed` → billing_amount_mismatch (at: lines).
- **#10 (low)** 01e745d7 — step 0b per row (ops alert `lifecycle_failed`), no grace look-back window (the event is the
  done-mark; 0018 unchanged, no rehearsal rerun).
- **#12** 7e5f9c75 — the two rollback gaps above (documented; no change on the previous release).
  Spec worlds that paid an order and then made another for the same center now start after the pending period
  (card-plugin, bd3305d0 PCI card-data). Gates of the round: vitest on fresh DBs (`--maxWorkers=2`) 646 files — 643
  passed, 2 skipped, 1 failed (the PCI world above, then 3 files / 15 passed) — 6,802 tests passed, 27 skipped; the OFF
  set 11 files / 146 passed (Arabic lint, no-Odoo); the typechecks clean (client: its 4 known errors); the production
  build's initial 1,013.43 kB raw / 247.30 kB transfer (from 1,009.01 / 246.66); e2e plans-flows + subscription-plans
  in Chromium and WebKit 38 / 38, admin-plans 7 / 7, learning-video-staff 5 / 5, learn-player 17 / 17 — axe 0 serious /
  critical, 0 console errors. 0018 unchanged: no rehearsal rerun.
- **Production notes from the round:** (a) before the deploy (read-only, each center database): the failed videos that
  still hold their original (`select id, title, failure, src_bytes, updated_at from lrn_media where kind = 'video' and
  status = 'failed' and src_key is not null and deleted_at is null`) and the ready ones kept past 30 days
  (`status = 'ready' and src_key is not null and ready_at < now() - interval '30 days'`, only with
  `lrn_settings.keep_source_days > 30`) — from the deploy they count against the storage, and the first daily R44 sweep
  deletes the failed ones' originals last changed more than 7 days ago (a retry is refused after that): tell the owner
  the list first; (b) a center over its storage after the deploy is refused new uploads only (nothing deleted).

**The merge round (2026-10-23, after the review round):** `--no-ff`, in order — p10-learn-page 3884d92f → b51d2fc3 (the
website's «التعلّم» pages: /features/learning, its home tile, the /features card, the footer link, /p/learning-video,
the post /blog/learning-plan, LEARNING §8.3; git merged LEARNING.md beside this round's §8.2 / §8.4 lines) · ui-polish-3
29104f7f → db843a35 (the portal student tab strip fades only the edge that hides tabs; the console's tab bars are
tablists; the engine list search's dropdown state on its combobox input, `DropdownHost` — every list page; with int's
docs-only commits up to 89c1e7ce, AI_PROGRESS.md taken from int's side). Then 475f43ef: the console subscription
timeline reads every reason the API writes itself in words (EVENT_REASONS + AR / EN; a reminder's kind as its
notification's title; a staff member's override or note as written) — its spec reads every `writeEvent` of
apps/api/src, so a new kind or reason fails until it has its words. Gates of the merged result (no API code beyond the
seed: no full vitest): cms-seed + cms specs 23 files / 292 passed (with CMS_SEED_MEDIA_DIR); web unit specs 161 files /
1,818 passed, 6 skipped; the typechecks clean (client: its 4); the production build's initial 1,013.44 kB raw / 247.30
kB transfer; Arabic lint + no-Odoo 2 files / 6 passed; cms-sync dry run from production's state 3 create / 14 update /
450 unchanged / 1 held (above); e2e in Chromium + WebKit — the list pages (navigation: students, groups, favorites;
read-only-browse; admin-console) 14 passed, 4 skipped (door-only), a search-bar probe (the console's blog / help /
centers, a center's students / groups; AR / EN × 390 / 1280, closed and open) 2 / 2 with 0 serious / critical in 80 axe
runs, portal-learn 14 / 14, plans-flows 22 / 22; admin-plans (Chromium) 7 / 7 — 0 console errors throughout. Seen
meanwhile: admin-console's «plans and prices» test leaves the Basic monthly price at a random figure on a shared stack
(plans-flows then reads 639 for 1,140 — a fresh stack, or plans-flows first); in WebKit a viewport resized right after
the language switch can catch the topbar's visually hidden «العربية» label mid-layout (axe color-contrast), not when
the width is set before the page loads.

**Open (p10-int, 2026-10-23):**
- **R** ran on fb15b9dc: its 12 findings are fixed or documented above (the review round).
- The kicks race (1ff3cad8) is production's too: a paid / reactivated reminder's WhatsApp copy may have been lost since
  cart payments (`subscription_events` kind `reminder_sent` with `details.whatsapp = false` after a payment); the in-app
  notice was always recorded. A read-only look at production's events tells whether any was.
- W2's `admin-plans` stays in the `chromium` project (the billing stack): the front door's `stack.sh` stores no mediafish
  keys and wires no callbacks, so the owners' payments it needs cannot complete there — adding billing-stack's credential
  step to `stack.sh` would let it run at the door too.
- LEARNING §6's WebKit / Firefox player rows cite p9b-int's final round (2026-10-23, the same player code); Chromium ran
  again here.
- From the groups: B2's dedicated quota failure label (the probe's refusal reuses `too_large`); C1's terms §5 clause
  (owner / lawyer); the campaign kit's re-render (old price sticker); new help screenshots.

### Phase 10 — the second review, fix group F2 (entitlements, the «حسب الباقة» switch, learning storage; branch `p10-fix2-f2`)

From production's code (origin/main). What changed for every reader (the rules above are amended by these):
- **Standing** (`@ecms/shared` `saasPlanInStanding`, `SaasPlanStanding`, `SAAS_STANDING_STATES` / `_PAID_STATES`): a
  plan's entitlements, a pending plan's and the packs apply only while the subscription is trialing / active, or
  past_due / read_only / cancelled (re-review #4) WITH a paid period (`current_period_end` set); founding (`free`) always. `centerEntitlements`
  takes `standing` (required); `addonLimitValues(rows, pendingOn, inStanding)`; core/limits reads `paidPeriod`, its SQL
  twin ANDs `STANDING_SQL` (learning/entitlements.int compares TS = SQL over every state); `learnQuotaUpsell` answers
  `upgrade` out of standing. The grace and the setting's lists are unaffected (Rule 1 amended).
- **The switch gives notice** (platform/settings/learning-flip.ts, `SAAS_LEARNING_FLIP_NOTICE_DAYS` 14): the save of
  `learning` grants each center it takes «التعلّم» from only because of `byPlan` (not `ended`, with a subscription)
  `learning_grace_until = max(grace, trial_ends_at for a trial, day + 14)` in the same transaction — a `note`
  `learning_grace_by_plan` {until, before, day} (actor the admin), a `learning.grace.by_plan` console audit per center,
  limits bumped after the commit. The T-14 / T-3 reminders run for a trialing center's grace too; the reminders' plan side
  reads the standing. The console's confirmation counts the same set (learning-availability.ts `lossDomain`) and names
  the first possible end.
- **The owner's planState** (`SaasCenterPlanState.learningByPlan?`): byPlan ON — the grace as stored; OFF — the
  entitlements leave the grace out, `learningGraceUntil` only while it runs (the page: «… حتى {{date}} على الأقل»). The
  console's planState is unchanged (no `learningByPlan`).
- **The console's `learning-grace` override**: at most `SAAS_LEARNING_GRACE_MAX_DAYS` (92) ahead — 422
  `learning_grace_too_far` {max} (SAAS_PLAN_ERRORS).
- **Storage accounting** (Rule 6 amended; `lrnCountedBytes` = `COUNTED_STORED_SQL` row for row, 24-hour days in both):
  the original is free while `processing`, while `uploaded` / `queued` up to `LRN_SOURCE_WAIT_FREE_DAYS` (7) after
  created_at, and while `ready` within 30 days of ready_at OR while its deletion is scheduled within
  `LRN_SOURCE_SCHEDULED_WINDOW_DAYS` (31) of it and not `LRN_SOURCE_DELETE_OVERDUE_DAYS` (2) overdue.
- **The reservation** (`lrnVideoEstimateBytes`, `LRN_LADDER_MEASURED_KBPS`, `LRN_VIDEO_ESTIMATE_SAFETY` 1.5,
  `lrnVideoFit`; the API's `fitVideoReservation` / `retryVideoReservation` / `videoStartEstimate`): min(bound, room) when
  room ≥ the estimate (capped by the bound), else refused — the start, a retry (staff and console: 409
  `learn_quota_exceeded` with the upsell; the console's carries the center's upsell, `owner: false`) and the probe. Every
  path to `failed` sets `reserved_bytes = 0`. The completion counts the real size; an overshoot raises the ops alert
  `learning_storage_overshoot` (OPS_ALERT_KINDS, with its console words).
- **`storage_full`** (`LRN_MEDIA_FAILURES` + its label; tenant migration **0020_learning_storage_full**, expand-only:
  `lrn_media_failure_chk` widened, NOWAIT preamble, idempotent; the worker's mirror list): the probe's quota refusal
  (422 reject `storage_full`) — the original kept 7 days, the probed duration stored for the retry.
- **The daily upkeep** (`LRN_VIDEO_UPKEEP_STEP`, a retention step): `learning_video_stuck` {total, since, newest} for
  sources never probed 7 days after their upload — only where protected video is on, only when they grew since the last
  alert (re-review #5); a ready video's older attempts purged again for 14 days.
- **Re-review follow-ups (after the deploy of 21333b09):** #1 the switch also extends a running grace that ends before
  the notice's last day (the target: available before without its grace, available after read without `byPlan`, after
  that by its grace at most, the grace < day + 14 — `learningOnSql(…, {grace: false})`; a save that changes nothing by
  plan extends nothing); #2 `learning_grace_ending` carries `when` (bilingual: «عند التجديد», or «عند الاشتراك» without a
  paid period; mediafish ignores the extra param), the owner's `graceAtLeastTrial`, the storage hint names when an
  original counts; #3 taking a center off the list while «حسب الباقة» and «جميع المراكز» are on asks with
  `confirmCloseSomeByPlan` (the notice, not «فورًا»); #4 `cancelled` with a paid period is in standing
  (SAAS_STANDING_PAID_STATES, TS + STANDING_SQL).
- **The web upsell**: `StorageUpsell` + `upgradeStorage` (`?change=upgrade-storage`: the upgrade dialog with one more pack,
  `changeDraftOf(…, {morePacks})`); out of standing → `checkout`; a trial's toast / meter carry `learning.storage.trialPacksLater`.
- **Help texts that state a changed rule** (owned elsewhere this week, not edited here): see the F2 report.

## Phase 10 — review 2, F1 (`p10-fix2-f1`: money and billing security; from origin/main 2061e864 = production; worktree `~/ecms-wt/s-p10-fix2-f1`)

The second review's ECMS money and billing-security findings (proofs: `s-p10-rev2` `_rev2_money/`, `_rev2_sec/` P3 / P4)
and the mediafish review's ECMS side. Each has a spec that failed on production's code first —
`apps/api/test/billing-saas/plans/plans-review2.int.spec.ts` (19, the fake mediafish v1.4 in cart mode),
`apps/api/test/billing-saas/pci/no-store.spec.ts` (3), and web units in `subscription/plans.view.spec.ts` /
`admin/centers/subscription-view.spec.ts`. No migration. A parallel group F2 (entitlements + learning storage) shares
`subscriptions.service.ts`: F1's hunks there are `applyPaid` (one line), `override`, `renewalChoice`, `rolloverDue`
(one guard), `changeMisfit`, the `PaidOutcome` / `OverrideOptions` types, `SUPPORT_TRIAL_MAX_DAYS` and `trialStartOf`.

**Rules (binding from this round):**
1. **The catalog.** An add-on, or the last active price of an add-on for a period, is never archived (nor moved to
   another add-on / period) while any `subscription_addons` row of it has `quantity`, `pending_quantity` or
   `next_quantity` > 0 — `saas-addon` / `saas-addon-price` beforeUpdate (the engine's archive and bulk archive go through
   it): 409 `price_immutable` {field: `active`, why: `addon_held`}. A refused renewal (`renew()` → `refused`: no price,
   an add-on refused, an IssueError…) raises the ops alert **`billing_renewal_refused`** (critical, subject `t:<tenant
   id>`, details {why}) once per subscription and Cairo day, besides the tick's log line.
2. **A paid period document consumes the renewal choice.** applyPaid of an applied initial / renewal / reactivation /
   manual sets `next_price_id = null` (whatever plan it paid), as `setPeriodPacks` clears the packs' `next_quantity`.
3. **The owner's defaults.** The renewal dialog's draft = `nextPlan ?? pendingPlan ?? plan`; the checkout's `preferred`
   = the signup's plan only while `current_period_end` is null (never a paid period), else the renewal's plan (the next
   price's, else the price in force's, else the pending plan), else the plan in force.
4. **Overrides vs a period paid ahead.** `override()` rolls a due pending period over first (non-free). set-founding
   (true) and set-plan «now» (to founding, or a billable plan on an invoiced subscription) are refused while
   `pending_from` is set: 409 `subscription_override_invalid` {why: `renewal_paid`} (the console explains it); set-plan
   «at the renewal» still works. A «now» move (set-founding either way, set-plan «now») takes every pack the plan put in
   force cannot hold (`planAllowsAddon`: the entitlement; founding is not billable) to quantity 0 / next null / pending
   null and names them on the event (`details.packsRemoved`: code → the quantity in force; a refund is by hand); the
   free / trial patches clear `pending_plan_id` / `pending_from`. The tick's rollover skips `billing_mode = 'free'`
   (SQL and `rolloverDue`). The console's issue (cart `issueOrder`, invoice mode `issue`) refuses a period whose end is
   on or after `pending_from` (overlapping or following the pending one): 409 `checkout_blocked` {blockedBy:
   `renewal_paid`}.
5. **Undoing a downgrade at the renewal.** renewalChoice: a pack whose `next_quantity` is 0 while the renewal's base plan
   cannot hold it (forced by the earlier plan choice) renews the packs held again (`pending ?? quantity`, stored as
   `next_quantity` null) when the plan chosen now holds it and the request does not name it.
6. **Live change orders.** The overrides' voids (`ALL`: founding, a plan / price change «now»), a forced lock / end
   (`lock`) and a forced cancellation (`admin`), the lifecycle's lock / end / cancellation (afterMove) and the hourly void
   sweep include `change` orders. applyChange's `changeMisfit` answers `change_not_active` when the subscription is not
   `active` (PaidOutcome `not_applied`, the sink's `billing_refund_manual`; a free subscription is `free_plan` before it).
7. **Late payments.** «تطبيق دفعة متأخرة» reads the order from mediafish now (`get_order`, outside the transaction; 503
   `billing_unavailable` when it cannot) and refuses (409 `order_state_conflict` {why: `amount_mismatch`, lines?}) unless
   its invoice is EGP, totals `expected_gross` and passes the per-product check (`invoiceLinesMismatch`, shared with the
   pull).
8. **Console issue kinds.** Every console period (initial, reactivation, manual; both modes) bills the renewal's plan
   (`consoleIssueChoice`: the next price's plan, else the price in force's, else the pending plan, else the plan in
   force) at its active price for the period (else `price_not_set`), and — cart mode — the packs held for the renewal
   (`saasRenewalAddonQuantities`) that plan allows; a pack without an active price for the period is refused by the
   issuer (`no_price`), never dropped.
9. **Non-public add-ons.** Never sold by code to an owner: computeQuote (an increase over the packs in force), the
   checkout's `selection()` and renewalChoice (an increase over the packs held: `pending ?? quantity`) answer 404
   `addon_not_found`; the issuer's owner path (`actor` `owner:*`) passes the packs held to `periodLines({held})`, which
   refuses more (`addon_refused` `addon_not_found`). The lifecycle's renewal and the console keep renewing what is held.
10. **No-store.** `CART_PATH_RE` takes `change` (and `change/quote`); `cartNoStore` sets `Cache-Control: no-store` +
    `Pragma: no-cache` on every `/api/subscription*` answer (`SUBSCRIPTION_PATH_RE`: the view, billing, renewal, cancel…).
11. **Support's trial extensions.** The console controller passes `trialCap` for a member without a TOTP role
    (TOTP_REQUIRED_ROLES: owner, accounting): extend-trial then extends a RUNNING trial only (`trialing`, its end after
    today) and only while the new end ≤ the trial's start + `SUPPORT_TRIAL_MAX_DAYS` (44 = 14 + 30; the start =
    `trial_started` or the override that started a trial, else the row's creation day; a revival is not a new start) —
    else 409 {why: `trial_cap`}. Audited as before (`details.trialCap` on the event and platform_audit).
12. **Invoices without lines.** An order whose create_order went out with `lines[]` (its op's params) and whose paid
    invoice comes back without `lines` is never applied: `billing_amount_mismatch` {at: `lines`, missing: true}.
13. **mediafish's side.** (a) EGP: a live order's paid answer whose order or invoice currency ≠ `EGP` → mismatch `at:
    currency` (never applied); a draft's create answer in another currency → marked mismatch (never payable); readiness
    **`currency_egp`** (required, after `billing_addon`; the detail names the currency). (b) The create answer's echoed
    `order.lines` (per product: quantity × unit price) must equal ECMS's (stored, else the legacy line); a drift — or no
    lines for an order sent with lines — marks the order `mismatch` (never payable: `order_not_payable`) and alerts
    `billing_amount_mismatch` {at: `create`, lines}. (c) `OdooService.maxLines()` = min(`get_config.cart.max_lines`, 10):
    the checkout refuses more lines (409 `lines_unsupported`), a quote is `addon_max`, the issuer refuses (`addon_refused`
    `addon_max`) and ensureCreateOp a new create (IssueError `lines_unsupported`).

**Shared / web / fake.** `SAAS_READINESS_KEYS` + `currency_egp` (after `billing_addon`); the API's `OPS_ALERT_KINDS` and
the dashboard's `KNOWN_ALERT_KINDS` + `billing_renewal_refused`; the console's `OVERRIDE_REFUSALS` + `renewal_paid`,
`trial_cap`, and the timeline's line for `packsRemoved` (`packsRemovedOf`); i18n (platform AR / EN): the readiness item,
the alert kind, the two refusals, `subscription.detail.packsRemoved`; `billing.errors.blocked.renewal_paid` now says
«تتداخل معها أو تليها». The fake mediafish (`apps/api/test/fakes/fake-odoo-server.ts`, its spec
`fake-odoo-cart.spec.ts`): `/__env {currency, linesEchoDrift}`, and the mediafish fix branch `ecms-p10-fix2` mirrored —
cart 19.0.1.2.1: a v1.3 `create_order` repeat compares its one line `[(product_code, 1, price_gross)]` with the order's
lines (another product / a several-line order → 409 `order_ref_conflict`; a single-line order with the same line →
`created: false`; a v1.3 fake, `lines: false`, never compared); api 19.0.1.5.1: a company not in EGP is not configured
(`upsert_product` / `create_invoice` / `create_order` → 503 `environment_not_configured`) and `get_config.cart.available`
is false — ECMS then shows `currency_egp` ✗ AND `cart_api` ✗ (both required in cart mode), the cart-mode ping is not
ready and the checkout is not offered (`billing_not_ready`); ECMS's own currency checks (rule 13a) stay as the second
line (a reference taken in EGP and paid after the company's currency changed is never applied).

**Gates (2026-10-24):** ports 3471 / 3571 / 4471, DBs `ecms_platform_f1e2e` + `ecms_t_f1e_*` (dropped at the end) and
the specs' own throw-away ones.
- **Typechecks:** `@ecms/shared` build; API with specs (`apps/api/tsconfig.json`), API site, web app (`ngc -p
  tsconfig.app.json`), e2e — 0 errors.
- **Specs first:** the 19 int tests and the web units failed on production's code (2061e864) and pass now; the
  hook test was also run against the original `plans.hooks.ts` (the bulk archive went through: `{affected: 1}`).
- **Vitest, the billing / plans / orders / lifecycle / commerce / fakes folders:** 60 files, 626 tests passed (baseline on
  2061e864: 54 files, 521 tests — the same suites; `faults/transport.int` met one flake once in a parallel run, 47 / 47
  twice alone). Web units (plans.view, the console's subscription view, billing view, dashboard, alerts) and the shared
  specs green; Arabic lint + no-Odoo 6 / 6; `fakes/*` 4 files / 83 tests.
- **Full vitest** (`--maxWorkers=3`, CADDY_BIN): 649 files — 631 passed, 2 skipped, 16 failed; 6,837 tests passed,
  27 skipped, 15 failed. The known local ones (users-settings 1, notifications recipients 2 / stream 2, owner-sessions 8:
  local tenant test DBs behind migrations); `admin/alerts/ops-alert-format.spec` 1 — the new alert's `subscriptionId`
  detail had no label: fixed (7caf45d0, the alert carries `why` only; 26 / 26 after); 11 files under load (10 a 10 s
  hook timeout creating / dropping their DB, `portal/auth/limits` a timing equality) — 11 / 11 files, 83 tests alone.
- **e2e, Chromium** (`e2e/helpers/billing-stack.sh`, the fake mediafish v1.4): `subscription-billing` 1 / 1 (invoice
  mode); `plans-flows` 11 / 11 and `subscription-plans` 8 / 8 (cart mode; the first run of subscription-plans met one
  axe `label-content-name-mismatch` on the invoices list's PDF link — unchanged code — and passed 8 / 8 on the rerun).
  A fresh worktree's `ng serve` needs `scripts/sync-taiga-icons.mjs` first (the web's prestart), else the icons 404.
- **Production `ng build`:** initial 1.01 MB raw / 247.34 kB transfer (p10-int: 1,013.44 kB / 247.30 kB).

**For the integrator:** F2 shares `subscriptions.service.ts` (the hunks named above; the file header's comment gained
one bullet) and possibly `lifecycle.service.ts` (one SQL line here: the rollover skips free subscriptions). No migration;
the readiness list and the ops-alert kinds grew by one each (labels in both languages).

**The re-review round (2026-10-24; on 212e76c5; each finding a spec that failed there first — 6 more tests in
`plans-review2.int.spec.ts`, 25 in all, + the web units):**
- **N1** (rule 5 through the UI): the owner's renewal dialog always names the pack, so its 0 was an explicit 0 —
  `renewalDraftForPlan()` (web plans.view.ts): back from a plan that cannot hold the packs to one that can, a draft of 0
  packs proposes the packs held (`pending ?? quantity`, within the max; read from `planState.addons`, no API change);
  the console's set-plan «at the renewal» back to such a plan sets a forced 0 to null (`details.packsRenewedAgain`), an
  owner's own 0 on a plan holding the pack stays.
- **N3** (rule 1's alert): `not_test_tenant` is a renew() skip (no alert); `details_required` alerts once per
  subscription as a warning (never while another alert of the center is open, never again once acknowledged).
- **N4** (the console's words): `consoleBlock()` answers `price_not_set` for the issuer's `no_price` (both modes); new
  labels `platform.billing.errors.blocked.addon_refused` / `.period_start`; `billingAdminErrorKey` shows a block only
  when the console has its words (CONSOLE_CHECKOUT_BLOCKS), else the generic refusal.
- **N6** (rule 6): a forced past_due / read_only voids a live `change` order too.
- **N7** (from F2): every state move — applyDueEvent's, an override's (force-state, a revived trial, founding),
  applyPaid's (a trial or a lapsed center paying) — calls `afterPlanChange` as an edge: the limits cache dropped and the
  site marked dirty (`reason: learning`), since the center's standing may change with its state.
Gates of the round: billing-saas + commerce + fakes + the web subscription / console billing, centers, alerts,
dashboard specs + Arabic lint / no-Odoo — 77 files, 883 tests passed; typechecks (API with specs, web app, e2e) clean
(the re-reviewer's untracked `apps/api/test/_rerev_f1/` imports web code across the API's rootDir and fails the API
typecheck while it is there — not committed); e2e Chromium `plans-flows` 11 / 11 + `subscription-plans` 8 / 8.

## Q1 — cleanup (`q1-cleanup`, from origin/main e02ff41d = production bf4c6046 + docs; worktree `~/ecms-wt/s-q1`)

Three small fixes, each with a spec that failed on production's code first. **No migration.**
- **The invoices list's PDF link (a11y).** axe-core 4.14's `label-content-name-mismatch` drops a name's parenthesized
  words, so the aria-label «الفاتورة (PDF) INV/…» no longer contained the visible «PDF» (serious: e2e
  `subscription-plans` D failed and the serial suite stopped there — F1 / F2's "passed on the rerun" was this rule). The
  link has no aria-label now: «PDF» + a visually hidden « للفاتورة {{number}}» / " of invoice {{number}}"
  (`subscription.invoice.pdfOf`). Spec: `features/subscription/invoices.list.spec.ts` (axe 4.14's token rule over the
  template, both languages).
- **A device's label in the reader's language.** `@ecms/shared` `device-label.ts`: `DEVICE_BROWSERS`, `DEVICE_SYSTEMS`,
  `DeviceLabelParts`, `deviceLabelParts(label)` (reads «X على Y» / "X on Y", the app's «تطبيق ECMS Pro على Y» / "ECMS Pro
  app on Y", «متصفح» / "Browser", one part alone; any other text → null, shown as stored), `formatDeviceLabel(parts,
  lang)`, `localizeDeviceLabel(label, lang)`. No column, no migration: the stored text (`portal_sessions.device_label` in
  the sign-in's language, `lrn_devices.label` in Arabic) is read back, every row of every release. The writers
  (`portal/auth/device.ts`, `appDeviceLabel`) use `formatDeviceLabel`. The API answers in the request's Accept-Language:
  `GET /api/portal/sessions` (`sessionDtos(…, lang)`), the staff's `/api/portal-admin/sessions`, the learning student
  tab's `devices`, the security page's play sessions (`device.label`), `learn_device_limit`'s `details.devices[].label`.
  The web says it again at render time (a language switch without a reload): `{{ label | deviceLabel }}`
  (`DeviceLabelPipe`, in `I18N_PIPES`) on the portal's «الأجهزة», the student page's «البوابة» sessions and «التعلّم»
  devices (and its release confirmation), «الأمان والمشاهدة»; the player's device-limit list (`localizeDeviceLabel`).
  `deviceIcon` unchanged (the systems' names are the same in both languages; specced both ways). Specs: shared
  `device-label.spec.ts`; API `portal/auth/links-sessions.int` («Q1»), `learning/access-rules.int` (the tab in English),
  `learning/video-play.int` (the 409's devices in English); web `core/i18n/device-label.spec.ts`,
  `portal/devices/portal-devices.store.spec.ts`.
- **Learning storage — the second review's two LOWs.** (a) A retry fits like the upload (`retryVideoReservation`, the
  staff's and the console's): its row counted as `processing` will count it (`fitVideoReservation(…, {asProcessing:
  true})`: the kept original free — an upload older than LRN_SOURCE_WAIT_FREE_DAYS no longer needs room for its original
  AND its renditions), the bound and the estimate sized by `retryHd1080(setting, height)` (1080p only when the probed
  displayed height reaches `LRN_LADDER['1080p'].minSourceHeight`; no height yet: the setting, as at the upload). The
  probe's `storage_full` refusal now keeps `width` / `height` with `duration_ms`. The accounting rule is unchanged: after
  such a retry the original counts again until the worker takes it (the queue's wait). (b) The reservation rule
  (min(bound, room)) stays; `learn_quota_exceeded`'s details gain **`videoReserved`** (`LearnQuotaExceededDetails`,
  optional on the wire: Σ the live reservations of videos `uploading` / `uploaded` / `queued` / `processing`, ≤ `reserved`,
  0 without them); `learnQuotaExceeded(conn, d, o)` takes the center's connection (the caller's transaction). The web:
  `quotaRefusal().videoReserved`, `reservedNote()`; the toast adds «مساحة محجوزة لفيديوهات قيد المعالجة: {{size}}،
  وتُحرَّر عند اكتمالها.» / "Space reserved for videos being processed: {{size}}. It is released when they finish."
  (`learning.storage.reservedForVideos`). Specs: `learning/review2-storage.int` «Q1» (4 tests: an old upload's retry, the
  console's retry, a 720p source after a probe and after `storage_full`, `videoReserved` with and without videos),
  `learning/storage-accounting.int` (the exact details + `videoReserved: 0`), web `features/learning/lrn-quota.spec.ts`.
- Docs: LEARNING.md §8.2 / §8.4, OPS.md §16.7 / §16.8, PORTAL.md PT3.
- **Gates (2026-10-24):** typechecks shared, API with specs, web app, e2e clean (web `tsconfig.spec.json`: 10 errors in 5
  untouched files, as on origin/main); full vitest (`--maxWorkers=3`) 657 files — 650 passed, 2 skipped, 5 failed: the
  known local ones only (users-settings 1, notifications recipients 2 / stream 2, owner-sessions 8, desktop-manifest 1);
  6,819 tests passed. e2e Chromium on `e2e/helpers/billing-stack.sh up --cart` (ports 3475 / 3575 / 4475, platform DB
  `ecms_platform_q1e2e`, dropped after): `subscription-plans` 9 / 9 (D included), `portal` 9 / 9, `portal-admin` 8 / 9
  (B3, the site header's portal link, needs the front door's site renderer — not on `ng serve`), `portal-learn-video-api`
  6 / 6 (the fake learning bucket; test 5 the device limit). Production `ng build`: initial 1.01 MB / 247.33 kB.

## Sales — the new-trial alert and activation tracking (`sales-activation`, from origin/main bda24a9c; worktree `~/ecms-wt/s-sales`)

Two owner decisions (2026-10-24), one release. Ports 3478 / 4478; throw-away DBs only (`ecms_platform_t_*`,
`ecms_platform_m0019_*`, `ecms_t_act*`, dropped by the specs). mediafish: branch `ecms-sales-alert` (worktree
`/home/mohamed/odoo-wt/mf-sales-alert`), module `mf_ecms_billing_otp` **19.0.1.6.0**. Owner runbook: docs/OPS.md §17.

### Shared (`@ecms/shared`)
- **`sales.ts`** (new): `SALES_NEW_TRIAL_TEMPLATE` = `sales_new_trial`, `SALES_NEW_TRIAL_PARAMS` (`center`,
  `owner_name`, `owner_phone`, `governorate`, `plan`, `source`), `SALES_ALERT_DEFAULT_PHONE` (`+201125353363`),
  `SALES_PHONE_RE` / `isSalesPhone()` (E.164; an Egyptian number must be a mobile 010/011/012/015);
  `ACTIVATION_WINDOW_HOURS` = 72, `TenantActivityMetrics` {students, groups, sessionsTaken, attendanceMarks, payments},
  `TENANT_ACTIVITY_METRICS`, `TENANT_ACTIVATION_STATES` (`activated` = first attendance ≤ created_at + 72 h, `late`,
  `waiting` = none yet inside the window, `inactive` = none and the window over), `activationState(createdAt,
  firstAttendanceAt, now)`, `TENANT_ACTIVATION_LABELS` («بدأ العمل خلال 3 أيام» / «بدأ العمل بعد 3 أيام» / «في أيامه
  الأولى» / «لم يبدأ العمل بعد»), `TenantActivityDto`, `PlatformActivationSummary`.
- **Platform setting `sales`** (`platform-settings.ts` `SalesSettingsSchema`; no migration — a missing row reads as the
  default): `{ trialAlert: { enabled: boolean, phone: string | null } }`, default `{ enabled: false, phone:
  '+201125353363' }`; the phone `isSalesPhone` (message `sales_phone`), switching on needs one (`sales_phone_required`,
  path `trialAlert.phone`). Owner only (settings:platform) through GET|PUT `API.platform.settings('sales')`.
- `API.platform.tenantActivity(id)` = GET `/api/platform/tenants/:id/activity` (`tenant:read`) → `TenantActivityDto`
  (404 `tenant_not_found`). `PlatformDashboardDto.activation?: PlatformActivationSummary | null` (null without
  `tenant:read`; optional on the wire).
- Registry `tenant`, right after `nameAr` (a phone's card shows the first two list columns: the slug and the badge):
  computed `activation` (selection `TENANT_ACTIVATION_OPTIONS`, coloured ok / info / muted / warn — a status signal,
  `registry-colors.spec.ts` lists it —, `activationState` in SQL; filter, group-by, list, export) and `activity` (char,
  list: «students · groups · sessionsTaken» from `tenant_activity`; both null before the first read); filters
  `activated` and `not_started` (= `inactive`). `TID.admin.salesAlert*`, `activityPanel`, `activityRow(key)`,
  `activation`.

### Database: platform `0019_tenant_activity.sql` (+ schema `tenantActivity` + snapshot + journal)
`tenant_activity` (tenant_id PK → tenants ON DELETE CASCADE, `metrics` jsonb NOT NULL — an object ≤ 1 KiB
(`tenant_activity_metrics_chk`) —, `first_student_at`, `first_group_at`, `first_attendance_at`, `first_payment_at`,
`computed_at` default now()). Expand-only; the NOWAIT preamble on `tenants` (the FK's SHARE ROW EXCLUSIVE); IF NOT EXISTS
everywhere, the FK checked first; a guarded REVOKE from `ecms_site_ro` (also in `scripts/dev/site-ro-grants.sql`).
Earlier migration specs leave it out (`migration-0014`'s LATER, `migration-0002`'s `sales` key).

### API
- **The alert** (`commerce/signup/sales-alert.ts`): `SignupService.markDone` (every path to `done`: the provisioning
  callback, a status poll's reconcile, the sweep; instant and approved assisted signups) calls it AFTER the `done`
  update, in a short platform transaction of its own, inside a try/catch: it never fails the signup (logged
  `sales alert queued` info / `sales alert not queued` + reason debug / `sales alert failed` warn). Off, no phone, no
  issuer (`InvoiceIssuerRef`, SaasBillingModule not loaded) or `queueNotification` false → nothing. Otherwise B1's
  `queueNotification({ tenantId, phone, templateCode: 'sales_new_trial', lang: 'ar', params, dedupeKey:
  '<tenantId>.sales_new_trial' })`: one `send_notification` op (WhatsApp first, then SMS; the worker's retries; the
  params scrubbed 30 days after it finishes). Params: `center` (the center's Arabic name), `owner_name`,
  `owner_phone` (local 01…), `governorate` (GOVERNORATES' Arabic label), `plan` (the signup's `?plan=` preference's
  Arabic name, else the subscription plan's), `source` (`utm.source / utm.content`, the first touch without a utm, else
  «مباشر»); an empty value becomes «—» (mediafish refuses a missing param).
- **Activity** (`platform/activity/center-activity.ts`): `readActivity(db)` — one read-only transaction on the center's
  own database, `statement_timeout` 5 s: COUNT students / groups / class_sessions with attendance_taken_at / attendance /
  payments, MIN created_at of students / groups / payments, the first attendance = least(min class_sessions
  .attendance_taken_at, min least(attendance.check_in_at, updated_at)); `storeActivity` upserts (metrics replaced, each
  first_* `least(old, new)`); the center's open pool is borrowed, else a 1-connection pool closed after (owner-notify's
  rule). `refreshAllActivity()`: active centers, one at a time, a failure logged and counted — CommerceJobs
  `tenant-activity` every 60 min (30 s after boot; a partial failure marks the run failed in /admin/health);
  `refreshTenantActivity()` also right after a center is provisioned (TenantsService.create's callbacks, after
  onProvisioned). `tenantActivityDto()` for the card. DashboardService `activation`: centers (active / suspended)
  created in the last 30 days whose 72 h are over → activated / rate; the younger ones `waiting`.

### Web
- «إعدادات المنصة» › «التسجيل الذاتي»: a second card «تنبيه المبيعات» (`settings/sales-alert.section.ts` +
  `sales-alert.ts`): TuiSwitch «تنبيه المبيعات بكل مركز جديد», «رقم محمول المبيعات» (typed 01… or +…, saved E.164,
  shown local), the mediafish hint; its own save (`TID.admin.salesAlertSave`).
- Centers list (/m/tenant): the `activation` badge (status badge, the registry's options), then the `activity` column
  through the display format `TENANT_FORMAT` (`centers/activity.model.ts`, registered in `features/display-formats.ts`):
  «طلاب: 12 · مجموعات: 3 · حضور: 5» / "Students: 12 · Groups: 3 · Attendance: 5". Phones: the engine's card shows the
  badge (its second line); the counts are on the center's card.
- Center page: «النشاط» card (`centers/activity-panel.ts`, top of the second column): the badge, the five counts, the
  four first dates («لم يحدث بعد»), the 72-hour rule, «آخر تحديث»; «not read yet» before the first read; hidden on an
  older API.
- Dashboard: «بدء العمل خلال 3 أيام» under «مسار التسجيل» (`dashboard-figures.ts activationFigure`): «4 من 10», the
  rate, a thin bar, the caption, «مراكز في أيامها الأولى: n».
- Texts: `platform.settings.salesAlert.*`, `platform.activity.*`, `platform.dashboard.activation.*` (AR + EN);
  `platform.settings.hints.signup` mentions the alert.

### mediafish (`mf_ecms_billing_otp` 19.0.1.6.0; branch `ecms-sales-alert`)
`sales_new_trial` «المبيعات — مركز جديد في الفترة التجريبية» added to `DEFAULT_NOTIFICATION_TEMPLATES`: param_names =
the six params; AR «مركز جديد على ECMS Pro: {{center}} ({{governorate}})، المالك {{owner_name}} {{owner_phone}}،
{{plan}}، المصدر {{source}}.» (115 characters with sample params: two SMS segments), EN one GSM segment, no WhatsApp
template. `migrations/19.0.1.6.0/post-migrate.py` creates it only when missing; `test_default_templates.py` extended
(17 defaults, the 1.6.0 step, the exact texts). doc/API.md + README.

### Media buyer
`scripts/campaign/media-buyer/funnel.mjs`: `activated` and `with_students` in COUNTS (signups `done` whose
`tenant_activity` says so; joined through `signups.tenant_id`), the note; `CLAUDE.md` «Measuring»: cost per activated
center is the best quality signal. Spec `platform-admin/media-buyer-funnel.int` runs the script's own queries against
the migrated schema.

### Decisions / deviations from the brief
- **A new platform setting `sales`**, not a field of `signup`: `signup` is a site key (each save bumps the marketing
  site's epoch); the alert has its own card and its own save in the same «التسجيل الذاتي» tab.
- **Badge words «بدأ العمل خلال 3 أيام»** (not «نشِط …»): the glossary keeps «نشط» for a center's status, which the same
  list shows in the column next to it. Four states (activated / late / waiting / inactive), not only the activated one,
  so sales can filter «لم يبدأ العمل بعد».
- **The first attendance** is the earliest of a sheet save, a mark and a check-in (attendance rows have no created_at);
  every first_* is sticky (`least`) once seen. For a center older than this release the first read derives it from
  today's rows: a mark edited since may make it later than the true first one.
- **Phones:** the engine's card shows the first two list columns, so the badge comes right after the name (desktop:
  name, badge, counts); the counts are on the center's card.
- **Dashboard:** a block under the signup funnel, not a KPI tile (the KPI rows are five tiles each by design); shown with
  the funnel card (signup:read), the API sends it to every tenant:read role. The rate counts only centers whose 72 h are
  over; the younger ones are shown apart.
- **The alert is queued after the `done` update, in its own transaction** (not in the update's): it can never roll back
  or delay the signup's state.
- **Outside the brief, test-only:** `e2e/signup.spec.ts` expected the Phase 9-era trial plan `standard` (failed on
  origin/main bda24a9c too — reproduced on its own stack); `engine.integration` read a hard-coded `ecms_platform` (now
  PLATFORM_DB); `platform-admin/media-buyer-funnel.int` runs the server script's queries against the schema.
- mediafish's module tests were not run (no Odoo may be started here): py_compile + a plain-Python check of the data
  (placeholders = params, ASCII English, lengths 115 / 106 with sample params).

### Gates (code HEAD 825d3cc7)
- `npm run build:shared`, `tsc -p apps/api` (specs included), `apps/api/tsconfig.site.json`, `apps/web/tsconfig.site.json`,
  `e2e` — clean; `apps/web/tsconfig.spec.json` 10 errors in 5 untouched files (as origin/main). Production `ng build`:
  no warning, initial 1.02 MB / 247.89 kB transfer (Q1: 1.01 MB / 247.33 kB).
- vitest, targeted (own DBs `ecms_platform_salesv`, `ecms_t_sales_*`): commerce, platform, platform-admin, auth, engine,
  registry-schema, shared, web admin + engine, the no-Odoo and Arabic guards — **149 files, 1,579 passed, 2 skipped, 0
  failed**. New specs: shared `sales` (6), `migration-0019.int` (5), `commerce/sales-alert.int` (9),
  `platform-admin/activity.int` (6), `platform-admin/media-buyer-funnel.int` (3), web `sales-alert` (5),
  `activity.model` (6).
- vitest, full (before the two test fixes above): 667 files — 662 passed, 2 skipped, 3 failed: route-surfaces (the new
  route, snapshot updated), engine.integration (the shared local `ecms_platform` is at 0018; fixed as above), and
  portal/retention.int's afterAll (DROP DATABASE timed out under the parallel run; 16 / 16 alone, twice, and on
  origin/main); 6,981 tests passed.
- e2e at the door (stack on 3478 / 3578 / 3678, door 4478, `ecms_platform_sales_e2e`): admin-console 8 / 8 (the new
  «sales» test included; 0 console errors), admin-learning 5 / 5, signup 5 / 5.
- Local note: the shared dev DB `ecms_platform` is still at platform 0018 (not migrated by this work package).

## إعادة تهيئة المركز وحذفه — the center reset and delete (`center-wipe`, from origin/main ecc47ae9; worktree `~/ecms-wt/s-wipe`)

Owner decisions of 2026-10-27 (the plan: `~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md`): a center OWNER
can wipe the center's data and start fresh (warnings, the typed slug, a one-time code; owner only); a platform admin can
**reset** or **delete** a center, even with invoices, to free the shared database server. One asynchronous engine
(`apps/api/src/platform/wipe/`), three entry points. Ports 3480 / 4480, fake mediafish 4481; throw-away DBs only
(`ecms_platform_t_*`, `ecms_platform_m0020_*`, `ecms_platform_wipe_e2e`, `ecms_t_wipe*` / `ecms_t_cwh*` / `ecms_t_wf*` /
`ecms_t_wg*` / `ecms_t_b1*`), all dropped. Runbook: docs/OPS.md §18; privacy: docs/PRIVACY.md R10, R46; the status
lifecycle: docs/SAAS-DESIGN.md §4.7.

### Shared (`@ecms/shared`)
- **`center-wipe.ts`** (new): `TENANT_WIPE_KINDS` (reset | delete), `TENANT_WIPE_STATES` (queued | running | done |
  failed), `TENANT_WIPE_STEPS` and `TENANT_WIPE_PLAN` (reset: collect, dump, detach, drop, storage, rebuild, finish;
  delete: collect, dump, billing, detach, drop, storage, cleanup, finish), `TENANT_WIPE_POINT_OF_NO_RETURN` = `detach`,
  `TENANT_WIPE_STEP_LABELS`, `WIPE_DUMP_KEEP_DAYS` 7, `WIPE_STUCK_MINUTES` 30, `WIPE_OFFSITE_DELETE_CAP` 1000; the DTOs
  `CenterWipeCounts`, `TenantWipeDto` (`resumable`), `TenantWipePreview`, `TenantWipeRequest` {slug, reason 2–500},
  `CenterResetInfo`, `CenterResetCode*`, `CenterResetConfirm*`; `CENTER_RESET_LIMITS` (3 an hour per center and number,
  60 s between two, 10 per address, 10 minutes, 5 tries); `CENTER_RESET_ERRORS`, `TENANT_WIPE_ERRORS`; the gate's
  `TENANT_RESETTING_MESSAGE` / `TENANT_RESET_FAILED_MESSAGE`; `CENTER_RESET_STARTED_MESSAGE` / `CENTER_RESET_DONE_MESSAGE`.
- `tenants.status` gains `resetting` (`ProvisionStatus`, TENANT_STATUS «جارٍ إعادة التهيئة»); `OTP_PURPOSES` +
  `center_reset`; the platform permission **`tenant:wipe`** (granted to no role: the owner's `*` only); the platform
  setting **`centerReset`** `{owner: boolean}` (default off; no migration); `API.centerReset.{info,code,confirm}`,
  `API.platform.tenantWipe{Preview,,s,Resume}`; `TID.centerReset.*`, `TID.admin.{dangerZone,wipe*,archivedBanner,
  centerReset*}`; `PlatformHealthDto.wipes`; the tenant registry's filters `not_archived` (default) and `archived`
  «المحذوفة».

### Database: platform `0020_tenant_wipes.sql` (+ schema `tenantWipes` + snapshot + journal)
Expand-only; otp_challenges (ACCESS EXCLUSIVE) and tenants (SHARE ROW EXCLUSIVE) taken TOGETHER with NOWAIT and retried
(a half-held set would have blocked the codes' readers while waiting for tenants — the spec caught it); idempotent.
`otp_challenges_purpose_chk` + `center_reset`; `tenant_wipes` (id, tenant_id → tenants NO ACTION, kind, actor
`owner|admin:<id>`, reason 2–500, prev_status, state, step, steps, collected {seqFloors, tokenVersionFloor, ownerUserId,
videoPrefixes, missingDb}, counts, dump_file (`^ecms_…[.]w<id>[.]<stamp>Z[.]dump$`), dump_bytes, dump_expires_at,
dump_deleted_at, recheck_at, error, timestamps); `tenant_wipes_live_uq` (one queued / running job per center), the
tenant and dump-expiry indexes; REVOKE from ecms_site_ro (also scripts/dev/site-ro-grants.sql).

### API
- **The drop guard** (`wipe/db-guard.ts`): `assertTenantDbName` (db_name = tenantDbName(slug), under TENANT_DB_PREFIX
  which starts with `ecms_`, never PLATFORM_DB, `^ecms_[a-z0-9_]+$`) before any SQL; `dropTenantDatabase` (the guard →
  the pool ended → `DROP DATABASE IF EXISTS … WITH (FORCE)` outside a transaction; 42501 retried).
  `ProvisioningService.fail()` drops through it. Provisioning (no behaviour change): `createDatabase` exported,
  `buildTenantDb(admin, t, owner, {floors, step})`, `seedTenant`'s owner `tokenVersion`, `PROVISION_LOCK` exported.
- **The facts** (`wipe/wipe-facts.ts`): `readWipeFacts` (read-only on a short connection: the owner by ownerByMobile's
  rules — the signed-in owner's own id, else the registered owner phone, else the oldest owner with both marks —, the
  highest token_version, every `public` sequence's last_value, the `lrn/v/<hex>/` video prefixes, the counts),
  `readWipeCounts`, `applySeqFloors` (`setval(greatest(floor, current))`: never lowers).
- **The safety dump** (`wipe/safety-dump.ts`): the disk check (size + 1 GiB), `nice -n 10 pg_dump -Fc -Z6 --no-owner`
  with the connection in PG* variables only (TLS as the API's), WIPE_PG_BIN_DIR, 30 minutes (the process group killed),
  `pg_restore --list` must list a table, fsync / 0600 / rename into WIPE_DUMP_DIR (0700; production default
  /var/lib/ecms/safety-dumps; config/env.ts refuses it under FILES_DIR or the private media root); `pruneSafetyDumps`
  (hourly: expired dumps deleted and marked; temp files past the timeout and unknown dumps past the keep deleted; every
  path a plain file of the two name shapes whose real path is inside the folder).
- **The storage purge** (`wipe/storage-purge.ts`): public and private media `t<id>/`, learning `[up/]doc|src/t<id>/`,
  the video prefixes, `IMPORT_DIR/<slug>/` — each deleted, then listed again and required empty
  (`StoragePurgeError`). New `list` / `deletePrefix` (a folder prefix ending with `/`: `assertObjectPrefix`) on
  LocalStore, SpacesStore and the learning stores (`assertLearnPrefix`: a center folder only).
- **Forgetting a center** (`wipe/forget.ts` + `core/tenancy/tenant-wiped.ts`): the resolver (the center and its hosts),
  the TLS «no», the user cache, the limits, the WhatsApp routes and listeners, the badges, the LMS catalog, the
  notification streams (`bye suspended`), the activity sweep; `onTenantWiped` hooks in the learning embeds, the video
  worker's records and opened keys (`OpenedKeys.forgetDb`), the push and WhatsApp wake-ups, the site refresher, today's
  sessions.
- **The engine** (`wipe/wipe.service.ts`): `request` (tenants FOR UPDATE; owner reset from `active`, console reset from
  `active` / `suspended`, delete from `active` / `suspended` / `failed`; 409 `wipe_in_progress` / `tenant_bad_state`;
  the typed slug compared in the transaction, 422 `wipe_confirm_mismatch`; a delete's billing preflight; the job row,
  status `resetting` and the audit row — the console's `consoleAudit`, the owner's a platform_audit row with the user id
  and no ip — in ONE transaction → 202); the runner (one drain loop per process, `pg_try_advisory_lock(727003, id)`, the
  steps saved as they go, each safe to re-run; the provisioning lock 727002 around the drop and around the rebuild);
  `resume`; `list`; `recheckStorage`. The steps as in the plan; a failure before `detach` puts the status back (and
  clears the parked owner), from `detach` on the center stays `resetting` with migration_error `reset_failed`, a
  critical `tenant_wipe_failed` alert, and «استكمال»; a failure of `finish` alone (the center is rebuilt / archived)
  leaves it open and is resumable (a warning).
- **Billing on delete** (`wipe/wipe-billing.ts`): the preflight reads the live invoice / order (`invoicePaymentPending`,
  `orderPaymentPending`: the issuers' own rules, now exported and used by their `void`); the step voids every live kind
  (`voidLive`, reason `admin`, the deleting admin as the actor; a payment started meanwhile fails the step before the
  point of no return) then `SubscriptionsService.endForDeletion` (ended — free and founding too —, timers, pending
  period, next price and cancellation cleared, a `state_changed` event reason `center_deleted`, the access following);
  the watch raises / closes `center_delete_billing_pending` while a cancel op is unfinished. CommerceModule exports
  SubscriptionBilling.
- **The upkeep** (`wipe/wipe.jobs.ts`, job `wipe-upkeep`): the boot resume (20 s after start), hourly: prune, re-check,
  the billing watch.
- **Console** (`wipe/wipe.controller.ts`, `wipe/wipe-preview.ts`): `GET :id/wipe-preview`, `GET :id/wipes` (`tenant`
  read), `POST :id/reset|delete` (`tenant:wipe`, 202), `POST :id/wipes/:wipeId/resume` (`tenant:wipe`).
- **Owner** (`commerce/center-reset/**`, center hosts, the owner only — `is_owner` and ownerByMobile of their own
  number —, behind `centerReset.owner`): `GET /api/center-reset`, `POST code` (X-ECMS + same origin; the slug; the code
  to the mobile of the owner's own user row), `POST confirm` (the newest code, single use; then the engine → 202).
  OtpService's owner step is generalized by purpose (`isOwnerCodePurpose`, `ownerCodeLimits`, `ownerResetSendDecision`'s
  limits, `otpTtlSec`).
- **Status readers**: the gate (`resetting` → 503 `tenant_resetting`, with migration_error → `tenant_reset_failed`),
  tls-ask (a resetting center keeps its certificate), /admin/health (`resetting` in the provisioning queue; `wipes`: the
  live and failed-resumable jobs, `stuck` past 30 minutes, the kept dumps; `center_reset` codes shown on a day they were
  sent), `deploy/ecms-backup.sh` (skips `resetting`). Already right: the migrator, find-center, wa-routes, reminders,
  the billing jobs, site/db.ts (they read `active` / `suspended` only).
- New ops alert kinds: `tenant_wipe_failed`, `offsite_delete_cap`, `center_delete_billing_pending` (subject `t:<id>`).
  New env keys (optional): `WIPE_DUMP_DIR`, `WIPE_PG_BIN_DIR` (deploy/api.env.example).

### Web
- Console (`features/admin/centers`): «منطقة الخطر» (`tenant:wipe`) with «إعادة تهيئة» / «حذف المركز»; the dialog (a
  question title, the preview's warnings — counts, website, WhatsApp, for a delete the billing facts and a blocking
  line for a live reference —, the reason, the slug typed in the ConfirmService style); the job panel (every 2 s:
  steps, files, «نسخة الأمان متاحة حتى …», the error, «استكمال»); an archived center's banner (date, reason), its
  actions hidden and its subscription / invoices read-only (the panel reloads once archived); /admin/health's wipes; the
  settings card «إعادة تهيئة بيانات المركز لمالكي المراكز» (`centerReset.owner`) in «دورة اشتراك المركز».
- Owner: the settings section `reset` (EXTRA_SETTINGS_SECTIONS, shown when GET info answers 200; a link straight to
  `/settings/center/reset` waits for that answer — `ExtraSettingsSection.pending`), its three-step dialog (the counts and
  two required checkboxes; the slug; forgot-password's OtpInput, countdown and error mapping); after the 202 the tab
  signs out locally and waits on `/reset-progress` (polls /api/boot) → `/login?centerReset=1`; the boot errors
  `tenant_resetting` (retried every 5 s) and `tenant_reset_failed` (every minute); a 503 with either signs any other
  staff tab out (api.interceptor).

### Decisions / deviations from the plan
- **The point of no return is `detach`, not `drop`**: `detach` already deletes the WhatsApp route (its sealed secret)
  and takes the website down, so putting the center back after a later failure would leave it without them. A failure
  at `collect`, `dump` or `billing` restores the status; from `detach` on the center stays `resetting` until «استكمال».
- **The provisioning lock 727002** is held around the drop and around the rebuild, not across the storage purge between
  them: a long purge (thousands of bucket deletes) would otherwise hold every signup's provisioning. Nothing provisions
  this center's database name meanwhile (provisioning only runs centers in `provisioning`).
- **A failure of `finish` alone** (the center is rebuilt or archived already) leaves the center open; the job is
  resumable and the alert is a warning.
- **The delete preflight reads** the live invoice / order with the issuers' own rules (exported predicates) instead of
  a rolled-back dry run of `voidLive`: a void's after-commit hooks would run after the request's commit even for a
  rolled-back savepoint.
- **A delete of a `failed` center whose database is gone**: `collect` records `missingDb`, `dump` and `drop` are skipped;
  the files, billing and cleanup run as for any delete. A reset needs the database (`database_missing`).
- **The owner's reset info has no live-job field**: once a job runs, the gate answers 503 for every center call.
- **The owner's sign-in after a reset is `/login?centerReset=1`** (`?reset=1` is the password reset's line).
- **The owner's section is an EXTRA_SETTINGS_SECTIONS entry** (shown when GET info answers 200) rather than a fixed
  `{perm: 'owner'}` section: the platform setting decides it, not a permission. The console's switch sits in «دورة
  اشتراك المركز».
- **`WIPE_PG_BIN_DIR`** (not in the plan): the pg_dump / pg_restore of the server's major version when PATH has another.
- **The help article for owners is not written here**: the CMS seed's pattern for a feature that ships off is a gated
  article (a deck file under docs/design/copy/help, screenshots, a new SeedGate that cms-sync opens when
  `centerReset.owner` is on). Left for the content pass once the owner turns the setting on.
- **The gate run leaves out** the specs wired to the shared dev databases (`ecms_platform` / `ecms_t_a4` …:
  auth/subscription-access-http, auth/access-jobs, whatsapp/auto-hooks, core/migration-0003): this work package touches
  no database it did not create.

### Gates (code HEAD d6734a05; this docs commit changes no code)
- `npm run build:shared`; `tsc -p apps/api/tsconfig.json` (specs included), `apps/api/tsconfig.site.json`,
  `e2e/tsconfig.json`, `ngc -p apps/web/tsconfig.app.json` — clean. Production `ng build`: no warning, initial 1.02 MB /
  248.27 kB transfer (sales: 1.02 MB / 247.89 kB).
- vitest (`--maxWorkers=4`; platform, platform-admin, commerce, auth, site, storage, core, center-site, learning,
  whatsapp, push, billing-saas, cms, cms-seed, mobile, packages/shared/test, scripts/test, apps/web/src; the four specs
  wired to shared dev databases left out, above; git's safe.directory per process): **512 files passed, 1 skipped; 5,454
  tests passed, 113 skipped, 0 failed** (585 s). New specs: `platform/migration-0020.int` (6), `platform/wipe/db-guard`
  (4) and `db-guard.int` (3), `safety-dump.int` (5: a fake pg_dump — its arguments and PG* env, a low disk, a failed
  verify / pg_dump / timeout; the prune inside the folder only), `storage-purge` (5: `t5/` vs `t50/` vs `p/` on disk and in
  the fake buckets), `wipe-facts.int` (3), `tenant-wiped` (4), `wipe-reset.int` (8: the reset end to end with the real
  pg_dump; a failure at every step and «استكمال»), `wipe-delete.int` (12: an open invoice and an order get their cancel
  ops, a live reference 409 and nothing changes, mediafish down → the alert until the ops finish, a failure at every
  step), `center-wipe-http.int` (4: the console's routes and permissions; the owner's, a staff member's access tokens,
  the refresh cookie and a portal token all 401 after a reset; the owner's OTP flow; a console delete), `otp-policy` (+2),
  `core/host` gate (+2), `core/env` (+1), web `wipe-view` and `center-reset` specs (33 tests) and `api.interceptor` (+).
  The first full run's 7 failures were this branch's own (fixed in d6734a05) and one environment item
  (`desktop-manifest`: git's dubious-ownership check without safe.directory — passes with it, as on origin/main).
- e2e on e2e/helpers/billing-stack.sh (API 3480, ng serve 4480, fake mediafish 4481, `ecms_platform_wipe_e2e`):
  **center-reset 2 / 2, admin-center-wipe 2 / 2, owner-password-reset 2 / 2, admin-console 6 / 6** (its two door-only
  tests skipped on this stack); 0 unexpected console errors.

## «الصورة الشخصية» — staff edit their own name and photo (`user-avatars`, from origin/main 98bfeeae; worktree `~/ecms-wt/s-avatar`)

Owner decisions of 2026-10-27 (the plan: `~/.claude/plans/use-info-in-cereditional-txt-robust-nest.md`): every center
user edits their own **name and photo** («إعداداتي»); login, phone, email and roles stay the owner's / admins'. An
admin with `user:update` uploads and removes anyone's photo and renames them («الملف الشخصي» in the users list). The
photo is the user's avatar everywhere a staff user appears in the center app, and — for a user linked to a teacher,
with the teacher's **consent** (given by the teacher, or attested by an admin «بموافقة المدرس»; revocable) — in the
student / guardian portal. Ports 3481 / 4482, site / door 3581 / 3681, fake mediafish 4483; throw-away DBs only
(`ecms_platform_av_*`, `ecms_t_av*`, `ecms_t_m0021_*`, `ecms_platform_avz`, `ecms_t_avz*`, `ecms_platform_avze2e` and
the centers it provisioned), all dropped. Privacy: docs/PRIVACY.md R47 and the DPIA row «staff photo shown to minors»;
the portal's whitelist: docs/PORTAL.md §5; the layout: docs/SAAS-DESIGN.md §6; the rollout: docs/OPS.md §19.

### Shared (`@ecms/shared`)
- **`people.ts`** (new): `initialsOf(name)` (one Arabic letter, two Latin; a title «أ.», «د.», «م.», «الأستاذ», «Mr.»,
  «Dr»… skipped; Unicode-aware; null when empty — the web's user-menu re-exports it, the chat's initials delegate);
  `normalizeStaffName(raw)` (NFC, every run of spaces one space, trimmed; 2–120 characters, a letter; null for control,
  format — bidi marks, embeddings, overrides, isolates, zero-width —, surrogate or private-use characters);
  `STAFF_NAME_LIMITS`; `UserRef {id, name, avatar}` (**replaces `ChatUserRef`**); `AVATAR_LIMITS` {px [256, 64],
  maxBytes 100 KiB, inputMaxMb 20}, `avatarField(px)` (`v256` / `v64`), `AVATAR_PATH_RE`, `avatarSrc(path, 64|256,
  base)` (on `mediaHref`; null for anything but an avatar's path); `MyProfile` {id, name, login, avatar, teacherLinked,
  portalOn, portalPhoto: {at, byName, self} | null}, `MyProfilePatch` {name?, portalPhotoConsent?},
  `UserAvatarConsentRequest` {consent}; `PEOPLE_ERRORS` (`avatar_invalid` 422, `avatar_too_large` 413,
  `avatar_consent_no_teacher` / `avatar_consent_no_photo` 409, `name_invalid` 422); `PEOPLE_TID`.
- `API.me.{profile, avatar}`, `API.users.avatar(id)` / `avatarConsent(id)`; `SessionUser.avatar` (the tenant
  sessionUser(); platform staff null); `M2O.avatar?` and `ModelDef.avatar` (userModel: `avatarPath`, read-only, widget
  `avatar`; `name` maxLen 120); the notification kind `user.portal_photo` (system; params userId, userName; to
  `users:manage`); `AnnouncementRow.actorAvatar`; `teacherAvatar` on `PortalSessionRef`, `PortalScheduleGroup`,
  `LearnCourseCard` and `LearnCourseView.course` (never on `PublicResultsData`).

### Database: tenant `0021_user_avatars.sql` (+ schema, snapshot, journal)
Expand-only (the NOWAIT loop on `users`, IF NOT EXISTS, the checks added only while missing): `users.avatar_path`
(`users_avatar_path_chk`: `^/files/t<id>/u/<aa>/<hex64>-256\.webp$`), `avatar_portal_consent_at`,
`avatar_portal_consent_by` (`users_avatar_consent_chk`: no consent without a photo). No data written.

### API
- **Storage** (`modules/users/avatar-storage.ts`): `t<id>/u/<aa>/<hex64>-{256,64}.webp`, a **random** 256-bit name per
  upload (never the content's sha: no two rows share a file); `avatarRelRe(tenantId)` (this center, the two sizes, WebP,
  no `..`); writes through `putPublicMediaFile`; removal best-effort with a warning line. Not the site's media library.
- **Service** (`avatar.service.ts`): `setAvatar` (both parts checked by `checkMediaImage` — WebP from the bytes,
  metadata stripped, not animated — exactly 256² / 64², ≤ 100 KiB → the files → one transaction: FOR UPDATE, the path,
  the audit `{avatar: [had, true]}` — never the path; a failed transaction deletes the new files; after the commit the
  user's cache is invalidated and the old files deleted; a photo the user picks keeps the consent, an admin's clears it);
  `removeAvatar` (path + consent in one UPDATE, then the files); `setConsent` (409 without a teacher link / a photo;
  stamped and audited `{avatarPortalConsent: [a, b]}`; a photo becoming visible in the portal → `user.portal_photo`);
  `renameSelf`; owners only by owners (403 `owner_only`).
- **Routes** (center hosts only; the platform host 404): `MyProfileController` — `GET` / `PATCH /api/me/profile`
  (PATCH @AllowReadOnly, 30 a minute), `PUT /api/me/avatar` (multipart `v256` + `v64`, memory, 100 KiB / 2 files / no
  field; 413 → `avatar_too_large`, a stray part → `avatar_invalid`; 10 a minute; **402 in read_only**), `DELETE
  /api/me/avatar` (@AllowReadOnly); no @Can, a kiosk account 403. `UserAvatarController` (`@Can('user:update')`):
  `GET` / `PUT` / `DELETE /api/users/:id/avatar` (DELETE @AllowReadOnly) and `PUT /api/users/:id/avatar/consent`
  (@AllowReadOnly). Renames by an admin stay the engine's `PATCH /api/m/user/:id`.
- **Hooks** (`users.hooks.ts`): `normalizeStaffName` on every write of `name` (the engine, imports; `POST /api/users`
  too) → 422 `name_invalid`; another `teacherId` clears the consent; a deleted user's files go after the commit.
- **No N+1**: `user-ref.ts` `loadUserRefs` (one `= any($1)`); the chat's joins (assignee, «sent by», the «إسناد إلى»
  list) and the announcements' read `avatar_path`; the engine's `readSelection` adds a correlated `avatar` to every
  many2one to a model with `avatar` (not in exports) — the change log, «سُجّل بواسطة», favorites.
- **Portal** (`portal/data/teacher-avatar.ts`): the photo of the ACTIVE user linked to the teacher, with a photo and the
  consent (the latest consent wins), in the next session, the schedule's groups and sessions, the learner's course
  cards and course header; null → initials. Never on `/s/<token>` (nor the results tab).

### Web
- `shared/ui/user-avatar.ts` `ecms-user-avatar` (name, src, size xs…xl, tone soft | ink, label): TuiAvatar with a lazy
  `<img>` (64 px up to `s`, 256 px from `m`; the CDN through avatarSrc) and the initials as the fallback.
- `shared/avatar/`: `avatar-crop.dialog.ts` (lazy: ecms-file-drop → ngx-image-cropper square, round, rotate → upload),
  `avatar-prepare.ts` (exact 256² / 64² WebP from the centre square, the quality stepping down to fit), `avatar-editor.ts`
  («تغيير الصورة», «إزالة الصورة» asked first, the consent switch and its stamp; no upload while read-only),
  `avatar-api.ts` (self / admin endpoints).
- «إعداداتي» (center hosts): the editor, the name's pencil (inline, PATCH → `auth.patchUser({name, avatar})`), the
  consent «اعرض صورتي للطلاب وأولياء الأمور في البوابة» (linked to a teacher, the portal on). The users list: avatars and
  «الملف الشخصي» (`user:update`) → `UserProfileDialog` (the name, the photo, «بموافقة المدرس»).
- Shown in: the top bar (trigger + menu header), «إعداداتي», the users list and its dialog; chat (the list's and the
  thread head's assignee, the context panel, the «إسناد إلى» picker, «sent by» on outgoing bubbles); the announcements'
  sender; engine list cells and phone cards for a user many2one, the user form's read-only avatar; the portal (the next
  session, the schedule, course cards, the course header). **Deferred** (the data is ready): exams «published by», the
  reception's cashier, learning «graded by», reminders, video staff, portal-admin, site history. **Never**: printed
  receipts, platform console staff, `/s/<token>`.

### Caddy
`files.caddy`'s `@mediaMiss` also matches `t<id>/u/<aa>/<hex64>-(256|64)\.webp` (a missing photo → the media CDN);
`scripts/test/caddy-media.spec.ts` covers it. The rest of Caddy and the CSP (img-src already allows the CDN) unchanged.

## «الكتب والمذكرات» — phase 1 (as built; `inventory-p1`, from 51a66bb4)

The center's books and handouts: inventory, sales and free hand-outs at the POS, walk-in sales, the portal «كتبي».
Shipping (carriers, Bosta) is phase 2: its values are reserved in the data, and the API refuses them until then.
The full design, money rules and invariants are in `docs/INVENTORY.md`.

### Shared (`@ecms/shared`)
- **`inventory.ts`:**
  - the kinds, states and limits: `INV_ITEM_KINDS`, `INV_BARCODE_TYPES`, `INV_MOVE_KINDS`, `INV_ORDER_CHANNELS`,
    `INV_PAY_MODES`, `INV_ORDER_STATUSES` (shipping / cod / return_pending reserved), `INV_LIMITS`;
  - permissions: `INV_PERMS`, `canSellBooks`, `canSellPaidBooks`, `canReturnBooks`, `canManageStock`,
    `canSeeInventory`, `canSeeCosts` (report:finance), `canSeeBookSales` (the sales report); `maskBuyerPhone`;
  - barcodes: `eanCheckDigit`, `eanValid`, `isbn10Valid`, `isbn10to13`, `internalEan` (`29` + ten digits + the check
    digit), `barcodeTypeOf`, `normalizeBarcode`, `classifyScan`;
  - the DTOs of `API.inventory.*`, `PortalBooksResponse`, `BookSlipData`;
  - `INV_ERRORS` (thrown with `tableError(INV_ERRORS, code)`), including `inv_stock_reserved` and
    `inv_free_item_link` (its message names the items: `freeItemLinkMessage`);
  - `InvCountDto.requeuedOrders` (only in the answer of «ترحيل الجرد»).
- **`registry/inventory.ts`:** `inv-item` (archivable, importable by barcode / code, search_text), `inv-supplier`,
  `inv-move`, `inv-free-grant`, `inv-receipt` (`totalCost` is `FieldDef.finance`), `inv-count`, `inv-order` (money; custom
  form), `inv-order-line` (money).
- **`model.ts`:** `FieldDef.finance` — a cost only for `canSeeCosts`. It is hidden like `balances`: the API's
  `hiddenFields` and the web's `viewerModel(meta, viewerRights(user))`.
- **`registry/billing.ts`:** `carrier_cod` in `PAYMENT_METHODS`; `SYSTEM_PAYMENT_METHODS` / `STAFF_PAYMENT_METHODS`
  (D4).
- **`api.ts`:** `InstallmentRow.bookOrderId`; `isRefundCandidate` leaves out book charges (D5).
- **`perms.ts`:** `book:sell`, `book:return`, `stock:manage`; the default roles' grants.
- **`pos.ts`:** `book:sell` in `POS_PERMS`; `CashierLineKind` `walk_in` / `walk_in_return` (`studentId` nullable);
  `CashierSummary.handovers / walkIns / walkInNet`.
- **`portal.ts`:** section `books` (a stored or written `sections` without it reads as on), route key `books`.
- **Notifications:** `notifications.ts` `stock.low`; `mobile.ts` portal push `book.ready` (route `p.books`, pref
  `schedule`, section `books`).
- **Routes and test ids:**
  - `routes.ts` `API.inventory.*` and `API.portal.student(id).books`;
  - `testids.ts` `TID.inv.*` and `TID.pos.books.*`;
  - `TID.portal.bookOrder` / `bookGiven`;
  - `form-tab-books`, `form-tab-stock`.

### Database: tenant `0022_inventory.sql` + `db/tenant.schema.ts`
- **Tables:** `inv_locations`, `inv_suppliers`, `inv_items`, `inv_stock`, `inv_moves`, `inv_receipts`, `inv_counts`,
  `inv_count_lines`, `inv_orders`, `inv_order_lines`, `inv_free_grants`, `inv_cash_sales`, `inv_returns`.
- **Constraints:**
  - `inv_moves` is append-only (trigger `inv_moves_append_only`);
  - `inv_free_grants_given_uq` (item, student) WHERE given;
  - `inv_items.barcode` is nullable for the engine's validator, always set by `inv_items_barcode_chk`.
- **Data:** the default location; the sequences `inv_item`, `inv_order`, `inv_receipt`, `inv_sale`, `inv_barcode`
  (also in `SEED_SEQUENCES`); the system roles' grants; `book.ready` in `portal_notifications_kind_chk`; the `books`
  key in the `portal_settings.sections` default.
- **Shape:** expand-only, so a rollback is the symlink switch. The NOWAIT lock preamble of 0010 / 0019; safe to run
  again.

### API (`apps/api/src/inventory/**`, `InventoryModule`)
- **Code:**
  - `stock.ts`: guarded updates in item-id order; one move per change; the moving average; `stock.low` after the commit;
    reserved ≤ on hand (409 `inv_stock_reserved`).
  - `sales.ts`: checkout; pre-order / deliver / cancel; return; `lockOrdersThenStock` (orders, then every stock row at
    once); filling waiting orders (`book.ready`); `requeueOverReserved`.
  - `stock-ops.ts`: receipts, positive adjustments, counts and restocked returns fill waiting orders; a count below the
    reservations requeues the newest ready orders; the item card; labels.
  - `items.hooks.ts` also has `registerFreeLinkGuards` (InventoryModule.onApplicationBootstrap): deleting a free item's
    last link (group / subject / grade / teacher) is 409 `inv_free_item_link`.
  - `reads.ts`: the POS catalog and card, the order, the student's books, the slip, the portal «كتبي».
  - `reports.ts`, `items.hooks.ts`.
- **Endpoints and their permissions** (`inventory.controller.ts`):
  - book:sell: `/api/inventory/pos/*`, `checkout`, `orders`, `orders/:id/{deliver,cancel}`; a paid line also needs
    payment:collect (403 `inv_paid_needs_collect`);
  - book:return: `orders/:id/return` (a walk-in also payment:refund);
  - stock:manage: `receipts`, `adjustments`, `counts/*`;
  - inv-item:read: `items/:id/card`, `labels`, `reports/:kind` (costs with report:finance; `reports/sales` needs
    `canSeeBookSales`, else 403).
  - Never a teacher-limited user.
  - The money writes need an `Idempotency-Key` (400 `inv_idempotency_key_required`). A key belongs to one order and
    one body (409 `inv_idempotency_mismatch` `fields: ['orderId']` or the differing fields); the fingerprint is kept
    in the audit row's `changes.request`.
  - `collectPayment(tx, req, key, actor, { asOf })`: the sale's own date for the month billing and the receipt.
- **Billing and the cashier's day:**
  - `refunds.ts` `candidateSql` leaves out book charges;
  - `billing.schemas.ts` `STAFF_METHODS` (collect / refund) and `settings.schemas.ts` take staff methods only;
  - `account.ts` returns `bookOrderId`;
  - `pos/summary.ts` adds walk-in sales / returns and the hand-overs.
- **Portal:**
  - `GET /api/portal/student/:id/books` (section `books`; `price` / `amount` only with showMoney);
  - `portal-admin.service.ts`: a settings PUT without `books` saves it on, and the DTO names every section.
- **Tests:**
  - `apps/api/test/inventory/*.int.spec.ts` (39: money, concurrency, stock, returns, walk-ins, permissions, portal,
    migration 0022, and the review fixes in `hardening.int.spec.ts`);
  - the route-inventory / route-surfaces snapshots and access-decisions were updated.

### Web
- **Menu:** the section «الكتب والمذكرات»: الأصناف، استلام بضاعة، الجرد، الطلبات، حركة المخزون، الموردون، التقارير.
  `MONEY_MODELS` gains the two money models; `navCan` refuses every inventory permission to a teacher-limited user.
- **Inventory screens** (`features/inventory/**`, scope `inventory`):
  - the item's «المخزون» extension;
  - `/print/labels` (A4 3 × 8, thermal 50 × 25 / 40 × 30; `ean13.ts`, Code128 for other codes);
  - `/books/receive`, `/books/counts[/:id]` (the orders a count sent back to waiting: `TID.inv.countRequeued`),
    `/books/reports` (the «المبيعات» tab only with `canSeeBookSales`);
  - the `inv-order` custom form (deliver / cancel / return → «استرداد», reprint, the wa.me «إبلاغ بجاهزية الطلب»);
  - `BookSlipDocument` + `/print/book-slip/:orderId`;
  - the student page's «الكتب» extension and «طلب جديد».
- **POS** (`features/pos/pos-books.ts`, `packages/client/src/pos/books.state.ts`):
  - the «الكتب» tab and «بيع سريع»;
  - `scan-router.ts`: a checksum-valid EAN / UPC-A is a scan even on «تحصيل»;
  - a label that is not an EAN (Code128): `PosStateDeps.unknownCode` tries a code no student has as an item's barcode
    before «غير موجود» (the page routes it like an item scan); the «الكتب» search box falls back to the exact barcode;
    while «بيع سريع» is open the label is tried first;
  - `pos-printer.ts`: the `book-slip` job;
  - the summary dialog / slip show walk-ins and hand-overs.
- **Portal:** the «كتبي» tab (`portal-books.tab.ts`), its switch in the portal settings.
- **Pickers:** `STAFF_PAYMENT_METHODS` everywhere a method is chosen.

### Docs, help, e2e
- **Docs:** `docs/INVENTORY.md`; the BILLING appendix, POS-SETUP §٧ب, the PRIVACY line on the walk-in buyer.
- **Help:** article 35 «الكتب والمذكرات: الأصناف والمخزون والبيع في الاستقبال» (category `reception`, with its
  copy-deck mirror).
- **e2e:** `e2e/books.spec.ts`.

## Accounting «الحسابات» — ACC-1 (`acc-1`, from origin/main 708ad664; worktree `~/ecms-wt/s-acc`)

The center's double-entry accounting, phase ACC-1 of `docs/ACCOUNTING-PLAN.md`: the chart of accounts, the journal posted
from every money operation, treasuries and cash shifts «وردية الصندوق», the reception's «إيرادات ومصروفات أخرى», expenses
with an approval limit, manual journals, reports, and the history backfill. The design — posting rules with worked
examples, accrual on the due date, the outbox, the lock date, the reconciliation, the backfill — is `docs/ACCOUNTING.md`.
ACC-2 (vendors, the balance sheet, the lock screen) and ACC-3 (teacher settlements) follow.

### Rule
- **Operations stay the source of truth.** The ledger is posted from the documents by one posting service and is never
  edited: an entry is append-only and balanced (Σ debit = Σ credit, at commit), a correction is a reversal, a manual
  journal is its own document (MJ-…).
- **Revenue on the due date:** a charge is recognised when it falls due (at once when created due, else by the daily
  pass); money paid ahead stays in 2103 «أرصدة دائنة للطلاب (مقدمات)» until then.
- **The existing money behaviour is unchanged:** the hooks only attach the user's open shift to a cash document (and
  refuse cash without one when the center requires it); CONTRACTS «Refunds», INVENTORY D1–D9, the student row lock and
  «ملخص اليوم» (without a shift) are as before.
- **Never for a teacher-limited user**, whatever the roles grant (the `canAcc*` helpers; every model `money: true`; the
  ledger's amounts `finance: true`).

### Shared (`@ecms/shared`)
- **`accounting.ts`:**
  - the chart: `ACC_TYPES` (+ `ACC_TYPE_LABELS`, `DEBIT_NORMAL`), `TREASURY_KINDS` (cash / drawer / bank / wallet, +
    labels), `ACC_CATEGORIES` (expense / income), `ACC_KEYS` (the system keys), `ACC_CHART` (the Egyptian template
    migration 0025 seeds), `REVENUE_KEY_BY_KIND` (installment kind → revenue; a book line's `extra` → `rev_books`),
    `DEFAULT_METHOD_KEYS` (method → treasury);
  - permissions: `ACC_PERMS`, `canReadAccounts`, `canPostJournal`, `canLockPeriod`, `canUseShift`, `canTransferCash`,
    `canCreateExpense`, `canApproveExpense`, `canCreateIncome`, `canUseCashPanel`, `canSeeAccounting`;
  - `ACC_LIMITS` (amounts ≤ 10,000,000, 50 journal lines, the default daily expense limit per cashier 1,000, attachments
    ≤ 3 MB each / 300 MB per center / 50 MB per user, reports ≤ 5,000 rows);
  - `ACC_ERRORS` (thrown with `tableError(ACC_ERRORS, code)`): `acc_account_not_found`, `acc_account_group`,
    `acc_account_inactive`, `acc_account_system`, `acc_account_used`, `acc_code_taken`, `acc_parent_invalid`,
    `acc_not_treasury`, `acc_not_category`, `acc_same_treasury`, `acc_amount_positive`, `acc_date_future`,
    `acc_period_locked` {lockDate}, `acc_journal_unbalanced`, `acc_journal_lines`, `acc_entry_not_found`,
    `acc_entry_reversed`, `acc_entry_not_manual`, `acc_doc_not_found`, `acc_doc_void`, `acc_not_pending`,
    `acc_approve_forbidden`, `acc_idempotency_mismatch` {fields}, `acc_shift_required`, `acc_shift_open`,
    `acc_drawer_busy`, `acc_shift_not_found`, `acc_shift_closed`, `acc_shift_not_yours`, `acc_no_shift`,
    `acc_variance_reason`, `acc_handover_exceeds`, `acc_not_ready`;
  - DTOs: `AccSettings` / `AccSettingsUpdate` (+ `AccBackfillStatus`), `AccAccountDto` / `AccAccountInput`, `AccOptions`
    (`AccOption` with `treasuryKind` / `pos`), shifts (`ShiftDto`, `ShiftOpenRequest`, `ShiftCloseRequest`, `ShiftCash`
    with `other` and `pendingExpenses`, `ShiftLine`, `ShiftReport`, `CurrentShift`), cash documents (`ExpenseRequest`,
    `IncomeRequest`, `TransferRequest` in / out / transfer, `VoidDocRequest` with `cashReturned` (a pending expense whose cash came back), `AccGoLiveState` / `AccGoLiveRequest`, `AccStage`, `ACC_STATION_HEADER`, `CashDocResponse`,
    `CashVoucherData`), the journal (`AccEntryDto`, `AccLineDto`, `AccSourceRef` with `link`, `ManualJournalRequest`),
    reports (`ACC_REPORTS`, `TrialBalance`, `AccountLedger`, `DailyCash`, `IncomeStatement`, `ExpensesByCategory`,
    `RevenueBySource`, `AccReconciliation` / `AccCheck`), `AccDashboard`, `ACC_SOURCE_LABELS`.
- **`registry/accounting.ts`** (all `money: true`, read-only lists; the writes are `API.acc.*`): `expense` (EX-…;
  `grantable: ['create']` = `expense:create`), `income` (OI-…; `income:create`), `cash-transfer` (CT-…), `cash-session`
  (SH-…), `acc-entry` (`total` finance), `acc-line` (`debit` / `credit` finance), `acc-account` (archivable). The
  secretary's record rule: her own documents and shifts (`$uid`).
- **`perms.ts`:** the specials `acc:read`, `acc:journal`, `acc:close`, `cash:shift`, `cash:transfer`, `expense:approve`;
  `ACC_SECRETARY_PERMS`, `ACC_ACCOUNTANT_PERMS`, `ACC_ADMIN_SPECIALS` (the defaults below).
- **`inventory.ts`:** `GoodsReceiptRequest.paidFromId` (a treasury: the receipt paid at once).
- **`routes.ts` `API.acc.*`:** `settings`, `options`, `accounts`, `account(id)`, `archiveAccount(id)`, `currentShift`,
  `openShift`, `closeShift(id)`, `shiftReport(id)`, `expenses`, `approveExpense(id)`, `income`, `transfers`,
  `voidDoc(kind, id)`, `voucher(kind, id)`, `attachments`, `attachment(id)`, `entry(id)`, `journals`, `reverseJournal(id)`,
  `report(kind)`, `dashboard`.

### Database: tenant `0025_accounting.sql` + `db/tenant.schema.ts`
- **Tables:** `acc_accounts` (the chart; `system_key` unique; `treasury_kind`, `category`, `pos_visible`), `acc_entries`
  (date, kind auto / sync / manual / reversal, source type + id + purpose, `source_ref`, `reversal_of`, `total`, `tx_id`),
  `acc_lines` (account, debit or credit, the entry's date, party / group / teacher / shift / item), `acc_charge_state`,
  `acc_stock_state`, `acc_queue` (kind + ref_id, `tx_id`, tries, last_error), `acc_settings` (singleton: `require_shift`
  false, `expense_limit` 1,000 («حد المصروفات اليومي لكل كاشير»), `method_accounts`, `lock_date`, `live`, `backfill`,
  `backfill_cursor`, `last_accrual_on`, `reconcile`), `cash_sessions`, `acc_expenses` (`attachment_id` FK `ON DELETE
  RESTRICT` + unique partial index; index (created_by, created_at): the daily cap), `acc_other_income`, `acc_cash_transfers`,
  `acc_attachments`, `acc_journal_keys` (key, entry, the body's `fingerprint`).
- **New columns:** `payments.session_id`, `refunds.session_id`, `inv_cash_sales.session_id` (the shift, FK, partial
  indexes), `payments` / `refunds.void_session_id` + `void_account_id` (where a void's cash went, fixed by the voiding
  request), `inv_receipts.paid_account_id` (FK to the chart).
- **Triggers:** `ecms_acc_mark` (every queue trigger) also sets the transaction-local flag `ecms.acc_dirty`.
- **Constraints and triggers:**
  - `acc_entries_balanced` (deferred constraint trigger: ≥ 2 lines, Σ debit = Σ credit = total > 0);
  - `acc_entries_append_only` / `acc_lines_append_only` (`ecms_inv_append_only`); `acc_lines_insert` (a line only in its
    entry's transaction; copies the entry's date); `acc_entries_lock` (nothing on or before `lock_date`);
  - `acc_entries_source_uq` (source type, id, purpose) WHERE kind <> 'sync'; `acc_entries_reversal_uq`;
  - `cash_sessions_open_drawer_uq` / `cash_sessions_open_user_uq` (one open shift per drawer and per user);
  - the queue triggers `acc_q_installments(_upd)`, `acc_q_allocations`, `acc_q_payments(_state)`, `acc_q_refunds(_state)`,
    `acc_q_cash_sales`, `acc_q_receipts`, `acc_q_moves` → `ecms_acc_mark(kind, ref_id)`.
- **Data:** the chart from `ACC_CHART`; `acc_settings` with the method map, `live = false` when the center already has
  money or stock history (its backfill posts it first); the sequences `acc_expense` (EX), `acc_income` (OI),
  `acc_transfer` (CT), `acc_shift` (SH), `acc_journal` (MJ) — also in `SEED_SEQUENCES`; the system roles' grants.
- **Shape:** expand-only (a rollback is the symlink switch: the old release's writes just queue postings), the NOWAIT lock
  preamble of 0022, safe to run again. The lead renumbers it at merge (tours and SEO-B also add migrations).

### API (`apps/api/src/accounting/**`, `AccountingModule`)
- **Posting** (`post.ts` postEntry / reverseEntry: lines merged per account and dimensions, balanced in code, dates past
  the lock moved to the first open day — a user-dated document in a locked period is 422 `acc_period_locked`):
  - `documents.ts`: a receipt's `collect` (Dr the shift's drawer, else the method's treasury / Cr 2103) and `void` (the
    exact reversal); a refund's `refund` / `void`; a walk-in sale or return (treasury ↔ 4104); a goods receipt's `paid`
    (Dr 2105 / Cr treasury);
  - `sync-students.ts` syncStudents: per charge, Δ recognised (Dr 1105 / Cr revenue) and Δ applied (Dr 2103 / Cr 1105)
    against `acc_charge_state`, under the student lock (SKIP LOCKED in the flusher); backfill mode dates a first
    application per allocation;
  - `sync-items.ts` syncItems: each move after `last_move_id` at `round2(qty × unit_cost)` (1106 against 2105 / 5101 /
    5102 / 5103), then the item's 1106 brought to `round2(on_hand × avg_cost)` against 5101.
- **The outbox** (`queue.ts`): the flusher (`registerBeforeCommit` with `always: true`, `hasDbWork` false: `runInTx` runs
  it on every transaction without a core savepoint) reads `current_setting('ecms.acc_dirty', true)` — one statement —
  and only when the transaction queued something posts its rows inside a savepoint of its own; a posting failure is
  logged and left to the sweep, the business write commits. The flag's read is never caught: a failure there (an
  aborted transaction) reaches the core and fails the request (fail closed). `drainQueue` (the sweep every minute for the busy
  centers, the daily pass, the backfill, the go-live) claims other transactions' rows `FOR UPDATE SKIP LOCKED`, one
  savepoint per kind, recording `tries` / `last_error`; an optional `deadline` (the night budget) stops between rounds.
  Nothing posts while the center is not `live` (except the backfill's and the go-live's own drains).
- **The daily pass** (`jobs.ts` `accountingDaily`, on `registerDailyCenterHook`): orphan attachments deleted; a center in
  stage `opening` posts its queue as history (bounded); a live one: the students whose charges fell due queued, drained,
  the reconciliation stored (`acc_settings.reconcile` / `reconcile_at`). It never backfills.
- **The night backfill** (`jobs.ts` `AccountingBackfillJob`, its own loop outside the billing's): every 15 minutes between
  22:00 and 08:00 Cairo (`inBackfillWindow`), each center not backfilled yet, one at a time on a short-lived pool, 4
  minutes per center covering the chunks, the queue drain and the verification (`ACC_BACKFILL_BUDGET_MS`).
- **Endpoints** (`accounting.controller.ts`, all on center hosts):
  - `GET settings` (acc:read | acc:journal | settings:center) · `PUT settings` (acc:journal | settings:center): require a
    shift, the expense limit, the method → treasury map (treasuries only);
  - `GET options` (any cash permission or an accounting one): the forms' treasuries, drawers, categories, the owner's
    current account, the limit, the user's `spentToday` (0 for an approver) and `canApprove`;
  - `GET accounts` (acc:read with balances, or acc:journal) · `POST accounts`, `PATCH accounts/:id`,
    `POST accounts/:id/archive`, `DELETE accounts/:id` (acc:journal; a system account only renamed, a used one archived);
  - `GET shifts/current`, `POST shifts` (cash:shift) · `POST shifts/:id/close` (its cashier, or acc:journal) ·
    `GET shifts/:id/report` (its cashier, or acc:read);
  - `POST expenses` (expense:create) · `POST income` (income:create) · `POST transfers` (in / out: cash:shift, an open shift
    required; transfer: cash:transfer) — each with an `Idempotency-Key` (400 `idempotency_key_required`; 409
    `acc_idempotency_mismatch` for another body under the key);
  - `POST expense/:id/approve` (expense:approve) · `POST :kind/:id/void` (expense: expense:approve; income: acc:journal |
    expense:approve; transfer: cash:transfer) · `GET :kind/:id/voucher` (its recorder, acc:read or expense:approve);
  - `POST attachments` (expense:create; multipart `file`, PNG / JPEG / WebP / PDF by their bytes, ≤ 3 MB, else 413
    `acc_attachment_too_large`; 300 MB per center, 413 `acc_attachment_quota`; 50 MB per user, 413
    `acc_attachment_user_quota`) · `GET attachments/:id` (expense:read | acc:read | expense:approve; nosniff, sandboxed);
  - `GET entries/:id`, `GET reports/:kind` (`?from&to&accountId&by&date&format=xlsx`; `reconciliation` reads the stored run),
    `GET dashboard` (acc:read) · `POST reconcile` (acc:journal: run + store, 60 s statement timeout) · `POST journals`
    (Idempotency-Key, locked first and kept in `acc_journal_keys` with the body's fingerprint: a same-key request with
    the same body answers the same entry, another body is 409 `acc_idempotency_mismatch`; never a control account —
    1105, 2103, 1106, 2105, 2101, 2102 — nor a drawer with an open shift: 422 `acc_control_account`),
    `POST journals/:id/reverse` (acc:journal; manual journals only);
  - `GET go-live` (acc:read | acc:journal: the stage, every active treasury's ledger, `lastReconcile` / `reconcileAt`) ·
    `POST go-live` (acc:journal; `AccGoLiveRequest`): the go-live step — the queue drained as history first (short
    transactions, SKIP LOCKED), then in one short transaction the real balance of **every** active treasury (422
    `acc_golive_incomplete`, `details.missing`), `cashStopped: true` (422 `acc_golive_cash_not_stopped`), a failed last
    reconciliation acknowledged (`acknowledgeMismatch`, 409 `acc_golive_mismatch`; the queue check left out:
    `reconcileBlocksGoLive` in `@ecms/shared`), the differences against 3102 «جاري
    المالك» taken against the ledger at that moment, then live (409 `acc_not_ready` before the backfill finished, 409
    `acc_already_live`).
  - While the center is not live: shifts, cash documents and approvals answer 422 `acc_not_live`.
  - The lists are the generic engine (`/api/m/expense`, `income`, `cash-transfer`, `cash-session`, `acc-entry`,
    `acc-line`, `acc-account`).
- **Cash documents** (`cash-docs.ts`): a cashier (neither expense:approve nor cash:transfer) records on their own open
  shift's drawer and today only (409 `acc_no_shift`, 403 `acc_own_drawer_only`, 422 `acc_today_only`);
  «حد المصروفات اليومي لكل كاشير» (default 1,000) is a running total per user per Cairo day (`spentToday`: posted,
  pending, and rejected with the cash kept), read and written under a per-user advisory lock; an expense that takes it
  over is `pending` and its cash leaves at once (Dr 1107, party = the recorder / Cr drawer); approval (never by the
  recorder: 403 `acc_self_approval`) posts Dr category / Cr 1107 on the expense's date; rejection leaves it the
  recorder's advance, or with `cashReturned` reverses it. A void reverses on the void date; its cash side goes back into
  the same open shift, else the voider's open shift (any screen), else the method's / main treasury (`voidTargetNow`, the
  shift rows `FOR SHARE`). POS in / out: «الخزينة الرئيسية» or «جاري المالك» only (422 `acc_pos_side`); «جاري المالك»
  only for the owner or expense:approve (403 `acc_pos_owner_side`). A back-office document never on another user's open
  drawer (409 `acc_drawer_in_shift`); without a treasury it uses the user's open shift, else the main treasury. The
  Idempotency-Key is locked first (an advisory lock): the second request with it waits and replays; only the writer takes
  a number. Attachments: bound to their uploader until an expense holds them (403 `acc_attachment_not_yours`; `FOR KEY
  SHARE` while linked).
- **Shifts** (`shifts.ts`): open with the counted float; a gap from the drawer's balance needs `floatReason` (422
  `acc_float_reason`) and posts as over / short (5209), never a transfer; expected = float + the shift's cash documents −
  the cash its expenses took out (the drawer's lines of the shift's expense documents: `expenses` posted,
  `pendingExpenses` awaiting approval, `rejectedExpenses` rejected with the cash kept) + the drawer's other movements while
  open; close (the shift's queued documents and the voids whose cash
  went into it posted first) = counted, variance = counted − expected, a reason when non-zero, an optional handover to
  1101; the close snapshot is kept.
- **Hooks in the existing services:** `cashShiftFor(tx, userId, method)` — a live center: a cash-like document (`cash`,
  or a method whose treasury is a cash box — `other` by default) of a user with an open shift carries its `session_id`
  on any screen (`FOR SHARE` on the shift row: a close, `FOR UPDATE`, waits for it); without one and `require_shift` on,
  only a request from the reception (`ReqCtx.station = 'pos'`, header `x-ecms-station: pos`, set by the tenancy
  middleware; in `MOBILE_CORS_ALLOW_HEADERS` too) is refused: 409 `acc_shift_required` — in `collectPayment` (before the
  receipt number), `refundCore` (commit) and the walk-in sale / return (`insertCashSale`). `voidPayment` / `voidRefund`
  call `recordVoidTarget` (the void's cash side, fixed in the request). `receiveGoods` stores `paidFromId` (422
  `acc_not_treasury`; without cash:transfer the main treasury only). `runInTx`'s before-commit flushers: one with
  `always` runs on every transaction; a flusher without a savepoint that throws fails the request (fail closed).
- **Backfill** (`backfill.ts` `runBackfill`, CLI `cli/acc-backfill.ts`, and the daily pass): resumable steps students →
  payments → refunds → walk-in sales → paid receipts → stock → the queue (as history), then `backfilled_at` (stage
  `opening`, never live) and the reconciliation (stored, under the 60 s statement timeout); `maxMs` (the night budget)
  stops between chunks and before the drain / the verification; `--dry-run`: each chunk in a short transaction of its
  own, rolled back once counted (by id), the chunk errors and the broken subledger identities (`INVARIANT_SQL`), the
  queue left out of the verdict; a backfilled center walks no chunk (`alreadyBackfilled`). The go-live step
  (`golive.ts`) makes the center live.
- **Reports** (`reports.ts`): trial balance, ledger / cash book, journal, daily cash, income statement (vs the previous
  period of the same length), expenses by category, revenue by source (fees by group / teacher / subject, books, other
  income), reconciliation (`reconcile.ts`); Excel with `?format=xlsx`.
- **Tests:** `apps/api/test/accounting/*.int.spec.ts` (the posting rules, replays, stock, shifts and cash documents, races;
  the backfill, the lock date, `live` and the require-shift switch on a database of their own, `ECMS_ACC_ISOLATED_DB`).

### Permissions and defaults
| Permission | Default roles |
|---|---|
| `acc:read` | admin, accountant |
| `acc:journal` | admin, accountant |
| `acc:close` (ACC-2's lock) | admin |
| `cash:shift` | admin, accountant, secretary |
| `cash:transfer` | admin, accountant |
| `expense:create` / `income:create` (model `create`) | admin, accountant, secretary |
| `expense:approve` | admin, accountant |
| the models' `read` / `export` | admin all; accountant all; secretary `expense:read`, `income:read`, `cash-transfer:read`, `cash-session:read` |

Teacher, assistant and kiosk get none. Migration 0025 grants existing centers' system roles; new centers get them from
`SEEDED_ROLES`.

### Web (contract; the screens are `features/accounting/**` and `features/pos/**`)
- **Menu «الحسابات»** gains: المصروفات، الإيرادات المتنوعة، الخزائن والورديات، القيود، شجرة الحسابات، التقارير المالية
  (each behind its permission; never a teacher-limited user), and the accounting settings (require a shift, the expense
  limit, the method → treasury map, the categories). Lists use the engine models above; the record pages of `expense`
  offer «اعتماد» / «إلغاء»; the journal entry view links its document (`AccSourceRef.link`).
- **POS:** the shift button in the header (`API.acc.currentShift` / `openShift` / `closeShift`), the «إيرادات ومصروفات أخرى»
  panel (`expenses` / `income` / `transfers` with an Idempotency-Key, `options` for the forms), the printed vouchers
  (`voucher`, 80 / 58 mm and A5 like the receipts), and «ملخص اليوم» → the shift report (`shiftReport`) while the user has
  a shift today.
- **Home page:** net profit this month and the cash position (`dashboard`, acc:read).
- **Goods receipt form:** an optional «دُفعت من» treasury (`paidFromId`).

### Docs and help
- `docs/ACCOUNTING.md` (the design), `docs/POS-SETUP.md` §٧ج (shifts and the panel), `docs/INVENTORY.md` D7 (the ledger).
- Help: the category `accounting` «الحسابات» (sort 12, icon `calculator`, no share image yet) and articles 40–45 —
  «وردية الصندوق في شاشة الاستقبال», «إيرادات ومصروفات أخرى في شاشة الاستقبال», «المصروفات وحد الاعتماد», «الخزائن
  والتحويلات وطرق الدفع», «شجرة الحسابات والقيود», «التقارير المالية» — with their copy-deck mirrors (no pictures yet).
