/**
 * The signup → center handoff (docs/SAAS-DESIGN.md §5.4 step 5; 1b): POST API.saas.handoff on the CENTER host.
 * The wizard's «الدخول إلى مركزك» opens `https://<slug>.<base>/admin/login#handoff=<token>`; the login page reads the
 * fragment (never sent to a server log), removes it with history.replaceState and posts it here, with `X-ECMS: 1` and
 * its Origin. The token is redeemed only when ALL hold:
 *  - a valid handoff JWT for THIS center (aud `handoff:t:<id>`, the signup key, 120 s);
 *  - its jti (stored as sha256) is unused and unexpired — marking it used is one conditional UPDATE (single use);
 *  - the center was created by that signup (tenants.signup_id) within the last 10 minutes;
 *  - the login it names is the center's owner (`users.is_owner`), active.
 * Then the normal session is issued (refresh cookie + access token, exactly like a password sign-in). Anything else is
 * 401 handoff_invalid (the login page falls back to the phone + password form, the phone prefilled).
 */
import { Body, Controller, HttpCode, Injectable, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthResponse } from '@ecms/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { accountsFor } from '../../auth/accounts.js';
import { assertSameOriginApiCall, setRefreshCookie } from '../../auth/cookies.js';
import { Public } from '../../auth/decorators.js';
import { newFamilyId, RefreshTokens, type IssuedToken, type SessionMeta } from '../../auth/refresh-tokens.js';
import { ACCESS_TTL_SEC, TokenService } from '../../auth/token.service.js';
import { apiError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { authHandoffs, tenants } from '../../db/platform.schema.js';
import { platformAuditLog } from '../../platform/audit.js';
import { saasError } from '../common/messages.js';
import { HANDOFF_WINDOW_MS } from '../signup/signup.service.js';
import { sha256Hex, verifyHandoffToken } from '../signup/signup-tokens.js';

const HandoffSchema = z.object({ token: z.string().min(20).max(2000) });

@Injectable()
export class HandoffService {
  constructor(private readonly tokens: TokenService) {}

  async redeem(token: string, meta: SessionMeta, now: Date = new Date()): Promise<{ response: AuthResponse; refresh: IssuedToken }> {
    const t = currentTenant();
    const jti = await verifyHandoffToken(token, t.id);
    if (!jti) throw saasError('handoff_invalid');
    const used = await runInPlatformTx((tx) => tx.update(authHandoffs).set({ usedAt: now })
      .where(and(eq(authHandoffs.jtiHash, sha256Hex(jti)), eq(authHandoffs.tenantId, t.id), isNull(authHandoffs.usedAt), gt(authHandoffs.expiresAt, now)))
      .returning());
    const h = used[0];
    if (!h) throw saasError('handoff_invalid');
    const [center] = await ctx().platformDb.select({ signupId: tenants.signupId, createdAt: tenants.createdAt }).from(tenants).where(eq(tenants.id, t.id)).limit(1);
    if (!center || center.signupId === null || center.signupId !== h.signupId || now.getTime() - center.createdAt.getTime() > HANDOFF_WINDOW_MS) {
      throw saasError('handoff_invalid');
    }
    const accounts = accountsFor(ctx());
    const account = await accounts.findForLogin(h.userLogin);
    const user = account?.active ? await accounts.loadAuthUser(account.id) : null;
    if (!account || !user || !user.isOwner) throw saasError('handoff_invalid');
    await accounts.recordSuccess(account.id);
    const refresh = await new RefreshTokens(accounts.sessions()).issue(account.id, meta, newFamilyId(user.tokenVersion));
    const accessToken = await this.tokens.signAccess(user.id, user.tokenVersion, accounts.audience);
    ctx().user = user;
    await platformAuditLog('signup.handoff', t.id, { signupId: h.signupId });
    return { response: { accessToken, expiresIn: ACCESS_TTL_SEC, user: await accounts.sessionUser(user) }, refresh };
  }
}

/** Center host (the default route kind), no sign-in; X-ECMS + a same-host Origin are required. */
@Controller('api/auth')
export class HandoffController {
  constructor(private readonly handoff: HandoffService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('handoff')
  @HttpCode(200)
  async redeem(@Body(new ZodPipe(HandoffSchema)) b: z.infer<typeof HandoffSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    assertSameOriginApiCall(req);
    // stricter than refresh / logout: a browser always sends Origin with this POST
    if (!req.header('origin')) throw apiError(403, 'bad_origin');
    const r = await this.handoff.redeem(b.token, { ip: req.ip ?? null, userAgent: req.header('user-agent') ?? null });
    setRefreshCookie(res, r.refresh.token, r.refresh.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    return r.response;
  }
}
