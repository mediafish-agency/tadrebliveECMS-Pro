/**
 * «الصورة الشخصية» and the staff's own name (@ecms/shared people.ts; avatar.service.ts has the rules). Center hosts only
 * (no @AnyHost: the platform host answers 404); never a kiosk account (403 — a tablet at the door has no profile).
 *
 * The signed-in user's own (MyProfileController; no @Can — every staff user edits their own name and photo):
 *   GET    /api/me/profile   MyProfile
 *   PATCH  /api/me/profile   MyProfilePatch → MyProfile — open in read_only (@AllowReadOnly); 30 a minute
 *   PUT    /api/me/avatar    multipart `v256` + `v64` (AVATAR_LIMITS: 100 KB each, two files, no other field) → MyProfile;
 *                            413 avatar_too_large; 10 a minute; NOT open in read_only (402): no new storage while the
 *                            subscription is unpaid
 *   DELETE /api/me/avatar    MyProfile — open in read_only: taking a photo down must always be possible
 * Another user's, by an admin «الملف الشخصي» (UserAvatarController, @Can('user:update'); renames stay the engine's
 * PATCH /api/m/user/:id; an owner's photo: owners only, 403 owner_only):
 *   GET    /api/users/:id/avatar           MyProfile
 *   PUT    /api/users/:id/avatar           as above (an admin's photo clears the portal consent)
 *   DELETE /api/users/:id/avatar           open in read_only
 *   PUT    /api/users/:id/avatar/consent   UserAvatarConsentRequest «بموافقة المدرس» — open in read_only
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, ForbiddenException, Get, Param, ParseIntPipe, Patch,
  PayloadTooLargeException, Put, UploadedFiles, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import { AVATAR_LIMITS, PEOPLE_ERRORS, avatarField, isKioskOnly, type MyProfile } from '@ecms/shared';
import { AllowReadOnly, Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { assertCan, ctx, currentUser } from '../../core/tenancy/tenant-context.js';
import { AvatarService, type AvatarParts } from './avatar.service.js';
import { type MyProfilePatchBody, MyProfilePatchSchema, type UserAvatarConsentBody, UserAvatarConsentSchema } from './users.schemas.js';

const UPDATE = 'user:update';

/** Multer's limits: a part over 100 KB is 413 avatar_too_large; an unexpected field / too many parts 422 avatar_invalid. */
@Catch(PayloadTooLargeException, BadRequestException)
class AvatarUploadFilter implements ExceptionFilter {
  catch(e: PayloadTooLargeException | BadRequestException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = e.getResponse();
    // our own 400s keep their body
    if (e instanceof BadRequestException && typeof body === 'object' && body && 'code' in body) {
      res.status(400).json(body);
      return;
    }
    const code = e instanceof PayloadTooLargeException ? 'avatar_too_large' : 'avatar_invalid';
    const err = PEOPLE_ERRORS[code];
    res.status(err.status).json({ statusCode: err.status, code, message: err.message, details: code === 'avatar_too_large' ? { maxBytes: AVATAR_LIMITS.maxBytes } : { reason: 'multipart' } });
  }
}

/** The two parts, in memory: 100 KB each, exactly two files, no text field. */
const AvatarUpload = () => UseInterceptors(FileFieldsInterceptor(AVATAR_LIMITS.px.map((px) => ({ name: avatarField(px), maxCount: 1 })), {
  storage: multer.memoryStorage(),
  limits: { fileSize: AVATAR_LIMITS.maxBytes, files: AVATAR_LIMITS.px.length, fields: 0, parts: AVATAR_LIMITS.px.length },
}));

/** A kiosk account (a paired tablet's token, or a kiosk-only user) has no profile of its own (devices.controller.ts' rule). */
function notKiosk(): void {
  if (ctx().device?.mode === 'kiosk' || isKioskOnly(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { kioskOnly: true } });
}

@Controller('api/me')
export class MyProfileController {
  constructor(private readonly avatars: AvatarService) {}

  @Get('profile')
  get(): Promise<MyProfile> {
    notKiosk();
    return this.avatars.profile(currentUser().id);
  }

  @Patch('profile')
  @AllowReadOnly()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async patch(@Body(new ZodPipe(MyProfilePatchSchema)) body: MyProfilePatchBody): Promise<MyProfile> {
    notKiosk();
    const me = currentUser().id;
    if (body.name !== undefined) await this.avatars.renameSelf(body.name);
    if (body.portalPhotoConsent !== undefined) return this.avatars.setConsent(me, body.portalPhotoConsent, 'self');
    return this.avatars.profile(me);
  }

  @Put('avatar')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseFilters(AvatarUploadFilter)
  @AvatarUpload()
  upload(@UploadedFiles() files: AvatarParts | undefined): Promise<MyProfile> {
    notKiosk();
    return this.avatars.setAvatar(currentUser().id, files ?? {}, 'self');
  }

  @Delete('avatar')
  @AllowReadOnly()
  remove(): Promise<MyProfile> {
    notKiosk();
    return this.avatars.removeAvatar(currentUser().id, 'self');
  }
}

@Controller('api/users/:id/avatar')
@Can(UPDATE)
export class UserAvatarController {
  constructor(private readonly avatars: AvatarService) {}

  @Get()
  get(@Param('id', ParseIntPipe) id: number): Promise<MyProfile> {
    assertCan(UPDATE);
    return this.avatars.profile(id);
  }

  @Put()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseFilters(AvatarUploadFilter)
  @AvatarUpload()
  upload(@Param('id', ParseIntPipe) id: number, @UploadedFiles() files: AvatarParts | undefined): Promise<MyProfile> {
    assertCan(UPDATE);
    return this.avatars.setAvatar(id, files ?? {}, 'admin');
  }

  @Delete()
  @AllowReadOnly()
  remove(@Param('id', ParseIntPipe) id: number): Promise<MyProfile> {
    assertCan(UPDATE);
    return this.avatars.removeAvatar(id, 'admin');
  }

  @Put('consent')
  @AllowReadOnly()
  consent(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(UserAvatarConsentSchema)) body: UserAvatarConsentBody): Promise<MyProfile> {
    assertCan(UPDATE);
    return this.avatars.setConsent(id, body.consent, 'admin');
  }
}
