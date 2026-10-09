# Home (`/`, `/en`)

Blocks in order (site-kit names): `announcement`, header, `hero`, `stats`, `feature-rows`, `feature-bento`,
`product-tour`, `steps`, `testimonials`, `pricing` (teaser), `faq`, `cta-band`, footer. The M1.1 mock
(`docs/design/mock/home.html`, `home-en.html`) renders exactly this copy.

**The seed is the source of truth** (`apps/api/src/cms/seed/pages/home.ts`, `globals.ts`); this file mirrors it. What
the seed publishes where this deck offers a choice: step 1 in its **assisted** variant (production signs up in assisted
mode; switch it with the mode), the testimonials **hidden** in both languages until real quotes exist, and the CTA
band's WhatsApp line **off** until the sales number is set (`contact.whatsapp`, then the band's `whatsapp` link).

## Announcement bar (global, editable)

| Key | AR | EN |
|---|---|---|
| tag | جديد | New |
| text | شاشة الاستقبال والحضور الذاتي وبطاقات الطلاب. | The reception screen, self check-in and printed student cards. |
| link | تعرّف عليها | See them |

## Header and navigation (global)

| Key | AR | EN |
|---|---|---|
| brand.tagline | إدارة المراكز التعليمية | Education center management |
| nav.features | المزايا | Features |
| nav.tour | جولة في النظام | Product tour |
| nav.pricing | الأسعار | Pricing |
| nav.faq | الأسئلة الشائعة | FAQ |
| nav.blog | المدونة | Blog |
| nav.help | المساعدة | Help |
| nav.lang | English | العربية |
| nav.signin | دخول | Sign in |
| nav.cta | ابدأ تجربتك المجانية | Start your free trial |
| nav.menu (aria) | القائمة | Menu |
| skip link | انتقل إلى المحتوى | Skip to content |

## Hero

| Key | AR | EN |
|---|---|---|
| h1 | مركزك التعليمي في نظام واحد | Your center, in one system |
| lead | سجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم واطبع الإيصال في ثوانٍ، وأرسل الدرجات والغياب إلى أولياء الأمور عبر واتساب. نظام عربي صُمّم للمراكز التعليمية في مصر. | Take attendance by scanning the student’s card, collect fees and print the receipt in seconds, and send marks and absences to parents on WhatsApp. Built Arabic-first for education centers in Egypt. |
| cta.primary | ابدأ تجربتك المجانية لمدة 14 يومًا | Start your 14-day free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| assure.1 | كل المزايا خلال التجربة | Every feature during the trial |
| assure.2 | دون بيانات دفع | No payment details |
| assure.3 | بالعربية والإنجليزية | Arabic and English |
| flow (aria) | من مسح البطاقة إلى رسالة ولي الأمر | From the card scan to the parent’s message |
| flow.1–4 | مسح البطاقة · تسجيل الحضور · التحصيل وطباعة الإيصال · رسالة ولي الأمر | Card scan · Check-in · Payment and receipt · The parent’s message |
| toast (in the picture) | تم تسجيل الحضور: رياضيات الثالث الثانوي · حاضر | Checked in: Mathematics, Grade 12 · Present |
| figure description (screen readers) | شاشة الاستقبال في ECMS Pro بعد مسح بطاقة طالب: تم تسجيل حضوره، ويظهر المبلغ المستحق ولوحة الأرقام للتحصيل، ومعها الإيصال الحراري المطبوع ورسالة الدرجات التي وصلت إلى ولي الأمر عبر واتساب. | The ECMS Pro reception screen after a student’s card was scanned: the student is checked in, the amount due and the keypad are ready, next to the printed thermal receipt and the marks message the parent received on WhatsApp. |

## Trust bar (facts, not metrics)

| Key | AR | EN |
|---|---|---|
| aria | لماذا ECMS Pro | Why ECMS Pro |
| 1 | **قاعدة بيانات مستقلة** · لكل مركز، على رابطه الخاص | **A database of its own** · For every center, on its own address |
| 2 | **14 يومًا مجانًا** · بكل المزايا ودون بيانات دفع | **14 days free** · Every feature, no payment details |
| 3 | **6 رسائل جاهزة** · للغياب والمستحقات والدرجات ونتائج الاختبارات، وتعدّل نصوصها بنفسك | **6 ready messages** · For absences, dues, marks and exam results, with text you can edit |
| 4 | **إيصال حراري** · 80 مم أو 58 مم، ومعه رمز QR لعرضه على الهاتف | **Thermal receipts** · 80 mm or 58 mm, with a QR code to view them on a phone |

