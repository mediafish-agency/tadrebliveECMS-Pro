# AI_PROGRESS — ECMS Pro (Education Centers Management SaaS)

> Read this first when resuming. Last updated: 2026-10-04 10:35 (resume workflow running: fx-ops, fx-sessions, desktop).

## 1. Original task and final objectives
- **Original request:** a SaaS for Egyptian education centers.
  - Students, groups, attendance, and a payment plan for each student.
  - Arabic first (Egyptian strings, Egyptian phone formats), with RTL and LTR support.
  - Odoo-style search, filters and favorites on every list.
  - Excel import with field mapping, and export.
  - Configuration for each user and each center.
  - **Each center on its own domain with its own database.**
  - Angular frontend, live in production quickly.
- **Round 2 request:**
  - A professional UI framework, **Taiga UI 5** (chosen).
  - **Rubik** font.
  - **tadreb.live logo colors** (charcoal `#444444` and red `#DC0022`) as the brand.
  - A "Powered by tadreb.live" credit.
  - A **Tauri** thin-shell desktop app.
- Plans: `docs/PLAN.md` (round 1, done) and `docs/PLAN-round2.md` (round 2, in progress). Design rules: `docs/DESIGN.md`. Review findings: `docs/review-round1.md`.

## 2. Current status
- **PRODUCTION IS LIVE** (round-1 build `0694f50`).
  - https://ecms.tadreb.live is the platform console. Admin: msetiha@gmail.com; the password was given to the user in chat.
  - https://demo.ecms.tadreb.live is the demo center. Owner login: 01000000001; the password was given to the user in chat.
  - Production smoke test passed. Nightly backups are active.
- **Round 2:**

| Phase | Status |
|---|---|
| A: fix 38 review findings | **partly done** (see §3) |
| B: design foundation (Taiga + Rubik + brand) | **DONE**, tag `design-foundation` on branch `design` |
| C: migrate all screens Material → Taiga | **not started** (prompts ready; see §6) |
| D1: Tauri desktop shell | **scaffold only** (`~/ecms-wt/desk/apps/desktop`, uncommitted) |
| D: integrate, e2e, visual QA, deploy | not started |

## 3. Phase A (review fixes) branch status. Worktrees are under `~/ecms-wt/`; branches have the same names.

