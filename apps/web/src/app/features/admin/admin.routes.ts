import type { Routes } from '@angular/router';
import { requirePlatformPerm as can } from './platform-access';

/**
 * The platform console's own pages (platform host only: app.routes.ts mounts these with canMatch platformHostOnly,
 * inside the shell; under the `/admin` base, so `dashboard` is /admin/dashboard). OWNER: W1. Every page is its own lazy
 * chunk; the generic engine lists stay at /m/<model> (centers /m/tenant, the record forms /m/<model>/<id>).
 * The CMS editor lives under `content` (features/admin/content/content.routes.ts, W2).
 */
export const ADMIN_ROUTES: Routes = [
  // every page checks the member's role (platform-perms.ts) like the menu; the dashboard is every role's home
  { path: 'dashboard', loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.AdminDashboardPage) },
  // centers: the list is the engine (/m/tenant, its form is FORM_OVERRIDES.tenant = CenterDetailPage)
  { path: 'centers/new', canActivate: [can('tenant:provision')], loadComponent: () => import('./centers/create-center.page').then((m) => m.CreateCenterPage) },
  { path: 'centers/:id', canActivate: [can('tenant:read')], loadComponent: () => import('./centers/center-detail.page').then((m) => m.CenterDetailPage) },
  { path: 'subscriptions', canActivate: [can('saas-subscription:read')], loadComponent: () => import('./subscriptions/subscriptions.page').then((m) => m.SubscriptionsPage) },
  { path: 'plans', canActivate: [can('saas-plan:read')], loadComponent: () => import('./plans/plans.page').then((m) => m.PlansPage) },
  { path: 'plans/new', canActivate: [can('saas-plan:create')], loadComponent: () => import('./plans/plan-edit.page').then((m) => m.PlanEditPage), data: { id: 'new' } },
  { path: 'plans/:id', canActivate: [can('saas-plan:read')], loadComponent: () => import('./plans/plan-edit.page').then((m) => m.PlanEditPage) },
  { path: 'leads', canActivate: [can('lead:read')], loadComponent: () => import('./leads/leads.page').then((m) => m.LeadsPage) },
  { path: 'leads/board', canActivate: [can('lead:read')], loadComponent: () => import('./leads/leads-board.page').then((m) => m.LeadsBoardPage) },
  { path: 'leads/:id', canActivate: [can('lead:read')], loadComponent: () => import('./leads/lead.page').then((m) => m.LeadPage) },
  { path: 'signups', canActivate: [can('signup:read')], loadComponent: () => import('./signups/signups.page').then((m) => m.SignupsPage) },
  { path: 'settings', pathMatch: 'full', redirectTo: 'settings/signup' },
  { path: 'settings/:section', canActivate: [can('settings:platform', 'integrations:test')], loadComponent: () => import('./settings/platform-settings.page').then((m) => m.PlatformSettingsPage) },
  { path: 'staff', canActivate: [can('staff:manage')], loadComponent: () => import('./staff/staff.page').then((m) => m.StaffPage) },
  { path: 'audit', canActivate: [can('platform-audit:read')], loadComponent: () => import('./audit/audit.page').then((m) => m.AuditPage) },
  { path: 'health', canActivate: [can('ops-alert:read', 'tenant:provision')], loadComponent: () => import('./health/health.page').then((m) => m.HealthPage) },
  // «معالجة الفيديو» / «استهلاك التعلّم» (Phase 9b, video-core L-C2): reading the centers (tenant:read); the job actions are tenant:provision
  { path: 'learning/video', canActivate: [can('tenant:read')], loadComponent: () => import('./learning/video-jobs.page').then((m) => m.AdminVideoJobsPage) },
  { path: 'learning/usage', canActivate: [can('tenant:read')], loadComponent: () => import('./learning/learning-usage.page').then((m) => m.AdminLearningUsagePage) },
  // «الأمان» (A4): the signed-in member's own two-step verification — every role
  { path: 'security', loadComponent: () => import('./security/security.page').then((m) => m.SecurityPage) },
  // «فواتير الاشتراكات» (Phase 2, W4): the billing screens in their own layout; an invoice opens at /m/saas-invoice/:id
  {
    path: 'billing', canActivate: [can('saas-invoice:read')], loadComponent: () => import('./billing/billing-layout').then((m) => m.BillingLayout),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'invoices' },
      { path: 'invoices', loadComponent: () => import('./billing/billing-lists.page').then((m) => m.BillingInvoicesPage) },
      // cart payments (W2): the orders; an order opens at /m/saas-order/:id
      { path: 'orders', canActivate: [can('saas-order:read')], loadComponent: () => import('./billing/billing-lists.page').then((m) => m.BillingOrdersPage) },
      { path: 'payments', loadComponent: () => import('./billing/billing-lists.page').then((m) => m.BillingPaymentsPage) },
      { path: 'revenue', loadComponent: () => import('./billing/revenue.page').then((m) => m.BillingRevenuePage) },
      { path: 'aging', loadComponent: () => import('./billing/aging.page').then((m) => m.BillingAgingPage) },
      { path: 'reconciliation', loadComponent: () => import('./billing/reconciliation.page').then((m) => m.BillingReconciliationPage) },
    ],
  },
];