## Problem → solution

| Key | AR | EN |
|---|---|---|
| h2 | ما تفعله اليوم بالورق، يتولاه النظام | What you do on paper today, the system takes over |
| lead | الكشوف الورقية ودفاتر التحصيل ومكالمات أولياء الأمور تستهلك وقت فريقك كل يوم. هذا ما يتغيّر من أول أسبوع. | Paper registers, collection notebooks and calls to parents take your team’s time every day. Here is what changes in the first week. |
| col.before | قبل ECMS Pro | Before ECMS Pro |
| col.after | مع ECMS Pro | With ECMS Pro |
| 1.before | كشف حضور ورقي لكل حصة، ثم نقله إلى دفتر في آخر اليوم. | A paper register for every session, copied into a notebook at the end of the day. |
| 1.after | **كشف حضور على الشاشة** حاضر ومتأخر وبعذر وغائب بضغطة أو بمسح البطاقة، والتعديلات تُحفظ تلقائيًا. | **An on-screen register** Present, late, excused or absent in one tap or a card scan, saved automatically. |
| 2.before | إيصالات مكتوبة باليد، وحساب يدوي للمتبقي على كل طالب. | Handwritten receipts, and every student’s balance worked out by hand. |
| 2.after | **تحصيل من شاشة الاستقبال** إيصال حراري مرقّم يُطبع فورًا، والمستحق والرصيد محسوبان لكل طالب في كل لحظة. | **Payments at the reception screen** A numbered thermal receipt prints at once, and every student’s dues and credit are always up to date. |
| 3.before | مكالمات ورسائل لأولياء الأمور واحدًا بعد الآخر. | Calls and messages to parents, one after another. |
| 3.after | **رسائل واتساب جاهزة** للغياب والمستحقات والدرجات، تُفتح لكل ولي أمر بضغطة، ويُسجَّل كل ما أُرسل حتى لا يتكرر دون قصد. | **Ready WhatsApp messages** For absences, dues and marks, opened for each parent in one tap. Every message sent is logged, so none goes out twice by mistake. |
| 4.before | لا تعرف مَن تأخر في السداد إلا في آخر الشهر. | You find out who is behind on payments only at the end of the month. |
| 4.after | **المتأخرات أمامك دائمًا** على الصفحة الرئيسية وفي قائمة المستحقات، مع إشعار فوري بكل تحصيل. | **Overdue amounts always in view** On the home page and the dues list, with a live notification for every payment. |
| 5.before | بيانات الطلاب موزعة بين ملفات إكسل وأوراق. | Student data scattered across Excel files and paper. |
| 5.after | **كل البيانات في مكان واحد** استيراد من إكسل بربط الأعمدة، وبحث وتصفية وتصدير في كل قائمة. | **All your data in one place** Import from Excel by matching columns, then search, filter and export every list. |

## Feature bento

