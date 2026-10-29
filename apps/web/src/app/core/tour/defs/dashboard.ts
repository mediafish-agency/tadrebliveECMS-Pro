import { TID } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * The home page «الرئيسية» (help 19 «الصفحة الرئيسية ومؤشراتها»). Money steps follow the page's own rule (showMoney:
 * report:finance / payment:read / payment:collect, never a teacher-limited user — navCan drops payment:* for them).
 */
export const DASHBOARD_TOUR = defineTour({
  id: 'dashboard',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/',
  help: '/help/getting-started/dashboard',
  ready: TID.dashboard.kpis,
  steps: [
    { id: 'hello', anchors: [TID.dashboard.hello], placement: 'bottom' },
    { id: 'kpis', anchors: [TID.dashboard.kpis], placement: 'bottom' },
    { id: 'quick', anchors: [TID.dashboard.quick], placement: 'bottom' },
    { id: 'onboarding', anchors: [TID.onboarding.card], ownerOnly: true, placement: 'bottom' },
    { id: 'sessions', anchors: [TID.dashboard.sessions], placement: 'auto' },
    { id: 'overdue', anchors: [TID.dashboard.overdue], perms: ['report:finance', 'payment:read', 'payment:collect'], placement: 'auto' },
    { id: 'chart', anchors: [TID.dashboard.chart], perms: ['report:finance', 'payment:read', 'payment:collect'], placement: 'top' },
  ],
});
