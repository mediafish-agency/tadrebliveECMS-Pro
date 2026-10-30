# The audience pages (`/features/private-tutors`, `/features/teachers`, `/features/tutoring-centers`)

One indexable page per reader (owner, 2026-10-30: «مدرسين الدروس الخصوصية»، «المدرسين بشكل عام»، «سَناتر الدروس الخصوصية»). **The seed is the
source of truth** (`apps/api/src/cms/seed/pages/audiences.ts`, where each claim’s check against the code is listed); this file mirrors it
(printed from the seed). Primary terms: `seo-keywords.md` K51–K53; titles and descriptions: `seo.md`. The sections are `feature-rows` with
existing `feat.*` screenshots (no new media); the plans are bound to the plans’ rows, so no price is written here; each page also carries
the closing CTA band’s line «تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع.». One quoted colloquial mention per page, in `lint.py`’s ALLOW: «السَّنتر» in
the tutors’ first question, «السَّناتر» in the centers’ first section; nowhere else on these pages, and never in a title or an h1.

---

## Private tutors (`/features/private-tutors`)

| Key | AR | EN |
|---|---|---|
| name | مدرسو الدروس الخصوصية | Private tutors |
| seo title | برنامج لمدرسي الدروس الخصوصية ومجموعاتهم | Software for private tutors and their groups |
| seo description | للمدرس الذي يدير مجموعاته بنفسه: المواعيد والحصص، والحضور بكاميرا الهاتف دون قارئ، ومن دفع ومن لم يدفع، ورسائل واتساب من رقمك، والدرجات. جرّبه 14 يومًا. | For tutors running their own groups: schedules, attendance with your phone’s camera, who has paid, WhatsApp from your own number, and marks. Free for 14 days. |
| h1 | برنامج لمدرسي الدروس الخصوصية: مجموعاتك على هاتفك | Software for private tutors: your groups on your phone |
| lead | تدرّس مجموعاتك بنفسك، دون موظف استقبال ودون قارئ رموز؟ يجمع ECMS Pro مواعيدك وحضور طلابك ومن دفع ومن لم يدفع ورسائل أولياء الأمور في نظام واحد يعمل في متصفح هاتفك. | You teach your own groups, with no receptionist and no scanner? ECMS Pro keeps your schedule, your students’ attendance, who has paid and your messages to parents in one system that runs in your phone’s browser. |
| atutorgroups title | مجموعاتك وحصصك في مكان واحد | Your groups and sessions in one place |
| atutorgroups subtitle | تبدأ من جدولك الأسبوعي: ماذا تدرّس، ولمن، ومتى. | You start from your weekly timetable: what you teach, to whom and when. |
| atutorgroups.1 title | مجموعة لكل صف ومادة | A group for every grade and subject |
| atutorgroups.1 text | أنشئ المجموعة باسمها ومادتها وصفها ومواعيدها الأسبوعية وخطة الدفع. القاعة اختيارية، فلا يلزمك مقر تسجله في النظام، وتضيف نفسك مدرسًا باسمك مرة واحدة. | Create a group with its name, subject, grade, weekly schedule and payment plan. The room is optional, so you need no premises to record, and you add yourself as the teacher once. |
| atutorgroups.1 link → `/features/groups-schedules` | المجموعات والمواعيد | Groups and schedules |
| atutorgroups.2 title | الحصص تُنشأ من المواعيد | Sessions come from the schedule |
| atutorgroups.2 text | عند حفظ مجموعة نشطة لها مواعيد، تُنشأ حصصها للأيام القادمة: 28 يومًا إن لم تغيّر «توليد الحصص لمدة» في الإعدادات. وبعد هذه المدة اضغط «توليد الحصص» في صفحة المجموعة لتمدّها. | When you save an active group with a schedule, its sessions are created for the coming days: 28 unless you change “Generate sessions for” in the settings. After that, press “Generate sessions” on the group’s page to extend them. |
| atutorattend title | الحضور بهاتفك، دون قارئ رموز | Attendance on your phone, no scanner |
| atutorattend subtitle | بضغطة من كشف الحصة، أو بكاميرا الهاتف إن طبعت بطاقات لطلابك. | A tap on the session register, or your phone’s camera if you print cards for your students. |
| atutorattend.1 title | كشف الحصة في يدك | The register in your hand |
| atutorattend.1 text | افتح حصة اليوم من هاتفك: لكل طالب حاضر أو متأخر أو بعذر أو غائب بضغطة، ثم «الكل حاضر» أو «الباقون غائبون» لتنهي الكشف. لا يحتاج ذلك إلى بطاقات ولا إلى قارئ. | Open today’s session on your phone: present, late, excused or absent in one tap per student, then “All present” or “Rest absent” to finish the register. This needs no cards and no scanner. |
| atutorattend.1 link → `/features/attendance` | الحضور والحضور الذاتي | Attendance and self check-in |
| atutorattend.2 title | أو امسح البطاقة بالكاميرا | Or scan the card with the camera |
| atutorattend.2 text | افتح شاشة الاستقبال على هاتفك، واضغط «مسح بالكاميرا» ووجّهها إلى بطاقة الطالب، فتظهر بياناته، ثم اضغط «تسجيل الحضور». المسح بالكاميرا في شاشة الاستقبال وحدها، ويعمل على الرابط الآمن (https) في أحدث إصدار من Chrome أو Safari. وتطبع البطاقات على ورق A4. | Open the reception screen on your phone, press “Scan with camera” and point it at the student’s card; their details open, then press “Check in”. Camera scanning is on the reception screen only, over the secure link (https) in a current Chrome or Safari. Cards print on A4 paper. |
| atutorattend.2 link → `/features/reception` | شاشة الاستقبال والإيصالات | Reception screen and receipts |
| atutormoney title | من دفع ومن لم يدفع | Who has paid and who has not |
| atutormoney subtitle | بدل دفتر تراجعه آخر الشهر، ترى ما على كل طالب في أي وقت. | Instead of a notebook you check at the end of the month, you see what each student owes at any time. |
| atutormoney.1 title | المتأخرون أمامك | Overdue students in view |
| atutormoney.1 text | خطة دفع لكل مجموعة: بالشهر أو بالحصة أو الدورة كاملة أو بالتقسيط. يُضاف مستحق كل شهر في بدايته، وتعرض تصفية واحدة الطلاب المتأخرين في السداد ومقدار ما على كل منهم. | A payment plan for each group: monthly, per session, full course or installments. Each month’s fee is added at its start, and one filter lists the students behind on their fees and what each one owes. |
| atutormoney.1 link → `/features/payments` | المدفوعات والأقساط والاسترداد | Payments, installments and refunds |
| atutormoney.2 title | تحصيل بإيصال، والطابعة اختيارية | Collecting with a receipt, the printer optional |
| atutormoney.2 text | ابحث عن الطالب بكوده أو اسمه أو رقم محموله في شاشة الاستقبال، واكتب المبلغ، فيُسجَّل إيصال مرقّم. وإن لم تكن لديك طابعة، فأوقف «طباعة الإيصال تلقائيًا بعد التحصيل» من «إعدادات الجهاز»، واطبعه لاحقًا متى أردت. | Find the student by code, name or mobile number on the reception screen and enter the amount, and a numbered receipt is recorded. With no printer, turn off “Print the receipt right after collecting” in “Device settings” and print it later whenever you want. |
| atutorwhatsapp title | واتساب لأولياء الأمور من رقمك | WhatsApp to parents from your own number |
| atutorwhatsapp subtitle | الرسالة مكتوبة وجاهزة، وأنت من يرسلها. | The message is written and ready, and you send it. |
| atutorwhatsapp.1 title | ضغطة لكل ولي أمر | One tap per parent |
| atutorwhatsapp.1 text | تجد كل غائب ومعه رسالة جاهزة إلى ولي أمره، وكذلك رسائل المستحقات. اضغط «إرسال عبر واتساب»، فتُفتح المحادثة في واتساب على هاتفك والرسالة مكتوبة، فترسلها من رقمك دون أي إعداد. وتفتح كل ضغطة محادثة ولي أمر واحد. | Every absent student is listed with a ready message for their parent, and likewise the dues messages. Press “Send on WhatsApp” and the chat opens in WhatsApp on your phone with the message written, and you send it from your number with no setup. Each press opens one parent’s chat. |
| atutorwhatsapp.1 link → `/features/reminders` | رسائل الغياب والمستحقات | Absence and dues messages |
| atutorwhatsapp.2 title | إرسال مباشر، إن احتجت إليه | Direct sending, if you need it |
| atutorwhatsapp.2 text | لترسل الرسائل دون فتح واتساب وترى التسليم والقراءة، اربط رقمًا على واتساب للأعمال من حسابك لدى Meta. يتطلب ذلك رقمًا لا يعمل حاليًا على تطبيق واتساب، ووسيلة دفع لدى Meta التي تحاسبك على الرسائل، ولا يضيف ECMS Pro أي رسوم عليها. | To send without opening WhatsApp and see delivered and read, connect a number on WhatsApp Business through your own Meta account. It takes a number not running on the WhatsApp app and a payment method with Meta, which bills you for the messages; ECMS Pro adds no fee on them. |
| atutorwhatsapp.2 link → `/help/messages/whatsapp-business` | دليل ربط الرقم | The connection guide |
| atutormarks title | الدرجات والنتائج دون أوراق | Marks and results without paper |
| atutormarks subtitle | ما ترصده في الحصة يصل إلى ولي الأمر. | What you record in the session reaches the parent. |
| atutormarks.1 title | التسميع والواجب والاختبارات | Recitation, homework and exams |
| atutormarks.1 text | خانتا التسميع والواجب في كشف الحصة نفسه، بالدرجة العظمى التي تحددها، واختبارات ترصد درجاتها وتنشر نتائجها عند اعتمادها. | The recitation and homework boxes are on the session register itself, out of the maximum you set, and exams have their scores entered and their results published when you approve them. |
| atutormarks.1 link → `/features/marks` | الدرجات ونتائج واتساب | Marks and WhatsApp results |
| atutormarks.2 title | رابط نتائج لكل طالب | A results link for every student |
| atutormarks.2 text | صفحة خاصة تفتح دون تسجيل دخول: الحضور والتسميع والواجب والاختبارات المنشورة بالتقدير، ترسل رابطها إلى ولي الأمر عبر واتساب. | A private page that opens without signing in: attendance, recitation, homework and published exams with their ratings, whose link you send to the parent on WhatsApp. |
| atutorstart title | تبدأ وحدك، خطوة بخطوة | You start on your own, step by step |
| atutorstart subtitle | لا تحتاج إلى من يجهّز لك النظام، ولا إلى تطبيق تنزّله. | You need nobody to set it up for you, and no app to download. |
| atutorstart.1 title | سبع خطوات تتابع تقدمك فيها | Seven steps that track your progress |
| atutorstart.1 text | عند أول دخول تعرّفك جولة ترحيبية بالنظام، ثم تظهر قائمة «ابدأ مركزك خطوة بخطوة»: الشعار، وأول مدرس وهو أنت، ومجموعة وحصصها، وطلابك، وبطاقاتهم، وحضور أول حصة، وأول دفعة. وبجوار كل خطوة «أرني كيف». | At your first sign-in a welcome tour shows you around, then the “Set up your center step by step” list appears: the logo, the first teacher, which is you, a group and its sessions, your students, their cards, the first attendance and the first payment. Beside each step is “Show me how”. |
| atutorstart.1 link → `/help/getting-started/create-your-center` | إنشاء حسابك وخطواتك الأولى | Creating your account, first steps |
| atutorstart.2 title | طلابك في ملف إكسل؟ | Your students in an Excel file? |
| atutorstart.2 text | انقلهم بربط أعمدة الملف ومراجعة البيانات قبل الحفظ، بدل كتابتهم من جديد. | Bring them over by matching the file’s columns and reviewing the data before saving, instead of typing them again. |
| atutorstart.2 link → `/features/import-export` | الاستيراد والتصدير | Import and export |
| atutorplans title | كم يكلفك؟ | What does it cost you? |
| atutorplans subtitle | سعر ثابت للحساب كله، مهما كان عدد طلابك. تكفيك «الباقة الأساسية» لإدارة مجموعاتك، وتضيف «باقة التعلّم» إليها المقررات والاختبارات الإلكترونية. | One flat price for the whole account, however many students you have. The Basic plan is enough to run your groups; the Learning plan adds online courses and quizzes. |
| atutorplans note | الأسعار شاملة ضريبة القيمة المضافة 14% | Prices include 14% VAT |
| atutorfaq title | الأسئلة الشائعة | Frequently asked questions |
| q1 | أعمل وحدي وليس لدي مركز، فهل يصلح لي؟ | I work alone and have no center. Is it for me? |
| a1 | نعم. لا يشترط النظام موظفين ولا مقرًا ولا ما يسمّيه كثيرون «السنتر»: تنشئ حسابك برقم محمولك، فتكون مالك الحساب وتملك كل الصلاحيات. ويسمّي النظام حسابك «مركزًا»، فاكتب في «اسم المركز» اسمك أو الاسم الذي يعرفك به طلابك. | Yes. The system asks for no staff and no premises: you create your account with your mobile number, so you are the account’s owner, with every permission. The system calls your account a “center”, so under “Center name” write your own name or the name your students know you by. |
| q2 | هل أحتاج إلى قارئ رموز أو طابعة؟ | Do I need a scanner or a printer? |
| a2 | لا. تسجّل الحضور من كشف الحصة بضغطة، أو تمسح البطاقة بكاميرا الهاتف في شاشة الاستقبال، ويُسجَّل الإيصال برقمه دون طباعة. وتحتاج إلى طابعة عادية فقط إن أردت طباعة بطاقات الطلاب أو الإيصالات. | No. You take attendance on the session register with a tap, or scan the card with your phone’s camera on the reception screen, and a receipt is recorded with its number without printing. You need an ordinary printer only if you want to print student cards or receipts. |
| q3 | هل يعمل كله من الهاتف؟ وهل أنزّل تطبيقًا؟ | Does it all work on a phone? Do I download an app? |
| a3 | يعمل النظام في متصفح الهاتف، فلا يوجد تطبيق تنزّله. كشف الحضور ورسائل واتساب وشاشة الاستقبال بما فيها التحصيل تعمل على الهاتف، أما استيراد ملف إكسل وطباعة البطاقات فأيسر على الكمبيوتر. | The system runs in the phone’s browser, so there is no app to download. The attendance register, WhatsApp messages and the reception screen, collecting included, work on a phone; importing an Excel file and printing cards are easier on a computer. |
| q4 | هل تخرج رسائل واتساب من رقمي؟ | Do WhatsApp messages come from my number? |
| a4 | نعم. بضغطة «إرسال عبر واتساب» تُفتح المحادثة على هاتفك وتخرج الرسالة من رقم واتساب الذي تستخدمه، لولي أمر واحد في كل مرة. وللإرسال المباشر دون فتح واتساب، اربط رقمًا على واتساب للأعمال من حسابك لدى Meta، ولا يمكن أن يعمل هذا الرقم على التطبيق في الوقت نفسه. | Yes. “Send on WhatsApp” opens the chat on your phone and the message leaves from the WhatsApp number you use, one parent at a time. To send directly without opening WhatsApp, connect a number on WhatsApp Business through your own Meta account; that number cannot run on the app at the same time. |
| q5 | كم يكلفني وأنا مدرس واحد؟ | What does it cost me as a single tutor? |
| a5 | لا يوجد سعر أقل للمدرس الواحد: تدفع سعر الباقة نفسه الذي يدفعه مركز أكبر، دون رسوم على عدد الطلاب. تجد سعر الباقتين أعلى هذه الأسئلة وفي [صفحة الأسعار](/pricing). وتبدأ بتجربة مجانية 14 يومًا على «باقة التعلّم» دون بيانات دفع، وعند الدفع تختار «الباقة الأساسية» إن لم تحتج إلى التعلّم. | There is no lower price for a single tutor: you pay the same plan price as a bigger center, with no per-student fees. Both plans’ prices are above these questions and on the [pricing page](/pricing). You start with a 14-day free trial on the Learning plan with no payment details, and when you pay you choose the Basic plan if you do not need Learning. |
| atutorguides title | اقرأ أيضًا | Read next |
| atutorguides.1 title | تنظيم مجموعات الدروس الخصوصية | Organizing tutoring groups |
| atutorguides.1 text | المواعيد والسعة والحصص التعويضية. | Schedules, capacity and make-up sessions. |
| atutorguides.1 link → `/blog/organizing-tutoring-groups` | تنظيم مجموعات الدروس الخصوصية | Organizing tutoring groups |
| atutorguides.2 title | متابعة مستحقات الطلاب | Tracking student fees |
| atutorguides.2 text | كيف تتابع المتأخرات وتذكّر أولياء الأمور. | How to follow arrears and remind parents. |
| atutorguides.2 link → `/blog/student-dues-and-arrears` | متابعة مستحقات الطلاب | Tracking student fees |
| atutorguides.3 title | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents |
| atutorguides.3 text | من أين تُرسل الرسائل وكيف تعدّل نصوصها. | Where messages are sent from and how to edit them. |
| atutorguides.3 link → `/help/messages/whatsapp-messages` | رسائل واتساب لأولياء الأمور | WhatsApp messages to parents |
| atutorguides.4 title | لديك مدرسون وموظفون؟ | Do you have teachers and staff? |
| atutorguides.4 text | إذا كبرت مجموعاتك، فهذه الصفحة لك. | If your groups have grown, this page is for you. |
| atutorguides.4 link → `/features/tutoring-centers` | لديك مدرسون وموظفون؟ | Do you have teachers and staff? |
| cta | جرّب ECMS Pro مع مجموعاتك | Try ECMS Pro with your groups |

