import { POS_PERMS, TID } from '@ecms/shared';
import { centerStep, defineTour, navItemStep, navSectionStep } from './helpers';

/**
 * The welcome tour «الجولة الترحيبية» (first sign-in; «؟» → «الجولة الترحيبية»): the side menu section by section
 * (each step only for those who see the section: keep the perms in line with core/layout/menu.ts TENANT_MENU — except
 * «الحسابات», shown to the finance users who report on it, report:finance), favorites, notifications, language and
 * dark mode, the account menu, «؟», and the owner's «ابدأ مركزك خطوة بخطوة». On a phone the drawer opens for the menu
 * steps and closes for the top bar's.
 */
export const WELCOME_TOUR = defineTour({
  id: 'welcome',
  // 2: the «الكتب والمذكرات» section (tour-int); no reshow
  version: 2,
  surface: 'staff',
  kind: 'welcome',
  route: '/',
  // «اقرأ الدليل الكامل»: the guided tours' own guide (help 39)
  help: '/help/getting-started/guided-tours',
  ready: TID.tour.help,
  steps: [
    centerStep('hello'),
    navItemStep('pos', POS_PERMS),
    navItemStep('chat', ['chat:read'], { features: ['chat'] }),
    navItemStep('learning', ['learning:teach', 'learning:manage', 'quiz:grade'], { features: ['learning'] }),
    navSectionStep('students', ['student:read', 'enrollment:read', 'site-inquiry:read']),
    navSectionStep('groups', ['group:read', 'session:read', 'attendance:mark', 'attendance:read', 'exam:read', 'reminder:send']),
    navSectionStep('finance', ['report:finance']),
    // tour-int: «الكتب والمذكرات» (never a teacher-limited user's: navCan)
    navSectionStep('books', ['inv-item:read', 'inv-order:read', 'inv-move:read', 'inv-supplier:read', 'stock:manage', 'inv-count:read']),
    navSectionStep('master', ['teacher:read', 'subject:read', 'grade:read', 'room:read']),
    navSectionStep('lms', ['lms:sync', 'lms:manage']),
    navSectionStep('admin', ['settings:center', 'users:manage', 'announcement:send', 'site:edit', 'site:publish']),
    { id: 'favorites', anchors: [TID.shell.navFavorites], before: ['open-drawer'], placement: 'end' },
    { id: 'notifications', anchors: [TID.notif.bell], before: ['close-drawer'], placement: 'bottom' },
    { id: 'display', anchors: [TID.shell.langToggle], before: ['close-drawer'], placement: 'bottom' },
    { id: 'account', anchors: [TID.shell.userMenu], before: ['close-drawer'], placement: 'bottom' },
    { id: 'help', anchors: [TID.tour.help], before: ['close-drawer'], placement: 'bottom' },
    { id: 'setup', anchors: [TID.onboarding.card], ownerOnly: true, orCenter: true, before: ['close-drawer'], placement: 'bottom' },
  ],
});
