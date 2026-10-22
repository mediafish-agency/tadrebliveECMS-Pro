/**
 * Portal access tokens (p4-0, the lead's; A6 signs them at verify / link / refresh, PortalAuthGuard verifies them):
 * HS256 JWT, 15 minutes (PORTAL_LIMITS.accessTtlSec), claims `{sub: identityId, aud: 'p:<tenantId>', ver: token_version,
 * fam: refresh family}`. The audience is the whole separation: staff tokens are `t:<tenantId>` and the console's
 * `platform`, so JwtAuthGuard never accepts a portal token and PortalAuthGuard never a staff one (same signing key).
 * Phase 8 (P8-A2): the «ECMS Pro» app's portal tokens carry the audience `m:p:<tenantId>` and `dev` (the device's PUBLIC
 * id, portal_devices.public_id) beside `fam`; PortalAuthGuard checks that device live with the family (one round trip).
 */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PORTAL_LIMITS, mobileAudience, portalAudience } from '@ecms/shared';

export interface PortalClaims {
  identityId: number;
  tokenVersion: number;
  familyId: string;
  /** Phase 8: the app's device public id — present only on an `m:p:` token */
  devicePublicId?: string;
}

interface RawClaims {
  sub?: unknown;
  ver?: unknown;
  fam?: unknown;
  dev?: unknown;
  aud?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class PortalTokens {
  constructor(private readonly jwt: JwtService) {}

  sign(tenantId: number, c: PortalClaims): Promise<string> {
    if (c.devicePublicId) {
      return this.jwt.signAsync({ ver: c.tokenVersion, fam: c.familyId, dev: c.devicePublicId }, {
        subject: String(c.identityId), audience: mobileAudience('portal', tenantId), expiresIn: PORTAL_LIMITS.accessTtlSec, algorithm: 'HS256',
      });
    }
    return this.jwt.signAsync({ ver: c.tokenVersion, fam: c.familyId }, {
      subject: String(c.identityId), audience: portalAudience(tenantId), expiresIn: PORTAL_LIMITS.accessTtlSec, algorithm: 'HS256',
    });
  }

  /**
   * Signature, expiry and audience `p:<tenantId>` — or the app's `m:p:<tenantId>` (Phase 8), whose `dev` must be a public
   * id (then `devicePublicId` is set). A token of center A never works on center B, nor any staff token.
   */
  async verify(token: string, tenantId: number): Promise<PortalClaims> {
    const web = portalAudience(tenantId);
    const app = mobileAudience('portal', tenantId);
    let raw: RawClaims;
    try {
      raw = await this.jwt.verifyAsync<RawClaims & object>(token, { audience: [web, app], algorithms: ['HS256'] });
    } catch (e) {
      const expired = (e as { name?: string }).name === 'TokenExpiredError';
      throw new UnauthorizedException({ code: expired ? 'token_expired' : 'token_invalid' });
    }
    const identityId = Number(raw.sub);
    if (!Number.isInteger(identityId) || identityId <= 0 || typeof raw.ver !== 'number' || typeof raw.fam !== 'string' || !raw.fam) {
      throw new UnauthorizedException({ code: 'token_invalid' });
    }
    const auds = (Array.isArray(raw.aud) ? raw.aud : [raw.aud]).filter((a): a is string => typeof a === 'string');
    if (auds.includes(web)) return { identityId, tokenVersion: raw.ver, familyId: raw.fam };
    if (typeof raw.dev !== 'string' || !UUID_RE.test(raw.dev)) throw new UnauthorizedException({ code: 'token_invalid' });
    return { identityId, tokenVersion: raw.ver, familyId: raw.fam, devicePublicId: raw.dev };
  }
}
