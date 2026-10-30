/**
 * «أجهزة الكمبيوتر» (D1; pcs.service.ts). DESKTOP_PATHS in @ecms/shared desktop.ts; center hosts only.
 *   - /api/pcs*: the center settings' section: `pc:manage`, never a teacher-limited user. Revoking stays open in `read_only`
 *     (a center whose subscription lapsed can still take a PC back); the other writes follow the access mode.
 *   - /api/desktop/pc/*: the app's, sent from Rust: @Public, no cookie and no staff token. Limits per address.
 */
import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  PC_LIMITS, PC_TOKEN_RE, PcApprovalCreateSchema, PcHeartbeatSchema, PcRedeemSchema, PcUpdateSchema, canManagePcs, type PcApprovalCreateRequest,
  type PcApprovalCreateResponse, type PcDeviceDto, type PcHeartbeatRequest, type PcHeartbeatResponse, type PcListResponse, type PcRedeemResponse,
  type PcUpdateRequest,
} from '@ecms/shared';
import type { z } from 'zod';
import { AllowReadOnly, Can, Public } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { cancelPcApproval, createPcApproval, listPcs, pcHeartbeat, redeemPcCode, revokePc, updatePc } from './pcs.service.js';

const MIN = 60_000;
const REDEEM_LIMIT = { default: { limit: PC_LIMITS.redeemPerMin, ttl: MIN } };
const HEARTBEAT_LIMIT = { default: { limit: PC_LIMITS.heartbeatPerMin, ttl: MIN } };

function guard(): void {
  // @Can lets `*` and any role through; a teacher never manages PCs, whatever their roles grant
  if (!canManagePcs(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'pc:manage' } });
}

@Controller('api/pcs')
export class PcsController {
  @Can('pc:manage')
  @Get()
  async list(): Promise<PcListResponse> {
    guard();
    return listPcs();
  }

  @Can('pc:manage')
  @Post('approvals')
  async createApproval(@Body(new ZodPipe(PcApprovalCreateSchema)) body: PcApprovalCreateRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PcApprovalCreateResponse> {
    guard();
    res.setHeader('Cache-Control', 'no-store');
    return createPcApproval(body, req.ip ?? null);
  }

  @Can('pc:manage')
  @Delete('approvals/:id')
  @HttpCode(204)
  async cancelApproval(@Param('id', ParseIntPipe) id: number, @Req() req: Request): Promise<void> {
    guard();
    await cancelPcApproval(id, req.ip ?? null);
  }

  @Can('pc:manage')
  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(PcUpdateSchema)) body: PcUpdateRequest, @Req() req: Request): Promise<PcDeviceDto> {
    guard();
    return updatePc(id, body, req.ip ?? null);
  }

  @Can('pc:manage')
  @AllowReadOnly()
  @Post(':id/revoke')
  @HttpCode(200)
  async revoke(@Param('id', ParseIntPipe) id: number, @Req() req: Request): Promise<PcDeviceDto> {
    guard();
    return revokePc(id, req.ip ?? null);
  }
}

/** `Authorization: Bearer pcd_…` → the token; null for anything else (the service answers 401 pc_revoked). */
export function bearerPcToken(header: string | undefined): string | null {
  const m = /^Bearer (\S+)$/.exec(header ?? '');
  return m && PC_TOKEN_RE.test(m[1]!) ? m[1]! : null;
}

@Controller('api/desktop/pc')
export class PcAppController {
  @Public()
  @Throttle(REDEEM_LIMIT)
  @Post('redeem')
  @HttpCode(200)
  async redeem(@Body(new ZodPipe(PcRedeemSchema)) body: z.output<typeof PcRedeemSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PcRedeemResponse> {
    res.setHeader('Cache-Control', 'no-store');
    return redeemPcCode(body.code, body.appVersion, req.ip ?? null);
  }

  @Public()
  @Throttle(HEARTBEAT_LIMIT)
  @Post('heartbeat')
  @HttpCode(200)
  async heartbeat(@Headers('authorization') authorization: string | undefined, @Body(new ZodPipe(PcHeartbeatSchema)) body: PcHeartbeatRequest, @Res({ passthrough: true }) res: Response): Promise<PcHeartbeatResponse> {
    res.setHeader('Cache-Control', 'no-store');
    return pcHeartbeat(bearerPcToken(authorization), body.appVersion);
  }
}
