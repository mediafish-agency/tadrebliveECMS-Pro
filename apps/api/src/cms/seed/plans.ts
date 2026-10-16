/**
 * The public plan's texts on /pricing («الباقة الاحترافية»: its promise and «تشمل الباقة», docs/design/copy/pricing.md,
 * which mirrors this file). Migration 0002 creates the `standard` plan with no features; seed.ts fills them (and the
 * deck's tagline) only while the row is still as 0002 left it, so an admin's edits in /admin/plans are never
 * overwritten (production's plan row was filled on 2026-10-10: the two Phase 6 lines are added in /admin/plans, or by the
 * owner's edit). Prices are never seeded: the pricing block shows «تواصل معنا» until an admin adds them.
 */
import type { L, SaasPlanFeature } from '@ecms/shared';
import { l } from './kit.js';

export const SEED_PLAN_CODE = 'standard';

/** The tagline migration 0002 wrote (drizzle/platform/0002_sales_cms.sql): replaced only while it is still this one. */
export const PLAN_TAGLINE_0002: L = l('كل ما يحتاجه مركزك في نظام واحد', 'Everything your center needs in one system');

export const SEED_PLAN_TAGLINE: L = l('كل مزايا ECMS Pro لمركزك', 'Every ECMS Pro feature for your center');

/** «تشمل الباقة» (≤ 12, registry/json-widgets.ts checkPlanFeatures). */
export const SEED_PLAN_FEATURES: SaasPlanFeature[] = [
  { icon: 'clipboard-check', text: l('الحضور والحضور الذاتي وبطاقات الطلاب', 'Attendance, self check-in and student cards') },
  { icon: 'scan-line', text: l('شاشة الاستقبال والإيصالات الحرارية', 'The reception screen and thermal receipts') },
  { icon: 'banknote', text: l('المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds') },
  { icon: 'graduation-cap', text: l('الدرجات والاختبارات ورابط النتائج', 'Marks, exams and the results link') },
  { icon: 'message-circle', text: l('رسائل واتساب والإشعارات', 'WhatsApp messages and notifications') },
  { icon: 'messages-square', text: l('واتساب للأعمال من رقم مركزك ومحادثات واتساب', 'WhatsApp Business from your own number, and WhatsApp chats') },
  { icon: 'globe', text: l('موقع المركز وبوابة الطلاب وأولياء الأمور', 'The center website and the student and guardian portal') },
  { icon: 'users', text: l('كل المستخدمين والأدوار التي يحتاجها مركزك', 'All the users and roles your center needs') },
];