| Key | AR | EN |
|---|---|---|
| h2 | كل ما يحتاجه المركز في يومه | Everything a center needs in a day |
| lead | من أول طالب يدخل من الباب إلى ملخص اليوم عند الإغلاق. اختر ميزة لتعرف تفاصيلها. | From the first student through the door to the day’s summary at closing. Pick a feature to learn more. |
| attendance.title | الحضور والحضور الذاتي | Attendance and self check-in |
| attendance.text | كشف لكل حصة بأربع حالات واختصارات لوحة المفاتيح ومسح البطاقة. وعند الباب يمسح الطالب بطاقته بنفسه على جهاز الحضور الذاتي. | A register for every session with four statuses, keyboard shortcuts and card scanning. At the door, students scan their own card on the self check-in device. |
| reception.title | شاشة الاستقبال والإيصالات | Reception screen and receipts |
| reception.text | امسح البطاقة فتظهر مستحقات الطالب وحصصه. حصّل بلوحة الأرقام، واطبع إيصالًا حراريًا يحمل رمز QR لعرضه على الهاتف. | Scan a card to see the student’s dues and sessions. Collect on the keypad and print a thermal receipt with a QR code to view it on a phone. |
| payments.title | المدفوعات والأقساط والاسترداد | Payments, installments and refunds |
| payments.text | اشتراك شهري أو بالحصة أو الدورة كاملة أو بالتقسيط. تُضاف الشهور تلقائيًا، ويُحسب الرصيد والمتأخرات، وللاسترداد إيصال خاص. | Monthly, per session, full course or installments. Months are added automatically, credit and overdue amounts are tracked, and refunds get their own voucher. |
| marks.title | الدرجات ونتائج واتساب | Marks and WhatsApp results |
| marks.text | التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص بكل طالب يصل إلى ولي الأمر عبر واتساب بعد كل حصة. | Recitation and homework on the attendance register, exams with results you publish, and a private results link for every student that reaches the parent on WhatsApp after each session. |
| reminders.title | رسائل التذكير والإشعارات | Reminders and notifications |
| reminders.text | رسائل جاهزة للغياب والمستحقات، وإشعارات بالتحصيل والغياب والمتأخرات. | Ready messages for absences and dues, and notifications for payments, absences and overdue amounts. |
| lms.title | المنصة التعليمية | Learning platform |
| lms.text | إن كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا عند سداده. | If your center has a learning site on tadreb.live, a paid month subscribes the student to that month’s course automatically. |
| roles.title | الأدوار والصلاحيات | Roles and permissions |
| roles.text | لكل مستخدم دوره. المدرس يرى مجموعاته ودرجات طلابه فقط، دون المبالغ. | Every user gets a role. Teachers see their own groups and their students’ marks, never the money. |
| import.title | الاستيراد والتصدير | Import and export |
| import.text | انقل طلابك من ملف إكسل بربط الأعمدة ومراجعة البيانات قبل الحفظ، وصدّر أي قائمة. | Bring your students over from an Excel file by matching columns and reviewing the data first, and export any list. |
| desktop.title | تطبيق سطح المكتب | Desktop app |
| desktop.tag | قريبًا | Coming soon |
| desktop.text | نافذة مستقلة لنظام مركزك على أجهزة الكمبيوتر، دون شريط المتصفح. | Your center’s system in its own window on your computers, without the browser bar. |
| address.title | رابط خاص لكل مركز | An address for every center |
| address.text | مركزك على رابطه الخاص وبقاعدة بيانات مستقلة، ويمكنك ربط نطاقك الخاص. | Your center on its own address with its own database, and you can connect your own domain. |

## Product tour (5 tabs)

