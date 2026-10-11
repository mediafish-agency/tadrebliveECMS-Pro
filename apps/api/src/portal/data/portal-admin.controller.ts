/**
 * Staff management of the portal (A7 fills the bodies; p4-0 fixed the paths, methods, gates and permissions; W7 builds
 * the screens). @PortalStaff(): 404 portal_disabled unless the platform made the portal available to the center.
 *   GET    settings                portal:access  PortalSettingsDto
 *   PUT    settings                portal:manage  PortalSettingsWrite → PortalSettingsDto (enabled: true → 409
 *                                                 portal_processor_notice_required unless the current notice is
 *                                                 accepted; a change of `enabled` queues the center's site refresh)
 *   POST   settings/accept-notice  portal:manage  PortalAcceptNoticeRequest → PortalSettingsDto (the center OWNER only:
 *                                                 403 portal_owner_only; version = PORTAL_PROCESSOR_NOTICE.version)
 *   GET    students/:id            portal:access  PortalStudentAccessDto: the student page's «البوابة» panel
 *   POST   contacts                portal:access  PortalContactCreate → PortalContactDto
 *   DELETE contacts/:id            portal:access  204
 *   POST   blocks                  portal:access  PortalBlockCreate → PortalBlockDto
 *   DELETE blocks/:id              portal:access  204
 * Teacher-limited users never pass (canManagePortal / canManagePortalAccess in the bodies).
 */
import { Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { Can, PortalStaff } from '../../auth/decorators.js';
import { portalNotImplemented } from '../not-implemented.js';

@PortalStaff()
@Controller('api/portal-admin')
export class PortalAdminController {
  @Can('portal:access')
  @Get('settings')
  settings(): never {
    throw portalNotImplemented();
  }

  @Can('portal:manage')
  @Put('settings')
  saveSettings(): never {
    throw portalNotImplemented();
  }

  @Can('portal:manage')
  @Post('settings/accept-notice')
  @HttpCode(200)
  acceptNotice(): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Get('students/:id')
  student(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Post('contacts')
  @HttpCode(200)
  addContact(): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Delete('contacts/:id')
  @HttpCode(204)
  removeContact(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Post('blocks')
  @HttpCode(200)
  block(): never {
    throw portalNotImplemented();
  }

  @Can('portal:access')
  @Delete('blocks/:id')
  @HttpCode(204)
  unblock(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }
}
