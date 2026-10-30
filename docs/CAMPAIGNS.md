# ECMS Pro paid campaigns: the kit and the plan (Phase 7, WP P7-F)

The owner's launch kit for Meta (Facebook and Instagram), Google Ads and TikTok: the creatives (images, and videos with
burnt-in captions and licensed background music — the owner's choice of 2026-10-24, §3.1), the ad copy, the Google Search keyword plan, the audiences, the UTM convention with a
ready URL for every ad, a lean plan under **15,000 EGP a month**, the measurement plan and the launch checklist.
Design: docs/PHASE7-PLAN.md §F. Tracking: docs/PHASE7-PLAN.md §B and CONTRACTS «Phase 7 — P7-B». The pictures are
the real product (docs/SHOWCASE.md) on the fictitious «مركز النور التعليمي» (`alnour`, phones `0100000xxxx`).

**The tables below between `<!-- gen:… -->` markers are generated** from `scripts/campaign/{kit,copy}.ts` by
`npx tsx scripts/campaign/docs.ts` (with `docs/campaigns/*.csv`); edit the TypeScript, never the generated text.

## 1. One command

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
npm ci                              # once
export SHOWCASE_DIR=~/ecms-wt/s-p10-sm/.tmp/showcase   # the newest showcase run first (it falls back as below; several: a:b)
scripts/campaign/run.sh             # [--only <name part>] [--workers 4] [--no-videos] [--tour]
```

`run.sh` = the music (`music.ts fetch`: the four licensed tracks into `.tmp/music/`, each checked against its sha256) →
the copy checks (`check.ts`) → the CSVs, the generated blocks and `music/LICENSES.md` are current (`docs.ts --check`) →
the statics, logos and videos (`render.ts`) → the kit check (`check.ts --kit`) → the zip (`zip.ts`); `--tour` then
renders the tour (`tour.ts`, §3.4). About an hour on this machine from a clean `.tmp/campaign` with 4 workers (the 122
pictures take a minute; the 96 videos the rest). It needs no database and no stack: only the showcase's output,
each picture and clip looked up in `SHOWCASE_DIR` (2026-10-29: a `:`-separated list, the first that has it wins; a
directory with `shots/` only counts), then `.tmp/showcase/{shots,clips}` here, then
`~/ecms-wt/s-p7d/.tmp/showcase` — the first that has it wins (Phase 10: a merge run of the showcase holds only the new and
refreshed shots, the base generation the rest; `kit.ts showcaseFile`) —, Google Chrome
(`/usr/bin/google-chrome`: Playwright's own Chromium cannot decode H.264) and ffmpeg ≥ 6 with libx264.

Output (never committed; `.tmp/` is ignored):

| Path | What |
|---|---|
| `.tmp/campaign/kit/{images,videos,logos}/…` | every creative, by concept |
| `.tmp/campaign/kit/manifest.csv` (+ `.json`) | every file: dimensions, duration, fps, codec, audio (`aac`, the measured `lufs` and `truePeak`, the `music` track and its offset), bytes, the platform limit, the on-image text share, the platforms, the landing, the spec check |
| `.tmp/campaign/ECMS-Pro-campaign-kit-<date>.zip` | the kit by platform (`meta/`, `google/`, `tiktok/`), the copy CSVs, this file, `README.txt`, `music/` (the licence record) |
| `.tmp/campaign/tour/` | the tour (§3.4): the 1080p masters, `site/` (the site's copies and posters), the SRTs, the contact sheet, its zip |
| `.tmp/campaign/work/` | clip frames, the music beds (`beds/`), per-video sample frames (`samples/`) for review |
| `.tmp/music/` | the licensed tracks (never in git; `music.ts fetch`) |

**The current kit (Phase 11, K, 2026-10-24, after W1's and W2's merge):** `ECMS-Pro-campaign-kit-2026-10-24.zip` (354
entries, 746.2 MB: 120 pictures, 2 logos and 96 videos — twelve concepts, Arabic and English — by platform, the copy
CSVs and `music/`; rendered in the `s-p11-k` worktree from `SHOWCASE_DIR=~/ecms-wt/s-p11-int/.tmp/showcase-kit`, then
`s-p7d`'s; handed to the owner in the project root): every video with its licensed music bed (§3.1), −14.4…−13.7 LUFS
and ≤ −1.6 dBTP measured in each file (`manifest.csv`). The tour (§3.4) of the same render: `.tmp/campaign/tour/`. It
replaces `ECMS-Pro-campaign-kit-2026-10-23.zip` (S7: the Phase 10 prices and the «التعلّم» concept; silent videos).
**2026-10-29: «الكتب والمذكرات»** (branch `books-content`): the `books` concept as an add-on archive,
`ECMS-Pro-campaign-kit-books-2026-10-29.zip` (44 entries, 61.0 MB: 10 pictures and 8 videos, Arabic and English, by
platform, the copy CSVs, this file and `music/`; `render.ts --only books`, `check.ts --kit --concept books`, `zip.ts
--concept books`), rendered from the showcase's `feat.books.*` (its own run, then `s-p11-int`'s showcase-kit); every
video on «Close Up» (ads-b) from 20 s, −14.3…−14.2 LUFS and ≤ −1.8 dBTP measured. Its two Meta ads: §13.5.
**2026-10-29 (b): «الحسابات»، «مسح بالكاميرا»، «ابدأ مركزك خطوة بخطوة»** (branch `acc-content`): the `accounting`
(→ `/p/accounting`), `camera` (→ `/features/reception`) and `start` (→ `/features/dashboard`) concepts as ONE add-on
archive, `ECMS-Pro-campaign-kit-2026-10-29b.zip` (`render.ts --only <name>_` per concept, `check.ts --kit --concept
accounting,camera,start`, `zip.ts --concept accounting,camera,start --name ECMS-Pro-campaign-kit-2026-10-29b`; 100
entries, 191.7 MB: 30 pictures and 24 videos, Arabic and English, by platform, the copy CSVs, this file and `music/`),
rendered from `SHOWCASE_DIR=<this worktree>/.tmp/showcase:~/ecms-wt/s-books/.tmp/showcase:~/ecms-wt/s-tour-int/.tmp/showcase:~/ecms-wt/s-p11-int/.tmp/showcase-kit`
then `s-p7d`'s: `accounting` and `camera` frame this branch's own showcase run (`feat.accounting.*`,
`feat.reception.camera*`; with the released `feat.reception.card` and `feat.books.pos`), `start` help 39's pictures of
the tours release. The music: `accounting` on «Pop Track 03» (ads-a) from 56 s, `camera` on «Uplifting Bass» (ads-c)
from 56 s, `start` on «Close Up» (ads-b) from 25 s; −14.4…−13.9 LUFS and ≤ −1.9 dBTP measured. Their six Meta ads: §13.6.

## 2. Rules every word and picture follows

- **Claims (owner):** only what the product does today: the 14-day free trial without payment details; two plans (Phase
  10, 2026-10-23) — «الباقة الأساسية», 1,140 EGP a month or 11,400 EGP a year, and «باقة التعلّم», 1,640 EGP a month or
  16,400 EGP a year, VAT included (the ads sell the Basic plan's features, so the price they show is the Basic plan's;
  never «باقة واحدة» or «لا إضافات مدفوعة»); WhatsApp messages from the center's own
  number with delivered and read ticks; the WhatsApp inbox; center websites; the guardian portal; attendance with
  student cards and the self check-in device; the reception screen with thermal receipts; payments and installments;
  marks and the results link; and (Phase 10, S7) «التعلّم» of «باقة التعلّم» — courses, lessons and auto-graded quizzes in
  the center's portal, protected video in the owner's approved **P2 words only** (`docs/design/copy/learning/claims.md`,
  backed by `docs/LEARNING.md` §6: «فيديوهات مشفّرة لا تعمل خارج حساب الطالب»، «مشاهدة على جهاز واحد في الوقت نفسه، وحد
  لعدد الأجهزة»، «علامة مائية متحركة تكشف من سرّب الفيديو»), and the storage pack «مساحة تعلّم إضافية 5 جيجابايت» at 150
  EGP a month. **Never DRM, never «لا يمكن تسجيل الفيديو» / “cannot be recorded”, nothing about filming or the apps.**
  2026-10-29: «الكتب والمذكرات»'s phase 1 (§13.5); «الحسابات» — the ledger posted from every operation, «وردية
  الصندوق», «إيرادات ومصروفات أخرى» with printed vouchers, expenses with a daily limit per cashier and approval, treasuries
  and transfers, manual journals, the chart of accounts and the reports; 2026-10-30, ACC-2: supplier bills and payments,
  aging, the balance sheet, the period lock and opening balances — **never teacher settlements, VAT or tax filing,
  payroll or «replaces your accountant»**, and its daily limit
  without its figure; «مسح بالكاميرا» at the reception (cards and book barcodes with the device's camera, switching
  cameras, the torch, over https in a current Chrome or Safari); the guided tours and «ابدأ مركزك خطوة بخطوة».
  **No testimonial, no customer count, no «#1», no invented figure, no CPA or result promised.** `check.ts` refuses
  superlatives, rankings, testimonials, customer counts, guarantees, Arabic-Indic digits, any number that is not one of
  the owner's facts (14, the prices — 1,140 / 11,400, 1,640 / 16,400, the pack's 5 GB at 150 / 1,500 —, 10 months, 80 mm,
  A4), protection said outside the approved lines, and the forbidden protection claims.
- **Prices from the shared data:** every price in a picture, a video or an ad is `scripts/campaign/prices.ts`'s — the
  seed's `PHASE10_LAUNCH_PRICES` (pinned to migration 0018 by `learning-copy.spec.ts`) and `LEARNING_COPY_FACTS` —, never
  typed: a price change in the seed changes the kit at its next render.
- **Language:** every visible text (images, captions, headlines, primary texts, descriptions, sitelinks) is Egyptian
  MSA per docs/ARABIC-STYLE.md (`check.ts` runs its colloquial words, «Avoid» terms and hamza errors over all of it),
  with Western digits. Marketing imperatives are allowed (rule 12): «ابدأ تجربتك المجانية». **Keywords may be
  colloquial** («برنامج سنتر», «سيستم سناتر»): they are never shown. Never use Dynamic Keyword Insertion: it would
  print a colloquial keyword in the ad.
- **Brands:** «واتساب» / WhatsApp is named as the channel the product sends through; no WhatsApp, Meta or Google logo
  is used. If Google limits an ad for «WhatsApp» in the text (trademark), the ad group still serves with its other
  headlines; remove the word only if Google asks.
- **Data:** the pictures show fictitious data only. Never upload a customer or lead phone list to an ad platform
  (no Customer Match / customer-list audience): the hashed data reaches Meta and TikTok only from the server, with the
  visitor's marketing consent (docs/PRIVACY.md).
- **The sales WhatsApp number:** +20 11 25353363 (`https://wa.me/201125353363`).
- **«التعلّم»** is named as part of «باقة التعلّم» (owner, Phase 11): a text that names it names the plan too
  (`check.ts`); the ads never say it is «in both plans».
- **Music (Phase 11, the owner's choice of 2026-10-24):** every video carries a licensed instrumental track (§3.1); the
  licence record travels with the kit (`music/LICENSES.md`, `music/tracks.json`, the licence snapshot). **TikTok:**
  upload the videos with their own music and never add a track from TikTok's library. Visible text never says
  «Odoo» (the billing provider is «mediafish»), and nothing promotes the desktop app or the paused mobile app.

## 3. The creatives

Sixteen concepts (Phase 11 added the portal's videos and five concepts: marks, groups, team, chat, all-in-one;
2026-10-29 «الكتب والمذكرات», `books`, then «الحسابات» `accounting`, «مسح بالكاميرا» `camera` and «ابدأ مركزك خطوة
بخطوة» `start`), each in Arabic and English: five image sizes and four video formats (15 s and 30 s) in both languages —
160 pictures, 2 logos and 128 videos. The books concept ships as its own archive
(`ECMS-Pro-campaign-kit-books-2026-10-29.zip`, `zip.ts --concept books`) and the three after it as one
(`ECMS-Pro-campaign-kit-2026-10-29b.zip`) beside the released kit of 2026-10-24. Every picture is a real screenshot or clip of the app in a clean device frame (a browser window, a
phone, the thermal receipt itself), with an MSA headline, one benefit line and the red CTA badge «ابدأ تجربتك
المجانية» + «14 يومًا مجانًا · دون بيانات دفع»; the all-in-one concepts add the price. A concept on a feature page
lands there (`/features/<slug>`, read from the CMS seed by `scripts/campaign/pages.ts`).

| Concept | File name | Landing | Pictures (static) |
|---|---|---|---|
| WhatsApp messages with ticks | `whatsapp_*` | `/p/whatsapp-messages` | the WhatsApp reminders on a phone, the «read» tick ringed; a chat on a phone |
| Attendance and cards | `attendance_*` | `/p/attendance-reception` | the student cards (QR + barcode); the attendance register on a phone |
| Fees and receipts | `fees_*` | `/p/fees-receipts` | the reception screen after a card scan; the 80 mm thermal receipt with its QR code |
| Center website | `website_*` | `/p/center-website` | the center's public site on a computer and a phone |
| Guardian portal | `portal_*` | `/features/portal` (Phase 11; `/` before) | the portal's student page and the results page, on phones; videos (Phase 11): the sign-in clip, the student page, the results |
| All in one, 14 days free | `trial_*` | `/` | the home page with today's figures, on a computer and a phone; the price sticker («الباقة الأساسية») |
| «التعلّم» (Phase 10) | `learning_*` | `/p/learning-video` | the student's protected lecture with its moving watermark (a computer) and a quiz on a phone; the sticker «باقة التعلّم»; the videos' end card adds the storage pack |
| Marks and results (Phase 11) | `marks_*` | `/features/marks` | the scores register on a computer, the results page on a phone; the marks-results clip |
| Groups and schedules (Phase 11) | `groups_*` | `/features/groups-schedules` (the overview `/features` until W1's page exists) | a group with its weekly schedule, today's sessions on a phone (help 17's shots until W1's, §3.3) |
| Roles, import, the address (Phase 11) | `team_*` | `/features/roles` | the roles and permissions on a computer, the students list on a phone; the Excel import, the domain |
| WhatsApp chats (Phase 11) | `chat_*` | `/features/whatsapp-chat` | the inbox on a computer, the chat list on a phone; the chat-reply clip |
| Every feature (Phase 11) | `allinone_*` | `/` | today's sessions on a computer, the portal on a phone, the price sticker; the videos a montage of every feature but «التعلّم» (the price is the Basic plan's) |
| Books and handouts (2026-10-29) | `books_*` | `/p/books` | the reception screen's «الكتب» tab after a card scan (free copies due, a book in the basket) on a computer, the portal's «كتبي» on a phone; the videos the items, the labels, a goods receipt, the «الكتب» tab and the sales report (screenshots in both languages) |
| Accounting (2026-10-29) | `accounting_*` | `/p/accounting` | «قائمة الدخل» (this month against the previous) on a computer, the reception's «إيرادات ومصروفات أخرى» on a phone; the videos the open shift's report at the reception, the expense form with the over-the-limit notice, the expenses list (posted and awaiting approval), the income statement and the home page's net profit and cash in the treasuries |
| Scan with the camera (2026-10-29) | `camera_*` | `/features/reception` | the «مسح بالكاميرا» scanner open on a student card, on a computer and a phone; the videos the scan bar's button, the scanner on a computer and a phone, a student's card and the «الكتب» tab |
| Guided tours and the start list (2026-10-29) | `start_*` | `/features/dashboard` | «ابدأ مركزك خطوة بخطوة» on a new center's home page (a computer), the welcome tour on a phone; the videos the welcome tour, a screen's tour, the seven steps, «أرني كيف» and the portal's «؟» (help 39's pictures) |

<!-- gen:creatives -->
| Format | Size | Ratio | Platforms | Use |
|---|---|---|---|---|
| image 1080x1080 | 1080 × 1080 | 1x1 | meta | Meta feed (Facebook, Instagram) 1:1 |
| image 1080x1350 | 1080 × 1350 | 4x5 | meta | Meta feed 4:5 (the default feed asset) |
| image 1080x1920 | 1080 × 1920 | 9x16 | meta, tiktok | Stories and Reels 9:16 (Meta), TikTok image ads |
| image 1200x628 | 1200 × 628 | 191x1 | google, meta | Google Search image assets and display 1.91:1; Meta link ads in the right column |
| image 1200x1200 | 1200 × 1200 | 1x1 | google | Google Search image assets and display 1:1 |
| video 1080x1920_15s | 1080 × 1920, 15 s | 9x16 | meta, tiktok | Reels and Stories (Meta), TikTok in-feed; YouTube Shorts later |
| video 1080x1920_30s | 1080 × 1920, 30 s | 9x16 | tiktok, meta | TikTok in-feed, Reels (the longer cut); YouTube Shorts later |
| video 1080x1080_15s | 1080 × 1080, 15 s | 1x1 | meta | Meta feed video 1:1; Google Demand Gen later |
| video 1920x1080_30s | 1920 × 1080, 30 s | 16x9 | google, meta | YouTube in-stream / Demand Gen later (upload to YouTube); Meta in-stream |
<!-- /gen:creatives -->

### 3.1 Music

**The owner's choice of 2026-10-24:** background music on the videos, from a free-licence library (commercial use
without credit), with a licence record beside the kit. It replaced the silent videos of Phase 7 (PHASE7-PLAN.md:23).

- **The library: Mixkit** (Envato). Pixabay Music, the owner's example, refuses every scripted request (HTTP 403,
  Cloudflare), so its files cannot be fetched and checked; Mixkit's «Stock Music Free License» is as clear: it lists
  online marketing ads, social media video posts and YouTube videos as allowed, needs no attribution, and forbids
  anyone to register its tracks on a rights-management service (Content ID). Its text as of 2026-10-24:
  `scripts/campaign/music/licences/mixkit-2026-10-24.txt`; the record: `music/tracks.json`, `music/LICENSES.md`.
- **Four instrumental tracks**, calm and upbeat: `tour` (≥ 3 min) and `ads-a`, `ads-b`, `ads-c`, each concept on one of
  the ad tracks from its own start (`music.ts AD_BEDS`), so the ads never all open on the same bar.
- **Never in git:** `music.ts fetch` downloads them into `.tmp/music/` and checks each sha256; a render refuses a file
  that differs. `MUSIC_PLACEHOLDER=1` mixes a synthesized pad for offline work only — marked «PLACEHOLDER» in the
  manifest, and `zip.ts` / `tour.ts` refuse to pack it.
- **The mix:** the slice from its offset, 48 kHz stereo, a 0.5 s fade in and a 1.5 s fade out ending with the end card,
  a two-pass loudnorm (measured, then applied with the measured values) to −14 LUFS for the ads and the tour's master,
  −16 LUFS for the site's tour, true peak ≤ −1.5 dBTP; AAC 160 kb/s (the site's tour 128 kb/s). Each file is measured
  again after encoding (EBU R128: ±1 LU, ≤ −1.5 dBTP) and the numbers go into the manifest.
- **A claim** (YouTube's Content ID or another): forward it to team@mixkit.co, as the licence asks, and dispute it with
  the record and the snapshot.
- **TikTok:** the videos go up with their own (licensed) music; never add TikTok library music to an ad.

<!-- gen:music -->
| Role | Track | Artist | Library | Concepts (start offset, s) | Length | Downloaded |
|---|---|---|---|---|---|---|
| tour | «Your Breath» | Eugenio Mininni | Mixkit #634 | the tour (docs/design/copy/tour.md) | 3:56 | 2026-10-24 |
| ads-a | «Pop Track 03» | Lily J | Mixkit #729 | wa (8), fees (20), marks (32), team (44), accounting (56) | 1:37 | 2026-10-24 |
| ads-b | «Close Up» | Michael Ramir C. | Mixkit #1167 | attend (0), site (5), chat (10), groups (15), books (20), start (25) | 1:35 | 2026-10-24 |
| ads-c | «Uplifting Bass» | Lily J | Mixkit #726 | portal (16), trial (26), learn (36), allinone (46), camera (56) | 1:36 | 2026-10-24 |
<!-- /gen:music -->

### 3.2 Specs

**Specs the renderer enforces** (`render.ts`, recorded in `manifest.csv`; any failure stops `run.sh`):

- images: the exact pixel size, PNG, under the platform's limit (Google's 5 MB is the strictest); **on-image text ≤ 20%
  of the picture** (the tight boxes of every overlay text line, measured in Chrome: 6–13% across the kit; the
  interface text inside the screenshots is not overlay); the headline on ≤ 2 lines; nothing overflowing; the copy
  never over a device; every device inside the picture; Rubik loaded;
