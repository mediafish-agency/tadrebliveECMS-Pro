/**
 * In-process counters of the tracking relay and of the tag pages' CSP reports, shown in /admin/health «الحالة»
 * (PlatformHealthDto.tracking; platform/admin-actions/health.ts). Counts only — no URL, no body, no visitor data — and
 * they restart with the process. The CSP keys are bounded (a forged report never grows the map).
 */
import { RELAY_PROVIDERS, type PlatformHealthTracking, type RelayProvider } from '@ecms/shared';

interface ProviderCounts {
  sent: number;
  failed: number;
  retried: number;
  lastStatus: number | null;
  lastAt: number | null;
}

const fresh = (): ProviderCounts => ({ sent: 0, failed: 0, retried: 0, lastStatus: null, lastAt: null });

/** CSP keys kept at most (directive + blocked origin); further new keys only add to `other`. */
export const CSP_MAX_KEYS = 40;

class TrackingStats {
  readonly providers: Record<RelayProvider, ProviderCounts> = { ga4: fresh(), meta: fresh(), tiktok: fresh() };
  dropped = 0;
  cspReports = 0;
  cspOther = 0;
  readonly csp = new Map<string, number>();
  since = Date.now();
  /** the relay's queue length now (set by AnalyticsRelay: the health service lives in another module) */
  queueProbe: () => number = () => 0;

  sent(p: RelayProvider, status: number): void {
    const c = this.providers[p];
    c.sent++;
    c.lastStatus = status;
    c.lastAt = Date.now();
  }

  failed(p: RelayProvider, status: number | null): void {
    const c = this.providers[p];
    c.failed++;
    c.lastStatus = status;
    c.lastAt = Date.now();
  }

  retried(p: RelayProvider): void {
    this.providers[p].retried++;
  }

  /** One CSP violation: `<directive> <blocked origin>` (both already reduced to safe tokens by the caller). */
  cspViolation(key: string): void {
    this.cspReports++;
    const n = this.csp.get(key);
    if (n !== undefined) this.csp.set(key, n + 1);
    else if (this.csp.size < CSP_MAX_KEYS) this.csp.set(key, 1);
    else this.cspOther++;
  }

  reset(): void {
    for (const p of RELAY_PROVIDERS) this.providers[p] = fresh();
    this.dropped = 0;
    this.cspReports = 0;
    this.cspOther = 0;
    this.csp.clear();
    this.since = Date.now();
  }
}

export const trackingStats = new TrackingStats();

/** The health page's view of the counters (pending = the relay's queue now). */
export function trackingHealth(pending: number = trackingStats.queueProbe()): PlatformHealthTracking {
  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
  return {
    since: new Date(trackingStats.since).toISOString(),
    pending, dropped: trackingStats.dropped,
    providers: RELAY_PROVIDERS.map((p) => {
      const c = trackingStats.providers[p];
      return { provider: p, sent: c.sent, failed: c.failed, retried: c.retried, lastStatus: c.lastStatus, lastAt: iso(c.lastAt) };
    }),
    csp: {
      reports: trackingStats.cspReports,
      top: [...trackingStats.csp].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, count]) => ({ key, count })),
      other: trackingStats.cspOther,
    },
  };
}
