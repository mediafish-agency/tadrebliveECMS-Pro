/**
 * Scheduled publishing «جدولة النشر» (docs/SAAS-DESIGN.md §1.2 jobs: every minute): pages and posts whose `publish_at`
 * has come are published as their draft is at that moment, each in its own runInPlatformTx (version, epoch bump,
 * purge after the commit — the same path as «نشر الآن»). A draft that no longer passes publish validation is not
 * published: its schedule is cleared and the ops alert `cms_publish_failed` names it. An in-process job, never
 * overlapping itself, off under tests (they call tick()).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { and, eq, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { runInPlatformTx } from '../core/tenancy/tenant-context.js';
import { platformDb } from '../db/platform-db.js';
import { cmsPages, cmsPosts } from '../db/platform.schema.js';
import type { PlatformConn, PlatformDb } from '../db/types.js';
import { declareJob, recordJobRun } from '../platform/job-status.js';
import { raiseOpsAlert } from '../platform/ops-alerts.js';
import { platformAuditLog } from '../platform/audit.js';
import { PagesService } from './pages.service.js';
import { PostsService } from './posts.service.js';

const START_DELAY_MS = 10_000;
const EVERY_MS = 60_000;
const JOB_NAME = 'cms-publish';

export const cmsPublishJobEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

export interface PublishRun {
  published: { kind: 'page' | 'post'; id: number }[];
  failed: { kind: 'page' | 'post'; id: number; reason: string }[];
}

const reasonOf = (e: unknown): string => {
  const body = (e as { getResponse?: () => unknown }).getResponse?.();
  const code = body && typeof body === 'object' ? (body as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : e instanceof Error ? e.message : String(e);
};

@Injectable()
export class CmsPublishJob implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('CmsPublish');
  private startTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<PublishRun> | null = null;

  constructor(private readonly pages: PagesService, private readonly posts: PostsService) {}

  onModuleInit(): void {
    if (!cmsPublishJobEnabled()) return;
    declareJob(JOB_NAME);
    this.startTimer = setTimeout(() => this.scheduledTick(), START_DELAY_MS);
    this.startTimer.unref();
    this.timer = setInterval(() => this.scheduledTick(), EVERY_MS);
    this.timer.unref();
  }

  /** A timer's pass: reported to /admin/health (platform/job-status.ts); a failure is logged, never thrown. */
  private scheduledTick(): void {
    this.tick().then(() => recordJobRun(JOB_NAME), (e: unknown) => {
      recordJobRun(JOB_NAME, e);
      this.log.warn(JSON.stringify({ msg: 'scheduled publishing failed', err: e instanceof Error ? e.message : String(e) }));
    });
  }

  onModuleDestroy(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.timer) clearInterval(this.timer);
    this.startTimer = null;
    this.timer = null;
  }

  /** One pass over what is due at `now` (never overlaps a running pass). */
  tick(now: Date = new Date(), db: PlatformDb = platformDb()): Promise<PublishRun> {
    this.running ??= this.run(now, db).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(now: Date, db: PlatformDb): Promise<PublishRun> {
    const out: PublishRun = { published: [], failed: [] };
    const duePages = await db.select({ id: cmsPages.id }).from(cmsPages)
      .where(and(isNotNull(cmsPages.publishAt), lte(cmsPages.publishAt, now), ne(cmsPages.status, 'archived')));
    for (const { id } of duePages) await this.one('page', id, now, db, out);
    const duePosts = await db.select({ id: cmsPosts.id }).from(cmsPosts)
      .where(and(isNotNull(cmsPosts.publishAt), lte(cmsPosts.publishAt, now), ne(cmsPosts.status, 'archived')));
    for (const { id } of duePosts) await this.one('post', id, now, db, out);
    if (out.published.length || out.failed.length) this.log.log(JSON.stringify(out));
    return out;
  }

  private async one(kind: 'page' | 'post', id: number, now: Date, db: PlatformDb, out: PublishRun): Promise<void> {
    try {
      const done = await runInPlatformTx(async (tx) => (kind === 'page' ? this.publishPage(tx, id, now) : this.publishPost(tx, id, now)), db);
      if (done) {
        out.published.push({ kind, id });
        void platformAuditLog(`cms.${kind}.publish_scheduled`, null, { [`${kind}Id`]: id });
      }
    } catch (e) {
      const reason = reasonOf(e);
      out.failed.push({ kind, id, reason });
      // the schedule is dropped (an editor fixes the draft and schedules again), and someone is told
      await runInPlatformTx(async (tx) => {
        if (kind === 'page') {
          await tx.update(cmsPages).set({ publishAt: null, status: sql`case when ${cmsPages.publishedVersionId} is null then 'draft' else 'published' end` })
            .where(eq(cmsPages.id, id));
        } else {
          await tx.update(cmsPosts).set({ publishAt: null, status: sql`case when ${cmsPosts.publishedAt} is null then 'draft' else 'published' end` })
            .where(eq(cmsPosts.id, id));
        }
      }, db).catch(() => undefined);
      await raiseOpsAlert({ kind: 'cms_publish_failed', severity: 'warning', subject: `${kind}:${id}`, details: { reason } }, db);
    }
  }

  private async publishPage(tx: PlatformConn, id: number, now: Date): Promise<boolean> {
    const [page] = await tx.select().from(cmsPages).where(eq(cmsPages.id, id)).for('update', { skipLocked: true });
    if (!page || !page.publishAt || page.publishAt > now || page.status === 'archived') return false;
    const { doc, meta } = await this.pages.checkPublishable(tx, page);
    await this.pages.publishNow(tx, page, doc, meta, null, null);
    return true;
  }

  private async publishPost(tx: PlatformConn, id: number, now: Date): Promise<boolean> {
    const [post] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, id)).for('update', { skipLocked: true });
    if (!post || !post.publishAt || post.publishAt > now || post.status === 'archived') return false;
    await this.posts.checkPublishable(tx, post);
    await this.posts.publishNow(tx, post);
    return true;
  }
}
