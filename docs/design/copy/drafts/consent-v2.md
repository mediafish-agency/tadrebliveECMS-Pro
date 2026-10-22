# موافقة ملفات تعريف الارتباط، الإصدار 2 — Cookie consent, version 2

> **نُشر في 2026-10-22 بعد موافقة المحامي.**
>
> **Published 2026-10-22 (R5): approved by the lawyer.** This file stays as the record of the text the lawyer approved,
> the change from version 1 and the questions put to them. The live copy is `docs/design/copy/consent.md` (the seed:
> `cms/seed/globals.ts`, `consent_texts.version: 2`); production gets it through `cms-sync` (docs/OPS.md §2.7 «R5»).
> Below, «live» and «this draft» are as of the review: version 2 is the live one now.

The wording is P7-B's (`git show p7-b-tracking:docs/design/copy/consent.md`). The renderer's built-in defaults
(`site-kit/i18n.ts`, `DEFAULT_CONSENT_TEXTS_VERSION = 2`) already use it. The texts below are the ones the lawyer
approves. The dialog's category texts live in the renderer, and the CMS global carries the rest.

## What changes from version 1

| | Version 1 (live) | Version 2 (this draft) |
|---|---|---|
| Vendors named | none («ملفات لقياس الاستخدام… وأخرى لقياس نتائج إعلاناتنا») | Google Analytics, Google Ads, Meta (فيسبوك وإنستجرام), TikTok |
| Where the vendors run | «تُرسل من خوادمنا… دون أي برنامج من Google / Meta على الصفحة» | their browser tags on the marketing pages only, after consent, **and** our servers |
| Transfers | not mentioned | «قد تُنقل بياناتها إلى خوادم … خارج مصر» |
| Where they never run | — | «لا تعمل أبدًا في صفحة التسجيل أو داخل حسابك» |
| `consent_texts.version` | 1 | **2**: every visitor is asked again, because a choice made under version 1 never covers a vendor script (`TAGS_MIN_CONSENT_VERSION = 2`) |

## The CMS global `consent_texts` (`cms/seed/globals.ts`)

| Key | AR | EN |
|---|---|---|
| version | 2 | 2 |
| title | ملفات تعريف الارتباط | Cookies |
| body | نستخدم ملفات تعريف الارتباط الضرورية لتشغيل الموقع. وبموافقتك نستخدم أيضًا Google Analytics لقياس استخدام الموقع وتحسينه، وGoogle Ads وMeta (فيسبوك وإنستجرام) وTikTok لقياس نتائج إعلاناتنا. يمكنك تغيير اختيارك في أي وقت. | We use essential cookies to run this site. With your consent we also use Google Analytics to measure and improve how the site is used, and Google Ads, Meta (Facebook and Instagram) and TikTok to measure our ads. You can change your choice at any time. |
| acceptAll | قبول الكل | Accept all |
| rejectAll | رفض الكل | Reject all |
| customize | تخصيص | Customize |
| save | حفظ الاختيارات | Save choices |
| necessary | الضرورية | Essential |
| analytics | قياس الاستخدام | Analytics |
| marketing | الإعلانات | Marketing |
| settingsLink | إعدادات ملفات تعريف الارتباط | Cookie settings |

The three buttons keep equal weight (same size and style, none red). The banner links to the cookie policy
(`cookies-v2.md`).

## The settings dialog (renderer, `site-kit/i18n.ts`, already version 2 since P7-B)

| Key | AR | EN |
|---|---|---|
| intro | اختر ما توافق عليه. لا تؤثر الملفات الاختيارية في عمل الموقع. | Choose what you agree to. Optional cookies do not affect how the site works. |
| necessary.text | لازمة لعمل الموقع وحمايته وتذكّر اختيارك هذا. لا يمكن إيقافها. | Needed for the site to work, to keep it secure and to remember this choice. They cannot be turned off. |
| analytics.text | تساعدنا على معرفة الصفحات التي تُزار وكيف يصل إلينا الزوار، لنحسّن الموقع. تعمل عبر Google Analytics على صفحاتنا التسويقية ومن خوادمنا، وقد تُنقل بياناتها إلى خوادم Google خارج مصر. | Help us see which pages are visited and how visitors find us, so we can improve the site. Provided by Google Analytics on our marketing pages and from our servers; the data may be transferred to Google's servers outside Egypt. |
| marketing.text | تساعدنا على قياس نتائج إعلاناتنا على Google وفيسبوك وإنستجرام وTikTok. تعمل عبر Google Ads وMeta وTikTok على صفحاتنا التسويقية فقط ومن خوادمنا، ولا تعمل أبدًا في صفحة التسجيل أو داخل حسابك. قد تُنقل بياناتها إلى خوادم هذه الشركات خارج مصر. | Help us measure our ads on Google, Facebook, Instagram and TikTok. Provided by Google Ads, Meta and TikTok on our marketing pages only and from our servers — never on the signup page or inside your account. The data may be transferred to these companies' servers outside Egypt. |

## Questions for the lawyer

1. **Hashed contact data.** With marketing consent, the server sends Meta and TikTok the SHA-256 hash of the phone
   number and email that a visitor typed into the demo form or at signup (never the raw value). Should the marketing
   text say so («ومنها بصمة مشفّرة لرقم المحمول والبريد الإلكتروني إن أدخلتهما»)? Or is it enough that the cookie
   policy and the privacy policy say it?
2. **Consent carried to later events.** A signup's choice is kept for 180 days (`signups.ad_ctx`), so the server can
   report the trial start and the first payment. The payment can happen in the console, where no banner shows. Does
   the text need to say this?
3. **Remarketing.** Google Ads uses the marketing category for remarketing lists (`ad_personalization`). Is «لقياس نتائج
   إعلاناتنا» enough, or should the text add «ولعرض إعلاناتنا على من زار موقعنا»?
4. **The campaign tags without consent.** `ecms_utm` (session storage, the tab's session, the landing's utm keys and no
   identifier) is kept without consent and copied onto a lead or a signup. Is it essential, or does it need the
   analytics category?

## How R5 publishes it

1. `cms/seed/globals.ts`: `consent_texts.version: 2` and the body above. Then move this file's tables into
   `docs/design/copy/consent.md`, so that `deck-sync.spec.ts` keeps the deck and the seed in step. The live CMS is
   updated in the console («الموافقة والتحليلات» ← «نص الموافقة»: the texts, then «طلب الموافقة من جديد» to raise the
   version), or by `cms-sync` when that global was never edited.
2. Publish `cookies-v2.md` and `privacy-v2.md` as the new versions of the legal pages (`legalVersion` 2).
3. Change the home trust card (`home-trust-v2.md`).
4. Only then turn `analytics.browserTags` on.
