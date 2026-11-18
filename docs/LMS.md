# LMS integration: a paid month subscribes the student to that month's course

ECMS subscribes a student to an LMS course through the tadreb.live **LMS developer API** (Odoo addon
`mf_lms_api_developer`, JSON-RPC at `LMS_API_URL`) whenever the student's monthly installment for a month is
**settled**, and takes the subscription back when the month stops being settled (void, cancel, release, plan change).

- Each center enters its own keys. The secret is write-only.
- Each grade has a course per month: (grade, month) → LMS course (+ group). A per-subject override can win over it.
  «بدون دورة» maps a cell to «no course» explicitly.
- The student's LMS account is found by «رقم حساب المنصة» (manual, always wins), then the student's mobile, then the
  guardian's. The national ID breaks ties and rejects contradictions.

| Where | What |
|---|---|
| `packages/shared/src/lms.ts` | statuses (labels, tones), DTOs, error codes, `academicMonths()`, `lmsSlotKey()`, limits, links |
| `packages/shared/src/registry/lms.ts` | read-only model `lms-subscription` (list, filters, group-by, export) |
| `packages/shared/src/{perms,notifications,routes,testids}.ts` | `lms:manage`, `lms:sync`; `lms.*` kinds; `API.lms.*`; `TID.lms.*` |
| `apps/api/src/db/tenant.schema.ts` + `drizzle/tenant/0006_lms_integration.sql` | tables, the installments triggers, role data |
| `apps/api/src/modules/lms/**`, `apps/api/src/core/crypto/secret-box.ts`, `apps/api/src/cli/lms-*.ts` | client, reconcile, worker, REST, CLIs |
| `apps/web/src/app/features/lms/**`, settings section `lms`, student tab `lms` | settings, «ربط الدورات بالصفوف», «اشتراكات المنصة» |

## Flow

```
installments row changes ──(AFTER trigger, same transaction)──▶ lms_queue (student, month)   ← mapping / account edits,
  settled ⇄ unsettled, group change, delete of a settled month                                    daily safety pass
                                                                        │
                       lmsWake(tenant) after commit / 30 s sweep / daily│
                                                                        ▼
reconcile (one transaction per pair): lock student → DELETE queue row → settled monthly installments of the month
  (state open|paid, residual <= 0, month >= sync_from_month) → resolve each one's slot → upsert lms_subscriptions,
  set `desired`, delete untouched rows that are no longer desired
                                                                        │
                                                                        ▼
worker: claim due rows (FOR UPDATE SKIP LOCKED + lease, no transaction during HTTP) → decide(row) → persist the intent
  (op, op_key, op_params, in_doubt = true) → call the LMS → write the result WHERE lock_token = $token → lms_events
```

1. **Trigger** (`ecms_lms_enqueue()`, three row triggers on `installments` with WHEN clauses). It fires only for a
   monthly installment whose settled state flips, whose group changes, or which is deleted while settled, and only
   while `lms_settings.enabled`. It works on every money path (collect, credit in `billMonths`, the billing job, lazy
   refresh, settlement, void, cancel, release, plan change, refund), so billing code has no LMS logic. A 100%-discounted
   month is settled; `waived` is not. A refund that cancels a paid month («استرداد», ticked or ended by «سحب الطالب من
   جميع المجموعات») unsettles it in the refund's own transaction: the month is queued and its access revoked like after a
   void (the refund controller wakes the worker after the commit). Cancelling the refund does not restore the month.
2. **Queue** `lms_queue` is a dirty set keyed by (student, month), no FKs. `due_at` is bumped on every mark.
3. **Reconcile** is level-based: it recomputes what *should* exist from the installments, so running it twice, or
   for a pair that did not change, does nothing. Lock order is always student, then queue row.
4. **Worker**: at most 2 centers at a time, one HTTP call in flight per center, 60 s or 40 calls per drain. LMS
   actions after a month becomes unpaid wait `LMS_TIMING.offGraceSec` (5 min), so a void-and-re-enter costs nothing.

## Idempotency and sticky slots: why a month is never subscribed twice

