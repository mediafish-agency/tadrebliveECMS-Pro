/**
 * A stateful stand-in for the LMS developer API (addon `mf_lms_api_developer`, docs/API.md), for tests and e2e.
 * Self-contained (only node: built-ins), so Node 22 runs it directly (types are stripped):
 *
 *   node apps/api/test/lms/fake-lms-server.ts --port 3398
 *   API: LMS_API_URL=http://127.0.0.1:3398/lms/api/developer ECMS_SECRET_KEY=… LMS_OFF_GRACE_SEC=0 LMS_SWEEP_MS=2000
 *
 * The integration specs use the same class in-process (test/lms/fake-lms.ts wraps it as a `fetch`).
 *
 * BEHAVIOUR — production-like and STATEFUL in BOTH environments (unlike the real `test` environment, which answers
 * from fixtures): every create makes a new subscription (ids 8001, 8002, …), suspend / unsuspend / remove change it.
 *   - Credentials: any public key starting `pk_lmsdev_` with any non-empty secret, except the secret `wrong-secret`
 *     (→ 401 «Invalid API credentials.»). `/__config {secret}` pins one exact secret instead.
 *   - Instances: 1001 «Demo Academy», 1002 «Sandbox Campus». Catalog: the addon's fixture catalog — 9001 Physics 101
 *     (groups 9501, 9502), 9002 Chemistry Basics, 9003 Algebra I (group 9503), 9004 Algebra II, 9005 Calculus.
 *     9001–9003 are `fixed_duration` (a period = the course dates: a second create for the same account, course and
 *     group overlaps → 409 already_subscribed naming our subscription); 9004–9005 are `subscribe_duration` (rolling: a
 *     month chained from the latest end, never overlapping).
 *   - Accounts: the fixtures 10000000001 + 10000000002 (both on phone +201000000001: ambiguous), 10000000003 (email
 *     nour.adel@example.com), plus whatever `/__accounts` seeds. Phones match in any form (01…, +201…, 00201…).
 *     (10000000003, 9003, 9503) always answers 409 with `subscription_id: null` (not ours), like the real fixture.
 *   - Idempotency: every write needs `idempotency_key` (1–128). Same key + same params → the stored answer with
 *     `replayed: true`; same key + other params → 409 key conflict. Identical writes (same account, course, group; or
 *     same subscription + callname) within 120 s are collapsed: the first answer is replayed and stored under the new
 *     key. Keys are remembered 24 h (fake clock).
 *   - Remove: within 7 days of creation (fake clock) and not billed, else 409 (window / billed); a removed id is gone
 *     (404). Suspend twice → 409 already suspended; unsuspend when not suspended → 409 not suspended.
 *   - Production: allowed unless `/__config {productionEnabled:false}` (→ 403).
 *
 * SEEDING / CONTROL API (JSON; for e2e — agent B):
 *   POST /__reset                       everything back to the start (subscriptions, keys, calls, accounts, faults,
 *                                        config, clock)
 *   POST /__accounts  {phone?, email?, accountNumber, displayName?, nid?, role?} or an array of them
 *                                        add accounts (role default 'students'); GET /__accounts lists them
 *   GET  /__calls                        every call so far: [{at, callname, environment, data, code, replayed, message}]
 *                                        (`data` is the request's data; the secret is never recorded)
 *   GET  /__calls?callname=create_subscription   only that call
 *   GET  /__subscriptions                [{id, accountNumber, courseId, groupId, startDate, endDate, suspended,
 *                                         removed, billed, createdAt}]
 *   POST /__config    {productionEnabled?, subscriptionsEnabled?, secret?, unsupportedCourses?: number[],
 *                      ambiguousAccountNumbers?: string[]}
 *   POST /__clock     {advanceSec}       move the fake clock (removal window, 120 s collapse, 24 h keys)
 *   POST /__billed    {subscriptionId}   the month of that subscription is billed (remove → 409 billed)
 *   POST /__fail      {callname?, mode: 'http'|'nonjson'|'drop'|'delay'|'timeout'|'network'|'rpc'|'answer', applied?: boolean,
 *                      delayMs?: number, times?: number, code?: number, message?: string}
 *                     the next matching call(s) fail; `applied: true` runs the call first (the LMS acted, the
 *                     answer was lost). Over HTTP 'timeout' and 'network' behave like 'drop' (socket closed). 'rpc'
 *                     answers a JSON-RPC error; 'answer' answers {code, message} as a business error without running
 *                     anything (the gateway's 401 / 403 / 400, before the idempotency ledger).
 *   GET  /__health                       {ok: true}
 */
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export type FakeMode = 'http' | 'nonjson' | 'drop' | 'delay' | 'timeout' | 'network' | 'rpc' | 'answer';

