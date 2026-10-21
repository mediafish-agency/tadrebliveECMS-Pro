/**
 * The chrome texts of the CENTER sites (S2): everything site-kit prints around a center's own content — the skip link,
 * the menu, «دخول المركز», the course and teacher cards, the timetable, the inquiry form, the 404 / 503 pages. Arabic is
 * Egyptian Modern Standard Arabic (docs/ARABIC-STYLE.md: verbal nouns on controls, imperatives only in public CTAs and
 * instructions; «المجموعات الدراسية» for the public courses, «رقم المحمول», «الصف الدراسي», «ولي الأمر»). Numbers are
 * never written here: they go through num() / numText() where they are rendered.
 */
import { SEAT_BUCKET_LABELS, type L, type Lang, type PublicCourseFee, type SeatBucket } from '@ecms/shared';
import { html, type SafeHtml } from '../../html.js';
import { fill } from '../../i18n.js';
import { num, numText } from '../../num.js';

const l = (ar: string, en: string): L => ({ ar, en });

export const CT = {
  skip: l('انتقل إلى المحتوى', 'Skip to content'),
  menu: l('القائمة', 'Menu'),
  mainNav: l('القائمة الرئيسية', 'Main'),
  footerNav: l('روابط الموقع', 'Site links'),
  homeOf: l('{{name}}، الصفحة الرئيسية', '{{name}}, home'),
  home: l('الرئيسية', 'Home'),
  staffLogin: l('دخول المركز', 'Staff sign-in'),
  /** Phase 4: the portal's sign-in page (only while the portal is open and the center shows the link) */
  portalLogin: l('بوابة أولياء الأمور', 'Parent portal'),
  /** Phase 9: the public course catalog `/learn` (only while the snapshot's learn catalog lists a course) */
  learn: l('التعلّم الإلكتروني', 'Online learning'),
  langName: l('العربية', 'English'),
  breadcrumb: l('مسار التنقل', 'Breadcrumb'),
  rights: l('جميع الحقوق محفوظة.', 'All rights reserved.'),
  social: l('حساباتنا', 'Follow us'),
  contactUs: l('تواصل معنا', 'Contact us'),
  address: l('العنوان', 'Address'),
  phones: l('أرقام التواصل', 'Phone'),
  email: l('البريد الإلكتروني', 'Email'),
  hours: l('مواعيد العمل', 'Opening hours'),
  whatsapp: l('تواصل عبر واتساب', 'Chat on WhatsApp'),
  whatsappShort: l('واتساب', 'WhatsApp'),
  mapShow: l('عرض الخريطة', 'Show the map'),
  mapNote: l('تُحمَّل الخريطة من Google بعد الضغط فقط.', 'The map loads from Google only after you click.'),
  mapOpen: l('فتح الموقع في خرائط Google', 'Open in Google Maps'),
  mapTitle: l('خريطة موقع {{name}}', 'Map of {{name}}'),

  /* courses */
  subject: l('المادة', 'Subject'),
  grade: l('الصف الدراسي', 'Grade'),
  audience: l('الفئة', 'Audience'),
  teacher: l('المدرس', 'Teacher'),
  schedule: l('المواعيد', 'Schedule'),
  startDate: l('تاريخ البدء', 'Starts'),
  fee: l('الرسوم', 'Fee'),
  seats: l('الأماكن', 'Places'),
  details: l('التفاصيل', 'Details'),
  courseDetails: l('تفاصيل المجموعة: {{title}}', 'Course details: {{title}}'),
  register: l('سجّل الآن', 'Register now'),
  askAbout: l('استفسر عن المجموعة', 'Ask about this course'),
  allCourses: l('كل المجموعات الدراسية', 'All courses'),
  coursesTitle: l('المجموعات الدراسية', 'Courses'),
  noCourses: l('ستُعلن المجموعات الجديدة قريبًا.', 'New groups will be announced soon.'),
  allGrades: l('كل الصفوف', 'All grades'),
  gradeTabs: l('تصفية حسب الصف الدراسي', 'Filter by grade'),
  aboutCourse: l('عن المجموعة', 'About the course'),
  weekly: l('المواعيد الأسبوعية', 'Weekly schedule'),

  /* teachers */
  teachersTitle: l('المدرسون', 'Teachers'),
  allTeachers: l('كل المدرسين', 'All teachers'),
  experience: l('سنوات الخبرة: {{n}}', 'Experience: {{n}} years'),
  qualifications: l('المؤهلات', 'Qualifications'),
  subjects: l('المواد', 'Subjects'),
  teacherCourses: l('المجموعات الدراسية للمدرس', 'This teacher’s courses'),
  aboutTeacher: l('نبذة', 'About'),
  profileOf: l('الملف التعريفي: {{name}}', 'Profile: {{name}}'),

  /* schedule */
  day: l('اليوم', 'Day'),
  time: l('الموعد', 'Time'),
  group: l('المجموعة', 'Course'),
  noSchedule: l('ستُعلن المواعيد قريبًا.', 'The schedule will be announced soon.'),

  /* social proof */
  year: l('العام', 'Year'),
  guardian: l('ولي أمر', 'Parent'),
  student: l('طالب', 'Student'),
  testimonialsNav: l('الآراء', 'Testimonials'),

  /* gallery, video, news */
  galleryOpen: l('عرض الصورة', 'View the image'),
  close: l('إغلاق', 'Close'),
  next: l('التالي', 'Next'),
  prev: l('السابق', 'Previous'),
  playVideo: l('تشغيل الفيديو: {{title}}', 'Play the video: {{title}}'),
  video: l('فيديو', 'Video'),
  newsTitle: l('الأخبار', 'News'),

  /* the inquiry form */
  studentName: l('اسم الطالب', 'Student’s name'),
  studentNameHint: l('اكتب الاسم بالكامل', 'Full name'),
  guardianName: l('اسم ولي الأمر', 'Parent’s name'),
  phone: l('رقم المحمول', 'Mobile number'),
  phoneHint: l('01X XXXX XXXX', '01X XXXX XXXX'),
  guardianPhone: l('رقم محمول ولي الأمر', 'Parent’s mobile number'),
  optional: l('(اختياري)', '(optional)'),
  choose: l('اختر', 'Choose'),
  message: l('رسالتك', 'Your message'),
  messageHint: l('اكتب استفسارك أو أي ملاحظة', 'Your question or any note'),
  /** Phase 9: the message a course page's «استفسر عن الاشتراك» (`?learn=<slug>`) starts with */
  learnInquiry: l('أودّ الاستفسار عن الاشتراك في المقرر الإلكتروني «{{title}}».', 'I would like to ask about joining the online course “{{title}}”.'),
  consent: l('أوافق على أن يتواصل معي المركز بخصوص هذا الطلب.', 'I agree that the center may contact me about this request.'),
  formInquiry: l('نموذج الاستفسار', 'Inquiry form'),
  formRegistration: l('نموذج طلب التسجيل', 'Registration request form'),
  sentTitle: l('تم استلام طلبك', 'We have your request'),
  sentNotice: l('تم استلام طلبك، وسيتواصل معك المركز قريبًا.', 'We received your request. The center will contact you soon.'),
  fSending: l('جارٍ الإرسال…', 'Sending…'),
  eRequired: l('هذا الحقل مطلوب', 'This field is required'),
  eName: l('أدخل اسمًا من حرفين على الأقل', 'Enter at least two letters'),
  ePhone: l('رقم المحمول غير صحيح', 'This mobile number is not valid'),
  eConsent: l('يجب الموافقة على التواصل لإرسال الطلب', 'Please agree to be contacted to send the request'),
  eRate: l('أرسلت طلبات كثيرة في وقت قصير. حاول مرة أخرى بعد قليل.', 'You have sent several requests in a short time. Try again shortly.'),
  eNetwork: l('تعذّر إرسال طلبك. تحقق من اتصالك بالإنترنت وحاول مرة أخرى.', 'Your request could not be sent. Check your connection and try again.'),
  eServer: l('حدث خطأ. حاول مرة أخرى.', 'Something went wrong. Please try again.'),
  eInvalid: l('بعض البيانات غير صحيحة. راجع الحقول وحاول مرة أخرى.', 'Some details are not valid. Check the fields and try again.'),
  eRejected: l('تعذّر قبول الطلب. أعد تحميل الصفحة وحاول مرة أخرى.', 'The request could not be accepted. Reload the page and try again.'),

  /* system pages */
  notFoundTitle: l('الصفحة غير موجودة', 'Page not found'),
  unavailableTitle: l('الموقع غير متاح الآن', 'The website is not available'),
  backHome: l('العودة إلى الصفحة الرئيسية', 'Back to the home page'),

  /* preview flags (the builder's frame only) */
  flagInvalid: l('بيانات غير صالحة: لن يظهر هذا القسم في الموقع', 'Invalid data: this section will not show on the site'),
  flagHidden: l('مخفي في هذه اللغة', 'Hidden in this language'),
  flagError: l('تعذّر عرض هذا القسم', 'This section could not be shown'),
  flagEmpty: l('لا توجد بيانات منشورة لهذا القسم بعد: لن يظهر في الموقع', 'Nothing published for this section yet: it will not show on the site'),
  flagConsent: l('تحتاج موافقة ولي الأمر قبل النشر: لن يظهر في الموقع', 'Needs the guardian’s consent before publishing: hidden on the site'),
} as const;

