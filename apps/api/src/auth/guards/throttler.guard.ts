/** Rate limits keyed by host + client ip (global 300/min; login 10/min and refresh 120/min via @Throttle). */
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { normalizeHost } from '../../core/tenancy/host.js';

@Injectable()
export class EcmsThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const host = normalizeHost(typeof req.hostname === 'string' ? req.hostname : '') ?? '-';
    const ip = typeof req.ip === 'string' ? req.ip : '-';
    return `${host}|${ip}`;
  }
}
