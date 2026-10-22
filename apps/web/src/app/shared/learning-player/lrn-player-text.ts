/**
 * OWNER: player-embeds (Phase 9b, W4). The protected player's texts (Egyptian MSA, docs/ARABIC-STYLE.md). The player is
 * shared by the portal's lesson page and the staff preview, so it carries its own texts (no translation scope). The
 * refusals of the API come from LEARNING_ERRORS (@ecms/shared learning/errors.ts) word for word; the learner's notice
 * under the player is docs/PHASE9-LMS-PLAN.md §6.8's, which the owner approves with the protection copy.
 */
import type { L } from '@ecms/shared';

const l = (ar: string, en: string): L => ({ ar, en });

export const LRN_PLAYER_TEXT = {
  play: l('تشغيل الفيديو', 'Play the video'),
  pause: l('إيقاف مؤقت', 'Pause'),
  resume: l('متابعة التشغيل', 'Resume'),
  back10: l('رجوع 10 ثوانٍ', 'Back 10 seconds'),
  forward10: l('تقديم 10 ثوانٍ', 'Forward 10 seconds'),
  seek: l('موضع التشغيل', 'Playback position'),
  speed: l('سرعة التشغيل', 'Playback speed'),
  quality: l('الجودة', 'Quality'),
  auto: l('تلقائي', 'Auto'),
  fullscreen: l('ملء الشاشة', 'Full screen'),
  exitFullscreen: l('الخروج من ملء الشاشة', 'Exit full screen'),
  loading: l('جارٍ التحميل…', 'Loading…'),
  player: l('مشغّل الفيديو المحمي', 'Protected video player'),
  /** §6.8, the learner's notice under the player */
  notice: l(
    'هذا الفيديو محمي، وتظهر عليه بيانات حسابك. مشاركة الحساب أو تسجيل الفيديو مخالفة لشروط المركز.',
    'This video is protected and shows your account’s details. Sharing your account or recording the video breaks the center’s terms.',
  ),
  staffNotice: l('معاينة: تظهر العلامة المائية باسمك كما تظهر للطالب باسمه.', 'Preview: the watermark shows your name, as it shows the student’s.'),
  views: l('مرات المشاهدة: {{used}} من {{max}}', 'Views: {{used}} of {{max}}'),
  ended: l('تم تسجيل مشاهدتك.', 'Your viewing has been recorded.'),
  devices: l('الأجهزة المسجّلة', 'Registered devices'),
  // the stops
  takenOverAction: l('المشاهدة على هذا الجهاز', 'Watch on this device'),
  restart: l('إعادة التشغيل', 'Play again'),
  retry: l('إعادة المحاولة', 'Try again'),
  reload: l('إعادة تحميل الصفحة', 'Reload the page'),
  tamper: l(
    'توقّف الفيديو لأن العلامة المائية أُخفيت أو تغيّرت. أعد تحميل الصفحة لمتابعة المشاهدة.',
    'The video stopped because the watermark was hidden or changed. Reload the page to continue watching.',
  ),
  network: l('تعذّر تحميل الفيديو. تحقق من الاتصال ثم أعد المحاولة.', 'The video could not be loaded. Check your connection, then try again.'),
  unsupported: l(
    'لا يدعم هذا المتصفح تشغيل الفيديو المحمي. حدّث المتصفح أو افتح الدرس في متصفح آخر.',
    'This browser cannot play protected video. Update it or open the lesson in another browser.',
  ),
  failed: l('تعذّر بدء التشغيل. أعد المحاولة بعد قليل.', 'Playback could not start. Try again in a moment.'),
} as const;

/** `{{name}}` placeholders. */
export const fillPlayerText = (s: string, vars: Readonly<Record<string, string | number>>): string => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
