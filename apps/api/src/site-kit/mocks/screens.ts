/**
 * The mock screens of the product (docs/DESIGN.md §9.6): the `.ui` element of each live screen, drawn `--w` × `--h` em
 * (1em = 10px; the CSS scales it to its frame) and sized in em, in Arabic and English. `--h` is the drawing's measured
 * height (`--h-narrow` without the side menu / the simplified reception screen); scripts/site-shots.mjs fails when the
 * content outgrows it, so change it with the drawing. The frames (browser, phone, paper) are added by mocks/index.ts.
 * GENERATED from the M1.1 mocks (docs/design/mock/home.html and home-en.html) and kept in step with them by hand:
 * markup and texts as the mock draws them. `<!--QR-->`, `<!--BARCODE-->`, `<!--TADREB-->` are filled by mocks/index.ts.
 * Static drawings authored here, never data: index.ts wraps them with trusted().
 */
import type { L } from '@ecms/shared';

/** شاشة الاستقبال (/pos) after a card scan: the student card, the amount, the keypad and the payment column. */
export const POS_UI: L = {
  ar: `
    <div class="ui pos" style="--w:var(--pos-w, 100);--h:65.4;--h-narrow:73.1">
      <div class="pos-top">
        <div class="brand-b"><span class="m-chev"></span><div><b>شاشة الاستقبال</b><small>مركز النور التعليمي</small></div></div>
        <div class="meta"><span><svg class="i"><use href="#i-circle-user"/></svg> سارة محمود</span><span class="clock m-ltr">4:12 م</span></div>
        <span class="m-btn"><svg class="i"><use href="#i-receipt-text"/></svg>ملخص اليوم</span>
        <div class="icons"><svg class="i"><use href="#i-maximize"/></svg><svg class="i"><use href="#i-layout-dashboard"/></svg><svg class="i"><use href="#i-log-out"/></svg></div>
      </div>
      <div class="pos-scan">
        <div class="m-field focus"><svg class="i"><use href="#i-scan-line"/></svg><b>ST00142</b></div>
        <span class="m-btn line"><svg class="i"><use href="#i-search"/></svg>بحث</span>
        <span class="m-btn"><svg class="i"><use href="#i-user-search"/></svg>بحث بالاسم</span>
      </div>
      <div class="pos-msg"><svg class="i"><use href="#i-circle-check"/></svg>تم تسجيل الحضور: رياضيات الثالث الثانوي · حاضر</div>
      <div class="pos-body">
        <div class="m-card pos-student">
          <div class="who"><span class="m-av ink">يأ</span><div><b>يوسف أحمد محمود</b><span><span class="m-ltr">ST00142</span> · الثالث الثانوي</span></div></div>
          <div class="grps">
            <div class="g"><span>رياضيات الثالث الثانوي</span><span class="m-chip ok"><span class="m-dot"></span>حاضر</span></div>
            <div class="g"><span>فيزياء الثالث الثانوي</span><span class="m-chip">الأحد <span class="m-ltr">6:00 م</span></span></div>
          </div>
          <div class="money">
            <div class="under"><span class="k">آخر إيصال</span><span class="m-ltr m-b" style="font-size:1.25em">RC-2026-000317</span></div>
            <div><span class="k">المستحق الآن</span><span class="v bad m-ltr">350 ج.م</span></div>
            <div class="under"><span class="k">ولي الأمر</span><span class="m-ltr m-b" style="font-size:1.25em">010 1234 5678</span></div>
            <div><span class="k">الرصيد</span><span class="v m-ltr">0 ج.م</span></div>
          </div>
          <div class="scanline"></div>
        </div>
        <div class="m-card pos-work">
          <div class="pos-tabs">
            <span class="on"><svg class="i"><use href="#i-banknote"/></svg>تحصيل</span>
            <span><svg class="i"><use href="#i-clipboard-check"/></svg>الحضور</span>
            <span><svg class="i"><use href="#i-book-open"/></svg>التسميع والواجب</span>
            <span><svg class="i"><use href="#i-graduation-cap"/></svg>الاختبارات</span>
          </div>
          <div class="pos-collect">
            <div>
              <div class="pos-amount"><span class="k">المبلغ</span><span class="v">350<small>ج.م</small></span></div>
              <div class="pos-keys"><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span><span>.</span><span>0</span><span><svg class="i"><use href="#i-delete"/></svg></span></div>
            </div>
            <div class="pos-pay">
              <div class="pos-methods"><span class="on">نقدًا</span><span>فودافون كاش</span><span>إنستاباي</span></div>
              <dl class="pos-preview">
                <div><dt>المستحق الآن</dt><dd class="m-ltr">350 ج.م</dd></div>
                <div><dt>الباقي بعد الدفع</dt><dd class="m-ltr">0 ج.م</dd></div>
              </dl>
              <span class="m-btn red"><svg class="i"><use href="#i-printer"/></svg>تحصيل وطباعة</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
  en: `
    <div class="ui pos" style="--w:var(--pos-w, 100);--h:65.4;--h-narrow:73.1">
      <div class="pos-top">
        <div class="brand-b"><span class="m-chev"></span><div><b>Reception screen</b><small>Al Nour Education Center</small></div></div>
        <div class="meta"><span><svg class="i"><use href="#i-circle-user"/></svg> Sara Mahmoud</span><span class="clock m-ltr">4:12 PM</span></div>
        <span class="m-btn"><svg class="i"><use href="#i-receipt-text"/></svg>Today’s summary</span>
        <div class="icons"><svg class="i"><use href="#i-maximize"/></svg><svg class="i"><use href="#i-layout-dashboard"/></svg><svg class="i"><use href="#i-log-out"/></svg></div>
      </div>
      <div class="pos-scan">
        <div class="m-field focus"><svg class="i"><use href="#i-scan-line"/></svg><b>ST00142</b></div>
        <span class="m-btn line"><svg class="i"><use href="#i-search"/></svg>Search</span>
        <span class="m-btn"><svg class="i"><use href="#i-user-search"/></svg>Search by name</span>
      </div>
      <div class="pos-msg"><svg class="i"><use href="#i-circle-check"/></svg>Checked in: Mathematics, Grade 12 · Present</div>
      <div class="pos-body">
        <div class="m-card pos-student">
          <div class="who"><span class="m-av ink">YA</span><div><b>Youssef Ahmed Mahmoud</b><span><span class="m-ltr">ST00142</span> · Grade 12</span></div></div>
          <div class="grps">
            <div class="g"><span>Mathematics, Grade 12</span><span class="m-chip ok"><span class="m-dot"></span>Present</span></div>
            <div class="g"><span>Physics, Grade 12</span><span class="m-chip">Sun <span class="m-ltr">6:00 PM</span></span></div>
          </div>
          <div class="money">
            <div class="under"><span class="k">Last receipt</span><span class="m-ltr m-b" style="font-size:1.25em">RC-2026-000317</span></div>
            <div><span class="k">Due now</span><span class="v bad m-ltr">EGP 350</span></div>
            <div class="under"><span class="k">Guardian</span><span class="m-ltr m-b" style="font-size:1.25em">010 1234 5678</span></div>
            <div><span class="k">Credit</span><span class="v m-ltr">EGP 0</span></div>
          </div>
          <div class="scanline"></div>
        </div>
        <div class="m-card pos-work">
          <div class="pos-tabs">
            <span class="on"><svg class="i"><use href="#i-banknote"/></svg>Collect</span>
            <span><svg class="i"><use href="#i-clipboard-check"/></svg>Attendance</span>
            <span><svg class="i"><use href="#i-book-open"/></svg>Recitation &amp; homework</span>
            <span><svg class="i"><use href="#i-graduation-cap"/></svg>Exams</span>
          </div>
          <div class="pos-collect">
            <div>
              <div class="pos-amount"><span class="k">Amount</span><span class="v"><small>EGP</small> 350</span></div>
              <div class="pos-keys"><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span><span>.</span><span>0</span><span><svg class="i"><use href="#i-delete"/></svg></span></div>
            </div>
            <div class="pos-pay">
              <div class="pos-methods"><span class="on">Cash</span><span>Vodafone Cash</span><span>InstaPay</span></div>
              <dl class="pos-preview">
                <div><dt>Due now</dt><dd class="m-ltr">EGP 350</dd></div>
                <div><dt>Due after this payment</dt><dd class="m-ltr">EGP 0</dd></div>
              </dl>
              <span class="m-btn red"><svg class="i"><use href="#i-printer"/></svg>Collect &amp; print</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};

