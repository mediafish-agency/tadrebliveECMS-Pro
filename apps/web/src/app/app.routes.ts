import { inject, isDevMode } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { AppContext } from './core/context/app-context';
import { authGuard, guestGuard } from './core/auth/auth.guard';
import { homeRedirectGuard } from './core/auth/home';
import { kioskGuard, kioskLockGuard, posGuard } from './core/auth/kiosk-lock.guard';
import { unsavedChangesGuard } from './engine/form/pending-changes';

/**
 * One build serves every host. Platform-only and center-only screens guard themselves via AppContext.
 * Route owners: F1 = shell/login/settings/platform, F2 = engine (/m/:model...), F3 = import/attendance/payments/dashboard.
 */
export const routes: Routes = [
  // DEV-ONLY design system showcase (docs/DESIGN.md); not linked anywhere, and no route at all in a production build.
  ...(isDevMode() ? [{ path: 'design', loadComponent: () => import('./features/design/design-showcase.page').then((m) => m.DesignShowcasePage) }] : []),
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage) },
  // Public «تطبيق الكمبيوتر» page on every host (platform and centers), signed in or not: reads /downloads/manifest.json.
  { path: 'download', loadComponent: () => import('./features/download/download.page').then((m) => m.DownloadPage) },
  { path: 'downloads', redirectTo: 'download' }, // the installers' folder itself (Caddy serves only /downloads/<file>)
  { path: 'print/receipt/:id', canActivate: [authGuard], loadComponent: () => import('./features/payments/receipt-pages').then((m) => m.ReceiptPage) },
  { path: 'print/cards', canActivate: [authGuard], loadComponent: () => import('./features/pos/cards/cards.page').then((m) => m.CardsPage) }, // «بطاقة الطالب» ?ids=|groupId=
  // «إيصال استرداد» (the API checks payment:refund or refund:read)
  { path: 'print/refund/:id', canActivate: [authGuard], loadComponent: () => import('./features/payments/receipt-pages').then((m) => m.RefundVoucherPage) },
  // The receipt behind a printed QR: public (no guard, no shell, no session restore: see SESSION_FREE_PATH)
  { path: 'r/:token', loadComponent: () => import('./features/payments/receipt-pages').then((m) => m.PublicReceiptPage) },
  // A student's results «الدرجات» (the link in the marks WhatsApp messages): public, like /r/:token
  { path: 's/:token', loadComponent: () => import('./features/marks/public-results.page').then((m) => m.PublicResultsPage) },
  // The reception screen «شاشة الاستقبال» (any of POS_PERMS) and the self check-in device «جهاز الحضور الذاتي»
  // (kiosk:checkin): full screen, outside the shell, each in its own lazy chunk.
  { path: 'pos', canActivate: [authGuard, posGuard], loadComponent: () => import('./features/pos/pos.page').then((m) => m.PosPage) },
  { path: 'kiosk', canActivate: [authGuard, kioskGuard], loadComponent: () => import('./features/pos/kiosk.page').then((m) => m.KioskPage) },
  {
    path: '',
    // a kiosk-only device account never sees the app: back to /kiosk
    canActivate: [authGuard, kioskLockGuard],
    loadComponent: () => import('./core/layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirectGuard], loadComponent: () => import('./features/dashboard/home.page').then((m) => m.HomePage) },
      { path: 'm/:model/import', loadComponent: () => import('./engine/import/import-wizard.page').then((m) => m.ImportWizardPage) },
      { path: 'm/:model/:id', canDeactivate: [unsavedChangesGuard], loadComponent: () => import('./engine/model-host').then((m) => m.ModelFormHost) },
      { path: 'm/:model', loadComponent: () => import('./engine/model-host').then((m) => m.ModelListHost) },
      { path: 'attendance', loadComponent: () => import('./features/attendance/attendance-day.page').then((m) => m.AttendanceDayPage) },
      { path: 'attendance/:sessionId', loadComponent: () => import('./features/attendance/attendance-sheet.page').then((m) => m.AttendanceSheetPage) },
      { path: 'reminders', loadComponent: () => import('./features/reminders/reminders.page').then((m) => m.RemindersPage) },
      // LMS integration (docs/LMS.md): «ربط الدورات بالصفوف» and «اشتراكات المنصة»; the pages check lms:manage / lms:sync
      { path: 'lms', pathMatch: 'full', redirectTo: 'lms/subscriptions' },
      { path: 'lms/courses', loadComponent: () => import('./features/lms/lms-mapping.page').then((m) => m.LmsMappingPage) },
      { path: 'lms/subscriptions', loadComponent: () => import('./features/lms/lms-subscriptions.page').then((m) => m.LmsSubscriptionsPage) },
      // a center user's notifications (the platform console has none)
      {
        path: 'notifications',
        canActivate: [() => !inject(AppContext).isPlatform() || inject(Router).parseUrl('/')],
        loadComponent: () => import('./features/notifications/notifications.page').then((m) => m.NotificationsPage),
      },
      { path: 'settings/me', loadComponent: () => import('./features/settings/my-settings.page').then((m) => m.MySettingsPage) },
      { path: 'settings/center', redirectTo: 'settings/center/identity' },
      { path: 'settings/center/:section', loadComponent: () => import('./features/settings/center-settings.page').then((m) => m.CenterSettingsPage) },
      { path: 'centers/new', loadComponent: () => import('./features/platform-admin/create-center.page').then((m) => m.CreateCenterPage) },
      { path: 'centers/:id', loadComponent: () => import('./features/platform-admin/center-detail.page').then((m) => m.CenterDetailPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
