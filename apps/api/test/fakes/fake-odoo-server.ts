/**
 * A stateful stand-in for the Odoo side of the ECMS billing channel (docs/ODOO-ECMS-API.md v1, addons
 * `mf_ecms_billing_api` + `mf_ecms_billing_otp`), for tests and e2e. Modeled on test/lms/fake-lms-server.ts and
 * self-contained (only node: built-ins), so Node 22 runs it directly (types are stripped):
 *
 *   node apps/api/test/fakes/fake-odoo-server.ts --port 3419
 *   API: ODOO_API_URL=http://127.0.0.1:3419/ecms/api/v1 ODOO_ENV=test ECMS_INSTANCE_ID=dev-a1 OTP_DELIVERY=odoo ECMS_SECRET_KEY=…
 *        then `node dist/cli/odoo-credentials.js --stdin` with any `pk_ecms_<32 hex>` and a secret (not `wrong-secret`)
 *
 * BEHAVIOUR (Phase 1: `ping`, `send_otp`; the Phase 2 callnames answer 501 not_implemented):
 *  - the §2 validation order: 401 missing_credentials → 400 invalid_call_name → 401 invalid_credentials (any key
 *    `pk_ecms_<32 hex>` with any secret but `wrong-secret`; `/__env {secret}` pins one) / 403 client_suspended → 400
 *    invalid_environment → 403 production_disabled → 400 invalid_data → 404 unknown_call_name;
 *  - the envelope always carries every key (§3); `dry_run` is true for `test` without a sandbox company
 *    (`/__env {sandbox: false}`): ping answers the dry-run fixture and send_otp delivers nothing (reason `dry_run`);
 *  - idempotency (§5) for `send_otp`: key `otp:<id>:<n>`; the params hash leaves out the key, `code` and `sms_text`;
 *    same key + same hash after a success → the stored reply with `replayed: true` and NO second delivery; same key +
 *    another hash → 409 idempotency_key_conflict; a failed first call runs again. A resend (new `n`) delivers again;
 *  - `send_otp` without the OTP addon (`/__env {otpInstalled: false}`) → 501 otp_not_installed; channels follow
 *    `prefer` and `/__env {sms, whatsappAr, whatsappEn}` (sms_first: SMS, else WhatsApp; whatsapp_only: WhatsApp or
 *    nothing; whatsapp_first: WhatsApp, else SMS).
 *
 * CONTROL API (JSON):
 *   POST /__reset               everything back to the start (calls, deliveries, keys, faults, env, clock)
 *   GET  /__calls[?callname=]   every call: [{at, callname, environment, data (code / sms_text redacted), code, error, replayed}]
 *   GET  /__otp                 the deliveries WITH their codes (the only place a code is readable; e2e): [{at, key,
 *                               phone, code, channel, purpose, lang, smsText, isResend}]
 *   POST /__otp {key, phone, code, …}  records a delivery made elsewhere: the API's OTP_DELIVERY=log posts each code
 *                               here when ODOO_API_URL is this server, so an e2e reads codes from one place either way
 *   POST /__faults  {callname?, kind: timeout|drop_response|http500|rpc_error|envelope, times?, applied?, delayMs?}
 *                               the next matching call(s) fail; `applied` runs the call first (Odoo acted, the answer
 *                               was lost); `drop_response` always runs it
 *   POST /__clock   {advanceSec}  move the fake clock (server_time, key expiry after 30 days)
 *   GET|POST /__env {sandbox?, productionEnabled?, suspended?, secret?, otpInstalled?, sms?, whatsappAr?, whatsappEn?,
 *                    portalPaymentEnabled?, journalOk?, taxOk?, outstandingAccountOk?}
 *   GET  /__health              {ok: true}
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export type FakeOdooFaultKind = 'timeout' | 'drop_response' | 'http500' | 'rpc_error' | 'envelope';

export interface FakeOdooFault {
  callname?: string;
  kind: FakeOdooFaultKind;
  times?: number;
  applied?: boolean;
  /** timeout: how long the answer is held before the socket is closed (default 20 s) */
  delayMs?: number;
}

export interface FakeOdooEnv {
  /** `test` has a sandbox company (false = dry run) */
  sandbox: boolean;
  productionEnabled: boolean;
  suspended: boolean;
  /** when set, the only accepted secret */
  secret: string | null;
  otpInstalled: boolean;
  sms: boolean;
  whatsappAr: boolean;
  whatsappEn: boolean;
  portalPaymentEnabled: boolean;
  journalOk: boolean;
  taxOk: boolean;
  outstandingAccountOk: boolean;
}