/** The 80 mm thermal receipt. */
export const RECEIPT_UI: L = {
  ar: `
    <div class="ui rc" style="--w:27;--h:51.4">
      <span class="logo">ن</span>
      <div class="c"><b style="font-size:1.45em">مركز النور التعليمي</b></div>
      <div class="c m-b" style="font-size:1.35em">إيصال استلام نقدية</div>
      <div class="row"><span>رقم الإيصال</span><b class="m-ltr">RC-2026-000318</b></div>
      <div class="row"><span>استلمنا من</span><b>يوسف أحمد محمود</b></div>
      <div class="rule"></div>
      <div class="row"><span>رسوم شهر أكتوبر 2026</span><b class="m-ltr">350 ج.م</b></div>
      <div class="rule"></div>
      <div class="row"><b>الإجمالي</b><span class="big m-ltr">350 ج.م</span></div>
      <!--QR-->
      <div class="c" style="font-size:1.2em">امسح الرمز لعرض الإيصال</div>
      <div class="pb"><span>Powered by</span><!--TADREB--></div>
    </div>
  `,
  en: `
    <div class="ui rc" style="--w:27;--h:53.1">
      <span class="logo">AN</span>
      <div class="c"><b style="font-size:1.45em">Al Nour Education Center</b></div>
      <div class="c m-b" style="font-size:1.35em">Cash receipt</div>
      <div class="row"><span>Receipt #</span><b class="m-ltr">RC-2026-000318</b></div>
      <div class="row"><span>Received from</span><b>Youssef Ahmed Mahmoud</b></div>
      <div class="rule"></div>
      <div class="row"><span>October 2026 fees</span><b class="m-ltr">EGP 350</b></div>
      <div class="rule"></div>
      <div class="row"><b>Total</b><span class="big m-ltr">EGP 350</span></div>
      <!--QR-->
      <div class="c" style="font-size:1.2em">Scan the code to view this receipt</div>
      <div class="pb"><span>Powered by</span><!--TADREB--></div>
    </div>
  `,
};

/** The guardian's WhatsApp chat with the marks message (always Arabic: the message the parent gets). */
export const WHATSAPP_UI: L = {
  ar: `
    <div class="ui wa" style="--w:28">
                <div class="wa-head"><span class="m-av">ن</span><div><b style="font-size:1.35em">مركز النور التعليمي</b><br><span class="m-cap">حساب تجاري</span></div></div>
                <div class="wa-body">
                  <span class="wa-day">اليوم</span>
                  <div class="wa-msg">السيد ولي أمر الطالب المحترم،
    السلام عليكم ورحمة الله وبركاته،
    نحيط سيادتكم علمًا بدرجات يوسف أحمد محمود في حصة رياضيات الثالث الثانوي يوم السبت <span class="m-ltr">10/10/2026</span>:
    التسميع: <span class="m-ltr">9</span> من <span class="m-ltr">10</span> (ممتاز)
    الواجب: <span class="m-ltr">8</span> من <span class="m-ltr">10</span> (جيد جدًا)
    لمتابعة جميع الدرجات والنتائج: <span class="lnk">alnour.ecms.tadreb.live/s/k3J9xQ2v…</span>
    مركز النور التعليمي<span class="t m-ltr">5:31 م</span></div>
                </div>
                <div class="wa-input">رسالة</div>
              </div>
  `,
  en: `
    <div class="ui wa" style="--w:28" lang="ar" dir="rtl">
                <div class="wa-head"><span class="m-av">ن</span><div><b style="font-size:1.35em">مركز النور التعليمي</b><br><span class="m-cap">حساب تجاري</span></div></div>
                <div class="wa-body">
                  <span class="wa-day">اليوم</span>
                  <div class="wa-msg">السيد ولي أمر الطالب المحترم،
    السلام عليكم ورحمة الله وبركاته،
    نحيط سيادتكم علمًا بدرجات يوسف أحمد محمود في حصة رياضيات الثالث الثانوي يوم السبت <span class="m-ltr">10/10/2026</span>:
    التسميع: <span class="m-ltr">9</span> من <span class="m-ltr">10</span> (ممتاز)
    الواجب: <span class="m-ltr">8</span> من <span class="m-ltr">10</span> (جيد جدًا)
    لمتابعة جميع الدرجات والنتائج: <span class="lnk">alnour.ecms.tadreb.live/s/k3J9xQ2v…</span>
    مركز النور التعليمي<span class="t m-ltr">5:31 م</span></div>
                </div>
                <div class="wa-input">رسالة</div>
              </div>
  `,
};

