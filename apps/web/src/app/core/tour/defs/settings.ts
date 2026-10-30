import { TID, WA_TID, type TourDef } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «إعدادات المركز» itself (/settings/center/:section; help 20): the section list and the save bar. Every section's own
 * tour (`settings-<key>`, here and in settings-extra.ts) sets `extends: 'settings'`, so these two steps come first the
 * first time a section is opened, and on every replay. Its perms are any section's (the owner holds them all), so a user
 * who may open no section (the page says «ليست لديك صلاحية لعرض هذه الصفحة») gets no tour there.
 */
export const SETTINGS_TOUR = defineTour({
  id: 'settings',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/:section',
  perms: ['settings:center', 'users:manage', 'announcement:send', 'lms:manage', 'portal:manage', 'whatsapp:manage', 'pc:manage'],
  help: '/help/admin/center-settings',
  ready: TID.settings.tabs,
  steps: [
    { id: 'sections', anchors: [TID.settings.tabs], placement: 'auto' },
    // the section card's save bar (savable sections; LMS, portal and WhatsApp Business name their own button)
    { id: 'save', anchors: [TID.settings.save, TID.lms.settings.save, TID.portalAdmin.save, WA_TID.save], placement: 'top' },
  ],
});

/** The settings sections' common shape: `extends: 'settings'` (the section list and the save bar first), one route each. */
const section = (key: string) => ({
  id: `settings-${key}` as TourDef['id'],
  version: 1,
  surface: 'staff' as const,
  kind: 'screen' as const,
  route: `/settings/center/${key}`,
  extends: 'settings' as const,
});

/** «الهوية» (help 20 §1): the name, the logo (uploaded at once, no «حفظ»), its removal, «معاينة». */
export const SETTINGS_IDENTITY_TOUR = defineTour({
  ...section('identity'),
  perms: ['settings:center'],
  help: '/help/admin/center-settings',
  ready: TID.settings.field('nameAr'),
  steps: [
    { id: 'name', anchors: [TID.settings.field('nameAr')], placement: 'auto' },
    { id: 'logo', anchors: [TID.settings.field('logo')], placement: 'auto' },
    // only while a logo is uploaded
    { id: 'remove', anchors: [TID.settings.logoRemove], placement: 'auto' },
    { id: 'preview', anchors: [TID.settings.identityPreview], placement: 'top' },
  ],
});

/** «التواصل» (help 20 §2): the phone and the address on the receipt; the website's «إنشاء موقع مبدئي» reuses them. */
export const SETTINGS_CONTACT_TOUR = defineTour({
  ...section('contact'),
  perms: ['settings:center'],
  help: '/help/admin/center-settings',
  ready: TID.settings.field('phone'),
  steps: [
    { id: 'phone', anchors: [TID.settings.field('phone')], placement: 'auto' },
    { id: 'whatsapp', anchors: [TID.settings.field('whatsapp')], placement: 'auto' },
    { id: 'address', anchors: [TID.settings.field('address')], placement: 'top' },
  ],
});

/** «رسائل واتساب» (help 09 «نصوص الرسائل»): six texts; the steps point at the first one, «رسالة الغياب». */
export const SETTINGS_WHATSAPP_TOUR = defineTour({
  ...section('whatsapp'),
  perms: ['settings:center'],
  help: '/help/messages/whatsapp-messages',
  ready: TID.settings.waText('absence'),
  steps: [
    { id: 'kinds', anchors: [TID.settings.waKind('absence')], placement: 'auto' },
    { id: 'fields', anchors: [TID.settings.waChips('absence')], placement: 'auto' },
    { id: 'text', anchors: [TID.settings.waText('absence')], placement: 'auto' },
    { id: 'preview', anchors: [TID.settings.waPreview('absence')], placement: 'auto' },
    { id: 'reset', anchors: [TID.settings.waReset('absence')], placement: 'auto' },
  ],
});

/** «الدرجات» (help 08 §1): the two session marks, their maximum, the fixed ratings table. */
export const SETTINGS_MARKS_TOUR = defineTour({
  ...section('marks'),
  perms: ['settings:center'],
  help: '/help/marks/marks-exams-results',
  ready: TID.marks.settings.section,
  steps: [
    { id: 'kinds', anchors: [TID.marks.settings.kind('recitation')], placement: 'auto' },
    { id: 'max', anchors: [TID.settings.field('marksRecitationMax')], placement: 'auto' },
    { id: 'ratings', anchors: [TID.marks.settings.ratings], placement: 'top' },
  ],
});

