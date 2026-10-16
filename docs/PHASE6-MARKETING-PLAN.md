# ECMS Pro Phase 6: the marketing launch (website + help center)

> The owner starts selling now (2026-10-16). The public site `https://ecms.tadreb.live/` and its help center must
> present **everything that is live**, sell it well, and stay fast, private and truthful. Production = cfeec92 + docs.

## Context

**The site today.** The site is rendered by `ecms-site` (`apps/api/src/site-kit/**`, typed blocks from
`packages/shared/src/site/blocks.ts`). Its content lives in the platform CMS (`cms_pages`, `cms_globals`,
`cms_posts`, …). That content was seeded ONCE (2026-10-10) from `apps/api/src/cms/seed/**`, mirrored in
`docs/design/copy/**`.

**Production's CMS.** 24 pages, 8 globals and 14 posts. **No admin has edited any of them** (`draft_updated_by` and
`published_by` are null everywhere). No tool updates production's content from the seed: `migrate` seeds only an
empty CMS.

**What is missing from the site:**
- **Center websites** (live since 2026-10-11) and the **student/guardian portal** (live, opened per center) still say
  «قريبًا».
- **WhatsApp Business from the center's own number** is absent: one-click sends with sent/delivered/read ticks,
  automatic absence/results/exam messages, and portal codes from the center's number.
- The **WhatsApp chat inbox** is absent.
- **Paying the subscription online** is absent: Odoo's pay page with Fawry card, Pay at Fawry, wallet and myFawry.
- **Media on a CDN** is absent.
- The help center has no article on any of these. Its WhatsApp Business article (`12`) was never published in
  production.
- The contact globals are empty.

**Owner decisions (binding, 2026-10-16):**
- Sales WhatsApp and phone: **+20 11 25353363** («tadreb.live» number). It feeds a floating «تواصل عبر واتساب» button,
  the contact page and the footer.
- No email is shown. No working hours are shown.
- **No testimonials, customer logos or customer counts** until the owner supplies a real, approved one. Never invent
  any.
- Prices are unchanged: «الباقة الاحترافية» 1,140 ج.م monthly / 11,400 ج.م yearly, VAT included. The trial is 14 days
  with no payment data.

**Rules:**
- Every claim is traceable to shipped code or docs. «قريبًا» is used only for what is not live: the desktop app
  (downloads paused).
- Egyptian MSA (`docs/ARABIC-STYLE.md`) and full English.
- No third-party requests, cookies only as today.
- The site works without JS.

## Goals

1. **An outstanding sales site.** A stronger hero and visual story; the new features shown with crisp HTML/CSS
   product mocks (no screenshots, no images to load); a page per new feature; who it is for (owner, secretary, teacher,
   guardian); trust (security, privacy, backups, speed); clear pricing with what's included; objection-handling FAQ;
   WhatsApp sales button; a sticky mobile CTA.
2. **The help center covers every live feature,** with step-by-step articles in both languages.
3. **A safe way to ship content to production:** `cli/cms-sync` updates untouched seed content and never overwrites
   an admin's edit.
4. **Quality bar** (the production build, mobile and desktop):
   - Lighthouse ≥ 95 on performance, accessibility, best practices and SEO for `/`, `/pricing` and two feature pages;
   - CLS < 0.05;
   - axe: 0 serious or critical;
   - 0 console errors;
   - screenshots at 390 / 768 / 1440 in AR and EN;
   - `prefers-reduced-motion` respected.

## Contract (step 0, fixed; the work packages build against it)

**Mock screens.** `MOCK_SCREENS` (`packages/shared/src/site/blocks.ts`) gains five ids. WP-A renders them
(`site-kit/mocks/screens.ts`), WP-B uses them in the seed. The Arabic and English labels go in the `mock` field
options.

| id | What it shows (realistic, fictitious data: «سنتر النور التعليمي», «يوسف أحمد محمود») |
|---|---|
| `chat` | «محادثات واتساب» inbox: conversation list with unread badges, a thread with a guardian's reply to an absence message, the 24-hour window note, the composer |
| `wa-status` | Phone: an absence message sent from the center's own number, with «تم الإرسال / تم التسليم / تمت القراءة» ticks |
| `center-site` | Browser frame: a center's own website (hero, courses, teachers, contact) at `alnour.ecms.tadreb.live` |
| `portal` | Phone: the guardian portal: the student's attendance, marks, fees due, and a sign-in by code |
| `subscription` | «اشتراك المركز»: the plan, the next renewal, «الدفع الآن», the Fawry methods |

