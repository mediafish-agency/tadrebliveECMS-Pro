import { Module } from '@nestjs/common';
import { MyProfileController, UserAvatarController } from './avatar.controller.js';
import { AvatarService } from './avatar.service.js';
import { UsersController } from './users.controller.js';
import { UsersHooks } from './users.hooks.js';
import { UsersService } from './users.service.js';

/**
 * OWNER: A3. POST /api/users, roles and password endpoints (users:manage) + user/role engine hooks; «الصورة الشخصية»
 * (avatar.controller.ts): the user's own name and photo (/api/me/*) and an admin's «الملف الشخصي» (/api/users/:id/avatar).
 */
@Module({
  controllers: [UsersController, MyProfileController, UserAvatarController],
  providers: [UsersService, UsersHooks, AvatarService],
  exports: [UsersService],
})
export class UsersModule {}
