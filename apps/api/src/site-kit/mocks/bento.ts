/**
 * The small pictures of the feature-bento tiles (docs/DESIGN.md §9.7; BENTO_VISUALS), the inside of each `.tile-visual`.
 * Each `.ui` is `--w` × `--h` em at 1em = 10px (screens.ts), scaled to its frame by the CSS.
 * GENERATED from the M1.1 mocks (docs/design/mock/home.html and home-en.html) and kept in step with them by hand:
 * markup and texts as the mock draws them. `<!--QR-->`, `<!--BARCODE-->`, `<!--TADREB-->` are filled by mocks/index.ts.
 * Static drawings authored here, never data: index.ts wraps them with trusted().
 */
import type { L } from '@ecms/shared';

export const BENTO_DRAWINGS = {
  attendance: {
    ar: `
      <div class="frame screen bleed">
        <div class="ui mini" style="--w:var(--mini-w, 66);--h:29.4">
          <div class="mini-row"><span class="m-av">يأ</span><div class="who"><b>يوسف أحمد محمود</b><small class="m-ltr">ST00142</small></div>
            <span class="m-seg"><span class="p on"><svg class="i"><use href="#i-circle-check"/></svg>حاضر</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>متأخر</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span></span></div>
          <div class="mini-row"><span class="m-av">مس</span><div class="who"><b>مريم سامح عبد الله</b><small class="m-ltr">ST00157</small></div><span class="m-chip warn"><svg class="i"><use href="#i-clock"/></svg>متأخر</span></div>
          <div class="mini-row"><span class="m-av">عخ</span><div class="who"><b>عمر خالد النجار</b><small>مراسلة ولي الأمر عبر واتساب</small></div><span class="m-chip bad"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span></div>
          <div class="mini-row"><span class="m-av">سع</span><div class="who"><b>سلمى عادل إبراهيم</b><small class="m-ltr">ST00171</small></div><span class="m-chip info"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen bleed">
        <div class="ui mini" style="--w:var(--mini-w, 66);--h:29.4">
          <div class="mini-row"><span class="m-av">YA</span><div class="who"><b>Youssef Ahmed Mahmoud</b><small class="m-ltr">ST00142</small></div>
            <span class="m-seg"><span class="p on"><svg class="i"><use href="#i-circle-check"/></svg>Present</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>Late</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span></span></div>
          <div class="mini-row"><span class="m-av">MS</span><div class="who"><b>Mariam Sameh Abdallah</b><small class="m-ltr">ST00157</small></div><span class="m-chip warn"><svg class="i"><use href="#i-clock"/></svg>Late</span></div>
          <div class="mini-row"><span class="m-av">OK</span><div class="who"><b>Omar Khaled El-Naggar</b><small>Message the guardian on WhatsApp</small></div><span class="m-chip bad"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span></div>
          <div class="mini-row"><span class="m-av">SA</span><div class="who"><b>Salma Adel Ibrahim</b><small class="m-ltr">ST00171</small></div><span class="m-chip info"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span></div>
        </div>
      </div>
    `,
  },
  receipt: {
    ar: `
      <div class="paper-receipt">
        <div class="ui rc" style="--w:30;--h:36.2">
          <span class="logo">ن</span>
          <div class="c m-b" style="font-size:1.35em">إيصال استلام نقدية</div>
          <div class="row"><span>رقم الإيصال</span><b class="m-ltr">RC-2026-000318</b></div>
          <div class="row"><span>استلمنا من</span><b>يوسف أحمد محمود</b></div>
          <div class="rule"></div>
          <div class="row"><b>الإجمالي</b><span class="big m-ltr">350 ج.م</span></div>
          <!--QR-->
        </div>
      </div>
    `,
    en: `
      <div class="paper-receipt">
        <div class="ui rc" style="--w:30;--h:36.2">
          <span class="logo">AN</span>
          <div class="c m-b" style="font-size:1.35em">Cash receipt</div>
          <div class="row"><span>Receipt #</span><b class="m-ltr">RC-2026-000318</b></div>
          <div class="row"><span>Received from</span><b>Youssef Ahmed</b></div>
          <div class="rule"></div>
          <div class="row"><b>Total</b><span class="big m-ltr">EGP 350</span></div>
          <!--QR-->
        </div>
      </div>
    `,
  },
  months: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:50;--h:20.9">
          <div class="mini-row"><div class="who"><b>شهر سبتمبر 2026</b><small class="m-ltr">350 ج.م</small></div><span class="m-chip ok">مدفوع</span></div>
          <div class="mini-row"><div class="who"><b>شهر أكتوبر 2026</b><small class="m-ltr">350 ج.م</small></div><span class="m-chip warn">مستحق</span></div>
          <div class="mini-row"><div class="who"><b>شهر نوفمبر 2026</b><small class="m-ltr">350 ج.م</small></div><span class="m-chip">قادم</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:50;--h:20.9">
          <div class="mini-row"><div class="who"><b>September 2026</b><small class="m-ltr">EGP 350</small></div><span class="m-chip ok">Paid</span></div>
          <div class="mini-row"><div class="who"><b>October 2026</b><small class="m-ltr">EGP 350</small></div><span class="m-chip warn">Due</span></div>
          <div class="mini-row"><div class="who"><b>November 2026</b><small class="m-ltr">EGP 350</small></div><span class="m-chip">Upcoming</span></div>
        </div>
      </div>
    `,
  },
  marks: {
    ar: `
      <div class="frame screen bleed">
        <div class="ui mini" style="--w:var(--mini-w, 66);--h:26">
          <div class="mini-split">
            <div class="mini-stat ok"><span class="k">التسميع</span><span class="v"><span class="m-ltr">8.7</span> <small style="font-size:.5em">من <span class="m-ltr">10</span></small></span><span class="r">ممتاز</span></div>
            <div class="mini-stat ok"><span class="k">الواجب</span><span class="v"><span class="m-ltr">7.9</span> <small style="font-size:.5em">من <span class="m-ltr">10</span></small></span><span class="r">جيد جدًا</span></div>
            <div class="mini-stat ok"><span class="k">الاختبارات</span><span class="v m-ltr">88%</span><span class="r">ممتاز</span></div>
            <div class="mini-stat info"><span class="k">الحضور</span><span class="v m-ltr">92%</span><span class="r">عدد الحصص: <span class="m-ltr">23</span> من <span class="m-ltr">25</span></span></div>
          </div>
          <div class="mini-row"><svg class="i" style="color:#18794e;font-size:1.4em"><use href="#i-message-circle"/></svg><div class="who"><b>إرسال الدرجات إلى ولي الأمر عبر واتساب</b></div><span class="m-chip ok">تم الإرسال</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen bleed">
        <div class="ui mini" style="--w:var(--mini-w, 66);--h:26">
          <div class="mini-split">
            <div class="mini-stat ok"><span class="k">Recitation</span><span class="v"><span class="m-ltr">8.7</span> <small style="font-size:.5em">/ 10</small></span><span class="r">Excellent</span></div>
            <div class="mini-stat ok"><span class="k">Homework</span><span class="v"><span class="m-ltr">7.9</span> <small style="font-size:.5em">/ 10</small></span><span class="r">Very good</span></div>
            <div class="mini-stat ok"><span class="k">Exams</span><span class="v m-ltr">88%</span><span class="r">Excellent</span></div>
            <div class="mini-stat info"><span class="k">Attendance</span><span class="v m-ltr">92%</span><span class="r">Sessions: 23 of 25</span></div>
          </div>
          <div class="mini-row"><svg class="i" style="color:#18794e;font-size:1.4em"><use href="#i-message-circle"/></svg><div class="who"><b>Send the marks to the guardian on WhatsApp</b></div><span class="m-chip ok">Sent</span></div>
        </div>
      </div>
    `,
  },
  notifications: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:14.5">
          <div class="mini-notif"><span class="m-tile ok"><svg class="i"><use href="#i-banknote"/></svg></span><div><b>تم تحصيل <span class="m-ltr">350 ج.م</span></b><small>يوسف أحمد محمود · منذ دقيقتين</small></div></div>
          <div class="mini-notif"><span class="m-tile warn"><svg class="i"><use href="#i-bell"/></svg></span><div><b>طلاب متأخرون في السداد: <span class="m-ltr">13</span></b><small>ملخص اليوم</small></div></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:14.5">
          <div class="mini-notif"><span class="m-tile ok"><svg class="i"><use href="#i-banknote"/></svg></span><div><b>EGP 350 collected</b><small>Youssef Ahmed · 2 minutes ago</small></div></div>
          <div class="mini-notif"><span class="m-tile warn"><svg class="i"><use href="#i-bell"/></svg></span><div><b>Overdue students: 13</b><small>Daily digest</small></div></div>
        </div>
      </div>
    `,
  },
  lms: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:14.5">
          <div class="mini-map"><span class="col">شهر أكتوبر مسدد</span><span class="arrow">‹</span><span class="col">دورة أكتوبر</span></div>
          <div class="mini-row"><div class="who"><b>يوسف أحمد محمود</b><small>الثالث الثانوي</small></div><span class="m-chip ok">مشترك</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:14.5">
          <div class="mini-map"><span class="col">October paid</span><span class="arrow">›</span><span class="col">October course</span></div>
          <div class="mini-row"><div class="who"><b>Youssef Ahmed</b><small>Grade 12</small></div><span class="m-chip ok">Subscribed</span></div>
        </div>
      </div>
    `,
  },
  roles: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:9.4">
          <div class="mini-roles"><span class="m-chip on">المالك</span><span class="m-chip">مدير المركز</span><span class="m-chip">السكرتير</span><span class="m-chip">المحاسب</span><span class="m-chip">المدرس</span><span class="m-chip">المساعد</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:9.4">
          <div class="mini-roles"><span class="m-chip on">Owner</span><span class="m-chip">Administrator</span><span class="m-chip">Secretary</span><span class="m-chip">Accountant</span><span class="m-chip">Teacher</span><span class="m-chip">Assistant</span></div>
        </div>
      </div>
    `,
  },
  import: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:17.9">
          <div class="mini-steps"><span class="done">رفع الملف</span><span class="done">ربط الأعمدة</span><span class="on">المراجعة</span><span>الانتهاء</span></div>
          <div class="mini-map"><span class="col">الاسم الكامل</span><span class="arrow">‹</span><span class="col">اسم الطالب</span></div>
          <div class="mini-map"><span class="col">رقم ولي الأمر</span><span class="arrow">‹</span><span class="col">رقم محمول ولي الأمر</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:17.9">
          <div class="mini-steps"><span class="done">Upload</span><span class="done">Match columns</span><span class="on">Review</span><span>Done</span></div>
          <div class="mini-map"><span class="col">Full name</span><span class="arrow">›</span><span class="col">Student name</span></div>
          <div class="mini-map"><span class="col">Parent’s number</span><span class="arrow">›</span><span class="col">Guardian’s mobile</span></div>
        </div>
      </div>
    `,
  },
  desktop: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:22.5">
          <div class="mini-desk"><div class="win"><div class="bar"><span class="m-chev"></span><b>ECMS Pro — مركز النور التعليمي</b><i></i><i></i><i></i></div><div class="body"><div class="sb"><span class="on">الرئيسية</span><span>شاشة الاستقبال</span><span>الطلاب</span><span>تسجيل الحضور</span><span>الحسابات</span></div><div class="ct"><div><small>حصص اليوم</small><b class="m-ltr">14</b></div><div><small>نسبة الحضور</small><b class="m-ltr">91%</b></div><div class="wide"><small>المحصَّل اليوم</small><b class="m-ltr" style="font-size:1.4em">4,550 ج.م</b></div></div></div></div><span class="os">Windows · macOS · Linux</span></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:22.5">
          <div class="mini-desk"><div class="win"><div class="bar"><span class="m-chev"></span><b>ECMS Pro — Al Nour Education Center</b><i></i><i></i><i></i></div><div class="body"><div class="sb"><span class="on">Home</span><span>Reception screen</span><span>Students</span><span>Take attendance</span><span>Accounts</span></div><div class="ct"><div><small>Today’s sessions</small><b class="m-ltr">14</b></div><div><small>Attendance rate</small><b class="m-ltr">91%</b></div><div class="wide"><small>Collected today</small><b class="m-ltr" style="font-size:1.4em">EGP 4,550</b></div></div></div></div><span class="os">Windows · macOS · Linux</span></div>
        </div>
      </div>
    `,
  },
  address: {
    ar: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:18.3">
          <div class="mini-url"><svg class="i"><use href="#i-lock"/></svg><span><b>alnour</b>.ecms.tadreb.live</span></div>
          <div class="mini-row"><svg class="i" style="color:#18794e;font-size:1.3em"><use href="#i-shield-check"/></svg><div class="who"><b>قاعدة بيانات مستقلة لمركزك</b></div></div>
          <div class="mini-row"><svg class="i" style="color:#18794e;font-size:1.3em"><use href="#i-circle-check"/></svg><div class="who"><b>نسخة احتياطية كل يوم</b></div></div>
        </div>
      </div>
    `,
    en: `
      <div class="frame screen">
        <div class="ui mini" style="--w:40;--h:18.3">
          <div class="mini-url"><svg class="i"><use href="#i-lock"/></svg><span><b>alnour</b>.ecms.tadreb.live</span></div>
          <div class="mini-row"><svg class="i" style="color:#18794e;font-size:1.3em"><use href="#i-shield-check"/></svg><div class="who"><b>A database for your center alone</b></div></div>
          <div class="mini-row"><svg class="i" style="color:#18794e;font-size:1.3em"><use href="#i-circle-check"/></svg><div class="who"><b>A backup every day</b></div></div>
        </div>
      </div>
    `,
  },
} as const satisfies Record<string, L>;
