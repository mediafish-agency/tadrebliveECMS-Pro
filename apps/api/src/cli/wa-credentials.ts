/**
 * A center's WhatsApp Business connection from the VPS, without a staff session (M1; the ops lead connecting the demo
 * pilot). One mode per run, each with `--tenant <slug>`, in the center's request context (runWithContext), through the
 * same services as «واتساب للأعمال» (whatsapp/core/wa-settings.service.ts, wa-templates.service.ts), audited as they
 * audit (by no user):
 *
 *   node --env-file=.env dist/cli/wa-credentials.js --tenant <slug> --stdin < creds.txt
 *       the credentials from stdin (never from argv: argv shows in `ps` and the shell history) — `key: value` lines (or
 *       one JSON object) with phoneNumberId, wabaId, appId, token, appSecret, any subset over what is saved — TESTED with
 *       Meta first (debug_token, the phone, the WABA; nothing stored when it fails), then sealed: the token in the
 *       center's database, the App Secret in the platform's route («حفظ»);
 *   … --tenant <slug> --status            the connection's public fields (waSettingsDto, viewer not the owner) and each
 *                                          template's kind / language / status / reason (listWaTemplates);
 *   … --tenant <slug> --setup-webhook     «ضبط الاستقبال تلقائيًا» (setupWaWebhook): Meta's app subscription + the WABA's —
 *                                          an app whose webhook goes to ANOTHER system (an Odoo…) is refused
 *                                          (`refused: wa_app_webhook_in_use {"host":…}`) unless `--replace-foreign` is
 *                                          added (that system then stops receiving: only when you are sure);
 *   … --tenant <slug> --submit-templates  «إرسال القوالب للمراجعة» (submitWaTemplates), then the templates;
 *   … --tenant <slug> --sync-templates    «تحديث حالة القوالب» (syncWaTemplates, no audit row), then the templates.
 *
 * Output: public fields only — the token's 4-character hint, never the token, the App Secret, the webhook's hook key
 * (the URL is printed with `[key]` in its place, as the API's log writes it) or its verify token (only whether Meta's
 * handshake verified the route). A center copies the URL and the verify token for a MANUAL setup from the settings
 * screen. A refusal prints `refused: <code>` (and its details) on stderr and exits 1; a usage error exits 2.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { WA_HOOK_PATH_PREFIX, WaTestSchema, type WaSettingsDto, type WaTemplatesResponse, type WaWebhookSetupResult } from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../core/tenancy/tenant-context.js';
import { baseConn, pg } from '../db/pg.js';
import { platformDb } from '../db/platform-db.js';
import { tenants } from '../db/platform.schema.js';
import { guardPoolClients } from '../db/tenant-pools.js';
import * as tenantSchema from '../db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../db/types.js';
import { saveWaSettings, setupWaWebhook, waSettingsDto, type WaActor } from '../whatsapp/core/wa-settings.service.js';
import { listWaTemplates, submitWaTemplates, syncWaTemplates } from '../whatsapp/core/wa-templates.service.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'wa-credentials.js --tenant <slug> (--stdin < creds.txt | --status | --setup-webhook [--replace-foreign] | --submit-templates | --sync-templates)';
const KEYS = ['phoneNumberId', 'wabaId', 'appId', 'token', 'appSecret'] as const;
const MODES = ['stdin', 'status', 'setup-webhook', 'submit-templates', 'sync-templates'] as const;
type Mode = (typeof MODES)[number];

/** The ops actor: no user, no address, not the owner (the notice stays the owner's, in the settings screen). */
const OPS: WaActor = { userId: null, ip: null, isOwner: false, readOnly: false };

export interface WaCredentialsIo {
  /** the credentials text (default: process.stdin, refused when it is a terminal) */
  stdin?: () => Promise<string>;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new UsageError('pipe the credentials to stdin (--stdin); they are never accepted as arguments');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new UsageError('stdin is too large for a credentials file');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** `key: value` lines or a JSON object → the known keys only. */
export function parseWaCredentials(text: string): Record<string, string> {
  const t = text.trim();
  let raw: Record<string, unknown> = {};
  if (t.startsWith('{')) {
    raw = JSON.parse(t) as Record<string, unknown>;
  } else {
    for (const line of t.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z]+)\s*[:=]\s*(.+?)\s*$/.exec(line);
      if (m) raw[m[1]!] = m[2]!;
    }
  }
  const out: Record<string, string> = {};
  for (const k of KEYS) if (typeof raw[k] === 'string' && raw[k]) out[k] = raw[k] as string;
  return out;
}

