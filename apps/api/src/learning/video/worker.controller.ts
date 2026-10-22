/**
 * The transcoding worker's routes, protocol v1 (L-V1; docs/PHASE9-LMS-PLAN.md §4.6; @ecms/shared WORKER_PATHS,
 * learning/worker-protocol.ts). `@PlatformApi() @Public() @WorkerApi()`: the console host only, no staff token — the
 * global WorkerAuthGuard checks the worker token (sha256 in LEARN_WORKER_TOKEN_SHA256), the optional IP allowlist and
 * `X-ECMS-Worker: <id>/<semver>` (426 worker_protocol for another major). Bodies are the shared zod schemas (strict).
 *   GET  config                    → WorkerConfig
 *   POST claim                     WorkerClaimRequest → 204 | 200 ClaimedJob
 *   POST jobs/:id/heartbeat        WorkerHeartbeat (+ optional activeSec) → WorkerHeartbeatAnswer
 *   POST jobs/:id/probe            WorkerProbe → {ladder, keyGroups} | 422 worker_probe_rejected {details: {reject}} (permanent)
 *   PUT  jobs/:id/keys             WorkerKeys → 204 (409 worker_keys_conflict; 422 worker_keys_invalid)
 *   POST jobs/:id/upload-urls      WorkerUploadUrls → WorkerUploadUrlsAnswer (409 worker_keys_missing before the keys)
 *   POST jobs/:id/rendition        WorkerRendition → 204 (422 worker_rendition_invalid {why, path?})
 *   POST jobs/:id/complete         WorkerComplete → 204 (409 worker_incomplete {missing})
 *   POST jobs/:id/fail             WorkerFail → 204
 * A stale lease token is 409 lease_lost on every job call. The per-IP throttler is skipped (one worker, a few calls a
 * minute; the token is the gate).
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  WORKER_HEADER, WORKER_HEADER_RE, WorkerClaimRequestSchema, WorkerCompleteSchema, WorkerFailSchema, WorkerHeartbeatSchema, WorkerKeysSchema,
  WorkerProbeSchema, WorkerRenditionSchema, WorkerUploadUrlsSchema,
  type ClaimedJob, type WorkerClaimRequest, type WorkerComplete, type WorkerConfig, type WorkerFail, type WorkerHeartbeatAnswer,
  type WorkerKeys, type WorkerProbe, type WorkerProbeAnswer, type WorkerRendition, type WorkerUploadUrls, type WorkerUploadUrlsAnswer,
} from '@ecms/shared';
import { z } from 'zod';
import { PlatformApi, Public, WorkerApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { WorkerService } from './worker.service.js';

/**
 * The heartbeat as the API reads it: the shared schema + `activeSec` (additive, optional; proposed for
 * worker-protocol.ts) — the seconds the job was ACTIVELY encoding since this worker's previous heartbeat, measured by the
 * worker (its day duty and guard-rail pauses excluded). Without it the API estimates from the beats' `paused` flags.
 */
export const HeartbeatBodySchema = WorkerHeartbeatSchema.extend({ activeSec: z.number().min(0).max(600).optional() });
export type HeartbeatBody = z.infer<typeof HeartbeatBodySchema>;

/** `<id>/<semver>` of X-ECMS-Worker (the guard checked it). */
const who = (h: string | undefined): { id: string; version: string } => {
  const m = WORKER_HEADER_RE.exec(String(h ?? ''));
  return m ? { id: m[1]!, version: `${m[2]}.${m[3]}.${m[4]}` } : { id: 'unknown', version: '0.0.0' };
};

@PlatformApi()
@Public()
@WorkerApi()
@SkipThrottle()
@Controller('api/worker/v1')
export class WorkerController {
  constructor(private readonly worker: WorkerService) {}

  @Get('config')
  async config(@Headers(WORKER_HEADER) h?: string): Promise<WorkerConfig> {
    const w = who(h);
    const out = await this.worker.config();
    await this.worker.seen(w.id, w.version);
    return out;
  }

  @Post('claim')
  async claim(@Body(new ZodPipe(WorkerClaimRequestSchema)) body: WorkerClaimRequest, @Res({ passthrough: true }) res: Response, @Headers(WORKER_HEADER) h?: string): Promise<ClaimedJob | undefined> {
    const w = who(h);
    const job = await this.worker.claim(w.id, w.version, body);
    if (!job) {
      res.status(204);
      return undefined;
    }
    res.status(200);
    return job;
  }

  @Post('jobs/:id/heartbeat')
  @HttpCode(200)
  heartbeat(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(HeartbeatBodySchema)) body: HeartbeatBody, @Headers(WORKER_HEADER) h?: string): Promise<WorkerHeartbeatAnswer> {
    const w = who(h);
    return this.worker.heartbeat(w.id, w.version, id, body);
  }

  @Post('jobs/:id/probe')
  @HttpCode(200)
  probe(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(WorkerProbeSchema)) body: WorkerProbe): Promise<WorkerProbeAnswer> {
    return this.worker.probe(id, body);
  }

  @Put('jobs/:id/keys')
  @HttpCode(204)
  async keys(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(WorkerKeysSchema)) body: WorkerKeys): Promise<void> {
    await this.worker.putKeys(id, body);
  }

  @Post('jobs/:id/upload-urls')
  @HttpCode(200)
  uploadUrls(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(WorkerUploadUrlsSchema)) body: WorkerUploadUrls): Promise<WorkerUploadUrlsAnswer> {
    return this.worker.uploadUrls(id, body);
  }

  @Post('jobs/:id/rendition')
  @HttpCode(204)
  async rendition(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(WorkerRenditionSchema)) body: WorkerRendition): Promise<void> {
    await this.worker.rendition(id, body);
  }

  @Post('jobs/:id/complete')
  @HttpCode(204)
  async complete(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(WorkerCompleteSchema)) body: WorkerComplete): Promise<void> {
    await this.worker.complete(id, body);
  }

  @Post('jobs/:id/fail')
  @HttpCode(204)
  async fail(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(WorkerFailSchema)) body: WorkerFail): Promise<void> {
    await this.worker.fail(id, body);
  }
}
