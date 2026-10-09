/**
 * Core Web Vitals intake (POST API.publicSite.rum; docs/SAAS-DESIGN.md §1.6, §1.7): site.js samples 20 % of page
 * views and posts LCP / CLS / INP with no cookie and no identifier. Values are kept per (Cairo day, host kind, page
 * type, metric) in a bounded in-memory reservoir and flushed every few minutes to `web_vitals_daily` as the p75 and the
 * count of the day (aggregates only; kept 24 months by the retention job). A restart keeps the day's earlier result as
 * a baseline and merges it with the new samples (count-weighted), so a flush never forgets the morning's numbers.
 */
import { Injectable, Logger } from '@nestjs/common';
import { RUM_LIMITS, cairoToday, type RumMetric, type SiteHostKind } from '@ecms/shared';
import { and, eq } from 'drizzle-orm';
import { platformDb } from '../../db/platform-db.js';
import { webVitalsDaily } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';

/** samples kept per key (reservoir sampling beyond) and keys kept at once (a flood of page types is ignored) */
export const RUM_RESERVOIR = 1000;
export const RUM_MAX_KEYS = 400;

interface Bucket {
  day: string;
  hostKind: SiteHostKind;
  pageType: string;
  metric: RumMetric;
  values: number[];
  /** samples seen today in this process (the reservoir keeps at most RUM_RESERVOIR of them) */
  seen: number;
  /** what the table held before this process's first flush of the key (undefined = not read yet) */
  baseline?: { p75: number; count: number } | null;
  dirty: boolean;
}

/** The 75th percentile (nearest-rank) of a sample; 0 for none. */
export function p75(values: readonly number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.75 * s.length) - 1)]!;
}

/** Count-weighted merge of two p75 results (an approximation, fine for a dashboard trend). */
export function mergeP75(a: { p75: number; count: number } | null | undefined, b: { p75: number; count: number }): { p75: number; count: number } {
  if (!a || a.count <= 0) return b;
  const count = a.count + b.count;
  return { p75: Math.round(((a.p75 * a.count + b.p75 * b.count) / count) * 1000) / 1000, count };
}

@Injectable()
export class RumService {
  private readonly log = new Logger('Rum');
  private readonly buckets = new Map<string, Bucket>();

  /** Record one beacon (already validated). false = ignored (too many keys). */
  record(b: { metric: RumMetric; value: number; pageType: string }, hostKind: SiteHostKind, now: Date = new Date()): boolean {
    const day = cairoToday(now);
    const key = `${day}|${hostKind}|${b.pageType}|${b.metric}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= RUM_MAX_KEYS) return false;
      bucket = { day, hostKind, pageType: b.pageType, metric: b.metric, values: [], seen: 0, dirty: false };
      this.buckets.set(key, bucket);
    }
    const value = b.metric === 'CLS' ? Math.min(b.value, RUM_LIMITS.maxCls) : Math.min(b.value, RUM_LIMITS.maxValueMs);
    bucket.seen++;
    if (bucket.values.length < RUM_RESERVOIR) bucket.values.push(value);
    else {
      const j = Math.floor(Math.random() * bucket.seen);
      if (j < RUM_RESERVOIR) bucket.values[j] = value;
    }
    bucket.dirty = true;
    return true;
  }

  /** Write every changed key; keys of past days are dropped once written. Returns the rows written. */
  async flush(conn: PlatformConn = platformDb(), now: Date = new Date()): Promise<number> {
    const today = cairoToday(now);
    let written = 0;
    for (const [key, b] of [...this.buckets]) {
      if (b.dirty) {
        try {
          if (b.baseline === undefined) {
            const [row] = await conn.select({ p75: webVitalsDaily.p75, count: webVitalsDaily.count }).from(webVitalsDaily).where(and(
              eq(webVitalsDaily.day, b.day), eq(webVitalsDaily.hostKind, b.hostKind), eq(webVitalsDaily.pageType, b.pageType), eq(webVitalsDaily.metric, b.metric)));
            b.baseline = row ?? null;
          }
          const v = mergeP75(b.baseline, { p75: p75(b.values), count: b.seen });
          await conn.insert(webVitalsDaily).values({ day: b.day, hostKind: b.hostKind, pageType: b.pageType, metric: b.metric, p75: v.p75, count: v.count })
            .onConflictDoUpdate({ target: [webVitalsDaily.day, webVitalsDaily.hostKind, webVitalsDaily.pageType, webVitalsDaily.metric], set: { p75: v.p75, count: v.count } });
          b.dirty = false;
          written++;
        } catch (e) {
          this.log.warn({ msg: 'web vitals flush failed', key, err: e instanceof Error ? e.message : String(e) });
          continue;
        }
      }
      if (b.day < today && !b.dirty) this.buckets.delete(key);
    }
    return written;
  }
}
