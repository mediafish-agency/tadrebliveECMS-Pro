# Phase 11: complete website and help, the full campaign kit with music, the 3-minute tour

The owner's request (2026-10-24) is a website that describes every feature in full, a complete help center, a campaign
kit for all features, a long video that tours the whole system, and background music for the videos.

**Owner choices (2026-10-24):**
- **Music:** free-licence library tracks (commercial use without credit, e.g. Pixabay Music), with a licence record
  kept beside the kit. This replaces the "silent videos" decision in PHASE7-PLAN.md:23.
- **Tour:** about 3 minutes. An Arabic version with Arabic captions and an English version with English captions.
- **Site sound:** product loops stay silent. The tour is click-to-play with controls, and its music plays when the
  visitor presses play.

This file is the step-0 contract (C0, branch `p11-0`): every package works from it. The matrix of what covers each
feature is `docs/design/copy/coverage.md`; every package closes its rows there.

## Rules for every package

- **Arabic:** Egyptian MSA (docs/ARABIC-STYLE.md): رقم المحمول، المركز. Visible text says "mediafish", never Odoo.
- **Claims:**
  - Every feature sentence names something the shipped code does: check the code, not the docs (docs/LEARNING.md §1
    lags: the diagram, molecule and fill-in tools ARE shipped, `QUESTION_TYPES_P3`, help 24/25).
  - Protection wording only in the approved P2 lines (`docs/design/copy/learning/claims.md`, docs/LEARNING.md §3/§6).
    Never "DRM", never "cannot be recorded".
- **Prices** come only from the shared data (`PHASE10_LAUNCH_PRICES`, `LEARNING_COPY_FACTS`, `cms/seed/plans.ts`).
  «التعلّم» is named as part of «باقة التعلّم»; never "in both plans".
- **Excluded from all marketing:** the desktop app (its «قريبًا» page stays as it is) and the paused mobile app (help 22
  stays held behind the `apps` gate). The platform console is internal.
- **Deck first:** the seed and `docs/design/copy/**` change together (`apps/api/test/cms-seed/deck-sync.spec.ts`).
- **Fictitious data only:** «مركز النور التعليمي» (`alnour`, phones `0100000xxxx`).
- **Never** `git stash`, `pkill` (use `fuser -k <port>/tcp`), `git push`, deploys, or edits outside your owned files.
  Use `git -c safe.directory='*'`. Commit on your branch with the attribution line; the integrator merges.
- **Disk:** about 35 GB free. Delete your render frames as you go. Don't touch other worktrees' `.tmp`.

## Packages

| WP | Branch / worktree | Owns |
|---|---|---|
| M1 site media | `p11-m1` / `~/ecms-wt/s-p11-m1` | `packages/shared/src/cms.ts` (`MEDIA_LIMITS.video` only), `apps/api/src/core/media/*`, `apps/api/src/cms/media.controller.ts` (or wherever the upload limit lives), `apps/api/src/site-kit/context.ts` (`videoEl`), `apps/api/src/site-kit/assets/site.js` (only if a video change needs it), `deploy/caddy/*`, `scripts/test/caddy*.spec.ts`, `scripts/showcase/prepare.ts`, and the specs pinning them |
| W1 website | `p11-w1` / `~/ecms-wt/s-p11-w1` | `apps/api/src/cms/seed/pages/*`, `apps/api/src/cms/seed/globals.ts`, a new shots file `e2e/showcase/shots/features-b.ts` (+ its line in `e2e/showcase/shots.ts`), `docs/design/copy/{features,home,pricing,landing,seo,README}.md` (and `seo.py` output), `apps/api/test/cms-seed/seed-content.spec.ts` slug list, the comment at `apps/api/src/cms/seed/posts.ts:2` |
| W2 help | `p11-w2` / `~/ecms-wt/s-p11-w2` | `apps/api/src/cms/seed/content/help.ts`, `apps/api/src/cms/seed/posts.ts` (the help categories), a new shots file `e2e/showcase/shots/help-c.ts` (+ its line in `e2e/showcase/shots.ts`), `docs/design/copy/help/**`, `docs/LEARNING.md` §1 and §8.3 (facts only) |
| K campaign | `p11-k` / `~/ecms-wt/s-p11-k` | `scripts/campaign/**` (music, kit, tour), `docs/CAMPAIGNS.md`, `docs/PHASE7-PLAN.md:23` (the silent rule → music), `docs/design/copy/tour.md`, `docs/campaigns/*.csv` |
| I integrator (lead) | `p11-int` / `~/ecms-wt/s-p11-int` | merges; the combined showcase `prepare --merge`; the tour section in `home.ts` / `features.ts` (after M1 + K); `coverage.md` ticks; AI_PROGRESS.md |

