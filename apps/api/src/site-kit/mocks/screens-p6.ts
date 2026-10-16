/**
 * The Phase 6 mock screens (docs/PHASE6-MARKETING-PLAN.md «Contract»): the «محادثات واتساب» inbox, the guardian's phone
 * with an absence message from the center's own number (and the message's statuses beside it), a center's own website,
 * the guardian portal (and its sign-in code beside it) and «اشتراك المركز» with the Fawry methods; plus the hero stage's
 * inbox card (a guardian's reply arriving in «محادثات واتساب»). Same rules as screens.ts: the `.ui` element of each
 * screen, drawn `--w` × `--h` em (1em = 10px; the CSS scales it to its frame, `--h` is the measured height, `--h-narrow`
 * its height under the narrow rules), static markup authored here, never data (index.ts wraps it with trusted()).
 * Texts follow the live app (apps/web/public/i18n/{chat,portal,subscription}, the WhatsApp template set
 * `packages/shared/src/whatsapp-templates.ts`, the center sites' chrome `blocks/center/i18n.ts`); the WhatsApp messages
 * stay Arabic on the English pages (the template set is Arabic). Fictitious data only: «مركز النور التعليمي»,
 * «يوسف أحمد محمود», `alnour.ecms.tadreb.live`.
 */
import type { L } from '@ecms/shared';

/* ------------------------------------------------------------------ «محادثات واتساب» (/chat) */

