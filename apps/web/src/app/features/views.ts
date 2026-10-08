import type { Type } from '@angular/core';

/**
 * OWNER: F3 (entry `tenant` belongs to F1's page). Custom form views per model (lazy). The engine's
 * /m/:model/:id host renders the override instead of the generic FormView. Override components MUST declare
 * `recordId = input.required<string>()` ('new' or the numeric id as a string) — the host passes it.
 */
/**
 * Models created by a page of their own instead of the generic form (no API `create` in the registry): the list
 * still shows its «+ جديد» CTA and it opens this route.
 */
export const CREATE_ROUTES: Record<string, string> = {
  tenant: '/centers/new',
  /** pick the group, then «اختبار جديد» (POST /api/exams checks exam:create; ExamForm renders ExamNew for 'new') */
  exam: '/m/exam/new',
};

export const FORM_OVERRIDES: Record<string, () => Promise<Type<unknown>>> = {
  tenant: () => import('./platform-admin/center-detail.page').then((m) => m.CenterDetailPage),
  student: () => import('./students/student-form').then((m) => m.StudentForm),
  group: () => import('./groups/group-form').then((m) => m.GroupForm),
  'lms-subscription': () => import('./lms/lms-subscription-form').then((m) => m.LmsSubscriptionForm),
  exam: () => import('./marks/exam-form').then((m) => m.ExamForm),
};