export interface FakeFault {
  callname?: string;
  mode: FakeMode;
  /** run the call (state changes) before failing the answer */
  applied?: boolean;
  delayMs?: number;
  /** how many calls it applies to (default 1) */
  times?: number;
  /** mode 'answer': this business error instead (answered before the idempotency ledger, like a 401 / 403 / 400) */
  code?: number;
  message?: string;
}

export interface FakeAccountSeed {
  phone?: string | null;
  email?: string | null;
  accountNumber: string;
  displayName?: string | null;
  nid?: string | null;
  role?: string;
  educationGrade?: string | null;
}

export interface FakeConfig {
  productionEnabled: boolean;
  subscriptionsEnabled: boolean;
  /** when set, the only accepted secret */
  secret: string | null;
  unsupportedCourses: number[];
  ambiguousAccountNumbers: string[];
}

export interface FakeCall {
  at: string;
  callname: string;
  environment: string | null;
  data: Record<string, unknown>;
  code: number;
  replayed: boolean;
  message: string | null;
}

export interface FakeSubscription {
  id: number;
  accountNumber: string;
  courseId: number;
  groupId: number | null;
  type: 'fixed_duration' | 'subscribe_duration';
  startDate: string;
  endDate: string;
  suspended: boolean;
  removed: boolean;
  billed: boolean;
  createdAt: number;
}

interface Envelope {
  code: number;
  status: 'success' | 'error';
  message?: string;
  data: Record<string, unknown>;
  environment?: string | null;
  schema_version?: string;
  replayed?: boolean;
}

interface KeyEntry {
  fingerprint: string;
  envelope: Envelope | null;
  at: number;
  naturalKey: string | null;
}

interface NaturalEntry {
  envelope: Envelope;
  until: number;
}