/** The inbox: the conversation list (filters, unread counts, the student each number belongs to) and the open thread. */
export const CHAT_UI: L = {
  ar: `
    <div class="ui chat" style="--w:var(--chat-w, 100);--h:50.8;--h-narrow:50.8">
      <div class="chat-list">
        <div class="cl-head"><div class="m-title"><span class="m-chev"></span>محادثات واتساب</div><span class="m-btn line"><svg class="i"><use href="#i-plus"/></svg>محادثة جديدة</span></div>
        <div class="m-field"><svg class="i"><use href="#i-search"/></svg>اسم الطالب أو رقم المحمول</div>
        <div class="cl-filters"><span class="on">الكل</span><span>غير المقروءة</span><span>المسندة إليّ</span><span>غير المسندة</span></div>
        <div class="conv on"><span class="m-av">أم<i></i></span><div class="cv"><div class="l1"><b>أحمد محمود</b><span class="m-ltr">5:34 م</span></div><div class="l2"><span>شكرًا لإبلاغنا. كان مريضًا اليوم…</span></div><div class="l3"><span class="m-chip">يوسف أحمد محمود</span></div></div></div>
        <div class="conv"><span class="m-av">هإ<i></i></span><div class="cv"><div class="l1"><b>هالة إبراهيم</b><span class="m-ltr">5:12 م</span></div><div class="l2"><span>هل توجد حصة تعويضية يوم الخميس؟</span><span class="n m-ltr">2</span></div><div class="l3"><span class="m-chip">سلمى عادل إبراهيم</span></div></div></div>
        <div class="conv"><span class="m-av">سع</span><div class="cv"><div class="l1"><b>سامح عبد الله</b><span class="m-ltr">4:40 م</span></div><div class="l2"><span>تم السداد، شكرًا لكم.</span></div><div class="l3"><span class="m-chip">مريم سامح عبد الله</span></div></div></div>
        <div class="conv"><span class="m-av"><svg class="i"><use href="#i-user-round"/></svg></span><div class="cv"><div class="l1"><b class="m-ltr">+20 11 2345 6789</b><span>أمس</span></div><div class="l2"><span><i>صورة</i></span><span class="n m-ltr">1</span></div></div></div>
      </div>
      <div class="chat-thread">
        <div class="th-head"><span class="m-av">أم</span><div class="who"><b>أحمد محمود</b><span><span class="m-ltr">010 1234 5678</span> · ولي الأمر: يوسف أحمد محمود</span></div><span class="m-chip ok"><span class="m-dot"></span>مفتوحة</span></div>
        <div class="th-body">
          <span class="wa-day">اليوم</span>
          <div class="bub out"><span class="src"><svg class="i"><use href="#i-zap"/></svg>إرسال تلقائي · قالب: إشعار غياب</span><span class="tx">السيد ولي أمر الطالب المحترم،
نحيط سيادتكم علمًا بغياب الطالب يوسف أحمد محمود عن حصة رياضيات الثالث الثانوي يوم السبت الموافق <span class="m-ltr">10/10/2026</span> الساعة <span class="m-ltr">4:00 م</span>.
نرجو التكرم بالتواصل معنا للاطمئنان، وإفادتنا بأي ظرف طارئ.</span><span class="mt"><span class="m-ltr">5:31 م</span><svg class="i tick read"><use href="#i-check-check"/></svg></span></div>
          <div class="bub in"><span class="tx">شكرًا لإبلاغنا. كان مريضًا اليوم، وسيحضر حصة الثلاثاء إن شاء الله.</span><span class="mt"><span class="m-ltr">5:34 م</span></span></div>
          <div class="bub out"><span class="src">أرسلها سارة محمود</span><span class="tx">ألف سلامة عليه. سنرسل إليه ملخص حصة اليوم.</span><span class="mt"><span class="m-ltr">5:36 م</span><svg class="i tick"><use href="#i-check-check"/></svg></span></div>
        </div>
        <div class="th-win"><svg class="i"><use href="#i-clock"/></svg>نافذة الرد مفتوحة حتى غدًا <span class="m-ltr">5:34 م</span></div>
        <div class="th-comp"><svg class="i"><use href="#i-paperclip"/></svg><span class="ph">اكتب رسالة</span><span class="send"><svg class="i"><use href="#i-send"/></svg></span></div>
      </div>
    </div>
  `,
  en: `
    <div class="ui chat" style="--w:var(--chat-w, 100);--h:50.8;--h-narrow:50.8">
      <div class="chat-list">
        <div class="cl-head"><div class="m-title"><span class="m-chev"></span>WhatsApp conversations</div><span class="m-btn line"><svg class="i"><use href="#i-plus"/></svg>New</span></div>
        <div class="m-field"><svg class="i"><use href="#i-search"/></svg>Student name or mobile number</div>
        <div class="cl-filters"><span class="on">All</span><span>Unread</span><span>Assigned to me</span><span>Unassigned</span></div>
        <div class="conv on"><span class="m-av">AM<i></i></span><div class="cv"><div class="l1"><b>Ahmed Mahmoud</b><span class="m-ltr">5:34 PM</span></div><div class="l2"><span lang="ar" dir="rtl">شكرًا لإبلاغنا. كان مريضًا اليوم…</span></div><div class="l3"><span class="m-chip">Youssef Ahmed Mahmoud</span></div></div></div>
        <div class="conv"><span class="m-av">HI<i></i></span><div class="cv"><div class="l1"><b>Hala Ibrahim</b><span class="m-ltr">5:12 PM</span></div><div class="l2"><span lang="ar" dir="rtl">هل توجد حصة تعويضية يوم الخميس؟</span><span class="n m-ltr">2</span></div><div class="l3"><span class="m-chip">Salma Adel Ibrahim</span></div></div></div>
        <div class="conv"><span class="m-av">SA</span><div class="cv"><div class="l1"><b>Sameh Abdallah</b><span class="m-ltr">4:40 PM</span></div><div class="l2"><span lang="ar" dir="rtl">تم السداد، شكرًا لكم.</span></div><div class="l3"><span class="m-chip">Mariam Sameh Abdallah</span></div></div></div>
        <div class="conv"><span class="m-av"><svg class="i"><use href="#i-user-round"/></svg></span><div class="cv"><div class="l1"><b class="m-ltr">+20 11 2345 6789</b><span>Yesterday</span></div><div class="l2"><span><i>Photo</i></span><span class="n m-ltr">1</span></div></div></div>
      </div>
      <div class="chat-thread">
        <div class="th-head"><span class="m-av">AM</span><div class="who"><b>Ahmed Mahmoud</b><span><span class="m-ltr">010 1234 5678</span> · Guardian: Youssef Ahmed Mahmoud</span></div><span class="m-chip ok"><span class="m-dot"></span>Open</span></div>
        <div class="th-body">
          <span class="wa-day">Today</span>
          <div class="bub out"><span class="src"><svg class="i"><use href="#i-zap"/></svg>Automatic message · Template: Absence notice</span><span class="tx" lang="ar" dir="rtl">السيد ولي أمر الطالب المحترم،
نحيط سيادتكم علمًا بغياب الطالب يوسف أحمد محمود عن حصة رياضيات الثالث الثانوي يوم السبت الموافق <span class="m-ltr">10/10/2026</span> الساعة <span class="m-ltr">4:00 م</span>.
نرجو التكرم بالتواصل معنا للاطمئنان، وإفادتنا بأي ظرف طارئ.</span><span class="mt"><span class="m-ltr">5:31 PM</span><svg class="i tick read"><use href="#i-check-check"/></svg></span></div>
          <div class="bub in"><span class="tx" lang="ar" dir="rtl">شكرًا لإبلاغنا. كان مريضًا اليوم، وسيحضر حصة الثلاثاء إن شاء الله.</span><span class="mt"><span class="m-ltr">5:34 PM</span></span></div>
          <div class="bub out"><span class="src">Sent by Sara Mahmoud</span><span class="tx" lang="ar" dir="rtl">ألف سلامة عليه. سنرسل إليه ملخص حصة اليوم.</span><span class="mt"><span class="m-ltr">5:36 PM</span><svg class="i tick"><use href="#i-check-check"/></svg></span></div>
        </div>
        <div class="th-win"><svg class="i"><use href="#i-clock"/></svg>Reply window open until tomorrow <span class="m-ltr">5:34 PM</span></div>
        <div class="th-comp"><svg class="i"><use href="#i-paperclip"/></svg><span class="ph">Type a message</span><span class="send"><svg class="i"><use href="#i-send"/></svg></span></div>
      </div>
    </div>
  `,
};