/** «المالية» (help 20 §3): the receipt's paper, number prefix and footer, the grace days, the payment methods. */
export const SETTINGS_FINANCE_TOUR = defineTour({
  ...section('finance'),
  perms: ['settings:center'],
  help: '/help/admin/center-settings',
  ready: TID.settings.field('receiptPaper'),
  steps: [
    { id: 'paper', anchors: [TID.settings.field('receiptPaper')], placement: 'auto' },
    { id: 'prefix', anchors: [TID.settings.field('receiptPrefix')], placement: 'auto' },
    { id: 'footer', anchors: [TID.settings.field('receiptFooter')], placement: 'auto' },
    { id: 'grace', anchors: [TID.settings.field('graceDays')], placement: 'auto' },
    { id: 'methods', anchors: [TID.settings.field('paymentMethods')], placement: 'top' },
  ],
});

/** «الدراسة» (help 20 §5): the academic year, lateness, self check-in, how far sessions are generated. */
export const SETTINGS_ACADEMIC_TOUR = defineTour({
  ...section('academic'),
  perms: ['settings:center'],
  help: '/help/admin/center-settings',
  ready: TID.settings.field('academicYearStart'),
  steps: [
    { id: 'year', anchors: [TID.settings.field('academicYearStart')], placement: 'auto' },
    { id: 'late', anchors: [TID.settings.field('lateAfterMin')], placement: 'auto' },
    { id: 'selfCheckin', anchors: [TID.settings.field('selfCheckinBeforeMin')], placement: 'auto' },
    { id: 'horizon', anchors: [TID.settings.field('sessionHorizonDays')], placement: 'auto' },
  ],
});

/** «النطاق» (help 31): «رابط المركز», adding a custom domain, the list with «تحقق». Nothing to save here. */
export const SETTINGS_DOMAIN_TOUR = defineTour({
  ...section('domain'),
  perms: ['settings:center'],
  help: '/help/website/center-domain',
  ready: TID.settings.primaryDomain,
  steps: [
    { id: 'link', anchors: [TID.settings.primaryDomain], placement: 'auto' },
    { id: 'add', anchors: [TID.domains.input], placement: 'auto' },
    { id: 'verify', anchors: [TID.domains.list], placement: 'auto' },
  ],
});

/** «الإعلانات» (help 18 §4): compose, the recipients, «إرسال» (cannot be undone), «الإعلانات السابقة». */
export const SETTINGS_ANNOUNCEMENTS_TOUR = defineTour({
  ...section('announcements'),
  perms: ['announcement:send'],
  help: '/help/admin/notifications',
  ready: TID.notif.announceTitle,
  steps: [
    { id: 'compose', anchors: [TID.notif.announceTitle], placement: 'auto' },
    { id: 'audience', anchors: [TID.notif.announceAudience], placement: 'auto' },
    { id: 'send', anchors: [TID.notif.announceSend], placement: 'auto' },
    { id: 'history', anchors: [TID.notif.announceHistory], placement: 'top' },
  ],
});

/** «اشتراك المركز» (the owner only; help 16): a link to the one subscription page, nothing is edited here. */
export const SETTINGS_SUBSCRIPTION_TOUR = defineTour({
  ...section('subscription'),
  ownerOnly: true,
  help: '/help/subscription/subscription-and-payment',
  ready: TID.subscription.settingsSection,
  steps: [
    { id: 'section', anchors: [TID.subscription.settingsSection], placement: 'auto' },
    { id: 'open', anchors: [TID.subscription.settingsLink], placement: 'auto' },
  ],
});

export const SETTINGS_TOURS: readonly TourDef[] = [
  SETTINGS_TOUR, SETTINGS_IDENTITY_TOUR, SETTINGS_CONTACT_TOUR, SETTINGS_WHATSAPP_TOUR, SETTINGS_MARKS_TOUR, SETTINGS_FINANCE_TOUR,
  SETTINGS_ACADEMIC_TOUR, SETTINGS_DOMAIN_TOUR, SETTINGS_ANNOUNCEMENTS_TOUR, SETTINGS_SUBSCRIPTION_TOUR,
];
