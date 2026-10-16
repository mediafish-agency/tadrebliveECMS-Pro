/**
 * The Phase 6 mock screens (docs/PHASE6-MARKETING-PLAN.md «Contract»): the «محادثات واتساب» inbox, the guardian's phone
 * with an absence message from the center's own number, a center's own website, the guardian portal and «اشتراك
 * المركز». Same rules as screens.ts: the `.ui` element of each screen, drawn `--w` × `--h` em (1em = 10px), static
 * markup authored here, never data (index.ts wraps them with trusted()). Fictitious data only: «مركز النور التعليمي»,
 * «يوسف أحمد محمود», `alnour.ecms.tadreb.live`.
 */
import type { L } from '@ecms/shared';

const placeholder = (name: string, w: number, h: number): string =>
  `<div class="ui p6-ph" style="--w:${w};--h:${h}"><b>${name}</b></div>`;

/** «محادثات واتساب» (/chat): the conversation list, a thread, the 24-hour window note, the composer. */
export const CHAT_UI: L = { ar: placeholder('محادثات واتساب', 100, 60), en: placeholder('WhatsApp chats', 100, 60) };

/** The guardian's phone: an absence message from the center's own number with its ticks. */
export const WA_STATUS_UI: L = { ar: placeholder('رسالة غياب', 28, 56), en: placeholder('Absence message', 28, 56) };

/** A center's own website at alnour.ecms.tadreb.live. */
export const CENTER_SITE_UI: L = { ar: placeholder('موقع المركز', 100, 60), en: placeholder('Center website', 100, 60) };

/** The guardian portal on a phone. */
export const PORTAL_UI: L = { ar: placeholder('بوابة ولي الأمر', 28, 56), en: placeholder('Guardian portal', 28, 56) };

/** «اشتراك المركز» (/subscription). */
export const SUBSCRIPTION_UI: L = { ar: placeholder('اشتراك المركز', 100, 60), en: placeholder('Subscription', 100, 60) };

/** What each Phase 6 drawing shows (the figure's accessible name). */
export const P6_LABELS = {
  chat: {
    ar: 'صندوق «محادثات واتساب» في ECMS Pro: قائمة المحادثات ومحادثة مع ولي أمر رد على رسالة غياب',
    en: 'The ECMS Pro “WhatsApp chats” inbox: the conversation list and a thread with a guardian who replied to an absence message',
  },
  waStatus: {
    ar: 'رسالة غياب من رقم المركز نفسه على هاتف ولي الأمر، وحالاتها: تم الإرسال، تم التسليم، تمت القراءة',
    en: 'An absence message from the center’s own number on the guardian’s phone, with its ticks: sent, delivered, read',
  },
  centerSite: {
    ar: 'موقع مركز النور التعليمي على alnour.ecms.tadreb.live: الواجهة والكورسات والمدرسون والتواصل',
    en: 'Al Nour Education Center’s website at alnour.ecms.tadreb.live: the hero, courses, teachers and contact',
  },
  portal: {
    ar: 'بوابة ولي الأمر على الهاتف: حضور الطالب ودرجاته ومصروفاته المستحقة',
    en: 'The guardian portal on a phone: the student’s attendance, marks and fees due',
  },
  subscription: {
    ar: 'صفحة «اشتراك المركز»: الباقة والتجديد القادم والدفع الآن عبر فوري',
    en: 'The “Center subscription” page: the plan, the next renewal and paying now with Fawry',
  },
} as const satisfies Record<string, L>;
