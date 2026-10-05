/** Access tokens: HS256 JWT, 15 min, claims {sub, aud: 'platform' | 't:<tenantId>', ver: token_version}. */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

export const ACCESS_TTL_SEC = 15 * 60;

export interface AccessClaims {
  userId: number;
  tokenVersion: number;
}

interface RawClaims {
  sub?: unknown;
  ver?: unknown;
}

@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService) {}

  signAccess(userId: number, tokenVersion: number, audience: string): Promise<string> {
    return this.jwt.signAsync({ ver: tokenVersion }, { subject: String(userId), audience, expiresIn: ACCESS_TTL_SEC, algorithm: 'HS256' });
  }

  /** Verifies signature, expiry and audience (a token for center A never works on center B's host). */
  async verifyAccess(token: string, audience: string): Promise<AccessClaims> {
    let raw: RawClaims;
    try {
      raw = await this.jwt.verifyAsync<RawClaims & object>(token, { audience, algorithms: ['HS256'] });
    } catch (e) {
      const expired = (e as { name?: string }).name === 'TokenExpiredError';
      throw new UnauthorizedException({ code: expired ? 'token_expired' : 'token_invalid' });
    }
    const userId = Number(raw.sub);
    if (!Number.isInteger(userId) || typeof raw.ver !== 'number') throw new UnauthorizedException({ code: 'token_invalid' });
    return { userId, tokenVersion: raw.ver };
  }

  /** Expiry (ms since epoch) of an access token that was already verified (e.g. by the guard); null when absent. */
  expiresAt(token: string): number | null {
    const raw = this.jwt.decode<{ exp?: unknown } | null>(token);
    return raw && typeof raw.exp === 'number' ? raw.exp * 1000 : null;
  }
}
