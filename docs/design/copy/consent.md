# Cookie consent (banner, settings dialog, footer link)

`docs/SAAS-DESIGN.md` §1.6. Editable in `cms_globals.consent_texts`. Three buttons of **equal weight** (same size and
style; none is red). Stored in `ecms_consent=v<ver>.<a><m>.<ts>` for 180 days; withdrawn from the footer link. No
analytics or marketing event is sent before consent; there is no third-party script on any ECMS origin.

## Banner

| Key | AR | EN |
|---|---|---|
| title | ملفات تعريف الارتباط | Cookies |
| body | نستخدم ملفات تعريف الارتباط الضرورية لتشغيل الموقع. وبموافقتك نستخدم أيضًا ملفات لقياس استخدام الموقع وتحسينه، وأخرى لقياس نتائج إعلاناتنا. يمكنك تغيير اختيارك في أي وقت. | We use essential cookies to run this site. With your consent we also use cookies to measure and improve how the site is used, and to measure our ads. You can change your choice at any time. |
| link | سياسة ملفات تعريف الارتباط | Cookie policy |
| accept | قبول الكل | Accept all |
| reject | رفض الكل | Reject all |
| customize | تخصيص | Customize |
| region (aria) | موافقة ملفات تعريف الارتباط | Cookie consent |

## Settings dialog

| Key | AR | EN |
|---|---|---|
| title | إعدادات ملفات تعريف الارتباط | Cookie settings |
| intro | اختر ما توافق عليه. لا تؤثر الملفات الاختيارية في عمل الموقع. | Choose what you agree to. Optional cookies do not affect how the site works. |
| necessary.title | الضرورية | Essential |
| necessary.text | لازمة لعمل الموقع وحمايته وتذكّر اختيارك هذا. لا يمكن إيقافها. | Needed for the site to work, to keep it secure and to remember this choice. They cannot be turned off. |
| necessary.state | تعمل دائمًا | Always on |
| analytics.title | قياس الاستخدام | Analytics |
| analytics.text | تساعدنا على معرفة الصفحات التي تُزار وكيف يصل إلينا الزوار، لنحسّن الموقع. تُرسل من خوادمنا إلى Google Analytics دون أي برنامج من Google على الصفحة. | Help us see which pages are visited and how visitors find us, so we can improve the site. Sent from our servers to Google Analytics, with no Google code on the page. |
| marketing.title | الإعلانات | Marketing |
| marketing.text | تساعدنا على قياس نتائج إعلاناتنا على فيسبوك وإنستجرام. تُرسل من خوادمنا إلى Meta دون أي برنامج من Meta على الصفحة. | Help us measure our ads on Facebook and Instagram. Sent from our servers to Meta, with no Meta code on the page. |
| toggle.on / off | مفعّل / غير مفعّل | On / Off |
| save | حفظ الاختيارات | Save choices |
| accept | قبول الكل | Accept all |
| reject | رفض الكل | Reject all |
| close (aria) | إغلاق | Close |
| saved | تم حفظ اختياراتك | Your choices are saved |

## Footer link

| Key | AR | EN |
|---|---|---|
| link | إعدادات ملفات تعريف الارتباط | Cookie settings |

## Version note

When the categories or the purposes change, raise `<ver>` so the banner asks again. The cookie policy
(`legal/cookies.md`) lists every cookie by name.