`e2e/showcase/shots.ts` is touched by W1 and W2 (one import line each); the integrator resolves that one conflict.

### Showcase stacks (W1, W2): own ports and databases

Run the stack with the worktree's own variables (scripts/showcase/stack.sh header):

| WP | API | SITE | ODOO | DOOR | META | LMS | S3 | CDN | CDN_FRONT | APP | SHOWCASE_DB | SHOWCASE_TENANT_PREFIX |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| W1 | 3391 | 3491 | 3591 | 4491 | 3695 | 3696 | 3697 | 3698 | 3699 | 4493 | `ecms_platform_sc_w1` | `ecms_t_scw1_` |
| W2 | 3392 | 3492 | 3592 | 4494 | 3700 | 3701 | 3702 | 3703 | 3704 | 4495 | `ecms_platform_sc_w2` | `ecms_t_scw2_` |

- **Shots only, never a full run:** `SHOWCASE_ONLY=<your key prefixes>` with the four views. Then
  `npx tsx scripts/showcase/prepare.ts --merge --base-out ~/ecms-wt/s-p10-sm/.tmp/showcase/out`. That base holds every
  item production has (Phase 10 shipped from it), so the manifest keeps all of them and adds yours.
- **Seed anchor:** today in Cairo (the default). The integrator combines W1's and W2's `.tmp/showcase/shots` into one
  `prepare --merge` run.
- **`manifest.ts` conflicts** between W1 and W2 are expected. The integrator regenerates the file; don't hand-merge it.

## Shot keys (the existing conventions)

- **Feature page pictures:** `feat.<page slug>.<name>`. **Help steps:** `help.<article slug>.step<n>`.
- **Views:** `desk` (1440×900 @2x) and `phone` (390×844 @3x), each in `ar` and `en`. A key used by the site needs both
  languages in the views it uses.
- **Existing manifest keys** not used yet (reuse before shooting new ones): `feat.roles.*`, `feat.import-export.*`,
  `feat.lms.*`, `feat.subscription.*`, `feat.marks.exam-sheet`, `feat.payments.refund`, `feat.attendance.kiosk-ok`,
  `feat.reception.receipt`, `feat.center-website.theme`, `feat.center-website.builder`, `clip.import`,
  `clip.subscription-pay`, `clip.portal-signin`, `clip.dashboard`.

## W1: website

**New feature pages** (in `FEATURES`, `features.ts`; cards in the overview groups; shots in `feature-shots.ts`; each with
the step-by-step tour from its help guide, as the existing pages have):

| Slug | Arabic name | Covers | Help |
|---|---|---|---|
| `dashboard` | لوحة المتابعة | the home indicators, «ابدأ مركزك في خمس خطوات», notifications and announcements | 19, 01, 18 |
| `groups-schedules` | المجموعات والمواعيد | groups, schedules, sessions generation, master data (teachers, subjects, grades, rooms) | 17, 26 |
| `students` | الطلاب | the student record and its tabs, enrolments, the guardian, lists and import | 27, 02, 28, 29 |

**Expand:**
- `learning`: every staff tool (the nine question types, Word/Excel import, forms A/B with the answer sheet, item
  analysis, cheating signals, regrading and the grading queue, note boxes, diagrams, formulas and chemical equations);
  the learner side (free preview lessons, PIN slips, the public `/learn` catalog of the center's site); the 1080p
  setting. Link help 21, 23, 24, 25 and 33 at their NEW paths (`/help/learning/<slug>`).
- `lms`: a sentence and a link that set it apart from the built-in «التعلّم».
- `portal`: the «التعلّم» tab, and what guardians see.
- `roles`: the newer permissions (learning, chats, portal, website, WhatsApp Business).
- `import-export`: groups, master data and plans can be imported too; filters, grouping, favorites and menu pins.
- `center-address`: the custom domain, plus a help tour (help 31).
- `reception`: every tab (collect, attendance, memorization and homework, exams, the day summary).
- `attendance`: the «سجل الحضور» log.

**Also:**
- **Overview hero:** no "in both plans" while «التعلّم» is listed; say which plan holds it.
- **Home:** bento tiles for groups and the dashboard. The tour video section is the integrator's.
- **Pricing:** a groups and schedules group in the "in both plans" grid.
- **Footer** product links. **Announcement bar:** «التعلّم» (an approved line).
- **Counts:** `docs/design/copy/README.md` (pages, articles, landings, posts) and the `posts.ts:2` comment.
- **Slug list** in `apps/api/test/cms-seed/seed-content.spec.ts:67-72`.

## W2: help

**A new category `learning`** «التعلّم» in `posts.ts`, with its `og.help.learning` image. Articles 21 `learning`, 23
`protected-video`, 24 `quiz-questions-and-grading` and 25 `lesson-content-tools` move into it.
- Moving a post's category writes the 301 from its old path by itself (`cms/links.ts` `movePost` →
  `redirectMovedPath`); cms-sync saves posts through `PostsService`, so the move ships the redirects. **Prove it in a
  spec:** after the sync the old `/help/portal/<slug>` (and `/en/…`) answers 301 to `/help/learning/<slug>`.
