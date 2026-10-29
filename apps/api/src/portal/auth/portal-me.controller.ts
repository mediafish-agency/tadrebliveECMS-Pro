/**
 * The signed-in phone's own routes (A6; p4-0 fixed the paths, methods and gates). @PortalApi({notice: false}) — a portal
 * session (ctx().portal, currentPortal()) — callable BEFORE the privacy notice is accepted: the SPA shows the notice,
 * then posts it.
 *   GET    me             → PortalMe (the phone masked, its language, the notice required / accepted, how many students)
 *   POST   me/notice      PortalNoticeAcceptRequest → PortalMe; 409 portal_notice_outdated unless version =
 *                         PORTAL_PRIVACY_NOTICE.version (a page opened before a new notice was published)
 *   PATCH  me/tours       TourStatePatch → TourState «الجولة الإرشادية»: THIS identity's tours only (portal_identities.tours,
 *                         bounded like UserSettings.tours: strict body, ≤ 300 ids, ids that are not tours dropped)
 *   GET    sessions       → PortalSessionDto[] «الأجهزة» (one per live refresh family, newest first; current = the token's)
 *   DELETE sessions       → 204 «تسجيل الخروج من الأجهزة الأخرى»: every family but this one revoked (their refresh
 *                         stops now, and PortalAuthGuard refuses their access tokens at once: 401 token_revoked)
 *   DELETE sessions/:id   → 204: one device of THIS identity (any live session id of the family); 404 not_found otherwise
 *   POST   me/pin         Phase 9 (L-A2) PortalPinChangeRequest → 204: a CODE identity changes its PIN («تغيير الرقم
 *                         السري»; after the privacy notice). 404 not_found for a phone identity (it has no PIN); 422
 *                         learn_pin_invalid for a wrong current PIN (counted like a failed sign-in of the code: 429
 *                         learn_code_locked past its limit); 422 learn_pin_weak unless 6–8 digits, not the code, not a run
 *                         or a repeat. The identity's OTHER devices are signed out (this one stays).
 * Phase 8 (P8-A2): «الأجهزة» marks the app's families (`app`: platform, version, push); ending a family ends its app
 * device too (`others`), at once for its `m:p:` token (the guard's device check).
 */
import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Req, SetMetadata } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { sql } from 'drizzle-orm';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { learnError } from '../../learning/learning-http.js';
import { one } from '../../modules/billing/sql.js';
import { pinWeak } from './code-sign-in.js';
import { codeHash, codeLockedUntil, recordAttempt } from './limits.js';
import {
  PORTAL_PRIVACY_NOTICE, PortalNoticeAcceptSchema, isTourId, mergeTourState, normalizeTourState, type PortalMe, type PortalSessionDto, type TourState,
} from '@ecms/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { PORTAL_NOTICE, PortalApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { portalIdentities, portalSessions } from '../../db/tenant.schema.js';
import { TourStatePatchSchema } from '../../modules/settings/settings.schemas.js';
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

/** POST me/pin = LEARN_SIGN_IN_PATHS.pin (Phase 9, L-A2) */
const PinChangeSchema = z.strictObject({ current: z.string().max(16), next: z.string().max(16) });

/** The notice posted is not the current one: 409 PORTAL_ERRORS.portal_notice_outdated, details {current}. */
const noticeOutdated = () => portalError('portal_notice_outdated', { current: PORTAL_PRIVACY_NOTICE.version });

@PortalApi({ notice: false })
@Controller('api/portal')
export class PortalMeController {
  @Get('me')
  async me(): Promise<PortalMe> {
    const p = currentPortal();
    const conn = tdb();
    const identity = await loadIdentity(conn, p.identityId);
    const [t] = await conn.select({ tours: portalIdentities.tours }).from(portalIdentities).where(eq(portalIdentities.id, p.identityId)).limit(1);
    return {
      ...portalMe({ phoneE164: p.phoneE164, lang: identity?.lang ?? null, acceptedNoticeVersion: p.acceptedNoticeVersion }, p.studentIds.length),
      tours: normalizeTourState(t?.tours),
    };
  }

  /**
   * «الجولة الإرشادية»: the signed-in identity's own tour state (never another identity's: the token names it). After the
   * privacy notice (the tours run once it is accepted), like me/pin.
   */
  @Patch('me/tours')
  @SetMetadata(PORTAL_NOTICE, true)
  async tours(@Body(new ZodPipe(TourStatePatchSchema)) body: z.infer<typeof TourStatePatchSchema>): Promise<TourState> {
    const p = currentPortal();
    return runInTx(async (tx) => {
      const [row] = await tx.select({ tours: portalIdentities.tours }).from(portalIdentities).where(eq(portalIdentities.id, p.identityId)).for('update');
      if (!row) throw new NotFoundException({ code: 'not_found' });
      const next = mergeTourState(normalizeTourState(row.tours), body, isTourId);
      await tx.update(portalIdentities).set({ tours: next }).where(eq(portalIdentities.id, p.identityId));
      return next;
    });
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
    return sessionDtos(tdb(), p.identityId, p.familyId, new Date(), ctx().lang);
  }

  /**
   * Phase 9 (L-A2): a code identity changes its PIN. Requires the portal's privacy notice (this route only, unlike the
   * class's other routes). The current PIN is checked like a sign-in (same lock); the other devices are signed out.
   */
  @Post('me/pin')
  @SetMetadata(PORTAL_NOTICE, true)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  async changePin(@Body(new ZodPipe(PinChangeSchema)) body: z.infer<typeof PinChangeSchema>, @Req() req: Request): Promise<void> {
    const p = currentPortal();
    if (p.identityKind !== 'code') throw new NotFoundException({ code: 'not_found' });
    const conn = tdb();
    const now = new Date();
    const row = await one<{ studentId: number; code: string; pinHash: string; issuedAt: Date | string }>(conn, sql`
      select s.id as "studentId", s.code, p.pin_hash as "pinHash", p.issued_at as "issuedAt"
      from portal_identities i join students s on s.id = i.student_id join lrn_student_pins p on p.student_id = s.id and p.status = 'active'
      where i.id = ${p.identityId} and i.kind = 'code'`);
    if (!row) throw new NotFoundException({ code: 'not_found' });
    const hash = codeHash(row.code);
    if (await codeLockedUntil(conn, hash, new Date(row.issuedAt), now)) throw learnError('learn_code_locked');
    if (!(await verifyPassword(body.current, row.pinHash))) {
      await recordAttempt(conn, { kind: 'code_verify', phoneHash: hash, ip: req.ip ?? ctx().ip, success: false }, now);
      throw learnError('learn_pin_invalid');
    }
    if (pinWeak(body.next, row.code) || body.next === body.current) throw learnError('learn_pin_weak');
    const pinHash = await hashPassword(body.next);
    await runInTx(async (tx) => {
      await tx.execute(sql`update lrn_student_pins set pin_hash = ${pinHash}, failed_count = 0, locked_until = null where student_id = ${row.studentId}`);
      await lockIdentitySessions(tx, p.identityId);
      const others = (await liveFamilies(tx, p.identityId, now)).filter((f) => f.familyId !== p.familyId).map((f) => f.familyId);
      await revokeFamilies(tx, p.identityId, others, now);
      await tx.execute(sql`insert into audit_log (user_id, model, record_id, action, changes) values (null, 'lrn-credential', ${row.studentId}, 'update', ${JSON.stringify({ pin: ['changed_by_student', null], otherDevices: [others.length, 0] })}::jsonb)`);
    });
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
