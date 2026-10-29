/**
 * Q5 — THE ZERO-CHANGE INVARIANT (docs/CONTRACTS.md «Phase 5 — step 0 wa-0»: «a center whose WhatsApp is not ACTIVE sees
 * ZERO change»; docs/PHASE5-PLAN.md «Invariant» and «Rollback»), measured on the REAL processes (stack.ts):
 *
 *  1. PRODUCTION vs THIS BRANCH, byte for byte: the same seeded databases (a snapshot restored before each run), the
 *     platform `whatsapp` list never written (no center listed), MEDIA_STORAGE=local. Each build runs the same scenario —
 *     every GET route of the API (read from AppModule's metadata, real ids substituted) with the owner's, the front
 *     desk's and a teacher's token, every registry model's search + one record, then the wa.me flow (POST
 *     /api/reminders/log), the lists again, a portal sign-in code (the central Odoo route) — and the answers (status +
 *     JSON, volatile values normalised) must be equal, except the documented changes (EXPECTED below).
 *  2. LISTING THEN UN-LISTING a center restores it: this branch only — the scenario, then the center listed, connected
 *     with the fake Meta, used (a one-click send, an inbound reply, the inbox), un-listed again: the boot, the gates,
 *     the badges, the send mode, the portal codes' route and every GET answer of the untouched records are back to
 *     the never-listed answers at once.
 */
import './qa-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { MODELS, WHATSAPP_PROCESSOR_NOTICE, cairoToday } from '@ecms/shared';
import { apiRoutes } from '../../auth/routes-of.js';
import { artefact, openWaStack, platformDb, sql, type Res, type Staff, type StackCenter, type WaStack } from './stack.js';
import { FAKE_META_ACCOUNT } from '../../fakes/fake-meta-graph.js';

const s: WaStack = await openWaStack({ mode: 'development' });
afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

/* ------------------------------------------------------------------ the scenario */

type Recording = Map<string, { status: number; body: unknown }>;

const RUN_START = { at: 0 };

/** Volatile values: timestamps made during the run, ids of things made during the run, request ids, tokens. */
function normalise(v: unknown, key = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => normalise(x, key));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = normalise(x, k);
    return out;
  }
  if (typeof v === 'string') {
    if (/^(requestId|request_id|challengeId|accessToken|refreshToken)$/.test(key)) return `<${key}>`;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(v)) {
      const t = Date.parse(v);
      if (t >= RUN_START.at - 120_000) return '<now>';
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) && /id$/i.test(key)) return '<uuid>';
    if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(v)) return '<jwt>';
    // the public forms' anti-bot token (time + random + HMAC): new on every call
    if (key === 'token' && /^v1\.\d+\.[\w-]+\.[0-9a-f]+$/.test(v)) return '<form-token>';
  }
  return v;
}

/** The GET routes of the API a center host answers, with real ids / queries (and the WA routes). */
function getRoutes(c: StackCenter): string[] {
  const id = (path: string): string => {
    const seed = c.seed;
    return path
      .replace(/^\/api\/exams\/:id/, `/api/exams/${seed.examPublished}`)
      .replace(/^\/api\/(portal-admin|lms)\/students\/:id/, `/api/$1/students/${seed.students.s1}`)
      .replace(/^\/api\/portal\/student\/:id/, `/api/portal/student/${seed.students.s1}`)
      .replace(/^\/api\/users\/:id/, `/api/users/${c.users.owner}`)
      .replace(':model', 'students')
      .replace(':studentId', String(seed.students.s1))
      .replace(':sessionId', String(seed.sessionToday))
      .replace(':jobId', '1')
      .replace(':token', 'q5wTokenThatDoesNotExist0000000000')
      .replace(':key', 'A'.repeat(43))
      .replace(':id', '1');
  };
  const query: Record<string, string> = {
    '/api/reminders/history': `?studentId=${c.seed.students.s1}`,
    '/api/reminders/delivery': '?logIds=1,2,3',
    '/api/attendance/day': `?date=${cairoToday()}`,
    '/api/pos/lookup': '?q=Q5S1',
    '/api/reminders/absences': '',
    '/api/reminders/dues': '?scope=due',
  };
  const skip = new Set(['/api/notifications/stream', '/api/public/health']);
  return [...new Set(apiRoutes().filter((r) => r.method === 'GET' && r.kind !== 'platform' && !skip.has(r.path))
    .map((r) => `${id(r.path)}${query[r.path] ?? ''}`))].sort();
}

