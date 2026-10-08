/**
 * The self check-in device «جهاز الحضور الذاتي» (pos.ts KioskCheckInResult): kiosk:checkin (the seeded role `kiosk`;
 * the owner through `*`; no staff role has it), throttled per center host and client ip. Always 200 with the whitelist:
 * the only 4xx are the guards' (401 / 403 / 429) and a malformed body (422).
 */
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { KIOSK_PERM, POS_LIMITS, type KioskCheckInResult } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { actor } from '../billing/access.js';
import { ensureTodayOnce } from '../groups/sessions.js';
import { kioskCheckIn } from './kiosk.js';

export const KioskCheckInSchema = z.object({ code: z.string().trim().min(1).max(POS_LIMITS.queryMax) });

const KIOSK_LIMIT = { default: { limit: POS_LIMITS.kioskPerMinute, ttl: 60_000 } };

@Controller('api/kiosk')
export class KioskController {
  /** POST /api/kiosk/check-in {code} */
  @Post('check-in')
  @Can(KIOSK_PERM)
  @Throttle(KIOSK_LIMIT)
  @HttpCode(200)
  async checkIn(@Body(new ZodPipe(KioskCheckInSchema)) body: z.infer<typeof KioskCheckInSchema>): Promise<KioskCheckInResult> {
    // today's sessions exist before the first scan of the day (outside the transaction: best-effort)
    await ensureTodayOnce(tdb(), currentTenant().id);
    const { userId } = actor();
    return runInTx((tx) => kioskCheckIn(tx, body.code, userId));
  }
}
