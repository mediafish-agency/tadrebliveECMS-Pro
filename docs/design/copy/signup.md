# Signup wizard (`/signup`, platform host only)

`docs/SAAS-DESIGN.md` §5.4. Taiga UI styled like the site. The plan and period come from the pricing CTA
(`?plan=&period=`) and show as a summary card. **Editable** in `cms_globals.signup_texts` (`SignupTextsGlobal`,
seeded by `apps/api/src/cms/seed/globals.ts`): the headline, the consent labels (linked to the legal versions) and the
success texts (marked ✎ below, with their field). Everything else is i18n (`public/i18n/signup/*.json`, W3) and ships
with releases. The two consent boxes are separate (`signups.consents` records terms and privacy apart);
`{{terms}}` / `{{privacy}}` are the links «الشروط والأحكام» / «سياسة الخصوصية». The seed publishes the **instant**
subhead (production signs up in instant mode since 2026-10-15; Phase 6) and keeps both success texts (`successText`
instant, `assistedSuccessText` assisted).

Rules carried by the copy: one trial per verified phone; the code is sent by SMS first with WhatsApp as fallback, and
resends go by WhatsApp; the slug is reserved for 30 minutes; the password has at least 8 characters; the slug matches
`^[a-z][a-z0-9-]{2,30}$`.

## Page chrome

| Key | AR | EN |
|---|---|---|
| title (tab) | إنشاء حساب — ECMS Pro | Create your account — ECMS Pro |
| headline ✎ (`headline`) | ابدأ تجربتك المجانية لمدة 14 يومًا | Start your 14-day free trial |
| subhead, instant mode ✎ (`subheadline`, **seeded**) | كل المزايا، دون بيانات دفع. يستغرق التسجيل دقيقتين. | Every feature, no payment details. Signing up takes two minutes. |
| subhead, assisted mode ✎ (`subheadline`) | كل المزايا، دون بيانات دفع. أرسل طلبك ويتصل بك فريقنا لتفعيل مركزك. | Every feature, no payment details. Send your request and our team will call you to activate your center. |
| step.1 | بياناتك | Your details |
| step.2 | تأكيد الرقم | Confirm your number |
| step.3 | بيانات مركزك | Your center |
| step.4 | تجهيز مركزك | Setting up |
| summary.plan | الباقة الاحترافية · {{period}} | Professional plan · {{period}} |
| summary.period.month | شهري | Monthly |
| summary.period.year | سنوي | Yearly |
| summary.price | الفترة التجريبية: 14 يومًا، ثم {{price}} ج.م {{per}} | 14-day free trial, then EGP {{price}} {{per}} |
| summary.per.month / year | شهريًا / سنويًا | a month / a year |
| summary.noPrice | الفترة التجريبية: 14 يومًا، ثم السعر الذي تتفق عليه مع فريق المبيعات | 14-day free trial, then the price agreed with our sales team |
| summary.change | تغيير | Change |
| back | السابق | Back |
| next | التالي | Next |
| have.account | لديك مركز بالفعل؟ دخول | Already have a center? Sign in |
| help | تحتاج إلى مساعدة؟ راسلنا عبر واتساب | Need help? Message us on WhatsApp |

## Step 1 «بياناتك»

| Key | AR | EN |
|---|---|---|
| name.label | اسمك | Your name |
| name.placeholder | الاسم كما سيظهر في النظام | Your name as it will appear in the system |
| phone.label | رقم المحمول | Mobile number |
| phone.hint | سنرسل إليه رمز تأكيد، وستستخدمه لتسجيل الدخول إلى مركزك. | We will send a confirmation code to it, and you will use it to sign in to your center. |
| consent.terms ✎ (`termsLabel`) | أوافق على {{terms}}. | I agree to the {{terms}}. |
| consent.privacy ✎ (`privacyLabel`) | أوافق على {{privacy}}. | I agree to the {{privacy}}. |
| consent.terms.link | الشروط والأحكام | Terms of service |
| consent.privacy.link | سياسة الخصوصية | Privacy policy |
| consent.marketing ✎ (`marketingLabel`) | أرغب في تلقي أخبار ECMS Pro وعروضه على رقم المحمول. (اختياري) | Send me ECMS Pro news and offers on my mobile. (optional) |
| submit | إرسال رمز التأكيد | Send confirmation code |
| error.name | أدخل اسمك (حرفان على الأقل) | Enter your name (at least two letters) |
| error.phone | رقم المحمول غير صحيح | This mobile number is not valid |
| error.terms | يجب الموافقة على الشروط والأحكام وسياسة الخصوصية للمتابعة | You need to accept the terms and the privacy policy to continue |
| error.rate | محاولات كثيرة من هذا الجهاز. حاول مرة أخرى بعد قليل. | Too many attempts from this device. Try again shortly. |