const WHO: Staff[] = ['owner', 'secretary', 'teacher'];

async function sweep(st: WaStack, c: StackCenter, rec: Recording, tag: string): Promise<void> {
  const tokens = Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, await st.staffToken(c, w)] as const))) as Record<Staff, string>;
  for (const path of getRoutes(c)) {
    for (const who of WHO) {
      const r = await st.call('GET', path, { center: c, token: tokens[who] });
      rec.set(`${tag} ${who} GET ${path}`, { status: r.status, body: normalise(r.body) });
    }
  }
  for (const name of Object.keys(MODELS).sort()) {
    const r = await st.call('POST', `/api/m/${name}/search`, { center: c, token: tokens.owner, body: { limit: 50, order: 'id asc' } });
    rec.set(`${tag} owner SEARCH ${name}`, { status: r.status, body: normalise(r.body) });
    const g = await st.call('GET', `/api/m/${name}/1`, { center: c, token: tokens.owner });
    rec.set(`${tag} owner GET /api/m/${name}/1`, { status: g.status, body: normalise(g.body) });
  }
}

/** The scripted scenario on center A (see the file comment); the answers keyed `<step> <who> <METHOD> <path>`. */
async function scenario(st: WaStack): Promise<Recording> {
  const c = st.a;
  const rec: Recording = new Map();
  const owner = await st.staffToken(c, 'owner');
  const teacher = await st.staffToken(c, 'teacher');
  await sweep(st, c, rec, '1');
  // the wa.me flow of today: the message leaves from the browser, the API records it
  const log = await st.call('POST', '/api/reminders/log', {
    center: c, token: teacher, body: { kind: 'absence', studentId: c.seed.students.s1, phone: '01000000101', message: 'نود إبلاغكم بغياب الطالبة سارة أحمد', ref: { sessionId: c.seed.sessionToday, date: c.seed.today } },
  });
  rec.set('2 teacher POST /api/reminders/log', { status: log.status, body: normalise(log.body) });
  for (const p of ['/api/reminders/absences', `/api/sessions/${c.seed.sessionToday}/sheet`, `/api/reminders/history?studentId=${c.seed.students.s1}`, `/api/exams/${c.seed.examPublished}/sheet`]) {
    for (const [who, tok] of [['owner', owner], ['teacher', teacher]] as const) {
      const r = await st.call('GET', p, { center: c, token: tok });
      rec.set(`3 ${who} GET ${p}`, { status: r.status, body: normalise(r.body) });
    }
  }
  // a one-click send of a center that is not listed: the web falls back to wa.me (409 wa_use_link) — prod: the skeleton
  const send = await st.call('POST', '/api/reminders/send', {
    center: c, token: owner, body: { kind: 'absence', studentId: c.seed.students.s1, ref: { sessionId: c.seed.sessionToday }, clientKey: 'q5wZeroChangeClientKey01' },
  });
  rec.set('4 owner POST /api/reminders/send', { status: send.status, body: normalise(send.body) });
  // the portal: a sign-in code through the central Odoo route
  const before = st.odoo.fake.deliveries.length;
  const req = await st.call('POST', '/api/portal/auth/request', { center: c, body: { phone: '01000000101' } });
  rec.set('5 portal POST /api/portal/auth/request', { status: req.status, body: normalise(req.body) });
  for (let i = 0; i < 100 && st.odoo.fake.deliveries.length === before; i++) await new Promise((r) => setTimeout(r, 50));
  rec.set('5 odoo deliveries', { status: 0, body: st.odoo.fake.deliveries.length - before });
  const cfg = await st.call('GET', '/api/portal/auth/config', { center: c });
  rec.set('5 portal GET /api/portal/auth/config', { status: cfg.status, body: normalise(cfg.body) });
  for (const p of ['/api/boot', '/api/boot?portal=1', '/api/notifications/badges', '/api/whatsapp/settings', '/api/chat/conversations']) {
    const r = await st.call('GET', p, { center: c, token: owner });
    rec.set(`6 owner GET ${p}`, { status: r.status, body: normalise(r.body) });
  }
  // every GET again, after the writes
  await sweep(st, c, rec, '7');
  return rec;
}

