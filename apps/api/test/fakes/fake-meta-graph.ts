/**
 * A stateful stand-in for Meta's Graph API — the WhatsApp Cloud API subset M1 / M2 / C1 call — and for Meta's side of
 * the webhooks, for tests and e2e (Phase 5, wa-0). Self-contained (node: built-ins; the `@ecms/shared` import is types
 * only), so Node 22 runs it directly:
 *
 *   node apps/api/test/fakes/fake-meta-graph.ts --port 3570
 *   API: WA_GRAPH_URL=http://127.0.0.1:3570 (any WA_GRAPH_VERSION like v26.0: the fake serves every `/vNN.0/…`)
 *   Credentials: the default account (FAKE_META_ACCOUNT) or POST /__accounts.
 *
 * ACCOUNTS (several centers at once): {appId, appSecret, wabaId, phoneNumberId, display phone, verified name, quality,
 * tier, the System User token + its scopes + expiry, the two-step PIN, registered, the webhook callback + verify token,
 * the WABA's app subscription, `locked`}. A Bearer token opens only its own account's objects.
 *
 * GRAPH (every path under /vNN.0; errors are Graph's {error: {message, type, code, error_subcode?, error_data?, fbtrace_id}}):
 *   GET    debug_token?input_token=…&access_token=<appId>|<appSecret>  → {data: {app_id, type: 'SYSTEM_USER', is_valid,
 *          expires_at (0 = never), scopes, granular_scopes}} — a wrong app secret: 400 code 190; an unknown / revoked token:
 *          is_valid false; a live token of ANOTHER app: 400 code 100 «The App_id in the input_token did not match the
 *          Viewing App» (as Meta answers). With the token itself as access_token (self-inspection): its own app's data.
 *   GET    {app}?fields=id,name  → {id, name: appName} with the app token (a wrong secret: 400 code 190) or a token of
 *          that app (another app's token: 400 code 100).
 *   GET    {phone}?fields=…               → id, display_phone_number, verified_name, quality_rating, messaging_limit_tier,
 *                                          code_verification_status, platform_type (CLOUD_API once registered, else NOT_APPLICABLE)
 *   GET    {waba}/phone_numbers           → {data: [the account's phone]}
 *   POST   {phone}/register {messaging_product, pin}  → {success: true}; another PIN: 400 code 133005
 *   POST   {phone}/messages               → text / template / image / document / audio / video / sticker / location /
 *          reaction, or a read receipt {status: 'read', message_id}. {messaging_product, contacts: [{input, wa_id}],
 *          messages: [{id: 'wamid.…', message_status?}]}. Checks: the template exists in that language (404 code 132001),
 *          is APPROVED (paused 132015, else 132001), its NAMED body parameters match exactly (400 code 132000); free text
 *          outside the 24-hour window (no inbound from that number in 24 h of the fake clock) → a `failed` status webhook
 *          with 131047 (Meta's way; env windowErrors 'sync' answers 400 131047 instead); the same recipient again within
 *          pairSpacingMs → 400 code 131056; a locked account → 400 code 131031; a revoked token → 401 code 190; a number in
 *          env.notOnWhatsApp → a `failed` webhook 131026. With env.autoStatuses (default) an accepted message gets
 *          `sent` then `delivered` status webhooks carrying its biz_opaque_callback_data.
 *   POST   {phone}/media (multipart: file, type, messaging_product) → {id}
 *   GET    {media-id}                     → {url: '<fake>/__media/<id>', mime_type, sha256, file_size, id, messaging_product}
 *   GET    /__media/<id> (Bearer)         → the bytes (Meta's lookaside URL; another account's token: 401)
 *   DELETE {media-id}                     → {success: true}
 *   GET    {waba}/message_templates[?name=]  → {data: [{id, name, language, status, category, components, rejected_reason?}], paging}
 *   POST   {waba}/message_templates       → {id, status: 'PENDING', category}; checks Meta's rules (name, category, a
 *          parameter at either end: 400 code 100 subcode 2388299, named examples for every parameter, a duplicate name +
 *          language: subcode 2388024). env.autoApprove (default true): approved after approveDelayMs with a signed
 *          `message_template_status_update` webhook; env.rejectTemplates[name] rejects with that reason instead;
 *          env.reclassify[name] then sends `template_category_update`.
 *   DELETE {waba}/message_templates?name= → {success: true}
 *   GET    {app}/subscriptions?access_token=<appId>|<appSecret> → {data: [{object: 'whatsapp_business_account',
 *          callback_url, active, fields}]} — none until a POST (or a test's /__accounts {callbackUrl, callbackActive}:
 *          another system's webhook on the same app);
 *   POST   {app}/subscriptions?access_token=<appId>|<appSecret> {object, callback_url, verify_token, fields} → Meta's
 *          handshake first: GET callback_url?hub.mode=subscribe&hub.challenge=<n>&hub.verify_token=… must answer the
 *          challenge (else 400 code 2200 «Callback verification failed»); then {success: true}. GET → {data: [...]}.
 *   POST|GET|DELETE {waba}/subscribed_apps (Bearer) → {success: true} / {data: [{whatsapp_business_api_data: {id, name}}]}
 *          — a POST subscribes the app of the TOKEN making the call (its `tokenAppId`); a test sets `subscribedAppIds`.
 *
 * CONVERSIONS API (Phase 7, P7-B: the tracking relay's Meta provider; any token is accepted, none → 400 code 190):
 *   POST   {pixel}/events {data: [...], test_event_code?, access_token} → {events_received, messages: [], fbtrace_id};
 *          recorded with the token masked (GET /__capi). env.capiFail (a Graph error code) answers that error instead.
 *
 * WEBHOOKS (Meta → the account's callback_url; `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body with the
 * app secret>`; JSON exactly as Meta's `whatsapp_business_account` object):
 *   POST /__inbound {from, type, text?, caption?, media? (base64), mime?, filename?, name?, context?, emoji?, reactTo?,
 *        location?, phoneNumberId?, wabaId?, forged?, duplicate?, timestamp?} → an inbound message (opens the window; its
 *        media registered for GET {media-id}); `wabaId` / `phoneNumberId` of ANOTHER account = a cross-center injection
 *        test; `forged` signs with a wrong secret; `duplicate` delivers the same bytes twice.
 *   POST /__status {wamid, status, errorCode?, forged?, duplicate?} · POST /__template-status {name, language, event, reason?}
 *   POST /__template-category {name, language, newCategory} · POST /__quality {event, quality?, tier?}
 *   POST /__webhook {payload, appId?, forged?} — any payload, signed.
 *
 * CONTROL: POST /__reset · GET|POST /__env · GET|POST /__accounts · POST /__clock {advanceMs} · GET /__calls (no token,
 * no secret) · GET /__messages · GET /__templates · GET /__webhooks (deliveries: field, status, signatureOk) · GET /__capi
 * (the Conversions API events) · GET /__health
 *   POST /__faults {path?, kind, code?, times?, applied?, delayMs?} — path: a substring of the Graph path (e.g.
 *        '/messages'); kind: timeout (held, then the socket closed) | drop_response (`applied`: the call ran first — the
 *        in-doubt path) | http500 | error (a Graph error with `code`: 190 → 401, else 400).
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { WaTemplateCategory } from '@ecms/shared';

export interface FakeMetaAccount {
  appId: string;
  appSecret: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string;
  verifiedName: string;
  quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';
  tier: string;
  token: string;
  scopes: string[];
  /** debug_token's expires_at (seconds; 0 = never) */
  tokenExpiresAt: number;
  tokenRevoked: boolean;
  pin: string;
  registered: boolean;
  /** the app's name (GET /{app}?fields=name); default «ECMS fake app» */
  appName?: string;
  callbackUrl: string | null;
  /** GET {app}/subscriptions' `active` of that callback (default true; a test sets false for a paused subscription) */
  callbackActive?: boolean;
  verifyToken: string | null;
  fields: string[];
  /** POST {waba}/subscribed_apps happened */
  wabaSubscribed: boolean;
  /**
   * The app the account's token was GENERATED in (default: `appId`) — another one models a System User token of another
   * app holding this account's assets: it reaches the phone and the WABA, its app-token inspection answers #100, its
   * self-inspection names that app (`tokenAppName`).
   */
  tokenAppId?: string;
  tokenAppName?: string;
  /** the apps subscribed to the WABA (GET {waba}/subscribed_apps); default: [the token's app] once a POST happened */
  subscribedAppIds?: string[];
  /** 131031: the business account is locked */
  locked: boolean;
}

