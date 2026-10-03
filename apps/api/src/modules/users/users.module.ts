import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersHooks } from './users.hooks.js';
import { UsersService } from './users.service.js';

/** OWNER: A3. POST /api/users, roles and password endpoints (users:manage) + user/role engine hooks. */
@Module({
  controllers: [UsersController],
  providers: [UsersService, UsersHooks],
  exports: [UsersService],
})
export class UsersModule {}
