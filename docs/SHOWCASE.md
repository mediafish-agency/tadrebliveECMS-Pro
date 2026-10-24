# The showcase pipeline (Phase 7, WP P7-D)

Real screenshots and short silent clips of ECMS Pro for the marketing site, the help center and the ad campaigns —
taken from the real app, on a center whose data is rich, realistic and **entirely fictitious**: «مركز النور التعليمي»
(`alnour`, phones `0100000xxxx`). Dev only: nothing here ships except the **manifest**
(`apps/api/src/cms/seed/media/manifest.ts`) that the CMS seed reads (docs/PHASE7-PLAN.md §C.5, §D). The binaries stay
out of git (`.tmp/` is ignored).

## 1. One command

```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
npm run build:shared && npm run build:api && npm run build:site
npm run build -w @ecms/web -- --configuration production   # the door serves a production build with the Taiga icons
scripts/showcase/run.sh                                    # [--anchor YYYY-MM-DD] [--no-clips]
```

`run.sh` = `stack.sh up --fresh` → `seed.ts` → the shots of the four views → the clips → `encode.ts` → `prepare.ts`.
About 45 minutes. Everything lands in `.tmp/showcase/`:

| Path | What |
|---|---|
| `stack/` | the stack's env files, logs, pid files, media files, the door's state |
| `seed.json` | the facts the seed hands to the capture (ids, tokens, the per-view actors, the seed's clock) |
| `shots/<view>/<key>.png` + `index.json` | every shot of a view (key, alt, size, console errors) |
| `clips/<name>/` (frames) · `<name>.mp4` · `<name>.poster.png` · `encoded.json` | the clips |
| `out/<sha256>.<ext>` | the shipped files, content-addressed (what `scripts/media-ship.sh` copies) |
| `contact-sheet.html` | every item at a glance, for a review |
| `failed/` | the page as it was when a shot or a clip failed |

Needs: the local Postgres (`docker compose up -d db` in `~/ecms-wt/int`), Google Chrome (`/usr/bin/google-chrome`:
Playwright's own Chromium cannot decode H.264), ffmpeg ≥ 6 with libx264, the pinned Caddy in `.tmp/caddy-bin/`
(docs/OPS.md §4.6).

## 2. The steps

### 2.1 The stack — `scripts/showcase/stack.sh up [--fresh] | down | status | drop | env`

An isolated copy of production's shape on its own ports and databases, every outside party faked:

| Part | Where | Notes |
|---|---|---|
| front door | `http://ecms.localhost:4490`, `http://alnour.ecms.localhost:4490` | deploy/local-caddy, `center_site` (the centers' websites on), the learning CSP (`ECMS_LEARNING=on` with the bucket's two origins) |
| console | `http://admin.ecms.localhost:4490` | the API's `CONSOLE_HOST` (production's shape since Phase 7): the seed's platform owner signs in there |
| API | `127.0.0.1:3390` | `NODE_ENV=development`, `DEV_ALLOW_RESERVED_SLUGS=alnour` (P7-A), `OTP_DELIVERY=log`, links carry the door's port |
| ecms-site | `127.0.0.1:3490` | production mode, its own copy of the settings without the dev-only keys |
| fake Odoo | `127.0.0.1:3590` | billing in the **production** environment (no «البيئة التجريبية» on the screens), signed callbacks |
| fake Meta | `127.0.0.1:3690` | WhatsApp Cloud API (`apps/api/test/fakes/fake-meta-graph.ts`) |
| fake LMS | `127.0.0.1:3691` | the LMS developer API (`apps/api/test/lms/fake-lms-server.ts`), production environment |
| learning bucket | `127.0.0.1:3692`, its CDN `3693` behind a CORS front `3694` | «التعلّم»'s bucket (`apps/api/test/fakes/fake-s3.ts`, the API's `LEARN_S3_*`); the protected player fetches the encrypted segments cross-origin through `scripts/showcase/lib/cors-front.mjs` (`LEARN_CDN_BASE`), as from the real CDN |
| transcode worker | on demand (`stack.sh worker-start` / `worker-stop`) | the REAL worker (`apps/transcode/dist/main.js`, built by `npx tsc -p apps/transcode/tsconfig.build.json`) with a fixed development token, on the console host; the seed runs it until its lecture is ready |
| databases | `ecms_platform_showcase`, centers `ecms_t_sc_*` | `drop` / `--fresh` remove only this stack's |