export interface FakeMetaEnv {
  autoApprove: boolean;
  approveDelayMs: number;
  rejectTemplates: Record<string, string>;
  reclassify: Record<string, WaTemplateCategory>;
  pairSpacingMs: number;
  windowErrors: 'async' | 'sync';
  autoStatuses: boolean;
  notOnWhatsApp: string[];
  /** Phase 7: answer every Conversions API call with this Graph error code (0 / absent = accept) */
  capiFail?: number;
}

/** One Conversions API call (`POST {pixel}/events`), as the fake received it. */
export interface FakeMetaCapiCall {
  at: string;
  pixelId: string;
  version: string;
  /** the access token, masked to its last 4 characters */
  token: string;
  testEventCode: string | null;
  data: Record<string, unknown>[];
}

export interface FakeMetaTemplate {
  id: string;
  wabaId: string;
  name: string;
  language: string;
  category: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED';
  rejectedReason: string | null;
  components: Record<string, unknown>[];
  parameterFormat: 'named' | 'positional';
}

export interface FakeMetaMessage {
  wamid: string;
  phoneNumberId: string;
  to: string;
  type: string;
  body: Record<string, unknown>;
  opaque: string | null;
  at: string;
  /** the last status webhook sent for it */
  status: string;
}

export interface FakeMetaFault {
  path?: string;
  kind: 'timeout' | 'drop_response' | 'http500' | 'error';
  code?: number;
  times?: number;
  applied?: boolean;
  delayMs?: number;
}

export interface FakeMetaCall {
  at: string;
  method: string;
  version: string;
  path: string;
  status: number;
  /** the account the token opened (null: none / app token) */
  phoneNumberId: string | null;
}

export interface FakeMetaWebhook {
  at: string;
  url: string;
  field: string;
  status: number | null;
  signatureOk: boolean;
}

export const FAKE_META_ACCOUNT: FakeMetaAccount = {
  appId: '1234567890123', appSecret: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', wabaId: '102030405060708', phoneNumberId: '109876543210987',
  displayPhone: '+20 10 0000 0001', verifiedName: 'مركز النور', quality: 'GREEN', tier: 'TIER_1K',
  token: 'EAAFAKEtokenForTheDefaultAccount0000000000', scopes: ['whatsapp_business_messaging', 'whatsapp_business_management', 'business_management'],
  tokenExpiresAt: 0, tokenRevoked: false, pin: '123456', registered: true, callbackUrl: null, verifyToken: null, fields: [], wabaSubscribed: false,
  locked: false,
};

export const FAKE_META_DEFAULT_ENV: FakeMetaEnv = {
  autoApprove: true, approveDelayMs: 0, rejectTemplates: {}, reclassify: {}, pairSpacingMs: 6_000, windowErrors: 'async', autoStatuses: true, notOnWhatsApp: [],
};

/** Meta's webhook signature: `sha256=` + hex HMAC-SHA256 of the raw body with the app secret. */
export function signMetaWebhook(appSecret: string, rawBody: string | Buffer): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
}

const digits = (s: string) => s.replace(/\D/g, '');
const graphError = (code: number, message: string, extra: Record<string, unknown> = {}) => ({
  error: { message, type: code === 190 ? 'OAuthException' : 'OAuthException', code, ...extra, fbtrace_id: `fake${randomBytes(6).toString('hex')}` },
});
const PARAM_RE = /\{\{([^{}]+)\}\}/g;

export class FakeMeta {
  env: FakeMetaEnv = structuredClone(FAKE_META_DEFAULT_ENV);
  accounts: FakeMetaAccount[] = [structuredClone(FAKE_META_ACCOUNT)];
  templates: FakeMetaTemplate[] = [];
  messages: FakeMetaMessage[] = [];
  media = new Map<string, { accountPhone: string; bytes: Buffer; mime: string; filename: string | null }>();
  faults: FakeMetaFault[] = [];
  calls: FakeMetaCall[] = [];
  webhooks: FakeMetaWebhook[] = [];
  capi: FakeMetaCapiCall[] = [];
  /** `${phoneNumberId}|${waId}` → the last inbound (fake clock ms) */
  lastInbound = new Map<string, number>();
  /** `${phoneNumberId}|${to}` → the last send (fake clock ms) */
  lastSend = new Map<string, number>();
  baseUrl = '';
  private clockOffset = 0;
  private seq = 0;
  private timers = new Set<NodeJS.Timeout>();