export interface FakeOdooCall {
  at: string;
  callname: string;
  environment: string | null;
  data: Record<string, unknown>;
  code: number;
  error: string | null;
  replayed: boolean;
}

export interface FakeOtpDelivery {
  at: string;
  key: string;
  phone: string;
  code: string;
  channel: 'sms' | 'whatsapp';
  purpose: string;
  lang: string;
  smsText: string | null;
  isResend: boolean;
}

interface Envelope {
  code: number;
  status: 'success' | 'error';
  error: string | null;
  message: string;
  data: Record<string, unknown>;
  environment: 'test' | 'production' | null;
  schema_version: string;
  replayed: boolean;
  dry_run: boolean;
}

interface KeyEntry {
  hash: string;
  reply: Envelope | null;
  at: number;
}

const MSG: Record<string, string> = {
  missing_credentials: 'Missing API credentials.',
  invalid_call_name: 'Invalid call name.',
  invalid_credentials: 'Invalid API credentials.',
  client_suspended: 'This API client is suspended.',
  invalid_environment: "Invalid environment. Use 'test' or 'production'.",
  production_disabled: 'Production access is not enabled for this client.',
  invalid_data: 'data must be an object.',
  unknown_call_name: 'Unknown call name.',
  invalid_field: 'Invalid field.',
  missing_idempotency_key: 'idempotency_key is required and must be a string of 1 to 128 characters.',
  idempotency_key_conflict: 'This idempotency_key was already used with different parameters.',
  otp_not_installed: 'The OTP bridge is not installed.',
  not_implemented: 'Not implemented yet.',
};

const KEY_TTL_MS = 30 * 86_400_000;
const PHASE2_CALLS = new Set(['get_config', 'upsert_customer', 'upsert_product', 'create_invoice', 'get_invoice', 'get_invoices', 'list_events', 'refresh_pay_link',
  'cancel_pending_reference', 'cancel_invoice', 'credit_invoice', 'send_notification']);

export class FakeOdoo {
  env: FakeOdooEnv = FakeOdoo.defaultEnv();
  calls: FakeOdooCall[] = [];
  deliveries: FakeOtpDelivery[] = [];
  faults: FakeOdooFault[] = [];
  private keys = new Map<string, KeyEntry>();
  private offsetMs = 0;

  static defaultEnv(): FakeOdooEnv {
    return {
      sandbox: true, productionEnabled: true, suspended: false, secret: null, otpInstalled: true, sms: true, whatsappAr: true, whatsappEn: true,
      portalPaymentEnabled: true, journalOk: true, taxOk: true, outstandingAccountOk: true,
    };
  }

  now(): number {
    return Date.now() + this.offsetMs;
  }

  advance(sec: number): void {
    this.offsetMs += sec * 1000;
  }

  reset(): void {
    this.env = FakeOdoo.defaultEnv();
    this.calls = [];
    this.deliveries = [];
    this.faults = [];
    this.keys.clear();
    this.offsetMs = 0;
  }

  callsOf(callname?: string): FakeOdooCall[] {
    return callname ? this.calls.filter((c) => c.callname === callname) : [...this.calls];
  }

  /** The next fault for this call, consumed. */
  takeFault(callname: string): FakeOdooFault | null {
    const i = this.faults.findIndex((f) => !f.callname || f.callname === callname);
    if (i < 0) return null;
    const f = this.faults[i]!;
    const left = (f.times ?? 1) - 1;
    if (left <= 0) this.faults.splice(i, 1);
    else this.faults[i] = { ...f, times: left };
    return f;
  }

