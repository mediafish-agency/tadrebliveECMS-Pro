# ECMS Pro, round 2: security fixes, tadreb.live redesign (Taiga UI 5 + Rubik), Tauri desktop app

## Context

ECMS Pro is live (round 1 plan executed; archived in `docs/PLAN.md`): `ecms.tadreb.live` serves the platform console and `demo.ecms.tadreb.live` the demo center.

You asked for three things:
- a professional UI framework instead of the current Angular Material look
- the **Rubik** font
- the **tadreb.live logo colors as the brand identity**, with the logo shown as "Powered by tadreb.live"

**Decisions you made:**
- **Taiga UI 5.26** replaces Angular Material.
- A **thin Tauri desktop shell** is added in this round.

Separately, the adversarial review that just finished confirmed **38 findings, about 30 unique**: 1 critical, 13 high, the rest medium. The list is in `scratchpad/review-confirmed.json` and will be copied to `docs/review-round1.md`. They must be fixed **before** the redesign, because the redesign rewrites nearly every web file.

**Verified facts:**
- **Packages:** all Taiga 5.26 packages declare `@angular/core >=19`. Taiga ships an Arabic language pack (`@taiga-ui/i18n/languages/arabic`). Its RTL support comes from the DOM `dir` attribute, which `I18nService` already sets.
- **Font:** Rubik variable (`@fontsource-variable/rubik` 5.3.0) includes an **Arabic subset**, so one font covers both languages.
- **Brand colors** (sampled from the logo): charcoal `#444444`, signal red `#DC0022`.
- **Build machine:** has Rust 1.95, WebKitGTK 4.1 and the other Tauri Linux dependencies. `@tauri-apps/cli` is at 2.12.1.
- **Size of the migration:** Material is used in 82 web files (about 900 `mat-*` elements across about 17k lines). The full component mapping (Material → Taiga 5, with snippets), theming tokens, RTL notes and pitfalls are in the research brief. It will be saved as `docs/design/taiga-migration.md`.

## Phase A: fix the confirmed review findings (about 45 minutes)

**Setup**
- One workflow with **5 fixer agents**, each in its own worktree with disjoint paths.
- Every fix gets a regression test.
- Each agent's gate: `tsc`, `vitest`, the full e2e run.

| Agent | Findings it fixes |
|---|---|
| **A-auth** | See below |
| **A-billing** | See below |
| **A-ops** | See below |
| **A-domains** | See below |
| **A-web** | See below |

**A-auth:** `users/`, `registry/write`, `engine.service`
- An admin password reset must revoke all of that user's sessions; same rule on role changes and deactivation.
- Archive/unarchive must run the model hooks, so the last-owner check applies and non-owners cannot edit an owner's login, phone or email.
- Replace the email validator with one that cannot backtrack catastrophically.
- Bulk update: batch the writes and cap how many rows it locks.

**A-billing:** `modules/{billing,groups,attendance}` plus registry flags
- A session's `groupId` must not be writable (blocks the teacher pivot into another group).
- Session teacher must follow the group when the group is reassigned.
- Attendance edited through the generic engine must go through the same billing settlement, or be made read-only there.
- Cancelling or deleting a session must settle its per-session charges.
- No double billing when a plan changes or a student re-enrolls.
- Activating a waitlisted enrollment bills from the activation date.
- Withdrawing a student cancels their future installments.
- Hard-deleting an enrollment closes its plan.
- Closing a group, or moving its end date earlier, stops billing.
- Capacity check takes a real lock, so two enrollments can't both get the last seat.
- Attendance changes and payments for the same student are serialized.
- Reusing an `Idempotency-Key` with a different body returns 409.
- Session generation must not recreate moved sessions or backfill past days.

**A-ops:** `import-export`, `db/tenant-pools`, `export.service`, `tls-ask`
- Import parsers stream and enforce the row and column limits while parsing, not after.
- The error file is written with exceljs's streaming writer.
- Export slots are released on client abort or error.
- Every checked-out pool client gets an `error` listener.
- Pool eviction is reference-counted: no `end()` while a pool is in use.
- tls-ask: negative cache plus a rate limit, so random SNI/Host traffic cannot exhaust the platform pool.
- Batched sequence reservation for imports.

