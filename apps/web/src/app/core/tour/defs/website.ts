import { TID } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «الموقع الإلكتروني» — the center's website builder (features/website; help 13 «إنشاء موقع المركز ونشره», 31 «رابط المركز
 * والنطاق الخاص»). Who: `site:edit` or `site:publish` (websiteGuard; navCan makes them canEditSite / canPublishSite: never
 * a teacher-limited user); publishing steps need `site:publish`, editing steps `site:edit`.
 *
 * The tours are NOT gated on the center feature `website` (the site switched on): the builder is open to site:edit /
 * site:publish whether the site is on or not, and a center setting its site up for the first time is the one that needs
 * the tour. Only a step about the live site itself (its address) needs `website`.
 */
const SITE = ['site:edit', 'site:publish'] as const;
const EDIT = ['site:edit'] as const;
const PUBLISH = ['site:publish'] as const;
const HELP = '/help/website/center-website';

/** /settings/website «نظرة عامة» (the menu's «الموقع الإلكتروني», help 13 steps 1 and 7). */
export const WEBSITE_TOUR = defineTour({
  id: 'website',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website',
  perms: SITE,
  help: HELP,
  ready: TID.website.area('status'),
  steps: [
    { id: 'tabs', anchors: [TID.website.tabs], placement: 'auto' },
    { id: 'starter', anchors: [TID.website.starter], perms: EDIT, placement: 'bottom' },
    { id: 'status', anchors: [TID.website.area('status')], placement: 'bottom' },
    { id: 'link', anchors: [TID.website.viewSite], features: ['website'], placement: 'bottom' },
    { id: 'publish', anchors: [TID.website.publishSite], perms: PUBLISH, placement: 'top' },
    { id: 'enable', anchors: [TID.website.area('enable')], placement: 'top' },
  ],
});

/** /settings/website/theme «التصميم» (help 13 step 2). */
export const WEBSITE_THEME_TOUR = defineTour({
  id: 'website-theme',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website/theme',
  perms: SITE,
  help: HELP,
  ready: TID.website.area('gallery'),
  steps: [
    { id: 'gallery', anchors: [TID.website.area('gallery')], placement: 'bottom' },
    { id: 'colors', anchors: [TID.website.color('primary')], placement: 'auto' },
    { id: 'shape', anchors: [TID.website.radius('none')], placement: 'auto' },
    { id: 'contrast', anchors: [TID.website.contrast], placement: 'auto' },
    { id: 'save', anchors: [TID.website.themeApply], perms: EDIT, placement: 'top' },
  ],
});

/** /settings/website/pages «الصفحات» (help 13 steps 1 and 3). */
export const WEBSITE_PAGES_TOUR = defineTour({
  id: 'website-pages',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website/pages',
  perms: SITE,
  help: HELP,
  steps: [
    { id: 'pages', anchors: [TID.website.area('pages')], placement: 'auto' },
    { id: 'starter', anchors: [TID.website.starter], perms: EDIT, placement: 'auto' },
    { id: 'new', anchors: [TID.website.newPage], perms: EDIT, placement: 'bottom' },
    { id: 'add', anchors: [TID.website.area('add-pages')], perms: EDIT, placement: 'top' },
  ],
});

/**
 * /settings/website/pages/:id — the page editor (shared/site-editor, TID.cms.*): the sections, «إضافة قسم», the live
 * preview, the section's properties, the state, «معاينة على الهاتف», «سجل النشر», «نشر». Below 1100 px one pane shows at
 * a time: the sections and the properties then point at the panes switch.
 */
export const WEBSITE_PAGE_TOUR = defineTour({
  id: 'website-page',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website/pages/:id',
  perms: SITE,
  help: HELP,
  ready: TID.cms.status,
  steps: [
    { id: 'outline', anchors: [TID.cms.outline, TID.cms.panes], placement: 'auto' },
    { id: 'add', anchors: [TID.cms.addSection], perms: EDIT, placement: 'auto' },
    { id: 'preview', anchors: [TID.cms.preview], placement: 'auto' },
    { id: 'inspector', anchors: [TID.cms.inspector, TID.cms.panes], placement: 'auto' },
    { id: 'status', anchors: [TID.cms.status], placement: 'bottom' },
    { id: 'share', anchors: [TID.cms.shareLink], placement: 'bottom' },
    { id: 'history', anchors: [TID.cms.history], placement: 'bottom' },
    { id: 'publish', anchors: [TID.cms.publish], perms: PUBLISH, placement: 'bottom' },
  ],
});

/** /settings/website/teachers «المدرسون» (help 13 step 4; the tab also needs teacher:update). */
export const WEBSITE_TEACHERS_TOUR = defineTour({
  id: 'website-teachers',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website/teachers',
  perms: EDIT,
  help: HELP,
  ready: TID.website.area('teachers'),
  steps: [
    { id: 'list', anchors: [TID.website.area('teachers')], placement: 'auto' },
    { id: 'show', anchors: [TID.website.rowShow], placement: 'auto' },
    { id: 'edit', anchors: [TID.website.rowEdit], placement: 'auto' },
  ],
});

/** /settings/website/groups «المجموعات الدراسية» (help 13 step 5; the tab also needs group:update). */
export const WEBSITE_GROUPS_TOUR = defineTour({
  id: 'website-groups',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website/groups',
  perms: EDIT,
  help: HELP,
  ready: TID.website.area('groups-rules'),
  steps: [
    { id: 'rules', anchors: [TID.website.area('groups-rules')], placement: 'bottom' },
    { id: 'list', anchors: [TID.website.area('groups')], placement: 'auto' },
    { id: 'show', anchors: [TID.website.rowShow], placement: 'auto' },
    { id: 'edit', anchors: [TID.website.rowEdit], placement: 'auto' },
  ],
});

/** /settings/website/settings «الإعدادات» (help 13 step 6; the main domain: help 31). */
export const WEBSITE_SETTINGS_TOUR = defineTour({
  id: 'website-settings',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/website/settings',
  perms: SITE,
  help: HELP,
  ready: TID.website.area('settings-show'),
  steps: [
    { id: 'show', anchors: [TID.website.area('settings-show')], placement: 'auto' },
    { id: 'contact', anchors: [TID.website.area('settings-contact')], placement: 'auto' },
    { id: 'domain', anchors: [TID.website.area('settings-domain')], placement: 'auto' },
    { id: 'save', anchors: [TID.website.settingsSave], perms: EDIT, placement: 'top' },
  ],
});

export const WEBSITE_TOURS = [
  WEBSITE_TOUR, WEBSITE_THEME_TOUR, WEBSITE_PAGES_TOUR, WEBSITE_PAGE_TOUR, WEBSITE_TEACHERS_TOUR, WEBSITE_GROUPS_TOUR,
  WEBSITE_SETTINGS_TOUR,
] as const;
