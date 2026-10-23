# Arabic UI language: Egyptian Modern Standard Arabic

**Rule (owner, 2026-10-05):** all Arabic in ECMS Pro is Modern Standard Arabic (الفصحى), written with the terms
Egyptians use in formal writing (schools, ministries, banks). No colloquial (عامية) anywhere: UI, server messages,
validation, WhatsApp templates, seed data, Excel templates.

Example from the owner: «رقم المحمول». Not the Gulf «رقم الجوال», and not the colloquial «الموبايل».

## Style

1. **Grammar is MSA.** Common replacements:

   | Colloquial | Formal |
   |---|---|
   | مش | ليس / لا / غير |
   | ده / دي / دول | هذا / هذه / هؤلاء |
   | اللي | الذي / التي / الذين |
   | عايز | تريد |
   | لسه | لم … بعد / ما زال |
   | إيه | ما / ماذا |
   | فين | أين |
   | كده | هكذا / بذلك |
   | دلوقتي | الآن |
   | النهارده | اليوم |
   | بكرة | غدًا |
   | امبارح | أمس |
   | تاني / تانية | آخر / أخرى، أو ثانٍ / ثانية |
   | عشان | لكي / لأن / من أجل |
   | مفيش | لا يوجد / لا توجد |
   | خلاص | تم |
   | برضه / كمان | أيضًا |
   | إزاي | كيف |
   | زي | مثل |
   | بتاع | الخاص بـ |
   | حاجة | شيء / عنصر |
   | ممكن | يمكن / يمكنك |
   | لازم | يجب |

   - The future prefix هـ becomes سـ / سوف («هيتم» → «سيتم»).
   - The progressive prefix بـ becomes the plain present tense («بيتحفظ» → «يُحفظ»).
   - Passive اتـ becomes «تم + مصدر» or a real passive («اتحفظ» → «تم الحفظ»).
2. **Buttons, menu items, tabs, column and field labels use the verbal noun (مصدر) or a plain noun.** Examples: حفظ، إلغاء، إضافة، تعديل، حذف، إزالة، تصدير، استيراد، بحث، تحصيل، طباعة، إغلاق، رجوع، التالي، السابق، تأكيد، إرسال، نسخ، تحديث، «تسجيل الحضور».
3. **Instructions, placeholders and hints use the imperative singular:** أدخل، اختر، اكتب، اضغط، امسح. Example: «اكتب الاسم أو الكود للبحث».
4. **Confirmations are questions:** «هل تريد حذف هذا الطالب؟». The confirming button is a verbal noun: «حذف».
5. **Success messages:** «تم الحفظ»، «تمت الإضافة»، «تم تسجيل الحضور»، «تم إرسال الرسالة».
6. **Errors are short, polite and specific, and never blame the user.**
   - «تعذّر الحفظ. حاول مرة أخرى.»
   - «هذا الحقل مطلوب»
   - «رقم المحمول غير صحيح»
   - «تم إلغاء هذه الحصة، ولا يمكن تسجيل الحضور فيها»
7. **Empty states:** «لا توجد بيانات»، «لا توجد حصص في هذا اليوم», followed by a one-line hint when useful.
8. **Address the user in the masculine singular,** the standard UI convention. Prefer neutral wording where it reads naturally. Students are «الطالب» (generic).
9. **Orthography.**
   - Correct hamzat al-qatʿ: إضافة، إلغاء، أخرى، إعدادات، الأسبوع، إرسال.
   - Hamzat al-waṣl takes no hamza: اسم، استيراد، استخدام، اختيار، انتظار، اشتراك.
   - Write ى and ي correctly: على، إلى، مستوى.
   - Use tanween only where it is needed: أيضًا، تلقائيًا، شكرًا.
   - Use Arabic punctuation: «،» «؛» «؟».
   - Keep the «…» quotation style used in the app.
10. **Counts and inserted labels.**
    - Write counts as «label: {{n}}» («تعديلات غير محفوظة: {{n}}»). This avoids number–noun agreement.
    - Where a sentence has to count, use the correct tamyeez («17 طالبًا»).
    - People-plurals used as titles are in the nominative: المدرسون، المستخدمون، مديرو المنصة.
    - Never put an inserted `{{model}}` / `{{label}}` where grammatical case would change it. Write «{{model}}: …» instead.