  now(): number {
    return Date.now() + this.clockOffset;
  }
  advance(ms: number): void {
    this.clockOffset += ms;
  }
  reset(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.env = structuredClone(FAKE_META_DEFAULT_ENV);
    this.accounts = [structuredClone(FAKE_META_ACCOUNT)];
    this.templates = [];
    this.messages = [];
    this.media.clear();
    this.faults = [];
    this.calls = [];
    this.webhooks = [];
    this.capi = [];
    this.lastInbound.clear();
    this.lastSend.clear();
    this.clockOffset = 0;
  }

  /** Run later (a webhook after the answer); cleared by reset(). */
  later(ms: number, fn: () => Promise<void> | void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      void Promise.resolve(fn()).catch(() => undefined);
    }, ms);
    t.unref();
    this.timers.add(t);
  }

  wamid(): string {
    return `wamid.HBgM${randomBytes(12).toString('base64url')}${++this.seq}`;
  }

  /** The app a token was generated in, and its name. */
  tokenAppOf(t: FakeMetaAccount): { id: string; name: string } {
    const id = t.tokenAppId ?? t.appId;
    return { id, name: t.tokenAppName ?? this.accounts.find((a) => a.appId === id)?.appName ?? 'ECMS fake app' };
  }

  accountByToken(token: string | null): FakeMetaAccount | null {
    return token ? this.accounts.find((a) => a.token === token) ?? null : null;
  }
  accountOf(id: string): FakeMetaAccount | null {
    return this.accounts.find((a) => a.phoneNumberId === id || a.wabaId === id || a.appId === id) ?? null;
  }

  takeFault(path: string): FakeMetaFault | null {
    const i = this.faults.findIndex((f) => !f.path || path.includes(f.path));
    if (i < 0) return null;
    const f = this.faults[i]!;
    if (f.times === undefined || f.times <= 1) this.faults.splice(i, 1);
    else f.times--;
    return f;
  }

  /* ---------------------------------------------------------------- webhooks */

  /** POST a webhook payload to the account's callback, signed with its app secret (or a wrong one: `forged`). */
  async deliver(account: FakeMetaAccount, payload: unknown, opts: { forged?: boolean; duplicate?: boolean } = {}): Promise<number | null> {
    const raw = JSON.stringify(payload);
    const field = String((payload as { entry?: { changes?: { field?: string }[] }[] }).entry?.[0]?.changes?.[0]?.field ?? '');
    if (!account.callbackUrl) {
      this.webhooks.push({ at: new Date(this.now()).toISOString(), url: '', field, status: null, signatureOk: !opts.forged });
      return null;
    }
    const send = async (): Promise<number | null> => {
      let status: number | null = null;
      try {
        const res = await fetch(account.callbackUrl!, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': signMetaWebhook(opts.forged ? `${account.appSecret}x` : account.appSecret, raw) },
          body: raw,
        });
        status = res.status;
        await res.body?.cancel().catch(() => undefined);
      } catch {
        status = null;
      }
      this.webhooks.push({ at: new Date(this.now()).toISOString(), url: account.callbackUrl!, field, status, signatureOk: !opts.forged });
      return status;
    };
    const first = await send();
    if (opts.duplicate) await send();
    return first;
  }

  private entry(account: FakeMetaAccount, field: string, value: Record<string, unknown>, o: { wabaId?: string } = {}) {
    return { object: 'whatsapp_business_account', entry: [{ id: o.wabaId ?? account.wabaId, changes: [{ value, field }] }] };
  }

  private metadata(account: FakeMetaAccount, phoneNumberId?: string) {
    return { messaging_product: 'whatsapp', metadata: { display_phone_number: digits(account.displayPhone), phone_number_id: phoneNumberId ?? account.phoneNumberId } };
  }

  /** An inbound message from a contact (opens the 24-hour window). */
  async inbound(b: {
    from: string; type?: string; text?: string; caption?: string; media?: string; mime?: string; filename?: string; name?: string; context?: string;
    emoji?: string; reactTo?: string; location?: { latitude: number; longitude: number; name?: string; address?: string }; phoneNumberId?: string;
    wabaId?: string; forged?: boolean; duplicate?: boolean; timestamp?: number; account?: string;
  }): Promise<{ wamid: string; mediaId: string | null; status: number | null }> {
    const account = (b.account ? this.accountOf(b.account) : null) ?? this.accounts[0]!;
    const from = digits(b.from);
    const type = b.type ?? 'text';
    const wamid = this.wamid();
    const ts = String(Math.floor((b.timestamp ?? this.now()) / 1000));
    const msg: Record<string, unknown> = { from, id: wamid, timestamp: ts, type };
    let mediaId: string | null = null;
    if (['image', 'document', 'audio', 'voice', 'video', 'sticker'].includes(type)) {
      mediaId = String(Date.now()) + String(++this.seq);
      const bytes = Buffer.from(b.media ?? '', 'base64');
      const mime = b.mime ?? (type === 'image' ? 'image/jpeg' : type === 'document' ? 'application/pdf' : type === 'sticker' ? 'image/webp' : type === 'video' ? 'video/mp4' : 'audio/ogg');
      this.media.set(mediaId, { accountPhone: account.phoneNumberId, bytes, mime, filename: b.filename ?? null });
      const key = type === 'voice' ? 'audio' : type;
      msg['type'] = key;
      msg[key] = {
        id: mediaId, mime_type: mime, sha256: createHash('sha256').update(bytes).digest('base64'), ...(type === 'voice' ? { voice: true } : {}),
        ...(b.caption ? { caption: b.caption } : {}), ...(b.filename ? { filename: b.filename } : {}),
      };
    } else if (type === 'text') {
      msg['text'] = { body: b.text ?? '' };
    } else if (type === 'location') {
      msg['location'] = b.location ?? { latitude: 30.0444, longitude: 31.2357 };
    } else if (type === 'reaction') {
      msg['reaction'] = { message_id: b.reactTo ?? '', emoji: b.emoji ?? '👍' };
    } else if (type === 'button') {
      msg['button'] = { text: b.text ?? 'إيقاف', payload: b.text ?? 'إيقاف' };
    } else {
      msg['type'] = 'unsupported';
      msg['errors'] = [{ code: 131051, title: 'Message type unknown', message: 'Message type unknown', error_data: { details: 'Message type is currently not supported.' } }];
    }
    if (b.context) msg['context'] = { from: digits(account.displayPhone), id: b.context };
    this.lastInbound.set(`${b.phoneNumberId ?? account.phoneNumberId}|${from}`, b.timestamp ?? this.now());
    const value = { ...this.metadata(account, b.phoneNumberId), contacts: [{ profile: { name: b.name ?? 'ولي أمر' }, wa_id: from }], messages: [msg] };
    const status = await this.deliver(account, this.entry(account, 'messages', value, { wabaId: b.wabaId }), b);
    return { wamid, mediaId, status };
  }

  /** A status webhook for a sent message (its biz_opaque_callback_data included). */
  async status(b: { wamid: string; status: string; errorCode?: number; forged?: boolean; duplicate?: boolean }): Promise<number | null> {
    const m = this.messages.find((x) => x.wamid === b.wamid);
    const account = (m ? this.accountOf(m.phoneNumberId) : null) ?? this.accounts[0]!;
    if (m) m.status = b.status;
    const st: Record<string, unknown> = { id: b.wamid, status: b.status, timestamp: String(Math.floor(this.now() / 1000)), recipient_id: m?.to ?? '' };
    if (m?.opaque) st['biz_opaque_callback_data'] = m.opaque;
    if (b.status === 'failed') {
      const code = b.errorCode ?? 131026;
      st['errors'] = [{ code, title: ERROR_TITLES[code] ?? 'Message failed', message: ERROR_TITLES[code] ?? 'Message failed', error_data: { details: 'fake' } }];
    }
    if (b.status === 'sent' || b.status === 'delivered') st['conversation'] = { id: 'conv', origin: { type: 'utility' } };
    return this.deliver(account, this.entry(account, 'messages', { ...this.metadata(account, m?.phoneNumberId), statuses: [st] }), b);
  }

  async templateStatus(b: { name: string; language: string; event: FakeMetaTemplate['status']; reason?: string; wabaId?: string }): Promise<number | null> {
    const t = this.templates.find((x) => x.name === b.name && x.language === b.language && (!b.wabaId || x.wabaId === b.wabaId));
    const account = (t ? this.accountOf(t.wabaId) : null) ?? this.accounts[0]!;
    if (t) {
      t.status = b.event;
      t.rejectedReason = b.event === 'REJECTED' ? b.reason ?? 'INVALID_FORMAT' : null;
    }
    return this.deliver(account, this.entry(account, 'message_template_status_update', {
      event: b.event, message_template_id: Number(t?.id ?? 0), message_template_name: b.name, message_template_language: b.language,
      reason: b.event === 'REJECTED' ? b.reason ?? 'INVALID_FORMAT' : 'NONE',
    }));
  }

  async templateCategory(b: { name: string; language: string; newCategory: WaTemplateCategory }): Promise<number | null> {
    const t = this.templates.find((x) => x.name === b.name && x.language === b.language);
    const account = (t ? this.accountOf(t.wabaId) : null) ?? this.accounts[0]!;
    const previous = t?.category ?? 'UTILITY';
    if (t) t.category = b.newCategory;
    return this.deliver(account, this.entry(account, 'template_category_update', {
      message_template_id: Number(t?.id ?? 0), message_template_name: b.name, message_template_language: b.language, previous_category: previous, new_category: b.newCategory,
    }));
  }

  async quality(b: { event: 'DOWNGRADE' | 'UPGRADE' | 'FLAGGED' | 'UNFLAGGED'; quality?: FakeMetaAccount['quality']; tier?: string; account?: string }): Promise<number | null> {
    const account = (b.account ? this.accountOf(b.account) : null) ?? this.accounts[0]!;
    if (b.quality) account.quality = b.quality;
    if (b.tier) account.tier = b.tier;
    return this.deliver(account, this.entry(account, 'phone_number_quality_update', {
      display_phone_number: digits(account.displayPhone), event: b.event, current_limit: account.tier,
    }));
  }

  /* ---------------------------------------------------------------- Graph */

  /** One Graph call: [status, body]. `version` is recorded only. */
  /** `POST {pixel}/events`: the Conversions API (a numeric pixel / dataset id). */
  isCapi(method: string, path: string): boolean {
    return method === 'POST' && /^\/\d{5,20}\/events$/.test(path);
  }

  /** The Conversions API (Phase 7): any token is accepted (none: 190), the events are recorded as received. */
  capiEvents(version: string, path: string, query: URLSearchParams, body: Record<string, unknown>): [number, unknown] {
    const token = (query.get('access_token') ?? (typeof body['access_token'] === 'string' ? body['access_token'] : '')) || '';
    if (!token) return [400, graphError(190, 'An access token is required to request this resource.')];
    if (this.env.capiFail) return [400, graphError(this.env.capiFail, 'Invalid parameter')];
    const data = Array.isArray(body['data']) ? (body['data'] as Record<string, unknown>[]) : [];
    if (!data.length) return [400, graphError(100, 'Invalid parameter', { error_user_msg: 'data is required' })];
    this.capi.push({
      at: new Date(this.now()).toISOString(), pixelId: path.split('/')[1]!, version, token: `***${token.slice(-4)}`,
      testEventCode: typeof body['test_event_code'] === 'string' ? body['test_event_code'] : null, data,
    });
    return [200, { events_received: data.length, messages: [], fbtrace_id: `fake${randomBytes(6).toString('hex')}` }];
  }

  async graph(method: string, path: string, query: URLSearchParams, token: string | null, body: Record<string, unknown>, files: MultipartFile[]): Promise<[number, unknown]> {
    const seg = path.split('/').filter(Boolean);
    const appToken = (query.get('access_token') ?? (typeof body['access_token'] === 'string' ? body['access_token'] : '')) || '';
    const bearer = token ?? (appToken.includes('|') ? null : appToken || null);
    const account = this.accountByToken(bearer);
    const userAuth = (owner: FakeMetaAccount | null): [number, unknown] | null => {
      if (!bearer) return [401, graphError(190, 'An access token is required to request this resource.')];
      if (!account || account.tokenRevoked) return [401, graphError(190, 'Error validating access token: The session has been invalidated.', { error_subcode: 460 })];
      if (account.tokenExpiresAt && account.tokenExpiresAt * 1000 < this.now()) return [401, graphError(190, 'Error validating access token: Session has expired.', { error_subcode: 463 })];
      if (!owner || owner !== account) return [400, graphError(100, 'Unsupported request - object does not exist or no permission.', { error_subcode: 33 })];
      return null;
    };

    // debug_token
    if (seg[0] === 'debug_token' && method === 'GET') {
      const t = this.accountByToken(query.get('input_token'));
      const live = (x: FakeMetaAccount | null) => !!x && !x.tokenRevoked && (!x.tokenExpiresAt || x.tokenExpiresAt * 1000 > this.now());
      const answer = (appOf: { id: string; name: string }, valid: boolean): [number, unknown] => [200, {
        data: {
          app_id: appOf.id, type: 'SYSTEM_USER', application: appOf.name, is_valid: valid, expires_at: t?.tokenExpiresAt ?? 0,
          scopes: valid ? t!.scopes : [], granular_scopes: valid ? t!.scopes.filter((s) => s.startsWith('whatsapp')).map((scope) => ({ scope, target_ids: [t!.wabaId] })) : [],
        },
      }];
      if (!appToken.includes('|')) {
        // a token inspecting itself (input_token = access_token): Meta answers for the token's OWN app
        if (!bearer || !account) return [400, graphError(190, 'Invalid OAuth access token - Cannot parse access token')];
        if (!t || t.token !== account.token) return [400, graphError(100, 'Invalid parameter: input_token must be the access token itself')];
        return answer(this.tokenAppOf(t), live(t));
      }
      const [appId, secret] = appToken.split('|');
      const app = appId ? this.accountOf(appId) : null;
      if (!app || app.appId !== appId || app.appSecret !== secret) return [400, graphError(190, 'Invalid OAuth access token signature.')];
      // a live token of ANOTHER app: Meta refuses to inspect it with this app's token (what production showed)
      if (t && live(t) && this.tokenAppOf(t).id !== app.appId) return [400, graphError(100, '(#100) The App_id in the input_token did not match the Viewing App')];
      return answer({ id: app.appId, name: app.appName ?? 'ECMS fake app' }, live(t) && this.tokenAppOf(t!).id === app.appId);
    }

    // an app object: GET /{app}?fields=id,name with the app's own token (a wrong secret: 190) or a token of that app
    const appIds = new Set(this.accounts.flatMap((a) => [a.appId, ...(a.tokenAppId ? [a.tokenAppId] : [])]));
    if (!seg[1] && method === 'GET' && appIds.has(seg[0] ?? '') && !this.accounts.some((a) => a.phoneNumberId === seg[0] || a.wabaId === seg[0])) {
      const app = this.accounts.find((a) => a.appId === seg[0]);
      const appName = app?.appName ?? this.accounts.find((a) => a.tokenAppId === seg[0])?.tokenAppName ?? 'ECMS fake app';
      if (appToken.includes('|')) {
        const [appId, secret] = appToken.split('|');
        if (!app || appId !== app.appId || secret !== app.appSecret) return [400, graphError(190, 'Invalid OAuth access token signature.')];
      } else {
        if (!bearer || !account || account.tokenRevoked) return [401, graphError(190, 'Error validating access token: The session has been invalidated.', { error_subcode: 460 })];
        if (this.tokenAppOf(account).id !== seg[0]) return [400, graphError(100, 'Unsupported get request. Object does not exist or no permission.', { error_subcode: 33 })];
      }
      return [200, { id: seg[0], name: appName }];
    }
    const target = seg[0] ?? '';
    const sub = seg[1] ?? '';
    const owner = this.accountOf(target);

    // media object (GET / DELETE {media-id})
    if (!sub && this.media.has(target)) {
      const m = this.media.get(target)!;
      const denied = userAuth(this.accountOf(m.accountPhone));
      if (denied) return denied;
      if (method === 'DELETE') {
        this.media.delete(target);
        return [200, { success: true }];
      }
      return [200, {
        url: `${this.baseUrl}/__media/${target}`, mime_type: m.mime, sha256: createHash('sha256').update(m.bytes).digest('hex'),
        file_size: m.bytes.length, id: target, messaging_product: 'whatsapp',
      }];
    }

    // app subscriptions (app token)
    if (sub === 'subscriptions') {
      const [appId, secret] = appToken.split('|');
      const app = this.accountOf(target);
      if (!app || app.appId !== target || appId !== app.appId || secret !== app.appSecret) return [400, graphError(190, 'Invalid OAuth access token signature.')];
      if (method === 'GET') {
        return [200, { data: app.callbackUrl ? [{ object: 'whatsapp_business_account', callback_url: app.callbackUrl, active: app.callbackActive !== false, fields: app.fields.map((name) => ({ name, version: 'v26.0' })) }] : [] }];
      }
      if (method === 'DELETE') {
        app.callbackUrl = null;
        return [200, { success: true }];
      }
      const callback = String(body['callback_url'] ?? '');
      const verify = String(body['verify_token'] ?? '');
      const challenge = String(Math.floor(Math.random() * 1e9));
      let ok = false;
      try {
        const u = new URL(callback);
        u.searchParams.set('hub.mode', 'subscribe');
        u.searchParams.set('hub.challenge', challenge);
        u.searchParams.set('hub.verify_token', verify);
        const res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
        ok = res.status === 200 && (await res.text()).trim() === challenge;
      } catch {
        ok = false;
      }
      if (!ok) return [400, graphError(2200, 'Callback verification failed with the following errors: HTTP Status Code = 403')];
      app.callbackUrl = callback;
      app.callbackActive = true;
      app.verifyToken = verify;
      app.fields = String(body['fields'] ?? 'messages').split(',').map((f) => f.trim()).filter(Boolean);
      return [200, { success: true }];
    }

    const denied = userAuth(owner);
    if (denied) return denied;
    const a = owner!;

    if (!sub && target === a.phoneNumberId && method === 'GET') {
      return [200, {
        id: a.phoneNumberId, display_phone_number: a.displayPhone, verified_name: a.verifiedName, quality_rating: a.quality, messaging_limit_tier: a.tier,
        code_verification_status: 'VERIFIED', platform_type: a.registered ? 'CLOUD_API' : 'NOT_APPLICABLE', name_status: 'APPROVED',
        throughput: { level: 'STANDARD' },
      }];
    }
    if (sub === 'phone_numbers' && target === a.wabaId && method === 'GET') {
      return [200, { data: [{ id: a.phoneNumberId, display_phone_number: a.displayPhone, verified_name: a.verifiedName, quality_rating: a.quality }] }];
    }
    if (sub === 'register' && target === a.phoneNumberId && method === 'POST') {
      if (String(body['pin'] ?? '') !== a.pin) return [400, graphError(133005, 'Two step verification PIN Mismatch')];
      a.registered = true;
      return [200, { success: true }];
    }
    if (sub === 'subscribed_apps' && target === a.wabaId) {
      // POST subscribes the app of the TOKEN making the call (as Meta does)
      const mine = this.tokenAppOf(a).id;
      const list = a.subscribedAppIds ?? (a.wabaSubscribed ? [mine] : []);
      if (method === 'POST') {
        a.wabaSubscribed = true;
        a.subscribedAppIds = [...new Set([...list, mine])];
      }
      if (method === 'DELETE') {
        a.wabaSubscribed = false;
        a.subscribedAppIds = list.filter((x) => x !== mine);
      }
      if (method === 'GET') {
        const nameOf = (id: string) => this.accounts.find((x) => x.appId === id)?.appName ?? this.accounts.find((x) => x.tokenAppId === id)?.tokenAppName ?? 'ECMS fake app';
        return [200, { data: list.map((id) => ({ whatsapp_business_api_data: { id, name: nameOf(id) } })) }];
      }
      return [200, { success: true }];
    }
    if (sub === 'media' && target === a.phoneNumberId && method === 'POST') {
      const file = files.find((f) => f.name === 'file');
      if (body['messaging_product'] !== 'whatsapp' || !file) return [400, graphError(100, 'Invalid parameter')];
      const id = String(Date.now()) + String(++this.seq);
      this.media.set(id, { accountPhone: a.phoneNumberId, bytes: file.bytes, mime: file.contentType ?? String(body['type'] ?? 'application/octet-stream'), filename: file.filename });
      return [200, { id }];
    }
    if (sub === 'message_templates' && target === a.wabaId) return this.templatesCall(method, a, query, body);
    if (sub === 'messages' && target === a.phoneNumberId && method === 'POST') return this.send(a, body);
    return [400, graphError(100, `Unsupported ${method} request.`, { error_subcode: 33 })];
  }

  private templatesCall(method: string, a: FakeMetaAccount, query: URLSearchParams, body: Record<string, unknown>): [number, unknown] {
    const mine = this.templates.filter((t) => t.wabaId === a.wabaId);
    if (method === 'GET') {
      const name = query.get('name');
      return [200, {
        data: mine.filter((t) => !name || t.name === name).map((t) => ({
          id: t.id, name: t.name, language: t.language, status: t.status, category: t.category, components: t.components, parameter_format: t.parameterFormat.toUpperCase(),
          ...(t.rejectedReason ? { rejected_reason: t.rejectedReason } : {}),
        })),
        paging: { cursors: { before: 'b', after: 'a' } },
      }];
    }
    if (method === 'DELETE') {
      const name = query.get('name');
      this.templates = this.templates.filter((t) => !(t.wabaId === a.wabaId && t.name === name));
      return [200, { success: true }];
    }
    const name = String(body['name'] ?? '');
    const language = String(body['language'] ?? '');
    const category = String(body['category'] ?? '');
    const components = (Array.isArray(body['components']) ? body['components'] : []) as Record<string, unknown>[];
    const format = String(body['parameter_format'] ?? 'positional').toLowerCase() === 'named' ? 'named' : 'positional';
    if (!/^[a-z0-9_]{1,512}$/.test(name)) return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388042, error_user_msg: 'Template name can only contain lowercase letters, numbers and underscores.' })];
    if (!['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(category)) return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388085 })];
    if (mine.some((t) => t.name === name && t.language === language)) return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388024, error_user_msg: 'Content in this language already exists.' })];
    const bodyC = components.find((c) => String(c['type']).toUpperCase() === 'BODY');
    if (!bodyC) return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388043 })];
    if (category !== 'AUTHENTICATION') {
      const text = String(bodyC['text'] ?? '');
      if (text.length > 1024) return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388040 })];
      if (/^\s*\{\{/.test(text) || /\}\}[\s.,،؛:!?؟)(\-—]*$/.test(text)) {
        return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388299, error_user_msg: 'Variables can\'t be at the start or end of the template.' })];
      }
      const used = [...text.matchAll(PARAM_RE)].map((m) => m[1]!);
      if (format === 'named') {
        const ex = ((bodyC['example'] as { body_text_named_params?: { param_name: string; example: string }[] } | undefined)?.body_text_named_params ?? []).map((p) => p.param_name);
        if (used.some((u) => !/^[a-z0-9_]+$/.test(u)) || used.some((u) => !ex.includes(u)) || ex.some((e) => !used.includes(e))) {
          return [400, graphError(100, 'Invalid parameter', { error_subcode: 2388293, error_user_msg: 'Every named parameter needs an example.' })];
        }
      }
    }
    const t: FakeMetaTemplate = {
      id: String(9_000_000_000 + ++this.seq), wabaId: a.wabaId, name, language, category, status: 'PENDING', rejectedReason: null, components, parameterFormat: format,
    };
    this.templates.push(t);
    const reject = this.env.rejectTemplates[name];
    if (reject !== undefined) {
      this.later(this.env.approveDelayMs, () => void this.templateStatus({ name, language, event: 'REJECTED', reason: reject, wabaId: a.wabaId }));
    } else if (this.env.autoApprove) {
      this.later(this.env.approveDelayMs, async () => {
        await this.templateStatus({ name, language, event: 'APPROVED', wabaId: a.wabaId });
        const re = this.env.reclassify[name];
        if (re) await this.templateCategory({ name, language, newCategory: re });
      });
    }
    return [200, { id: t.id, status: 'PENDING', category }];
  }

  private send(a: FakeMetaAccount, body: Record<string, unknown>): [number, unknown] {
    if (body['messaging_product'] !== 'whatsapp') return [400, graphError(100, 'Invalid parameter', { error_data: { messaging_product: 'whatsapp', details: 'messaging_product is required' } })];
    if (body['status'] === 'read') {
      const known = this.messages.some((m) => m.wamid === body['message_id']) || typeof body['message_id'] === 'string';
      return known ? [200, { success: true }] : [400, graphError(100, 'Invalid parameter')];
    }
    if (a.locked) return [400, graphError(131031, 'Business Account locked')];
    const to = digits(String(body['to'] ?? ''));
    if (to.length < 8) return [400, graphError(100, 'Invalid parameter', { error_data: { messaging_product: 'whatsapp', details: 'invalid to' } })];
    const type = String(body['type'] ?? 'text');
    const pairKey = `${a.phoneNumberId}|${to}`;
    const last = this.lastSend.get(pairKey);
    if (last !== undefined && this.now() - last < this.env.pairSpacingMs) {
      return [400, graphError(131056, '(Business Account, Consumer Account) pair rate limit hit')];
    }
    if (type === 'template') {
      const tpl = body['template'] as { name?: string; language?: { code?: string }; components?: { type?: string; parameters?: { type?: string; parameter_name?: string; text?: string }[] }[] } | undefined;
      const t = this.templates.find((x) => x.wabaId === a.wabaId && x.name === tpl?.name && x.language === tpl?.language?.code);
      if (!t) return [404, graphError(132001, 'Template name does not exist in the translation')];
      if (t.status === 'PAUSED') return [400, graphError(132015, 'Template is Paused')];
      if (t.status === 'DISABLED') return [400, graphError(132016, 'Template is Disabled')];
      if (t.status !== 'APPROVED') return [404, graphError(132001, 'Template name does not exist in the translation')];
      if (t.parameterFormat === 'named') {
        const declared = [...String(t.components.find((c) => String(c['type']).toUpperCase() === 'BODY')?.['text'] ?? '').matchAll(PARAM_RE)].map((m) => m[1]!).sort();
        const sent = (tpl?.components ?? []).filter((c) => c.type === 'body').flatMap((c) => c.parameters ?? []);
        const names = sent.map((p) => p.parameter_name ?? '').sort();
        const bad = names.join() !== declared.join() || sent.some((p) => typeof p.text !== 'string' || !p.text || /[\n\t]|\s{5,}/.test(p.text));
        if (bad) return [400, graphError(132000, 'Number of parameters does not match the expected number of params')];
      }
    } else if (type === 'text') {
      if (typeof (body['text'] as { body?: unknown } | undefined)?.body !== 'string') return [400, graphError(100, 'Invalid parameter')];
    } else if (!['image', 'document', 'audio', 'video', 'sticker', 'location', 'reaction'].includes(type)) {
      return [400, graphError(100, 'Invalid parameter', { error_data: { messaging_product: 'whatsapp', details: `unknown type ${type}` } })];
    }
    const window = this.lastInbound.get(pairKey);
    const windowOpen = window !== undefined && this.now() - window < 24 * 3_600_000;
    const freeForm = type !== 'template' && type !== 'reaction';
    if (freeForm && !windowOpen && this.env.windowErrors === 'sync') return [400, graphError(131047, 'Re-engagement message')];
    this.lastSend.set(pairKey, this.now());
    const wamid = this.wamid();
    const opaque = typeof body['biz_opaque_callback_data'] === 'string' ? body['biz_opaque_callback_data'] : null;
    this.messages.push({ wamid, phoneNumberId: a.phoneNumberId, to, type, body, opaque, at: new Date(this.now()).toISOString(), status: 'accepted' });
    if (freeForm && !windowOpen) {
      this.later(5, () => void this.status({ wamid, status: 'failed', errorCode: 131047 }));
    } else if (this.env.notOnWhatsApp.map(digits).includes(to)) {
      this.later(5, () => void this.status({ wamid, status: 'failed', errorCode: 131026 }));
    } else if (this.env.autoStatuses) {
      this.later(5, async () => {
        await this.status({ wamid, status: 'sent' });
        await this.status({ wamid, status: 'delivered' });
      });
    }
    return [200, {
      messaging_product: 'whatsapp', contacts: [{ input: String(body['to']), wa_id: to }],
      messages: [{ id: wamid, ...(type === 'template' ? { message_status: 'accepted' } : {}) }],
    }];
  }
}

