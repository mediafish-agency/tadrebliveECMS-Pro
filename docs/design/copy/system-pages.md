# System pages

Editable in the CMS (`system_404`, `system_500`, `docs/SAAS-DESIGN.md` §5.3) except the static fallback page, which
Caddy serves when `ecms-site` itself is down and therefore ships with the release. All are `noindex`.

## 404 — page not found (platform host)

| Key | AR | EN |
|---|---|---|
| title | الصفحة غير موجودة | Page not found |
| body | ربما تغيّر رابط هذه الصفحة أو حُذفت. يمكنك العودة إلى الصفحة الرئيسية أو البحث في مركز المساعدة. | This page may have moved or been removed. Go back to the home page or search the help center. |
| center.hint | تبحث عن مركزك؟ يعمل كل مركز على رابطه الخاص، مثل alnour.ecms.tadreb.live. | Looking for your center? Every center has its own address, such as alnour.ecms.tadreb.live. |
| cta.home | الصفحة الرئيسية | Home page |
| cta.help | مركز المساعدة | Help center |
| cta.signin | دخول | Sign in |

## 500 — something went wrong

| Key | AR | EN |
|---|---|---|
| title | حدث خطأ | Something went wrong |
| body | تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل. وإن كنت تعمل على مركزك، فالنظام نفسه يعمل على رابط مركزك كالمعتاد. | This page cannot be shown right now. Try again in a moment. If you were working in your center, the system itself keeps running on your center’s address. |
| cta.retry | إعادة المحاولة | Try again |
| cta.home | الصفحة الرئيسية | Home page |

## Static fallback (Caddy `handle_errors`, not editable)

| Key | AR | EN |
|---|---|---|
| title | الموقع غير متاح مؤقتًا | The site is temporarily unavailable |
| body | نجري صيانة قصيرة. إن كنت تريد الدخول إلى مركزك، فاكتب رابط مركزك مباشرة، مثل alnour.ecms.tadreb.live. | We are doing short maintenance. To reach your center, type its address directly, such as alnour.ecms.tadreb.live. |

## Center websites (Phase 3 defaults, edited per center in `site_settings`)

| Key | AR | EN |
|---|---|---|
| center.404.title | الصفحة غير موجودة | Page not found |
| center.404.body | لم نجد هذه الصفحة في موقع {{center}}. | We could not find this page on {{center}}’s website. |
| center.404.cta | الصفحة الرئيسية للمركز | The center’s home page |
| center.503.title | الموقع غير متاح مؤقتًا | The site is temporarily unavailable |
| center.503.body | موقع {{center}} غير متاح الآن. للتواصل مع المركز اتصل على {{phone}}. | {{center}}’s website is not available right now. To reach the center, call {{phone}}. |
| unknown.host | هذا العنوان غير مرتبط بأي مركز على ECMS Pro. | This address is not connected to any center on ECMS Pro. |
| unknown.host.cta | تعرّف على ECMS Pro | Learn about ECMS Pro |