/** كشف الحضور (/attendance/:id) with the side menu. */
export const ATTENDANCE_UI: L = {
  ar: `
    <div class="ui sheet" style="--w:104;--h:57.6">
      <div class="m-sidebar">
        <div class="it"><svg class="i"><use href="#i-layout-dashboard"/></svg>الرئيسية</div>
        <div class="it"><svg class="i"><use href="#i-bell"/></svg>الإشعارات</div>
        <div class="it"><svg class="i"><use href="#i-scan-line"/></svg>شاشة الاستقبال</div>
        <div class="it"><svg class="i"><use href="#i-scan-face"/></svg>الحضور الذاتي</div>
        <div class="it"><svg class="i"><use href="#i-graduation-cap"/></svg>الطلاب</div>
        <div class="it on"><svg class="i"><use href="#i-clipboard-check"/></svg>تسجيل الحضور</div>
        <div class="it"><svg class="i"><use href="#i-wallet"/></svg>الحسابات</div>
        <div class="it"><svg class="i"><use href="#i-book-open"/></svg>المنصة التعليمية</div>
        <div class="it"><svg class="i"><use href="#i-shield-check"/></svg>الإدارة</div>
      </div>
      <div class="sheet-main">
        <div class="sheet-head">
          <div>
            <div class="m-title"><span class="m-chev"></span>رياضيات الثالث الثانوي – السبت والثلاثاء</div>
            <div class="meta"><span><svg class="i"><use href="#i-book-open"/></svg>الرياضيات</span><span><svg class="i"><use href="#i-circle-user"/></svg>أ. محمد سامي</span><span><svg class="i"><use href="#i-calendar"/></svg>السبت <span class="m-ltr">10/10/2026</span></span><span><svg class="i"><use href="#i-clock"/></svg><span class="m-ltr">4:00 م – 5:30 م</span></span></div>
          </div>
          <div class="sheet-counts">
            <div><span class="k" style="color:#18794e"><svg class="i"><use href="#i-circle-check"/></svg>حاضر</span><span class="v">21</span></div>
            <div><span class="k" style="color:#9a5b00"><svg class="i"><use href="#i-clock"/></svg>متأخر</span><span class="v">2</span></div>
            <div><span class="k" style="color:#2b5c8a"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span><span class="v">1</span></div>
            <div><span class="k" style="color:#c4001f"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span><span class="v">2</span></div>
            <div><span class="k"><svg class="i"><use href="#i-circle-dashed"/></svg>لم يُسجَّل بعد</span><span class="v">0</span></div>
          </div>
        </div>
        <div class="sheet-tools">
          <div class="m-field"><svg class="i"><use href="#i-scan-line"/></svg>امسح بطاقة الطالب أو اكتب الكود</div>
          <span class="m-btn line"><svg class="i"><use href="#i-check"/></svg>الكل حاضر</span>
          <span class="m-btn line">الباقون غائبون</span>
          <span class="m-btn line"><svg class="i"><use href="#i-user-plus"/></svg>طالب من مجموعة أخرى</span>
        </div>
        <div class="sheet-rows">
          <div class="sheet-row focus">
            <div class="who"><span class="m-av">يأ</span><div><b>يوسف أحمد محمود</b><small><span class="m-ltr">ST00142</span></small></div></div>
            <span class="m-seg"><span class="p on"><svg class="i"><use href="#i-circle-check"/></svg>حاضر</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>متأخر</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span></span>
            <span class="scores"><span class="m-score">تسميع <span class="m-ltr"><b>9</b> / 10</span></span><span class="m-score">واجب <span class="m-ltr"><b>8</b> / 10</span></span></span>
            <div class="wa"><span><svg class="i"><use href="#i-message-circle"/></svg>ولي الأمر ✓</span><span><svg class="i"><use href="#i-message-circle"/></svg>الطالب</span></div>
          </div>
          <div class="sheet-row">
            <div class="who"><span class="m-av">مس</span><div><b>مريم سامح عبد الله</b><small><span class="m-ltr">ST00157</span><span class="owe">المستحق: <span class="m-ltr">350 ج.م</span></span></small></div></div>
            <span class="m-seg"><span class="p"><svg class="i"><use href="#i-circle-check"/></svg>حاضر</span><span class="l on"><svg class="i"><use href="#i-clock"/></svg>متأخر</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span></span>
            <span class="scores"><span class="m-score">تسميع <span class="m-ltr"><b>7</b> / 10</span></span><span class="m-score">واجب <span class="m-ltr"><b>10</b> / 10</span></span></span>
          </div>
          <div class="sheet-row">
            <div class="who"><span class="m-av">عخ</span><div><b>عمر خالد النجار</b><small><span class="m-ltr">ST00163</span></small></div></div>
            <span class="m-seg"><span class="p"><svg class="i"><use href="#i-circle-check"/></svg>حاضر</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>متأخر</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span><span class="a on"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span></span>
            <span class="scores"><span class="m-score off">تسميع <span class="m-ltr">/ 10</span></span><span class="m-score off">واجب <span class="m-ltr">/ 10</span></span></span>
            <div class="wa"><span><svg class="i"><use href="#i-message-circle"/></svg>مراسلة ولي الأمر عبر واتساب</span></div>
          </div>
          <div class="sheet-row">
            <div class="who"><span class="m-av">سع</span><div><b>سلمى عادل إبراهيم</b><small><span class="m-ltr">ST00171</span></small></div></div>
            <span class="m-seg"><span class="p on"><svg class="i"><use href="#i-circle-check"/></svg>حاضر</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>متأخر</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>بعذر</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>غائب</span></span>
            <span class="scores"><span class="m-score">تسميع <span class="m-ltr"><b>10</b> / 10</span></span><span class="m-score">واجب <span class="m-ltr"><b>9</b> / 10</span></span></span>
          </div>
        </div>
        <div class="sheet-save"><svg class="i"><use href="#i-circle-check"/></svg>تم الحفظ ✓</div>
      </div>
    </div>
  `,
  en: `
    <div class="ui sheet" style="--w:104;--h:61.3;--h-narrow:57.6">
      <div class="m-sidebar">
        <div class="it"><svg class="i"><use href="#i-layout-dashboard"/></svg>Home</div>
        <div class="it"><svg class="i"><use href="#i-bell"/></svg>Notifications</div>
        <div class="it"><svg class="i"><use href="#i-scan-line"/></svg>Reception screen</div>
        <div class="it"><svg class="i"><use href="#i-scan-face"/></svg>Self check-in</div>
        <div class="it"><svg class="i"><use href="#i-graduation-cap"/></svg>Students</div>
        <div class="it on"><svg class="i"><use href="#i-clipboard-check"/></svg>Take attendance</div>
        <div class="it"><svg class="i"><use href="#i-wallet"/></svg>Accounts</div>
        <div class="it"><svg class="i"><use href="#i-book-open"/></svg>LMS</div>
        <div class="it"><svg class="i"><use href="#i-shield-check"/></svg>Administration</div>
      </div>
      <div class="sheet-main">
        <div class="sheet-head">
          <div>
            <div class="m-title"><span class="m-chev"></span>Mathematics, Grade 12 – Sat &amp; Tue</div>
            <div class="meta"><span><svg class="i"><use href="#i-book-open"/></svg>Mathematics</span><span><svg class="i"><use href="#i-circle-user"/></svg>Mr Mohamed Samy</span><span><svg class="i"><use href="#i-calendar"/></svg>Sat <span class="m-ltr">10/10/2026</span></span><span><svg class="i"><use href="#i-clock"/></svg><span class="m-ltr">4:00 PM – 5:30 PM</span></span></div>
          </div>
          <div class="sheet-counts">
            <div><span class="k" style="color:#18794e"><svg class="i"><use href="#i-circle-check"/></svg>Present</span><span class="v">21</span></div>
            <div><span class="k" style="color:#9a5b00"><svg class="i"><use href="#i-clock"/></svg>Late</span><span class="v">2</span></div>
            <div><span class="k" style="color:#2b5c8a"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span><span class="v">1</span></div>
            <div><span class="k" style="color:#c4001f"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span><span class="v">2</span></div>
            <div><span class="k"><svg class="i"><use href="#i-circle-dashed"/></svg>Unmarked</span><span class="v">0</span></div>
          </div>
        </div>
        <div class="sheet-tools">
          <div class="m-field"><svg class="i"><use href="#i-scan-line"/></svg>Scan the student card or type the code</div>
          <span class="m-btn line"><svg class="i"><use href="#i-check"/></svg>All present</span>
          <span class="m-btn line">Rest absent</span>
          <span class="m-btn line"><svg class="i"><use href="#i-user-plus"/></svg>Student from another group</span>
        </div>
        <div class="sheet-rows">
          <div class="sheet-row focus">
            <div class="who"><span class="m-av">YA</span><div><b>Youssef Ahmed Mahmoud</b><small><span class="m-ltr">ST00142</span></small></div></div>
            <span class="m-seg"><span class="p on"><svg class="i"><use href="#i-circle-check"/></svg>Present</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>Late</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span></span>
            <span class="scores"><span class="m-score">Recitation <span class="m-ltr"><b>9</b> / 10</span></span><span class="m-score">Homework <span class="m-ltr"><b>8</b> / 10</span></span></span>
            <div class="wa"><span><svg class="i"><use href="#i-message-circle"/></svg>Guardian ✓</span><span><svg class="i"><use href="#i-message-circle"/></svg>Student</span></div>
          </div>
          <div class="sheet-row">
            <div class="who"><span class="m-av">MS</span><div><b>Mariam Sameh Abdallah</b><small><span class="m-ltr">ST00157</span><span class="owe">Owes <span class="m-ltr">EGP 350</span></span></small></div></div>
            <span class="m-seg"><span class="p"><svg class="i"><use href="#i-circle-check"/></svg>Present</span><span class="l on"><svg class="i"><use href="#i-clock"/></svg>Late</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span></span>
            <span class="scores"><span class="m-score">Recitation <span class="m-ltr"><b>7</b> / 10</span></span><span class="m-score">Homework <span class="m-ltr"><b>10</b> / 10</span></span></span>
          </div>
          <div class="sheet-row">
            <div class="who"><span class="m-av">OK</span><div><b>Omar Khaled El-Naggar</b><small><span class="m-ltr">ST00163</span></small></div></div>
            <span class="m-seg"><span class="p"><svg class="i"><use href="#i-circle-check"/></svg>Present</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>Late</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span><span class="a on"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span></span>
            <span class="scores"><span class="m-score off">Recitation <span class="m-ltr">/ 10</span></span><span class="m-score off">Homework <span class="m-ltr">/ 10</span></span></span>
            <div class="wa"><span><svg class="i"><use href="#i-message-circle"/></svg>Message the guardian on WhatsApp</span></div>
          </div>
          <div class="sheet-row">
            <div class="who"><span class="m-av">SA</span><div><b>Salma Adel Ibrahim</b><small><span class="m-ltr">ST00171</span></small></div></div>
            <span class="m-seg"><span class="p on"><svg class="i"><use href="#i-circle-check"/></svg>Present</span><span class="l"><svg class="i"><use href="#i-clock"/></svg>Late</span><span class="e"><svg class="i"><use href="#i-clipboard-pen"/></svg>Excused</span><span class="a"><svg class="i"><use href="#i-circle-x"/></svg>Absent</span></span>
            <span class="scores"><span class="m-score">Recitation <span class="m-ltr"><b>10</b> / 10</span></span><span class="m-score">Homework <span class="m-ltr"><b>9</b> / 10</span></span></span>
          </div>
        </div>
        <div class="sheet-save"><svg class="i"><use href="#i-circle-check"/></svg>Saved ✓</div>
      </div>
    </div>
  `,
};