## Step 2 «تأكيد الرقم»

| Key | AR | EN |
|---|---|---|
| title | أدخل رمز التأكيد | Enter the confirmation code |
| sent.sms | تم إرسال الرمز في رسالة نصية إلى {{phone}} | We sent the code by text message to {{phone}} |
| sent.whatsapp | تم إرسال الرمز عبر واتساب إلى {{phone}} | We sent the code on WhatsApp to {{phone}} |
| code.instruction | أدخل الرمز المكوّن من 6 أرقام | Enter the 6-digit code |
| resend.wait | إعادة الإرسال بعد {{time}} | Resend in {{time}} |
| {{time}} (rule 10 forms) | ثانية واحدة · ثانيتين · {{n}} ثوانٍ (3–10) · {{n}} ثانية (11 فأكثر) | {{n}} s |
| resend | إعادة إرسال الرمز عبر واتساب | Resend the code on WhatsApp |
| resent | تم إرسال رمز جديد عبر واتساب | A new code was sent on WhatsApp |
| change.phone | تغيير الرقم | Change number |
| verify | تأكيد | Confirm |
| error.code | الرمز غير صحيح. المحاولات المتبقية: {{n}} | Wrong code. Attempts left: {{n}} |
| error.expired | انتهت صلاحية الرمز. اطلب رمزًا جديدًا. | The code has expired. Ask for a new one. |
| error.locked | تجاوزت عدد المحاولات المسموح به لهذا الرقم. حاول مرة أخرى غدًا أو تواصل معنا. | Too many attempts for this number. Try again tomorrow or contact us. |
| error.unavailable | تعذّر إرسال الرمز الآن. أكمل التسجيل وسيتصل بك فريقنا لتفعيل مركزك. | We cannot send a code right now. Finish signing up and our team will call you to activate your center. |
| exists.title | لديك مركز مسجّل بالفعل | You already have a center |
| exists.body | هذا الرقم مسجّل لمالك المركز «{{center}}». | This number belongs to the owner of “{{center}}”. |
| exists.open | الدخول إلى مركزك | Go to your center |
| exists.more | تريد مركزًا آخر؟ تواصل معنا | Need another center? Contact us |

## Step 3 «بيانات مركزك»