| Key | AR | EN |
|---|---|---|
| h2 | جولة في النظام | Product tour |
| lead | هذه هي الشاشات التي يعمل عليها فريقك كل يوم، كما تظهر في النظام. | These are the screens your team works on every day, as they appear in the system. |
| tab.1 | كشف الحضور | Attendance register |
| 1.title | كشف الحضور | Attendance register |
| 1.lead | افتح حصة اليوم، وسجّل حضور المجموعة كلها في أقل من دقيقة. | Open today’s session and take the whole group’s attendance in under a minute. |
| 1.points | حاضر ومتأخر وبعذر وغائب بضغطة، أو بالأرقام 1 إلى 4 من لوحة المفاتيح. / «الكل حاضر» و«الباقون غائبون» لإنهاء الكشف بسرعة. / درجة التسميع والواجب في الصف نفسه، ورسالة ولي الأمر جاهزة. | Present, late, excused or absent in one tap, or keys 1 to 4. / “All present” and “Rest absent” finish the register quickly. / Recitation and homework marks on the same row, and the parent’s message ready. |
| 1.link | تفاصيل تسجيل الحضور | More about attendance |
| tab.2 | الحضور الذاتي | Self check-in |
| 2.title | الحضور الذاتي وبطاقة الطالب | Self check-in and student cards |
| 2.lead | ضع جهازًا عند الباب، فيمسح كل طالب بطاقته ويدخل حصته دون انتظار. | Put a device at the door: every student scans their card and walks into the session without queuing. |
| 2.points | يعرض اسم الطالب وحصته فقط، دون مبالغ أو درجات. / يُحتسب الطالب متأخرًا تلقائيًا حسب إعدادات المركز. / بطاقات بشعار المركز ورمز QR ورمز شريطي، تُطبع على ورق A4 أو طابعة بطاقات. | Shows the student’s name and session only, never amounts or marks. / Late arrivals are marked late automatically, by your center’s rule. / Cards with your logo, a QR code and a barcode, printed on A4 or a card printer. |
| 2.link | تفاصيل الحضور الذاتي | More about self check-in |
| tab.3 | حساب الطالب | Student account |
| 3.title | حساب الطالب | Student account |
| 3.lead | كل ما على الطالب وما دفعه في صفحة واحدة، محسوب دائمًا. | Everything a student owes and has paid on one page, always up to date. |
| 3.points | خطة دفع لكل اشتراك: شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط. / الشهور تُضاف تلقائيًا، والزيادة تبقى رصيدًا يُخصم من الشهور القادمة. / استرداد بإيصال خاص، مع سحب الطالب من مجموعاته إن أردت. | A payment plan per enrollment: monthly, per session, full course or installments. / Months are added automatically; overpayments stay as credit for the coming months. / Refunds with their own voucher, and an option to withdraw the student from their groups. |
| 3.link | تفاصيل المدفوعات والأقساط | More about payments |
| tab.4 | نتائج الطالب | Student results |
| 4.title | نتائج الطالب على هاتف ولي الأمر | Results on the parent’s phone |
| 4.lead | لكل طالب رابط نتائج خاص يفتح دون تسجيل دخول، ويصل مع رسالة الدرجات عبر واتساب. | Every student has a private results link that opens without signing in and arrives with the marks message on WhatsApp. |
| 4.points | الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس. / التقدير المصري: ممتاز، جيد جدًا، جيد، مقبول، ضعيف. / لا تظهر نتائج أي اختبار حتى ينشرها المدرس. | Attendance, recitation, homework and exams per subject and teacher. / The Egyptian rating scale: excellent, very good, good, pass, weak. / No exam result shows until the teacher publishes it. |
| 4.link | تفاصيل الدرجات والنتائج | More about marks and results |
| tab.5 | الصفحة الرئيسية | Home page |
| 5.title | الصفحة الرئيسية | Home page |
| 5.lead | صورة المركز اليوم في نظرة واحدة، ومنها إلى أي عمل بضغطة. | Your center today at a glance, and any task one tap away. |
| 5.points | الطلاب المستمرون وحصص اليوم ونسبة الحضور. / المحصَّل هذا الشهر والمتأخرات، وأكثر الطلاب تأخرًا في السداد. / يرى كل مستخدم ما تسمح به صلاحياته فقط. | Active students, today’s sessions and the attendance rate. / Collected this month, overdue amounts and the students most behind on payments. / Every user sees only what their permissions allow. |
| 5.link | تفاصيل لوحة المتابعة | More about the dashboard |

## «كيف تبدأ» (steps)

| Key | AR | EN |
|---|---|---|
| h2 | ابدأ في ثلاث خطوات | Get started in three steps |
| lead | لا تحتاج إلى تركيب أي برنامج. يعمل النظام في المتصفح على الكمبيوتر والهاتف. | Nothing to install. It runs in the browser on a computer or a phone. |
| step label | الخطوة {{n}} | Step {{n}} |
| 1.title | أنشئ حسابك | Create your account |
| 1.text (instant) | أدخل اسمك ورقم المحمول، ثم رمز التأكيد الذي يصلك في رسالة. | Enter your name and mobile number, then the confirmation code we send you. |
| 1.text (assisted, **seeded**) | أرسل اسمك ورقم المحمول وبيانات مركزك، ويتصل بك فريقنا لتفعيل مركزك. | Send your name, mobile number and center details, and our team will call you to activate your center. |
| 1.visual (assisted) | دون رسم: خانات رمز التأكيد للوضع الفوري فقط [للمراجعة: الرسم «otp» يعود مع الوضع الفوري] | None: the code boxes belong to instant mode [REVIEW: the `otp` visual comes back with instant mode] |
| 2.title | جهّز مركزك | Set up your center |
| 2.text | اختر اسم مركزك ورابطه، ثم استورد طلابك من ملف إكسل. | Choose your center’s name and address, then import your students from an Excel file. |
| 3.title | ابدأ العمل | Start working |
| 3.text | اطبع بطاقات الطلاب، وافتح شاشة الاستقبال، وسجّل حضور أول حصة. | Print the student cards, open the reception screen and take your first session’s attendance. |

## Testimonials (placeholders until real, consented quotes exist)

