import { inject, isDevMode } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { AppContext } from './core/context/app-context';
import { billingOnlyAccess, centerHostOnly, consoleOnly, platformHostOnly, signupHostGuard } from './core/context/host-guards';
import { authGuard, guestGuard } from './core/auth/auth.guard';
import { homeRedirectGuard } from './core/auth/home';
import { kioskGuard, kioskLockGuard, posGuard } from './core/auth/kiosk-lock.guard';
import { unsavedChangesGuard } from './engine/form/pending-changes';

/**
 * One build serves every host. Platform-only and center-only screens guard themselves via AppContext.
 * Route owners: F1 = shell/login/settings/platform, F2 = engine (/m/:model...), F3 = import/attendance/payments/dashboard.
 * Sales & marketing (p1-0 skeleton, docs/SAAS-DESIGN.md §1.3): `signup` (W3, platform host only, full redirect from a
 * center host), the ONE `subscription` route (W3/W4, center hosts), and two lazy seams on the platform host that their
 * owners fill without touching this file — ADMIN_ROUTES (W1: dashboard, settings/:section, centers, plans, leads…) and
 * CONTENT_ROUTES (W2: the CMS editor under content/). Under the /admin base every path here is /admin/<path>.
 * Phase 2 seam (p2-0, docs/SAAS-DESIGN.md §4.3): a center in `billing_only` (locked / ended) matches the paywall block
 * first — the minimal PaywallShell (core/layout/paywall-shell.ts, B2) with the same SubscriptionPage, every other path
 * redirected to `subscription` — so it never builds the full Shell (no SSE, badges or LMS status). Full and read_only
 * centers keep `subscription` inside the full Shell. Only the public pages above it (login, download, signup, /r, /s)
 * stay reachable.
 * Phase 3 seam (p3-0): `settings/website` → WEBSITE_ROUTES (W5's builder, center hosts, lazy). The staff entry of a
 * center whose website is on is `/admin` (core/auth/landing.ts staffEntryHref); every route here stays as it is.
 * Phase 4 seam (p4-0): `portal` → PORTAL_ROUTES (W6's student and guardian portal, center hosts, lazy): above the
 * paywall block and outside every staff shell — no staff guard, no staff session (SESSION_FREE_PATH), no staff chunk on
 * its path. Staff link to it with ABSOLUTE URLs (`https://<host>/portal/…`, full page loads): under the `/admin` base a
 * router link would make `/admin/portal`.
 * Phase 5 seam (wa-0): `chat` → CHAT_ROUTES (W2's WhatsApp inbox, center hosts, inside the shell, lazy).
 * Phase 9 seams (p9-0): `learning` → LEARNING_ROUTES («التعلّم»'s staff screens, L-W2: center hosts, inside the shell,
 * lazy; home unless the boot carries `learning` and the user canSeeLearning) and `print/learning` →
 * LEARNING_PRINT_ROUTES (the quiz and credential slips, outside the shell like the receipts). The learner area is the
 * portal's `learn` (features/portal/portal.routes.ts → LEARN_ROUTES, L-W3).
 * Cart payments (docs/CART-PAYMENTS-PLAN.md §C): `subscription` loads SUBSCRIPTION_ROUTES (features/subscription/
 * subscription.routes.ts: the page plus checkout/:ref, pay/:ref/<method>, result/:ref) in BOTH the paywall block and the
 * full Shell, so a locked center pays from the paywall; each payment page is its own lazy chunk.
 * Phase 7 (docs/PHASE7-PLAN.md §A.3): the console on its own host. `consoleOnly` comes first on every signed-in route
 * and on login: on the marketing host after the move it is a full page load to the console's origin (Caddy already
 * 308s the console's paths there; this covers in-app navigation from /signup or /download). platformHostOnly is the
 * console's host (AppContext.isConsole).
 */
