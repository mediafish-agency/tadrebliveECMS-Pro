import { inject, type Type } from '@angular/core';
import { canManagePcs, canManagePortal, canManageWhatsApp, userCan, WA_SETTINGS_SECTION, type PermUser } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { CenterResetStore } from './center-reset.store';

/**
 * OWNER: the step-0 leads (p4-0, wa-0). The center-settings SECTION REGISTRY SLOT: sections a later phase adds to
 * /settings/center/:section without editing the page (center-settings.page.ts merges them after its own). Each one is
 * a lazy component (its own chunk), shown only while `visible()` (an injection-context read of signals) and for the
 * users `allowed()` lets in. Its tab title / hint come from the `settings` scope (`settings.center.sections|hints.<key>`).
 * A work package fills ITS section's file and never edits this list (a change goes through the lead).
 */
export interface ExtraSettingsSection {
  key: string;
  /** a Taiga icon name without the `@tui.` prefix */
  icon: string;
  allowed: (user: PermUser | null) => boolean;
  visible: () => boolean;
  /**
   * Whether `visible()` still waits for an answer (an API call): a link straight to the section then waits for it
   * instead of falling back to the first section. Absent = never (the visibility is known at boot).
   */
  pending?: () => boolean;
  load: () => Promise<Type<unknown>>;
}

export const EXTRA_SETTINGS_SECTIONS: readonly ExtraSettingsSection[] = [
  /**
   * «بوابة الطلاب وأولياء الأمور» (Phase 4, W7's section, portal:manage, never a teacher-limited user): the switch, the
   * processor notice (the owner accepts it), the sections, money, SMS, the daily code cap, «تسجيل الخروج من جميع الأجهزة».
   * Only once the platform made the portal available to the center.
   */
  {
    key: 'portal',
    icon: 'smartphone',
    allowed: (u) => canManagePortal(u),
    visible: () => inject(AppContext).portal().available,
    load: () => import('./portal.section').then((m) => m.PortalSection),
  },
  /**
   * «واتساب للأعمال» (Phase 5, W1's section, whatsapp:manage, never a teacher-limited user): the center's own WhatsApp
   * Business number, its templates, automatic sends and inbox switch. Only once the platform made it available.
   */
  {
    key: WA_SETTINGS_SECTION,
    icon: 'message-circle-more',
    allowed: (u) => canManageWhatsApp(u),
    visible: () => inject(AppContext).whatsapp() !== null,
    load: () => import('./whatsapp-business.section').then((m) => m.WhatsappBusinessSection),
  },
  /**
   * «تطبيق المحمول» (Phase 8, P8-W's section, settings:center): the «ECMS Pro» app — the center's printable poster (a QR to
   * `https://<primary host>/app`), pairing a self check-in tablet, push. Only while the platform made the app available
   * to the center (AppContext.app(); the OFF invariant).
   */
  {
    key: 'app',
    icon: 'tablet-smartphone',
    allowed: (u) => userCan(u, 'settings:center'),
    visible: () => inject(AppContext).app() !== null,
    load: () => import('./mobile-app.section').then((m) => m.MobileAppSection),
  },
  /**
   * «أجهزة الكمبيوتر» (D1, desktop.ts; pc:manage, never a teacher-limited user): approving the center's PCs for the desktop
   * app, their last contact and version, revoking. On center hosts; it gates nothing online.
   */
  {
    key: 'pcs',
    icon: 'monitor',
    allowed: (u) => canManagePcs(u),
    visible: () => !inject(AppContext).isPlatform(),
    load: () => import('./pcs.section').then((m) => m.PcsSection),
  },
  /**
   * «إعادة تهيئة بيانات المركز» (center-wipe.ts, the owner only): the danger zone of a fresh start — what goes, what stays,
   * then the warnings, the typed slug and a one-time code to the owner's mobile (reset.dialog.ts). Only while the platform
   * offers it (`centerReset.owner`: GET API.centerReset.info answers enabled; asked once, for the owner only). Last.
   */
  {
    key: 'reset',
    icon: 'rotate-ccw',
    allowed: (u) => !!u?.isOwner,
    visible: () => {
      if (inject(AppContext).isPlatform()) return false;
      const store = inject(CenterResetStore);
      store.ensure();
      return store.enabled();
    },
    pending: () => {
      if (inject(AppContext).isPlatform()) return false;
      const store = inject(CenterResetStore);
      store.ensure();
      return store.pending();
    },
    load: () => import('./reset.section').then((m) => m.CenterResetSection),
  },
];