| Key | AR | EN |
|---|---|---|
| nameAr.label | اسم المركز بالعربية | Center name in Arabic |
| nameAr.placeholder | مثال: مركز النور التعليمي | e.g. مركز النور التعليمي |
| nameEn.label | اسم المركز بالإنجليزية (اختياري) | Center name in English (optional) |
| nameEn.placeholder | Al Nour Education Center | Al Nour Education Center |
| slug.label | رابط مركزك | Your center’s address |
| slug.hint | حروف إنجليزية صغيرة وأرقام وشرطة، ويبدأ بحرف. لا يمكن تغييره لاحقًا. | Lowercase English letters, digits and hyphens, starting with a letter. It cannot be changed later. |
| slug.preview | سيعمل مركزك على: {{url}} | Your center will live at: {{url}} |
| slug.checking | جارٍ التحقق… | Checking… |
| slug.ok | هذا الرابط متاح | This address is available |
| slug.taken | هذا الرابط مستخدم. جرّب رابطًا آخر. | This address is taken. Try another one. |
| slug.reserved | هذا الرابط غير متاح. جرّب رابطًا آخر. | This address is not available. Try another one. |
| slug.shape | يبدأ الرابط بحرف إنجليزي، ويتكون من 3 إلى 31 حرفًا من الحروف الصغيرة والأرقام والشرطة. | The address starts with an English letter and has 3 to 31 lowercase letters, digits or hyphens. |
| slug.suggestion | اقتراح: {{slug}} | Suggestion: {{slug}} |
| governorate.label | المحافظة | Governorate |
| students.label | عدد الطلاب تقريبًا | Approximate number of students |
| students.options | أقل من 100 / من 100 إلى 300 / من 300 إلى 700 / أكثر من 700 | Under 100 / 100 to 300 / 300 to 700 / Over 700 |
| password.label | كلمة المرور | Password |
| password.hint | 8 أحرف على الأقل. ستدخل بها مع رقم المحمول. | At least 8 characters. You will sign in with it and your mobile number. |
| password.show / hide | إظهار / إخفاء | Show / Hide |
| password.strength | قوة كلمة المرور: {{level}} | Password strength: {{level}} |
| password.levels | ضعيفة / متوسطة / قوية | Weak / Fair / Strong |
| submit | إنشاء المركز | Create my center |
| error.nameAr | أدخل اسم المركز بالعربية | Enter the center’s Arabic name |
| error.password.short | كلمة المرور أقصر من 8 أحرف | The password is shorter than 8 characters |
| error.password.weak | كلمة المرور سهلة التخمين. أضف أرقامًا أو حروفًا أكثر. | This password is easy to guess. Add more letters or digits. |
| error.slugRace | سبقك أحد إلى هذا الرابط قبل لحظات. اختر رابطًا آخر. | Someone took this address a moment ago. Choose another. |
| error.session | انتهت مهلة التسجيل. أكّد رقم المحمول مرة أخرى للمتابعة. | Your signup session has expired. Confirm your mobile number again to continue. |

## Step 4 «تجهيز مركزك»

| Key | AR | EN |
|---|---|---|
| title | نجهّز مركزك الآن | Setting up your center |
| lead | يستغرق ذلك أقل من دقيقة. لا تغلق هذه الصفحة. | This takes less than a minute. Please keep this page open. |
| check.database | إنشاء قاعدة البيانات | Creating the database |
| check.migrations | تجهيز الجداول | Preparing the tables |
| check.seed | المالك والصلاحيات والبيانات الأساسية | Owner, permissions and starter data |
| check.domain | تفعيل الرابط | Activating the address |
| state.pending / running / done / failed | في الانتظار / قيد التنفيذ… / تم / تعذّر | Waiting / In progress… / Done / Failed |
| success.title ✎ (`successTitle`) | مركزك جاهز | Your center is ready |
| success.body ✎ (`successText`) | بدأت الفترة التجريبية لمركزك، ومدتها 14 يومًا. سجّل الدخول الآن لتستورد طلابك وتنشئ مجموعاتك. | Your 14-day free trial has started. Sign in now to import your students and create your groups. |
| success.url | رابط مركزك: {{url}} | Your center’s address: {{url}} |
| success.cta | الدخول إلى مركزك | Go to your center |
| failure.title | تعذّر تجهيز المركز | We could not set up your center |
| failure.body | حدث خطأ أثناء التجهيز، وأُبلغ فريقنا تلقائيًا. سنتواصل معك على {{phone}} لإكماله. | Something went wrong during setup and our team has been alerted. We will contact you on {{phone}} to finish it. |
| failure.cta | تواصل معنا عبر واتساب | Contact us on WhatsApp |
| handoff.fallback | سجّل الدخول برقم المحمول وكلمة المرور التي اخترتها. | Sign in with your mobile number and the password you chose. |

## Onboarding checklist (first sign-in, inside the app)

The owner's home page, under the greeting (`dashboard.onboarding.*` in `public/i18n/dashboard/*.json`; @ecms/shared
onboarding.ts). Each step is detected from the center's data; a step is a link whose second line is its action (a
verbal noun, ARABIC-STYLE rule 2) or «تمت». Beside every step left, «أرني كيف» starts its guided task tour
(docs/TOURS.md «Task tours»). The title has no number, so it never goes out of date when a step is added.

