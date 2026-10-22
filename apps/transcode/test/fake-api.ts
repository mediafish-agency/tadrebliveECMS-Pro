/**
 * A stand-in for video-core's worker API (protocol v1, docs/PHASE9-LMS-PLAN.md §4.6) and the learning bucket's
 * presigned URLs, for the worker's specs. Every request body is validated with @ecms/shared's zod schemas (a body the
 * real API would refuse is recorded in `schemaErrors` and answered 400); the bearer token and the X-ECMS-Worker header
 * are checked like WorkerAuthGuard does. The bucket keeps what was PUT, by path below the job's prefix.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  WORKER_HEADER, WORKER_HEADER_RE, WORKER_PROTOCOL, WorkerClaimRequestSchema, WorkerCompleteSchema, WorkerFailSchema, WorkerHeartbeatSchema,
  WorkerKeysSchema, WorkerProbeSchema, WorkerRenditionSchema, WorkerUploadUrlsSchema,
} from '@ecms/shared';
import type { z } from 'zod';
import type { ClaimedJob, Heartbeat, RenditionBody, WorkerConfig } from '../src/protocol.js';

export const TOKEN = randomBytes(32).toString('base64url');

type Answer = { status: number; body?: unknown };

export class FakeApi {
  server!: Server;
  url = '';
  config: WorkerConfig = {
    paused: false, offPeak: { from: '00:00', to: '00:00', tz: 'Africa/Cairo' }, dayDuty: 1, minFreeDiskBytes: 1024 ** 3, maxSourceBytes: 4 * 1024 ** 3,
    api: { p95Ms: 20, rssBytes: 100e6, memMaxBytes: 650e6, psiMemSome10: 0 },
  };
  queue: ClaimedJob[] = [];
  src: Buffer = Buffer.alloc(0);
  /** the source's ETag (default: its MD5) */
  srcEtag: string | null = null;
  calls: { method: string; path: string; at: number; body: unknown }[] = [];
  schemaErrors: string[] = [];
  agents = new Set<string>();
  objects = new Map<string, Buffer>();
  puts: { path: string; at: number; headers: Record<string, string> }[] = [];
  keys: { no: number; key: string }[] | null = null;
  keysAt: number | null = null;
  renditions: RenditionBody[] = [];
  completes: unknown[] = [];
  fails: z.infer<typeof WorkerFailSchema>[] = [];
  heartbeats: Heartbeat[] = [];
  probes: unknown[] = [];
  /** every worker route answers 503 (a deploy: Caddy's answer while the API restarts) */
  down = false;
  /** the answer to a heartbeat (default 200 {leaseSec, cancel: false}) */
  onHeartbeat: (hb: Heartbeat) => Answer | null = () => null;
  /** the answer to the probe (default: the job's plan, ceil(duration / 60 s) key groups) */
  onProbe: (p: z.infer<typeof WorkerProbeSchema>, job: ClaimedJob) => Answer | null = () => null;
  onKeys: () => void = () => undefined;
  /** the answer to PUT keys instead of storing them (e.g. 503 learn_key_store) */
  onKeysAnswer: () => Answer | null = () => null;
  onPut: (path: string) => void = () => undefined;
  onRendition: (r: RenditionBody) => void = () => undefined;
  /** the source URL's origin (another host: the SSRF check) */
  srcOrigin: string | null = null;
  private jobs = new Map<number, ClaimedJob>();

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((ok) => this.server.listen(0, '127.0.0.1', ok));
    this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
    return this;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((ok) => this.server.close(() => ok()));
  }

  /** Queue a transcode job for `src`; returns it. */
  enqueue(o: Partial<ClaimedJob> & { id: number }): ClaimedJob {
    const j: ClaimedJob = {
      leaseToken: crypto.randomUUID(), leaseSec: 600, kind: 'transcode', attempt: 1,
      src: { url: `${this.srcOrigin ?? this.url}/s3/src/t1/${o.id}/source?X-Amz-Signature=${randomBytes(8).toString('hex')}&X-Amz-Expires=10800`, bytes: this.src.length },
      limits: { maxDurationMs: 4 * 3600_000 }, ladderPlan: ['480p', '360p'], segmentSec: 6, gopSec: 2, keyGroupSegments: 10,
      out: { prefix: `lrn/v/${randomBytes(16).toString('hex')}/a${o.attempt ?? 1}` }, ...o,
    };
    this.queue.push(j);
    this.jobs.set(j.id, j);
    return j;
  }

  reset(): void {
    Object.assign(this, {
      calls: [], schemaErrors: [], objects: new Map(), puts: [], keys: null, keysAt: null, renditions: [], completes: [], fails: [], heartbeats: [], probes: [],
      down: false, srcEtag: null, srcOrigin: null, queue: [],
    });
    this.onHeartbeat = () => null;
    this.onProbe = () => null;
    this.onKeys = () => undefined;
    this.onKeysAnswer = () => null;
    this.onPut = () => undefined;
    this.onRendition = () => undefined;
  }

  private async body(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  private send(res: ServerResponse, a: Answer): void {
    if (a.status === 204 || a.body === undefined) return void res.writeHead(a.status).end();
    res.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify(a.body));
  }

  private check<S extends z.ZodType>(schema: S, body: unknown, what: string): z.infer<S> | null {
    const r = schema.safeParse(body);
    if (r.success) return r.data;
    this.schemaErrors.push(`${what}: ${r.error.message.slice(0, 300)}`);
    return null;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const u = new URL(req.url ?? '/', this.url);
    const raw = await this.body(req);
    // the bucket (presigned: the signature must be there; the token never is)
    if (u.pathname.startsWith('/s3/')) {
      if (!u.searchParams.get('X-Amz-Signature') || req.headers.authorization) return void res.writeHead(403).end();
      if (req.method === 'GET' && u.pathname.startsWith('/s3/src/')) {
        const etag = this.srcEtag ?? createHash('md5').update(this.src).digest('hex');
        const m = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? ''));
        if (m) {
          const from = Number(m[1]);
          return void res.writeHead(206, { etag: `"${etag}"`, 'content-range': `bytes ${from}-${this.src.length - 1}/${this.src.length}` }).end(this.src.subarray(from));
        }
        return void res.writeHead(200, { etag: `"${etag}"`, 'content-length': String(this.src.length) }).end(this.src);
      }
      if (req.method === 'PUT') {
        const path = u.pathname.split('/').slice(6).join('/'); // /s3/lrn/v/<hex>/a1/<path>
        const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
        if (headers['x-amz-acl'] !== 'public-read' || !headers['cache-control'] || !headers['content-type']) return void res.writeHead(403).end();
        this.onPut(path);
        this.objects.set(path, raw);
        this.puts.push({ path, at: Date.now(), headers });
        return void res.writeHead(200, { etag: `"${createHash('md5').update(raw).digest('hex')}"` }).end();
      }
      return void res.writeHead(405).end();
    }
    let body: unknown = null;
    if (raw.length) body = JSON.parse(raw.toString('utf8'));
    this.calls.push({ method: req.method ?? '', path: u.pathname, at: Date.now(), body });
    if (this.down) return this.send(res, { status: 503, body: { message: 'down' } });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return this.send(res, { status: 401, body: { code: 'worker_unauthorized' } });
    const agent = String(req.headers[WORKER_HEADER] ?? '');
    const m = WORKER_HEADER_RE.exec(agent);
    if (!m || Number(m[2]) !== WORKER_PROTOCOL) return this.send(res, { status: 426, body: { code: 'worker_protocol' } });
    this.agents.add(agent);
    if (u.pathname === '/api/worker/v1/config' && req.method === 'GET') return this.send(res, { status: 200, body: this.config });
    if (u.pathname === '/api/worker/v1/claim' && req.method === 'POST') {
      if (!this.check(WorkerClaimRequestSchema, body, 'claim')) return this.send(res, { status: 400 });
      const j = this.queue.shift();
      return this.send(res, j ? { status: 200, body: j } : { status: 204 });
    }
    const jm = /^\/api\/worker\/v1\/jobs\/(\d+)\/([a-z-]+)$/.exec(u.pathname);
    const job = jm ? this.jobs.get(Number(jm[1])) : undefined;
    if (!jm || !job) return this.send(res, { status: 404, body: { code: 'not_found' } });
    if ((body as { leaseToken?: string } | null)?.leaseToken !== job.leaseToken) return this.send(res, { status: 409, body: { code: 'lease_lost' } });
    switch (jm[2]) {
      case 'heartbeat': {
        const hb = this.check(WorkerHeartbeatSchema, body, 'heartbeat');
        if (!hb) return this.send(res, { status: 400 });
        this.heartbeats.push(hb as Heartbeat);
        return this.send(res, this.onHeartbeat(hb as Heartbeat) ?? { status: 200, body: { leaseSec: 600, cancel: false } });
      }
      case 'probe': {
        const p = this.check(WorkerProbeSchema, body, 'probe');
        if (!p) return this.send(res, { status: 400 });
        this.probes.push(p);
        return this.send(res, this.onProbe(p, job) ?? { status: 200, body: { ladder: job.ladderPlan, keyGroups: Math.ceil(p.durationMs / 60_000) } });
      }
      case 'keys': {
        const k = this.check(WorkerKeysSchema, body, 'keys');
        if (!k) return this.send(res, { status: 400 });
        const instead = this.onKeysAnswer();
        if (instead) return this.send(res, instead);
        if (this.keys && JSON.stringify(this.keys) !== JSON.stringify(k.groups)) return this.send(res, { status: 409, body: { code: 'worker_keys_conflict' } });
        this.keys = k.groups;
        this.keysAt ??= Date.now();
        this.onKeys();
        return this.send(res, { status: 204 });
      }
      case 'upload-urls': {
        const r = this.check(WorkerUploadUrlsSchema, body, 'upload-urls');
        if (!r) return this.send(res, { status: 422, body: { code: 'worker_bad_path' } });
        return this.send(res, { status: 200, body: { urls: r.paths.map((path) => ({
          path, url: `${this.url}/s3/${job.out.prefix}/${path}?X-Amz-Signature=${randomBytes(8).toString('hex')}&X-Amz-Expires=3600`,
          headers: { 'x-amz-acl': 'public-read', 'cache-control': 'public, max-age=31536000, immutable', 'content-type': path.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4' },
        })) } });
      }
      case 'rendition': {
        const r = this.check(WorkerRenditionSchema, body, 'rendition');
        if (!r) return this.send(res, { status: 400 });
        this.onRendition(r as RenditionBody);
        this.renditions.push(r as RenditionBody);
        return this.send(res, { status: 204 });
      }
      case 'complete': {
        const c = this.check(WorkerCompleteSchema, body, 'complete');
        if (!c) return this.send(res, { status: 400 });
        this.completes.push(c);
        return this.send(res, { status: 204 });
      }
      case 'fail': {
        const f = this.check(WorkerFailSchema, body, 'fail');
        if (!f) return this.send(res, { status: 400 });
        this.fails.push(f);
        return this.send(res, { status: 204 });
      }
    }
    return this.send(res, { status: 404, body: { code: 'not_found' } });
  }
}
