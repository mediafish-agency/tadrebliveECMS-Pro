/**
 * OWNER: P (privacy). WhatsApp retention (docs/WHATSAPP.md §6 «Retention», docs/PRIVACY.md R25–R28): run once a day per
 * center by the daily center pass (WhatsAppModule registers it with registerDailyCenterHook), on the pass's short-lived
 * pool, whether WhatsApp is on or not (data left from a connection switched off, or a center the platform no longer
 * lists, still ages out). What goes:
 *   R28 wa_otp_sends       rows older than WA_LIMITS.otpSendRetentionDays (7): no code and no number in them; a code
 *                          lives 5 minutes, its challenge (platform otp_challenges, R7) 7 days;
 *   R26 wa_webhook_events  Meta's raw events 7 days (WA_LIMITS.webhookEventRetentionDays) after they were processed, and
 *                          an event never processed (refused WA_EVENT_MAX_ATTEMPTS times, or stored while the center's
 *                          worker was not running) 7 days after it was received: the processor ignores any message or
 *                          status older than WA_LIMITS.webhookMaxAgeDays (7) anyway, and a template / account update it
 *                          missed is read back by «تحديث الحالة» / «اختبار الاتصال»;
 *   R27 wa_outbox          the login token of a portal link (`#t=<token>`, in every spelling the stored text masks:
 *                          @ecms/shared PORTAL_LOGIN_TOKEN_SCRUB_SQL, any case) in a TERMINAL row's payload / alt_payload is
 *                          masked (`#t=…`, the form M2 stores in wa_messages) once the row is older than the link's life
 *                          (PORTAL_LIMITS.loginLinkTtlHours, 24): a dead credential is never kept for the row's 30 days —
 *                          `updated_at` is left alone, so the 30-day clock does not move; terminal rows (sent, failed,
 *                          failed_unknown, cancelled, expired) are deleted 30 days (WA_LIMITS.outboxRetentionDays) after
 *                          their last update. A live row (queued, sending, in_doubt) is never touched;
 *   R25 wa_conversations   a conversation 12 months (WA_LIMITS.chatRetentionMonths) after its LAST message, with its
 *                          messages, media rows and outbox rows (the cascade) — its PRIVATE storage objects FIRST:
 *                          privateMedia().delete of its wa_media.storage_key, each object then checked gone (head) before
 *                          its wa_media row is deleted, and the conversation row only once none of its media rows holds a
 *                          stored key any more. An object that cannot be removed keeps its row and its conversation for
 *                          the next run (`objectsLeft`; the run then throws, so the daily pass logs it). A conversation
 *                          with a live outbox row waits for that send. A key outside the center's own prefix
 *                          (privateWaPrefix) is never deleted: its row loses the key (status failed, error
 *                          `retention_foreign_key`, a warning) so the conversation can go. A message arriving while its old
 *                          conversation is purged keeps the conversation (the DELETE re-checks last_message_at); files
 *                          already removed stay removed (they were past the 12 months);
 *   —   wa_optouts, wa_settings, wa_templates: the center's own records, never purged by time («إيقاف الرسائل لهذا
 *       الرقم» must outlive any conversation); reminder_log rows stay (wa_message_id becomes null: the FK's SET NULL;
 *       the message's status is kept in reminder_log.wa_status first, so a refused send stays «not sent»).
 * Bounded: rows go in batches (one short transaction a batch, local lock_timeout / statement_timeout: a batch that meets a
 * lock gives up instead of queueing), at most WA_RETENTION.maxBatches batches a rule, and the whole run stops at
 * WA_RETENTION.budgetMs; what is left is taken the next day (`done: false`). Conversations go WA_RETENTION.conversationBatch
 * at a time with at most WA_RETENTION.objectBatch storage objects a batch (checked WA_RETENTION.headConcurrency at a
 * time), their media rows WA_RETENTION.mediaRowChunk per statement (each deleted media row is a foreign-key check on
 * wa_messages.media_id). The order (codes, events, the outbox, then the conversations) shrinks the outbox before the
 * conversations cascade into it. Idempotent: a second run the same day deletes nothing more. A rule that fails does not
 * stop the others; the run then throws one error naming them (the daily pass logs it); what was deleted stays deleted.
 */