const INSTANCES = [{ id: 1001, name: 'Demo Academy' }, { id: 1002, name: 'Sandbox Campus' }];
const CATEGORIES = [
  { id: 5001, name: 'Science', complete_name: 'Science', parent_id: null, last_sync: '2026-01-01T00:00:00Z' },
  { id: 5002, name: 'Mathematics', complete_name: 'Mathematics', parent_id: null, last_sync: '2026-01-01T00:00:00Z' },
  { id: 5003, name: 'Algebra', complete_name: 'Mathematics / Algebra', parent_id: 5002, last_sync: '2026-01-01T00:00:00Z' },
];
const COURSES = [
  { id: 9001, name: 'Physics 101', short_name: 'PHY101', display_name: 'Physics 101', category_id: 5001, groups: [{ id: 9501, name: 'Group A' }, { id: 9502, name: 'Group B' }], start_date: '2026-02-01T08:00:00Z', end_date: '2027-06-30T16:00:00Z', type: 'fixed_duration' },
  { id: 9002, name: 'Chemistry Basics', short_name: 'CHE101', display_name: 'Chemistry Basics', category_id: 5001, groups: [], start_date: '2026-02-01T08:00:00Z', end_date: '2027-06-30T16:00:00Z', type: 'fixed_duration' },
  { id: 9003, name: 'Algebra I', short_name: 'ALG101', display_name: 'Algebra I', category_id: 5003, groups: [{ id: 9503, name: 'Morning Group' }], start_date: '2026-02-15T08:00:00Z', end_date: '2027-07-15T16:00:00Z', type: 'fixed_duration' },
  { id: 9004, name: 'Algebra II', short_name: 'ALG201', display_name: 'Algebra II', category_id: 5003, groups: [], start_date: '2026-02-15T08:00:00Z', end_date: '2027-07-15T16:00:00Z', type: 'subscribe_duration' },
  { id: 9005, name: 'Calculus', short_name: 'CAL301', display_name: 'Calculus', category_id: 5002, groups: [], start_date: '2026-03-01T08:00:00Z', end_date: null, type: 'subscribe_duration' },
] as const;
const FIXTURE_ACCOUNTS: FakeAccountSeed[] = [
  { accountNumber: '10000000001', displayName: 'Yara Hassan', phone: '+201000000001', email: 'yara.hassan@example.com', nid: '30004181200123', educationGrade: 'Grade 10' },
  { accountNumber: '10000000002', displayName: 'Omar Hassan', phone: '+201000000001', email: 'omar.hassan@example.com', nid: null, educationGrade: 'Grade 7' },
  { accountNumber: '10000000003', displayName: 'Nour Adel', phone: null, email: 'nour.adel@example.com', nid: null, educationGrade: 'Grade 9' },
];
/** always 409 already_subscribed, not ours (the real fixture) */
const BLOCKED = '10000000003:9003:9503';

const MSG = {
  missingCreds: 'Missing API credentials.',
  badCreds: 'Invalid API credentials.',
  prod: 'Production access is not enabled for this account.',
  subsDisabled: 'Subscription creation is not enabled for this account.',
  badCall: 'Invalid call name.',
  badEnv: "Invalid environment. Use 'test' or 'production'.",
  badData: 'data must be an object.',
  unknownCall: 'Unknown call name.',
  badInstanceId: 'instance_id is required and must be an integer.',
  instanceNotFound: 'Instance not found for this account.',
  badIdentifier: 'identifier is required and must be a phone number or an email.',
  badLimitType: 'limit must be an integer.',
  badLimitRange: 'limit must be between 1 and 200.',
  badOffsetType: 'offset must be an integer.',
  badOffsetRange: 'offset must be a positive integer or zero.',
  badKey: 'idempotency_key is required and must be a string of 1 to 128 characters.',
  keyConflict: 'This idempotency_key was already used with different parameters.',
  badAccount: 'account_number is required and must be a string.',
  noStudent: 'No student account matches this account number.',
  ambiguous: 'More than one account matches this account number. Contact support.',
  badCourse: 'course_id is required and must be an integer.',
  courseNotFound: 'Course not found for this instance.',
  courseNotSupported: 'This course is not available for subscription through the integration.',
  badGroup: 'group_id must be an integer.',
  groupRequired: 'group_id is required for this course.',
  groupNotFound: 'Group not found for this course.',
  overlap: 'This student already has an active subscription for this course that overlaps the requested period.',
  badSub: 'subscription_id is required and must be an integer.',
  subNotFound: 'Subscription not found for this account.',
  billed: 'This subscription has already been billed and can no longer be removed.',
  window: 'This subscription can no longer be removed. Removal is only possible within 7 days of its creation.',
  alreadySuspended: 'This subscription is already suspended.',
  notSuspended: 'This subscription is not suspended.',
};

const DAY_MS = 86_400_000;
const COLLAPSE_MS = 120_000;
const KEY_TTL_MS = DAY_MS;
const REMOVE_WINDOW_MS = 7 * DAY_MS;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const ok = (data: Record<string, unknown>): Envelope => ({ code: 200, status: 'success', data });
const err = (code: number, message: string, data: Record<string, unknown> = {}): Envelope => ({ code, status: 'error', message, data });
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** A phone in any common Egyptian form → +20…; an email → lower case; anything else trimmed. */
export function normalizeIdentifier(raw: string): string {
  const s = raw.trim();
  if (s.includes('@')) return s.toLowerCase();
  let d = s.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (/^0\d{10}$/.test(d)) d = '+20' + d.slice(1);
  if (/^20\d{10}$/.test(d)) d = '+' + d;
  return d;
}