/** جهاز الحضور الذاتي (/kiosk) after a scan. */
export const KIOSK_UI: L = {
  ar: `
    <div class="ui kiosk" style="--w:100;--h:56">
      <div class="brand-k"><span class="m-chev"></span>مركز النور التعليمي</div>
      <div class="ring"><svg class="i"><use href="#i-scan-face"/></svg></div>
      <h4>امسح بطاقتك</h4>
      <p class="hint">قرّب بطاقة الطالب من القارئ</p>
      <div class="welcome"><b>أهلًا يوسف</b><span>تم تسجيل حضورك: رياضيات الثالث الثانوي <span class="m-ltr">4:00 م</span></span></div>
    </div>
  `,
  en: `
    <div class="ui kiosk" style="--w:100;--h:56">
      <div class="brand-k"><span class="m-chev"></span>Al Nour Education Center</div>
      <div class="ring"><svg class="i"><use href="#i-scan-face"/></svg></div>
      <h4>Scan your card</h4>
      <p class="hint">Hold your student card to the reader</p>
      <div class="welcome"><b>Welcome, Youssef</b><span>You are checked in: Mathematics, Grade 12 <span class="m-ltr">4:00 PM</span></span></div>
    </div>
  `,
};

/** The printed student card. */
export const CARD_UI: L = {
  ar: `
    <div class="ui cardp">
      <div class="top"><b>مركز النور التعليمي</b><span class="lg">ن</span></div>
      <div class="mid"><div class="nm"><b>يوسف أحمد محمود</b><span>الثالث الثانوي</span><span class="code">ST00142</span></div><!--QR--></div>
      <!--BARCODE-->
    </div>
  `,
  en: `
    <div class="ui cardp">
      <div class="top"><b>Al Nour Education Center</b><span class="lg">AN</span></div>
      <div class="mid"><div class="nm"><b>Youssef Ahmed Mahmoud</b><span>Grade 12</span><span class="code">ST00142</span></div><!--QR--></div>
      <!--BARCODE-->
    </div>
  `,
};

