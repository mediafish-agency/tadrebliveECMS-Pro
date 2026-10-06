import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { z } from 'zod';
import type { RefundPreview, RefundResponse, RefundVoidResponse, RefundVoucherData } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { afterCommit } from '../notifications/bus.js';
import { lmsWake } from '../lms/lms-wake.js';
import { actor, assertCanAny } from './access.js';
import { RefundPreviewSchema, RefundSchema, RequiredIdempotencyKeySchema, VoidRefundSchema } from './billing.schemas.js';
import { previewRefund, refundStudent, refundVoucherData, voidRefund } from './refunds.js';

const KEY_REQUIRED = {
  ar: 'تعذّر تسجيل الاسترداد: الطلب ناقص. حدّث الصفحة وحاول مرة أخرى',
  en: 'The refund request has no Idempotency-Key header',
};

/** Refunds («استرداد», refunds.ts): preview (a dry run), refund, «إلغاء الاسترداد», the voucher. */
@Controller('api/refunds')
export class RefundsController {
  /** POST /api/refunds/preview — what the refund would do (nothing is kept). */
  @Post('preview')
  @HttpCode(200)
  @Can('payment:refund')
  preview(@Body(new ZodPipe(RefundPreviewSchema)) body: z.infer<typeof RefundPreviewSchema>): Promise<RefundPreview> {
    assertCanAny('payment:refund');
    return previewRefund(body, actor());
  }

  /** POST /api/refunds — pay money back (Idempotency-Key header required: retries never pay twice). */
  @Post()
  @Can('payment:refund')
  refund(
    @Body(new ZodPipe(RefundSchema)) body: z.infer<typeof RefundSchema>,
    @Headers('idempotency-key') rawKey?: string,
  ): Promise<RefundResponse> {
    assertCanAny('payment:refund');
    const parsed = RequiredIdempotencyKeySchema.safeParse(rawKey);
    if (!parsed.success) throw apiError(400, 'idempotency_key_required', KEY_REQUIRED);
    const who = actor();
    const tenant = currentTenant();
    return runInTx(async (tx) => {
      const r = await refundStudent(tx, body, parsed.data, who);
      afterCommit(() => lmsWake(tenant)); // cancelled months revoke LMS access
      return r;
    });
  }

  /** POST /api/refunds/:id/void — the money goes back to the student's credit (groups and months stay as they are). */
  @Post(':id/void')
  @HttpCode(200)
  @Can('payment:refund')
  void(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(VoidRefundSchema)) body: z.infer<typeof VoidRefundSchema>): Promise<RefundVoidResponse> {
    assertCanAny('payment:refund');
    const who = actor();
    const tenant = currentTenant();
    return runInTx(async (tx) => {
      const r = await voidRefund(tx, id, body.reason, who);
      afterCommit(() => lmsWake(tenant));
      return r;
    });
  }

  /** GET /api/refunds/:id/voucher — data for the printable «إيصال استرداد». */
  @Get(':id/voucher')
  voucher(@Param('id', ParseIntPipe) id: number): Promise<RefundVoucherData> {
    assertCanAny('payment:refund', 'refund:read');
    return refundVoucherData(tdb(), id, ctx().lang);
  }
}