Every port moves with its `SHOWCASE_*_PORT` (API, SITE, ODOO, DOOR, META, LMS, APP, S3, CDN, CDN_FRONT) and the databases
with `SHOWCASE_DB` / `SHOWCASE_TENANT_PREFIX` (both `ecms_…`): a second stack beside another worktree's runs on its own
(`e2e/showcase/lib/world.ts` reads the same variables; e.g. s-p10-sm: 3497 / 4497 / 3697–3703, `ecms_sm_showcase`).

The settings are fixed development values written to `.tmp/showcase/stack/api.env` on every `up` (no real secret).
`down` stops only what `up` started (pid files); a stuck port is freed with `fuser -k <port>/tcp`, never a pattern kill.

### 2.2 The seed — `npx tsx scripts/showcase/seed.ts [--anchor YYYY-MM-DD]`

HTTP API only (the console, the staff app, the public forms and the fakes, as people and outside parties would use
them: every hook, code, charge and notification runs), deterministic (mulberry32 seed 7, the fixed lists of
`scripts/showcase/data/names.ts`), and built **backward from the anchor** (default: today in Cairo). About 35 s.

| Area | What the center gets |
|---|---|
| People | the owner (محمد عبد الرحيم), a secretary, a reception-desk account, 4 teachers with their user accounts, a self check-in device account |
| Groups | 4 subjects, 4 rooms, 8 groups (third secondary to third preparatory) whose schedules sit around the anchor's weekday, so «today» has a session done (08:30), one running at the scene's 10:30, and two later; math 12-A and 12-B are the same teacher, subject and grade |
| Students | 60, Egyptian names, guardians with their mobiles, six sibling families, schools, areas, tracks |
| Attendance | eight weeks of past sessions (created as the console does, then their lesson numbers and titles), late with notes, excused with reasons, absences made up in the twin group («حضر في مجموعة أخرى»), one cancelled session; today's physics session half checked in |
| Marks | recitation and homework on every present row; 2 published exams per group (one series over 12-A/12-B); results links |
| Money | monthly dues (450 / 350 EGP) paid month by month — most on time, some with October or September–October overdue, one partly paid —, three students on 3 installments, two on the whole course, sibling discounts, five payments at the reception desk «today», one refund with a deduction and the student withdrawn |
| WhatsApp | connected to the fake Meta, the template set submitted and approved, the processor notice accepted, one-click absence and dues reminders (sent → delivered → read ticks through `/__status`), chats (a question, a homework photo, a voice note, a medical certificate, a reply to an absence notice), replies, an opt-out |
| Portal | listed by the platform, the processor notice accepted, open to guardians and students with every section |
| Website | the starter site in the «أكاديمي» design, the teachers' profiles, the courses, contact and hours, English, a results page and news, published; three inquiries sent through the public form |
| LMS | keys, the production environment, instance, courses mapped to the grades, accounts for all but two students |
| Plans (Phase 10) | the two plans on sale (the Basic plan's prices beside migration 0018's, from `PHASE10_LAUNCH_PRICES`), billing on in **cart** mode with a v1.4 mediafish (order lines), «التعلّم» by plan, protected video for every learning center |
| Subscription | «باقة التعلّم» + one storage pack: the console locks the trial, the owner's reactivation order is paid at a Fawry outlet of the fake mediafish (its kiosk): **active**, then its month moved to its 19th day of 30 (SQL on the stack's platform DB, as `e2e/helpers/plans-world.ts`) — the days-left quotes of the upgrade and the packs |
| «التعلّم» (Phase 10) | `scripts/showcase/learning.ts`: on, code + PIN and mobile sign-in, the watermark at 0.3; physics (three units: text lessons with formulas, a PDF, two quizzes from an 8-question bank, the lecture «قانون أوم» made ready by the REAL worker, «توصيل المقاومات» uploaded and left in the queue), mathematics (published), English (a draft); the lectures are board slides drawn in Chrome and encoded by ffmpeg (`lib/lecture.ts`); five learners of physics 12 with a code and PIN each, two lessons done and the short quiz submitted (3 of 4); the storage of six earlier lectures (rows of «ملفات التعلّم», no file behind them: 3.9 GB of 10) |
| The twins | the same center's name on three more hosts (`nour-trial`: a trial, for the checkout with the two plans, the starter pages and the import; `nour-fawry`: a yearly «باقة التعلّم» order waiting at a Fawry outlet; `nour-basic`: paying on «الباقة الأساسية», the 19th day of its month — «ترقية إلى باقة التعلّم» quotes 12 days of 30) — every host reads `alnour.ecms.tadreb.live` in the pictures |
| Other | student cards printed (the onboarding step), an announcement, the platform's signup open (`instant`) |

