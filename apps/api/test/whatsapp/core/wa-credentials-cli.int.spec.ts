/**
 * cli/wa-credentials (the ops lead connecting a center from the VPS, no staff session) against the fake Meta Graph and
 * the M1 world's real centers: each mode's happy path and a refusal (`refused: <code>`, exit 1), the usage rules (one
 * mode, --tenant), and that NO output line — stdout or stderr, every mode — holds the token, the App Secret, the
 * webhook's hook key or its verify token (the URL is printed with `[key]`; only whether the route is verified).
 */
import { connect, credsA, openWaWorld, resetWa, rowsOf, until, type WaWorld } from './wa-world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { WA_HOOK_PATH_PREFIX, WA_TEMPLATE_KINDS } from '@ecms/shared';
import { redactHookUrl, waCredentials } from '../../../src/cli/wa-credentials.js';
import { UsageError } from '../../../src/cli/run.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { FAKE_META_ACCOUNT as A } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

/** Every line the CLI printed, over all its runs in a test (checked for secrets at the end of each). */
let printed: string[] = [];
beforeEach(() => {
  printed = [];
});

async function cli(args: string[], stdin?: string): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await waCredentials(args, { stdin: async () => stdin ?? '', out: (l) => out.push(l), err: (l) => err.push(l) });
  printed.push(...out, ...err);
  return { code, out, err };
}

const slug = () => w.a.tenant.slug;
const route = async () => (await platformDb().execute(sql`select hook_key, verify_token from wa_routes where tenant_id = ${w.a.tenant.id}`)).rows[0] as { hook_key: string; verify_token: string } | undefined;
const N = WA_TEMPLATE_KINDS.length + 1; // otp in Arabic and English
const eventsCount = async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);

/** No printed line holds a secret of center A: the token, the App Secret, the hook key, the verify token. */
async function noSecretPrinted(): Promise<void> {
  const r = await route();
  const secrets: [string, string][] = [['token', A.token], ['app secret', A.appSecret]];
  if (r) secrets.push(['hook key', r.hook_key], ['verify token', r.verify_token]);
  const leaks = secrets.flatMap(([name, v]) => printed.filter((l) => l.includes(v)).map((l) => `${name}: ${l}`));
  expect(leaks).toEqual([]);
}

