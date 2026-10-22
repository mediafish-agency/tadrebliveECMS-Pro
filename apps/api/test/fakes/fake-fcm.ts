/**
 * A stand-in for Firebase Cloud Messaging HTTP v1 and Google's OAuth token endpoint, for tests and e2e (Phase 8, P8-A3).
 * Self-contained (node: built-ins only, erasable TypeScript), so Node 22 runs it directly:
 *
 *   node apps/api/test/fakes/fake-fcm.ts --port 3563
 *   API: FCM_API_BASE=http://127.0.0.1:3563 GOOGLE_TOKEN_URL=http://127.0.0.1:3563/token, and the service account of
 *        GET /__service-account stored with `cli/push-credentials.js set` (stdin)
 *
 * THE OAUTH ENDPOINT — POST /token (application/x-www-form-urlencoded `grant_type=urn:ietf:params:oauth:grant-type:
 *   jwt-bearer&assertion=<JWT>`): the assertion is checked as Google checks it — RS256 over `<header>.<claims>` with the
 *   fake's service-account key (the only key it accepts), `iss` = its client_email, `scope` = …/auth/firebase.messaging,
 *   `aud` = the token endpoint's URL, `iat` ≤ now + 60 s, `exp` − `iat` ≤ 3600 and `exp` in the future → 200
 *   {access_token, expires_in, token_type: 'Bearer'}; anything else 400 {error: 'invalid_grant'}.
 * THE SEND — POST /v1/projects/<project>/messages:send with `Authorization: Bearer <access token>` and {message}: an
 *   unknown or expired access token → 401 UNAUTHENTICATED; another project → 403 PERMISSION_DENIED; a message without a
 *   token, or whose `data` holds a non-string value → 400 INVALID_ARGUMENT; a token marked unregistered → 404
 *   UNREGISTERED; a queued fault (below) → its answer; else 200 {name: `projects/<p>/messages/<n>`}. Error bodies are
 *   FCM's (`{error: {code, message, status, details: [{'@type': '…FcmError', errorCode}]}}`).
 *
 * CONTROL API (JSON):
 *   GET  /__service-account   the service-account JSON the fake signs for (its token_uri is this fake's /token)
 *   GET  /__messages          [{at, project, message}] every accepted send, oldest first
 *   GET  /__attempts          [{at, token, status, errorCode}] every send attempt (accepted or not)
 *   POST /__reset             messages, attempts, faults, unregistered tokens, access tokens and counters back to the start
 *   POST /__unregister {token}            the token answers 404 UNREGISTERED from now on
 *   POST /__faults {kind, times?, retryAfterSec?, token?}   the next `times` (default 1) sends — of `token` when given —
 *                              answer: unavailable (503) | internal (500) | quota (429 QUOTA_EXCEEDED) | unauthenticated
 *                              (401) | invalid_token (400 INVALID_ARGUMENT on message.token) | invalid_message (400
 *                              INVALID_ARGUMENT, another field) | sender_mismatch (403 SENDER_ID_MISMATCH) | timeout (held 15 s)
 *   POST /__expire-access     every access token issued so far stops working (the next send is a 401)
 *   POST /__delay {ms}        every send waits this long before answering (0: none) — the sender's concurrency
 *   GET  /__stats             {tokenExchanges, sends, inFlightMax}
 *   GET  /__health            {ok: true}
 */
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const FAKE_FCM_PROJECT = 'ecms-pro-fake';
export const FAKE_FCM_CLIENT_EMAIL = 'fcm-sender@ecms-pro-fake.iam.gserviceaccount.com';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

export type FakeFcmFaultKind = 'unavailable' | 'internal' | 'quota' | 'unauthenticated' | 'invalid_token' | 'invalid_message' | 'sender_mismatch' | 'timeout';
export interface FakeFcmFault {
  kind: FakeFcmFaultKind;
  times: number;
  retryAfterSec?: number;
  token?: string;
}
export interface FakeFcmMessage {
  at: string;
  project: string;
  message: Record<string, unknown>;
}
export interface FakeFcmAttempt {
  at: string;
  token: string | null;
  status: number;
  errorCode: string | null;
}
export interface FakeFcmServiceAccount {
  type: 'service_account';
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
  client_id: string;
  token_uri: string;
}

export interface FakeFcm {
  url: string;
  port: number;
  server: Server;
  serviceAccount: FakeFcmServiceAccount;
  messages: FakeFcmMessage[];
  attempts: FakeFcmAttempt[];
  faults: FakeFcmFault[];
  unregistered: Set<string>;
  stats: { tokenExchanges: number; sends: number; inFlight: number; inFlightMax: number };
  /** every send waits this long (ms) */
  delayMs: number;
  /** the messages sent to one token */
  to(token: string): FakeFcmMessage[];
  reset(): void;
  close(): Promise<void>;
}

const b64urlJson = (s: string): unknown => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