| Key | AR | EN |
|---|---|---|
| title | ابدأ مركزك خطوة بخطوة | Set up your center step by step |
| lead | يُحدَّث التقدم تلقائيًا كلما أكملت خطوة. | Your progress updates on its own as you complete each step. |
| progress | {{done}} من {{total}} | {{done}} of {{total}} |
| progressLabel (the bar's name) | الخطوات المكتملة | Steps completed |
| 1 `logo` | أضف شعار مركزك | Add your center’s logo |
| 2 `teacher` | أضف أول مدرس | Add your first teacher |
| 3 `group` | أنشئ مجموعة وولّد حصصها | Create a group and generate its sessions |
| 4 `students` | أضف طلابك أو استوردهم من إكسل | Add your students or import them from Excel |
| 5 `cards` | اطبع بطاقات الطلاب | Print the student cards |
| 6 `attendance` | سجّل حضور أول حصة | Take your first session’s attendance |
| 7 `payment` | حصّل أول دفعة | Collect your first payment |
| action.logo / teacher / group / groupOpen / students / cards / attendance / payment | رفع الشعار / إضافة مدرس / إنشاء مجموعة / فتح المجموعة / استيراد الطلاب / طباعة البطاقات / تسجيل الحضور / تحصيل دفعة | Upload the logo / Add a teacher / Create a group / Open the group / Import students / Print the cards / Take attendance / Collect a payment |
| showMe (the button beside a step left; its screen-reader name `showMeLabel` adds the step) | أرني كيف · أرني كيف: {{step}} | Show me how · Show me how: {{step}} |
| done | تمت | Done |
| next (screen readers, before the current step's action) | الخطوة التالية | Next step |
| dismiss | إخفاء القائمة | Hide this list |
| dismissTitle | هل تريد إخفاء القائمة؟ | Hide this list? |
| dismissMessage | لن تظهر هذه القائمة مرة أخرى، ويمكنك الوصول إلى كل خطوة من القائمة الجانبية. | This list will not appear again. Every step stays one click away in the side menu. |
| dismissConfirm | إخفاء | Hide |
| dismissed (toast) | تم إخفاء القائمة | The list is hidden |

## Assisted mode (production until instant signup opens)

Steps 1 and 3 without the code; the password is stored hashed until an admin approves.

| Key | AR | EN |
|---|---|---|
| step.labels | بياناتك · بيانات مركزك · تم استلام الطلب | Your details · Your center · Request received |
| submit | إرسال الطلب | Send request |
| success.title (i18n: `SignupTextsGlobal` has no assisted title) | تم استلام طلبك | We have your request |
| success.body ✎ (`assistedSuccessText`) | سيتصل بك فريقنا على {{phone}} لتفعيل مركزك، ثم تصلك عبر واتساب رسالة فيها رابط مركزك ورقم الدخول. كلمة المرور هي التي اخترتها، ولا يراها أحد غيرك. | Our team will call you on {{phone}} to activate your center, then send you a WhatsApp message with its address and your sign-in number. The password is the one you chose, and nobody else ever sees it. |
| success.cta | تصفح المزايا | Explore the features |
| caps | نستقبل عددًا كبيرًا من الطلبات الآن، فسيتصل بك فريقنا لتفعيل مركزك. | We are receiving many requests right now, so our team will call you to activate your center. |
| off.mode | التسجيل المباشر غير متاح الآن. احجز عرضًا توضيحيًا وسنجهّز مركزك معك. | Self-service signup is not available right now. Book a demo and we will set up your center with you. |

## WhatsApp message «بيانات الدخول» (sent by the admin through `wa.me` after approval)

| AR | EN |
|---|---|
| السيد {{owner}} المحترم، تم تفعيل مركزكم «{{center}}» على ECMS Pro. رابط الدخول: {{url}}/admin/login — رقم الدخول: {{phone}}. كلمة المرور هي التي اخترتموها عند التسجيل. بدأت الفترة التجريبية لمركزكم، ومدتها 14 يومًا. فريق ECMS Pro | Dear {{owner}}, your center “{{center}}” is now active on ECMS Pro. Sign in at {{url}}/admin/login with the number {{phone}} and the password you chose when signing up. Your 14-day free trial has started. The ECMS Pro team |