import { performance } from 'node:perf_hooks';
import { PORTAL_LIMITS, PORTAL_LOGIN_TOKEN_SCRUB_SQL, WA_LIMITS } from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import { assertObjectKey, privateMedia, privateWaPrefix, type ObjectStore } from '../core/storage/object-store.js';
import type { TenantConn } from '../db/types.js';
import { keepWaStatusSql } from '../modules/reminders/reminders.service.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The WhatsApp retention periods (WA_LIMITS' / PORTAL_LIMITS') and the purge's bounds (P's). */
export const WA_RETENTION = {
  /** R25: after the conversation's last message */
  chatMonths: WA_LIMITS.chatRetentionMonths,
  /** R26: after processing, or after receipt for an event never processed */
  webhookEventDays: WA_LIMITS.webhookEventRetentionDays,
  /** R27: a terminal outbox row, after its last update */
  outboxDays: WA_LIMITS.outboxRetentionDays,
  /** R27: a portal login token in a terminal outbox row is masked once the row is older than the link's life */
  tokenScrubHours: PORTAL_LIMITS.loginLinkTtlHours,
  /** R28 */
  otpSendDays: WA_LIMITS.otpSendRetentionDays,
  /** rows deleted (or masked) by one statement */
  batchSize: 2000,
  /** conversations considered by one batch */
  conversationBatch: 50,
  /** storage objects removed by one batch */
  objectBatch: 100,
  /** wa_media rows deleted by one statement (each finds its messages' media_id through wa_messages_media_idx, tenant 0016) */
  mediaRowChunk: 25,
  /** objects checked at once after a delete */
  headConcurrency: 4,
  /** batches per rule and run */
  maxBatches: 50,
  /** the whole run, per center */
  budgetMs: 20_000,
  /** per batch (SET LOCAL): never queue behind a live request's lock, never run long */
  lockTimeout: '2s',
  statementTimeout: '15s',
} as const;

export interface WaPurgeCounts {
  /** R25: conversations deleted (with their messages, media rows and outbox rows) */
  conversations: number;
  /** R25: private storage objects removed (checked gone) */
  objects: number;
  /** R25: objects that could not be removed this run: kept, with their rows and conversation, for the next run */
  objectsLeft: number;
  /** R27: terminal outbox rows deleted */
  outbox: number;
  /** R27: terminal outbox rows whose login token was masked */
  scrubbed: number;
  /** R26 */
  webhookEvents: number;
  /** R28 */
  otpSends: number;
  /** false when a bound (maxBatches, the time budget) or a failure left work for the next run */
  done: boolean;
}

export interface WaPurgeOptions {
  batchSize?: number;
  conversationBatch?: number;
  objectBatch?: number;
  mediaRowChunk?: number;
  maxBatches?: number;
  budgetMs?: number;
  /** milliseconds, monotonic (tests) */
  clock?: () => number;
  /** the private store (tests; default privateMedia()) */
  store?: ObjectStore;
}

type RowRule = Exclude<keyof WaPurgeCounts, 'conversations' | 'objects' | 'objectsLeft' | 'done'>;

/** The terminal statuses of wa_outbox, written as the partial index wa_outbox_terminal_idx states them (so it is used). */
const TERMINAL = sql.raw(`status in ('sent', 'failed', 'failed_unknown', 'cancelled', 'expired')`);
/**
 * A portal login token in a stored payload, in every spelling the stored text masks (maskPortalLoginToken: `#t=`, `#T=`,
 * `%23t%3D`, `#x=1&t=`, twice encoded…), case-insensitive, and its masked form (`#t=…`): the shared pattern (Q5-R1).
 */
const TOKEN_RE = PORTAL_LOGIN_TOKEN_SCRUB_SQL.pattern;
const TOKEN_MASK = PORTAL_LOGIN_TOKEN_SCRUB_SQL.replacement;

const at = (d: Date): SQL => sql`${d.toISOString()}::timestamptz`;
const ints = (v: readonly number[]): SQL => sql`${sql.param(v)}::int[]`;
const texts = (v: readonly string[]): SQL => sql`${sql.param(v)}::text[]`;
const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);
const monthsBefore = (now: Date, months: number): Date => {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

/** The row rules (one statement each that changes at most `n` rows and reports how many), in order. */
function rowRules(now: Date): { key: RowRule; name: string; batch: (n: number) => SQL }[] {
  const otpBefore = at(daysBefore(now, WA_RETENTION.otpSendDays));
  const eventsBefore = at(daysBefore(now, WA_RETENTION.webhookEventDays));
  const scrubBefore = at(new Date(now.getTime() - WA_RETENTION.tokenScrubHours * HOUR_MS));
  const outboxBefore = at(daysBefore(now, WA_RETENTION.outboxDays));
  return [
    {
      key: 'otpSends', name: 'wa_otp_sends',
      batch: (n) => sql`delete from wa_otp_sends where id in (
        select id from wa_otp_sends where created_at < ${otpBefore} order by created_at limit ${n})`,
    },
    {
      key: 'webhookEvents', name: 'wa_webhook_events (processed)',
      batch: (n) => sql`delete from wa_webhook_events where id in (
        select id from wa_webhook_events where processed_at is not null and processed_at < ${eventsBefore} order by processed_at limit ${n})`,
    },
    {
      // the processor re-checks `processed_at is null` under its row lock: an event it is applying right now makes this
      // batch wait (lock_timeout), never vanish under it
      key: 'webhookEvents', name: 'wa_webhook_events (never processed)',
      batch: (n) => sql`delete from wa_webhook_events where id in (
        select id from wa_webhook_events where processed_at is null and received_at < ${eventsBefore} order by received_at limit ${n})`,
    },
    {
      // the jsonb text is rewritten: a token is base64url (no quote, no backslash), so the result is valid JSON
      key: 'scrubbed', name: 'wa_outbox (login tokens)',
      batch: (n) => sql`update wa_outbox set
          payload = regexp_replace(payload::text, ${TOKEN_RE}, ${TOKEN_MASK}, 'gi')::jsonb,
          alt_payload = case when alt_payload is null then null else regexp_replace(alt_payload::text, ${TOKEN_RE}, ${TOKEN_MASK}, 'gi')::jsonb end
        where id in (
          select id from wa_outbox where ${TERMINAL} and created_at < ${scrubBefore}
            and (payload::text ~* ${TOKEN_RE} or coalesce(alt_payload::text, '') ~* ${TOKEN_RE})
          order by id limit ${n})
          and ${TERMINAL}`,
    },
    {
      key: 'outbox', name: 'wa_outbox',
      batch: (n) => sql`delete from wa_outbox where id in (
        select id from wa_outbox where ${TERMINAL} and updated_at < ${outboxBefore} order by updated_at limit ${n})
        and ${TERMINAL}`,
    },
  ];
}

/** A failure's own words (the driver's message, not drizzle's «Failed query: <the whole statement>»). */
const reason = (e: unknown): string => {
  const cause = (e as { cause?: unknown } | null)?.cause;
  return cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
};

/** One statement in its own short transaction (after `first`, when given), with local lock / statement timeouts; the rows it changed. */
async function runBatch(conn: TenantConn, statement: SQL, first?: SQL): Promise<number> {
  return conn.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${WA_RETENTION.lockTimeout}, true), set_config('statement_timeout', ${WA_RETENTION.statementTimeout}, true)`);
    if (first) await tx.execute(first);
    return (await tx.execute(statement)).rowCount ?? 0;
  });
}

async function select<T>(conn: TenantConn, statement: SQL): Promise<T[]> {
  return conn.transaction(async (tx) => {
    await tx.execute(sql`select set_config('statement_timeout', ${WA_RETENTION.statementTimeout}, true)`);
    return (await tx.execute(statement)).rows as T[];
  });
}

/** `fn` over `items`, at most `n` at once, results in order. */
async function mapLimit<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** Whether a key's object is gone from the store (a store that does not answer: not proven gone). */
async function gone(store: ObjectStore, key: string): Promise<boolean> {
  try {
    return (await store.head(key)) === null;
  } catch {
    return false;
  }
}

interface Bounds {
  batchSize: number;
  conversationBatch: number;
  objectBatch: number;
  mediaRowChunk: number;
  maxBatches: number;
  clock: () => number;
  deadline: number;
  /** resolved only when a batch has objects (a store that cannot be built fails this rule alone) */
  store: () => ObjectStore;
}

/**
 * R25 (see the file comment). Adds to `result`; throws when the store removed nothing of a batch that had objects (it is
 * then not answering: the rest waits for the next run) or when a statement failed.
 */
async function purgeConversations(conn: TenantConn, tenantId: number, now: Date, b: Bounds, result: WaPurgeCounts): Promise<void> {
  const before = at(monthsBefore(now, WA_RETENTION.chatMonths));
  const prefix = privateWaPrefix(tenantId);
  // a conversation with a live send (queued, sending, in doubt) waits for it
  const expired = sql`c.last_message_at < ${before}
    and not exists (select 1 from wa_outbox o where o.conversation_id = c.id and o.status in ('queued', 'sending', 'in_doubt'))`;
  /** conversations whose objects could not all be removed this run (not selected again until the next run) */
  const kept = new Set<number>();
  for (let i = 0; ; i++) {
    if (i >= b.maxBatches || b.clock() >= b.deadline) {
      result.done = false;
      return;
    }
    const convs = (await select<{ id: number }>(conn, sql`select c.id from wa_conversations c
      where ${expired} and not (c.id = any(${ints([...kept])}))
      order by c.last_message_at, c.id limit ${b.conversationBatch}`)).map((r) => Number(r.id));
    if (!convs.length) return;

    let removed = 0;
    let tried = 0;
    const media = await select<{ id: number; conversation_id: number; key: string }>(conn, sql`select id, conversation_id, storage_key as key
      from wa_media where conversation_id = any(${ints(convs)}) and storage_key is not null order by conversation_id, id limit ${b.objectBatch}`);
    if (media.length) {
      const own = media.filter((m) => m.key.startsWith(prefix) && validKey(m.key));
      const foreign = media.filter((m) => !own.includes(m));
      if (foreign.length) {
        // never another center's object (nor a path no store would accept): the row loses the key, the object is left
        console.warn(JSON.stringify({ level: 'warn', msg: 'whatsapp retention: media key outside the center prefix left alone', tenant: tenantId, media: foreign.map((m) => m.id) }));
        await runBatch(conn, sql`update wa_media set storage_key = null, status = 'failed', error = 'retention_foreign_key'
          where id = any(${ints(foreign.map((m) => Number(m.id)))})`);
      }
      tried = own.length;
      if (own.length) {
        const store = b.store();
        await store.delete(own.map((m) => m.key));
        const checked = await mapLimit(own, WA_RETENTION.headConcurrency, (m) => gone(store, m.key));
        const done = own.filter((_, k) => checked[k]);
        for (const m of own.filter((_, k) => !checked[k])) kept.add(Number(m.conversation_id));
        // the row of each object proven gone (only while it still holds that key)
        for (let k = 0; k < done.length; k += b.mediaRowChunk) {
          const chunk = done.slice(k, k + b.mediaRowChunk);
          await runBatch(conn, sql`delete from wa_media m using unnest(${ints(chunk.map((x) => Number(x.id)))}, ${texts(chunk.map((x) => x.key))}) as v(id, key)
            where m.id = v.id and m.storage_key = v.key`);
        }
        removed = done.length;
        result.objects += removed;
        result.objectsLeft += own.length - removed;
      }
    }

    // every conversation of the batch that holds no stored object any more (and is still expired, with no live send);
    // their `wa_api` reminders keep the message's status first (a refused send stays «not sent»: Q5-R4)
    const n = await runBatch(conn, sql`delete from wa_conversations c where c.id = any(${ints(convs)}) and ${expired}
      and not exists (select 1 from wa_media m where m.conversation_id = c.id and m.storage_key is not null)`,
    keepWaStatusSql(ints(convs)));
    result.conversations += n;
    if (tried > 0 && removed === 0 && n === 0) {
      result.done = false;
      throw new Error(`the private store removed none of ${tried} object(s); kept for the next run`);
    }
    // no progress on a conversation (a send queued or a message arrived meanwhile): not selected again this run
    if (n === 0 && removed === 0) for (const id of convs) kept.add(id);
  }
}

const validKey = (key: string): boolean => {
  try {
    assertObjectKey(key);
    return true;
  } catch {
    return false;
  }
};

/**
 * Purge one center's WhatsApp data (the rules above), as of `now`. `tenantId` = the center's id: its private storage
 * prefix. Throws after trying every rule when one of them failed (the message names them); what was deleted stays deleted.
 */
export async function purgeWhatsappData(conn: TenantConn, tenantId: number, now: Date = new Date(), opts: WaPurgeOptions = {}): Promise<WaPurgeCounts> {
  const clock = opts.clock ?? (() => performance.now());
  const b: Bounds = {
    batchSize: Math.max(1, opts.batchSize ?? WA_RETENTION.batchSize),
    conversationBatch: Math.max(1, opts.conversationBatch ?? WA_RETENTION.conversationBatch),
    objectBatch: Math.max(1, opts.objectBatch ?? WA_RETENTION.objectBatch),
    mediaRowChunk: Math.max(1, opts.mediaRowChunk ?? WA_RETENTION.mediaRowChunk),
    maxBatches: Math.max(1, opts.maxBatches ?? WA_RETENTION.maxBatches),
    clock,
    deadline: clock() + (opts.budgetMs ?? WA_RETENTION.budgetMs),
    store: () => opts.store ?? privateMedia(),
  };
  const result: WaPurgeCounts = { conversations: 0, objects: 0, objectsLeft: 0, outbox: 0, scrubbed: 0, webhookEvents: 0, otpSends: 0, done: true };
  const failed: string[] = [];
  for (const rule of rowRules(now)) {
    try {
      for (let i = 0; ; i++) {
        if (i >= b.maxBatches || clock() >= b.deadline) {
          result.done = false;
          break;
        }
        const n = await runBatch(conn, rule.batch(b.batchSize));
        result[rule.key] += n;
        if (n < b.batchSize) break;
      }
    } catch (e) {
      result.done = false;
      failed.push(`${rule.name}: ${reason(e)}`);
    }
  }
  try {
    await purgeConversations(conn, tenantId, now, b, result);
  } catch (e) {
    result.done = false;
    failed.push(`wa_conversations: ${reason(e)}`);
  }
  if (result.objectsLeft > 0 && !failed.some((f) => f.startsWith('wa_conversations'))) {
    result.done = false;
    failed.push(`wa_conversations: ${result.objectsLeft} storage object(s) could not be removed; kept for the next run`);
  }
  if (failed.length) throw new WaRetentionError(failed, result);
  return result;
}

/** A run with a failed rule: every rule was tried; `counts` = what this run did. */
export class WaRetentionError extends Error {
  constructor(readonly failures: readonly string[], readonly counts: WaPurgeCounts) {
    super(`whatsapp retention: ${failures.join('; ')}`);
    this.name = 'WaRetentionError';
  }
}