**Item badges.** Items of `feature-grid`, `feature-bento` and `feature-rows` (and the `product-tour` tabs) gain an
optional `badge: lText(24)`, e.g. «جديد» / «New». It renders as a small pill. Absent or empty means no pill.

**Site icons.** `siteIconSchema` gains: `message-circle`, `messages-square`, `globe`, `smartphone`, `shield-check`,
`credit-card`, `zap`, `check-check`, `user-round`, `graduation-cap`. Skip any that already exist; WP-A draws them in
`site-kit/icons.ts`.

**Globals:**
- `contact.whatsapp` = `+201125353363`;
- `contact.phones` = `['+201125353363']`;
- the email, address and hours stay empty.

WP-B sets these in the seed. WP-A renders:
- the floating WhatsApp button: marketing pages only; a plain `https://wa.me/201125353363?text=…` link with a
  prefilled «مرحبًا، أريد معرفة المزيد عن ECMS Pro» / English equivalent; no script, no tracking; hidden in print;
  respects the cookie banner's position;
- the contact block's phone and WhatsApp.

**No other schema change** without a note in `docs/CONTRACTS.md` («Phase 6») and the other WPs told through the lead.

## Work packages (exclusive file ownership)

| WP | Branch / worktree | Owns |
|---|---|---|
| **A — design & renderer** | `mkt-a-design`, `~/ecms-wt/s-mka` | `apps/api/src/site-kit/**` (blocks, mocks, themes, layout, icons, CSS), the contract edits in `packages/shared/src/site/blocks.ts`, `site.js` if any, site-kit specs, `docs/SITE.md` |
| **B — content** | `mkt-b-content`, `~/ecms-wt/s-mkb` | `apps/api/src/cms/seed/**`, `docs/design/copy/**` (deck + `seo.md` + lint), `apps/api/test/cms-seed/**` (deck-sync, mock-fidelity updated deliberately) |
| **C — content shipping** | `mkt-c-sync`, `~/ecms-wt/s-mkc` | `apps/api/src/cli/cms-sync.ts` + whatever small exports it needs from `apps/api/src/cms/*.service.ts`, its specs, `docs/OPS.md` § «Updating the site's content» |

### A — design & renderer

The visual bar: a confident, modern, Arabic-first SaaS site; the existing brand (red accent, Arabic type) kept and
elevated.
- **Hero:** a composed product stage that now also tells the WhatsApp story (the message with ticks, a reply in the
  inbox).
- **Rhythm:** richer section rhythm (contrast bands, soft gradients, depth); tasteful CSS-only motion (reveal on
  scroll via `@media (prefers-reduced-motion: no-preference)` + a tiny progressive `IntersectionObserver` in
  `site.js`; the content is visible without JS).
- **The five new mocks,** as polished as the existing ones; the badge pill.
- **Floating WhatsApp button;** a sticky bottom CTA bar on phones (`ابدأ تجربتك المجانية` + WhatsApp), not over the
  cookie banner or forms.
- **Better feature-page and pricing layouts** within the existing blocks.
- **Performance:**
  - inline critical CSS as today;
  - no web-font regressions;
  - CSS budget: total gzip CSS ≤ +12 kB over today;
  - JS budget: `site.js` ≤ +3 kB gzip.
- **Specs:** render specs for each mock / badge / button; the CSP spec unchanged (no new origins).

### B — content (Egyptian MSA + English, every claim checked against the code/docs)

**Home (rewrite):**
- announcement «جديد: واتساب للأعمال من رقم مركزك، ومحادثات واتساب»;
- hero;
- before/after pairs;
- bento of every feature (new ones badged «جديد»);
- showcase rows for WhatsApp Business, the chat inbox, center websites and the portal;
- «لمن ECMS Pro؟» (owner / secretary / teacher / guardian);
- tour tabs (+ chat, portal, center site);
- facts about the product (never customer numbers);
- trust and security (roles, daily encrypted backups, privacy notices, media on a CDN; claims from
  `docs/PRIVACY.md` / `docs/OPS.md`);
