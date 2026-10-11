/**
 * Portal access tokens (p4-0, the lead's; A6 signs them at verify / link / refresh, PortalAuthGuard verifies them):
 * HS256 JWT, 15 minutes (PORTAL_LIMITS.accessTtlSec), claims `{sub: identityId, aud: 'p:<tenantId>', ver: token_version,
 * fam: refresh family}`. The audience is the whole separation: staff tokens are `t:<tenantId>` and the console's
 * `platform`, so JwtAuthGuard never accepts a portal token and PortalAuthGuard never a staff one (same signing key).
 */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PORTAL_LIMITS, portalAudience } from '@ecms/shared';

export interface PortalClaims {
  identityId: number;
  tokenVersion: number;
  familyId: string;
}

interface RawClaims {
  sub?: unknown;
  ver?: unknown;
  fam?: unknown;
}

@Injectable()
export class PortalTokens {
  constructor(private readonly jwt: JwtService) {}

  sign(tenantId: number, c: PortalClaims): Promise<string> {
    return this.jwt.signAsync({ ver: c.tokenVersion, fam: c.familyId }, {
      subject: String(c.identityId), audience: portalAudience(tenantId), expiresIn: PORTAL_LIMITS.accessTtlSec, algorithm: 'HS256',
    });
  }

  /** Signature, expiry and audience `p:<tenantId>` (a token of center A never works on center B, nor any staff token). */
  async verify(token: string, tenantId: number): Promise<PortalClaims> {
    let raw: RawClaims;
    try {
      raw = await this.jwt.verifyAsync<RawClaims & object>(token, { audience: portalAudience(tenantId), algorithms: ['HS256'] });
    } catch (e) {
      const expired = (e as { name?: string }).name === 'TokenExpiredError';
      throw new UnauthorizedException({ code: expired ? 'token_expired' : 'token_invalid' });
    }
    const identityId = Number(raw.sub);
    if (!Number.isInteger(identityId) || identityId <= 0 || typeof raw.ver !== 'number' || typeof raw.fam !== 'string' || !raw.fam) {
      throw new UnauthorizedException({ code: 'token_invalid' });
    }
    return { identityId, tokenVersion: raw.ver, familyId: raw.fam };
  }
}