- **Unique row** per `(student_id, period_month, environment, instance_id, slot_key)`. `slot_key` is the *mapping
  slot* (`lmsSlotKey()`): `g{grade}` for a grade-wide mapping, `g{grade}s{subject}` for a subject mapping,
  `none:…` for «بدون دورة», `nomap:g{grade}s{subject}` when unmapped. It is never an installment, payment, plan,
  group or course id, so a plan change, a credit re-application or a void-and-re-pay lands on the same row.
- **Sticky rows**: a row that touched the LMS (`subscription_id` set, `in_doubt`, or status active / suspended /
  conflict / removing) keeps its slot and course. Reconcile assigns settled installments to it first; mapping edits
  never move it.
- **Persisted intent**: before each write the worker saves `op`, `op_key`, `op_params` and `in_doubt = true`. A
  timeout or a crash leaves the row in doubt, and the retry resends **the same** key and params.
- **Keys**: `lmsOpKey(tenant, row, op_seq)` = `ecms-{tenant}-{row}-{op_seq}`. A new logical operation (re-pay after
  removal, `idempotency_key_conflict`, a collapse replayed under our key) increments `op_seq`.
- **LMS facts the protocol relies on**: keys are remembered for 24 h, so the backoff (`LMS_TIMING.backoffSec`, 9
  attempts over about 16 h) resolves an in-doubt write inside that window. A staff retry of a row in doubt for more
  than 20 h needs `confirmInDoubt` (new key). Identical writes within 120 s are collapsed; creates of the same
  (student, course, group) are spaced 130 s apart.
- **409 already_subscribed** carrying our own `subscription_id` is adopted (`adopted = true`), and unsuspended if
  suspended; a 409 with `subscription_id: null` is `conflict` (satisfied, not ours to manage).

## State machine (`lms_subscriptions.status`)

