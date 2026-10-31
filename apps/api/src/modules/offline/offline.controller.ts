/**
 * The desktop's offline work (docs/DESKTOP-OFFLINE-PLAN.md; OFFLINE_PATHS in @ecms/shared desktop-offline.ts). Center hosts only.
 *   - /api/pcs/pin: the signed-in user's own PIN, with their password.
 *   - /api/pcs/staff*: who has a PIN, set or clear another's: `pc:manage`, never a teacher-limited user.
 * All open in `read_only`: a center whose subscription lapsed keeps saying who works its PCs.
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { OfflinePinManagerSchema, OfflinePinSetSchema, type OfflinePinManagerRequest, type OfflinePinSetRequest, type OfflineStaffRow } from '@ecms/shared';
import { AllowReadOnly, Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { guardPcManager } from '../pcs/pcs.controller.js';
import { clearStaffPin, listStaffPins, setMyPin, setStaffPin } from './pins.js';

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