A shot that **changes** data acts on a student reserved for its view (`collect.ar-desk`, `kiosk.en-desk`, `portal.ar-phone`
…: `seed.json` → `students`), so the four views never meet each other's changes; the clips have their own too and run
last.

### 2.3 The shots — `npx playwright test -c e2e/showcase/showcase.config.ts --project=<view>`

Views: `ar-desk`, `en-desk` (1440 × 900 CSS px at 2x), `ar-phone`, `en-phone` (390 × 844 at 3x, touch, an Android
Chrome user agent); Cairo time. `SHOWCASE_ONLY=feat.attendance,help.portal` limits a run to the keys that start so.

For every shot (`e2e/showcase/shots.spec.ts`):
- the page's clock is the **scene**: the anchor day at 10:30, Cairo (`clock.install`, then `setSystemTime` back to 10:30
  before every shot: a running clock, so debounced screens still answer); a signed-in context is renewed after 8 minutes
  (the access token lives 15); reduced motion;
- signed in once per role and view (the staff user's saved language is replaced by the view's in the auth answers,
  nothing is saved);
- the network is **settled** as `scripts/dev/screens.mjs` does (no request in flight for 500 ms; the notifications
  stream excluded), the fonts loaded, two frames painted;
- the step **highlights**: a red ring around an element and its step number (CSSOM only, so any page's CSP holds;
  inside the full-screen `tui-root` on the reception screen and the kiosk);
