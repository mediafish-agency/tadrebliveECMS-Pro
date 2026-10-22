/**
 * «أجهزتي» (P8-A1; docs/PHASE8-APPS-PLAN.md §2.4) — DEVICE_PATHS.mine*: the signed-in staff user's own web sessions and
 * app devices (a web token or an app token: both are staff sessions), open in read_only (@AllowReadOnly: it only
 * shows or takes access away). The rules: auth/mobile/devices.service.ts.
 *   GET    /api/auth/devices              StaffDeviceDto[] (`current` = the caller's own family)
 *   DELETE /api/auth/devices?others=1     204: every family but the caller's («تسجيل الخروج من الأجهزة الأخرى»)
 *   DELETE /api/auth/devices/:id          204: one device (its public id) or web session (`web:<id>`); 404 not_found
 * A kiosk account gets 403 `forbidden` on all three (P8-Q). PUT DEVICE_PATHS.currentPush is P8-A3's
 * (modules/push/push-register.controller.ts).
 */
import { Controller, Delete, ForbiddenException, Get, HttpCode, Param, Query, Req, UnprocessableEntityException } from '@nestjs/common';
import type { Request } from 'express';
import { isKioskOnly, type StaffDeviceDto } from '@ecms/shared';
import { ctx, currentUser, tdb } from '../core/tenancy/tenant-context.js';
import { readRefreshCookie } from './cookies.js';
import { AllowReadOnly } from './decorators.js';
import { familyOfRefreshToken, listStaffDevices, revokeOtherDevices, revokeStaffDevice } from './mobile/devices.service.js';

/**
 * A kiosk account (a paired tablet's token, or a kiosk-only user's web session) manages no device: one tablet taken
 * from the door must not list or sign out its sibling tablets (P8-Q). The staff do it from the user's «الأجهزة».
 */
function notKiosk(): void {
  if (ctx().device?.mode === 'kiosk' || isKioskOnly(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { kioskOnly: true } });
}

/** The caller's own family: an app token's device, else the web caller's refresh cookie's session. */
export async function callerFamily(req: Request, userId: number): Promise<string | null> {
  const device = ctx().device;
  if (device?.kind === 'staff') return device.familyId;
  return familyOfRefreshToken(tdb(), userId, readRefreshCookie(req));
}

@AllowReadOnly()
@Controller('api/auth/devices')
export class DevicesController {
  @Get()
  async list(@Req() req: Request): Promise<StaffDeviceDto[]> {
    notKiosk();
    const me = currentUser();
    return listStaffDevices(tdb(), me.id, await callerFamily(req, me.id));
  }

  @Delete()
  @HttpCode(204)
  async others(@Query('others') others: string | undefined, @Req() req: Request): Promise<void> {
    notKiosk();
    if (others !== '1') throw new UnprocessableEntityException({ code: 'validation', issues: [{ path: 'others', code: 'required' }] });
    const me = currentUser();
    await revokeOtherDevices(me.id, await callerFamily(req, me.id));
  }

  @Delete(':id')
  @HttpCode(204)
  async one(@Param('id') id: string): Promise<void> {
    notKiosk();
    await revokeStaffDevice(currentUser().id, id, 'admin');
  }
}