**A-domains:** `platform/domains*` plus an **additive** platform migration
- Each domain row gets a verification token.
- Verification requires a TXT record `_ecms-verify.<domain>` with that token, plus a CNAME or A record.
- The unique constraint applies to verified domains only.
- Unverified claims expire after 72 hours.

**A-web:** these files are rewritten in Phase C anyway, so fix only the logic (store/service), not the templates.
- Payment dialog cannot close while a payment is being sent, and refreshes afterwards.
- Assign-plan preview resets when the plan changes.
- Choosing an import template merges into the mapping instead of wiping it.
- Group-by: stale responses are ignored and "Load more" goes past 200.
- Attendance autosave stops on permanent errors or when leaving the page.
- The datepicker finding (Arabic digits, Saturday week start) is fixed by Taiga in Phase C.

**Then:**
- I merge, run the full gates and e2e, and deploy with `scripts/deploy.sh`.
- Run the production smoke test.
- Copy `/mnt/D` to `main` and push.

## Phase B: design foundation (lead, about 30 minutes)

### Aesthetic direction: "Signal" (from the logo's red ▷ chevron)
- **Overall feel:** calm, editorial, professional, with charcoal ink on warm paper. Red appears only as a *signal* that guides the eye. It is never wallpaper.
- **Color:**
  - Canvas `#F7F6F3` with a very faint dot-grid "notebook" texture.
  - Cards white, 1px `rgba(68,68,68,.12)` border, radius 14px. A soft shadow appears on hover only.
  - Text `#2B2B2B` and `#444444`.
  - Signal red `#DC0022`, with hover `#C4001F` and pressed `#A3001A`.
  - Dark mode: `#1E1E1E`, `#262626` and `#2C2C2C` surfaces. Red stays.
- **Signal motifs:**
  - The active sidebar item gets a red chevron notch on its inline-start edge, and page titles carry a small red ›.
  - Both mirror automatically in RTL (`scaleX(var(--tui-inline))`).
  - Focused list rows get a red inline-start bar.
  - KPI tiles get a thin red progress or underline accent.
- **Typography:**
  - **Rubik Variable** everywhere: Arabic and Latin, UI and receipts.
  - Headings at weight 600 with tight tracking. Body at 400, 14px, line-height 1.6 for Arabic.
  - Money and KPIs use large weight-500 Rubik with tabular numerals.
- **Taiga token mapping** (from the research):
  - `accent-1` = charcoal: default buttons, checked controls, textfield focus. This keeps "focused" visually distinct from "invalid".
  - `accent-2` = red. `appearance="accent"` is used for the **one primary CTA per screen**: جديد, حفظ, تحصيل, دخول, استيراد.
  - Links use red text. Statuses keep Taiga's defaults and always pair color with an icon.
- **Layout:**
  - Charcoal `#2B2B2B` side navigation (`TuiNavigation` aside, collapsible to an icon rail) with white Rubik labels and the red active chevron.
  - White top bar: center logo and name, ع/EN switch, theme toggle, user menu.
  - The **"Powered by tadreb.live"** logo appears in four places: the sidebar footer (white variant), the login footer, the receipt footer, and the Tauri center picker.
- **Login page:**
  - Split screen. The start side is a charcoal panel with an oversized outline chevron in red, the Arabic tagline «كل حاجة في السنتر… في مكان واحد», and three feature bullets.
  - The end side holds the form card.
  - The tadreb.live logo sits at the bottom.
- **Motion:**
  - One orchestrated entrance per page: 8px rise plus fade, with staggered `animation-delay` on dashboard KPI tiles and cards.
  - The chevron nudges on nav hover. Skeleton loaders while data loads.
  - Everything is disabled under `prefers-reduced-motion`.
- **Brand assets** (generated from the attached logo):
  - `public/brand/tadreb-live.png` (charcoal and red) and `tadreb-live-light.png` (charcoal recolored to white, for dark surfaces).
  - An SVG mark (red chevron on a charcoal rounded square) used as the favicon, the PWA icon and the Tauri icon source.

### Foundation tasks (lead)
1. Install the Taiga 5.26 set exactly as in the research brief:
   - Pin `@taiga-ui/design-tokens@0.320.0`.
   - Add `less`, `@types/dom-speech-recognition`, `@maskito/*`, `libphonenumber-js`, `@fontsource-variable/rubik`.
   - Add `@tauri-apps/cli@2.12.1` (dev).
   - Keep `@angular/cdk`, `material-symbols` and `date-fns`. Remove `@angular/material` and Cairo at the end of Phase C.