/** حساب الطالب: dues, credit, installments. */
export const ACCOUNT_UI: L = {
  ar: `
    <div class="ui acct" style="--w:104;--h:58.7">
      <div class="m-sidebar">
        <div class="it"><svg class="i"><use href="#i-layout-dashboard"/></svg>الرئيسية</div>
        <div class="it"><svg class="i"><use href="#i-bell"/></svg>الإشعارات</div>
        <div class="it"><svg class="i"><use href="#i-scan-line"/></svg>شاشة الاستقبال</div>
        <div class="it on"><svg class="i"><use href="#i-graduation-cap"/></svg>الطلاب</div>
        <div class="it"><svg class="i"><use href="#i-clipboard-check"/></svg>تسجيل الحضور</div>
        <div class="it"><svg class="i"><use href="#i-wallet"/></svg>الحسابات</div>
        <div class="it"><svg class="i"><use href="#i-book-open"/></svg>المنصة التعليمية</div>
        <div class="it"><svg class="i"><use href="#i-shield-check"/></svg>الإدارة</div>
      </div>
      <div class="acct-main">
        <div class="acct-head">
          <span class="m-av">يأ</span>
          <div><b>يوسف أحمد محمود</b><small><span class="m-ltr">ST00142</span> · الثالث الثانوي · <span class="m-chip ok">مستمر</span></small></div>
          <div class="actions"><span class="m-btn line"><svg class="i"><use href="#i-undo-2"/></svg>استرداد</span><span class="m-btn red"><svg class="i"><use href="#i-banknote"/></svg>تحصيل دفعة</span></div>
        </div>
        <div class="acct-tabs"><span>البيانات الأساسية</span><span>ولي الأمر</span><span>المجموعات</span><span>الحضور</span><span>الدرجات</span><span class="on">خطة الدفع والمدفوعات</span><span>المنصة</span></div>
        <div class="acct-kpis">
          <div class="m-card m-kpi"><span class="lbl">المستحق الآن</span><span class="val bad m-ltr">350 ج.م</span><span class="hint">شهر أكتوبر 2026</span></div>
          <div class="m-card m-kpi"><span class="lbl">متأخرات</span><span class="val m-ltr">0 ج.م</span><span class="hint">لا توجد متأخرات</span></div>
          <div class="m-card m-kpi"><span class="lbl">الرصيد</span><span class="val m-ltr">50 ج.م</span><span class="hint">يُخصم تلقائيًا من الشهور القادمة</span></div>
          <div class="m-card m-kpi"><span class="lbl">الاستحقاق القادم</span><span class="val m-ltr" style="font-size:2em">01/11/2026</span><span class="hint">غير مستحق بعد: <span class="m-ltr">350 ج.م</span></span></div>
        </div>
        <div class="m-card acct-table">
          <h5>الأقساط والمستحقات</h5>
          <table>
            <tr><th>البند</th><th>الاستحقاق</th><th>المبلغ</th><th>المدفوع</th><th>الباقي</th><th>الحالة</th></tr>
            <tr><td>رسوم التسجيل</td><td class="m-ltr">01/09/2026</td><td class="m-ltr">100 ج.م</td><td class="m-ltr">100 ج.م</td><td class="m-ltr">0 ج.م</td><td><span class="m-chip ok">مدفوع</span></td></tr>
            <tr><td>شهر سبتمبر 2026</td><td class="m-ltr">01/09/2026</td><td class="m-ltr">350 ج.م</td><td class="m-ltr">350 ج.م</td><td class="m-ltr">0 ج.م</td><td><span class="m-chip ok">مدفوع</span></td></tr>
            <tr><td>شهر أكتوبر 2026</td><td class="m-ltr">01/10/2026</td><td class="m-ltr">350 ج.م</td><td class="m-ltr">0 ج.م</td><td class="m-ltr">350 ج.م</td><td><span class="m-chip warn">مستحق</span></td></tr>
            <tr><td>شهر نوفمبر 2026</td><td class="m-ltr">01/11/2026</td><td class="m-ltr">350 ج.م</td><td class="m-ltr">0 ج.م</td><td class="m-ltr">350 ج.م</td><td><span class="m-chip">قادم</span></td></tr>
          </table>
        </div>
      </div>
    </div>
  `,
  en: `
    <div class="ui acct" style="--w:104;--h:60.3">
      <div class="m-sidebar">
        <div class="it"><svg class="i"><use href="#i-layout-dashboard"/></svg>Home</div>
        <div class="it"><svg class="i"><use href="#i-bell"/></svg>Notifications</div>
        <div class="it"><svg class="i"><use href="#i-scan-line"/></svg>Reception screen</div>
        <div class="it on"><svg class="i"><use href="#i-graduation-cap"/></svg>Students</div>
        <div class="it"><svg class="i"><use href="#i-clipboard-check"/></svg>Take attendance</div>
        <div class="it"><svg class="i"><use href="#i-wallet"/></svg>Accounts</div>
        <div class="it"><svg class="i"><use href="#i-book-open"/></svg>LMS</div>
        <div class="it"><svg class="i"><use href="#i-shield-check"/></svg>Administration</div>
      </div>
      <div class="acct-main">
        <div class="acct-head">
          <span class="m-av">YA</span>
          <div><b>Youssef Ahmed Mahmoud</b><small><span class="m-ltr">ST00142</span> · Grade 12 · <span class="m-chip ok">Active</span></small></div>
          <div class="actions"><span class="m-btn line"><svg class="i"><use href="#i-undo-2"/></svg>Refund</span><span class="m-btn red"><svg class="i"><use href="#i-banknote"/></svg>Receive payment</span></div>
        </div>
        <div class="acct-tabs"><span>Basic info</span><span>Guardian</span><span>Groups</span><span>Attendance</span><span>Marks</span><span class="on">Plan &amp; payments</span><span>LMS</span></div>
        <div class="acct-kpis">
          <div class="m-card m-kpi"><span class="lbl">Due now</span><span class="val bad m-ltr">EGP 350</span><span class="hint">October 2026</span></div>
          <div class="m-card m-kpi"><span class="lbl">Overdue</span><span class="val m-ltr">EGP 0</span><span class="hint">Nothing overdue</span></div>
          <div class="m-card m-kpi"><span class="lbl">Credit</span><span class="val m-ltr">EGP 50</span><span class="hint">Paid automatically into upcoming months</span></div>
          <div class="m-card m-kpi"><span class="lbl">Next due</span><span class="val m-ltr" style="font-size:2em">01/11/2026</span><span class="hint">Not due yet: EGP 350</span></div>
        </div>
        <div class="m-card acct-table">
          <h5>Installments</h5>
          <table>
            <tr><th>Item</th><th>Due</th><th>Amount</th><th>Paid</th><th>Remaining</th><th>Status</th></tr>
            <tr><td>Registration fee</td><td class="m-ltr">01/09/2026</td><td class="m-ltr">EGP 100</td><td class="m-ltr">EGP 100</td><td class="m-ltr">EGP 0</td><td><span class="m-chip ok">Paid</span></td></tr>
            <tr><td>September 2026</td><td class="m-ltr">01/09/2026</td><td class="m-ltr">EGP 350</td><td class="m-ltr">EGP 350</td><td class="m-ltr">EGP 0</td><td><span class="m-chip ok">Paid</span></td></tr>
            <tr><td>October 2026</td><td class="m-ltr">01/10/2026</td><td class="m-ltr">EGP 350</td><td class="m-ltr">EGP 0</td><td class="m-ltr">EGP 350</td><td><span class="m-chip warn">Due</span></td></tr>
            <tr><td>November 2026</td><td class="m-ltr">01/11/2026</td><td class="m-ltr">EGP 350</td><td class="m-ltr">EGP 0</td><td class="m-ltr">EGP 350</td><td><span class="m-chip">Upcoming</span></td></tr>
          </table>
        </div>
      </div>
    </div>
  `,
};