/* ------------------------------------------------------------------ the guardian's phone: an absence message + its statuses */

/** The guardian's WhatsApp: the absence message from the center's own number (its business name), and the reply. */
const WA_STATUS_PHONE = `
    <div class="ui wa wast" style="--w:28">
      <div class="wa-head"><span class="m-av">ن</span><div><b style="font-size:1.35em">مركز النور التعليمي</b><br><span class="m-cap">حساب تجاري</span></div></div>
      <div class="wa-body">
        <span class="wa-day">اليوم</span>
        <div class="wa-msg">السيد ولي أمر الطالب المحترم،
نحيط سيادتكم علمًا بغياب الطالب يوسف أحمد محمود عن حصة رياضيات الثالث الثانوي يوم السبت الموافق <span class="m-ltr">10/10/2026</span> الساعة <span class="m-ltr">4:00 م</span>.
نرجو التكرم بالتواصل معنا للاطمئنان، وإفادتنا بأي ظرف طارئ.
مع تحيات إدارة مركز النور التعليمي، وتمنياتنا لكم بالتوفيق.<span class="t m-ltr">5:31 م</span></div>
        <div class="wa-msg me">شكرًا لإبلاغنا. كان مريضًا اليوم، وسيحضر حصة الثلاثاء إن شاء الله.<span class="t m-ltr">5:34 م</span></div>
      </div>
      <div class="wa-input">رسالة</div>
    </div>
`;

export const WA_STATUS_UI: L = { ar: WA_STATUS_PHONE, en: WA_STATUS_PHONE.replace('<div class="ui wa wast" style="--w:28">', '<div class="ui wa wast" style="--w:28" lang="ar" dir="rtl">') };