| Key | AR | EN |
|---|---|---|
| h2 | من أصحاب المراكز | From center owners |
| 1.quote | كنا نقضي أول ساعة من كل يوم في مراجعة الكشوف. الآن يسجّل الطالب حضوره بنفسه عند الباب. | We used to spend the first hour of every day checking registers. Now students check themselves in at the door. |
| 1.who | اسم توضيحي — مدير مركز تعليمي، الجيزة | Placeholder name — Center manager, Giza |
| 2.quote | أكثر ما يطمئنني أن لكل إيصال رقمًا، وأن ولي الأمر يستطيع أن يراه على هاتفه. | What reassures me most is that every receipt has a number, and parents can see it on their phones. |
| 2.who | اسم توضيحي — محاسب، مركز تعليمي في المنصورة | Placeholder name — Accountant, a center in Mansoura |
| 3.quote | رسالة الدرجات بعد كل حصة جعلت أولياء الأمور يتابعون معنا أسبوعًا بأسبوع. | The marks message after every session keeps parents following their children with us week by week. |
| 3.who | اسم توضيحي — مدرس رياضيات، الإسكندرية | Placeholder name — Mathematics teacher, Alexandria |

[للمراجعة: لا يُنشر هذا القسم حتى تتوفر آراء حقيقية بموافقة مكتوبة من أصحابها، تتضمن الاسم والصفة والمحافظة. إن لم
تتوفر عند الإطلاق، يُخفى القسم من المحرر.] [REVIEW: hide the section until real quotes with written consent exist.]

## Pricing teaser

| Key | AR | EN |
|---|---|---|
| h2 | باقة واحدة بكل المزايا | One plan with every feature |
| lead | سعر ثابت لكل مركز، شهريًا أو سنويًا، شامل ضريبة القيمة المضافة 14%. لا رسوم على عدد الطلاب ولا مزايا مخفية في باقات أعلى. | A flat price per center, monthly or yearly, including 14% VAT. No per-student fees and no features held back for a higher tier. |
| list | الحضور والحضور الذاتي / شاشة الاستقبال والإيصالات / المدفوعات والأقساط والاسترداد / الدرجات والاختبارات والنتائج / رسائل واتساب والإشعارات / الأدوار والصلاحيات | Attendance and self check-in / Reception screen and receipts / Payments, installments and refunds / Marks, exams and results / WhatsApp messages and notifications / Roles and permissions |
| plan.name | الباقة الاحترافية | Professional plan |
| plan.trialTag | تجربة {{days}} مجانًا | {{n}}-day free trial |
| {{days}} of plan.trialTag (rule 10 forms) | يوم واحد · يومين · {{n}} أيام (3–10) · {{n}} يومًا (11–99): «تجربة 14 يومًا مجانًا» | — |
| price (no price yet) | تواصل معنا | Contact us |
| price.note (no price yet) | يحدد فريق المبيعات السعر معك حسب مدة اشتراك المركز. | Our sales team sets the price with you based on the billing period. |
| price (with price) | {{monthly}} ج.م شهريًا | EGP {{monthly}} a month |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | تفاصيل الأسعار | Pricing details |

## FAQ (home)

