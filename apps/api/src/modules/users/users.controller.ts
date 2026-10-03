import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { assertCan } from '../../core/tenancy/tenant-context.js';
import {
  type CreateUserBody, CreateUserSchema, type CreateUserResponse, type SetPasswordBody, SetPasswordSchema, type SetPasswordResponse,
  type SetRolesBody, SetRolesSchema, type UserRolesResponse,
} from './users.schemas.js';
import { UsersService } from './users.service.js';

const MANAGE = 'users:manage';

/** User administration on center hosts. Listing/editing basic fields goes through the generic engine (/api/m/user). */
@Controller('api/users')
@Can(MANAGE)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post()
  create(@Body(new ZodPipe(CreateUserSchema)) body: CreateUserBody): Promise<CreateUserResponse> {
    assertCan(MANAGE);
    return this.users.create(body);
  }

  @Get(':id/roles')
  roles(@Param('id', ParseIntPipe) id: number): Promise<UserRolesResponse> {
    assertCan(MANAGE);
    return this.users.getRoles(id);
  }

  @Put(':id/roles')
  setRoles(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(SetRolesSchema)) body: SetRolesBody): Promise<UserRolesResponse> {
    assertCan(MANAGE);
    return this.users.setRoles(id, body.roleIds);
  }

  @Post(':id/password')
  @HttpCode(200)
  setPassword(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(SetPasswordSchema)) body: SetPasswordBody): Promise<SetPasswordResponse> {
    assertCan(MANAGE);
    return this.users.setPassword(id, body.password);
  }
}
