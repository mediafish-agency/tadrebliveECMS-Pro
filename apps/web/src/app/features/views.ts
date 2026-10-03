import type { Type } from '@angular/core';

/**
 * OWNER: F3. Custom form views per model (lazy). The engine's /m/:model/:id host renders the override
 * instead of the generic FormView. Override components MUST declare `recordId = input.required<string>()`
 * ('new' or the numeric id as a string) — the host passes it.
 *
 * Example: student: () => import('./students/student-form').then((m) => m.StudentForm),
 */
export const FORM_OVERRIDES: Record<string, () => Promise<Type<unknown>>> = {};