2. **`angular.json`:** load the Taiga theme `.less` first, then `styles.scss`. Copy the icon assets from the root `node_modules` (glob).
3. **`app.config.ts`:**
   - `provideTaiga({ scrollbars: 'native', fontScaling: false })`.
   - `TUI_LANGUAGE` computed from `I18nService.lang()`, using Arabic (with Egyptian overrides) and English.
   - `tuiDateFormatProvider` dd/mm/yyyy, and a calendar week starting on Saturday.
   - Date and time value transformers so form values stay `'YYYY-MM-DD'` and `'HH:mm'`.
   - Textfield and button sizes driven by density.
   - `tuiValidationErrorsProvider` wired to the Arabic error messages.
4. `<tui-root>` wraps the app.
5. **`ThemeService`** writes `TUI_DARK_MODE`. A pre-boot script sets `tuiTheme` on `<body>`. `I18nService` drops `DateAdapter`.
6. **Icons:** keep Material Symbols Rounded through the `@font.<name>` icon resolver, setting `--tui-font-icon`. Codemod rule: `<mat-icon>x</mat-icon>` → `<tui-icon icon="@font.x"/>`.
7. **Design system files:**
   - `apps/web/src/styles/` holds the tokens, Taiga overrides, signal motifs, motion, print.
   - `docs/DESIGN.md` holds the visual rules plus approved Taiga recipes for every primitive.
8. **Shared adapters** in `shared/ui`, so feature agents never touch raw Taiga dialog/notification plumbing:
   - `Toast` reimplemented on `TuiNotificationService`. Same public API.
   - `ConfirmService` on `TUI_CONFIRM`.
   - A `DialogService` wrapper: `open(component, {data, label, size}) → Promise<result>`.
9. **Showcase route** `/design` (dev only): every primitive in AR/EN and light/dark (button, textfield and errors, select, combobox m2o, date, time, money, phone (Maskito Egyptian mask), checkbox, switch, segmented, tabs, stepper, dialog, notification, dropdown menu, chips/badges, table, pagination, file input, skeleton, avatar).
10. **Gate:** builds green, screenshots of the showcase reviewed by me. Tag `design-foundation`.

## Phase C: migration fan-out (workflow, 5 agents in worktrees, about 60 minutes)

**Rules for every agent:**
- Remove every `@angular/material` import in its own paths.
- Use only the DESIGN.md recipes.
- Keep every `data-testid` (TID), every public component API and every behavior.
- Logical CSS only. Rubik.
- Each agent's gate: `ng build` (production) plus its own Playwright screenshot set (AR and EN × light and dark × desktop 1440 and mobile 390), with no console errors.

| Agent | Paths and scope |
|---|---|
| **R1 shell** | `core/**` (layout via TuiNavigation; topbar; theme, i18n and prefs wiring), `features/auth` (split-screen login), `features/settings/**`, `features/platform-admin/**`, global styles polish |
| **R2 engine** | `engine/{control-panel,list,form,domain}`, `engine/model-host.ts`, `shared/ui/**` (widgets rebuilt on Taiga) |
| **R3 records** | `engine/{import,export}`, `features/{students,groups}` |
| **R4 operations** | `features/{attendance,payments,dashboard}`, `features/views.ts`, receipt print layout |
| **D1 desktop** | `apps/desktop/**`, `.github/workflows/desktop.yml` |

**R2 engine** details:
- Control panel: search box with facet chips, Taiga dropdown panels for filters, group-by and favorites; sheet on mobile.
- List: native table styled with the Taiga table plus `tui-pagination`; red row bar on hover/focus.
- Form: shell and fields.
- Widgets: m2o combobox using `name_search`; date, time, money (`postfix ج.م`), phone (Maskito `01[0125]` plus `+20` normalization), NID, file drop; badges and KPI cards.

**R3 records** details:
- Import wizard on `tui-stepper`, with the mapping table.
- Export dialog, with the field picker built on `TuiReorder`.
- Student and group forms on `tui-tabs`.
- Enroll and assign-plan dialogs.