/** The webhook URL with its opaque key replaced by `[key]` (the key alone routes events to the center). */
export function redactHookUrl(url: string | null | undefined): string {
  if (!url) return '-';
  const i = url.indexOf(WA_HOOK_PATH_PREFIX);
  return i < 0 ? '[hidden]' : `${url.slice(0, i + WA_HOOK_PATH_PREFIX.length)}[key]`;
}

const yes = (v: unknown): string => (v ? 'yes' : 'no');

/** The connection's public fields (never a secret, the hook key or the verify token). */
function connectionLines(slug: string, d: WaSettingsDto): string[] {
  return [
    `connection of ${slug}: configured ${yes(d.configured)}, enabled ${yes(d.enabled)}, active ${yes(d.active)}${d.pausedReason ? `, paused (${d.pausedReason} since ${d.pausedAt ?? '-'})` : ''}`,
    `phone ${d.phoneNumberId ?? '-'} (${d.displayPhone ?? '-'}, ${d.verifiedName ?? '-'}), registered ${d.registered ?? '-'}, quality ${d.quality ?? '-'}, tier ${d.tier ?? '-'}; WABA ${d.wabaId ?? '-'}; app ${d.appId ?? '-'}`,
    `token ${d.hasToken ? `…${d.tokenHint ?? ''}${d.tokenExpiresAt ? ` (expires ${d.tokenExpiresAt})` : ' (no expiry)'}` : 'missing'}, app secret ${d.appSecretSet ? 'set' : 'missing'}`
      + `, last test ${d.lastTest ? `${d.lastTest.ok ? 'ok' : d.lastTest.code} at ${d.lastTest.at}` : '-'}`,
    webhookLine(d.webhook.url, d.webhook.verifiedAt, d.webhook.subscribedAt) + `, last event ${d.webhook.lastEventAt ?? '-'}`,
    `notice ${d.notice.version ?? 'not accepted'} (current ${d.notice.current}${d.notice.acceptedAt ? `, accepted ${d.notice.acceptedAt}` : ''}); codes ${yes(d.otpEnabled)}, inbox ${yes(d.chatEnabled)}, `
      + `read receipts ${yes(d.readReceipts)}; automatic: absence ${yes(d.autoAbsence)} (${d.autoAbsenceDelayMin} min), results ${yes(d.autoResults)} (${d.autoResultsDelayMin} min), `
      + `exams ${yes(d.autoExams)}, to students ${yes(d.autoToStudents)}; sent today ${d.sentToday} / ${d.dailyCap}`,
  ];
}

const webhookLine = (url: string | null | undefined, verifiedAt: string | null | undefined, subscribedAt: string | null | undefined): string =>
  `webhook ${redactHookUrl(url)}: verified ${yes(verifiedAt)}, subscribed ${yes(subscribedAt)}`;

/** Each template: kind, language, status, Meta's reason / another category. */
function templateLines(t: WaTemplatesResponse): string[] {
  return [
    `templates (set v${t.setVersion}):`,
    ...t.templates.map((x) => `  ${x.kind} ${x.language}: ${x.status}${x.reason ? ` (${x.reason})` : ''}${x.categoryChangedTo ? ` [moved to ${x.categoryChangedTo}]` : ''}`),
  ];
}

/** The refusal of a service (an HttpException of WA_ERRORS) as `refused: <code> …`, or undefined for anything else. */
function refusalOf(e: unknown): string | undefined {
  const r = (e as { getResponse?: () => { code?: string; details?: unknown } }).getResponse?.();
  return r?.code ? `refused: ${r.code}${r.details ? ` ${JSON.stringify(r.details)}` : ''}` : undefined;
}