11. **Keep strings as short as the UI needs.** Greeting: «صباح الخير، {{name}}» / «مساء الخير، {{name}}».
12. **Public-site calls to action (marketing CTAs).** On the public sites only (pages rendered by ecms-site, the CMS
    blocks' buttons, the header CTA), a call to action may use the imperative singular: «ابدأ تجربتك المجانية»،
    «احجز عرضًا توضيحيًا»، «تواصل معنا»، «اشترك الآن». Everywhere in the app — `/admin`, the `/signup` wizard's step
    buttons, `/subscription`, the staff app, the portal — buttons keep the verbal noun of rule 2: «إنشاء الحساب»،
    «تأكيد الرقم»، «الاشتراك الآن»، «الدخول إلى مركزك». Instructions everywhere stay imperative (rule 3).
13. **Never change:**
    - `{{placeholders}}`, HTML and markup, i18n keys
    - brand names (ECMS Pro, tadreb.live, واتساب), ص / م, «ج.م»
    - Arabic text stored in the database that the code matches on, notably the installment note «اتلغى: الشهور بتتحسب لحد الشهر الحالي» (billing migration 0002 and `plans.ts`). It is a marker: keep the code constant byte-identical.

## Glossary: Egyptian formal terms

| Concept | Use | Avoid |
|---|---|---|
| Mobile phone | المحمول، رقم المحمول | الجوال، الموبايل |
| Student mobile | رقم محمول الطالب | موبايل الطالب |
| Guardian | ولي الأمر | |
| Guardian mobile | رقم محمول ولي الأمر | موبايل ولي الأمر |
| Landline | الهاتف الأرضي | التليفون |
| National ID | الرقم القومي | رقم الهوية |
| Governorate / district | المحافظة / المنطقة | |
| The education center (tenant) | المركز (المركز التعليمي) | السنتر |
| Center settings / manager / owner | إعدادات المركز / مدير المركز / مالك المركز | إعدادات السنتر |
| Teacher(s) | المدرس / المدرسون (المدرسين) | |
| Class group | المجموعة | |
| Class session | الحصة / الحصص | المحاضرة |
| Attendance / take attendance / register | الحضور / تسجيل الحضور / كشف الحضور | |
| Present / late / excused / absent | حاضر / متأخر / بعذر (غائب بعذر) / غائب | غايب |
| Not marked yet | لم يُسجَّل بعد | لسه |
| Guest (student from another group) | طالب من مجموعة أخرى | من مجموعة تانية |
| Remove from the sheet | إزالة من الكشف | شيله |
| Subject | المادة | |
| Grade / stage | الصف الدراسي / المرحلة (رياض الأطفال، الابتدائية، الإعدادية، الثانوية) | السنة |
| KG levels | رياض الأطفال – المستوى الأول / الثاني (KG1 / KG2) | روضة أولى / تانية |
| Short grade names | الأول الابتدائي، الثاني الإعدادي، الثالث الثانوي | أولى / تانية / تالتة ابتدائي |
| Track (علمي / أدبي) | الشعبة | |
| Academic year / term | العام الدراسي / الفصل الدراسي | السنة الدراسية |
| Room | القاعة | |
| Payment(s) / collect | الدفعة / المدفوعات / تحصيل | |
| Receipt | الإيصال | |
| Dues / amount due | المستحقات / المبلغ المستحق («المستحق: ٣٠٠ ج.م») | عليه |
| Credit balance | الرصيد | |
| Installment(s) / payment plan | القسط / الأقساط / خطة الدفع | |
| Plan types | اشتراك شهري، بالحصة، الدورة كاملة، تقسيط على 3 دفعات | الكورس كامل |
| Registration fee / discount / overdue | رسوم التسجيل / الخصم / المتأخرات | |
| Enrollment (student in a group) | الاشتراك / الاشتراكات | |
| Student status | مستمر، موقوف، متخرج، منسحب | اتخرج، انسحب |
| Import / export / Excel file | استيراد / تصدير / ملف إكسل | |
| Reminder messages | رسائل التذكير | |
| User / role / permission | المستخدم / الدور / الصلاحية | |
| Roles | المالك، مدير المركز، السكرتير، المحاسب، المدرس | |
| Log in / log out | تسجيل الدخول / تسجيل الخروج | |
| Password / username | كلمة المرور / اسم المستخدم | الباسورد، كلمة السر |
| Filters / group by / favorites | التصفية / التجميع حسب / المفضلة | الفلاتر |
| Home | الرئيسية | |
| Student code / card / scan | كود الطالب / بطاقة الطالب / امسح البطاقة | الكارت |
| Link / domain / logo | الرابط / النطاق (الدومين) / الشعار | اللينك، اللوجو |
| Dark / light mode | الوضع الداكن / الوضع الفاتح | |
| Today / this month / now | اليوم / هذا الشهر / الآن | النهارده، الشهر ده، دلوقتي |
| Server / system / internet | الخادم / النظام / الإنترنت | السيرفر، السيستم، النت |
| Owner (role, badge) / "ask someone in charge" | المالك / «إدارة المركز» | مدير السنتر |
| Verification code (DNS) | الرمز | الكود (only «كود الطالب») |
| QR code | رمز QR / الرمز («امسح الرمز لعرض الإيصال») | الباركود، الكيو آر |
| Receipt titles | إيصال استلام نقدية (cash) / إيصال سداد (other methods) / هذا الإيصال ملغى | إيصال ملغي |
| Thermal paper | حراري 80 مم / حراري 58 مم، الهوامش «بلا» | |
| Fees reminder | رسالة المستحقات | المصاريف |
| Loading / searching | جارٍ التحميل… / جارٍ البحث… | بندوّر |
| Full group / seats left | مكتملة / الأماكن المتاحة: {{n}} | كاملة، فاضل |
| Session phase | قادمة / جارية الآن / انتهت / ملغاة | جاية، شغالة دلوقتي، خلصت، اتلغت |
| Overdue badge | متأخر في السداد | متأخر في الدفع |
| Amount owed on a row | «المستحق: {{amount}}» | «عليه» |
| Not marked yet / the rest absent | لم يُسجَّل بعد / الباقون غائبون | لسه، الباقي غايب |
| Guest: confirm / rejected-row fix / withdrawn | إضافة إلى الكشف / تسجيل من خارج المجموعة / منسحب من هذه المجموعة | سجّله ضيف، انسحب |
| Generic error / irreversible | «حدث خطأ. حاول مرة أخرى.» / «لا يمكن التراجع عن ذلك.» | حصلت مشكلة |
| Same teacher / room / time | المدرس نفسه / القاعة نفسها / في الوقت نفسه | نفس المدرس |
| Appointment(s) in a schedule | موعد / مواعيد | ميعاد |
| Active-students KPI | الطلاب المستمرون | الطلاب النشطين |
| Import | ورقة العمل، المطابقة بـ، للإضافة / للتحديث، تمت الإضافة / تم التحديث / تم التخطي / تعذّر الاستيراد | الشيت |
| File sizes | ميجابايت / كيلوبايت / جيجابايت | ميجا، كيلو |
| Dialog | نافذة | حوار |
| The LMS (integration, menu section) | المنصة التعليمية / المنصة | الـ LMS، السيستم التعليمي |
| LMS instance (site) | الموقع التعليمي | الإنستانس |
| Course (on the LMS) | الدورة / الدورات | الكورس |
| LMS subscription (≠ «الاشتراك» = enrollment in a group) | اشتراك المنصة / اشتراكات المنصة | الاشتراك (alone, for the LMS) |
| The center's own subscription to ECMS Pro (SaaS; ≠ «الاشتراك» = group enrollment, ≠ «اشتراك المنصة» = LMS) | اشتراك المركز («الاشتراك الآن»، «تجديد اشتراك المركز»، «اشتراكات المراكز» in the console) | الاشتراك (alone, for the SaaS subscription)، العضوية |
| SaaS plan / the public plans / founding plan | الباقة / «الباقة الأساسية» (code `standard`; it was «الباقة الاحترافية» until Phase 10) و«باقة التعلّم» / «باقة المراكز المؤسسة» | الخطة (that is a student's «خطة الدفع»)، البلان |
| Learning-storage add-on (Phase 10) and its unit | «مساحة تعلّم إضافية 5 جيجابايت»؛ the unit is «حزمة» («حزمة واحدة»، «حزمتان»، «3 حزم»)؛ the action «زيادة المساحة» | «باقة إضافية» (a pack is not a plan)، «إكسترا» |
| Plan changes (Phase 10) | «ترقية الباقة» (now, prorated) / «تغيير الباقة عند التجديد» / «فرق الأيام المتبقية» | «داون جريد»، «بروريت» |
| «التعلّم» kept after a plan change (Phase 10 grace) | «يستمر التعلّم في باقتك حتى {{date}}» | «فترة السماح» (the payment grace is «مهلة السداد») |
| Free trial / trial ends / grace period | الفترة التجريبية / تنتهي الفترة التجريبية / مهلة السداد | التجربة المجانية (in the app; «تجربتك المجانية» is fine in a marketing CTA)، فترة السماح |
| Subscription states | فترة تجريبية، ساري، متأخر في السداد، للقراءة فقط، مغلق، ملغى، منتهٍ | نشط (that is a center's status)، موقوف (a student's or an admin-suspended center) |
| Prices incl. VAT | «الأسعار شاملة ضريبة القيمة المضافة 14%»، «ج.م» | السعر بالضريبة، جنيه |
| Lead (sales) / signup request | العميل المحتمل / طلب التسجيل («بانتظار الاعتماد») | الليد، العميل (alone) |
| Platform staff / their roles | فريق المنصة: المالك، المبيعات، الدعم الفني، الحسابات، المحتوى | الأدمن |
| Site content (CMS) / publish / draft | محتوى الموقع / نشر / مسودة («تعديلات غير منشورة»، «مجدولة») | الكونتنت، بابليش |
| Book a demo / contact us (marketing CTAs) | «احجز عرضًا توضيحيًا» / «تواصل معنا» (imperative allowed only on the public site: rule 12) | الديمو |
| LMS account number | رقم حساب المنصة | رقم الأكونت |
| Public / secret key | المفتاح العام / المفتاح السري | الـ Public key، الباسورد |
| Test / production environment | البيئة التجريبية / البيئة الفعلية (التجريبية / الفعلية) | التست، اللايف |
| Test connection | اختبار الاتصال | جرّب الاتصال |
| Course mapping page / no course | ربط الدورات بالصفوف / بدون دورة | ربط الكورسات |
| Per-subject override | تخصيص حسب المادة | |
| Refund (button, action) | استرداد | إرجاع الفلوس، رد المبلغ |
| Refunds (list, menu) | عمليات الاسترداد | المرتجعات |
| Refund voucher | إيصال استرداد | إيصال صرف |
| Paid to / recipient's signature (voucher) | صُرف إلى / توقيع المستلم | استلم، إمضاء |
| Cancel a refund | إلغاء الاسترداد | إيقاف الاسترداد (and never «إيقاف»: «موقوف» is a student status) |
| Deduction kept by the center | مبلغ مستقطع | خصم، غرامة |
| Rest left as credit | يبقى رصيدًا للطالب | يتبقى له |
| The student's credit (balance in his favour) | الرصيد | رصيد سابق (that is the imported opening **debt**: never for credit) |
| Withdraw from every group | سحب الطالب من جميع المجموعات (تصبح حالته «منسحب») | إيقاف الطالب، شطب الطالب |
| Most that can be refunded / released / dues settled first | الحد الأقصى للاسترداد / المبالغ المحررة / سداد مستحقات على الطالب | |
| LMS sync statuses | قيد المزامنة، لا توجد دورة مرتبطة، لا يوجد حساب على المنصة، أكثر من حساب، مشترك، جارٍ الإلغاء، أُلغي الاشتراك، موقوف، مشترك مسبقًا، تعذّرت المزامنة، مُستبعَد | متزامن، مفيش حساب |
| Needs attention / retry / skip | تحتاج متابعة / إعادة المحاولة / تخطي | |
| Search the LMS for an account | بحث في المنصة | |
| Marks (section, tab) | الدرجات / الدرجات والنتائج | العلامات |
| Recitation (oral test each session) / its box | التسميع / «تسميع» | التسميع الشفوي، الحفظ |
| Homework / its box | الواجب / «واجب» | الهوم ورك |
| Exam (quiz or test) | الاختبار / الاختبارات | الامتحان (only a session kind label kept as an import alias) |
| Maximum mark | الدرجة العظمى | الدرجة النهائية، من كام |
| A score out of the maximum | «18 من 20» | 18/20 في النص العربي |
| Rating (Egyptian scale) | التقدير: ممتاز، جيد جدًا، جيد، مقبول، ضعيف | امتياز، كويس |
| Publish / unpublish exam results | نشر النتائج / إلغاء النشر | إعلان النتيجة |
| The student's results link | رابط النتائج («إنشاء رابط جديد») | لينك الدرجات |
| Marks message recipients | ولي الأمر / الطالب («إرسال الدرجات إلى ولي الأمر عبر واتساب») | |
| Send the next WhatsApp message | إرسال للتالي | ابعت اللي بعده |
| Exam result entered / not yet | تم رصدها / لم تُرصد بعد | اتسجلت، لسه |
| Edit an exam's details | تعديل بيانات الاختبار | تعديل الامتحان |
| The same exam in other groups (series) | الاختبار نفسه في مجموعات أخرى | نفس الامتحان |
| Same subject and grade (rule for every «same …») | للمادة نفسها والصف نفسه («إنشاء في جميع مجموعاتك للمادة نفسها والصف نفسه») | لنفس المادة والصف |
| A visit to another group (results page) | في مجموعة أخرى | |
| The reception screen (POS; the center sells nothing) | شاشة الاستقبال / «الاستقبال» (the front desk) | نقطة البيع، الكاشير، POS |
| Self check-in (students scan their own card) | الحضور الذاتي | التسجيل الذاتي، تشيك إن |
| The self check-in device (and its role) | جهاز الحضور الذاتي | الكشك، الكيوسك |
| The cashier's daily summary / closing slip | ملخص اليوم | تقفيل اليوم، الوردية |
| Student card (printed ID card) | بطاقة الطالب («طباعة بطاقة الطالب» / «طباعة بطاقات الطلاب») | الكارنيه، الكارت |
| Barcode (Code128 on the card; the QR stays «رمز QR») | الرمز الشريطي | الباركود |
| Kiosk prompt | «امسح بطاقتك» | امسح الكارت |
| Kiosk: go to the front desk | «راجع الاستقبال» | روح للاستقبال |
| The center's own website (menu, builder) | الموقع الإلكتروني («موقع المركز» in a sentence) | الويب سايت، السايت |
| Switch the website on / publish it | تفعيل الموقع / نشر الموقع («تعديلات غير منشورة» as in the CMS) | تشغيل الموقع، بابليش |
| The website's inquiries (menu, list) / one of them | طلبات الالتحاق / طلب التحاق؛ its kinds «استفسار» / «طلب تسجيل» | الليدز، الاستفسارات (alone, for the list) |
| Inquiry statuses | جديد، تم التواصل، تم التسجيل، مغلق، غير جاد | سبام |
| Register a student from an inquiry | «تسجيل طالب جديد بهذه البيانات» | حوّله لطالب |
| The staff sign-in link in the site header | «دخول المركز» | دخول الموظفين، الأدمن |
| Guardian consent before a student's name or photo is published | «تم الحصول على موافقة ولي الأمر على النشر» | موافقة الأهل |
| A gallery that shows students | «تظهر فيها صور طلاب» | فيها عيال |
| Seats on a public course card | متاح / أماكن محدودة / مكتمل | فاضل أماكن، كامل العدد |
| Published groups on the public site (page, block) | المجموعات الدراسية («المجموعات المتاحة»؛ the path stays `/courses`) | الكورسات، الدورات (that is the LMS's «الدورة») |
| Website theme / the four themes | التصميم / «إشارة»، «أكاديمي»، «نضارة»، «هادئ» | الثيم، القالب |
| Corner style / font (theme gallery) | شكل الزوايا («زوايا حادة»، «استدارة متوسطة»…) / الخط | الراديوس، الفونت |
| The starter site | الموقع المبدئي | التمبلت |
| Make a custom domain the site's main address | «تعيينه نطاقًا أساسيًا للموقع» | خليه الدومين الأساسي |
| A center site's public CTAs | «سجّل الآن»، «تعرّف على المجموعات»، «تواصل معنا» (imperative: public site only, rule 12) | |
| A center site's 404 / 503 texts | «الصفحة التي تبحث عنها غير موجودة.» / «موقع المركز غير متاح الآن. حاول مرة أخرى لاحقًا.» | الصفحة مش موجودة |
| A course's fee for the whole course (public course card; the payment plan «الدورة كاملة») | «2,500 ج.م للمجموعة كاملة» | للكورس كله |
| A fee paid in installments (public course card) | «2,700 ج.م على دفعات (عدد الدفعات: 3)» | بالقسط، على أقساط مريحة |
| The center's phone numbers (contact block, footer) | أرقام التواصل | أرقام التليفون، الأرقام |
| A teacher's public profile (site page title, builder) | الملف التعريفي («الملف التعريفي: أ. أحمد سمير») | البروفايل |
| A public form whose time check expired (reload) | «تعذّر قبول الطلب. أعد تحميل الصفحة وحاول مرة أخرى.» | الطلب اترفض، اعمل ريفريش |
| The student and guardian portal (Phase 4: menu, settings section, page titles) / short | بوابة الطلاب وأولياء الأمور / البوابة («بوابة أولياء الأمور» as the site header link) | بوابة الأهالي، البورتال |
| Sign in to the portal / the button | الدخول إلى البوابة / «تسجيل الدخول» | لوج إن، ادخل |
| The verification code (OTP) / send / resend | رمز التحقق / «إرسال الرمز» / «إعادة إرسال الرمز» | الكود، الـ OTP، ابعت الكود |
| A staff-issued one-time login link (and its QR) | رابط الدخول إلى البوابة («إنشاء رابط دخول»، «رمز QR») | لينك الدخول، الماجيك لينك |
| A second guardian's number on a student | رقم محمول إضافي («إضافة رقم محمول إضافي»؛ relation «الأم»، «الأب»، «ولي أمر آخر») | رقم تاني، رقم الأم بس |
| Stop a number from seeing a student (portal block) / undo | منع الوصول («منع هذا الرقم من عرض بيانات الطالب») / إلغاء المنع | حظر، بلوك، إيقاف (that is a student status) |
| Signed-in devices / sign out of the others | الأجهزة / «تسجيل الخروج من الأجهزة الأخرى» (staff: «تسجيل الخروج من جميع الأجهزة») | السيشنز، الجلسات (alone) |
| The portal is off for the center (the neutral page) | «البوابة غير مفعّلة لهذا المركز» | البوابة مقفولة |
| Switch the portal on / off | تفعيل البوابة / إيقاف البوابة | تشغيل البورتال |
| The privacy notice a guardian accepts / the processor notice the owner accepts | إشعار الخصوصية («موافق») / إشعار معالجة البيانات («قبول الإشعار») | سياسة الخصوصية (that is the platform's legal page)، الـ DPA |
| Show dues and receipts in the portal (center setting) | إظهار المستحقات والإيصالات | إظهار الفلوس |
| SMS when WhatsApp cannot deliver (center setting) | الإرسال برسالة نصية عند تعذّر واتساب | SMS fallback، رسالة SMS |
| The guardian's own masked number | «رقم المحمول: 010****5678» | |
| The child switcher (the portal's home: the students this number sees) | الطلاب (never «أبنائي»: a student signs in too; «بطاقة الطالب» stays the printed card) | ولادي، العيال |
| The center's own WhatsApp Business number (Phase 5: settings section, notices) | واتساب للأعمال («ربط رقم المركز على واتساب للأعمال») | واتساب بيزنس، الـ API |
| The WhatsApp inbox (menu, page title) / one conversation / a reply | محادثات واتساب («المحادثات» in a sentence) / المحادثة / الرد | الشات، الإنبوكس، الدردشة |
| Sending through the center's number at once (vs. opening WhatsApp) | الإرسال المباشر («تم الإرسال مباشرة») | الإرسال عبر الـ API |
| A sent message's status | تم الإرسال، تم التسليم، تمت القراءة، تعذّر الإرسال، قيد الإرسال | اتبعتت، وصلت، اتقرت |
| The 24-hour reply window | نافذة الرد («نافذة الرد مفتوحة حتى {{time}}» / «انتهت نافذة الرد») | الـ 24 ساعة |
| A Meta message template / submit / refresh | قالب الرسالة، القوالب / «إرسال القوالب للمراجعة» / «تحديث الحالة» | التمبلت |
| Template statuses | لم يُرسل بعد، قيد المراجعة، معتمد، مرفوض، متوقف مؤقتًا، معطّل | بندنج، أبروفد |
| Meta credentials | رمز الوصول (الدائم)، المفتاح السري للتطبيق، معرّف الرقم، معرّف حساب واتساب للأعمال، معرّف التطبيق | التوكن، السيكرت، الآي دي |
| Webhook / its automatic setup / its verify token / verified | الاستقبال / «ضبط الاستقبال تلقائيًا» / رمز التحقق من الاستقبال / «تم التحقق» | الويب هوك |
| Register the number on the Cloud API (two-step PIN) | تسجيل الرقم (رمز PIN) | |
| Connect / disconnect the number | ربط الرقم / إلغاء الربط | |
| Paused by Meta (token or account refused) | متوقف مؤقتًا («توقف الإرسال المباشر عبر واتساب للأعمال») | موقوف (that is a student status) |
| A number that asked to stop messages (opt-out) / allow again | «إيقاف الرسائل لهذا الرقم» / «السماح بالرسائل مرة أخرى»; the contact's keyword «إيقاف» | بلوك، حظر |
| Assign / unassign / the inbox filters | إسناد / إلغاء الإسناد / الكل، غير المقروءة، المسندة إليّ، غير المسندة، المغلقة | |
| Close / reopen / delete a conversation | إغلاق المحادثة / إعادة فتح المحادثة / حذف المحادثة | |
| Automatic sends (center toggles) / their delay | الإرسال التلقائي / «بعد {{n}} دقيقة» | الأوتو |
| The daily cap of direct messages / sent today | الحد اليومي للرسائل المباشرة / «المرسلة اليوم: {{n}}» | |
| Meta's quality rating / messaging limit | تقييم الجودة / حد المراسلة | الكواليتي، التير |
| Read receipts (center setting) | إشعارات القراءة | علامة الصح الزرقاء |
| An inbound message type ECMS cannot show | «رسالة من نوع غير مدعوم» | |
| The processor notice of WhatsApp Business | إشعار معالجة بيانات واتساب للأعمال («قبول الإشعار») | |
| Media storage / the CDN (Phase 5 operations) | مساحة تخزين الملفات / شبكة توصيل المحتوى (CDN) | البكت، السبيسز |

When a term is missing here, choose the word an Egyptian ministry or school letter would use. Report the choice so that it can be added to this glossary.

## Automatic check

`scripts/test/arabic-lint.spec.ts` (vitest, part of the suite) scans every `apps/web/public/i18n/**/ar.json` and the
CMS seed content (`apps/api/src/cms/seed/**`) for clear violations: the colloquial words of the table in rule 1, the
«Avoid» terms of the glossary that are never right, and common hamza errors (a missing hamzat al-qatʿ such as «اضافة»,
or a hamza written on a hamzat al-waṣl such as «إستيراد»). It is deliberately lenient: words that are also correct MSA
in context (حاجة، ممكن، لازم، دول، يعني) are not flagged. A string that must keep a flagged word goes in its `ALLOW`
list with the reason.
