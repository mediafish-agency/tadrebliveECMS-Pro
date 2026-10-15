/**
 * Staff management of the portal (A7; p4-0 fixed the paths, methods, gates and permissions; W7 builds the screens).
 * @PortalStaff(): 404 portal_disabled unless the platform made the portal available to the center.
 *   GET    settings                portal:access  PortalSettingsDto
 *   PUT    settings                portal:manage  PortalSettingsWrite → PortalSettingsDto (enabled: true → 409
 *                                                 portal_processor_notice_required unless the current notice is
 *                                                 accepted; a change of `enabled` queues the center's site refresh)
 *   POST   settings/accept-notice  portal:manage  PortalAcceptNoticeRequest → PortalSettingsDto (the center OWNER only:
 *                                                 403 portal_owner_only; version = PORTAL_PROCESSOR_NOTICE.version, else
 *                                                 409 portal_processor_notice_required)
 *   GET    students/:id            portal:access  PortalStudentAccessDto: the student page's «البوابة» panel
 *   POST   contacts                portal:access  PortalContactCreate → PortalContactDto (404 portal_student_not_found,
 *                                                 409 portal_contact_exists, 422 portal_contacts_full / invalid phone)
 *   DELETE contacts/:id            portal:access  204 (404 not_found)
 *   POST   blocks                  portal:access  PortalBlockCreate → PortalBlockDto (idempotent)
 *   DELETE blocks/:id              portal:access  204 (404 not_found)
 *   POST   erase                   portal:manage  PortalEraseRequest → 200 PortalEraseResult: «حذف بيانات البوابة لهذا
 *                                                 الرقم» — one number's portal data at this center (portal-erase.ts;
 *                                                 422 validation: a landline, no reason, an unknown key)
 * Teacher-limited users never pass (canManagePortal / canManagePortalAccess: 403 forbidden). Every change is audited.
 * read_only (the guardians keep reading there): what only takes access AWAY stays open — @AllowReadOnly on a block, on
 * removing a contact, on the erase and on PUT settings, which then saves only a change that narrows (saveSettings: 402
 * subscription_read_only for one that opens anything); what gives access (a contact, an unblock, the processor notice)
 * is untagged: 402 like every staff write (review R2).
 */
import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import {
  canManagePortal, canManagePortalAccess, PortalAcceptNoticeSchema, PortalBlockCreateSchema, PortalContactCreateSchema, PortalEraseSchema,
  PortalSettingsWriteSchema, type PortalBlockDto, type PortalContactDto, type PortalEraseResult, type PortalSettingsDto, type PortalStudentAccessDto,
} from '@ecms/shared';
import type { z } from 'zod';
import { AllowReadOnly, Can, PortalStaff } from '../../auth/decorators.js';
import { accessModeOf } from '../../auth/subscription-access.js';
import { OtpService } from '../../commerce/otp/otp.service.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, currentUser, runInTx, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { PORTAL_ACCESS_RESOLVER, type PortalAccessResolver } from '../contracts.js';
import { loadPortalSettings } from '../portal-state.js';
import { erasePortalPhone } from './portal-erase.js';
import {
  acceptProcessorNotice, addBlock, addContact, removeBlock, removeContact, saveSettings, settingsDto, studentAccess, type PortalSettingsEnv,
} from './portal-admin.service.js';

const forbidden = (permission: string) => new ForbiddenException({ code: 'forbidden', details: { permission } });

/** portal:manage, never a teacher-limited user. */
function managerOnly(): AuthUser {
  const u = currentUser();
  if (!canManagePortal(u)) throw forbidden('portal:manage');
  return u;
}

/** portal:access, never a teacher-limited user. */
function accessManager(): AuthUser {
  const u = currentUser();
  if (!canManagePortalAccess(u)) throw forbidden('portal:access');
  return u;
}

