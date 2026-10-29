import type { ModelDef } from '../model.js';
import { gradeModel, roomModel, subjectModel, teacherModel } from './master-data.js';
import { studentModel } from './student.js';
import { attendanceModel, enrollmentModel, groupModel, sessionModel } from './group.js';
import { installmentModel, paymentModel, paymentPlanModel, refundModel, studentPlanModel } from './billing.js';
import { auditLogModel, importJobModel, importTemplateModel, roleModel, savedFilterModel, userModel } from './system.js';
import {
  cmsCategoryModel, cmsPostModel, cmsRedirectModel, leadActivityModel, leadModel, opsAlertModel, platformAdminModel, platformAuditModel,
  saasAddonModel, saasAddonPriceModel, saasInvoiceModel, saasOrderModel, saasPaymentModel, saasPlanModel, saasPlanPriceModel, saasSubscriptionModel, signupModel,
  tenantDomainModel, tenantModel,
} from './platform.js';
import { lmsSubscriptionModel } from './lms.js';
import { examModel, examResultModel } from './marks.js';
import { siteInquiryModel } from './site.js';
import {
  invCountModel, invFreeGrantModel, invItemModel, invMoveModel, invOrderLineModel, invOrderModel, invReceiptModel, invSupplierModel,
} from './inventory.js';
import { accAccountModel, accEntryModel, accLineModel, cashSessionModel, cashTransferModel, expenseModel, incomeModel, vendorBillModel, vendorPaymentModel } from './accounting.js';

export * from './common.js';
export * from './master-data.js';
export * from './student.js';
export * from './group.js';
export * from './billing.js';
export * from './system.js';
export * from './platform.js';
export * from './lms.js';
export * from './marks.js';
export * from './site.js';
export * from './inventory.js';
export * from './accounting.js';
export * from './json-widgets.js';

const byName = (list: ModelDef[]): Record<string, ModelDef> => Object.fromEntries(list.map((m) => [m.name, m]));

/** Models served on center (tenant) hosts. */
export const MODELS: Record<string, ModelDef> = byName([
  studentModel, groupModel, enrollmentModel, sessionModel, attendanceModel,
  paymentPlanModel, studentPlanModel, installmentModel, paymentModel, refundModel,
  teacherModel, subjectModel, gradeModel, roomModel,
  userModel, roleModel, savedFilterModel, importTemplateModel, importJobModel, auditLogModel,
  lmsSubscriptionModel,
  examModel, examResultModel,
  // center websites (Phase 3): «طلبات الالتحاق» from the public site's form
  siteInquiryModel,
  // «الكتب والمذكرات» (inventory.ts, docs/INVENTORY.md)
  invItemModel, invSupplierModel, invMoveModel, invFreeGrantModel, invReceiptModel, invCountModel, invOrderModel, invOrderLineModel,
  // «الحسابات» (accounting.ts, docs/ACCOUNTING.md)
  accAccountModel, accEntryModel, accLineModel, expenseModel, incomeModel, cashTransferModel, cashSessionModel,
  // ACC-2: «فواتير الموردين» and «سداد الموردين»
  vendorBillModel, vendorPaymentModel,
]);

/** Models served on the platform host (ecms.tadreb.live). */
export const PLATFORM_MODELS: Record<string, ModelDef> = byName([
  tenantModel, tenantDomainModel, platformAdminModel,
  // sales & marketing (docs/SAAS-DESIGN.md §5.6)
  saasPlanModel, saasPlanPriceModel, saasSubscriptionModel, leadModel, leadActivityModel, signupModel,
  // Phase 10: «الإضافات» (the storage pack) and their prices — served with B1's engine hooks (commerce/plans)
  saasAddonModel, saasAddonPriceModel,
  // Phase 2: «فواتير الاشتراكات» (read-only mirrors of billing_invoices / billing_payments)
  saasInvoiceModel, saasPaymentModel,
  // cart payments (C0): «طلبات الاشتراك» (read-only mirror of billing_orders)
  saasOrderModel,
  cmsPostModel, cmsCategoryModel, cmsRedirectModel, platformAuditModel, opsAlertModel,
]);

export function getModelDef(name: string, scope: 'tenant' | 'platform' = 'tenant'): ModelDef | undefined {
  const reg = scope === 'tenant' ? MODELS : PLATFORM_MODELS;
  return Object.prototype.hasOwnProperty.call(reg, name) ? reg[name] : undefined;
}