/** The CLI (see the file comment); resolves the exit code. Exported for its spec. */
export async function waCredentials(argv: string[], io: WaCredentialsIo = {}): Promise<number> {
  const out = io.out ?? ((l: string) => console.log(l));
  const err = io.err ?? ((l: string) => console.error(l));
  const { values } = parseArgs({
    args: argv, strict: true,
    options: {
      tenant: { type: 'string' }, stdin: { type: 'boolean' }, status: { type: 'boolean' }, 'setup-webhook': { type: 'boolean' }, 'replace-foreign': { type: 'boolean' },
      'submit-templates': { type: 'boolean' }, 'sync-templates': { type: 'boolean' },
    },
  });
  const modes = MODES.filter((m) => values[m] === true);
  if (modes.length !== 1) throw new UsageError(modes.length ? `choose ONE of --${modes.join(', --')}` : 'choose a mode: --stdin, --status, --setup-webhook, --submit-templates or --sync-templates');
  const mode: Mode = modes[0]!;
  if (values['replace-foreign'] && mode !== 'setup-webhook') throw new UsageError('--replace-foreign goes with --setup-webhook only');
  if (!values.tenant) throw new UsageError('--tenant <slug> is required');
  const [tenant] = await platformDb().select().from(tenants).where(eq(tenants.slug, values.tenant));
  if (!tenant) throw new UsageError(`center '${values.tenant}' not found`);
  const body = mode === 'stdin' ? WaTestSchema.parse(parseWaCredentials(await (io.stdin ?? readStdin)())) : null;
  if (body && !Object.keys(body).length) throw new UsageError('no credentials found on stdin (phoneNumberId, wabaId, appId, token, appSecret)');
  const pool = new pg.Pool({ ...baseConn(), database: tenant.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-wa-credentials' });
  guardPoolClients(pool, 'wa-credentials', { dbName: tenant.dbName });
  try {
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    const conn = db as unknown as TenantConn;
    const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), lang: 'en', host: '' };
    const lines = await runWithContext(c, () => run(mode, tenant, conn, body, values['replace-foreign'] === true));
    if (typeof lines === 'string') {
      err(lines);
      return 1;
    }
    for (const l of lines) out(l);
    return 0;
  } catch (e) {
    const refused = refusalOf(e);
    if (refused) {
      err(refused);
      return 1;
    }
    throw e;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/** One mode in the center's context: its output lines, or a refusal line. */
async function run(mode: Mode, tenant: TenantRecord, conn: TenantConn, body: Record<string, string> | null, replace: boolean): Promise<string[] | string> {
  switch (mode) {
    case 'stdin': {
      const d = await saveWaSettings(tenant, body!, OPS);
      return [`saved for ${tenant.slug}: phone ${d.phoneNumberId} (${d.displayPhone ?? '-'}, ${d.verifiedName ?? '-'}), WABA ${d.wabaId}, app ${d.appId}, `
        + `token …${d.tokenHint ?? ''}${d.tokenExpiresAt ? ` (expires ${d.tokenExpiresAt})` : ''}, app secret ${d.appSecretSet ? 'set' : 'missing'}, registered ${d.registered}`,
      webhookLine(d.webhook.url, d.webhook.verifiedAt, d.webhook.subscribedAt)];
    }
    case 'status':
      return [...connectionLines(tenant.slug, await waSettingsDto(conn, tenant, { isOwner: false })), ...templateLines(await listWaTemplates(conn))];
    case 'setup-webhook': {
      const r: WaWebhookSetupResult = await setupWaWebhook(tenant, OPS, { replace });
      if (!r.ok) return `refused: ${r.code}${r.details ? ` ${JSON.stringify(r.details)}` : ''}`;
      return [webhookLine(r.url, r.verifiedAt, r.subscribedAt)];
    }
    case 'submit-templates':
      return templateLines(await submitWaTemplates(tenant, { userId: null, ip: null }));
    case 'sync-templates':
      return templateLines(await syncWaTemplates(tenant, null));
  }
}

// run as a script (node dist/cli/wa-credentials.js), never when a spec imports it
if (process.argv[1] && /wa-credentials\.[jt]s$/.test(process.argv[1])) runCli(USAGE, () => waCredentials(process.argv.slice(2)));