| Branch | Findings | State |
|---|---|---|
| `fx-auth` | 2, 3/7, 6, 38 | committed `f69cef5` — **MERGED into int** |
| `fx-billing` | 9, 10, 19, 21, 23, 24, 26 | committed `2c906ef` — **MERGED into int** |
| `fx-domains` | 15/18 (+ platform migration `0001_domain_verification.sql`) | committed `31ced41` — **MERGED into int** |
| `fx-web` | 27, 29, 30, 31, 32, 33 | committed `6d3e719` — **MERGED into int** (adds `apps/web/src/**/*.spec.ts` to vitest) |
| `fx-sessions` | 4, 8/11/17, 16, 20, 22, 25, 26 (hook side) | **UNCOMMITTED, interrupted.** The worktree also holds 9 STRAY fx-auth files (auth/*, users/*, registry/{dto,engine.service,write-ops,write/coerce}). They must NOT be committed on fx-sessions; fx-auth has the real versions. |
| `fx-ops` | 1/12 (critical import parsing), 5/14, 13, 34, 35, 36, 37 | **UNCOMMITTED, interrupted.** Pools, tls-ask and export slot started; import parsing (#1), error file (#34) and sequence batching (#35) not done |

**Cross-branch follow-ups when merging:**
- `domain-hooks.ts` must call `syncEnrollmentBilling(tx,id,changed,uid)` (#21) and `closeBillingAfter(tx,{groupId,after})` (#26), both from `billing/plans.ts`.
- Add `verification` to `TenantDomainInfo` in `packages/shared/src/api.ts` (fx-domains).
- The attendance page should honour `store.locked()` (fx-web).
- **Never use `git stash`.** All worktrees share one stash stack, and that caused a cross-worktree mix-up.

## 4. Files created or modified (round 2)
- `docs/PLAN-round2.md`, `docs/review-round1.md`, `docs/design/taiga-migration.md`, `docs/DESIGN.md`
- Design branch:
  - `apps/web/src/styles/{_taiga,_tokens,_signal,_motion,_theme,_base}.scss`
  - `apps/web/src/app/core/ui/{taiga.providers,dialogs}.ts`
  - `core/feedback/{toast.service,confirm.dialog}.ts`
  - `features/design/*` (the `/design` showcase)
  - `public/brand/*` (logo, light logo, chevron mark, favicons)
  - `index.html`, `app.ts`, `app.config.ts`, `angular.json`
  - `scripts/sync-taiga-icons.mjs`, `scripts/codemod-mat-tokens.py`
  - `package.json` (Taiga 5.26, Maskito, Rubik, less, `@tauri-apps/cli` 2.12.1)

## 5. Outstanding issues
- The fx-sessions and fx-ops work must be finished, committed and verified.
- The desktop shell needs the picker UI, `tauri.conf.json`, capabilities, icons, the build and the GitHub workflow.
- Material is still present until Phase C finishes. The transitional theme uses Rubik and red.

## 6. Remaining tasks, in priority order
1. Finish fx-ops: #1/#12 is critical (streaming import limits). Then #34, #35, and finish #5/#13/#36/#37. Commit.
2. Finish fx-sessions on its own files only, applying the cross-branch follow-ups above. Commit.
3. Merge Phase A into `int`.
   - Order: fx-auth → fx-billing → fx-sessions → fx-ops → fx-domains → fx-web.
   - Gates: `npx tsc -p apps/api/tsconfig.json --noEmit`, `npx vitest run`, full e2e.
   - Then `bash scripts/deploy.sh`, followed by the production smoke test.
4. Merge `design` into `int` (`npm ci` again). Run `python3 scripts/codemod-mat-tokens.py`. Build.
5. Phase C: 4 agents in worktrees (R1 shell/auth/settings/platform, R2 engine + shared/ui, R3 import/export + students/groups, R4 attendance/payments/dashboard), following `docs/DESIGN.md`.
6. D1: finish the desktop shell (spec in PLAN-round2 §D1). Linux build, plus `.github/workflows/desktop.yml` (manual trigger only).
7. Phase D:
   - Remove `@angular/material`.
   - Update e2e selectors.
   - Screenshot QA in AR/EN × light/dark × desktop/mobile.
   - Deploy, then the production smoke test.

## 7. Commands to resume
```bash
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH
cd ~/ecms-wt/int
docker compose up -d db                                  # local PG 18 on :5433 (project 'int')
bash scripts/dev-api-restart.sh                          # API on 127.0.0.1:3300 (port 3000 is taken by Moodle)
(cd apps/web && npx ng serve --port 4300)                # web; platform http://ecms.localhost:4300
npx tsc -p apps/api/tsconfig.json --noEmit && npx vitest run
E2E_PLATFORM_EMAIL=admin@ecms.local E2E_PLATFORM_PASSWORD='Admin#2026x' npx playwright test e2e/full.spec.ts
bash scripts/deploy.sh                                   # build locally → rsync → migrate → switch → health check (rollback)
E2E_BASE_URL=https://demo.ecms.tadreb.live E2E_LOGIN=01000000001 E2E_PASSWORD=… npx playwright test e2e/smoke.spec.ts
# design showcase: cd ~/ecms-wt/design/apps/web && npx ng serve --port 4310 → http://ecms.localhost:4310/design
```

## 8. Testing and verification results
- **2026-10-04, int after merging fx-auth/billing/domains/web:** tsc clean; vitest 46/46 files (530 tests, 1 skip) green twice; full e2e passed (20.6 s). One transient failure in provisioning.int.spec when other agents used the same local DB at the same time; passes in isolation and on reruns.
- The local docker DB stops after a machine reboot: run `docker compose up -d db` in int before testing.
- **Round 1:** 421 unit tests pass; the full e2e passes twice locally (about 20 s); production smoke test passed; production API RSS is 136 MB.
- **Review:** 38 confirmed findings (1 critical, 13 high); 10 refuted.
- **Phase B:** the `/design` showcase was rendered in AR/EN × light/dark × desktop/mobile. RTL, Rubik for Arabic, dark mode and reactive Arabic validation messages were verified. The production build is 230 kB transferred.

## Infra notes (do not break)
- **App VPS** 162.243.84.124: 1 vCPU and 1 GB RAM. Never build there.
- **DB server** 159.89.183.70 is shared with about 13 other client databases. Never restart it; it only has the `ecms_app` role and an `^ecms_` pg_hba rule.
- **Secrets** live only in `/etc/ecms/api.env` on the VPS.