/** The results page (/s/:token) on the guardian's phone. */
export const RESULTS_UI: L = {
  ar: `
    <div class="ui results">
      <div class="center"><span class="lg">ن</span><b>مركز النور التعليمي</b></div>
      <div class="m-card stu"><b>يوسف أحمد محمود</b><span><span class="m-ltr">ST00142</span> · الثالث الثانوي</span><span>آخر أربعة أشهر: من <span class="m-ltr">10/06/2026</span> إلى <span class="m-ltr">10/10/2026</span></span></div>
      <div class="m-card subj">
        <div class="hd"><b>الرياضيات</b><span>أ. محمد سامي</span></div>
        <div class="tiles">
          <div class="t-info"><span class="k">الحضور</span><span class="v m-ltr">92%</span><span class="r">عدد الحصص: <span class="m-ltr">23</span> من <span class="m-ltr">25</span></span></div>
          <div class="t-ok"><span class="k">التسميع</span><span class="v m-ltr">87%</span><span class="r">ممتاز</span></div>
          <div class="t-ok"><span class="k">الواجب</span><span class="v m-ltr">79%</span><span class="r">جيد جدًا</span></div>
          <div class="t-ok"><span class="k">الاختبارات</span><span class="v m-ltr">88%</span><span class="r">ممتاز</span></div>
        </div>
        <div class="exams">
          <div><span>اختبار الوحدة الأولى</span><b><span class="m-ltr">18</span> من <span class="m-ltr">20</span></b></div>
          <div><span>اختبار الوحدة الثانية</span><b><span class="m-ltr">17</span> من <span class="m-ltr">20</span></b></div>
        </div>
      </div>
      <div class="m-card subj">
        <div class="hd"><b>الفيزياء</b><span>أ. منى عبد الرحمن</span></div>
        <div class="tiles">
          <div class="t-info"><span class="k">الحضور</span><span class="v m-ltr">100%</span><span class="r">عدد الحصص: <span class="m-ltr">12</span> من <span class="m-ltr">12</span></span></div>
          <div class="t-ok"><span class="k">التسميع</span><span class="v m-ltr">76%</span><span class="r">جيد جدًا</span></div>
        </div>
      </div>
    </div>
  `,
  en: `
    <div class="ui results">
      <div class="center"><span class="lg">AN</span><b>Al Nour Education Center</b></div>
      <div class="m-card stu"><b>Youssef Ahmed Mahmoud</b><span><span class="m-ltr">ST00142</span> · Grade 12</span><span>Last four months: <span class="m-ltr">10/06/2026</span> to <span class="m-ltr">10/10/2026</span></span></div>
      <div class="m-card subj">
        <div class="hd"><b>Mathematics</b><span>Mr Mohamed Samy</span></div>
        <div class="tiles">
          <div class="t-info"><span class="k">Attendance</span><span class="v m-ltr">92%</span><span class="r">Sessions: 23 of 25</span></div>
          <div class="t-ok"><span class="k">Recitation</span><span class="v m-ltr">87%</span><span class="r">Excellent</span></div>
          <div class="t-ok"><span class="k">Homework</span><span class="v m-ltr">79%</span><span class="r">Very good</span></div>
          <div class="t-ok"><span class="k">Exams</span><span class="v m-ltr">88%</span><span class="r">Excellent</span></div>
        </div>
        <div class="exams">
          <div><span>Unit 1 exam</span><b class="m-ltr">18 / 20</b></div>
          <div><span>Unit 2 exam</span><b class="m-ltr">17 / 20</b></div>
        </div>
      </div>
      <div class="m-card subj">
        <div class="hd"><b>Physics</b><span>Ms Mona Abdelrahman</span></div>
        <div class="tiles">
          <div class="t-info"><span class="k">Attendance</span><span class="v m-ltr">100%</span><span class="r">Sessions: 12 of 12</span></div>
          <div class="t-ok"><span class="k">Recitation</span><span class="v m-ltr">76%</span><span class="r">Very good</span></div>
        </div>
      </div>
    </div>
  `,
};

