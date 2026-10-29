import type { Routes } from '@angular/router';

/**
 * «الكتب والمذكرات» pages under /books (inventory.ts; app.routes lazy-loads this file). The items, orders, moves and
 * suppliers are the engine's lists and forms (/m/inv-*; the order page is FORM_OVERRIDES['inv-order']).
 */
export const INVENTORY_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: '/m/inv-item' },
  // «استلام بضاعة» (stock:manage)
  { path: 'receive', loadComponent: () => import('./receive/receive.page').then((m) => m.ReceivePage) },
  // «الجرد»: the counts, and one count (stock:manage; inv-count:read reads)
  { path: 'counts', loadComponent: () => import('./counts/counts.page').then((m) => m.CountsPage) },
  { path: 'counts/:id', loadComponent: () => import('./counts/count.page').then((m) => m.CountPage) },
  // «التقارير» (inv-item:read; cost columns with report:finance)
  { path: 'reports', loadComponent: () => import('./reports/reports.page').then((m) => m.ReportsPage) },
];
