/**
 * Push registration and the guardian's push preferences (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9 «Preferences», §2.13):
 *   PUT DEVICE_PATHS.currentPush        (staff, @AllowReadOnly)  PushRegisterRequest → 204: the CALLER'S app device
 *   PUT PORTAL_APP_PATHS.devicePush     (@PortalApi)             PushRegisterRequest → 204: the caller's portal app device
 *   GET|PUT PORTAL_APP_PATHS.pushPrefs  (@PortalApi)             PortalPushPrefs (either token: the web may show them)
 * Registration takes an APP token only (`m:t:` / `m:p:`: ctx().device of the same kind — a web token is 403 forbidden)
 * and only while push is on for the center (`apps.push` + listed; else 409 push_unavailable): `token` (null = forget
 * it), the device's switch `enabled`, `lang` (the language of the OS-rendered text). A token another live device of the
 * same kind held is taken from it first (one live device per token: the partial unique index). The token is never
 * returned by any route and never logged.
 */
import { Body, Controller, ForbiddenException, Get, HttpCode, Put } from '@nestjs/common';
import { MOBILE_ERRORS, PortalPushPrefsSchema, PushRegisterSchema, portalPushPrefs, type PortalPushPrefs, type PushRegisterRequest } from '@ecms/shared';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { appsPushOn } from '../../auth/apps-state.js';
import { AllowReadOnly, PortalApi } from '../../auth/decorators.js';
import { tableError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, tdb } from '../../core/tenancy/tenant-context.js';
import { portalDevices, portalIdentities, staffDevices } from '../../db/tenant.schema.js';
import { currentPortal } from '../../portal/contracts.js';

const appOnly = (): ForbiddenException => new ForbiddenException({ code: 'forbidden' });

async function assertPushOn(): Promise<void> {
  const tenant = ctx().tenant;
  if (!tenant || !(await appsPushOn(tenant.id))) throw tableError(MOBILE_ERRORS, 'push_unavailable');
}

/** The columns a registration writes. */
const pushColumns = (b: PushRegisterRequest) => ({ pushToken: b.token, pushEnabled: b.enabled, pushLang: b.lang, pushTokenAt: b.token ? new Date() : null });

@Controller()
export class PushRegisterController {
  @Put('api/auth/devices/current/push')
  @AllowReadOnly()
  @HttpCode(204)
  async staffDevice(@Body(new ZodPipe(PushRegisterSchema)) b: z.infer<typeof PushRegisterSchema>): Promise<void> {
    const device = ctx().device;
    if (device?.kind !== 'staff') throw appOnly();
    await assertPushOn();
    await tdb().transaction(async (tx) => {
      if (b.token) {
        await tx.update(staffDevices).set({ pushToken: null, pushTokenAt: null })
          .where(and(eq(staffDevices.pushToken, b.token), ne(staffDevices.id, device.id), isNull(staffDevices.revokedAt)));
      }
      await tx.update(staffDevices).set(pushColumns(b)).where(and(eq(staffDevices.id, device.id), isNull(staffDevices.revokedAt)));
    });
  }

  @Put('api/portal/devices/current/push')
  @PortalApi()
  @HttpCode(204)
  async portalDevice(@Body(new ZodPipe(PushRegisterSchema)) b: z.infer<typeof PushRegisterSchema>): Promise<void> {
    const me = currentPortal();
    const device = ctx().device;
    if (device?.kind !== 'portal') throw appOnly();
    await assertPushOn();
    await tdb().transaction(async (tx) => {
      if (b.token) {
        await tx.update(portalDevices).set({ pushToken: null, pushTokenAt: null })
          .where(and(eq(portalDevices.pushToken, b.token), ne(portalDevices.id, device.id), isNull(portalDevices.revokedAt)));
      }
      await tx.update(portalDevices).set(pushColumns(b))
        .where(and(eq(portalDevices.id, device.id), eq(portalDevices.identityId, me.identityId), isNull(portalDevices.revokedAt)));
    });
  }

  @Get('api/portal/push/prefs')
  @PortalApi()
  async prefs(): Promise<PortalPushPrefs> {
    const me = currentPortal();
    const [row] = await tdb().select({ prefs: portalIdentities.pushPrefs }).from(portalIdentities).where(eq(portalIdentities.id, me.identityId)).limit(1);
    return portalPushPrefs(row?.prefs ?? {});
  }

  @Put('api/portal/push/prefs')
  @PortalApi()
  async setPrefs(@Body(new ZodPipe(PortalPushPrefsSchema)) b: z.infer<typeof PortalPushPrefsSchema>): Promise<PortalPushPrefs> {
    const me = currentPortal();
    const prefs = portalPushPrefs(b);
    await tdb().update(portalIdentities).set({ pushPrefs: prefs, updatedAt: new Date() }).where(eq(portalIdentities.id, me.identityId));
    return prefs;
  }
}