- Taiga's toasts and tooltips hidden, the caret hidden, the pointer moved off the page;
- **presented** (`e2e/showcase/lib/present.ts`) — what the browser *shows* is production-like and stable, never what the
  server stores:
  - hosts: `alnour.ecms.localhost:4490` (and the twins') → `alnour.ecms.tadreb.live`, `ecms.localhost` →
    `ecms.tadreb.live`, in the API's JSON answers and in the page's text and attributes;
  - one-time tokens in links (`/r/…` receipts, so the receipt's **QR code** is re-rendered from a fixed link; `/s/…`
    results; `/portal/login#t=…`; the WhatsApp webhook path; the webhook verify token) → fixed look-alikes;
  - the seed's clock: everything the seed did «today» happened during its run (a minute of real time, any hour); those
    instants are laid out over the anchor's morning by the seed's step — step *i* from 08:40 + 6 *i* minutes (the
    attendance ≈ 09:22, the desk's payments ≈ 09:28, WhatsApp ≈ 09:40, the website ≈ 09:52 …), plus the whole minutes
    since the step began; a day after them stays a day after (WhatsApp's reply window); anything newer (made during
    the capture) reads as 10:30;
- the PNG (`page.screenshot`, device scale, animations off); a console error fails the shot.

### 2.4 The clips — `--project=clips`, then `npx tsx scripts/showcase/encode.ts`

`e2e/showcase/clips.spec.ts` records each clip with CDP `Page.startScreencast` (JPEG q92, 2x;
`e2e/showcase/lib/screencast.ts`), `page.clock.install` at the scene's time, a soft red pointer gliding to each click.
`encode.ts` holds every frame for its real duration (concat demuxer), then 30 fps, the long edge at 1280 px (desk
1280 × 800, phone 592 × 1280):

```
libx264 -crf 20 -preset slow -profile:v high -level 4.1 -pix_fmt yuv420p -movflags +faststart -an -map_metadata -1 -fflags +bitexact
```

A clip is checked: 6–12 s (a loop is never longer than 20 s), ≤ 10 MB; its poster is the frame the clip marked (else the
last one). The clips change the center for good (a payment, a message, a publish): rerunning them needs a fresh seed.

### 2.5 Prepare — `npx tsx scripts/showcase/prepare.ts`

- Every PNG (shots and clip posters) goes through the **console's own** `prepareMedia()`
  (`apps/web/src/app/shared/site-editor/image-prepare.ts`, bundled with esbuild, run in Chrome): the original (≤ 2560 px,
  WebP), the WebP variants w640 / w1280 / w1920 and the 1200 × 630 JPEG `og` crop — exactly what a console upload sends.
- Every MP4 goes through the API's `checkMediaVideo()`; its blanked bytes are the shipped file.
- Files are written once as `<sha256>.<ext>` in `.tmp/showcase/out/`.
- An item's address is the API's own: `sha256(checkMediaImage(original).bytes)` / `sha256(checkMediaVideo(mp4).bytes)`.
- `manifest.ts` is written sorted by key and validated with `seedManifestProblems()` (any problem: exit 1); every file it
  names is re-read and its sha256 and size compared.
- `.tmp/showcase/contact-sheet.html`.

## 3. The keys (the contract with P7-E)

`e2e/showcase/shots.ts` is the shot list; its modules are `shots/features.ts`, `shots/learning.ts` (Phase 10),
`shots/help-a.ts` (articles 01–10), `shots/help-b.ts` (11–20) and `shots/og.ts`. A manifest key is `<shot key>.<desk|phone>.<ar|en>`:

| Family | Key | Views |
|---|---|---|
| feature pages | `feat.<feature page slug>.<screen>` — slugs of `cms/seed/pages/features.ts`, plus `feat.dashboard` and `feat.subscription`; Phase 10's `feat.learning.*` and the plans' `feat.subscription.*` (`shots/learning.ts`) | desk ar/en; phones where the screen is a phone's (the student's) |
| help steps | `help.<article slug>.step<n>` — 01–16's slugs, and the new `groups-and-schedules` (17), `notifications` (18), `dashboard` (19), `center-settings` (20) | desk ar/en; the guardian's portal steps on phones |
| Open Graph | `og.default`, `og.feat.<slug>`, `og.help.<category>`, `og.landing.<landing slug>` — 1200 × 630 | ar-desk only, the key kept as it is |
| clips | `clip.<name>.<desk|phone>.ar` (video) with `posterKey` `clip.<name>.poster.<desk|phone>.ar` (image) | ar |

Each item carries its bilingual alt text (Egyptian MSA, docs/ARABIC-STYLE.md) and `capture` (shot, view, commit, anchor).
The step number on a ring is the step's number in the article; where an article numbers its own sections (12: ٥–٩),
the key keeps the article's number.

## 4. Determinism

The same anchor on the same day gives the same data (the seed's ids, codes, names, amounts and dates are fixed), and
the same pictures — with these exceptions:

- **The server's «today».** The API and Postgres decide what is today, what is overdue and a session's phase by their
  own clock; the anchor should be the day of the capture (the seed warns otherwise). Another day = other dates
  everywhere, by design.
- **Instants of the run.** present.ts maps the seed's instants onto the morning by the step they belong to plus the
  whole minutes since the step began: a step that runs longer than a minute on one run can move a shown time by a
  minute.
- **The order of the views.** The views share one center: a payment collected in `ar-desk` shows in `en-phone`'s
  dashboard totals. A rerun in the same order (run.sh) gives the same totals; another order other totals.
- **Server-computed «next» things** (the portal's next session, a dashboard's «live now») follow the server's real clock
  when they are computed on the server.
- **The kiosk's scan** (`feat.attendance.kiosk-ok`, the `kiosk-scan` clip) runs on the real clock: the device checks
  in by the server's time, so the shot carries the run's hour.
- **Measured** (2026-10-17, two clean runs of `ar-desk` + `en-desk`, the same anchor): 310 of 327 PNGs byte-identical.
  The 17 others differ only in: the notification badge, the signup's OTP digits (`help.create-your-center.step2`: a
  new random code each run), the LMS's background sync times (`feat.lms.subscriptions`, `help.learning-platform.*`:
  the sweeper runs on its own schedule after the seed) and the kiosk's real time.