function readBody(req: IncomingMessage, max = 256 * 1024): Promise<string> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        fail(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

/** FCM's error body. */
function fcmError(status: number, grpc: string, message: string, errorCode: string | null, extra: unknown[] = []): Record<string, unknown> {
  const details: unknown[] = [...extra];
  if (errorCode) details.unshift({ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode });
  return { error: { code: status, message, status: grpc, details } };
}

export async function startFakeFcm(port = 0): Promise<FakeFcm> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pub = publicKey;
  const access = new Map<string, number>(); // access token → expiry (ms)
  let msgSeq = 0;

  const fake = {
    messages: [] as FakeFcmMessage[],
    attempts: [] as FakeFcmAttempt[],
    faults: [] as FakeFcmFault[],
    unregistered: new Set<string>(),
    stats: { tokenExchanges: 0, sends: 0, inFlight: 0, inFlightMax: 0 },
    delayMs: 0,
  };

  const reset = (): void => {
    fake.messages.length = 0;
    fake.attempts.length = 0;
    fake.faults.length = 0;
    fake.unregistered.clear();
    access.clear();
    fake.stats.tokenExchanges = 0;
    fake.stats.sends = 0;
    fake.stats.inFlightMax = fake.stats.inFlight;
    fake.delayMs = 0;
  };

  let baseUrl = '';
  const tokenUri = (): string => `${baseUrl}/token`;

  /** Google's checks of a jwt-bearer assertion; null when it is good, else why not. */
  const badAssertion = (jwt: string): string | null => {
    const parts = jwt.split('.');
    if (parts.length !== 3) return 'not a JWT';
    let header: { alg?: string; typ?: string };
    let claims: { iss?: string; scope?: string; aud?: string; iat?: number; exp?: number };
    try {
      header = b64urlJson(parts[0]!) as typeof header;
      claims = b64urlJson(parts[1]!) as typeof claims;
    } catch {
      return 'not JSON';
    }
    if (header.alg !== 'RS256') return 'alg';
    const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), pub, Buffer.from(parts[2]!, 'base64url'));
    if (!ok) return 'signature';
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== FAKE_FCM_CLIENT_EMAIL) return 'iss';
    if (!String(claims.scope ?? '').split(' ').includes(SCOPE)) return 'scope';
    if (claims.aud !== tokenUri()) return 'aud';
    if (typeof claims.iat !== 'number' || typeof claims.exp !== 'number') return 'times';
    if (claims.iat > now + 60 || claims.exp <= now || claims.exp - claims.iat > 3600) return 'times';
    return null;
  };

  const takeFault = (token: string | null): FakeFcmFault | null => {
    const i = fake.faults.findIndex((f) => !f.token || f.token === token);
    if (i < 0) return null;
    const f = fake.faults[i]!;
    f.times -= 1;
    if (f.times <= 0) fake.faults.splice(i, 1);
    return f;
  };

  const handleSend = async (req: IncomingMessage, res: ServerResponse, project: string): Promise<void> => {
    fake.stats.inFlight++;
    fake.stats.inFlightMax = Math.max(fake.stats.inFlightMax, fake.stats.inFlight);
    let token: string | null = null;
    const answer = (status: number, body: unknown, errorCode: string | null, headers: Record<string, string> = {}) => {
      fake.attempts.push({ at: new Date().toISOString(), token, status, errorCode });
      send(res, status, body, headers);
    };
    try {
      const raw = await readBody(req);
      let message: Record<string, unknown> | null = null;
      try {
        message = (JSON.parse(raw) as { message?: Record<string, unknown> }).message ?? null;
      } catch {
        message = null;
      }
      token = typeof message?.['token'] === 'string' ? (message['token'] as string) : null;
      if (fake.delayMs > 0) await new Promise((r) => setTimeout(r, fake.delayMs));
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      const exp = bearer ? access.get(bearer) : undefined;
      if (!exp || exp <= Date.now()) return answer(401, fcmError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.', null), null);
      if (project !== FAKE_FCM_PROJECT) return answer(403, fcmError(403, 'PERMISSION_DENIED', 'Permission denied on the project.', null), null);
      const fault = takeFault(token);
      if (fault) {
        const ra = fault.retryAfterSec !== undefined ? { 'Retry-After': String(fault.retryAfterSec) } : undefined;
        switch (fault.kind) {
          case 'unavailable': return answer(503, fcmError(503, 'UNAVAILABLE', 'The service is currently unavailable.', 'UNAVAILABLE'), 'UNAVAILABLE', ra);
          case 'internal': return answer(500, fcmError(500, 'INTERNAL', 'Internal error encountered.', 'INTERNAL'), 'INTERNAL', ra);
          case 'quota': return answer(429, fcmError(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for sending messages.', 'QUOTA_EXCEEDED'), 'QUOTA_EXCEEDED', ra);
          case 'unauthenticated': return answer(401, fcmError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.', null), null);
          case 'invalid_token': return answer(400, fcmError(400, 'INVALID_ARGUMENT', 'The registration token is not a valid FCM registration token', 'INVALID_ARGUMENT', [
            { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token', description: 'The registration token is not a valid FCM registration token' }] },
          ]), 'INVALID_ARGUMENT');
          case 'invalid_message': return answer(400, fcmError(400, 'INVALID_ARGUMENT', 'Invalid value at \'message.android.ttl\'', 'INVALID_ARGUMENT', [
            { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.android.ttl', description: 'Invalid value' }] },
          ]), 'INVALID_ARGUMENT');
          case 'sender_mismatch': return answer(403, fcmError(403, 'PERMISSION_DENIED', 'SenderId mismatch', 'SENDER_ID_MISMATCH'), 'SENDER_ID_MISMATCH');
          case 'timeout':
            await new Promise((r) => setTimeout(r, 15_000));
            return answer(503, fcmError(503, 'UNAVAILABLE', 'late', 'UNAVAILABLE'), 'UNAVAILABLE');
        }
      }
      const data = message?.['data'];
      const badData = data !== undefined && (typeof data !== 'object' || data === null || Object.values(data).some((v) => typeof v !== 'string'));
      if (!message || !token || badData) {
        return answer(400, fcmError(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.', 'INVALID_ARGUMENT'), 'INVALID_ARGUMENT');
      }
      if (fake.unregistered.has(token)) return answer(404, fcmError(404, 'NOT_FOUND', 'Requested entity was not found.', 'UNREGISTERED'), 'UNREGISTERED');
      fake.stats.sends++;
      fake.messages.push({ at: new Date().toISOString(), project, message });
      return answer(200, { name: `projects/${project}/messages/${Date.now()}-${++msgSeq}` }, null);
    } finally {
      fake.stats.inFlight--;
    }
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://fake');
      const path = url.pathname;
      try {
        if (req.method === 'POST' && path === '/token') {
          const form = new URLSearchParams(await readBody(req));
          const assertion = form.get('assertion') ?? '';
          const why = form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' ? 'grant_type' : badAssertion(assertion);
          if (why) return send(res, 400, { error: 'invalid_grant', error_description: `Invalid JWT: ${why}` });
          fake.stats.tokenExchanges++;
          const token = `ya29.fake-${randomUUID()}`;
          access.set(token, Date.now() + 3600_000);
          return send(res, 200, { access_token: token, expires_in: 3599, token_type: 'Bearer' });
        }
        const m = /^\/v1\/projects\/([^/]+)\/messages:send$/.exec(path);
        if (req.method === 'POST' && m) return await handleSend(req, res, decodeURIComponent(m[1]!));
        if (path === '/__service-account') return send(res, 200, sa);
        if (path === '/__messages') return send(res, 200, fake.messages);
        if (path === '/__attempts') return send(res, 200, fake.attempts);
        if (path === '/__stats') return send(res, 200, { tokenExchanges: fake.stats.tokenExchanges, sends: fake.stats.sends, inFlightMax: fake.stats.inFlightMax });
        if (path === '/__health') return send(res, 200, { ok: true });
        if (req.method === 'POST' && path === '/__reset') {
          reset();
          return send(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/__delay') {
          fake.delayMs = Math.max(0, Number((JSON.parse(await readBody(req)) as { ms?: number }).ms ?? 0));
          return send(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/__expire-access') {
          for (const k of access.keys()) access.set(k, 0);
          return send(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/__unregister') {
          const b = JSON.parse(await readBody(req)) as { token?: string };
          if (b.token) fake.unregistered.add(b.token);
          return send(res, 200, { ok: true });
        }
        if (req.method === 'POST' && path === '/__faults') {
          const b = JSON.parse(await readBody(req)) as Partial<FakeFcmFault>;
          if (!b.kind) return send(res, 400, { error: 'kind' });
          fake.faults.push({ kind: b.kind, times: b.times ?? 1, retryAfterSec: b.retryAfterSec, token: b.token });
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'not found' });
      } catch (e) {
        if (!res.headersSent) send(res, 500, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });

  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  const actual = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${actual}`;
  const sa: FakeFcmServiceAccount = {
    type: 'service_account', project_id: FAKE_FCM_PROJECT, private_key_id: 'fake-key-1', private_key: pem, client_email: FAKE_FCM_CLIENT_EMAIL,
    client_id: '100000000000000000000', token_uri: tokenUri(),
  };
  return {
    url: baseUrl, port: actual, server, serviceAccount: sa, ...fake,
    to: (token: string) => fake.messages.filter((x) => x.message['token'] === token),
    reset,
    close: () => new Promise<void>((ok) => {
      server.closeAllConnections();
      server.close(() => ok());
    }),
  };
}

// `node fake-fcm.ts --port 3563`
if (process.argv[1] && /fake-fcm\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  startFakeFcm(i > 0 ? Number(process.argv[i + 1]) : 3563).then(
    (f) => console.log(`fake FCM on ${f.url} (project ${FAKE_FCM_PROJECT}; GET ${f.url}/__service-account)`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