| From | Event or result | To |
|---|---|---|
| new | settled; slot mapped / unmapped / «بدون دورة» | `pending` / `no_mapping` / `disabled` |
| `pending` | no account / several and no national-ID tie-break | `no_account` / `ambiguous` |
| `pending` | create 200 (not a collapse) | `active` (store id, type, dates, `subscribed_at`) |
| `pending` | 200 `replayed` and the id belongs to another row with a different key | `pending`, `op_seq+1`, wait 130 s |
| `pending` | 409 with our `subscription_id`, not suspended / suspended | `active` (adopted) / `suspended`, then unsuspend |
| `pending` | 409 with `subscription_id` null | `conflict` |
| `pending` | 409 "More than one account" / 404 "No student account" | `ambiguous` / `no_account` (auto match cleared) |
| `pending` | 400 / 404 course, group or instance; course not supported; group required | `failed`, notify `lms.sync_failed` |
| `pending` | 500 / 502, timeout, network, non-JSON, HTTP ≠ 200 | `pending` with backoff (same key); `failed` after the last attempt, still in doubt |
| any write in doubt | 401 / 403 / 400 / JSON-RPC error (answered before the LMS ledger) | stays in doubt, same key; never a new key while in doubt |
| create in doubt | older than 20 h (24 h once staff confirmed) | `failed` (`in_doubt_expired`), never resent automatically; a confirmed retry resends the same key under 24 h, a new key after |
| `no_mapping` | a mapping is saved for the slot | row replaced by a `pending` row |
| `no_account` / `ambiguous` | manual number, recheck timer, staff retry | `pending` |
| `failed` | staff retry, or the slot's mapping is fixed | `pending` |
| `active` | unsettled (after the grace); not shared / shared | `removing` / `removed` (local) |
| `conflict` | unsettled | `removed` (local) |
| `removing` | remove 200 | `removed`, notify `lms.access_revoked` (not billable) |
| `removing` / `suspended` | remove / suspend / unsuspend 404 | `failed` (`not_found_on_lms`, attention); never taken for a removal |
| sticky row | created under other developer keys (`key_fp`) | `failed` (`key_changed`), no call |
| `removing` / `suspended` | 5xx / transport | retried forever, same key: backoff, then every 6 h, then daily; told once after 24 h |
| `removing` / `suspended` | 400 | retried through the backoff, then `failed` (`lms_rejected`) |
| `removing` | remove 409 billed / window passed (or older than 8 days), then suspend 200 or 409 already suspended | `suspended`, notify `lms.access_revoked` (billable) |
| `removing` | settled again before the call | `active` |
| `suspended` | settled again: unsuspend 200 / 409 not suspended | `active` |
| `removed` | settled again | `pending` (`op_seq+1`) |
| untouched rows | integration disabled, staff «تخطي» | `disabled` (re-derived when re-enabled / retried) |
| `active` / `removing` (settled) | staff «إيقاف مؤقت» (`lms_holds` of the row's course), then suspend 200 / 409 already suspended | `suspended` (`staff_hold`), no notification |
| held, settled: `suspended` / `removed` / not created yet | any wake-up (drain, daily pass, reconcile, a void and a re-pay) | unchanged: no unsuspend, no re-create, no create |
| held, unsettled | as any unsettled row (remove within 8 days, else suspend) | `removed` / `suspended` |
| held | staff «استئناف» (the hold deleted) | decided again: unsuspend / create when settled |

**«إيقاف مؤقت» (lms_holds, migration 0029).** Staff hold a student's LMS **course**, not one row: the LMS has one
enrolment per student and course, so a later create for the same course would re-enrol it unsuspended. While the hold
exists, `decide()` (lms-state.ts) keeps every settled month of that course suspended and never creates, unsuspends or
re-creates one. An unsettled month is revoked as usual, and other courses sync as always. A held settled live
subscription counts as a revocation (`REVOCATION_SQL`), so its suspend goes out even while the integration is disabled.

There is no money effect: the LMS bills at create, so a suspended subscription stays billed. The endpoints are
`POST /api/lms/subscriptions/:id/hold {reason?}` and `/release` (lms:sync, audited as `lms-subscription` hold /
release). A held row offers no retry unless it failed.

`LMS_ATTENTION_STATUSES` («تحتاج متابعة») = `no_mapping`, `no_account`, `ambiguous`, `failed`.

**Pause**: an LMS 401 or 403 sets `lms_settings.paused_reason` (`lms_auth_failed` / `lms_forbidden`). All LMS calls
for the center stop (reconcile still runs), `get_instances` probes every 30 min, and at most one `lms.sync_failed`
is sent per day. Saving the settings or a successful connection test un-pauses. A saved secret that no longer opens
pauses it too (`lms_secret_unreadable`, told once per saved secret) until the secret is entered again.

**Staff retry** (`lmsCanRetry`): the retryable statuses, and any live row whose LMS side still differs from the month
(`lmsNeedsSync`: an unpaid `active` / `removing`, a paid `suspended` / `removing` / `removed`). A `failed` row that
still holds its subscription goes back to the live status it had when it failed (`op_params.liveStatus`). A
`key_changed` row answers 409 `lms_key_changed` while the saved keys are still another developer account's.

**Wake-ups**: the drain reports the delay to the next row its claim would take (database clock; a leased row counts from
its lease end; while disabled only revocations count); a drain that did nothing waits at least 30 s; a queue pair whose
reconcile fails is pushed back with the backoff schedule.

**Accounts**: an auto match is `ambiguous` when the account number is already another student's (manual, auto or a
subscription row: `account_in_use`), or when it came through a mobile several students share without a national-ID
match (`shared_phone`). A manual number another student holds answers 409 `lms_account_in_use` unless `force`.

**Disable / scope switch**: while disabled, the scope's money-relevant rows (an unpaid live subscription, a write in
doubt) are still worked. Changing the environment or instance while such rows are left answers 409
`lms_pending_revocations` unless `confirmPendingRevocations`.

**Idle centers**: after each drain a per-center timer wakes it when its next row falls due; the daily pass also re-arms
any row whose LMS side differs from the month and has no next attempt.

**Scope**: rows, mappings and the auto-match cache belong to one (environment, instance). Switching from test to
production (confirmed with `confirmProduction`) freezes the old rows; the list's default filter «الإعداد الحالي»
hides them.

## Security