  /** Handle one parsed JSON-RPC body with its Authorization header; returns the JSON-RPC response. */
  handle(body: unknown, authorization: string | null): Record<string, unknown> {
    const rpc = (body ?? {}) as { id?: unknown; params?: Record<string, unknown> };
    const id = rpc.id ?? null;
    if (!rpc || typeof rpc !== 'object' || !rpc.params || typeof rpc.params !== 'object') {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } };
    }
    const p = rpc.params;
    const callname = typeof p['callname'] === 'string' ? p['callname'] : '';
    const environment = p['environment'] === 'test' || p['environment'] === 'production' ? p['environment'] : null;
    const data = p['data'] === undefined ? {} : p['data'];
    const env = this.dispatch(p, authorization, callname, environment, data);
    this.calls.push({
      at: new Date(this.now()).toISOString(), callname, environment: typeof p['environment'] === 'string' ? p['environment'] : null,
      data: redact(data), code: env.code, error: env.error, replayed: env.replayed,
    });
    return { jsonrpc: '2.0', id, result: env };
  }

  private envelope(code: number, error: string | null, data: Record<string, unknown>, environment: 'test' | 'production' | null, extra: Partial<Envelope> = {}): Envelope {
    return {
      code, status: code === 200 ? 'success' : 'error', error, message: error ? (MSG[error] ?? 'Error.') : '', data, environment, schema_version: '1.0',
      replayed: false, dry_run: environment === 'test' && !this.env.sandbox, ...extra,
    };
  }

  private dispatch(p: Record<string, unknown>, authorization: string | null, callname: string, environment: 'test' | 'production' | null, data: unknown): Envelope {
    const fail = (code: number, error: string, env: 'test' | 'production' | null = environment, d: Record<string, unknown> = {}) => this.envelope(code, error, d, env);
    const secret = (authorization ?? '').replace(/^bearer\s+/i, '').trim();
    const publickey = typeof p['publickey'] === 'string' ? p['publickey'] : '';
    if (!publickey || !secret) return fail(401, 'missing_credentials');
    if (!/^[a-z0-9_]+$/.test(callname)) return fail(400, 'invalid_call_name');
    const goodSecret = this.env.secret ? secret === this.env.secret : secret !== 'wrong-secret';
    if (!/^pk_ecms_[0-9a-f]{32}$/.test(publickey) || !goodSecret) return fail(401, 'invalid_credentials');
    if (this.env.suspended) return fail(403, 'client_suspended');
    if (!environment) return fail(400, 'invalid_environment', null);
    if (environment === 'production' && !this.env.productionEnabled) return fail(403, 'production_disabled');
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail(400, 'invalid_data');
    const d = data as Record<string, unknown>;
    if (callname === 'ping') return this.ping(environment);
    if (callname === 'send_otp') return this.sendOtp(d, environment);
    if (PHASE2_CALLS.has(callname)) return fail(501, 'not_implemented');
    return fail(404, 'unknown_call_name');
  }

  private ping(environment: 'test' | 'production'): Envelope {
    const dry = environment === 'test' && !this.env.sandbox;
    const otp = { installed: this.env.otpInstalled, sms: !dry && this.env.otpInstalled && this.env.sms, whatsapp_ar: !dry && this.env.otpInstalled && this.env.whatsappAr, whatsapp_en: !dry && this.env.otpInstalled && this.env.whatsappEn };
    const data = dry
      ? {
        environment, company: { id: 0, name: 'ECMS Dry Run', vat: null }, currency: 'EGP', journal_ok: true, journal: { id: 0, name: 'اشتراكات ECMS', code: 'ECMS' },
        tax: { id: 0, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true }, tax_ok: true, outstanding_account_ok: true, portal_payment_enabled: true,
        providers: [{ code: 'demo', name: 'Demo', state: 'test' }], otp, schema_version: '1.0', server_time: new Date(this.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }
      : {
        environment, company: { id: environment === 'test' ? 7 : 1, name: environment === 'test' ? 'ECMS Sandbox' : 'Mediafish', vat: '100200300' }, currency: 'EGP',
        journal_ok: this.env.journalOk, journal: this.env.journalOk ? { id: 31, name: 'اشتراكات ECMS', code: 'ECMS' } : null,
        tax: this.env.taxOk ? { id: 55, name: 'VAT 14% (incl.)', amount: 14.0, price_include: true } : null, tax_ok: this.env.taxOk,
        outstanding_account_ok: this.env.outstandingAccountOk, portal_payment_enabled: this.env.portalPaymentEnabled,
        providers: [{ code: environment === 'test' ? 'demo' : 'fawry', name: environment === 'test' ? 'Demo' : 'Fawry', state: environment === 'test' ? 'test' : 'enabled' }],
        otp, schema_version: '1.0', server_time: new Date(this.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      };
    return this.envelope(200, null, data, environment);
  }

  private sendOtp(d: Record<string, unknown>, environment: 'test' | 'production'): Envelope {
    const key = typeof d['idempotency_key'] === 'string' ? d['idempotency_key'] : '';
    if (!key || key.length > 128) return this.envelope(400, 'missing_idempotency_key', {}, environment);
    const field = invalidOtpField(d);
    if (field) return this.envelope(400, 'invalid_field', { field }, environment);
    if (!this.env.otpInstalled) return this.envelope(501, 'otp_not_installed', {}, environment);
    const now = this.now();
    for (const [k, v] of this.keys) if (now - v.at > KEY_TTL_MS) this.keys.delete(k);
    const hash = paramsHash('send_otp', environment, d);
    const prev = this.keys.get(key);
    if (prev) {
      if (prev.hash !== hash) return this.envelope(409, 'idempotency_key_conflict', {}, environment);
      if (prev.reply) return { ...prev.reply, replayed: true };
    }
    const entry: KeyEntry = { hash, reply: null, at: prev?.at ?? now };
    this.keys.set(key, entry);
    const out = this.deliver(d, key, environment, now);
    entry.reply = out;
    return out;
  }

  private deliver(d: Record<string, unknown>, key: string, environment: 'test' | 'production', now: number): Envelope {
    if (environment === 'test' && !this.env.sandbox) return this.envelope(200, null, { sent: false, channel: null, reason_code: 'dry_run' }, environment);
    const lang = String(d['lang']);
    const wa = lang === 'en' ? this.env.whatsappEn : this.env.whatsappAr;
    const prefer = typeof d['prefer'] === 'string' ? d['prefer'] : 'sms_first';
    const order: ('sms' | 'whatsapp')[] = prefer === 'whatsapp_only' ? ['whatsapp'] : prefer === 'whatsapp_first' ? ['whatsapp', 'sms'] : ['sms', 'whatsapp'];
    let reason: string | null = null;
    for (const ch of order) {
      const ok = ch === 'sms' ? this.env.sms : wa;
      if (!ok) {
        reason ??= ch === 'sms' ? 'sms_not_configured' : 'whatsapp_template_unusable';
        continue;
      }
      this.deliveries.push({
        at: new Date(now).toISOString(), key, phone: String(d['phone_e164']), code: String(d['code']), channel: ch, purpose: String(d['purpose']), lang,
        smsText: ch === 'sms' && typeof d['sms_text'] === 'string' ? d['sms_text'] : null, isResend: d['is_resend'] === true,
      });
      return this.envelope(200, null, { sent: true, channel: ch, reason_code: reason }, environment);
    }
    return this.envelope(200, null, { sent: false, channel: null, reason_code: reason }, environment);
  }
}

/** §9 field checks (the first bad field's name, or null). */
function invalidOtpField(d: Record<string, unknown>): string | null {
  if (!/^otp:[A-Za-z0-9_-]{1,100}:[0-9]{1,6}$/.test(String(d['idempotency_key']))) return 'idempotency_key';
  if (typeof d['phone_e164'] !== 'string' || !/^\+[1-9][0-9]{7,14}$/.test(d['phone_e164'])) return 'phone_e164';
  if (typeof d['code'] !== 'string' || !/^[0-9]{4,8}$/.test(d['code'])) return 'code';
  if (d['lang'] !== 'ar' && d['lang'] !== 'en') return 'lang';
  if (typeof d['purpose'] !== 'string' || !/^[a-z][a-z0-9_]{0,31}$/.test(d['purpose'])) return 'purpose';
  if (d['brand'] !== undefined && (typeof d['brand'] !== 'string' || d['brand'].length > 64)) return 'brand';
  if (d['sms_text'] !== undefined && (typeof d['sms_text'] !== 'string' || d['sms_text'].length > 640 || !d['sms_text'].includes(String(d['code'])))) return 'sms_text';
  if (d['prefer'] !== undefined && !['sms_first', 'whatsapp_first', 'whatsapp_only'].includes(String(d['prefer']))) return 'prefer';
  if (d['is_resend'] !== undefined && typeof d['is_resend'] !== 'boolean') return 'is_resend';
  return null;
}

/** §5: {callname, environment, data without idempotency_key} — and for send_otp without code / sms_text. */
function paramsHash(callname: string, environment: string, d: Record<string, unknown>): string {
  const body: Record<string, unknown> = {};
  for (const k of Object.keys(d).sort()) if (k !== 'idempotency_key' && k !== 'code' && k !== 'sms_text') body[k] = d[k];
  return createHash('sha256').update(JSON.stringify({ callname, environment, data: body })).digest('hex');
}

/** The recorded copy of a call's data: never the code or the SMS text (like the real addon's redacted audit). */
function redact(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  if ('code' in out) out['code'] = '[redacted]';
  if ('sms_text' in out) out['sms_text'] = '[redacted]';
  return out;
}

/* ------------------------------------------------------------------ HTTP server */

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

/** The JSON-RPC endpoint path (ODOO_API_URL = http://127.0.0.1:<port>/ecms/api/v1). */
export const FAKE_ODOO_PATH = '/ecms/api/v1';

/** Start the fake on 127.0.0.1:`port` (0 = any free port). */
export function startFakeOdooServer(port: number, fake: FakeOdoo = new FakeOdoo()): Promise<{ server: Server; port: number; fake: FakeOdoo; url: string }> {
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
        if (req.method === 'GET' && path === '/__calls') return send(res, 200, fake.callsOf(url.searchParams.get('callname') ?? undefined));
        if (req.method === 'GET' && path === '/__otp') return send(res, 200, fake.deliveries);
        if (req.method === 'POST' && path === '/__otp') {
          const b = JSON.parse((await readBody(req)) || '{}') as Partial<FakeOtpDelivery>;
          if (typeof b.key !== 'string' || typeof b.phone !== 'string' || typeof b.code !== 'string') return send(res, 400, { error: 'key, phone and code are required' });
          fake.deliveries.push({
            at: new Date(fake.now()).toISOString(), key: b.key, phone: b.phone, code: b.code, channel: b.channel === 'whatsapp' ? 'whatsapp' : 'sms',
            purpose: String(b.purpose ?? ''), lang: String(b.lang ?? 'ar'), smsText: typeof b.smsText === 'string' ? b.smsText : null, isResend: b.isResend === true,
          });
          return send(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/__faults') {
          const b = JSON.parse((await readBody(req)) || '{}') as FakeOdooFault | FakeOdooFault[];
          fake.faults.push(...(Array.isArray(b) ? b : [b]));
          return send(res, 200, { ok: true, faults: fake.faults.length });
        }
        if (req.method === 'POST' && path === '/__clock') {
          const b = JSON.parse((await readBody(req)) || '{}') as { advanceSec?: number };
          fake.advance(Number(b.advanceSec ?? 0));
          return send(res, 200, { now: new Date(fake.now()).toISOString() });
        }
        if (path === '/__env') {
          if (req.method === 'POST') fake.env = { ...fake.env, ...(JSON.parse((await readBody(req)) || '{}') as Partial<FakeOdooEnv>) };
          return send(res, 200, fake.env);
        }
        if (req.method === 'POST' && path === FAKE_ODOO_PATH) {
          const text = await readBody(req);
          let body: unknown;
          try {
            body = JSON.parse(text);
          } catch {
            return send(res, 200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
          }
          const callname = String((body as { params?: { callname?: unknown } })?.params?.callname ?? '');
          const fault = fake.takeFault(callname);
          const runIt = !fault || fault.applied || fault.kind === 'drop_response';
          const answer = runIt ? fake.handle(body, req.headers.authorization ?? null) : null;
          if (fault) {
            if (fault.kind === 'timeout') {
              await sleep(fault.delayMs ?? 20_000);
              res.destroy();
              return;
            }
            if (fault.kind === 'drop_response') {
              res.destroy();
              return;
            }
            if (fault.kind === 'http500') return send(res, 500, 'Internal Server Error');
            if (fault.kind === 'rpc_error') return send(res, 200, { jsonrpc: '2.0', id: (body as { id?: unknown })?.id ?? null, error: { code: 200, message: 'Odoo Server Error' } });
            return send(res, 200, { jsonrpc: '2.0', id: (body as { id?: unknown })?.id ?? null, result: { code: 200 } });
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
      const p = typeof addr === 'object' && addr ? addr.port : port;
      resolve({ server, port: p, fake, url: `http://127.0.0.1:${p}${FAKE_ODOO_PATH}` });
    });
  });
}

// `node fake-odoo-server.ts --port 3419`
if (process.argv[1] && /fake-odoo-server\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 3419;
  startFakeOdooServer(port).then(
    (s) => console.log(`fake Odoo listening on ${s.url}`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
