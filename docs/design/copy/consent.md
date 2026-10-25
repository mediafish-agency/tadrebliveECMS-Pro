# Cookie consent (banner, settings dialog, footer link)

`docs/SAAS-DESIGN.md` §1.6, `docs/PHASE7-PLAN.md` §B.5. Editable in `cms_globals.consent_texts`. Three buttons of the
**same size**, all visible; since 2026-10-25 (the owner's decision) «قبول الكل» is the primary (filled in ink; none is
red) and the other two are secondary; nothing is pre-ticked. Stored in `ecms_consent=v<ver>.<a><m>.<ts>` for 180 days;
withdrawn from the footer link. No analytics or marketing event is sent, and no vendor script loads, before consent.

**Version 2 (Phase 7; published 2026-10-22 at R5, approved by the lawyer).** The texts name every vendor: Google
Analytics (analytics), Google Ads, Meta (Facebook / Instagram) and TikTok (marketing). After consent, on the marketing
pages only, the site may load their browser tags (while the owner keeps `browserTags` on) and the server sends the same
events. The renderer emits the tags only while the published `consent_texts.version` is **2 or later**
(`TAGS_MIN_CONSENT_VERSION`), and the server relay sends TikTok and the hashed identifiers only for a choice made under
version 2 (`requestsFor`). Raising the version from 1 to 2 asks every visitor again: site.js keeps a stored choice only
for the published version (`ecms_consent=v1.…` no longer counts). This deck is the copy source: the CMS seed
(`cms/seed/globals.ts`, `consent_texts.version: 2`) and the renderer's built-in defaults (`site-kit/i18n.ts`,
`DEFAULT_CONSENT_TEXTS_VERSION` = 2) match it. The lawyer's draft and questions: `drafts/consent-v2.md`.

## Banner

| Key | AR | EN |
|---|---|---|
| title | ملفات تعريف الارتباط | Cookies |
| body | نستخدم ملفات تعريف الارتباط الضرورية لتشغيل الموقع. وبموافقتك نستخدم أيضًا Google Analytics لقياس استخدام الموقع وتحسينه، وGoogle Ads وMeta (فيسبوك وإنستجرام) وTikTok لقياس نتائج إعلاناتنا. يمكنك تغيير اختيارك في أي وقت. | We use essential cookies to run this site. With your consent we also use Google Analytics to measure and improve how the site is used, and Google Ads, Meta (Facebook and Instagram) and TikTok to measure our ads. You can change your choice at any time. |
| link | سياسة ملفات تعريف الارتباط | Cookie policy |
| accept | قبول الكل | Accept all |
| reject | رفض الكل | Reject all |
| customize | تخصيص | Customize |
| region (aria) | موافقة ملفات تعريف الارتباط | Cookie consent |

### Asking before signup (2026-10-25; a UI prompt in site-kit's chrome texts, not part of the approved texts)

Shown above the banner's title while site.js holds a `/signup` link for a visitor who has not answered.

| Key | AR | EN |
|---|---|---|
| consentAsk | قبل المتابعة إلى التسجيل، اختر إعدادات ملفات تعريف الارتباط. | Before you continue to sign up, choose your cookie settings. |

## Settings dialog

| Key | AR | EN |
|---|---|---|
| title | إعدادات ملفات تعريف الارتباط | Cookie settings |
| intro | اختر ما توافق عليه. لا تؤثر الملفات الاختيارية في عمل الموقع. | Choose what you agree to. Optional cookies do not affect how the site works. |
| necessary.title | الضرورية | Essential |
| necessary.text | لازمة لعمل الموقع وحمايته وتذكّر اختيارك هذا. لا يمكن إيقافها. | Needed for the site to work, to keep it secure and to remember this choice. They cannot be turned off. |
| necessary.state | تعمل دائمًا | Always on |
| analytics.title | قياس الاستخدام | Analytics |
| analytics.text | تساعدنا على معرفة الصفحات التي تُزار وكيف يصل إلينا الزوار، لنحسّن الموقع. تعمل عبر Google Analytics على صفحاتنا التسويقية ومن خوادمنا، وقد تُنقل بياناتها إلى خوادم Google خارج مصر. | Help us see which pages are visited and how visitors find us, so we can improve the site. Provided by Google Analytics on our marketing pages and from our servers; the data may be transferred to Google's servers outside Egypt. |
| marketing.title | الإعلانات | Marketing |
| marketing.text | تساعدنا على قياس نتائج إعلاناتنا على Google وفيسبوك وإنستجرام وTikTok. تعمل عبر Google Ads وMeta وTikTok على صفحاتنا التسويقية فقط ومن خوادمنا، ولا تعمل أبدًا في صفحة التسجيل أو داخل حسابك. قد تُنقل بياناتها إلى خوادم هذه الشركات خارج مصر. | Help us measure our ads on Google, Facebook, Instagram and TikTok. Provided by Google Ads, Meta and TikTok on our marketing pages only and from our servers — never on the signup page or inside your account. The data may be transferred to these companies' servers outside Egypt. |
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

## Version 1 (Phase 6; published until 2026-10-22)

Replaced by version 2 at R5. It named no vendor («ملفات لقياس الاستخدام… وأخرى لقياس نتائج إعلاناتنا») and said the
events were «sent from our servers, with no Google / Meta code on the page»; a choice made under it keeps Phase 6's server
flows only (GA4, Meta without hashed identifiers; no TikTok) until the visitor answers version 2. The texts are in git
history (`git show 622c524b:docs/design/copy/consent.md`).

## Version note

When the categories or the purposes change, raise `<ver>` so the banner asks again (version 2: the vendors are named).
The cookie policy (`legal/cookies.md`) lists every cookie by name; from version 2 it also lists the vendors' cookies
(`_ga`, `_ga_<id>`, `_gcl_*`, `_fbp`, `_fbc`, `_ttp`, `ttcsid*`) and the first-party `ecms_utm` (session storage, the
campaign tags, no identifier) and `ecms_ft` (local storage, the first touch, analytics consent only).