/**
 * The learning routes («التعلّم», Phase 9): compared LAST, so their expected rows never take the cap's slots from another.
 * The recording's keys read `<step> <who> GET <path>` (not anchored at GET: p9-0's `^GET` never matched).
 */
const LEARNING_KEY = / GET \/api\/(learning\/|public\/learn-files\/|portal\/learn\/|portal\/student\/\d+\/learn\/)/;

/** Keys / JSON paths where two recordings differ (the first 400; the learning routes' keys last). */
function differences(x: Recording, y: Recording): { key: string; path: string; a: unknown; b: unknown }[] {
  const out: { key: string; path: string; a: unknown; b: unknown }[] = [];
  const walk = (key: string, path: string, a: unknown, b: unknown): void => {
    if (out.length > 400) return;
    if (a === b) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
      for (const k of keys) walk(key, `${path}.${k}`, (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]);
      return;
    }
    out.push({ key, path, a, b });
  };
  const keys = [...new Set([...x.keys(), ...y.keys()])].sort((p, q) => Number(LEARNING_KEY.test(p)) - Number(LEARNING_KEY.test(q)));
  for (const key of keys) {
    const a = x.get(key);
    const b = y.get(key);
    if (!a || !b) {
      out.push({ key, path: '', a: a ?? '<missing>', b: b ?? '<missing>' });
      continue;
    }
    walk(key, '.status', a.status, b.status);
    walk(key, '', a.body, b.body);
  }
  return out;
}

/**
 * The documented changes between production (0579f20) and this branch for a center that is NOT listed
 * (docs/CONTRACTS.md «Phase 5 integration» — «What changes for EVERY center regardless»):
 *   - P's portal notices v2 (the portal's privacy / processor notice versions and texts);
 *   - the WhatsApp webhook: production's wa-0 skeleton answered 501 for any key, this branch 404 for an unknown one;
 *   - POST /api/reminders/send: the skeleton's 501 → 409 wa_use_link (the web falls back to wa.me).
 */
