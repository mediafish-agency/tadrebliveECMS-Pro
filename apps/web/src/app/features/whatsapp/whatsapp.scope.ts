import { provideTranslocoScope } from '@jsverse/transloco';

/**
 * OWNER: W1 (Phase 5). The `whatsapp` i18n scope (public/i18n/whatsapp/{ar,en}.json; keys `whatsapp.*`): the settings
 * section «واتساب للأعمال», the send buttons' status chips and fallbacks, the login link dialog's direct send. A screen
 * that sends through WaSendService provides it (its toasts and the «إرسال مرة أخرى» question read it).
 */
export const WHATSAPP_SCOPE = provideTranslocoScope('whatsapp');
