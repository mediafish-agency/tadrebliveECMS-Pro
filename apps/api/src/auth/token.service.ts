/**
 * Access tokens: HS256 JWT, 15 min, claims {sub, aud: 'platform' | 't:<tenantId>', ver: token_version}.
 * Phase 8 (P8-A1): the «ECMS Pro» app's staff tokens (kiosk included) carry the audience `m:t:<tenantId>` and two more
 * claims — `fam` (the refresh family) and `dev` (the device's PUBLIC id, staff_devices.public_id): JwtAuthGuard checks
 * that device and family live on every call (@ecms/shared mobileAudience, MobileAccessClaims).
 */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { mobileAudience } from '@ecms/shared';

export const ACCESS_TTL_SEC = 15 * 60;

export interface AccessClaims {
  userId: number;
  tokenVersion: number;
  /** the audience the token was issued for (one of those asked for) */
  aud: string;
  /** an app token's refresh family (`m:*` audiences only) */
  fam?: string;
  /** an app token's device public id (`m:*` audiences only) */
  dev?: string;
}

interface RawClaims {
  sub?: unknown;
  ver?: unknown;
  aud?: unknown;
  fam?: unknown;
  dev?: unknown;
}

const isAppAudience = (aud: string): boolean => aud.startsWith('m:');
const FAMILY_RE = /^[0-9a-f-]{36}(?:\.v\d{1,10})?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService) {}

  signAccess(userId: number, tokenVersion: number, audience: string): Promise<string> {
    return this.jwt.signAsync({ ver: tokenVersion }, { subject: String(userId), audience, expiresIn: ACCESS_TTL_SEC, algorithm: 'HS256' });
  }

  /** An app staff token (`m:t:<tenantId>`): `fam` = the refresh family, `dev` = the device's public id. */
  signMobileAccess(userId: number, tokenVersion: number, tenantId: number, familyId: string, devicePublicId: string): Promise<string> {
    return this.jwt.signAsync({ ver: tokenVersion, fam: familyId, dev: devicePublicId }, {
      subject: String(userId), audience: mobileAudience('staff', tenantId), expiresIn: ACCESS_TTL_SEC, algorithm: 'HS256',
    });
  }

  /**
   * Verifies signature, expiry and audience (a token for center A never works on center B's host). `audience` may list
   * several (a center host takes `t:<id>` and `m:t:<id>`); the answer names the one the token carries. An app audience
   * (`m:*`) needs its `fam` and `dev` claims, else token_invalid.
   */
  async verifyAccess(token: string, audience: string | readonly string[]): Promise<AccessClaims> {
    const allowed = typeof audience === 'string' ? [audience] : [...audience];
    const [first, ...rest] = allowed;
    if (first === undefined) throw new UnauthorizedException({ code: 'token_invalid' });
    let raw: RawClaims;
    try {
      raw = await this.jwt.verifyAsync<RawClaims & object>(token, { audience: [first, ...rest], algorithms: ['HS256'] });
    } catch (e) {
      const expired = (e as { name?: string }).name === 'TokenExpiredError';
      throw new UnauthorizedException({ code: expired ? 'token_expired' : 'token_invalid' });
    }
    const userId = Number(raw.sub);
    if (!Number.isInteger(userId) || typeof raw.ver !== 'number') throw new UnauthorizedException({ code: 'token_invalid' });
    // the audience the token names (jsonwebtoken accepted it: a string or an array holding one of ours)
    const auds = (Array.isArray(raw.aud) ? raw.aud : [raw.aud]).filter((a): a is string => typeof a === 'string');
    const aud = auds.find((a) => allowed.includes(a));
    if (!aud) throw new UnauthorizedException({ code: 'token_invalid' });
    if (!isAppAudience(aud)) return { userId, tokenVersion: raw.ver, aud };
    if (typeof raw.fam !== 'string' || !FAMILY_RE.test(raw.fam) || typeof raw.dev !== 'string' || !UUID_RE.test(raw.dev)) {
      throw new UnauthorizedException({ code: 'token_invalid' });
    }
    return { userId, tokenVersion: raw.ver, aud, fam: raw.fam, dev: raw.dev };
  }

  /** Expiry (ms since epoch) of an access token that was already verified (e.g. by the guard); null when absent. */
  expiresAt(token: string): number | null {
    const raw = this.jwt.decode<{ exp?: unknown } | null>(token);
    return raw && typeof raw.exp === 'number' ? raw.exp * 1000 : null;
  }
}