function addMonthIso(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m, Math.min(d, 28)));
  return t.toISOString().slice(0, 10);
}

function fingerprint(data: Record<string, unknown>): string {
  const body: Record<string, unknown> = {};
  for (const k of Object.keys(data).sort()) if (k !== 'idempotency_key') body[k] = data[k];
  return JSON.stringify(body);
}

export class FakeLms {
  config: FakeConfig = FakeLms.defaultConfig();
  calls: FakeCall[] = [];
  subscriptions = new Map<number, FakeSubscription>();
  faults: FakeFault[] = [];
  /** fake clock offset added to Date.now() */
  private offsetMs = 0;
  private accounts: FakeAccountSeed[] = [...FIXTURE_ACCOUNTS];
  private keys = new Map<string, KeyEntry>();
  private natural = new Map<string, NaturalEntry>();
  private nextId = 8001;

  static defaultConfig(): FakeConfig {
    return { productionEnabled: true, subscriptionsEnabled: true, secret: null, unsupportedCourses: [], ambiguousAccountNumbers: [] };
  }

  now(): number {
    return Date.now() + this.offsetMs;
  }

  advance(sec: number): void {
    this.offsetMs += sec * 1000;
  }

  reset(): void {
    this.config = FakeLms.defaultConfig();
    this.calls = [];
    this.subscriptions.clear();
    this.faults = [];
    this.offsetMs = 0;
    this.accounts = [...FIXTURE_ACCOUNTS];
    this.keys.clear();
    this.natural.clear();
    this.nextId = 8001;
  }

  seedAccounts(list: FakeAccountSeed | FakeAccountSeed[]): void {
    for (const a of Array.isArray(list) ? list : [list]) {
      if (!a || typeof a.accountNumber !== 'string' || !/^\d{6,20}$/.test(a.accountNumber)) throw new Error('accountNumber: 6–20 digits');
      this.accounts = this.accounts.filter((x) => !(x.accountNumber === a.accountNumber && (x.phone ?? null) === (a.phone ?? null) && (x.email ?? null) === (a.email ?? null)));
      this.accounts.push({ role: 'students', ...a });
    }
  }

  listAccounts(): FakeAccountSeed[] {
    return this.accounts.map((a) => ({ ...a }));
  }

  markBilled(subscriptionId: number): void {
    const s = this.subscriptions.get(subscriptionId);
    if (s) s.billed = true;
  }

  /** Calls of one name (or all). */
  callsOf(callname?: string): FakeCall[] {
    return callname ? this.calls.filter((c) => c.callname === callname) : [...this.calls];
  }

  /** The next fault for this call, consumed. */
  takeFault(callname: string): FakeFault | null {
    const i = this.faults.findIndex((f) => !f.callname || f.callname === callname);
    if (i < 0) return null;
    const f = this.faults[i]!;
    const left = (f.times ?? 1) - 1;
    if (left <= 0) this.faults.splice(i, 1);
    else this.faults[i] = { ...f, times: left };
    return f;
  }

  /** A business error answered before the ledger (fault mode 'answer'): recorded as a call, nothing runs. */
  answerOf(body: unknown, f: FakeFault): Record<string, unknown> {
    const rpc = (body ?? {}) as { id?: unknown; params?: Record<string, unknown> };
    const p = rpc.params ?? {};
    const environment = typeof p['environment'] === 'string' ? p['environment'] : null;
    const env = err(f.code ?? 400, f.message ?? 'Invalid request.');
    env.environment = environment === 'test' || environment === 'production' ? environment : null;
    env.schema_version = '2.0';
    this.calls.push({
      at: new Date(this.now()).toISOString(), callname: String(p['callname'] ?? ''), environment,
      data: typeof p['data'] === 'object' && p['data'] ? { ...(p['data'] as Record<string, unknown>) } : {}, code: env.code, replayed: false,
      message: env.message ?? null,
    });
    return { jsonrpc: '2.0', id: rpc.id ?? null, result: env };
  }

