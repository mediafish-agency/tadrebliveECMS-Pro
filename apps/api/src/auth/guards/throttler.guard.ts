/**
 * Rate limits keyed by host + client address (global 300/min; login 10/min and refresh 120/min via @Throttle). The
 * address is limitAddress()'s (O2, p9-fix): an IPv4 address as it is, an IPv6 one by its /64 — a client rotating its
 * addresses inside its /64 is one client for every in-memory first line too (the portal's code sign-in 20/min and PIN
 * change 10/min among them), as for the limits counted in the database (portal/auth/limits.ts).
 */
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { limitAddress } from '../../commerce/common/keys.js';
import { normalizeHost } from '../../core/tenancy/host.js';

@Injectable()
export class EcmsThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const host = normalizeHost(typeof req.hostname === 'string' ? req.hostname : '') ?? '-';
    const ip = (typeof req.ip === 'string' ? limitAddress(req.ip) : null) ?? '-';
    return `${host}|${ip}`;
  }
}