- 9:16 safe zones (Reels, Stories and TikTok's interface together): **no text, CTA or logo in the top 270 px, the
  bottom 670 px, 64 px on the left and 140 px on the right** (TikTok's buttons, whatever the language); pictures may
  run under them. Square and wide stages keep 48 px;
- videos: H.264 High, 1080 × 1920 / 1080 × 1080 / 1920 × 1080, **30 fps constant, exactly 15.0 or 30.0 s, exactly ONE
  AAC track, 48 kHz stereo** (the concept's music bed, §3.1, at −14 LUFS ± 1 and ≤ −1.5 dBTP, measured in the file;
  captions burnt in — the message never depends on the sound), yuv420p BT.709, faststart (moov before mdat), a few MB
  each (`manifest.csv`; Meta takes up to 4 GB, TikTok 500 MB);
- the self check-in clip runs on the real clock (docs/SHOWCASE.md §4: the capture's late-evening hour): its clock and
  the greeting's time line are hidden under the screen's own flat background (`KIOSK_MASKS`); nothing is redrawn.

How the videos are made: the storyboard of `kit.ts` builds an HTML stage (`compose/video.html`: device frames, the
camera's eased pan and zoom over the real clip or screenshot, the red ring, the captions) and `render.ts` steps it in
virtual time, 1/30 s at a time, grabbing each frame over CDP (`Page.captureScreenshot`), then ffmpeg encodes the frames.
A live screencast (`Page.startScreencast`) drops and repeats frames while Chrome decodes pictures under load; stepping
makes every frame exact; ffmpeg encodes the frames with the concept's music bed as the second input (copied) and cuts
to the exact length. Arabic cuts use the real clips (Arabic UI); the English cuts use the real English screenshots,
moved by the camera (the clips exist in Arabic only); a cut of screenshots only serves both languages.

### 3.3 W1's and W2's new shots (swapped after the merge, 2026-10-24)

Phase 11's W1 and W2 packages shot `feat.groups-schedules.*`, `feat.students.*`, `feat.dashboard.*` and more. After the
merge (`p11-int`), the kit and the tour render from the combined showcase
(`SHOWCASE_DIR=~/ecms-wt/s-p11-int/.tmp/showcase-kit`: s-p10-sm's shots and clips with W1's and W2's new pictures over
them, then `s-p7d`'s), with these swaps:

| Where | Before the merge | Now |
|---|---|---|
| `groups` concept (static + 15 s / 30 s) | help 17's step shots | `feat.groups-schedules.group`, `.list` (desk and phone), `.schedule`, `.sessions`, `.teachers`; `feat.attendance.day` |
| `groups` landing, RSA ad group `groups`, Meta `groups-img` | `/features` (the overview) | `/features/groups-schedules` (read from the seed, `pages.ts`) |
| `team` concept (static, phone) | `feat.import-export.students` | `feat.students.profile` |
| `allinone` static | `feat.attendance.day` | `feat.dashboard.bell` (the home page and its notifications); `trial` keeps `feat.dashboard.home` |
| Tour chapter 2 | help 17's step shots | `feat.groups-schedules.group`, `.sessions`, `.teachers` |
| Tour chapter 3 | the enrolment, the import, the export | + `feat.students.profile` (a 4th caption), `feat.import-export.filters` |
| Tour chapter 4 | the register, the cards, the kiosk | + `feat.attendance.log` («سجل الحضور», a 4th caption) |
| Tour chapter 5 | the collection, the receipt, the summary | + `feat.reception.marks` (the screen's other tabs, a 4th caption) |
| Tour chapters 8, 10, 12, 13 | `help.notifications.step1`, `feat.center-address.domain`, `feat.learning.quiz-builder`, `help.import-students.step4` | `feat.dashboard.bell`, `feat.center-address.dns`, `feat.learning.bank`, `feat.import-export.groups` |

Chapter 1 keeps `feat.dashboard.home` and `help.create-your-center.step4` (no newer picture of the home page or of «ابدأ
مركزك في خمس خطوات» was shot).

### 3.4 The tour (about 3 minutes)

One video of every feature, Arabic with Arabic captions and English with English captions, with the `tour` track: the
deck `docs/design/copy/tour.md` (16 chapters, 182 s, every caption through `check.ts`), the storyboard
`scripts/campaign/tour.ts`, the stage `compose/tour.html` (kit.js's devices, camera and captions in a calm 16:9 layout).
`npx tsx scripts/campaign/tour.ts [--lang ar|en] [--workers 4]` renders chapter by chapter (each chapter's frames
deleted once its segment is encoded), joins the segments losslessly, then adds the music. Output in
`.tmp/campaign/tour/`: `ECMS-Pro-tour-{ar,en}-1080p.mp4` (CRF 20, AAC 160k, −14 LUFS) for YouTube and Meta;
`site/tour-{ar,en}.mp4` (1280 × 720, H.264 High ≤ 4.1, faststart, AAC 128k, −16 LUFS, ≤ 24 MB) and
`site/tour-{ar,en}-poster.jpg` (≤ 120 KB) for the site (M1's `prepare.ts --tour`); `ECMS-Pro-tour-{ar,en}.srt`; a
contact sheet (a frame per chapter); `ECMS-Pro-tour-<date>.zip`. Checked: 175–190 s, one AAC 48 kHz stereo track,
±1 LU of the target, ≤ −1.5 dBTP, and the site files through the API's `checkMediaVideo` with M1's limits (240 s,
24 MB).

**The current tour (2026-10-24, with W1's and W2's shots):** 182 s in both languages; the 1080p masters 43.6 MB (AR)
and 47.9 MB (EN) at −14.0 LUFS, −3.3 dBTP; the site's copies 16.2 MB (AR) and 16.9 MB (EN), `avc1.640029` (High 4.1),
−16.0 LUFS, −5.4 dBTP, accepted by `checkMediaVideo` with M1's limits; the posters 31 KB and 37 KB;
`ECMS-Pro-tour-2026-10-24.zip` 91.6 MB (9 files).

<!-- gen:storyboards -->
| Concept | Lang | Cut | Scenes (seconds: what shows · caption) |
|---|---|---|---|
| whatsapp | ar | 15 s | 2.4: «ولي الأمر يعرف بالغياب في يومه» → 8.6: clip absence-send · «سجّل الغائب في كشف الحصة» «فتُرسل الرسالة من رقم مركزك» «وتظهر حالة التسليم والقراءة» → 4: end card |
| whatsapp | ar | 30 s | 2.5: «ولي الأمر يعرف بالغياب في يومه» → 9: clip absence-send · «سجّل الغائب في كشف الحصة» «فتُرسل الرسالة من رقم مركزك» «وتظهر حالة التسليم والقراءة» → 5.5: feat.reminders.absences · «رسائل الغياب والمستحقات بضغطة» «تم التسليم، تمت القراءة» → 8.5: clip chat-reply · «ردود أولياء الأمور في «محادثات واتساب»» «ويرد فريقك برقم المركز» → 4.5: end card |
| whatsapp | en | 15 s | 2.4: «Parents hear about an absence the same day» → 4.4: feat.reminders.absences · «Absence messages from your center’s number» → 4.2: feat.whatsapp-chat.thread-phone · «Delivered and read ticks on every message» → 4: end card |
| whatsapp | en | 30 s | 2.5: «Parents hear about an absence the same day» → 6: feat.reminders.absences · «Absence and fee messages in one tap» «Delivered, then read» → 5.5: feat.whatsapp-business.ticks · «Sent straight from the attendance register» → 5: feat.whatsapp-chat.thread-phone · «Parents reply to your center’s number» → 6: feat.whatsapp-chat.inbox · «Every reply in one WhatsApp inbox» «Your team answers with the center’s number» → 5: end card |
| attendance | ar | 15 s | 2.4: «الحضور بمسح بطاقة الطالب» → 8.6: clip kiosk-scan · «عند الباب، يمسح الطالب بطاقته» «فيُسجَّل حضوره في حصته» → 4: end card |
| attendance | ar | 30 s | 2.5: «الحضور بمسح بطاقة الطالب» → 8: clip kiosk-scan · «جهاز حضور ذاتي عند الباب» «يمسح الطالب بطاقته فيُسجَّل حضوره» → 5: feat.attendance.cards · «بطاقات بشعار مركزك ورمز QR» → 7: clip dashboard · «من الرئيسية إلى الحصة الجارية» «حاضر، متأخر، بعذر، غائب» → 3: feat.attendance.sheet · «ومن الهاتف أيضًا» → 4.5: end card |
| fees | ar | 15 s | 2.4: «التحصيل وطباعة الإيصال من شاشة واحدة» → 8.6: clip reception-collect · «امسح البطاقة فيظهر المستحق» «ثم «تحصيل وطباعة»» → 4: end card |
| fees | ar | 30 s | 2.5: «التحصيل وطباعة الإيصال من شاشة واحدة» → 10: clip reception-collect · «امسح البطاقة فيظهر المستحق» «ثم «تحصيل وطباعة»» → 4.5: feat.reception.receipt · «إيصال حراري مرقّم برمز QR» → 4.5: feat.payments.student · «خطة دفع لكل طالب: شهري أو أقساط» → 4: feat.payments.overdue · «والمتأخرات أمامك دائمًا» → 4.5: end card |
| website | ar | 15 s | 2.4: «موقع لمركزك، مشمول في الباقة» → 8.6: clip website-publish · «عدّل صفحات موقعك بنفسك» «ثم «نشر»، فيراه الزوار مباشرة» → 4: end card |
| website | ar | 30 s | 2.5: «موقع لمركزك، مشمول في الباقة» → 11.5: clip website-publish · «عدّل صفحات موقعك بنفسك» «ثم «نشر»، فيراه الزوار مباشرة» → 4.5: feat.center-website.public · «المجموعات ومواعيدها والمدرسون» → 3.5: feat.center-website.public · «ونموذج تسجيل يصل إليك» → 3.5: feat.center-website.theme · «أربعة تصميمات جاهزة» → 4.5: end card |
| trial | ar | 15 s | 2.2: «مركزك التعليمي في نظام واحد» → 4.8: clip dashboard · «الحضور والتحصيل والمتأخرات أمامك» → 4: clip marks-results · «والدرجات تصل إلى ولي الأمر» → 4: end card + price |
| trial | ar | 30 s | 2.5: «مركزك التعليمي في نظام واحد» → 6.8: clip dashboard · «صورة مركزك اليوم في نظرة واحدة» «وكشف الحضور بضغطة» → 5.5: clip reception-collect · «التحصيل وطباعة الإيصال» → 6: clip marks-results · «الدرجات والنتائج لولي الأمر» → 4: feat.portal.student-phone · «وبوابة لولي الأمر برقم محموله» → 5.2: end card + price |
| trial | en | 15 s | 2.2: «Your whole center in one system» → 4.6: feat.dashboard.home · «Attendance, payments and overdue fees at a glance» → 4.2: feat.marks.results-phone · «Marks and results on the parent’s phone» → 4: end card + price |
| trial | en | 30 s | 2.5: «Your whole center in one system» → 6: feat.dashboard.home · «Your center today at a glance» «Collected this month and overdue fees» → 5.5: feat.reception.card · «Scan a card, collect, print the receipt» → 5: feat.marks.results-phone · «Marks and results for parents» → 6: feat.portal.student-phone · «And a portal they sign in to with their mobile» → 5: end card + price |
| learning | ar | 15 s | 2.4: «دروس فيديو محمية لطلاب مركزك» → 8.6: clip learn-player · «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» «وعلامة مائية متحركة تكشف من سرّب الفيديو» → 4: end card + price |
| learning | ar | 30 s | 2.5: «مقررات واختبارات وفيديو محمي» → 6: feat.learning.course · «مقرر بوحداته ودروسه» «دروس نصية بمعادلات، وملفات PDF، واختبارات» → 5: feat.learning.quiz-take · «اختبارات إلكترونية بتصحيح تلقائي» → 9: clip learn-player · «فيديوهات مشفّرة لا تعمل خارج حساب الطالب» «وعلامة مائية متحركة تكشف من سرّب الفيديو» → 3: feat.learning.portal · «ويتابع الطالب تقدّمه في كل مقرر» → 4.5: end card + price |
| attendance | en | 15 s | 2.4: «Attendance with a card scan» → 4.6: feat.attendance.kiosk · «Students scan their card at the door» → 4: feat.attendance.sheet · «Four statuses on every register» → 4: end card |
| attendance | en | 30 s | 2.5: «Attendance with a card scan» → 7: feat.attendance.kiosk · «A self check-in device at the door» «Students scan their card to check in» → 5: feat.attendance.cards · «Cards with your logo and a QR code» → 7: feat.attendance.day · «Today’s sessions at a glance» «Present, late, excused, absent» → 4: feat.attendance.sheet · «On a phone too» → 4.5: end card |
| fees | en | 15 s | 2.4: «Collect fees and print the receipt» → 4.6: feat.reception.card · «Scan the card to see what is due» → 4: feat.reception.receipt · «A numbered thermal receipt with a QR code» → 4: end card |
| fees | en | 30 s | 2.5: «Collect fees and print the receipt» → 7: feat.reception.card · «Scan the card to see what is due» «Then “Collect & print”» → 4.5: feat.reception.receipt · «A numbered thermal receipt with a QR code» → 4.5: feat.payments.student · «A payment plan for every student» → 4: feat.payments.overdue · «Overdue amounts always in view» → 3: feat.reception.summary · «The day’s summary for every user» → 4.5: end card |
| website | en | 15 s | 2.4: «A website for your center, included» → 4.6: feat.center-website.editor · «Edit your website’s pages yourself» → 4: feat.center-website.public · «Publish, and visitors see it at once» → 4: end card |
| website | en | 30 s | 2.5: «A website for your center, included» → 6: feat.center-website.editor · «Edit your website’s pages yourself» «Then publish: visitors see it at once» → 5: feat.center-website.public · «Groups, schedules and teachers» → 4: feat.center-website.public · «And a sign-up form that reaches you» → 4: feat.center-website.theme · «Four ready designs» → 4: feat.center-website.inquiries · «Inquiries in one place» → 4.5: end card |
| learning | en | 15 s | 2.4: «Protected video lessons for your students» → 8.6: feat.learning.player · «Encrypted videos that do not play outside the student’s account» «A moving watermark that reveals who leaked the video» → 4: end card + price |
| learning | en | 30 s | 2.5: «Courses, quizzes and protected video» → 6: feat.learning.course · «A course with its units and lessons» «Text lessons with formulas, PDFs and quizzes» → 5: feat.learning.quiz-take · «Online quizzes, graded automatically» → 9: feat.learning.player · «Encrypted videos that do not play outside the student’s account» «A moving watermark that reveals who leaked the video» → 3: feat.learning.portal · «Students follow their progress in every course» → 4.5: end card + price |
| portal | ar | 15 s | 2.4: «بوابة لأولياء الأمور على الهاتف» → 8.6: clip portal-signin · «يدخل ولي الأمر برقم محموله» «ويتابع الحضور والدرجات والمواعيد» → 4: end card |
| portal | ar | 30 s | 2.5: «بوابة لأولياء الأمور على الهاتف» → 10: clip portal-signin · «يدخل ولي الأمر برقم محموله» «ورمز تحقق يصله عبر واتساب» «فيرى أبناءه المرتبطين برقمه» → 5: feat.portal.student-phone · «نسبة الحضور والحصة القادمة» → 4.5: feat.marks.results-phone · «والدرجات والنتائج بعد نشرها» → 3.5: feat.portal.home-phone · «ويختار المركز ما يظهر فيها» → 4.5: end card |
| portal | en | 15 s | 2.4: «A portal for parents, on their phone» → 4.4: help.portal.step4 · «Parents sign in with their mobile number» → 4.2: feat.portal.student-phone · «Attendance, marks and the schedule» → 4: end card |
| portal | en | 30 s | 2.5: «A portal for parents, on their phone» → 6: help.portal.step4 · «Parents sign in with their mobile number» «And a code sent on WhatsApp» → 6: feat.portal.home-phone · «They see only their own children» → 5: feat.portal.student-phone · «The attendance rate and the next session» → 6: feat.marks.results-phone · «Marks and results, once published» «Your center chooses what shows» → 4.5: end card |
| marks | ar | 15 s | 2.4: «درجات طلابك تصل إلى ولي الأمر» → 8.6: clip marks-results · «سجّل التسميع والواجب في كشف الحصة» «ورابط نتائج لكل طالب على هاتف ولي الأمر» → 4: end card |
| marks | ar | 30 s | 2.5: «درجات طلابك تصل إلى ولي الأمر» → 6: feat.marks.scores · «التسميع والواجب في كشف الحضور» «وتقدير تلقائي لكل درجة» → 6: feat.marks.exam-sheet · «اختبار واحد لمجموعات المدرس» «ولا تظهر النتائج حتى تنشرها» → 8: clip marks-results · «ومن الهاتف: الكشف بدرجاته» «ورابط نتائج خاص لكل طالب» → 3: feat.marks.results-desk · «يصل إلى ولي الأمر عبر واتساب» → 4.5: end card |
| marks | en | 15 s | 2.4: «Marks that reach parents» → 4.4: feat.marks.scores · «Recitation and homework on the register» → 4.2: feat.marks.results-phone · «A results link for every student» → 4: end card |
| marks | en | 30 s | 2.5: «Marks that reach parents» → 6: feat.marks.scores · «Recitation and homework on the register» «With an automatic rating» → 6: feat.marks.exam-sheet · «One exam for a teacher’s groups» «Results stay hidden until you publish» → 5: feat.marks.results-phone · «A private results link for every student» → 6: feat.marks.results-desk · «Attendance, recitation, homework and exams» «Sent to the parent on WhatsApp» → 4.5: end card |
| groups | ar | 15 s | 2.4: «المجموعات ومواعيدها وحصصها» → 4.4: feat.groups-schedules.group · «مواعيد أسبوعية لكل مجموعة» → 4.2: feat.groups-schedules.sessions · «فتُنشأ حصصها تلقائيًا» → 4: end card |
| groups | en | 15 s | 2.4: «Groups, schedules and sessions» → 4.4: feat.groups-schedules.group · «A weekly schedule for every group» → 4.2: feat.groups-schedules.sessions · «Its sessions are created for you» → 4: end card |
| groups | ar | 30 s | 2.5: «المجموعات ومواعيدها وحصصها» → 5.5: feat.groups-schedules.list · «كل مجموعة بمادتها ومدرسها وصفها» → 6: feat.groups-schedules.schedule · «أضف المواعيد الأسبوعية» «فتُنشأ الحصص تلقائيًا» → 5: feat.groups-schedules.sessions · «الحصص بتاريخها ووقتها» → 3.5: feat.attendance.day · «حصص اليوم في «تسجيل الحضور»» → 3: feat.groups-schedules.teachers · «والمدرسون والمواد والصفوف في «البيانات الأساسية»» → 4.5: end card |
| groups | en | 30 s | 2.5: «Groups, schedules and sessions» → 5.5: feat.groups-schedules.list · «Every group with its subject, teacher and grade» → 6: feat.groups-schedules.schedule · «Add the weekly schedule» «Its sessions are created for you» → 5: feat.groups-schedules.sessions · «Sessions with their dates and times» → 3.5: feat.attendance.day · «Today’s sessions under “Take attendance”» → 3: feat.groups-schedules.teachers · «Teachers, subjects and grades in the master data» → 4.5: end card |
| team | ar | 15 s | 2.4: «لكل مستخدم ما يحتاجه فقط» → 4.6: feat.roles.roles · «أدوار وصلاحيات لكل شاشة» → 4: help.import-students.step2 · «واستيراد طلابك من ملف إكسل» → 4: end card |
| team | en | 15 s | 2.4: «Every user gets just what they need» → 4.6: feat.roles.roles · «Roles and permissions for every screen» → 4: help.import-students.step2 · «And your students imported from Excel» → 4: end card |
| team | ar | 30 s | 2.5: «لكل مستخدم ما يحتاجه فقط» → 5: feat.roles.users · «حساب لكل موظف ولكل جهاز» → 5: feat.roles.roles · «العرض والإضافة والتعديل والحذف لكل شاشة» → 4: feat.roles.teacher-view · «والمدرس لا يرى المبالغ» → 5: help.import-students.step2 · «انقل بياناتك من إكسل وراجعها قبل الحفظ» → 4: feat.center-address.domain · «على رابط مركزك أو نطاقك الخاص» → 4.5: end card |
| team | en | 30 s | 2.5: «Every user gets just what they need» → 5: feat.roles.users · «An account for every user and device» → 5: feat.roles.roles · «View, add, edit and delete, screen by screen» → 4: feat.roles.teacher-view · «Teachers never see the money» → 5: help.import-students.step2 · «Bring your data from Excel, review it first» → 4: feat.center-address.domain · «On your center’s address or your own domain» → 4.5: end card |
| chat | ar | 15 s | 2.4: «ردود أولياء الأمور في صندوق واحد» → 8.6: clip chat-reply · «تصل الردود على رقم مركزك» «ويرد فريقك برقم المركز» → 4: end card |
| chat | ar | 30 s | 2.5: «ردود أولياء الأمور في صندوق واحد» → 9: clip chat-reply · «كل الردود في مكان واحد» «ويرد فريقك برقم المركز» → 5: feat.whatsapp-chat.absence-reply · «ويظهر مع كل رقم الطالب المرتبط به» → 5: feat.whatsapp-chat.list-phone · «أسند المحادثة إلى زميل ثم أغلقها» → 4: feat.whatsapp-chat.thread-phone · «ولا تظهر المحادثات للمدرسين» → 4.5: end card |
| chat | en | 15 s | 2.4: «Parents’ replies in one inbox» → 4.4: feat.whatsapp-chat.inbox · «Replies to your center’s number, in one place» → 4.2: feat.whatsapp-chat.thread-phone · «Your team answers with the center’s number» → 4: end card |
| chat | en | 30 s | 2.5: «Parents’ replies in one inbox» → 6: feat.whatsapp-chat.inbox · «Every reply in one place» «Your team answers with the center’s number» → 6: feat.whatsapp-chat.absence-reply · «With the student linked to each number» → 5: feat.whatsapp-chat.list-phone · «Assign a chat to a colleague, then close it» → 6: feat.whatsapp-chat.thread-phone · «Photos, documents and voice messages» «Teachers never see the chats» → 4.5: end card |
| allinone | ar | 15 s | 2: «من الحضور حتى رسالة ولي الأمر» → 2.2: feat.attendance.cards · «الحضور بالبطاقة» → 2.2: feat.reception.card · «التحصيل والإيصال» → 2.2: feat.marks.results-phone · «الدرجات والنتائج» → 2.2: feat.whatsapp-chat.inbox · «واتساب من رقم مركزك» → 4.2: end card + price |
| allinone | en | 15 s | 2: «From attendance to the parent’s message» → 2.2: feat.attendance.cards · «Card attendance» → 2.2: feat.reception.card · «Fees and receipts» → 2.2: feat.marks.results-phone · «Marks and results» → 2.2: feat.whatsapp-chat.inbox · «WhatsApp from your number» → 4.2: end card + price |
| allinone | ar | 30 s | 2.5: «من الحضور حتى رسالة ولي الأمر» → 2.8: feat.attendance.cards · «بطاقات الطلاب والحضور الذاتي» → 2.8: feat.reception.card · «التحصيل وطباعة الإيصال» → 2.8: feat.payments.student · «خطط الدفع والأقساط» → 2.8: feat.marks.scores · «التسميع والواجب والاختبارات» → 2.8: feat.whatsapp-business.ticks · «رسائل واتساب من رقم مركزك» → 2.8: feat.center-website.public · «موقع لمركزك» → 2.8: feat.portal.student-phone · «بوابة لأولياء الأمور» → 2.8: feat.roles.roles · «الأدوار والصلاحيات» → 5.1: end card + price |
| allinone | en | 30 s | 2.5: «From attendance to the parent’s message» → 2.8: feat.attendance.cards · «Student cards and self check-in» → 2.8: feat.reception.card · «Collect and print the receipt» → 2.8: feat.payments.student · «Payment plans and installments» → 2.8: feat.marks.scores · «Recitation, homework and exams» → 2.8: feat.whatsapp-business.ticks · «WhatsApp from your center’s number» → 2.8: feat.center-website.public · «A website for your center» → 2.8: feat.portal.student-phone · «A portal for parents» → 2.8: feat.roles.roles · «Roles and permissions» → 5.1: end card + price |
| books | ar | 15 s | 2.4: «الكتب والمذكرات من شاشة الاستقبال» → 4.6: feat.books.pos · «امسح بطاقة الطالب فتظهر نسخه المجانية» → 4: feat.books.items · «والمخزون محسوب لكل صنف» → 4: end card |
| books | en | 15 s | 2.4: «Books and handouts at your front desk» → 4.6: feat.books.pos · «Scan the card: their free copies show» → 4: feat.books.items · «And the stock is kept for every item» → 4: end card |
| books | ar | 30 s | 2.5: «الكتب والمذكرات من شاشة الاستقبال» → 5: feat.books.items · «أصناف برموزها الشريطية» → 4: feat.books.labels · «وملصقات تطبعها بنفسك» → 4.5: feat.books.receive · «استلام البضاعة بتكلفتها» → 5.5: feat.books.pos · «النسخ المجانية والبيع من شاشة الاستقبال» «ثم «تحصيل وطباعة»» → 4: feat.books.reports · «وتقارير المخزون والمبيعات» → 4.5: end card |
| books | en | 30 s | 2.5: «Books and handouts at your front desk» → 5: feat.books.items · «Items with their barcodes» → 4: feat.books.labels · «And labels you print yourself» → 4.5: feat.books.receive · «Receive goods with their cost» → 5.5: feat.books.pos · «Free copies and sales at the front desk» «Then “Collect and print”» → 4: feat.books.reports · «And stock and sales reports» → 4.5: end card |
| accounting | ar | 15 s | 2.4: «حسابات مركزك تُسجَّل تلقائيًا» → 4.6: feat.accounting.pos-shift · «وردية صندوق لكل موظف استقبال» → 4: feat.accounting.dashboard · «وصافي ربح الشهر على الصفحة الرئيسية» → 4: end card |
| accounting | en | 15 s | 2.4: «Your center’s accounts, posted for you» → 4.6: feat.accounting.pos-shift · «A cash shift for every front-desk user» → 4: feat.accounting.dashboard · «And this month’s net profit on your home page» → 4: end card |
| accounting | ar | 30 s | 2.5: «حسابات مركزك تُسجَّل تلقائيًا» → 4.5: feat.accounting.pos-shift · «وردية الصندوق وتقريرها في الاستقبال» → 5: feat.accounting.cash-panel · ««إيرادات ومصروفات أخرى» بإذن مطبوع» «وما يتجاوز الحد اليومي ينتظر الاعتماد» → 4: feat.accounting.expenses · «وكل مصروف ببنده وحالته» → 5: feat.accounting.income-statement · «قائمة الدخل مقارنةً بالشهر السابق» → 4.5: feat.accounting.dashboard · «وصافي ربح الشهر والنقدية في الخزائن» → 4.5: end card |
| accounting | en | 30 s | 2.5: «Your center’s accounts, posted for you» → 4.5: feat.accounting.pos-shift · «The cash shift and its report at the desk» → 5: feat.accounting.cash-panel · «“Other income and expenses”, with a voucher» «Over the daily limit, it waits for approval» → 4: feat.accounting.expenses · «Every expense with its category and status» → 5: feat.accounting.income-statement · «The income statement against last month» → 4.5: feat.accounting.dashboard · «And this month’s net profit and the cash on hand» → 4.5: end card |
| camera | ar | 15 s | 2.4: «لا يوجد قارئ؟ امسح بالكاميرا» → 4.6: feat.reception.camera · «اضغط «مسح بالكاميرا» في شاشة الاستقبال» → 4: feat.reception.camera-scan · «ووجّه الكاميرا إلى بطاقة الطالب» → 4: end card |
| camera | en | 15 s | 2.4: «No scanner? Scan with the camera» → 4.6: feat.reception.camera · «Press “Scan with camera” at the front desk» → 4: feat.reception.camera-scan · «And point it at the student’s card» → 4: end card |
| camera | ar | 30 s | 2.5: «لا يوجد قارئ؟ امسح بالكاميرا» → 4.5: feat.reception.camera · ««مسح بالكاميرا» في شاشة الاستقبال» → 5: feat.reception.camera-scan · «رمز QR أو الرمز الشريطي على البطاقة» → 4.5: feat.reception.camera-scan · «وبكاميرا الهاتف أو الجهاز اللوحي» → 4.5: feat.reception.card · «ثم التحصيل والحضور من بطاقة الطالب» → 4.5: feat.books.pos · «ورموز الكتب الشريطية في تبويب «الكتب»» → 4.5: end card |
| camera | en | 30 s | 2.5: «No scanner? Scan with the camera» → 4.5: feat.reception.camera · «“Scan with camera” on the reception screen» → 5: feat.reception.camera-scan · «The card’s QR code or its barcode» → 4.5: feat.reception.camera-scan · «With a phone’s or a tablet’s camera too» → 4.5: feat.reception.card · «Then collect and check in from the card» → 4.5: feat.books.pos · «And book barcodes in the “Books” tab» → 4.5: end card |
| start | ar | 15 s | 2.4: «ابدأ مركزك خطوة بخطوة» → 4.6: help.guided-tours.step4 · «سبع خطوات على الصفحة الرئيسية» → 4: help.guided-tours.step5 · «و«أرني كيف» ترشدك وأنت تنفذ» → 4: end card |
| start | en | 15 s | 2.4: «Set up your center step by step» → 4.6: help.guided-tours.step4 · «Seven steps on your home page» → 4: help.guided-tours.step5 · «And “Show me how” guides you through» → 4: end card |
| start | ar | 30 s | 2.5: «ابدأ مركزك خطوة بخطوة» → 4.5: help.guided-tours.step1 · ««الجولة الترحيبية» عند أول دخول» → 4: help.guided-tours.step2 · «وجولة قصيرة في كل شاشة أول مرة» → 5.5: help.guided-tours.step4 · «سبع خطوات لتجهيز مركزك» «والتقدم يُحدَّث تلقائيًا» → 4.5: help.guided-tours.step5 · ««أرني كيف» ترشدك وأنت تنفذ بنفسك» → 4.5: help.guided-tours.step6 · «وللبوابة جولاتها على هاتف ولي الأمر» → 4.5: end card |
| start | en | 30 s | 2.5: «Set up your center step by step» → 4.5: help.guided-tours.step1 · «The “Welcome tour” at your first sign-in» → 4: help.guided-tours.step2 · «And a short tour of each new screen» → 5.5: help.guided-tours.step4 · «Seven steps to set up your center» «Progress updates on its own» → 4.5: help.guided-tours.step5 · «“Show me how” guides you as you do it» → 4.5: help.guided-tours.step6 · «And the portal has tours of its own» → 4.5: end card |
<!-- /gen:storyboards -->

## 4. Ad copy

Counted in Unicode code points (a tanween or a shadda counts; Google counts Arabic one per character). The full
tables: `docs/campaigns/meta-ads.csv`, `google-rsa.csv`, `google-assets.csv`, `tiktok-ads.csv`.

### 4.1 Meta (Facebook and Instagram)

Headline ≤ 40 (shown ≈ 27–40), description ≤ 30 (shown in few placements), primary text: the first ≈ 125 characters
show before «… See more», so every primary text opens with the benefit. One ad = one concept with **placement asset
customization**: the 4:5 image (or the 1:1 video) for the feeds, the 9:16 version for Stories and Reels, the 1.91:1
image for the right column. CTA buttons: «Learn more» on Traffic, «Sign up» on Leads, «Send WhatsApp message» on
Click-to-WhatsApp.

<!-- gen:meta-copy -->
| Concept | Lang | Headline | Primary text | Description | Landing |
|---|---|---|---|---|---|
| WhatsApp messages with delivered / read ticks | AR | رسائل أولياء الأمور من رقم مركزك | أرسل رسائل الغياب والمستحقات والدرجات إلى أولياء الأمور بضغطة واحدة من رقم مركزك على واتساب للأعمال، وتابع حالة كل رسالة: تم التسليم، تمت القراءة. وتصل ردودهم إلى «محادثات واتساب» داخل النظام. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | تجربة مجانية 14 يومًا | /p/whatsapp-messages |
| WhatsApp messages with delivered / read ticks | EN | Parent messages from your own number | Send absence, fee and marks messages to parents in one tap from your center’s own WhatsApp Business number, and see each message’s status: delivered, read. Their replies reach the WhatsApp inbox inside the system. Try ECMS Pro free for 14 days, no payment details. | 14-day free trial | /en/p/whatsapp-messages |
| Attendance with student cards and the self check-in device | AR | الحضور بمسح بطاقة الطالب | سجّل الحضور بمسح بطاقة الطالب: كشف لكل حصة بأربع حالات، وجهاز حضور ذاتي عند باب المركز، وبطاقات بشعار مركزك ورمز QR ورمز شريطي. وتصل رسالة الغياب إلى ولي الأمر من رقم مركزك. جرّب ECMS Pro مجانًا 14 يومًا. | بطاقات برمز QR وحضور ذاتي | /p/attendance-reception |
| Attendance with student cards and the self check-in device | EN | Attendance with a card scan | Take attendance with a card scan: a register for every session with four statuses, a self check-in device at your door, and student cards with your logo, a QR code and a barcode. The absence message reaches the parent from your center’s number. Try ECMS Pro free for 14 days. | QR cards and self check-in | /en/p/attendance-reception |
| Fees, installments and thermal receipts | AR | حصّل الرسوم واطبع الإيصال فورًا | من شاشة الاستقبال: امسح بطاقة الطالب فيظهر المستحق، ثم حصّل واطبع إيصالًا حراريًا مرقّمًا برمز QR. الاشتراكات الشهرية والأقساط والمتأخرات محسوبة لكل طالب، والمدرس لا يرى المبالغ. جرّب ECMS Pro مجانًا 14 يومًا. | الأقساط والمتأخرات لكل طالب | /p/fees-receipts |
| Fees, installments and thermal receipts | EN | Collect fees, print the receipt at once | At the reception screen, scan a student’s card to see what is due, then collect and print a numbered thermal receipt with a QR code. Monthly fees, installments and overdue amounts are tracked for every student, and teachers never see the money. Try ECMS Pro free for 14 days. | Installments and overdue fees | /en/p/fees-receipts |
| A website for the center | AR | موقع لمركزك تحرره بنفسك | أنشئ موقعًا لمركزك من بياناته وحرره بنفسك: المجموعات ومواعيدها والمدرسون، ونموذج يصل إليك طلبَ التحاق. أربعة تصميمات جاهزة، بالعربية والإنجليزية، على رابط مركزك أو نطاقك الخاص، والموقع مشمول في الباقة. جرّب ECMS Pro مجانًا 14 يومًا. | مشمول في الباقة | /p/center-website |
| A website for the center | EN | A website for your center, edited by you | Build a website for your center from its own data and edit it yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry. Four ready designs, in Arabic and English, on your center’s address or your own domain, included in the plan. Try ECMS Pro free for 14 days. | Included in the plan | /en/p/center-website |
| The student and guardian portal | AR | بوابة لأولياء الأمور على الهاتف | يدخل ولي الأمر برقم محموله ورمز تحقق يصله عبر واتساب، فيتابع الحضور والدرجات والنتائج المنشورة والمواعيد من هاتفه، دون مكالمات. ويختار مركزك ما يظهر في البوابة. جرّب ECMS Pro مجانًا 14 يومًا. | الحضور والدرجات والمواعيد | /features/portal |
| The student and guardian portal | EN | A portal for parents, on their phone | Parents sign in with their mobile number and a verification code sent on WhatsApp, then follow attendance, marks, published results and the schedule from their phone, with no phone calls. Your center chooses what the portal shows. Try ECMS Pro free for 14 days. | Attendance, marks, schedule | /en/features/portal |
| All in one system, 14 days free | AR | مركزك التعليمي في نظام واحد | الحضور والتحصيل والدرجات ورسائل واتساب وموقع المركز وبوابة أولياء الأمور في نظام واحد، يعمل في المتصفح على الكمبيوتر والهاتف دون تثبيت. الباقة الأساسية: 1,140 ج.م شهريًا أو 11,400 ج.م سنويًا، شاملة ضريبة القيمة المضافة. ابدأ تجربتك المجانية لمدة 14 يومًا، دون بيانات دفع. | تجربة مجانية 14 يومًا | / |
| All in one system, 14 days free | EN | Your whole center in one system | Attendance, fees, marks, WhatsApp messages, a center website and a parent portal in one system that runs in the browser on a computer or a phone, with nothing to install. The Basic plan: EGP 1,140 a month or EGP 11,400 a year, VAT included. Start your 14-day free trial, no payment details. | 14-day free trial | /en |
| Courses, quizzes and protected video (the Learning plan) | AR | مقررات وفيديو محمي لطلاب مركزك | انشر لطلاب مركزك مقررات ودروسًا واختبارات إلكترونية بتصحيح تلقائي في بوابة المركز، ودروس فيديو محمية: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو. باقة التعلّم: 1,640 ج.م شهريًا، شاملة الضريبة، ومساحة تعلّم إضافية 5 جيجابايت بـ150 ج.م شهريًا. جرّب ECMS Pro مجانًا 14 يومًا. | باقة التعلّم 1,640 ج.م شهريًا | /p/learning-video |
| Courses, quizzes and protected video (the Learning plan) | EN | Courses and protected video for students | Publish online courses, lessons and auto-graded quizzes for your students in your center’s portal, and protected video lessons: encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video. The Learning plan: EGP 1,640 a month, VAT included; Extra learning storage 5 GB for EGP 150 a month. Try ECMS Pro free for 14 days. | Learning plan, EGP 1,640/month | /en/p/learning-video |
| Marks, exams and the results link | AR | الدرجات والنتائج لولي الأمر | سجّل التسميع والواجب في كشف الحصة، وارصد درجات الاختبارات وانشر نتائجها متى أردت. ويصل إلى ولي الأمر رابط نتائج خاص بكل طالب عبر واتساب، فيتابع الحضور والدرجات من هاتفه. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | رابط نتائج لكل طالب | /features/marks |
| Marks, exams and the results link | EN | Marks and results for parents | Enter recitation and homework on the session register, record exam scores and publish the results when you choose. Every student gets a private results link that reaches the parent on WhatsApp, to follow attendance and marks from their phone. Try ECMS Pro free for 14 days, no payment details. | A results link per student | /en/features/marks |
| Groups, schedules and master data | AR | المجموعات والمواعيد والحصص | أنشئ المجموعة بمادتها ومدرسها وصفها وقاعتها، وأضف مواعيدها الأسبوعية، فتُنشأ حصصها تلقائيًا وتظهر في كشف الحضور وعلى الصفحة الرئيسية، وينبّهك النظام إن تداخل موعدان. والمدرسون والمواد والصفوف والقاعات في «البيانات الأساسية». جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | حصص تُنشأ من المواعيد | /features/groups-schedules |
| Groups, schedules and master data | EN | Groups, schedules and sessions | Create a group with its subject, teacher, grade and room, add its weekly schedule, and its sessions are created for you, ready on the attendance register and the home page; the system warns you when two times overlap. Teachers, subjects, grades and rooms live in the master data. Try ECMS Pro free for 14 days, no payment details. | Sessions from your schedule | /en/features/groups-schedules |
| Roles, permissions, Excel import and the center address | AR | لكل مستخدم ما يحتاجه فقط | لكل مستخدم دوره، ولكل دور صلاحياته في كل شاشة: المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، والمدرس لا يرى المبالغ. انقل بيانات مركزك من ملفات إكسل وراجعها قبل الحفظ، وصدّر أي قائمة، على رابط مركزك الخاص. جرّب ECMS Pro مجانًا 14 يومًا. | الأدوار والاستيراد من إكسل | /features/roles |
| Roles, permissions, Excel import and the center address | EN | Every user gets just what they need | Every user gets a role, and every role its permissions on each screen: owner, administrator, secretary, accountant, teacher and assistant, and teachers never see the money. Bring your center’s data over from Excel, review it before saving, and export any list, on your center’s own address. Try ECMS Pro free for 14 days. | Roles, Excel import, export | /en/features/roles |
| WhatsApp chats: every reply in one inbox | AR | ردود أولياء الأمور في صندوق واحد | ردود أولياء الأمور والطلاب على رقم مركزك تصل إلى صندوق واحد داخل النظام: يرى فريقك الطالب المرتبط بكل رقم، ويسند المحادثة إلى زميل، ويرد برقم المركز دون هواتف شخصية. ولا تظهر المحادثات للمدرسين. جرّب ECMS Pro مجانًا 14 يومًا. | يرد فريقك برقم المركز | /features/whatsapp-chat |
| WhatsApp chats: every reply in one inbox | EN | Parents’ replies in one inbox | Replies from parents and students to your center’s number reach one inbox inside the system: your team sees the student linked to each number, assigns the chat to a colleague and answers with the center’s number, with no personal phones. Teachers never see the chats. Try ECMS Pro free for 14 days. | One inbox for your team | /en/features/whatsapp-chat |
| Every feature in one system, 14 days free | AR | من الحضور حتى رسالة ولي الأمر | الحضور بالبطاقة والحضور الذاتي، والتحصيل والإيصالات، والدرجات والنتائج، ورسائل واتساب والمحادثات، وموقع المركز وبوابة أولياء الأمور، والأدوار والاستيراد من إكسل: كلها في نظام واحد يعمل في المتصفح. الباقة الأساسية: 1,140 ج.م شهريًا، شاملة الضريبة. جرّب كل المزايا مجانًا 14 يومًا، دون بيانات دفع. | كل المزايا 14 يومًا مجانًا | / |
| Every feature in one system, 14 days free | EN | From attendance to the parent’s message | Card attendance and self check-in, fees and receipts, marks and results, WhatsApp messages and chats, a center website and a parent portal, roles and Excel import: all in one system that runs in the browser. The Basic plan: EGP 1,140 a month, VAT included. Try every feature free for 14 days, no payment details. | Every feature, 14 days free | /en |
| Books and handouts: stock, sales and free copies at the reception | AR | الكتب والمذكرات من شاشة الاستقبال | سجّل كتب مركزك ومذكراته برموزها الشريطية، واستلمها في المخزن، ثم بِعها أو سلّم النسخ المجانية لطلاب المجموعات من شاشة الاستقبال بمسح بطاقة الطالب. يسدد المبلغ الكتب وحدها، والمخزون والتقارير أمامك. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | نسخة مجانية لكل طالب مشترك | /p/books |
| Books and handouts: stock, sales and free copies at the reception | EN | Books and handouts at your front desk | Add your center’s books and handouts with their barcodes, receive them into stock, then sell them or hand free copies to your groups’ students at the reception screen with a card scan. The money pays the books only, and the stock and reports stay in view. Try ECMS Pro free for 14 days, no payment details. | Free copies for your students | /en/p/books |
| Accounting: the cash drawer shift, expenses with approval and the financial reports | AR | حسابات مركزك تُسجَّل تلقائيًا | كل تحصيل ومصروف واسترداد في مركزك يُسجَّل قيدًا مزدوجًا تلقائيًا. افتح «وردية الصندوق» في شاشة الاستقبال وأغلقها بعدّ النقدية، وسجّل المصروفات بحد يومي لكل موظف وما يتجاوزه ينتظر اعتمادك، وراجع «قائمة الدخل» و«ميزان المراجعة» في أي وقت. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | قائمة الدخل في أي وقت | /p/accounting |
| Accounting: the cash drawer shift, expenses with approval and the financial reports | EN | Your center’s accounts, posted for you | Every payment, expense and refund at your center is posted as a double-entry journal entry, automatically. Open the cash shift at the reception screen and close it with a cash count, record expenses with a daily limit per cashier, with anything over it waiting for your approval, and check the income statement and the trial balance any time. Try ECMS Pro free for 14 days, no payment details. | The income statement, any time | /en/p/accounting |
| Scan with the camera: student cards and book barcodes without a scanner | AR | امسح بطاقة الطالب بكاميرا جهازك | لا يوجد قارئ رموز في الاستقبال؟ اضغط «مسح بالكاميرا» في شاشة الاستقبال، ووجّه كاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول إلى بطاقة الطالب، رمز QR أو الرمز الشريطي، فتظهر بطاقته. وتقرأ الكاميرا رموز الكتب الشريطية في تبويب «الكتب». جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | دون قارئ رموز | /features/reception |
| Scan with the camera: student cards and book barcodes without a scanner | EN | Scan student cards with your camera | No scanner at the front desk? Press “Scan with camera” on the reception screen and point a phone’s, a tablet’s or a laptop’s camera at the student’s card, its QR code or its barcode, and their card opens. The camera reads book barcodes in the “Books” tab too. Try ECMS Pro free for 14 days, no payment details. | No scanner needed | /en/features/reception |
| Guided tours and «Set up your center step by step» | AR | ابدأ مركزك خطوة بخطوة | يرشدك ECMS Pro من أول دخول: «الجولة الترحيبية»، وجولة قصيرة في كل شاشة أول مرة تفتحها، وعلى الصفحة الرئيسية «ابدأ مركزك خطوة بخطوة» بسبع خطوات، لكل خطوة زر يفتح شاشتها، وبجوارها «أرني كيف» ترشدك وأنت تنفذها. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع. | جولة إرشادية في كل شاشة | /features/dashboard |
| Guided tours and «Set up your center step by step» | EN | Set up your center step by step | ECMS Pro guides you from your first sign-in: the “Welcome tour”, a short tour of each screen the first time you open it, and on the home page “Set up your center step by step”, seven steps, each with a button to its screen and “Show me how” beside it to guide you while you do it. Try ECMS Pro free for 14 days, no payment details. | A guided tour of every screen | /en/features/dashboard |
| Retargeting | AR | ابدأ تجربتك المجانية | هل لديك سؤال عن ECMS Pro؟ تحدّث مع فريق المبيعات عبر واتساب، أو ابدأ تجربتك المجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع. | دون بيانات دفع | /pricing |
| Retargeting | EN | Start your free trial | Questions about ECMS Pro? Talk to our sales team on WhatsApp, or start your 14-day free trial with every feature, no payment details. | No payment details | /en/pricing |
<!-- /gen:meta-copy -->

Ads by campaign (the ad's name is its `utm_content`):

<!-- gen:meta-ads -->
| Ad name (= utm_content) | Campaign | Phase | Copy | CTA | Assets (feed first) | Landing |
|---|---|---|---|---|---|---|
| wa-v15_1x1_v1 | p7_traffic_owners_202611 | weeks 1-2 | wa (ar) | Learn more | whatsapp_ar_1080x1080_15s.mp4, whatsapp_ar_1080x1920_15s.mp4 | /p/whatsapp-messages |
| attend-v15_1x1_v1 | p7_traffic_owners_202611 | weeks 1-2 | attend (ar) | Learn more | attendance_ar_1080x1080_15s.mp4, attendance_ar_1080x1920_15s.mp4 | /p/attendance-reception |
| fees-img_4x5_v1 | p7_traffic_owners_202611 | weeks 1-2 | fees (ar) | Learn more | fees_ar_1080x1350.png, fees_ar_1080x1920.png, fees_ar_1080x1080.png, fees_ar_1200x628.png | /p/fees-receipts |
| trial-img_4x5_v1 | p7_traffic_owners_202611 | weeks 1-2 | trial (ar) | Learn more | trial_ar_1080x1350.png, trial_ar_1080x1920.png, trial_ar_1080x1080.png, trial_ar_1200x628.png | / |
| wa-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | wa (ar) | Sign up | whatsapp_ar_1080x1080_15s.mp4, whatsapp_ar_1080x1920_15s.mp4 | /p/whatsapp-messages |
| attend-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | attend (ar) | Sign up | attendance_ar_1080x1080_15s.mp4, attendance_ar_1080x1920_15s.mp4 | /p/attendance-reception |
| fees-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | fees (ar) | Sign up | fees_ar_1080x1350.png, fees_ar_1080x1920.png, fees_ar_1080x1080.png, fees_ar_1200x628.png | /p/fees-receipts |
| trial-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | trial (ar) | Sign up | trial_ar_1080x1350.png, trial_ar_1080x1920.png, trial_ar_1080x1080.png, trial_ar_1200x628.png | / |
| site-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | site (ar) | Sign up | website_ar_1080x1350.png, website_ar_1080x1920.png, website_ar_1080x1080.png, website_ar_1200x628.png | /p/center-website |
| portal-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | portal (ar) | Sign up | portal_ar_1080x1350.png, portal_ar_1080x1920.png, portal_ar_1080x1080.png, portal_ar_1200x628.png | /features/portal |
| fees-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | fees (ar) | Sign up | fees_ar_1080x1080_15s.mp4, fees_ar_1080x1920_15s.mp4 | /p/fees-receipts |
| trial-img_4x5_v1 | p7_leads_retarget_202611 | weeks 3-4 | retarget (ar) | Sign up | trial_ar_1080x1350.png, trial_ar_1080x1920.png, trial_ar_1080x1080.png, trial_ar_1200x628.png | /pricing |
| trial-v15_1x1_v1 | p7_leads_retarget_202611 | weeks 3-4 | retarget (ar) | Sign up | trial_ar_1080x1080_15s.mp4, trial_ar_1080x1920_15s.mp4 | /pricing |
| wa-img_4x5_v1 | p7_leads_retarget_202611 | weeks 3-4 | wa (ar) | Sign up | whatsapp_ar_1080x1350.png, whatsapp_ar_1080x1920.png, whatsapp_ar_1080x1080.png, whatsapp_ar_1200x628.png | /p/whatsapp-messages |
| wa-v15-en_1x1_v1 | p7_leads_owners-en_202612 | month 2 | wa (en) | Sign up | whatsapp_en_1080x1080_15s.mp4, whatsapp_en_1080x1920_15s.mp4 | /en/p/whatsapp-messages |
| trial-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | trial (en) | Sign up | trial_en_1080x1350.png, trial_en_1080x1920.png, trial_en_1080x1080.png, trial_en_1200x628.png | /en |
| fees-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | fees (en) | Sign up | fees_en_1080x1350.png, fees_en_1080x1920.png, fees_en_1080x1080.png, fees_en_1200x628.png | /en/p/fees-receipts |
| attend-v15_1x1_v1 | p7_leads_teachers_202612 | month 2 | attend (ar) | Sign up | attendance_ar_1080x1080_15s.mp4, attendance_ar_1080x1920_15s.mp4 | /p/attendance-reception |
| portal-img_4x5_v1 | p7_leads_teachers_202612 | month 2 | portal (ar) | Sign up | portal_ar_1080x1350.png, portal_ar_1080x1920.png, portal_ar_1080x1080.png, portal_ar_1200x628.png | /features/portal |
| trial-v15_1x1_v1 | p7_leads_lookalike_202612 | month 2 | trial (ar) | Sign up | trial_ar_1080x1080_15s.mp4, trial_ar_1080x1920_15s.mp4 | / |
| site-v15_1x1_v1 | p7_leads_lookalike_202612 | month 2 | site (ar) | Sign up | website_ar_1080x1080_15s.mp4, website_ar_1080x1920_15s.mp4 | /p/center-website |
| trial-img-ctwa_4x5_v1 | p7_contact_retarget_202612 | month 2 | retarget (ar) | Send WhatsApp message | trial_ar_1080x1350.png, trial_ar_1080x1920.png, trial_ar_1080x1080.png, trial_ar_1200x628.png | WhatsApp +20 11 25353363 |
| learn-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | learn (ar) | Sign up | learning_ar_1080x1350.png, learning_ar_1080x1920.png, learning_ar_1080x1080.png, learning_ar_1200x628.png | /p/learning-video |
| learn-v15_1x1_v1 | p7_leads_owners_202612 | month 2 | learn (ar) | Sign up | learning_ar_1080x1080_15s.mp4, learning_ar_1080x1920_15s.mp4 | /p/learning-video |
| learn-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | learn (en) | Sign up | learning_en_1080x1350.png, learning_en_1080x1920.png, learning_en_1080x1080.png, learning_en_1200x628.png | /en/p/learning-video |
| portal-v15_1x1_v1 | p7_leads_owners_202612 | month 2 | portal (ar) | Sign up | portal_ar_1080x1080_15s.mp4, portal_ar_1080x1920_15s.mp4 | /features/portal |
| marks-v15_1x1_v1 | p7_leads_owners_202612 | month 2 | marks (ar) | Sign up | marks_ar_1080x1080_15s.mp4, marks_ar_1080x1920_15s.mp4 | /features/marks |
| chat-v15_1x1_v1 | p7_leads_owners_202612 | month 2 | chat (ar) | Sign up | chat_ar_1080x1080_15s.mp4, chat_ar_1080x1920_15s.mp4 | /features/whatsapp-chat |
| all-v15_1x1_v1 | p7_leads_owners_202612 | month 2 | allinone (ar) | Sign up | allinone_ar_1080x1080_15s.mp4, allinone_ar_1080x1920_15s.mp4 | / |
| groups-img_4x5_v1 | p7_leads_owners_202612 | month 2 | groups (ar) | Sign up | groups_ar_1080x1350.png, groups_ar_1080x1920.png, groups_ar_1080x1080.png, groups_ar_1200x628.png | /features/groups-schedules |
| team-img_4x5_v1 | p7_leads_owners_202612 | month 2 | team (ar) | Sign up | team_ar_1080x1350.png, team_ar_1080x1920.png, team_ar_1080x1080.png, team_ar_1200x628.png | /features/roles |
| all-v15-en_1x1_v1 | p7_leads_owners-en_202612 | month 2 | allinone (en) | Sign up | allinone_en_1080x1080_15s.mp4, allinone_en_1080x1920_15s.mp4 | /en |
| books-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | books (ar) | Sign up | books_ar_1080x1080_15s.mp4, books_ar_1080x1920_15s.mp4 | /p/books |
| books-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | books (ar) | Sign up | books_ar_1080x1350.png, books_ar_1080x1920.png, books_ar_1080x1080.png, books_ar_1200x628.png | /p/books |
| books-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | books (en) | Sign up | books_en_1080x1350.png, books_en_1080x1920.png, books_en_1080x1080.png, books_en_1200x628.png | /en/p/books |
| accounting-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | accounting (ar) | Sign up | accounting_ar_1080x1080_15s.mp4, accounting_ar_1080x1920_15s.mp4 | /p/accounting |
| accounting-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | accounting (ar) | Sign up | accounting_ar_1080x1350.png, accounting_ar_1080x1920.png, accounting_ar_1080x1080.png, accounting_ar_1200x628.png | /p/accounting |
| accounting-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | accounting (en) | Sign up | accounting_en_1080x1350.png, accounting_en_1080x1920.png, accounting_en_1080x1080.png, accounting_en_1200x628.png | /en/p/accounting |
| camera-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | camera (ar) | Sign up | camera_ar_1080x1080_15s.mp4, camera_ar_1080x1920_15s.mp4 | /features/reception |
| camera-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | camera (ar) | Sign up | camera_ar_1080x1350.png, camera_ar_1080x1920.png, camera_ar_1080x1080.png, camera_ar_1200x628.png | /features/reception |
| camera-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | camera (en) | Sign up | camera_en_1080x1350.png, camera_en_1080x1920.png, camera_en_1080x1080.png, camera_en_1200x628.png | /en/features/reception |
| start-v15_1x1_v1 | p7_leads_owners_202611 | weeks 3-4 | start (ar) | Sign up | start_ar_1080x1080_15s.mp4, start_ar_1080x1920_15s.mp4 | /features/dashboard |
| start-img_4x5_v1 | p7_leads_owners_202611 | weeks 3-4 | start (ar) | Sign up | start_ar_1080x1350.png, start_ar_1080x1920.png, start_ar_1080x1080.png, start_ar_1200x628.png | /features/dashboard |
| start-img-en_4x5_v1 | p7_leads_owners-en_202612 | month 2 | start (en) | Sign up | start_en_1080x1350.png, start_en_1080x1920.png, start_en_1080x1080.png, start_en_1200x628.png | /en/features/dashboard |
<!-- /gen:meta-ads -->

**Click-to-WhatsApp (optional, month 2, inside the retargeting share):** objective Engagement or Leads with the
destination «WhatsApp», the Page linked to the WhatsApp Business account of +20 11 25353363, the greeting
«مرحبًا، أريد معرفة المزيد عن ECMS Pro لمركزي.». It never reaches the site, so no UTM and no pixel: Meta reports
«messaging conversations started»; the sales team records the source in the lead it creates in the console.

### 4.2 Google Search: responsive search ads

One RSA per ad group: 15 headlines ≤ 30, 4 descriptions ≤ 90, 2 display paths ≤ 15 (no spaces). No headline pinned
(let Google combine them) except, if the owner wants the brand always first, pin «ECMS Pro» in the brand ad group.

<!-- gen:rsa -->
| Ad group | Lang | Landing | Display path | Headlines (≤ 30) | Longest | Descriptions (≤ 90) | Longest |
|---|---|---|---|---|---|---|---|
| software | ar | / | إدارة-المراكز / التعليمية | 15 | 30 | 4 | 82 |
| attendance | ar | /p/attendance-reception | الحضور / بطاقة-الطالب | 15 | 29 | 4 | 83 |
| fees | ar | /p/fees-receipts | الرسوم / الإيصالات | 15 | 28 | 4 | 84 |
| whatsapp | ar | /p/whatsapp-messages | رسائل-واتساب / أولياء-الأمور | 15 | 27 | 4 | 86 |
| website | ar | /p/center-website | موقع-المركز / تصميمات | 15 | 27 | 4 | 79 |
| pricing | ar | /pricing | الأسعار / الباقة | 15 | 29 | 4 | 85 |
| brand | ar | / | ECMS-Pro | 15 | 30 | 4 | 83 |
| marks | ar | /features/marks | الدرجات / النتائج | 15 | 27 | 4 | 80 |
| groups | ar | /features/groups-schedules | المجموعات / المواعيد | 15 | 26 | 4 | 84 |
| chat | ar | /features/whatsapp-chat | محادثات-واتساب / الفريق | 15 | 26 | 4 | 79 |
| books | ar | /p/books | الكتب / المذكرات | 15 | 29 | 4 | 81 |
| accounting | ar | /p/accounting | الحسابات / الخزينة | 15 | 29 | 4 | 83 |
| camera | ar | /features/reception | الاستقبال / الكاميرا | 15 | 29 | 4 | 83 |
| start | ar | /features/dashboard | ابدأ-مركزك / خطوة-بخطوة | 15 | 29 | 4 | 81 |
| en-software | en | /en | center-software / free-trial | 15 | 29 | 4 | 88 |
<!-- /gen:rsa -->

The two broadest ad groups in full (every other one: `docs/campaigns/google-rsa.csv`):

<!-- gen:rsa-sample -->
**software** (/)

| # | Headline | Chars |
|---|---|---|
| 1 | برنامج إدارة المراكز التعليمية | 30 |
| 2 | نظام متكامل لإدارة مركزك | 24 |
| 3 | جرّب ECMS Pro مجانًا 14 يومًا | 29 |
| 4 | دون بيانات دفع للبدء | 20 |
| 5 | الحضور والتحصيل في نظام واحد | 28 |
| 6 | رسائل واتساب من رقم مركزك | 25 |
| 7 | إيصال حراري برمز QR | 19 |
| 8 | بوابة لأولياء الأمور | 20 |
| 9 | موقع لمركزك مشمول في الباقة | 27 |
| 10 | 1,140 ج.م شهريًا شاملة الضريبة | 30 |
| 11 | يعمل على الكمبيوتر والهاتف | 26 |
| 12 | بالعربية والإنجليزية | 20 |
| 13 | قاعدة بيانات مستقلة لكل مركز | 28 |
| 14 | المدرس لا يرى المبالغ | 21 |
| 15 | استورد طلابك من ملف إكسل | 24 |

| # | Description | Chars |
|---|---|---|
| 1 | سجّل الحضور بمسح البطاقة، وحصّل الرسوم واطبع الإيصال، وأرسل الغياب لأولياء الأمور. | 82 |
| 2 | الباقة الأساسية: 1,140 ج.م شهريًا أو 11,400 ج.م سنويًا، شاملة الضريبة. | 70 |
| 3 | تجربة مجانية 14 يومًا بكل المزايا، دون بيانات دفع. يعمل في المتصفح دون تثبيت. | 77 |
| 4 | رسائل واتساب من رقم مركزك، وموقع للمركز، وبوابة لأولياء الأمور، كلها في الباقة. | 79 |

**en-software** (/en)

| # | Headline | Chars |
|---|---|---|
| 1 | Education Center Software | 25 |
| 2 | Tuition Center Management | 25 |
| 3 | Try ECMS Pro Free for 14 Days | 29 |
| 4 | No Payment Details to Start | 27 |
| 5 | Attendance With a Card Scan | 27 |
| 6 | Thermal Receipts With QR | 24 |
| 7 | WhatsApp From Your Own Number | 29 |
| 8 | A Portal for Parents | 20 |
| 9 | A Website for Your Center | 25 |
| 10 | EGP 1,140 a Month, VAT Incl. | 28 |
| 11 | Arabic and English | 18 |
| 12 | Runs in Your Browser | 20 |
| 13 | Two Plans, Flat Prices | 22 |
| 14 | Teachers Never See the Money | 28 |
| 15 | Import Students From Excel | 26 |

| # | Description | Chars |
|---|---|---|
| 1 | Take attendance with a card scan, collect fees, print receipts and message parents. | 83 |
| 2 | The Basic plan: EGP 1,140 a month or EGP 11,400 a year, VAT included. | 69 |
| 3 | Start a 14-day free trial with every feature and no payment details. Nothing to install. | 88 |
| 4 | WhatsApp from your center’s number, a center website and a parent portal, all included. | 87 |
<!-- /gen:rsa-sample -->

**Assets** (account level, `docs/campaigns/google-assets.csv`): 6 Arabic + 4 English sitelinks (text ≤ 25, two lines
≤ 35), 8 + 8 callouts (≤ 25), a structured snippet «Service catalog» with the 7 features, three price assets
(«الباقة الأساسية» 1,140 EGP / month, «الأساسية سنويًا» 11,400 EGP / year, «باقة التعلّم» 1,640 EGP / month), the business name «ECMS Pro», the logos
1:1 and 4:1 and the 1.91:1 / 1:1 images of the kit as image assets (business name, logo and images need the advertiser
verification to show).

### 4.3 TikTok

Ad text ≤ 100 characters, display name «ECMS Pro», the 9:16 videos (15 s for the test, 30 s in month 2), «Learn more».
The videos carry their own licensed music (§3.1, the owner's choice of 2026-10-24): upload them as they are and never
add music from TikTok's library; the captions still carry the message for viewers with the sound off.

<!-- gen:tiktok -->
| Ad name | Campaign | Phase | Ad text (≤ 100) | Chars | Video |
|---|---|---|---|---|---|
| wa-v15_9x16_v1 | p7_traffic_owners_202611 | weeks 3-4 | رسائل الغياب لأولياء الأمور من رقم مركزك، بحالة التسليم والقراءة. جرّبه مجانًا 14 يومًا. | 88 | whatsapp_ar_1080x1920_15s.mp4 |
| fees-v15_9x16_v1 | p7_traffic_owners_202611 | weeks 3-4 | امسح البطاقة وحصّل واطبع الإيصال من شاشة واحدة. جرّب ECMS Pro مجانًا 14 يومًا. | 78 | fees_ar_1080x1920_15s.mp4 |
| attend-v15_9x16_v1 | p7_traffic_owners_202611 | weeks 3-4 | الحضور بمسح بطاقة الطالب وجهاز حضور ذاتي عند الباب. جرّب ECMS Pro مجانًا 14 يومًا. | 82 | attendance_ar_1080x1920_15s.mp4 |
| trial-v15_9x16_v1 | p7_traffic_owners_202611 | weeks 3-4 | مركزك التعليمي في نظام واحد: الحضور والتحصيل والدرجات وواتساب. 14 يومًا مجانًا. | 79 | trial_ar_1080x1920_15s.mp4 |
| wa-v30_9x16_v1 | p7_traffic_owners_202612 | month 2 | رسائل الغياب لأولياء الأمور من رقم مركزك، بحالة التسليم والقراءة. جرّبه مجانًا 14 يومًا. | 88 | whatsapp_ar_1080x1920_30s.mp4 |
| site-v30_9x16_v1 | p7_traffic_owners_202612 | month 2 | موقع لمركزك تحرره بنفسك، مشمول في الباقة. جرّب ECMS Pro مجانًا 14 يومًا. | 72 | website_ar_1080x1920_30s.mp4 |
| trial-v30_9x16_v1 | p7_traffic_owners_202612 | month 2 | مركزك التعليمي في نظام واحد: الحضور والتحصيل والدرجات وواتساب. 14 يومًا مجانًا. | 79 | trial_ar_1080x1920_30s.mp4 |
| learn-v30_9x16_v1 | p7_traffic_owners_202612 | month 2 | فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومقررات واختبارات في بوابة مركزك. جرّبها 14 يومًا مجانًا. | 99 | learning_ar_1080x1920_30s.mp4 |
| all-v30_9x16_v1 | p7_traffic_owners_202612 | month 2 | الحضور والتحصيل والدرجات وواتساب والموقع والبوابة في نظام واحد. 14 يومًا مجانًا. | 80 | allinone_ar_1080x1920_30s.mp4 |
| portal-v15_9x16_v1 | p7_traffic_owners_202612 | month 2 | بوابة لأولياء الأمور برقم المحمول: الحضور والدرجات والمواعيد. جرّبها 14 يومًا مجانًا. | 85 | portal_ar_1080x1920_15s.mp4 |
| wa-v15-en_9x16_v1 | p7_traffic_owners-en_202612 | month 2 | Absence messages to parents from your center’s number, with read ticks. Free for 14 days. | 89 | whatsapp_en_1080x1920_15s.mp4 |
| trial-v15-en_9x16_v1 | p7_traffic_owners-en_202612 | month 2 | Attendance, fees, marks and WhatsApp in one system. Try ECMS Pro free for 14 days. | 82 | trial_en_1080x1920_15s.mp4 |
<!-- /gen:tiktok -->

## 5. Google Search keyword plan

Two Search campaigns: **`p7_leads_intent_<yyyymm>`** (every ad group but the brand) and **`p7_leads_brand_<yyyymm>`**.
Settings: Search network only (no Display expansion, no search partners at first); locations Egypt with **«Presence:
people in or regularly in your targeted locations»**; languages Arabic and English; ad rotation «Optimize»; no
auto-applied recommendations (Recommendations → Auto-apply: all off); conversion goals: generate_lead and sign_up
(§9.2). Match types: phrase and exact only until Smart Bidding has data (broad match only with Maximize conversions,
month 2, in one ad group at a time). The full list with the editor format (`"phrase"`, `[exact]`):
`docs/campaigns/google-keywords.csv`.

<!-- gen:keywords -->
| Ad group | Landing | Keywords | Exact / phrase | Colloquial | Examples |
|---|---|---|---|---|---|
| software | / | 16 | 1 / 15 | 13 | [برنامج سنتر], "برنامج سنتر", "برنامج ادارة سنتر", "برنامج إدارة سنتر" |
| attendance | /p/attendance-reception | 12 | 1 / 11 | 7 | [برنامج حضور وغياب], "برنامج حضور وغياب", "برنامج حضور وغياب الطلاب", "برنامج حضور وغياب بالباركود" |
| fees | /p/fees-receipts | 8 | 0 / 8 | 7 | "برنامج حسابات سنتر", "برنامج حسابات سنتر تعليمي", "برنامج تحصيل مصاريف الطلاب", "برنامج مصاريف السنتر" |
| whatsapp | /p/whatsapp-messages | 7 | 0 / 7 | 6 | "رسائل واتساب لأولياء الأمور", "رسايل واتساب لاولياء الامور", "ارسال الغياب واتساب", "برنامج رسائل واتساب للسنتر" |
| website | /p/center-website | 5 | 0 / 5 | 4 | "عمل موقع لسنتر", "موقع لسنتر دروس", "تصميم موقع سنتر تعليمي", "موقع مركز تعليمي" |
| pricing | /pricing | 4 | 0 / 4 | 4 | "سعر برنامج سنتر", "اسعار برامج ادارة السناتر", "برنامج سنتر اشتراك شهري", "سعر سيستم سنتر" |
| brand | / | 4 | 1 / 3 | 0 | [ecms pro], "ecms pro", "ecms tadreb", "ecms tadreb live" |
| en-software | /en | 8 | 0 / 8 | 0 | "education center management software", "tuition center software", "tuition centre management system", "coaching center management software" |
| marks | /features/marks | 6 | 0 / 6 | 1 | "برنامج درجات الطلاب", "برنامج رصد الدرجات", "برنامج رصد درجات الطلاب", "برنامج نتائج الطلاب" |
| groups | /features/groups-schedules | 5 | 0 / 5 | 0 | "برنامج جدول الحصص", "برنامج مواعيد المجموعات", "برنامج مواعيد الدروس الخصوصية", "برنامج تنظيم مجموعات الدروس" |
| books | /p/books | 8 | 0 / 8 | 4 | "برنامج مخزن كتب", "برنامج مخزن الكتب والمذكرات", "برنامج بيع الكتب والمذكرات", "برنامج جرد الكتب" |
| accounting | /p/accounting | 8 | 0 / 8 | 5 | "برنامج محاسبة مركز تعليمي", "برنامج محاسبة للمراكز التعليمية", "برنامج حسابات المراكز التعليمية", "برنامج محاسبة سنتر" |
| camera | /features/reception | 6 | 0 / 6 | 6 | "برنامج سنتر بكاميرا الموبايل", "برنامج سنتر بدون قارئ باركود", "مسح كارنيه الطالب بالموبايل", "قراءة باركود الكتب بالموبايل" |
| start | /features/dashboard | 6 | 0 / 6 | 4 | "برنامج ادارة سنتر سهل", "برنامج سنتر سهل الاستخدام", "شرح برنامج ادارة سنتر", "برنامج ادارة مركز تعليمي سهل" |
| chat | /features/whatsapp-chat | 4 | 0 / 4 | 3 | "واتساب بيزنس لاكثر من موظف", "واتساب لاكثر من مستخدم", "واتساب بيزنس متعدد المستخدمين", "صندوق وارد واتساب" |
<!-- /gen:keywords -->

**Negative keywords** (campaign level, both campaigns, phrase match; `docs/campaigns/google-negatives.csv`). `check.ts`
proves no negative blocks a keyword. Add more from the search-terms report twice a week in weeks 1–2, weekly after.

<!-- gen:negatives -->
| List | Why | Keywords (phrase match) |
|---|---|---|
| jobs | job seekers | وظائف، وظيفة، مطلوب، شغل، مرتب |
| free-forever | want a free-forever tool (the trial is 14 days) | مجاني مدى الحياة، مجانا مدى الحياة، مجاني بالكامل |
| piracy | downloads / cracks: a web system has none | تحميل كراك، كراك، تحميل مجاني، سيريال، تفعيل، مهكر، apk |
| schools | government schools and the ministry | مدرسة حكومية، المدارس الحكومية، وزارة التربية والتعليم، منصة مدرستي |
| learners | people looking for a course, not for software | كورسات، كورس، دورة تدريبية، دورات تدريبية، جامعة، كلية |
| results | exam results and placement | نتيجة، رقم الجلوس، تنسيق، جدول امتحانات |
| students | students looking for a center to attend | اقرب سنتر، سنتر قريب، عنوان سنتر، رقم سنتر، مواعيد سنتر، حجز سنتر |
| templates | free paper / Excel templates | شيت اكسل، شيت حضور وغياب، نموذج حضور وغياب pdf، pdf |
| english | off-intent English searches | jobs، job، salary، hiring، free download، crack، cracked، torrent، course، courses، university، government school، excel template، free forever |
<!-- /gen:negatives -->

## 6. Audiences

Prospecting stays broad (the budget cannot feed several narrow ad sets); the creative and the landing do the
qualifying. Retargeting starts in week 3, once the pools hold ≥ 100 people (Meta shows the size). Lookalikes only from
month 2, from ≥ 100 leads and signups in Egypt. Full definitions: `docs/campaigns/audiences.csv`.

<!-- gen:audiences -->
| Id | Platform | Type | Audience | Definition | From |
|---|---|---|---|---|---|
| M-A1 | meta | core | Center owners and managers | Egypt (start: Cairo, Giza, Alexandria, Qalyubia, Dakahlia, Sharqia, Gharbia, Monufia; widen once delivery is stable); age 25–60; languages Arabic, English; Advantage+ audience ON with suggestions: interests Education, Private tutoring, Teacher, Educational technology, Small business, Entrepreneurship; behaviours Small business owners, Facebook page admins (keep only what the Detailed targeting box offers). Exclude M-X1. | week 1 |
| M-A2 | meta | core | Teachers who run groups | Egypt; age 24–55; Arabic; interests Teacher, Tutor, Private tutoring, Mathematics, Physics, Chemistry, English as a second language, Education; no Advantage+ expansion for the first 7 days. Exclude M-X1. | month 2 |
| M-R1 | meta | retargeting | Site visitors 30 days | Website custom audience from the dataset: all visitors (PageView) of ecms.tadreb.live in the last 30 days. Exclude M-X1. | week 3 (needs ≥ 100 people; Meta shows the size) |
| M-R2 | meta | retargeting | Landing and pricing viewers 30 days | Website custom audience: event ViewContent (the 5 landing pages, /pricing, the feature pages) in the last 30 days. | week 3 |
| M-R3 | meta | retargeting | WhatsApp clickers 60 days | Website custom audience: event Contact (a wa.me click on the site) in the last 60 days, plus the engagement audience «people who messaged your business on WhatsApp» (90 days) when Click-to-WhatsApp runs. | week 3 |
| M-R4 | meta | retargeting | Video viewers 30 days | Engagement custom audience: people who watched ≥ 50% (or ThruPlay) of the kit's videos in the last 30 days. | week 3 |
| M-R5 | meta | retargeting | Page and Instagram engagers 60 days | Engagement custom audiences: people who engaged with the Facebook Page or the Instagram profile in the last 60 days. | week 3 |
| M-R6 | meta | retargeting | Lead-form openers 90 days | Engagement custom audience «Opened this form» — only if an Instant Form is ever tested (the plan sends leads to the site's own forms). | only with Instant Forms |
| M-L1 | meta | lookalike | Lookalike 1% of leads and signups | Lookalike, Egypt, 1%, source: website custom audience Lead + CompleteRegistration (180 days). Meta needs ≥ 100 people from Egypt in the source; until then, do not create it. | month 2 (source ≥ 100) |
| M-X1 | meta | exclusion | Already converted | Website custom audience: CompleteRegistration or Purchase in the last 180 days (and Lead in the last 30 days for prospecting). | week 1 |
| T-A1 | tiktok | core | Owners and teachers (broad) | Egypt; age 25–54; Arabic; interest and behaviour categories under Education and Business (keep broad: the creative does the targeting); or Automatic targeting. | week 3 |
| T-R1 | tiktok | retargeting | Site visitors and video viewers | Custom audiences: website visitors 30 days (the pixel), people who watched ≥ 6 s of the ads in 15 days. | month 2, only if the test continues |
| G-S1 | google | core | Search intent (keywords) | The keyword plan (docs/campaigns/google-keywords.csv); locations Egypt, «Presence: people in or regularly in your targeted locations»; languages Arabic and English; Search network only (no Display, no search partners at first). | week 1 |
| G-O1 | google | observation | Site visitors and in-market segments (observation) | Observation only (no narrowing): the GA4 audience «site visitors 30 days» imported through the GA4 link, and in-market segments close to business software and education services. Use their reports to adjust bids later. | week 1 |
<!-- /gen:audiences -->

## 7. The UTM convention

| Key | Values |
|---|---|
| `utm_source` | `facebook` (every Meta ad: Advantage+ placements mix Facebook and Instagram in one ad set; read the split in Ads Manager's placement breakdown), `instagram` (only an ad set restricted to Instagram placements), `google`, `tiktok` |
| `utm_medium` | `paid_social` (Meta), `cpc` (Google Search), `paid_video` (TikTok; YouTube later) |
| `utm_campaign` | `p7_<objective>_<audience>_<yyyymm>`: objective ∈ `traffic`, `leads`, `contact`; audience ∈ `owners`, `owners-en`, `teachers`, `retarget`, `lookalike`, `intent`, `brand`; yyyymm = the month the campaign starts |
| `utm_content` | `<creative>_<ratio>_v<n>`: creative = concept + kind (`wa-v15`, `fees-img`, `trial-img-en`, `rsa-attendance`), ratio = the feed asset's (`4x5`, `1x1`, `9x16`, `16x9`, `191x1`) or `text` for Search, n = the version |
| `utm_term` | `{keyword}` (Google only) |

The site keeps the five `utm_*` keys and the click ids (`gclid`, `gbraid`, `wbraid`, `fbclid`, `ttclid`), and the
console's channel is computed from them (`ecms_utm_channel`: a click id names its network, else `utm_source`: facebook /
instagram → meta, google → google, tiktok → tiktok). **Name every campaign and ad exactly as the convention** — then
the platforms' macros give the same values and nobody types a URL:

<!-- gen:macros -->
| Platform | Where | Paste | Notes |
|---|---|---|---|
| meta | Ad → Destination → URL parameters | `utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}` | Name the campaign p7_<objective>_<audience>_<yyyymm> and each ad <creative>_<ratio>_v<n>: the macros copy the names. Meta adds fbclid itself. {{placement}} and {{site_source_name}} (fb / ig / msg / an) exist but give values outside the convention: read the placement split in Ads Manager's breakdown instead. |
| google | Ad group → Settings → Final URL suffix (auto-tagging ON adds gclid / gbraid / wbraid) | `utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_<yyyymm>&utm_content=rsa-<ad group>_text_v1&utm_term={keyword}` | ValueTrack {keyword} is the keyword that matched (not the search term). {matchtype}, {device}, {campaignid}, {adgroupid}, {creative} exist; the convention does not carry them (Google Ads reports them). |
| tiktok | Ad → Destination → URL (Build URL parameters) | `utm_source=tiktok&utm_medium=paid_video&utm_campaign=__CAMPAIGN_NAME__&utm_content=__CID_NAME__` | __CAMPAIGN_NAME__, __AID_NAME__ (ad group), __CID_NAME__ (ad), __PLACEMENT__, __CSITE__. Turn on «TikTok click ID» so ttclid is appended. |
<!-- /gen:macros -->

The ready URL of every ad of the first month (the whole table, month 2 included: `docs/campaigns/utm-urls.csv`):

<!-- gen:urls -->
| Platform | Ad / ad group | Final URL |
|---|---|---|
| meta | wa-v15_1x1_v1 | https://ecms.tadreb.live/p/whatsapp-messages?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_traffic_owners_202611&utm_content=wa-v15_1x1_v1 |
| meta | attend-v15_1x1_v1 | https://ecms.tadreb.live/p/attendance-reception?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_traffic_owners_202611&utm_content=attend-v15_1x1_v1 |
| meta | fees-img_4x5_v1 | https://ecms.tadreb.live/p/fees-receipts?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_traffic_owners_202611&utm_content=fees-img_4x5_v1 |
| meta | trial-img_4x5_v1 | https://ecms.tadreb.live/?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_traffic_owners_202611&utm_content=trial-img_4x5_v1 |
| meta | wa-v15_1x1_v1 | https://ecms.tadreb.live/p/whatsapp-messages?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=wa-v15_1x1_v1 |
| meta | attend-v15_1x1_v1 | https://ecms.tadreb.live/p/attendance-reception?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=attend-v15_1x1_v1 |
| meta | fees-img_4x5_v1 | https://ecms.tadreb.live/p/fees-receipts?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=fees-img_4x5_v1 |
| meta | trial-img_4x5_v1 | https://ecms.tadreb.live/?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=trial-img_4x5_v1 |
| meta | site-img_4x5_v1 | https://ecms.tadreb.live/p/center-website?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=site-img_4x5_v1 |
| meta | portal-img_4x5_v1 | https://ecms.tadreb.live/features/portal?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=portal-img_4x5_v1 |
| meta | fees-v15_1x1_v1 | https://ecms.tadreb.live/p/fees-receipts?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=fees-v15_1x1_v1 |
| meta | trial-img_4x5_v1 | https://ecms.tadreb.live/pricing?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_retarget_202611&utm_content=trial-img_4x5_v1 |
| meta | trial-v15_1x1_v1 | https://ecms.tadreb.live/pricing?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_retarget_202611&utm_content=trial-v15_1x1_v1 |
| meta | wa-img_4x5_v1 | https://ecms.tadreb.live/p/whatsapp-messages?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_retarget_202611&utm_content=wa-img_4x5_v1 |
| meta | learn-img_4x5_v1 | https://ecms.tadreb.live/p/learning-video?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=learn-img_4x5_v1 |
| meta | books-v15_1x1_v1 | https://ecms.tadreb.live/p/books?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=books-v15_1x1_v1 |
| meta | books-img_4x5_v1 | https://ecms.tadreb.live/p/books?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=books-img_4x5_v1 |
| meta | accounting-v15_1x1_v1 | https://ecms.tadreb.live/p/accounting?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=accounting-v15_1x1_v1 |
| meta | accounting-img_4x5_v1 | https://ecms.tadreb.live/p/accounting?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=accounting-img_4x5_v1 |
| meta | camera-v15_1x1_v1 | https://ecms.tadreb.live/features/reception?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=camera-v15_1x1_v1 |
| meta | camera-img_4x5_v1 | https://ecms.tadreb.live/features/reception?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=camera-img_4x5_v1 |
| meta | start-v15_1x1_v1 | https://ecms.tadreb.live/features/dashboard?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=start-v15_1x1_v1 |
| meta | start-img_4x5_v1 | https://ecms.tadreb.live/features/dashboard?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=start-img_4x5_v1 |
| google | software | https://ecms.tadreb.live/?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-software_text_v1&utm_term={keyword} |
| google | attendance | https://ecms.tadreb.live/p/attendance-reception?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-attendance_text_v1&utm_term={keyword} |
| google | fees | https://ecms.tadreb.live/p/fees-receipts?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-fees_text_v1&utm_term={keyword} |
| google | whatsapp | https://ecms.tadreb.live/p/whatsapp-messages?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-whatsapp_text_v1&utm_term={keyword} |
| google | website | https://ecms.tadreb.live/p/center-website?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-website_text_v1&utm_term={keyword} |
| google | pricing | https://ecms.tadreb.live/pricing?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-pricing_text_v1&utm_term={keyword} |
| google | brand | https://ecms.tadreb.live/?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_brand_202611&utm_content=rsa-brand_text_v1&utm_term={keyword} |
| google | marks | https://ecms.tadreb.live/features/marks?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-marks_text_v1&utm_term={keyword} |
| google | groups | https://ecms.tadreb.live/features/groups-schedules?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-groups_text_v1&utm_term={keyword} |
| google | chat | https://ecms.tadreb.live/features/whatsapp-chat?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-chat_text_v1&utm_term={keyword} |
| google | books | https://ecms.tadreb.live/p/books?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-books_text_v1&utm_term={keyword} |
| google | accounting | https://ecms.tadreb.live/p/accounting?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-accounting_text_v1&utm_term={keyword} |
| google | camera | https://ecms.tadreb.live/features/reception?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-camera_text_v1&utm_term={keyword} |
| google | start | https://ecms.tadreb.live/features/dashboard?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-start_text_v1&utm_term={keyword} |
| google | en-software | https://ecms.tadreb.live/en?utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_202611&utm_content=rsa-en-software_text_v1&utm_term={keyword} |
| tiktok | wa-v15_9x16_v1 | https://ecms.tadreb.live/p/whatsapp-messages?utm_source=tiktok&utm_medium=paid_video&utm_campaign=p7_traffic_owners_202611&utm_content=wa-v15_9x16_v1 |
| tiktok | fees-v15_9x16_v1 | https://ecms.tadreb.live/p/fees-receipts?utm_source=tiktok&utm_medium=paid_video&utm_campaign=p7_traffic_owners_202611&utm_content=fees-v15_9x16_v1 |
| tiktok | attend-v15_9x16_v1 | https://ecms.tadreb.live/p/attendance-reception?utm_source=tiktok&utm_medium=paid_video&utm_campaign=p7_traffic_owners_202611&utm_content=attend-v15_9x16_v1 |
| tiktok | trial-v15_9x16_v1 | https://ecms.tadreb.live/?utm_source=tiktok&utm_medium=paid_video&utm_campaign=p7_traffic_owners_202611&utm_content=trial-v15_9x16_v1 |
<!-- /gen:urls -->

The month in the names is `202611` (the expected launch). Launching in another month: `CAMPAIGN_MONTH=yyyymm npx tsx
scripts/campaign/docs.ts` regenerates every name and URL.

## 8. The plan under 15,000 EGP a month

**Planned spend 14,000 EGP a month** (the 1,000 EGP below the owner's ceiling absorbs the platforms' daily overspend:
Google may spend up to 2× a day's budget but never more than 30.4× it in a month; Meta up to 75% more on a day, within
7× a week). Every phase also keeps **10% unspent as reserve**. Projected: month 1 ≈ 13,984 EGP with every reserve spent
(`check.ts` recomputes it and fails above 15,000). Set the hard caps on the platforms too: **Meta account spending limit**
= the month's Meta share + 5%; Google: the daily budgets as below; TikTok: a lifetime budget per ad group.

<!-- gen:budget -->
| Phase | Platform | Campaign | Optimizes for | Share | Monthly EGP (of 14,000) | Daily EGP |
|---|---|---|---|---|---|---|
| weeks 1-2 | google | p7_leads_intent_202611 | Maximize clicks with a max CPC cap (no conversions yet); primary conversions generate_lead + sign_up | 40% | 5,600 | 185 |
| weeks 1-2 | google | p7_leads_brand_202611 | Manual CPC or Maximize clicks | 5% | 700 | 25 |
| weeks 1-2 | meta | p7_traffic_owners_202611 | Landing page views | 45% | 6,300 | 205 |
| weeks 1-2 | reserve | — | — | 10% | 1,400 | — |
| weeks 3-4 | google | p7_leads_intent_202611 | Maximize clicks → Maximize conversions once ≥ 15 conversions in 30 days | 35% | 4,900 | 160 |
| weeks 3-4 | google | p7_leads_brand_202611 | Manual CPC | 5% | 700 | 25 |
| weeks 3-4 | meta | p7_leads_owners_202611 | Lead (generate_lead) — conversion location: website | 30% | 4,200 | 140 |
| weeks 3-4 | meta | p7_leads_retarget_202611 | Lead | 10% | 1,400 | 45 |
| weeks 3-4 | tiktok | p7_traffic_owners_202611 | Landing page view | 10% | 1,400 | 45 |
| weeks 3-4 | reserve | — | — | 10% | 1,400 | — |
| month 2 | google | p7_leads_intent_202612 | Maximize conversions (or tCPA = the target CPL once stable) | 35% | 4,900 | 160 |
| month 2 | google | p7_leads_brand_202612 | Manual CPC | 5% | 700 | 25 |
| month 2 | meta | p7_leads_owners_202612 | Lead | 25% | 3,500 | 115 |
| month 2 | meta | p7_leads_retarget_202612 | Lead | 10% | 1,400 | 45 |
| month 2 | meta | p7_leads_teachers_202612 / p7_leads_lookalike_202612 / p7_leads_owners-en_202612 | Lead | 5% | 700 | 25 |
| month 2 | tiktok | p7_traffic_owners_202612 | Landing page view | 10% | 1,400 | 45 |
| month 2 | reserve | — | — | 10% | 1,400 | — |
<!-- /gen:budget -->

### 8.1 The phases

- **Weeks 1–2 (learning, tracking proven):** Google Search (intent + brand) and ONE Meta prospecting ad set on the
  Traffic objective optimized for landing page views — the cheapest event, it feeds the pixel and fills the retargeting
  pools while the tracking is verified end to end (§9). Four Meta ads: `wa-v15`, `attend-v15`, `fees-img`, `trial-img`.
  No TikTok, no retargeting yet.
- **Weeks 3–4:** a NEW Meta campaign on the Leads objective (website, the Lead event = the console's leads), the
  winning traffic ads + the website, portal and fees-video ads and (Phase 10) the «التعلّم» picture → `/p/learning-video`;
  the traffic campaign stops. Retargeting starts (pools
  ≥ 100). Google keeps the converting ad groups. **TikTok test**: Traffic → landing page views, the four 9:16 15 s
  videos, 10% of the month. TikTok sets a minimum daily budget per ad group (check the current figure in the account):
  when the 10% is below it, spend the share as a lifetime-budget burst at that minimum, and when the share buys fewer
  than 3 days, carry it to month 2 and run the two months' share as one burst.
- **Month 2:** Google moves to Maximize conversions once it holds ≥ 15 conversions in 30 days; Meta keeps the three
  best ads and adds one new creative a week (the «التعلّم» video first, and its English picture in the English test); ONE 14-day test at a time inside 5%: the teachers audience, then the
  lookalike (source ≥ 100), then English; TikTok continues only if its cost per lead stayed ≤ 2× Meta's (else its share
  goes to Meta); the reserve goes to the winner by the scale rule.

### 8.2 Learning-phase rules

- A new ad set / campaign runs **7 days untouched** before it is judged: no edit of budget, bid, audience, placement or
  ad. Changes are batched once a week (Sunday).
- A budget change is **≤ 20% at a time**, at most every 3–4 days (more resets Meta's and TikTok's learning).
- At this budget Meta will show «Learning limited» (it wants ≈ 50 optimization events a week per ad set): expected, not a
  reason to edit. Judge on the console's numbers over 14 days.
- Google: no bid-strategy change during the first 14 days; Smart Bidding (Maximize conversions) only with ≥ 15
  conversions in 30 days; after a switch, 14 days untouched.
- One Meta prospecting ad set, 3–5 ads in it; one TikTok ad group, 3–4 videos. Never duplicate an ad set to «restart»
  it.

### 8.3 Kill and scale rules

Set **T = the target cost per lead** the owner accepts (what a lead is worth: the plan's price × the months a paying
center stays × the share of leads that become paying centers — the owner's numbers, read from the console after the
first weeks; no number is assumed here). Until T is known (weeks 1–2), judge on the proxies: CTR, cost per landing page
view, the lead rate (leads ÷ landing page views).

| When | Rule |
|---|---|
| An ad has spent **2 × T with no lead** (or, in weeks 1–2, its link CTR is under half the ad set's average after 2,000 impressions) | pause the ad |
| A keyword has spent **1 × T with no conversion** and its search terms are off-intent | pause it; add the off-intent terms as negatives |
| A keyword's search terms are off-intent at any spend | negative keyword the same day |
| An ad set or ad group's **CPL ≤ T over 7 days with ≥ 3 leads** | raise its budget by 20% (every 3–4 days), from the reserve, never above the ceiling |
| **CPL > 2 × T over 14 days** for a whole platform | cut its share to the minimum and move the money to the best platform |
| TikTok after its test: **CPL > 2 × Meta's** | stop TikTok; the 10% goes to Meta |
| An ad's frequency > 3 in 7 days (retargeting: > 6) | add a new creative from the kit |

## 9. Measurement

The source of truth is the console: platforms model and attribute by their own windows. The events (CONTRACTS «Phase 7
— P7-B»): browser `page_view`, `view_content`, `contact` (a wa.me click), `generate_lead` (after consent, marketing
pages only); server-only `sign_up`, `trial_start`, `purchase` (production invoices of signup centers, net of VAT).
Meta and TikTok get each conversion from the browser AND the server with **one event id** (deduplicated); GA4 never
gets an event twice.

### 9.1 What each platform optimizes

| Platform | Optimizes for | Reported (not optimized) |
|---|---|---|
| Meta, weeks 1–2 | Landing page views (Traffic objective) | PageView, ViewContent, Contact, Lead, CompleteRegistration, StartTrial, Purchase, Subscribe |
| Meta, weeks 3+ | **Lead** (= generate_lead; conversion location: website) | the same |
| Google Search | Clicks (weeks 1–2), then **conversions: generate_lead + sign_up** (primary) | purchase (secondary until ≥ 15 a month) |
| TikTok | Landing page view (Traffic), later **Lead** if it gets volume | ViewContent, Contact, CompleteRegistration, StartTrial, Purchase |

### 9.2 GA4 and the Google Ads import

- GA4 property (Africa/Cairo, EGP), **web stream for `https://ecms.tadreb.live`**; create a **Measurement Protocol API
  secret** in the stream; **enhanced measurement → Form interactions OFF** (the site sends its own lead event; GA4's
  form_start / form_submit would add noise); data retention 14 months.
- Key events: **generate_lead, sign_up, purchase** (Admin → Key events → New key event, by name, before launch).
- **DebugView:** open `https://tagassistant.google.com`, connect `https://ecms.tadreb.live`, accept the cookie banner,
  open a landing page, click the WhatsApp link, send a demo form → `page_view`, `whatsapp_click` and the server's
  `generate_lead` reach the property (Admin → DebugView for the browser's; the Measurement Protocol events — lead,
  sign_up, purchase — show in Reports → Realtime, they carry no debug flag). A lead without consent must send nothing.
- **Google Ads:** link it to GA4 (GA4 Admin → Product links → Google Ads), turn **auto-tagging ON** (Ads → Admin →
  Account settings), then Goals → Conversions → New conversion action → Import → Google Analytics 4 (web) →
  **generate_lead, sign_up, purchase**. generate_lead (category «Submit lead form») and sign_up («Sign-up») primary,
  count «One», click window 30 days; purchase («Purchase») secondary, count «Every», click window 90 days (a trial lasts
  14 days). Attribution: data-driven. **The AW- id is for remarketing only:** never add a Google Ads conversion tag —
  it would count the imported conversions twice. Imported conversions arrive with a delay of up to a day or more: never
  judge yesterday.
- Consent Mode v2 runs in «basic» mode (nothing before consent): Google does not model the non-consented, so its
  numbers are lower than the console's.

### 9.3 Meta

- Events Manager → the dataset → **Test events** with the console's test code: one visit with consent shows PageView
  from the browser AND the server with the same event id, marked «Deduplicated»; a demo form shows **Lead** twice
  (browser + server) deduplicated; a signup on a test number shows CompleteRegistration and StartTrial (server only).
- Overview → each event → «Event deduplication» and «Event match quality» (the server sends hashed email / phone only
  with marketing consent, plus fbp / fbc / external_id and the live IP / user agent). Remove the test code after the
  check (the console field «رمز الاختبار»), or the events stay test events.
- Attribution setting: the default (7-day click, 1-day view); compare with the console weekly.

### 9.4 TikTok

- Events Manager → the pixel → **Test events** with the test code: ViewContent, Contact and Lead from the browser AND
  the Events API with the same `event_id`; the page view from the browser only (`ttq.page()`); CompleteRegistration,
  StartTrial and Purchase from the server only.
  Diagnostics shows the deduplication. TikTok's current names are used: Lead (was SubmitForm), Purchase (was
  CompletePayment).

### 9.5 The KPIs, from the console

The console's home page card **«حسب المصدر — آخر 30 يومًا»** (`https://admin.ecms.tadreb.live`): per channel (google,
meta, tiktok, other, direct) the **العملاء المحتملون** (leads), **طلبات التسجيل** (signups), **المراكز المنشأة** (centers
created) and **سددت الاشتراك** (paying). Every Sunday, with each platform's spend of the last 30 days:

| KPI | = |
|---|---|
| CPL | spend ÷ leads (+ signups that left no lead) |
| Cost per signup | spend ÷ signups |
| Cost per center | spend ÷ centers created |
| CAC | spend ÷ paying centers |
| Lead → paying | paying ÷ leads, per channel |

Per ad and keyword: the console's **العملاء المحتملون** and **طلبات التسجيل** lists filter and group by `utmCampaign`,
`utmContent` (= the ad name), `utmSource`, `channel` and export to Excel — compare the ads there, not only in the
platforms. The server's delivery to each vendor: `https://admin.ecms.tadreb.live/health` → «تتبّع الإعلانات» (sent,
failed, retried, the last answer per provider, the queue, the CSP reports).

## 10. Launch checklist

Everything ships OFF: no vendor script and no server event until the ids are entered and the master switch is on.
**Where:** `https://admin.ecms.tadreb.live` → «المحتوى» → «الموافقة والتحليلات» → tab **«التحليلات»** (platform owner
only). Each vendor section has its id, its switch, its write-only secret («المفاتيح السرية»: shown only as «محفوظ»), a test
code where the vendor has one, and its setup checklist.

**Before any platform:**

- [ ] The console lives on `admin.ecms.tadreb.live` (R2 done 2026-10-17).
- [ ] The lawyer approved **consent v2** (the texts naming Google Analytics, Google Ads, Meta and TikTok), the cookie
      and privacy policies; consent v2 is **published** (the tags refuse to load under v1).
- [ ] The four landing pages are published (P7-E) and open without errors; the sales WhatsApp number answers.
- [ ] Release R3 (tracking code) is deployed; `/health` → «تتبّع الإعلانات» shows the section.

**Google (GA4 + Ads):**

- [ ] GA4 property (Africa/Cairo, EGP), web stream `https://ecms.tadreb.live` → copy the **G- id** → «معرّف القياس».
- [ ] Stream → Measurement Protocol API secrets → create → paste in **«GA4 Measurement Protocol API secret»** → «حفظ المفتاح».
- [ ] Enhanced measurement: Form interactions **OFF**. Key events: generate_lead, sign_up, purchase.
- [ ] Switch «إرسال الأحداث إلى Google Analytics» on.
- [ ] Google Ads account in **EGP and Africa/Cairo** (set at creation, it cannot change), advertiser verification
      started, billing set; link to GA4; **auto-tagging ON**; import the 3 key events (§9.2).
- [ ] **AW- id** → «معرّف الحساب» (Google Ads section), switch «تحميل علامة Google Ads بعد موافقة الإعلانات» on —
      remarketing only.
- [ ] Domain: verify `tadreb.live` in Google Search Console with a **DNS TXT record in Cloudflare** (also helps the
      advertiser verification and the site's SEO).
- [ ] The two Search campaigns, the 8 ad groups, the keywords and negatives (Google Ads Editor imports the CSVs), the
      assets; Final URL suffix per ad group (§7).

**Meta:**

- [ ] Business portfolio (Business Manager), ad account in **EGP / Africa/Cairo**, the Facebook Page and the Instagram
      account linked, a payment method, the account spending limit (§8).
- [ ] Events Manager → **dataset (Pixel)** → copy its id → «معرّف Meta Pixel».
- [ ] Dataset → Settings → **Conversions API → a token generated through a system user** (Business settings → System
      users, with the dataset assigned) → «Meta Conversions API token».
- [ ] Dataset settings: **Automatic advanced matching OFF**, **Automatic event setup OFF** (the site sends its own
      events; automatic matching would read form fields).
- [ ] Business settings → Brand safety → **Domains → add `tadreb.live` → DNS TXT verification → the TXT record in
      Cloudflare** (eTLD+1: the record goes on `tadreb.live`, not on `ecms.`).
- [ ] Test events → copy the **TEST… code** → «رمز الاختبار» → check §9.3 → **delete the test code**.
- [ ] Switch «إرسال الأحداث إلى Meta» on.
- [ ] Campaigns named as §7, URL parameters field filled with the macro string (§7), the creatives of `meta/` in the zip.

**TikTok:**

- [ ] TikTok Business Center, ad account in **EGP / Africa/Cairo**, billing.
- [ ] Events Manager → **Web events → set up a pixel → «Manually set up»** (not a partner, not automatic) → copy its id
      (20 capital letters and digits) → «معرّف TikTok Pixel».
- [ ] Pixel settings: **Automatic advanced matching OFF**; first-party cookies as default.
- [ ] Pixel → Settings → **Events API → generate an access token** → «TikTok Events API access token».
- [ ] **Domain verification**: the TXT record TikTok gives, in Cloudflare on `tadreb.live`.
- [ ] Test events → the **TEST… code** → «رمز الاختبار» (TikTok section) → check §9.4 → **delete it**.
- [ ] Switch «إرسال الأحداث إلى TikTok» on. «TikTok click ID» on in the ad's tracking settings (ttclid).

**Then:**

- [ ] **«تحميل أدوات الإعلانات في المتصفح» ON** (the master switch, `browserTags`; red outline, confirmation). The tags
      load within 15 seconds, after the visitor's consent, on the marketing pages only (never `/signup`, the console,
      the centers' sites, help or legal pages).
- [ ] `https://admin.ecms.tadreb.live/health` → **«تتبّع الإعلانات»**: GA4, Meta and TikTok each «قُبل» > 0 and
      «رُفض أو تعذّر» 0 after the test visits; no unexpected CSP report.
- [ ] One end-to-end test per platform with a tagged URL from §7: the lead appears in the console with its
      `utmSource` / `utmCampaign` / `utmContent` and the right channel in «حسب المصدر».
- [ ] Launch week 1 (§8.1). Write T (§8.3) after the first 14 days.

## 11. The owner's next steps

1. Ask the lawyer to approve consent v2 and the cookie and privacy texts; publish consent v2.
2. Create the accounts and ids (§10) and add the DNS TXT records for Meta, TikTok and Google on `tadreb.live` in
   Cloudflare.
3. Enter the ids, secrets and test codes in the console; verify with the test tools; delete the test codes; switch
   «تحميل أدوات الإعلانات في المتصفح» on.
4. Upload the kit (`ECMS-Pro-campaign-kit-<date>.zip`): Meta and TikTok creatives as files; Google: the images and
   logos as assets (the videos go to YouTube only when a video campaign starts).
5. Build the campaigns with the names, URLs and budgets of §5–§8; launch weeks 1–2; read the console every Sunday.

## 12. Gates (how this kit is verified)

- `scripts/campaign/check.ts`: the RSA counts and limits, every Meta / TikTok / Google asset limit, the MSA lint and the
  claims guard over every visible text, the UTM rules of every URL, the keywords against the negatives, the budget
  arithmetic, the CSVs (RFC 4180, headers, cells) equal to what `docs.ts` generates; `--kit`: every expected creative
  rendered and passing its spec. `scripts/test/campaign.spec.ts` runs the same checks (but the kit's) in vitest.
- `check.ts` also holds every concept to a 15 s and a 30 s storyboard in both languages, the music record
  (`music/tracks.json`, the licence snapshot; `--kit`: the files' sha256 and a licensed bed on every video), the tour
  deck (`docs/design/copy/tour.md`: its 16 chapters and every caption through the text rules), and the ads' landings
  against the CMS seed's live feature pages (`pages.ts`).
- `render.ts`: every file's spec (§3) and the manifest; `tour.ts`: the tour's checks (§3.4).
- Looked at: every static, and frames of every video (the samples of `.tmp/campaign/work/samples/`).

## 13. Live build: Meta `p7_leads_owners_202611` (2026-10-24)

The first campaign built from this kit straight into Ads Manager (Meta MCP, **draft mode**: everything below is
staged in EGP-6 → Drafts, nothing serves or spends until it is published). Owner decisions: 20,000 EGP a month, private
tutors («مدرسين الدروس الخصوصية») and education centers across Egypt, **site signups only** (the 14-day trial), instant
signup cap unlimited. This is above §8's 15,000 EGP plan: one campaign, one broad ad set, so the learning phase gets
all of it.

| Object | ID | Settings |
|---|---|---|
| Ad account | `1321600021826195` (mediafish-EGP-6) | EGP |
| Page | `441909706357219` (tadreb.live) | Instagram `17841451331555127` was attached to the ads by Meta |
| Campaign | `120250302830300430` `p7_leads_owners_202611` | OUTCOME_LEADS, CBO **650 EGP/day**, **spend cap 20,000 EGP** (hard stop), lowest cost, no special category |
| Ad set | `120250302831120430` `M-A1_eg_broad_signup` | Egypt (home / recent / frequently in), age 22+ (suggestion, Advantage+ audience on), Advantage+ placements, WEBSITE, OFFSITE_CONVERSIONS on pixel `1592197298774594` **COMPLETE_REGISTRATION**, billing impressions, default attribution |

**The six ads** (Arabic; each a placement-customized creative: the 1:1 15 s video for feeds, the 9:16 15 s video for
Stories and Reels; CTA SIGN_UP; display link `ecms.tadreb.live`; every link
`?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=<ad>`):

| Ad (`utm_content`) | Ad ID | Creative | Landing | Videos 1:1 / 9:16 | Copy |
|---|---|---|---|---|---|
| `all-v15_1x1_v1` | `120250302842340430` | `1835653857778092` | `/` | `1673651967510195` / `1389176656316920` | tutors (below) |
| `attend-v15_1x1_v1` | `120250302842480430` | `2232409737333269` | `/p/attendance-reception` | `1870055860677913` / `2291716358290367` | `META_COPY` |
| `wa-v15_1x1_v1` | `120250302842610430` | `1655431472773433` | `/p/whatsapp-messages` | `1130977022855630` / `1898966111480290` | `META_COPY` |
| `fees-v15_1x1_v1` | `120250302842670430` | `1086679754191846` | `/p/fees-receipts` | `39939487559000517` / `975980785577177` | `META_COPY` |
| `groups-v15_1x1_v1` | `120250302842730430` | `2380914466071156` | `/features/groups-schedules` | `1750842135986198` / `1957719675189480` | tutors (below) |
| `learn-v15_1x1_v1` | `120250303349890430` (ad name `learn-v15_1x1_v1b`; see below) | `1142947704875156` | `/p/learning-video` | `1623848686047103` / `1658327929305615` | `META_COPY` |

**Publish (2026-10-24):** the owner published the campaign, the ad set and five ads in Ads Manager (in review). The sixth draft, `120250302842890430`, failed: its draft held an inline copy of the creative instead of `creative_id`, and Ads Manager now rejects the call to action's `link_title` / `link_description` («Creative Call To Action's Link Title and Link Description Are Deprecated», #1815589). It was replaced by ad `120250303349890430` `learn-v15_1x1_v1b` on the same creative (`{"creative_id": "1142947704875156"}`, like the other five); discard the old draft. Lesson: always attach an existing creative by `creative_id`, never inline.

Image hashes (the 1:1 statics, uploaded as thumbnails): allinone `df50d7dc8659f1fceae3a944163fa674`, attendance
`296b6b6d9c73f26d402fe7d862796620`, whatsapp `e59e4f14b4644b942b98bcef58d4630d`, fees
`f7a36d65d12920bb9a70dfcbf5642b6a`, groups `7d29f313f00edfe48004f657573805d5`, learning
`cb64de58ce90ad1d1a10f6852a16debb`.

**Tutor primary texts** (two ads; passed the MSA lint and the claims guard of `check.ts`; not in `META_COPY` yet):

- allinone: «مدرس دروس خصوصية ولديك مجموعات؟ نظّم مجموعاتك ومواعيدها، وسجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم
  الشهرية واطبع الإيصال، وأرسل الغياب والدرجات إلى أولياء الأمور على واتساب من رقمك، كل ذلك في نظام واحد يعمل في
  المتصفح على الكمبيوتر والهاتف. الباقة الأساسية: 1,140 ج.م شهريًا، شاملة الضريبة. جرّب كل المزايا مجانًا 14 يومًا،
  دون بيانات دفع.»
- groups: «مدرس دروس خصوصية؟ أنشئ مجموعاتك بموادها وصفوفها ومواعيدها الأسبوعية، فتُنشأ حصصها تلقائيًا وتظهر في كشف
  الحضور، وينبّهك النظام إن تداخل موعدان. وتابع حضور كل طالب ودرجاته ومدفوعاته من صفحة واحدة. جرّب ECMS Pro مجانًا
  14 يومًا، دون بيانات دفع.»

**How the media got to Meta:** the kit's files went to the Spaces bucket through the API's `SpacesStore` on the VPS
(`campaign-upload/…`), Meta pulled them by URL (`ads_creative_upload_media`), then the bucket objects and the VPS
temp dir were deleted.

**Before publishing (owner):**
1. Console `admin.ecms.tadreb.live` → «الإعدادات» → «التسجيل»: the instant-signup caps to **1,000 per hour and
   10,000 per day** (today 5 / 25, which would turn paid clicks away within the first hour). The OTP SMS budget for
   signups is 300 a day; raise it with the caps if signups pass that.
2. Review the drafts in Ads Manager (EGP-6 → Drafts) and publish — or tell Claude to publish
   (`ads_activate_entity` on the campaign). Publishing spends money.

**After publishing** (§8.2–§8.3): no edits for 7 days; day 3 delivery, CTR, cost per landing-page view and
CompleteRegistration arriving on the pixel; days 7 and 14 cost per signup, StartTrial and Purchase per ad (Ads Manager +
the console's «حسب المصدر»); pause an ad at 2× the target cost with no signup; budget +20% at most every 3–4 days when
the cost per signup is on target; month 2: site-visitor and video-viewer retargeting and a 1% lookalike of signups.
Expectation stated to the owner: 1,000 *paying* subscriptions a month from 20,000 EGP (20 EGP each) is not what paid
social in Egypt delivers; month 1 is about learning the real cost per signup and per paying center.

### 13.1 v2: lifetime budget and flexible ads (2026-10-24, owner: «use lifetime not daily budget and make ads more proffisional»)

The daily campaign `120250302830300430` is **PAUSED** (budget type cannot change after publishing; nothing had spent, the ads were
still in review). Its two learn drafts (`learn-v15_1x1_v1`, `learn-v15_1x1_v1b`) are left unpublished: discard them.

| Object | ID | Settings |
|---|---|---|
| Campaign | `120250303393200430` `p7_leads_owners_202611_lifetime` | OUTCOME_LEADS, CBO **lifetime 20,000 EGP**, ends 2026-11-23 23:59 (Cairo), lowest cost |
| Ad set | `120250303394520430` `M-A1_eg_broad_signup_lt` | as v1: Egypt, 22+, Advantage+ audience and placements, CompleteRegistration on pixel `1592197298774594`; ends with the campaign |

**Flexible ads** (multi-media: the 1:1 15 s video, the 9:16 15 s video and the 1:1 image of each concept; 3 primary texts, 3 headlines,
2 descriptions each; Meta picks the asset and the text per person and placement; Advantage+ creative enhancements off so the text
stays as checked). Copy: hook question → ✔ lines → price/offer → call to action; passed `docs/design/copy/lint.py` and `check.ts`
(`textProblems` + `protectionProblems`; the learning ads use the P2 lines verbatim). Links: `utm_campaign=p7_leads_owners_202611`,
`utm_content=<ad>`.

| Ad | Ad ID | Creative | Landing |
|---|---|---|---|
| `all-flex_v2` | `120250303414810430` | `1307926631409587` | `/` |
| `attend-flex_v2` | `120250303415090430` | `1779384699949739` | `/p/attendance-reception` |
| `wa-flex_v2` | `120250303415900430` | `2344352813002052` | `/p/whatsapp-messages` |
| `fees-flex_v2` | `120250303416140430` | `1863453118120745` | `/p/fees-receipts` |
| `groups-flex_v2` | `120250303416330430` | `2944416855932612` | `/features/groups-schedules` |
| `learn-flex_v2` | `120250303416720430` | `3731371747014966` | `/p/learning-video` |

<details><summary>The v2 copy (Arabic)</summary>

**all-flex_v2**

Primary text 1:

> هل يُدار مركزك بالدفاتر وملفات إكسل ومجموعات واتساب؟
>
> ECMS Pro يجمع إدارة المركز في نظام واحد:
> ✔ الحضور بمسح بطاقة الطالب
> ✔ التحصيل والإيصالات والأقساط
> ✔ الدرجات والنتائج لأولياء الأمور
> ✔ رسائل واتساب من رقم مركزك
> ✔ موقع للمركز وبوابة لأولياء الأمور
>
> يعمل في المتصفح على الكمبيوتر والهاتف، دون تثبيت.
> الباقة الأساسية: 1,140 ج.م شهريًا، شاملة الضريبة.
>
> جرّب كل المزايا مجانًا 14 يومًا، دون بيانات دفع.

Primary text 2:

> مدرس دروس خصوصية ولديك مجموعات؟
>
> نظّم عملك كله من مكان واحد:
> ✔ المجموعات ومواعيدها وحصصها
> ✔ الحضور بمسح بطاقة الطالب
> ✔ الرسوم الشهرية وطباعة الإيصال
> ✔ الغياب والدرجات إلى أولياء الأمور على واتساب من رقمك
>
> الباقة الأساسية: 1,140 ج.م شهريًا، شاملة الضريبة.
> جرّب كل المزايا مجانًا 14 يومًا، دون بيانات دفع.

Primary text 3:

> من الحضور حتى رسالة ولي الأمر، في نظام واحد لمركزك التعليمي.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Headlines: «مركزك التعليمي في نظام واحد» · «من الحضور حتى رسالة ولي الأمر» · «جرّب كل المزايا 14 يومًا مجانًا»

Descriptions: «دون بيانات دفع» · «1,140 ج.م شهريًا شاملة الضريبة»

**attend-flex_v2**

Primary text 1:

> ما زال الحضور يُسجَّل بالورقة والقلم؟
>
> مع ECMS Pro:
> ✔ امسح بطاقة الطالب فيُسجَّل حضوره
> ✔ كشف لكل حصة بأربع حالات
> ✔ جهاز حضور ذاتي عند باب المركز
> ✔ بطاقات بشعار مركزك ورمز QR ورمز شريطي
> ✔ رسالة الغياب تصل إلى ولي الأمر من رقم مركزك
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 2:

> مدرس دروس خصوصية ولديك مجموعات كبيرة؟
>
> سجّل الحضور بمسح بطاقة الطالب بدل النداء بالأسماء، وتصل رسالة الغياب إلى ولي الأمر على واتساب من رقمك.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 3:

> الحضور بمسح بطاقة الطالب، ورسالة الغياب إلى ولي الأمر من رقم مركزك.
>
> جرّب ECMS Pro مجانًا 14 يومًا.

Headlines: «الحضور بمسح بطاقة الطالب» · «حضور ذاتي عند باب المركز» · «بطاقات للطلاب برمز QR»

Descriptions: «تجربة مجانية 14 يومًا» · «دون بيانات دفع»

**wa-flex_v2**

Primary text 1:

> أولياء الأمور لا يردون على المكالمات؟
>
> أرسل إليهم من رقم مركزك على واتساب للأعمال، بضغطة واحدة:
> ✔ رسائل الغياب
> ✔ تنبيهات المستحقات
> ✔ الدرجات والنتائج
>
> وتابع حالة كل رسالة: تم التسليم، تمت القراءة. وتصل ردودهم إلى «محادثات واتساب» داخل النظام.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 2:

> مدرس دروس خصوصية؟
>
> أرسل الغياب والدرجات إلى أولياء أمور طلابك على واتساب من رقمك، بضغطة واحدة، وتابع حالة كل رسالة: تم التسليم، تمت القراءة.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 3:

> رسائل الغياب والمستحقات والدرجات إلى أولياء الأمور، من رقم مركزك على واتساب.
>
> جرّب ECMS Pro مجانًا 14 يومًا.

Headlines: «رسائل أولياء الأمور من رقم مركزك» · «الغياب والدرجات على واتساب» · «تم التسليم، تمت القراءة»

Descriptions: «تجربة مجانية 14 يومًا» · «دون بيانات دفع»

**fees-flex_v2**

Primary text 1:

> التحصيل يستهلك وقت الاستقبال؟
>
> من شاشة الاستقبال في ECMS Pro:
> ✔ امسح بطاقة الطالب فيظهر المستحق
> ✔ حصّل واطبع إيصالًا حراريًا مرقّمًا برمز QR
> ✔ الرسوم الشهرية والأقساط والمتأخرات محسوبة لكل طالب
> ✔ المدرس لا يرى المبالغ
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 2:

> مدرس دروس خصوصية؟
>
> اعرف من سدّد رسوم الشهر ومن تأخر، وحصّل الرسوم واطبع إيصالًا مرقّمًا لكل طالب.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 3:

> حصّل الرسوم واطبع الإيصال من شاشة الاستقبال، والأقساط والمتأخرات محسوبة لكل طالب.
>
> جرّب ECMS Pro مجانًا 14 يومًا.

Headlines: «حصّل الرسوم واطبع الإيصال فورًا» · «الأقساط والمتأخرات لكل طالب» · «إيصال مرقّم برمز QR»

Descriptions: «تجربة مجانية 14 يومًا» · «دون بيانات دفع»

**groups-flex_v2**

Primary text 1:

> مدرس دروس خصوصية؟
>
> نظّم مجموعاتك في ECMS Pro:
> ✔ أنشئ المجموعة بمادتها وصفها ومواعيدها الأسبوعية
> ✔ تُنشأ الحصص تلقائيًا وتظهر في كشف الحضور
> ✔ ينبّهك النظام إن تداخل موعدان
> ✔ حضور كل طالب ودرجاته ومدفوعاته في صفحة واحدة
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 2:

> مركز بعدة مدرسين وقاعات؟
>
> أنشئ المجموعة بمادتها ومدرسها وصفها وقاعتها، وأضف مواعيدها الأسبوعية، فتُنشأ حصصها تلقائيًا، وينبّهك النظام إن تداخل موعدان.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Primary text 3:

> المجموعات والمواعيد والحصص في مكان واحد، وحصص تُنشأ من المواعيد تلقائيًا.
>
> جرّب ECMS Pro مجانًا 14 يومًا.

Headlines: «المجموعات والمواعيد والحصص» · «حصص تُنشأ من المواعيد تلقائيًا» · «تنبيه عند تداخل المواعيد»

Descriptions: «تجربة مجانية 14 يومًا» · «دون بيانات دفع»

**learn-flex_v2**

Primary text 1:

> تنشر دروسًا مسجّلة لطلابك وتخشى تسريبها؟
>
> باقة التعلّم في ECMS Pro:
> ✔ مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي
> ✔ فيديوهات مشفّرة لا تعمل خارج حساب الطالب
> ✔ مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة
> ✔ علامة مائية متحركة تكشف من سرّب الفيديو
>
> باقة التعلّم: 1,640 ج.م شهريًا، شاملة الضريبة.
> جرّب ECMS Pro مجانًا 14 يومًا.

Primary text 2:

> مدرس ولديك شرح مسجّل؟
>
> انشره لطلابك في بوابة المركز:
> ✔ فيديوهات مشفّرة لا تعمل خارج حساب الطالب
> ✔ مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة
> ✔ علامة مائية متحركة تكشف من سرّب الفيديو
>
> جرّب ECMS Pro مجانًا 14 يومًا.

Primary text 3:

> مقررات واختبارات إلكترونية وفيديو محمي لطلاب مركزك، في بوابة المركز.
>
> باقة التعلّم: 1,640 ج.م شهريًا، شاملة الضريبة.

Headlines: «مقررات وفيديو محمي لطلاب مركزك» · «فيديو لا يعمل خارج حساب الطالب» · «دروس فيديو محمية لطلاب مركزك»

Descriptions: «باقة التعلّم 1,640 ج.م شهريًا» · «تجربة مجانية 14 يومًا»

</details>

### 13.2 v3: rebuilt from scratch, image + video ads, lifetime budget (2026-10-24, owner: «again from scratch and i need images and video ads and liftime budgut»)

The owner deleted v1/v2 (no campaign or draft left; nothing had spent). v3 is one campaign, one ad set, 12 ads, every ad on an existing
creative id (never inline; §13 lesson):

| Object | ID | Settings |
|---|---|---|
| Campaign | `120250303493740430` `p7_leads_owners_202611_lifetime` | OUTCOME_LEADS, CBO **lifetime 20,000 EGP**, ends 2026-11-23 23:59 Cairo, lowest cost |
| Ad set | `120250303497180430` `M-A1_eg_broad_signup_img+vid` | Egypt (home/recent), 22+, Advantage+ audience and placements, CompleteRegistration on pixel `1592197298774594`, ends with the campaign |

- **Video ads** (`*-vid15_v3`): placement-customized, the 1:1 15 s video in feeds and the 9:16 15 s video in Facebook/Instagram Stories and Reels; primary text = §13.1's text 1 (the owner/center angle), headline 1, description 1.
- **Image ads** (`*-img_v3`): placement-customized, the **4:5** image in feeds and the **9:16** image in Stories and Reels (both uploaded 2026-10-24 via the bucket, then deleted from it); primary text = §13.1's text 2 (the tutor angle, or the center angle for groups), headline 2, description 2.
- Links: `utm_campaign=p7_leads_owners_202611`, `utm_content=<ad name>`. CTA SIGN_UP, display link `ecms.tadreb.live`. Draft validation: 14/14 VALIDATED, 0 errors.

| Concept | Landing | Video ad / creative | Image ad / creative |
|---|---|---|---|
| all | `/` | `120250303526830430` / `1375315437762878` | `120250303526980430` / `2511218266030419` |
| attend | `/p/attendance-reception` | `120250303527030430` / `1540223721245340` | `120250303527170430` / `2004330623567068` |
| wa | `/p/whatsapp-messages` | `120250303528770430` / `1405892604959008` | `120250303528880430` / `1868640254318719` |
| fees | `/p/fees-receipts` | `120250303529140430` / `1383900743819401` | `120250303529500430` / `2292700064861476` |
| groups | `/features/groups-schedules` | `120250303530960430` / `1100261912981705` | `120250303531030430` / `1720578329523475` |
| learn | `/p/learning-video` | `120250303531170430` / `1669415361449187` | `120250303531510430` / `1809884720279008` |

Image hashes 4:5 / 9:16: allinone `0283649b433f52e7f540320f1ffa4f65` / `5290c498d8b43f1f993738e15bbe47ac`, attendance `e8f9826d3217457fb5b55c4dd687728c` / `83694c44ceb4a6361fbbf7fe7e775570`, whatsapp `6189d4f0dba2e026bdbbb38384b7fa12` / `82e65525a81f358f3a66406b99ef27ee`, fees `75d88da40eba764f62563027b0c055a4` / `9bdfda94733fef21ea202166cd77429f`, groups `8c793b77acaabff20844ca6ae696c853` / `c5dd0135bfe30c895a1a75edccbffe63`, learning `6f22710115b5d0ffa8e9f00cf6baadd5` / `1eed267e157bda258325f8b08e710a9b`.

### 13.3 v3 + the other six features (2026-10-24, owner: «create all ads for all features now»)

12 more ads in the same ad set `120250303497180430` (the campaign was still in review, nothing delivered yet), same pattern as §13.2:
video ads = 1:1 15 s feeds + 9:16 15 s Stories/Reels, image ads = 4:5 feeds + 9:16 Stories/Reels (24 new media uploaded through the bucket,
objects deleted, CDN 403); copy lint + claims clean. Every kit concept now runs: 24 ads.

| Concept | Landing | Video ad / creative | Image ad / creative |
|---|---|---|---|
| portal | `/features/portal` | `120250303735580430` / `1086837601016621` | `120250303735950430` / `1104942612265214` |
| marks | `/features/marks` | `120250303736930430` / `1654300006058463` | `120250303739040430` / `1148047384823530` |
| chat | `/features/whatsapp-chat` | `120250303743540430` / `1623624039552392` | `120250303745630430` / `1584537429653137` |
| site (website) | `/p/center-website` | `120250303746100430` / `2195723921006148` | `120250303746880430` / `1098330409854895` |
| team (roles) | `/features/roles` | `120250303754460430` / `3130146920524124` | `120250303755980430` / `1781655829738597` |
| trial | `/pricing` | `120250303756590430` / `1644915440710311` | `120250303757240430` / `3593977460778124` |

<details><summary>Copy of the six (Arabic): text 1 = video ad, text 2 = image ad</summary>

**portal**

Text 1 — headline «بوابة لأولياء الأمور على الهاتف», description «تجربة مجانية 14 يومًا»:

> أولياء الأمور يتصلون طوال اليوم ليسألوا عن أبنائهم؟
>
> بوابة أولياء الأمور في ECMS Pro:
> ✔ دخول برقم المحمول ورمز تحقق يصل عبر واتساب
> ✔ الحضور والدرجات والنتائج المنشورة
> ✔ مواعيد المجموعات على الهاتف
> ✔ مركزك يختار ما يظهر في البوابة
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 — headline «الحضور والدرجات على هاتف ولي الأمر», description «دون بيانات دفع»:

> مدرس دروس خصوصية؟
>
> اجعل ولي الأمر يتابع حضور ابنه ودرجاته ومواعيده من هاتفه، برقم محموله ورمز تحقق يصله عبر واتساب، دون مكالمات.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**marks**

Text 1 — headline «الدرجات والنتائج لولي الأمر», description «تجربة مجانية 14 يومًا»:

> النتائج تُكتب يدويًا وتُرسل صورةً في مجموعة واتساب؟
>
> مع ECMS Pro:
> ✔ التسميع والواجب في كشف الحصة
> ✔ درجات الاختبارات تُرصد وتُنشر متى أردت
> ✔ رابط نتائج خاص بكل طالب يصل إلى ولي الأمر عبر واتساب
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 — headline «رابط نتائج لكل طالب», description «دون بيانات دفع»:

> مدرس دروس خصوصية؟
>
> ارصد درجات التسميع والواجب والاختبارات، وأرسل إلى كل ولي أمر رابط نتائج ابنه عبر واتساب.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**chat**

Text 1 — headline «ردود أولياء الأمور في صندوق واحد», description «تجربة مجانية 14 يومًا»:

> رسائل أولياء الأمور تضيع بين هواتف الموظفين؟
>
> «محادثات واتساب» في ECMS Pro:
> ✔ كل الردود على رقم مركزك في صندوق واحد
> ✔ يظهر الطالب المرتبط بكل رقم
> ✔ إسناد المحادثة إلى زميل
> ✔ الرد برقم المركز دون هواتف شخصية
> ✔ لا تظهر المحادثات للمدرسين
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 — headline «يرد فريقك برقم المركز», description «دون بيانات دفع»:

> مركز بفريق استقبال؟
>
> اجمع ردود أولياء الأمور والطلاب على رقم مركزك في صندوق واحد، وأسند كل محادثة إلى الزميل المناسب، وردّ برقم المركز.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**website**

Text 1 — headline «موقع لمركزك تحرره بنفسك», description «مشمول في الباقة»:

> مركزك بلا موقع على الإنترنت؟
>
> مع ECMS Pro:
> ✔ موقع يُنشأ من بيانات مركزك وتحرره بنفسك
> ✔ المجموعات ومواعيدها والمدرسون
> ✔ نموذج يصلك منه طلب التحاق
> ✔ أربعة تصميمات جاهزة، بالعربية والإنجليزية
> ✔ على رابط مركزك أو نطاقك الخاص
>
> الموقع مشمول في الباقة. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 — headline «طلبات الالتحاق من موقع مركزك», description «تجربة مجانية 14 يومًا»:

> مدرس دروس خصوصية؟
>
> اعرض مجموعاتك ومواعيدها على موقع لمركزك تحرره بنفسك، يصلك منه طلب الالتحاق، والموقع مشمول في الباقة.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**team**

Text 1 — headline «لكل مستخدم ما يحتاجه فقط», description «الأدوار والاستيراد من إكسل»:

> تريد أن يرى كل موظف ما يخص عمله فقط؟
>
> الأدوار والصلاحيات في ECMS Pro:
> ✔ لكل دور صلاحياته في كل شاشة: المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد
> ✔ المدرس لا يرى المبالغ
> ✔ انقل بيانات مركزك من ملفات إكسل وراجعها قبل الحفظ
> ✔ صدّر أي قائمة
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 — headline «انقل بيانات مركزك من إكسل», description «دون بيانات دفع»:

> تنتقل من الدفاتر وملفات إكسل؟
>
> انقل بيانات مركزك من ملفات إكسل وراجعها قبل الحفظ، وامنح كل مستخدم صلاحيات دوره فقط.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**trial**

Text 1 — headline «جرّب كل المزايا 14 يومًا مجانًا», description «دون بيانات دفع»:

> جرّب نظام إدارة مركزك قبل أن تدفع:
>
> ✔ كل المزايا مجانًا 14 يومًا
> ✔ دون بيانات دفع
> ✔ يعمل في المتصفح على الكمبيوتر والهاتف، دون تثبيت
> ✔ بالعربية والإنجليزية
>
> بعد التجربة، الباقة الأساسية: 1,140 ج.م شهريًا أو 11,400 ج.م سنويًا، شاملة الضريبة.

Text 2 — headline «ابدأ تجربتك المجانية», description «1,140 ج.م شهريًا شاملة الضريبة»:

> مدرس دروس خصوصية أو صاحب مركز تعليمي؟
>
> الحضور والتحصيل والدرجات ورسائل واتساب في نظام واحد. جرّب كل المزايا مجانًا 14 يومًا، دون بيانات دفع.

</details>

### 13.4 Running it: media-buying rules and the daily check (from 2026-10-24, owner: «yuo now media buyer … watch it and increae budgut if needed»)

**Launch:** campaign and ad set ACTIVE from 2026-10-24 19:57 (Cairo), ad set in learning; 15 ads approved, 9 in review
at 20:20. The first two signups from the ads came within 20 minutes (`fees-vid15_v3`, `wa-vid15_v3`), both past the
OTP, before Meta's reports showed a single impression.

**Signups are counted in our own `signups` table, not in Meta.** The server sends CompleteRegistration only for a
signup whose visitor accepted marketing cookies (`signupConsent`, `apps/api/src/commerce/analytics/server-events.ts`),
so Meta's count is at most the real one (one of the first two declined). Cost per signup = Meta's spend ÷ the funnel
query's `done` for that ad (`utm_content`). Meta's own count is still what the ad set optimizes on, so it must stay > 0.

**Economics:** the Basic plan is 1,140 EGP a month. Target cost per completed signup (`done`) ≤ 150 EGP; acceptable up
to 250 EGP.

**Rules:**
- **Days 0–3: watch only.** Act only on blockers: a rejected ad, zero delivery, a broken landing page, signups stuck
  after the OTP.
- **Pause an ad** after it spends ≥ 300 EGP (2× target) with 0 `done` signups. Not before 72 h, and keep at least 6 ads
  running. A pause goes live at once (`ads_update_entity` `{"status":"PAUSED"}`).
- **Raise the budget** when the campaign's cost per `done` signup over the last 3 days is ≤ 150 EGP with ≥ 10 `done`
  signups. Each raise is +20% of the current lifetime budget, at most once every 3 days, up to a ceiling of 40,000 EGP
  for this campaign (the owner may change it). Above 250 EGP for 3 days: no raise; rotate in new creatives instead.
  The media buyer publishes its own changes; it doesn't wait for the owner (owner, 2026-10-24: «ok but i make changes
  as media buyer don't wait my approveal»). It reports each change afterwards.
- **Funnel first:** if more than half of the verified signups stop before `done`, the leak is the signup wizard, not
  the ads. Fix it before any raise.
- **Month 2:** retargeting (M-R1–M-R4) and a 1% lookalike of `done` signups once ≥ 100 exist (§8.2–8.3).

**The media buyer runs on the VPS, around the clock (since 2026-10-24 20:30, owner: «use cloude session on VPS 162.243.84.124 it work 24 hourse»).**
It is a Claude Code session in tmux `ads`, started by `ecms-media-buyer.service` at boot and restarted by `run.sh` when
it exits. The owner reads it and talks to it through Remote Control (the Claude app, session «ECMS media buyer»).

| Part | Where on the VPS | In this repo (`scripts/campaign/media-buyer/`) |
|---|---|---|
| Brief and rules (this section) | `/root/ecms-media-buyer/CLAUDE.md` | `CLAUDE.md` |
| Permissions (`dontAsk`, nothing else):<br>• read-only Meta tools<br>• update, publish (`ads_activate_entity`), new ad sets / ads / audiences<br>• one shell command | `/root/ecms-media-buyer/.claude/settings.json` | `settings.json` |
| Hook on the Meta write tools; it allows only:<br>• pausing an ad or ad set (never the campaign)<br>• the campaign's lifetime budget, up to 40,000 EGP<br>• publishing within this campaign<br>• new ad sets in this campaign, with no budget of their own, Egypt only<br>• new ads using the 24 approved creatives<br>• website, engagement and lookalike audiences | `/root/ecms-media-buyer/guard.mjs` | `guard.mjs` |
| Signup funnel: read-only JSON (`/etc/ecms/api.env`); per ad and per day, counts of started, verified, done and paid | `/usr/local/sbin/ecms-meta-funnel` → `/usr/local/lib/ecms-meta-funnel/funnel.mjs` | `ecms-meta-funnel`, `funnel.mjs` |
| Service and loop | `/etc/systemd/system/ecms-media-buyer.service`, `/root/ecms-media-buyer/run.sh` | `ecms-media-buyer.service`, `run.sh` |
| Daily log | `/root/ecms-media-buyer/log.md` | — |

**Its schedule:**
- On start (including after a reboot), it creates the daily 10:07 job and runs one check.
- Every daily run deletes and re-creates the job, which resets the 7-day limit on scheduled jobs.

**Its daily check:**
1. Meta: spend, impressions, link clicks, landing page views and CompleteRegistration, per ad.
2. The funnel script.
3. Apply the rules.
4. Add a row to `log.md`.
5. Report in the session, with a push notification when it took an action or something needs attention.

**Admin:**
- Look in: `ssh root@162.243.84.124`, then `tmux attach -t ads`; detach with Ctrl-b d.
- Stop: `systemctl stop ecms-media-buyer`.
- Raise the ceiling: `CEILING` in `guard.mjs` and the 40,000 in `CLAUDE.md`.

```sql
-- the same counts by hand (read-only, aggregates only): sudo -u postgres psql -X -q -d ecms_platform -f - on the DB server
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
select coalesce(utm->>'content','(none)') as ad, count(*) as started,
       count(*) filter (where status in ('verified','awaiting_approval','provisioning','done')) as verified,
       count(*) filter (where status = 'done') as done
  from signups where created_at >= '2026-10-24 19:57+03' and utm->>'campaign' like 'p7_leads_owners_202611%'
 group by 1 order by 4 desc, 2 desc;
ROLLBACK;
```

**What 1,000 a month takes** (about 15% of trials paying is a planning guess until day 30 gives a real figure):

| Goal | at 75 EGP per signup | at 150 EGP per signup |
|---|---|---|
| 1,000 signups a month | 75,000 EGP | 150,000 EGP |
| 1,000 paying centers a month (≈ 6,700 signups) | ≈ 500,000 EGP | ≈ 1,000,000 EGP |

20,000 EGP buys about 130–270 signups at these costs. Ads alone won't reach 1,000 paying centers a month. Two other
levers matter as much as budget:
- calling or messaging every trial within 24 hours on WhatsApp;
- a referral offer.

**Log** (spend from Meta; signups from the funnel query, started / verified / done):

| When (Cairo) | Spend EGP | Impr. | Link clicks | Signups s / v / d | Meta CR | EGP per done | Action |
|---|---|---|---|---|---|---|---|
| 2026-10-24 20:20 | 0 (reports lag) | 0 | 0 | 2 / 2 / 0 | 0 | — | none (learning) |
| 2026-10-24 20:31 | 128 | 1,608 | 15 | 2 / 2 / 1 | 0 | 128 | none (watch-only); 6 of 24 ads delivering; the log continues on the VPS (`log.md`) |

### 13.5 «الكتب والمذكرات» (2026-10-29, the books concept; for the lead to publish)

Two ads in the running ad set (`M-A1_eg_broad_signup_img+vid`, campaign `p7_leads_owners_202611_lifetime`), the §13.2
pattern: the **video ad** places the 1:1 15 s video in the feeds and the 9:16 15 s video in Facebook / Instagram Stories
and Reels, with text 1; the **image ad** places the 4:5 picture in the feeds and the 9:16 picture in Stories and Reels,
with text 2. Each on an uploaded creative (by `creative_id`, never inline: §13's lesson). The ad names follow §7
(`<creative>_<ratio>_v<n>` = `utm_content`); §13.2's `*-vid15_v3` / `*-img_v3` names predate the convention, so the
funnel query (§13.4) groups these two by `utm_content` like the others. Everything here is phase 1 of «الكتب والمذكرات»
(docs/INVENTORY.md, `/features/books`, help 35–38): **nothing about shipping, the reception camera or a notification to
parents** — check.ts lints these texts with every visible text of the kit.

<!-- gen:meta-live-books -->
| Ad (= utm_content) | Kind | Feeds | Stories / Reels | Copy | Final URL |
|---|---|---|---|---|---|
| books-v15_1x1_v1 | video ad | books_ar_1080x1080_15s.mp4 | books_ar_1080x1920_15s.mp4 | text 1, headline 1, description 1 | https://ecms.tadreb.live/p/books?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=books-v15_1x1_v1 |
| books-img_4x5_v1 | image ad | books_ar_1080x1350.png | books_ar_1080x1920.png | text 2, headline 2, description 2 | https://ecms.tadreb.live/p/books?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=books-img_4x5_v1 |

CTA «Sign up» (SIGN_UP), display link `ecms.tadreb.live`, landing `/p/books` (`/en/p/books` for the English copy).

**Arabic** — text 1 (the video ad), headline «الكتب والمذكرات من شاشة الاستقبال», description «تجربة مجانية 14 يومًا»:

> هل تُباع كتب المركز ومذكراته من دفتر، ولا تعرف كم بقي منها في المخزن؟
>
> «الكتب والمذكرات» في ECMS Pro:
> ✔ أصناف برموزها الشريطية، وملصقات تطبعها بنفسك
> ✔ البيع من شاشة الاستقبال بمسح بطاقة الطالب
> ✔ نسخة مجانية لكل طالب مشترك، مرة واحدة فقط
> ✔ «بيع سريع» لمن يشتري من خارج المركز
> ✔ استلام البضاعة والجرد وتقارير المخزون والمبيعات
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 (the image ad), headline «مذكراتك ونسخها المجانية في نظام واحد», description «دون بيانات دفع»:

> مدرس دروس خصوصية ولديك مذكرات لطلابك؟
>
> سجّل مذكراتك وكتبك، وسلّم كل طالب مشترك نسخته المجانية مرة واحدة، وبِع الباقي بإيصال، واعرف المتبقي في المخزن في أي وقت.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**English** — text 1 (the video ad), headline «Books and handouts at your front desk», description «14-day free trial»:

> Are your center’s books and handouts sold from a notebook, with no idea how many are left?
>
> “Books and handouts” in ECMS Pro:
> ✔ Items with their barcodes, and labels you print yourself
> ✔ Sales at the reception screen with a card scan
> ✔ One free copy for every enrolled student, once
> ✔ A quick sale for buyers from outside the center
> ✔ Goods receipts, stock counts, and stock and sales reports
>
> Try ECMS Pro free for 14 days, no payment details.

Text 2 (the image ad), headline «Handouts and free copies in one place», description «No payment details»:

> A private tutor with handouts for your students?
>
> Record your handouts and books, give every enrolled student their free copy once, sell the rest with a receipt, and know what is left in stock at any time.
>
> Try ECMS Pro free for 14 days, no payment details.
<!-- /gen:meta-live-books -->

**Live 2026-10-29 (owner: «update running campaign on meta with new ads»):** both Arabic ads published into ad set
`120250303497180430` (campaign budget unchanged), placement-customized like §13.2, CTA SIGN_UP, display link
`ecms.tadreb.live`, Advantage+ creative enhancements off.

| Ad | Ad id | Creative | Media |
|---|---|---|---|
| `books-v15_1x1_v1` (text 1) | `120250376816520430` | `1003555596125157` | videos `1706937011439920` (1:1, fallback) / `1783236209399048` (9:16: FB story + reels, IG story + reels) |
| `books-img_4x5_v1` (text 2) | `120250376817950430` | `4423509487866138` | images `ced0c852859c80ddd379b42a9a012e74` (4:5, fallback) / `352254936ad3f12bb93d552aa8760a12` (9:16) |

Media went to Meta through the public bucket (`campaign-upload/books/…`, deleted afterwards: 403). The VPS bot's
`guard.mjs` CREATIVES and its CLAUDE.md now include both creatives (26 ads); judge them from 2026-11-05.

### 13.6 «الحسابات»، «مسح بالكاميرا»، «ابدأ مركزك خطوة بخطوة» (2026-10-29, three concepts; for the lead to publish)

Three more concepts, each with two ads in the running ad set (`M-A1_eg_broad_signup_img+vid`, campaign
`p7_leads_owners_202611_lifetime`), §13.5's pattern: the **video ad** places the 1:1 15 s video in the feeds and the 9:16
15 s video in Facebook / Instagram Stories and Reels, with text 1; the **image ad** places the 4:5 picture in the feeds
and the 9:16 picture in Stories and Reels, with text 2. Each on an uploaded creative (by `creative_id`, never inline), the
ad named as its `utm_content` (§7). Every word below is generated from `scripts/campaign/copy.ts` (`META_LIVE_COPY`)
and linted by `check.ts` with the rest of the kit. The three ship as one add-on archive,
`ECMS-Pro-campaign-kit-2026-10-29b.zip` (`zip.ts --concept accounting,camera,start --name …`).

#### 13.6.1 «الحسابات» → `/p/accounting`

The ledger posted from every operation, «وردية الصندوق» at the reception, «إيرادات ومصروفات أخرى» with its printed
vouchers, expenses with the daily limit per cashier and approval, treasuries and transfers, the reports (docs/ACCOUNTING.md,
help 40–45), in both plans. Since 2026-10-30 (ACC-2, docs/ACCOUNTING.md §16–§20) also supplier bills and payments, aging,
the balance sheet, the period lock and opening balances. **Never:** teacher settlements, VAT or tax filing, payroll,
«replaces your accountant»; the daily limit is said without its figure (only the owner's
numbers appear in an ad, §2).

<!-- gen:meta-live-accounting -->
| Ad (= utm_content) | Kind | Feeds | Stories / Reels | Copy | Final URL |
|---|---|---|---|---|---|
| accounting-v15_1x1_v1 | video ad | accounting_ar_1080x1080_15s.mp4 | accounting_ar_1080x1920_15s.mp4 | text 1, headline 1, description 1 | https://ecms.tadreb.live/p/accounting?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=accounting-v15_1x1_v1 |
| accounting-img_4x5_v1 | image ad | accounting_ar_1080x1350.png | accounting_ar_1080x1920.png | text 2, headline 2, description 2 | https://ecms.tadreb.live/p/accounting?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=accounting-img_4x5_v1 |

CTA «Sign up» (SIGN_UP), display link `ecms.tadreb.live`, landing `/p/accounting` (`/en/p/accounting` for the English copy).

**Arabic** — text 1 (the video ad), headline «حسابات مركزك تُسجَّل تلقائيًا», description «تجربة مجانية 14 يومًا»:

> هل تعرف كم في صندوق الاستقبال الآن، وكم صرف مركزك هذا الشهر، وكم ربح؟
>
> «الحسابات» في ECMS Pro:
> ✔ كل عملية تُسجَّل قيدًا مزدوجًا تلقائيًا
> ✔ «وردية الصندوق» في شاشة الاستقبال: رصيد البداية، ثم النقدية المتوقعة والمعدودة والفرق
> ✔ «إيرادات ومصروفات أخرى» من الاستقبال، بإذن مطبوع لكل عملية
> ✔ حد يومي لمصروفات كل كاشير، وما يتجاوزه ينتظر الاعتماد
> ✔ الخزائن والتحويلات، و«ميزان المراجعة» و«دفتر الأستاذ» و«قائمة الدخل»
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 (the image ad), headline «صافي ربح مركزك أمامك كل شهر», description «دون بيانات دفع»:

> صاحب مركز وتريد أن تعرف صافي ربحك كل شهر؟
>
> كل تحصيل ومصروف في مركزك يُسجَّل في الدفاتر تلقائيًا، فترى «قائمة الدخل» وصافي الربح مقارنةً بالشهر السابق، وتجد على الصفحة الرئيسية صافي ربح الشهر والنقدية في الخزائن.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**English** — text 1 (the video ad), headline «Your center’s accounts, posted for you», description «14-day free trial»:

> Do you know what is in your front-desk drawer now, what your center spent this month and what it earned?
>
> “Finance” in ECMS Pro:
> ✔ Every operation posted automatically as a double-entry journal entry
> ✔ The cash shift at the reception screen: opening float, expected and counted cash, the difference
> ✔ “Other income and expenses” at the front desk, each with a printed voucher
> ✔ A daily expense limit per cashier; anything over it waits for approval
> ✔ Treasuries, transfers, the trial balance, the account ledger and the income statement
>
> Try ECMS Pro free for 14 days, no payment details.

Text 2 (the image ad), headline «Your center’s net profit, every month», description «No payment details»:

> You run a center and want to know your net profit every month?
>
> Every payment and expense at your center is posted to the ledger automatically, so you see the income statement and the net profit against the previous month, and the home page shows this month’s net profit and the cash in the treasuries.
>
> Try ECMS Pro free for 14 days, no payment details.
<!-- /gen:meta-live-accounting -->

#### 13.6.2 «مسح بالكاميرا» → `/features/reception`

The reception screen's «مسح بالكاميرا» (the scan bar and the «الكتب» tab): the student card's QR code or barcode and
the books' barcodes with the device's own camera — a phone, a tablet or a laptop's webcam —, switching cameras, the
torch where the device has one, over the secure link in a current Chrome or Safari. Nothing else is claimed.

<!-- gen:meta-live-camera -->
| Ad (= utm_content) | Kind | Feeds | Stories / Reels | Copy | Final URL |
|---|---|---|---|---|---|
| camera-v15_1x1_v1 | video ad | camera_ar_1080x1080_15s.mp4 | camera_ar_1080x1920_15s.mp4 | text 1, headline 1, description 1 | https://ecms.tadreb.live/features/reception?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=camera-v15_1x1_v1 |
| camera-img_4x5_v1 | image ad | camera_ar_1080x1350.png | camera_ar_1080x1920.png | text 2, headline 2, description 2 | https://ecms.tadreb.live/features/reception?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=camera-img_4x5_v1 |

CTA «Sign up» (SIGN_UP), display link `ecms.tadreb.live`, landing `/features/reception` (`/en/features/reception` for the English copy).

**Arabic** — text 1 (the video ad), headline «امسح بطاقة الطالب بكاميرا جهازك», description «تجربة مجانية 14 يومًا»:

> لا يوجد قارئ رموز في استقبال مركزك؟
>
> «مسح بالكاميرا» في شاشة الاستقبال في ECMS Pro:
> ✔ امسح بطاقة الطالب، رمز QR أو الرمز الشريطي، بكاميرا جهازك
> ✔ بالهاتف أو الجهاز اللوحي أو كاميرا الكمبيوتر المحمول
> ✔ ورموز الكتب الشريطية في تبويب «الكتب»
> ✔ تبديل الكاميرا، وتشغيل الكشاف في الأجهزة التي بها كشاف
> ✔ على الرابط الآمن، في أحدث إصدار من Chrome أو Safari
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 (the image ad), headline «شاشة الاستقبال على هاتفك دون قارئ», description «دون بيانات دفع»:

> مدرس دروس خصوصية وليس لديك قارئ رموز؟
>
> افتح شاشة الاستقبال على هاتفك، واضغط «مسح بالكاميرا»، ووجّه الكاميرا إلى بطاقة الطالب، فتظهر بطاقته لتحصّل أو تسجّل حضوره.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**English** — text 1 (the video ad), headline «Scan student cards with your camera», description «14-day free trial»:

> No scanner at your center’s front desk?
>
> “Scan with camera” on the reception screen of ECMS Pro:
> ✔ Scan the student’s card, its QR code or its barcode, with your device’s camera
> ✔ On a phone, a tablet or a laptop’s webcam
> ✔ And book barcodes in the “Books” tab
> ✔ Switch cameras, and turn the torch on where the device has one
> ✔ Over the secure link, in a current Chrome or Safari
>
> Try ECMS Pro free for 14 days, no payment details.

Text 2 (the image ad), headline «The front desk on your phone, no scanner», description «No payment details»:

> A private tutor with no scanner?
>
> Open the reception screen on your phone, press “Scan with camera” and point the camera at the student’s card: their card opens, so you can collect or check them in.
>
> Try ECMS Pro free for 14 days, no payment details.
<!-- /gen:meta-live-camera -->

#### 13.6.3 «ابدأ مركزك خطوة بخطوة» → `/features/dashboard`

«الجولة الإرشادية» (the welcome tour at the first sign-in, each screen's tour the first time, by permissions and
language, «؟», the portal's own tours) and the home page's «ابدأ مركزك خطوة بخطوة» (seven steps, a button to each
screen, progress by itself, «أرني كيف»): help 39 and 01, the `dashboard` page's rows.

<!-- gen:meta-live-start -->
| Ad (= utm_content) | Kind | Feeds | Stories / Reels | Copy | Final URL |
|---|---|---|---|---|---|
| start-v15_1x1_v1 | video ad | start_ar_1080x1080_15s.mp4 | start_ar_1080x1920_15s.mp4 | text 1, headline 1, description 1 | https://ecms.tadreb.live/features/dashboard?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=start-v15_1x1_v1 |
| start-img_4x5_v1 | image ad | start_ar_1080x1350.png | start_ar_1080x1920.png | text 2, headline 2, description 2 | https://ecms.tadreb.live/features/dashboard?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_leads_owners_202611&utm_content=start-img_4x5_v1 |

CTA «Sign up» (SIGN_UP), display link `ecms.tadreb.live`, landing `/features/dashboard` (`/en/features/dashboard` for the English copy).

**Arabic** — text 1 (the video ad), headline «ابدأ مركزك خطوة بخطوة», description «تجربة مجانية 14 يومًا»:

> تبدأ مع نظام جديد ولا تعرف من أين تبدأ؟
>
> في ECMS Pro يرشدك النظام بنفسه:
> ✔ «الجولة الترحيبية» عند أول دخول
> ✔ جولة قصيرة في كل شاشة أول مرة تفتحها، بحسب صلاحيات كل مستخدم وبلغته
> ✔ «ابدأ مركزك خطوة بخطوة»: سبع خطوات على الصفحة الرئيسية، لكل خطوة زر يفتح شاشتها
> ✔ «أرني كيف» بجوار كل خطوة: جولة ترشدك وأنت تنفذها بنفسك
> ✔ زر «؟» يعيد أي جولة ويفتح دليل الشاشة
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

Text 2 (the image ad), headline «نظام يرشدك وأنت تجهّز مركزك», description «دون بيانات دفع»:

> مدرس دروس خصوصية وتريد أن تبدأ بنظام لمجموعاتك؟
>
> تجد على الصفحة الرئيسية سبع خطوات: شعار مركزك، وأول مدرس، وأول مجموعة وحصصها، وطلابك، وبطاقاتهم، وأول حضور، وأول دفعة. وبجوار كل خطوة «أرني كيف» ترشدك وأنت تنفذها، ويُحدَّث التقدم تلقائيًا.
>
> جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.

**English** — text 1 (the video ad), headline «Set up your center step by step», description «14-day free trial»:

> Starting with a new system and not sure where to begin?
>
> In ECMS Pro the system guides you itself:
> ✔ The “Welcome tour” at your first sign-in
> ✔ A short tour of each screen the first time you open it, by each user’s permissions and language
> ✔ “Set up your center step by step”: seven steps on the home page, each with a button to its screen
> ✔ “Show me how” beside each step: a tour that guides you while you do it yourself
> ✔ The “?” button replays any tour and opens the screen’s guide
>
> Try ECMS Pro free for 14 days, no payment details.

Text 2 (the image ad), headline «A system that guides your setup», description «No payment details»:

> A private tutor ready to run your groups on a system?
>
> Your home page lists seven steps: your center’s logo, your first teacher, your first group and its sessions, your students, their cards, the first attendance and the first payment. “Show me how” beside each step guides you while you do it, and the progress updates on its own.
>
> Try ECMS Pro free for 14 days, no payment details.
<!-- /gen:meta-live-start -->

**Live 2026-10-29 (owner: «update meta running campaign»):** accounting and start published into ad set
`120250303497180430` (campaign budget unchanged), placement-customized like §13.5, CTA SIGN_UP, display link
`ecms.tadreb.live`, Advantage+ creative enhancements off. **camera** was held until the reception screen's phone layout
was fixed (it overflowed sideways at 390 px with a shift open, and text 2 sends tutors to it on a phone); published the
same evening after the fix went live (production 0665090c).

| Ad | Ad id | Creative | Media |
|---|---|---|---|
| `accounting-v15_1x1_v1` (text 1) | `120250382604350430` | `1625378632395875` | videos `1848321512966133` (1:1, fallback) / `1092719940197029` (9:16: FB story + reels, IG story + reels) |
| `accounting-img_4x5_v1` (text 2) | `120250382604760430` | `1882279546457549` | images `04112860d1ac2297fd67b8597c1e4718` (4:5, fallback) / `e8ea4b621c34c9ecd7351e1752d94895` (9:16) |
| `start-v15_1x1_v1` (text 1) | `120250382605100430` | `1780026149956674` | videos `1125716113695483` (1:1, fallback) / `2362229377921661` (9:16) |
| `start-img_4x5_v1` (text 2) | `120250382605520430` | `2586145728522618` | images `adba5715e3eb9b4a7d53106a3da90cc6` (4:5, fallback) / `90defc49dc7c00c2a703a220f51ddc53` (9:16) |
| `camera-v15_1x1_v1` (text 1) | `120250383370810430` | `1687995179609598` | videos `1484312363593775` (1:1, fallback) / `1178448511523722` (9:16) |
| `camera-img_4x5_v1` (text 2) | `120250383371030430` | `1879631439688247` | images `c9fad1978e58a3de57a94c7628b57de3` (4:5, fallback) / `e76f58fd2098c5865ebbc2dfde4d003a` (9:16) |

Media went to Meta through the public bucket (`campaign-upload/acc/…` and `campaign-upload/camera/…`, deleted afterwards:
403). The VPS bot's `guard.mjs` CREATIVES and its CLAUDE.md now include the six creatives (32 ads); judge them from
2026-11-05.
