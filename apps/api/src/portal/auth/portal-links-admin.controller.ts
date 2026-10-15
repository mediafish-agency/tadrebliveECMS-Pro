/**
 * Staff side of sign-in (A6; p4-0 fixed the paths, methods, gates and permissions): the student page's «البوابة» panel
 * issues login links and ends a phone's sessions. @PortalStaff(): 404 portal_disabled unless the platform made the
 * portal available to the center; then the staff token and @Can as on every staff route — and never a teacher-limited
 * user (canManagePortalAccess / canManagePortal: 403 forbidden), whatever the role grants. A read_only center (its
 * guardians keep reading) can still END sessions (@AllowReadOnly: review R2); a login link is untagged — 402 there.
 *   POST   links                     portal:access  PortalLoginLinkCreate → 200 PortalLoginLinkResponse: the phone must
 *                                                   see the student now (422 portal_phone_not_linked — also a blocked
 *                                                   pair or an unknown student); 32 random bytes, sha256 stored, 24 h,
 *                                                   one use, the phone's earlier unused links ended; `url` ABSOLUTE on
 *                                                   the request's own host (portalLoginUrl, the token in the fragment),
 *                                                   `message` ready for wa.me
 *   GET    sessions?studentId=       portal:access  PortalAdminSessionDto[]: live sessions of the student's phones
 *                                                   (guardian, own, contacts), newest first; 422 validation without a
 *                                                   valid studentId
 *   DELETE sessions                  portal:manage  204: every portal session of the center (every identity's
 *                                                   token_version + 1, every family revoked)
 *   DELETE sessions/:identityId      portal:access  204: one identity's sessions (token_version + 1); 404 not_found
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query, UnprocessableEntityException } from '@nestjs/common';
import { PortalLoginLinkCreateSchema, type PortalAdminSessionDto, type PortalLoginLinkResponse } from '@ecms/shared';
import type { z } from 'zod';
import { AllowReadOnly, Can, PortalStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { PortalStaffService, assertPortalAccess, assertPortalManage } from './portal-staff.service.js';

@PortalStaff()
@Controller('api/portal-admin')
export class PortalLinksAdminController {
  constructor(private readonly staff: PortalStaffService) {}

  @Can('portal:access')
  @Post('links')
  @HttpCode(200)
  createLink(@Body(new ZodPipe(PortalLoginLinkCreateSchema)) body: z.infer<typeof PortalLoginLinkCreateSchema>): Promise<PortalLoginLinkResponse> {
    assertPortalAccess();
    return this.staff.issueLink(body.studentId, body.phone, { send: body.send === true });
  }

  @Can('portal:access')
  @Get('sessions')
  sessions(@Query('studentId') studentId?: string): Promise<PortalAdminSessionDto[]> {
    assertPortalAccess();
    const id = /^[1-9]\d{0,9}$/.test(studentId ?? '') ? Number(studentId) : NaN;
    if (!Number.isSafeInteger(id) || id > 2_147_483_647) {
      throw new UnprocessableEntityException({ code: 'validation', issues: [{ path: 'studentId', code: 'invalid_type' }] });
    }
    return this.staff.studentSessions(id);
  }

  @Can('portal:manage')
  @AllowReadOnly()
  @Delete('sessions')
  @HttpCode(204)
  async endAll(): Promise<void> {
    assertPortalManage();
    await this.staff.endAll();
  }

  @Can('portal:access')
  @AllowReadOnly()
  @Delete('sessions/:identityId')
  @HttpCode(204)
  async endIdentity(@Param('identityId', ParseIntPipe) identityId: number): Promise<void> {
    assertPortalAccess();
    await this.staff.endIdentity(identityId);
  }
}
