/**
 * IndexNow (SEO-A; indexnow.org): after a publish, the changed public URLs are announced to the search engines that share
 * IndexNow (Bing, Yandex, Seznam, Naver — one POST to api.indexnow.org reaches them all; Google uses the sitemaps).
 *
 *  - **The key**: `INDEXNOW_KEY` (api.env, generated once per server: docs/OPS.md §4.9; never in git). ecms-site serves it
 *    as `/<key>.txt` on the platform host and on every center host it answers (site-kit/sitemap.ts indexNowKeyFile(),
 *    site/server.ts), so one key covers every host.
 *  - **Never blocks, never fails a publish**: `queueIndexNow()` only queues, after the commit (dropped on a rollback); the
 *    queue sends later, without being awaited, and swallows every failure (logged).
 *  - **Batching**: URLs are deduplicated per host and sent `DEBOUNCE_MS` after the last one queued, one POST per host with
 *    at most `MAX_URLS` URLs (the protocol's limit); at most `MAX_PENDING` wait per host (more are dropped, logged).
 *  - **Backoff**: a 429, a 5xx or a network error is retried after `BACKOFF_MS` (30 s, 2 min, 10 min), then dropped; a
 *    400 / 403 / 422 (a bad key, URLs not of the key's host) is dropped at once and logged — retrying cannot fix it.
 *  - **Off** without a key; outside production unless `INDEXNOW_ENDPOINT` names where to send (development never pings
 *    the real endpoint); under the test runner unless a spec points `INDEXNOW_ENDPOINT` at a fake.
 *
 * Call sites: a CMS page's «نشر» (pages.service.ts publishNow — the console, the scheduled publish and cms-sync alike), a
 * post's (posts.service.ts publishNow). The CLI (cli/cms-sync.ts) waits for the queue (`indexNow.idle()`, bounded) before
 * it exits. Center sites: `queueIndexNow(centerUrls)` after a center's publish (SEO-B's call site, docs/SITE.md §12).
 */
import { sitePagePath } from '../site-kit/paths.js';
import { langPath } from '../site-kit/url.js';
import { env } from '../config/env.js';
import { queueAfterCommit } from '../core/tenancy/tenant-context.js';
import type { CmsPageKind, Lang } from '@ecms/shared';

export const INDEXNOW_DEFAULT_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const DEBOUNCE_MS = 10_000;
export const MAX_URLS = 10_000;
export const MAX_PENDING = 10_000;
export const BACKOFF_MS: readonly number[] = [30_000, 120_000, 600_000];

export interface IndexNowConfig {
  key: string;
  endpoint: string;
}

/** Where pings go, or null (off): see the module comment. */
export function indexNowConfig(e: { NODE_ENV: string; INDEXNOW_KEY?: string; INDEXNOW_ENDPOINT?: string } = env(), testRunner = !!process.env['VITEST']): IndexNowConfig | null {
  if (!e.INDEXNOW_KEY) return null;
  if (!e.INDEXNOW_ENDPOINT && (testRunner || e.NODE_ENV !== 'production')) return null;
  return { key: e.INDEXNOW_KEY, endpoint: e.INDEXNOW_ENDPOINT ?? INDEXNOW_DEFAULT_ENDPOINT };
}

export type IndexNowLog = (level: 'info' | 'warn', msg: string, extra: Record<string, unknown>) => void;

const defaultLog: IndexNowLog = (level, msg, extra) => console[level === 'info' ? 'log' : 'warn'](JSON.stringify({ level, msg, ...extra }));

export interface IndexNowStats {
  sent: number;
  failed: number;
  dropped: number;
  lastStatus: number | null;
}

interface Batch {
  host: string;
  origin: string;
  urls: string[];
  attempt: number;
}

/** The queue (one per process: `indexNow`); a spec builds its own with a fake fetch and short delays. */
export class IndexNowQueue {
  private readonly pending = new Map<string, { origin: string; urls: Set<string> }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly retries = new Set<ReturnType<typeof setTimeout>>();
  private inFlight = 0;
  private readonly waiters: (() => void)[] = [];
  readonly stats: IndexNowStats = { sent: 0, failed: 0, dropped: 0, lastStatus: null };

  constructor(private readonly opts: {
    config: () => IndexNowConfig | null;
    fetch?: typeof fetch;
    debounceMs?: number;
    backoffMs?: readonly number[];
    log?: IndexNowLog;
  }) {}

