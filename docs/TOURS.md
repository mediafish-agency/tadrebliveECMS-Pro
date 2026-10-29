# «الجولة الإرشادية» — guided tours

First-time tours on every screen of the staff app (every role, steps filtered by permission), the full-screen
reception screen and the student and guardian portal, plus the guided setup «ابدأ مركزك خطوة بخطوة» with its
«أرني كيف» task tours. Not the console, not the kiosk.

| Piece | Where |
|---|---|
| Contract (types, ids, route matching, filtering, state, auto rules) | `packages/shared/src/tours.ts` |
| Engine: runner (state machine) + DOM overlay, framework-free | `packages/client/src/tour/` |
| Staff wrapper: `TourService`, `TourTrigger`, the «؟» menu | `apps/web/src/app/core/tour/` |
| Staff definitions (lazy chunk) | `apps/web/src/app/core/tour/defs/*.ts` → `defs/index.ts` `STAFF_TOURS` |
| Portal definitions (lazy) | `apps/web/src/app/features/portal/tour/defs.ts` `PORTAL_TOURS` |
| Texts | i18n scope `tour` (staff, POS) and `portal-tour` (portal): `apps/web/public/i18n/<scope>/{ar,en}.json` |
| Registry and coverage spec | `apps/web/src/app/core/tour/tour-registry.spec.ts` |
| State | `UserSettings.tours` (`PATCH /api/settings/me`), `portal_identities.tours` (`PATCH /api/portal/me/tours`) |

## Add a tour

1. **Pick the id** in `TOUR_IDS` (`packages/shared/src/tours.ts`). Every planned screen already has one. A new id goes
   at the end of its group — the API keeps the `seen` state of known ids only.
2. **Write the definition** in the area's file under `core/tour/defs/` (e.g. `settings.ts`) and add its array to
   `PACKAGE_B` (or `PACKAGE_A`) in `defs/index.ts`. Portal tours go in `features/portal/tour/defs.ts`.

   ```ts
   import { TID } from '@ecms/shared';
   import { defineTour } from './helpers';

   export const SETTINGS_IDENTITY_TOUR = defineTour({
     id: 'settings-identity', version: 1, surface: 'staff', kind: 'screen',
     route: '/settings/center/identity',
     perms: ['settings:center'],
     help: '/help/admin/center-settings',
     steps: [
       { id: 'logo', anchors: [TID.settings.field('logo')] },   // the field's wrapper, not the hidden `<input type="file">`
       { id: 'save', anchors: [TID.settings.save], placement: 'top' },
     ],
   });
   ```
3. **Write the texts** in AR and EN, under the tour id then the step id:

   ```json
   { "settings-identity": { "logo": { "title": "…", "text": "…" }, "save": { "title": "…", "text": "…" } } }
   ```
4. **Remove the screen from `PENDING_B`** in the registry spec, then run it:
   `npx vitest run apps/web/src/app/core/tour/tour-registry.spec.ts` (after `npm run build:shared`).

### Writing rules

- Facts come from the help articles (`docs/design/copy/help/*.md`) and `FEATURE_SHOTS … how.steps`
  (`apps/api/src/cms/seed/pages/feature-shots.ts`), checked against the code. Quote labels exactly as the i18n files
  say them, in «…» (AR) and “…” (EN).
- Title ≤ 40 characters, text ≤ 160 (`TOUR_LIMITS`; the spec fails beyond them). 3–8 steps per screen tour.
- Egyptian MSA (`docs/ARABIC-STYLE.md`): rule 2 (labels are verbal nouns), rule 3 (instructions are imperative
  singular: «اضغط»، «اختر»، «اكتب»), rule 8 (masculine singular), rule 11 (short). Never «Odoo» — say «mediafish».
  `scripts/test/arabic-lint.spec.ts` and `no-odoo-strings.spec.ts` scan the files.

## Steps

| Field | Meaning |
|---|---|
| `id` | unique in the tour; the key's middle part |
| `anchors` | `data-testid` values from the TID registries (`TID`, `CHAT_TID`, `WA_TID`, `LRN_TID`, `LEARN_TID`, `PEOPLE_TID`…). The first VISIBLE one is the target. The runner waits up to 1.5 s, then skips the step. None = a centered card |
| `title` / `text` | i18n keys; default `<tourId>.<stepId>.title` / `.text`. `{model}` is replaced by the engine model (`list.intro.{model}`), with `fallbackText` when the model has no line |
| `placement` | `auto` (default: the side with room), `top`, `bottom`, `start`, `end` (mirrored in RTL), `center` |
| `orCenter` | when no anchor shows, a centered card instead of skipping the step (e.g. «بطاقة الطالب» on the POS before any scan) |
| `at` | task steps: the step's page (a route pattern); a step whose `at` does not match the address is skipped at once (the owner took the other path), and «استكمال الجولة» goes back there |
| `before` | `open-drawer`, `close-drawer`, `open-group:<section>` (side-menu accordion, opens the drawer on a phone), `close-overlays`, `click:<testid>` (e.g. open a tab) |
| `advanceOn` | task steps only: `click` (inside the anchor), `route:<pattern>` (`:id` = digits, `*` = any segment), `visible:<testid>` |
| `perms` | any of these permissions, through the menu's check `navCan` (a teacher-limited user never gets money, website, LMS or WhatsApp steps, whatever their roles say) |
| `features` | all of `chat`, `whatsapp`, `learning`, `portal`, `website`, `app`, `lms` on for the center |
| `ownerOnly` | the center owner only |
| `phone` | `skip` = not below 600 px; `only` = only below 600 px (phone variants: give the phone step its own anchors, e.g. the mobile cards instead of the table, and mark the desktop step `skip`) |