export type CenterTextKey = keyof typeof CT;

/** A chrome text in `lang` with `{{name}}` placeholders filled (values are plain strings: escaped where rendered). */
export const ct = (key: CenterTextKey, lang: Lang, vars: Readonly<Record<string, string | number>> = {}): string => fill(CT[key][lang], vars);

/* ------------------------------------------------------------------ values */

export const AUDIENCE: Readonly<Record<string, L>> = { mixed: l('مختلط', 'Mixed'), boys: l('بنين', 'Boys'), girls: l('بنات', 'Girls') };

/** JS getDay() order: 0 = Sunday. */
export const DAYS: readonly L[] = [
  l('الأحد', 'Sunday'), l('الاثنين', 'Monday'), l('الثلاثاء', 'Tuesday'), l('الأربعاء', 'Wednesday'), l('الخميس', 'Thursday'), l('الجمعة', 'Friday'), l('السبت', 'Saturday'),
];
/** The Egyptian school week starts on Saturday. */
export const WEEK_ORDER: readonly number[] = [6, 0, 1, 2, 3, 4, 5];
/** schema.org DayOfWeek URLs (JSON-LD), JS getDay() order. */
export const SCHEMA_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => `https://schema.org/${d}`);

const MONTHS: readonly L[] = [
  l('يناير', 'January'), l('فبراير', 'February'), l('مارس', 'March'), l('أبريل', 'April'), l('مايو', 'May'), l('يونيو', 'June'),
  l('يوليو', 'July'), l('أغسطس', 'August'), l('سبتمبر', 'September'), l('أكتوبر', 'October'), l('نوفمبر', 'November'), l('ديسمبر', 'December'),
];