---

## Teachers (`/features/teachers`)

| Key | AR | EN |
|---|---|---|
| name | المدرسون | Teachers |
| seo title | برنامج للمدرسين: الطلاب والدرجات وأولياء الأمور | Software for teachers: students, marks, parents |
| seo description | نظّم طلابك ودرجاتهم، وأرسل لكل طالب رابط نتائجه، وتواصل مع أولياء الأمور عبر واتساب. وفي باقة التعلّم مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي. | Organize your students and marks, send each a results link and message parents on WhatsApp. The Learning plan adds online courses and auto-graded quizzes. |
| h1 | برنامج للمدرسين: نظّم طلابك ودرجاتهم | Software for teachers: organize your students and marks |
| lead | طلابك في أكثر من مجموعة، ودرجاتهم في أوراق متفرقة، وأولياء أمورهم يسألون عنهم؟ ينظّم ECMS Pro ذلك كله لك أنت، وفي «باقة التعلّم» يمدّ دروسك خارج القاعة. | Your students are in several groups, their marks on loose sheets, and their parents keep asking? ECMS Pro organizes all of that for you, and the Learning plan takes your lessons beyond the room. |
| ateacherstudents title | كل طالب في صفحة واحدة | Every student on one page |
| ateacherstudents subtitle | تعرف عنه ما تحتاج إليه دون أن تبحث في الأوراق. | You know what you need about them without going through papers. |
| ateacherstudents.1 title | صفحة لكل طالب | A page for every student |
| ateacherstudents.1 text | بياناته وولي أمره ومجموعاته وحضوره ودرجاته في مكان واحد، على الكمبيوتر أو الهاتف. | Their details, guardian, groups, attendance and marks in one place, on a computer or a phone. |
| ateacherstudents.1 link → `/features/students` | الطلاب | Students |
| ateacherstudents.2 title | قائمة تصفّيها وتصدّرها | A list you filter and export |
| ateacherstudents.2 text | ابحث بالاسم أو الكود أو رقم المحمول، وصفِّ القائمة وصدّرها إلى إكسل. وإن كان طلابك في ملف إكسل، فانقلهم منه بدل كتابتهم من جديد. | Search by name, code or mobile number, then filter the list and export it to Excel. If your students are in an Excel file, bring them over from it instead of typing them again. |
| ateacherstudents.2 link → `/features/import-export` | الاستيراد والتصدير | Import and export |
| ateachermarks title | الدرجات في مكانها | Marks where they belong |
| ateachermarks subtitle | ترصدها مرة واحدة، فتُحسب وتظهر حيث تحتاج إليها. | You enter them once, and they are worked out and shown where you need them. |
| ateachermarks.1 title | التسميع والواجب في الكشف | Recitation and homework on the register |
| ateachermarks.1 text | خانتا التسميع والواجب لكل طالب حاضر في كشف الحصة، بالدرجة العظمى التي تحددها. | The recitation and homework boxes for every student present on the session register, out of the maximum you set. |
| ateachermarks.1 link → `/features/marks` | الدرجات ونتائج واتساب | Marks and WhatsApp results |
| ateachermarks.2 title | اختبارات تنشر نتائجها متى قررت | Exams you publish when you decide |
| ateachermarks.2 text | أنشئ الاختبار بتاريخه ودرجته العظمى، وارصد الدرجات، ثم انشر النتائج عند اعتمادها. ويظهر التقدير من ممتاز إلى ضعيف. | Create the exam with its date and maximum, enter the scores, then publish the results when you approve them. The rating, from excellent to weak, shows beside them. |
| ateachermarks.2 link → `/help/marks/marks-exams-results` | دليل الدرجات والاختبارات | The marks and exams guide |
| ateacherresults title | رابط نتائج لكل طالب | A results link for every student |
| ateacherresults subtitle | بدل أن تجيب كل ولي أمر على حدة. | Instead of answering each parent on their own. |
| ateacherresults.1 title | يفتح دون تسجيل دخول | It opens without signing in |
| ateacherresults.1 text | صفحة خاصة لكل طالب: الحضور والتسميع والواجب والاختبارات المنشورة بالتقدير. ترسل رابطها عبر واتساب أو تطبعه. | A private page for each student: attendance, recitation, homework and published exams with their ratings. You send its link on WhatsApp or print it. |
| ateacherparents title | أولياء الأمور يعرفون قبل أن يسألوا | Parents know before they ask |
| ateacherparents subtitle | رسائل جاهزة، وبوابة يتابع منها ولي الأمر إن فعّلتها. | Ready messages, and a portal for parents if you turn it on. |
| ateacherparents.1 title | رسائل واتساب جاهزة | Ready WhatsApp messages |
| ateacherparents.1 text | رسالة غياب لكل غائب، ورسائل الدرجات لمجموعاتك، تُفتح في واتساب والرسالة مكتوبة، وتُرسل من رقمك. وتعدّل نصوصها بنفسك. | An absence message for each absent student and marks messages for your groups open in WhatsApp already written, and leave from your number. You edit their text yourself. |
| ateacherparents.1 link → `/features/reminders` | رسائل الغياب والمستحقات | Absence and dues messages |
| ateacherparents.2 title | بوابة الطلاب وأولياء الأمور | The student and guardian portal |
| ateacherparents.2 text | إن فعّلتها، يدخل ولي الأمر برقم محموله ورمز تحقق يصله، فيرى الحضور والدرجات والنتائج المنشورة والمواعيد. | If you turn it on, the parent signs in with their mobile number and a verification code they receive, and sees attendance, marks, published results and the schedule. |
| ateacherparents.2 link → `/features/portal` | بوابة الطلاب وأولياء الأمور | The student and guardian portal |
| ateacherlearn title | علّم خارج القاعة في «باقة التعلّم» | Teach beyond the room with the Learning plan |
| ateacherlearn subtitle | «التعلّم» جزء من «باقة التعلّم» وحدها، وتجرّبه في التجربة المجانية. | “Learning” is part of the Learning plan only, and you can try it in the free trial. |
| ateacherlearn.1 title | مقررات ودروس في بوابة طلابك | Courses and lessons in your students’ portal |
| ateacherlearn.1 text | مقررات ودروس واختبارات إلكترونية في بوابة المركز، ودروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية. وتحدد من يدرس كل مقرر: كل الطلاب، أو مجموعة، أو صف دراسي، أو من دفع الشهر. | Courses, lessons and online quizzes in your center’s portal, and text lessons with math, physics and chemistry formulas. You choose who studies each course: every student, a group, a grade, or those who paid the month. |
| ateacherlearn.1 link → `/features/learning` | التعلّم الإلكتروني | Online learning |
| ateacherlearn.2 title | اختبارات تُصحَّح وحدها | Quizzes that grade themselves |
| ateacherlearn.2 text | بنك أسئلة واختبارات إلكترونية بتصحيح تلقائي، ويدخل الطالب برقم محموله أو بكود الطالب ورقمه السري، ويتابع ولي الأمر تقدّم أبنائه ونتائجهم. | A question bank and automatically graded online quizzes. Students sign in with their mobile number or with their student code and PIN, and guardians follow their children’s progress and results. |
| ateacherlearn.2 link → `/blog/online-learning-platform-for-teachers` | هل تفكر في منصة خاصة بك؟ | Thinking of your own platform? |
| ateacherplans title | باقتان بسعر ثابت | Two plans at a flat price |
| ateacherplans subtitle | كل ما في هذه الصفحة في «الباقة الأساسية» عدا «التعلّم»، فهو في «باقة التعلّم». ولا توجد رسوم على عدد الطلاب. | Everything on this page is in the Basic plan except “Learning”, which is in the Learning plan. There are no per-student fees. |
| ateacherplans note | الأسعار شاملة ضريبة القيمة المضافة 14% | Prices include 14% VAT |
| ateacherfaq title | الأسئلة الشائعة | Frequently asked questions |
| q1 | أعمل مدرسًا في جهة أخرى، فهل يمكنني فتح حساب لطلابي؟ | I teach somewhere else. Can I open an account for my students? |
| a1 | نعم. تنشئ حسابًا برقم محمولك، فتكون مالكه، ولا يرتبط بأنظمة الجهة التي تعمل فيها. ويسمّي النظام الحساب «مركزًا»، فاكتب في «اسم المركز» اسمك. | Yes. You create an account with your mobile number and own it, and it is not linked to the systems of where you work. The system calls the account a “center”, so write your name under “Center name”. |
| q2 | يستخدم المركز الذي أدرّس فيه ECMS Pro، فماذا أرى؟ | The center where I teach uses ECMS Pro. What do I see? |
| a2 | يضيفك مالك المركز أو مديره مستخدمًا بدور «المدرس»، فترى مجموعاتك وحصصك ودرجات طلابك، ولا تظهر لك المستحقات ولا المدفوعات. | The center’s owner or administrator adds you as a user with the “Teacher” role: you see your own groups, sessions and your students’ marks, and dues and payments stay hidden from you. |
| q3 | هل المقررات والاختبارات الإلكترونية في كل الباقات؟ | Are online courses and quizzes in every plan? |
| a3 | لا. «التعلّم» في «باقة التعلّم» وحدها. وتبدأ التجربة المجانية عليها 14 يومًا، فتجرّبه دون بيانات دفع، وعند الدفع تختار الباقة التي تناسبك. أما التسميع والواجب والاختبارات التي ترصد درجاتها ورابط النتائج ففي الباقتين. | No. “Learning” is in the Learning plan only. The 14-day free trial runs on it, so you can try it with no payment details, and when you pay you choose the plan that suits you. Recitation, homework, exams whose marks you enter and the results link are in both plans. |
| q4 | هل يحمي ECMS Pro فيديوهات دروسي؟ | Does ECMS Pro protect my lesson videos? |
| a4 | في «باقة التعلّم»، للفيديوهات التي ترفعها: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو. لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. أما دروس YouTube والمنصات الأخرى فتبقى على تلك المنصات، ويمكن مشاركة الفيديو غير المدرج برابطه هناك؛ فلا تضع فيها محتوى تريد قصره على طلابك. | In the Learning plan, for the videos you upload: encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video. Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder. Lessons from YouTube and other platforms stay on those platforms, and an unlisted video can be shared by its link there: do not put content there that must stay with your students. |
| q5 | كم يكلفني؟ | What does it cost me? |
| a5 | سعر كل باقة ثابت للحساب، دون رسوم على عدد الطلاب، ولا يوجد سعر أقل للمدرس الواحد. تجد سعر الباقتين أعلى هذه الأسئلة وفي [صفحة الأسعار](/pricing). | Each plan has a flat price per account, with no per-student fees and no lower price for a single teacher. Both plans’ prices are above these questions and on the [pricing page](/pricing). |
| ateacherguides title | اقرأ أيضًا | Read next |
| ateacherguides.1 title | رابط نتائج الطالب لولي الأمر | A results link for parents |
| ateacherguides.1 text | كيف يعمل الرابط، وكيف ترسله. | How the link works and how to send it. |
| ateacherguides.1 link → `/blog/results-link-for-parents` | رابط نتائج الطالب لولي الأمر | A results link for parents |
| ateacherguides.2 title | منصة تعليمية خاصة بالمدرس | A learning platform of your own |
| ateacherguides.2 text | ماذا تحتاج قبل أن تبدأ، وحدود حماية الفيديو. | What you need first, and the real limits of video protection. |
| ateacherguides.2 link → `/blog/online-learning-platform-for-teachers` | منصة تعليمية خاصة بالمدرس | A learning platform of your own |
| ateacherguides.3 title | دليل «التعلّم» في باقة التعلّم | The “Learning” guide, in the Learning plan |
| ateacherguides.3 text | المقررات والاختبارات خطوة بخطوة. | Courses and quizzes, step by step. |
| ateacherguides.3 link → `/help/learning/learning` | دليل «التعلّم» في باقة التعلّم | The “Learning” guide, in the Learning plan |
| ateacherguides.4 title | تدير مجموعاتك الخاصة؟ | Running your own groups? |
| ateacherguides.4 text | صفحة مدرسي الدروس الخصوصية. | The page for private tutors. |
| ateacherguides.4 link → `/features/private-tutors` | تدير مجموعاتك الخاصة؟ | Running your own groups? |
| cta | جرّب ECMS Pro مع طلابك | Try ECMS Pro with your students |

