# Ad landing pages (`/p/*`)

The destinations of the Phase 7 campaigns (docs/PHASE7-PLAN.md §E, §F) and Phase 10's Meta campaign for «التعلّم»
(`/p/learning-video`): five pages of kind `landing`, each focused on one benefit, **noindex** (an ad's destination, never a search result), with site-kit's bare header (the brand, the language
switch, the trial CTA) and minimal footer. **The seed is the source of truth** (`apps/api/src/cms/seed/pages/landing.ts`);
this file is printed from it. Each page: `hero` (`mockup`, the benefit's HTML mock screen — the LCP stays text and CSS),
`stats` (`facts`: four proof points), the inline demo form (`lead-form` `demo`, `split`, anchor `#demo`: its aside carries
the sales WhatsApp and «أو ابدأ تجربتك المجانية»), the real screens (`feature-rows`, an Arabic and an English section, each
hidden in the other language; the Arabic one loops a clip; after the form, so their pictures sit beyond a phone's first
screens), `faq`, `cta-band` (the trial, «احجز عرضًا توضيحيًا» → `#demo`, the
WhatsApp line). Share image: `og.landing.<slug>`. No price is written: the FAQ points to `/pricing`, where the plan's price
comes from the plan data.

## `/p/whatsapp-messages` — رسائل واتساب لأولياء الأمور / WhatsApp messages to parents

| Key | AR | EN |
|---|---|---|
| title | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents |
| seo.title | رسائل واتساب لأولياء الأمور من رقم المركز | WhatsApp messages to parents, from your number |
| seo.description | أرسل رسائل الغياب والمستحقات والدرجات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، بضغطة واحدة أو تلقائيًا. | Send absence, fees and marks messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, in one tap or automatically. |
| lwahero.eyebrow | واتساب للأعمال من رقم مركزك | WhatsApp Business from your number |
| lwahero.title | رسالة الغياب من رقم مركزك، بضغطة واحدة | The absence message from your center’s number, in one tap |
| lwahero.subtitle | اربط رقم مركزك على واتساب للأعمال، فتُرسل رسائل الغياب والمستحقات والدرجات من رقم المركز مباشرة، بحالة التسليم والقراءة، وتصل ردود أولياء الأمور إلى صندوق واحد يراه فريقك. | Connect your center’s WhatsApp Business number: absence, fees and marks messages leave from the center’s number, with delivered and read ticks, and parents’ replies reach one inbox your team shares. |
| lwahero.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lwahero.primary.href | `/signup` | |
| lwahero.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lwahero.secondary.href | `#demo` | |
| lwahero.badges.0.text | 14 يومًا مجانًا بكل المزايا | 14 days free, every feature |
| lwahero.badges.1.text | دون بيانات دفع | No payment details |
| lwahero.badges.2.text | بالعربية والإنجليزية | Arabic and English |
| lwafacts.title | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents |
| lwafacts.facts.0.title | بضغطة واحدة | One tap |
| lwafacts.facts.0.text | تُرسل الرسالة من رقم المركز دون فتح واتساب على جهاز الموظف. | The message leaves from the center’s number without opening WhatsApp on the staff member’s device. |
| lwafacts.facts.1.title | تم التسليم، تمت القراءة | Delivered, then read |
| lwafacts.facts.1.text | حالة كل رسالة بجوار اسم الطالب. | Every message’s status beside the student’s name. |
| lwafacts.facts.2.title | تلقائيًا إن أردت | Automatic, if you want |
| lwafacts.facts.2.text | رسائل الغياب والدرجات ونتائج الاختبارات بعد الحفظ أو النشر. | Absence, marks and exam-result messages once they are saved or published. |
| lwafacts.facts.3.title | دون رسوم على الرسائل | No fee per message |
| lwafacts.facts.3.text | لا يضيف ECMS Pro أي رسوم، وتحاسب Meta مركزك على رسائل القوالب. | ECMS Pro adds no fee; Meta charges your center for template messages. |
| lwademo.title | شاهد الرسائل تخرج من رقم مركزك | See messages leave from your center’s number |
| lwademo.text | احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك الإرسال من رقم المركز وحالاته والمحادثات، ونساعدك على ربط رقمك. | Book a free 30-minute demo: we show you sending from the center’s number, its ticks and the chats, and help you connect your number. |
| lwademo.submitLabel | إرسال الطلب | Send request |
| lwademo.successText | سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض. | Our sales team will call {{phone}} to arrange your demo. |
| lwashotsar.title | من الكشف إلى هاتف ولي الأمر | From the register to the parent’s phone |
| lwashotsar.items.0.title | من الكشف إلى «تمت القراءة» | From the register to “Read” |
| lwashotsar.items.0.text | تُرسل رسالة الغياب من رقم المركز مباشرة من كشف الحصة، وتظهر حالتها بجوار الطالب: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. | The absence message leaves from the center’s number straight from the session register, and its status shows beside the student: sent, then delivered, then read. |
| lwashotsar.items.0.media | `clip.absence-send.poster.desk.ar` | |
| lwashotsar.items.0.clip | `clip.absence-send.desk.ar` | |
| lwashotsar.items.1.title | كل الغائبين في صفحة واحدة | Every absent student on one page |
| lwashotsar.items.1.text | صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة، و«إرسال إلى التالي» يمرّ على الجميع. | The “WhatsApp reminders” page lists each day’s absences and the students who owe money, each with a formal message ready, and “Send the next one” walks through everyone. |
| lwashotsar.items.1.media | `feat.reminders.absences.desk.ar` | |
| lwashotsar.items.2.title | الردود في صندوق واحد | Replies in one inbox |
| lwashotsar.items.2.text | حين يرد ولي الأمر، يصل رده إلى «محادثات واتساب» ومعه الطالب المرتبط بالرقم، فيرد فريقك من رقم المركز، لا من هاتف شخصي. | When a parent answers, the reply reaches “WhatsApp chats” with the student linked to the number, and your team answers from the center’s number, not a personal phone. |
| lwashotsar.items.2.media | `clip.chat-reply.poster.desk.ar` | |
| lwashotsar.items.2.clip | `clip.chat-reply.desk.ar` | |
| lwashotsen.title | من الكشف إلى هاتف ولي الأمر | From the register to the parent’s phone |
| lwashotsen.items.0.title | من الكشف إلى «تمت القراءة» | From the register to “Read” |
| lwashotsen.items.0.text | تُرسل رسالة الغياب من رقم المركز مباشرة من كشف الحصة، وتظهر حالتها بجوار الطالب: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. | The absence message leaves from the center’s number straight from the session register, and its status shows beside the student: sent, then delivered, then read. |
| lwashotsen.items.0.media | `feat.whatsapp-business.ticks.desk.en` | |
| lwashotsen.items.1.title | كل الغائبين في صفحة واحدة | Every absent student on one page |
| lwashotsen.items.1.text | صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة، و«إرسال إلى التالي» يمرّ على الجميع. | The “WhatsApp reminders” page lists each day’s absences and the students who owe money, each with a formal message ready, and “Send the next one” walks through everyone. |
| lwashotsen.items.1.media | `feat.reminders.absences.desk.en` | |
| lwashotsen.items.2.title | الردود في صندوق واحد | Replies in one inbox |
| lwashotsen.items.2.text | حين يرد ولي الأمر، يصل رده إلى «محادثات واتساب» ومعه الطالب المرتبط بالرقم، فيرد فريقك من رقم المركز، لا من هاتف شخصي. | When a parent answers, the reply reaches “WhatsApp chats” with the student linked to the number, and your team answers from the center’s number, not a personal phone. |
| lwashotsen.items.2.media | `feat.whatsapp-chat.absence-reply.desk.en` | |
| lwafaq.title | الأسئلة الشائعة | Frequently asked questions |
| lwafaq.items.0.q | هل أحتاج إلى رقم جديد؟ | Do I need a new number? |
| lwafaq.items.0.a | تحتاج إلى رقم لا يعمل حاليًا على تطبيق واتساب أو واتساب للأعمال في الهاتف. يمكنك استخدام رقمك الحالي بعد حذف حسابه من التطبيق، أو استخدام رقم جديد. | You need a number that is not currently on the WhatsApp or WhatsApp Business phone app. You can use your current number after deleting its account from the app, or use a new one. |
| lwafaq.items.1.q | من يدفع تكلفة الرسائل؟ | Who pays for the messages? |
| lwafaq.items.1.a | تحاسب Meta مركزك مباشرةً على رسائل القوالب حسب أسعارها، من وسيلة الدفع في حساب واتساب للأعمال الخاص بمركزك. ولا يضيف ECMS Pro أي رسوم على الرسائل. | Meta charges your center directly for template messages at its own prices, through the payment method on your center’s WhatsApp Business account. ECMS Pro adds no fee for messages. |
| lwafaq.items.2.q | ماذا لو لم أربط رقمي؟ | What if I do not connect my number? |
| lwafaq.items.2.a | يعمل كل شيء كما هو: تفتح الضغطة محادثة واتساب من جهاز الموظف والرسالة مكتوبة، ويُسجَّل كل ما أُرسل. | Everything works as it does today: the tap opens a WhatsApp chat on the staff member’s device with the message written, and every message is logged. |
| lwafaq.items.3.q | كم تكلفة ECMS Pro؟ | How much does ECMS Pro cost? |
| lwafaq.items.3.a | باقتان بسعر ثابت لكل مركز شامل ضريبة القيمة المضافة: «الباقة الأساسية» لإدارة مركزك، و«باقة التعلّم» ومعها المقررات والاختبارات الإلكترونية، تدفعها شهريًا أو سنويًا عبر فوري. تجد الأسعار في صفحة [الأسعار](/pricing)، وتبدأ بتجربة مجانية لمدة 14 يومًا دون بيانات دفع. | Two plans at a flat price per center including VAT — the Basic plan to run your center, and the Learning plan with online courses and quizzes — paid monthly or yearly through Fawry. The prices are on the [pricing page](/pricing), and you start with a 14-day free trial with no payment details. |
| lwacta.title | أرسل رسالة الغياب الأولى من رقم مركزك | Send your first absence message from your center’s number |
| lwacta.text | تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | A 14-day free trial with every feature, no payment details. |
| lwacta.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lwacta.primary.href | `/signup` | |
| lwacta.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lwacta.secondary.href | `#demo` | |
| lwacta.whatsapp.label | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |
| lwacta.whatsapp.href | `https://wa.me/201125353363` | |

## `/p/attendance-reception` — الحضور والاستقبال / Attendance and the front desk

| Key | AR | EN |
|---|---|---|
| title | الحضور والاستقبال | Attendance and the front desk |
| seo.title | الحضور بالبطاقة والتحصيل بالإيصال الحراري | Card attendance and thermal receipts |
| seo.description | سجّل حضور الحصة بمسح بطاقة الطالب أو على جهاز الحضور الذاتي، وحصّل الرسوم واطبع إيصالًا حراريًا مرقّمًا من شاشة الاستقبال. | Take attendance with a card scan or a self check-in device, and collect fees with a numbered thermal receipt at the reception screen. |
| latthero.eyebrow | الحضور بالبطاقة وشاشة الاستقبال | Card attendance and the reception screen |
| latthero.title | الحضور في أقل من دقيقة، والإيصال في ثوانٍ | Attendance in under a minute, the receipt in seconds |
| latthero.subtitle | امسح بطاقة الطالب في كشف الحصة أو عند الباب فيُسجَّل حضوره، وحصّل الرسوم من شاشة الاستقبال واطبع إيصالًا حراريًا مرقّمًا، دون دفاتر ودون انتظار عند الباب. | Scan the student’s card on the session register or at the door to check them in, and collect fees at the reception screen with a numbered thermal receipt, with no notebooks and no waiting at the door. |
| latthero.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| latthero.primary.href | `/signup` | |
| latthero.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| latthero.secondary.href | `#demo` | |
| latthero.badges.0.text | 14 يومًا مجانًا بكل المزايا | 14 days free, every feature |
| latthero.badges.1.text | دون بيانات دفع | No payment details |
| latthero.badges.2.text | بالعربية والإنجليزية | Arabic and English |
| lattfacts.title | الحضور والاستقبال | Attendance and the front desk |
| lattfacts.facts.0.title | مسح البطاقة | A card scan |
| lattfacts.facts.0.text | يسجّل الحضور في الكشف، أو على جهاز الحضور الذاتي عند الباب. | Checks the student in on the register, or on the self check-in device at the door. |
| lattfacts.facts.1.title | أربع حالات بالأرقام | Four statuses, four keys |
| lattfacts.facts.1.text | حاضر ومتأخر وبعذر وغائب بالأرقام 1 إلى 4 من لوحة المفاتيح. | Present, late, excused or absent with keys 1 to 4. |
| lattfacts.facts.2.title | إيصال حراري مرقّم | A numbered thermal receipt |
| lattfacts.facts.2.text | 80 مم أو 58 مم أو A5، برمز QR يفتحه ولي الأمر على هاتفه. | 80 mm, 58 mm or A5, with a QR code parents open on their phone. |
| lattfacts.facts.3.title | ملخص اليوم | Today’s summary |
| lattfacts.facts.3.text | يرى كل موظف ما حصّله اليوم حسب طريقة الدفع، ويطبعه عند الإغلاق. | Each staff member sees what they collected today by payment method, and prints it at closing. |
| lattdemo.title | شاهد يوم الاستقبال في مركزك | See your front desk’s day |
| lattdemo.text | احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك الكشف ومسح البطاقة وشاشة الاستقبال والإيصال الحراري، ونساعدك على تجهيز أجهزتك. | Book a free 30-minute demo: we show you the register, card scans, the reception screen and the thermal receipt, and help you set up your devices. |
| lattdemo.submitLabel | إرسال الطلب | Send request |
| lattdemo.successText | سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض. | Our sales team will call {{phone}} to arrange your demo. |
| lattshotsar.title | من الباب إلى الإيصال | From the door to the receipt |
| lattshotsar.items.0.title | التحصيل من بطاقة الطالب | Collecting from the student’s card |
| lattshotsar.items.0.text | يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد، ثم مبلغ سريع وطريقة الدفع و«تحصيل وطباعة». | Staff scan the card to see what is due now, overdue amounts and credit, then a quick amount, the method and “Collect & print”. |
| lattshotsar.items.0.media | `clip.reception-collect.poster.desk.ar` | |
| lattshotsar.items.0.clip | `clip.reception-collect.desk.ar` | |
| lattshotsar.items.1.title | كشف الحصة | The session register |
| lattshotsar.items.1.text | حاضر ومتأخر وبعذر وغائب لكل طالب، ومسح البطاقة أو كتابة الكود، و«الكل حاضر» و«الباقون غائبون»، والتعديلات تُحفظ تلقائيًا. | Present, late, excused or absent for every student, a card scan or the code, “All present” and “Rest absent”, and changes save automatically. |
| lattshotsar.items.1.media | `feat.attendance.sheet.desk.ar` | |
| lattshotsar.items.2.title | الحضور الذاتي عند الباب | Self check-in at the door |
| lattshotsar.items.2.text | يمسح الطالب بطاقته بنفسه، فيرحّب به الجهاز ويسجّل حضوره في حصته الحالية، دون أن يعرض أي مبالغ أو درجات. | Students scan their own card: the device greets them and checks them in to their current session, showing no amounts or marks. |
| lattshotsar.items.2.media | `feat.attendance.kiosk.desk.ar` | |
| lattshotsar.items.3.title | ملخص اليوم عند الإغلاق | Today’s summary at closing |
| lattshotsar.items.3.text | المحصَّل والمسترد والصافي حسب طريقة الدفع، وكل إيصال برقمه ووقته، ثم «طباعة» ليوقّع المستلم. | Collected, refunded and net by payment method, every receipt with its number and time, then “Print” for the receiver to sign. |
| lattshotsar.items.3.media | `feat.reception.summary.desk.ar` | |
| lattshotsen.title | من الباب إلى الإيصال | From the door to the receipt |
| lattshotsen.items.0.title | التحصيل من بطاقة الطالب | Collecting from the student’s card |
| lattshotsen.items.0.text | يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد، ثم مبلغ سريع وطريقة الدفع و«تحصيل وطباعة». | Staff scan the card to see what is due now, overdue amounts and credit, then a quick amount, the method and “Collect & print”. |
| lattshotsen.items.0.media | `feat.reception.card.desk.en` | |
| lattshotsen.items.1.title | كشف الحصة | The session register |
| lattshotsen.items.1.text | حاضر ومتأخر وبعذر وغائب لكل طالب، ومسح البطاقة أو كتابة الكود، و«الكل حاضر» و«الباقون غائبون»، والتعديلات تُحفظ تلقائيًا. | Present, late, excused or absent for every student, a card scan or the code, “All present” and “Rest absent”, and changes save automatically. |
| lattshotsen.items.1.media | `feat.attendance.sheet.desk.en` | |
| lattshotsen.items.2.title | الحضور الذاتي عند الباب | Self check-in at the door |
| lattshotsen.items.2.text | يمسح الطالب بطاقته بنفسه، فيرحّب به الجهاز ويسجّل حضوره في حصته الحالية، دون أن يعرض أي مبالغ أو درجات. | Students scan their own card: the device greets them and checks them in to their current session, showing no amounts or marks. |
| lattshotsen.items.2.media | `feat.attendance.kiosk.desk.en` | |
| lattshotsen.items.3.title | ملخص اليوم عند الإغلاق | Today’s summary at closing |
| lattshotsen.items.3.text | المحصَّل والمسترد والصافي حسب طريقة الدفع، وكل إيصال برقمه ووقته، ثم «طباعة» ليوقّع المستلم. | Collected, refunded and net by payment method, every receipt with its number and time, then “Print” for the receiver to sign. |
| lattshotsen.items.3.media | `feat.reception.summary.desk.en` | |
| lattfaq.title | الأسئلة الشائعة | Frequently asked questions |
| lattfaq.items.0.q | هل أحتاج إلى قارئ رموز؟ | Do I need a scanner? |
| lattfaq.items.0.a | لا. يمكنك كتابة الكود أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع. | No. You can type the code or tap the status; a scanner just makes it faster. |
| lattfaq.items.1.q | هل أحتاج إلى طابعة حرارية؟ | Do I need a thermal printer? |
| lattfaq.items.1.a | لا. يُطبع الإيصال على ورق A5 بطابعة عادية أيضًا، والطابعة الحرارية 80 مم أو 58 مم أسرع عند الاستقبال. | No. Receipts also print on A5 paper on an office printer; an 80 mm or 58 mm thermal printer is faster at the front desk. |
| lattfaq.items.2.q | ماذا لو انقطع الاتصال أثناء التحصيل؟ | What if the connection drops while collecting? |
| lattfaq.items.2.a | تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين. | The screen keeps the payment until it confirms it was recorded, so it is never recorded twice. |
| lattfaq.items.3.q | كم تكلفة ECMS Pro؟ | How much does ECMS Pro cost? |
| lattfaq.items.3.a | باقتان بسعر ثابت لكل مركز شامل ضريبة القيمة المضافة: «الباقة الأساسية» لإدارة مركزك، و«باقة التعلّم» ومعها المقررات والاختبارات الإلكترونية، تدفعها شهريًا أو سنويًا عبر فوري. تجد الأسعار في صفحة [الأسعار](/pricing)، وتبدأ بتجربة مجانية لمدة 14 يومًا دون بيانات دفع. | Two plans at a flat price per center including VAT — the Basic plan to run your center, and the Learning plan with online courses and quizzes — paid monthly or yearly through Fawry. The prices are on the [pricing page](/pricing), and you start with a 14-day free trial with no payment details. |
| lattcta.title | جرّب الحضور بالبطاقة وشاشة الاستقبال في مركزك | Try card attendance and the reception screen at your center |
| lattcta.text | تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | A 14-day free trial with every feature, no payment details. |
| lattcta.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lattcta.primary.href | `/signup` | |
| lattcta.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lattcta.secondary.href | `#demo` | |
| lattcta.whatsapp.label | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |
| lattcta.whatsapp.href | `https://wa.me/201125353363` | |

## `/p/fees-receipts` — الرسوم والإيصالات / Fees and receipts

| Key | AR | EN |
|---|---|---|
| title | الرسوم والإيصالات | Fees and receipts |
| seo.title | تحصيل الرسوم والإيصالات والمتأخرات | Fees, receipts and overdue amounts |
| seo.description | خطط دفع وأقساط وشهور تُضاف تلقائيًا، ومتأخرات محسوبة لكل طالب، وإيصال حراري مرقّم برمز QR، ورسالة المستحقات لولي الأمر بضغطة. | Payment plans, installments, months added automatically, overdue amounts per student, numbered thermal receipts and the fees message in one tap. |
| lfeehero.eyebrow | التحصيل والمتأخرات | Payments and overdue amounts |
| lfeehero.title | اعرف مَن عليه رسوم في كل لحظة | Know who owes what, at any moment |
| lfeehero.subtitle | خطة دفع لكل اشتراك، وشهور تُضاف وحدها، ومتأخرات تراها على الصفحة الرئيسية، وإيصال حراري مرقّم برمز QR، ورسالة المستحقات إلى ولي الأمر بضغطة. | A payment plan per enrollment, months added on their own, overdue amounts on the home page, a numbered thermal receipt with a QR code, and the fees message to the parent in one tap. |
| lfeehero.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lfeehero.primary.href | `/signup` | |
| lfeehero.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lfeehero.secondary.href | `#demo` | |
| lfeehero.badges.0.text | 14 يومًا مجانًا بكل المزايا | 14 days free, every feature |
| lfeehero.badges.1.text | دون بيانات دفع | No payment details |
| lfeehero.badges.2.text | بالعربية والإنجليزية | Arabic and English |
| lfeefacts.title | الرسوم والإيصالات | Fees and receipts |
| lfeefacts.facts.0.title | الشهور تُضاف وحدها | Months add themselves |
| lfeefacts.facts.0.text | يُضاف مستحق كل شهر في بدايته، وتُخصم الزيادة من الشهور القادمة. | Each month’s fee is added at its start, and overpayments go to the coming months. |
| lfeefacts.facts.1.title | المتأخرات أمامك | Overdue amounts in view |
| lfeefacts.facts.1.text | على الصفحة الرئيسية وفي قائمة المستحقات، مع ملخص يومي بها. | On the home page and the dues list, with a daily summary. |
| lfeefacts.facts.2.title | إيصال لكل دفعة | A receipt for every payment |
| lfeefacts.facts.2.text | مرقّم ومطبوع فورًا، برمز QR يفتح نسخته على الهاتف. | Numbered and printed at once, with a QR code that opens a copy on a phone. |
| lfeefacts.facts.3.title | المدرس لا يرى المبالغ | Teachers never see money |
| lfeefacts.facts.3.text | لا تظهر المستحقات ولا المدفوعات للمدرس في أي شاشة. | Dues and payments never show to a teacher, on any screen. |
| lfeedemo.title | شاهد حسابات مركزك واضحة | See your center’s money, clearly |
| lfeedemo.text | احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك خطط الدفع والأقساط والمتأخرات والإيصالات، ونساعدك على نقل بيانات طلابك. | Book a free 30-minute demo: we show you payment plans, installments, overdue amounts and receipts, and help you bring your students’ data over. |
| lfeedemo.submitLabel | إرسال الطلب | Send request |
| lfeedemo.successText | سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض. | Our sales team will call {{phone}} to arrange your demo. |
| lfeeshotsar.title | المال بوضوح | Money, clearly |
| lfeeshotsar.items.0.title | التحصيل في ثوانٍ | Collect in seconds |
| lfeeshotsar.items.0.text | امسح بطاقة الطالب، واختر المبلغ وطريقة الدفع، ثم «تحصيل وطباعة»: يُطبع الإيصال ويظهر رقمه. | Scan the student’s card, pick the amount and the method, then “Collect & print”: the receipt prints and its number shows. |
| lfeeshotsar.items.0.media | `clip.reception-collect.poster.desk.ar` | |
| lfeeshotsar.items.0.clip | `clip.reception-collect.desk.ar` | |
| lfeeshotsar.items.1.title | حساب الطالب في صفحة واحدة | A student’s account on one page |
| lfeeshotsar.items.1.text | المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، وخطة الدفع لكل اشتراك، والأقساط بحالاتها، وسجل المدفوعات. | Due until today, overdue, credit and the next due date, the payment plan of each enrollment, the installments with their status and the payment history. |
| lfeeshotsar.items.1.media | `feat.payments.student.desk.ar` | |
| lfeeshotsar.items.2.title | المتأخرون في السداد | Who is behind on fees |
| lfeeshotsar.items.2.text | تصفية واحدة تعرض الطلاب المتأخرين في السداد، ومع كل طالب المستحق عليه، ويمكنك تصدير القائمة كما تراها. | One filter lists the students behind on their fees, each with what they owe, and you can export the list as you see it. |
| lfeeshotsar.items.2.media | `feat.payments.overdue.desk.ar` | |
| lfeeshotsar.items.3.title | رسالة المستحقات بضغطة | The fees message in one tap |
| lfeeshotsar.items.3.text | رسالة رسمية جاهزة إلى ولي أمر كل طالب مستحق عليه، والمبلغ في نصها، و«إرسال إلى التالي» يمرّ على الجميع. | A formal message ready for the parent of every student who owes money, with the amount in it, and “Send the next one” walks through everyone. |
| lfeeshotsar.items.3.media | `feat.reminders.dues.desk.ar` | |
| lfeeshotsen.title | المال بوضوح | Money, clearly |
| lfeeshotsen.items.0.title | التحصيل في ثوانٍ | Collect in seconds |
| lfeeshotsen.items.0.text | امسح بطاقة الطالب، واختر المبلغ وطريقة الدفع، ثم «تحصيل وطباعة»: يُطبع الإيصال ويظهر رقمه. | Scan the student’s card, pick the amount and the method, then “Collect & print”: the receipt prints and its number shows. |
| lfeeshotsen.items.0.media | `feat.reception.card.desk.en` | |
| lfeeshotsen.items.1.title | حساب الطالب في صفحة واحدة | A student’s account on one page |
| lfeeshotsen.items.1.text | المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، وخطة الدفع لكل اشتراك، والأقساط بحالاتها، وسجل المدفوعات. | Due until today, overdue, credit and the next due date, the payment plan of each enrollment, the installments with their status and the payment history. |
| lfeeshotsen.items.1.media | `feat.payments.student.desk.en` | |
| lfeeshotsen.items.2.title | المتأخرون في السداد | Who is behind on fees |
| lfeeshotsen.items.2.text | تصفية واحدة تعرض الطلاب المتأخرين في السداد، ومع كل طالب المستحق عليه، ويمكنك تصدير القائمة كما تراها. | One filter lists the students behind on their fees, each with what they owe, and you can export the list as you see it. |
| lfeeshotsen.items.2.media | `feat.payments.overdue.desk.en` | |
| lfeeshotsen.items.3.title | رسالة المستحقات بضغطة | The fees message in one tap |
| lfeeshotsen.items.3.text | رسالة رسمية جاهزة إلى ولي أمر كل طالب مستحق عليه، والمبلغ في نصها، و«إرسال إلى التالي» يمرّ على الجميع. | A formal message ready for the parent of every student who owes money, with the amount in it, and “Send the next one” walks through everyone. |
| lfeeshotsen.items.3.media | `feat.reminders.dues.desk.en` | |
| lfeefaq.title | الأسئلة الشائعة | Frequently asked questions |
| lfeefaq.items.0.q | هل يمكن التقسيط؟ | Can students pay in installments? |
| lfeefaq.items.0.a | نعم: اشتراك شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط على دفعات، مع رسوم التسجيل والخصم ويوم الاستحقاق. | Yes: monthly, per session, full course or installments, with a registration fee, discounts and a due day. |
| lfeefaq.items.1.q | هل يمكن إلغاء دفعة سُجِّلت بالخطأ؟ | Can I cancel a payment recorded by mistake? |
| lfeefaq.items.1.a | نعم، بإلغاء الدفعة، ويبقى أثرها في السجل. | Yes, by voiding it; the record keeps a trace. |
| lfeefaq.items.2.q | هل يمكن الاسترداد؟ | Can I refund a student? |
| lfeefaq.items.2.a | نعم، من رصيد الطالب أو من بنود مدفوعة تختارها، مع مبلغ مستقطع اختياري وإيصال استرداد مرقّم. ورسوم التسجيل لا تُسترد. | Yes, from the student’s credit or from paid items you pick, with an optional deduction and a numbered refund voucher. Registration fees are not refunded. |
| lfeefaq.items.3.q | كم تكلفة ECMS Pro؟ | How much does ECMS Pro cost? |
| lfeefaq.items.3.a | باقتان بسعر ثابت لكل مركز شامل ضريبة القيمة المضافة: «الباقة الأساسية» لإدارة مركزك، و«باقة التعلّم» ومعها المقررات والاختبارات الإلكترونية، تدفعها شهريًا أو سنويًا عبر فوري. تجد الأسعار في صفحة [الأسعار](/pricing)، وتبدأ بتجربة مجانية لمدة 14 يومًا دون بيانات دفع. | Two plans at a flat price per center including VAT — the Basic plan to run your center, and the Learning plan with online courses and quizzes — paid monthly or yearly through Fawry. The prices are on the [pricing page](/pricing), and you start with a 14-day free trial with no payment details. |
| lfeecta.title | جرّب التحصيل والإيصالات في مركزك | Try payments and receipts at your center |
| lfeecta.text | تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | A 14-day free trial with every feature, no payment details. |
| lfeecta.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lfeecta.primary.href | `/signup` | |
| lfeecta.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lfeecta.secondary.href | `#demo` | |
| lfeecta.whatsapp.label | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |
| lfeecta.whatsapp.href | `https://wa.me/201125353363` | |

## `/p/center-website` — موقع المركز / Center website

| Key | AR | EN |
|---|---|---|
| title | موقع المركز | Center website |
| seo.title | موقع لمركزك بمواعيد المجموعات ونموذج تسجيل | A website for your center, with sign-ups |
| seo.description | موقع عام لمركزك من بيانات النظام: المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم وبالعربية والإنجليزية، مشمول في الباقة. | A public site built from your data: courses and times, teachers and a sign-up form, in four designs, in Arabic and English, included in the plan. |
| lwebhero.eyebrow | جديد | New |
| lwebhero.title | موقع لمركزك من بيانات النظام | A website for your center, from your data |
| lwebhero.subtitle | موقع عام بأربعة تصاميم، بالعربية والإنجليزية، على رابط مركزك أو نطاقك الخاص. تتحدث مواعيد المجموعات وحدها، وتصل طلبات الالتحاق إليك، والموقع مشمول في الباقة دون رسوم إضافية. | A public site in four designs, in Arabic and English, on your center’s address or your own domain. Course times update by themselves, inquiries reach you, and the site is included in the plan with no extra fee. |
| lwebhero.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lwebhero.primary.href | `/signup` | |
| lwebhero.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lwebhero.secondary.href | `#demo` | |
| lwebhero.badges.0.text | 14 يومًا مجانًا بكل المزايا | 14 days free, every feature |
| lwebhero.badges.1.text | دون بيانات دفع | No payment details |
| lwebhero.badges.2.text | بالعربية والإنجليزية | Arabic and English |
| lwebfacts.title | موقع المركز | Center website |
| lwebfacts.facts.0.title | من بياناتك | From your data |
| lwebfacts.facts.0.text | صفحات الموقع المبدئي تُنشأ مسودات من اسم المركز وشعاره وأرقامه. | The starter pages are drafted from the center’s name, logo and phones. |
| lwebfacts.facts.1.title | 4 تصاميم | 4 designs |
| lwebfacts.facts.1.text | إشارة، وأكاديمي، ونضارة، وهادئ، بالألوان والخط اللذين تختارهما. | Signal, Academic, Fresh and Minimal, in the colors and font you choose. |
| lwebfacts.facts.2.title | مواعيد تتحدث وحدها | Times that update |
| lwebfacts.facts.2.text | المجموعات المنشورة تأخذ مواعيدها ومدرسها وصفها من النظام. | Published groups take their times, teacher and grade from the system. |
| lwebfacts.facts.3.title | طلبات الالتحاق | Inquiries |
| lwebfacts.facts.3.text | كل طلب من نموذج الموقع يصل إليك، وتفتح منه بضغطة نموذج الطالب ببياناته. | Every request from the site’s form reaches you, and one tap opens the student form with its details. |
| lwebdemo.title | شاهد موقع مركزك قبل أن تنشره | See your center’s site before you publish it |
| lwebdemo.text | احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك التصاميم والصفحات والنشر وطلبات الالتحاق، ونساعدك على تجهيز موقعك. | Book a free 30-minute demo: we show you the designs, the pages, publishing and the inquiries, and help you prepare your site. |
| lwebdemo.submitLabel | إرسال الطلب | Send request |
| lwebdemo.successText | سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض. | Our sales team will call {{phone}} to arrange your demo. |
| lwebshotsar.title | كما يراه الزوار، وكما تحرره أنت | As visitors see it, and as you edit it |
| lwebshotsar.items.0.title | موقع مركزك كما يراه الزوار | Your center’s site as visitors see it |
| lwebshotsar.items.0.text | تصميم «أكاديمي» باسم المركز وشعاره، وزرا «سجّل الآن» و«تعرّف على المجموعات»، والمجموعات المتاحة بمواعيدها. | The “Academic” design with the center’s name and logo, the “Register now” and “See our courses” buttons, and the courses available with their times. |
| lwebshotsar.items.0.media | `feat.center-website.public.desk.ar` | |
| lwebshotsar.items.1.title | تحرير ونشر بنفسك | Edit and publish yourself |
| lwebshotsar.items.1.text | اختر قسمًا وعدّله بجوار معاينة حية، ثم اضغط «نشر» فيظهر التعديل للزوار. | Pick a section and edit it beside a live preview, then press “Publish” and visitors see the change. |
| lwebshotsar.items.1.media | `clip.website-publish.poster.desk.ar` | |
| lwebshotsar.items.1.clip | `clip.website-publish.desk.ar` | |
| lwebshotsar.items.2.title | المجموعات ومواعيدها | Courses and their times |
| lwebshotsar.items.2.text | صفحة المجموعات الدراسية تأخذ المادة والصف والمدرس والمواعيد من النظام، وتعرض الرسوم إن أردت، وحالة الأماكن دون أعداد. | The courses page takes the subject, grade, teacher and times from the system, shows the fee if you want, and the seat status without numbers. |
| lwebshotsar.items.2.media | `feat.center-website.courses.desk.ar` | |
| lwebshotsar.items.3.title | على هاتف ولي الأمر | On a parent’s phone |
| lwebshotsar.items.3.text | الموقع نفسه على الهاتف، بقائمة مختصرة وزر «سجّل الآن». | The same site on a phone, with a compact menu and the “Register now” button. |
| lwebshotsar.items.3.media | `feat.center-website.public.phone.ar` | |
| lwebshotsen.title | كما يراه الزوار، وكما تحرره أنت | As visitors see it, and as you edit it |
| lwebshotsen.items.0.title | موقع مركزك كما يراه الزوار | Your center’s site as visitors see it |
| lwebshotsen.items.0.text | تصميم «أكاديمي» باسم المركز وشعاره، وزرا «سجّل الآن» و«تعرّف على المجموعات»، والمجموعات المتاحة بمواعيدها. | The “Academic” design with the center’s name and logo, the “Register now” and “See our courses” buttons, and the courses available with their times. |
| lwebshotsen.items.0.media | `feat.center-website.public.desk.en` | |
| lwebshotsen.items.1.title | تحرير ونشر بنفسك | Edit and publish yourself |
| lwebshotsen.items.1.text | اختر قسمًا وعدّله بجوار معاينة حية، ثم اضغط «نشر» فيظهر التعديل للزوار. | Pick a section and edit it beside a live preview, then press “Publish” and visitors see the change. |
| lwebshotsen.items.1.media | `feat.center-website.editor.desk.en` | |
| lwebshotsen.items.2.title | المجموعات ومواعيدها | Courses and their times |
| lwebshotsen.items.2.text | صفحة المجموعات الدراسية تأخذ المادة والصف والمدرس والمواعيد من النظام، وتعرض الرسوم إن أردت، وحالة الأماكن دون أعداد. | The courses page takes the subject, grade, teacher and times from the system, shows the fee if you want, and the seat status without numbers. |
| lwebshotsen.items.2.media | `feat.center-website.courses.desk.en` | |
| lwebshotsen.items.3.title | على هاتف ولي الأمر | On a parent’s phone |
| lwebshotsen.items.3.text | الموقع نفسه على الهاتف، بقائمة مختصرة وزر «سجّل الآن». | The same site on a phone, with a compact menu and the “Register now” button. |
| lwebshotsen.items.3.media | `feat.center-website.public.phone.en` | |
| lwebfaq.title | الأسئلة الشائعة | Frequently asked questions |
| lwebfaq.items.0.q | هل يعمل الموقع على نطاقي الخاص؟ | Can the site run on my own domain? |
| lwebfaq.items.0.a | نعم. أضف نطاقك وتحقق منه من «إعدادات المركز» ← «النطاق»، ثم اجعله النطاق الأساسي للموقع. ويبقى رابط المركز يعمل دائمًا. | Yes. Add and verify your domain under “Center settings” → “Domain”, then make it the website’s main domain. The center address keeps working. |
| lwebfaq.items.1.q | هل تظهر أسماء الطلاب أو صورهم؟ | Do students’ names or photos show? |
| lwebfaq.items.1.a | لا تظهر أسماء الطلاب ولا القاعات ولا الأعداد، ولا تُنشر صورة طالب قبل تأكيد موافقة ولي الأمر، ولا صورة مدرس دون موافقته. | Students’ names, rooms and numbers never show; a student’s photo is never published before the guardian’s consent is confirmed, nor a teacher’s photo without their consent. |
| lwebfaq.items.2.q | هل للموقع رسوم إضافية؟ | Is there an extra fee for the website? |
| lwebfaq.items.2.a | لا، الموقع مشمول في الباقة. | No, the website is included in the plan. |
| lwebfaq.items.3.q | كم تكلفة ECMS Pro؟ | How much does ECMS Pro cost? |
| lwebfaq.items.3.a | باقتان بسعر ثابت لكل مركز شامل ضريبة القيمة المضافة: «الباقة الأساسية» لإدارة مركزك، و«باقة التعلّم» ومعها المقررات والاختبارات الإلكترونية، تدفعها شهريًا أو سنويًا عبر فوري. تجد الأسعار في صفحة [الأسعار](/pricing)، وتبدأ بتجربة مجانية لمدة 14 يومًا دون بيانات دفع. | Two plans at a flat price per center including VAT — the Basic plan to run your center, and the Learning plan with online courses and quizzes — paid monthly or yearly through Fawry. The prices are on the [pricing page](/pricing), and you start with a 14-day free trial with no payment details. |
| lwebcta.title | أنشئ موقع مركزك اليوم | Build your center’s website today |
| lwebcta.text | تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | A 14-day free trial with every feature, no payment details. |
| lwebcta.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| lwebcta.primary.href | `/signup` | |
| lwebcta.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| lwebcta.secondary.href | `#demo` | |
| lwebcta.whatsapp.label | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |
| lwebcta.whatsapp.href | `https://wa.me/201125353363` | |

## `/p/learning-video` — التعلّم الإلكتروني لطلاب مركزك / Online learning for your students

Phase 10 (2026-10-23): «التعلّم» in «باقة التعلّم». No mock screen shows «التعلّم», so the hero is `centered`; the real
screens (the showcase's, S6) follow the demo form like every landing page's, and the share image is
`og.landing.learning-video` (the student's protected lecture). Claims: the Learning plan's features, the approved P1 / P2 lines of `docs/design/copy/learning/claims.md`
(verbatim for protection, with help 23's approved limit as the recording answer), help 21, /pricing's FAQ. The numbers
(5 جيجابايت, 30 يومًا, 14 يومًا) are the seed's `LEARNING_COPY_FACTS` (shared data); no price (`/pricing`).

| Key | AR | EN |
|---|---|---|
| title | التعلّم الإلكتروني لطلاب مركزك | Online learning for your students |
| seo.title | مقررات واختبارات وفيديو محمي لطلاب مركزك | Courses, quizzes and protected video for students |
| seo.description | مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. في باقة التعلّم، جرّبها 14 يومًا مجانًا. | Courses, lessons and auto-graded quizzes in your center’s portal, and encrypted videos that do not play outside the student’s account. 14 days free. |
| llrnhero.eyebrow | باقة التعلّم | The Learning plan |
| llrnhero.title | مقررات واختبارات وفيديو محمي لطلاب مركزك | Courses, quizzes and protected video for your students |
| llrnhero.subtitle | مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو. كلها في «باقة التعلّم». | Online courses, lessons and quizzes your students study in the center’s portal, encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video. All in the Learning plan. |
| llrnhero.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| llrnhero.primary.href | `/signup` | |
| llrnhero.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| llrnhero.secondary.href | `#demo` | |
| llrnhero.badges.0.text | 14 يومًا مجانًا بكل المزايا | 14 days free, every feature |
| llrnhero.badges.1.text | دون بيانات دفع | No payment details |
| llrnhero.badges.2.text | بالعربية والإنجليزية | Arabic and English |
| llrnfacts.title | التعلّم الإلكتروني لطلاب مركزك | Online learning for your students |
| llrnfacts.facts.0.title | اختبارات بتصحيح تلقائي | Auto-graded quizzes |
| llrnfacts.facts.0.text | يُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس. | Quizzes are graded automatically, except essays, which the teacher grades. |
| llrnfacts.facts.1.title | جهاز واحد في الوقت نفسه | One device at a time |
| llrnfacts.facts.1.text | مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة. | One device at a time, and a limit on devices. |
| llrnfacts.facts.2.title | يدخل الطالب بنفسه | Students sign in themselves |
| llrnfacts.facts.2.text | برقم محموله أو بكوده ورقمه السري، ويتابع ولي الأمر تقدّمه ونتائجه. | With their own mobile number or their code and PIN; guardians follow their progress and results. |
| llrnfacts.facts.3.title | 5 جيجابايت لملفات التعلّم | 5 GB for learning files |
| llrnfacts.facts.3.text | ويمكن زيادتها بمساحة إضافية، ولا يُحذف شيء إذا امتلأت. | With extra storage when you need it; nothing is deleted if it fills up. |
| llrndemo.title | شاهد «التعلّم» على مركز تجريبي | See “Learning” on a sample center |
| llrndemo.text | احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك المقررات والاختبارات الإلكترونية على بيانات مركز تجريبي، ونساعدك على تجهيز مركزك. | Book a free 30-minute demo: we show you online courses and quizzes on a sample center, and help you set up your own. |
| llrndemo.submitLabel | إرسال الطلب | Send request |
| llrndemo.successText | سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض. | Our sales team will call {{phone}} to arrange your demo. |
| llrnshotsar.title | من داخل «التعلّم» | Inside “Learning” |
| llrnshotsar.items.0.title | مقرر بوحداته ودروسه | A course with its units and lessons |
| llrnshotsar.items.0.text | دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، ومحاضرات فيديو، وملفات PDF، واختبارات إلكترونية، في مقرر واحد لكل مادة. | Text lessons with math, physics and chemistry formulas, video lectures, PDF files and online quizzes, in one course per subject. |
| llrnshotsar.items.0.media | `feat.learning.course.desk.ar` | |
| llrnshotsar.items.1.title | فيديو محمي باسم الطالب | Protected video in the student’s name |
| llrnshotsar.items.1.text | فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو. | Encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video. |
| llrnshotsar.items.1.media | `clip.learn-player.poster.phone.ar` | |
| llrnshotsar.items.1.clip | `clip.learn-player.phone.ar` | |
| llrnshotsar.items.2.title | اختبارات بتصحيح تلقائي | Auto-graded quizzes |
| llrnshotsar.items.2.text | يحل الطالب الاختبار على هاتفه والوقت المتبقي أمامه، ويُصحَّح تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس. | The student takes the quiz on their phone with the time left in view, and it is graded automatically, except essays, which the teacher grades. |
| llrnshotsar.items.2.media | `feat.learning.quiz-take.phone.ar` | |
| llrnshotsar.items.3.title | مقررات الطالب في بوابة المركز | The student’s courses in your portal |
| llrnshotsar.items.3.text | يدخل الطالب برقم محموله أو بكوده ورقمه السري، فيجد مقرراته ونسبة تقدمه في كل مقرر. | The student signs in with their own mobile number or their code and PIN, and finds their courses and their progress in each. |
| llrnshotsar.items.3.media | `feat.learning.portal.phone.ar` | |
| llrnshotsen.title | من داخل «التعلّم» | Inside “Learning” |
| llrnshotsen.items.0.title | مقرر بوحداته ودروسه | A course with its units and lessons |
| llrnshotsen.items.0.text | دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، ومحاضرات فيديو، وملفات PDF، واختبارات إلكترونية، في مقرر واحد لكل مادة. | Text lessons with math, physics and chemistry formulas, video lectures, PDF files and online quizzes, in one course per subject. |
| llrnshotsen.items.0.media | `feat.learning.course.desk.en` | |
| llrnshotsen.items.1.title | فيديو محمي باسم الطالب | Protected video in the student’s name |
| llrnshotsen.items.1.text | فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو. | Encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video. |
| llrnshotsen.items.1.media | `feat.learning.player.phone.en` | |
| llrnshotsen.items.2.title | اختبارات بتصحيح تلقائي | Auto-graded quizzes |
| llrnshotsen.items.2.text | يحل الطالب الاختبار على هاتفه والوقت المتبقي أمامه، ويُصحَّح تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس. | The student takes the quiz on their phone with the time left in view, and it is graded automatically, except essays, which the teacher grades. |
| llrnshotsen.items.2.media | `feat.learning.quiz-take.phone.en` | |
| llrnshotsen.items.3.title | مقررات الطالب في بوابة المركز | The student’s courses in your portal |
| llrnshotsen.items.3.text | يدخل الطالب برقم محموله أو بكوده ورقمه السري، فيجد مقرراته ونسبة تقدمه في كل مقرر. | The student signs in with their own mobile number or their code and PIN, and finds their courses and their progress in each. |
| llrnshotsen.items.3.media | `feat.learning.portal.phone.en` | |
| llrnfaq.title | الأسئلة الشائعة | Frequently asked questions |
| llrnfaq.items.0.q | هل «التعلّم» مشمول في الباقتين؟ | Is “Learning” in both plans? |
| llrnfaq.items.0.a | لا. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية، ولا تشمله «الباقة الأساسية». وينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط. تجد الأسعار في صفحة [الأسعار](/pricing). | No. “Learning” is included in the Learning plan and in the free trial, not in the Basic plan. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only. The prices are on the [pricing page](/pricing). |
| llrnfaq.items.1.q | هل يستطيع الطالب تسجيل الفيديو؟ | Can a student record a video? |
| llrnfaq.items.1.a | لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. | Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder. |
| llrnfaq.items.2.q | ماذا يُحسب من مساحة ملفات التعلّم؟ | What counts toward the learning storage? |
| llrnfaq.items.2.a | ملفات «التعلّم» كلها: ملفات PDF والصور والرسوم في الدروس، والفيديوهات التي ترفعها بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ 30 يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى لأنها تبقى على تلك المنصات، ولا صور موقع المركز. وإذا امتلأت المساحة لا يُحذف شيء: تبقى الدروس كما هي، ويتوقف رفع ملفات جديدة حتى تزيد المساحة. | Every file of “Learning”: the PDFs, pictures and diagrams in your lessons, and the videos you upload once they are converted, in all their qualities. A video’s original file, kept for 30 days for reprocessing, does not count, nor do video lessons from YouTube and other platforms, because they stay on those platforms, nor your center website’s pictures. If the space fills up, nothing is deleted: your lessons stay as they are, and new uploads stop until you add space. |
| llrnfaq.items.3.q | كم تكلفة ECMS Pro؟ | How much does ECMS Pro cost? |
| llrnfaq.items.3.a | باقتان بسعر ثابت لكل مركز شامل ضريبة القيمة المضافة: «الباقة الأساسية» لإدارة مركزك، و«باقة التعلّم» ومعها المقررات والاختبارات الإلكترونية، تدفعها شهريًا أو سنويًا عبر فوري. تجد الأسعار في صفحة [الأسعار](/pricing)، وتبدأ بتجربة مجانية لمدة 14 يومًا دون بيانات دفع. | Two plans at a flat price per center including VAT — the Basic plan to run your center, and the Learning plan with online courses and quizzes — paid monthly or yearly through Fawry. The prices are on the [pricing page](/pricing), and you start with a 14-day free trial with no payment details. |
| llrncta.title | انشر أول مقرر لطلاب مركزك | Publish your first course for your students |
| llrncta.text | تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | A 14-day free trial with every feature, no payment details. |
| llrncta.primary.label | ابدأ تجربتك المجانية | Start your free trial |
| llrncta.primary.href | `/signup` | |
| llrncta.secondary.label | احجز عرضًا توضيحيًا | Book a demo |
| llrncta.secondary.href | `#demo` | |
| llrncta.whatsapp.label | أو تحدّث مع فريق المبيعات عبر واتساب. | Or talk to our sales team on WhatsApp. |
| llrncta.whatsapp.href | `https://wa.me/201125353363` | |