/** The home dashboard with its KPIs. */
export const DASHBOARD_UI: L = {
  ar: `
    <div class="ui dash" style="--w:116;--h:49.3">
      <div class="m-sidebar">
        <div class="it on"><svg class="i"><use href="#i-layout-dashboard"/></svg>الرئيسية</div>
        <div class="it"><svg class="i"><use href="#i-bell"/></svg>الإشعارات</div>
        <div class="it"><svg class="i"><use href="#i-scan-line"/></svg>شاشة الاستقبال</div>
        <div class="it"><svg class="i"><use href="#i-scan-face"/></svg>الحضور الذاتي</div>
        <div class="it"><svg class="i"><use href="#i-graduation-cap"/></svg>الطلاب</div>
        <div class="it"><svg class="i"><use href="#i-clipboard-check"/></svg>تسجيل الحضور</div>
        <div class="it"><svg class="i"><use href="#i-wallet"/></svg>الحسابات</div>
        <div class="it"><svg class="i"><use href="#i-book-open"/></svg>المنصة التعليمية</div>
        <div class="it"><svg class="i"><use href="#i-shield-check"/></svg>الإدارة</div>
      </div>
      <div class="dash-main">
        <div class="dash-head">
          <div><div class="m-title"><span class="m-chev"></span>مساء الخير، أحمد</div><small>مركز النور التعليمي · السبت <span class="m-ltr">10/10/2026</span></small></div>
          <div class="quick"><span class="m-btn line"><svg class="i"><use href="#i-clipboard-check"/></svg>تسجيل الحضور</span><span class="m-btn line"><svg class="i"><use href="#i-upload"/></svg>استيراد طلاب</span><span class="m-btn line"><svg class="i"><use href="#i-user-plus"/></svg>طالب جديد</span><span class="m-btn red"><svg class="i"><use href="#i-banknote"/></svg>تحصيل</span></div>
        </div>
        <div class="dash-kpis">
          <div class="m-card m-kpi"><span class="lbl">الطلاب المستمرون <span class="m-tile"><svg class="i"><use href="#i-graduation-cap"/></svg></span></span><span class="val m-ltr">312</span><span class="hint"><span class="m-ltr">+18</span> هذا الشهر</span></div>
          <div class="m-card m-kpi"><span class="lbl">حصص اليوم <span class="m-tile"><svg class="i"><use href="#i-calendar"/></svg></span></span><span class="val m-ltr">14</span><span class="hint">الجارية الآن: <span class="m-ltr">3</span></span></div>
          <div class="m-card m-kpi"><span class="lbl">نسبة الحضور <span class="m-tile"><svg class="i"><use href="#i-clipboard-check"/></svg></span></span><span class="val m-ltr">91%</span><span class="hint">آخر <span class="m-ltr">7</span> أيام</span></div>
          <div class="m-card m-kpi"><span class="lbl">المحصَّل هذا الشهر <span class="m-tile"><svg class="i"><use href="#i-banknote"/></svg></span></span><span class="val m-ltr" style="font-size:2.2em">86,450 ج.م</span><span class="hint">اليوم: <span class="m-ltr">4,200 ج.م</span></span></div>
          <div class="m-card m-kpi"><span class="lbl">المتأخرات <span class="m-tile bad"><svg class="i"><use href="#i-clock"/></svg></span></span><span class="val bad m-ltr" style="font-size:2.2em">6,300 ج.م</span><span class="hint">عدد الطلاب: <span class="m-ltr">18</span></span></div>
        </div>
        <div class="dash-panels">
          <div class="m-card dash-panel">
            <div class="hd"><b>حصص اليوم</b><span>كل الحصص</span></div>
            <div class="dash-sess">
              <div><b>رياضيات الثالث الثانوي</b><span class="m-chip ok"><span class="m-dot"></span>جارية الآن</span><small>أ. محمد سامي · <span class="m-ltr">4:00 م – 5:30 م</span></small><small>حضر <span class="m-ltr">23</span> من <span class="m-ltr">26</span></small><span class="m-bar"><i style="inline-size:88%"></i></span></div>
              <div><b>فيزياء الثاني الثانوي</b><span class="m-chip info">قادمة</span><small>أ. منى عبد الرحمن · <span class="m-ltr">6:00 م – 7:30 م</span></small><small>حضر <span class="m-ltr">0</span> من <span class="m-ltr">31</span></small><span class="m-bar"><i style="inline-size:0"></i></span></div>
            </div>
          </div>
          <div class="m-card dash-panel">
            <div class="hd"><b>أكثر الطلاب تأخرًا في السداد</b><span>كل الطلاب</span></div>
            <div class="dash-owe">
              <div><span class="m-av">حم</span><div><b>حبيبة مجدي عبد الفتاح</b><small class="m-ltr">ST00112</small></div><span class="amt m-ltr">700 ج.م</span></div>
              <div><span class="m-av">زأ</span><div><b>زياد أيمن محمد</b><small class="m-ltr">ST00131</small></div><span class="amt m-ltr">350 ج.م</span></div>
              <div><span class="m-av">جر</span><div><b>جنى رامي سعيد</b><small class="m-ltr">ST00146</small></div><span class="amt m-ltr">350 ج.م</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
  en: `
    <div class="ui dash" style="--w:116;--h:49.3">
      <div class="m-sidebar">
        <div class="it on"><svg class="i"><use href="#i-layout-dashboard"/></svg>Home</div>
        <div class="it"><svg class="i"><use href="#i-bell"/></svg>Notifications</div>
        <div class="it"><svg class="i"><use href="#i-scan-line"/></svg>Reception screen</div>
        <div class="it"><svg class="i"><use href="#i-scan-face"/></svg>Self check-in</div>
        <div class="it"><svg class="i"><use href="#i-graduation-cap"/></svg>Students</div>
        <div class="it"><svg class="i"><use href="#i-clipboard-check"/></svg>Take attendance</div>
        <div class="it"><svg class="i"><use href="#i-wallet"/></svg>Accounts</div>
        <div class="it"><svg class="i"><use href="#i-book-open"/></svg>LMS</div>
        <div class="it"><svg class="i"><use href="#i-shield-check"/></svg>Administration</div>
      </div>
      <div class="dash-main">
        <div class="dash-head">
          <div><div class="m-title"><span class="m-chev"></span>Good evening, Ahmed</div><small>Al Nour Education Center · Sat <span class="m-ltr">10/10/2026</span></small></div>
          <div class="quick"><span class="m-btn line"><svg class="i"><use href="#i-clipboard-check"/></svg>Take attendance</span><span class="m-btn line"><svg class="i"><use href="#i-upload"/></svg>Import students</span><span class="m-btn line"><svg class="i"><use href="#i-user-plus"/></svg>New student</span><span class="m-btn red"><svg class="i"><use href="#i-banknote"/></svg>Collect</span></div>
        </div>
        <div class="dash-kpis">
          <div class="m-card m-kpi"><span class="lbl">Active students <span class="m-tile"><svg class="i"><use href="#i-graduation-cap"/></svg></span></span><span class="val m-ltr">312</span><span class="hint">+18 this month</span></div>
          <div class="m-card m-kpi"><span class="lbl">Today’s sessions <span class="m-tile"><svg class="i"><use href="#i-calendar"/></svg></span></span><span class="val m-ltr">14</span><span class="hint">3 live now</span></div>
          <div class="m-card m-kpi"><span class="lbl">Attendance rate <span class="m-tile"><svg class="i"><use href="#i-clipboard-check"/></svg></span></span><span class="val m-ltr">91%</span><span class="hint">Last 7 days</span></div>
          <div class="m-card m-kpi"><span class="lbl">Collected this month <span class="m-tile"><svg class="i"><use href="#i-banknote"/></svg></span></span><span class="val m-ltr" style="font-size:2.2em">EGP 86,450</span><span class="hint">Today EGP 4,200</span></div>
          <div class="m-card m-kpi"><span class="lbl">Overdue <span class="m-tile bad"><svg class="i"><use href="#i-clock"/></svg></span></span><span class="val bad m-ltr" style="font-size:2.2em">EGP 6,300</span><span class="hint">18 students</span></div>
        </div>
        <div class="dash-panels">
          <div class="m-card dash-panel">
            <div class="hd"><b>Today’s sessions</b><span>All sessions</span></div>
            <div class="dash-sess">
              <div><b>Mathematics, Grade 12</b><span class="m-chip ok"><span class="m-dot"></span>Live now</span><small>Mr Mohamed Samy · <span class="m-ltr">4:00 PM – 5:30 PM</span></small><small>23 of 26 present</small><span class="m-bar"><i style="inline-size:88%"></i></span></div>
              <div><b>Physics, Grade 11</b><span class="m-chip info">Upcoming</span><small>Ms Mona Abdelrahman · <span class="m-ltr">6:00 PM – 7:30 PM</span></small><small>0 of 31 present</small><span class="m-bar"><i style="inline-size:0"></i></span></div>
            </div>
          </div>
          <div class="m-card dash-panel">
            <div class="hd"><b>Top overdue students</b><span>All students</span></div>
            <div class="dash-owe">
              <div><span class="m-av">HM</span><div><b>Habiba Magdy Abdelfattah</b><small class="m-ltr">ST00112</small></div><span class="amt m-ltr">EGP 700</span></div>
              <div><span class="m-av">ZA</span><div><b>Ziad Ayman Mohamed</b><small class="m-ltr">ST00131</small></div><span class="amt m-ltr">EGP 350</span></div>
              <div><span class="m-av">JR</span><div><b>Jana Ramy Saeed</b><small class="m-ltr">ST00146</small></div><span class="amt m-ltr">EGP 350</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};