@PortalStaff()
@Controller('api/portal-admin')
export class PortalAdminController {
  constructor(private readonly otp: OtpService, @Inject(PORTAL_ACCESS_RESOLVER) private readonly resolver: PortalAccessResolver) {}

  @Can('portal:access')
  @Get('settings')
  async settings(): Promise<PortalSettingsDto> {
    accessManager();
    const e = await this.env();
    return runInTx((tx) => settingsDto(tx, e));
  }

  @Can('portal:manage')
  @AllowReadOnly()
  @Put('settings')
  async saveSettings(@Body(new ZodPipe(PortalSettingsWriteSchema)) body: z.infer<typeof PortalSettingsWriteSchema>): Promise<PortalSettingsDto> {
    const u = managerOnly();
    const t = currentTenant();
    return saveSettings(t.id, body, { userId: u.id, readOnly: accessModeOf(t) === 'read_only', isOwner: u.isOwner }, await this.env());
  }

  @Can('portal:manage')
  @Post('settings/accept-notice')
  @HttpCode(200)
  async acceptNotice(@Body(new ZodPipe(PortalAcceptNoticeSchema)) body: z.infer<typeof PortalAcceptNoticeSchema>): Promise<PortalSettingsDto> {
    const u = managerOnly();
    return acceptProcessorNotice(body.version, { userId: u.id, isOwner: u.isOwner }, await this.env());
  }

  @Can('portal:access')
  @Get('students/:id')
  async student(@Param('id', ParseIntPipe) id: number): Promise<PortalStudentAccessDto> {
    const u = accessManager();
    const otpAvailable = await this.otp.deliveryAvailableFor(currentTenant().id);
    // one connection for the panel's reads (and one snapshot)
    return runInTx(async (tx) => {
      const settings = await loadPortalSettings(tx);
      if (!settings) throw new Error('portal_settings: the singleton is missing');
      return studentAccess(tx, id, settings, { otpAvailable, canManage: canManagePortal(u) });
    });
  }

  @Can('portal:access')
  @Post('contacts')
  @HttpCode(200)
  addContact(@Body(new ZodPipe(PortalContactCreateSchema)) body: z.infer<typeof PortalContactCreateSchema>): Promise<PortalContactDto> {
    const u = accessManager();
    return addContact(body, { userId: u.id });
  }

  @Can('portal:access')
  @AllowReadOnly()
  @Delete('contacts/:id')
  @HttpCode(204)
  async removeContact(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const u = accessManager();
    await removeContact(id, { userId: u.id });
  }

  @Can('portal:access')
  @AllowReadOnly()
  @Post('blocks')
  @HttpCode(200)
  block(@Body(new ZodPipe(PortalBlockCreateSchema)) body: z.infer<typeof PortalBlockCreateSchema>): Promise<PortalBlockDto> {
    const u = accessManager();
    return addBlock(body, { userId: u.id });
  }

  @Can('portal:access')
  @Delete('blocks/:id')
  @HttpCode(204)
  async unblock(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const u = accessManager();
    await removeBlock(id, { userId: u.id });
  }

  /** «حذف بيانات البوابة لهذا الرقم»: a data subject's erasure, carried out by the center (portal-erase.ts). */
  @Can('portal:manage')
  @AllowReadOnly()
  @Post('erase')
  @HttpCode(200)
  erase(@Body(new ZodPipe(PortalEraseSchema)) body: z.infer<typeof PortalEraseSchema>): Promise<PortalEraseResult> {
    const u = managerOnly();
    return erasePortalPhone(currentTenant().id, body, { userId: u.id }, this.resolver);
  }

  /** The platform's per-center OTP budget, the delivery state and the request's host (the settings DTO). */
  private async env(): Promise<PortalSettingsEnv> {
    const otp = await getSetting('otp');
    return { platformOtpCap: otp.budgets.portalPerCenterDaily, otpAvailable: await this.otp.deliveryAvailableFor(currentTenant().id), host: ctx().host };
  }
}