/** Beside the phone: the same message as ECMS Pro records it, sent → delivered → read. */
export const WA_TICKS_UI: L = {
  ar: `
    <div class="ui ticks" style="--w:25;--h:16.6">
      <div class="tk-head"><span class="m-tile"><svg class="i"><use href="#i-message-circle"/></svg></span><div><b>إشعار غياب</b><span>يوسف أحمد محمود</span></div></div>
      <ol class="tk-steps">
        <li><svg class="i"><use href="#i-check"/></svg><span>تم الإرسال</span><span class="m-ltr">5:30 م</span></li>
        <li><svg class="i"><use href="#i-check-check"/></svg><span>تم التسليم</span><span class="m-ltr">5:30 م</span></li>
        <li class="read"><svg class="i"><use href="#i-check-check"/></svg><span>تمت القراءة</span><span class="m-ltr">5:32 م</span></li>
      </ol>
    </div>
  `,
  en: `
    <div class="ui ticks" style="--w:25;--h:16.6">
      <div class="tk-head"><span class="m-tile"><svg class="i"><use href="#i-message-circle"/></svg></span><div><b>Absence notice</b><span>Youssef Ahmed Mahmoud</span></div></div>
      <ol class="tk-steps">
        <li><svg class="i"><use href="#i-check"/></svg><span>Sent</span><span class="m-ltr">5:30 PM</span></li>
        <li><svg class="i"><use href="#i-check-check"/></svg><span>Delivered</span><span class="m-ltr">5:30 PM</span></li>
        <li class="read"><svg class="i"><use href="#i-check-check"/></svg><span>Read</span><span class="m-ltr">5:32 PM</span></li>
      </ol>
    </div>
  `,
};

/* ------------------------------------------------------------------ a center's own website */

