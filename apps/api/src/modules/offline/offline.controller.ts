/**
 * The desktop's offline work (docs/DESKTOP-OFFLINE-PLAN.md; OFFLINE_PATHS in @ecms/shared desktop-offline.ts). Center hosts only.
 *   - /api/pcs/pin: the signed-in user's own PIN, with their password.
 *   - /api/pcs/staff*: who has a PIN, set or clear another's: `pc:manage`, never a teacher-limited user. Writes are open in `read_only`.
 *   - /api/desktop/pc/offline/*: the app's, sent from Rust with the device token: @Public, no cookie and no staff token.
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Put, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import {
  OFFLINE_LIMITS, OfflinePinManagerSchema, OfflinePinSetSchema, PC_ERRORS, type OfflinePinManagerRequest, type OfflinePinSetRequest, type OfflineStaffRow,
} from '@ecms/shared';
import { AllowReadOnly, Can, Public } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { pcDevices } from '../../db/tenant.schema.js';
import { bearerPcToken, guardPcManager } from '../pcs/pcs.controller.js';
import { pcTokenHash } from '../pcs/pcs.service.js';
import { clearStaffPin, listStaffPins, setMyPin, setStaffPin } from './pins.js';
import { buildSnapshot, gzipSnapshot } from './snapshot.js';

@Controller('api/pcs')
export class OfflineStaffController {
  @AllowReadOnly()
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
    const gz = gzipSnapshot(await buildSnapshot(pc));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // reqwest and curl ask for it; the bytes stay compressed either way, since the app's Rust side is the only client
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(gz.length));
    res.status(200).end(req.method === 'HEAD' ? undefined : gz);
  }
}
