import { TID, WA_TID, type TourDef } from '@ecms/shared';
import { defineTour } from './helpers';

/**
 * «إعدادات المركز» itself (/settings/center/:section; help 20): the section list and the save bar. Every section's own
 * tour (`settings-<key>`, here and in settings-extra.ts) sets `extends: 'settings'`, so these two steps come first the
 * first time a section is opened, and on every replay. No perms: the page lists only the sections the user may open.
 */
export const SETTINGS_TOUR = defineTour({
  id: 'settings',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/center/:section',
  help: '/help/admin/center-settings',
  ready: TID.settings.tabs,
  steps: [
    { id: 'sections', anchors: [TID.settings.tabs], placement: 'auto' },
    // the section card's save bar (savable sections; LMS, portal and WhatsApp Business name their own button)
    { id: 'save', anchors: [TID.settings.save, TID.lms.settings.save, TID.portalAdmin.save, WA_TID.save], placement: 'top' },
  ],
});

export const SETTINGS_TOURS: readonly TourDef[] = [SETTINGS_TOUR];