/** «مركز النور التعليمي» on alnour.ecms.tadreb.live: the center's header, hero, courses, teachers and contact strip. */
export const CENTER_SITE_UI: L = {
  ar: `
    <div class="ui csite" style="--w:var(--csite-w, 100);--h:56.5;--h-narrow:71.2">
      <div class="cs-nav"><span class="cs-logo">ن</span><b>مركز النور التعليمي</b><span class="cs-links"><span class="on">الرئيسية</span><span>المجموعات الدراسية</span><span>المدرسون</span><span>المواعيد</span><span>تواصل معنا</span></span><span class="cs-portal">بوابة أولياء الأمور</span></div>
      <div class="cs-hero">
        <div class="cs-copy"><span class="cs-eyebrow">العام الدراسي <span class="m-ltr">2026/2027</span></span><b class="cs-h">تفوّق في الثانوية العامة مع نخبة من المدرسين</b><span class="cs-lead">مجموعات صغيرة للثالث والثاني الثانوي، ومتابعة أسبوعية لكل طالب مع ولي أمره.</span><span class="cs-cta"><span class="cs-btn">سجّل الآن</span><span class="cs-btn ghost"><svg class="i"><use href="#i-message-circle"/></svg>تواصل عبر واتساب</span></span></div>
        <div class="cs-art"><span class="cs-shape"></span><span class="cs-badge"><svg class="i"><use href="#i-graduation-cap"/></svg><span>الثالث الثانوي</span></span></div>
      </div>
      <div class="cs-sec"><b>المجموعات الدراسية</b><span>كل المجموعات الدراسية</span></div>
      <div class="cs-courses">
        <div class="cs-course"><span class="m-chip">الثالث الثانوي</span><b>رياضيات الثالث الثانوي</b><span><svg class="i"><use href="#i-circle-user"/></svg>أ. محمد سامي</span><span><svg class="i"><use href="#i-calendar"/></svg>السبت والثلاثاء · <span class="m-ltr">4:00 م</span></span><span class="fee"><b class="m-ltr">350 ج.م</b> شهريًا</span></div>
        <div class="cs-course"><span class="m-chip">الثالث الثانوي</span><b>فيزياء الثالث الثانوي</b><span><svg class="i"><use href="#i-circle-user"/></svg>أ. منى عبد الرحمن</span><span><svg class="i"><use href="#i-calendar"/></svg>الأحد والأربعاء · <span class="m-ltr">6:00 م</span></span><span class="fee"><b class="m-ltr">300 ج.م</b> شهريًا</span></div>
        <div class="cs-course"><span class="m-chip">الثاني الثانوي</span><b>كيمياء الثاني الثانوي</b><span><svg class="i"><use href="#i-circle-user"/></svg>أ. هشام فؤاد</span><span><svg class="i"><use href="#i-calendar"/></svg>الاثنين والخميس · <span class="m-ltr">5:00 م</span></span><span class="fee"><b class="m-ltr">300 ج.م</b> شهريًا</span></div>
      </div>
      <div class="cs-foot"><span><svg class="i"><use href="#i-map-pin"/></svg>مدينة نصر، القاهرة</span><span><svg class="i"><use href="#i-phone"/></svg><span class="m-ltr">010 1234 5678</span></span><span class="cs-wa"><svg class="i"><use href="#i-message-circle"/></svg>واتساب</span></div>
    </div>
  `,
  en: `
    <div class="ui csite" style="--w:var(--csite-w, 100);--h:56.5;--h-narrow:71.2">
      <div class="cs-nav"><span class="cs-logo">N</span><b>Al Nour Education Center</b><span class="cs-links"><span class="on">Home</span><span>Courses</span><span>Teachers</span><span>Schedule</span><span>Contact us</span></span><span class="cs-portal">Parent portal</span></div>
      <div class="cs-hero">
        <div class="cs-copy"><span class="cs-eyebrow">Academic year <span class="m-ltr">2026/2027</span></span><b class="cs-h">Excel in Thanaweya Amma with top teachers</b><span class="cs-lead">Small groups for Grades 11 and 12, with weekly follow-up for every student and their parents.</span><span class="cs-cta"><span class="cs-btn">Register now</span><span class="cs-btn ghost"><svg class="i"><use href="#i-message-circle"/></svg>Chat on WhatsApp</span></span></div>
        <div class="cs-art"><span class="cs-shape"></span><span class="cs-badge"><svg class="i"><use href="#i-graduation-cap"/></svg><span>Grade 12</span></span></div>
      </div>
      <div class="cs-sec"><b>Courses</b><span>All courses</span></div>
      <div class="cs-courses">
        <div class="cs-course"><span class="m-chip">Grade 12</span><b>Mathematics, Grade 12</b><span><svg class="i"><use href="#i-circle-user"/></svg>Mr Mohamed Samy</span><span><svg class="i"><use href="#i-calendar"/></svg>Sat &amp; Tue · <span class="m-ltr">4:00 PM</span></span><span class="fee"><b class="m-ltr">EGP 350</b> a month</span></div>
        <div class="cs-course"><span class="m-chip">Grade 12</span><b>Physics, Grade 12</b><span><svg class="i"><use href="#i-circle-user"/></svg>Ms Mona Abdelrahman</span><span><svg class="i"><use href="#i-calendar"/></svg>Sun &amp; Wed · <span class="m-ltr">6:00 PM</span></span><span class="fee"><b class="m-ltr">EGP 300</b> a month</span></div>
        <div class="cs-course"><span class="m-chip">Grade 11</span><b>Chemistry, Grade 11</b><span><svg class="i"><use href="#i-circle-user"/></svg>Mr Hesham Fouad</span><span><svg class="i"><use href="#i-calendar"/></svg>Mon &amp; Thu · <span class="m-ltr">5:00 PM</span></span><span class="fee"><b class="m-ltr">EGP 300</b> a month</span></div>
      </div>
      <div class="cs-foot"><span><svg class="i"><use href="#i-map-pin"/></svg>Nasr City, Cairo</span><span><svg class="i"><use href="#i-phone"/></svg><span class="m-ltr">010 1234 5678</span></span><span class="cs-wa"><svg class="i"><use href="#i-message-circle"/></svg>WhatsApp</span></div>
    </div>
  `,
};

/* ------------------------------------------------------------------ the guardian portal */

