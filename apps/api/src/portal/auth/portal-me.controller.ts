/**
 * The signed-in phone's own routes (A6; p4-0 fixed the paths, methods and gates). @PortalApi({notice: false}) — a portal
 * session (ctx().portal, currentPortal()) — callable BEFORE the privacy notice is accepted: the SPA shows the notice,
 * then posts it.
 *   GET    me             → PortalMe (the phone masked, its language, the notice required / accepted, how many students)
 *   POST   me/notice      PortalNoticeAcceptRequest → PortalMe; 409 portal_notice_outdated unless version =
 *                         PORTAL_PRIVACY_NOTICE.version (a page opened before a new notice was published)
 *   GET    sessions       → PortalSessionDto[] «الأجهزة» (one per live refresh family, newest first; current = the token's)
 *   DELETE sessions       → 204 «تسجيل الخروج من الأجهزة الأخرى»: every family but this one revoked (their refresh
 *                         stops now, and PortalAuthGuard refuses their access tokens at once: 401 token_revoked)
 *   DELETE sessions/:id   → 204: one device of THIS identity (any live session id of the family); 404 not_found otherwise
 */
import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post } from '@nestjs/common';
import { PORTAL_PRIVACY_NOTICE, PortalNoticeAcceptSchema, type PortalMe, type PortalSessionDto } from '@ecms/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import { PortalApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { portalSessions } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { currentPortal } from '../contracts.js';
import { portalError } from '../portal-http.js';
import { acceptPrivacyNotice, loadIdentity, portalMe } from './identities.js';
import { liveFamilies, lockIdentitySessions, revokeFamilies, sessionDtos } from './sessions.js';

/** The family still has a live row of this identity. */
async function familyLive(conn: TenantConn, identityId: number, familyId: string, now: Date): Promise<boolean> {
  const r = await conn.select({ id: portalSessions.id }).from(portalSessions)
    .where(and(eq(portalSessions.familyId, familyId), eq(portalSessions.identityId, identityId), isNull(portalSessions.revokedAt), gt(portalSessions.expiresAt, now)))
    .limit(1);
  return r.length > 0;
}

/** The notice posted is not the current one: 409 PORTAL_ERRORS.portal_notice_outdated, details {current}. */
const noticeOutdated = () => portalError('portal_notice_outdated', { current: PORTAL_PRIVACY_NOTICE.version });

@PortalApi({ notice: false })
@Controller('api/portal')
export class PortalMeController {
  @Get('me')
  async me(): Promise<PortalMe> {
    const p = currentPortal();
    const identity = await loadIdentity(tdb(), p.identityId);
    return portalMe({ phoneE164: p.phoneE164, lang: identity?.lang ?? null, acceptedNoticeVersion: p.acceptedNoticeVersion }, p.studentIds.length);
  }

  @Post('me/notice')
  @HttpCode(200)
  async acceptNotice(@Body(new ZodPipe(PortalNoticeAcceptSchema)) body: z.infer<typeof PortalNoticeAcceptSchema>): Promise<PortalMe> {
    const p = currentPortal();
    if (body.version !== PORTAL_PRIVACY_NOTICE.version) throw noticeOutdated();
    const conn = tdb();
    await acceptPrivacyNotice(conn, p.identityId, body.version, new Date());
    const identity = await loadIdentity(conn, p.identityId);
    return portalMe({ phoneE164: p.phoneE164, lang: identity?.lang ?? null, acceptedNoticeVersion: body.version }, p.studentIds.length);
  }

  @Get('sessions')
  sessions(): Promise<PortalSessionDto[]> {
    const p = currentPortal();
    return sessionDtos(tdb(), p.identityId, p.familyId, new Date());
  }

  /** After any refresh of this identity in flight (the identity's session lock): its successor ends too (Q7). */
  @Delete('sessions')
  @HttpCode(204)
  async endOthers(): Promise<void> {
    const p = currentPortal();
    const now = new Date();
    await runInTx(async (tx) => {
      await lockIdentitySessions(tx, p.identityId);
      const others = (await liveFamilies(tx, p.identityId, now)).filter((f) => f.familyId !== p.familyId).map((f) => f.familyId);
      await revokeFamilies(tx, p.identityId, others, now);
    });
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async endOne(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const p = currentPortal();
    const now = new Date();
    await runInTx(async (tx) => {
      await lockIdentitySessions(tx, p.identityId);
      // any row of the family, live or just rotated: a refresh that committed while we waited moved it to a successor
      const [s] = await tx.select({ familyId: portalSessions.familyId }).from(portalSessions)
        .where(and(eq(portalSessions.id, id), eq(portalSessions.identityId, p.identityId), gt(portalSessions.expiresAt, now)))
        .limit(1);
      if (!s || !(await familyLive(tx, p.identityId, s.familyId, now))) throw new NotFoundException({ code: 'not_found' });
      await revokeFamilies(tx, p.identityId, [s.familyId], now);
    });
  }
}
