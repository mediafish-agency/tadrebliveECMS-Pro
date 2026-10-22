# الصفحة الرئيسية: بطاقة الثقة السادسة، الإصدار 2 — Home trust card 6, version 2

> **نُشر في 2026-10-22 بعد موافقة المحامي (العنوان الأول، دون البديل).**
>
> **Published 2026-10-22 (R5): approved by the lawyer — the v2 title, the text unchanged (not the alternative).** The live
> copy is `cms/seed/pages/home.ts` `safe('zap', …)` and `docs/design/copy/home.md` row 6. The home page's «بيانات مركزك
> في أمان» section (`#trust`) said «سريع ودون أدوات تتبع». That was true while the browser tags were off. Once R5 turns them
> on, the ECMS Pro marketing pages (the home page among them) load Google Analytics, Google Ads, Meta and TikTok after
> consent, so a title that seems to cover the whole site would no longer be true. Center websites and the portal never
> load them (`TAG_PAGE_TYPES`: platform host only; center hosts are another renderer path), so the card's text stays
> true.

## The card

| | AR | EN |
|---|---|---|
| title (live) | سريع ودون أدوات تتبع | Fast, with no trackers |
| **title (v2)** | **سريع، ومواقع المراكز دون أدوات تتبع** | **Fast, and center sites with no trackers** |
| text (live, unchanged) | صور المواقع من شبكة توصيل المحتوى (CDN)، ولا تحمّل مواقع المراكز ولا البوابة أي أدوات تتبع، ولا تُحمَّل الخريطة أو الفيديو من Google إلا بعد الضغط عليهما. | Site images come from a content delivery network (CDN), and center websites and the portal load no trackers: a Google map or video loads only after a click. |

The icon (`zap`) and the place (sixth of six) stay the same.

## Alternative, if the owner wants the card to say what the ECMS Pro site does

| | AR | EN |
|---|---|---|
| title | أدوات التتبع بموافقتك فقط | Trackers only with your consent |
| text | مواقع المراكز والبوابة لا تحمّل أي أدوات تتبع، ولا تُحمَّل الخريطة أو الفيديو من Google إلا بعد الضغط عليهما. وفي موقع ECMS Pro لا تعمل أدوات القياس والإعلانات إلا بعد موافقتك، وعلى صفحاته التسويقية فقط. | Center websites and the portal load no trackers, and a Google map or video loads only after a click. On the ECMS Pro site, analytics and ad tools run only after you consent, and on its marketing pages only. |

## How R5 publishes it

`cms/seed/pages/home.ts`: change the card's title (and the text, if the owner picks the alternative). Then change row 6
of `docs/design/copy/home.md`, so that `deck-sync.spec.ts` stays green. The live CMS gets the change through `cms-sync`
when the home page was never edited, or in the page editor otherwise. The sentence above the table in `home.md`
(«… no third-party trackers on center sites and the portal») stays true and needs no edit.