/** The portal on the guardian's phone: the student, the sections, attendance, the last marks, the dues, the next session. */
export const PORTAL_UI: L = {
  ar: `
    <div class="ui portal" style="--w:28">
      <div class="pt-head"><span class="m-av">ن</span><div><b>مركز النور التعليمي</b><span>بوابة الطلاب وأولياء الأمور</span></div></div>
      <div class="pt-body">
        <div class="m-card pt-stu"><span class="m-av ink">يأ</span><div><b>يوسف أحمد محمود</b><span><span class="m-ltr">ST00142</span> · الثالث الثانوي</span></div></div>
        <div class="pt-tabs"><span class="on">نظرة عامة</span><span>الحضور</span><span>النتائج</span><span>المستحقات</span></div>
        <div class="m-card pt-att"><div class="k">نسبة الحضور</div><div class="v m-ltr">92%</div><span class="m-bar"><i style="inline-size:92%"></i></span><div class="r">عدد الحصص: <span class="m-ltr">23</span> من <span class="m-ltr">25</span></div></div>
        <div class="pt-two">
          <div class="m-card"><span class="k">التسميع</span><b><span class="m-ltr">9</span> من <span class="m-ltr">10</span></b><span class="m-chip ok">ممتاز</span></div>
          <div class="m-card"><span class="k">الواجب</span><b><span class="m-ltr">8</span> من <span class="m-ltr">10</span></b><span class="m-chip ok">جيد جدًا</span></div>
        </div>
        <div class="m-card pt-due"><div><span class="k">المستحق الآن</span><b class="m-ltr">350 ج.م</b></div><div><span class="k">الاستحقاق القادم</span><span class="m-ltr">01/11/2026</span></div></div>
        <div class="m-card pt-next"><span class="m-tile"><svg class="i"><use href="#i-calendar"/></svg></span><div><span class="k">الحصة القادمة</span><b>رياضيات الثالث الثانوي</b><span>الثلاثاء · <span class="m-ltr">4:00 م</span> · أ. محمد سامي</span></div></div>
      </div>
    </div>
  `,
  en: `
    <div class="ui portal" style="--w:28">
      <div class="pt-head"><span class="m-av">N</span><div><b>Al Nour Education Center</b><span>Student and guardian portal</span></div></div>
      <div class="pt-body">
        <div class="m-card pt-stu"><span class="m-av ink">YA</span><div><b>Youssef Ahmed Mahmoud</b><span><span class="m-ltr">ST00142</span> · Grade 12</span></div></div>
        <div class="pt-tabs"><span class="on">Overview</span><span>Attendance</span><span>Results</span><span>Dues</span></div>
        <div class="m-card pt-att"><div class="k">Attendance rate</div><div class="v m-ltr">92%</div><span class="m-bar"><i style="inline-size:92%"></i></span><div class="r">Sessions: <span class="m-ltr">23</span> of <span class="m-ltr">25</span></div></div>
        <div class="pt-two">
          <div class="m-card"><span class="k">Recitation</span><b><span class="m-ltr">9 / 10</span></b><span class="m-chip ok">Excellent</span></div>
          <div class="m-card"><span class="k">Homework</span><b><span class="m-ltr">8 / 10</span></b><span class="m-chip ok">Very good</span></div>
        </div>
        <div class="m-card pt-due"><div><span class="k">Due now</span><b class="m-ltr">EGP 350</b></div><div><span class="k">Next due date</span><span class="m-ltr">01/11/2026</span></div></div>
        <div class="m-card pt-next"><span class="m-tile"><svg class="i"><use href="#i-calendar"/></svg></span><div><span class="k">Next session</span><b>Mathematics, Grade 12</b><span>Tuesday · <span class="m-ltr">4:00 PM</span> · Mr Mohamed Samy</span></div></div>
      </div>
    </div>
  `,
};

/** Beside the phone: the portal's sign-in, a code sent on WhatsApp to the registered number. */
export const PORTAL_CODE_UI: L = {
  ar: `
    <div class="ui pcode" style="--w:25;--h:18.8">
      <b>رمز التحقق</b>
      <span class="sub">تم إرسال رمز التحقق عبر واتساب إلى <span class="m-ltr">010 1234 5678</span>.</span>
      <span class="boxes m-ltr"><i>4</i><i>8</i><i>2</i><i>9</i><i>1</i><i class="cur"></i></span>
      <span class="go">تسجيل الدخول</span>
    </div>
  `,
  en: `
    <div class="ui pcode" style="--w:25;--h:18.8">
      <b>Verification code</b>
      <span class="sub">The verification code was sent on WhatsApp to <span class="m-ltr">010 1234 5678</span>.</span>
      <span class="boxes m-ltr"><i>4</i><i>8</i><i>2</i><i>9</i><i>1</i><i class="cur"></i></span>
      <span class="go">Sign in</span>
    </div>
  `,
};

/* ------------------------------------------------------------------ «اشتراك المركز» (/subscription) */

