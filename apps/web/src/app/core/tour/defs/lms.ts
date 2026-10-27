import { TID, type TourDef } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «ربط الدورات بالصفوف» (/lms/courses; help 11 step 5): grades × the academic year's months, a cell = the course a paid
 * month subscribes to. The menu's lms:manage (canManageLms through navCan; lms:sync opens it read-only, but no link
 * leads there). `ready` = the hint and legend, shown once the grid loaded — a center whose integration is not set up
 * sees the «فتح إعدادات المنصة» empty state instead and gets no automatic tour («؟» still shows the settings step).
 */
export const LMS_COURSES_TOUR = defineTour({
  id: 'lms-courses',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/lms/courses',
  perms: ['lms:manage'],
  help: '/help/admin/learning-platform',
  ready: TID.lms.mapping.intro,
  steps: [
    { id: 'intro', anchors: [TID.lms.mapping.intro], placement: 'bottom' },
    { id: 'grid', anchors: [TID.lms.mapping.grid], placement: 'top' },
    // only grades that teach subjects have «تخصيص حسب المادة»
    { id: 'subject', anchors: [TID.lms.mapping.bySubject], placement: 'auto' },
    { id: 'settings', anchors: [TID.lms.mapping.settingsLink], placement: 'bottom' },
  ],
});

/**
 * «اشتراكات المنصة» (/lms/subscriptions; help 11 step 7): the status chips, «إعادة المحاولة للمتعثرة», the embedded
 * list of `lms-subscription` and a row's form. The menu's lms:sync (canSyncLms); «ربط الدورات» is lms:manage's.
 */
export const LMS_SUBSCRIPTIONS_TOUR = defineTour({
  id: 'lms-subscriptions',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/lms/subscriptions',
  perms: ['lms:sync'],
  help: '/help/admin/learning-platform',
  ready: TID.lms.subscriptions.chips,
  steps: [
    { id: 'chips', anchors: [TID.lms.subscriptions.chips], placement: 'bottom' },
    { id: 'retry', anchors: [TID.lms.subscriptions.retryFailed], placement: 'bottom' },
    { id: 'search', anchors: [TID.cp.search], placement: 'bottom' },
    // the table's first row on a desktop, the record cards on a phone
    { id: 'open', anchors: [TID.list.row(0), TID.list.cards], placement: 'top' },
    { id: 'mapping', anchors: [TID.lms.subscriptions.mappingLink], perms: ['lms:manage'], placement: 'bottom' },
  ],
});

export const LMS_TOURS: readonly TourDef[] = [LMS_COURSES_TOUR, LMS_SUBSCRIPTIONS_TOUR];
