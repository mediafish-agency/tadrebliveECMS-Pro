/**
 * Delivery channels of a reminder. Today only 'wa_link' exists: the staff member's browser opens
 * https://wa.me/<number>?text=… and they press send in WhatsApp, so the server only records the message.
 *
 * Adding a WhatsApp Business API sender later = one more ReminderSender ('wa_api') that calls the provider in
 * `deliver()` (render the text server-side with renderTemplate/absenceReminderVars/dueReminderVars from
 * @ecms/shared), picked per center (e.g. a center_settings column), and a status/provider-id column on
 * reminder_log (additive migration). The list endpoints and lastSentAt logic stay as they are.
 */
import type { ReminderChannel, ReminderKind } from '@ecms/shared';

export interface OutgoingReminder {
  kind: ReminderKind;
  studentId: number;
  /** E.164 */
  phone: string;
  message: string;
}

export interface DeliveryResult {
  /** 'recorded' = a person sends it from their own WhatsApp (wa.me); a provider would answer 'sent' / 'failed' */
  status: 'recorded' | 'sent' | 'failed';
  providerMessageId?: string;
}

export interface ReminderSender {
  readonly channel: ReminderChannel;
  deliver(reminder: OutgoingReminder): Promise<DeliveryResult>;
}

/** One-tap wa.me links: nothing to deliver server-side. */
export const waLinkSender: ReminderSender = {
  channel: 'wa_link',
  deliver: () => Promise.resolve({ status: 'recorded' }),
};