/** The center's subscription: the plan and its dates, the renewal invoice with «الدفع الآن», the Fawry methods. */
export const SUBSCRIPTION_UI: L = {
  ar: `
    <div class="ui subs" style="--w:var(--subs-w, 100);--h:46;--h-narrow:74.6">
      <div class="m-topbar"><div class="m-title"><span class="m-chev"></span>اشتراك المركز</div><span class="m-muted sb-sub">الباقة وحالة الاشتراك ومواعيده</span></div>
      <div class="sb-grid">
        <div class="m-card sb-plan">
          <div class="sb-ph"><div><span class="k">الباقة</span><b>الباقة الاحترافية</b></div><span class="m-chip ok"><span class="m-dot"></span>ساري</span></div>
          <dl class="sb-dl">
            <div><dt>دورة الدفع</dt><dd>شهري</dd></div>
            <div><dt>بداية الفترة الحالية</dt><dd class="m-ltr">01/10/2026</dd></div>
            <div><dt>آخر يوم في الفترة الحالية</dt><dd class="m-ltr">31/10/2026</dd></div>
          </dl>
          <p class="sb-note"><svg class="i"><use href="#i-circle-check"/></svg><span>اشتراك المركز ساري حتى نهاية يوم <span class="m-ltr">31/10/2026</span>، وتصدر فاتورة التجديد تلقائيًا قبل انتهاء الفترة.</span></p>
        </div>
        <div class="m-card sb-inv">
          <div class="sb-ih"><b>فاتورة التجديد</b><span class="m-chip warn">مستحقة</span></div>
          <div class="sb-amt"><span class="k">المبلغ المستحق</span><span class="v m-ltr">1,140 ج.م</span><span class="m-cap">شامل ضريبة القيمة المضافة <span class="m-ltr">14%</span></span></div>
          <dl class="sb-dl">
            <div><dt>الفترة</dt><dd>من <span class="m-ltr">01/11/2026</span> إلى <span class="m-ltr">30/11/2026</span></dd></div>
            <div><dt>تاريخ الاستحقاق</dt><dd class="m-ltr">01/11/2026</dd></div>
          </dl>
          <div class="sb-act"><span class="m-btn red"><svg class="i"><use href="#i-credit-card"/></svg>الدفع الآن</span><span class="m-btn line"><svg class="i"><use href="#i-download"/></svg>الفاتورة (PDF)</span></div>
          <div class="sb-methods"><span><svg class="i"><use href="#i-credit-card"/></svg>البطاقة البنكية</span><span><svg class="i"><use href="#i-store"/></svg>الدفع في منافذ فوري</span><span><svg class="i"><use href="#i-wallet"/></svg>المحفظة الإلكترونية</span><span><svg class="i"><use href="#i-smartphone"/></svg>تطبيق myFawry</span></div>
        </div>
      </div>
    </div>
  `,
  en: `
    <div class="ui subs" style="--w:var(--subs-w, 100);--h:43;--h-narrow:71.6">
      <div class="m-topbar"><div class="m-title"><span class="m-chev"></span>Center subscription</div><span class="m-muted sb-sub">Plan, status and dates</span></div>
      <div class="sb-grid">
        <div class="m-card sb-plan">
          <div class="sb-ph"><div><span class="k">Plan</span><b>Professional plan</b></div><span class="m-chip ok"><span class="m-dot"></span>Active</span></div>
          <dl class="sb-dl">
            <div><dt>Billing period</dt><dd>Monthly</dd></div>
            <div><dt>Current period started on</dt><dd class="m-ltr">01/10/2026</dd></div>
            <div><dt>Last day of the current period</dt><dd class="m-ltr">31/10/2026</dd></div>
          </dl>
          <p class="sb-note"><svg class="i"><use href="#i-circle-check"/></svg><span>The center’s subscription is active until the end of <span class="m-ltr">31/10/2026</span>; the renewal invoice is issued automatically before the period ends.</span></p>
        </div>
        <div class="m-card sb-inv">
          <div class="sb-ih"><b>Renewal invoice</b><span class="m-chip warn">Due</span></div>
          <div class="sb-amt"><span class="k">Amount due</span><span class="v m-ltr">EGP 1,140</span><span class="m-cap">VAT <span class="m-ltr">14%</span> included</span></div>
          <dl class="sb-dl">
            <div><dt>Period</dt><dd><span class="m-ltr">01/11/2026</span> to <span class="m-ltr">30/11/2026</span></dd></div>
            <div><dt>Due date</dt><dd class="m-ltr">01/11/2026</dd></div>
          </dl>
          <div class="sb-act"><span class="m-btn red"><svg class="i"><use href="#i-credit-card"/></svg>Pay now</span><span class="m-btn line"><svg class="i"><use href="#i-download"/></svg>Invoice (PDF)</span></div>
          <div class="sb-methods"><span><svg class="i"><use href="#i-credit-card"/></svg>Bank card</span><span><svg class="i"><use href="#i-store"/></svg>Pay at Fawry</span><span><svg class="i"><use href="#i-wallet"/></svg>Mobile wallet</span><span><svg class="i"><use href="#i-smartphone"/></svg>myFawry app</span></div>
        </div>
      </div>
    </div>
  `,
};

