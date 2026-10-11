/**
 * Staff side of sign-in (A6 fills the bodies; p4-0 fixed the paths, methods, gates and permissions): the student page's
 * «البوابة» panel issues login links and ends a phone's sessions. @PortalStaff(): 404 portal_disabled unless the
 * platform made the portal available to the center; then the staff token and @Can as on every staff route.
 *   POST   links                     portal:access  PortalLoginLinkCreate → PortalLoginLinkResponse: the phone must be
 *                                                   linked to the student now (422 portal_phone_not_linked); 32 random
 *                                                   bytes (PORTAL_LINK_TOKEN_RE), sha256 stored, 24 h, one use; the URL
 *                                                   is ABSOLUTE on the request's own host (portalLoginUrl)
 *   GET    sessions?studentId=       portal:access  PortalAdminSessionDto[]: live sessions of the student's phones
 *   DELETE sessions                  portal:manage  204: every portal session of the center (every identity's
 *                                                   token_version + 1, every family revoked)
 *   DELETE sessions/:identityId      portal:access  204: one identity's sessions (token_version + 1)
 */
import { Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { Can, PortalStaff } from '../../auth/decorators.js';
import { portalNotImplemented } from '../not-implemented.js';

@PortalStaff()
@Controller('api/portal-admin')
export class PortalLinksAdminController {
  @Can('portal:access')
  @Post('links')
  @HttpCode(200)
  createLink(): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Get('sessions')
  sessions(): never {
    throw portalNotImplemented();
  }

  @Can('portal:manage')
  @Delete('sessions')
  @HttpCode(204)
  endAll(): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Delete('sessions/:identityId')
  @HttpCode(204)
  endIdentity(@Param('identityId', ParseIntPipe) _identityId: number): never {
    throw portalNotImplemented();
  }
}
