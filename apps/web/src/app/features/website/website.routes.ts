import type { Routes } from '@angular/router';

/**
 * «الموقع الإلكتروني» — a center's website builder (Phase 3; W5 owns everything under features/website/**). Mounted by
 * app.routes.ts (p3-0) inside the full Shell at `settings/website` (the address bar: `/admin/settings/website` under
 * the staff entry, `/settings/website` at the root), center hosts only, lazily: nothing here reaches the initial bundle.
 * W5 replaces these children (pages list, the page editor over shared/site-editor with the CENTER_BLOCK_CATALOG, the
 * theme gallery, the settings incl. the 404 / 503 texts and the canonical domain, teachers, groups, the inquiries'
 * shortcuts) and guards them with canEditSite / canPublishSite.
 */
export const WEBSITE_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./website-placeholder').then((m) => m.WebsitePlaceholder) },
];