**R4 operations** details:
- Attendance day and sheet: big segmented status buttons, scan box.
- Receive-payment dialog. Receipt print layout with the tadreb.live footer.
- Dashboard: KPI tiles with staggered reveal, sessions timeline, overdue list, SVG bar chart in brand colors.

**D1 desktop** details: see below.

### D1: Tauri 2 thin desktop shell (`apps/desktop/`)
- **App:** `src-tauri` (Rust, Tauri 2.x) with the store, http, single-instance, window-state and opener plugins. Product name **"ECMS Pro"**, identifier `live.tadreb.ecms`.
- **Center picker** (`ui/`, vanilla TS + HTML, Rubik plus brand styles, AR/EN):
  - Enter a center slug or custom domain. A Rust command `check_center` calls `GET https://<host>/api/boot`; reqwest runs outside the webview, so there is no CORS issue.
  - Recent centers list, and the "Powered by tadreb.live" logo.
  - Then the main window navigates to `https://<host>`.
- **Security:**
  - IPC capability is granted **only to the local picker**. Remote center pages get no Tauri APIs.
  - Navigation is limited to the chosen center's origin. Other links (`wa.me`, `tel:`, …) open in the system browser.
- **Menu:** «تغيير السنتر» (back to the picker), reload, zoom, language follows the site.
- **Icons:** from the SVG mark via `tauri icon`.
- **Builds:**
  - Local `npx tauri build`: Linux `.deb` and AppImage, verified on this machine.
  - `.github/workflows/desktop.yml` using `tauri-apps/tauri-action` on windows-latest and macos-latest, producing NSIS `.exe`, `.msi` and `.dmg` as workflow artifacts or a draft release.
  - It is triggered **only** by `workflow_dispatch` or a `desktop-v*` tag, so nothing runs without you starting it.
  - The binaries are unsigned. Windows SmartScreen and macOS Gatekeeper will warn until code-signing certificates are added.

## Phase D: integrate, QA, ship (about 30 minutes)
1. Merge R2 → R1 → R3 → R4 → D1.
   - Remove `@angular/material`, `@angular/material-date-fns-adapter` and Cairo.
   - `grep -r "@angular/material\|mat-" apps/web/src` must be empty.
2. **e2e:** update selectors that depend on Taiga overlays (options via `role=option` under `tui-popups`, dialogs via `role=dialog`; set `reducedMotion: 'reduce'`). The full flow must pass twice in a row.
3. **Visual QA workflow:** a design-critic agent reviews the screenshot matrix (every main page, AR/EN, light/dark, desktop/mobile) against DESIGN.md. A fix agent addresses its findings, then I do a final screenshot review.
4. **Budgets:** initial bundle under 1.5 MB warning. Lighthouse on login and dashboard: accessibility ≥ 90.
5. Deploy with `scripts/deploy.sh`. Production smoke test on `demo.ecms.tadreb.live`.
6. Build the Linux desktop app locally and test it against production (picker → demo center → login).
7. Push the desktop workflow, and tell you how to trigger the Windows build.

## Verification summary
- **Phase A:** a regression test per finding; `vitest` all green; the full e2e passes; production smoke test.
- **Phase B:** builds green; showcase screenshots in AR/EN and light/dark; Rubik renders Arabic (computed font-family check in Playwright).
- **Phase C/D:**
  - Production build with no Material left.
  - The full e2e passes twice.
  - Screenshot matrix reviewed.
  - RTL checks: chevrons mirror, `dir` switches live, no physical left/right CSS (grep).
  - Dark mode works.
  - The "Powered by tadreb.live" logo shows in the sidebar, login, receipt and desktop picker.
  - Production deploy is healthy.
  - Linux desktop app opens the demo center. The Windows build is available through the GitHub workflow.

## Risks
- **Taiga RTL edge cases** (InputNumber postfix caret, the aside on mobile): mitigated by the showcase gate before fan-out. `dir="ltr"` on phone and number inputs.
- **Size of the migration** (82 files): mitigated by recipes and adapters frozen in Phase B, disjoint ownership, and e2e plus screenshots as gates.
- **Unsigned desktop installers** show OS warnings. Signing certificates are a later step for you.
- **GitHub Actions minutes** are used only when you trigger the desktop workflow.
