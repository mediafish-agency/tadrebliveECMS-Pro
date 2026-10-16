/**
 * Q5 area 3 (money / message safety, the OTP route) — helpers of safety.int.spec.ts and otp.int.spec.ts on top of the
 * QA world (qa-world.ts; never edited): a Graph client whose fetch a test can wrap (a slow Meta, a 200 without a message
 * id, the request bodies Meta got), a center connection that fails chosen statements (a database error at one exact
 * place), a drain that keeps the process's pair-spacing memory, the real attendance / exam save paths (the automatic
 * sends' seams), a signed status webhook with any opaque ref.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { AttendanceMark } from '@ecms/shared';
import { runInTx } from '../../../src/core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../../src/db/types.js';
import { saveAttendance, saveStudentMarks } from '../../../src/modules/attendance/attendance.service.js';
import { setExamPublished } from '../../../src/modules/marks/exams.service.js';
import { WaGraphClient, setWaGraphFactoryForTests } from '../../../src/whatsapp/core/graph.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { ACCOUNT_A, ACCOUNT_B, V, inCenter, rowsOf, sql, type QaCenter, type QaWorld } from './qa-world.js';

export type FetchWrap = (url: URL, init: RequestInit, real: typeof fetch) => Promise<Response>;

/** Every Graph call goes through `wrap` (null: the world's plain client again). */
export function wrapGraphFetch(w: QaWorld, wrap: FetchWrap | null): void {
  const f: typeof fetch = wrap ? ((input, init) => wrap(new URL(String(input)), init ?? {}, fetch)) as typeof fetch : fetch;
  setWaGraphFactoryForTests((x) => new WaGraphClient({ ...x, baseUrl: w.meta.url, version: V, fetch: f }));
}

/** Is this a POST {phone}/messages (a send or a read receipt)? */
export const isMessagesPost = (url: URL, init: RequestInit): boolean => (init.method ?? 'GET') === 'POST' && url.pathname.endsWith('/messages');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export { sleep };

/** A slow Meta: every POST /messages answers after `ms` (it is processed at once, the answer waits). */
export const slowMessages = (ms: number): FetchWrap => async (url, init, real) => {
  const res = await real(url, init);
  if (isMessagesPost(url, init)) await sleep(ms);
  return res;
};

const dialect = new PgDialect({ casing: 'snake_case' });
/** The SQL text of a drizzle statement. */
export const sqlText = (q: unknown): string => {
  if (typeof q === 'string') return q;
  const s = q as { getSQL?: () => SQL };
  try {
    return dialect.sqlToQuery((s.getSQL ? s.getSQL() : q) as SQL).sql;
  } catch {
    return '';
  }
};

/**
 * The center's connection, except that `execute` of a statement matching `fails` throws a database error (and, with
 * `selectDistinctFails`, every drizzle selectDistinct — waState's template read). Transactions opened on it run on the
 * real connection.
 */
export function faultyConn(c: QaCenter, o: { fails?: (text: string) => boolean; selectDistinctFails?: boolean }): { conn: TenantConn; hits: () => number } {
  let hits = 0;
  const target = c.db as unknown as Record<string | symbol, unknown>;
  const conn = new Proxy(target, {
    get(t, p) {
      const v = Reflect.get(t, p, t);
      if (p === 'execute') {
        return async (q: unknown) => {
          if (o.fails?.(sqlText(q))) {
            hits++;
            throw Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' });
          }
          return (v as (q: unknown) => Promise<unknown>).call(t, q);
        };
      }
      if (p === 'selectDistinct' && o.selectDistinctFails) {
        return () => {
          hits++;
          throw Object.assign(new Error('could not read block in file'), { code: 'XX001' });
        };
      }
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  }) as unknown as TenantConn;
  return { conn, hits: () => hits };
}

/** One worker pass that KEEPS the process's pair-spacing memory (qa-world's drain() forgets it). */
export const rawDrain = (c: QaCenter, o: { conn?: TenantConn; tenant?: TenantRecord; probe?: boolean } = {}) =>
  drainWaCenter(o.conn ?? c.conn, o.tenant ?? c.tenant, { minGapMs: 0, ...(o.probe ? { probe: true } : {}) });

/** The sheet's save (PUT /api/sessions/:id/attendance) in a request of the center: the automatic absences' seam. */
export const saveSheet = (c: QaCenter, sessionId: number, marks: AttendanceMark[]) =>
  inCenter(c, () => runInTx((tx) => saveAttendance(tx, sessionId, marks, null, c.users.admin, marks.map((m) => m.studentId))));

/** Session marks saved (the results' seam). */
export const saveMarks = (c: QaCenter, sessionId: number, studentId: number, marks: { recitation?: number | null; homework?: number | null }) =>
  inCenter(c, () => runInTx((tx) => saveStudentMarks(tx, sessionId, studentId, marks, null)));

/** Publish / unpublish an exam (the exams' seam). */
export const publishExam = (c: QaCenter, examId: number, on = true) =>
  inCenter(c, () => runInTx((tx) => setExamPublished(tx, examId, on, null, { userId: c.users.admin, ip: null })));

/** The outbox of a center with each row's message. */
export const outboxOf = (c: QaCenter) => rowsOf(c, sql`select o.id, o.idem_key, o.source, o.kind, o.status, o.last_error, o.phone_e164, o.payload,
    o.attempts, o.lock_token, o.due_at, extract(epoch from (o.due_at - now()))::float8 as due_in, o.message_id, m.status as m_status, m.error_title,
    m.wamid, m.body
  from wa_outbox o left join wa_messages m on m.id = o.message_id order by o.id`);

/** A signed `messages` status webhook from Meta to the center's hook (any wamid, any opaque ref). */
export function statusWebhook(w: QaWorld, side: 'a' | 'b', st: { wamid: string; status: string; opaque?: string; errorCode?: number; to?: string }) {
  const acc = side === 'a' ? ACCOUNT_A : ACCOUNT_B;
  const s: Record<string, unknown> = { id: st.wamid, status: st.status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: st.to ?? '201000000000' };
  if (st.opaque) s['biz_opaque_callback_data'] = st.opaque;
  if (st.status === 'failed') s['errors'] = [{ code: st.errorCode ?? 131026, title: 'Message failed', message: 'Message failed' }];
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ id: acc.wabaId, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '201000000001', phone_number_id: acc.phoneNumberId }, statuses: [s] } }] }],
  };
  return w.control<{ status: number | null }>('/__webhook', { payload, appId: acc.appId });
}

/** The fake's POST /messages calls (sends and read receipts) of an account. */
export const messageCalls = async (w: QaWorld, phoneNumberId = ACCOUNT_A.phoneNumberId): Promise<any[]> =>
  (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path === `/${phoneNumberId}/messages`);