- steps, the pricing teaser, the FAQ, the CTA.

**Feature pages:**
- update `center-website` and `portal` (remove «قريبًا», full pages);
- new `whatsapp-business` and `whatsapp-chat`;
- update `reminders` (one-click API sends when connected, wa.me otherwise) and `marks` (results by WhatsApp);
- the overview lists all of them;
- the desktop app stays «قريبًا».

**Pricing:**
- everything included, with the new features;
- payment methods (Fawry card, Pay at Fawry, wallet, myFawry);
- FAQ on WhatsApp costs: **Meta bills the center directly for its conversations; ECMS adds nothing**. Check the
  wording against `docs/WHATSAPP.md`.

**About:** update.

**Contact:** the globals above.

**Help (new + updated, AR + EN):**
- `12-whatsapp-business` (dedicated app, any-app System User token, webhook guard, templates);
- `13-center-website`, `14-portal`, `15-whatsapp-chat`, `16-subscription-and-payment`;
- update `09-whatsapp-messages`;
- the help categories as needed.

**Blog:** three new posts (WhatsApp Business for centers; a website for your center; the guardians' portal), SEO-minded,
truthful.

**SEO:**
- titles and descriptions for every new page (`seo.md` via `seo.py`);
- `lint.py` clean;
- `deck-sync` and `mock-fidelity` specs updated with every deliberate difference explained.

### C — content shipping (`node dist/cli/cms-sync.js`)

**Modes:**
- `--dry-run` (default): prints per item `create | update | unchanged | skipped (edited by an admin) | removed-from-seed`,
  and the changed sections.
- `--apply`: performs the plan.

**Scope and matching:**
- `--only pages,globals,posts,categories` limits the run.
- Items are matched by their natural keys (page kind + slug, global key, post type + slug, category slug).

**Rules:**
- **create** what's missing, published.
- **update** an item only when no admin ever touched it: draft never saved by a user, and no version published by a
  user. Or when its live content equals the last content this tool or the seed wrote; record a fingerprint for that.
- Update through the same service code the console uses, so that versions (≤ 30), hooks, the site refresh queue and
  the purge behave identically. The publisher is "system" (null).
- **skip** anything an admin edited, and say so.
- **never delete:** items gone from the seed are reported only (`--archive-removed` archives them).

**Effects:**
- Idempotent (a rerun is all `unchanged`).
- Audited in `platform_audit` (`cms.sync`).
- Ends with the site purge/epoch bump the console uses.

**Specs (fresh DBs):**
- seed v1, then a changed seed → updated;
- an admin-edited page → skipped;
- dry-run writes nothing;
- rerun is a no-op;
- a new page is created and published;
- removed items are reported.

## Delivery

1. A, B, C in parallel (B can draft the copy in the deck while A lands the contract commit; B's seed then uses the
   new ids).
2. **Integration** (the lead, `--no-ff`: A → B → C on a branch `mkt-int` from `int`), then:
   - typechecks;
   - full vitest;
   - the door e2e;
   - `qa:lighthouse`, `qa:axe`, `qa:visual`;
   - local `cms-sync --dry-run/--apply` against a CMS seeded by the PRODUCTION code (git archive of cfeec92) → every
     item updated, none skipped.
3. **QA + adversarial review** (one agent):
   - **claims audit:** every sentence that states a capability is traced to code/docs, and a false one is a bug;
   - Arabic style;
   - links;
   - accessibility;
   - mobile;
   - the CSP;
   - privacy (no third-party requests).
4. **Fixes, then production:**
   1. backup;
   2. `scripts/deploy.sh`;
   3. `cms-sync --dry-run` (expect only creates and updates);
   4. `--apply`;
   5. browser check at 390 / 1440, AR + EN, 0 console errors;
   6. Lighthouse on production.

## Owner items (not blocking)

- A real testimonial and logo, when a center approves one.
- An email address and working hours, if wanted later. Both are editable in `/admin/content` → globals.
- After the sync, every page is editable in `/admin/content`. A page the owner edits is never overwritten by later
  syncs.