/** What each drawing shows (the figure's accessible name). */
export const SCREEN_LABELS = {
  attendance: { ar: 'كشف حضور حصة رياضيات الثالث الثانوي في ECMS Pro', en: 'The attendance register of a Grade 12 mathematics session in ECMS Pro' },
  kiosk: { ar: 'جهاز الحضور الذاتي بعد مسح بطاقة طالب، وبطاقة الطالب المطبوعة', en: 'The self check-in device after a card scan, and a printed student card' },
  studentAccount: { ar: 'صفحة حساب طالب: المستحق والرصيد والأقساط والمدفوعات', en: 'A student account page: dues, credit, installments and payments' },
  results: { ar: 'صفحة نتائج طالب على الهاتف', en: 'A student results page on a phone' },
  kpis: { ar: 'الصفحة الرئيسية لمركز في ECMS Pro', en: 'A center’s home page in ECMS Pro' },
  stage: { ar: 'شاشة الاستقبال في ECMS Pro بعد مسح بطاقة طالب: تم تسجيل حضوره، ويظهر المبلغ المستحق ولوحة الأرقام للتحصيل، ومعها الإيصال الحراري المطبوع ورسالة الدرجات التي وصلت إلى ولي الأمر عبر واتساب من رقم المركز، ورد ولي الأمر في محادثات واتساب.', en: 'The ECMS Pro reception screen after a student’s card was scanned: the student is checked in, the amount due and the keypad are ready, next to the printed thermal receipt, the marks message the parent received on WhatsApp from the center’s own number, and the parent’s reply in the WhatsApp inbox.' },
  flow: { ar: 'من مسح البطاقة إلى رسالة ولي الأمر', en: 'From the card scan to the parent’s message' },
} as const satisfies Record<string, L>;

/** The check-in toast over the hero stage. */
export const STAGE_TOAST: L = {
  ar: '<span class="ok"><svg class="i"><use href="#i-check"/></svg></span>تم تسجيل الحضور: رياضيات الثالث الثانوي · حاضر',
  en: '<span class="ok"><svg class="i"><use href="#i-check"/></svg></span>Checked in: Mathematics, Grade 12 · Present',
};