  /** Queue absolute http(s) URLs (anything else is ignored); nothing happens while IndexNow is off. */
  submit(urls: readonly string[]): void {
    if (!urls.length || !this.opts.config()) return;
    for (const raw of urls) {
      let u: URL;
      try { u = new URL(raw); } catch { continue; }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
      u.hash = '';
      const host = u.host.toLowerCase();
      let p = this.pending.get(host);
      if (!p) { p = { origin: u.origin, urls: new Set() }; this.pending.set(host, p); }
      if (p.urls.size >= MAX_PENDING) { this.stats.dropped++; continue; }
      p.urls.add(u.href);
    }
    if (!this.pending.size) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.opts.debounceMs ?? DEBOUNCE_MS);
    this.timer.unref?.();
  }

  /** Send everything queued now (one POST per host); resolves when those POSTs (not their retries) are answered. */
  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const batches: Batch[] = [];
    for (const [host, p] of this.pending) {
      const all = [...p.urls];
      for (let i = 0; i < all.length; i += MAX_URLS) batches.push({ host, origin: p.origin, urls: all.slice(i, i + MAX_URLS), attempt: 0 });
    }
    this.pending.clear();
    await Promise.all(batches.map((b) => this.send(b)));
  }

  /** Resolves once nothing is queued, in flight or waiting for a retry — or after `timeoutMs` (the CLI's bound). */
  async idle(timeoutMs: number): Promise<boolean> {
    if (this.pending.size) await this.flush();
    if (this.isIdle()) return true;
    return new Promise((done) => {
      const t = setTimeout(() => done(false), timeoutMs);
      t.unref?.();
      this.waiters.push(() => { clearTimeout(t); done(true); });
    });
  }

  private isIdle(): boolean {
    return !this.pending.size && !this.inFlight && !this.retries.size && !this.timer;
  }

  private settle(): void {
    if (!this.isIdle()) return;
    for (const w of this.waiters.splice(0)) w();
  }

  private async send(b: Batch): Promise<void> {
    const config = this.opts.config();
    if (!config) return;
    const log = this.opts.log ?? defaultLog;
    const f = this.opts.fetch ?? fetch;
    this.inFlight++;
    let status: number | null = null;
    try {
      const res = await f(config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: b.host, key: config.key, keyLocation: `${b.origin}/${config.key}.txt`, urlList: b.urls }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      status = res.status;
      await res.arrayBuffer().catch(() => undefined);
    } catch (e) {
      log('warn', 'indexnow ping failed', { host: b.host, urls: b.urls.length, attempt: b.attempt + 1, error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.inFlight--;
    }
    this.stats.lastStatus = status;
    if (status !== null && status >= 200 && status < 300) {
      this.stats.sent += b.urls.length;
      log('info', 'indexnow ping sent', { host: b.host, urls: b.urls.length, status });
    } else if (status === null || status === 429 || status >= 500) {
      const backoff = this.opts.backoffMs ?? BACKOFF_MS;
      const delay = backoff[b.attempt];
      if (delay === undefined) {
        this.stats.failed += b.urls.length;
        log('warn', 'indexnow ping given up', { host: b.host, urls: b.urls.length, status, attempts: b.attempt + 1 });
      } else {
        const t = setTimeout(() => {
          this.retries.delete(t);
          void this.send({ ...b, attempt: b.attempt + 1 });
        }, delay);
        t.unref?.();
        this.retries.add(t);
      }
    } else {
      // 400 / 403 / 422: the key or the URLs are wrong — a retry cannot fix it
      this.stats.failed += b.urls.length;
      log('warn', 'indexnow ping refused', { host: b.host, urls: b.urls.length, status });
    }
    this.settle();
  }
}

/** This process's queue. */
export const indexNow = new IndexNowQueue({ config: () => indexNowConfig() });

/**
 * Announce `urls` after the open transaction commits (dropped on a rollback), or now outside one. Never throws, never
 * waits: the queue sends later (DEBOUNCE_MS) on its own.
 */
export function queueIndexNow(urls: readonly string[], queue: IndexNowQueue = indexNow): void {
  if (!urls.length) return;
  const fn = () => { try { queue.submit(urls); } catch { /* never on the publish's path */ } };
  if (!queueAfterCommit(fn)) fn();
}

/** The platform's public origin (canonical URLs: `https://PLATFORM_HOST` in production). */
export function platformOrigin(e: { NODE_ENV: string; PLATFORM_HOST: string } = env()): string {
  return `${e.NODE_ENV === 'production' ? 'https' : 'http'}://${e.PLATFORM_HOST}`;
}

/** The public URLs of a CMS page in its languages (none for a system page or a reserved slug). */
export function pageUrls(origin: string, page: { slug: string; kind: CmsPageKind; langs: readonly Lang[] }): string[] {
  return page.langs.flatMap((l) => { const p = sitePagePath(page, l); return p ? [origin + p] : []; });
}

/** The public URLs of a post at its path (`/blog/<slug>`, `/help/<cat>/<slug>`) in its languages. */
export function postUrls(origin: string, path: string | null, langs: readonly Lang[]): string[] {
  return path ? langs.map((l) => origin + langPath(path, l)) : [];
}