const ERROR_TITLES: Record<number, string> = {
  131026: 'Message undeliverable', 131047: 'Re-engagement message', 131051: 'Unsupported message type', 131031: 'Business Account locked',
  131056: '(Business Account, Consumer Account) pair rate limit hit', 130472: 'User\'s number is part of an experiment',
};

/* ---------------------------------------------------------------- HTTP */

interface MultipartFile {
  name: string;
  filename: string | null;
  contentType: string | null;
  bytes: Buffer;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** A minimal multipart/form-data reader (fields and files). */
function parseMultipart(raw: Buffer, contentType: string): { fields: Record<string, string>; files: MultipartFile[] } {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const fields: Record<string, string> = {};
  const files: MultipartFile[] = [];
  if (!boundary) return { fields, files };
  const sep = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  let pos = raw.indexOf(sep);
  while (pos >= 0) {
    const next = raw.indexOf(sep, pos + sep.length);
    if (next < 0) break;
    const part = raw.subarray(pos + sep.length + 2, next - 2);
    const headEnd = part.indexOf('\r\n\r\n');
    if (headEnd > 0) {
      const head = part.subarray(0, headEnd).toString('utf8');
      const data = part.subarray(headEnd + 4);
      const name = /name="([^"]*)"/.exec(head)?.[1] ?? '';
      const filename = /filename="([^"]*)"/.exec(head)?.[1] ?? null;
      const ct = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? null;
      if (filename !== null) files.push({ name, filename, contentType: ct, bytes: Buffer.from(data) });
      else fields[name] = data.toString('utf8');
    }
    pos = next;
  }
  return { fields, files };
}

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = async <T>(req: IncomingMessage): Promise<T> => JSON.parse((await readBody(req)).toString('utf8') || '{}') as T;