- **The notification counter** grows during a run (each collection, check-in or message notifies): a badge may differ
  between two shots of the same page, and between runs if the order of shots changes.
- **Clips** are never byte-identical: a screencast's frame times follow the machine. `+bitexact` keeps the container
  free of encoder strings and dates.
- **Fonts and Chrome's encoders** are the machine's: another Chrome version or font set changes pixels (and the WebP /
  JPEG bytes).

## 5. Adding a shot

1. Pick the module (`shots/features.ts`, `shots/help-a.ts`, `shots/help-b.ts`, `shots/og.ts`) and add an entry:

   ```ts
   {
     key: 'feat.payments.installments', role: 'owner', path: A('/m/installment'), views: DESK, wait: tid('list-table'),
     prepare: async (k) => { await k.tid('cp-toggle').click(); await k.tid('cp-filter-overdue').click(); await k.page.keyboard.press('Escape'); },
     highlights: [{ target: tid('list-row-0'), step: 2 }],
     alt: { ar: 'الأقساط المتأخرة في السداد', en: 'The installments behind on payment' },
   },
   ```

   - `role`: `owner`, `secretary`, `reception`, `teacher`, `kiosk`, `trial-owner`, `fawry-owner`, `basic-owner`,
     `learner` (Phase 10: the view's own student of `learning.learners['learn.<view>']`, signed in with their code and
     PIN — each view a device of their own) or `public`; `host` only when it is not the role's own (`platform` for `/signup`).
   - A scroll inside the app: `scrollMain` (the app's own scroller only; `scrollTo` / `reveal` also move
     `overflow: hidden` ancestors, which shifts a shell like the subscription page's).
   - `path`: a browser path (the center's staff app lives under `/admin`: `A('/…')`); a function of the kit for ids.
   - `wait`: a selector visible once the page is open (before `prepare`).
   - `prepare`: clicks, fills, scrolls (`reveal`, `scrollTo`, `tab`, `button` in `lib/shot-kit.ts`). A shot that
     changes data acts on a student reserved for its view (`k.actor('collect')`), or undoes it in `after`.
   - `crop`: the viewport (default), `{kind:'full'}`, or `{kind:'selector', selector, pad}`; `viewport` for its own size.
   - `alt`: both languages, MSA (docs/ARABIC-STYLE.md); `scripts/test/arabic-lint.spec.ts` checks the manifest.
2. Run it alone: `SHOWCASE_ONLY=feat.payments.installments npx playwright test -c e2e/showcase/showcase.config.ts --project=ar-desk`,
   look at `.tmp/showcase/shots/ar-desk/<key>.png`, then the other views.
3. A screen identical to another shot is refused by the manifest («the same picture as …»): give it its own ring or crop.
4. `npx tsx scripts/showcase/prepare.ts` regenerates the manifest and the contact sheet — or, for a run of a few new or
   refreshed shots on top of a released generation, `prepare.ts --merge [--base-out <dir>]`: every manifest item this
   run did not capture is kept as it is, its files copied from the base generation's `out/` (default
   `~/ecms-wt/s-p7d/.tmp/showcase/out`), so a release ships and imports only the new items. The contact sheet then lists
   this run's items first, and the campaign kit reads each picture from this run's output first, then the base's
   (`scripts/campaign/kit.ts showcaseFile`).
5. Phase 11: the website's new screens are in `e2e/showcase/shots/features-b.ts`, the help articles 21 and 23–33's in
   `shots/help-c.ts`; `scripts/showcase/help-extras.ts` (called by `seed.ts` inside the «التعلّم» step, runnable alone) adds
   the question types, an essay quiz with 5 submitted attempts and a learner PIN with a device-limit alert they show.
6. Phase 11: `prepare.ts --tour <dir>` (with or without `--merge`) adds the product tour: `tour-{ar,en}.mp4` and
   `tour-{ar,en}-poster.jpg` from `<dir>` (the campaign kit writes them to `.tmp/campaign/tour/site/`) become the items
   `tour.ar` / `tour.en` (video, `playback: 'click'`, one AAC track allowed, ≤ 240 s, ≤ 24 MiB, through
   `checkMediaVideo`) with their posters `tour.ar.poster` / `tour.en.poster`. Clips keep their rules (≤ 20 s, silent).

## 6. Troubleshooting

- **«center alnour already exists»**: the seed needs a fresh stack (`stack.sh up --fresh`).
- **The kiosk shots** need a session within one Cairo day: run before 22:30.
- **A port answers already**: `stack.sh status`; free it with `fuser -k 3390/tcp` (never `pkill`).
- **A shot fails**: `.tmp/showcase/failed/<view>/<key>.png` is the page at that moment; `test-results/showcase/` has
  Playwright's context.
- **The sign-in limit** (10 a minute per host): every sign-in takes a slot of `.tmp/e2e-stack/sign-ins.json` first
  (`e2e/helpers/door.ts signInSlot`); a run waits rather than fails.

## 7. Phase 10: «التعلّم» and the two plans (S6, 2026-10-23)

A merge run on top of the released generation (anchor 2026-10-17): a fresh stack and seed, then only the new and
refreshed shots in the four views, the player's clip, `prepare.ts --merge`:

```bash
export SHOWCASE_API_PORT=… SHOWCASE_DB=…   # only beside another stack (§2.1)
bash scripts/showcase/stack.sh up --fresh && npx tsx scripts/showcase/seed.ts
for v in ar-desk en-desk ar-phone en-phone; do
  SHOWCASE_ONLY=feat.learning,feat.subscription,help.subscription-and-payment,og.feat.learning,og.landing.learning-video,og.help.subscription \
    npx playwright test -c e2e/showcase/showcase.config.ts --project=$v
done
SHOWCASE_ONLY=clip.learn-player npx playwright test -c e2e/showcase/showcase.config.ts --project=clips
npx tsx scripts/showcase/encode.ts learn-player && npx tsx scripts/showcase/prepare.ts --merge
```

- **The staff side:** the course with its units and lessons, the text lesson's editor with its formulas, the quiz
  builder, the video lesson held at the encoder (`feat.learning.video-processing`: the worker protocol claims the second
  lecture's job, probes it and reports 46 % of 720p — e2e's FakeWorker; the lease is kept in `.tmp/showcase/hold.json`
  across the views) and the ready one (`feat.learning.video-ready`, made by the REAL worker during the seed).
- **The student's side** (`role: 'learner'`): «مقرراتي» with the progress, the text lesson, the quiz taken on a phone
  (on the real clock: the attempt's countdown is the server's), the protected player playing the lecture with its moving
  watermark (the first name, the code, the session code, the time), and the lecture alone (`feat.learning.lecture`, the
  home bento's picture); the clip `clip.learn-player` (a phone, 12 s).
- **The plans:** «باقتك» with the learning storage (`feat.learning.storage`), the checkout's two plans, the upgrade's
  days-left quote (`nour-basic`), «زيادة المساحة», «تغيير الباقة عند التجديد», the Fawry reference page of cart
  payments, and help 16's five steps again (the old pictures showed the one-plan invoice pages).
