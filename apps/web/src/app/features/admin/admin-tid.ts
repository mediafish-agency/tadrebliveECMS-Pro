import { TID } from '@ecms/shared';

/**
 * Test ids of the /admin console: `TID.admin` (shared, p1-0) plus the ones W1's pages need beyond it. The extras are
 * proposed for `TID.admin` in packages/shared/src/testids.ts (W1's report); until the lead adds them they live here,
 * with the same values, so e2e can already use them through this object.
 */
export const ADMIN_TID = {
  ...TID.admin,
  /* dashboard */
  funnel: 'admin-funnel', leadsByStatus: 'admin-leads-by-status', webVitals: 'admin-web-vitals', series: 'admin-series',
  /* centers: the create-center choice (TID.admin.founding / trial are its two options) and the subscription panel */
  subscriptionState: 'admin-subscription-state', timeline: 'admin-subscription-timeline', overrideSubmit: 'admin-override-submit', overrideRefused: 'admin-override-refused',
  /* plans & prices */
  planRow: (id: number) => `admin-plan-${id}`, planPreview: 'admin-plan-preview', previewPeriod: (p: string) => `admin-preview-${p}`,
  priceAdd: 'admin-price-add', pricePeriod: 'admin-price-period', priceAmount: 'admin-price-amount', priceSubmit: 'admin-price-submit',
  priceHistory: 'admin-price-history',
  /* leads */
  leadsExport: 'admin-leads-export', leadConvert: 'admin-lead-convert', leadActivityBody: 'admin-lead-activity-body',
  leadActivityKind: 'admin-lead-activity-kind', leadActivityAdd: 'admin-lead-activity-add', leadTimeline: 'admin-lead-timeline',
  leadStatus: 'admin-lead-status',
  /* signups */
  signupReason: 'admin-signup-reason', signupConfirm: 'admin-signup-confirm',
  /* settings */
  settingsTab: (key: string) => `admin-settings-tab-${key}`, odooPingResult: 'admin-odoo-ping-result', odooTestPhone: 'admin-odoo-test-phone',
  odooTestResult: 'admin-odoo-test-result',
  /* staff */
  staffName: 'admin-staff-name', staffEmail: 'admin-staff-email', staffPhone: 'admin-staff-phone', staffSubmit: 'admin-staff-submit',
  staffPassword: 'admin-staff-password', staffRow: (id: number) => `admin-staff-${id}`, staffMenu: (id: number) => `admin-staff-menu-${id}`, staffReset: (id: number) => `admin-staff-reset-${id}`,
  staffRoleChange: (id: number) => `admin-staff-role-${id}`, staffArchive: (id: number) => `admin-staff-archive-${id}`,
  /* audit and health */
  auditDetails: 'admin-audit-details', health: (part: string) => `admin-health-${part}`,
} as const;