export function startFakeMetaGraph(port = 0, fake: FakeMeta = new FakeMeta()): Promise<{ server: Server; port: number; fake: FakeMeta; url: string; close(): Promise<void> }> {
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      const method = req.method ?? 'GET';
      try {
        if (path.startsWith('/__')) {
          if (method === 'GET' && path === '/__health') return send(res, 200, { ok: true });
          if (method === 'POST' && path === '/__reset') {
            fake.reset();
            return send(res, 200, { ok: true });
          }
          if (path === '/__env') {
            if (method === 'POST') fake.env = { ...fake.env, ...(await json<Partial<FakeMetaEnv>>(req)) };
            return send(res, 200, fake.env);
          }
          if (path === '/__accounts') {
            if (method === 'POST') {
              const b = await json<Partial<FakeMetaAccount>>(req);
              const existing = fake.accounts.find((a) => a.phoneNumberId === b.phoneNumberId);
              if (existing) Object.assign(existing, b);
              else fake.accounts.push({ ...structuredClone(FAKE_META_ACCOUNT), callbackUrl: null, verifyToken: null, ...b });
            }
            return send(res, 200, fake.accounts.map((a) => ({ ...a, token: `***${a.token.slice(-4)}`, appSecret: '***' })));
          }
          if (method === 'POST' && path === '/__clock') {
            fake.advance(Number((await json<{ advanceMs?: number }>(req)).advanceMs ?? 0));
            return send(res, 200, { now: new Date(fake.now()).toISOString() });
          }
          if (method === 'POST' && path === '/__faults') {
            const b = await json<FakeMetaFault | FakeMetaFault[]>(req);
            fake.faults.push(...(Array.isArray(b) ? b : [b]));
            return send(res, 200, { ok: true, faults: fake.faults.length });
          }
          if (method === 'GET' && path === '/__calls') return send(res, 200, fake.calls);
          if (method === 'GET' && path === '/__messages') return send(res, 200, fake.messages);
          if (method === 'GET' && path === '/__templates') return send(res, 200, fake.templates);
          if (method === 'GET' && path === '/__webhooks') return send(res, 200, fake.webhooks);
          if (method === 'GET' && path === '/__capi') return send(res, 200, fake.capi);
          if (method === 'POST' && path === '/__inbound') return send(res, 200, await fake.inbound(await json(req)));
          if (method === 'POST' && path === '/__status') return send(res, 200, { status: await fake.status(await json(req)) });
          if (method === 'POST' && path === '/__template-status') return send(res, 200, { status: await fake.templateStatus(await json(req)) });
          if (method === 'POST' && path === '/__template-category') return send(res, 200, { status: await fake.templateCategory(await json(req)) });
          if (method === 'POST' && path === '/__quality') return send(res, 200, { status: await fake.quality(await json(req)) });
          if (method === 'POST' && path === '/__webhook') {
            const b = await json<{ payload: unknown; appId?: string; forged?: boolean }>(req);
            const account = (b.appId ? fake.accountOf(b.appId) : null) ?? fake.accounts[0]!;
            return send(res, 200, { status: await fake.deliver(account, b.payload, { forged: b.forged }) });
          }
          if (method === 'GET' && path.startsWith('/__media/')) {
            const m = fake.media.get(path.slice('/__media/'.length));
            const account = fake.accountByToken(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null);
            if (!m) return send(res, 404, graphError(100, 'not found'));
            if (!account || account.phoneNumberId !== m.accountPhone) return send(res, 401, graphError(190, 'Invalid OAuth access token'));
            res.writeHead(200, { 'content-type': m.mime, 'content-length': String(m.bytes.length) });
            return void res.end(m.bytes);
          }
          return send(res, 404, { error: 'not found' });
        }
        const v = /^\/(v\d+\.\d+)(\/.*)$/.exec(path);
        if (!v) return send(res, 400, graphError(2500, 'Unknown path components'));
        const [, version, graphPath] = v as unknown as [string, string, string];
        const raw = await readBody(req);
        const ct = String(req.headers['content-type'] ?? '');
        let body: Record<string, unknown> = {};
        let files: MultipartFile[] = [];
        if (ct.startsWith('multipart/form-data')) {
          const mp = parseMultipart(raw, ct);
          body = mp.fields;
          files = mp.files;
        } else if (raw.length) {
          body = ct.includes('json') ? JSON.parse(raw.toString('utf8')) as Record<string, unknown> : Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
        }
        const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
        const record = (status: number) => fake.calls.push({
          at: new Date(fake.now()).toISOString(), method, version, path: graphPath, status, phoneNumberId: fake.accountByToken(token)?.phoneNumberId ?? null,
        });
        const fault = fake.takeFault(graphPath);
        if (fault && fault.kind !== 'drop_response' && !(fault.applied && fault.kind === 'timeout')) {
          record(fault.kind === 'http500' ? 500 : fault.kind === 'error' ? (fault.code === 190 ? 401 : 400) : 0);
          if (fault.kind === 'timeout') {
            await sleep(fault.delayMs ?? 20_000);
            return void res.destroy();
          }
          if (fault.kind === 'http500') return send(res, 500, graphError(1, 'An unknown error has occurred.'));
          const code = fault.code ?? 131000;
          return send(res, code === 190 ? 401 : 400, graphError(code, ERROR_TITLES[code] ?? 'Something went wrong'));
        }
        const [status, answer] = fake.isCapi(method, graphPath)
          ? fake.capiEvents(version, graphPath, url.searchParams, body)
          : await fake.graph(method, graphPath, url.searchParams, token, body, files);
        record(status);
        if (fault) {
          // drop_response (the call ran: the in-doubt path) or an applied timeout
          if (fault.kind === 'timeout') await sleep(fault.delayMs ?? 20_000);
          return void res.destroy();
        }
        return send(res, status, answer);
      } catch (e) {
        return send(res, 400, graphError(100, e instanceof Error ? e.message : String(e)));
      }
    })();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const p = typeof addr === 'object' && addr ? addr.port : port;
      fake.baseUrl = `http://127.0.0.1:${p}`;
      resolve({
        server, port: p, fake, url: fake.baseUrl,
        close: () => new Promise<void>((r) => {
          fake.reset();
          server.closeAllConnections?.();
          server.close(() => r());
        }),
      });
    });
  });
}

// `node fake-meta-graph.ts --port 3570`
if (process.argv[1] && /fake-meta-graph\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 3570;
  startFakeMetaGraph(port).then(
    (s) => console.log(`fake Meta Graph listening on ${s.url} (WA_GRAPH_URL)`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
