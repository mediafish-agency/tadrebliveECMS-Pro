import { inject } from '@angular/core';
import { canManagePortalAccess } from '@ecms/shared';
import { AuthService } from '../core/auth/auth.service';
import { AppContext } from '../core/context/app-context';
import type { FormExtension } from '../engine/form/form-extensions';

/**
 * OWNER: the step-0 leads (p4-0). The registered form extensions (engine/form/form-extensions.ts: the FORM_EXTENSIONS
 * token's default). Only record pages — lazy chunks — read it, so the initial bundle carries none of it; each entry is a
 * few closures and its panel a lazy chunk of its own. A work package fills ITS panel's file and never edits this list (a
 * change goes through the lead). Keep `TID` out of this file: test ids are literals here (the spec checks them).
 */
export const FORM_EXTENSION_LIST: readonly FormExtension[] = [
  /**
   * «البوابة» on the student page (Phase 4, W7's panel): the phones that see the student (guardian, student, second
   * guardians «رقم محمول إضافي»), «منع الوصول», login links + QR (absolute URLs, sent through wa.me), sessions. Only
   * while the portal is switched on for the center and for portal:access (never a teacher-limited user).
   */
  {
    key: 'portal',
    model: 'student',
    title: { ar: 'البوابة', en: 'Portal' },
    icon: 'smartphone',
    testId: 'form-tab-portal', // = TID.form.tab('portal')
    visible: () => inject(AppContext).portal().enabled && canManagePortalAccess(inject(AuthService).user()),
    load: () => import('./portal-admin/student-portal-panel').then((m) => m.StudentPortalPanel),
  },
];