- **Secret at rest**: `secret_enc` = AES-256-GCM, 12-byte random IV, AAD `ecms:lms-secret:{tenant.dbName}` (a value
  copied to another center's DB does not decrypt), format `v1.{kid}.{iv}.{tag}.{ct}` with `kid` = first 8 hex of
  sha256(key). Every save reseals with the current key.
- **Write-only**: `GET /api/lms/settings` returns `publicKeyHint`, `hasSecret`, `secretUpdatedAt`, never the secret.
  It lives in `lms_settings`, not `center_settings` (whose GET has no permission check). The audit entry records
  `secretChanged: true` only.
- **No SSRF**: the LMS URL comes only from `LMS_API_URL` (https in production), requests use `redirect: 'error'` and a
  size cap; no tenant input ever reaches the URL.
- **Redaction**: the secret exists only in the request's header object. Errors carry no request, headers or body;
  logs carry `{tenant, callname, code, ms, replayed, rowId}`. `lms_events` stores no identifiers or names.
- **Personal data**: only account numbers (and the matched phone in the auto-match cache) are stored. Lookup
  candidates are shown and never stored. The student's LMS data lives outside `students`, which teachers can read.
- **Permissions**: `lms:manage` (keys, environment, instance, catalog, mappings) and `lms:sync` (subscription actions,
  student account, lookup); the list needs `lms-subscription:read`. Teacher-limited users are refused everywhere,
  whatever their roles grant (`canManageLms` / `canSyncLms`, the model's record rule).
- **Throttling** on the connection test, lookup and catalog refresh.
- **`Cereditional.txt`** (the test keys) is git-ignored and is never printed, copied or read by an agent.

## Provisioning keys (CLI over stdin)

Keys are never typed on a command line (argv shows in `ps` and shell history). The CLI reads them from stdin and
prints only the public-key hint and the instances:

```bash
ssh <app-vps> 'sudo -u ecms node --env-file=/etc/ecms/api.env dist/cli/lms-credentials.js --tenant demo --environment test --stdin' < Cereditional.txt
```

The CLI parses the file itself (the `pk_lmsdev_…` line and the secret line). After it: pick the instance in
«المنصة التعليمية», map a grade and month, and enable.

**Key rotation** (`ECMS_SECRET_KEY`):
1. Put the new key in `ECMS_SECRET_KEY` and move the old one to `ECMS_SECRET_KEYS_OLD`, then restart.
2. Run `node dist/cli/lms-reseal.js --all` (a short pool per center; prints counts only).
3. Run `lms-reseal --check`; it must report 0 secrets still on an old key.
4. Remove the old key and restart.

## Environment variables (API, `config/env.ts`)

| Variable | Meaning |
|---|---|
| `ECMS_SECRET_KEY` | base64 of 32 random bytes. Optional: without it, LMS settings cannot be saved (503 `lms_server_key_missing`), the worker skips the center and warns once, and the rest of the app is unaffected. Keep an offline copy: losing it means re-entering every center's secret. |
| `ECMS_SECRET_KEYS_OLD` | comma-separated previous keys, still accepted for decryption during a rotation |
| `LMS_API_URL` | default `https://api.tadreb.live/lms/api/developer`; must be `https:` when `NODE_ENV=production` |
| `LMS_OFF_GRACE_SEC`, `LMS_SWEEP_MS` | tests and e2e only: the unpaid grace (default 300) and the sweep interval |

Generate a key with `openssl rand -base64 32`.

## The LMS test environment

It answers from fixtures before the idempotency layer: instance 1001 (and 1002), account `10000000001`, course
9001 with group 9501, every create returns subscription 8001, phone `+201000000001` always matches two accounts
(ambiguous) and no other phone matches. So only a manual account number reaches `active` there.
`10000000003` / 9003 / 9503 always answers 409; remove 8003 is "billed", remove 8004 "window expired".

## Tests

- Migration `0007_lms_key_fingerprint`: `lms_subscriptions.key_fp`, the fingerprint of the developer key a
  subscription was created / adopted with.
- `apps/api/test/lms/migration-0006.int.spec.ts`: the triggers (full / partial / disabled / 100% discount / cancel /
  delete / group change / moved month) and the idempotent role data.
- `apps/api/test/lms/registry.int.spec.ts`: the `lms-subscription` model through the engine.
- `packages/shared/test/lms.spec.ts`: `academicMonths`, the status table, slot keys, permissions, kinds, routes.
