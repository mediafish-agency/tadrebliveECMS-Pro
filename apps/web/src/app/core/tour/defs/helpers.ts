/**
 * Small helpers for the staff tour definitions (docs/TOURS.md). Pure data: no Angular, no DOM — the definitions are a
 * lazy chunk, and the registry spec (core/tour/tour-registry.spec.ts) imports them in node.
 */
import { TID, defineTour, type TourDefInput, type TourStepInput } from '@ecms/shared';

export { defineTour };
export type { TourDefInput, TourStepInput };

/**
 * A side-menu section's step (welcome tour): on a phone the drawer opens first, then the accordion group; the anchor
 * is the group's toggle. `perms` = who sees the section (keep them in line with core/layout/menu.ts TENANT_MENU).
 */
export function navSectionStep(section: string, perms?: readonly string[], extra: Partial<TourStepInput> = {}): TourStepInput {
  return {
    id: `nav-${section}`,
    anchors: [TID.shell.navGroup(section)],
    before: ['open-drawer'],
    placement: 'end',
    ...(perms ? { perms } : {}),
    ...extra,
  };
}

/** A top-level side-menu item's step (e.g. «شاشة الاستقبال»): the drawer opens first on a phone. */
export function navItemStep(item: string, perms?: readonly string[], extra: Partial<TourStepInput> = {}): TourStepInput {
  return {
    id: `nav-${item}`,
    anchors: [TID.shell.nav(item)],
    before: ['open-drawer'],
    placement: 'end',
    ...(perms ? { perms } : {}),
    ...extra,
  };
}

/** A step with no target: a centered card (a greeting, a closing word). */
export function centerStep(id: string, extra: Partial<TourStepInput> = {}): TourStepInput {
  return { id, placement: 'center', ...extra };
}

/** The models whose list intro line exists (`tour.list.intro.<model>`), checked by the registry spec against the menu. */
export const LIST_INTRO_MODELS = [
  'student', 'enrollment', 'site-inquiry', 'group', 'session', 'attendance', 'exam', 'payment', 'installment', 'refund',
  'payment-plan', 'teacher', 'subject', 'grade', 'room',
  // tour-b1: lists reached outside the menu (a record page's breadcrumbs: an exam result opened from the student's «الدرجات»)
  'exam-result',
  // tour-int: «الكتب والمذكرات»
  'inv-item', 'inv-order', 'inv-move', 'inv-supplier',
  // ACC-1: «الحسابات»
  'expense', 'income', 'cash-transfer', 'cash-session', 'acc-entry',
  // ACC-2
  'vendor-bill', 'vendor-payment',
] as const;
