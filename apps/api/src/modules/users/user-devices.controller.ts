/**
 * The user form's «الأجهزة» and «ربط جهاز حضور ذاتي» (P8-A1; docs/PHASE8-APPS-PLAN.md §2.4, §2.5) — DEVICE_PATHS.user*,
 * kioskPairing: `@Can('users:manage')`, center hosts; never on the OWNER's account unless the caller is an owner (403
 * owner_only — an admin must not lock out or watch the owner, the password reset's rule). What only shows or takes
 * access away is open in read_only (@AllowReadOnly); a new pairing GIVES access, so it is refused there (402).
 *   GET    /api/users/:id/devices                 StaffDeviceDto[]
 *   DELETE /api/users/:id/devices                 204: every session and app device of the user (reason `admin`)
 *   DELETE /api/users/:id/devices/:deviceId       204: one (a public id or `web:<sessionId>`; 404 not_found)
 *   POST   /api/users/:id/kiosk-pairing           KioskPairingCreateResponse (shown once; 409 pairing_not_kiosk)
 *   DELETE /api/users/:id/kiosk-pairing           204: the open pairing cancelled
 */
import { Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { eq } from 'drizzle-orm';
import type { KioskPairingCreateResponse, StaffDeviceDto } from '@ecms/shared';
import { callerFamily } from '../../auth/devices.controller.js';
import { AllowReadOnly, Can } from '../../auth/decorators.js';
import { listStaffDevices, revokeAllDevices, revokeStaffDevice } from '../../auth/mobile/devices.service.js';
import { cancelKioskPairing, createKioskPairing } from '../../auth/mobile/kiosk-pairing.js';
import { apiError } from '../../core/http/errors.js';
import { assertCan, ctx, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { users } from '../../db/tenant.schema.js';
import { ownerIdsAmong, ownerOnlyError } from './owners.js';

const MANAGE = 'users:manage';
const userNotFound = () => apiError(404, 'user_not_found', { ar: 'هذا المستخدم غير موجود', en: 'User not found' });

/** The target exists; an owner's account only for an owner (or the owner themself). */
async function assertTarget(userId: number): Promise<void> {
  assertCan(MANAGE);
  const db = tdb();
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw userNotFound();
  const actor = currentUser();
  if (actor.isOwner || actor.id === userId) return;
  if ((await ownerIdsAmong(db, [userId])).length) throw ownerOnlyError();
}

@Controller('api/users/:id')
@Can(MANAGE)
export class UserDevicesController {
  @Get('devices')
  async list(@Param('id', ParseIntPipe) id: number, @Req() req: Request): Promise<StaffDeviceDto[]> {
    await assertTarget(id);
    const me = currentUser();
    return listStaffDevices(tdb(), id, id === me.id ? await callerFamily(req, me.id) : null);
  }

  @AllowReadOnly()
  @Delete('devices')
  @HttpCode(204)
  async revokeAll(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await assertTarget(id);
    await revokeAllDevices(id);
  }

  @AllowReadOnly()
  @Delete('devices/:deviceId')
  @HttpCode(204)
  async revokeOne(@Param('id', ParseIntPipe) id: number, @Param('deviceId') deviceId: string): Promise<void> {
    await assertTarget(id);
    await revokeStaffDevice(id, deviceId, 'admin');
  }

  @Post('kiosk-pairing')
  @HttpCode(200)
  async pair(@Param('id', ParseIntPipe) id: number): Promise<KioskPairingCreateResponse> {
    await assertTarget(id);
    return createKioskPairing(id, ctx().ip ?? null);
  }

  @AllowReadOnly()
  @Delete('kiosk-pairing')
  @HttpCode(204)
  async cancelPairing(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await assertTarget(id);
    await cancelKioskPairing(id, ctx().ip ?? null);
  }
}