| # | AR question | AR answer | EN question | EN answer |
|---|---|---|---|---|
| 1 | هل أحتاج إلى بطاقة دفع لبدء التجربة؟ | لا. تبدأ التجربة دون أي بيانات دفع، وتستمر 14 يومًا بكل المزايا. وعند انتهائها تختار الدفع الشهري أو السنوي. | Do I need a payment card to start the trial? | No. The trial starts without any payment details and lasts 14 days with every feature. When it ends, you choose to pay monthly or yearly. |
| 2 | ماذا يحدث لبياناتي بعد انتهاء التجربة؟ | تبقى بياناتك كما هي. اشترك في أي وقت لتكمل العمل دون انقطاع. ولا نحذف بيانات أي مركز تلقائيًا، ويستطيع مالك المركز تصدير بياناته دائمًا. | What happens to my data after the trial? | It stays as it is. Subscribe at any time to carry on without interruption. We never delete a center’s data automatically, and the center owner can always export it. |
| 3 | هل يعمل النظام على الهاتف؟ | نعم. يعمل في متصفح الهاتف والكمبيوتر دون تثبيت. وتعمل شاشة الاستقبال وجهاز الحضور الذاتي على كمبيوتر بوضع ملء الشاشة. | Does it work on a phone? | Yes. It runs in the browser on phones and computers with nothing to install. The reception screen and the self check-in device run full screen on a computer. |
| 4 | هل يمكنني نقل بيانات طلابي من إكسل؟ | نعم. ارفع ملف إكسل أو CSV، واربط أعمدته بحقول النظام، وراجع البيانات قبل الاستيراد. ويتوفر نموذج جاهز بالعربية. | Can I bring my students over from Excel? | Yes. Upload an Excel or CSV file, match its columns to the system’s fields and review the data before importing. A ready-made Arabic template is included. |
| 5 | كيف تصل الرسائل إلى أولياء الأمور؟ | يجهّز النظام نص الرسالة ورقم محمول ولي الأمر، ويفتح محادثة واتساب بضغطة واحدة من جهاز الموظف، ويسجّل كل رسالة حتى لا تتكرر. | How do messages reach parents? | The system prepares the text and the guardian’s mobile number and opens a WhatsApp chat in one tap from the staff member’s device. Every message is logged so it isn’t sent twice. |
| 6 | هل بيانات مركزي منفصلة عن المراكز الأخرى؟ | نعم. لكل مركز قاعدة بيانات مستقلة ورابط خاص، ولا يستطيع أي مركز الوصول إلى بيانات غيره. | Is my center’s data separate from other centers? | Yes. Every center has its own database and its own address, and no center can reach another center’s data. |
| 7 | ما الأجهزة التي أحتاجها لشاشة الاستقبال؟ | كمبيوتر بنظام Windows، وطابعة إيصالات حرارية 80 مم أو 58 مم، وقارئ رموز USB. ودليل التجهيز خطوة بخطوة في مركز المساعدة. | What hardware does the reception screen need? | A Windows computer, an 80 mm or 58 mm thermal receipt printer and a USB scanner. A step-by-step setup guide is in the help center. |
| 8 | هل يرى المدرس المبالغ؟ | لا. يرى المدرس مجموعاته وحصصه ودرجات طلابه فقط، ولا تظهر له المستحقات ولا المدفوعات. | Can teachers see the money? | No. Teachers see their own groups, sessions and their students’ marks only. Dues and payments are hidden from them. |

| Key | AR | EN |
|---|---|---|
| faq.h2 | الأسئلة الشائعة | Frequently asked questions |
| faq.more | لم تجد إجابتك؟ تواصل معنا | Didn’t find your answer? Contact us |

## Final CTA band

| Key | AR | EN |
|---|---|---|
| h2 | جرّب ECMS Pro في مركزك 14 يومًا مجانًا | Try ECMS Pro at your center, free for 14 days |
| lead | أنشئ حساب مركزك، واستورد طلابك، وسجّل حضور أول حصة. | Create your center’s account, import your students and take your first session’s attendance. |
| cta.primary | ابدأ تجربتك المجانية | Start your free trial |
| cta.secondary | احجز عرضًا توضيحيًا | Book a demo |
| wa | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |

## Footer (global)

| Key | AR | EN |
|---|---|---|
| about | نظام عربي لإدارة المراكز التعليمية في مصر: الحضور والتحصيل والدرجات ورسائل أولياء الأمور. | The Arabic-first system for education centers in Egypt: attendance, payments, marks and messages to parents. |
| col.product | المنتج | Product |
| product links | المزايا، الأسعار، شاشة الاستقبال، الحضور الذاتي، الدرجات والنتائج، المنصة التعليمية | Features, Pricing, Reception screen, Self check-in, Marks and results, Learning platform |
| col.company | الشركة | Company |
| company links | من نحن، المدونة، تواصل معنا، احجز عرضًا توضيحيًا | About us, Blog, Contact us, Book a demo |
| col.help | المساعدة | Help |
| help links | مركز المساعدة، تجهيز شاشة الاستقبال، دخول، نسيت رابط مركزك؟ | Help center, Setting up the reception screen, Sign in, Forgot your center’s address? |
| col.legal | القانونية | Legal |
| legal links | الشروط والأحكام، سياسة الخصوصية، سياسة الاسترداد، سياسة ملفات تعريف الارتباط، إعدادات ملفات تعريف الارتباط | Terms of service, Privacy policy, Refund policy, Cookie policy, Cookie settings |
| copyright | © {{year}} ECMS Pro. جميع الحقوق محفوظة. | © {{year}} ECMS Pro. All rights reserved. |
| legal entity line | [للمراجعة: الاسم القانوني للشركة · السجل التجاري رقم … · الرقم الضريبي …] | [REVIEW: legal name · commercial register no. … · tax ID …] |
| powered | Powered by tadreb.live | Powered by tadreb.live |
| staff link (small) | دخول فريق المنصة | Platform team sign-in |
