/**
 * SEO-B: the IndexNow call site of a center publish (Bing, Yandex, Seznam, Naver learn of a changed page at once; Google
 * reads the sitemap). A tiny seam: the publishes (pages.service.ts) name the URLs that changed — a page's Arabic and
 * English addresses, the home page for «نشر الموقع» and a rollback — on the site's canonical origin; WHO sends them is
 * plugged in once at start-up (setCenterIndexNow): CenterSiteModule plugs in SEO-A's queue (cms/indexnow.ts
 * queueIndexNow: its key file on every center host, its production-only gate, its per-host batching, debounce and
 * backoff, off under the test runner). Nothing here opens the network; without a sender (a spec, a CLI) nothing is
 * sent. A ping is queued after the commit (a rolled-back publish pings nothing) and can never fail a publish (a thrown
 * or rejected ping is logged and dropped).
 */
import { queueAfterCommit } from '../../core/tenancy/tenant-context.js';

/** The changed pages of one center: absolute URLs on its canonical origin (`https://<domain or slug host>/…`). */
export interface CenterIndexNowPing {
  tenantId: number;
  /** the canonical host the URLs are on (the IndexNow key file must answer there) */
  host: string;
  urls: string[];
}

/** The sender SEO-A's helper implements (core of the integration: `setCenterIndexNow({ ping: (p) => helper.submit(p.host, p.urls) })`). */
export interface CenterIndexNow {
  ping(p: CenterIndexNowPing): void | Promise<void>;
}

let sender: CenterIndexNow | null = null;

/** Plug the sender in (null = none, the default: nothing is sent). */
export function setCenterIndexNow(s: CenterIndexNow | null): void {
  sender = s;
}

/** Queue a ping of `paths` on `origin` after the current transaction commits (now when none is open). */
export function pingCenterAfterCommit(tenantId: number, origin: string, paths: readonly string[]): void {
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return;
  }
  const base = origin.replace(/\/+$/, '');
  const urls = [...new Set(paths.filter((p) => p.startsWith('/')).map((p) => base + (p === '/' ? '/' : p)))];
  if (!urls.length) return;
  const run = () => {
    const s = sender;
    if (!s) return;
    try {
      void Promise.resolve(s.ping({ tenantId, host, urls })).catch((e: unknown) => warn(tenantId, e));
    } catch (e) {
      warn(tenantId, e);
    }
  };
  if (!queueAfterCommit(run)) run();
}

const warn = (tenantId: number, e: unknown) =>
  console.warn(JSON.stringify({ level: 'warn', msg: 'center indexnow ping failed', tenantId, err: e instanceof Error ? e.message : String(e) }));