### Anchors

- Never write a test id as a literal: use the registry constant (`TID.cp.search`, `TID.form.tab('portal')`), so a
  rename breaks the build or the spec.
- A screen without the test id you need: add it to the registry (`packages/shared/src/testids.ts` or its sibling)
  and to the template (`[attr.data-testid]="TID.x.y"`). Keep existing ids; e2e tests use them.
- A row-dependent id (`TID.list.row(0)`) is fine: the step is skipped when the list is empty.

### Helpers (`core/tour/defs/helpers.ts`)

- `defineTour(def)` fills the default keys.
- `navSectionStep(section, perms)` / `navItemStep(item, perms)`: a side-menu step (drawer + group on a phone).
- `centerStep(id)`: a centered card.
- `LIST_INTRO_MODELS`: the models with a `tour.list.intro.<model>` line.
- Engine forms: `FORM_TOUR` (`defs/engine.ts`, id `form`) holds the generic form steps; a model's form tour sets
  `model` and `extends: 'form'` and lists only its own steps (`form-student`, `form-group`; B: `form-exam`,
  `form-teacher`…). Lists: `LIST_TOUR` (id `list`) serves every model; a model's line is `list.intro.<model>`.

## Tours

| Field | Meaning |
|---|---|
| `surface` | `staff` (the shell), `pos` (`/pos`, full screen: the overlay mounts in `document.fullscreenElement`), `portal` |
| `kind` | `screen` (starts by itself once), `welcome`, `task` («أرني كيف»: never by itself) |
| `route` | `/m/:model/:id`, `/settings/center/identity`, `/portal/s/:id?tab=marks`. The most specific match wins: literal segments and `model` beat `:x`. Must be a route of the app (the spec parses `app.routes.ts` and the lazy route files) |
| `model` | with `/m/:model…`: that model only |
| `extends` | a base tour whose steps come first while the base is unseen (and on replay); both are marked seen |
| `perms`, `features`, `ownerOnly` | the whole tour, like steps |
| `help` | «اقرأ الدليل الكامل» and «دليل هذه الصفحة»: `/help/<category>/<slug>` on the platform site |
| `ready` | the test id that means the page has loaded (default: the first step's first anchor) |
| `version`, `reshow` | see below |
| `task` | a task tour's onboarding step key |

### Versions and «reshow»

`seen[id] = {v, s}` records the version a tour was closed at (`done` or `skipped`). Changing a tour: bump `version`.
It shows again by itself only with `reshow: true` (use it for a real change of the screen, not for wording). «؟»
always replays the current version.

## When tours start (§5)

- First sign-in: the welcome tour (role-filtered; on a phone it opens the drawer). Accounts older than 30 days when
  the tours shipped (tenant migration `user_tours`) get `{auto: false, invite: 'pending'}`: a one-time «جديد: الجولة
  الإرشادية» invitation and the «؟» button, no automatic screen tours.
- Each screen's tour runs by itself once while «تشغيل الجولات تلقائيًا» is on, after the page's `ready` anchor shows.
- At most one automatic tour per page view; never while a dialog is open or a collection is in progress at the POS.
- A browser driven by automation (`navigator.webdriver`: Playwright, the showcase shots) gets no automatic tour — they
  would cover every other suite's pages — unless it sets `localStorage['ecms.tours.automation'] = 'on'`
  (`e2e/tour.spec.ts` does). «؟» works everywhere.
- «تخطي الجولة» and «عدم إظهار الجولات تلقائيًا» are on every card. «؟» (`TID.tour.help`) replays the page's tour or
  the welcome tour, opens the page's guide, and switches automatic tours.

## Task tours («أرني كيف»)

One per `ONBOARDING_STEPS` key (`task-<key>`): logo, teacher, group, students, cards, attendance, payment. The engine
opens the task's first page (`TASK_START` in `core/tour/tour-engine.ts`) and the steps whose `at` does not match are
skipped. A task step waits for the user's own action (`advanceOn`); the dim layer lets every click through and the card
docks in a bottom corner, away from the form. Leaving the path pauses
the tour and shows the «استكمال الجولة» chip (`TID.tour.resume`); Esc ends it. When the onboarding check passes, the
checklist ticks the step and a notice names the next one.

## The registry spec

`core/tour/tour-registry.spec.ts` checks every definition:

- ids in `TOUR_IDS`, once; step ids unique; versions; task tours have an `advanceOn`;
- anchors (and `ready`, `visible:`, `click:`) are values of the TID registries;
- every key exists in AR and EN, within the limits, never «odoo»; both languages have the same keys;
- every route is a route of the app;
- **coverage**: every `TENANT_MENU` item, every center-settings section, every portal tab and every screen in
  `EXTRA_SCREENS` has a tour. `PENDING_A` / `PENDING_B` list the ones still to write — a listed screen that HAS a tour
  fails too, so remove it from the list when you cover it. `EXCLUDED` holds the owner's exceptions (the kiosk).

A new menu item, settings section or portal tab without a tour fails this spec.
