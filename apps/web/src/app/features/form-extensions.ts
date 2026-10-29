import { inject } from '@angular/core';
import { canManagePortalAccess, canSeeInventory, canSeeLearning, canSellBooks, isTeacherLimited, userCan } from '@ecms/shared';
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
  /**
   * «التعلّم» on the student page (Phase 9, L-W2's panel): access sources per course, progress, attempts, devices,
   * «بيانات الدخول إلى التعلّم». Only while the platform made learning available to the center and for users with a
   * learning permission (canSeeLearning; a teacher sees only their own courses' data: the API scopes it).
   */
  {
    key: 'learning',
    model: 'student',
    title: { ar: 'التعلّم', en: 'Learning' },
    icon: 'book-open-check',
    testId: 'form-tab-learning', // = TID.form.tab('learning')
    visible: () => inject(AppContext).learning() !== null && canSeeLearning(inject(AuthService).user()),
    load: () => import('./learning/student-learning-panel').then((m) => m.StudentLearningPanel),
  },
  /**
   * «الكتب» on the student page (inventory.ts): the student's book orders, the free copies handed over and those still due,
   * «طلب جديد» (a pre-order) and «إرجاع» through the order page. book:sell or inv-order:read; never a teacher-limited user.
   */
  {
    key: 'books',
    model: 'student',
    title: { ar: 'الكتب', en: 'Books' },
    icon: 'book-marked',
    testId: 'form-tab-books', // = TID.form.tab('books')
    visible: () => {
      const u = inject(AuthService).user();
      return canSellBooks(u) || (!!u && !isTeacherLimited(u) && userCan(u, 'inv-order:read'));
    },
    load: () => import('./inventory/student/student-books-panel').then((m) => m.StudentBooksPanel),
  },
  /**
   * «المخزون» on the item page (inventory.ts): on hand / reserved / available, the moves, «تسوية» (stock:manage) and
   * «طباعة الملصقات». Any inventory permission; never a teacher-limited user.
   */
  {
    key: 'stock',
    model: 'inv-item',
    title: { ar: 'المخزون', en: 'Stock' },
    icon: 'warehouse',
    testId: 'form-tab-stock', // = TID.form.tab('stock')
    visible: () => canSeeInventory(inject(AuthService).user()),
    load: () => import('./inventory/item/item-stock-panel').then((m) => m.ItemStockPanel),
  },
];