---

## Tutoring centers (`/features/tutoring-centers`)

| Key | AR | EN |
|---|---|---|
| name | مراكز الدروس الخصوصية | Tutoring centers |
| seo title | برنامج إدارة مراكز الدروس الخصوصية | Tutoring center management software |
| seo description | لمالك مركز فيه عدة مدرسين: شاشة استقبال وإيصالات، وأدوار تحدد من يرى المال، وحسابات بقيود تلقائية، وكتب ومذكرات، وموقع وبوابة لأولياء الأمور. جرّبه 14 يومًا. | For owners with several teachers: a front desk screen and receipts, roles that decide who sees money, automatic accounts, books, a website and a parent portal. |
| h1 | برنامج إدارة مراكز الدروس الخصوصية | Tutoring center management software |
| lead | عدة مدرسين، وموظف استقبال يحصّل طوال اليوم، ومحاسب ينتظر أرقامًا صحيحة؟ يعطي ECMS Pro كلًّا منهم شاشته وصلاحياته، وترى أنت مركزك كله في نظرة واحدة. | Several teachers, a receptionist collecting all day and an accountant waiting for correct figures? ECMS Pro gives each of them their own screen and permissions, and you see your whole center at a glance. |
| acenterdesk title | شاشة الاستقبال والإيصالات | The reception screen and receipts |
| acenterdesk subtitle | يبدأ يوم مركز الدروس الخصوصية، أو ما يسمّيه كثيرون «السناتر»، عند الاستقبال. | A tutoring center’s day starts at the front desk. |
| acenterdesk.1 title | بطاقة الطالب بعد المسح | The student’s card after a scan |
| acenterdesk.1 text | يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد وحصص اليوم، ويحصّل ويسجّل الحضور والدرجات من الشاشة نفسها. | Staff scan the card: what is due now, overdue amounts, credit and today’s sessions show, and they collect and record attendance and marks on the same screen. |
| acenterdesk.1 link → `/features/reception` | شاشة الاستقبال والإيصالات | Reception screen and receipts |
| acenterdesk.2 title | إيصال مرقّم لكل دفعة | A numbered receipt for every payment |
| acenterdesk.2 text | على طابعة حرارية 80 مم أو 58 مم أو على ورق A5، برمز QR يفتح نسخة الإيصال على هاتف ولي الأمر. | On an 80 mm or 58 mm thermal printer or on A5 paper, with a QR code that opens a copy on the parent’s phone. |
| acenterdesk.3 title | ملخص اليوم لكل موظف | Today’s summary for each staff member |
| acenterdesk.3 text | ما حصّله كل موظف اليوم بطرق الدفع، والمسترد والصافي وأرقام الإيصالات، يطبعه عند الإغلاق. | What each staff member collected today by payment method, with refunds, the net and the receipt numbers, printed at closing. |
| acenterdesk.3 link → `/help/reception/set-up-reception-screen` | دليل تجهيز شاشة الاستقبال | The reception setup guide |
| acenterroles title | من يرى المال في مركزك؟ | Who sees the money at your center? |
| acenterroles subtitle | أنت من يحدد، ولكل مستخدم حسابه. | You decide, and every user has their own account. |
| acenterroles.1 title | ستة أدوار تعدّل صلاحياتها | Six roles whose permissions you edit |
| acenterroles.1 text | المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد. في الأدوار الافتراضية يحصّل السكرتير ولا يسترد، ويتولى المحاسب الاسترداد والتقارير المالية، ولا يصل المساعد إلى المبالغ. | Owner, administrator, secretary, accountant, teacher and assistant. In the default roles the secretary collects but does not refund, the accountant handles refunds and financial reports, and the assistant has no access to amounts. |
| acenterroles.1 link → `/features/roles` | الأدوار والصلاحيات | Roles and permissions |
| acenterroles.2 title | المدرس يرى مجموعاته فقط | A teacher sees their own groups only |
| acenterroles.2 text | حصصه وطلابه ودرجاتهم، بقائمة جانبية مختصرة، ولا يظهر له أي مبلغ مهما كانت صلاحيات دوره. | Their sessions, students and marks, with a short side menu and no amounts, whatever their role grants. |
| acenteraccounts title | «الحسابات»: قيود تُسجَّل وحدها | “Accounting”: entries that post themselves |
| acenteraccounts subtitle | يجد محاسبك القيود مسجلة من كل عملية، بدل دفتر يجمعه آخر الشهر. | Your accountant finds the entries posted from every operation, instead of a notebook added up at the end of the month. |
| acenteraccounts.1 title | وردية الصندوق في الاستقبال | Cash shifts at the front desk |
| acenteraccounts.1 text | يفتح الموظف ورديته برصيد البداية ويغلقها بعدّ النقدية، فيحسب النظام المتوقع ويسجل الزيادة أو العجز. وتُسجَّل المصروفات بحد يومي لكل كاشير، وتعتمد ما يتجاوزه. | Staff open their shift with a starting balance and close it by counting the cash; the system works out what is expected and records any excess or shortage. Expenses are recorded with a daily limit per cashier, and you approve what goes beyond it. |
| acenteraccounts.1 link → `/help/accounting/cash-shifts` | وردية الصندوق | Cash shifts |
| acenteraccounts.2 title | قيود تلقائية وتقارير جاهزة | Automatic entries and ready reports |
| acenteraccounts.2 text | كل تحصيل واسترداد ومصروف يُسجَّل قيدًا مزدوجًا تلقائيًا، ومعها قائمة الدخل وميزان المراجعة والميزانية. | Every payment, refund and expense posts a double entry automatically, with the income statement, the trial balance and the balance sheet ready. |
| acenteraccounts.2 link → `/features/accounting` | الحسابات | Accounting |
| acentertoday title | مركزك كله في نظرة واحدة | Your whole center at a glance |
| acentertoday subtitle | دون أن تسأل أحدًا. | Without asking anyone. |
| acentertoday.1 title | الصفحة الرئيسية لمالك المركز | The owner’s home page |
| acentertoday.1 text | الطلاب المستمرون وحصص اليوم ونسبة الحضور والمحصَّل والمتأخرات، وأكثر الطلاب تأخرًا في السداد. | Active students, today’s sessions, the attendance rate, collections and overdue amounts, and the students most behind on fees. |
| acentertoday.1 link → `/features/dashboard` | لوحة المتابعة | Dashboard |
| acentertoday.2 title | المدرسون والمجموعات والقاعات | Teachers, groups and rooms |
| acentertoday.2 text | لكل مجموعة مدرسها ومادتها وصفها وقاعتها ومواعيدها وسعتها، وقائمة انتظار عند اكتمالها. | Each group has its teacher, subject, grade, room, schedule and capacity, with a waitlist once it is full. |
| acentertoday.2 link → `/features/groups-schedules` | المجموعات والمواعيد | Groups and schedules |
| acenterbooks title | الكتب والمذكرات من الاستقبال | Books and handouts at the front desk |
| acenterbooks subtitle | بيع وتسليم ومخزون في الشاشة نفسها. | Sales, hand-overs and stock on the same screen. |
| acenterbooks.1 title | بيع ونسخ مجانية | Sales and free copies |
| acenterbooks.1 text | أصناف برموزها الشريطية، واستلام البضاعة والجرد، والبيع أو تسليم النسخ المجانية لطلاب مجموعاتك من شاشة الاستقبال. | Items with barcodes, receiving goods and stock counts, and selling or handing free copies to your groups’ students at the reception. |
| acenterbooks.1 link → `/features/books` | الكتب والمذكرات | Books and handouts |
| acenteronline title | موقع لمركزك وبوابة لأولياء الأمور | A website for your center and a portal for parents |
| acenteronline subtitle | يجدك أولياء الأمور، ويتابعون أبناءهم دون مكالمة. | Parents find you, and follow their children without a call. |
| acenteronline.1 title | موقع من بيانات النظام | A website from your system’s data |
| acenteronline.1 text | المجموعات ومواعيدها والمدرسون ونموذج يصلك طلب التحاق، بأربعة تصاميم، وبرابط مركزك أو نطاقك الخاص. | Courses, schedules, teachers and a form that reaches you as an inquiry, in four designs, on your center’s address or your own domain. |
| acenteronline.1 link → `/features/center-website` | موقع المركز | Center website |
| acenteronline.2 title | بوابة الطلاب وأولياء الأمور | The student and guardian portal |
| acenteronline.2 text | إن فعّلتها، يدخل ولي الأمر برقم محموله ورمز تحقق يصله، فيرى الحضور والدرجات والنتائج المنشورة والمواعيد، والمستحقات والإيصالات إن أردت. | If you turn it on, the parent signs in with their mobile number and a verification code they receive, and sees attendance, marks, published results and the schedule, and dues and receipts if you choose. |
| acenteronline.2 link → `/features/portal` | بوابة الطلاب وأولياء الأمور | The student and guardian portal |
| acenterplans title | سعر ثابت لكل مركز | A flat price per center |
| acenterplans subtitle | لا يتغير السعر بعدد الطلاب. وكل ما في هذه الصفحة في الباقتين، وتضيف «باقة التعلّم» إليها المقررات والاختبارات الإلكترونية. | The price does not change with the number of students. Everything on this page is in both plans; the Learning plan adds online courses and quizzes. |
| acenterplans note | الأسعار شاملة ضريبة القيمة المضافة 14% | Prices include 14% VAT |
| acenterfaq title | الأسئلة الشائعة | Frequently asked questions |
| q1 | ما الأجهزة التي يحتاجها الاستقبال؟ | What hardware does the front desk need? |
| a1 | كمبيوتر، وطابعة إيصالات حرارية 80 مم أو 58 مم أو طابعة عادية بورق A5، وقارئ رموز USB. وبدل القارئ يمكن المسح بكاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول، على الرابط الآمن في أحدث إصدار من Chrome أو Safari، ويبقى القارئ أسرع في الزحام. | A computer, an 80 mm or 58 mm thermal receipt printer or an ordinary printer with A5 paper, and a USB scanner. Instead of the scanner you can scan with the camera of a phone, tablet or laptop, over the secure link in a current Chrome or Safari; a scanner stays faster at busy times. |
| q2 | هل يرى المدرسون حسابات المركز؟ | Do teachers see the center’s accounts? |
| a2 | لا. يرى المدرس مجموعاته وحصصه ودرجات طلابه فقط، ولا تظهر له المستحقات ولا المدفوعات ولا «الحسابات»، مهما كانت صلاحيات دوره. | No. A teacher sees their own groups, sessions and students’ marks only; dues, payments and “Accounting” stay hidden from them, whatever their role grants. |
| q3 | هل يحسب النظام نسبة المدرس أو مرتبه؟ | Does the system work out a teacher’s share or salary? |
| a3 | لا. يمكنك تسجيل نوع النسبة وقيمتها في صفحة المدرس للرجوع إليهما، لكن النظام لا يحسب منهما مبالغ، ولا يصرف مستحقات المدرسين، ولا يدير المرتبات. | No. You can record the share type and value on the teacher’s page for reference, but the system calculates no amounts from them, does not settle teachers’ dues and does not run payroll. |
| q4 | هل يدعم أكثر من فرع؟ | Does it support more than one branch? |
| a4 | لكل مركز حساب مستقل برابطه وقاعدة بياناته، ولا يجمع الحساب الواحد عدة فروع. فإذا كان لديك أكثر من فرع، [فتواصل معنا](/contact) لنبحث ما يناسبك. | Each center has its own account, with its own address and database, and one account does not combine several branches. If you have more than one branch, [contact us](/contact) to see what suits you. |
| q5 | هل يتغير السعر بعدد الطلاب أو المستخدمين؟ | Does the price change with students or users? |
| a5 | لا. سعر كل باقة ثابت لكل مركز، مهما كان عدد طلابه ومستخدميه، وتجد السعر أعلى هذه الأسئلة وفي [صفحة الأسعار](/pricing). | No. Each plan has a flat price per center, whatever its number of students and users; the price is above these questions and on the [pricing page](/pricing). |
| acenterguides title | اقرأ أيضًا | Read next |
| acenterguides.1 title | دليل إدارة مركز الدروس الخصوصية | How to run a private tutoring center |
| acenterguides.1 text | من أول مجموعة إلى آخر الشهر. | From the first group to the end of the month. |
| acenterguides.1 link → `/blog/private-tutoring-center-guide` | دليل إدارة مركز الدروس الخصوصية | How to run a private tutoring center |
| acenterguides.2 title | إدارة فريق المركز | Running the center’s team |
| acenterguides.2 text | من يفعل ماذا، ومن يرى ماذا. | Who does what, and who sees what. |
| acenterguides.2 link → `/blog/running-the-center-team` | إدارة فريق المركز | Running the center’s team |
| acenterguides.3 title | حسابات المركز التعليمي | A center’s accounts |
| acenterguides.3 text | القيود والوردية والتقارير. | Entries, shifts and reports. |
| acenterguides.3 link → `/blog/accounting-for-education-centers` | حسابات المركز التعليمي | A center’s accounts |
| acenterguides.4 title | تعمل وحدك؟ | Working on your own? |
| acenterguides.4 text | صفحة مدرسي الدروس الخصوصية. | The page for private tutors. |
| acenterguides.4 link → `/features/private-tutors` | تعمل وحدك؟ | Working on your own? |
| cta | جرّب ECMS Pro في مركزك | Try ECMS Pro at your center |