  /**
   * Handle one JSON-RPC request body (already parsed) with its Authorization header. Returns the JSON-RPC response.
   */
  handle(body: unknown, authorization: string | null): Record<string, unknown> {
    const rpc = (body ?? {}) as { id?: unknown; params?: Record<string, unknown> };
    const id = rpc.id ?? null;
    if (!rpc || typeof rpc !== 'object' || !rpc.params || typeof rpc.params !== 'object') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } };
    }
    const p = rpc.params;
    const callname = typeof p['callname'] === 'string' ? p['callname'] : '';
    const environment = typeof p['environment'] === 'string' ? p['environment'] : null;
    const data = (p['data'] ?? {}) as Record<string, unknown>;
    const env = this.dispatch(p, authorization, callname, environment, data);
    env.environment = environment === 'test' || environment === 'production' ? environment : null;
    env.schema_version = '2.0';
    this.calls.push({
      at: new Date(this.now()).toISOString(), callname, environment, data: typeof data === 'object' && data ? { ...data } : {},
      code: env.code, replayed: env.replayed === true, message: env.message ?? null,
    });
    return { jsonrpc: '2.0', id, result: env };
  }

  private dispatch(p: Record<string, unknown>, authorization: string | null, callname: string, environment: string | null, data: Record<string, unknown>): Envelope {
    const secret = (authorization ?? '').replace(/^bearer\s+/i, '').trim();
    const publickey = typeof p['publickey'] === 'string' ? p['publickey'] : '';
    if (!publickey || !secret) return err(401, MSG.missingCreds);
    if (!/^[a-z0-9_]+$/.test(callname)) return err(400, MSG.badCall);
    const goodSecret = this.config.secret ? secret === this.config.secret : secret !== 'wrong-secret';
    if (!publickey.startsWith('pk_lmsdev_') || !goodSecret) return err(401, MSG.badCreds);
    if (environment !== 'test' && environment !== 'production') return err(400, MSG.badEnv);
    if (environment === 'production' && !this.config.productionEnabled) return err(403, MSG.prod);
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return err(400, MSG.badData);
    switch (callname) {
      case 'get_instances': return ok({ instances: INSTANCES.map((i) => ({ ...i })), total: INSTANCES.length });
      case 'get_catalog': return this.catalog(data);
      case 'get_accounts_by_user': return this.accountsByUser(data);
      case 'create_subscription':
      case 'suspend_subscription':
      case 'unsuspend_subscription':
      case 'remove_subscription':
        return this.write(callname, data);
      default: return err(404, MSG.unknownCall);
    }
  }

  private instanceError(data: Record<string, unknown>): Envelope | null {
    if (!isInt(data['instance_id'])) return err(400, MSG.badInstanceId);
    if (!INSTANCES.some((i) => i.id === data['instance_id'])) return err(404, MSG.instanceNotFound);
    return null;
  }

  private catalog(data: Record<string, unknown>): Envelope {
    const bad = this.instanceError(data);
    if (bad) return bad;
    const limit = data['limit'] === undefined ? 50 : data['limit'];
    const offset = data['offset'] === undefined ? 0 : data['offset'];
    if (!isInt(limit)) return err(400, MSG.badLimitType);
    if (limit < 1 || limit > 200) return err(400, MSG.badLimitRange);
    if (!isInt(offset)) return err(400, MSG.badOffsetType);
    if (offset < 0) return err(400, MSG.badOffsetRange);
    const page = COURSES.slice(offset, offset + limit).map(({ type: _type, groups, ...c }) => ({
      ...c, groups: groups.map((g) => ({ ...g })), language: 'en', enable_completion: true, last_sync: '2026-01-01T00:00:00Z',
    }));
    return ok({
      instance_id: data['instance_id'], categories: CATEGORIES.map((c) => ({ ...c })), courses: page,
      total_courses: COURSES.length, canLoadMore: offset + limit < COURSES.length, limit, offset,
    });
  }

  private accountsByUser(data: Record<string, unknown>): Envelope {
    const bad = this.instanceError(data);
    if (bad) return bad;
    const raw = data['identifier'];
    if (typeof raw !== 'string' || !raw.trim()) return err(400, MSG.badIdentifier);
    const ident = normalizeIdentifier(raw);
    const kind = ident.includes('@') ? 'email' : 'phone';
    const found = this.accounts.filter((a) => (kind === 'email' ? (a.email ?? '').toLowerCase() === ident : !!a.phone && normalizeIdentifier(a.phone) === ident));
    const accounts = found.map((a, i) => ({
      id: 7000 + i + 1, account_number: a.accountNumber, display_name: a.displayName ?? null, first_name: null, last_name: null,
      role: a.role ?? 'students', gender: null, phone: a.phone ?? null, email: a.email ?? null, birth_date: null, age: null,
      identification_number: a.nid ?? null, education_system: null, education_language: null, education_stage: null,
      education_grade: a.educationGrade ?? null, education_branch: null, created_at: '2026-01-05T09:15:00Z',
    }));
    return ok({ instance_id: data['instance_id'], identifier: raw.trim(), identifier_type: kind, accounts, total: accounts.length });
  }

  /** Writes: subscriptions gate, key, key replay / conflict, then the call. */
  private write(callname: string, data: Record<string, unknown>): Envelope {
    if (!this.config.subscriptionsEnabled) return err(403, MSG.subsDisabled);
    const key = typeof data['idempotency_key'] === 'string' ? data['idempotency_key'].trim() : '';
    if (!key || key.length > 128) return err(400, MSG.badKey);
    const now = this.now();
    for (const [k, v] of this.keys) if (now - v.at > KEY_TTL_MS) this.keys.delete(k);
    const kk = `${callname}|${key}`;
    const fp = fingerprint(data);
    const prev = this.keys.get(kk);
    if (prev) {
      if (prev.fingerprint !== fp) return err(409, MSG.keyConflict);
      if (prev.envelope) return { ...prev.envelope, replayed: true };
    }
    const entry: KeyEntry = { fingerprint: fp, envelope: null, at: prev?.at ?? now, naturalKey: null };
    this.keys.set(kk, entry);
    const result = this.run(callname, data, entry, now);
    if (result.status === 'success') entry.envelope = { ...result, replayed: undefined };
    return result;
  }

  /** Look for a recent identical success (120 s) of this natural key: its answer is replayed. */
  private collapse(callname: string, naturalKey: string, now: number): Envelope | null {
    const n = this.natural.get(`${callname}|${naturalKey}`);
    return n && n.until > now ? { ...n.envelope, replayed: true } : null;
  }

  private remember(callname: string, naturalKey: string, envelope: Envelope, now: number): void {
    this.natural.set(`${callname}|${naturalKey}`, { envelope, until: now + COLLAPSE_MS });
  }

  private run(callname: string, data: Record<string, unknown>, entry: KeyEntry, now: number): Envelope {
    if (callname === 'create_subscription') return this.create(data, entry, now);
    if (!isInt(data['subscription_id'])) return err(400, MSG.badSub);
    const s = this.subscriptions.get(data['subscription_id']);
    if (!s || s.removed) return err(404, MSG.subNotFound);
    const natural = `sub_id:${s.id}`;
    const replay = this.collapse(callname, natural, now);
    if (replay) return replay;
    const echo = { subscription_id: s.id, account_number: s.accountNumber, course_id: s.courseId, group_id: s.groupId };
    let out: Envelope;
    if (callname === 'suspend_subscription') {
      if (s.suspended) return err(409, MSG.alreadySuspended);
      s.suspended = true;
      out = ok({ ...echo, status: 'suspended', suspended_at: new Date(now).toISOString(), billable: true });
    } else if (callname === 'unsuspend_subscription') {
      if (!s.suspended) return err(409, MSG.notSuspended);
      s.suspended = false;
      out = ok({ ...echo, status: 'active', suspended_at: null, billable: true });
    } else {
      if (s.billed) return err(409, MSG.billed);
      if (now - s.createdAt > REMOVE_WINDOW_MS) return err(409, MSG.window);
      s.removed = true;
      out = ok({ ...echo, status: 'removed', removed_at: new Date(now).toISOString(), billable: false });
      // a removed subscription can be created again at once
      this.natural.delete(`create_subscription|sub:${s.accountNumber}:${s.courseId}:${s.groupId ?? 0}`);
    }
    entry.naturalKey = natural;
    this.remember(callname, natural, out, now);
    return out;
  }

  private create(data: Record<string, unknown>, entry: KeyEntry, now: number): Envelope {
    const bad = this.instanceError(data);
    if (bad) return bad;
    const raw = data['account_number'];
    const account = typeof raw === 'string' ? raw.replace(/\s+/g, '') : '';
    if (!account) return err(400, MSG.badAccount);
    const owners = this.accounts.filter((a) => a.accountNumber === account && (a.role ?? 'students') === 'students');
    if (!owners.length) return err(404, MSG.noStudent);
    if (this.config.ambiguousAccountNumbers.includes(account)) return err(409, MSG.ambiguous);
    if (!isInt(data['course_id'])) return err(400, MSG.badCourse);
    const course = COURSES.find((c) => c.id === data['course_id']);
    if (!course) return err(404, MSG.courseNotFound);
    if (this.config.unsupportedCourses.includes(course.id)) return err(400, MSG.courseNotSupported);
    let groupId: number | null = null;
    if (data['group_id'] !== undefined && data['group_id'] !== null) {
      if (!isInt(data['group_id'])) return err(400, MSG.badGroup);
      if (!course.groups.some((g) => g.id === data['group_id'])) return err(404, MSG.groupNotFound);
      groupId = data['group_id'];
    } else if (course.groups.length) {
      return err(400, MSG.groupRequired);
    }
    const natural = `sub:${account}:${course.id}:${groupId ?? 0}`;
    const replay = this.collapse('create_subscription', natural, now);
    if (replay) return replay;
    if (`${account}:${course.id}:${groupId}` === BLOCKED) {
      return err(409, MSG.overlap, { conflict: { subscription_id: null, course_id: course.id, group_id: groupId, start_date: '2026-02-01', end_date: '2026-06-30', suspended: false } });
    }
    const live = [...this.subscriptions.values()].filter((s) => !s.removed && s.accountNumber === account && s.courseId === course.id && s.groupId === groupId);
    let start: string;
    let end: string;
    if (course.type === 'fixed_duration') {
      start = course.start_date.slice(0, 10);
      end = (course.end_date ?? '2099-12-31').slice(0, 10);
    } else {
      const latest = live.map((s) => s.endDate).sort().at(-1);
      const today = isoDay(now);
      start = latest && latest > today ? latest : today;
      end = addMonthIso(start);
    }
    const blocking = live.find((s) => s.startDate < end && s.endDate > start);
    if (blocking) {
      return err(409, MSG.overlap, {
        conflict: {
          subscription_id: blocking.id, course_id: course.id, group_id: groupId, start_date: blocking.startDate,
          end_date: blocking.endDate, suspended: blocking.suspended,
        },
      });
    }
    const s: FakeSubscription = {
      id: this.nextId++, accountNumber: account, courseId: course.id, groupId, type: course.type, startDate: start, endDate: end,
      suspended: false, removed: false, billed: false, createdAt: now,
    };
    this.subscriptions.set(s.id, s);
    const out = ok({
      subscription_id: s.id, status: 'active', account_number: account, course_id: course.id, group_id: groupId,
      type_of_subscription: course.type, start_date: start, end_date: end,
    });
    entry.naturalKey = natural;
    this.remember('create_subscription', natural, out, now);
    return out;
  }
}