describe.skipIf(!w.up)('cli/wa-credentials', () => {
  it('--stdin: tested with Meta, sealed, the public fields; the webhook URL with [key] and no verify token', async () => {
    const lines = Object.entries(credsA()).map(([k, v]) => `${k}: ${v}`).join('\n');
    const r = await cli(['--tenant', slug(), '--stdin'], lines);
    expect(r).toMatchObject({ code: 0, err: [] });
    expect(r.out[0]).toMatch(new RegExp(`^saved for ${slug()}: phone ${A.phoneNumberId} .*token …${A.token.slice(-4)}.*app secret set`));
    expect(r.out[1]).toMatch(new RegExp(`^webhook https?://[^ ]+${WA_HOOK_PATH_PREFIX.replace(/\//g, '\\/')}\\[key\\]: verified no, subscribed no$`));
    expect((await rowsOf(w.a, sql`select token_enc is not null as sealed from wa_settings`))[0].sealed).toBe(true);
    // the audit row names no user (the ops CLI) and holds no secret
    const audits = await rowsOf(w.a, sql`select user_id, changes::text as changes from audit_log where model = 'wa-settings' order by id`);
    expect(audits.at(-1)).toMatchObject({ user_id: null });
    expect(JSON.stringify(audits)).not.toContain(A.token);
    await noSecretPrinted();
  });

  it('--stdin refused: a wrong App Secret → «refused: <code>», exit 1, nothing sealed', async () => {
    const r = await cli(['--tenant', slug(), '--stdin'], JSON.stringify(credsA({ appSecret: 'f'.repeat(32) })));
    expect(r.code).toBe(1);
    expect(r.out).toEqual([]);
    expect(r.err[0]).toMatch(/^refused: wa_(app_secret_invalid|test_failed)/);
    expect((await rowsOf(w.a, sql`select token_enc from wa_settings`))[0].token_enc).toBeNull();
    await noSecretPrinted();
  });

  it('a token of ANOTHER Meta app: --stdin seals it (exit 0); --setup-webhook refuses «wa_app_not_subscribed {"app":…}» (names only) until the configured app is subscribed to the WABA', async () => {
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, appName: 'mediafish', tokenAppId: '9990000000001', tokenAppName: 'tadreb.live' });
    const saved = await cli(['--tenant', slug(), '--stdin'], JSON.stringify(credsA()));
    expect(saved).toMatchObject({ code: 0, err: [] });
    expect((await rowsOf(w.a, sql`select token_enc is not null as sealed from wa_settings`))[0].sealed).toBe(true);
    const refused = await cli(['--tenant', slug(), '--setup-webhook']);
    expect(refused).toMatchObject({ code: 1, out: [] });
    expect(refused.err).toEqual(['refused: wa_app_not_subscribed {"app":"mediafish"}']);
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, subscribedAppIds: [A.appId] });
    expect(await cli(['--tenant', slug(), '--setup-webhook'])).toMatchObject({ code: 0, err: [] });
    // the refusal names the app, never an id; no line holds the token's app id, the token or the secret
    for (const v of [A.appId, '9990000000001']) expect(refused.err[0]).not.toContain(v);
    for (const v of ['9990000000001', A.token, A.appSecret]) expect(printed.join('\n')).not.toContain(v);
  });

  it('--status: the connection\'s public fields and every template (kind, language, status); never the hook key or the verify token', async () => {
    await connect(w);
    expect((await route())?.hook_key).toBeTruthy();
    const r = await cli(['--tenant', slug(), '--status']);
    expect(r).toMatchObject({ code: 0, err: [] });
    const text = r.out.join('\n');
    expect(text).toContain(`connection of ${slug()}: configured yes, enabled yes, active yes`);
    expect(text).toMatch(/webhook https?:\/\/\S+\[key\]: verified yes, subscribed yes/);
    expect(text).toContain(`token …${A.token.slice(-4)}`);
    expect(r.out.filter((l) => /^ {2}[a-z_]+ (ar|en): /.test(l))).toHaveLength(N);
    expect(text).toMatch(/ {2}absence ar: draft/);
    await noSecretPrinted();
  });

  it('--status of a center never connected: configured no, every template a draft — not a refusal', async () => {
    const r = await cli(['--tenant', slug(), '--status']);
    expect(r).toMatchObject({ code: 0, err: [] });
    expect(r.out[0]).toContain('configured no, enabled no, active no');
    expect(r.out.join('\n')).toContain('webhook -: verified no, subscribed no');
  });

  it('--setup-webhook: Meta\'s subscriptions + the handshake → verified, subscribed (audited by no user); refused without credentials', async () => {
    const none = await cli(['--tenant', slug(), '--setup-webhook']);
    expect(none).toMatchObject({ code: 1, out: [] });
    expect(none.err[0]).toMatch(/^refused: wa_not_configured/);
    await connect(w, 'a', { webhook: false, enable: false });
    const r = await cli(['--tenant', slug(), '--setup-webhook']);
    expect(r).toMatchObject({ code: 0, err: [] });
    expect(r.out).toEqual([expect.stringMatching(/^webhook https?:\/\/\S+\[key\]: verified yes, subscribed yes$/)]);
    const audits = await rowsOf(w.a, sql`select user_id, changes from audit_log where model = 'wa-settings' order by id`);
    expect(audits.at(-1)).toEqual({ user_id: null, changes: { webhookSubscribed: true } });
    // Meta refusing the app subscription: refused with its code, exit 1
    await w.control('/__faults', { path: '/subscriptions', kind: 'error', code: 190 });
    const refused = await cli(['--tenant', slug(), '--setup-webhook']);
    expect(refused).toMatchObject({ code: 1, out: [] });
    expect(refused.err).toEqual(['refused: wa_app_secret_invalid']);
    await noSecretPrinted();
  });

  it('--setup-webhook never takes over another system\'s webhook (refused with its host only); --replace-foreign does, only with --setup-webhook', async () => {
    await connect(w, 'a', { webhook: false, enable: false });
    const ODOO = 'https://odoo.example.com/whatsapp/webhook/8f3k2?db=production';
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, callbackUrl: ODOO });
    const refused = await cli(['--tenant', slug(), '--setup-webhook']);
    expect(refused).toMatchObject({ code: 1, out: [] });
    expect(refused.err).toEqual(['refused: wa_app_webhook_in_use {"host":"odoo.example.com"}']);
    expect((await w.control<any[]>('/__accounts')).find((x) => x.phoneNumberId === A.phoneNumberId)!.callbackUrl).toBe(ODOO);
    await expect(cli(['--tenant', slug(), '--status', '--replace-foreign'])).rejects.toThrow(/--replace-foreign goes with --setup-webhook only/);
    const r = await cli(['--tenant', slug(), '--setup-webhook', '--replace-foreign']);
    expect(r).toMatchObject({ code: 0, err: [] });
    expect(r.out).toEqual([expect.stringMatching(/^webhook https?:\/\/\S+\[key\]: verified yes, subscribed yes$/)]);
    const audits = await rowsOf(w.a, sql`select changes from audit_log where model = 'wa-settings' order by id desc limit 1`);
    expect(audits[0].changes).toEqual({ webhookSubscribed: true, replacedHost: 'odoo.example.com' });
    await noSecretPrinted();
  });

  it('--submit-templates: the set goes to Meta, then the list (pending, approved by the webhooks); refused without credentials', async () => {
    const none = await cli(['--tenant', slug(), '--submit-templates']);
    expect(none).toMatchObject({ code: 1, out: [] });
    expect(none.err[0]).toMatch(/^refused: wa_not_configured/);
    await connect(w, 'a', { enable: false });
    const r = await cli(['--tenant', slug(), '--submit-templates']);
    expect(r).toMatchObject({ code: 0, err: [] });
    expect(r.out.filter((l) => /^ {2}[a-z_]+ (ar|en): (pending|approved)$/.test(l))).toHaveLength(N);
    const audits = await rowsOf(w.a, sql`select user_id from audit_log where model = 'wa-templates' order by id`);
    expect(audits.at(-1)).toEqual({ user_id: null });
    await until(async () => (await eventsCount()) >= N, 8000, 'the approvals');
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    const s = await cli(['--tenant', slug(), '--status']);
    expect(s.out.filter((l) => / approved$/.test(l))).toHaveLength(N);
    await noSecretPrinted();
  });

  it('--sync-templates: Meta\'s statuses read back (no webhook needed), the list; refused without credentials', async () => {
    const none = await cli(['--tenant', slug(), '--sync-templates']);
    expect(none).toMatchObject({ code: 1, out: [] });
    expect(none.err[0]).toMatch(/^refused: wa_not_configured/);
    await connect(w, 'a', { enable: false });
    await w.control('/__env', { autoApprove: false });
    await cli(['--tenant', slug(), '--submit-templates']);
    // Meta decides without a webhook reaching us: every template approved, one rejected
    const fake = w.meta.fake;
    for (const t of fake.templates) t.status = 'APPROVED';
    const exam = fake.templates.find((t) => t.name === 'ecms_exam_v1')!;
    exam.status = 'REJECTED';
    exam.rejectedReason = 'TAG_CONTENT_MISMATCH';
    const r = await cli(['--tenant', slug(), '--sync-templates']);
    expect(r).toMatchObject({ code: 0, err: [] });
    expect(r.out.filter((l) => / approved$/.test(l))).toHaveLength(N - 1);
    expect(r.out).toContain('  exam ar: rejected (TAG_CONTENT_MISMATCH)');
    // no audit row for a read-back by the CLI (the service's rule for a null actor)
    expect(await rowsOf(w.a, sql`select id from audit_log where model = 'wa-templates' and changes ? 'synced'`)).toEqual([]);
    await noSecretPrinted();
  });

  it('usage: exactly one mode, and --tenant; an unknown center; the redaction of a URL', async () => {
    await expect(cli(['--tenant', slug()])).rejects.toBeInstanceOf(UsageError);
    await expect(cli(['--tenant', slug(), '--status', '--stdin'])).rejects.toThrow(/choose ONE of/);
    await expect(cli(['--status'])).rejects.toThrow(/--tenant <slug> is required/);
    await expect(cli(['--tenant', 'no-such-center', '--status'])).rejects.toThrow(/not found/);
    await expect(cli(['--tenant', slug(), '--token', 'x'])).rejects.toThrow();
    await expect(cli(['--tenant', slug(), '--stdin'], '\n')).rejects.toThrow(/no credentials found/);
    expect(redactHookUrl(`https://ecms.tadreb.live${WA_HOOK_PATH_PREFIX}${'k'.repeat(43)}`)).toBe(`https://ecms.tadreb.live${WA_HOOK_PATH_PREFIX}[key]`);
    expect(redactHookUrl(null)).toBe('-');
    expect(redactHookUrl('https://elsewhere.example/x')).toBe('[hidden]');
  });
});
