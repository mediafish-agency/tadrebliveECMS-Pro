/**
 * The signed-in phone's own routes (A6 fills the bodies; p4-0 fixed the paths, methods and gates). @PortalApi() —
 * a portal session (ctx().portal, currentPortal()) — and callable BEFORE the privacy notice is accepted
 * ({notice: false}): the SPA shows the notice, then posts it.
 *   GET    me             → PortalMe
 *   POST   me/notice      PortalNoticeAcceptRequest → PortalMe (409 unless version = PORTAL_PRIVACY_NOTICE.version)
 *   GET    sessions       → PortalSessionDto[] «الأجهزة» (current = the token's family)
 *   DELETE sessions       → 204 «تسجيل الخروج من الأجهزة الأخرى»: every family but this one
 *   DELETE sessions/:id   → 204: one device of THIS identity (404 otherwise)
 */
import { Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { PortalApi } from '../../auth/decorators.js';
import { portalNotImplemented } from '../not-implemented.js';

@PortalApi({ notice: false })
@Controller('api/portal')
export class PortalMeController {
  @Get('me')
  me(): never {
    throw portalNotImplemented();
  }

  @Post('me/notice')
  @HttpCode(200)
  acceptNotice(): never {
    throw portalNotImplemented();
  }

  @Get('sessions')
  sessions(): never {
    throw portalNotImplemented();
  }

  @Delete('sessions')
  @HttpCode(204)
  endOthers(): never {
    throw portalNotImplemented();
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  endOne(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }
}