/* ------------------------------------------------------------------ the hero stage's inbox card */

/** A guardian's reply arriving in «محادثات واتساب», under the marks message the stage's phone shows (read ✓✓). */
export const STAGE_INBOX: L = {
  ar: `
    <div class="ui inbox" style="--w:31;--h:13.9">
      <div class="ib-head"><svg class="i"><use href="#i-message-circle"/></svg><b>محادثات واتساب</b><span class="n">1</span></div>
      <div class="ib-out"><span>رسالة الدرجات · يوسف أحمد محمود</span><svg class="i tick read"><use href="#i-check-check"/></svg></div>
      <div class="ib-in"><span class="m-av">أم</span><div><b>أحمد محمود <span class="m-ltr">5:34 م</span></b><span>شكرًا لكم. متى اختبار الوحدة الثالثة؟</span></div></div>
    </div>
  `,
  en: `
    <div class="ui inbox" style="--w:31;--h:13.9">
      <div class="ib-head"><svg class="i"><use href="#i-message-circle"/></svg><b>WhatsApp conversations</b><span class="n">1</span></div>
      <div class="ib-out"><span>Marks message · Youssef Ahmed Mahmoud</span><svg class="i tick read"><use href="#i-check-check"/></svg></div>
      <div class="ib-in"><span class="m-av">AM</span><div><b>Ahmed Mahmoud <span class="m-ltr">5:34 PM</span></b><span lang="ar" dir="rtl">شكرًا لكم. متى اختبار الوحدة الثالثة؟</span></div></div>
    </div>
  `,
};

/** What each Phase 6 drawing shows (the figure's accessible name). */
export const P6_LABELS = {
  chat: {
    ar: 'صندوق «محادثات واتساب» في ECMS Pro: قائمة المحادثات ومحادثة مع ولي أمر رد على رسالة غياب',
    en: 'The ECMS Pro “WhatsApp conversations” inbox: the conversation list and a thread with a guardian who replied to an absence message',
  },
  waStatus: {
    ar: 'رسالة غياب من رقم المركز نفسه على هاتف ولي الأمر، وحالاتها: تم الإرسال، تم التسليم، تمت القراءة',
    en: 'An absence message from the center’s own number on the guardian’s phone, with its statuses: sent, delivered, read',
  },
  centerSite: {
    ar: 'موقع مركز النور التعليمي على alnour.ecms.tadreb.live: الواجهة والمجموعات الدراسية والتواصل',
    en: 'Al Nour Education Center’s website at alnour.ecms.tadreb.live: the hero, the courses and the contact details',
  },
  portal: {
    ar: 'بوابة الطلاب وأولياء الأمور على الهاتف: حضور الطالب ودرجاته ومستحقاته، والدخول برمز تحقق يصل عبر واتساب',
    en: 'The student and guardian portal on a phone: the student’s attendance, marks and dues, and signing in with a code sent on WhatsApp',
  },
  subscription: {
    ar: 'صفحة «اشتراك المركز»: الباقة وحالتها، وفاتورة التجديد مع «الدفع الآن» وطرق الدفع عبر فوري',
    en: 'The “Center subscription” page: the plan and its status, and the renewal invoice with “Pay now” and the Fawry payment methods',
  },
} as const satisfies Record<string, L>;
