/**
 * The two non-staff JWTs of the signup flow (docs/SAAS-DESIGN.md §5.4), HS256 with the `ecms:signup-jwt:v1` key —
 * never JWT_SECRET, so a staff guard (auth/guards/jwt-auth.guard.ts, audiences `platform` / `t:<id>`) can neither
 * verify their signature nor match their audience:
 *  - signup  aud `signup`, sub = the signup's public id, `ph` = the verified phone's hash, 30 minutes; issued by
 *            POST …/verify, kept in the wizard's memory only, required by …/complete and to read the handoff link;
 *  - handoff aud `handoff:t:<tenantId>`, a random `jti` (stored hashed in auth_handoffs), 120 s, single use;
 *            redeemed by POST /api/auth/handoff on the center host.
 */
import { createHash, randomBytes } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { HANDOFF_TTL_SEC, SIGNUP_LIMITS, SIGNUP_TOKEN_AUDIENCE, handoffAudience } from '@ecms/shared';
import { KEY_INFO, derivedKey } from '../common/keys.js';

let jwtService: JwtService | null = null;
function jwt(): JwtService {
  jwtService ??= new JwtService({
    secret: derivedKey(KEY_INFO.signupJwt).toString('base64'),
    signOptions: { algorithm: 'HS256' },
    verifyOptions: { algorithms: ['HS256'] },
  });
  return jwtService;
}

/** Tests only (after the commerce keys changed). */
export function resetSignupJwtForTests(): void {
  jwtService = null;
}

export interface SignupClaims {
  signupId: string;
  phoneHash: string;
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export function signSignupToken(signupId: string, phoneHash: string): Promise<string> {
  return jwt().signAsync({ ph: phoneHash }, { subject: signupId, audience: SIGNUP_TOKEN_AUDIENCE, expiresIn: SIGNUP_LIMITS.tokenTtlMinutes * 60 });
}

/** The claims of a valid signup token, or null (bad signature, expired, other audience). */
export async function verifySignupToken(token: string | null | undefined): Promise<SignupClaims | null> {
  if (!token) return null;
  try {
    const raw = await jwt().verifyAsync<{ sub?: unknown; ph?: unknown }>(token, { audience: SIGNUP_TOKEN_AUDIENCE });
    if (typeof raw.sub !== 'string' || typeof raw.ph !== 'string') return null;
    return { signupId: raw.sub, phoneHash: raw.ph };
  } catch {
    return null;
  }
}

/** A new handoff token for a center and its jti (the caller stores sha256(jti)). */
export async function signHandoffToken(tenantId: number): Promise<{ token: string; jti: string }> {
  const jti = randomBytes(24).toString('base64url');
  const token = await jwt().signAsync({}, { audience: handoffAudience(tenantId), jwtid: jti, expiresIn: HANDOFF_TTL_SEC });
  return { token, jti };
}

/** The jti of a valid handoff token for THIS center, or null. */
export async function verifyHandoffToken(token: string, tenantId: number): Promise<string | null> {
  try {
    const raw = await jwt().verifyAsync<{ jti?: unknown }>(token, { audience: handoffAudience(tenantId) });
    return typeof raw.jti === 'string' && raw.jti.length >= 16 ? raw.jti : null;
  } catch {
    return null;
  }
}
