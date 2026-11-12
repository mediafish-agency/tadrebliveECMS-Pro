import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { z } from 'zod';
import { type CollectPaymentResponse, type InstallmentPreview, type PlanEditResult, type ReceiptData, type StudentAccount } from '@ecms/shared';
import { Can, ReadOnlySafe } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { apiError } from '../../core/http/errors.js';
import { can, ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { afterCommit } from '../notifications/bus.js';
import { lmsWake } from '../lms/lms-wake.js';
import { actor, assertMoneyAccess } from './access.js';
import { receiptData, studentAccount } from './account.js';
import { AssignPlanSchema, CollectPaymentSchema, IdempotencyKeySchema, PlanEditSchema, PreviewPlanSchema, VoidPaymentSchema } from './billing.schemas.js';
import { lockStudents, studentBalance } from './ledger.js';
import { collectPayment, voidPayment, type VoidResult } from './payments.js';
import { editStudentPlan, previewPlanEdit } from './plan-edit.js';
import { createStudentPlan, previewPlan } from './plans.js';

const PLAN_PERMS = ['student-plan:create', 'payment:collect'];

/**
 * Billing: plans, the student account, collect / void, the receipt. Every endpoint shows or moves money, so beside its
 * permissions it is never for a teacher-limited user (assertMoneyAccess: 403).
 */
@Controller('api')
export class BillingController {
  /** POST /api/plans/preview — installments a plan would generate (nothing is saved). */
  @Post('plans/preview')
  @HttpCode(200)
  @ReadOnlySafe() // computes, saves nothing: open in read_only («اشتراك المركز», §4.3)
  preview(@Body(new ZodPipe(PreviewPlanSchema)) body: z.infer<typeof PreviewPlanSchema>): Promise<InstallmentPreview[]> {
    assertMoneyAccess(...PLAN_PERMS);
    return previewPlan(tdb(), body);
  }

  /** POST /api/students/:studentId/plans — assign a plan (closes the enrollment's previous active plan). */
  @Post('students/:studentId/plans')
  assignPlan(@Param('studentId', ParseIntPipe) studentId: number, @Body(new ZodPipe(AssignPlanSchema)) body: z.infer<typeof AssignPlanSchema>) {
    assertMoneyAccess(...PLAN_PERMS);
    const { userId } = actor();
    const tenant = currentTenant();
    return runInTx(async (tx) => {
      const [found] = await lockStudents(tx, [studentId]);
      if (!found) throw apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });
      const created = await createStudentPlan(tx, { ...body, studentId }, userId);
      afterCommit(() => lmsWake(tenant)); // a hint: the new charges may settle (or unsettle) a month
      return { ...created, balance: await studentBalance(tx, studentId) };
    });
  }

  /** POST /api/student-plans/:id/edit/preview — what «تعديل الخطة» would do (a dry run, rolled back). */
  @Post('student-plans/:id/edit/preview')
  @HttpCode(200)
  @ReadOnlySafe() // a dry run, rolled back: open in read_only («اشتراك المركز», §4.3); the edit itself is not
  previewEdit(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(PlanEditSchema)) body: z.infer<typeof PlanEditSchema>): Promise<PlanEditResult> {
    assertMoneyAccess(...PLAN_PERMS);
    return previewPlanEdit(id, body, actor().userId, can('student-plan:update'));
  }

  /** POST /api/student-plans/:id/edit — «تعديل الخطة»: new price / discount from the current month (plan-edit.ts). */
  @Post('student-plans/:id/edit')
  @HttpCode(200)
  editPlan(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(PlanEditSchema)) body: z.infer<typeof PlanEditSchema>): Promise<PlanEditResult> {
    assertMoneyAccess(...PLAN_PERMS);
    const { userId } = actor();
    const tenant = currentTenant();
    return runInTx(async (tx) => {
      const r = await editStudentPlan(tx, id, body, userId, can('student-plan:update'));
      afterCommit(() => lmsWake(tenant)); // a hint: a re-priced month may have settled or unsettled
      return r;
    });
  }

  /** GET /api/students/:studentId/account — plans, installments (with pay status), payments, balance. */
  @Get('students/:studentId/account')
  account(@Param('studentId', ParseIntPipe) studentId: number): Promise<StudentAccount> {
    assertMoneyAccess('installment:read', 'payment:read', 'payment:collect', 'student-plan:read');
    return studentAccount(tdb(), studentId, ctx().lang, { refunds: can('refund:read') || can('payment:refund') });
  }

  /** POST /api/payments — collect (Idempotency-Key header makes retries safe). */
  @Post('payments')
  @Can('payment', 'collect')
  collect(
    @Body(new ZodPipe(CollectPaymentSchema)) body: z.infer<typeof CollectPaymentSchema>,
    @Headers('idempotency-key') rawKey?: string,
  ): Promise<CollectPaymentResponse> {
    assertMoneyAccess('payment:collect');
    const key = new ZodPipe(IdempotencyKeySchema).transform(rawKey ?? null);
    const who = actor();
    const tenant = currentTenant();
    return runInTx(async (tx) => {
      const r = await collectPayment(tx, body, key, who);
      afterCommit(() => lmsWake(tenant)); // a hint: the LMS worker looks at the money it may have settled
      return r;
    });
  }

  /** POST /api/payments/:id/void — reopen the installments, keep the receipt number. */
  @Post('payments/:id/void')
  @HttpCode(200)
  @Can('payment', 'void')
  void(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(VoidPaymentSchema)) body: z.infer<typeof VoidPaymentSchema>): Promise<VoidResult> {
    assertMoneyAccess('payment:void');
    const who = actor();
    const tenant = currentTenant();
    return runInTx(async (tx) => {
      const r = await voidPayment(tx, id, body.reason, who);
      afterCommit(() => lmsWake(tenant));
      return r;
    });
  }

  /** GET /api/payments/:id/receipt — data for the printable Arabic receipt. */
  @Get('payments/:id/receipt')
  receipt(@Param('id', ParseIntPipe) id: number): Promise<ReceiptData> {
    assertMoneyAccess('payment:read', 'payment:collect');
    return receiptData(tdb(), id, ctx().lang, currentTenant());
  }
}