- Fix every link to the old paths in the seed and the deck (help 16, 21, the deck, `features.ts`; W1 links the new
  ones).

**New articles**, each with numbered steps (`help.<slug>.step<n>` shots) and a deck file
`docs/design/copy/help/<nn>-<slug>.md`:

| # | Slug | Category | Subject |
|---|---|---|---|
| 26 | `master-data` | getting-started | teachers, subjects, grades, rooms |
| 27 | `student-page` | getting-started | the student page and every tab; enrolling; the guardian |
| 28 | `lists-filters-export` | admin | filters, grouping, favorites, export, pinning to the menu |
| 29 | `import-other-data` | getting-started | importing groups, master data and payment plans |
| 30 | `reception-tabs` | reception | the attendance, memorization and homework, and exams tabs of the reception screen |
| 31 | `center-domain` | website | the center address, a custom domain and its DNS records |
| 32 | `my-settings-and-devices` | admin | interface language, digits, dark mode, menus, devices sign-out, password change, the owner's password reset |
| 33 | `learning-for-students-and-guardians` | learning | the learner's and the guardian's guide: PIN slips, signing in, a course, a quiz, a video |

**Updates:**
- 21: numbered steps, plus printing the PIN slips.
- 23, 24, 25: pictures.
- 20: "every section has its own guide" must hold, so link 31 for «النطاق».
- `help/README.md` (23 is live).
- docs/LEARNING.md §1 (the shipped P3 tools, confirmed in `apps/web/src/app/shared/learning-editor/` and
  `packages/shared/src/learning/quiz.ts`) and §8.3 (help 23's gate is open).

## M1: site media

**`MEDIA_LIMITS.video`:** `maxDurationMs` 120 000 → **240 000**, `maxBytes` 10 MB → **24 MB**. `loopMaxDurationMs` stays
20 000 and loops stay silent. Video stays platform-library only.

**`videoEl`:** `muted` only when `playback === 'loop'`. A click-to-play video keeps `controls`, `preload="none"` and
its poster, so pressing play plays its sound. `site.js` must not mute click-to-play videos.
- Update `apps/api/test/site/phase7-media.spec.ts:103` and `e2e/admin-media-video.spec.ts:124`.
- Add a spec: a loop is muted with no audio track; a click video is not muted.

**Uploads:** a platform-only Caddy rule for `POST /api/platform/cms/media/video` with `max_size 26MB`, outside the
12 MB `@apiBody` (the way `@learnFiles` is), pinned in the Caddy spec. The API's upload size limit follows
`MEDIA_LIMITS`.

**`prepare.ts`:** a tour kind. `--tour <dir>` reads `tour-ar.mp4`, `tour-en.mp4`, `tour-ar-poster.jpg` and
`tour-en-poster.jpg` (K writes them to `.tmp/campaign/tour/site/`). The manifest gets the keys `tour.ar` and `tour.en`
(video, click, one AAC track allowed, ≤ 240 s, ≤ 24 MB, through `checkMediaVideo`) with their posters `tour.ar.poster`
and `tour.en.poster` (through `prepareMedia`). Clips keep their rules (≤ 20 s, no audio).

**Size:** the manifest, `seedManifestProblems()` and `media-manifest.spec.ts` accept the new kind.

## K: campaign (music, kit, tour)

**Music** (`scripts/campaign/music.ts`, `scripts/campaign/music/tracks.json`, `scripts/campaign/music/LICENSES.md`):
- **Four tracks:** one `tour` (≥ 3 min, or loopable cleanly) and `ads-a`, `ads-b`, `ads-c`. Calm and upbeat, no vocals.
- **Licence:** must allow commercial use in paid ads on Meta, TikTok and YouTube, with no credit required. Avoid
  tracks registered with YouTube Content ID.
- **Record per track:** title, artist, page URL, licence URL, a dated snapshot of the licence text, download date,
  sha256, length, role.
- **Storage:** the audio lives in `.tmp/music/`, never in git; the fetch checks the sha256. If the library needs a
  sign-in to download, stop and report the four page URLs: the owner downloads them.
- **Mix:** two-pass `loudnorm`, −14 LUFS integrated with TP −1.5 for ads, −16 LUFS for the site tour;
  `aresample=48000`; AAC stereo 160k (128k for the site); fade in 0.5 s, fade out 1.5 s over the end card.

**Kit:**
- **New concepts:** `marks` → `/features/marks`; `groups` (groups, schedules, master data) →
  `/features/groups-schedules`; `team` (roles, import/export, the center address) → `/features/roles`; `chat` →
  `/features/whatsapp-chat`; `allinone` (every feature, a montage) → `/`.
- `portal` gets videos and lands on `/features/portal`.
- **English** storyboards for every concept with video. The four formats stay as they are.
- **Music** on every video: drop `-an`, map the bed; the checks become "exactly one AAC 48 kHz stereo track" with the
  measured LUFS in the manifest (`audio: 'aac'`).
- `ALLOWED_PATHS` adds `/features/<slug>` (and `/en/…`) for the live feature slugs, read from the seed so it can't drift.
- **Copy for each new concept:** headlines, primary text, RSA, keywords. Run it through `check.ts` (MSA lint, claims,
  numbers).
- **Docs and zip:** CAMPAIGNS.md music rules (TikTok: use our licensed track, don't add TikTok library music), the zip
  README (every concept, including `learning`), and `music/LICENSES.md` in the zip.

**Tour** (`scripts/campaign/tour.ts`, `compose/tour.html`, deck `docs/design/copy/tour.md`):
- 1920×1080, 30 fps, built with `kit.js`'s stage, device frames, camera, ring and captions from the showcase shots and
  clips. AR uses Arabic shots and captions, EN uses English ones.
- **Rendering:** per chapter (frames deleted after each segment), then concatenated, then the `tour` bed.

| # | Chapter | s |
|---|---|---|
| 0 | intro: the name and the promise | 6 |
| 1 | dashboard and «ابدأ مركزك» | 12 |
| 2 | groups, schedules, master data | 12 |
| 3 | students, enrolment, import | 12 |
| 4 | attendance: register, QR cards, self check-in | 14 |
| 5 | reception and receipts | 12 |
| 6 | plans, dues, refunds | 12 |
| 7 | marks, exams, the results link | 12 |
| 8 | WhatsApp messages and reminders, notifications | 12 |
| 9 | WhatsApp Business and chats | 12 |
| 10 | the center's website and its domain | 12 |
| 11 | the student and guardian portal | 12 |
| 12 | «التعلّم»: courses, quizzes, protected video (captioned «في باقة التعلّم», P2 lines only) | 16 |
| 13 | roles, permissions, import/export | 10 |
| 14 | the two plans and the free trial (shared prices) | 10 |
| 15 | outro: the address and the call to action | 6 |

- **Captions** are written in `docs/design/copy/tour.md` first (AR and EN) and checked by `check.ts`'s text rules.
  Chapters 1–3 use W1's new shots once they exist; until then, the closest existing shots.
- **Outputs** (`.tmp/campaign/tour/`):
  - `ECMS-Pro-tour-{ar,en}-1080p.mp4` (CRF 20, AAC 160k, −14 LUFS) for YouTube and Meta;
  - `site/tour-{ar,en}.mp4` (1280×720, ≤ 24 MB, H.264 High ≤ 4.1, faststart, AAC 128k, −16 LUFS);
  - `site/tour-{ar,en}-poster.jpg` (1280×720, ≤ 120 KB);
  - `ECMS-Pro-tour-{ar,en}.srt`;
  - a contact sheet;
  - `ECMS-Pro-tour-<date>.zip` (both 1080p files, the SRTs, the posters, `LICENSES.md`).
- **Checks:** 175–190 s, exactly one AAC 48 kHz stereo track, loudness within ±1 LU of the target, true peak ≤ −1.5,
  and the site files accepted by `checkMediaVideo` (M1's limits).

## Integration (lead)

1. Merge M1 → K → W2 → W1 (`--no-ff`).
2. Combine W1's and W2's showcase shots into one `prepare --merge` run, adding the tour files (`--tour`).
3. The tour section: a file video block (`playback: 'click'`, the poster) under the home tour section and on
   `/features`, `tour.ar` on Arabic pages and `tour.en` on English ones, with its deck lines.
4. Final renders: the kit and the tour, using the merged shots.
5. Gates:
   - typechecks and the full vitest;
   - the cms-seed specs; the Caddy spec; the copy lint;
   - the e2e site specs;
   - Lighthouse budgets on `/`, `/pricing` and their English versions;
   - `scripts/campaign/run.sh`; `coverage.md` all closed.
6. The adversarial review: claims, Arabic, the music licence, and the M1 limit and Caddy changes.
7. Rollout with the owner's OK:
   1. backup;
   2. `deploy.sh`;
   3. `deploy-caddy.sh` (dry run first);
   4. `media-ship.sh`;
   5. `cms-sync --dry-run`, then the owner's OK, then `--apply`;
   6. prodcheck, including the 301s of the moved help articles and the tour playing with sound after a click.
