import { APP_WEB_TID, PEOPLE_TID, TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * The import wizard of every importable model (/m/:model/import; help 02 and 29): the four steps, the Excel template,
 * the file, then a centered card for what follows the upload (mapping, review, import) — those screens appear only
 * after a file is read. No perms: the import permission is the model's own (`<model>:import`); without it the page
 * shows «ليست لديك صلاحية الاستيراد هنا», the drop zone never appears and the tour never starts (`ready`).
 */
export const IMPORT_TOUR = defineTour({
  id: 'import',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/import',
  help: '/help/getting-started/import-students',
  ready: TID.import.drop,
  steps: [
    { id: 'steps', anchors: [TID.import.stepper], placement: 'bottom' },
    { id: 'template', anchors: [TID.import.downloadTemplate], placement: 'top' },
    { id: 'file', anchors: [TID.import.drop], placement: 'bottom' },
    centerStep('next'),
  ],
});

/**
 * «إعداداتي» (/settings/me; help 32): the profile card (photo, name, password), the three preference cards and their
 * save bar, the notifications and «أجهزتي». The notifications card and «أجهزتي» exist on center hosts only (the
 * console's /settings/me has neither, and no tours).
 */
export const MY_SETTINGS_TOUR = defineTour({
  id: 'my-settings',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/settings/me',
  help: '/help/admin/my-settings-and-devices',
  ready: PEOPLE_TID.me.language,
  steps: [
    { id: 'profile', anchors: [PEOPLE_TID.me.profile], placement: 'bottom' },
    { id: 'language', anchors: [PEOPLE_TID.me.language], placement: 'auto' },
    { id: 'appearance', anchors: [PEOPLE_TID.me.appearance], placement: 'auto' },
    { id: 'lists', anchors: [PEOPLE_TID.me.lists], placement: 'auto' },
    { id: 'notif', anchors: [PEOPLE_TID.me.notif], placement: 'auto' },
    { id: 'save', anchors: [TID.settings.save], placement: 'top' },
    { id: 'devices', anchors: [APP_WEB_TID.devices.panel], placement: 'top' },
  ],
});

/**
 * «اشتراك المركز» (/subscription; help 16): the owner's page (anyone else sees «هذه الصفحة متاحة لمالك المركز فقط»).
 * It renders in the full shell and in the paywall shell of a locked center. The pay step's target is whichever card
 * the state shows: the checkout (trial, reactivation), the open invoice, or a payment order in progress.
 */
export const SUBSCRIPTION_TOUR = defineTour({
  id: 'subscription',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/subscription',
  ownerOnly: true,
  help: '/help/subscription/subscription-and-payment',
  ready: TID.subscription.summary,
  steps: [
    { id: 'summary', anchors: [TID.subscription.summary], placement: 'bottom' },
    { id: 'plan', anchors: [TID.subscription.plans.card], placement: 'auto' },
    { id: 'pay', anchors: [TID.subscription.checkoutCard, TID.subscription.openInvoice, TID.subscription.cart.openOrder], placement: 'auto' },
    { id: 'details', anchors: [TID.subscription.details], placement: 'auto' },
    { id: 'invoices', anchors: [TID.subscription.invoices], placement: 'top' },
  ],
});

/**
 * «بطاقات الطلاب» (/print/cards?ids=|groupId=; help 04): opened from «طباعة بطاقة الطالب» / «طباعة بطاقات الطلاب» in a
 * new tab, OUTSIDE the shell (like the receipts) — the tour needs the trigger mounted on this page too. The API checks
 * student:read (the cards and the onboarding «طباعة» mark).
 */
export const CARDS_TOUR = defineTour({
  id: 'cards',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/print/cards',
  perms: ['student:read'],
  help: '/help/attendance/self-check-in-and-cards',
  ready: TID.cards.one,
  steps: [
    { id: 'card', anchors: [TID.cards.one], placement: 'auto' },
    { id: 'layout', anchors: [TID.cards.layouts], placement: 'bottom' },
    { id: 'hints', anchors: [TID.cards.hints], placement: 'bottom' },
    { id: 'print', anchors: [TID.cards.print], placement: 'bottom' },
  ],
});

export const DATA_TOURS: readonly TourDef[] = [IMPORT_TOUR, MY_SETTINGS_TOUR, SUBSCRIPTION_TOUR, CARDS_TOUR];
