/**
 * The transcoding worker's gate — P2 (docs/PHASE9-LMS-PLAN.md §4.6; p9-0, the lead's; global, in AuthModule after
 * LearningGateGuard). INERT in P1: no route carries @WorkerApi(). On a @WorkerApi() route (always @PlatformApi() +
 * @Public()):
 *   - LEARN_WORKER_TOKEN_SHA256 unset → 401 worker_unauthorized (no worker is installed: nothing answers);
 *   - LEARN_WORKER_ALLOWED_IPS set and the client address not in it → 401 worker_unauthorized;
 *   - `Authorization: Bearer <token>` whose sha256 is one of LEARN_WORKER_TOKEN_SHA256 (constant-time compare), else 401;
 *   - `X-ECMS-Worker: <workerId>/<semver>` whose major is WORKER_PROTOCOL, else 426 worker_protocol.
 * The token grants the worker routes only; L-V1 checks each job's lease token.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WORKER_HEADER, WORKER_HEADER_RE, WORKER_PROTOCOL } from '@ecms/shared';
import type { Request } from 'express';
import { WORKER_GATE } from '../auth/decorators.js';
import { bearerToken } from '../auth/guards/jwt-auth.guard.js';
import { env } from '../config/env.js';
import { ctx } from '../core/tenancy/tenant-context.js';
import { workerError } from './learning-http.js';

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Is `token` one of the configured sha256 digests (constant time per digest)? */
export function workerTokenMatches(token: string, digestsCsv: string | undefined): boolean {
  const mine = createHash('sha256').update(token, 'utf8').digest();
  return list(digestsCsv).some((hex) => {
    const want = Buffer.from(hex, 'hex');
    return want.length === mine.length && timingSafeEqual(want, mine);
  });
}

@Injectable()
export class WorkerAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    if (!this.reflector.getAllAndOverride<boolean | undefined>(WORKER_GATE, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const e = env();
    if (!list(e.LEARN_WORKER_TOKEN_SHA256).length) throw workerError('worker_unauthorized');
    const allowed = list(e.LEARN_WORKER_ALLOWED_IPS);
    const ip = ctx().ip ?? req.ip ?? '';
    if (allowed.length && !allowed.includes(ip.replace(/^::ffff:/, ''))) throw workerError('worker_unauthorized');
    const token = bearerToken(req);
    if (!token || !workerTokenMatches(token, e.LEARN_WORKER_TOKEN_SHA256)) throw workerError('worker_unauthorized');
    const m = WORKER_HEADER_RE.exec(String(req.headers[WORKER_HEADER] ?? ''));
    if (!m || Number(m[2]) !== WORKER_PROTOCOL) throw workerError('worker_protocol', { protocol: WORKER_PROTOCOL });
    return true;
  }
}