export const routes: Routes = [
  // DEV-ONLY design system showcase (docs/DESIGN.md); not linked anywhere, and no route at all in a production build.
  ...(isDevMode() ? [{ path: 'design', loadComponent: () => import('./features/design/design-showcase.page').then((m) => m.DesignShowcasePage) }] : []),
  { path: 'login', canActivate: [consoleOnly, guestGuard], loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage) },
  // «نسيت كلمة المرور؟» of a center OWNER (a one-time code to the owner's own mobile, then a new password): center hosts
  // only, signed out only; above the paywall block, so a locked center's owner reaches it too
  {
    path: 'forgot-password', canMatch: [centerHostOnly], canActivate: [consoleOnly, guestGuard],
    loadComponent: () => import('./features/auth/forgot-password.page').then((m) => m.ForgotPasswordPage),
  },
  // «إعادة تهيئة بيانات المركز» (center-wipe.ts): the owner, signed out by the reset, waits here until the center answers
  // again, then signs in (/login?centerReset=1). Center hosts; no session (the reset ended every one); above the paywall block
  { path: 'reset-progress', canMatch: [centerHostOnly], loadComponent: () => import('./features/auth/reset-progress.page').then((m) => m.ResetProgressPage) },
  // Public «تطبيق الكمبيوتر» page on every host (platform and centers), signed in or not: reads /downloads/manifest.json.
  { path: 'download', loadComponent: () => import('./features/download/download.page').then((m) => m.DownloadPage) },
  { path: 'downloads', redirectTo: 'download' }, // the installers' folder itself (Caddy serves only /downloads/<file>)
  // «إنشاء حساب لمركزك» (W3): platform host only — a center host is sent to the platform's /signup by a full page load
  { path: 'signup', canActivate: [signupHostGuard], loadComponent: () => import('./features/signup/signup.page').then((m) => m.SignupPage) },
  // The receipt behind a printed QR: public (no guard, no shell, no session restore: see SESSION_FREE_PATH)
  { path: 'r/:token', loadComponent: () => import('./features/payments/receipt-pages').then((m) => m.PublicReceiptPage) },
  // A student's results «الدرجات» (the link in the marks WhatsApp messages): public, like /r/:token
  { path: 's/:token', loadComponent: () => import('./features/marks/public-results.page').then((m) => m.PublicResultsPage) },
  // «بوابة الطلاب وأولياء الأمور» (Phase 4, W6): its own lazy shell and session; closed → the neutral page
  { path: 'portal', canMatch: [centerHostOnly], loadChildren: () => import('./features/portal/portal.routes').then((m) => m.PORTAL_ROUTES) },
  // «تطبيق ECMS Pro للمحمول» (Phase 8, P8-W): `/app` and `/app/pair` (APP_SPA_PATHS, the App Links paths): public, lazy
  { path: 'app', canMatch: [centerHostOnly], loadChildren: () => import('./features/app-landing/app-landing.routes').then((m) => m.APP_LANDING_ROUTES) },
  // «اشتراك المركز» paywall (Phase 2): a `billing_only` center reaches only the subscription page, in the minimal shell
  {
    path: '',
    canMatch: [billingOnlyAccess],
    canActivate: [consoleOnly, authGuard],
    loadComponent: () => import('./core/layout/paywall-shell').then((m) => m.PaywallShell),
    children: [
      // the page and its payment pages (cart payments: checkout / pay / result), SUBSCRIPTION_ROUTES as in the full Shell
      { path: 'subscription', loadChildren: () => import('./features/subscription/subscription.routes').then((m) => m.SUBSCRIPTION_ROUTES) },
      { path: '**', redirectTo: 'subscription' },
    ],
  },
  { path: 'print/receipt/:id', canActivate: [consoleOnly, authGuard], loadComponent: () => import('./features/payments/receipt-pages').then((m) => m.ReceiptPage) },
  { path: 'print/cards', canActivate: [consoleOnly, authGuard], loadComponent: () => import('./features/pos/cards/cards.page').then((m) => m.CardsPage) }, // «بطاقة الطالب» ?ids=|groupId=
  // «إيصال استرداد» (the API checks payment:refund or refund:read)
  { path: 'print/refund/:id', canActivate: [consoleOnly, authGuard], loadComponent: () => import('./features/payments/receipt-pages').then((m) => m.RefundVoucherPage) },
  // «إيصال تسليم» / «إيصال بيع» of a book order without a student receipt (?cashSaleId= a walk-in return; inv-order:read | book:sell)
  { path: 'print/book-slip/:orderId', canMatch: [centerHostOnly], canActivate: [consoleOnly, authGuard], loadComponent: () => import('./features/inventory/slip/book-slip.page').then((m) => m.BookSlipPage) },
  // «طباعة الملصقات» of «الكتب والمذكرات» (?ids=1,2&copies=n&layout=a4|thermal50x25|thermal40x30; the API checks inv-item:read)
  { path: 'print/labels', canMatch: [centerHostOnly], canActivate: [consoleOnly, authGuard], loadComponent: () => import('./features/inventory/labels/labels.page').then((m) => m.LabelsPage) },
  // «إذن صرف» / «إذن قبض» / «إذن تحويل» of «الحسابات» (the API checks the recorder, acc:read or expense:approve)
  { path: 'print/acc-voucher/:kind/:id', canMatch: [centerHostOnly], canActivate: [consoleOnly, authGuard], loadComponent: () => import('./features/accounting/print/cash-voucher.page').then((m) => m.CashVoucherPage) },
  // «التعلّم» (Phase 9, L-W2): /print/learning/quiz/:id (?form=A|B&key=1) and /print/learning/credentials?ids= — lazy
  { path: 'print/learning', canMatch: [centerHostOnly], canActivate: [consoleOnly, authGuard], loadChildren: () => import('./features/learning/print/learning-print.routes').then((m) => m.LEARNING_PRINT_ROUTES) },
  // The reception screen «شاشة الاستقبال» (any of POS_PERMS) and the self check-in device «جهاز الحضور الذاتي»
  // (kiosk:checkin): full screen, outside the shell, each in its own lazy chunk.
  { path: 'pos', canActivate: [consoleOnly, authGuard, posGuard], loadComponent: () => import('./features/pos/pos.page').then((m) => m.PosPage) },
  { path: 'kiosk', canActivate: [consoleOnly, authGuard, kioskGuard], loadComponent: () => import('./features/pos/kiosk.page').then((m) => m.KioskPage) },
  {
    path: '',
    // a kiosk-only device account never sees the app: back to /kiosk
    canActivate: [consoleOnly, authGuard, kioskLockGuard],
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
      // «اشتراك المركز»: the one subscription route (center hosts; the page is the owner's) and its payment pages
      // (cart payments, docs/CART-PAYMENTS-PLAN.md §C: checkout/:ref, pay/:ref/<method>, result/:ref — SUBSCRIPTION_ROUTES)
      { path: 'subscription', canMatch: [centerHostOnly], loadChildren: () => import('./features/subscription/subscription.routes').then((m) => m.SUBSCRIPTION_ROUTES) },
      // «محادثات واتساب» (Phase 5): the WhatsApp inbox, a lazy seam W2 fills (features/chat/chat.routes.ts; open only while the
      // center's inbox is on and for canReadChat users)
      { path: 'chat', canMatch: [centerHostOnly], loadChildren: () => import('./features/chat/chat.routes').then((m) => m.CHAT_ROUTES) },
      // «التعلّم» (Phase 9): the staff screens, a lazy seam L-W2 fills (features/learning/learning.routes.ts; open only while
      // the platform made learning available and for canSeeLearning users)
      { path: 'learning', canMatch: [centerHostOnly], loadChildren: () => import('./features/learning/learning.routes').then((m) => m.LEARNING_ROUTES) },
      // «الكتب والمذكرات» (inventory.ts): receiving, stock counts, reports (features/inventory/inventory.routes.ts); the items,
      // orders, moves and suppliers are the engine's lists (/m/inv-*)
      { path: 'books', canMatch: [centerHostOnly], loadChildren: () => import('./features/inventory/inventory.routes').then((m) => m.INVENTORY_ROUTES) },
      // «الحسابات» (accounting.ts): reports, the chart, treasuries and shifts, the journal, new expenses / other income, the
      // settings (features/accounting/accounting.routes.ts); the documents' lists are the engine's (/m/expense, /m/income, …)
      { path: 'accounting', canMatch: [centerHostOnly], loadChildren: () => import('./features/accounting/accounting.routes').then((m) => m.ACCOUNTING_ROUTES) },
      // «الموقع الإلكتروني» (Phase 3): the center's website builder, a lazy seam W5 fills (features/website/website.routes.ts)
      { path: 'settings/website', canMatch: [centerHostOnly], loadChildren: () => import('./features/website/website.routes').then((m) => m.WEBSITE_ROUTES) },
      // the platform console's pages (platform host only): the CMS editor, then everything else W1 adds
      { path: 'content', canMatch: [platformHostOnly], loadChildren: () => import('./features/admin/content/content.routes').then((m) => m.CONTENT_ROUTES) },
      { path: '', canMatch: [platformHostOnly], loadChildren: () => import('./features/admin/admin.routes').then((m) => m.ADMIN_ROUTES) },
    ],
  },
  { path: '**', redirectTo: '' },
];