/** 'HH:mm' → «4:00 م» / «4:00 PM» (12-hour, ص / م). */
export function time12(hhmm: string, lang: Lang): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const pm = h >= 12;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mark = lang === 'ar' ? (pm ? 'م' : 'ص') : pm ? 'PM' : 'AM';
  return `${h12}:${String(m).padStart(2, '0')} ${mark}`;
}

/**
 * A time range as ONE left-to-right isolate («4:00 م – 5:30 م»), each time its own isolate inside it: «م» is an Arabic
 * letter, and without the inner isolates the bidi algorithm would reorder «م – 5:30 م» inside the range.
 */
export const timeRange = (start: string, end: string, lang: Lang): SafeHtml => html`<bdi dir="ltr">${num(time12(start, lang))} – ${num(time12(end, lang))}</bdi>`;

/** 'YYYY-MM-DD' → «15 أكتوبر 2026» / «15 October 2026» (numbers isolated); '' → nothing. */
export function dateText(iso: string, lang: Lang): SafeHtml {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return html``;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return html``;
  return html`${num(String(Number(m[3])))} ${month[lang]} ${num(m[1]!)}`;
}

/** Money as one isolate: «300 ج.م» / «EGP 300». */
export function moneyText(amount: number, lang: Lang): SafeHtml {
  const n = Number.isInteger(amount) ? String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return num(lang === 'ar' ? `${n} ج.م` : `EGP ${n}`);
}

const FEE_SUFFIX: Readonly<Record<PublicCourseFee['type'], L>> = {
  monthly: l('شهريًا', 'a month'),
  per_session: l('للحصة', 'a session'),
  full_course: l('للمجموعة كاملة', 'for the whole course'),
  installments: l('على دفعات', 'in installments'),
};

/** «300 ج.م شهريًا», «2,700 ج.م على دفعات (عدد الدفعات: 3)». */
export function feeText(fee: PublicCourseFee, lang: Lang): SafeHtml {
  const count = fee.type === 'installments' && fee.installmentsCount
    ? html` (${lang === 'ar' ? 'عدد الدفعات: ' : 'payments: '}${num(String(fee.installmentsCount))})`
    : '';
  return html`${moneyText(fee.amount, lang)} ${FEE_SUFFIX[fee.type][lang]}${count}`;
}

export const seatLabel = (s: SeatBucket, lang: Lang): string => SEAT_BUCKET_LABELS[s][lang];

/** «سنوات الخبرة: 12» (rule 10: a label and the number, no agreement). */
export const experienceText = (n: number, lang: Lang): SafeHtml => numText(ct('experience', lang, { n }));
