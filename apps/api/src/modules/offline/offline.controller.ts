/**
 * The desktop's offline work (docs/DESKTOP-OFFLINE-PLAN.md; OFFLINE_PATHS in @ecms/shared desktop-offline.ts). Center hosts only.
 *   - /api/pcs/pin: the signed-in user's own PIN, with their password.
 *   - /api/pcs/staff*, /api/pcs/offline/review*: who has a PIN, and the manager's list: `pc:manage`, never a teacher-limited user.
 *     Writes are open in `read_only`: a center whose subscription lapsed keeps saying who works its PCs, and settles what already happened.
 *   - /api/desktop/pc/offline/*: the app's, sent from Rust with the device token: @Public, no cookie and no staff token.
 *     A revoked PC gets no snapshot, and its operations are kept for review (the cash was taken). An unknown token is 401.
 *     The operations route alone passes a suspended center's gate (tenancy.middleware.ts): they are kept (`held`) until it returns.
 */
import { Body, Controller, DefaultValuePipe, Delete, Get, Headers, HttpCode, Param, ParseBoolPipe, ParseIntPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import {
  OFFLINE_LIMITS, OfflineBatchSchema, OfflinePinManagerSchema, OfflinePinSetSchema, OfflineResolveSchema, PC_ERRORS,
  type OfflineBatchRequest, type OfflineBatchResponse, type OfflinePinManagerRequest, type OfflinePinSetRequest, type OfflineResolveRequest, type OfflineReviewPage, type OfflineReviewRow,
  type OfflineStaffRow,
} from '@ecms/shared';
import { AllowReadOnly, Can, Public } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { pcDevices } from '../../db/tenant.schema.js';
import { bearerPcToken, guardPcManager } from '../pcs/pcs.controller.js';
import { pcTokenHash } from '../pcs/pcs.service.js';
import { processBatch } from './ops.js';
import { clearStaffPin, listStaffPins, setMyPin, setStaffPin } from './pins.js';
import { resolveReview, reviewOne, reviewPage } from './review.js';
import { buildSnapshot, gzipSnapshot } from './snapshot.js';

@Controller('api/pcs')
export class OfflineStaffController {
  @AllowReadOnly()
  @Throttle({ default: { limit: OFFLINE_LIMITS.pinPerMin, ttl: 60_000 } })
  @Put('pin')
  @HttpCode(204)
  async myPin(@Body(new ZodPipe(OfflinePinSetSchema)) body: OfflinePinSetRequest, @Req() req: Request): Promise<void> {
    await setMyPin(body.pin, body.currentPassword, req.ip ?? null);
  }

  @Can('pc:manage')
  @Get('staff')
  async staff(): Promise<OfflineStaffRow[]> {
    guardPcManager();
    return listStaffPins();
  }

  @Can('pc:manage')
  @AllowReadOnly()
  @Put('staff/:id/pin')
  @HttpCode(204)
  async setPin(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(OfflinePinManagerSchema)) body: OfflinePinManagerRequest, @Req() req: Request): Promise<void> {
    guardPcManager();
    await setStaffPin(id, body.pin, req.ip ?? null);
  }

  @Can('pc:manage')
  @AllowReadOnly()
  @Delete('staff/:id/pin')
  @HttpCode(204)
  async clearPin(@Param('id', ParseIntPipe) id: number, @Req() req: Request): Promise<void> {
    guardPcManager();
    await clearStaffPin(id, req.ip ?? null);
  }

  @Can('pc:manage')
  @Get('offline/review')
  async review(
    @Query('open', new DefaultValuePipe(true), ParseBoolPipe) open: boolean,
    @Query('limit', new DefaultValuePipe(OFFLINE_LIMITS.reviewPageMax), ParseIntPipe) limit: number,
    @Query('before', new DefaultValuePipe(0), ParseIntPipe) before: number,
    @Query('kind') kind?: string,
  ): Promise<OfflineReviewPage> {
    guardPcManager();
    return reviewPage({ open, limit: Math.max(1, limit), before: before || null, kind: kind || null });
  }

  @Can('pc:manage')
  @Get('offline/review/:id')
  async reviewRow(@Param('id', ParseIntPipe) id: number): Promise<OfflineReviewRow> {
    guardPcManager();
    return reviewOne(id);
  }

  @Can('pc:manage')
  @AllowReadOnly()
  @Post('offline/review/:id/resolve')
  @HttpCode(200)
  async resolve(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(OfflineResolveSchema)) body: OfflineResolveRequest, @Req() req: Request): Promise<OfflineReviewRow> {
    guardPcManager();
    return resolveReview(id, body, req.ip ?? null);
  }
}

const MIN = 60_000;

/** The PC a token names, revoked or not; unknown is 401 (one answer, as the heartbeat gives). */
async function pcOf(authorization: string | undefined): Promise<typeof pcDevices.$inferSelect> {
  const token = bearerPcToken(authorization);
  const [d] = token ? await tdb().select().from(pcDevices).where(eq(pcDevices.tokenHash, pcTokenHash(token))).limit(1) : [];
  if (!d) throw tableError(PC_ERRORS, 'pc_revoked');
  return d;
}

@Controller('api/desktop/pc/offline')
export class OfflinePcController {
  /** With a fresh gzip every time: the center's state is what the PC is about to depend on, so nothing here is cached. */
  @Public()
  @Throttle({ default: { limit: OFFLINE_LIMITS.snapshotPerMin, ttl: MIN } })
  @Get('snapshot')
  async snapshot(@Headers('authorization') authorization: string | undefined, @Req() req: Request, @Res() res: Response): Promise<void> {
    const pc = await pcOf(authorization);
    if (pc.revokedAt) throw tableError(PC_ERRORS, 'pc_revoked');
    const gz = await gzipSnapshot(await buildSnapshot(pc));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // reqwest and curl ask for it; the bytes stay compressed either way, since the app's Rust side is the only client
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(gz.length));
    res.status(200).end(req.method === 'HEAD' ? undefined : gz);
  }

  @Public()
  @Throttle({ default: { limit: OFFLINE_LIMITS.opsPerMin, ttl: MIN } })
  @Post('ops')
  @HttpCode(200)
  async ops(
    @Headers('authorization') authorization: string | undefined, @Body(new ZodPipe(OfflineBatchSchema)) body: OfflineBatchRequest, @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OfflineBatchResponse> {
    res.setHeader('Cache-Control', 'no-store');
    return processBatch(await pcOf(authorization), body, req.ip ?? null);
  }
}