/** A JSON-RPC error answer (a malformed request on the LMS side: nothing ran). */
export function fakeRpcError(body: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id: (body as { id?: unknown })?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
}

/* ------------------------------------------------------------------ HTTP server (e2e) */

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start the stub on 127.0.0.1:`port` (0 = any free port). */
export function startFakeLmsServer(port: number, fake: FakeLms = new FakeLms()): Promise<{ server: Server; port: number; fake: FakeLms }> {
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      try {
        if (req.method === 'GET' && path === '/__health') return send(res, 200, { ok: true });
        if (req.method === 'POST' && path === '/__reset') {
          fake.reset();
          return send(res, 200, { ok: true });
        }
        if (path === '/__accounts') {
          if (req.method === 'GET') return send(res, 200, fake.listAccounts());
          fake.seedAccounts(JSON.parse((await readBody(req)) || '[]') as FakeAccountSeed[]);
          return send(res, 200, { ok: true, accounts: fake.listAccounts().length });
        }
        if (req.method === 'GET' && path === '/__calls') return send(res, 200, fake.callsOf(url.searchParams.get('callname') ?? undefined));
        if (req.method === 'GET' && path === '/__subscriptions') return send(res, 200, [...fake.subscriptions.values()]);
        if (req.method === 'POST' && path === '/__config') {
          fake.config = { ...fake.config, ...(JSON.parse((await readBody(req)) || '{}') as Partial<FakeConfig>) };
          return send(res, 200, fake.config);
        }
        if (req.method === 'POST' && path === '/__clock') {
          const b = JSON.parse((await readBody(req)) || '{}') as { advanceSec?: number };
          fake.advance(Number(b.advanceSec ?? 0));
          return send(res, 200, { now: new Date(fake.now()).toISOString() });
        }
        if (req.method === 'POST' && path === '/__billed') {
          const b = JSON.parse((await readBody(req)) || '{}') as { subscriptionId?: number };
          fake.markBilled(Number(b.subscriptionId));
          return send(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/__fail') {
          fake.faults.push(JSON.parse((await readBody(req)) || '{}') as FakeFault);
          return send(res, 200, { ok: true, faults: fake.faults.length });
        }
        if (req.method === 'POST' && path === '/lms/api/developer') {
          const text = await readBody(req);
          let body: unknown;
          try {
            body = JSON.parse(text);
          } catch {
            return send(res, 200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
          }
          const callname = String((body as { params?: { callname?: unknown } })?.params?.callname ?? '');
          const fault = fake.takeFault(callname);
          if (fault?.mode === 'delay') await sleep(fault.delayMs ?? 1000);
          const answer = !fault || fault.applied || fault.mode === 'delay' ? fake.handle(body, req.headers.authorization ?? null) : null;
          if (fault && fault.mode !== 'delay') {
            if (fault.mode === 'http') return send(res, 502, 'Bad Gateway');
            if (fault.mode === 'rpc') return send(res, 200, fakeRpcError(body));
            if (fault.mode === 'answer') return send(res, 200, fake.answerOf(body, fault));
            if (fault.mode === 'nonjson') return send(res, 200, '<html>maintenance</html>');
            res.destroy();
            return;
          }
          return send(res, 200, answer);
        }
        return send(res, 404, { error: 'not found' });
      } catch (e) {
        return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : port, fake });
    });
  });
}

// `node fake-lms-server.ts --port 3398`
if (process.argv[1] && /fake-lms-server\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 3398;
  startFakeLmsServer(port).then(
    (s) => console.log(`fake LMS listening on http://127.0.0.1:${s.port}/lms/api/developer`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
