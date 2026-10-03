import type { Type } from '@angular/core';

/**
 * OWNER: F3 (entry `tenant` belongs to F1's page). Custom form views per model (lazy). The engine's
 * /m/:model/:id host renders the override instead of the generic FormView. Override components MUST declare
 * `recordId = input.required<string>()` ('new' or the numeric id as a string) — the host passes it.
 */
export const FORM_OVERRIDES: Record<string, () => Promise<Type<unknown>>> = {
  tenant: () => import('./platform-admin/center-detail.page').then((m) => m.CenterDetailPage),
  student: () => import('./students/student-form').then((m) => m.StudentForm),
  group: () => import('./groups/group-form').then((m) => m.GroupForm),
};
