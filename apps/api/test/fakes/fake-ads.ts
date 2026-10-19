/**
 * A stand-in for the ad networks' server APIs the tracking relay posts to (Phase 7, P7-B; commerce/analytics/**):
 * Google's GA4 Measurement Protocol and TikTok's Events API v1.3. Meta's Conversions API lives in the fake Meta Graph
 * (fake-meta-graph.ts, `POST /vNN.0/<pixel>/events`). Self-contained (node: built-ins only), so Node 22 runs it
 * directly:
 *
 *   node apps/api/test/fakes/fake-ads.ts --port 3682
 *   API: GA4_MP_URL=http://127.0.0.1:3682/mp/collect  TIKTOK_EVENTS_URL=http://127.0.0.1:3682/open_api/v1.3/event/track/
 *
 *   POST /mp/collect?measurement_id=G-…&api_secret=…   → 204 (as GA4 answers anything); recorded
 *   POST /open_api/v1.3/event/track/ (Access-Token)    → {code: 0, message: 'OK', data: {}}; no token → {code: 40105}
 *   GET  /__events[?provider=ga4|tiktok]  → every recorded call: {at, provider, path, query (api_secret masked), token
 *        (masked), body}
 *   POST /__faults {provider, kind: 'http500' | 'timeout' | 'code', times?}  · POST /__reset · GET /__health
 * The relay specs and e2e/tracking.spec.ts read /__events to assert what left the API (event ids, hashed fields only).
 */
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export interface FakeAdsCall {
  at: string;
  provider: 'ga4' | 'tiktok';
  path: string;
  query: Record<string, string>;
  /** the Access-Token / api_secret, masked to its last 4 characters ('' when none was sent) */
  token: string;
  body: Record<string, unknown>;
}

export interface FakeAdsFault {
  provider: 'ga4' | 'tiktok';
  kind: 'http500' | 'timeout' | 'code';
  times?: number;
}

export class FakeAds {
  calls: FakeAdsCall[] = [];
  faults: FakeAdsFault[] = [];

  reset(): void {
    this.calls = [];
    this.faults = [];
  }

  takeFault(provider: 'ga4' | 'tiktok'): FakeAdsFault | null {
    const i = this.faults.findIndex((f) => f.provider === provider);
    if (i < 0) return null;
    const f = this.faults[i]!;
    if (f.times === undefined || f.times <= 1) this.faults.splice(i, 1);
    else f.times--;
    return f;
  }

  events(provider?: string): FakeAdsCall[] {
    return provider ? this.calls.filter((c) => c.provider === provider) : this.calls;
  }
}

const mask = (v: string | null | undefined): string => (v ? `***${v.slice(-4)}` : '');

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const send = (res: ServerResponse, status: number, body?: unknown) => {
  if (body === undefined) {
    res.writeHead(status);
    res.end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

export function startFakeAds(port = 0, fake: FakeAds = new FakeAds()): Promise<{ server: Server; port: number; fake: FakeAds; url: string; close(): Promise<void> }> {
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      const method = req.method ?? 'GET';
      try {
        if (method === 'GET' && path === '/__health') return send(res, 200, { ok: true });
        if (method === 'POST' && path === '/__reset') {
          fake.reset();
          return send(res, 200, { ok: true });
        }
        if (method === 'GET' && path === '/__events') return send(res, 200, fake.events(url.searchParams.get('provider') ?? undefined));
        if (method === 'POST' && path === '/__faults') {
          const b = JSON.parse((await readBody(req)).toString('utf8') || '{}') as FakeAdsFault | FakeAdsFault[];
          fake.faults.push(...(Array.isArray(b) ? b : [b]));
          return send(res, 200, { ok: true, faults: fake.faults.length });
        }
        const provider = path === '/mp/collect' || path === '/debug/mp/collect' ? 'ga4' : /^\/open_api\/v1\.3\/event\/track\/?$/.test(path) ? 'tiktok' : null;
        if (!provider || method !== 'POST') return send(res, 404, { error: 'not found' });
        const raw = await readBody(req);
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;
        } catch {
          return provider === 'ga4' ? send(res, 204) : send(res, 200, { code: 40002, message: 'invalid json', data: {} });
        }
        const query = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, k === 'api_secret' ? mask(v) : v]));
        const token = provider === 'ga4' ? mask(url.searchParams.get('api_secret')) : mask(String(req.headers['access-token'] ?? ''));
        const fault = fake.takeFault(provider);
        fake.calls.push({ at: new Date().toISOString(), provider, path, query, token, body });
        if (fault?.kind === 'timeout') {
          await new Promise((r) => setTimeout(r, 15_000));
          return void res.destroy();
        }
        if (fault?.kind === 'http500') return send(res, 500, { error: 'fake outage' });
        if (provider === 'ga4') return send(res, 204);
        if (fault?.kind === 'code') return send(res, 200, { code: 40001, message: 'fake refusal', data: {} });
        if (!token) return send(res, 200, { code: 40105, message: 'Access token is missing', data: {} });
        return send(res, 200, { code: 0, message: 'OK', request_id: `fake${Date.now()}`, data: {} });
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
      resolve({
        server, port: p, fake, url: `http://127.0.0.1:${p}`,
        close: () => new Promise<void>((r) => {
          fake.reset();
          server.closeAllConnections?.();
          server.close(() => r());
        }),
      });
    });
  });
}

// `node fake-ads.ts --port 3682`
if (process.argv[1] && /fake-ads\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 3682;
  startFakeAds(port).then(
    (s) => console.log(`fake ads listening on ${s.url} (GA4_MP_URL=${s.url}/mp/collect TIKTOK_EVENTS_URL=${s.url}/open_api/v1.3/event/track/)`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
