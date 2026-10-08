# Sign in (`/signin`) and «نسيت رابط مركزك؟» (`/signin/find`)

`docs/SAAS-DESIGN.md` §5.1 and §5.5. `/signin` only redirects to `https://<slug>.ecms.tadreb.live/admin/login` when the
slug matches `SLUG_RE` and an existing, non-archived center; otherwise it shows an inline error (no open redirect).

## `/signin`

| Key | AR | EN |
|---|---|---|
| h1 | دخول | Sign in |
| lead | يعمل كل مركز على رابطه الخاص. أدخل رابط مركزك لننقلك إلى صفحة الدخول. | Every center has its own address. Enter yours and we will take you to its sign-in page. |
| field.label | رابط مركزك | Your center’s address |
| field.instruction | أدخل رابط مركزك | Enter your center’s address |
| field.placeholder | alnour | alnour |
| field.suffix | .ecms.tadreb.live | .ecms.tadreb.live |
| field.hint | الجزء الذي يسبق ‎.ecms.tadreb.live، أو الرابط كاملًا. | The part before .ecms.tadreb.live, or the full address. |
| submit | دخول | Sign in |
| submitting | جارٍ البحث… | Looking it up… |
| forgot | نسيت رابط مركزك؟ | Forgot your center’s address? |
| no.account | ليس لديك حساب؟ ابدأ تجربتك المجانية | No account yet? Start your free trial |
| staff.link | دخول فريق المنصة | Platform team sign-in |
| error.required | أدخل رابط مركزك | Enter your center’s address |
| error.shape | هذا الرابط غير صحيح. استخدم الحروف الإنجليزية الصغيرة والأرقام والشرطة فقط. | This address is not valid. Use lowercase English letters, digits and hyphens only. |
| error.notFound | لا يوجد مركز بهذا الرابط. تحقق منه، أو استخدم «نسيت رابط مركزك؟». | No center has this address. Check it, or use “Forgot your center’s address?”. |
| error.rate | محاولات كثيرة في وقت قصير. حاول مرة أخرى بعد قليل. | Too many attempts in a short time. Try again shortly. |
| custom.domain.note | إن كان لمركزك نطاق خاص، فيمكنك الدخول منه مباشرة. | If your center uses its own domain, you can sign in there directly. |

## `/signin/find` — «نسيت رابط مركزك؟»

The response is identical for every phone; a code is sent only to an owner phone. Meta authentication templates
carry only the code, so links are never sent in the message: the centers appear on screen after verification.

| Key | AR | EN |
|---|---|---|
| h1 | نسيت رابط مركزك؟ | Forgot your center’s address? |
| lead | أدخل رقم المحمول الذي سجّلت به مركزك، وبعد التحقق منه نعرض لك روابط مراكزك. | Enter the mobile number you registered your center with; once it is verified we show you your centers’ addresses. |
| phone.label | رقم المحمول | Mobile number |
| phone.placeholder | 01X XXXX XXXX | 01X XXXX XXXX |
| send | إرسال الرمز | Send code |
| sent.neutral | إذا كان هذا الرقم مسجلًا لمالك مركز، فسيصله رمز تأكيد خلال لحظات. | If this number belongs to a center owner, a confirmation code will reach it in a moment. |
| code.label | رمز التأكيد | Confirmation code |
| code.instruction | أدخل الرمز المكوّن من 6 أرقام | Enter the 6-digit code |
| code.via.sms | تم إرسال الرمز في رسالة نصية إلى {{phone}} | We sent the code by text message to {{phone}} |
| code.via.whatsapp | تم إرسال الرمز عبر واتساب إلى {{phone}} | We sent the code on WhatsApp to {{phone}} |
| resend.wait | إعادة الإرسال بعد {{s}} ثانية | Resend in {{s}} s |
| resend | إعادة إرسال الرمز عبر واتساب | Resend the code on WhatsApp |
| change.phone | تغيير الرقم | Change number |
| verify | تأكيد | Confirm |
| result.title | مراكزك | Your centers |
| result.open | دخول | Sign in |
| result.none | لا توجد مراكز مسجلة باسم مالك بهذا الرقم. إن كنت موظفًا في مركز، فاطلب رابطه من إدارة المركز. | No center is registered to an owner with this number. If you work at a center, ask its management for the address. |
| error.phone | رقم المحمول غير صحيح | This mobile number is not valid |
| error.code | الرمز غير صحيح. المحاولات المتبقية: {{n}} | Wrong code. Attempts left: {{n}} |
| error.expired | انتهت صلاحية الرمز. اطلب رمزًا جديدًا. | The code has expired. Ask for a new one. |
| error.locked | تجاوزت عدد المحاولات المسموح به. حاول مرة أخرى بعد {{minutes}} دقيقة. | Too many attempts. Try again in {{minutes}} minutes. |
| error.unavailable | تعذّر إرسال الرمز الآن. حاول مرة أخرى لاحقًا، أو تواصل معنا. | We cannot send a code right now. Try again later, or contact us. |

## OTP message (SMS template, editable in `/admin/settings/otp`; must contain `{{code}}`)

| Key | AR | EN |
|---|---|---|
| sms | رمز التأكيد في ECMS Pro هو {{code}}. صالح 5 دقائق. لا تشاركه مع أي شخص. | Your ECMS Pro code is {{code}}. It is valid for 5 minutes. Do not share it with anyone. |

The WhatsApp version is Meta’s fixed authentication template (approved text, code only); it is not edited here.