const EXPECTED: { why: string; test: (d: { key: string; path: string }) => boolean }[] = [
  { why: 'portal notices v2 (P)', test: (d) => /\/api\/(portal\/auth\/(config|manifest)|portal-admin\/settings|boot\?portal=1|boot)\b/.test(d.key) && /notice|Notice|version|paragraph|text|body|title/.test(d.path) },
  { why: 'the webhook skeleton (501) is M1\'s handler (404 for an unknown key)', test: (d) => d.key.includes('/api/public/wa/hook/') },
  { why: 'POST /api/reminders/send: the skeleton (501) is M2\'s 409 wa_use_link', test: (d) => d.key.includes('POST /api/reminders/send') },
  { why: 'GET /api/reminders/delivery: the skeleton (501) is M2\'s handler (200, no API rows: [])', test: (d) => d.key.includes('GET /api/reminders/delivery') },
  { why: 'GET /api/chat/assignees: added at the integration (production: no route, 404) — 404 chat_disabled', test: (d) => d.key.includes('GET /api/chat/assignees') && d.path !== '.status' },
  // cart payments (cart-api, C0–B2): new owner-only routes — production has none (404); the owner gets 404
  // order_not_found for an unknown ref, any other user 403 owner_only
  { why: 'GET /api/subscription/orders/*: the cart\'s order routes (cart payments)', test: (d) => d.key.includes('GET /api/subscription/orders/') },
  // «التعلّم» (Phase 9): new routes — production has none (404). With no center listed in the platform setting `learning`:
  // /api/learning/* answers 404 learn_disabled and /api/public/learn-files/:token 404 learn_not_found (the same status,
  // the learning codes); the learner routes /api/portal/learn/* and /api/portal/student/:id/learn/* answer a STAFF token
  // 401 (the portal gate first)
  { why: '«التعلّم»: /api/learning/* and /api/public/learn-files/* (404, the learning codes)', test: (d) => /GET \/api\/(learning|public\/learn-files)\//.test(d.key) && d.path !== '.status' },
  { why: '«التعلّم»: the learner routes /api/portal/learn/* and /api/portal/student/:id/learn/* (a staff token: 401)', test: (d) => /GET \/api\/portal\/(learn|student\/\d+\/learn)\//.test(d.key) },
  // «ECMS Pro» (Phase 8, P8-A4): the app's update gate — a new public route on every host (production has none: 404);
  // with `app_release` empty it answers 200 {status: 'ok', latest: null, min: null, storeUrl: null}
  { why: '«ECMS Pro»: GET /api/public/app/version, the app\'s update gate (200 `ok` while nothing is released)', test: (d) => d.key.includes('GET /api/public/app/version') },
  // «ECMS Pro» (Phase 8, P8-A1): «أجهزتي» (GET /api/auth/devices: the caller's web sessions, no app device while the app is
  // OFF) and the user form's «الأجهزة» (GET /api/users/:id/devices, users:manage) — new routes, production has none (404)
  { why: '«ECMS Pro»: GET /api/auth/devices and /api/users/:id/devices (new routes; production 404)', test: (d) => /GET \/api\/(auth\/devices|users\/\d+\/devices)$/.test(d.key) },
  // «ECMS Pro» (Phase 8, P8-A3): the portal's app routes — notifications and push preferences (@PortalApi: a STAFF token
  // is 401 at the portal's gate; production has no route, 404)
  { why: '«ECMS Pro»: GET /api/portal/notifications and /api/portal/push/prefs (a staff token: 401)', test: (d) => /GET \/api\/portal\/(notifications|push\/prefs)$/.test(d.key) },
  // «إعادة تهيئة بيانات المركز» (center-wipe.ts): the owner's info route — new, production has none (404); with the platform
  // setting `centerReset.owner` off a non-owner gets 403 owner_only and the owner 200 {enabled: false}
  { why: '«إعادة تهيئة بيانات المركز»: GET /api/center-reset (new route; production 404)', test: (d) => d.key.endsWith('GET /api/center-reset') },
  // «الصورة الشخصية» (people.ts, tenant migration 0021): the user's own profile and an admin's «الملف الشخصي» — new routes,
  // production has none (404); a user without a photo adds only null keys: SessionUser.avatar, the user record's
  // avatarPath, a user many2one's `avatar`, an announcement's actorAvatar
  { why: '«الصورة الشخصية»: GET /api/me/profile and /api/users/:id/avatar (new routes; production 404)', test: (d) => /GET \/api\/(me\/profile|users\/\d+\/avatar)$/.test(d.key) },
  {
    why: '«الصورة الشخصية»: the new keys are null without a photo (SessionUser.avatar, avatarPath, M2O.avatar, actorAvatar)',
    test: (d) => /\.(avatar|avatarPath|actorAvatar)$/.test(d.path) && (d as { a?: unknown }).a === undefined && (d as { b?: unknown }).b === null,
  },
  // «الكتب والمذكرات» (docs/INVENTORY.md, tenant migration 0022): new routes and models — production has none (404); the
  // reads it adds to existing answers are a null / zero / on key each (no book was ever sold here)
  { why: '«الكتب والمذكرات»: /api/inventory/* and the portal\'s /api/portal/student/:id/books (new routes; production 404)', test: (d) => /GET \/api\/(inventory\/|portal\/student\/\d+\/books$)/.test(d.key) },
  { why: '«الكتب والمذكرات»: the engine models inv-* (production: model_not_found)', test: (d) => /(SEARCH inv-|GET \/api\/m\/inv-)/.test(d.key) },
  {
    why: '«الكتب والمذكرات»: the new keys — a charge\'s bookOrderId (null), «ملخص اليوم»\'s handovers / walkIns / walkInNet (0), the portal section books (on)',
    test: (d) => {
      const { a, b } = d as { a?: unknown; b?: unknown };
      return a === undefined && ((/\.bookOrderId$/.test(d.path) && b === null)
        || (/GET \/api\/pos\/summary$/.test(d.key) && /^\.(handovers|walkIns|walkInNet)$/.test(d.path) && b === 0)
        || (/GET \/api\/portal-admin\/settings$/.test(d.key) && d.path === '.sections.books' && b === true));
    },
  },
  // the harness, not a change (p9-int; dailyPass above): production's build skips the centers of this branch's schema in
  // its daily pass, this branch's delivers the dues digest (and its unread count, the poll's cursor)
  {
    why: 'the first daily center pass: the dues digest on this branch only (production\'s build skips centers of another schema)',
    test: (d) => /GET \/api\/notifications(\/poll|\/badges)?$/.test(d.key) && (/^\.(unread|lastId)$/.test(d.path)
      || (/^\.items\.\d+$/.test(d.path) && (d as { a?: unknown }).a === undefined && /_digest$/.test(String(((d as { b?: unknown }).b as { kind?: unknown } | undefined)?.kind ?? '')))),
  },
];

const json = (v: unknown) => JSON.stringify(v);

/**
 * Wait for the process's first daily center pass (monthly-billing.job.ts, 5 s after the start) before the scenario reads
 * anything (p9-int). The two builds' passes differ by design — production's build finds the centers on THIS branch's
 * tenant schema and skips them («other schema version»: no billing, no notifications), this branch's delivers the dues
 * digest — and before the wait, whether a build's sweep reached GET /api/notifications before that digest landed was a
 * race (lost more often since «التعلّم»'s routes come first in the sweep's order: the edges group's «digest» difference).
 * Now the digest is always there on this branch, never on production's: the EXPECTED row below.
 */
async function dailyPass(st: WaStack): Promise<void> {
  const until = Date.now() + 60_000;
  while (!/monthly charges \d{4}-\d{2}-\d{2}: \d+ center/.test(st.api?.output() ?? '')) {
    if (Date.now() > until) throw new Error(`no daily pass in 60 s:\n${st.api?.output().slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

describe.skipIf(!s.up)('the zero-change invariant on the real processes (development mode, MEDIA_STORAGE=local)', () => {
  let prod: Recording;
  let mine: Recording;
  const badge: { at?: number | null; after?: number | null } = {};

  it('production (0579f20) and this branch answer every GET route, model, the wa.me flow and the portal code the same', async () => {
    await s.snapshot();
    RUN_START.at = Date.now();
    await s.start('prod');
    await dailyPass(s);
    // production's pass skipped the centers (their schema is this branch's) — the reason of the notifications row
    expect(s.api!.output()).toMatch(/monthly charges \S+: 0 center\(s\), 0 month\(s\) billed, 0 failed, 2 skipped \(other schema version\)/);
    prod = await scenario(s);
    await s.stop();
    await s.restore();
    RUN_START.at = Math.min(RUN_START.at, Date.now());
    await s.start('new');
    await dailyPass(s);
    mine = await scenario(s);
    // the platform's `whatsapp` setting was never written: nothing listed
    const wa = await platformDb().execute(sql`select value from platform_settings where key = 'whatsapp'`);
    expect(wa.rows.length).toBe(0);
    const route = await platformDb().execute(sql`select route from otp_challenges order by created_at desc limit 1`);
    expect((route.rows[0] as { route: string }).route).toBe('central');
    await s.stop();

    const diffs = differences(prod, mine);
    const unexpected = diffs.filter((d) => !EXPECTED.some((e) => e.test(d)));
    artefact('zero-change-diffs.json', JSON.stringify({ total: prod.size, diffs }, null, 1));
    // sanity: the scenario really ran (routes answered, the code went through Odoo in both builds)
    expect(prod.size).toBeGreaterThan(300);
    expect(prod.get('5 odoo deliveries')?.body).toBe(1);
    expect(mine.get('5 odoo deliveries')?.body).toBe(1);
    expect(mine.get('2 teacher POST /api/reminders/log')?.status).toBe(201);
    // the boot of a center that is not listed: no `whatsapp`, no `mediaBase`
    const boot = mine.get('6 owner GET /api/boot')!.body as Record<string, unknown>;
    expect(Object.keys(boot)).not.toContain('whatsapp');
    expect(Object.keys(boot)).not.toContain('mediaBase');
    expect(json(mine.get('6 owner GET /api/whatsapp/settings'))).toContain('wa_unavailable');
    expect(json(mine.get('6 owner GET /api/chat/conversations'))).toContain('chat_disabled');
    expect(json(mine.get('4 owner POST /api/reminders/send'))).toContain('wa_use_link');
    // no lastWa anywhere
    expect([...mine.values()].some((v) => json(v.body).includes('lastWa'))).toBe(false);
    expect(unexpected.map((d) => `${d.key} ${d.path}: ${json(d.a)?.slice(0, 160)} → ${json(d.b)?.slice(0, 160)}`)).toEqual([]);
  }, 600_000);

  it('listing, connecting, using, then UN-LISTING the center restores every answer at once', async () => {
    expect(mine, 'the first test recorded the never-listed answers').toBeDefined();
    await s.restore();
    RUN_START.at = Date.now();
    const api = await s.start('new');
    void api;
    await scenario(s);
    const c = s.a;
    const owner = await s.staffToken(c, 'owner');
    const call = (method: string, path: string, body?: unknown, who: string = owner): Promise<Res> => s.call(method, path, { center: c, token: who, body });

    // listed: connected over the API with the fake Meta (the webhook's handshake reaches this very process), the set approved
    await s.listWa([c.tenant.id]);
    const acc = FAKE_META_ACCOUNT;
    expect((await call('PUT', '/api/whatsapp/settings', { phoneNumberId: acc.phoneNumberId, wabaId: acc.wabaId, appId: acc.appId, token: acc.token, appSecret: acc.appSecret })).status).toBe(200);
    expect((await call('POST', '/api/whatsapp/settings/accept-notice', { version: WHATSAPP_PROCESSOR_NOTICE.version })).status).toBe(200);
    const hook = await call('POST', '/api/whatsapp/settings/webhook');
    expect(hook.body, hook.text).toMatchObject({ ok: true });
    expect((await call('PUT', '/api/whatsapp/settings', { enabled: true, chatEnabled: true, otpEnabled: true })).status).toBe(200);
    expect((await call('POST', '/api/whatsapp/templates/submit')).status).toBe(200);
    const approved = async () => Number(((await c.db.execute(sql`select count(*)::int as n from wa_templates where status = 'approved'`)).rows[0] as { n: number }).n);
    const total = async () => Number(((await c.db.execute(sql`select count(*)::int as n from wa_templates`)).rows[0] as { n: number }).n);
    const unprocessed = async () => Number(((await c.db.execute(sql`select count(*)::int as n from wa_webhook_events where processed_at is null`)).rows[0] as { n: number }).n);
    // every template of the set approved and every event processed (a late approval would drop the OTP route's cache)
    for (let i = 0; i < 300 && ((await approved()) < (await total()) || (await total()) < 10 || (await unprocessed()) > 0); i++) await new Promise((r) => setTimeout(r, 100));
    expect(await approved()).toBe(await total());
    // used: a one-click send of S3's absence yesterday, an inbound message from S4's guardian, the inbox
    const listed = await call('GET', '/api/boot');
    expect(listed.body.whatsapp).toMatchObject({ available: true, active: true, chat: true });
    const sent = await call('POST', '/api/reminders/send', { kind: 'absence', studentId: c.seed.students.s3, ref: { sessionId: c.seed.sessionYesterday }, clientKey: 'q5wListedClientKey000001' });
    expect(sent.status, sent.text).toBe(200);
    for (let i = 0; i < 100; i++) {
      const m = (await c.db.execute(sql`select status from wa_messages where id = ${sent.body.messageId}`)).rows[0] as { status: string } | undefined;
      if (m && m.status !== 'pending') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await s.control('/__inbound', { from: '+201000000104', text: 'تمام، شكرًا' });
    for (let i = 0; i < 100; i++) {
      const n = Number(((await c.db.execute(sql`select count(*)::int as n from wa_messages where direction = 'in'`)).rows[0] as { n: number }).n);
      if (n > 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const list = await call('GET', '/api/chat/conversations');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBe(2);
    const badgesListed = await call('GET', '/api/notifications/badges');
    expect(badgesListed.body.chatUnread).toBe(1);

    // a portal code while listed: from the center's own number (route center, nothing from Odoo)
    const odooBefore = s.odoo.fake.deliveries.length;
    const listedReq = await s.call('POST', '/api/portal/auth/request', { center: c, body: { phone: '01000000101' } });
    expect(listedReq.status, listedReq.text).toBe(200);
    const listedRoute = ((await platformDb().execute(sql`select route from otp_challenges order by created_at desc limit 1`)).rows[0] as { route: string }).route;
    expect(listedRoute).toBe('center');
    expect(s.odoo.fake.deliveries.length).toBe(odooBefore);
    expect((await s.control<any[]>('/__messages')).some((m) => m.body?.template?.name === 'ecms_otp_v1')).toBe(true);

    // UN-LISTED again
    await s.listWa([]);
    const at = Date.now();
    const boot = await call('GET', '/api/boot');
    expect(Object.keys(boot.body)).not.toContain('whatsapp');
    expect((await call('GET', '/api/whatsapp/settings')).body.code).toBe('wa_unavailable');
    expect((await call('GET', '/api/chat/conversations')).body.code).toBe('chat_disabled');
    const send = await call('POST', '/api/reminders/send', { kind: 'absence', studentId: c.seed.students.s1, ref: { sessionId: c.seed.sessionToday }, clientKey: 'q5wUnlistedClientKey0001' });
    expect(send.status).toBe(409);
    expect(send.body.code).toBe('wa_use_link');
    // the menu badge: «المحادثات» must be gone with the inbox (NavBadges without chatUnread)
    const badges = await call('GET', '/api/notifications/badges');
    const badgeGoneAt = 'chatUnread' in badges.body ? null : Date.now() - at;
    // a portal code: the central Odoo route at once (otp_challenges.route)
    const before = s.odoo.fake.deliveries.length;
    const req = await s.call('POST', '/api/portal/auth/request', { center: c, body: { phone: '01000000103' } });
    expect(req.status).toBe(200);
    // the portal delivers in the background (the same answer time for any phone): wait for the delivery and its record
    const lastRoute = async () => ((await platformDb().execute(sql`select route, delivery_status from otp_challenges order by created_at desc limit 1`)).rows[0] as { route: string; delivery_status: string });
    for (let i = 0; i < 100 && (s.odoo.fake.deliveries.length === before || (await lastRoute()).delivery_status === 'pending'); i++) await new Promise((r) => setTimeout(r, 50));
    const route = (await lastRoute()).route;
    const viaOdoo = s.odoo.fake.deliveries.length - before;

    const after: Recording = new Map();
    await sweep(s, c, after, '7');
    // how long the badge outlives the listing
    let badgeGoneAfter: number | null = badgeGoneAt;
    for (let i = 0; i < 80 && badgeGoneAfter === null; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (!('chatUnread' in (await call('GET', '/api/notifications/badges')).body)) badgeGoneAfter = Date.now() - at;
    }
    await s.stop();
    // The records the WhatsApp use did not touch answer exactly as before the listing. What the use itself made stays
    // (data, not availability): the one-click send's log row (S3's lastSent / lastSentAt, its delivery status, its
    // `lastWa`) and the settings' audit rows; the inbox badge is measured above.
    const touched = (d: { key: string; path: string; b: unknown }): boolean =>
      d.path.includes('.lastWa') || d.key.includes('GET /api/reminders/delivery') || /audit-log/.test(d.key)
      || (d.key.includes('/api/notifications/badges') && d.path.endsWith('.chatUnread'))
      // the notifications themselves (a dues digest of the center's daily jobs may land during the longer run)
      || /GET \/api\/notifications(\/poll|\/badges)?$/.test(d.key);
    const diffs = differences(new Map([...mine].filter(([k]) => k.startsWith('7 '))), after).filter((d) => !touched(d));
    artefact('zero-change-unlisted-diffs.json', JSON.stringify({ badgeGoneAt, badgeGoneAfter, route, viaOdoo, diffs }, null, 1));
    expect(diffs.map((d) => `${d.key} ${d.path}: ${json(d.a)?.slice(0, 160)} → ${json(d.b)?.slice(0, 160)}`)).toEqual([]);
    // PHASE5-PLAN «Rollback»: «takes effect at once» — the route's 60 s readiness cache still says «center», but the
    // center send re-reads the state, refuses before Meta, and the same run falls back to Odoo with the same code
    expect({ route, viaOdoo }, 'a portal code right after un-listing goes through Odoo').toEqual({ route: 'central', viaOdoo: 1 });
    expect((await s.control<any[]>('/__messages')).filter((m) => m.body?.template?.name === 'ecms_otp_v1')).toHaveLength(1);
    badge.at = badgeGoneAt;
    badge.after = badgeGoneAfter;
  }, 600_000);

  it('Q5-Z1 (fixed): the inbox badge (NavBadges.chatUnread) is gone at once after un-listing, like the boot and the gates', () => {
    expect(badge.after, 'measured by the previous test').not.toBeUndefined();
    expect(badge.at, `chatUnread was still in /api/notifications/badges; gone after ${badge.after} ms (badge-cache.ts, 30 s)`).not.toBeNull();
  });
});
